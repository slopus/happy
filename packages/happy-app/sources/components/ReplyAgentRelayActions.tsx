import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import type { ReplyAgentRelay } from '@/utils/replyAgentRelay';
import { CodingAgentIcon } from './codingAgents/CodingAgentIcon';
import { DesktopShortcutTooltip } from './DesktopShortcutTooltip';

export function ReplyAgentRelayActions({ relay }: { relay: ReplyAgentRelay }) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState<string | null>(null);
    const [focused, setFocused] = React.useState<string | null>(null);
    return <View style={styles.row}>
        <View style={styles.divider} />
        {relay.agents.map(agent => {
            const busy = relay.busyAgent === agent.key;
            const disabled = !agent.available || relay.busyAgent !== null;
            const label = t(agent.available ? 'session.replyRelayAction' : 'session.replyRelayUnavailable', { agent: agent.label });
            return <View key={agent.key} style={styles.slot}
                {...(Platform.OS === 'web' ? { onMouseEnter: () => setHovered(agent.key), onMouseLeave: () => setHovered(null) } : {})}>
                <Pressable
                    testID={`message-agent-relay-${agent.key}-${relay.messageId}`}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ disabled, busy }}
                    disabled={disabled}
                    onFocus={() => setFocused(agent.key)}
                    onBlur={() => setFocused(null)}
                    onPress={() => { void relay.onRelay(agent.key); }}
                    style={({ pressed }) => [styles.button, !agent.available && styles.unavailable,
                        !disabled && (pressed || hovered === agent.key) && styles.hovered,
                        focused === agent.key && styles.focused]}
                >
                    {busy ? <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        : <CodingAgentIcon agent={agent.key} size={18} />}
                </Pressable>
                <DesktopShortcutTooltip testID={`message-agent-relay-tooltip-${agent.key}-${relay.messageId}`} align="center" compact placement="above" label={label}
                    visible={Platform.OS === 'web' && (hovered === agent.key || focused === agent.key)} />
            </View>;
        })}
    </View>;
}

const styles = StyleSheet.create(theme => ({
    row: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    divider: { width: StyleSheet.hairlineWidth, height: 14, backgroundColor: theme.colors.divider, marginHorizontal: 6 },
    slot: { position: 'relative', width: Platform.OS === 'web' ? 28 : 44, height: Platform.OS === 'web' ? 28 : 44 },
    button: { width: '100%', height: '100%', borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
    unavailable: { opacity: 0.35 },
    hovered: { backgroundColor: theme.colors.surfacePressed },
    focused: { backgroundColor: theme.colors.surfaceSelected },
}));
