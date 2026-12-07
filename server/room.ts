import crypto from "crypto";
import config from "./config.ts";
import axios from "axios";
import { Server, Socket } from "socket.io";
import { verifyHostToken, validateSafeExternalUrl } from "./security.ts";
import { getUser, validateUserToken } from "./utils/firebase.ts";
import { redis, redisCount, redisCountDistinct } from "./utils/redis.ts";
import { getIsSubscriberByUid } from "./utils/stripe.ts";
import { type AssignedVM } from "./vm/base.ts";
import { getStartOfDay } from "./utils/time.ts";
import { postgres, updateObject, upsertObject } from "./utils/postgres.ts";
import {
  fetchYoutubeVideo,
  getYoutubeVideoID,
  isYouTube,
} from "./utils/youtube.ts";
//@ts-expect-error
import twitch from "twitch-m3u8";
import { type QueryResult } from "pg";
import { Docker } from "./vm/docker.ts";
import { resolveMediaUrl } from "./utils/regex.ts";
import { getOrAddTorrent, getPlayableEpisodeFiles, removeTorrent } from "./torrent.ts";

// Stateless pool instance to use for VMs if full management isn't needed
let stateless: Docker | undefined = undefined;
if (!config.VM_MANAGER_CONFIG) {
  stateless = new Docker({
    provider: "Docker",
    isLarge: false,
    region: "US",
    limitSize: 0,
    minSize: 0,
    hostname: config.DOCKER_VM_HOST,
  });
}

// Extend the interface
declare module "socket.io" {
  interface Socket {
    clientId: string;
    uid: string;
    isSub: boolean;
  }
}

export class Room {
  // Serialized state
  public video: string | null = "";
  public videoTS = 0;
  public subtitle = "";
  public playbackRate = 1;
  public paused = false;
  public loop = false;
  public mediaVersion = 0;
  private chat: ChatMessage[] = [];
  private nameMap: StringDict = {};
  private pictureMap: StringDict = {};
  public vBrowser: AssignedVM | undefined = undefined;
  public lastActivityTime: number = Date.now();
  public vBrowserReleaseAttempts = 0;
  public isDirty = false;
  private lastEmittedTsMapJson = "";
  public creator: string | undefined = undefined; // email of the user who created the room (just used for stats)
  public creatorUid: string | undefined = undefined; // uid of the creator - the only one who may control playback
  public creatorAuthUid: string | undefined = undefined; // verified Firebase UID of creator when /createRoom was called
  public isPrivate = false;
  public hostClientId: string = ""; // active host clientId (supports guest/anonymous and disconnect transfer)
  public lock: string | undefined = undefined; // uid of the user who locked the room
  public playlist: PlaylistVideo[] = [];

  // Non-serialized state
  public roomId: string;
  public roster: User[] = [];
  private lastTsMap = Date.now();
  private tsMap: NumberDict = {};
  private io: Server;
  private socketIdMap: StringDict = {};
  private tsInterval: NodeJS.Timeout | undefined = undefined;
  public isChatDisabled: boolean | undefined = undefined;
  public lastUpdateTime: Date = new Date();
  private preventTSUpdate = false;
  private bufferingClients = new Map<string, string>();
  private pausedForBuffering = false;
  public controlMode: "host" | "cohosts" | "everyone" = "everyone";
  public cohosts = new Set<string>();
  private inMemoryPasswordHash: string | null = null;
  private bannedClientIds = new Set<string>();
  private bannedUids = new Set<string>();
  private bannedIps = new Set<string>();
  private hostTransferTimer?: NodeJS.Timeout;
  private startingVBrowser = false;
  private rateLimitMap = new Map<string, { count: number; resetAt: number }>();
  private lastControlRejectMsgAt = new Map<string, number>();
  public onTerminate?: () => Promise<void>;

