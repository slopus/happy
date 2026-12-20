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
    pathBasename,
} from './stewardBotUtils';
import { useStewardBotThreadContext } from './useStewardBotThreadContext';
import {
    AttachSessionsPickerModal,
    GoalProjectPickerModal,
} from './StewardBotContextPickers';

export interface StewardBotEmptyStateProps {
    session: Session;
    onPickStarter?: (text: string) => void;
}

/**
 * Orca-inspired zero-opening-wall welcome screen for Steward Bot sessions.
 * Surfaces Layer 1 memory readiness plus one-tap Layer 2 binding for
 * goal-first-ops projects and existing Paws sessions.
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

    const {
        context,
        machineId,
        offline,
        isGlobalBot,
        supportsContextRpc,
        saving,
        error,
        updateContext,
    } = useStewardBotThreadContext(session);

    const [projectPickerOpen, setProjectPickerOpen] = React.useState(false);
    const [sessionsPickerOpen, setSessionsPickerOpen] = React.useState(false);

    const boundProject = context?.goalProject ?? null;
    const attachedSessions = context?.attachedSessions ?? [];
    const canEditContext = !offline && supportsContextRpc && !saving;

    return (
        <View style={styles.root} testID="steward-bot-empty-state">
            <View style={[styles.avatarBox, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                <Ionicons name={getBotAvatarIonicon(avatar)} size={28} color={theme.colors.accent} />
            </View>
            <Text style={styles.title}>{name}</Text>
            <Text style={styles.subtitle}>{t('stewardBot.emptyDriver', { engine })}</Text>

            <View
                style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                testID="steward-bot-empty-card"
            >
                <View style={styles.checkRow}>
                    <Ionicons name="checkmark-circle" size={16} color={theme.colors.success} style={styles.checkIcon} />
                    <View style={styles.checkBody}>
                        <Text style={styles.checkText}>{t('stewardBot.emptyCheckLayer1')}</Text>
                    </View>
                </View>

                <View style={styles.checkRow}>
                    <Ionicons
                        name={boundProject ? 'checkmark-circle' : 'ellipse-outline'}
                        size={16}
                        color={boundProject ? theme.colors.success : theme.colors.textSecondary}
                        style={styles.checkIcon}
                    />
                    <View style={styles.checkBody}>
                        <Text style={[styles.checkText, !boundProject && styles.checkPending]}>
                            {boundProject
                                ? t('stewardBot.emptyCheckProjectBound', { title: boundProject.title })
                                : t('stewardBot.emptyCheckProjectUnbound')}
                        </Text>
                        {boundProject?.engineeringPath ? (
                            <Text numberOfLines={1} style={styles.monoCaption}>
                                {pathBasename(boundProject.engineeringPath)}
                            </Text>
                        ) : null}
                    </View>
                    {isGlobalBot && supportsContextRpc ? (
                        <Pressable
                            accessibilityRole="button"
                            disabled={!canEditContext}
                            onPress={() => setProjectPickerOpen(true)}
                            testID="steward-bot-empty-bind-project"
                            style={({ pressed }) => [
                                styles.inlineAction,
                                {
                                    borderColor: theme.colors.divider,
                                    backgroundColor: pressed ? theme.colors.surfaceSelected : theme.colors.surfaceHigh,
                                    opacity: canEditContext ? 1 : 0.5,
                                },
                            ]}
                        >
                            <Text style={styles.inlineActionText}>
                                {boundProject ? t('stewardBot.contextSwitchProject') : t('stewardBot.contextBindProject')}
                            </Text>
                        </Pressable>
                    ) : null}
                </View>

                <View style={styles.checkRow}>
                    <Ionicons
                        name={attachedSessions.length > 0 ? 'checkmark-circle' : 'ellipse-outline'}
                        size={16}
                        color={attachedSessions.length > 0 ? theme.colors.success : theme.colors.textSecondary}
                        style={styles.checkIcon}
                    />
                    <View style={styles.checkBody}>
                        <Text style={[styles.checkText, attachedSessions.length === 0 && styles.checkPending]}>
                            {attachedSessions.length > 0
                                ? t('stewardBot.emptyCheckSessionsBound', { count: attachedSessions.length })
                                : t('stewardBot.emptyCheckSessionsUnbound')}
                        </Text>
                    </View>
                    {supportsContextRpc ? (
                        <Pressable
                            accessibilityRole="button"
                            disabled={!canEditContext}
                            onPress={() => setSessionsPickerOpen(true)}
                            testID="steward-bot-empty-attach-sessions"
                            style={({ pressed }) => [
                                styles.inlineAction,
                                {
                                    borderColor: theme.colors.divider,
                                    backgroundColor: pressed ? theme.colors.surfaceSelected : theme.colors.surfaceHigh,
                                    opacity: canEditContext ? 1 : 0.5,
                                },
                            ]}
                        >
                            <Text style={styles.inlineActionText}>
                                {attachedSessions.length > 0
                                    ? t('stewardBot.contextManageAction')
                                    : t('stewardBot.contextAttachSessions')}
                            </Text>
                        </Pressable>
                    ) : null}
                </View>

                {error ? <Text style={styles.errorText}>{error}</Text> : null}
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

            <GoalProjectPickerModal
                visible={projectPickerOpen}
                machineId={machineId}
                currentProject={boundProject}
                onSelect={project => { void updateContext({ goalProject: project }); }}
                onClose={() => setProjectPickerOpen(false)}
            />
            <AttachSessionsPickerModal
                visible={sessionsPickerOpen}
                currentSessionId={session.id}
                machineId={machineId}
                selectedSessions={attachedSessions}
                onConfirm={next => { void updateContext({ attachedSessions: next }); }}
                onClose={() => setSessionsPickerOpen(false)}
            />
        </View>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    root: {
        alignSelf: 'stretch',
        width: '100%',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: 24,
        gap: 8,
    },
    avatarBox: {
        width: 56,
        height: 56,
        borderRadius: 15,
        borderWidth: StyleSheet.hairlineWidth,
        alignItems: 'center',
        justifyContent: 'center',
    },
    title: {
        fontSize: 19,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    subtitle: {
        fontSize: 12.5,
        color: theme.colors.textSecondary,
        textAlign: 'center',
        marginBottom: 2,
        ...Typography.default(),
    },
    card: {
        width: '100%',
        maxWidth: 440,
        alignSelf: 'center',
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 14,
        paddingVertical: 11,
        gap: 10,
    },
    checkRow: {
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
    },
    checkIcon: {
        flexShrink: 0,
    },
    checkBody: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    checkText: {
        fontSize: 13,
        lineHeight: 18,
        flexShrink: 1,
        color: theme.colors.text,
        ...Typography.default(),
    },
    checkPending: {
        color: theme.colors.textSecondary,
    },
    monoCaption: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
    inlineAction: {
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 7,
        borderWidth: StyleSheet.hairlineWidth,
        flexShrink: 0,
    },
    inlineActionText: {
        fontSize: 11.5,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    errorText: {
        fontSize: 11.5,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
    starters: {
        width: '100%',
        maxWidth: 480,
        alignSelf: 'center',
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: 8,
        marginTop: 4,
    },
    starterChip: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        maxWidth: '100%',
    },
    starterText: {
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default(),
    },
}));
