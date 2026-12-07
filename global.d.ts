declare module "srt-webvtt";

type StringDict = Record<string, string>;
type NumberDict = Record<string, number>;
type BooleanDict = Record<string, boolean>;
type AnyDict = Record<string, any>;
type PCDict = Record<string, RTCPeerConnection>;
type HTMLVideoElementDict = Record<string, HTMLVideoElement>;
type MediaType = "vbrowser" | "screenshare" | "video" | "youtube";

interface User {
  id: string;
  isVideoChat?: boolean;
  isMuted?: boolean;
  isScreenShare?: boolean;
  uid?: string; // Firebase UID if user is logged in
}

interface Reaction {
  user: string;
  value: string;
  msgId: string;
  msgTimestamp: string;
}

type ChatPayload = {
  msg: string;
  replyToId?: string;
  replyToTimestamp?: string;
};

interface RoomPollOption {
  id: string;
  title: string;
  url?: string;
  votes: string[];
}

interface RoomPollData {
  id: string;
  question: string;
  options: RoomPollOption[];
  endsAt: number;
  createdBy: string;
  ended?: boolean;
  winner?: { id: string; title: string; url?: string; votes: number } | null;
}

interface ChatMessageBase {
  id: string;
  cmd?: string;
  msg?: string;
  system?: boolean;
  isSub?: boolean;
  replyToId?: string;
  replyToTimestamp?: string;
  replyToUserId?: string;
  replyToMsg?: string;
  poll?: RoomPollData;
}

interface ChatMessage extends ChatMessageBase {
  timestamp: string;
  videoTS?: number;
  reactions?: { [value: string]: string[] };
  seenBy?: string[];
  edited?: boolean;
}

type BubbleSize = "min" | "small" | "medium" | "max";

interface Settings {
  disableChatSound?: boolean;
  webcamBubbleSize?: BubbleSize;
  webcamDragUnlocked?: boolean;
  webcamBubblesVisible?: boolean;
  liveCaptions?: boolean;
  playbackQuality?: string;
  audioBoost?: number;
  audioMode?: "stereo" | "mono";
}

interface PlaylistVideo {
  url: string;
  name: string;
  img?: string;
  channel?: string;
  duration: number;
  type: string;
}

interface SearchResult extends PlaylistVideo {
  size?: string | number;
  seeders?: string;
  magnet?: string;
  type: "youtube" | "file" | "magnet";
  url: string;
  name: string;
  duration: number;
}

interface HostState {
  video: string;
  videoTS: number;
  subtitle: string;
  paused: boolean;
  isVBrowserLarge: boolean;
  controller?: string;
  playbackRate: number;
  loop: boolean;
  mediaVersion?: number;
  hostClientId?: string;
}

interface PersistentRoom {
  roomId: string;
  password: string;
  owner: string;
  vanity: string;
  isChatDisabled: boolean;
  isSubRoom: boolean;
  data: any;
}

interface LinkAccount {
  accountname: string;
  accountid: string;
  discriminator: string;
  kind: string;
}

interface ShardMetric {
  uptime: number;
  mem: number;
  roomCount: number;
  users: number;
  vbWaiting: number;
}

interface DipkriWindow {
  ourStream: MediaStream | undefined;
  videoRefs: HTMLVideoElementDict;
  videoPCs: PCDict;
  remoteStreams?: { [key: string]: MediaStream };
  webtorrent?: WebTorrent.Instance;
  hls?: Hls;
  dash?: MediaPlayerClass;
  speakerDeviceId?: string;
}
