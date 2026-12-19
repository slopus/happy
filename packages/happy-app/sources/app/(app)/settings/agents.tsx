import * as React from 'react';
import { Pressable, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { AgentDefaultsFields, clearSingleAgentOverrides, hasAnyAgentOverride } from '@/components/codingAgents/AgentDefaultsFields';
import { ItemGroup } from '@/components/ItemGroup';
import { ItemList } from '@/components/ItemList';
import { SettingsScopeBar } from '@/components/settings/SettingsScopeBar';
import { Typography } from '@/constants/Typography';
import { useNewSessionDraft } from '@/hooks/useNewSessionDraft';
import {
    agentKeys,
    setAgentDefaultOverride,
    type AgentDefaultField,
    type AgentKey,
} from '@/sync/agentDefaults';
import { useSettingMutable } from '@/sync/storage';
import { t } from '@/text';

const agentLabels: Record<AgentKey, string> = {
    claude: 'Claude Code',
    codex: 'Codex',
    gemini: 'Gemini',
    opencode: 'OpenCode',
    antigravity: 'Antigravity',
    openclaw: 'OpenClaw',
};

export default function AgentDefaultsSettingsScreen() {
    const { theme } = useUnistyles();
    const [agentDefaultOverrides, setAgentDefaultOverrides] = useSettingMutable('agentDefaultOverrides');

    const updateOverride = React.useCallback((
        agent: AgentKey,
        field: AgentDefaultField,
        value: string | null,
    ) => {
        setAgentDefaultOverrides(setAgentDefaultOverride(agentDefaultOverrides, agent, field, value));
        useNewSessionDraft.getState().reconcileCodexDefaults();
    }, [agentDefaultOverrides, setAgentDefaultOverrides]);

    const hasAnyOverride = Object.keys(agentDefaultOverrides ?? {}).length > 0;

    return (
        <ItemList style={{ paddingTop: 0 }}>
            {hasAnyOverride ? (
                <SettingsScopeBar
                    items={[]}
                    actions={
                        <Pressable
                            testID="agent-defaults-clear-all"
                            accessibilityRole="button"
                            accessibilityLabel={t('agentDefaults.clearOverrides')}
                            onPress={() => {
                                setAgentDefaultOverrides({});
                                useNewSessionDraft.getState().reconcileCodexDefaults();
                            }}
                            style={({ pressed }) => [
                                styles.clearButton,
                                { borderColor: theme.colors.divider },
                                pressed && { backgroundColor: theme.colors.surfacePressed },
                            ]}
                        >
                            <Ionicons name="refresh-outline" size={14} color={theme.colors.textSecondary} />
                            <Text style={[styles.clearText, { color: theme.colors.textSecondary }]}>
                                {t('agentDefaults.clearOverrides')}
                            </Text>
                        </Pressable>
                    }
                />
            ) : null}

            {agentKeys.map((agent) => (
                <ItemGroup
                    key={agent}
                    title={agentLabels[agent]}
                    footer={hasAnyAgentOverride(agentDefaultOverrides, agent) ? undefined : undefined}
                >
                    <AgentDefaultsFields
                        agent={agent}
                        overrides={agentDefaultOverrides}
                        onUpdateOverride={updateOverride}
                    />
                </ItemGroup>
            ))}
        </ItemList>
    );
}

export { clearSingleAgentOverrides };

const styles = StyleSheet.create(() => ({
    clearButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
    },
    clearText: {
        ...Typography.default('regular'),
        fontSize: 13,
    },
}));
