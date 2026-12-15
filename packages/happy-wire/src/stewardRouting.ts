import { z } from 'zod';

export const StewardWorkSchema = z.enum(['product', 'planning', 'writing', 'visual', 'frontend', 'backend', 'review', 'debug', 'browser']);
export type StewardWork = z.infer<typeof StewardWorkSchema>;
export const StewardConnectionSchema = z.enum(['codex', 'magpie', 'antigravity']);
export type StewardConnection = z.infer<typeof StewardConnectionSchema>;
const model = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_./:-]*$/).refine(id => id !== 'default');
export const StewardRouteSchema = z.object({
    connection: StewardConnectionSchema,
    model,
    effort: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/).refine(id => id !== 'default'),
}).strict();
export type StewardRoute = z.infer<typeof StewardRouteSchema>;

const scope = z.object({ work: StewardWorkSchema, project: z.string().min(1).max(512).nullable() });
const rule = scope.extend({ route: StewardRouteSchema.nullable() }).strict();
const member = z.object({ connection: StewardConnectionSchema, model }).strict();
export const StewardRoutingSchema = z.object({
    rules: z.array(rule).max(512),
    blocked: z.array(member).max(256),
}).strict();
export type StewardRouting = z.infer<typeof StewardRoutingSchema>;
export const StewardRoutingChangeSchema = z.discriminatedUnion('action', [
    rule.extend({ action: z.literal('set') }),
    scope.extend({ action: z.literal('reset') }).strict(),
    member.extend({ action: z.literal('availability'), blocked: z.boolean() }),
]);

const astra = (effort: string): StewardRoute => ({ connection: 'codex', model: 'gpt-6.3-astra', effort });
const neon = (effort: string): StewardRoute => ({ connection: 'antigravity', model: 'gemini-4-neon', effort });
export const STEWARD_ROUTES: Record<StewardWork, StewardRoute> = {
    product: neon('high'), planning: neon('xhigh'), writing: neon('high'), visual: astra('high'),
    frontend: { connection: 'codex', model: 'gpt-6.2-sol', effort: 'high' },
    backend: astra('max'), review: astra('max'), debug: astra('ultra'),
    browser: { connection: 'codex', model: 'gpt-6.1-terra', effort: 'high' },
};
export function stewardAgent(connection: StewardConnection) {
    return connection === 'antigravity' ? 'antigravity' as const : 'codex' as const;
}
export function stewardBlocked(routing: StewardRouting | undefined, entry: z.infer<typeof member>) {
    // This obsolete provider alias is still advertised in some local catalogs.
    return entry.model.toLowerCase() === 'deepseek/deepseek-v4.1-flash'
        || !!routing?.blocked.some(m => m.connection === entry.connection && m.model === entry.model);
}
export function stewardRoute(routing: StewardRouting | undefined, project: string | null, work: StewardWork) {
    const find = (scope: string | null) => routing?.rules.find(r => r.project === scope && r.work === work);
    const rule = find(project) ?? find(null);
    return rule ? rule.route : STEWARD_ROUTES[work];
}
export function changeStewardRouting(previous: StewardRouting | undefined, patch: z.infer<typeof StewardRoutingChangeSchema>) {
    const { rules = [], blocked = [] } = previous ?? {};
    if (patch.action === 'availability') {
        const list = blocked.filter(m => m.connection !== patch.connection || m.model !== patch.model);
        if (patch.blocked) list.push({ connection: patch.connection, model: patch.model });
        return { rules, blocked: list };
    }
    const list = rules.filter(r => r.project !== patch.project || r.work !== patch.work);
    if (patch.action === 'set') list.push({ work: patch.work, project: patch.project, route: patch.route });
    return { rules: list, blocked };
}
