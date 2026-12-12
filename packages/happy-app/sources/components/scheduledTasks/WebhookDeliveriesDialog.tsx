import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { ScheduledTaskWebhookDelivery, ScheduledTaskWebhookDeliverySummary } from '@slopus/happy-wire';
import { DesktopDialogFrame } from '@/components/DesktopDialogFrame';
import { Typography } from '@/constants/Typography';
import { sync } from '@/sync/sync';
import { t } from '@/text';
import { getWebhookDeliveryStatusInfo, type ScheduledTaskStatusTone } from './scheduleFormat';

function resolveToneColor(theme: ReturnType<typeof useUnistyles>['theme'], tone: ScheduledTaskStatusTone): string {
    if (tone === 'success') return theme.colors.success ?? theme.colors.textLink;
    if (tone === 'running') return theme.colors.textLink;
    if (tone === 'error') return theme.colors.textDestructive;
    if (tone === 'warning') return theme.colors.warning ?? theme.colors.textSecondary;
    return theme.colors.textSecondary;
}

const deliveryTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'medium' });

export const WebhookDeliveriesDialog = React.memo(function WebhookDeliveriesDialog({
    taskId,
    taskTitle,
    onClose,
    onSelectRun,
}: {
    taskId: string;
    taskTitle: string;
    onClose: () => void;
    onSelectRun?: (runId: string) => void;
}) {
    const { theme } = useUnistyles();
    const [deliveries, setDeliveries] = React.useState<ScheduledTaskWebhookDeliverySummary[]>([]);
    const [detailsById, setDetailsById] = React.useState<Record<string, ScheduledTaskWebhookDelivery>>({});
    const [detailErrors, setDetailErrors] = React.useState<Record<string, boolean>>({});
    const [loadingDetailId, setLoadingDetailId] = React.useState<string | null>(null);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState<string | null>(null);
    const [expandedId, setExpandedId] = React.useState<string | null>(null);

    const load = React.useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const list = await sync.scheduledTasks.listWebhookDeliveries(taskId);
            setDeliveries(list);
        } catch {
            setError(t('scheduledTasks.operationError'));
        } finally {
            setLoading(false);
        }
    }, [taskId]);

    React.useEffect(() => {
        setDetailsById({});
        setDetailErrors({});
        setExpandedId(null);
        void load();
    }, [load]);

    const fetchDeliveryDetail = React.useCallback((deliveryId: string) => {
        if (typeof sync.scheduledTasks.getWebhookDelivery !== 'function') return;
        setLoadingDetailId(deliveryId);
        setDetailErrors(current => ({ ...current, [deliveryId]: false }));
        void sync.scheduledTasks.getWebhookDelivery(taskId, deliveryId)
            .then(full => {
                setDetailsById(current => ({ ...current, [deliveryId]: full }));
            })
            .catch(() => {
                setDetailErrors(current => ({ ...current, [deliveryId]: true }));
            })
            .finally(() => {
                setLoadingDetailId(current => (current === deliveryId ? null : current));
            });
    }, [taskId]);

    const toggleExpand = React.useCallback((delivery: ScheduledTaskWebhookDeliverySummary) => {
        if (expandedId === delivery.id) {
            setExpandedId(null);
            return;
        }
        setExpandedId(delivery.id);
        if (detailsById[delivery.id]) return;
        fetchDeliveryDetail(delivery.id);
    }, [expandedId, detailsById, fetchDeliveryDetail]);

    return (
        <DesktopDialogFrame
            visible
            title={`${t('scheduledTasks.webhookDeliveries')} · ${taskTitle}`}
            onClose={onClose}
            maxWidth={680}
            testID="scheduled-webhook-deliveries-dialog"
        >
            <View style={styles.toolbar}>
                <Text style={styles.subtitle}>{t('scheduledTasks.webhookTitle')}</Text>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('scheduledTasks.refresh')}
                    disabled={loading}
                    onPress={() => void load()}
                    testID="scheduled-webhook-deliveries-refresh"
                    style={({ pressed }) => [styles.refreshButton, pressed && styles.pressed, loading && styles.disabled]}
                >
                    <Ionicons name="refresh-outline" size={16} color={theme.colors.text} />
                    <Text style={styles.refreshLabel}>{t('scheduledTasks.refresh')}</Text>
                </Pressable>
            </View>
            <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
                {loading && deliveries.length === 0 ? (
                    <ActivityIndicator style={styles.loading} color={theme.colors.textSecondary} />
                ) : error ? (
                    <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
                ) : deliveries.length === 0 ? (
                    <Text style={styles.empty}>{t('scheduledTasks.webhookNoDeliveries')}</Text>
                ) : (
                    deliveries.map(delivery => {
                        const info = getWebhookDeliveryStatusInfo(delivery.outcome);
                        const toneColor = resolveToneColor(theme, info.tone);
                        const expanded = expandedId === delivery.id;
                        const detail = detailsById[delivery.id];
                        const bodyDisplay = detail?.body ?? delivery.body ?? delivery.bodyPreview ?? '';
                        const queryDisplay = detail?.query ?? delivery.query ?? '';
                        const headersDisplay = detail?.headers ?? delivery.headers ?? {};
                        return (
                            <View key={delivery.id} style={styles.row} testID={`scheduled-webhook-delivery-${delivery.id}`}>
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityState={{ expanded }}
                                    onPress={() => toggleExpand(delivery)}
                                    style={({ pressed }) => [styles.rowHeader, pressed && styles.pressed]}
                                >
                                    <View style={styles.rowHeaderMain}>
                                        <View style={styles.rowMetaTop}>
                                            <View style={[styles.badge, { borderColor: toneColor }]}>
                                                <Text style={[styles.badgeText, { color: toneColor }]}>{t(info.labelKey)}</Text>
                                            </View>
                                            <Text style={styles.method}>{delivery.method}</Text>
                                            <Text style={styles.meta}>{deliveryTimeFormat.format(delivery.receivedAt)}</Text>
                                        </View>
                                        {delivery.error ? (
                                            <Text style={info.tone === 'error' ? styles.errorText : styles.meta}>{delivery.error}</Text>
                                        ) : null}
                                    </View>
                                    <Ionicons
                                        name={expanded ? 'chevron-up' : 'chevron-down'}
                                        size={16}
                                        color={theme.colors.textSecondary}
                                    />
                                </Pressable>
                                {expanded && (
                                    <View style={styles.details}>
                                        <Text style={styles.detailHeading}>{t('scheduledTasks.webhookDeliveryPayload')}</Text>
                                        {loadingDetailId === delivery.id ? (
                                            <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                        ) : detailErrors[delivery.id] ? (
                                            <Pressable
                                                accessibilityRole="button"
                                                onPress={() => fetchDeliveryDetail(delivery.id)}
                                                style={({ pressed }) => [styles.refreshButton, pressed && styles.pressed]}
                                                testID={`scheduled-webhook-delivery-retry-${delivery.id}`}
                                            >
                                                <Ionicons name="refresh-outline" size={14} color={theme.colors.textDestructive} />
                                                <Text style={styles.errorText}>{`${t('scheduledTasks.operationError')} · ${t('scheduledTasks.refresh')}`}</Text>
                                            </Pressable>
                                        ) : null}
                                        <Text selectable style={styles.codeText}>
                                            {`${delivery.method} /v1/hooks/${delivery.taskId}${queryDisplay ? `?${queryDisplay}` : ''}${delivery.contentType ? `\nContent-Type: ${delivery.contentType}` : ''}`}
                                        </Text>
                                        {Object.keys(headersDisplay).length > 0 ? (
                                            <Text selectable style={styles.codeText}>
                                                {Object.entries(headersDisplay).map(([k, v]) => `${k}: ${v}`).join('\n')}
                                            </Text>
                                        ) : null}
                                        {bodyDisplay ? (
                                            <Text selectable style={styles.codeText}>{bodyDisplay}</Text>
                                        ) : null}
                                        {delivery.runId && onSelectRun ? (
                                            <Pressable
                                                accessibilityRole="button"
                                                onPress={() => {
                                                    onSelectRun(delivery.runId!);
                                                    onClose();
                                                }}
                                                style={({ pressed }) => [styles.runLinkButton, pressed && styles.pressed]}
                                            >
                                                <Ionicons name="time-outline" size={15} color={theme.colors.textLink} />
                                                <Text style={styles.runLinkText}>{`${t('scheduledTasks.audit.runId')} · ${delivery.runId.slice(0, 8)}`}</Text>
                                            </Pressable>
                                        ) : null}
                                    </View>
                                )}
                            </View>
                        );
                    })
                )}
            </ScrollView>
        </DesktopDialogFrame>
    );
});

