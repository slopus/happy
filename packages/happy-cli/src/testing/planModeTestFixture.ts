/**
 * Creates an isolated test fixture directory for plan mode integration tests.
 *
 * Sets up a minimal project with hello-world.js in a throwaway git repo,
 * so Claude Code has a valid working directory with version control.
 */

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync } from 'node:child_process';

const HELLO_WORLD_JS = `function greet(name) {
    console.log("Hello, " + name + "!");
}

greet("World");
`;

export function createPlanModeFixture(): { dir: string; cleanup: () => void } {
    const dir = mkdtempSync(join(tmpdir(), 'happy-testing-ground-'));
    const cleanup = () => rmSync(dir, { force: true, recursive: true });
    try {
        writeFileSync(join(dir, 'hello-world.js'), HELLO_WORLD_JS);
        execSync('git init && git add hello-world.js && git -c user.name=Test -c user.email=test@example.invalid -c commit.gpgsign=false commit -m init', { cwd: dir, stdio: 'ignore' });
        return { dir, cleanup };
    } catch (error) {
        cleanup();
        throw error;
    }
}
