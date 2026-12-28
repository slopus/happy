import { t } from '@/text';
import type { AgentLauncher } from './launchAgent';

export type CompanionTip = {
    id: string;
    eyebrow: string;
    title: string;
    body: string;
};

export type CompanionAction = {
    id: string;
    icon: string;
    title: string;
    prompt: string;
};

export type AgentSpaceCompanionModel = {
    title: string;
    subtitle?: string;
    tips: CompanionTip[];
    actions: CompanionAction[];
};

export function buildAgentSpaceCompanionModel(agent: AgentLauncher): AgentSpaceCompanionModel {
    return {
        title: t('agentSpace.companion.panelTitle'),
        subtitle: t('agentSpace.companion.panelSubtitle'),
        tips: [],
        actions: agent.presets.map((preset, index) => ({
            id: `preset-${index}`,
            icon: 'message-text-outline',
            title: preset.label,
            prompt: preset.prompt,
        })),
    };
}
