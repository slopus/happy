import * as React from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error react-test-renderer is used through its narrow runtime surface.
import TestRenderer from 'react-test-renderer';

const replace = vi.fn();
vi.mock('react-native', () => ({ View: 'View' }));
vi.mock('expo-router', () => ({ useRouter: () => ({ replace }) }));

import RetiredRelationshipAdvisorSettingsScreen from './relationship-advisor';

describe('RetiredRelationshipAdvisorSettingsScreen', () => {
    it('redirects legacy /settings/relationship-advisor links back to Home', () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        replace.mockReset();

        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<RetiredRelationshipAdvisorSettingsScreen />);
        });

        expect(replace).toHaveBeenCalledExactlyOnceWith('/');
        act(() => renderer.unmount());
    });
});
