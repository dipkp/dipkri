import fs from "node:fs";
import crypto from "node:crypto";

let adjectives = fs
  .readFileSync(process.cwd() + "/words/adjectives.txt")
  .toString()
  .split(/\r?\n/);
const nouns = fs
  .readFileSync(process.cwd() + "/words/nouns.txt")
  .toString()
  .split(/\r?\n/);
const verbs = fs
  .readFileSync(process.cwd() + "/words/verbs.txt")
  .toString()
  .split(/\r?\n/);
const randomElement = (array: string[]) =>
  array[crypto.randomInt(0, array.length)];

export function makeRoomName(_shard?: number | undefined) {
  return String(crypto.randomInt(100000, 1000000));
}

export function makeUserName() {
  return `${capFirst(randomElement(adjectives))} ${capFirst(
    randomElement(nouns),
  )}`;
}

function capFirst(string: string) {
  return string.charAt(0).toUpperCase() + string.slice(1);
}
