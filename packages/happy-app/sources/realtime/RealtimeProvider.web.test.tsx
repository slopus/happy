import * as React from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error react-test-renderer is only used for this component harness.
import TestRenderer from 'react-test-renderer';
import { RealtimeProvider } from './RealtimeProvider.web';
import { RealtimeVoiceSession } from './RealtimeVoiceSession.web';

describe('RealtimeProvider.web', () => {
    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    });

    it('passes children through directly without mounting legacy realtime voice', async () => {
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(
                <RealtimeProvider>
                    <span data-testid="child">ready</span>
                </RealtimeProvider>,
            );
        });
        expect(renderer.toJSON()).toEqual({
            type: 'span',
            props: { 'data-testid': 'child' },
            children: ['ready'],
        });
        await act(async () => {
            renderer.unmount();
        });
    });

    it('exports a no-op RealtimeVoiceSession on web', async () => {
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<RealtimeVoiceSession />);
        });
        expect(renderer.toJSON()).toBeNull();
        await act(async () => {
            renderer.unmount();
        });
    });
});
