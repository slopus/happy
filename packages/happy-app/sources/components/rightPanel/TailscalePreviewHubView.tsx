import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type {
    TailscaleDirectDaemonSnapshot,
    TailscaleListeningPort,
    TailscaleLocalPreview,
} from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import { t } from '@/text';
import type { Machine } from '@/sync/storageTypes';
import { getMachineTailscaleSnapshot } from '@/sync/tailscaleDirect';
import { isMachineOnline } from '@/utils/machineUtils';

async function copyUrlToClipboard(url: string): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        return;
    }
    const Clipboard = await import('expo-clipboard');
    await Clipboard.setStringAsync(url);
}

async function openPreviewLink(url: string): Promise<void> {
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(url, '_blank', 'noopener,noreferrer');
        return;
    }
    const { openExternalUrl } = await import('@/utils/openExternalUrl');
    await openExternalUrl(url);
}

export const TailscalePreviewHubView = React.memo(function TailscalePreviewHubView({
    machine,
    onBack,
}: {
    machine: Machine;
    onBack: () => void;
}) {
    const { theme } = useUnistyles();
    const online = isMachineOnline(machine);
    const syncedSnapshot = React.useMemo(() => getMachineTailscaleSnapshot(machine), [machine]);
    const [localSnapshot, setLocalSnapshot] = React.useState<TailscaleDirectDaemonSnapshot | null>(null);
    const snapshot = localSnapshot && (!syncedSnapshot || localSnapshot.updatedAt >= syncedSnapshot.updatedAt)
        ? localSnapshot
        : syncedSnapshot;

    const [listeningPorts, setListeningPorts] = React.useState<TailscaleListeningPort[]>([]);
    const [busy, setBusy] = React.useState(false);

    const refreshPorts = React.useCallback(async () => {
        if (!online || snapshot?.status !== 'ready') return;
        try {
            const { machineTailscaleListLocalPreviews } = await import('@/sync/ops');
            const res = await machineTailscaleListLocalPreviews(machine.id);
            if (res.success) setListeningPorts(res.listeningPorts);
        } catch {
            // Keep view responsive even if discovery fails.
        }
    }, [machine.id, online, snapshot?.status]);

    React.useEffect(() => {
        void refreshPorts();
    }, [refreshPorts]);

    const enableDirect = async () => {
        if (!online || busy) return;
        setBusy(true);
        try {
            const { machineTailscaleConfigure } = await import('@/sync/ops');
            const res = await machineTailscaleConfigure(machine.id, { enabled: true });
            if (res.snapshot) setLocalSnapshot(res.snapshot);
            if (!res.success && res.error) Modal.alert(t('machine.tailscaleGroup'), res.error);
        } catch (error) {
            Modal.alert(t('common.error'), error instanceof Error ? error.message : t('common.error'));
        } finally {
            setBusy(false);
        }
    };

    const openPort = async (targetPort: number, label?: string) => {
        if (!online || busy) return;
        setBusy(true);
        try {
            const { machineTailscaleOpenLocalPreview } = await import('@/sync/ops');
            const res = await machineTailscaleOpenLocalPreview(machine.id, { targetPort, label });
            if (res.success) setLocalSnapshot(res.snapshot);
            else Modal.alert(t('machine.tailscaleLocalPreviewsGroup'), res.error);
        } catch (error) {
            Modal.alert(t('common.error'), error instanceof Error ? error.message : t('common.error'));
        } finally {
            setBusy(false);
        }
    };

    const promptOpenPort = async () => {
        const raw = await Modal.prompt(
            t('machine.tailscaleAddLocalPreview'),
            t('machine.tailscaleAddLocalPreviewPrompt'),
            { placeholder: '3000', cancelText: t('common.cancel'), confirmText: t('machine.tailscaleExposePort') },
        );
        if (raw === null) return;
        const port = Number.parseInt(raw.trim(), 10);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            Modal.alert(t('machine.tailscaleLocalPreviewsGroup'), t('machine.tailscaleInvalidPort'));
            return;
        }
        await openPort(port);
    };

    const closePreview = async (preview: TailscaleLocalPreview) => {
        if (!online || busy) return;
        setBusy(true);
        try {
            const { machineTailscaleCloseLocalPreview } = await import('@/sync/ops');
            const res = await machineTailscaleCloseLocalPreview(machine.id, { id: preview.id });
            if (res.success) setLocalSnapshot(res.snapshot);
            else Modal.alert(t('common.error'), res.error);
        } catch (error) {
            Modal.alert(t('common.error'), error instanceof Error ? error.message : t('common.error'));
        } finally {
            setBusy(false);
        }
    };

    const previews = snapshot?.localPreviews ?? [];
    const activePorts = new Set(previews.map((item) => item.targetPort));
    const candidates = listeningPorts.filter((item) => !activePorts.has(item.port));

    return (
        <View style={styles.root} testID="tailscale-preview-hub-view">
            <View style={[styles.header, { borderBottomColor: theme.colors.divider }]}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common.back')}
                    onPress={onBack}
                    style={({ pressed }) => [
                        styles.backButton,
                        { backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surfaceHigh },
                    ]}
                >
                    <Ionicons name="chevron-back" size={16} color={theme.colors.text} />
                </Pressable>
                <Text numberOfLines={1} style={[styles.headerTitle, { color: theme.colors.text }]}>
                    {t('machine.tailscaleLocalPreviewsGroup')}
                </Text>
                {busy ? <ActivityIndicator size="small" color={theme.colors.textSecondary} /> : null}
            </View>

            <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
                {snapshot?.status !== 'ready' ? (
                    <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}>
                        <Text style={[styles.cardTitle, { color: theme.colors.text }]}>
                            {t('machine.tailscaleGroup')}
                        </Text>
                        <Text style={[styles.cardSubtitle, { color: theme.colors.textSecondary }]}>
                            {snapshot?.errorMessage ?? t('machine.tailscaleLocalPreviewsEnableFirst')}
                        </Text>
                        {online ? (
                            <Pressable
                                accessibilityRole="button"
                                disabled={busy}
                                onPress={() => { void enableDirect(); }}
                                style={({ pressed }) => [
                                    styles.primaryButton,
                                    {
                                        backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.button.primary.background,
                                        opacity: busy ? 0.6 : 1,
                                    },
                                ]}
                            >
                                <Text style={[styles.primaryButtonText, { color: theme.colors.button.primary.tint }]}>
                                    {t('machine.tailscaleToggle')}
                                </Text>
                            </Pressable>
                        ) : null}
                    </View>
                ) : (
                    <>
                        {previews.length === 0 ? (
                            <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}>
                                <Text style={[styles.cardSubtitle, { color: theme.colors.textSecondary }]}>
                                    {t('machine.tailscaleLocalPreviewsEmpty')}
                                </Text>
                            </View>
                        ) : (
                            previews.map((preview) => (
                                <View
                                    key={preview.id}
                                    style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                                >
                                    <Text style={[styles.cardTitle, { color: theme.colors.text }]}>
                                        {preview.label ? `${preview.label} (:${preview.targetPort})` : `localhost:${preview.targetPort}`}
                                    </Text>
                                    <Text numberOfLines={1} selectable style={[Typography.mono(), styles.url, { color: theme.colors.textSecondary }]}>
                                        {preview.url}
                                    </Text>
                                    <View style={styles.actions}>
                                        <HubActionButton
                                            icon="open-outline"
                                            label={t('machine.tailscaleOpenPreview')}
                                            onPress={() => { void openPreviewLink(preview.url); }}
                                        />
                                        <HubActionButton
                                            icon="copy-outline"
                                            label={t('machine.tailscaleCopyUrl')}
                                            onPress={() => {
                                                void copyUrlToClipboard(preview.url).then(() => {
                                                    Modal.alert(t('common.success'), t('machine.tailscaleCopied'));
                                                });
                                            }}
                                        />
                                        <HubActionButton
                                            destructive
                                            disabled={busy}
                                            icon="stop-circle-outline"
                                            label={t('machine.tailscaleStopPreview')}
                                            onPress={() => { void closePreview(preview); }}
                                        />
                                    </View>
                                </View>
                            ))
                        )}

                        {candidates.length > 0 ? (
                            <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}>
                                <Text style={[styles.cardSubtitle, { color: theme.colors.textSecondary }]}>
                                    {t('machine.tailscaleDetectedPorts')}
                                </Text>
                                <View style={styles.actions}>
                                    {candidates.slice(0, 8).map((port) => (
                                        <HubActionButton
                                            key={port.port}
                                            disabled={!online || busy}
                                            icon="add-circle-outline"
                                            label={`:${port.port} · ${port.processName}`}
                                            onPress={() => { void openPort(port.port, port.processName); }}
                                        />
                                    ))}
                                </View>
                            </View>
                        ) : null}

                        <Pressable
                            accessibilityRole="button"
                            disabled={!online || busy}
                            onPress={() => { void promptOpenPort(); }}
                            style={({ pressed }) => [
                                styles.addButton,
                                {
                                    backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surface,
                                    borderColor: theme.colors.divider,
                                    opacity: !online || busy ? 0.55 : 1,
                                },
                            ]}
                        >
                            <Ionicons name="add-outline" size={16} color={theme.colors.textLink} />
                            <Text style={[styles.addButtonText, { color: theme.colors.textLink }]}>
                                {t('machine.tailscaleAddLocalPreview')}
                            </Text>
                        </Pressable>
                    </>
                )}
            </ScrollView>
        </View>
    );
});

