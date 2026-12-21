import * as React from 'react';
import { Platform, Pressable, Text } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import { ItemGroup } from '@/components/ItemGroup';
import { ItemList } from '@/components/ItemList';
import { SettingsRow } from '@/components/settings/SettingsRow';
import { Switch } from '@/components/Switch';
import { ThinkingModeSetting } from '@/components/thinking/ThinkingMode';
import { selectAutoResumeMachine } from '@/sync/sessionAutoResumeStatus';
import { useAllMachines, useLocalSettingMutable, useSettingMutable } from '@/sync/storage';
import { t } from '@/text';

export default function FeaturesSettingsScreen() {
    const { theme } = useUnistyles();
    const [experiments, setExperiments] = useSettingMutable('experiments');
    const [analyticsOptOut, setAnalyticsOptOut] = useSettingMutable('analyticsOptOut');
    const [agentInputEnterToSend, setAgentInputEnterToSend] = useSettingMutable('agentInputEnterToSend');
    const [markdownCopyV2, setMarkdownCopyV2] = useLocalSettingMutable('markdownCopyV2');
    const [hideInactiveSessions, setHideInactiveSessions] = useSettingMutable('hideInactiveSessions');
    const [expResumeSession, setExpResumeSession] = useSettingMutable('expResumeSession');
    const [fileDiffsSidebar, setFileDiffsSidebar] = useSettingMutable('fileDiffsSidebar');
    const [groupToolCalls, setGroupToolCalls] = useSettingMutable('groupToolCalls');

    const machines = useAllMachines();
    const autoResumeMachine = React.useMemo(() => selectAutoResumeMachine(machines), [machines]);
    const autoResumeMachineId = autoResumeMachine?.id ?? null;
    const autoResumeHost = autoResumeMachine?.metadata?.displayName
        || autoResumeMachine?.metadata?.host
        || '';
    const [autoResumeEnabled, setAutoResumeEnabled] = React.useState(true);
    const [autoResumeMaxAttempts, setAutoResumeMaxAttempts] = React.useState(2);
    const [autoResumeLoading, setAutoResumeLoading] = React.useState(false);
    const [autoResumeSaving, setAutoResumeSaving] = React.useState(false);
    const [autoResumeReadError, setAutoResumeReadError] = React.useState<string | null>(null);
    const [autoResumeReloadTick, setAutoResumeReloadTick] = React.useState(0);
    const autoResumeReqSeq = React.useRef(0);

    React.useEffect(() => {
        if (!autoResumeMachineId) {
            setAutoResumeLoading(false);
            setAutoResumeReadError(null);
            return;
        }
        const seq = ++autoResumeReqSeq.current;
        setAutoResumeLoading(true);
        setAutoResumeReadError(null);
        void import('@/sync/ops')
            .then(({ machineReadSessionAutoResumeConfig }) => machineReadSessionAutoResumeConfig(autoResumeMachineId))
            .then(res => {
                if (autoResumeReqSeq.current !== seq) return;
                if (res.success) {
                    setAutoResumeEnabled(res.config.enabled);
                    setAutoResumeMaxAttempts(res.config.maxConsecutiveAttempts);
                    setAutoResumeReadError(null);
                } else {
                    setAutoResumeReadError(res.error || t('settingsFeatures.sessionAutoResumeOffline'));
                }
            })
            .catch(error => {
                if (autoResumeReqSeq.current !== seq) return;
                setAutoResumeReadError(error instanceof Error ? error.message : t('settingsFeatures.sessionAutoResumeOffline'));
            })
            .finally(() => {
                if (autoResumeReqSeq.current === seq) {
                    setAutoResumeLoading(false);
                }
            });
        return () => {
            autoResumeReqSeq.current += 1;
        };
    }, [autoResumeMachineId, autoResumeReloadTick]);

    const handleToggleAutoResume = React.useCallback((nextValue: boolean) => {
        if (!autoResumeMachineId || autoResumeSaving || autoResumeLoading || autoResumeReadError) return;
        const previousValue = autoResumeEnabled;
        const seq = ++autoResumeReqSeq.current;
        setAutoResumeEnabled(nextValue);
        setAutoResumeSaving(true);
        void import('@/sync/ops')
            .then(({ machineWriteSessionAutoResumeConfig }) => machineWriteSessionAutoResumeConfig(autoResumeMachineId, { enabled: nextValue }))
            .then(async res => {
                if (autoResumeReqSeq.current !== seq) return;
                if (res.success) {
                    setAutoResumeEnabled(res.config.enabled);
                    setAutoResumeMaxAttempts(res.config.maxConsecutiveAttempts);
                    setAutoResumeReadError(null);
                } else {
                    setAutoResumeEnabled(previousValue);
                    const { Modal } = await import('@/modal');
                    Modal.alert(t('common.error'), res.error || t('settingsFeatures.sessionAutoResumeSaveFailed'));
                }
            })
            .catch(async error => {
                if (autoResumeReqSeq.current !== seq) return;
                setAutoResumeEnabled(previousValue);
                const { Modal } = await import('@/modal');
                Modal.alert(t('common.error'), error instanceof Error ? error.message : t('settingsFeatures.sessionAutoResumeSaveFailed'));
            })
            .finally(() => {
                if (autoResumeReqSeq.current === seq) {
                    setAutoResumeSaving(false);
                }
            });
    }, [autoResumeEnabled, autoResumeLoading, autoResumeMachineId, autoResumeReadError, autoResumeSaving]);

    const autoResumeDisabled = !autoResumeMachineId || autoResumeLoading || autoResumeSaving || Boolean(autoResumeReadError);
    const autoResumeSubtitle = !autoResumeMachineId
        ? t('settingsFeatures.sessionAutoResumeOffline')
        : autoResumeLoading
            ? t('settingsFeatures.sessionAutoResumeLoading')
            : autoResumeReadError
                ? autoResumeReadError
                : autoResumeEnabled
                    ? t('settingsFeatures.sessionAutoResumeEnabled', {
                        maxAttempts: autoResumeMaxAttempts,
                        host: autoResumeHost,
                    })
                    : t('settingsFeatures.sessionAutoResumeDisabled', { host: autoResumeHost });

    return (
        <ItemList style={{ paddingTop: 0 }}>
            {/* Session Recovery */}
            <ItemGroup
                title={t('settingsFeatures.sessionAutoResumeGroup')}
                footer={t('settingsFeatures.sessionAutoResumeGroupFooter')}
            >
                <SettingsRow
                    testID="settings-session-auto-resume-row"
                    title={t('settingsFeatures.sessionAutoResume')}
                    subtitle={autoResumeSubtitle}
                    disabled={autoResumeDisabled}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsFeatures.sessionAutoResume')}
                            value={Boolean(autoResumeMachineId) && !autoResumeReadError && autoResumeEnabled}
                            disabled={autoResumeDisabled}
                            onValueChange={handleToggleAutoResume}
                        />
                    }
                >
                    {autoResumeReadError && autoResumeMachineId ? (
                        <Pressable
                            testID="settings-session-auto-resume-retry"
                            accessibilityRole="button"
                            accessibilityLabel={t('common.retry')}
                            onPress={() => setAutoResumeReloadTick(tick => tick + 1)}
                            style={{ alignSelf: 'flex-start', paddingVertical: 4 }}
                        >
                            <Text style={{ color: theme.colors.textLink, fontSize: 13, fontWeight: '500' }}>
                                {t('common.retry')}
                            </Text>
                        </Pressable>
                    ) : null}
                </SettingsRow>
            </ItemGroup>

            {/* Interface */}
            <ItemGroup
                title={t('featuresInterface.title')}
                footer={t('featuresInterface.footer')}
            >
                <ThinkingModeSetting />
                <SettingsRow
                    title={`${t('session.forkAction')} / ${t('session.duplicateAction')}`}
                    control={
                        <Switch
                            accessibilityLabel={`${t('session.forkAction')} / ${t('session.duplicateAction')}`}
                            value={expResumeSession}
                            onValueChange={setExpResumeSession}
                        />
                    }
                />
                <SettingsRow
                    title={t('featuresInterface.fileDiffsSidebar')}
                    subtitle={t('featuresInterface.fileDiffsSidebarSubtitle')}
                    control={
                        <Switch
                            accessibilityLabel={t('featuresInterface.fileDiffsSidebar')}
                            value={fileDiffsSidebar}
                            onValueChange={setFileDiffsSidebar}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsFeatures.groupToolCalls')}
                    subtitle={t('settingsFeatures.groupToolCallsSubtitle')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsFeatures.groupToolCalls')}
                            value={groupToolCalls}
                            onValueChange={setGroupToolCalls}
                        />
                    }
                />
            </ItemGroup>

            {/* Experimental Features */}
            <ItemGroup
                title={t('settingsFeatures.experiments')}
                footer={t('settingsFeatures.experimentsDescription')}
            >
                <SettingsRow
                    title={t('settingsFeatures.experimentalFeatures')}
                    subtitle={experiments ? t('settingsFeatures.experimentalFeaturesEnabled') : t('settingsFeatures.experimentalFeaturesDisabled')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsFeatures.experimentalFeatures')}
                            value={experiments}
                            onValueChange={setExperiments}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsFeatures.markdownCopyV2')}
                    subtitle={t('settingsFeatures.markdownCopyV2Subtitle')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsFeatures.markdownCopyV2')}
                            value={markdownCopyV2}
                            onValueChange={setMarkdownCopyV2}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsFeatures.hideInactiveSessions')}
                    subtitle={t('settingsFeatures.hideInactiveSessionsSubtitle')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsFeatures.hideInactiveSessions')}
                            value={hideInactiveSessions}
                            onValueChange={setHideInactiveSessions}
                        />
                    }
                />
            </ItemGroup>

            {/* Privacy */}
            <ItemGroup
                title={t('settingsFeatures.privacy')}
                footer={t('settingsFeatures.privacyDescription')}
            >
                <SettingsRow
                    title={t('settingsFeatures.disableAnalytics')}
                    subtitle={analyticsOptOut ? t('settingsFeatures.analyticsDisabled') : t('settingsFeatures.analyticsEnabled')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsFeatures.disableAnalytics')}
                            value={analyticsOptOut}
                            onValueChange={setAnalyticsOptOut}
                        />
                    }
                />
            </ItemGroup>

            {/* Web-only Features */}
            {Platform.OS === 'web' && (
                <ItemGroup
                    title={t('settingsFeatures.webFeatures')}
                    footer={t('settingsFeatures.webFeaturesDescription')}
                >
                    <SettingsRow
                        title={t('settingsFeatures.enterToSend')}
                        subtitle={agentInputEnterToSend ? t('settingsFeatures.enterToSendEnabled') : t('settingsFeatures.enterToSendDisabled')}
                        control={
                            <Switch
                                accessibilityLabel={t('settingsFeatures.enterToSend')}
                                value={agentInputEnterToSend}
                                onValueChange={setAgentInputEnterToSend}
                            />
                        }
                    />
                </ItemGroup>
            )}
        </ItemList>
    );
}
