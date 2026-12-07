import { WHATSAPP_STICKERS } from "./whatsappStickers";

export type StickerPack = "couple" | "memes" | "cute" | "whatsapp";

export interface StickerItem {
  id: string;
  pack: StickerPack;
  label: string;
  keywords: string[];
  src: string;
}

const STICKER_TOKEN_PREFIX = "[[sticker:";
const STICKER_TOKEN_SUFFIX = "]]";
const RECENT_STICKERS_KEY = "dipkri_recent_stickers";
const MAX_RECENT_STICKERS = 12;

export const STICKER_PACK_META: Array<{ id: StickerPack; label: string }> = [
  { id: "couple", label: "Couple" },
  { id: "memes", label: "Memes" },
  { id: "cute", label: "Cute" },
  { id: "whatsapp", label: "WhatsApp" },
];

const STICKERS: StickerItem[] = [
  // Couple & Cozy (8)
  {
    id: "hug",
    pack: "couple",
    label: "Hug",
    keywords: ["hug", "cuddle", "cozy", "love", "warm", "couple"],
    src: "/stickers/couple/hug.svg",
  },
  {
    id: "miss-you",
    pack: "couple",
    label: "Miss You",
    keywords: ["miss", "you", "love", "heart", "longing", "couple"],
    src: "/stickers/couple/miss-you.svg",
  },
  {
    id: "movie-night",
    pack: "couple",
    label: "Movie Night",
    keywords: ["movie", "night", "date", "watch", "cinema", "couple"],
    src: "/stickers/couple/movie-night.svg",
  },
  {
    id: "heart-eyes",
    pack: "couple",
    label: "Heart Eyes",
    keywords: ["heart", "eyes", "crush", "love", "adore", "couple"],
    src: "/stickers/couple/heart-eyes.svg",
  },
  {
    id: "blush",
    pack: "couple",
    label: "Blush",
    keywords: ["blush", "shy", "cute", "uwu", "aww", "couple"],
    src: "/stickers/couple/blush.svg",
  },
  {
    id: "goodnight",
    pack: "couple",
    label: "Goodnight",
    keywords: ["goodnight", "gn", "moon", "sleep", "cozy", "couple"],
    src: "/stickers/couple/goodnight.svg",
  },
  {
    id: "popcorn-share",
    pack: "couple",
    label: "Popcorn Share",
    keywords: ["popcorn", "share", "snack", "movie", "date", "couple"],
    src: "/stickers/couple/popcorn-share.svg",
  },
  {
    id: "pinky-promise",
    pack: "couple",
    label: "Pinky Promise",
    keywords: ["pinky", "promise", "swear", "trust", "love", "couple"],
    src: "/stickers/couple/pinky-promise.svg",
  },

  // Reaction Memes (8)
  {
    id: "stonks",
    pack: "memes",
    label: "Stonks",
    keywords: ["stonks", "cinema", "up", "win", "meme", "profit"],
    src: "/stickers/memes/stonks.svg",
  },
  {
    id: "shocked",
    pack: "memes",
    label: "Shocked",
    keywords: ["shocked", "omg", "surprised", "pikachu", "what", "meme"],
    src: "/stickers/memes/shocked.svg",
  },
  {
    id: "crying-laughing",
    pack: "memes",
    label: "Crying Laughing",
    keywords: ["lol", "lmao", "laugh", "crying", "funny", "meme"],
    src: "/stickers/memes/crying-laughing.svg",
  },
  {
    id: "sus",
    pack: "memes",
    label: "Sus",
    keywords: ["sus", "side eye", "suspicious", "hmm", "doubt", "meme"],
    src: "/stickers/memes/sus.svg",
  },
  {
    id: "big-brain",
    pack: "memes",
    label: "Big Brain",
    keywords: ["big brain", "smart", "genius", "iq", "think", "meme"],
    src: "/stickers/memes/big-brain.svg",
  },
  {
    id: "absolute-cinema",
    pack: "memes",
    label: "Absolute Cinema",
    keywords: ["absolute", "cinema", "peak", "masterpiece", "film", "meme"],
    src: "/stickers/memes/absolute-cinema.svg",
  },
  {
    id: "wait-what",
    pack: "memes",
    label: "Wait What",
    keywords: ["wait", "what", "confused", "huh", "question", "meme"],
    src: "/stickers/memes/wait-what.svg",
  },
  {
    id: "gg",
    pack: "memes",
    label: "GG",
    keywords: ["gg", "good game", "wp", "win", "clutch", "meme"],
    src: "/stickers/memes/gg.svg",
  },

  // Cute / Expressive (8)
  {
    id: "clap",
    pack: "cute",
    label: "Clap",
    keywords: ["clap", "applause", "bravo", "yay", "cute"],
    src: "/stickers/cute/clap.svg",
  },
  {
    id: "sleepy",
    pack: "cute",
    label: "Sleepy",
    keywords: ["sleepy", "zzz", "tired", "nap", "yawn", "cute"],
    src: "/stickers/cute/sleepy.svg",
  },
  {
    id: "fire",
    pack: "cute",
    label: "Fire",
    keywords: ["fire", "lit", "hot", "amazing", "flame", "cute"],
    src: "/stickers/cute/fire.svg",
  },
  {
    id: "cry",
    pack: "cute",
    label: "Cry",
    keywords: ["cry", "sad", "tears", "sob", "emotional", "cute"],
    src: "/stickers/cute/cry.svg",
  },
  {
    id: "cheers",
    pack: "cute",
    label: "Cheers",
    keywords: ["cheers", "toast", "party", "drink", "celebrate", "cute"],
    src: "/stickers/cute/cheers.svg",
  },
  {
    id: "wave",
    pack: "cute",
    label: "Wave",
    keywords: ["wave", "hi", "hello", "hey", "bye", "cute"],
    src: "/stickers/cute/wave.svg",
  },
  {
    id: "hundred",
    pack: "cute",
    label: "100%",
    keywords: ["100", "percent", "facts", "agree", "real", "cute"],
    src: "/stickers/cute/hundred.svg",
  },
  {
    id: "shhh",
    pack: "cute",
    label: "Shhh",
    keywords: ["shhh", "quiet", "hush", "secret", "spoiler", "cute"],
    src: "/stickers/cute/shhh.svg",
  },
  ...WHATSAPP_STICKERS,
];