function HubActionButton({
    icon,
    label,
    destructive = false,
    disabled = false,
    onPress,
}: {
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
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
            <Ionicons name={icon} size={13} color={color} />
            <Text style={[styles.chipLabel, { color }]}>{label}</Text>
        </Pressable>
    );
}

const styles = StyleSheet.create(() => ({
    root: {
        flex: 1,
        minHeight: 0,
        backgroundColor: 'transparent',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    backButton: {
        width: 28,
        height: 28,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerTitle: {
        flex: 1,
        fontSize: 15,
        fontWeight: '600',
    },
    body: {
        padding: 12,
        gap: 10,
    },
    card: {
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 12,
        gap: 8,
    },
    cardTitle: {
        fontSize: 14,
        fontWeight: '600',
    },
    cardSubtitle: {
        fontSize: 12,
        lineHeight: 17,
    },
    url: {
        fontSize: 11,
    },
    actions: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
    },
    chip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
    },
    chipLabel: {
        fontSize: 12,
        fontWeight: '500',
    },
    primaryButton: {
        alignSelf: 'flex-start',
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 8,
    },
    primaryButtonText: {
        fontSize: 13,
        fontWeight: '600',
    },
    addButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        paddingVertical: 10,
    },
    addButtonText: {
        fontSize: 13,
        fontWeight: '600',
    },
}));
