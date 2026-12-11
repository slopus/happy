import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import type { AgentUsageController } from '@/hooks/useAgentUsage';
import {
    formatCountdownDuration,
    formatProviderStatusLabel,
    formatRelativeUpdatedAt,
    formatWindowDisplayTitle,
    getDisplayPercent,
    getHealthTone,
    getTightestWindow,
    LOCAL_CODEX_PROFILE_ID,
    type AgentUsageProviderId,
    type AgentUsageWindow,
    type CodexAccountUsageEntry,
    type UnifiedProviderUsage,
    type UsagePercentageDisplay,
    type UsageRefreshErrorKind,
} from './agentUsageModel';
import { AgentProviderIcon } from './AgentProviderIcon';
import { getUsageToneColor, UsageProgressBar } from './UsageProgressBar';

export interface AgentUsageRosterViewProps {
    controller: AgentUsageController;
    variant: 'popover' | 'panel';
    selectedProvider: AgentUsageProviderId | null;
    onSelectProvider: (provider: AgentUsageProviderId | null) => void;
    onOpenDetailsAndHistory?: () => void;
    onManageAccounts?: () => void;
    firstFocusableRef?: React.RefObject<any>;
}

const InteractiveButton = React.forwardRef<any, {
    accessibilityLabel?: string;
    accessibilityRole?: 'button' | 'tab';
    ariaSelected?: boolean;
    disabled?: boolean;
    onPress: (event: any) => void;
    selected?: boolean;
    style?: any;
    testID?: string;
    children: React.ReactNode;
}>(function InteractiveButton({
    accessibilityLabel,
    accessibilityRole = 'button',
    ariaSelected,
    disabled = false,
    onPress,
    selected = false,
    style,
    testID,
    children,
}, ref) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return (
        <Pressable
            ref={ref}
            accessibilityLabel={accessibilityLabel}
            accessibilityRole={accessibilityRole}
            accessibilityState={{ disabled, ...(accessibilityRole === 'tab' ? { selected: Boolean(ariaSelected) } : {}) }}
            aria-selected={accessibilityRole === 'tab' ? ariaSelected : undefined}
            disabled={disabled}
            onBlur={Platform.OS === 'web' ? () => setFocused(false) : undefined}
            onFocus={Platform.OS === 'web' ? () => setFocused(true) : undefined}
            onHoverIn={Platform.OS === 'web' ? () => setHovered(true) : undefined}
            onHoverOut={Platform.OS === 'web' ? () => setHovered(false) : undefined}
            onPress={onPress}
            style={({ pressed }) => [
                style,
                selected && styles.surfaceSelected,
                !disabled && (pressed || hovered) && styles.surfacePressed,
                focused && styles.focusedOutline,
                disabled && styles.disabled,
            ]}
            testID={testID}
        >
            {children}
        </Pressable>
    );
});

function formatRefreshErrorText(kind: UsageRefreshErrorKind): string {
    if (kind === 'unsupported-daemon') return t('usage.daemonUnsupported');
    if (kind === 'offline') return t('usage.offlineMachine');
    return t('usage.refreshFailed');
}

function WindowRow({
    window,
    display,
    now,
    compact = false,
}: {
    window: AgentUsageWindow;
    display: UsagePercentageDisplay;
    now: number;
    compact?: boolean;
}) {
    const { theme } = useUnistyles();
    const displayPercent = getDisplayPercent(window.usedPercent, display);
    const tone = getHealthTone(window.usedPercent);
    const countdown = formatCountdownDuration(window.resetsAt, now);
    const title = formatWindowDisplayTitle(window);
    const percentColor = tone === 'healthy' ? theme.colors.text : getUsageToneColor(tone, theme.colors);

    return (
        <View style={[styles.windowItem, compact && styles.windowItemCompact]}>
            <View style={styles.windowHeaderRow}>
                <View style={styles.windowTitleWrap}>
                    <Text style={[styles.windowTitle, compact && styles.windowTitleCompact]} numberOfLines={1}>
                        {title}
                    </Text>
                    {countdown ? (
                        <Text style={[styles.windowReset, compact && styles.windowResetCompact]} numberOfLines={1}>
                            {` · ${t('usage.resetsIn', { duration: countdown })}`}
                        </Text>
                    ) : null}
                </View>
                <View style={styles.windowPercentWrap}>
                    {tone !== 'healthy' ? (
                        <Ionicons
                            name={tone === 'critical' ? 'alert-circle' : 'warning'}
                            size={12}
                            color={percentColor}
                        />
                    ) : null}
                    <Text style={[styles.windowPercent, compact && styles.windowPercentCompact, { color: percentColor }]}>
                        {`${displayPercent}%`}
                    </Text>
                </View>
            </View>
            <UsageProgressBar displayPercent={displayPercent} usedPercent={window.usedPercent} />
        </View>
    );
}

