import { ChangelogData, ChangelogEntry } from './types';

const EMPTY_CHANGELOG: ChangelogData = { entries: [], latestTitle: '' };

let changelogData: ChangelogData | null = null;
let changelogPromise: Promise<ChangelogData> | null = null;

export async function loadChangelogData(): Promise<ChangelogData> {
    if (changelogData) {
        return changelogData;
    }
    if (!changelogPromise) {
        changelogPromise = import('./changelog.json')
            .then((mod) => {
                const raw = ('default' in mod ? mod.default : mod) as ChangelogData;
                changelogData = raw && Array.isArray(raw.entries) ? raw : EMPTY_CHANGELOG;
                return changelogData;
            })
            .catch(() => {
                changelogPromise = null;
                console.warn('Changelog data not found, returning empty changelog');
                return EMPTY_CHANGELOG;
            });
    }
    return changelogPromise;
}

export function getChangelogData(): ChangelogData {
    return changelogData ?? EMPTY_CHANGELOG;
}

export function getChangelogEntries(): ChangelogEntry[] {
    return getChangelogData().entries;
}

export function getLatestTitle(): string {
    return getChangelogData().latestTitle;
}
