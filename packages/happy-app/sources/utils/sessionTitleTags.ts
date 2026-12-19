import type { Role } from 'react-native';

// RN Web forwards listbox, but Android maps only list and button to native
// accessibility roles for these controls. Keep the ARIA cast on Web.
export function getTagSuggestionRoles(platform: string): { list: Role; option: Role } {
    return platform === 'web'
        ? { list: 'listbox' as Role, option: 'option' }
        : { list: 'list', option: 'button' };
}

export type SessionTitleTagQuery = {
    query: string;
    start: number;
};

export function findSessionTitleTagQuery(value: string): SessionTitleTagQuery | null {
    const match = /(^|\s)#([^#\s]*)$/.exec(value);
    if (!match) return null;
    return {
        query: match[2] ?? '',
        start: match.index + match[1].length,
    };
}

export function removeSessionTitleTagQuery(value: string, start: number): string {
    return value.slice(0, start).trimEnd();
}