  private checkRateLimit = (socketId: string, maxPerWindow = 40, windowMs = 5000): boolean => {
    const now = Date.now();
    const entry = this.rateLimitMap.get(socketId);
    if (!entry || now >= entry.resetAt) {
      this.rateLimitMap.set(socketId, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (entry.count >= maxPerWindow) {
      return false;
    }
    entry.count += 1;
    return true;
  };

  private static hashPassword = (password: string): string => {
    const salt = crypto.randomBytes(16).toString("hex");
    const derived = crypto.scryptSync(password, salt, 64).toString("hex");
    return `scrypt$${salt}$${derived}`;
  };

  public setInitialPassword = (password: string): string | null => {
    const trimmed = password.trim();
    if (!trimmed) {
      this.inMemoryPasswordHash = null;
      return null;
    }
    const hashed = Room.hashPassword(trimmed);
    this.inMemoryPasswordHash = hashed;
    return hashed;
  };

  private static verifyPassword = (candidate: string, stored: string): boolean => {
    if (stored.startsWith("scrypt$")) {
      const parts = stored.split("$");
      if (parts.length !== 3) return false;
      const [, salt, expectedHex] = parts;
      const expected = Buffer.from(expectedHex, "hex");
      const actual = crypto.scryptSync(candidate, salt, 64);
      return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    }
    // Legacy plaintext fallback compared in constant time via SHA-256 digest
    const a = crypto.createHash("sha256").update(candidate).digest();
    const b = crypto.createHash("sha256").update(stored).digest();
    return crypto.timingSafeEqual(a, b);
  };

  // Single source of truth for "is this socket the room host?".
  // Matches when the room creator identity matches, or when the transferred
  // hostClientId matches. Co-hosts are deliberately not hosts: they may control
  // playback (see validateHost) but not room settings.
  private touchActivity = (): void => {
    this.lastActivityTime = Date.now();
    this.isDirty = true;
  };

  private isHostIdentity = (clientId: string, uid: string): boolean =>
    (Boolean(this.creatorUid) &&
      (uid === this.creatorUid || clientId === this.creatorUid)) ||
    (Boolean(this.hostClientId) && clientId === this.hostClientId);

  private computeCanControl = (clientId: string, uid: string): boolean => {
    if (this.controlMode === "host") {
      return this.isHostIdentity(clientId, uid);
    }
    if (this.controlMode === "cohosts") {
      return this.isHostIdentity(clientId, uid) || this.cohosts.has(clientId);
    }
    return this.controlMode === "everyone";
  };

  // Central playback/media/queue permission helper (single source of truth).
  private canControlPlayback = (socket: Socket): boolean => {
    const clientId = socket.clientId ?? "";
    const uid = socket.uid ?? "";
    return this.computeCanControl(clientId, uid);
  };

  // Central room moderation helper (Host only: DB owner if permanent, else active room host).
  private canModerateRoom = async (socket: Socket): Promise<boolean> => {
    const isHost = this.isHostIdentity(socket.clientId ?? "", socket.uid ?? "");
    try {
      const result = await postgres?.query(
        'SELECT owner FROM room where "roomId" = $1',
        [this.roomId],
      );
      const owner = result?.rows[0]?.owner;
      if (owner) {
        return Boolean(socket.uid && socket.uid === owner);
      }
    } catch (e) {
      console.warn("canModerateRoom query failed:", e);
    }
    return isHost;
  };

  private emitRateLimitedError = (socket: Socket, message: string, cooldownMs = 2500): void => {
    const now = Date.now();
    const last = this.lastControlRejectMsgAt.get(socket.id) ?? 0;
    if (now - last >= cooldownMs) {
      this.lastControlRejectMsgAt.set(socket.id, now);
      socket.emit("errorMessage", message);
    }
  };

  private rejectPlaybackControl = (socket: Socket, customMessage?: string): void => {
    const defaultMsg =
      this.controlMode === "cohosts"
        ? "Only the host or co-hosts can control playback."
        : "Only the host can control playback.";
    this.emitRateLimitedError(socket, customMessage || defaultMsg);
    // Resync authoritative playback state so unauthorized local/iframe actions cannot desync the guest.
    socket.emit("REC:host", this.getHostState());
  };

  private rejectModeration = (
    socket: Socket,
    message = "Only the room host can perform this action.",
  ): void => {
    this.emitRateLimitedError(socket, message);
  };

  // Push the authoritative role of every connected socket. The UI used to guess
  // the host from the DB owner, which locked the real host out (and made guests
  // look like hosts) whenever owner was empty or stale.
  private sendRoles = (): void => {
    try {
      const namespace = this.io.of(this.roomId);
      for (const socket of namespace.sockets.values()) {
        const clientId = socket.clientId ?? "";
        const uid = socket.uid ?? "";
        const isHost = this.isHostIdentity(clientId, uid);
        const isCohost = this.cohosts.has(clientId);
        socket.emit("REC:role", {
          isHost,
          isCohost,
          canControl: this.computeCanControl(clientId, uid),
          hostId: this.hostClientId,
          hostClientId: this.hostClientId,
          controlMode: this.controlMode,
          cohosts: Array.from(this.cohosts),
        });
      }
    } catch (e: any) {
      console.warn("sendRoles failed:", e?.message ?? e);
    }
  };
  private activePoll: {
    id: string;
    question: string;
    options: Array<{ id: string; title: string; url: string; votes: string[] }>;
    endsAt: number;
    createdBy: string;
    ended?: boolean;
    winner?: { id: string; title: string; url: string; votes: number } | null;
  } | null = null;
  private pollTimer?: NodeJS.Timeout;
  private intermission: {
    active: boolean;
    endsAt: number;
    durationSec: number;
    readyIds: string[];
    startedBy: string;
  } | null = null;
  private intermissionTimer?: NodeJS.Timeout;
  private roulettePool: Array<{
    id: string;
    clientId: string;
    userName: string;
    title: string;
    url: string;
  }> = [];
  private recentReactions: Array<{ emoji: string; ts: number }> = [];
  private hotMoments: Array<{
    timestamp: number;
    topEmoji: string;
    count: number;
  }> = [];
  // Not really a queue since there's no ordering, we just retry as long as this is set
  // If we want a real queue then we need external processing of the jobs and a way to update the room from outside
  public vBrowserQueue:
    | {
      roomId: string;
      queueTime: Date;
      isLarge: boolean;
      region: string;
      uid: string;
      clientId: string;
    }
    | undefined = undefined;

  constructor(
    io: Server,
    roomId: string,
    roomData?: string | null | undefined,
  ) {
    this.roomId = roomId;
    this.io = io;


    if (roomData) {
      this.deserialize(roomData);
    }

    if (this.video) {
    }

    this.tsInterval = setInterval(async () => {
      // Guard: prevent emission during room destruction or when no video is loaded
      if (this.preventTSUpdate || !this.video || this.roster.length === 0) return;
      // Clean up the data of users who aren't in the room anymore (O(n))
      const memberIds = new Set(this.roster.map((p) => p.id));
      for (const key of Object.keys(this.tsMap)) {
        if (!memberIds.has(key)) {
          delete this.tsMap[key];
        }
      }
      const serializedTsMap = JSON.stringify(this.tsMap);
      if (serializedTsMap !== this.lastEmittedTsMapJson) {
        this.lastEmittedTsMapJson = serializedTsMap;
        this.lastTsMap = Date.now();
        io.of(roomId).emit("REC:tsMap", this.tsMap);
      }
    }, 1000);

    io.of(roomId).use(async (socket, next) => {
      try {
        let roomPassword: string | null = this.inMemoryPasswordHash;
        if (postgres) {
          const result = await postgres.query(
            `SELECT password, owner, "isSubRoom" FROM room where "roomId" = $1`,
            [this.roomId],
          );
          roomPassword = result.rows[0]?.password ?? roomPassword;
        }
        const password = typeof socket.handshake.query?.password === "string"
          ? socket.handshake.query.password
          : "";
        const rawHostToken = typeof socket.handshake.auth?.hostToken === "string"
          ? socket.handshake.auth.hostToken
          : "";
        const verifiedHostEarly = rawHostToken ? verifyHostToken(rawHostToken) : null;
        const isHostReconnecting = Boolean(verifiedHostEarly && verifiedHostEarly.roomId === this.roomId);
        if (roomPassword && !isHostReconnecting && !Room.verifyPassword(password, roomPassword)) {
          next(new Error("password"));
          return;
        }

        // Capacity is enforced in memory too: without a database the check above
        // never ran, so a single room could take unlimited viewers on a 1 GB box.
        const envCapacity = process.env.ROOM_CAPACITY;
        const capacity = envCapacity !== undefined
          ? Number(envCapacity)
          : config.ROOM_CAPACITY || 12;
        if (capacity > 0 && this.roster.length >= capacity) {
          next(new Error("This room is full"));
          return;
        }

        const clientId = socket.handshake.query?.clientId;
        const sessionId = socket.handshake.auth.sessionId;
        if (typeof clientId !== "string") {
          next(new Error("Invalid clientId type"));
          return;
        }
        // validate clientId is UUID, prevents prototype pollution
        if (!isValidUUID(clientId)) {
          next(new Error("Invalid clientId format"));
          return;
        }
        const remoteIp = socket.handshake.address || "";
        if (this.bannedClientIds.has(clientId) || (remoteIp && this.bannedIps.has(remoteIp))) {
          next(new Error("You have been removed from this room"));
          return;
        }
        // If Redis isn't enabled we'll just allow
          if (redis) {
            try {
              const key = "session:" + clientId;
              const savedSession = await redis.get(key);
              if (savedSession) {
                // passed ID must match, otherwise error
                if (savedSession !== sessionId) {
                  next(new Error("Incorrect sessionId"));
                  return;
                } else {
                  // Refresh expiry
                  await redis.expire(key, config.ROOM_REDIS_TTL_SECONDS);
                }
              } else {
                // Create new session
                if (sessionId) {
                  await redis.setex(key, config.ROOM_REDIS_TTL_SECONDS, sessionId);
                }
              }
            } catch (redisErr: any) {
              console.warn("[redis] session check skipped:", redisErr?.message ?? redisErr);
            }
          }

        // Disconnect other sockets with this clientId
        if (this.socketIdMap[clientId]) {
          io.of(roomId).sockets.get(this.socketIdMap[clientId])?.disconnect();
        }
        // Keep track of the current socketID associated with this client (only used for signaling and kicking)
        this.socketIdMap[clientId] = socket.id;

        next();
      } catch (err) {
        next(err as Error);
      }
    });
    io.of(roomId).on("connection", async (socket: Socket) => {
      this.touchActivity();
      const clientId = socket.handshake.query?.clientId;
      if (typeof clientId !== "string") {
        // We already validated in middleware above, this is just to satisfy TS
        return;
      }
      if (!this.roster.find((user) => user.id === clientId)) {
        this.roster.push({ id: clientId, uid: socket.uid || undefined });
      }
      const hostToken = typeof socket.handshake.auth?.hostToken === "string"
        ? socket.handshake.auth.hostToken
        : "";
      const verifiedHost = hostToken ? verifyHostToken(hostToken) : null;
      const hasValidHostToken = Boolean(verifiedHost && verifiedHost.roomId === this.roomId);
      if (hasValidHostToken) {
        this.hostClientId = clientId;
        if (!this.creatorUid && !this.creatorAuthUid) {
          this.creatorUid = clientId;
        }
      } else {
        if (!this.creatorUid && !this.creatorAuthUid) {
          this.creatorUid = clientId;
        }
        if (!this.hostClientId && !this.creatorAuthUid) {
          this.hostClientId = clientId;
        }
      }
      if (this.hostTransferTimer && clientId === this.hostClientId) {
        clearTimeout(this.hostTransferTimer);
        this.hostTransferTimer = undefined;
      }

      redisCount("connectStarts");
      redisCountDistinct("connectStartsDistinct", clientId);

      socket.emit("REC:host", this.getHostState());
      socket.emit("REC:nameMap", this.nameMap);
      socket.emit("REC:pictureMap", this.pictureMap);
      socket.emit("REC:tsMap", this.tsMap);
      socket.emit("REC:lock", this.lock);
      socket.emit("REC:controlMode", this.controlMode);
      socket.emit("REC:cohosts", Array.from(this.cohosts));
      if (this.activePoll) {
        socket.emit("REC:pollUpdate", this.activePoll);
      }
      if (this.intermission?.active) {
        socket.emit("REC:intermission", this.intermission);
      }
      if (this.roulettePool.length > 0) {
        socket.emit("REC:rouletteUpdate", {
          pool: this.roulettePool,
          spinning: false,
        });
      }
      if (this.hotMoments.length > 0) {
        socket.emit("REC:hotMoments", this.hotMoments);
      }
      socket.emit("chatinit", this.chat);
      socket.emit("playlist", this.playlist);
      this.getRoomState(socket);
      io.of(roomId).emit("roster", this.getRosterForApp());

      socket.clientId = clientId;
      socket.uid = "";
      socket.isSub = false;
      // Tell this socket (and everyone else) their real role up front, so the
      // UI never has to infer host rights from a possibly-empty DB owner.
      this.sendRoles();

      const isRoomHost = () => this.isHostIdentity(socket.clientId, socket.uid);

      socket.on("CMD:name", (data: unknown) => {
        if (typeof data === "string") {
          this.changeUserName(socket, data.trim());
        }
      });
      socket.on("CMD:picture", (data: unknown) => {
        if (typeof data === "string") {
          this.changeUserPicture(socket, data.trim());
        }
      });
      socket.on("CMD:uid", async (raw: unknown) => {
        try {
          let data = raw as { uid: string; token: string };
          // Called when the user logs in, sets the socket's auth state
          if (!data || !data.uid || !data.token) {
            return;
          }
          const decoded = await validateUserToken(data.uid, data.token);
          if (decoded?.uid) {
            if (this.bannedUids.has(decoded.uid)) {
              socket.emit("kicked");
              socket.disconnect();
              return;
            }
            // This socket is now confirmed to be this UID
            socket.uid = decoded?.uid;
            if (this.creatorAuthUid && decoded.uid === this.creatorAuthUid) {
              this.creatorUid = decoded.uid;
              this.hostClientId = socket.clientId;
              if (this.hostTransferTimer) {
                clearTimeout(this.hostTransferTimer);
                this.hostTransferTimer = undefined;
              }
            }
            // Update roster entry with the verified UID
            const rosterEntry = this.roster.find((u) => u.id === socket.clientId);
            if (rosterEntry) {
              rosterEntry.uid = decoded.uid;
            }
          }
          const isSubscriber = await getIsSubscriberByUid(decoded?.uid);
          if (isSubscriber) {
            socket.isSub = true;
          }
          // Signing in can reveal that this socket is the room creator, so the
          // role (and therefore the playback gates) must be recomputed.
          this.sendRoles();
        } catch (e) {
          console.warn("CMD:uid failed:", e);
        }
      });
      socket.on("CMD:host", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.touchActivity();
        this.startHosting(socket, String(data)).catch((e: any) => {
          console.warn("startHosting failed:", e?.message ?? e);
          socket.emit("errorMessage", "Couldn't load that video.");
        });
      });
      socket.on("CMD:play", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.touchActivity();
        const time =
          data && typeof data === "object" && Number.isFinite(Number((data as any).time))
            ? Number((data as any).time)
            : undefined;
        this.playVideo(socket, time);
      });
      socket.on("CMD:pause", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.touchActivity();
        const time =
          data && typeof data === "object" && Number.isFinite(Number((data as any).time))
            ? Number((data as any).time)
            : undefined;
        this.pauseVideo(socket, time);
      });
      socket.on("CMD:seek", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.touchActivity();
        if (typeof data === "number") {
          if (Number.isFinite(data)) {
            this.seekVideo(socket, data);
          }
        } else if (data && typeof data === "object") {
          const obj = data as { time?: unknown; seekId?: unknown };
          const time = Number(obj.time);
          if (Number.isFinite(time)) {
            this.seekVideo(socket, {
              time,
              seekId: typeof obj.seekId === "string" ? obj.seekId : undefined,
            });
          }
        }
      });
      socket.on("CMD:playbackRate", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        const rate = Number(data);
        if (Number.isFinite(rate) && rate > 0 && rate <= 4) {
          this.setPlaybackRate(socket, rate);
        }
      });
      socket.on("CMD:loop", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.setLoop(Boolean(data));
      });
      socket.on("CMD:buffering", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        const obj = (data && typeof data === "object" ? data : {}) as {
          isBuffering?: unknown;
          name?: unknown;
        };
        const isBuffering = Boolean(obj.isBuffering);
        const displayName =
          typeof obj.name === "string" && obj.name.trim()
            ? obj.name.trim().slice(0, 40)
            : this.nameMap[socket.clientId] || "Someone";
        if (isBuffering) {
          this.bufferingClients.set(socket.clientId, displayName);
          if (!this.paused && !this.pausedForBuffering) {
            this.pausedForBuffering = true;
            this.pauseVideo(socket, undefined, true);
          }
        } else {
          this.bufferingClients.delete(socket.clientId);
          if (this.bufferingClients.size === 0 && this.pausedForBuffering) {
            this.pausedForBuffering = false;
            this.playVideo(socket, undefined, true);
          }
        }
        this.io.of(this.roomId).emit("REC:buffering", {
          users: Array.from(this.bufferingClients.values()),
        });
      });
      socket.on("CMD:forceResume", () => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.bufferingClients.clear();
        this.pausedForBuffering = false;
        this.io.of(this.roomId).emit("REC:buffering", { users: [] });
        this.playVideo(socket, undefined, true);
      });
      socket.on("CMD:setControlMode", (raw: unknown) => {
        if (!isRoomHost()) {
          this.rejectModeration(socket, "Only the host can change control mode.");
          return;
        }
        const mode = String(raw);
        if (mode === "host" || mode === "cohosts" || mode === "everyone") {
          this.touchActivity();
          this.controlMode = mode;
          this.lock = mode === "host" ? (this.creatorUid || this.hostClientId || "locked") : "";
          this.io.of(this.roomId).emit("REC:lock", this.lock);
          this.io.of(this.roomId).emit("REC:controlMode", this.controlMode);
          this.sendRoles();
          this.saveRoom().catch(() => { });
        }
      });
      socket.on("CMD:setCohost", (raw: unknown) => {
        if (!isRoomHost()) {
          this.rejectModeration(socket, "Only the host can manage co-hosts.");
          return;
        }
        const obj = (raw && typeof raw === "object" ? raw : {}) as {
          targetId?: unknown;
          isCohost?: unknown;
        };
        const targetId = typeof obj.targetId === "string" ? obj.targetId : "";
        if (!targetId) return;
        this.touchActivity();
        if (obj.isCohost) {
          this.cohosts.add(targetId);
        } else {
          this.cohosts.delete(targetId);
        }
        this.io.of(this.roomId).emit("REC:cohosts", Array.from(this.cohosts));
        this.sendRoles();
        this.saveRoom().catch(() => { });
        // Tell the affected user directly, so a promotion is never a silent no-op.
        const targetSocket = Array.from(
          this.io.of(this.roomId).sockets.values(),
        ).find((s) => s.clientId === targetId);
        if (targetSocket) {
          targetSocket.emit(
            "successMessage",
            obj.isCohost
              ? "You are now a co-host — you can control playback."
              : "Your co-host permissions were removed.",
          );
        }
      });
      socket.on("CMD:typing", (raw: unknown) => {
        if (this.isChatDisabled || !this.checkRateLimit(socket.id, 30, 5000)) return;
        const obj = (raw && typeof raw === "object" ? raw : {}) as { isTyping?: unknown };
        socket.broadcast.emit("REC:typing", {
          id: socket.clientId,
          name: this.nameMap[socket.clientId] || "Someone",
          isTyping: Boolean(obj.isTyping),
        });
      });
      socket.on("CMD:pollCreate", (raw: unknown) => {
        if (this.isChatDisabled) return;
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.touchActivity();
        const obj = (raw && typeof raw === "object" ? raw : {}) as {
          question?: unknown;
          options?: Array<{ title?: unknown; url?: unknown }>;
        };
        const rawOpts = Array.isArray(obj.options) ? obj.options.slice(0, 4) : [];
        const options = rawOpts
          .map((o, i) => ({
            id: `opt_${i}_${Date.now()}`,
            title: String(o?.title || "").trim().slice(0, 80),
            url: String(o?.url || "").trim().slice(0, 2000),
            votes: [] as string[],
          }))
          .filter((o) => o.title.length > 0);
        if (options.length < 2) return;
        if (this.pollTimer) clearTimeout(this.pollTimer);
        const pollId = `poll_${Date.now()}`;
        this.activePoll = {
          id: pollId,
          question: String(obj.question || "Vote Next Movie").trim().slice(0, 80),
          options,
          endsAt: Date.now() + 30_000,
          createdBy: socket.clientId,
          ended: false,
          winner: null,
        };
        this.addChatMessage(socket, {
          id: socket.clientId,
          msg: `📊 ${this.activePoll.question}`,
          poll: this.activePoll,
        });
        this.pollTimer = setTimeout(() => {
          if (!this.activePoll || this.activePoll.id !== pollId) return;
          const sorted = [...this.activePoll.options].sort(
            (a, b) => b.votes.length - a.votes.length,
          );
          const top = sorted[0];
          const endedPoll = {
            ...this.activePoll,
            ended: true,
            winner: top
              ? { id: top.id, title: top.title, url: top.url, votes: top.votes.length }
              : null,
          };
          const chatPollMsg = this.chat.find((m) => m.poll?.id === pollId);
          if (chatPollMsg) {
            chatPollMsg.poll = endedPoll;
          }
          this.activePoll = null;
          this.io.of(this.roomId).emit("REC:pollUpdate", endedPoll);
        }, 30_000);
      });
      socket.on("CMD:pollVote", (raw: unknown) => {
        this.touchActivity();
        const obj = (raw && typeof raw === "object" ? raw : {}) as {
          pollId?: unknown;
          optionId?: unknown;
        };
        const pollId = obj.pollId ? String(obj.pollId) : this.activePoll?.id;
        const targetPoll =
          (this.activePoll && (!pollId || this.activePoll.id === pollId)
            ? this.activePoll
            : this.chat.find((m) => m.poll?.id === pollId)?.poll) || null;
        if (!targetPoll || targetPoll.ended) return;
        const optionId = String(obj.optionId || "");
        if (!targetPoll.options.some((o) => o.id === optionId)) return;
        targetPoll.options.forEach((o) => {
          o.votes = o.votes.filter((id) => id !== socket.clientId);
          if (o.id === optionId) {
            o.votes.push(socket.clientId);
          }
        });
        const chatPollMsg = this.chat.find((m) => m.poll?.id === targetPoll.id);
        if (chatPollMsg && chatPollMsg.poll && chatPollMsg.poll !== targetPoll) {
          chatPollMsg.poll = { ...targetPoll, options: targetPoll.options.map((o) => ({ ...o, votes: [...o.votes] })) };
        }
        this.io.of(this.roomId).emit("REC:pollUpdate", targetPoll);
      });
      socket.on("CMD:ts", (data: unknown) => {
        const ts = Number(data);
        if (Number.isFinite(ts) && ts >= 0) {
          this.setTimestamp(socket, ts);
        }
      });
      socket.on("CMD:chat", (data: unknown) => {
        if (typeof data === "string" && this.checkRateLimit(socket.id, 25, 5000)) {
          this.touchActivity();
          this.sendChatMessage(socket, data);
        }
      });
      socket.on("CMD:chatV2", (data: unknown) => {
        if (this.checkRateLimit(socket.id, 25, 5000)) {
          this.touchActivity();
          this.sendChatMessage(socket, data);
        }
      });
      socket.on("CMD:reaction", (data: unknown) => {
        if (this.isChatDisabled || !this.checkRateLimit(socket.id, 30, 5000)) return;
        this.touchActivity();
        if (typeof data === "string" && data.length <= 16) {
          const now = Date.now();
          this.io.of(this.roomId).emit("REC:reaction", {
            emoji: data,
            senderId: socket.clientId,
            ts: now,
          });
          // U6: Detect >= 3 reactions within 5s window as a Hot Moment
          this.recentReactions.push({ emoji: data, ts: now });
          this.recentReactions = this.recentReactions.filter(
            (r) => now - r.ts <= 5000,
          );
          if (this.recentReactions.length >= 3) {
            const counts = new Map<string, number>();
            for (const r of this.recentReactions) {
              counts.set(r.emoji, (counts.get(r.emoji) || 0) + 1);
            }
            let topEmoji = data;
            let maxCount = 0;
            counts.forEach((c, emoji) => {
              if (c > maxCount) {
                maxCount = c;
                topEmoji = emoji;
              }
            });
            const tsSec = Math.max(0, Math.round(this.videoTS || 0));
            const last = this.hotMoments[this.hotMoments.length - 1];
            if (!last || Math.abs(last.timestamp - tsSec) >= 8) {
              this.hotMoments.push({
                timestamp: tsSec,
                topEmoji,
                count: this.recentReactions.length,
              });
              if (this.hotMoments.length > 30) {
                this.hotMoments.shift();
              }
              this.io.of(this.roomId).emit("REC:hotMoments", this.hotMoments);
            }
            this.recentReactions = [];
          }
        }
      });
      // U2: Snack / Intermission Break Mode
      socket.on("CMD:intermission", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        const payload =
          data && typeof data === "object"
            ? (data as { action?: string; durationSec?: number })
            : {};
        if (payload.action === "resume") {
          if (this.intermissionTimer) {
            clearTimeout(this.intermissionTimer);
            this.intermissionTimer = undefined;
          }
          this.intermission = null;
          this.io.of(this.roomId).emit("REC:intermission", {
            active: false,
            endsAt: 0,
            durationSec: 0,
            readyIds: [],
            startedBy: "",
          });
          this.playVideo(socket, undefined, true);
          return;
        }
        const durationSec = Math.min(
          600,
          Math.max(30, Number(payload.durationSec) || 120),
        );
        this.pauseVideo(socket, undefined, true);
        if (this.intermissionTimer) {
          clearTimeout(this.intermissionTimer);
        }
        this.intermission = {
          active: true,
          endsAt: Date.now() + durationSec * 1000,
          durationSec,
          readyIds: [socket.clientId],
          startedBy: socket.clientId,
        };
        this.io.of(this.roomId).emit("REC:intermission", this.intermission);
        this.intermissionTimer = setTimeout(() => {
          this.intermission = null;
          this.intermissionTimer = undefined;
          this.io.of(this.roomId).emit("REC:intermission", {
            active: false,
            endsAt: 0,
            durationSec: 0,
            readyIds: [],
            startedBy: "",
          });
          this.playVideo(socket, undefined, true);
        }, durationSec * 1000);
      });
      socket.on("CMD:intermissionReady", () => {
        if (!this.intermission?.active) return;
        if (!this.intermission.readyIds.includes(socket.clientId)) {
          this.intermission.readyIds.push(socket.clientId);
        }
        this.io.of(this.roomId).emit("REC:intermission", this.intermission);
        const allReady =
          this.roster.length > 0 &&
          this.roster.every((u) => this.intermission!.readyIds.includes(u.id));
        if (allReady) {
          if (this.intermissionTimer) {
            clearTimeout(this.intermissionTimer);
            this.intermissionTimer = undefined;
          }
          this.intermission = null;
          this.io.of(this.roomId).emit("REC:intermission", {
            active: false,
            endsAt: 0,
            durationSec: 0,
            readyIds: [],
            startedBy: "",
          });
          this.playVideo(socket, undefined, true);
        }
      });
      // U3: Private Room Whispers (routed exclusively to sender & recipient)
      socket.on("CMD:whisper", (data: unknown) => {
        if (this.isChatDisabled || !this.checkRateLimit(socket.id, 25, 5000)) return;
        this.touchActivity();
        const payload =
          data && typeof data === "object"
            ? (data as { toId?: string; text?: string })
            : {};
        const toId = typeof payload.toId === "string" ? payload.toId.trim() : "";
        const text = typeof payload.text === "string" ? payload.text.trim() : "";
        if (!toId || !text) return;
        const whisperMsg = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fromId: socket.clientId,
          fromName: this.nameMap[socket.clientId] || socket.clientId,
          toId,
          toName: this.nameMap[toId] || toId,
          msg: text.slice(0, 1000),
          timestamp: new Date().toISOString(),
        };
        socket.emit("REC:whisper", whisperMsg);
        const targetSocketId = this.socketIdMap[toId];
        if (targetSocketId && targetSocketId !== socket.id) {
          this.io.of(this.roomId).to(targetSocketId).emit("REC:whisper", whisperMsg);
        }
      });
      // U4: Watch Roulette
      socket.on("CMD:rouletteAdd", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        const payload =
          data && typeof data === "object"
            ? (data as { title?: string; url?: string })
            : {};
        const title =
          typeof payload.title === "string" ? payload.title.trim().slice(0, 120) : "";
        const rawUrl =
          typeof payload.url === "string" ? payload.url.trim().slice(0, 2000) : "";
        const url = resolveMediaUrl(rawUrl);
        if (!title || !url) return;
        this.roulettePool = this.roulettePool.filter(
          (item) => item.clientId !== socket.clientId,
        );
        this.roulettePool.push({
          id: `${Date.now()}-${socket.clientId}`,
          clientId: socket.clientId,
          userName: this.nameMap[socket.clientId] || socket.clientId,
          title,
          url,
        });
        this.io.of(this.roomId).emit("REC:rouletteUpdate", {
          pool: this.roulettePool,
          spinning: false,
        });
      });
      socket.on("CMD:rouletteSpin", () => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        if (this.roulettePool.length === 0) return;
        const seed = Math.floor(Math.random() * 1_000_000);
        const winnerIndex = seed % this.roulettePool.length;
        this.io.of(this.roomId).emit("REC:rouletteUpdate", {
          pool: this.roulettePool,
          spinning: true,
          winnerIndex,
          seed,
          startedAt: Date.now(),
        });
      });
      socket.on("CMD:rouletteClear", () => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.roulettePool = [];
        this.io.of(this.roomId).emit("REC:rouletteUpdate", {
          pool: [],
          spinning: false,
        });
      });
      socket.on("CMD:addReaction", (data: unknown) => {
        this.touchActivity();
        this.addReaction(socket, data);
      });
      socket.on("CMD:removeReaction", (data: unknown) => {
        this.removeReaction(socket, data);
      });
      socket.on("CMD:joinVideo", () => {
        this.touchActivity();
        this.joinVideo(socket);
      });
      socket.on("CMD:leaveVideo", () => this.leaveVideo(socket));
      socket.on("CMD:joinScreenShare", (data) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.touchActivity();
        this.joinScreenSharing(socket, data);
      });
      socket.on("CMD:userMute", (data: unknown) =>
        this.setUserMute(socket, data),
      );
      socket.on("CMD:leaveScreenShare", () => this.leaveScreenSharing(socket));
      socket.on("CMD:startVBrowser", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.touchActivity();
        this.startVBrowser(socket, data).catch((e: any) =>
          console.warn("startVBrowser failed:", e?.message ?? e),
        );
      });
      socket.on("CMD:stopVBrowser", () => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.stopVBrowser().catch((e: any) =>
          console.warn("stopVBrowser failed:", e?.message ?? e),
        );
      });
      socket.on("CMD:changeController", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          return;
        }
        this.changeController(String(data));
      });
      socket.on("CMD:subtitle", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          socket.emit("REC:subtitle", this.subtitle);
          return;
        }
        this.touchActivity();
        this.addSubtitles(String(data));
      });
      socket.on("CMD:lock", async (data: unknown) => {
        try {
          if (!(await this.canModerateRoom(socket))) {
            this.rejectModeration(socket, "Only the host can lock or unlock room controls.");
            return;
          }
          await this.lockRoom(socket, data);
        } catch (e) {
          console.warn("CMD:lock failed:", e);
        }
      });
      socket.on("CMD:askHost", () => {
        socket.emit("REC:host", this.getHostState());
      });
      socket.on("CMD:getRoomState", () => this.getRoomState(socket));
      socket.on("CMD:setRoomState", async (data: unknown) => {
        try {
          if (!(await this.canModerateRoom(socket))) {
            this.rejectModeration(socket);
            this.getRoomState(socket);
            return;
          }
          await this.setRoomState(socket, data);
        } catch (e) {
          console.warn("CMD:setRoomState failed:", e);
        }
      });
      socket.on("CMD:setRoomOwner", async (data: unknown) => {
        try {
          if (!(await this.canModerateRoom(socket))) {
            this.rejectModeration(socket);
            return;
          }
          await this.setRoomOwner(socket, data);
        } catch (e) {
          console.warn("CMD:setRoomOwner failed:", e);
        }
      });
      socket.on("CMD:terminateRoom", async () => {
        try {
          if (!(await this.canModerateRoom(socket))) {
            this.rejectModeration(socket, "Only the room host can end the party.");
            return;
          }
          if (this.onTerminate) {
            await this.onTerminate();
          }
        } catch (e) {
          console.warn("CMD:terminateRoom failed:", e);
        }
      });
      socket.on("CMD:playlistNext", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          socket.emit("playlist", this.playlist);
          return;
        }
        this.touchActivity();
        this.playlistNext(data);
      });
      socket.on("CMD:playlistAdd", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          socket.emit("playlist", this.playlist);
          return;
        }
        if (typeof data === "string") {
          this.touchActivity();
          this.playlistAdd(socket, resolveMediaUrl(data));
        }
      });
      socket.on("CMD:playlistMove", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          socket.emit("playlist", this.playlist);
          return;
        }
        this.playlistMove(data);
      });
      socket.on("CMD:playlistDelete", (data: unknown) => {
        if (!this.canControlPlayback(socket)) {
          this.rejectPlaybackControl(socket);
          socket.emit("playlist", this.playlist);
          return;
        }
        const idx = Number(data);
        if (Number.isInteger(idx)) {
          this.playlistDelete(idx);
        }
      });
      socket.on("CMD:kickUser", async (data: unknown) => {
        try {
          if (!(await this.canModerateRoom(socket))) {
            this.rejectModeration(socket);
            return;
          }
          const kickedName = await this.kickUser(data);
          if (kickedName) {
            socket.emit("successMessage", `${kickedName} was kicked from the room.`);
          }
        } catch (e) {
          console.warn("CMD:kickUser failed:", e);
        }
      });
      socket.on("CMD:deleteChatMessages", async (data: unknown) => {
        try {
          if (!(await this.canModerateRoom(socket))) {
            this.rejectModeration(socket);
            return;
          }
          await this.deleteChatMessages(data);
        } catch (e) {
          console.warn("CMD:deleteChatMessages failed:", e);
        }
      });
      socket.on("CMD:deleteOwnChatMessage", (data: unknown) => {
        if (this.checkRateLimit(socket.id, 30, 5000)) {
          this.deleteOwnChatMessage(socket, data);
        }
      });
      socket.on("CMD:editChatMessage", (data: unknown) => {
        if (!this.isChatDisabled && this.checkRateLimit(socket.id, 30, 5000)) {
          this.editChatMessage(socket, data);
        }
      });
      socket.on("CMD:chatSeen", () => {
        this.markChatSeen(socket);
      });

      socket.on("signal", (data: unknown) =>
        this.sendSignal(socket, data, "signal"),
      );
      socket.on("signalSS", (data: unknown) =>
        this.sendSignal(socket, data, "signalSS"),
      );

      socket.on("disconnect", () => this.onDisconnect(socket));
    });
  }

  public serialize = () => {
    // Get the set of IDs with messages in chat
    // Only serialize roster and picture ID for those people, to save space
    const chatIDs = new Set(this.chat.map((msg) => msg.id));
    const abbrNameMap: StringDict = {};
    Object.keys(this.nameMap).forEach((id) => {
      if (chatIDs.has(id)) {
        abbrNameMap[id] = this.nameMap[id];
      }
    });
    const abbrPictureMap: StringDict = {};
    Object.keys(this.pictureMap).forEach((id) => {
      if (chatIDs.has(id)) {
        abbrPictureMap[id] = this.pictureMap[id];
      }
    });
    return JSON.stringify({
      video: this.video,
      videoTS: this.videoTS,
      subtitle: this.subtitle,
      playbackRate: this.playbackRate,
      paused: this.paused,
      chat: this.chat,
      nameMap: abbrNameMap,
      pictureMap: abbrPictureMap,
      vBrowser: this.vBrowser,
      lock: this.lock,
      creator: this.creator,
      creatorUid: this.creatorUid,
      playlist: this.playlist,
      loop: this.loop,
      controlMode: this.controlMode,
      cohosts: Array.from(this.cohosts),
      hostClientId: this.hostClientId,
    });
  };

  private deserialize = (roomData: string) => {
    const roomObj = JSON.parse(roomData);
    this.video = roomObj.video;
    this.videoTS = roomObj.videoTS;
    if (roomObj.subtitle) {
      this.subtitle = roomObj.subtitle;
    }
    if (roomObj.paused) {
      this.paused = roomObj.paused;
    }
    if (roomObj.chat) {
      this.chat = roomObj.chat;
    }
    if (roomObj.nameMap) {
      this.nameMap = roomObj.nameMap;
    }
    if (roomObj.pictureMap) {
      this.pictureMap = roomObj.pictureMap;
    }
    if (roomObj.vBrowser) {
      this.vBrowser = roomObj.vBrowser;
    }
    if (roomObj.lock) {
      this.lock = roomObj.lock;
    }
    if (roomObj.creator) {
      this.creator = roomObj.creator;
    }
    if (roomObj.creatorUid) {
      this.creatorUid = roomObj.creatorUid;
    }
    if (roomObj.playlist) {
      this.playlist = roomObj.playlist;
    }
    if (roomObj.playbackRate) {
      this.playbackRate = roomObj.playbackRate;
    }
    if (roomObj.loop) {
      this.loop = roomObj.loop;
    }
    // Co-host permissions and the playback control mode must survive a room
    // restore, otherwise a restart silently puts everyone back to "everyone".
    if (
      roomObj.controlMode === "host" ||
      roomObj.controlMode === "cohosts" ||
      roomObj.controlMode === "everyone"
    ) {
      this.controlMode = roomObj.controlMode;
    } else if (roomObj.lock) {
      this.controlMode = "host";
    }
    if (Array.isArray(roomObj.cohosts)) {
      this.cohosts = new Set(
        roomObj.cohosts.filter((id: unknown): id is string => typeof id === "string"),
      );
    }
    if (typeof roomObj.hostClientId === "string") {
      this.hostClientId = roomObj.hostClientId;
    }
  };

  public saveRoom = async () => {
    if (postgres) {
      try {
        const roomString = this.serialize();
        await postgres.query(
          `UPDATE room SET
          "lastUpdateTime" = $1, data = $2
          WHERE "roomId" = $3`,
          [this.lastUpdateTime ?? new Date(), roomString, this.roomId],
        );
        this.isDirty = false;
      } catch (e) {
        console.warn(e);
      }
    } else {
      this.isDirty = false;
    }
  };

  public destroy = () => {
    // Prevent any pending tsInterval ticks from emitting after destruction
    this.preventTSUpdate = true;
    if (this.tsInterval) {
      clearInterval(this.tsInterval);
      this.tsInterval = undefined;
    }
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = undefined;
    }
    if (this.intermissionTimer) {
      clearTimeout(this.intermissionTimer);
      this.intermissionTimer = undefined;
    }
    this.vBrowserQueue = undefined;
    try {
      this.io.of(this.roomId).removeAllListeners();
    } catch { }
  };

  public getRosterForStats = () => {
    return this.roster.map((p) => ({
      id: p.id,
      name: this.nameMap[p.id] || p.id,
      ts: this.tsMap[p.id],
      // TODO this will not work behind nginx reverse proxy, pass it and read from X-Real-IP instead
      // socket.handshake.headers["x-real-ip"]
      // ip: this.io.of(this.roomId).sockets.get(p.id)?.request?.socket
      //   ?.remoteAddress,
    }));
  };

  protected getSharerId = (): string => {
    let sharerId = "";
    if (this.video?.startsWith("screenshare://")) {
      sharerId = this.video?.slice("screenshare://".length).split("@")[0];
    } else if (this.video?.startsWith("fileshare://")) {
      sharerId = this.video?.slice("fileshare://".length).split("@")[0];
    }
    return sharerId;
  };

  protected getRosterForApp = (): User[] => {
    return this.roster.map((p) => {
      return {
        ...p,
        isScreenShare: p.id === this.getSharerId(),
      };
    });
  };

  private getHostState = (): HostState => {
    return {
      video: this.video ?? "",
      videoTS: this.videoTS,
      subtitle: this.subtitle,
      playbackRate: this.playbackRate,
      paused: this.paused,
      isVBrowserLarge: Boolean(this.vBrowser && this.vBrowser.large),
      controller: this.vBrowser?.controllerClient ?? "",
      loop: this.loop,
      mediaVersion: this.mediaVersion,
      hostClientId: this.hostClientId,
    };
  };

  public stopVBrowserInternal = async () => {
    const assignTime = this.vBrowser && this.vBrowser.assignTime;
    const id = this.vBrowser?.id;
    const provider = this.vBrowser?.provider;
    const isLarge = this.vBrowser?.large ?? false;
    const region = this.vBrowser?.region ?? "";
    const uid = this.vBrowser?.creatorUID ?? "";
    this.vBrowser = undefined;
    this.vBrowserReleaseAttempts = 0;
    this.cmdHost(null, "", undefined, true);
    // Force a save because this might change in unattended rooms
    this.lastUpdateTime = new Date();
    this.saveRoom();
    if (redis && assignTime) {
      try {
        await redis.lpush("vBrowserSessionMS", Date.now() - assignTime);
        await redis.ltrim("vBrowserSessionMS", 0, 19);
      } catch { }
    }

    if (id) {
      try {
        if (stateless) {
          await stateless.terminateVM(id);
        } else {
          await axios.post(
            "http://localhost:" + config.VMWORKER_PORT + "/releaseVM",
            {
              provider,
              isLarge,
              region,
              id,
              roomId: this.roomId,
            },
          );
        }
      } catch (e) {
        console.warn(e);
      }
    }
  };

  private cmdHost = (socket: Socket | null, data: string, initialTS?: number, skipPlaylistNext = false) => {
    if (data && data.length > 50000) {
      return;
    }
    this.video = data;
    this.mediaVersion += 1;
    this.videoTS = typeof initialTS === "number" && Number.isFinite(initialTS) && initialTS >= 0 ? initialTS : 0;
    this.paused = false;
    this.subtitle = "";
    this.loop = false;
    this.playbackRate = 1;
    this.tsMap = {};
    this.bufferingClients.clear();
    this.pausedForBuffering = false;
    this.recentReactions = [];
    this.hotMoments = [];
    this.preventTSUpdate = true;
    setTimeout(() => (this.preventTSUpdate = false), 1000);
    this.io.of(this.roomId).emit("REC:buffering", { users: [] });
    this.io.of(this.roomId).emit("REC:hotMoments", []);
    this.io.of(this.roomId).emit("REC:tsMap", this.tsMap);
    this.io.of(this.roomId).emit("REC:host", this.getHostState());
    if (socket && data) {
      const chatMsg = { id: socket.clientId, cmd: "host", msg: data };
      this.addChatMessage(socket, chatMsg);
    }
    if (data === "" && !skipPlaylistNext) {
      this.playlistNext(null);
    }
    // The room video is changing so remove room from vbrowser queue
    this.vBrowserQueue = undefined;
    // Resend the roster (updates screenshare state etc)
    this.io.of(this.roomId).emit("roster", this.getRosterForApp());
  };

  public addChatMessage = (socket: Socket | null, chatMsg: ChatMessageBase) => {
    if (this.isChatDisabled && !chatMsg.cmd) {
      return;
    }
    const chatWithTime: ChatMessage = {
      ...chatMsg,
      timestamp: new Date().toISOString(),
      videoTS: socket?.clientId ? this.tsMap[socket.clientId] : undefined,
    };
    if (socket?.isSub) {
      chatWithTime.isSub = true;
    }
    this.chat.push(chatWithTime);
    this.chat = this.chat.splice(-100);
    this.io.of(this.roomId).emit("REC:chat", chatWithTime);
  };

  private changeUserName = (socket: Socket, data: string) => {
    if (!data) {
      return;
    }
    if (data && data.length > 50) {
      return;
    }
    this.nameMap[socket.clientId] = data;
    this.io.of(this.roomId).emit("REC:nameMap", this.nameMap);
  };

  private changeUserPicture = (socket: Socket, data: string) => {
    if (data && data.length > 10000) {
      return;
    }
    if (data && !data.startsWith("https://") && !data.startsWith("/")) {
      return;
    }
    this.pictureMap[socket.clientId] = data;
    this.io.of(this.roomId).emit("REC:pictureMap", this.pictureMap);
  };

  private startHosting = async (socket: Socket, data: string) => {
    if (this.vBrowser) {
      socket.emit(
        "errorMessage",
        `Can't update the video while vbrowser is running`,
      );
      return;
    }
    data = resolveMediaUrl(data);
    if (
      this.video &&
      this.video !== data &&
      (this.video.startsWith("magnet:") || this.video.includes("torrent="))
    ) {
      const oldHash = this.video.match(/btih:([a-fA-F0-9]{40}|[A-Za-z2-7]{32})/i)?.[1]?.toLowerCase();
      const newHash = data?.match(/btih:([a-fA-F0-9]{40}|[A-Za-z2-7]{32})/i)?.[1]?.toLowerCase();
      if (!oldHash || oldHash !== newHash) {
        removeTorrent(this.video, "media switched");
      }
    }
    redisCount("urlStarts");
    if (config.STREAM_PATH && data?.startsWith(config.STREAM_PATH)) {
      redisCount("streamStarts");
    }
    // If a reddit URL, extract video URL
    let parsedRedditUrl: URL | null = null;
    try {
      parsedRedditUrl = data ? new URL(data) : null;
    } catch {
      parsedRedditUrl = null;
    }
    if (
      parsedRedditUrl &&
      parsedRedditUrl.protocol === "https:" &&
      (parsedRedditUrl.hostname === "www.reddit.com" ||
        parsedRedditUrl.hostname === "old.reddit.com" ||
        parsedRedditUrl.hostname === "reddit.com")
    ) {
      let cleanUrl = data.endsWith("/") ? data.slice(0, -1) : data;
      cleanUrl = cleanUrl + ".json";
      const safeTarget = await validateSafeExternalUrl(cleanUrl);
      if (safeTarget) {
        const resp = await axios.get(safeTarget.url.toString(), {
          httpAgent: safeTarget.httpAgent,
          httpsAgent: safeTarget.httpsAgent,
          maxRedirects: 0,
          timeout: 8000,
        });
        const json = resp.data;
        let reddit_m3u8 =
          json?.[0]?.data?.children?.[0]?.data?.secure_media?.reddit_video
            ?.hls_url;
        let reddit_mp4 =
          json?.[0]?.data?.children?.[0]?.data?.secure_media?.reddit_video
            ?.fallback_url;
        // prefer reddit m3u8 streams over the mp4 links as the m3u8 streams contain audio.
        data = reddit_m3u8 || reddit_mp4 || data;
      }
    } else if (
      data?.startsWith("https://www.twitch.tv") ||
      data?.startsWith("https://twitch.tv")
    ) {
      try {
        // Extract m3u8 data
        // Note this won't work directly since Twitch will reject requests from the wrong origin--need to proxy the m3u8 playlist
        const channel = data.split("/").slice(-1)[0];
        const isStream = isNaN(Number(channel));
        let streams = [];
        if (isStream) {
          streams = await twitch.getStream(channel);
        } else {
          streams = await twitch.getVod(channel);
        }
        // console.log(streams);
        const target =
          streams.find((str: any) => str.quality.includes("(source)")) ||
          streams[0];
        const parsed = new URL(target?.url);
        const newUrl = new URL(config.TWITCH_PROXY_PATH);
        newUrl.pathname = "/proxy" + parsed.pathname;
        newUrl.searchParams.set("host", parsed.host);
        newUrl.searchParams.set("displayName", data);
        newUrl.search = newUrl.searchParams.toString();
        data = newUrl.toString();
      } catch (e) {
        console.warn(e);
      }
    } else if (data?.startsWith("magnet:") || data?.includes("/stream?torrent=")) {
      const match = data.match(/fileIndex=(\d+)/);
      const fileIndex = match ? match[1] : undefined;
      const ssMatch = data.match(/[&?]ss=([\d.]+)/);
      const ssParam = ssMatch ? `&ss=${ssMatch[1]}` : "";
      let cleanMagnet = data;
      if (data.includes("/stream?torrent=")) {
        cleanMagnet = data.replace(/^.*\/stream\?torrent=/, "");
        cleanMagnet = cleanMagnet
          .replace(/[&?](?:fileIndex=\d+|ss=[\d.]+|format=[a-z0-9]+|raw=1)/gi, "")
          .replace(/%26(?:fileIndex%3D\d+|ss%3D[\d.]+|format%3D[a-z0-9]+|raw%3D1)/gi, "");
        try {
          cleanMagnet = decodeURIComponent(cleanMagnet);
        } catch { }
      } else {
        cleanMagnet = data.replace(/[&?]fileIndex=\d+/g, "");
      }

      const initialTS = ssMatch ? Number(ssMatch[1]) || 0 : 0;
      if (fileIndex != null) {
        data = `/stream?torrent=${encodeURIComponent(cleanMagnet)}&fileIndex=${fileIndex}${ssParam}`;
        this.cmdHost(socket, data, initialTS);
        return;
      } else {
        // Multi-episode season pack auto-queue:
        // Host immediately so the player starts buffering the primary stream with 0ms latency!
        data = `/stream?torrent=${encodeURIComponent(cleanMagnet)}${ssParam}`;
        this.cmdHost(socket, data, initialTS);

        // Resolve multi-episode season packs in the background asynchronously
        (async () => {
          try {
            const torrent = await getOrAddTorrent(cleanMagnet);
            if (torrent && torrent.files && torrent.files.length > 0) {
              const episodes = getPlayableEpisodeFiles(torrent.files);
              if (episodes.length > 1) {
                // Queue episodes 2..N into room playlist
                const queueEpisodes = episodes.slice(1).map((ep, idx) => {
                  let epName = ep.name
                    .replace(/\.(mkv|mp4|webm|avi|mov|flv|ts)$/i, "")
                    // eslint-disable-next-line security/detect-unsafe-regex -- bounded: label <=63 chars, <=4 labels
                    .replace(/^(?:\[[^\]]{1,100}\]|\([^\)]{1,100}\)|(?:www\.)?[a-z0-9-]{1,63}(?:\.[a-z]{2,8}){1,4})\s*[-_–—:]*\s*/gi, "")
                    .replace(/\b(?:1TamilMV|TamilMV|TamilBlasters|TamilRockers|TamilYogi|Movierulz|Bolly4u|KatmovieHD|Vegamovies|YTS|YIFY|PSA|GalaxyRG|TGx|ETRG|RARBG|Extratorrent|TorrentCounter|Cinemavilla|Kuttymovies|Pagalworld|PaglaMovies|Isaimini|MadrasRockers|MalluMv|JioRockers|BalaRockers|1TamilBlasters|capital)\b\s*[-_–—:]*\s*/gi, "")
                    .replace(/[\._\-]/g, " ")
                    .replace(/\s+/g, " ")
                    .trim();
                  return {
                    name: epName || `Episode ${idx + 2}`,
                    channel: "🧲 Next Episode",
                    duration: 0,
                    url: `/stream?torrent=${encodeURIComponent(cleanMagnet)}&fileIndex=${ep.index}`,
                    type: "magnet" as const,
                  };
                });
                this.playlist = queueEpisodes;
                this.io.of(this.roomId).emit("playlist", this.playlist);
              }
            }
          } catch (e) {
            console.warn("[Multi-Episode AutoQueue]:", e);
          }
        })();
        return;
      }
    }
    this.cmdHost(socket, data);
  };

  private playlistNext = (raw: unknown) => {
    const data = raw ? String(raw) : null;
    // Clients may pass the URL that should be the current one.
    // If we've already advanced the playlist, we can ignore duplicate calls
    if (
      data &&
      this.video &&
      data !== this.video &&
      getYoutubeVideoID(data) !== getYoutubeVideoID(this.video)
    ) {
      // Validation didn't match
      return;
    }
    const next = this.playlist.shift();
    this.io.of(this.roomId).emit("playlist", this.playlist);
    if (next) {
      this.cmdHost(null, next.url);
    }
  };

  public playlistAdd = async (socket: Socket | null, data: string) => {
    if (data && data.length > 20000) {
      return;
    }
    redisCount("playlistAdds");
    const youtubeVideoId = getYoutubeVideoID(data);
    const isMag = data.startsWith("magnet:") || data.includes("/stream?torrent=");
    if (isMag && !data.includes("fileIndex=")) {
      try {
        let cleanMagnet = data;
        if (data.includes("/stream?torrent=")) {
          cleanMagnet = data.replace(/^.*\/stream\?torrent=/, "");
          cleanMagnet = cleanMagnet.replace(/[&?]fileIndex=\d+/g, "").replace(/%26fileIndex%3D\d+/g, "");
          try {
            cleanMagnet = decodeURIComponent(cleanMagnet);
          } catch { }
        } else {
          cleanMagnet = data.replace(/[&?]fileIndex=\d+/g, "");
        }
        const torrentPromise = getOrAddTorrent(cleanMagnet);
        const timeoutPromise = new Promise<null>((r) => setTimeout(() => r(null), 8000));
        const torrent = await Promise.race([torrentPromise, timeoutPromise]);
        if (torrent && torrent.files && torrent.files.length > 0) {
          const episodes = getPlayableEpisodeFiles(torrent.files);
          if (episodes.length > 1) {
            const queueEpisodes = episodes.map((ep, idx) => {
              let epName = ep.name
                .replace(/\.(mkv|mp4|webm|avi|mov|flv|ts)$/i, "")
                // eslint-disable-next-line security/detect-unsafe-regex -- bounded: label <=63 chars, <=4 labels
                .replace(/^(?:\[[^\]]{1,100}\]|\([^\)]{1,100}\)|(?:www\.)?[a-z0-9-]{1,63}(?:\.[a-z]{2,8}){1,4})\s*[-_–—:]*\s*/gi, "")
                .replace(/\b(?:1TamilMV|TamilMV|TamilBlasters|TamilRockers|TamilYogi|Movierulz|Bolly4u|KatmovieHD|Vegamovies|YTS|YIFY|PSA|GalaxyRG|TGx|ETRG|RARBG|Extratorrent|TorrentCounter|Cinemavilla|Kuttymovies|Pagalworld|PaglaMovies|Isaimini|MadrasRockers|MalluMv|JioRockers|BalaRockers|1TamilBlasters|capital)\b\s*[-_–—:]*\s*/gi, "")
                .replace(/[\._\-]/g, " ")
                .replace(/\s+/g, " ")
                .trim();
              return {
                name: epName || `Episode ${idx + 1}`,
                channel: "🧲 Next Episode",
                duration: 0,
                url: `/stream?torrent=${encodeURIComponent(cleanMagnet)}&fileIndex=${ep.index}`,
                type: "magnet" as const,
              };
            });
            this.playlist.push(...queueEpisodes);
            this.io.of(this.roomId).emit("playlist", this.playlist);
            const clientId = socket?.clientId;
            if (clientId) {
              const chatMsg = {
                id: clientId,
                cmd: "playlistAdd",
                msg: `${queueEpisodes.length} episodes queued`,
              };
              this.addChatMessage(socket, chatMsg);
            }
            if (!this.video) {
              this.playlistNext(null);
            }
            return;
          }
        }
      } catch (e) {
        console.warn("[playlistAdd Multi-Episode warning]:", e);
      }
    }
    let magnetName = data;
    if (isMag) {
      const dnMatch = data.match(/[?&]dn=([^&]+)/);
      if (dnMatch && dnMatch[1]) {
        try {
          magnetName = decodeURIComponent(dnMatch[1].replace(/\+/g, " "));
        } catch {
          magnetName = dnMatch[1];
        }
      }
      magnetName = magnetName.replace(/\.(mkv|mp4|webm|avi|mov|flv|m4v|ts)$/i, "");
      // eslint-disable-next-line security/detect-unsafe-regex -- bounded: label <=63 chars, <=4 labels
      magnetName = magnetName.replace(/^(?:\[[^\]]{1,100}\]|\([^\)]{1,100}\)|(?:www\.)?[a-z0-9-]{1,63}(?:\.[a-z]{2,8}){1,4})\s*[-_–—:]*\s*/gi, "");
      magnetName = magnetName
        .replace(/\b(?:1TamilMV|TamilMV|TamilBlasters|TamilRockers|TamilYogi|Movierulz|Bolly4u|KatmovieHD|Vegamovies|YTS|YIFY|PSA|GalaxyRG|TGx|ETRG|RARBG|Extratorrent|TorrentCounter|Cinemavilla|Kuttymovies|Pagalworld|PaglaMovies|Isaimini|MadrasRockers|MalluMv|JioRockers|BalaRockers|1TamilBlasters|capital)\b\s*[-_–—:]*\s*/gi, "");
      magnetName = magnetName.replace(/[\._\-]/g, " ").replace(/\s+/g, " ").trim();
    }
    const item = {
      name: isMag ? magnetName : data,
      channel: isMag ? "🧲 Torrent Stream" : "Video URL",
      duration: 0,
      url: isMag ? `/stream?torrent=${encodeURIComponent(data)}` : data,
      type: isMag || data.includes("/stream?torrent=magnet") ? "magnet" : "file",
    };
    let video: PlaylistVideo | null = null;
    try {
      if (youtubeVideoId) {
        video = await fetchYoutubeVideo(youtubeVideoId);
      }
    } catch (e) {
      // Failed to fetch YouTube video info but can still add the URL
      console.warn(e);
    }
    if (video) {
      this.playlist.push(video);
    } else {
      this.playlist.push(item);
    }
    this.io.of(this.roomId).emit("playlist", this.playlist);
    const clientId = socket?.clientId;
    if (clientId) {
      const chatMsg = {
        id: clientId,
        cmd: "playlistAdd",
        msg: data,
      };
      this.addChatMessage(socket, chatMsg);
    }
    if (!this.video) {
      this.playlistNext(null);
    }
  };

  private playlistDelete = (index: number) => {
    if (Number.isInteger(index) && index >= 0 && index < this.playlist.length) {
      this.playlist.splice(index, 1);
      this.io.of(this.roomId).emit("playlist", this.playlist);
    }
  };

  private playlistMove = (raw: unknown) => {
    const data = raw as { index: number; toIndex: number };
    if (!data) {
      return;
    }
    const { index, toIndex } = data;
    if (
      Number.isInteger(index) &&
      Number.isInteger(toIndex) &&
      index >= 0 &&
      index < this.playlist.length &&
      toIndex >= 0 &&
      toIndex < this.playlist.length
    ) {
      const items = this.playlist.splice(index, 1);
      this.playlist.splice(toIndex, 0, items[0]);
      this.io.of(this.roomId).emit("playlist", this.playlist);
    }
  };

  private playVideo = (socket: Socket, time?: number, includeSender = false) => {
    if (typeof time === "number" && Number.isFinite(time) && time >= 0) {
      this.videoTS = time;
      this.tsMap[socket.clientId] = time;
    }
    if (includeSender) {
      this.io.of(this.roomId).emit("REC:play", { video: this.video, time });
    } else {
      socket.broadcast.emit("REC:play", { video: this.video, time });
    }
    const chatMsg = {
      id: socket.clientId,
      cmd: "play",
      msg: (time ?? this.tsMap[socket.clientId])?.toString(),
    };
    this.paused = false;
    this.addChatMessage(socket, chatMsg);
  };

  private pauseVideo = (socket: Socket, time?: number, includeSender = false) => {
    if (typeof time === "number" && Number.isFinite(time) && time >= 0) {
      this.videoTS = time;
      this.tsMap[socket.clientId] = time;
    }
    if (includeSender) {
      this.io.of(this.roomId).emit("REC:pause", { time });
    } else {
      socket.broadcast.emit("REC:pause", { time });
    }
    const chatMsg = {
      id: socket.clientId,
      cmd: "pause",
      msg: (time ?? this.tsMap[socket.clientId])?.toString(),
    };
    this.paused = true;
    if (
      time === undefined &&
      socket?.clientId &&
      typeof this.tsMap[socket.clientId] === "number" &&
      this.tsMap[socket.clientId] > 0
    ) {
      this.videoTS = this.tsMap[socket.clientId];
    }
    this.addChatMessage(socket, chatMsg);
  };

  private seekVideo = (socket: Socket, data: { time: number; seekId?: string } | number) => {
    if (typeof data === "number") {
      if (String(data).length > 100) return;
      this.videoTS = data;
      socket.broadcast.emit("REC:seek", { time: data, seekId: `seek-${Date.now()}-${Math.random().toString(36).slice(2)}` });
      const chatMsg = { id: socket.clientId, cmd: "seek", msg: data?.toString() };
      this.addChatMessage(socket, chatMsg);
      return;
    }
    const { time, seekId } = data;
    if (String(time).length > 100) return;
    this.videoTS = time;
    const newSeekId = seekId || `seek-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    socket.broadcast.emit("REC:seek", { time, seekId: newSeekId });
    const chatMsg = { id: socket.clientId, cmd: "seek", msg: time?.toString() };
    this.addChatMessage(socket, chatMsg);
  };

  private setPlaybackRate = (socket: Socket, data: number) => {
    if (String(data).length > 100) {
      return;
    }
    this.playbackRate = Number(data);
    this.io.of(this.roomId).emit("REC:playbackRate", Number(data));
    const chatMsg = {
      id: socket.clientId,
      cmd: "playbackRate",
      msg: data?.toString(),
    };
    this.addChatMessage(socket, chatMsg);
  };

  private setLoop = (data: boolean) => {
    if (String(data).length > 100) {
      return;
    }
    this.loop = data;
    this.io.of(this.roomId).emit("REC:loop", data);
  };

  private setTimestamp = (socket: Socket, data: number) => {
    if (String(data).length > 100) {
      return;
    }
    // Prevent lagging TS updates from the old video from messing up our timestamps
    if (this.preventTSUpdate) {
      return;
    }
    // Only the host may move the room's clock. A guest who scrubs locally still
    // reports their own offset (tsMap below) but can no longer pull everyone to
    // their position - that was the hole left by the first host-check pass.
    const isHost =
      (Boolean(this.hostClientId) && socket.clientId === this.hostClientId) ||
      (Boolean(this.creatorUid) &&
        (socket.uid === this.creatorUid || socket.clientId === this.creatorUid));
    if (isHost && (data < 0 || data > this.videoTS || this.roster.length <= 1)) {
      this.videoTS = data;
    }
    if (this.paused) {
      this.tsMap[socket.clientId] = data;
    } else {
      // Project forward to the next tsInterval emit (~1s after lastTsMap) using current playbackRate
      const timeSinceTsMap = Math.max(0, Math.min(1500, Date.now() - this.lastTsMap));
      const rate = typeof this.playbackRate === "number" && this.playbackRate > 0 ? this.playbackRate : 1;
      this.tsMap[socket.clientId] = data + ((1000 - timeSinceTsMap) / 1000) * rate;
    }
  };

  private isValidChatMessage = (msg: string | undefined) => {
    return Boolean(msg && msg.length <= 10000);
  };

  private sendChatMessage = (socket: Socket, raw: unknown) => {
    // Support legacy string and V2 object chat payloads.
    const payload = typeof raw === "string" ? { msg: raw } : raw;
    if (!payload || typeof payload !== "object") {
      return;
    }

    // Validate supported fields.
    const data = payload as Record<string, unknown>;
    const msg = typeof data.msg === "string" ? data.msg : undefined;
    const replyToId =
      typeof data.replyToId === "string" ? data.replyToId : undefined;
    const replyToTimestamp =
      typeof data.replyToTimestamp === "string"
        ? data.replyToTimestamp
        : undefined;

    if (!msg || !this.isValidChatMessage(msg)) {
      return;
    }

    // Require both reply fields or neither.
    if (Boolean(replyToId) !== Boolean(replyToTimestamp)) {
      return;
    }

    const baseMsg: ChatMessageBase = { id: socket.clientId, msg };
    const emitChatMessage = (chatMsg: ChatMessageBase) => {
      redisCount("chatMessages");
      this.addChatMessage(socket, chatMsg);
    };

    // No reply metadata -> regular message.
    if (!replyToId || !replyToTimestamp) {
      emitChatMessage(baseMsg);
      return;
    }

    const target = this.chat.find(
      (m) => m.id === replyToId && m.timestamp === replyToTimestamp,
    );
    // Missing target -> fall back to regular message.
    if (!target) {
      emitChatMessage(baseMsg);
      return;
    }

    emitChatMessage({
      ...baseMsg,
      replyToId,
      replyToTimestamp,
      replyToUserId: replyToId,
      replyToMsg: target.msg || "",
    });
  };

  private addReaction = (socket: Socket, raw: unknown) => {
    const data = raw as { value: string; msgId: string; msgTimestamp: string };
    if (!data || !data.value || !data.msgId || !data.msgTimestamp) {
      return;
    }
    // Emojis can be multiple bytes / ZWJ compound
    if (data.value.length > 32) {
      return;
    }
    const msg = this.chat.find(
      (m) => m.id === data.msgId && m.timestamp === data.msgTimestamp,
    );
    if (!msg) {
      return;
    }
    // Reject keys that collide with Object.prototype (e.g. "constructor",
    // "__proto__"): they resolve to non-arrays and crash this handler.
    if (data.value in Object.prototype) {
      return;
    }
    msg.reactions = msg.reactions || {};
    msg.reactions[data.value] = msg.reactions[data.value] || [];

    if (!msg.reactions[data.value].includes(socket.clientId)) {
      msg.reactions[data.value].push(socket.clientId);
      const reaction: Reaction = { user: socket.clientId, ...data };
      redisCount("addReaction");
      this.io.of(this.roomId).emit("REC:addReaction", reaction);
    }
  };

  private removeReaction = (socket: Socket, raw: unknown) => {
    const data = raw as { value: string; msgId: string; msgTimestamp: string };
    if (!data || !data.value || !data.msgId || !data.msgTimestamp) {
      return;
    }
    // Emojis can be multiple bytes / ZWJ compound
    if (data.value.length > 32) {
      return;
    }
    const msg = this.chat.find(
      (m) => m.id === data.msgId && m.timestamp === data.msgTimestamp,
    );
    if (!msg || !msg.reactions?.[data.value]) {
      return;
    }
    // Same prototype-key guard as addReaction: these are not arrays.
    if (data.value in Object.prototype) {
      return;
    }
    msg.reactions[data.value] = msg.reactions[data.value].filter(
      (id) => id !== socket.clientId,
    );
    const reaction: Reaction = { user: socket.clientId, ...data };
    this.io.of(this.roomId).emit("REC:removeReaction", reaction);
  };

  private joinVideo = async (socket: Socket) => {
    const match = this.roster.find((user) => user.id === socket.clientId);
    if (match) {
      match.isVideoChat = true;
      redisCount("videoChatStarts");
    }
    this.io.of(this.roomId).emit("roster", this.getRosterForApp());
  };

  private leaveVideo = async (socket: Socket) => {
    const match = this.roster.find((user) => user.id === socket.clientId);
    if (match) {
      match.isVideoChat = false;
    }
    this.io.of(this.roomId).emit("roster", this.getRosterForApp());
  };

  private setUserMute = (socket: Socket, raw: unknown) => {
    const data = raw as { isMuted: boolean };
    if (!data) {
      return;
    }
    const match = this.roster.find((user) => user.id === socket.clientId);
    if (match) {
      match.isMuted = data.isMuted;
    }
    this.io.of(this.roomId).emit("roster", this.getRosterForApp());
  };

  private joinScreenSharing = (socket: Socket, raw: unknown) => {
    const data = raw as { file: boolean; mediasoup?: boolean };
    if (!data) {
      return;
    }
    const sharer = this.getRosterForApp().find((user) => user.isScreenShare);
    if (sharer) {
      // Someone's already sharing
      socket.emit(
        "errorMessage",
        "There is already an active share in this room",
      );
      return;
    }
    let mediasoupSuffix = "";
    if (data?.mediasoup) {
      // TODO validate the user has permissions to ask for a mediasoup
      // TODO set up the room on the remote server rather than letting the remote server create
      mediasoupSuffix =
        "@" + config.MEDIASOUP_SERVER + "/" + crypto.randomUUID();
      redisCount("mediasoupStarts");
    }
    if (data && data.file) {
      this.cmdHost(socket, "fileshare://" + socket.clientId + mediasoupSuffix);
      redisCount("fileShareStarts");
    } else {
      this.cmdHost(
        socket,
        "screenshare://" + socket.clientId + mediasoupSuffix,
      );
      redisCount("screenShareStarts");
    }
    this.io.of(this.roomId).emit("roster", this.getRosterForApp());
  };

  private leaveScreenSharing = (socket: Socket) => {
    const sharer = this.getRosterForApp().find((user) => user.isScreenShare);
    if (!sharer || sharer?.id !== socket.clientId) {
      socket.emit("errorMessage", "Not the active sharer");
      return;
    }
    this.cmdHost(socket, "", undefined, true);
    this.io.of(this.roomId).emit("roster", this.getRosterForApp());
  };

  private startVBrowser = async (socket: Socket, raw: unknown) => {
    if (this.startingVBrowser || this.vBrowser || this.vBrowserQueue) {
      socket.emit("errorMessage", "A virtual browser is already starting or running.");
      return;
    }
    this.startingVBrowser = true;
    try {
      const data = raw as {
        options?: { size: string; region: string; provider: string };
      };
      if (!data) {
        socket.emit("errorMessage", "Invalid vBrowser input");
        return;
      }
      await this.startVBrowserInner(socket, data);
    } finally {
      this.startingVBrowser = false;
    }
  };

  private startVBrowserInner = async (
    socket: Socket,
    data: { options?: { size: string; region: string; provider: string } },
  ) => {
    const { clientId, uid, isSub } = socket;
    // these checks are skipped if firebase not provided
    if (config.FIREBASE_ADMIN_SDK_CONFIG) {
      const user = await getUser(uid);
      // Validate verified email if not a third-party auth provider
      if (
        user?.providerData?.[0]?.providerId === "password" &&
        !user?.emailVerified
      ) {
        socket.emit(
          "errorMessage",
          "A verified email is required to start a VBrowser.",
        );
        return;
      }

      // Log the vbrowser creation by uid and clientid
      if (redis) {
        try {
          const expireTime = getStartOfDay() / 1000 + 86400;
          if (clientId) {
            await redis.zincrby("vBrowserClientIDs", 1, clientId);
            await redis.expireat("vBrowserClientIDs", expireTime);
            await redis.zincrby("vBrowserClientIDMinutes", 1, clientId);
            await redis.expireat("vBrowserClientIDMinutes", expireTime);
          }
          if (uid) {
            await redis.zincrby("vBrowserUIDs", 1, uid);
            await redis.expireat("vBrowserUIDs", expireTime);
            await redis.zincrby("vBrowserUIDMinutes", 1, uid);
            await redis.expireat("vBrowserUIDMinutes", expireTime);
          }
        } catch (redisErr: any) {
          console.warn("[redis] vbrowser stats skipped:", redisErr?.message ?? redisErr);
        }
      }
      // check if the user already has a VM already in postgres
      if (postgres) {
        const { rows } = await postgres.query(
          "SELECT count(1) from vbrowser WHERE uid = $1",
          [uid],
        );
        if (rows[0].count >= 2) {
          socket.emit(
            "errorMessage",
            "There is already an active vBrowser for this user.",
          );
          return;
        }
      }
    }
    let isLarge = false;
    let region = "";
    // Check if user is subscriber or firebase not configured, if so allow sub options
    if (isSub || !config.FIREBASE_ADMIN_SDK_CONFIG) {
      isLarge = data.options?.size === "large";
      if (data.options?.region) {
        region = data.options?.region;
      }
    }

    redisCount("vBrowserStarts");
    this.cmdHost(socket, "vbrowser://");
    // Put the room in the vbrowser queue
    this.vBrowserQueue = {
      roomId: this.roomId,
      queueTime: new Date(),
      isLarge,
      region,
      uid,
      clientId,
    };
    // Check if a vbrowser is available
    while (this.vBrowserQueue) {
      const { queueTime, isLarge, region, uid, roomId, clientId } =
        this.vBrowserQueue;
      let assignment: AssignedVM | undefined = undefined;
      try {
        if (stateless) {
          const pass = crypto.randomUUID();
          const id = await stateless.startVM(pass);
          assignment = {
            ...(await stateless.getVM(id)),
            pass,
            assignTime: Date.now(),
          };
        } else {
          const { data } = await axios.post<AssignedVM>(
            "http://localhost:" + config.VMWORKER_PORT + "/assignVM",
            {
              isLarge,
              region,
              uid,
              roomId,
            },
            {
              headers: config.VMWORKER_SECRET
                ? { "x-vmworker-secret": config.VMWORKER_SECRET }
                : undefined,
            },
          );
          assignment = data;
        }
      } catch (e) {
        console.warn(e);
      }
      if (assignment) {
        this.vBrowser = assignment;
        this.vBrowser.controllerClient = clientId;
        this.vBrowser.creatorUID = uid;
        this.vBrowser.creatorClientID = clientId;
        const assignEnd = Date.now();
        const assignElapsed = assignEnd - Number(queueTime);
        await redis?.lpush("vBrowserStartMS", assignElapsed);
        await redis?.ltrim("vBrowserStartMS", 0, 19);
        console.log(
          "[ASSIGN] %s to %s in %s",
          assignment.provider + ":" + assignment.id,
          roomId,
          assignElapsed + "ms",
        );
        this.cmdHost(
          null,
          "vbrowser://" + this.vBrowser.pass + "@" + this.vBrowser.host,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  };

  private stopVBrowser = async () => {
    if (!this.vBrowser && this.video !== "vbrowser://") {
      return;
    }
    await this.stopVBrowserInternal();
    redisCount("vBrowserTerminateManual");
  };

  private changeController = (data: string) => {
    if (data && data.length > 100) {
      return;
    }
    if (this.vBrowser) {
      this.vBrowser.controllerClient = data;
      this.io.of(this.roomId).emit("REC:changeController", data);
    }
  };

  private addSubtitles = async (data: string) => {
    if (data && data.length > 10000) {
      return;
    }
    this.touchActivity();
    this.subtitle = data;
    this.io.of(this.roomId).emit("REC:subtitle", this.subtitle);
  };

  private lockRoom = async (socket: Socket, raw: unknown) => {
    const data = raw as { locked: boolean };
    if (!data) {
      return;
    }
    this.touchActivity();
    const { uid, clientId } = socket;
    const locked = Boolean(data.locked);
    this.controlMode = locked ? "host" : "everyone";
    this.lock = locked ? (uid || clientId || "locked") : "";
    this.io.of(this.roomId).emit("REC:lock", this.lock);
    this.io.of(this.roomId).emit("REC:controlMode", this.controlMode);
    this.sendRoles();
    this.saveRoom().catch(() => { });
    const chatMsg = {
      id: clientId,
      cmd: locked ? "lock" : "unlock",
      msg: "",
    };
    this.addChatMessage(socket, chatMsg);
  };

  private setRoomOwner = async (socket: Socket, raw: unknown) => {
    const data = raw as {
      undo: boolean;
    };
    if (!data) {
      return;
    }
    if (!postgres) {
      socket.emit("errorMessage", "Database is not available");
      return;
    }
    this.touchActivity();
    const { uid, isSub } = socket;
    if (data.undo) {
      await updateObject(
        postgres,
        "room",
        {
          password: null,
          owner: null,
          vanity: null,
          isChatDisabled: null,
          isSubRoom: null,
          roomTitle: null,
          roomDescription: null,
          roomTitleColor: null,
          mediaPath: null,
        },
        { roomId: this.roomId },
      );
      socket.emit("REC:getRoomState", {});
    } else {
      // validate room count
      const roomCount = (
        await postgres.query(
          'SELECT count(1) from room where owner = $1 AND "roomId" != $2',
          [uid, this.roomId],
        )
      ).rows[0].count;
      const limit = isSub
        ? config.SUBSCRIBER_ROOM_LIMIT
        : config.FREE_ROOM_LIMIT;
      if (roomCount >= limit) {
        socket.emit(
          "errorMessage",
          `You've exceeded the permanent room limit. Subscribe for additional permanent rooms.`,
        );
        return;
      }
      const roomObj = {
        roomId: this.roomId,
        owner: uid,
        isSubRoom: isSub,
      };
      let result: QueryResult | null = null;
      result = await upsertObject(postgres, "room", roomObj, {
        roomId: true,
      });
      const row = result?.rows?.[0];
      // console.log(result, row);
      socket.emit("REC:getRoomState", {
        password: row?.password,
        vanity: row?.vanity,
        owner: row?.owner,
      });
    }
  };

  private getRoomState = async (socket: Socket) => {
    if (!postgres) {
      socket.emit("REC:getRoomState", {
        hasPassword: Boolean(this.inMemoryPasswordHash),
        isChatDisabled: Boolean(this.isChatDisabled),
      });
      return;
    }
    const result = await postgres.query(
      `SELECT password, vanity, owner, "isChatDisabled", "roomTitle", "roomDescription", "roomTitleColor", "mediaPath" FROM room where "roomId" = $1`,
      [this.roomId],
    );
    const first = result.rows[0];
    if (this.isChatDisabled === undefined) {
      this.isChatDisabled = Boolean(first?.isChatDisabled);
    }
    socket.emit("REC:getRoomState", {
      hasPassword: Boolean(first?.password),
      vanity: first?.vanity,
      owner: first?.owner,
      isChatDisabled: first?.isChatDisabled,
      roomTitle: first?.roomTitle,
      roomDescription: first?.roomDescription,
      roomTitleColor: first?.roomTitleColor,
      mediaPath: first?.mediaPath,
    });
  };

  private setRoomState = async (socket: Socket, raw: unknown) => {
    const data = raw as {
      password?: string;
      vanity?: string;
      isChatDisabled?: boolean;
      roomTitle?: string;
      roomDescription?: string;
      roomTitleColor?: string;
      mediaPath?: string;
    };
    if (!data) {
      return;
    }
    this.touchActivity();
    const {
      password,
      vanity,
      isChatDisabled,
      roomTitle,
      roomDescription,
      roomTitleColor,
      mediaPath,
    } = data;
    if (password && password.length > 100) {
      socket.emit("errorMessage", "Password too long");
      return;
    }
    if (vanity && vanity.length > 100) {
      socket.emit("errorMessage", "Custom URL too long");
      return;
    }
    if (roomTitle && roomTitle.length > 50) {
      socket.emit("errorMessage", "Room title too long");
      return;
    }
    if (roomDescription && roomDescription.length > 120) {
      socket.emit("errorMessage", "Room description too long");
      return;
    }
    // check if is valid hex color representation when provided
    // eslint-disable-next-line security/detect-unsafe-regex -- bounded {3}/{1,2}, no ReDoS
    if (roomTitleColor && !/^#([0-9a-f]{3}){1,2}$/i.test(roomTitleColor)) {
      socket.emit("errorMessage", "Invalid color code");
      return;
    }
    if (mediaPath && mediaPath.length > 1000) {
      socket.emit("errorMessage", "Media source too long");
      return;
    }
    const hashedPassword =
      password === undefined
        ? undefined
        : password
          ? Room.hashPassword(password)
          : null;
    if (!postgres) {
      if (hashedPassword !== undefined) {
        this.inMemoryPasswordHash = hashedPassword;
      }
      if (typeof isChatDisabled === "boolean") {
        this.isChatDisabled = isChatDisabled;
      }
      this.io.of(this.roomId).emit("REC:getRoomState", {
        hasPassword: Boolean(this.inMemoryPasswordHash),
        isChatDisabled: Boolean(this.isChatDisabled),
      });
      socket.emit("successMessage", "Saved admin settings");
      return;
    }
    const roomObj: Record<string, unknown> = {
      roomId: this.roomId,
    };
    if (hashedPassword !== undefined) {
      roomObj.password = hashedPassword;
    }
    if (typeof isChatDisabled === "boolean") {
      roomObj.isChatDisabled = isChatDisabled;
    }
    if (mediaPath !== undefined) {
      roomObj.mediaPath = mediaPath;
    }
    const { isSub, uid } = socket;
    if (isSub) {
      // user must be sub to set certain properties
      // If empty vanity, reset to null
      if (vanity !== undefined) roomObj.vanity = vanity || null;
      if (roomTitle !== undefined) roomObj.roomTitle = roomTitle;
      if (roomDescription !== undefined) roomObj.roomDescription = roomDescription;
      if (roomTitleColor !== undefined) roomObj.roomTitleColor = roomTitleColor;
    }
    try {
      const keys = Object.keys(roomObj);
      const query = `UPDATE room
        SET ${keys.map((k, i) => `"${k}" = $${i + 1}`).join(", ")}
        WHERE "roomId" = $${keys.length + 1}
        AND (owner = $${keys.length + 2} OR owner IS NULL)
        RETURNING *`;
      const result = await postgres.query(query, [
        ...Object.values(roomObj),
        this.roomId,
        uid || null,
      ]);
      const row = result.rows[0];
      if (!row) {
        socket.emit("errorMessage", "Not authorized to update room settings");
        return;
      }
      this.isChatDisabled = Boolean(row?.isChatDisabled);
      this.io.of(this.roomId).emit("REC:getRoomState", {
        hasPassword: Boolean(row?.password),
        vanity: row?.vanity,
        owner: row?.owner,
        isChatDisabled: row?.isChatDisabled,
        roomTitle: row?.roomTitle,
        roomDescription: row?.roomDescription,
        roomTitleColor: row?.roomTitleColor,
        mediaPath: row?.mediaPath,
      });
      socket.emit("successMessage", "Saved admin settings");
    } catch (e) {
      console.warn(e);
    }
  };

  private sendSignal = (
    socket: Socket,
    raw: unknown,
    eventName: "signal" | "signalSS",
  ) => {
    const data = raw as { to: string; msg: string; sharer?: boolean };
    if (!data) {
      return;
    }
    const fromClientId = socket.clientId;
    const toId = this.socketIdMap[data.to];
    if (toId) {
      this.io.of(this.roomId).to(toId).emit(eventName, {
        from: fromClientId,
        msg: data.msg,
        sharer: data.sharer,
      });
    }
  };

  private onDisconnect = (socket: Socket) => {
    const { clientId } = socket;
    // Disconnecting socket is the current one
    if (socket.id === this.socketIdMap[clientId]) {
      let index = this.roster.findIndex((user) => user.id === clientId);
      if (index > -1) {
        this.roster.splice(index, 1);
      }
      this.io.of(this.roomId).emit("roster", this.getRosterForApp());
      if (
        typeof this.tsMap[clientId] === "number" &&
        this.tsMap[clientId] > 0
      ) {
        if (this.tsMap[clientId] > this.videoTS || this.roster.length === 0) {
          this.videoTS = this.tsMap[clientId];
        }
      }
      delete this.tsMap[clientId];
      delete this.socketIdMap[clientId];
      if (this.bufferingClients.delete(clientId)) {
        this.io.of(this.roomId).emit("REC:buffering", {
          users: Array.from(this.bufferingClients.values()),
        });
        if (this.bufferingClients.size === 0 && this.pausedForBuffering) {
          this.pausedForBuffering = false;
          this.playVideo(socket, undefined, true);
        }
      }

      // Host transfer: grace window (15s) before promoting next available user so
      // brief mobile backgrounding or network drops don't strip host status.
      const wasHost =
        clientId === this.hostClientId ||
        clientId === this.creatorUid ||
        (Boolean(socket.uid) && socket.uid === this.creatorUid);
      if (wasHost && this.roster.length > 0) {
        if (this.hostTransferTimer) {
          clearTimeout(this.hostTransferTimer);
        }
        this.hostTransferTimer = setTimeout(() => {
          this.hostTransferTimer = undefined;
          // Abort if original host reconnected in the meantime
          const hostStillPresent = this.roster.some(
            (u) => u.id === this.hostClientId || (this.creatorUid && (u.id === this.creatorUid || u.uid === this.creatorUid)),
          );
          if (hostStillPresent || this.roster.length === 0) {
            return;
          }
          let newHost: User | undefined;
          for (const cohostId of this.cohosts) {
            const cohost = this.roster.find((u) => u.id === cohostId);
            if (cohost) {
              newHost = cohost;
              break;
            }
          }
          if (!newHost) {
            newHost = this.roster[0];
          }
          if (newHost) {
            this.hostClientId = newHost.id;
            if (newHost.uid) {
              this.creatorUid = newHost.uid;
            }
            this.io.of(this.roomId).emit("REC:host", this.getHostState());
            this.io.of(this.roomId).emit("roster", this.getRosterForApp());
            this.sendRoles();
          }
        }, 15_000);
      }
    }
    this.rateLimitMap.delete(socket.id);
    this.lastControlRejectMsgAt.delete(socket.id);
    if (!this.chat.some((m) => m.id === clientId)) {
      delete this.nameMap[clientId];
      delete this.pictureMap[clientId];
    }
    // Clean up stale socketIdMap entries for disconnected sockets
    for (const [cid, sid] of Object.entries(this.socketIdMap)) {
      if (!this.io.of(this.roomId).sockets.has(sid)) {
        delete this.socketIdMap[cid];
      }
    }
    // Keep namemap/picturemap so old chat messages still render correctly after disconnect
    // When serializing we only write values with messages in chat
    // This will keep growing in memory until the room is unloaded
  };

  private kickUser = async (raw: unknown): Promise<string | null> => {
    const data = raw as { userToBeKicked: string };
    if (!data || typeof data.userToBeKicked !== "string") {
      return null;
    }
    const targetId = data.userToBeKicked.trim();
    if (!targetId) return null;
    // Never allow kicking the active room host
    if (targetId === this.hostClientId || targetId === this.creatorUid) {
      return null;
    }
    const targetName = this.nameMap[targetId] || "Guest";
    this.bannedClientIds.add(targetId);
    this.cohosts.delete(targetId);
    this.bufferingClients.delete(targetId);
    const rosterEntry = this.roster.find((u) => u.id === targetId);
    if (rosterEntry?.uid) {
      this.bannedUids.add(rosterEntry.uid);
    }
    const userToBeKickedSocket = this.io
      .of(this.roomId)
      .sockets.get(this.socketIdMap[targetId]);
    if (userToBeKickedSocket) {
      if (userToBeKickedSocket.uid) {
        this.bannedUids.add(userToBeKickedSocket.uid);
      }
      if (userToBeKickedSocket.handshake.address) {
        this.bannedIps.add(userToBeKickedSocket.handshake.address);
      }
      userToBeKickedSocket.emit("kicked", "You were kicked from the room by the host.");
      setTimeout(() => {
        try {
          userToBeKickedSocket.disconnect(true);
        } catch {}
      }, 100);
    }
    delete this.socketIdMap[targetId];
    this.roster = this.roster.filter((u) => u.id !== targetId);
    this.io.of(this.roomId).emit("roster", this.getRosterForApp());
    this.sendRoles();
    this.addChatMessage(null, {
      id: "",
      system: true,
      msg: `${targetName} was kicked from the room by the host.`,
    });
    return targetName;
  };

  private deleteChatMessages = async (raw: unknown) => {
    const data = raw as {
      author: string;
      timestamp: string | undefined;
    };
    if (!data) {
      return;
    }
    this.touchActivity();
    if (!data.timestamp && !data.author) {
      this.chat.length = 0;
    } else {
      this.chat = this.chat.filter((msg) => {
        if (data.timestamp) {
          return msg.id !== data.author || msg.timestamp !== data.timestamp;
        }
        return msg.id !== data.author;
      });
    }
    this.io.of(this.roomId).emit("chatinit", this.chat);
    return;
  };

  private deleteOwnChatMessage = (socket: Socket, raw: unknown) => {
    const data = raw && typeof raw === "object" ? (raw as { timestamp?: unknown }) : {};
    const timestamp = typeof data.timestamp === "string" ? data.timestamp : "";
    if (!timestamp) return;
    const before = this.chat.length;
    this.chat = this.chat.filter(
      (msg) =>
        !(msg.id === socket.clientId && msg.timestamp === timestamp && !msg.cmd && !msg.system),
    );
    if (this.chat.length !== before) {
      this.touchActivity();
      this.io.of(this.roomId).emit("chatinit", this.chat);
    }
  };

  private editChatMessage = (socket: Socket, raw: unknown) => {
    const data =
      raw && typeof raw === "object"
        ? (raw as { timestamp?: unknown; msg?: unknown })
        : {};
    const timestamp = typeof data.timestamp === "string" ? data.timestamp : "";
    const nextMsg = typeof data.msg === "string" ? data.msg.trim() : "";
    if (!timestamp || !nextMsg || !this.isValidChatMessage(nextMsg)) return;
    const target = this.chat.find(
      (msg) =>
        msg.id === socket.clientId &&
        msg.timestamp === timestamp &&
        !msg.cmd &&
        !msg.system &&
        !msg.poll,
    );
    if (!target || target.msg === nextMsg) return;
    target.msg = nextMsg;
    target.edited = true;
    this.touchActivity();
    this.io.of(this.roomId).emit("chatinit", this.chat);
  };

  private markChatSeen = (socket: Socket) => {
    let changed = false;
    for (const msg of this.chat) {
      if (msg.id !== socket.clientId) {
        if (!msg.seenBy) {
          msg.seenBy = [];
        }
        if (!msg.seenBy.includes(socket.clientId)) {
          msg.seenBy.push(socket.clientId);
          changed = true;
        }
      }
    }
    if (changed) {
      this.io.of(this.roomId).emit("REC:chatSeen", {
        seenBy: socket.clientId,
      });
    }
  };
}

function isValidUUID(id: string) {
  return /^[0-9A-F]{8}-[0-9A-F]{4}-[4][0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/i.test(
    id,
  );
}
