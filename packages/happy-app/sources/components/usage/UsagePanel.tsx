import React, { useState, useEffect } from 'react';
import { View, ActivityIndicator, ScrollView, Pressable } from 'react-native';
import { Text } from '@/components/StyledText';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { useAuth } from '@/auth/AuthContext';
import { ItemGroup } from '@/components/ItemGroup';
import { UsageChart } from './UsageChart';
import { UsageBar } from './UsageBar';
import { getUsageForPeriod, calculateTotals, UsageDataPoint } from '@/sync/apiUsage';
import { Ionicons } from '@expo/vector-icons';
import { HappyError } from '@/utils/errors';
import { getCurrentLanguage, t } from '@/text';
import { storage, useAllMachines } from '@/sync/storage';
import { apiSocket } from '@/sync/apiSocket';
import { CodexActivityHeatmap } from './CodexActivityHeatmap';
import type { ActivitySnapshot } from './codexActivityCalendar';
import { useAgentUsage } from '@/hooks/useAgentUsage';
import { AgentUsageRosterView } from './AgentUsageRosterView';
import type { AgentUsageProviderId } from './agentUsageModel';
import { Typography } from '@/constants/Typography';

type TimePeriod = 'today' | '7days' | '30days';
export type UsagePanelTab = 'overview' | 'history';

const CODEX_USAGE_REFRESH_RPC_TIMEOUT_MS = 60_000;

function getActivitySnapshot(daemonState: unknown): ActivitySnapshot | null {
    if (!daemonState || typeof daemonState !== 'object') {
        return null;
    }
    const snapshot = (daemonState as { codexUsage?: unknown }).codexUsage;
    if (!snapshot || typeof snapshot !== 'object') {
        return null;
    }
    const candidate = snapshot as Partial<ActivitySnapshot>;
    if (candidate.source !== 'codex-session-jsonl' || typeof candidate.scannedAt !== 'number') {
        return null;
    }
    return candidate as ActivitySnapshot;
}

const emptyTotals = {
    totalTokens: 0,
    totalCost: 0,
    tokensByModel: {} as Record<string, number>,
    costByModel: {} as Record<string, number>,
};

