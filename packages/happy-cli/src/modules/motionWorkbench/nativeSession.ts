import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { MotionWorkbenchError } from './errors';
import { motionHarnessExecutable } from './executable';
import { readNativeResponse, type NativeStudio } from './studioBundle';
const execute = promisify(execFile);
/** Resolve a native connection only after the caller has authorized its canonical project. */
export async function openNativeStudio(root: string, executable?: string): Promise<NativeStudio> {
    const { stdout } = await execute(executable || await motionHarnessExecutable(), ['open', '--project', root, '--output-format', 'json'], {
        cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024, windowsHide: true,
        env: { ...process.env, MH_NO_BROWSER: '1', MH_NO_UPDATE_NOTIFIER: '1' },
    });
    const opened = z.object({ sessionUrl: z.string(), directory: z.string() }).parse(JSON.parse(stdout));
    const url = new URL(opened.sessionUrl);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || opened.directory !== root) throw new Error('Invalid native endpoint');
    const html = (await readNativeResponse(url.href)).bytes.toString('utf8');
    const meta = (name: string) => html.match(new RegExp(`name="${name}" content="([^"]+)"`))?.[1];
    const base = meta('mh-base'), api = meta('mh-api'), version = meta('mh-version');
    if (!base || !/^\/s\/[a-zA-Z0-9_-]+$/.test(base) || api !== base + '/api') throw new Error('Invalid native endpoint');
    if (version !== '0.1.8') throw new MotionWorkbenchError('UNSUPPORTED', 'This installed film editor version is unsupported. Use MotionHarness0.1.8.');
    const state = JSON.parse((await readNativeResponse(url.origin + api + '/state')).bytes.toString('utf8'));
    if (state.projectDirectory !== root) throw new Error('Native project mismatch');
    return { origin: url.origin, base, api, version, state };
}