const styles = StyleSheet.create(theme => ({
    toolbar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    subtitle: {
        color: theme.colors.textSecondary,
        fontSize: 13,
    },
    refreshButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    refreshLabel: {
        color: theme.colors.text,
        fontSize: 13,
    },
    scroll: {
        maxHeight: 460,
    },
    content: {
        padding: 16,
        gap: 10,
    },
    loading: {
        padding: 24,
    },
    error: {
        color: theme.colors.textDestructive,
        fontSize: 14,
        padding: 8,
    },
    empty: {
        color: theme.colors.textSecondary,
        fontSize: 14,
        textAlign: 'center',
        paddingVertical: 28,
    },
    row: {
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        overflow: 'hidden',
    },
    rowHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        padding: 12,
    },
    rowHeaderMain: {
        flex: 1,
        minWidth: 0,
        gap: 4,
    },
    rowMetaTop: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
    },
    badge: {
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 6,
        borderWidth: 1,
    },
    badgeText: {
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    method: {
        color: theme.colors.text,
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    meta: {
        color: theme.colors.textSecondary,
        fontSize: 12,
    },
    errorText: {
        color: theme.colors.textDestructive,
        fontSize: 12,
    },
    details: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        padding: 12,
        gap: 8,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
    },
    detailHeading: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    codeText: {
        color: theme.colors.text,
        fontSize: 12,
        lineHeight: 18,
        padding: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.input.background,
        ...Typography.mono(),
    },
    runLinkButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        alignSelf: 'flex-start',
        paddingVertical: 4,
        paddingHorizontal: 8,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    runLinkText: {
        color: theme.colors.textLink,
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    pressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    disabled: {
        opacity: 0.5,
    },
}));