const styles = StyleSheet.create((theme) => ({
    container: {
        flex: 1,
        backgroundColor: theme.colors.groupped.background,
    },
    contentContainer: {
        paddingBottom: 24,
    },
    topTabsWrap: {
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: 4,
    },
    topTabsTrack: {
        flexDirection: 'row',
        backgroundColor: theme.colors.surfaceHigh,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        padding: 3,
        gap: 4,
    },
    topTabButton: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 7,
        paddingHorizontal: 12,
        borderRadius: 7,
    },
    topTabButtonActive: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    topTabButtonPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    topTabText: {
        fontSize: 13,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    topTabTextActive: {
        color: theme.colors.text,
    },
    periodSelector: {
        flexDirection: 'row',
        paddingHorizontal: 16,
        paddingVertical: 10,
        gap: 8,
    },
    periodButton: {
        flex: 1,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 9,
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        alignItems: 'center',
    },
    periodButtonPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    periodButtonActive: {
        backgroundColor: theme.colors.button.primary.background,
        borderColor: theme.colors.button.primary.background,
    },
    periodText: {
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    periodTextActive: {
        color: theme.colors.button.primary.tint,
    },
    statsContainer: {
        padding: 16,
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        marginHorizontal: 16,
        marginTop: 6,
        borderRadius: 14,
        gap: 12,
    },
    sectionCard: {
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        marginHorizontal: 16,
        marginTop: 14,
        borderRadius: 14,
        paddingTop: 14,
        paddingBottom: 6,
    },
    sectionTitle: {
        fontSize: 16,
        color: theme.colors.text,
        marginHorizontal: 16,
        marginTop: 14,
        marginBottom: 4,
        ...Typography.default('semiBold'),
    },
    sectionSubtitle: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        marginHorizontal: 16,
        marginBottom: 4,
        ...Typography.default(),
    },
    cardTitle: {
        fontSize: 16,
        color: theme.colors.text,
        marginHorizontal: 16,
        marginBottom: 4,
        ...Typography.default('semiBold'),
    },
    statRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    statLabel: {
        fontSize: 14,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    statValue: {
        fontSize: 18,
        color: theme.colors.text,
        fontVariant: ['tabular-nums'],
        ...Typography.default('semiBold'),
    },
    loadingContainer: {
        justifyContent: 'center',
        alignItems: 'center',
        padding: 24,
    },
    errorContainer: {
        padding: 20,
        marginHorizontal: 16,
        marginTop: 10,
        borderRadius: 14,
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        alignItems: 'center',
        gap: 8,
    },
    errorText: {
        fontSize: 14,
        color: theme.colors.status.error,
        textAlign: 'center',
    },
    retryButton: {
        paddingHorizontal: 14,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: theme.colors.surfaceHigh,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
    },
    retryButtonPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    retryButtonText: {
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    metricToggle: {
        flexDirection: 'row',
        justifyContent: 'center',
        gap: 10,
        paddingVertical: 10,
        paddingHorizontal: 16,
    },
    metricButton: {
        paddingVertical: 6,
        paddingHorizontal: 16,
        borderRadius: 999,
        backgroundColor: theme.colors.surfaceHigh,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
    },
    metricButtonPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    metricButtonActive: {
        backgroundColor: theme.colors.button.primary.background,
        borderColor: theme.colors.button.primary.background,
    },
    metricText: {
        fontSize: 13,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    metricTextActive: {
        color: theme.colors.button.primary.tint,
    },
    emptyHistoryCard: {
        marginHorizontal: 16,
        marginTop: 8,
        padding: 24,
        borderRadius: 14,
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        alignItems: 'center',
        gap: 8,
    },
    emptyHistoryText: {
        fontSize: 14,
        color: theme.colors.textSecondary,
        textAlign: 'center',
        ...Typography.default(),
    },
}));

export const UsagePanel: React.FC<{
    sessionId?: string;
    initialTab?: UsagePanelTab;
    initialProvider?: AgentUsageProviderId | null;
    onNavigateManageAccounts?: () => void;
}> = ({
    sessionId,
    initialTab = 'overview',
    initialProvider = null,
    onNavigateManageAccounts,
}) => {
    const { theme } = useUnistyles();
    const auth = useAuth();
    const machines = useAllMachines({ includeOffline: true });
    const agentUsage = useAgentUsage({ sessionId });
    const [activeTab, setActiveTab] = useState<UsagePanelTab>(initialTab);
    const [selectedProvider, setSelectedProvider] = useState<AgentUsageProviderId | null>(initialProvider);
    const [period, setPeriod] = useState<TimePeriod>('7days');
    const [chartMetric, setChartMetric] = useState<'tokens' | 'cost'>('tokens');
    const [reloadToken, setReloadToken] = useState(0);
    const [loading, setLoading] = useState(false);
    const [usageResult, setUsageResult] = useState<{
        queryKey: string;
        data: UsageDataPoint[];
        totals: typeof emptyTotals;
        error: string | null;
    } | null>(null);

    const currentQueryKey = `${period}::${sessionId ?? 'all'}`;
    const isQueryCurrent = usageResult?.queryKey === currentQueryKey;
    const usageData = isQueryCurrent ? usageResult.data : [];
    const totals = isQueryCurrent ? usageResult.totals : emptyTotals;
    const error = isQueryCurrent ? usageResult.error : null;
    const isHistoryLoading = loading || (activeTab === 'history' && !isQueryCurrent);

    useEffect(() => {
        setActiveTab(initialTab);
    }, [initialTab]);

    useEffect(() => {
        setSelectedProvider(initialProvider);
    }, [initialProvider]);

    const currentLanguage = getCurrentLanguage();
    const currentMachineId = storage((state) => {
        const currentSessionId = sessionId || state.currentViewingSessionId;
        return currentSessionId ? state.sessions[currentSessionId]?.metadata?.machineId || null : null;
    });
    // A machine's local log scan is independent of the account selected for quota.
    // Never substitute another machine when the current session's machine is missing.
    const activityMachine = React.useMemo(() => {
        if (currentMachineId) return machines.find((machine) => machine.id === currentMachineId);
        const activeMachines = machines.filter((machine) => machine.active);
        if (activeMachines.length === 1) return activeMachines[0];
        return machines.length === 1 ? machines[0] : undefined;
    }, [currentMachineId, machines]);
    const activityMachineId = activityMachine?.id;
    const codexActivity = React.useMemo(
        () => getActivitySnapshot(activityMachine?.daemonState),
        [activityMachine?.daemonState],
    );
    const hasApiUsage = usageData.length > 0;

    // Lazy-trigger Codex activity log refresh only when viewing History & Stats.
    useEffect(() => {
        if (activeTab !== 'history' || !activityMachineId) return;
        void apiSocket.machineRPC(
            activityMachineId,
            'refresh-codex-usage',
            {},
            { timeoutMs: CODEX_USAGE_REFRESH_RPC_TIMEOUT_MS },
        ).catch(() => {});
    }, [activeTab, activityMachineId]);

    // Lazy-load server API usage only when History & Stats is active; key results by query to prevent stale flashes.
    useEffect(() => {
        if (activeTab !== 'history') return;
        let cancelled = false;
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const queryKey = `${period}::${sessionId ?? 'all'}`;

        const loadUsageData = async () => {
            const credentials = auth.credentials;
            if (!credentials) {
                setUsageResult({ queryKey, data: [], totals: emptyTotals, error: 'Not authenticated' });
                setLoading(false);
                return;
            }

            setLoading(true);

            try {
                const response = await getUsageForPeriod(
                    credentials,
                    period,
                    sessionId,
                    controller ? { signal: controller.signal } : undefined,
                );
                if (cancelled || controller?.signal.aborted) return;
                const nextUsage = response.usage || [];
                setUsageResult({ queryKey, data: nextUsage, totals: calculateTotals(nextUsage), error: null });
            } catch (err) {
                if (cancelled || controller?.signal.aborted) return;
                console.error('Failed to load usage data:', err);
                const message = err instanceof HappyError ? err.message : 'Failed to load usage data';
                setUsageResult({ queryKey, data: [], totals: emptyTotals, error: message });
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };

        void loadUsageData();
        return () => {
            cancelled = true;
            controller?.abort();
        };
    }, [activeTab, auth.credentials, period, sessionId, reloadToken]);

    const formatTokens = (tokens: number): string => {
        if (tokens >= 1000000) {
            return `${(tokens / 1000000).toFixed(2)}M`;
        }
        if (tokens >= 1000) {
            return `${(tokens / 1000).toFixed(1)}K`;
        }
        return tokens.toLocaleString();
    };

    const formatCost = (cost: number): string => `$${cost.toFixed(4)}`;

    const periodLabels: Record<TimePeriod, string> = {
        today: t('usage.today'),
        '7days': t('usage.last7Days'),
        '30days': t('usage.last30Days'),
    };

    const topModels = Object.entries(totals.tokensByModel)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 5);
    const maxModelTokens = Math.max(...Object.values(totals.tokensByModel), 1);

    return (
        <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
            {/* Top view tabs: 实时额度 | 详情与历史 */}
            <View style={styles.topTabsWrap}>
                <View style={styles.topTabsTrack} accessibilityRole="tablist" accessibilityLabel={t('settings.usage')}>
                    <Pressable
                        accessibilityRole="tab"
                        aria-selected={activeTab === 'overview'}
                        onPress={() => setActiveTab('overview')}
                        style={({ pressed }) => [
                            styles.topTabButton,
                            activeTab === 'overview' && styles.topTabButtonActive,
                            pressed && styles.topTabButtonPressed,
                        ]}
                        testID="usage-panel-tab-overview"
                    >
                        <Text style={[styles.topTabText, activeTab === 'overview' && styles.topTabTextActive]}>
                            {t('usage.liveQuotaTab')}
                        </Text>
                    </Pressable>
                    <Pressable
                        accessibilityRole="tab"
                        aria-selected={activeTab === 'history'}
                        onPress={() => setActiveTab('history')}
                        style={({ pressed }) => [
                            styles.topTabButton,
                            activeTab === 'history' && styles.topTabButtonActive,
                            pressed && styles.topTabButtonPressed,
                        ]}
                        testID="usage-panel-tab-history"
                    >
                        <Text style={[styles.topTabText, activeTab === 'history' && styles.topTabTextActive]}>
                            {t('usage.historyTab')}
                        </Text>
                    </Pressable>
                </View>
            </View>

            {activeTab === 'overview' ? (
                <AgentUsageRosterView
                    controller={agentUsage}
                    variant="panel"
                    selectedProvider={selectedProvider}
                    onSelectProvider={setSelectedProvider}
                    onOpenDetailsAndHistory={() => setActiveTab('history')}
                    onManageAccounts={onNavigateManageAccounts}
                />
            ) : (
                <>
                    <CodexActivityHeatmap
                        key={activityMachineId || 'unknown-machine'}
                        snapshot={codexActivity}
                        language={currentLanguage}
                    />

                    {/* Period selector always stays accessible on the History tab so users can switch from an empty 7d window to 30d. */}
                    <Text style={styles.sectionTitle}>{t('usage.apiUsage')}</Text>
                    <Text style={styles.sectionSubtitle}>{t('usage.apiUsageScopeHint')}</Text>
                    <View
                        style={styles.periodSelector}
                        accessibilityRole="tablist"
                        accessibilityLabel={t('usage.apiUsage')}
                        testID="usage-period-selector"
                    >
                        {(['today', '7days', '30days'] as TimePeriod[]).map((p) => (
                            <Pressable
                                key={p}
                                style={({ pressed }) => [
                                    styles.periodButton,
                                    period === p && styles.periodButtonActive,
                                    pressed && period !== p && styles.periodButtonPressed,
                                ]}
                                onPress={() => setPeriod(p)}
                                accessibilityRole="tab"
                                aria-selected={period === p}
                                testID={`usage-period-${p}`}
                            >
                                <Text style={[styles.periodText, period === p && styles.periodTextActive]}>
                                    {periodLabels[p]}
                                </Text>
                            </Pressable>
                        ))}
                    </View>

                    {isHistoryLoading ? (
                        <View style={styles.loadingContainer}>
                            <ActivityIndicator size="large" color={theme.colors.accent} />
                        </View>
                    ) : null}

                    {!!error ? (
                        <View style={styles.errorContainer}>
                            <Ionicons name="alert-circle-outline" size={32} color={theme.colors.status.error} />
                            <Text style={styles.errorText}>{error}</Text>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityState={{ disabled: isHistoryLoading }}
                                disabled={isHistoryLoading}
                                onPress={() => {
                                    if (!isHistoryLoading) setReloadToken((value) => value + 1);
                                }}
                                style={({ pressed }) => [styles.retryButton, pressed && !isHistoryLoading && styles.retryButtonPressed]}
                                testID="usage-history-retry"
                            >
                                <Text style={styles.retryButtonText}>{t('usage.retry')}</Text>
                            </Pressable>
                        </View>
                    ) : null}

                    {!isHistoryLoading && !error && hasApiUsage ? (
                        <>
                            <View style={styles.statsContainer}>
                                <View style={styles.statRow}>
                                    <Text style={styles.statLabel}>{t('usage.totalTokens')}</Text>
                                    <Text style={styles.statValue}>{formatTokens(totals.totalTokens)}</Text>
                                </View>
                                <View style={styles.statRow}>
                                    <Text style={styles.statLabel}>{t('usage.totalCost')}</Text>
                                    <Text style={styles.statValue}>{formatCost(totals.totalCost)}</Text>
                                </View>
                            </View>

                            <View style={styles.sectionCard}>
                                <Text style={styles.cardTitle}>{t('usage.usageOverTime')}</Text>
                                <View
                                    style={styles.metricToggle}
                                    accessibilityRole="tablist"
                                    accessibilityLabel={t('usage.usageOverTime')}
                                >
                                    <Pressable
                                        style={({ pressed }) => [
                                            styles.metricButton,
                                            chartMetric === 'tokens' && styles.metricButtonActive,
                                            pressed && chartMetric !== 'tokens' && styles.metricButtonPressed,
                                        ]}
                                        onPress={() => setChartMetric('tokens')}
                                        accessibilityRole="tab"
                                        aria-selected={chartMetric === 'tokens'}
                                    >
                                        <Text style={[styles.metricText, chartMetric === 'tokens' && styles.metricTextActive]}>
                                            {t('usage.tokens')}
                                        </Text>
                                    </Pressable>
                                    <Pressable
                                        style={({ pressed }) => [
                                            styles.metricButton,
                                            chartMetric === 'cost' && styles.metricButtonActive,
                                            pressed && chartMetric !== 'cost' && styles.metricButtonPressed,
                                        ]}
                                        onPress={() => setChartMetric('cost')}
                                        accessibilityRole="tab"
                                        aria-selected={chartMetric === 'cost'}
                                    >
                                        <Text style={[styles.metricText, chartMetric === 'cost' && styles.metricTextActive]}>
                                            {t('usage.cost')}
                                        </Text>
                                    </Pressable>
                                </View>
                                <UsageChart
                                    data={usageData}
                                    metric={chartMetric}
                                    height={200}
                                />
                            </View>

                            {topModels.length > 0 ? (
                                <ItemGroup title={t('usage.byModel')}>
                                    <View style={{ padding: 16 }}>
                                        {topModels.map(([model, tokens]) => (
                                            <UsageBar
                                                key={model}
                                                label={model}
                                                value={tokens}
                                                maxValue={maxModelTokens}
                                                color={theme.colors.accent}
                                            />
                                        ))}
                                    </View>
                                </ItemGroup>
                            ) : null}
                        </>
                    ) : !isHistoryLoading && !error ? (
                        <View style={styles.emptyHistoryCard}>
                            <Ionicons name="analytics-outline" size={26} color={theme.colors.textSecondary} />
                            <Text style={styles.emptyHistoryText}>{t('usage.noData')}</Text>
                        </View>
                    ) : null}
                </>
            )}
        </ScrollView>
    );
};
