export const METHOD_IDS = ['socratic', 'two-layer', 'reverse-engineer', 'vertical-horizontal', 'fact-check', 'expert-panel', 'first-principles', 'cross-domain', 'steelman', 'min-experiment', 'hidden-talent', 'life-design', 'teach-me'] as const;
export type ThinkingMethodId = typeof METHOD_IDS[number];
export const GROUP_IDS = ['clarify', 'learn', 'solve', 'decide', 'life'] as const;
export type ThinkingGroup = typeof GROUP_IDS[number];
export type ThinkingKind = 'direct' | 'guided' | 'two_phase' | 'learning';

export interface ThinkingMethodMetadata {
    id: ThinkingMethodId;
    group: ThinkingGroup;
    kind: ThinkingKind;
    number?: number;
}

export interface ThinkingMethod extends ThinkingMethodMetadata {
    originalPrompt: string;
    originalPromptEn: string;
    adaptation: string;
}

export const TEACH_ME_INSTRUCTION = 'Use the current conversation to identify the concept the user is learning. Start from their demonstrated knowledge and experience, then explain the key mechanism with a concrete transferable example. Continue the same learning topic across turns and build on actual previous replies; do not restart onboarding. If the user has named what is unclear, explain it directly. Ask at most one relevant question only when the answer would materially change the explanation. Do not impose quizzes or repeatedly ask whether they understand. Optional self-checks and exercises are requested by the user; never infer mastery from silence.';

export const THINKING_SOURCE = {
    repository: 'https://github.com/zdrjson/thinking-prompts-skill',
    commit: '5c38a09408f868b118e013c820b245b39ca48ec4',
    blob: '297f9fe8da544bd958cf4a29c995af5f082351b0',
    sha256: 'efd09e2c3bfbab0df053b2e49b6b559b30aea7b35f87828cb58aa79794c238bc',
    credit: '框架正文蒸馏自卡兹克；zdrjson 提供整理与封装。原文和 Paws 适配规则分别保留。',
} as const;

export const THINKING_METHOD_METADATA: readonly ThinkingMethodMetadata[] = [
    { id: 'socratic', group: 'clarify', kind: 'guided', number: 1 },
    { id: 'two-layer', group: 'learn', kind: 'direct', number: 2 },
    { id: 'reverse-engineer', group: 'learn', kind: 'direct', number: 3 },
    { id: 'vertical-horizontal', group: 'learn', kind: 'direct', number: 4 },
    { id: 'fact-check', group: 'clarify', kind: 'direct', number: 5 },
    { id: 'expert-panel', group: 'solve', kind: 'direct', number: 6 },
    { id: 'first-principles', group: 'solve', kind: 'direct', number: 7 },
    { id: 'cross-domain', group: 'solve', kind: 'direct', number: 8 },
    { id: 'steelman', group: 'decide', kind: 'two_phase', number: 9 },
    { id: 'min-experiment', group: 'decide', kind: 'direct', number: 10 },
    { id: 'hidden-talent', group: 'life', kind: 'guided', number: 11 },
    { id: 'life-design', group: 'life', kind: 'guided', number: 12 },
    { id: 'teach-me', group: 'learn', kind: 'learning' },
];

type FrameworksJsonModule = {
    default?: {
        frameworks: Array<{
            id: string;
            number?: number;
            kind: ThinkingKind;
            originalPrompt: string;
            originalPromptEn: string;
            pawsAdaptation?: string;
        }>;
    };
    frameworks?: Array<{
        id: string;
        number?: number;
        kind: ThinkingKind;
        originalPrompt: string;
        originalPromptEn: string;
        pawsAdaptation?: string;
    }>;
};

let cachedMethods: ThinkingMethod[] | null = null;
let methodsPromise: Promise<ThinkingMethod[]> | null = null;

/**
 * Lazy-loads the 66 KB bilingual frameworks.json template catalog on demand
 * (only when the Thinking Mode picker opens or a thinking-mode prompt is built).
 */
export async function loadThinkingMethods(): Promise<ThinkingMethod[]> {
    if (cachedMethods) {
        return cachedMethods;
    }
    if (!methodsPromise) {
        methodsPromise = import('./frameworks.json')
            .then((mod) => {
                const raw = mod as unknown as FrameworksJsonModule;
                const frameworks = raw.default?.frameworks ?? raw.frameworks ?? [];
                cachedMethods = THINKING_METHOD_METADATA.map((meta) => {
                    const framework = frameworks.find((method) => method.id === meta.id);
                    return {
                        ...meta,
                        originalPrompt: framework?.originalPrompt ?? TEACH_ME_INSTRUCTION,
                        originalPromptEn: framework?.originalPromptEn ?? TEACH_ME_INSTRUCTION,
                        adaptation: framework?.pawsAdaptation ?? '',
                    };
                });
                return cachedMethods;
            })
            .catch((error) => {
                methodsPromise = null;
                throw error;
            });
    }
    return methodsPromise;
}

export function getCachedThinkingMethods(): ThinkingMethod[] | null {
    return cachedMethods;
}

export function isThinkingMethod(value: unknown): value is ThinkingMethodId {
    return METHOD_IDS.includes(value as ThinkingMethodId);
}
