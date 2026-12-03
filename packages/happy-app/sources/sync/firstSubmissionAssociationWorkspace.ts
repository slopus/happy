import { normalizeAssociationDirectory } from './composeAssociationDraft';

/** A spawned session may report the realpath of a selected home-directory symlink. */
export async function resolveFirstSubmissionAssociationWorkspace(input: { machineId: string; path: string }, deps: {
    metadata(): { machineId?: string; path: string } | null | undefined;
    canonicalDirectory(path: string): Promise<{ success: boolean; path?: string }>;
    current(): boolean;
}): Promise<string> {
    const expected = normalizeAssociationDirectory(input.path);
    const assertTarget = () => {
        const metadata = deps.metadata();
        if (!deps.current() || !expected || metadata?.machineId !== input.machineId
            || !normalizeAssociationDirectory(metadata.path)) throw new Error('The association workspace changed.');
        return metadata;
    };
    const metadata = assertTarget();
    const actual = normalizeAssociationDirectory(metadata.path)!;
    if (actual === expected) return metadata.path;
    // One read-only RPC proves the alias on the selected machine. A different
    // workspace or a failed lookup must never be accepted as a convenient fallback.
    const canonical = await deps.canonicalDirectory(input.path);
    const latest = assertTarget();
    if (latest.path !== metadata.path || !canonical.success || !canonical.path
        || normalizeAssociationDirectory(canonical.path) !== actual) throw new Error('The spawned session does not match the selected association workspace.');
    return latest.path;
}