const STICKER_MAP = new Map<string, StickerItem>(
  STICKERS.map((item) => [`${item.pack}/${item.id}`, item]),
);

export function makeStickerToken(pack: StickerPack, id: string): string {
  return `${STICKER_TOKEN_PREFIX}${pack}/${id}${STICKER_TOKEN_SUFFIX}`;
}

export function parseStickerToken(msg?: string): StickerItem | null {
  if (!msg || typeof msg !== "string") return null;
  const trimmed = msg.trim();
  if (
    !trimmed.startsWith(STICKER_TOKEN_PREFIX) ||
    !trimmed.endsWith(STICKER_TOKEN_SUFFIX)
  ) {
    return null;
  }
  const key = trimmed.slice(
    STICKER_TOKEN_PREFIX.length,
    trimmed.length - STICKER_TOKEN_SUFFIX.length,
  );
  if (!/^[a-z0-9_-]+\/[a-z0-9_-]+$/.test(key)) {
    return null;
  }
  return STICKER_MAP.get(key) ?? null;
}

export function formatMessagePreview(msg?: string): string {
  if (!msg) return "";
  const sticker = parseStickerToken(msg);
  if (sticker) {
    return `[Sticker: ${sticker.label}]`;
  }
  return msg.replace(/\|\|.+?\|\|/gs, "[spoiler]");
}

function getRecentStickerKeys(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_STICKERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (k): k is string => typeof k === "string" && STICKER_MAP.has(k),
    );
  } catch {
    return [];
  }
}

export function getRecentStickers(): StickerItem[] {
  return getRecentStickerKeys()
    .map((key) => STICKER_MAP.get(key))
    .filter((item): item is StickerItem => Boolean(item));
}

export function recordRecentSticker(sticker: StickerItem): StickerItem[] {
  const key = `${sticker.pack}/${sticker.id}`;
  const existing = getRecentStickerKeys().filter((k) => k !== key);
  const next = [key, ...existing].slice(0, MAX_RECENT_STICKERS);
  try {
    window.localStorage.setItem(RECENT_STICKERS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next
    .map((k) => STICKER_MAP.get(k))
    .filter((item): item is StickerItem => Boolean(item));
}

export function searchStickers(
  query: string,
  pack?: StickerPack,
): StickerItem[] {
  const q = query.trim().toLowerCase();
  const base = pack ? STICKERS.filter((s) => s.pack === pack) : STICKERS;
  if (!q) return base;
  return base.filter(
    (s) =>
      s.label.toLowerCase().includes(q) ||
      s.id.toLowerCase().includes(q) ||
      s.keywords.some((kw) => kw.toLowerCase().includes(q)),
  );
}
