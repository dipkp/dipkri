import { pathToFileURL } from "node:url";
import config from "./config.ts";
import { postgres } from "./utils/postgres.ts";

let isCleanupRunning = false;

export async function cleanupPostgres() {
  // Rooms are only closed/deleted when the room creator explicitly ends the party.
  if (!postgres || isCleanupRunning) {
    return;
  }
  return;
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
