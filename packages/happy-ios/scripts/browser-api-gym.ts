// Run with Bun and HAPPY_AGENT_REPO pointing at a happy-agent checkout with
// dependencies installed and its modules/daemon packages built. Uses the real
// daemon, routes, database and browser SDK. Only inference and compute are
// substituted by the daemon's black-box gym.
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

function loopbackPort(httpUrl: unknown): number {
    const match = typeof httpUrl === "string" && /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(httpUrl);
    if (!match || Number(match[1]) > 65535) {
        throw new Error("Use a happy-agent checkout whose gym publishes httpUrl on 127.0.0.1 with an assigned port");
    }
    return Number(match[1]);
}

async function run(repo: string, scratch: string) {
    process.env.HAPPY_AGENT_GYM_SCRATCH_DIRECTORY = scratch;
    process.env.TMPDIR = process.env.TEMP = process.env.TMP = scratch;
    const { createAgentGym } = await import(resolve(repo, "packages/happy-agent-gym/sources/createAgentGym.ts"));
    const stopped = Promise.withResolvers<void>();
    const stop = () => stopped.resolve();
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    const gym = await createAgentGym({ timeoutMs: 30000 });
    try {
        const port = loopbackPort(gym.httpUrl);
        const token = typeof gym.token === "string" ? gym.token.trim() : "";
        if (!token || /\s/.test(token)) throw new Error("The Agent gym did not supply a valid bearer token");
        const script = await readFile(resolve(import.meta.dirname, "../Tests/HappyUIKitHostedTests/Fixtures/browser-api-regression.js"), "utf8");
        const { artifact } = await gym.client.createArtifact({
            type: "html", title: "iOS browser API regression",
            files: [
                { path: "index.html", text: '<!doctype html><meta name="viewport" content="width=device-width"><script src="/api/v1/client.js"></script><pre id="result">Starting</pre><script src="regression.js"></script>' },
                { path: "regression.js", text: script },
            ],
        });
        const configuration = resolve(scratch, "fixture.json");
        await writeFile(`${configuration}.pending`, JSON.stringify({ port, token, artifactID: artifact.id }), { mode: 0o600, flag: "wx" });
        await rename(`${configuration}.pending`, configuration);
        console.log(`TEST_RUNNER_HAPPY_BROWSER_API_FIXTURE=${configuration}`);
        await stopped.promise;
    } finally {
        process.removeListener("SIGTERM", stop);
        process.removeListener("SIGINT", stop);
        await gym.dispose();
    }
}

const repo = process.env.HAPPY_AGENT_REPO;
if (!repo) throw new Error("Set HAPPY_AGENT_REPO to the daemon checkout");
const context = resolve(import.meta.dirname, "../../../.context");
await mkdir(context, { recursive: true });
const scratch = await mkdtemp(resolve(context, "browser-api-gym-"));
try {
    await run(repo, scratch);
} finally {
    await rm(scratch, { recursive: true, force: true });
}
