import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type {
    TailscaleDirectDaemonSnapshot,
    TailscaleListeningPort,
    TailscaleLocalPreview,
} from '@slopus/happy-wire';
import { Item } from '@/components/Item';
import { ItemGroup } from '@/components/ItemGroup';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import { t } from '@/text';
import type { Machine } from '@/sync/storageTypes';
import {
    machineTailscaleCloseLocalPreview,
    machineTailscaleConfigure,
    machineTailscaleListLocalPreviews,
    machineTailscaleOpenLocalPreview,
    machineTailscaleStatus,
} from '@/sync/ops';
import {
    getMachineTailscaleReachability,
    getMachineTailscaleSnapshot,
    getTailscaleDevicePreference,
    probeMachineTailscaleDirect,
    setTailscaleDevicePreference,
    subscribeTailscaleReachability,
} from '@/sync/tailscaleDirect';
import { isMachineOnline } from '@/utils/machineUtils';
import { openExternalUrl } from '@/utils/openExternalUrl';

const TAILSCALE_DNS_ADMIN_URL = 'https://login.tailscale.com/admin/dns';

function resolveStatusLabel(snapshot: TailscaleDirectDaemonSnapshot | null): string {
    if (!snapshot) return t('machine.tailscaleStatusDisabled');
    switch (snapshot.status) {
        case 'ready':
            return t('machine.tailscaleStatusReady');
        case 'needs-https':
            return t('machine.tailscaleStatusNeedsHttps');
        case 'unavailable':
            return t('machine.tailscaleStatusUnavailable');
        case 'error':
            return t('machine.tailscaleStatusError');
        case 'starting':
            return t('common.loading');
        default:
            return t('machine.tailscaleStatusDisabled');
    }
}

