import { describe, expect, it } from 'vitest';
import { multiplyColorOpacity } from './colorOpacity';

describe('multiplyColorOpacity', () => {
    it('为不透明颜色应用目标透明度', () => {
        expect(multiplyColorOpacity('#000000', 0.25)).toBe('rgba(0, 0, 0, 0.25)');
    });

    it('保留原始透明度并按比例叠加', () => {
        expect(multiplyColorOpacity('rgba(12, 34, 56, 0.4)', 0.25))
            .toBe('rgba(12, 34, 56, 0.1)');
    });

    it('支持 Unistyles Web 的 CSS 变量颜色并转换为 color-mix', () => {
        expect(multiplyColorOpacity('var(--colors-success)', 0.15))
            .toBe('color-mix(in srgb, var(--colors-success) 15%, transparent)');
        expect(multiplyColorOpacity('var(--colors-accent)', 0.16))
            .toBe('color-mix(in srgb, var(--colors-accent) 16%, transparent)');
        expect(multiplyColorOpacity('var(--colors-accent, var(--fallback, #fff))', 0.2))
            .toBe('color-mix(in srgb, var(--colors-accent, var(--fallback, #fff)) 20%, transparent)');
    });

    it('边界透明度收敛到 [0, 1]，非合法 var 或非有限值保持原值', () => {
        expect(multiplyColorOpacity('#000000', -0.5)).toBe('rgba(0, 0, 0, 0)');
        expect(multiplyColorOpacity('#000000', 1.5)).toBe('rgb(0, 0, 0)');
        expect(multiplyColorOpacity('#000000', Number.NaN)).toBe('#000000');
        expect(multiplyColorOpacity('var(--a) var(--b)', 0.2)).toBe('var(--a) var(--b)');
        expect(multiplyColorOpacity('var()', 0.2)).toBe('var()');
    });

    it('无法解析颜色时返回原值', () => {
        expect(multiplyColorOpacity('not-a-color', 0.25)).toBe('not-a-color');
    });
});
