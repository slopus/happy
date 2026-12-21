import * as React from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { StewardAutoAdvanceStatus, StewardConfig, StewardFeedback, StewardJudgmentRecord } from '@slopus/happy-wire';
import { useDesktopSettingsModal } from '@/components/DesktopSettingsModal';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';

export interface StewardContextMenuSectionProps {
    config: StewardConfig;
    sessionMuted: boolean;
    checking: boolean;
    recentLogs: StewardJudgmentRecord[];
    onToggleSessionMute: () => void | Promise<void>;
    onRateLog: (logId: string, feedback: StewardFeedback, note?: string | null) => void | Promise<void>;
    autoAdvanceSupported?: boolean;
    autoAdvanceEligible?: boolean;
    autoAdvanceStatus?: StewardAutoAdvanceStatus | null;
    autoAdvanceBusy?: boolean;
    onToggleAutoAdvance?: () => void | Promise<void>;
    machineId?: string;
    onBeforeAction?: (dismiss?: boolean) => void;
}

function formatTime(ts: number): string {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function outcomeLabel(outcome: StewardJudgmentRecord['outcome']): string {
    switch (outcome) {
        case 'silent': return t('steward.outcome.silent');
        case 'suggested': return t('steward.outcome.suggested');
        case 'option_recommended': return t('steward.outcome.option_recommended');
        case 'accepted': return t('steward.outcome.accepted');
        case 'dismissed': return t('steward.outcome.dismissed');
        case 'suppressed': return t('steward.outcome.suppressed');
        case 'skipped': return t('steward.outcome.skipped');
        case 'cancelled': return t('steward.outcome.cancelled');
        case 'error': return t('steward.outcome.error');
    }
}

function formatTotalTokens(record: StewardJudgmentRecord): string | null {
    if (!record.usage.reported) return null;
    if (record.usage.inputTokens === null && record.usage.outputTokens === null) return null;
    const total = (record.usage.inputTokens ?? 0) + (record.usage.outputTokens ?? 0);
    return `${total.toLocaleString()} tok`;
}

/**
 * Compact Steward section housed cleanly inside the existing composer `+` menu.
 * Provides per-session mute, recent judgment history with 1-tap 👍/👎 feedback
 * (optional short corrective note on 👎), and a direct entry to `/settings/steward`.
 * Rule editing lives strictly in Settings per user design.
 */
export const StewardContextMenuSection = React.memo(function StewardContextMenuSection(props: StewardContextMenuSectionProps) {
    const { theme } = useUnistyles();
    const { isDesktop, openRoute } = useDesktopSettingsModal();
    const [logsOpen, setLogsOpen] = React.useState(false);
    const [downNoteLogId, setDownNoteLogId] = React.useState<string | null>(null);
    const [downNoteText, setDownNoteText] = React.useState('');

    const visibleLogs = props.recentLogs.slice(0, 4);
    const activeInSession = props.config.enabled && !props.sessionMuted;
    const autoAdvanceOn = Boolean(props.autoAdvanceStatus?.enabled);
    const showAutoAdvanceRow = Boolean(props.autoAdvanceSupported && props.autoAdvanceEligible && props.onToggleAutoAdvance);

    const handleThumbUp = (log: StewardJudgmentRecord) => {
        setDownNoteLogId(prev => (prev === log.id ? null : prev));
        if (log.feedback === 'up') return;
        void props.onRateLog(log.id, 'up');
    };

    const handleThumbDown = (log: StewardJudgmentRecord) => {
        setDownNoteLogId(log.id);
        setDownNoteText(log.feedbackNote ?? '');
        if (log.feedback !== 'down') {
            void props.onRateLog(log.id, 'down');
        }
    };

    const submitDownNote = (logId: string) => {
        const trimmed = downNoteText.trim();
        setDownNoteLogId(null);
        setDownNoteText('');
        if (trimmed) {
            void props.onRateLog(logId, 'down', trimmed);
        }
    };

    return (
        <View style={styles.section} testID="steward-plus-menu-section">
            <View style={styles.headerRow}>
                <View style={styles.titleWrap}>
                    <View style={styles.titleLine}>
                        <Ionicons name="sparkles" size={14} color={activeInSession ? theme.colors.accent : theme.colors.textSecondary} />
                        <Text style={styles.title}>{t('steward.title')}</Text>
                        <View style={styles.betaBadge}>
                            <Text style={styles.betaText}>{t('steward.betaBadge')}</Text>
                        </View>
                    </View>
                    <Text style={styles.subtitle} numberOfLines={1}>
                        {!props.config.enabled
                            ? t('steward.globalDisabledHint')
                            : props.checking
                                ? t('steward.checkingNow')
                                : props.sessionMuted
                                    ? t('steward.sessionMutedHint')
                                    : t('steward.sessionActiveHint', { model: props.config.model === 'default' ? t('agentInput.model.cliAutomatic') : props.config.model })}
                    </Text>
                </View>
                <Switch
                    value={activeInSession}
                    disabled={!props.config.enabled}
                    onValueChange={() => { void props.onToggleSessionMute(); }}
                    accessibilityLabel={t('steward.sessionToggleLabel')}
                />
            </View>

            {showAutoAdvanceRow && (
                <View style={[styles.headerRow, styles.autoAdvanceRow, autoAdvanceOn && styles.autoAdvanceRowActive]} testID="steward-auto-advance-menu-row">
                    <View style={styles.titleWrap}>
                        <View style={styles.titleLine}>
                            <Ionicons name="moon" size={14} color={autoAdvanceOn ? theme.colors.accent : theme.colors.textSecondary} />
                            <Text style={styles.title}>{t('steward.autoAdvanceMenuTitle')}</Text>
                        </View>
                        <Text style={styles.subtitle} numberOfLines={1}>
                            {autoAdvanceOn && props.autoAdvanceStatus
                                ? t('steward.autoAdvanceMenuActiveSubtitle', {
                                    step: props.autoAdvanceStatus.stepCount,
                                    maxSteps: props.autoAdvanceStatus.maxSteps,
                                })
                                : t('steward.autoAdvanceMenuSubtitle')}
                        </Text>
                    </View>
                    <Switch
                        testID="steward-auto-advance-switch"
                        value={autoAdvanceOn}
                        disabled={Boolean(props.autoAdvanceBusy)}
                        onValueChange={() => { void props.onToggleAutoAdvance?.(); }}
                        accessibilityLabel={t('steward.autoAdvanceMenuToggleLabel')}
                    />
                </View>
            )}

            <View style={styles.actionRow}>
                <Pressable
                    testID="steward-menu-toggle-logs"
                    accessibilityRole="button"
                    onPress={() => setLogsOpen(prev => !prev)}
                    style={({ pressed }) => [styles.actionChip, pressed && styles.actionChipPressed]}
                >
                    <Ionicons name={logsOpen ? 'chevron-down' : 'time-outline'} size={14} color={theme.colors.textSecondary} />
                    <Text style={styles.actionChipText}>
                        {t('steward.recentJudgments', { count: visibleLogs.length })}
                    </Text>
                </Pressable>

                <Pressable
                    testID="steward-menu-open-settings"
                    aria-haspopup={isDesktop ? 'dialog' : undefined}
                    accessibilityRole="button"
                    onPress={() => {
                        props.onBeforeAction?.(true);
                        openRoute('/settings/steward', props.machineId ? { machineId: props.machineId } : {});
                    }}
                    style={({ pressed }) => [styles.actionChip, pressed && styles.actionChipPressed]}
                >
                    <Ionicons name="settings-outline" size={14} color={theme.colors.textSecondary} />
                    <Text style={styles.actionChipText}>{t('steward.openSettings')}</Text>
                </Pressable>
            </View>

            {logsOpen && (
                <View style={styles.logsContainer} testID="steward-menu-logs-list">
                    {visibleLogs.length === 0 ? (
                        <Text style={styles.emptyLogs}>{t('steward.noJudgmentsYet')}</Text>
                    ) : (
                        visibleLogs.map(log => {
                            const tok = formatTotalTokens(log);
                            return (
                                <View key={log.id} style={styles.logCard} testID={`steward-log-item-${log.id}`}>
                                    <View style={styles.logMetaRow}>
                                        <Text style={styles.logMeta} numberOfLines={1}>
                                            {`${formatTime(log.createdAt)} · ${log.model}`}
                                        </Text>
                                        {tok ? <Text style={styles.logMeta}>{tok}</Text> : null}
                                    </View>
                                    <Text style={styles.logSummary} numberOfLines={2}>
                                        {log.summary}
                                    </Text>
                                    <View style={styles.logFooter}>
                                        <Text style={styles.outcomeLabel}>
                                            {outcomeLabel(log.outcome)}
                                        </Text>
                                        <View style={styles.feedbackGroup}>
                                            <Pressable
                                                testID={`steward-log-up-${log.id}`}
                                                accessibilityRole="button"
                                                accessibilityLabel={t('steward.thumbsUp')}
                                                onPress={() => handleThumbUp(log)}
                                                style={({ pressed }) => [
                                                    styles.thumbBtn,
                                                    log.feedback === 'up' && styles.thumbBtnActive,
                                                    pressed && styles.thumbBtnPressed,
                                                ]}
                                            >
                                                <Ionicons
                                                    name={log.feedback === 'up' ? 'thumbs-up' : 'thumbs-up-outline'}
                                                    size={13}
                                                    color={log.feedback === 'up' ? theme.colors.accent : theme.colors.textSecondary}
                                                />
                                            </Pressable>
                                            <Pressable
                                                testID={`steward-log-down-${log.id}`}
                                                accessibilityRole="button"
                                                accessibilityLabel={t('steward.thumbsDown')}
                                                onPress={() => handleThumbDown(log)}
                                                style={({ pressed }) => [
                                                    styles.thumbBtn,
                                                    log.feedback === 'down' && styles.thumbBtnActive,
                                                    pressed && styles.thumbBtnPressed,
                                                ]}
                                            >
                                                <Ionicons
                                                    name={log.feedback === 'down' ? 'thumbs-down' : 'thumbs-down-outline'}
                                                    size={13}
                                                    color={log.feedback === 'down' ? theme.colors.textDestructive : theme.colors.textSecondary}
                                                />
                                            </Pressable>
                                        </View>
                                    </View>
                                    {downNoteLogId === log.id && (
                                        <View style={styles.noteRow}>
                                            <TextInput
                                                testID={`steward-log-note-input-${log.id}`}
                                                value={downNoteText}
                                                onChangeText={setDownNoteText}
                                                placeholder={t('steward.downNotePlaceholder')}
                                                placeholderTextColor={theme.colors.textSecondary}
                                                style={styles.noteInput}
                                                returnKeyType="done"
                                                onSubmitEditing={() => submitDownNote(log.id)}
                                            />
                                            <Pressable
                                                testID={`steward-log-note-save-${log.id}`}
                                                accessibilityRole="button"
                                                onPress={() => submitDownNote(log.id)}
                                                style={({ pressed }) => [styles.noteSaveBtn, pressed && styles.thumbBtnPressed]}
                                            >
                                                <Text style={styles.noteSaveText}>{t('common.save')}</Text>
                                            </Pressable>
                                        </View>
                                    )}
                                </View>
                            );
                        })
                    )}
                </View>
            )}
        </View>
    );
});

const styles = StyleSheet.create(theme => ({
    section: {
        paddingHorizontal: 8,
        paddingTop: 6,
        paddingBottom: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
        marginBottom: 4,
        gap: 8,
    },
    headerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    autoAdvanceRow: {
        paddingHorizontal: 8,
        paddingVertical: 7,
        borderRadius: 9,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    autoAdvanceRowActive: {
        backgroundColor: theme.colors.surfaceSelected,
        borderColor: theme.colors.accent,
    },
    titleWrap: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    titleLine: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    title: {
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    betaBadge: {
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 999,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    betaText: {
        fontSize: 10,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    subtitle: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    actionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexWrap: 'wrap',
    },
    actionChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: 8,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    actionChipPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    actionChipText: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    logsContainer: {
        gap: 6,
        paddingTop: 2,
    },
    emptyLogs: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        paddingVertical: 4,
        ...Typography.default(),
    },
    logCard: {
        padding: 8,
        borderRadius: 9,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        gap: 4,
    },
    logMetaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
    },
    logMeta: {
        fontSize: 10.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    logSummary: {
        fontSize: 12,
        lineHeight: 16,
        color: theme.colors.text,
        ...Typography.default(),
    },
    logFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        marginTop: 2,
    },
    outcomeLabel: {
        fontSize: 10.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    feedbackGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    thumbBtn: {
        width: 26,
        height: 24,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    thumbBtnActive: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    thumbBtnPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    noteRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginTop: 4,
    },
    noteInput: {
        flex: 1,
        height: 28,
        paddingHorizontal: 8,
        borderRadius: 7,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        fontSize: 11.5,
        color: theme.colors.text,
        ...Typography.default(),
    },
    noteSaveBtn: {
        paddingHorizontal: 8,
        height: 28,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    noteSaveText: {
        fontSize: 11.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
}));