function DisplayModeToggle({
    display,
    onToggle,
    testID,
}: {
    display: UsagePercentageDisplay;
    onToggle: () => void;
    testID?: string;
}) {
    const { theme } = useUnistyles();
    return (
        <InteractiveButton
            accessibilityLabel={t('usage.toggleDisplayMode')}
            onPress={onToggle}
            style={styles.displayToggleButton}
            testID={testID}
        >
            <Text style={styles.displayToggleText}>
                {display === 'used' ? t('usage.usedLabel') : t('usage.remainingLabel')}
            </Text>
            <Ionicons name="swap-vertical-outline" size={14} color={theme.colors.textSecondary} />
        </InteractiveButton>
    );
}

function RefreshIconButton({
    label,
    refreshing,
    disabled,
    onPress,
    size = 15,
    testID,
}: {
    label: string;
    refreshing: boolean;
    disabled?: boolean;
    onPress: () => void;
    size?: number;
    testID?: string;
}) {
    const { theme } = useUnistyles();
    return (
        <InteractiveButton
            accessibilityLabel={label}
            disabled={disabled || refreshing}
            onPress={onPress}
            style={styles.iconButton}
            testID={testID}
        >
            {refreshing ? (
                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
            ) : (
                <Ionicons name="refresh-outline" size={size} color={theme.colors.textSecondary} />
            )}
        </InteractiveButton>
    );
}

/**
 * Renders the drill-down row and its refresh action as sibling controls (no nested <button>).
 */
const ProviderRosterRow = React.forwardRef<any, {
    provider: UnifiedProviderUsage;
    display: UsagePercentageDisplay;
    mode: 'detailed' | 'compact';
    now: number;
    refreshing: boolean;
    canRefresh: boolean;
    refreshError: UsageRefreshErrorKind | null;
    onRefresh: () => void;
    onSelect: () => void;
}>(function ProviderRosterRow({
    provider,
    display,
    mode,
    now,
    refreshing,
    canRefresh,
    refreshError,
    onRefresh,
    onSelect,
}, ref) {
    const { theme } = useUnistyles();
    const tightest = provider.tightestWindow;
    const hasLive = tightest !== null;
    const displayPercent = hasLive ? getDisplayPercent(tightest.usedPercent, display) : null;
    const tone = hasLive ? getHealthTone(tightest.usedPercent) : 'healthy';
    const toneColor = tone === 'healthy' ? theme.colors.text : getUsageToneColor(tone, theme.colors);
    const countdown = hasLive ? formatCountdownDuration(tightest.resetsAt, now) : null;
    const statusLabel = formatProviderStatusLabel(provider);
    const showGroupHint = hasLive && Boolean(tightest.group) && provider.windows.some((w) => w.group && w.group !== tightest.group);
    const statusNotes: string[] = [];
    if (provider.stale && hasLive) {
        statusNotes.push(provider.errorCode === 'rate-limited' ? t('usage.rateLimited') : t('usage.staleHint'));
    }
    if (refreshError) {
        statusNotes.push(formatRefreshErrorText(refreshError));
    }
    const rowAccessibilityLabel = [
        `${provider.displayName}${provider.planType ? ` ${provider.planType}` : ''}`,
        hasLive ? `${displayPercent}%` : statusLabel,
        ...statusNotes,
    ].filter(Boolean).join(' · ');

    return (
        <View style={styles.rosterRowOuter}>
            <View style={styles.rosterRowHeaderLine}>
                <InteractiveButton
                    ref={ref}
                    accessibilityLabel={rowAccessibilityLabel}
                    onPress={onSelect}
                    style={styles.rosterRowButton}
                    testID={`agent-usage-row-${provider.provider}`}
                >
                    <View style={styles.rosterRowTop}>
                        <View style={styles.rosterIdentity}>
                            <AgentProviderIcon provider={provider.provider} size={24} />
                            <View style={styles.providerNameWrap}>
                                <Text style={styles.providerName} numberOfLines={1}>
                                    {provider.displayName}
                                    {provider.planType ? (
                                        <Text style={styles.providerPlan}>{` · ${provider.planType}`}</Text>
                                    ) : null}
                                </Text>
                                {provider.provider === 'codex' && provider.accountLabel ? (
                                    <Text style={styles.providerAccountCaption} numberOfLines={1}>
                                        {provider.accountLabel}
                                    </Text>
                                ) : null}
                            </View>
                        </View>

                        {hasLive && mode === 'compact' ? (
                            <View style={styles.rosterCompactMetrics}>
                                {countdown ? (
                                    <Text style={styles.compactMetaText} numberOfLines={1}>
                                        {countdown}
                                    </Text>
                                ) : null}
                                {showGroupHint ? (
                                    <Text style={styles.compactMetaText} numberOfLines={1}>
                                        {tightest.group}
                                    </Text>
                                ) : null}
                                <UsageProgressBar
                                    displayPercent={displayPercent!}
                                    usedPercent={tightest.usedPercent}
                                    compact
                                />
                                <Text style={[styles.compactPercent, { color: toneColor }]}>
                                    {`${displayPercent}%`}
                                </Text>
                                <Ionicons name="chevron-forward" size={14} color={theme.colors.textSecondary} />
                            </View>
                        ) : hasLive && mode === 'detailed' ? (
                            <View style={styles.rosterCompactMetrics}>
                                {countdown ? (
                                    <Text style={styles.compactMetaText} numberOfLines={1}>
                                        {t('usage.resetsIn', { duration: countdown })}
                                    </Text>
                                ) : null}
                                <Ionicons name="chevron-forward" size={14} color={theme.colors.textSecondary} />
                            </View>
                        ) : (
                            <View style={styles.rosterStatusWrap}>
                                <Text style={styles.statusText} numberOfLines={1}>
                                    {statusLabel}
                                </Text>
                                {provider.status === 'unauthenticated' ? (
                                    <View style={styles.signInBadge}>
                                        <Text style={styles.signInBadgeText}>{t('usage.signInHint')}</Text>
                                    </View>
                                ) : (
                                    <Ionicons name="chevron-forward" size={14} color={theme.colors.textSecondary} />
                                )}
                            </View>
                        )}
                    </View>

                    {hasLive && mode === 'detailed' ? (
                        <View style={styles.detailedWindows}>
                            {provider.windows.map((window) => (
                                <WindowRow
                                    key={window.id}
                                    window={window}
                                    display={display}
                                    now={now}
                                    compact
                                />
                            ))}
                        </View>
                    ) : null}
                </InteractiveButton>

                <View style={styles.rosterRefreshSlot}>
                    <RefreshIconButton
                        label={t('usage.refreshProvider', { name: provider.displayName })}
                        refreshing={refreshing}
                        disabled={!canRefresh}
                        onPress={onRefresh}
                        size={14}
                        testID={`agent-usage-refresh-${provider.provider}`}
                    />
                </View>
            </View>

            {refreshError ? (
                <View
                    accessibilityLiveRegion="polite"
                    style={styles.inlineFeedbackRow}
                    testID={`agent-usage-error-${provider.provider}`}
                    {...(Platform.OS === 'web' ? { role: 'status', 'aria-live': 'polite' } as any : {})}
                >
                    <Ionicons name="alert-circle-outline" size={13} color={theme.colors.status.error} />
                    <Text style={styles.inlineErrorText} numberOfLines={2}>
                        {formatRefreshErrorText(refreshError)}
                    </Text>
                </View>
            ) : provider.stale && hasLive ? (
                <View
                    accessibilityLiveRegion="polite"
                    style={styles.inlineFeedbackRow}
                    {...(Platform.OS === 'web' ? { role: 'status', 'aria-live': 'polite' } as any : {})}
                >
                    <Ionicons name="time-outline" size={12} color={theme.colors.box.warning.text} />
                    <Text style={styles.inlineStaleText} numberOfLines={1}>
                        {provider.errorCode === 'rate-limited' ? t('usage.rateLimited') : t('usage.staleHint')}
                    </Text>
                </View>
            ) : null}
        </View>
    );
});

