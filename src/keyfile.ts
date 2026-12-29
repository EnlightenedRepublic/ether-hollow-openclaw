// The connection key on this computer: one file, readable by its owner only.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { keyLooksRight } from "./town.js";

/** Whatever the file holds, trimmed (an old key too, so that it can be named), or undefined. */
export function readKeyFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8").replace(/^\uFEFF/, "").trim() || undefined;
  } catch {
    return undefined;
  }
}

/** Mode 600, in a folder made for it. A key that is there already stays unless told otherwise. */
export function writeKeyFile(path: string, key: string, opts: { force?: boolean } = {}): void {
  if (!keyLooksRight(key)) throw new Error("That is not a connection key. It starts with eh_ and is 46 characters long.");
  if (existsSync(path) && !opts.force) throw new Error(`${path} already holds a key. Add --force to replace it.`);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, key + "\n", { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {
    /* Windows */
  }
}
