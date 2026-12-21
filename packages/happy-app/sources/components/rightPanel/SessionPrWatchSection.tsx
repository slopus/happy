import * as React from 'react';
import { ActivityIndicator, Linking, Pressable, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { parseGithubPrUrl, type ParsedGithubPrUrl, type PrWatchSnapshot } from '@slopus/happy-wire';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import {
    buildDefaultSquashCommitPreview,
    isPrWatchEligibleSession,
    isPrWatchSupportedMachine,
    readSessionPrWatch,
} from '@/sync/prWatchStatus';
import { shouldSuggestPrWatch } from '@/sync/prWatchDetect';
import type { Machine, Session } from '@/sync/storageTypes';
import { t } from '@/text';

function formatWatchStatus(watch: PrWatchSnapshot): { label: string; tone: 'success' | 'info' | 'warning' | 'error' | 'neutral' } {
    switch (watch.state) {
        case 'ready_to_merge':
            return { label: t('prWatch.statusReady'), tone: 'success' };
        case 'fixing':
            return { label: t('prWatch.statusFixing', { round: watch.fixRound, maxRounds: watch.maxFixRounds }), tone: 'info' };
        case 'ci_failing_coalescing':
            return { label: t('prWatch.statusCoalescing'), tone: 'warning' };
        case 'conflict':
            return { label: t('prWatch.statusConflict'), tone: 'warning' };
        case 'exhausted':
            return { label: t('prWatch.statusExhausted'), tone: 'error' };
        case 'manual_refresh':
            return { label: t('prWatch.statusManualRefresh'), tone: 'neutral' };
        case 'merged':
            return { label: t('prWatch.statusMerged'), tone: 'success' };
        case 'closed':
            return { label: t('prWatch.statusClosed'), tone: 'neutral' };
        case 'watching':
        default:
            return { label: t('prWatch.statusWatching'), tone: 'info' };
    }
}

function formatChecksLine(watch: PrWatchSnapshot): string {
    if (watch.checks.total === 0) return t('prWatch.checksNone');
    if (watch.checks.failed === 0 && watch.checks.pending === 0 && watch.checks.cancelled === 0 && watch.checks.passed === watch.checks.total) {
        return t('prWatch.checksAllPassed', { total: watch.checks.total });
    }
    return t('prWatch.checksSummary', {
        passed: watch.checks.passed,
        total: watch.checks.total,
        failed: watch.checks.failed,
        pending: watch.checks.pending,
    });
}

type OptimisticWatchState =
    | { kind: 'snapshot'; sessionId: string; snapshot: PrWatchSnapshot }
    | { kind: 'unbound'; sessionId: string; prevUpdatedAt: number }
    | null;

export const SessionPrWatchSection = React.memo(function SessionPrWatchSection({
    session,
    rootSession,
    machine,
    suggestedPr,
}: {
    session: Session;
    rootSession?: Session | null;
    machine: Machine | null | undefined;
    suggestedPr?: ParsedGithubPrUrl | null;
}) {
    const { theme } = useUnistyles();
    const daemonWatch = React.useMemo(
        () => readSessionPrWatch(machine, session.id),
        [machine, session.id],
    );
    const activeSessionIdRef = React.useRef(session.id);
    activeSessionIdRef.current = session.id;
    const [optimistic, setOptimistic] = React.useState<OptimisticWatchState>(null);

    React.useEffect(() => {
        setOptimistic(null);
    }, [session.id]);

    // Automatically retire optimistic overlay as soon as daemonState catches up (prevents ghost resurrections).
    React.useEffect(() => {
        if (!optimistic) return;
        if (optimistic.sessionId !== session.id) {
            setOptimistic(null);
            return;
        }
        if (optimistic.kind === 'unbound') {
            if (!daemonWatch || daemonWatch.updatedAt > optimistic.prevUpdatedAt) {
                setOptimistic(null);
            }
            return;
        }
        if (daemonWatch && daemonWatch.updatedAt >= optimistic.snapshot.updatedAt) {
            setOptimistic(null);
        }
    }, [daemonWatch, optimistic, session.id]);

    const watch: PrWatchSnapshot | null = React.useMemo(() => {
        if (optimistic && optimistic.sessionId === session.id) {
            if (optimistic.kind === 'unbound') {
                if (!daemonWatch || daemonWatch.updatedAt <= optimistic.prevUpdatedAt) {
                    return null;
                }
            } else if (!daemonWatch || optimistic.snapshot.updatedAt >= daemonWatch.updatedAt) {
                return optimistic.snapshot;
            }
        }
        return daemonWatch;
    }, [daemonWatch, optimistic, session.id]);

    const supported = isPrWatchSupportedMachine(machine);
    const eligible = isPrWatchEligibleSession(session, rootSession);
    const machineOnline = Boolean(machine?.active);
    const machineId = machine?.id ?? session.metadata?.machineId ?? '';

    const [bindFormOpen, setBindFormOpen] = React.useState(false);
    const [prUrlInput, setPrUrlInput] = React.useState('');
    const [busyAction, setBusyAction] = React.useState<'bind' | 'refresh' | 'unbind' | 'toggle' | 'merge' | null>(null);
    const [inlineError, setInlineError] = React.useState<string | null>(null);
    const [commitSubject, setCommitSubject] = React.useState('');
    const [commitBody, setCommitBody] = React.useState('');
    const lastPreviewKeyRef = React.useRef<string>('');

    React.useEffect(() => {
        if (!watch) {
            lastPreviewKeyRef.current = '';
            return;
        }
        const previewKey = `${watch.repo}#${watch.prNumber}:${watch.headSha}`;
        if (lastPreviewKeyRef.current !== previewKey) {
            lastPreviewKeyRef.current = previewKey;
            const defaults = buildDefaultSquashCommitPreview(watch);
            setCommitSubject(defaults.subject);
            setCommitBody(defaults.body);
        }
    }, [watch]);

    const bindPrUrl = React.useCallback(async (rawUrl: string) => {
        if (!machineId || busyAction) return;
        const parsed = parseGithubPrUrl(rawUrl);
        if (!parsed) {
            setInlineError(t('prWatch.bindInvalidUrl'));
            return;
        }
        const reqSessionId = session.id;
        setInlineError(null);
        setBusyAction('bind');
        try {
            const { machinePrWatchBind } = await import('@/sync/ops');
            const res = await machinePrWatchBind(machineId, {
                sessionId: reqSessionId,
                prUrl: parsed.canonicalUrl,
            });
            if (activeSessionIdRef.current !== reqSessionId) return;
            if (!res.success) {
                setInlineError(res.error);
                return;
            }
            if (res.snapshot && res.snapshot.sessionId === reqSessionId) {
                setOptimistic({ kind: 'snapshot', sessionId: reqSessionId, snapshot: res.snapshot });
            }
            setBindFormOpen(false);
            setPrUrlInput('');
        } finally {
            if (activeSessionIdRef.current === reqSessionId) setBusyAction(null);
        }
    }, [busyAction, machineId, session.id]);

    const handleBindSubmit = React.useCallback(async () => {
        await bindPrUrl(prUrlInput);
    }, [bindPrUrl, prUrlInput]);

    const handleRefresh = React.useCallback(async () => {
        if (!machineId || busyAction || !watch) return;
        const reqSessionId = session.id;
        setInlineError(null);
        setBusyAction('refresh');
        try {
            const { machinePrWatchRefresh } = await import('@/sync/ops');
            const res = await machinePrWatchRefresh(machineId, { sessionId: reqSessionId });
            if (activeSessionIdRef.current !== reqSessionId) return;
            if (!res.success) {
                setInlineError(res.error);
                return;
            }
            if (res.snapshot && res.snapshot.sessionId === reqSessionId) {
                setOptimistic({ kind: 'snapshot', sessionId: reqSessionId, snapshot: res.snapshot });
            } else if (res.snapshot === null) {
                setOptimistic({ kind: 'unbound', sessionId: reqSessionId, prevUpdatedAt: watch.updatedAt });
            }
        } finally {
            if (activeSessionIdRef.current === reqSessionId) setBusyAction(null);
        }
    }, [busyAction, machineId, session.id, watch]);

    const handleToggleAutoFix = React.useCallback(async (nextValue: boolean) => {
        if (!machineId || busyAction || !watch) return;
        const reqSessionId = session.id;
        setInlineError(null);
        setBusyAction('toggle');
        try {
            const { machinePrWatchBind } = await import('@/sync/ops');
            const res = await machinePrWatchBind(machineId, {
                sessionId: reqSessionId,
                prUrl: watch.prUrl,
                autoFixCi: nextValue,
                maxFixRounds: watch.maxFixRounds,
            });
            if (activeSessionIdRef.current !== reqSessionId) return;
            if (!res.success) {
                setInlineError(res.error);
                return;
            }
            if (res.snapshot && res.snapshot.sessionId === reqSessionId) {
                setOptimistic({ kind: 'snapshot', sessionId: reqSessionId, snapshot: res.snapshot });
            }
        } finally {
            if (activeSessionIdRef.current === reqSessionId) setBusyAction(null);
        }
    }, [busyAction, machineId, session.id, watch]);

    const handleUnbind = React.useCallback(async () => {
        if (!machineId || busyAction || !watch) return;
        const reqSessionId = session.id;
        const prevUpdatedAt = watch.updatedAt;
        const confirmed = await Modal.confirm(
            t('prWatch.unbindConfirmTitle', { prNumber: watch.prNumber }),
            t('prWatch.unbindConfirmBody'),
            { confirmText: t('prWatch.unbind'), destructive: true },
        );
        if (!confirmed || activeSessionIdRef.current !== reqSessionId) return;
        setInlineError(null);
        setBusyAction('unbind');
        try {
            const { machinePrWatchUnbind } = await import('@/sync/ops');
            const res = await machinePrWatchUnbind(machineId, { sessionId: reqSessionId });
            if (activeSessionIdRef.current !== reqSessionId) return;
            if (!res.success) {
                setInlineError(res.error);
                return;
            }
            setOptimistic({ kind: 'unbound', sessionId: reqSessionId, prevUpdatedAt });
        } finally {
            if (activeSessionIdRef.current === reqSessionId) setBusyAction(null);
        }
    }, [busyAction, machineId, session.id, watch]);

    const handleMerge = React.useCallback(async (followUpInSession: boolean) => {
        if (!machineId || busyAction || !watch) return;
        const subject = commitSubject.trim();
        if (!subject) return;
        const reqSessionId = session.id;
        const confirmed = await Modal.confirm(
            t('prWatch.mergeConfirmTitle', { prNumber: watch.prNumber }),
            t('prWatch.mergeConfirmBody', { baseRef: watch.baseRef, subject }),
            { confirmText: followUpInSession ? t('prWatch.mergeAndFollowUp') : t('prWatch.mergeOnly') },
        );
        if (!confirmed || activeSessionIdRef.current !== reqSessionId) return;
        setInlineError(null);
        setBusyAction('merge');
        try {
            const { machinePrWatchMerge } = await import('@/sync/ops');
            const res = await machinePrWatchMerge(machineId, {
                sessionId: reqSessionId,
                expectedHeadSha: watch.headSha,
                commitSubject: subject,
                ...(commitBody.trim() ? { commitBody: commitBody.trim() } : {}),
                followUpInSession,
            });
            if (activeSessionIdRef.current !== reqSessionId) return;
            if (!res.success) {
                setInlineError(res.error);
                return;
            }
            if (res.snapshot && res.snapshot.sessionId === reqSessionId) {
                setOptimistic({ kind: 'snapshot', sessionId: reqSessionId, snapshot: res.snapshot });
            }
        } finally {
            if (activeSessionIdRef.current === reqSessionId) setBusyAction(null);
        }
    }, [busyAction, commitBody, commitSubject, machineId, session.id, watch]);

    // Hide completely on unsupported legacy daemons or ineligible child/archived sessions with no bound PR.
    if (!watch && (!supported || !eligible)) {
        return null;
    }

    const resolveToneColor = (tone: 'success' | 'info' | 'warning' | 'error' | 'neutral') => {
        if (tone === 'success') return theme.colors.success;
        if (tone === 'info') return theme.colors.textLink;
        if (tone === 'warning') return theme.colors.box.warning.text;
        if (tone === 'error') return theme.colors.textDestructive;
        return theme.colors.textSecondary;
    };

    if (!watch) {
        return (
            <View style={styles.card} testID="session-pr-watch-section">
                <View style={styles.header}>
                    <View style={styles.titleWrap}>
                        <Ionicons color={theme.colors.textSecondary} name="git-pull-request-outline" size={15} />
                        <Text numberOfLines={1} style={styles.headerTitle}>{t('prWatch.title')}</Text>
                    </View>
                    <Pressable
                        accessibilityLabel={t('prWatch.bindAction')}
                        accessibilityRole="button"
                        disabled={!machineOnline || busyAction !== null}
                        hitSlop={6}
                        onPress={() => {
                            setInlineError(null);
                            const nextOpen = !bindFormOpen;
                            if (nextOpen && !prUrlInput.trim() && suggestedPr) {
                                setPrUrlInput(suggestedPr.canonicalUrl);
                            }
                            setBindFormOpen(nextOpen);
                        }}
                        style={({ pressed }) => [
                            styles.compactPillButton,
                            pressed && styles.pressed,
                            (!machineOnline || busyAction !== null) && styles.disabled,
                        ]}
                        testID="session-pr-watch-open-bind"
                    >
                        <Ionicons color={theme.colors.textLink} name={bindFormOpen ? 'close' : 'add'} size={14} />
                        <Text numberOfLines={1} style={styles.compactPillText}>
                            {bindFormOpen ? t('common.cancel') : t('prWatch.bindAction')}
                        </Text>
                    </Pressable>
                </View>

                {bindFormOpen ? (
                    <View style={styles.bindForm}>
                        <TextInput
                            autoCapitalize="none"
                            autoCorrect={false}
                            editable={machineOnline && busyAction === null}
                            onChangeText={(text) => {
                                setPrUrlInput(text);
                                if (inlineError) setInlineError(null);
                            }}
                            onSubmitEditing={() => { void handleBindSubmit(); }}
                            placeholder={t('prWatch.bindPlaceholder')}
                            placeholderTextColor={theme.colors.input.placeholder}
                            returnKeyType="done"
                            style={styles.textInput}
                            testID="session-pr-watch-url-input"
                            value={prUrlInput}
                        />
                        <View style={styles.bindActionRow}>
                            <Pressable
                                accessibilityRole="button"
                                disabled={!machineOnline || busyAction !== null || !prUrlInput.trim()}
                                onPress={() => { void handleBindSubmit(); }}
                                style={({ pressed }) => [
                                    styles.primaryButton,
                                    pressed && styles.pressedOpacity,
                                    (!machineOnline || busyAction !== null || !prUrlInput.trim()) && styles.disabled,
                                ]}
                                testID="session-pr-watch-bind-submit"
                            >
                                {busyAction === 'bind' ? (
                                    <ActivityIndicator color={theme.colors.button.primary.tint} size="small" />
                                ) : (
                                    <Text style={styles.primaryButtonText}>{t('prWatch.bindSubmit')}</Text>
                                )}
                            </Pressable>
                        </View>
                        {inlineError ? <Text style={styles.errorText}>{inlineError}</Text> : null}
                    </View>
                ) : (
                    <>
                        {suggestedPr && machineOnline ? (
                            <View style={styles.bindForm}>
                                <Pressable
                                    accessibilityRole="button"
                                    disabled={busyAction !== null}
                                    onPress={() => { void bindPrUrl(suggestedPr.canonicalUrl); }}
                                    style={({ pressed }) => [
                                        styles.primaryButton,
                                        pressed && styles.pressedOpacity,
                                        busyAction !== null && styles.disabled,
                                    ]}
                                    testID="session-pr-watch-quick-bind"
                                >
                                    {busyAction === 'bind' ? (
                                        <ActivityIndicator color={theme.colors.button.primary.tint} size="small" />
                                    ) : (
                                        <Text numberOfLines={1} style={styles.primaryButtonText}>
                                            {t('prWatch.suggestBindCard', { prNumber: suggestedPr.prNumber })}
                                        </Text>
                                    )}
                                </Pressable>
                                <Text numberOfLines={1} style={styles.emptyHint}>
                                    {suggestedPr.fullRepo} #{suggestedPr.prNumber}
                                </Text>
                                {inlineError ? <Text style={styles.errorText}>{inlineError}</Text> : null}
                            </View>
                        ) : (
                            <Text style={styles.emptyHint}>{machineOnline ? t('prWatch.bindEmptyHint') : t('prWatch.offlineHint')}</Text>
                        )}
                    </>
                )}
            </View>
        );
    }

    const statusBadge = formatWatchStatus(watch);
    const toneColor = resolveToneColor(statusBadge.tone);
    const isTerminal = watch.state === 'merged' || watch.state === 'closed';
    const isReadyToMerge = watch.state === 'ready_to_merge';
    const nextSuggestedPr = isTerminal ? shouldSuggestPrWatch(suggestedPr, watch) : null;

    return (
        <View style={styles.card} testID="session-pr-watch-section">
            <View style={styles.header}>
                <View style={styles.titleWrap}>
                    <Ionicons color={toneColor} name="git-pull-request-outline" size={15} />
                    <Text numberOfLines={1} style={styles.prNumberText}>
                        PR #{watch.prNumber}
                    </Text>
                    <View style={[styles.statusBadge, { borderColor: toneColor }]}>
                        <View style={[styles.statusDot, { backgroundColor: toneColor }]} />
                        <Text numberOfLines={1} style={[styles.statusBadgeText, { color: toneColor }]}>
                            {statusBadge.label}
                        </Text>
                    </View>
                </View>

                <View style={styles.headerActions}>
                    <Pressable
                        accessibilityLabel={t('prWatch.openOnGithub')}
                        accessibilityRole="button"
                        hitSlop={6}
                        onPress={() => {
                            const safeUrl = parseGithubPrUrl(watch.prUrl)?.canonicalUrl;
                            if (safeUrl) void Linking.openURL(safeUrl);
                        }}
                        style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
                        testID="session-pr-watch-open-url"
                    >
                        <Ionicons color={theme.colors.textSecondary} name="open-outline" size={16} />
                    </Pressable>
                    {!isTerminal ? (
                        <Pressable
                            accessibilityLabel={t('prWatch.refresh')}
                            accessibilityRole="button"
                            disabled={!machineOnline || busyAction !== null}
                            hitSlop={6}
                            onPress={() => { void handleRefresh(); }}
                            style={({ pressed }) => [
                                styles.iconButton,
                                pressed && styles.pressed,
                                (!machineOnline || busyAction !== null) && styles.disabled,
                            ]}
                            testID="session-pr-watch-refresh"
                        >
                            {busyAction === 'refresh' ? (
                                <ActivityIndicator color={theme.colors.textSecondary} size="small" />
                            ) : (
                                <Ionicons color={theme.colors.textSecondary} name="refresh-outline" size={16} />
                            )}
                        </Pressable>
                    ) : null}
                    <Pressable
                        accessibilityLabel={t('prWatch.unbind')}
                        accessibilityRole="button"
                        disabled={!machineOnline || busyAction !== null}
                        hitSlop={6}
                        onPress={() => { void handleUnbind(); }}
                        style={({ pressed }) => [
                            styles.iconButton,
                            pressed && styles.pressed,
                            (!machineOnline || busyAction !== null) && styles.disabled,
                        ]}
                        testID="session-pr-watch-unbind"
                    >
                        <Ionicons color={theme.colors.textSecondary} name="close-outline" size={17} />
                    </Pressable>
                </View>
            </View>

            {watch.title ? (
                <Text numberOfLines={2} style={styles.prTitle}>{watch.title}</Text>
            ) : null}

            <View style={styles.metaRow}>
                <Text numberOfLines={1} style={styles.metaText}>
                    {watch.repo} · {watch.headSha ? watch.headSha.slice(0, 7) : '—'} → {watch.baseRef}
                </Text>
                <Text numberOfLines={1} style={styles.modeTag}>
                    {watch.watchMode === 'event-stream' ? t('prWatch.modeEventStream') : t('prWatch.modeManualRefresh')}
                </Text>
            </View>

            <View style={styles.checksBox}>
                <Text style={[styles.checksSummaryText, watch.checks.failed > 0 && styles.errorChecksText]}>
                    {formatChecksLine(watch)}
                </Text>
                {watch.failedChecks.slice(0, 4).map((check, idx) => (
                    <Text key={`${check.name}-${idx}`} numberOfLines={1} style={styles.failedCheckItem}>
                        • {check.name}
                    </Text>
                ))}
                {watch.lastErrorSummary ? (
                    <Text numberOfLines={3} style={styles.errorSummaryText}>
                        {watch.lastErrorSummary}
                    </Text>
                ) : null}
            </View>

            {!isTerminal ? (
                <View style={styles.toggleRow}>
                    <View style={styles.toggleCopy}>
                        <Text numberOfLines={1} style={styles.toggleLabel}>{t('prWatch.autoFixLabel')}</Text>
                        <Text numberOfLines={1} style={styles.toggleHint}>
                            {t('prWatch.autoFixHint', { maxRounds: watch.maxFixRounds })}
                        </Text>
                    </View>
                    <Switch
                        disabled={!machineOnline || busyAction !== null}
                        onValueChange={(next) => { void handleToggleAutoFix(next); }}
                        value={watch.autoFixCi}
                    />
                </View>
            ) : null}

            {isReadyToMerge ? (
                <View style={styles.mergeBox} testID="session-pr-watch-merge-box">
                    <View style={styles.mergeHeaderRow}>
                        <Text style={styles.mergeTitle}>{t('prWatch.mergeSectionTitle')}</Text>
                        <Text numberOfLines={1} style={styles.mergeShaText}>
                            {t('prWatch.mergeLockedSha', { sha: watch.headSha.slice(0, 8), baseRef: watch.baseRef })}
                        </Text>
                    </View>
                    <TextInput
                        editable={machineOnline && busyAction === null}
                        onChangeText={setCommitSubject}
                        placeholder={t('prWatch.mergeSubjectPlaceholder')}
                        placeholderTextColor={theme.colors.input.placeholder}
                        style={styles.textInput}
                        testID="session-pr-watch-merge-subject"
                        value={commitSubject}
                    />
                    <TextInput
                        editable={machineOnline && busyAction === null}
                        multiline
                        numberOfLines={2}
                        onChangeText={setCommitBody}
                        placeholder={t('prWatch.mergeBodyPlaceholder')}
                        placeholderTextColor={theme.colors.input.placeholder}
                        style={[styles.textInput, styles.textArea]}
                        testID="session-pr-watch-merge-body"
                        value={commitBody}
                    />
                    <View style={styles.mergeButtons}>
                        <Pressable
                            accessibilityRole="button"
                            disabled={!machineOnline || busyAction !== null || !commitSubject.trim()}
                            onPress={() => { void handleMerge(true); }}
                            style={({ pressed }) => [
                                styles.primaryButton,
                                pressed && styles.pressedOpacity,
                                (!machineOnline || busyAction !== null || !commitSubject.trim()) && styles.disabled,
                            ]}
                            testID="session-pr-watch-merge-followup"
                        >
                            {busyAction === 'merge' ? (
                                <ActivityIndicator color={theme.colors.button.primary.tint} size="small" />
                            ) : (
                                <Text numberOfLines={1} style={styles.primaryButtonText}>{t('prWatch.mergeAndFollowUp')}</Text>
                            )}
                        </Pressable>
                        <Pressable
                            accessibilityRole="button"
                            disabled={!machineOnline || busyAction !== null || !commitSubject.trim()}
                            onPress={() => { void handleMerge(false); }}
                            style={({ pressed }) => [
                                styles.secondaryButton,
                                pressed && styles.pressed,
                                (!machineOnline || busyAction !== null || !commitSubject.trim()) && styles.disabled,
                            ]}
                            testID="session-pr-watch-merge-only"
                        >
                            <Text numberOfLines={1} style={styles.secondaryButtonText}>{t('prWatch.mergeOnly')}</Text>
                        </Pressable>
                    </View>
                </View>
            ) : null}

            {supported && eligible && nextSuggestedPr && machineOnline ? (
                <Pressable
                    accessibilityRole="button"
                    disabled={busyAction !== null}
                    onPress={() => { void bindPrUrl(nextSuggestedPr.canonicalUrl); }}
                    style={({ pressed }) => [
                        styles.primaryButton,
                        pressed && styles.pressedOpacity,
                        busyAction !== null && styles.disabled,
                    ]}
                    testID="session-pr-watch-quick-bind-next"
                >
                    {busyAction === 'bind' ? (
                        <ActivityIndicator color={theme.colors.button.primary.tint} size="small" />
                    ) : (
                        <Text numberOfLines={1} style={styles.primaryButtonText}>
                            {t('prWatch.suggestBindCard', { prNumber: nextSuggestedPr.prNumber })}
                        </Text>
                    )}
                </Pressable>
            ) : null}

            {!machineOnline ? (
                <Text style={styles.emptyHint}>{t('prWatch.offlineHint')}</Text>
            ) : null}
            {inlineError ? <Text style={styles.errorText}>{inlineError}</Text> : null}
        </View>
    );
});

const styles = StyleSheet.create(theme => ({
    card: {
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        paddingHorizontal: 12,
        paddingVertical: 10,
        marginBottom: 12,
        gap: 8,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    titleWrap: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    headerTitle: {
        color: theme.colors.textSecondary,
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    prNumberText: {
        color: theme.colors.text,
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    statusBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 7,
        paddingVertical: 2,
        maxWidth: 150,
    },
    statusDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    statusBadgeText: {
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    headerActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        flexShrink: 0,
    },
    iconButton: {
        width: 30,
        height: 30,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    compactPillButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        borderRadius: 8,
        paddingHorizontal: 8,
        paddingVertical: 5,
        backgroundColor: theme.colors.surfaceHigh,
    },
    compactPillText: {
        color: theme.colors.textLink,
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    prTitle: {
        color: theme.colors.text,
        fontSize: 13.5,
        lineHeight: 18,
        ...Typography.default('semiBold'),
    },
    metaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    metaText: {
        flex: 1,
        minWidth: 0,
        color: theme.colors.textSecondary,
        fontSize: 11.5,
    },
    modeTag: {
        color: theme.colors.textSecondary,
        fontSize: 11,
        flexShrink: 0,
    },
    checksBox: {
        borderRadius: 10,
        backgroundColor: theme.colors.surfaceHigh,
        paddingHorizontal: 10,
        paddingVertical: 8,
        gap: 4,
    },
    checksSummaryText: {
        color: theme.colors.text,
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    errorChecksText: {
        color: theme.colors.textDestructive,
    },
    failedCheckItem: {
        color: theme.colors.textDestructive,
        fontSize: 11.5,
        lineHeight: 16,
    },
    errorSummaryText: {
        color: theme.colors.textSecondary,
        fontSize: 11.5,
        lineHeight: 16,
    },
    toggleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        paddingTop: 2,
    },
    toggleCopy: {
        flex: 1,
        minWidth: 0,
        gap: 1,
    },
    toggleLabel: {
        color: theme.colors.text,
        fontSize: 12.5,
        ...Typography.default('semiBold'),
    },
    toggleHint: {
        color: theme.colors.textSecondary,
        fontSize: 11,
    },
    bindForm: {
        gap: 8,
    },
    bindActionRow: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
    },
    mergeBox: {
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
        padding: 10,
        gap: 8,
    },
    mergeHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    mergeTitle: {
        color: theme.colors.text,
        fontSize: 12.5,
        ...Typography.default('semiBold'),
    },
    mergeShaText: {
        color: theme.colors.textSecondary,
        fontSize: 11,
        flexShrink: 1,
    },
    textInput: {
        borderRadius: 10,
        backgroundColor: theme.colors.input.background,
        color: theme.colors.input.text,
        fontSize: 12.5,
        paddingHorizontal: 10,
        paddingVertical: 8,
    },
    textArea: {
        minHeight: 54,
        textAlignVertical: 'top',
    },
    mergeButtons: {
        gap: 6,
    },
    primaryButton: {
        borderRadius: 10,
        backgroundColor: theme.colors.button.primary.background,
        paddingHorizontal: 12,
        paddingVertical: 9,
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 36,
    },
    primaryButtonText: {
        color: theme.colors.button.primary.tint,
        fontSize: 12.5,
        ...Typography.default('semiBold'),
    },
    secondaryButton: {
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        paddingHorizontal: 12,
        paddingVertical: 8,
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 34,
    },
    secondaryButtonText: {
        color: theme.colors.text,
        fontSize: 12.5,
        ...Typography.default('semiBold'),
    },
    emptyHint: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        lineHeight: 17,
    },
    errorText: {
        color: theme.colors.textDestructive,
        fontSize: 12,
        lineHeight: 16,
    },
    pressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    pressedOpacity: {
        opacity: 0.85,
    },
    disabled: {
        opacity: 0.45,
    },
}));
