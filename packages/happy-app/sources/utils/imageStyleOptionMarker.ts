// Lightweight detector for legacy [[gpt-image-style:<id>]] option markers so
// MarkdownView and stewardTurn agree on retired style option groups without
// importing the retired image-effects catalog into the runtime bundle.
const LEGACY_IMAGE_STYLE_OPTION_PATTERN = /^\[\[gpt-image-style:([^\]]+)\]\](?:\s*(.*))?$/;

export function isLegacyImageStyleOption(raw: string): boolean {
    return LEGACY_IMAGE_STYLE_OPTION_PATTERN.test(raw.trim());
}

export function hasLegacyImageStyleOption(items: readonly string[]): boolean {
    return items.some(isLegacyImageStyleOption);
}

export function formatLegacyImageStyleOptionLabel(raw: string): string {
    const trimmed = raw.trim();
    const match = trimmed.match(LEGACY_IMAGE_STYLE_OPTION_PATTERN);
    if (!match) return trimmed;
    return match[2]?.trim() || match[1].trim();
}
