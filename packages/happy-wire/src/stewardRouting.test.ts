import { expect, it } from 'vitest';
import {
    changeStewardRouting, stewardBlocked, stewardRoute, StewardRouteSchema,
    STEWARD_ROUTES, StewardWorkSchema,
} from './stewardRouting';

it('resolves explicit project disable, override, inheritance and immutable defaults independently', () => {
    expect(Object.keys(STEWARD_ROUTES)).toHaveLength(9);
    for (const work of StewardWorkSchema.options) expect(StewardRouteSchema.parse(stewardRoute(undefined, null, work))).toEqual(STEWARD_ROUTES[work]);
    const global = changeStewardRouting(undefined, { action: 'set', work: 'review', project: null, route: STEWARD_ROUTES.planning });
    const disabled = changeStewardRouting(global, { action: 'set', work: 'review', project: '/p', route: null });
    expect(stewardRoute(disabled, '/p', 'review')).toBeNull();
    expect(stewardRoute(disabled, '/p2', 'review')).toEqual(STEWARD_ROUTES.planning);
    expect(stewardRoute(changeStewardRouting(disabled, { action: 'reset', project: '/p', work: 'review' }), '/p', 'review')).toEqual(STEWARD_ROUTES.planning);
    expect(stewardRoute(undefined, null, 'review')?.model).toBe('gpt-6.3-astra');
    expect(stewardRoute(undefined, null, 'frontend')).toEqual({ connection: 'antigravity', model: 'gemini-4-neon', effort: 'high' });
    expect(stewardRoute(undefined, null, 'visual')).toEqual({ connection: 'antigravity', model: 'gemini-4-neon', effort: 'high' });
});
it('excludes broken aliases and scopes user exclusions to one connection', () => {
    expect(stewardBlocked(undefined, { connection: 'magpie', model: 'deepseek/DeepSeek-V4.1-Flash' })).toBe(true);
    const member = { connection: 'magpie' as const, model: 'current/model' };
    const routing = changeStewardRouting(undefined, { ...member, action: 'availability', blocked: true });
    expect(stewardBlocked(routing, member)).toBe(true);
    expect(stewardBlocked(routing, { ...member, connection: 'codex' })).toBe(false);
    expect(stewardBlocked(changeStewardRouting(routing, { ...member, action: 'availability', blocked: false }), member)).toBe(false);
});
