import * as React from 'react';
import { Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { useAuth } from '@/auth/AuthContext';
import { Item } from '@/components/Item';
import { ItemGroup } from '@/components/ItemGroup';
import { ItemList } from '@/components/ItemList';
import { layout } from '@/components/layout';
import { MascotSwitcher } from '@/components/MascotSwitcher';
import { useSettingsRouter } from '@/components/DesktopSettingsNavigation';
import { Typography } from '@/constants/Typography';
import { useHappyAction } from '@/hooks/useHappyAction';
import { useMultiClick } from '@/hooks/useMultiClick';
import { Modal } from '@/modal';
import { disconnectGitHub, getGitHubOAuthParams } from '@/sync/apiGithub';
import { disconnectService } from '@/sync/apiServices';
import { loadAppConfig } from '@/sync/appConfig';
import { useAllMachines, useLocalSettingMutable, useProfile } from '@/sync/storage';
import { sync } from '@/sync/sync';
import { t } from '@/text';
import { trackWhatsNewClicked } from '@/track';
import { isMachineOnline } from '@/utils/machineUtils';
import { openExternalUrl } from '@/utils/openExternalUrl';
import { isZhLocale } from './desktopSettingsNav.web';

type BuildConfig = {
    repositoryUrl?: unknown;
    repositoryIssuesUrl?: unknown;
    buildCommitSha?: unknown;
    buildCommitTimestamp?: unknown;
};

function getBuildConfig(): BuildConfig {
    const appConfig = loadAppConfig();
    return appConfig && typeof appConfig === 'object' ? (appConfig as BuildConfig) : {};
}

function getGitHubRepoDetail(value: string): string {
    const normalized = value.replace(/\.git$/, '');
    const match = normalized.match(/github\.com\/([^/]+\/[^/#?]+)/i);
    return match ? match[1] : normalized;
}

function formatUtcTimestamp(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return value;
    }

    return date
        .toISOString()
        .replace(/\.\d{3}Z$/, 'Z')
        .replace(/:\d{2}Z$/, 'Z')
        .replace('T', ' ')
        .replace('Z', ' UTC');
}

function formatBuildSubtitle(buildConfig: BuildConfig): string | undefined {
    const commitTimestamp = typeof buildConfig.buildCommitTimestamp === 'string'
        ? formatUtcTimestamp(buildConfig.buildCommitTimestamp)
        : undefined;
    const commitSha = typeof buildConfig.buildCommitSha === 'string'
        ? buildConfig.buildCommitSha.slice(0, 7)
        : undefined;

    if (!commitTimestamp && !commitSha) {
        return undefined;
    }

    return [
        commitTimestamp ? `Commit ${commitTimestamp}` : 'Commit',
        commitSha,
    ].filter(Boolean).join(' / ');
}

export const DesktopSettingsConnectionsPane = React.memo(function DesktopSettingsConnectionsPane() {
    const { theme } = useUnistyles();
    const router = useSettingsRouter();
    const auth = useAuth();
    const profile = useProfile();

    const isGitHubConnected = !!profile.github;
    const isAnthropicConnected = profile.connectedServices?.includes('anthropic') || false;

    const [connectingGitHub, connectGitHub] = useHappyAction(async () => {
        const params = await getGitHubOAuthParams(auth.credentials!);
        await openExternalUrl(params.url);
    });

    const [disconnectingGitHub, handleDisconnectGitHub] = useHappyAction(async () => {
        const confirmed = await Modal.confirm(
            t('modals.disconnectGithub'),
            t('modals.disconnectGithubConfirm'),
            { confirmText: t('modals.disconnect'), destructive: true },
        );
        if (confirmed) {
            await disconnectGitHub(auth.credentials!);
        }
    });

    const [connectingAnthropic, connectAnthropic] = useHappyAction(async () => {
        router.push('/settings/connect/claude' as any);
    });

    const [disconnectingAnthropic, handleDisconnectAnthropic] = useHappyAction(async () => {
        const confirmed = await Modal.confirm(
            t('modals.disconnectService', { service: 'Claude' }),
            t('modals.disconnectServiceConfirm', { service: 'Claude' }),
            { confirmText: t('modals.disconnect'), destructive: true },
        );
        if (confirmed) {
            await disconnectService(auth.credentials!, 'anthropic');
            await sync.refreshProfile();
        }
    });

    return (
        <ItemList style={{ paddingTop: 0 }}>
            <ItemGroup title={t('settings.connectedAccounts')}>
                <Item
                    testID="desktop-settings-connect-claude"
                    title="Claude Code"
                    subtitle={isAnthropicConnected
                        ? t('settingsAccount.statusActive')
                        : t('settings.connectAccount')}
                    icon={
                        <Image
                            source={require('@/assets/images/icon-claude.png')}
                            style={{ width: 29, height: 29 }}
                            contentFit="contain"
                        />
                    }
                    onPress={isAnthropicConnected ? handleDisconnectAnthropic : connectAnthropic}
                    loading={connectingAnthropic || disconnectingAnthropic}
                    showChevron={false}
                />
                <Item
                    testID="desktop-settings-connect-github"
                    title={t('settings.github')}
                    subtitle={isGitHubConnected
                        ? t('settings.githubConnected', { login: profile.github?.login! })
                        : t('settings.connectGithubAccount')}
                    icon={
                        <Ionicons
                            name="logo-github"
                            size={29}
                            color={isGitHubConnected ? theme.colors.status.connected : theme.colors.textSecondary}
                        />
                    }
                    onPress={isGitHubConnected ? handleDisconnectGitHub : connectGitHub}
                    loading={connectingGitHub || disconnectingGitHub}
                    showChevron={false}
                />
            </ItemGroup>
        </ItemList>
    );
});

export const DesktopSettingsMachinesPane = React.memo(function DesktopSettingsMachinesPane() {
    const { theme } = useUnistyles();
    const router = useSettingsRouter();
    const isZh = isZhLocale();
    const [showOfflineMachines, setShowOfflineMachines] = React.useState(false);
    const allMachinesWithOffline = useAllMachines({ includeOffline: true });
    const offlineMachineCount = React.useMemo(
        () => allMachinesWithOffline.filter((machine) => !isMachineOnline(machine)).length,
        [allMachinesWithOffline],
    );
    const visibleMachines = React.useMemo(
        () => (showOfflineMachines
            ? allMachinesWithOffline
            : allMachinesWithOffline.filter(isMachineOnline)),
        [allMachinesWithOffline, showOfflineMachines],
    );

    return (
        <ItemList style={{ paddingTop: 0 }}>
            <ItemGroup title={t('settings.machines')}>
                {allMachinesWithOffline.length === 0 ? (
                    <View style={styles.emptyCard} testID="desktop-settings-machines-empty">
                        <Ionicons name="laptop-outline" size={28} color={theme.colors.textSecondary} />
                        <Text style={styles.emptyTitle}>
                            {isZh ? '暂无已连接设备' : 'No connected machines yet'}
                        </Text>
                        <Text style={styles.emptySubtitle}>
                            {isZh
                                ? '在电脑终端运行 paws daemon start 后，设备会自动显示在这里。'
                                : 'Run paws daemon start on a machine and it will appear here automatically.'}
                        </Text>
                    </View>
                ) : (
                    <>
                        {visibleMachines.map((machine) => {
                            const isOnline = isMachineOnline(machine);
                            const host = machine.metadata?.host || t('common.unknown');
                            const displayName = machine.metadata?.displayName;
                            const platform = machine.metadata?.platform || '';
                            const title = displayName || host;

                            let subtitle = '';
                            if (displayName && displayName !== host) {
                                subtitle = host;
                            }
                            if (platform) {
                                subtitle = subtitle ? `${subtitle} • ${platform}` : platform;
                            }
                            subtitle = subtitle
                                ? `${subtitle} • ${isOnline ? t('status.online') : t('status.offline')}`
                                : (isOnline ? t('status.online') : t('status.offline'));

                            return (
                                <Item
                                    key={machine.id}
                                    testID={`desktop-settings-machine-${machine.id}`}
                                    title={title}
                                    subtitle={subtitle}
                                    icon={
                                        <Ionicons
                                            name="desktop-outline"
                                            size={29}
                                            color={isOnline ? theme.colors.status.connected : theme.colors.status.disconnected}
                                        />
                                    }
                                    onPress={() => router.push(`/machine/${machine.id}` as any)}
                                />
                            );
                        })}
                        {visibleMachines.length === 0 && offlineMachineCount > 0 ? (
                            <View style={styles.emptyCard}>
                                <Text style={styles.emptySubtitle}>
                                    {isZh ? '当前没有在线设备。展开下方离线设备可查看历史机器。' : 'No machines are currently online. Show offline machines below to inspect them.'}
                                </Text>
                            </View>
                        ) : null}
                        {offlineMachineCount > 0 ? (
                            <Item
                                testID="desktop-settings-toggle-offline-machines"
                                title={showOfflineMachines
                                    ? t('settings.hideOfflineMachines')
                                    : t('settings.showOfflineMachines', { count: offlineMachineCount })}
                                onPress={() => setShowOfflineMachines((value) => !value)}
                                showChevron={false}
                                titleStyle={{
                                    textAlign: 'center',
                                    color: theme.colors.textLink,
                                }}
                            />
                        ) : null}
                    </>
                )}
            </ItemGroup>
        </ItemList>
    );
});

export const DesktopSettingsAboutPane = React.memo(function DesktopSettingsAboutPane() {
    const { theme } = useUnistyles();
    const router = useSettingsRouter();
    const buildConfig = React.useMemo(() => getBuildConfig(), []);
    const [devModeEnabled, setDevModeEnabled] = useLocalSettingMutable('devModeEnabled');

    const appVersion = Application.nativeApplicationVersion
        || Constants.expoConfig?.version
        || t('common.unknown');
    const runtimeVersion = Updates.runtimeVersion
        || (typeof Constants.expoConfig?.runtimeVersion === 'string'
            ? Constants.expoConfig.runtimeVersion
            : undefined);
    const versionDetail = [
        appVersion,
        runtimeVersion ? `runtime ${runtimeVersion}` : undefined,
    ].filter(Boolean).join(' / ');
    const versionSubtitle = formatBuildSubtitle(buildConfig);

    const repositoryUrl = typeof buildConfig.repositoryUrl === 'string'
        ? buildConfig.repositoryUrl
        : 'https://github.com/wangjs-jacky/happy';
    const repositoryIssuesUrl = typeof buildConfig.repositoryIssuesUrl === 'string'
        ? buildConfig.repositoryIssuesUrl
        : `${repositoryUrl.replace(/\/$/, '')}/issues`;
    const termsUrl = `${repositoryUrl.replace(/\/$/, '').replace(/\.git$/, '')}/blob/main/packages/happy-app/TERMS.md`;
    const repositoryDetail = getGitHubRepoDetail(repositoryUrl);

    const handleVersionClick = useMultiClick(() => {
        const newDevMode = !devModeEnabled;
        setDevModeEnabled(newDevMode);
        Modal.alert(
            t('modals.developerMode'),
            newDevMode ? t('modals.developerModeEnabled') : t('modals.developerModeDisabled'),
        );
    }, {
        requiredClicks: 10,
        resetTimeout: 2000,
    });

    return (
        <ItemList style={{ paddingTop: 0 }}>
            <View style={styles.mascotWrap}>
                <View style={styles.mascotCard}>
                    <MascotSwitcher />
                </View>
            </View>

            <ItemGroup title={t('settings.about')} footer={t('settings.aboutFooter')}>
                <Item
                    testID="desktop-settings-about-changelog"
                    title={t('settings.whatsNew')}
                    subtitle={t('settings.whatsNewSubtitle')}
                    icon={<Ionicons name="sparkles-outline" size={29} color={theme.colors.accent} />}
                    onPress={() => {
                        trackWhatsNewClicked();
                        router.push('/changelog' as any);
                    }}
                />
                <Item
                    testID="desktop-settings-about-github"
                    title={t('settings.github')}
                    icon={<Ionicons name="logo-github" size={29} color={theme.colors.text} />}
                    detail={repositoryDetail}
                    onPress={() => openExternalUrl(repositoryUrl)}
                />
                <Item
                    testID="desktop-settings-about-issue"
                    title={t('settings.reportIssue')}
                    icon={<Ionicons name="bug-outline" size={29} color={theme.colors.textDestructive} />}
                    onPress={() => openExternalUrl(repositoryIssuesUrl)}
                />
                <Item
                    testID="desktop-settings-about-privacy"
                    title={t('settings.privacyPolicy')}
                    icon={<Ionicons name="shield-checkmark-outline" size={29} color={theme.colors.accent} />}
                    onPress={() => openExternalUrl('https://paws.build/privacy/')}
                />
                <Item
                    testID="desktop-settings-about-terms"
                    title={t('settings.termsOfService')}
                    icon={<Ionicons name="document-text-outline" size={29} color={theme.colors.accent} />}
                    onPress={() => openExternalUrl(termsUrl)}
                />
                <Item
                    testID="desktop-settings-about-version"
                    title={t('common.version')}
                    subtitle={versionSubtitle}
                    subtitleLines={2}
                    detail={versionDetail}
                    icon={<Ionicons name="information-circle-outline" size={29} color={theme.colors.textSecondary} />}
                    onPress={handleVersionClick}
                    showChevron={false}
                />
            </ItemGroup>
        </ItemList>
    );
});

const styles = StyleSheet.create((theme) => ({
    mascotWrap: {
        maxWidth: layout.maxWidth,
        alignSelf: 'center',
        width: '100%',
        paddingHorizontal: 16,
        marginTop: 16,
    },
    mascotCard: {
        alignItems: 'center',
        paddingVertical: 18,
        backgroundColor: theme.colors.surface,
        borderRadius: 16,
    },
    emptyCard: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 24,
        paddingVertical: 28,
        gap: 8,
    },
    emptyTitle: {
        fontSize: 15,
        lineHeight: 21,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    emptySubtitle: {
        fontSize: 13,
        lineHeight: 19,
        textAlign: 'center',
        color: theme.colors.textSecondary,
        ...Typography.default('regular'),
    },
}));