export const MachineTailscaleSection = React.memo(function MachineTailscaleSection({
    machine,
}: {
    machine: Machine;
}) {
    const { theme } = useUnistyles();
    const online = isMachineOnline(machine);
    const daemonSupported = machine.metadata?.tailscaleDirect === 1 || !!machine.daemonState?.tailscaleDirect;
    const syncedSnapshot = React.useMemo(() => getMachineTailscaleSnapshot(machine), [machine]);
    const [localSnapshot, setLocalSnapshot] = React.useState<TailscaleDirectDaemonSnapshot | null>(null);
    const snapshot = localSnapshot && (!syncedSnapshot || localSnapshot.updatedAt >= syncedSnapshot.updatedAt)
        ? localSnapshot
        : syncedSnapshot;

    const [deviceEnabled, setDeviceEnabled] = React.useState(() => getTailscaleDevicePreference());
    const [busyAction, setBusyAction] = React.useState<string | null>(null);
    const [listeningPorts, setListeningPorts] = React.useState<TailscaleListeningPort[]>([]);
    const [loadingPorts, setLoadingPorts] = React.useState(false);

    const reachability = React.useSyncExternalStore(
        subscribeTailscaleReachability,
        () => getMachineTailscaleReachability(machine.id),
        () => getMachineTailscaleReachability(machine.id),
    );

    const loadPreviewsAndPorts = React.useCallback(async () => {
        if (!online || !daemonSupported) return;
        setLoadingPorts(true);
        try {
            const response = await machineTailscaleListLocalPreviews(machine.id);
            if (response.success) {
                setListeningPorts(response.listeningPorts);
            }
        } catch {
            // Best-effort discovery via control RPC; keep UI usable.
        } finally {
            setLoadingPorts(false);
        }
    }, [daemonSupported, machine.id, online]);

    React.useEffect(() => {
        if (online && snapshot?.status === 'ready') {
            void loadPreviewsAndPorts();
        } else {
            setListeningPorts([]);
        }
    }, [loadPreviewsAndPorts, online, snapshot?.status]);

    const handleRefreshStatus = React.useCallback(async () => {
        if (!online || busyAction) return;
        setBusyAction('refresh');
        try {
            const res = await machineTailscaleStatus(machine.id, { refresh: true });
            if (res.snapshot) setLocalSnapshot(res.snapshot);
            if (res.snapshot?.status === 'ready') {
                await loadPreviewsAndPorts();
            }
        } catch (error) {
            Modal.alert(t('common.error'), error instanceof Error ? error.message : t('common.error'));
        } finally {
            setBusyAction(null);
        }
    }, [busyAction, loadPreviewsAndPorts, machine.id, online]);

    const handleToggleDaemon = React.useCallback(async (nextEnabled: boolean) => {
        if (!online || busyAction) return;
        setBusyAction('toggle');
        try {
            const res = await machineTailscaleConfigure(machine.id, { enabled: nextEnabled });
            if (res.snapshot) setLocalSnapshot(res.snapshot);
            if (!res.success && res.error) {
                Modal.alert(t('machine.tailscaleGroup'), res.error);
            }
        } catch (error) {
            Modal.alert(t('common.error'), error instanceof Error ? error.message : t('common.error'));
        } finally {
            setBusyAction(null);
        }
    }, [busyAction, machine.id, online]);

    const handleToggleDevicePref = React.useCallback((next: boolean) => {
        setTailscaleDevicePreference(next);
        setDeviceEnabled(next);
    }, []);

    const handleTestConnection = React.useCallback(async () => {
        if (!snapshot?.gatewayOrigin) return;
        await probeMachineTailscaleDirect(machine.id, snapshot.gatewayOrigin, { force: true });
    }, [machine.id, snapshot?.gatewayOrigin]);

    const openPortPreview = React.useCallback(async (targetPort: number, label?: string) => {
        if (!online || busyAction) return;
        setBusyAction(`open:${targetPort}`);
        try {
            const res = await machineTailscaleOpenLocalPreview(machine.id, { targetPort, label });
            if (res.success) {
                setLocalSnapshot(res.snapshot);
            } else {
                Modal.alert(t('machine.tailscaleLocalPreviewsGroup'), res.error);
            }
        } catch (error) {
            Modal.alert(t('common.error'), error instanceof Error ? error.message : t('common.error'));
        } finally {
            setBusyAction(null);
        }
    }, [busyAction, machine.id, online]);

    const handlePromptOpenPort = React.useCallback(async () => {
        const raw = await Modal.prompt(
            t('machine.tailscaleAddLocalPreview'),
            t('machine.tailscaleAddLocalPreviewPrompt'),
            {
                placeholder: '3000',
                cancelText: t('common.cancel'),
                confirmText: t('machine.tailscaleExposePort'),
            },
        );
        if (raw === null) return;
        const port = Number.parseInt(raw.trim(), 10);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            Modal.alert(t('machine.tailscaleLocalPreviewsGroup'), t('machine.tailscaleInvalidPort'));
            return;
        }
        await openPortPreview(port);
    }, [openPortPreview]);

    const handleClosePreview = React.useCallback(async (preview: TailscaleLocalPreview) => {
        if (!online || busyAction) return;
        setBusyAction(`close:${preview.id}`);
        try {
            const res = await machineTailscaleCloseLocalPreview(machine.id, { id: preview.id });
            if (res.success) {
                setLocalSnapshot(res.snapshot);
            } else {
                Modal.alert(t('common.error'), res.error);
            }
        } catch (error) {
            Modal.alert(t('common.error'), error instanceof Error ? error.message : t('common.error'));
        } finally {
            setBusyAction(null);
        }
    }, [busyAction, machine.id, online]);

    const handleCopyPreviewUrl = React.useCallback(async (url: string) => {
        await Clipboard.setStringAsync(url);
        Modal.alert(t('common.success'), t('machine.tailscaleCopied'));
    }, []);

    if (!daemonSupported) {
        return (
            <ItemGroup title={t('machine.tailscaleGroup')} footer={t('machine.tailscaleFooter')}>
                <Item
                    title={t('machine.status')}
                    subtitle={t('machine.tailscaleStatusUnsupported')}
                    showChevron={false}
                />
            </ItemGroup>
        );
    }

    const statusColor =
        snapshot?.status === 'ready'
            ? theme.colors.status.connected
            : snapshot?.status === 'error' || snapshot?.status === 'needs-https'
                ? theme.colors.status.error
                : theme.colors.status.disconnected;

    const previews = snapshot?.localPreviews ?? [];
    const activeTargetPorts = new Set(previews.map((item) => item.targetPort));
    const candidatePorts = listeningPorts.filter((item) => !activeTargetPorts.has(item.port));

    const reachabilitySubtitle =
        reachability.state === 'probing'
            ? t('machine.tailscaleTesting')
            : reachability.state === 'direct' && reachability.gatewayOrigin === snapshot?.gatewayOrigin
                ? t('machine.tailscaleReachable', { ms: reachability.rttMs ?? 1 })
                : reachability.state === 'fallback' && reachability.gatewayOrigin === snapshot?.gatewayOrigin
                    ? t('machine.tailscaleUnreachable')
                    : t('machine.tailscaleRelayMode');

    return (
        <>
            <ItemGroup title={t('machine.tailscaleGroup')} footer={t('machine.tailscaleFooter')}>
                <Item
                    title={t('machine.tailscaleToggle')}
                    subtitle={snapshot?.gatewayOrigin ?? snapshot?.dnsName ?? resolveStatusLabel(snapshot)}
                    subtitleStyle={snapshot?.gatewayOrigin || snapshot?.dnsName ? Typography.mono() : undefined}
                    showChevron={false}
                    rightElement={
                        busyAction === 'toggle' ? (
                            <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        ) : (
                            <Switch
                                value={Boolean(snapshot?.enabled)}
                                disabled={!online || busyAction !== null}
                                onValueChange={(value) => { void handleToggleDaemon(value); }}
                            />
                        )
                    }
                />

                <Item
                    title={t('machine.status')}
                    subtitle={
                        snapshot?.errorMessage
                            ? snapshot.errorMessage
                            : snapshot?.peerLinkHint
                                ? t('machine.tailscalePeerHint', {
                                    direct: snapshot.peerLinkHint.directPeers,
                                    relay: snapshot.peerLinkHint.relayPeers,
                                })
                                : undefined
                    }
                    subtitleLines={0}
                    showChevron={false}
                    rightElement={
                        <Text style={[styles.statusBadge, { color: statusColor }]}>
                            {resolveStatusLabel(snapshot)}
                        </Text>
                    }
                />

                {snapshot?.status === 'needs-https' ? (
                    <Item
                        title={t('machine.tailscaleOpenDnsAdmin')}
                        subtitle={TAILSCALE_DNS_ADMIN_URL}
                        subtitleStyle={Typography.mono()}
                        onPress={() => { void openExternalUrl(TAILSCALE_DNS_ADMIN_URL); }}
                        rightElement={<Ionicons name="open-outline" size={18} color={theme.colors.textLink} />}
                    />
                ) : null}

                {Platform.OS === 'web' && snapshot?.status === 'ready' && snapshot.gatewayOrigin ? (
                    <>
                        <Item
                            title={t('machine.tailscaleDeviceToggle')}
                            subtitle={t('machine.tailscaleDeviceToggleSubtitle')}
                            showChevron={false}
                            rightElement={
                                <Switch
                                    value={deviceEnabled}
                                    onValueChange={handleToggleDevicePref}
                                />
                            }
                        />
                        <Item
                            title={t('machine.tailscaleTestConnection')}
                            subtitle={reachabilitySubtitle}
                            onPress={reachability.state === 'probing' ? undefined : () => { void handleTestConnection(); }}
                            rightElement={
                                reachability.state === 'probing' ? (
                                    <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                ) : (
                                    <Ionicons
                                        name={reachability.state === 'direct' ? 'checkmark-circle-outline' : 'pulse-outline'}
                                        size={20}
                                        color={reachability.state === 'direct' ? theme.colors.status.connected : theme.colors.textLink}
                                    />
                                )
                            }
                        />
                    </>
                ) : null}

                <Item
                    title={t('machine.tailscaleRefreshStatus')}
                    onPress={!online || busyAction !== null ? undefined : () => { void handleRefreshStatus(); }}
                    disabled={!online || busyAction !== null}
                    showChevron={false}
                    rightElement={
                        busyAction === 'refresh' ? (
                            <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        ) : (
                            <Ionicons name="refresh-outline" size={18} color={theme.colors.textSecondary} />
                        )
                    }
                />
            </ItemGroup>

            <ItemGroup title={t('machine.tailscaleLocalPreviewsGroup')} footer={t('machine.tailscaleLocalPreviewsFooter')}>
                {snapshot?.status !== 'ready' ? (
                    <Item
                        title={t('machine.tailscaleLocalPreviewsEmpty')}
                        subtitle={t('machine.tailscaleLocalPreviewsEnableFirst')}
                        showChevron={false}
                    />
                ) : (
                    <>
                        {previews.length === 0 ? (
                            <Item
                                title={t('machine.tailscaleLocalPreviewsEmpty')}
                                showChevron={false}
                            />
                        ) : (
                            previews.map((preview) => (
                                <View
                                    key={preview.id}
                                    style={[
                                        styles.previewRow,
                                        { borderBottomColor: theme.colors.divider },
                                    ]}
                                >
                                    <View style={styles.previewMeta}>
                                        <Text style={[styles.previewTitle, { color: theme.colors.text }]}>
                                            {preview.label ? `${preview.label} (:${preview.targetPort})` : `localhost:${preview.targetPort}`}
                                        </Text>
                                        <Text
                                            selectable
                                            numberOfLines={1}
                                            style={[Typography.mono(), styles.previewUrl, { color: theme.colors.textSecondary }]}
                                        >
                                            {preview.url}
                                        </Text>
                                    </View>
                                    <View style={styles.actionRow}>
                                        <ActionChip
                                            label={t('machine.tailscaleOpenPreview')}
                                            icon="open-outline"
                                            onPress={() => { void openExternalUrl(preview.url); }}
                                        />
                                        <ActionChip
                                            label={t('machine.tailscaleCopyUrl')}
                                            icon="copy-outline"
                                            onPress={() => { void handleCopyPreviewUrl(preview.url); }}
                                        />
                                        <ActionChip
                                            label={t('machine.tailscaleStopPreview')}
                                            icon="stop-circle-outline"
                                            destructive
                                            disabled={busyAction !== null}
                                            onPress={() => { void handleClosePreview(preview); }}
                                        />
                                    </View>
                                </View>
                            ))
                        )}

                        {candidatePorts.length > 0 ? (
                            <View style={[styles.detectedSection, { borderBottomColor: theme.colors.divider }]}>
                                <View style={styles.detectedHeader}>
                                    <Text style={[styles.detectedTitle, { color: theme.colors.textSecondary }]}>
                                        {t('machine.tailscaleDetectedPorts')}
                                    </Text>
                                    {loadingPorts ? <ActivityIndicator size="small" color={theme.colors.textSecondary} /> : null}
                                </View>
                                <View style={styles.detectedList}>
                                    {candidatePorts.slice(0, 8).map((candidate) => (
                                        <ActionChip
                                            key={candidate.port}
                                            label={`:${candidate.port} · ${candidate.processName}`}
                                            icon="add-circle-outline"
                                            disabled={!online || busyAction !== null}
                                            onPress={() => { void openPortPreview(candidate.port, candidate.processName); }}
                                        />
                                    ))}
                                </View>
                            </View>
                        ) : null}

                        <Item
                            title={t('machine.tailscaleAddLocalPreview')}
                            onPress={!online || busyAction !== null ? undefined : () => { void handlePromptOpenPort(); }}
                            disabled={!online || busyAction !== null}
                            rightElement={<Ionicons name="add-outline" size={20} color={theme.colors.textLink} />}
                        />
                    </>
                )}
            </ItemGroup>
        </>
    );
});

