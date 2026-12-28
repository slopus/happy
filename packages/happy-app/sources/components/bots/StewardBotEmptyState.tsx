import * as React from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { getStewardBotTemplate } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { Text } from '@/components/StyledText';
import { CodingAgentIcon } from '@/components/codingAgents/CodingAgentIcon';
import { machineReadStewardBotConfig } from '@/sync/ops';
import type { Session } from '@/sync/storageTypes';
import { getCurrentLanguage, t } from '@/text';
import {
    getStewardBotAvatar,
    getStewardBotDisplayName,
    getStewardBotDriverLabel,
    pathBasename,
    subscribeStewardBotsChanged,
} from './stewardBotUtils';
import { StewardBotAvatar } from './StewardBotAvatar';
import { useStewardBotThreadContext } from './useStewardBotThreadContext';
import {
    AttachSessionsPickerModal,
    GoalProjectPickerModal,
} from './StewardBotContextPickers';
import {
    resolveStewardBotOnboarding,
    shouldAutoTriggerStewardBotOnboarding,
    triggerStewardBotOnboardingOnce,
} from './stewardBotOnboarding';

export interface StewardBotEmptyStateProps {
    session: Session;
    onPickStarter?: (text: string) => void;
    autoOnboard?: boolean;
    readOnly?: boolean;
}

const STARTER_ICONS = [
    'rocket-outline',
    'git-branch-outline',
    'sparkles-outline',
] as const;

/**
 * Orca-aligned zero-opening-wall welcome screen for Steward Bot sessions.
 * Features Paws' mascot Bot avatar, real engine brand badge, crisp 3-row Layer 1/2
 * readiness checklist, and clean starter cards that fit comfortably on mobile and desktop.
 */
