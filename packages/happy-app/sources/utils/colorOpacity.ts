import Color from 'color';

function isSingleCssVarExpression(value: string): boolean {
    if (!/^var\(\s*--/.test(value) || !value.endsWith(')')) {
        return false;
    }
    let depth = 0;
    for (let i = 3; i < value.length; i++) {
        const ch = value[i];
        if (ch === '(') depth++;
        else if (ch === ')') {
            depth--;
            if (depth === 0 && i < value.length - 1) return false;
            if (depth < 0) return false;
        }
    }
    return depth === 0;
}

export function multiplyColorOpacity(color: string, alpha: number): string {
    if (typeof color !== 'string' || !Number.isFinite(alpha)) {
        return color;
    }
    const clamped = Math.max(0, Math.min(1, alpha));
    const trimmed = color.trim();
    if (isSingleCssVarExpression(trimmed)) {
        const percent = Number((clamped * 100).toFixed(2));
        return `color-mix(in srgb, ${trimmed} ${percent}%, transparent)`;
    }
    try {
        const parsed = Color(trimmed);
        return parsed.alpha(parsed.alpha() * clamped).rgb().string();
    } catch {
        return color;
    }
}
