/**
 * Vitest global setup — runs ONCE before all tests.
 *
 * We only build the CLI here. Integration suites now provision their own
 * isolated environments so each suite can get a fresh lab-rat project copy.
 */

import { spawnSync } from 'node:child_process'

export async function setup() {
    process.env.VITEST_POOL_TIMEOUT = '60000'
    process.env.HAPPY_RUN_SANDBOX_NETWORK_TESTS ??= '1'
    process.env.CLAUDE_TMPDIR = process.env.TMPDIR

    // Each Vitest project can run this setup. Build once before they start.
    if (process.env.HAPPY_TEST_CLI_BUILT === '1') return
    const build = spawnSync('pnpm', ['build'], { stdio: 'inherit' })
    if (build.error) throw build.error
    if (build.status !== 0) throw new Error(`CLI build failed (${build.signal ?? build.status})`)
    process.env.HAPPY_TEST_CLI_BUILT = '1'
}