export const StewardBotEmptyState = React.memo(function StewardBotEmptyState({
    session,
    onPickStarter,
    autoOnboard = true,
    readOnly = false,
}: StewardBotEmptyStateProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const name = getStewardBotDisplayName(session, t('stewardBot.globalDefaultName'));
    const avatar = getStewardBotAvatar(session);
    const engineId = session.metadata?.flavor || 'antigravity';
    const engine = getStewardBotDriverLabel(engineId);
    const botId = session.metadata?.stewardBot?.botId;
    const language = getCurrentLanguage();
    const onboarding = React.useMemo(() => resolveStewardBotOnboarding(session), [session]);
    const [onboardingBusy, setOnboardingBusy] = React.useState(false);
    const [onboardingError, setOnboardingError] = React.useState<string | null>(null);
    const [manualContextExpanded, setManualContextExpanded] = React.useState(false);
    const mountedRef = React.useRef(true);
    const sessionIdRef = React.useRef(session.id);
    sessionIdRef.current = session.id;

    React.useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    React.useEffect(() => {
        setOnboardingBusy(false);
        setOnboardingError(null);
        setManualContextExpanded(false);
    }, [session.id]);

    React.useEffect(() => {
        if (!autoOnboard || !onboarding) return;
        const canAutoTrigger = shouldAutoTriggerStewardBotOnboarding({
            session,
            onboarding,
            hasTranscript: false,
            isLoaded: true,
            readOnly,
        });
        if (!canAutoTrigger) return;
        const targetSessionId = session.id;
        setOnboardingBusy(true);
        setOnboardingError(null);
        void triggerStewardBotOnboardingOnce({ session, onboarding })
            .catch(err => {
                if (mountedRef.current && sessionIdRef.current === targetSessionId) {
                    setOnboardingError(err instanceof Error ? err.message : t('common.error'));
                }
            })
            .finally(() => {
                if (mountedRef.current && sessionIdRef.current === targetSessionId) {
                    setOnboardingBusy(false);
                }
            });
    }, [autoOnboard, onboarding, readOnly, session]);

    const handleManualOnboarding = React.useCallback(() => {
        if (!onboarding?.autoPrompt || onboardingBusy || readOnly || !session.active) return;
        const targetSessionId = session.id;
        setOnboardingBusy(true);
        setOnboardingError(null);
        void triggerStewardBotOnboardingOnce({ session, onboarding, force: true })
            .catch(err => {
                if (mountedRef.current && sessionIdRef.current === targetSessionId) {
                    setOnboardingError(err instanceof Error ? err.message : t('common.error'));
                }
            })
            .finally(() => {
                if (mountedRef.current && sessionIdRef.current === targetSessionId) {
                    setOnboardingBusy(false);
                }
            });
    }, [onboarding, onboardingBusy, readOnly, session]);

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

    const [memoryEnabledOverride, setMemoryEnabledOverride] = React.useState<boolean | null>(null);
    React.useEffect(() => {
        setMemoryEnabledOverride(null);
    }, [session.id, session.metadata?.stewardBot?.memoryEnabled]);

    React.useEffect(() => {
        if (!isGlobalBot || !botId || !machineId || offline) return;
        let alive = true;
        let seq = 0;
        const unsubscribe = subscribeStewardBotsChanged(() => {
            const currentSeq = ++seq;
            void machineReadStewardBotConfig(machineId, { botId, language }).then(res => {
                if (alive && seq === currentSeq && res.success) {
                    setMemoryEnabledOverride(res.profile.memoryEnabled !== false);
                }
            }).catch(() => undefined);
        });
        return () => {
            alive = false;
            unsubscribe();
        };
    }, [botId, isGlobalBot, language, machineId, offline]);

    const memoryEnabled = memoryEnabledOverride ?? (session.metadata?.stewardBot?.memoryEnabled !== false);

    const [projectPickerOpen, setProjectPickerOpen] = React.useState(false);
    const [sessionsPickerOpen, setSessionsPickerOpen] = React.useState(false);

    const boundProject = context?.goalProject ?? null;
    const attachedSessions = context?.attachedSessions ?? [];
    const handoffSnapshot = context?.handoffSnapshot ?? null;
    const canEditContext = !offline && supportsContextRpc && !saving;

    const starters = React.useMemo(() => {
        const templateStarters = getStewardBotTemplate(botId, language)?.starters;
        const base = templateStarters
            ? [...templateStarters]
            : [t('stewardBot.starter1'), t('stewardBot.starter2'), t('stewardBot.starter3')];
        if (attachedSessions.length > 0) {
            const firstTitle = attachedSessions[0]?.title?.trim() || attachedSessions[0]?.sessionId;
            if (firstTitle) {
                return [
                    t('stewardBot.handoffStarter', { title: firstTitle }),
                    ...base.slice(0, 2),
                ];
            }
        }
        return base;
    }, [attachedSessions, botId, language]);

    const skipMountChecklist = Boolean(onboarding?.skipMountChecklist && !manualContextExpanded);

    return (
        <View style={styles.root} testID="steward-bot-empty-state">
            <View style={styles.hero}>
                <StewardBotAvatar avatar={avatar} size={72} testID="steward-bot-empty-avatar" />
                <Text style={styles.title}>{name}</Text>
                <View style={[styles.driverPill, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                    <CodingAgentIcon agent={engineId} size={14} />
                    <Text numberOfLines={1} style={styles.subtitle}>{t('stewardBot.emptyDriver', { engine })}</Text>
                </View>
            </View>

            {skipMountChecklist ? (
                <View
                    style={[styles.onboardingCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                    testID="steward-bot-onboarding-card"
                >
                    {onboarding?.welcomeMessage ? (
                        <Text style={styles.onboardingWelcomeText}>{onboarding.welcomeMessage}</Text>
                    ) : null}
                    {onboardingBusy ? (
                        <View style={styles.onboardingBusyRow} testID="steward-bot-onboarding-loading">
                            <ActivityIndicator size="small" color={theme.colors.accent} />
                            <Text style={styles.onboardingBusyText}>{t('stewardBot.onboardingStarting')}</Text>
                        </View>
                    ) : (onboarding?.autoPrompt && !readOnly && session.active) ? (
                        <Pressable
                            accessibilityRole="button"
                            onPress={handleManualOnboarding}
                            testID="steward-bot-onboarding-start"
                            style={({ pressed }) => [
                                styles.onboardingStartButton,
                                {
                                    backgroundColor: pressed ? theme.colors.surfaceSelected : theme.colors.surfaceHigh,
                                    borderColor: theme.colors.divider,
                                },
                            ]}
                        >
                            <Ionicons name="sparkles-outline" size={15} color={theme.colors.accent} />
                            <Text style={[styles.onboardingStartText, { color: theme.colors.text }]}>
                                {t('stewardBot.onboardingStartNow')}
                            </Text>
                        </Pressable>
                    ) : null}
                    {onboardingError ? <Text style={styles.errorText}>{onboardingError}</Text> : null}
                    {supportsContextRpc ? (
                        <Pressable
                            accessibilityRole="button"
                            onPress={() => setManualContextExpanded(true)}
                            testID="steward-bot-onboarding-expand-context"
                            style={({ pressed }) => [
                                styles.onboardingContextLink,
                                pressed && { opacity: 0.7 },
                            ]}
                        >
                            <Text style={styles.onboardingContextLinkText}>
                                {t('stewardBot.onboardingManualContextLink')}
                            </Text>
                        </Pressable>
                    ) : null}
                </View>
            ) : (
            <>
            {onboarding?.enabled && (onboardingBusy || onboardingError || (onboarding.autoPrompt && !readOnly && session.active)) ? (
                <View
                    style={[styles.onboardingCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                    testID="steward-bot-onboarding-card"
                >
                    {onboarding.welcomeMessage ? (
                        <Text style={styles.onboardingWelcomeText}>{onboarding.welcomeMessage}</Text>
                    ) : null}
                    {onboardingBusy ? (
                        <View style={styles.onboardingBusyRow} testID="steward-bot-onboarding-loading">
                            <ActivityIndicator size="small" color={theme.colors.accent} />
                            <Text style={styles.onboardingBusyText}>{t('stewardBot.onboardingStarting')}</Text>
                        </View>
                    ) : (onboarding.autoPrompt && !readOnly && session.active) ? (
                        <Pressable
                            accessibilityRole="button"
                            onPress={handleManualOnboarding}
                            testID="steward-bot-onboarding-start"
                            style={({ pressed }) => [
                                styles.onboardingStartButton,
                                {
                                    backgroundColor: pressed ? theme.colors.surfaceSelected : theme.colors.surfaceHigh,
                                    borderColor: theme.colors.divider,
                                },
                            ]}
                        >
                            <Ionicons name="sparkles-outline" size={15} color={theme.colors.accent} />
                            <Text style={[styles.onboardingStartText, { color: theme.colors.text }]}>
                                {t('stewardBot.onboardingStartNow')}
                            </Text>
                        </Pressable>
                    ) : null}
                    {onboardingError ? <Text style={styles.errorText}>{onboardingError}</Text> : null}
                </View>
            ) : null}
            <View
                style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                testID="steward-bot-empty-card"
            >
                <View style={styles.checkRow} testID="steward-bot-empty-check-layer1">
                    <Ionicons name="checkmark-circle" size={16} color={theme.colors.success} style={styles.checkIcon} />
                    <View style={styles.checkBody}>
                        <Text style={styles.checkText}>
                            {memoryEnabled ? t('stewardBot.emptyCheckLayer1') : t('stewardBot.emptyCheckLayer1Stateless')}
                        </Text>
                    </View>
                </View>

                <View style={[styles.checkRow, styles.checkRowDivider, { borderTopColor: theme.colors.divider }]}>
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

                <View style={[styles.checkRow, styles.checkRowDivider, { borderTopColor: theme.colors.divider }]}>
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
                        {handoffSnapshot ? (
                            <Text numberOfLines={1} style={styles.monoCaption} testID="steward-bot-empty-handoff-status">
                                {handoffSnapshot.status === 'mounted'
                                    ? t('stewardBot.handoffStatusMounted', {
                                        items: handoffSnapshot.itemCount ?? 0,
                                        attachments: handoffSnapshot.attachmentCount ?? 0,
                                    })
                                    : t('stewardBot.handoffStatusMetadataOnly')}
                            </Text>
                        ) : null}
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
            </>
            )}

            {onPickStarter ? (
                <View style={styles.starters}>
                    {starters.map((starter, index) => (
                        <Pressable
                            key={index}
                            accessibilityRole="button"
                            onPress={() => onPickStarter(starter)}
                            testID={`steward-bot-starter-${index}`}
                            style={({ pressed }) => [
                                styles.starterCard,
                                {
                                    backgroundColor: pressed ? theme.colors.surfaceSelected : theme.colors.surface,
                                    borderColor: theme.colors.divider,
                                },
                            ]}
                        >
                            <View style={[styles.starterIconWrap, { backgroundColor: theme.colors.surfaceHigh }]}>
                                <Ionicons
                                    name={STARTER_ICONS[index % STARTER_ICONS.length]}
                                    size={14}
                                    color={theme.colors.accent}
                                />
                            </View>
                            <Text numberOfLines={2} style={styles.starterText}>{starter}</Text>
                            <Ionicons name="chevron-forward" size={14} color={theme.colors.textSecondary} style={styles.checkIcon} />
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
        paddingTop: 10,
        paddingBottom: 20,
        gap: 12,
    },
    hero: {
        width: '100%',
        maxWidth: 440,
        alignItems: 'center',
        gap: 7,
    },
    title: {
        fontSize: 20,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    driverPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        maxWidth: '100%',
    },
    subtitle: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        flexShrink: 1,
        ...Typography.default(),
    },
    card: {
        width: '100%',
        maxWidth: 440,
        alignSelf: 'center',
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 14,
        paddingVertical: 4,
    },
    onboardingCard: {
        width: '100%',
        maxWidth: 440,
        alignSelf: 'center',
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 16,
        paddingVertical: 14,
        gap: 10,
    },
    onboardingWelcomeText: {
        fontSize: 13.5,
        lineHeight: 20,
        color: theme.colors.text,
        ...Typography.default(),
    },
    onboardingBusyRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    onboardingBusyText: {
        fontSize: 12.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    onboardingStartButton: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
    },
    onboardingStartText: {
        fontSize: 12.5,
        ...Typography.default('semiBold'),
    },
    onboardingContextLink: {
        alignSelf: 'flex-start',
        paddingTop: 2,
    },
    onboardingContextLinkText: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    checkRow: {
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 9,
        gap: 9,
    },
    checkRowDivider: {
        borderTopWidth: StyleSheet.hairlineWidth,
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
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 8,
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
        paddingBottom: 8,
        ...Typography.default(),
    },
    starters: {
        width: '100%',
        maxWidth: 440,
        alignSelf: 'center',
        gap: 7,
    },
    starterCard: {
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 9,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
    },
    starterIconWrap: {
        width: 26,
        height: 26,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    starterText: {
        flex: 1,
        minWidth: 0,
        fontSize: 12.5,
        lineHeight: 17,
        color: theme.colors.text,
        ...Typography.default(),
    },
}));
