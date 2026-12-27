import { projectFileHash } from './projectFileHash';
import type { PortableContextArchive } from '@slopus/happy-wire';
import { apiSocket } from './apiSocket';

export type RetainPortableContextAttachmentsOptions = {
    /** Locator keys (`JSON.stringify([sessionId, ref])`) already confirmed as
     * permanently unavailable from a pre-retention deleted ancestor. */
    skipKeys?: ReadonlySet<string>;
    /** Filled with locator keys skipped via `onMissingLegacySource`. */
    unavailableKeys?: Set<string>;
    /** Invoked only on HTTP 404 for a legacy manifest-only (`!attachment.storage`)
     * single-source batch. Return true only after proving the target session is
     * still live and the legacy source is permanently deleted; returning false
     * fails closed. */
    onMissingLegacySource?: (sourceSessionId: string, errorMessage: string) => Promise<boolean> | boolean;
};

export function attachmentLocatorKey(sessionId: string, ref: string): string {
    return JSON.stringify([sessionId, ref]);
}

type RetainInput = { sourceSessionId: string; ref: string };
type RetainOutput = { sourceSessionId?: unknown; ref?: unknown; retainedRef?: unknown };

async function verifyRetainedEntry(targetId: string, input: RetainInput, output: RetainOutput, assertCurrent: () => void): Promise<string> {
    // Keep the server's NUL separator as a byte. Android's JNI string bridge
    // would truncate this input before the attachment reference.
    const hash = await projectFileHash(new TextEncoder().encode(`${input.sourceSessionId}\0${input.ref}`));
    assertCurrent();
    const expectedRef = `sessions/${targetId}/attachments/retained-${hash}`;
    if (output?.sourceSessionId !== input.sourceSessionId || output?.ref !== input.ref || output?.retainedRef !== expectedRef) {
        throw new Error('portable-context-attachment-retention-unconfirmed');
    }
    return expectedRef;
}

/** Retain ciphertext under the destination's existing attachment ownership.
 * Never change provenance or the key used to decrypt the original bytes. */
export async function retainPortableContextAttachments(targetId: string, archive: PortableContextArchive,
    assertCurrent: () => void, options?: RetainPortableContextAttachmentsOptions): Promise<PortableContextArchive> {
    const strictPending = new Map<string, RetainInput>();
    const legacyBySource = new Map<string, Map<string, RetainInput>>();
    for (const item of archive.snapshot.items) for (const attachment of item.attachments ?? []) {
        const locator = attachment.storage ?? { sessionId: attachment.sourceSessionId, ref: attachment.ref };
        if (locator.sessionId === targetId) continue;
        const key = attachmentLocatorKey(locator.sessionId, locator.ref);
        if (options?.skipKeys?.has(key)) continue;
        const entry = { sourceSessionId: locator.sessionId, ref: locator.ref };
        // Only split by source for legacy manifest-only attachments when a
        // missing-source policy is supplied; explicit storage and strict callers
        // keep flat 100-item batches to minimize requests and rate-limit pressure.
        if (options?.onMissingLegacySource && !attachment.storage) {
            let group = legacyBySource.get(locator.sessionId);
            if (!group) { group = new Map(); legacyBySource.set(locator.sessionId, group); }
            group.set(key, entry);
        } else {
            strictPending.set(key, entry);
        }
    }
    if (!strictPending.size && !legacyBySource.size) return archive;
    const retained = new Map<string, string>();
    const runGroup = async (inputs: RetainInput[], legacySourceSessionId?: string) => {
        for (let offset = 0; offset < inputs.length; offset += 100) {
            assertCurrent();
            const batch = inputs.slice(offset, offset + 100);
            const response = await apiSocket.request(`/v1/sessions/${encodeURIComponent(targetId)}/attachments/retain`, {
                method: 'POST', body: JSON.stringify({ attachments: batch }), headers: { 'Content-Type': 'application/json' },
            });
            assertCurrent();
            if (!response.ok) {
                if (response.status === 404 && legacySourceSessionId && options?.onMissingLegacySource) {
                    let body: { error?: unknown; retained?: unknown } | null = null;
                    try { body = await response.json(); } catch {}
                    const errorMessage = typeof body?.error === 'string' ? body.error : '';
                    assertCurrent();
                    if (await options.onMissingLegacySource(legacySourceSessionId, errorMessage)) {
                        assertCurrent();
                        const batchByKey = new Map(batch.map(item => [attachmentLocatorKey(item.sourceSessionId, item.ref), item] as const));
                        if (body && body.retained !== undefined) {
                            if (!Array.isArray(body.retained)) throw new Error('portable-context-attachment-retention-unconfirmed');
                            for (const rawOutput of body.retained as RetainOutput[]) {
                                if (typeof rawOutput?.sourceSessionId !== 'string' || typeof rawOutput?.ref !== 'string') {
                                    throw new Error('portable-context-attachment-retention-unconfirmed');
                                }
                                const key = attachmentLocatorKey(rawOutput.sourceSessionId, rawOutput.ref);
                                const matching = batchByKey.get(key);
                                if (!matching) throw new Error('portable-context-attachment-retention-unconfirmed');
                                const confirmedRef = await verifyRetainedEntry(targetId, matching, rawOutput, assertCurrent);
                                retained.set(key, confirmedRef);
                            }
                        }
                        for (const item of batch) {
                            const key = attachmentLocatorKey(item.sourceSessionId, item.ref);
                            if (!retained.has(key)) options.unavailableKeys?.add(key);
                        }
                        continue;
                    }
                }
                throw new Error('portable-context-attachment-retention-failed');
            }
            const result = await response.json();
            assertCurrent();
            if (!Array.isArray(result?.attachments) || result.attachments.length !== batch.length) throw new Error('portable-context-attachment-retention-unconfirmed');
            for (let i = 0; i < batch.length; i++) {
                const input = batch[i];
                const confirmedRef = await verifyRetainedEntry(targetId, input, result.attachments[i], assertCurrent);
                retained.set(attachmentLocatorKey(input.sourceSessionId, input.ref), confirmedRef);
            }
        }
    };
    if (strictPending.size) await runGroup([...strictPending.values()]);
    for (const [sourceSessionId, group] of legacyBySource) {
        await runGroup([...group.values()], sourceSessionId);
    }
    if (!retained.size) return archive;
    return { ...archive, snapshot: { ...archive.snapshot, items: archive.snapshot.items.map(item => ({ ...item,
        ...(item.attachments ? { attachments: item.attachments.map(attachment => {
            const locator = attachment.storage ?? { sessionId: attachment.sourceSessionId, ref: attachment.ref };
            const ref = retained.get(attachmentLocatorKey(locator.sessionId, locator.ref));
            return ref ? { ...attachment, storage: { sessionId: targetId, ref } } : attachment;
        }) } : {}),
    })) } };
}
