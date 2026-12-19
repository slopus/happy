import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectCLIAvailability } from './detectCLI';

describe('detectCLIAvailability (POSIX PATH scan)', () => {
    const originalPath = process.env.PATH;
    const tempDirs: string[] = [];

    afterEach(() => {
        if (originalPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = originalPath;
        }
        for (const dir of tempDirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('detects executable binaries in PATH while ignoring directories and non-executable files', () => {
        if (process.platform === 'win32') return;
        const binDir = mkdtempSync(join(tmpdir(), 'paws-detect-cli-'));
        tempDirs.push(binDir);

        // Executable file -> true
        const codexBin = join(binDir, 'codex');
        writeFileSync(codexBin, '#!/bin/sh\nexit 0\n');
        chmodSync(codexBin, 0o755);

        // Directory named `claude` -> must NOT match as an executable
        mkdirSync(join(binDir, 'claude'));

        // Non-executable regular file named `gemini` -> must NOT match
        const geminiFile = join(binDir, 'gemini');
        writeFileSync(geminiFile, 'not executable');
        chmodSync(geminiFile, 0o644);

        process.env.PATH = binDir;
        const result = detectCLIAvailability();

        expect(result.ask).toBe(true);
        expect(result.codex).toBe(true);
        expect(result.claude).toBe(false);
        expect(result.gemini).toBe(false);
        expect(result.opencode).toBe(false);
        expect(typeof result.detectedAt).toBe('number');
    });
});