function CodexDetailBody({
    controller,
    provider,
}: {
    controller: AgentUsageController;
    provider: UnifiedProviderUsage;
}) {
    const accounts = provider.codexAccounts ?? [];
    const showLocalOption = Boolean(provider.hasLocalCodexOption);
    // Align detail header & card strictly with the resolved provider target so rebinding
    // the same machine from local -> managed never renders managed windows as "Local account".
    const isLocalSelected = showLocalOption && provider.refreshTarget.kind === 'machine-provider';
    const targetProfileId = provider.refreshTarget.kind === 'managed-codex'
        ? provider.refreshTarget.profileId
        : null;
    const activeEntry: CodexAccountUsageEntry | undefined = isLocalSelected
        ? undefined
        : (
            (targetProfileId
                ? accounts.find((entry) => entry.profile.id === targetProfileId)
                : undefined)
            ?? accounts.find((entry) => entry.profile.id === controller.activeCodexProfileId)
            ?? accounts[0]
        );

    if (accounts.length === 0) {
        return (
            <View style={styles.detailCard}>
                <View style={styles.detailCardTop}>
                    <Text style={styles.detailSubcaption}>{t('usage.noCodexAccounts')}</Text>
                    <DisplayModeToggle
                        display={controller.percentageDisplay}
                        onToggle={controller.togglePercentageDisplay}
                        testID="agent-usage-detail-display-toggle"
                    />
                </View>
                {provider.windows.length > 0 ? (
                    <View style={styles.detailWindowsList}>
                        {provider.windows.map((window) => (
                            <WindowRow
                                key={window.id}
                                window={window}
                                display={controller.percentageDisplay}
                                now={controller.now}
                            />
                        ))}
                    </View>
                ) : (
                    <Text style={styles.emptyDetailText}>{formatProviderStatusLabel(provider)}</Text>
                )}
            </View>
        );
    }

    return (
        <View style={styles.codexDetailStack}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.accountChipsRow} accessibilityRole="tablist">
                    {showLocalOption ? (
                        <InteractiveButton
                            key={LOCAL_CODEX_PROFILE_ID}
                            accessibilityRole="tab"
                            ariaSelected={isLocalSelected}
                            selected={isLocalSelected}
                            onPress={() => controller.setSelectedCodexProfileId(LOCAL_CODEX_PROFILE_ID)}
                            style={styles.accountChip}
                            testID={`codex-usage-scope-${LOCAL_CODEX_PROFILE_ID}`}
                        >
                            <View style={styles.accountChipInner}>
                                <Text
                                    style={[
                                        styles.accountChipText,
                                        isLocalSelected && styles.accountChipTextActive,
                                    ]}
                                    numberOfLines={1}
                                >
                                    {t('usage.localAccount')}
                                </Text>
                            </View>
                        </InteractiveButton>
                    ) : null}
                    {accounts.map((entry) => {
                        const selected = !isLocalSelected && entry.profile.id === activeEntry?.profile.id;
                        const tightest = getTightestWindow(entry.windows, controller.now);
                        const pct = tightest
                            ? `${getDisplayPercent(tightest.usedPercent, controller.percentageDisplay)}%`
                            : null;
                        return (
                            <InteractiveButton
                                key={entry.profile.id}
                                accessibilityRole="tab"
                                ariaSelected={selected}
                                selected={selected}
                                onPress={() => controller.setSelectedCodexProfileId(entry.profile.id)}
                                style={styles.accountChip}
                                testID={`codex-usage-scope-${entry.profile.id}`}
                            >
                                <View style={styles.accountChipInner}>
                                    <Text
                                        style={[
                                            styles.accountChipText,
                                            selected && styles.accountChipTextActive,
                                        ]}
                                        numberOfLines={1}
                                    >
                                        {entry.profile.displayName}
                                    </Text>
                                    {pct ? (
                                        <Text style={styles.accountChipPercent}>{pct}</Text>
                                    ) : null}
                                </View>
                            </InteractiveButton>
                        );
                    })}
                </View>
            </ScrollView>

            {isLocalSelected ? (
                <View style={styles.detailCard}>
                    <View style={styles.detailCardTop}>
                        <View style={styles.codexAccountMeta}>
                            <Text style={styles.codexAccountTitle} numberOfLines={1}>
                                {t('usage.localAccount')}
                            </Text>
                            {provider.sourceMachineName ? (
                                <Text style={styles.detailSubcaption} numberOfLines={1}>
                                    {t('usage.sourceDevice', { machine: provider.sourceMachineName })}
                                </Text>
                            ) : null}
                        </View>
                        <DisplayModeToggle
                            display={controller.percentageDisplay}
                            onToggle={controller.togglePercentageDisplay}
                            testID="agent-usage-detail-display-toggle"
                        />
                    </View>
                    {provider.windows.length > 0 ? (
                        <View style={styles.detailWindowsList}>
                            {provider.windows.map((window) => (
                                <WindowRow
                                    key={window.id}
                                    window={window}
                                    display={controller.percentageDisplay}
                                    now={controller.now}
                                />
                            ))}
                        </View>
                    ) : (
                        <Text style={styles.emptyDetailText}>{formatProviderStatusLabel(provider)}</Text>
                    )}
                </View>
            ) : activeEntry ? (
                <View style={styles.detailCard}>
                    <View style={styles.detailCardTop}>
                        <View style={styles.codexAccountMeta}>
                            <View style={styles.codexAccountNameRow}>
                                <Text style={styles.codexAccountTitle} numberOfLines={1}>
                                    {activeEntry.profile.displayName}
                                </Text>
                                {activeEntry.planType ? (
                                    <View style={styles.planPill}>
                                        <Text style={styles.planPillText}>{activeEntry.planType}</Text>
                                    </View>
                                ) : null}
                            </View>
                            <Text style={styles.detailSubcaption} numberOfLines={1}>
                                {activeEntry.boundMachineNames.length > 0
                                    ? t('usage.boundTo', { machine: activeEntry.boundMachineNames.join(', ') })
                                    : t('usage.unboundAccount')}
                                {activeEntry.sourceMachineName
                                    ? ` · ${t('usage.sourceDevice', { machine: activeEntry.sourceMachineName })}`
                                    : ''}
                            </Text>
                        </View>
                        <DisplayModeToggle
                            display={controller.percentageDisplay}
                            onToggle={controller.togglePercentageDisplay}
                            testID="agent-usage-detail-display-toggle"
                        />
                    </View>

                    {activeEntry.windows.length > 0 ? (
                        <View style={styles.detailWindowsList}>
                            {activeEntry.windows.map((window) => (
                                <WindowRow
                                    key={window.id}
                                    window={window}
                                    display={controller.percentageDisplay}
                                    now={controller.now}
                                />
                            ))}
                        </View>
                    ) : (
                        <Text style={styles.emptyDetailText}>
                            {activeEntry.quotaReset
                                ? `${t('codexAccounts.quotaUnknown')} · ${t('codexAccounts.quotaWaiting')}`
                                : t('codexAccounts.quotaUnknown')}
                        </Text>
                    )}

                    {activeEntry.quotaStale ? (
                        <Text style={styles.staleNotice}>{t('codexAccounts.quotaStale')}</Text>
                    ) : null}
                </View>
            ) : null}
        </View>
    );
}

