// Load from the runner, before starting workers or importing test code that
// caches os.tmpdir(). Only the process that creates the directory removes it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const parent = fileURLToPath(new URL('../.context', import.meta.url));
fs.mkdirSync(parent, { recursive: true });
const scratch = fs.mkdtempSync(path.join(parent, 'test-'));
process.once('exit', () => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }));
Object.assign(process.env, { TMPDIR: scratch, TEMP: scratch, TMP: scratch });