function ActionChip({
    label,
    icon,
    destructive = false,
    disabled = false,
    onPress,
}: {
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    destructive?: boolean;
    disabled?: boolean;
    onPress: () => void;
}) {
    const { theme } = useUnistyles();
    const color = destructive ? theme.colors.textDestructive : theme.colors.text;
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => [
                styles.chip,
                {
                    backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surfaceHigh,
                    borderColor: theme.colors.divider,
                    opacity: disabled ? 0.55 : 1,
                },
            ]}
        >
            <Ionicons name={icon} size={14} color={color} />
            <Text style={[styles.chipText, { color }]}>{label}</Text>
        </Pressable>
    );
}

const styles = StyleSheet.create(() => ({
    statusBadge: {
        fontSize: 14,
        fontWeight: '600',
    },
    previewRow: {
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
        gap: 8,
    },
    previewMeta: {
        gap: 2,
    },
    previewTitle: {
        fontSize: 15,
        fontWeight: '600',
    },
    previewUrl: {
        fontSize: 12,
    },
    actionRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    detectedSection: {
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
        gap: 8,
    },
    detectedHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    detectedTitle: {
        fontSize: 12,
        fontWeight: '500',
    },
    detectedList: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    chip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
    },
    chipText: {
        fontSize: 12,
        fontWeight: '500',
    },
}));
