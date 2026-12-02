import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMotionEditor } from './editor';
import { createMotionWorkbenchHandlers } from './bridge';
import { publicStudioState } from './studioBundle';

const fixtures: string[] = [];
afterEach(async () => { await Promise.all(fixtures.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function fixture() {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'paws-editor-'))); fixtures.push(root);
    const project = join(root, 'project'); await mkdir(project); await writeFile(join(project, 'mh.json'), '{"version":3,"projectType":"pro"}');
    return { root, project };
}
describe('editor lifecycle and host boundary', () => {
    it('preserves full authored documents while excluding native URLs and connected clients', () => {
        const document = { revision: 4, instances: { root: { values: { title: 'Keep all values' } } }, settings: { width: 1440 }, custom: ['preserved'] };
        const state = publicStudioState({ document, schema: { fonts: [] }, sourceAssets: [], projectEntry: '/native/private-entry', studioSessions: [{ client: 'private' }], styles: ['native-path'] });
        expect(state.document).toEqual(document); expect(state.styles).toEqual([]);
        expect(state.projectEntry).toBeUndefined(); expect(state.studioSessions).toBeUndefined();
    });
    it('rejects another workspace before launching any installed tool', async () => {
        const { root, project } = await fixture();
        const editor = createMotionEditor(project, { executable: '/does-not-exist/mh' });
        expect(await editor.open({ projectPath: root })).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } }); editor.dispose();
    });
    it('reuses an explicit external grant when a new editor instance opens the project', async () => {
        const { root, project } = await fixture();
        const workspace = join(root, 'workspace'), catalogDirectory = join(root, 'private-index'); await mkdir(workspace);
        const executable = join(root, 'mock-engine.cjs'), receipt = join(root, 'engine-called');
        await writeFile(executable, '#!/usr/bin/env node\nrequire("node:fs").writeFileSync(' + JSON.stringify(receipt) + ', process.argv[process.argv.indexOf("--project") + 1]); process.exit(1);', { mode: 0o755 });
        const before = createMotionEditor(workspace, { executable, catalogDirectory });
        expect(await before.open({ projectPath: project })).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } }); before.dispose();
        const handlers = createMotionWorkbenchHandlers(workspace, executable, catalogDirectory);
        expect(await handlers.register({ projectPath: project, allowExternal: true })).toMatchObject({ ok: true });
        const editor = createMotionEditor(workspace, { executable, catalogDirectory });
        try {
            expect(await editor.open({ projectPath: project })).toMatchObject({ ok: false, error: { code: 'ENGINE_FAILURE' } });
            expect(await (await import('node:fs/promises')).readFile(receipt, 'utf8')).toBe(project);
        } finally { editor.dispose(); }
    });
    it('rejects browser-supplied endpoints and unowned resource bindings', async () => {
        const { root } = await fixture(); const editor = createMotionEditor(root);
        expect(await editor.open({ projectPath: '.', url: 'http://127.0.0.1:12345' })).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } });
        expect(await editor.state({ bindingId: '00000000-0000-4000-8000-000000000000' })).toMatchObject({ ok: false, error: { code: 'BINDING_NOT_FOUND' } });
        expect(await editor.resource({ bindingId: '00000000-0000-4000-8000-000000000000', resourceId: '../secret', offset: 0 })).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } }); editor.dispose();
    });
    it('cancels an opening owner before spawning the engine and acknowledges its release', async () => {
        const { root, project } = await fixture(); const editor = createMotionEditor(root, { executable: '/does-not-exist/mh' });
        const bindingId = '00000000-0000-4000-8000-000000000001';
        const opening = editor.open({ projectPath: project, bindingId });
        expect(await editor.close({ bindingId })).toEqual({ ok: true, value: { closed: true } });
        expect(await opening).toMatchObject({ ok: false, error: { code: 'BINDING_NOT_FOUND' } });
        expect(await editor.state({ bindingId })).toMatchObject({ ok: false, error: { code: 'BINDING_NOT_FOUND' } }); editor.dispose();
    });
});

describe('fresh saved project context', () => {
    it('reads a new native document for every request and never exposes native host fields', async () => {
        const { root, project } = await fixture();
        const statePath = join(root, 'native-state.json'), executable = join(root, 'context-engine.cjs');
        const nativeState = (revision: number) => ({ projectDirectory: project, document: { revision, instances: { root: {} }, settings: {}, rootInstanceId: 'root' }, schema: {}, buildId: 'build-' + revision, generation: String(revision), styles: [], assets: [], studioSessions: [{ private: true }], projectEntry: '/native/private' });
        await writeFile(statePath, JSON.stringify(nativeState(1)));
        await writeFile(executable, '#!/usr/bin/env node\nprocess.stdout.write(require("node:fs").readFileSync(' + JSON.stringify(statePath) + '));', { mode: 0o755 });
        const editor = createMotionEditor(root, { executable });
        try {
            const first = await editor.context({ projectPath: project });
            expect(first).toMatchObject({ ok: true, value: { state: { document: { revision: 1 } }, view: null, observedAt: null } });
            await writeFile(statePath, JSON.stringify(nativeState(2)));
            const second = await editor.context({ projectPath: project });
            expect(second).toMatchObject({ ok: true, value: { state: { document: { revision: 2 } }, view: null } });
            if (second.ok) { expect(second.value.state.studioSessions).toBeUndefined(); expect(second.value.state.projectEntry).toBeUndefined(); }
            expect(await editor.context({ projectPath: root + '-outside' })).toMatchObject({ ok: false });
        } finally { editor.dispose(); }
    });
    it('rejects view events without an owned live editor binding', async () => {
        const { root } = await fixture(); const editor = createMotionEditor(root);
        expect(await editor.view({ bindingId: '00000000-0000-4000-8000-000000000001', view: { playback: { time: 6.5 } } })).toMatchObject({ ok: false, error: { code: 'BINDING_NOT_FOUND' } });
        editor.dispose();
    });
});

it('reports an unsupported installed native runtime without calling it a project failure', async () => {
 const { root, project } = await fixture();
 const server = createServer((_request, response) => response.end('<meta name="mh-base" content="/s/test"><meta name="mh-api" content="/s/test/api"><meta name="mh-version" content="0.1.9">'));
 await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
 const address = server.address() as { port: number };
 const executable = join(root, 'unsupported-engine.cjs');
 await writeFile(executable, '#!/usr/bin/env node\nprocess.stdout.write(' + JSON.stringify(JSON.stringify({ sessionUrl: `http://127.0.0.1:${address.port}/s/test`, directory: project })) + ');', { mode: 0o755 });
 const editor = createMotionEditor(root, { executable });
 try { expect(await editor.open({ projectPath: project })).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } }); }
 finally { editor.dispose(); await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done())); }
});
