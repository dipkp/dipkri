import config from "../config.ts";
import { Redis } from "ioredis";
import { getStartOfHour } from "./time.ts";

export let redis: Redis | undefined = undefined;
if (config.REDIS_URL) {
  redis = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    enableReadyCheck: true,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
  redis.on("error", (err) => {
    console.warn("[redis] error:", err?.message ?? err);
  });
}

export async function redisCount(prefix: string) {
  if (!redis) {
    return;
  }
  try {
    const key = `${prefix}:${getStartOfHour()}`;
    await redis.incr(key);
    await redis.expireat(key, Math.floor((getStartOfHour() + 86400 * 1000) / 1000));
  } catch (e) {
    console.warn("[redis] redisCount failed:", (e as Error)?.message ?? e);
  }
}

export async function getRedisCountDay(prefix: string) {
  if (!redis) {
    return;
  }
  try {
    // Get counts for last 24 hour keys (including current partial hour)
    const keyArr = [];
    for (let i = 0; i < 24; i += 1) {
      keyArr.push(`${prefix}:${getStartOfHour() - i * 3600 * 1000}`);
    }
    const values = await redis.mget(...keyArr);
    return values.reduce((a, b) => (Number(a) || 0) + (Number(b) || 0), 0);
  } catch (e) {
    console.warn("[redis] getRedisCountDay failed:", (e as Error)?.message ?? e);
    return 0;
  }
}

async function getRedisCountHour(prefix: string) {
  if (!redis) {
    return;
  }
  try {
    // Get counts for previous full hour
    const value = await redis.get(`${prefix}:${getStartOfHour() - 3600 * 1000}`);
    return Number(value);
  } catch (e) {
    console.warn("[redis] getRedisCountHour failed:", (e as Error)?.message ?? e);
    return 0;
  }
}

export async function redisCountDistinct(prefix: string, item: string) {
  if (!redis) {
    return;
  }
  try {
    const key = `${prefix}:${getStartOfHour()}`;
    await redis.pfadd(key, item);
    await redis.expireat(key, Math.floor((getStartOfHour() + 86400 * 1000) / 1000));
  } catch (e) {
    console.warn("[redis] redisCountDistinct failed:", (e as Error)?.message ?? e);
  }
}

export async function getRedisCountDayDistinct(prefix: string) {
  if (!redis) {
    return;
  }
  try {
    // Get counts for last 24 hour keys (including current partial hour)
    const keyArr = [];
    for (let i = 0; i < 24; i += 1) {
      keyArr.push(`${prefix}:${getStartOfHour() - i * 3600 * 1000}`);
    }
    return await redis.pfcount(...keyArr);
  } catch (e) {
    console.warn("[redis] getRedisCountDayDistinct failed:", (e as Error)?.message ?? e);
    return 0;
  }
}

async function getRedisCountHourDistinct(prefix: string) {
  if (!redis) {
    return;
  }
  try {
    // Get counts for previous full hour
    return await redis.pfcount(`${prefix}:${getStartOfHour() - 3600 * 1000}`);
  } catch (e) {
    console.warn("[redis] getRedisCountHourDistinct failed:", (e as Error)?.message ?? e);
    return 0;
  }
}
