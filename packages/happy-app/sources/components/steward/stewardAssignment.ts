import { type StewardConnection, type StewardRoute, type StewardWork } from '@slopus/happy-wire';
import { t } from '@/text';

export const connections: Record<StewardConnection, string> = {
    codex: 'Codex', antigravity: 'Antigravity', magpie: 'Codex · Magpie',
};
export const workName = (work: StewardWork) => ({
    product: t('steward.workProduct'), planning: t('steward.workPlanning'), writing: t('steward.workWriting'),
    visual: t('steward.workVisual'), frontend: t('steward.workFrontend'), backend: t('steward.workBackend'),
    review: t('steward.workReview'), debug: t('steward.workDebug'), browser: t('steward.workBrowser'),
})[work];

export function routeLabel(route: StewardRoute) {
    return [connections[route.connection], route.model, route.effort].filter(Boolean).join(' · ');
}
