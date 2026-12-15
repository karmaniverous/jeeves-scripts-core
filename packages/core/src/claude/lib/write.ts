/**
 * @module claude/lib/write
 *
 * `writeAtomic(file, text)`: writes through a temp file in the same folder
 * and renames it over `file`, so a reader (or a parallel drain run writing
 * the same bytes) never sees a half-written file. Creates the folder.
 */

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Write `text` to `file` atomically.
 *
 * @param file - The target path.
 * @param text - Its content.
 */
export const writeAtomic = (file: string, text: string): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${String(process.pid)}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
};
