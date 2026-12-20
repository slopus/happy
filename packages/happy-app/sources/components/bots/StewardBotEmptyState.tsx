import * as React from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { Text } from '@/components/StyledText';
import type { Session } from '@/sync/storageTypes';
import { t } from '@/text';
import {
    getBotAvatarIonicon,
    getStewardBotAvatar,
    getStewardBotDisplayName,
    getStewardBotDriverLabel,
} from './stewardBotUtils';

export interface StewardBotEmptyStateProps {
    session: Session;
    onPickStarter?: (text: string) => void;
}

/**
 * Orca-inspired zero-opening-wall welcome screen for Steward Bot sessions.
 * Replaces the legacy 600-word prompt dump with a calm identity card and quick starter chips.
 */
export const StewardBotEmptyState = React.memo(function StewardBotEmptyState({
    session,
    onPickStarter,
}: StewardBotEmptyStateProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const name = getStewardBotDisplayName(session, t('stewardBot.globalDefaultName'));
    const avatar = getStewardBotAvatar(session);
    const engine = getStewardBotDriverLabel(session.metadata?.flavor);
    const starters = React.useMemo(
        () => [t('stewardBot.starter1'), t('stewardBot.starter2'), t('stewardBot.starter3')],
        [],
    );

    return (
        <View style={styles.root} testID="steward-bot-empty-state">
            <View style={[styles.avatarBox, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                <Ionicons name={getBotAvatarIonicon(avatar)} size={34} color={theme.colors.accent} />
            </View>
            <Text style={styles.title}>{name}</Text>
            <Text style={styles.subtitle}>{t('stewardBot.emptyDriver', { engine })}</Text>

            <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}>
                <View style={styles.checkRow}>
                    <Ionicons name="checkmark-circle" size={16} color={theme.colors.success} />
                    <Text style={styles.checkText}>{t('stewardBot.emptyCheckProfile')}</Text>
                </View>
                <View style={styles.checkRow}>
                    <Ionicons name="checkmark-circle" size={16} color={theme.colors.success} />
                    <Text style={styles.checkText}>{t('stewardBot.emptyCheckEngines')}</Text>
                </View>
                <View style={styles.checkRow}>
                    <Ionicons name="ellipse-outline" size={16} color={theme.colors.textSecondary} />
                    <Text style={[styles.checkText, styles.checkPending]}>{t('stewardBot.emptyCheckPrompt')}</Text>
                </View>
            </View>

            {onPickStarter ? (
                <View style={styles.starters}>
                    {starters.map((starter, index) => (
                        <Pressable
                            key={index}
                            accessibilityRole="button"
                            onPress={() => onPickStarter(starter)}
                            testID={`steward-bot-starter-${index}`}
                            style={({ pressed }) => [
                                styles.starterChip,
                                {
                                    backgroundColor: pressed ? theme.colors.surfaceSelected : theme.colors.surfaceHigh,
                                    borderColor: theme.colors.divider,
                                },
                            ]}
                        >
                            <Text numberOfLines={2} style={styles.starterText}>{starter}</Text>
                        </Pressable>
                    ))}
                </View>
            ) : null}
        </View>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    root: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 20,
        paddingVertical: 28,
        gap: 10,
    },
    avatarBox: {
        width: 68,
        height: 68,
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        alignItems: 'center',
        justifyContent: 'center',
    },
    title: {
        fontSize: 21,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    subtitle: {
        fontSize: 13,
        color: theme.colors.textSecondary,
        textAlign: 'center',
        marginBottom: 4,
        ...Typography.default(),
    },
    card: {
        width: '100%',
        maxWidth: 400,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 14,
        paddingVertical: 12,
        gap: 10,
    },
    checkRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
    },
    checkText: {
        flex: 1,
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default(),
    },
    checkPending: {
        color: theme.colors.textSecondary,
    },
    starters: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: 8,
        maxWidth: 520,
        marginTop: 6,
    },
    starterChip: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        maxWidth: 320,
    },
    starterText: {
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default(),
    },
}));
