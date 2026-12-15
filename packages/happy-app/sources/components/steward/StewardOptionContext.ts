import * as React from 'react';
import type { StewardOptionRecommendation } from '@slopus/happy-wire';

export interface StewardOptionAnsweredPayload {
    answer: string;
    responseKey?: string;
    optionIndex?: number;
}

export interface ActiveStewardOptionRecommendation {
    stableTurnId: string;
    recommendation: StewardOptionRecommendation;
    onOptionAnswered?: (payload: StewardOptionAnsweredPayload) => void;
}

/**
 * Provides an active Steward preference match for `<options>` on the latest
 * assistant message keyed by stable cross-reprojection turn identity (P2-2).
 */
export const StewardOptionRecommendationContext = React.createContext<ActiveStewardOptionRecommendation | null>(null);
