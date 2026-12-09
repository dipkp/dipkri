import { pathToFileURL } from "node:url";
import config from "./config.ts";
import { postgres } from "./utils/postgres.ts";

let isCleanupRunning = false;

// Deletes rooms that have been inactive for OWNED_ROOM_EXPIRY_DAYS (default 24h)
// from Postgres. If DATABASE_URL is not set, this cleanly no-ops.
export async function cleanupPostgres() {
  if (isCleanupRunning || !postgres || !config.DATABASE_URL) {
    return;
  }
  isCleanupRunning = true;
  try {
    const cutoff = new Date(Date.now() - config.OWNED_ROOM_EXPIRY_DAYS * 24 * 60 * 60 * 1000);
    await postgres.query(
      `DELETE FROM room WHERE "lastUpdateTime" < $1`,
      [cutoff],
    );
  } catch (e: any) {
    console.error("[cleanup] cleanupPostgres failed:", e?.message ?? e);
  } finally {
    isCleanupRunning = false;
  }
}

const isMainModule =
  Boolean(process.argv[1]) &&
  require("node:url").pathToFileURL(process.argv[1]).href === import.meta.url;

if (isMainModule) {
  void cleanupPostgres();
  setInterval(() => {
    void cleanupPostgres();
  }, 5 * 60 * 1000);
}
