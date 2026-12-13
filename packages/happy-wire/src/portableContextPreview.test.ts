import { describe, expect, it } from 'vitest';
import type { PortableContextItem, PortableContextSnapshot } from './portableContext';
import { buildPortableContextPreview, extractTouchedWorkspaceFiles } from './portableContextPreview';

function makeSnapshot(items: PortableContextItem[]): PortableContextSnapshot {
    return {
        version: 1,
        id: '9efc1c63-e694-44c6-b14e-3b1e6fae0706',
        rootSessionId: 'root',
        sourceSessionId: 'root',
        heads: [{ sessionId: 'root', throughSeq: 100, afterSeq: 0 }],
        items,
    };
}

describe('buildPortableContextPreview deterministic map', () => {
    it('surfaces early media attachments (e.g. seq=2 screenshot) even when omitted from full text selection, separating tool JSON blobs', () => {
        const items: PortableContextItem[] = [
            {
                id: 'root/2/0',
                sourceSessionId: 'root',
                seq: 2,
                role: 'tool',
                text: 'Historical attachment: design-spec.png\nUse thread_attachment with attachmentId root/2/0/attachment to read the original.',
                attachments: [{
                    id: 'root/2/0/attachment',
                    sourceSessionId: 'root',
                    ref: 'sessions/root/attachments/img-1.png',
                    name: 'design-spec.png',
                    size: 1441518,
                    kind: 'image',
                    mimeType: 'image/png',
                    encrypted: true,
                }],
            },
            {
                id: 'root/3/0',
                sourceSessionId: 'root',
                seq: 3,
                role: 'user',
                text: 'Initial goal: build phase 1 foundation',
            },
            {
                id: 'root/4/0',
                sourceSessionId: 'root',
                seq: 4,
                role: 'tool',
                text: 'Historical tool result for call-1 (completed):\n' + 'x'.repeat(20000),
                attachments: [{
                    id: 'root/4/0/output-json',
                    sourceSessionId: 'root',
                    ref: 'sessions/root/attachments/tool-out.json',
                    name: 'tool-output.json',
                    size: 50000,
                    kind: 'file',
                    mimeType: 'application/json',
                    encrypted: true,
                }],
            },
            {
                id: 'root/5/0',
                sourceSessionId: 'root',
                seq: 5,
                role: 'user',
                text: 'Latest confirmation: go ahead',
            },
        ];

        const preview = buildPortableContextPreview(makeSnapshot(items), [], 5000);
        expect(new TextEncoder().encode(preview).length).toBeLessThanOrEqual(5000);
        expect(preview).toContain('Deterministic Context Map');
        expect(preview).toContain('design-spec.png');
        expect(preview).toContain('attachmentId=root/2/0/attachment');
        expect(preview).toContain('seq=2');
        expect(preview).toContain('1 large tool JSON payload attachment');
    });

    it('extracts structured read/write workspace files and prioritizes writes over reads', () => {
        const items: PortableContextItem[] = [
            {
                id: 'root/1/0',
                sourceSessionId: 'root',
                seq: 1,
                role: 'tool',
                text: 'Historical tool call c1: read_file\n{"Path":"/repo/packages/happy-wire/src/delegation.ts"}',
            },
            {
                id: 'root/2/0',
                sourceSessionId: 'root',
                seq: 2,
                role: 'tool',
                text: 'Historical tool call c2: edit_file\n{"file_path":"/repo/packages/happy-cli/src/daemon/delegationRuntime.ts","Target":"a"}',
            },
            {
                id: 'root/3/0',
                sourceSessionId: 'root',
                seq: 3,
                role: 'tool',
                text: 'Historical tool call c3: Bash\n{"command":"echo https://example.com/not-a-file"}',
            },
        ];

        const files = extractTouchedWorkspaceFiles(items);
        expect(files).toEqual([
            { path: '/repo/packages/happy-cli/src/daemon/delegationRuntime.ts', operation: 'write', seq: 2 },
            { path: '/repo/packages/happy-wire/src/delegation.ts', operation: 'read', seq: 1 },
        ]);

        const preview = buildPortableContextPreview(makeSnapshot(items), [], 8000);
        const mapSection = preview.slice(preview.indexOf('--- Deterministic Context Map ---'), preview.indexOf('--- End Context Map ---'));
        expect(mapSection).toContain('[write] /repo/packages/happy-cli/src/daemon/delegationRuntime.ts');
        expect(mapSection).toContain('[read] /repo/packages/happy-wire/src/delegation.ts');
        expect(mapSection).not.toContain('https://example.com');
    });

    it('indexes omitted assistant/user turns with headings, 160-char prefix, and trailing caveats, while prioritizing pinnedItemIds', () => {
        const longReply = [
            '# Architecture Proposal',
            '## Core Primitives',
            'A'.repeat(2200),
            '## Constraints',
            'Never degrade silently to an AI summary when snapshot mount fails.',
        ].join('\n');
        const pinnedDecision = 'Pinned red-line: do not touch existing MessageComposer Tab shortcut.';
        const items: PortableContextItem[] = [
            { id: 'root/1/0', sourceSessionId: 'root', seq: 1, role: 'user', text: 'First goal' },
            { id: 'root/2/0', sourceSessionId: 'root', seq: 2, role: 'user', text: pinnedDecision },
            { id: 'root/3/0', sourceSessionId: 'root', seq: 3, role: 'assistant', text: longReply },
            {
                id: 'root/4/0',
                sourceSessionId: 'root',
                seq: 4,
                role: 'tool',
                text: 'Historical tool result for missing-call (completed):\n[The result body is absent from the persisted source record; the cause is unknown.]',
                nativeToolCallId: 'missing-call',
                nativeResultMissing: true,
            },
            { id: 'root/5/0', sourceSessionId: 'root', seq: 5, role: 'assistant', text: 'B'.repeat(2200) },
            { id: 'root/6/0', sourceSessionId: 'root', seq: 6, role: 'user', text: 'Confirmed, start Phase 1.' },
        ];

        const preview = buildPortableContextPreview(makeSnapshot(items), [], 3800, {
            pinnedItemIds: ['root/2/0', 'root/999/0'],
        });
        expect(new TextEncoder().encode(preview).length).toBeLessThanOrEqual(3800);
        // Pinned item is included verbatim and flagged in map; missing pinned id is flagged explicitly.
        expect(preview).toContain(pinnedDecision);
        expect(preview).toContain('[seq=2; role=user; included-below] itemId=root/2/0');
        expect(preview).toContain('[not-in-snapshot] itemId=root/999/0');
        // Omitted long assistant reply gets headings + tail cue so trailing red-line survives in the map.
        expect(preview).toContain('itemId=root/3/0');
        expect(preview).toContain('Architecture Proposal');
        expect(preview).toContain('Never degrade silently');
        // Explicitly counts missing persisted tool results separately from omitted items.
        expect(preview).toContain('missing persisted tool results: 1');
    });

    it('does not unnecessarily omit items when all eligible items fit within byteCap', () => {
        const items: PortableContextItem[] = [
            { id: 'root/1/0', sourceSessionId: 'root', seq: 1, role: 'user', text: 'alpha' },
            { id: 'root/2/0', sourceSessionId: 'root', seq: 2, role: 'assistant', text: 'beta' },
            { id: 'root/3/0', sourceSessionId: 'root', seq: 3, role: 'user', text: 'gamma' },
        ];
        const preview = buildPortableContextPreview(makeSnapshot(items), [], 64000);
        expect(preview).toContain('omitted from this import: 0');
        expect(preview).not.toContain('Omitted history map');
        expect(preview).toContain('alpha');
        expect(preview).toContain('beta');
        expect(preview).toContain('gamma');
    });

    it('extracts root-level filenames, distinguishes native-covered pins, and keeps map end marker & tiny byteCap intact', () => {
        const items: PortableContextItem[] = [
            { id: 'root/1/0', sourceSessionId: 'root', seq: 1, role: 'user', text: 'Already in native context' },
            {
                id: 'root/2/0',
                sourceSessionId: 'root',
                seq: 2,
                role: 'tool',
                text: 'Historical tool call c1: edit_file\n{"Path":"README.md"}',
            },
            {
                id: 'root/3/0',
                sourceSessionId: 'root',
                seq: 3,
                role: 'tool',
                text: 'Historical tool call c2: read_file\n{"path":"Dockerfile"}',
            },
            { id: 'root/4/0', sourceSessionId: 'root', seq: 4, role: 'user', text: 'Latest turn' },
        ];
        const files = extractTouchedWorkspaceFiles(items);
        expect(files).toEqual([
            { path: 'README.md', operation: 'write', seq: 2 },
            { path: 'Dockerfile', operation: 'read', seq: 3 },
        ]);

        const coveredPreview = buildPortableContextPreview(
            makeSnapshot(items),
            [{ sessionId: 'root', afterSeq: 0, throughSeq: 1 }],
            4000,
            { pinnedItemIds: ['root/1/0'] },
        );
        expect(coveredPreview).toContain('[seq=1; role=user; already-in-native-context] itemId=root/1/0');
        expect(coveredPreview).not.toContain('[not-in-snapshot] itemId=root/1/0');
        expect(coveredPreview).toContain('--- End Context Map ---');

        // Tight map budget must never slice mid-line or drop End Context Map marker.
        for (const cap of [200, 900, 1400]) {
            const tight = buildPortableContextPreview(makeSnapshot(items), [], cap, { pinnedItemIds: ['root/1/0'] });
            expect(new TextEncoder().encode(tight).length).toBeLessThanOrEqual(cap);
            if (tight.includes('--- Deterministic Context Map ---')) {
                expect(tight).toContain('--- End Context Map ---');
            }
        }
    });

    it('recognizes root dotfiles (.gitignore) and CODEOWNERS and never chops long omitted itemIds', () => {
        const longItemId = `root/3/${'segment-'.repeat(40)}tail`;
        const items: PortableContextItem[] = [
            { id: 'root/1/0', sourceSessionId: 'root', seq: 1, role: 'user', text: 'Initial prompt' },
            {
                id: 'root/2/0',
                sourceSessionId: 'root',
                seq: 2,
                role: 'tool',
                text: 'Historical tool call c1: edit_file\n{"Path":".gitignore"}',
            },
            {
                id: 'root/2/1',
                sourceSessionId: 'root',
                seq: 2,
                role: 'tool',
                text: 'Historical tool call c2: read_file\n{"path":"CODEOWNERS"}',
            },
            {
                id: longItemId,
                sourceSessionId: 'root',
                seq: 3,
                role: 'assistant',
                text: 'X'.repeat(3000),
            },
            { id: 'root/4/0', sourceSessionId: 'root', seq: 4, role: 'user', text: 'Latest turn' },
        ];
        expect(extractTouchedWorkspaceFiles(items)).toEqual([
            { path: '.gitignore', operation: 'write', seq: 2 },
            { path: 'CODEOWNERS', operation: 'read', seq: 2 },
        ]);
        const preview = buildPortableContextPreview(makeSnapshot(items), [], 3600);
        expect(new TextEncoder().encode(preview).length).toBeLessThanOrEqual(3600);
        expect(preview).toContain(`itemId=${longItemId};`);
    });
});
