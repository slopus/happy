import { describe, expect, it } from 'vitest';
import { visibleTranscriptBounds } from './transcriptVisibleBounds';

const viewport = { top: 0, bottom: 800 };
const scroller = (top: number, bottom: number, parentElement: any = null) => ({ parentElement,
    matches: (selector: string) => selector === '[data-transcript-inner-scroll]', getBoundingClientRect: () => ({ top, bottom }) });
const row = (top: number, bottom: number, parentElement: any = null) => ({ parentElement, getBoundingClientRect: () => ({ top, bottom }) });

describe('transcript clipped visibility', () => {
    it('excludes an overscan row hidden above the inner scroll viewport', () => {
        expect(visibleTranscriptBounds(row(150, 190, scroller(200, 488)), viewport)).toBeNull();
    });
    it('intersects every inner scroll ancestor as well as the main viewport', () => {
        expect(visibleTranscriptBounds(row(150, 400, scroller(200, 500, scroller(300, 600))), viewport))
            .toEqual({ top: 300, bottom: 400, height: 100 });
    });
    it('retains only the painted part of a partially clipped activity', () => {
        expect(visibleTranscriptBounds(row(180, 220, scroller(200, 488)), viewport))
            .toEqual({ top: 200, bottom: 220, height: 20 });
    });
    it('supports ordinary transcript rows and height-only measurement ports', () => {
        expect(visibleTranscriptBounds(row(-20, 40), viewport)).toEqual({ top: 0, bottom: 40, height: 40 });
        expect(visibleTranscriptBounds({ getBoundingClientRect: () => ({ top: 20, height: 40 }) } as any,
            { top: 0, height: 800 })).toEqual({ top: 20, bottom: 60, height: 40 });
    });
});
