import { pathToFileURL } from "node:url";
import config from "./config.ts";
import { postgres } from "./utils/postgres.ts";

let isCleanupRunning = false;

export async function cleanupPostgres() {
  if (!postgres || isCleanupRunning) {
    return;
  }
  isCleanupRunning = true;
  console.time("[CLEANUP]");
  try {
    const tempResult = await postgres.query(
      `DELETE FROM room
       WHERE owner IS NULL
         AND ("lastUpdateTime" < NOW() - ($1 * INTERVAL '1 hour') OR "lastUpdateTime" IS NULL)`,
      [config.TEMP_ROOM_EXPIRY_HOURS],
    );
    const ownedResult = await postgres.query(
      `DELETE FROM room
       WHERE owner IS NOT NULL
         AND "lastUpdateTime" < NOW() - ($1 * INTERVAL '1 day')`,
      [config.OWNED_ROOM_EXPIRY_DAYS],
    );
    console.log(
      "[CLEANUP] temp=%d, owned=%d",
      tempResult.rowCount ?? 0,
      ownedResult.rowCount ?? 0,
    );
  } catch (err: any) {
    console.warn("[CLEANUP] Postgres cleanup failed:", err?.message ?? err);
  } finally {
    isCleanupRunning = false;
    console.timeEnd("[CLEANUP]");
  }
}

const isMainModule =
  Boolean(process.argv[1]) &&
  pathToFileURL(process.argv[1]).href === import.meta.url;

if (isMainModule) {
  void cleanupPostgres();
  setInterval(() => {
    void cleanupPostgres();
  }, 5 * 60 * 1000);
}
