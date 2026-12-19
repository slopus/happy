import { Platform } from 'react-native';
import { ItemGroup } from '@/components/ItemGroup';
import { ItemList } from '@/components/ItemList';
import { SettingsRow } from '@/components/settings/SettingsRow';
import { Switch } from '@/components/Switch';
import { ThinkingModeSetting } from '@/components/thinking/ThinkingMode';
import { useLocalSettingMutable, useSettingMutable } from '@/sync/storage';
import { t } from '@/text';

export default function FeaturesSettingsScreen() {
    const [experiments, setExperiments] = useSettingMutable('experiments');
    const [analyticsOptOut, setAnalyticsOptOut] = useSettingMutable('analyticsOptOut');
    const [agentInputEnterToSend, setAgentInputEnterToSend] = useSettingMutable('agentInputEnterToSend');
    const [markdownCopyV2, setMarkdownCopyV2] = useLocalSettingMutable('markdownCopyV2');
    const [hideInactiveSessions, setHideInactiveSessions] = useSettingMutable('hideInactiveSessions');
    const [expResumeSession, setExpResumeSession] = useSettingMutable('expResumeSession');
    const [fileDiffsSidebar, setFileDiffsSidebar] = useSettingMutable('fileDiffsSidebar');
    const [groupToolCalls, setGroupToolCalls] = useSettingMutable('groupToolCalls');

    return (
        <ItemList style={{ paddingTop: 0 }}>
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