export const AgentUsageRosterView = React.memo(function AgentUsageRosterView({
    controller,
    variant,
    selectedProvider,
    onSelectProvider,
    onOpenDetailsAndHistory,
    onManageAccounts,
    firstFocusableRef,
}: AgentUsageRosterViewProps) {
    const { theme } = useUnistyles();
    const machineOffline = !controller.selectedMachine || controller.selectedMachine.active === false;
    const activeProvider = selectedProvider
        ? controller.providers.find((item) => item.provider === selectedProvider) ?? null
        : null;

    const backButtonRef = React.useRef<any>(null);
    const rowRefs = React.useRef<Partial<Record<AgentUsageProviderId, any>>>({});
    const lastDrilledProviderRef = React.useRef<AgentUsageProviderId | null>(null);
    const previousProviderRef = React.useRef<AgentUsageProviderId | null>(selectedProvider);

    // Move focus cleanly to the back button on drill-down, and back to the originating row on return.
    React.useEffect(() => {
        const previous = previousProviderRef.current;
        previousProviderRef.current = selectedProvider;
        if (Platform.OS !== 'web') return;
        if (selectedProvider !== null && previous !== selectedProvider) {
            lastDrilledProviderRef.current = selectedProvider;
            const timer = setTimeout(() => backButtonRef.current?.focus?.(), 0);
            return () => clearTimeout(timer);
        }
        if (selectedProvider === null && previous !== null) {
            const targetId = lastDrilledProviderRef.current ?? previous;
            const timer = setTimeout(() => rowRefs.current[targetId]?.focus?.(), 0);
            return () => clearTimeout(timer);
        }
    }, [selectedProvider]);

    if (activeProvider) {
        const updatedCaption = formatRelativeUpdatedAt(activeProvider.updatedAt, controller.now);
        const refreshing = controller.isProviderRefreshing(activeProvider.provider);
        const canRefresh = controller.canRefreshProvider(activeProvider.provider);
        const refreshError = controller.getProviderRefreshError(activeProvider.provider);

        return (
            <View
                style={[styles.root, variant === 'popover' ? styles.rootPopover : styles.rootPanel]}
                testID={`agent-usage-detail-${activeProvider.provider}`}
            >
                <View style={styles.header}>
                    <View style={styles.headerLeft}>
                        <InteractiveButton
                            ref={(node: any) => {
                                backButtonRef.current = node;
                                if (firstFocusableRef && 'current' in firstFocusableRef) {
                                    (firstFocusableRef as React.MutableRefObject<any>).current = node;
                                }
                            }}
                            accessibilityLabel={t('common.back')}
                            onPress={() => onSelectProvider(null)}
                            style={styles.backButton}
                            testID="agent-usage-detail-back"
                        >
                            <Ionicons name="chevron-back" size={16} color={theme.colors.text} />
                        </InteractiveButton>
                        <AgentProviderIcon provider={activeProvider.provider} size={22} framed={false} />
                        <Text style={styles.headerTitle} numberOfLines={1}>
                            {activeProvider.displayName}
                            {activeProvider.planType ? (
                                <Text style={styles.headerSubtitle}>{` · ${activeProvider.planType}`}</Text>
                            ) : null}
                        </Text>
                    </View>
                    <View style={styles.headerRight}>
                        {updatedCaption ? (
                            <Text style={styles.updatedText} numberOfLines={1}>{updatedCaption}</Text>
                        ) : null}
                        <RefreshIconButton
                            label={t('usage.refreshProvider', { name: activeProvider.displayName })}
                            refreshing={refreshing}
                            disabled={!canRefresh}
                            onPress={() => { void controller.refreshProvider(activeProvider.provider); }}
                            testID="agent-usage-detail-refresh"
                        />
                    </View>
                </View>

                {refreshError ? (
                    <View
                        accessibilityLiveRegion="polite"
                        style={styles.detailErrorBanner}
                        testID="agent-usage-detail-error"
                        {...(Platform.OS === 'web' ? { role: 'status', 'aria-live': 'polite' } as any : {})}
                    >
                        <Ionicons name="alert-circle-outline" size={14} color={theme.colors.status.error} />
                        <Text style={styles.inlineErrorText}>{formatRefreshErrorText(refreshError)}</Text>
                    </View>
                ) : null}

                <View style={styles.detailContent}>
                    {activeProvider.provider === 'codex' ? (
                        <CodexDetailBody controller={controller} provider={activeProvider} />
                    ) : (
                        <View style={styles.detailCard}>
                            <View style={styles.detailCardTop}>
                                <Text style={styles.detailSubcaption}>
                                    {machineOffline
                                        ? t('usage.offlineMachine')
                                        : activeProvider.sourceMachineName ?? ''}
                                </Text>
                                <DisplayModeToggle
                                    display={controller.percentageDisplay}
                                    onToggle={controller.togglePercentageDisplay}
                                    testID="agent-usage-detail-display-toggle"
                                />
                            </View>
                            {activeProvider.windows.length > 0 ? (
                                <View style={styles.detailWindowsList}>
                                    {activeProvider.windows.map((window) => (
                                        <WindowRow
                                            key={window.id}
                                            window={window}
                                            display={controller.percentageDisplay}
                                            now={controller.now}
                                        />
                                    ))}
                                </View>
                            ) : (
                                <Text style={styles.emptyDetailText}>
                                    {formatProviderStatusLabel(activeProvider)}
                                </Text>
                            )}
                            {activeProvider.stale && activeProvider.windows.length > 0 ? (
                                <Text style={styles.staleNotice}>
                                    {activeProvider.errorCode === 'rate-limited'
                                        ? t('usage.rateLimited')
                                        : t('usage.staleHint')}
                                </Text>
                            ) : null}
                        </View>
                    )}
                </View>

                {onManageAccounts ? (
                    <View style={styles.footerLinks}>
                        <InteractiveButton
                            onPress={onManageAccounts}
                            style={styles.footerRow}
                            testID="agent-usage-detail-manage-accounts"
                        >
                            <Text style={styles.footerRowText}>{t('usage.manageAccounts')}</Text>
                            <Ionicons name="chevron-forward" size={14} color={theme.colors.textSecondary} />
                        </InteractiveButton>
                    </View>
                ) : null}
            </View>
        );
    }

    return (
        <View
            style={[styles.root, variant === 'popover' ? styles.rootPopover : styles.rootPanel]}
            testID="agent-usage-roster"
        >
            {/* Header: 使用量 · 所有代理 [refresh]       已用 ↑↓ */}
            <View style={styles.header}>
                <View style={styles.headerLeft}>
                    <Text style={styles.headerTitle} numberOfLines={1}>
                        {t('usage.title')}
                        <Text style={styles.headerSubtitle}>{` · ${t('usage.allAgents')}`}</Text>
                    </Text>
                    <RefreshIconButton
                        label={t('usage.refreshAll')}
                        refreshing={controller.isRefreshingAll}
                        disabled={machineOffline}
                        onPress={() => { void controller.refreshAll(); }}
                        testID="agent-usage-refresh-all"
                    />
                </View>
                <DisplayModeToggle
                    display={controller.percentageDisplay}
                    onToggle={controller.togglePercentageDisplay}
                    testID="agent-usage-display-toggle"
                />
            </View>

            {/* Optional machine selector when >1 machines exist */}
            {controller.machines.length > 1 ? (
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.machineBarScroll}
                    contentContainerStyle={styles.machineBar}
                >
                    {controller.machines.map((machine) => {
                        const selected = machine.id === controller.selectedMachineId;
                        const label = machine.metadata?.displayName || machine.metadata?.host || machine.id;
                        return (
                            <InteractiveButton
                                key={machine.id}
                                accessibilityRole="tab"
                                ariaSelected={selected}
                                selected={selected}
                                onPress={() => controller.setSelectedMachineId(machine.id)}
                                style={styles.machineChip}
                                testID={`agent-usage-machine-${machine.id}`}
                            >
                                <View
                                    style={[
                                        styles.machineDot,
                                        {
                                            backgroundColor: machine.active
                                                ? theme.colors.status.connected
                                                : theme.colors.status.disconnected,
                                        },
                                    ]}
                                />
                                <Text
                                    style={[
                                        styles.machineChipText,
                                        selected && styles.machineChipTextActive,
                                    ]}
                                    numberOfLines={1}
                                >
                                    {label}
                                </Text>
                            </InteractiveButton>
                        );
                    })}
                </ScrollView>
            ) : null}

            {/* Segmented control: 详细 | 精简 */}
            <View style={styles.modeSwitchWrap}>
                <View style={styles.modeSwitchTrack} accessibilityRole="tablist">
                    <InteractiveButton
                        ref={firstFocusableRef}
                        accessibilityRole="tab"
                        ariaSelected={controller.rosterMode === 'detailed'}
                        selected={controller.rosterMode === 'detailed'}
                        onPress={() => controller.setRosterMode('detailed')}
                        style={styles.modeSwitchSegment}
                        testID="agent-usage-mode-detailed"
                    >
                        <Text
                            style={[
                                styles.modeSwitchText,
                                controller.rosterMode === 'detailed' && styles.modeSwitchTextActive,
                            ]}
                        >
                            {t('usage.detailed')}
                        </Text>
                    </InteractiveButton>
                    <InteractiveButton
                        accessibilityRole="tab"
                        ariaSelected={controller.rosterMode === 'compact'}
                        selected={controller.rosterMode === 'compact'}
                        onPress={() => controller.setRosterMode('compact')}
                        style={styles.modeSwitchSegment}
                        testID="agent-usage-mode-compact"
                    >
                        <Text
                            style={[
                                styles.modeSwitchText,
                                controller.rosterMode === 'compact' && styles.modeSwitchTextActive,
                            ]}
                        >
                            {t('usage.compact')}
                        </Text>
                    </InteractiveButton>
                </View>
            </View>

            {/* Provider rows */}
            <View style={styles.rosterList}>
                {controller.providers.map((provider) => (
                    <ProviderRosterRow
                        key={provider.provider}
                        ref={(node: any) => { rowRefs.current[provider.provider] = node; }}
                        provider={provider}
                        display={controller.percentageDisplay}
                        mode={controller.rosterMode}
                        now={controller.now}
                        refreshing={controller.isProviderRefreshing(provider.provider)}
                        canRefresh={controller.canRefreshProvider(provider.provider)}
                        refreshError={controller.getProviderRefreshError(provider.provider)}
                        onRefresh={() => { void controller.refreshProvider(provider.provider); }}
                        onSelect={() => onSelectProvider(provider.provider)}
                    />
                ))}
            </View>

            {/* Footer actions */}
            {(onOpenDetailsAndHistory || onManageAccounts) ? (
                <View style={styles.footerLinks}>
                    {onOpenDetailsAndHistory ? (
                        <InteractiveButton
                            onPress={onOpenDetailsAndHistory}
                            style={styles.footerRow}
                            testID="agent-usage-open-history"
                        >
                            <Text style={styles.footerRowText}>{t('usage.detailsAndHistory')}</Text>
                            <Ionicons name="chevron-forward" size={14} color={theme.colors.textSecondary} />
                        </InteractiveButton>
                    ) : null}
                    {onManageAccounts ? (
                        <InteractiveButton
                            onPress={onManageAccounts}
                            style={[styles.footerRow, onOpenDetailsAndHistory && styles.footerRowDivider]}
                            testID="agent-usage-manage-accounts"
                        >
                            <Text style={styles.footerRowText}>{t('usage.manageAccounts')}</Text>
                            <Ionicons name="chevron-forward" size={14} color={theme.colors.textSecondary} />
                        </InteractiveButton>
                    ) : null}
                </View>
            ) : null}
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    root: {
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },
    rootPopover: {
        borderRadius: 14,
    },
    rootPanel: {
        borderRadius: 16,
        marginHorizontal: 16,
        marginTop: 12,
    },
    surfacePressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    surfaceSelected: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    focusedOutline: {
        outlineWidth: 1,
        outlineColor: theme.colors.textLink,
    } as any,
    disabled: {
        opacity: 0.45,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 14,
        paddingTop: 12,
        paddingBottom: 10,
    },
    headerLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flex: 1,
        minWidth: 0,
    },
    headerRight: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexShrink: 0,
    },
    headerTitle: {
        color: theme.colors.text,
        fontSize: 15,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    headerSubtitle: {
        color: theme.colors.textSecondary,
        fontSize: 13,
        ...Typography.default(),
    },
    updatedText: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        ...Typography.default(),
    },
    backButton: {
        width: 26,
        height: 26,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
    },
    iconButton: {
        width: 26,
        height: 26,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
    },
    displayToggleButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
    },
    displayToggleText: {
        color: theme.colors.textSecondary,
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    machineBarScroll: {
        paddingHorizontal: 14,
        marginBottom: 8,
    },
    machineBar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    machineChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 999,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    machineDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    machineChipText: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        maxWidth: 140,
        ...Typography.default(),
    },
    machineChipTextActive: {
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    modeSwitchWrap: {
        paddingHorizontal: 14,
        paddingBottom: 10,
    },
    modeSwitchTrack: {
        flexDirection: 'row',
        padding: 3,
        borderRadius: 10,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        gap: 3,
    },
    modeSwitchSegment: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 6,
        borderRadius: 7,
    },
    modeSwitchText: {
        color: theme.colors.textSecondary,
        fontSize: 13,
        ...Typography.default(),
    },
    modeSwitchTextActive: {
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    rosterList: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        paddingVertical: 4,
    },
    rosterRowOuter: {
        paddingHorizontal: 6,
    },
    rosterRowHeaderLine: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 2,
    },
    rosterRowButton: {
        flex: 1,
        minWidth: 0,
        paddingHorizontal: 8,
        paddingVertical: 10,
        borderRadius: 8,
        gap: 8,
    },
    rosterRefreshSlot: {
        paddingTop: 9,
        paddingRight: 4,
        flexShrink: 0,
    },
    rosterRowTop: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        minWidth: 0,
    },
    rosterIdentity: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flex: 1,
        minWidth: 0,
    },
    providerNameWrap: {
        flex: 1,
        minWidth: 0,
    },
    providerName: {
        color: theme.colors.text,
        fontSize: 14,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    providerPlan: {
        color: theme.colors.textSecondary,
        fontSize: 13,
        ...Typography.default(),
    },
    providerAccountCaption: {
        color: theme.colors.textSecondary,
        fontSize: 11,
        ...Typography.default(),
    },
    rosterCompactMetrics: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        flexShrink: 0,
    },
    compactMetaText: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        ...Typography.default(),
    },
    compactPercent: {
        fontSize: 13,
        minWidth: 34,
        textAlign: 'right',
        fontVariant: ['tabular-nums'],
        ...Typography.default('semiBold'),
    },
    rosterStatusWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexShrink: 1,
        maxWidth: '54%',
    },
    statusText: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        flexShrink: 1,
        ...Typography.default(),
    },
    signInBadge: {
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 6,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    signInBadgeText: {
        color: theme.colors.text,
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    detailedWindows: {
        paddingLeft: 32,
        gap: 8,
    },
    inlineFeedbackRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingLeft: 40,
        paddingRight: 12,
        paddingBottom: 6,
    },
    detailErrorBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 14,
        paddingBottom: 8,
    },
    inlineErrorText: {
        color: theme.colors.status.error,
        fontSize: 12,
        flex: 1,
        ...Typography.default(),
    },
    inlineStaleText: {
        color: theme.colors.box.warning.text,
        fontSize: 11,
        flex: 1,
        ...Typography.default(),
    },
    windowItem: {
        gap: 6,
    },
    windowItemCompact: {
        gap: 4,
    },
    windowHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    windowTitleWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        minWidth: 0,
    },
    windowTitle: {
        color: theme.colors.text,
        fontSize: 13,
        flexShrink: 0,
        ...Typography.default('semiBold'),
    },
    windowTitleCompact: {
        fontSize: 12,
    },
    windowReset: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        flexShrink: 1,
        ...Typography.default(),
    },
    windowResetCompact: {
        fontSize: 11,
    },
    windowPercentWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        flexShrink: 0,
    },
    windowPercent: {
        fontSize: 13,
        minWidth: 34,
        textAlign: 'right',
        fontVariant: ['tabular-nums'],
        ...Typography.default('semiBold'),
    },
    windowPercentCompact: {
        fontSize: 12,
    },
    detailContent: {
        paddingHorizontal: 14,
        paddingBottom: 14,
    },
    detailCard: {
        backgroundColor: theme.colors.surfaceHigh,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 12,
        padding: 14,
        gap: 12,
    },
    detailCardTop: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    detailSubcaption: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        flexShrink: 1,
        ...Typography.default(),
    },
    detailWindowsList: {
        gap: 12,
    },
    emptyDetailText: {
        color: theme.colors.textSecondary,
        fontSize: 13,
        lineHeight: 18,
        ...Typography.default(),
    },
    staleNotice: {
        color: theme.colors.box.warning.text,
        fontSize: 12,
        ...Typography.default(),
    },
    codexDetailStack: {
        gap: 10,
    },
    accountChipsRow: {
        flexDirection: 'row',
        gap: 8,
    },
    accountChip: {
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        borderRadius: 999,
        paddingHorizontal: 12,
        paddingVertical: 6,
    },
    accountChipInner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    accountChipText: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        maxWidth: 140,
        ...Typography.default('semiBold'),
    },
    accountChipTextActive: {
        color: theme.colors.text,
    },
    accountChipPercent: {
        color: theme.colors.textSecondary,
        fontSize: 11,
        fontVariant: ['tabular-nums'],
        ...Typography.default('semiBold'),
    },
    codexAccountMeta: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    codexAccountNameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    codexAccountTitle: {
        color: theme.colors.text,
        fontSize: 14,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    planPill: {
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        borderRadius: 999,
        paddingHorizontal: 7,
        paddingVertical: 2,
    },
    planPillText: {
        color: theme.colors.textSecondary,
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    footerLinks: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
    },
    footerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingVertical: 11,
    },
    footerRowDivider: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
    },
    footerRowText: {
        color: theme.colors.text,
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
}));
