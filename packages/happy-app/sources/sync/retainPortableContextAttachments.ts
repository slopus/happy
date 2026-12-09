import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import type { PortableContextArchive } from '@slopus/happy-wire';
import { apiSocket } from './apiSocket';

/** Retain ciphertext under the destination's existing attachment ownership.
 * Never change provenance or the key used to decrypt the original bytes. */
export async function retainPortableContextAttachments(targetId: string, archive: PortableContextArchive,
    assertCurrent: () => void): Promise<PortableContextArchive> {
    const pending = new Map<string, { sourceSessionId: string; ref: string }>();
    for (const item of archive.snapshot.items) for (const attachment of item.attachments ?? []) {
        const locator = attachment.storage ?? { sessionId: attachment.sourceSessionId, ref: attachment.ref };
        if (locator.sessionId === targetId) continue;
        pending.set(JSON.stringify([locator.sessionId, locator.ref]), { sourceSessionId: locator.sessionId, ref: locator.ref });
    }
    if (!pending.size) return archive;
    const retained = new Map<string, string>();
    const inputs = [...pending.values()];
    for (let offset = 0; offset < inputs.length; offset += 100) {
        assertCurrent();
        const batch = inputs.slice(offset, offset + 100);
        const response = await apiSocket.request(`/v1/sessions/${encodeURIComponent(targetId)}/attachments/retain`, {
            method: 'POST', body: JSON.stringify({ attachments: batch }), headers: { 'Content-Type': 'application/json' },
        });
        assertCurrent();
        if (!response.ok) throw new Error('portable-context-attachment-retention-failed');
        const result = await response.json();
        assertCurrent();
        if (!Array.isArray(result?.attachments) || result.attachments.length !== batch.length) throw new Error('portable-context-attachment-retention-unconfirmed');
        for (let i = 0; i < batch.length; i++) {
            const input = batch[i], output = result.attachments[i];
            const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, `${input.sourceSessionId}\0${input.ref}`);
            assertCurrent();
            if (output?.sourceSessionId !== input.sourceSessionId || output?.ref !== input.ref
                || output?.retainedRef !== `sessions/${targetId}/attachments/retained-${hash}`) throw new Error('portable-context-attachment-retention-unconfirmed');
            retained.set(JSON.stringify([input.sourceSessionId, input.ref]), output.retainedRef);
        }
    }
    return { ...archive, snapshot: { ...archive.snapshot, items: archive.snapshot.items.map(item => ({ ...item,
        ...(item.attachments ? { attachments: item.attachments.map(attachment => {
            const locator = attachment.storage ?? { sessionId: attachment.sourceSessionId, ref: attachment.ref };
            const ref = retained.get(JSON.stringify([locator.sessionId, locator.ref]));
            return ref ? { ...attachment, storage: { sessionId: targetId, ref } } : attachment;
        }) } : {}),
    })) } };
}
