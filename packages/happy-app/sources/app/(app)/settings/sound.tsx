import * as React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { BrowserNotificationSettings } from '@/components/BrowserNotificationSettings';
import { ItemGroup } from '@/components/ItemGroup';
import { ItemList } from '@/components/ItemList';
import { SettingsRow } from '@/components/settings/SettingsRow';
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/SettingsSelect';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { useLocalSettingMutable } from '@/sync/storage';
import { previewWebSound, WEB_SOUND_CHOICES, type SoundChoice } from '@/sync/webSoundAlerts';
import { getCurrentLanguage } from '@/text';
import type { WebSoundSettingsSchema } from '@/sync/localSettings';
import type * as z from 'zod';

type SoundSettings = z.infer<typeof WebSoundSettingsSchema>;
type SoundEvent = keyof SoundSettings['sounds'];
type AlertScope = SoundSettings['scope'];

const EVENTS: { key: SoundEvent; title: [string, string]; detail: [string, string] }[] = [
    { key: 'started', title: ['会话开始', 'Session started'], detail: ['新一轮任务开始执行', 'A new turn starts running'] },
    { key: 'completed', title: ['本轮完成', 'Turn completed'], detail: ['AI 已完成这一轮回复', 'The AI finished this turn'] },
    { key: 'failed', title: ['执行失败', 'Turn failed'], detail: ['整轮任务失败或发生错误', 'The whole turn failed'] },
    { key: 'permission', title: ['等待授权', 'Approval needed'], detail: ['需要你批准工具操作', 'A tool needs your approval'] },
    { key: 'question', title: ['等待回答', 'Answer needed'], detail: ['需要你回答问题', 'The AI needs your answer'] },
];

const CHOICE_NAMES: Record<SoundChoice, [string, string]> = {
    off: ['关闭', 'Off'],
    approval: ['提醒', 'Alert'],
    complete: ['完成', 'Complete'],
    error: ['错误', 'Error'],
    start: ['开始', 'Start'],
    submit: ['确认', 'Confirm'],
};

export default function SoundSettingsScreen() {
    const { theme } = useUnistyles();
    const [settings, setSettings] = useLocalSettingMutable('webSound');
    const [playbackBlocked, setPlaybackBlocked] = React.useState(false);
    const languageIndex = getCurrentLanguage().startsWith('zh') ? 0 : 1;
    const label = React.useCallback((chinese: string, english: string) => (languageIndex === 0 ? chinese : english), [languageIndex]);

    const update = React.useCallback((delta: Partial<SoundSettings>) => {
        setSettings({ ...settings, ...delta });
    }, [settings, setSettings]);

    const preview = React.useCallback(async (choice: SoundChoice) => {
        if (choice === 'off') {
            setPlaybackBlocked(false);
            return;
        }
        setPlaybackBlocked(!(await previewWebSound(choice, settings.volume)));
    }, [settings.volume]);

    const scopeOptions = React.useMemo<SettingsSelectOption<AlertScope>[]>(() => [
        { value: 'all', label: label('所有会话', 'All sessions'), testID: 'web-sound-scope-all' },
        { value: 'current', label: label('当前会话', 'Current session'), testID: 'web-sound-scope-current' },
        { value: 'pinned', label: label('置顶会话', 'Pinned sessions'), testID: 'web-sound-scope-pinned' },
    ], [label]);

    if (Platform.OS !== 'web') return null;

    return (
        <ItemList style={{ paddingTop: 0 }}>
            <BrowserNotificationSettings />
            <ItemGroup
                title={label('声音提醒', 'Sound alerts')}
                footer={label('声音设置只保存在当前浏览器。首次启用请点击试听，以允许浏览器播放声音。', 'Sound settings stay in this browser. Click Preview once to allow playback.')}
            >
                <SettingsRow
                    testID="web-sound-enable"
                    title={label('开启声音提醒', 'Enable sound alerts')}
                    subtitle={label('任务完成、失败或需要你处理时播放', 'Play for completion, failure, and requests for your attention')}
                    control={
                        <Switch
                            accessibilityLabel={label('开启声音提醒', 'Enable sound alerts')}
                            value={settings.enabled}
                            onValueChange={(enabled) => {
                                update({ enabled });
                                if (enabled) void preview(settings.sounds.completed);
                            }}
                        />
                    }
                />
                <View style={[styles.sliderBlock, { borderBottomColor: theme.colors.divider }]}>
                    <View style={styles.sliderHeader}>
                        <Text style={[styles.sliderLabel, { color: theme.colors.text }]}>
                            {label('音量', 'Volume')}
                        </Text>
                        <Text style={[styles.sliderValue, { color: theme.colors.textSecondary }]}>
                            {Math.round(settings.volume * 100)}%
                        </Text>
                    </View>
                    <Slider
                        testID="web-sound-volume"
                        minimumValue={0}
                        maximumValue={1}
                        step={0.05}
                        value={settings.volume}
                        minimumTrackTintColor={theme.colors.accent}
                        maximumTrackTintColor={theme.colors.surfacePressed}
                        onSlidingComplete={(volume) => update({ volume })}
                    />
                </View>
                {playbackBlocked ? (
                    <View style={styles.noticeRow}>
                        <Text style={[styles.noticeText, { color: theme.colors.textSecondary }]}>
                            {label('浏览器未能播放音效。请检查标签页是否静音，然后点击右侧试听按钮。', 'The browser could not play the sound. Check whether this tab is muted, then click Preview again.')}
                        </Text>
                    </View>
                ) : null}
                <SettingsRow
                    title={label('提醒范围', 'Alert scope')}
                    subtitle={label('选择哪些会话触发提示音', 'Choose which sessions trigger alert sounds')}
                    control={
                        <SettingsSelect
                            testID="web-sound-scope-select"
                            accessibilityLabel={label('提醒范围', 'Alert scope')}
                            title={label('提醒范围', 'Alert scope')}
                            value={settings.scope}
                            options={scopeOptions}
                            align="right"
                            menuMinWidth={190}
                            onChange={(scope) => update({ scope })}
                        />
                    }
                />
                <SettingsRow
                    title={label('正在查看的会话静音', 'Mute the viewed session')}
                    subtitle={label('浏览器当前正在显示该会话时不响铃', 'Stay quiet when you are looking at that session')}
                    control={
                        <Switch
                            accessibilityLabel={label('正在查看的会话静音', 'Mute the viewed session')}
                            value={settings.muteViewedSession}
                            onValueChange={(muteViewedSession) => update({ muteViewedSession })}
                        />
                    }
                />
            </ItemGroup>

            <ItemGroup
                title={label('会话与交互', 'Session and interaction')}
                footer={label('一次工具调用失败不会触发“执行失败”；刷新页面也不会补播历史事件。', 'A single tool failure does not ring an error. Refreshing does not replay old events.')}
            >
                {EVENTS.map(({ key, title, detail }) => {
                    const currentChoice = settings.sounds[key];
                    const choiceOptions: SettingsSelectOption<SoundChoice>[] = WEB_SOUND_CHOICES.map((choice) => ({
                        value: choice,
                        label: CHOICE_NAMES[choice][languageIndex],
                        testID: `web-sound-choice-${key}-${choice}`,
                    }));
                    return (
                        <SettingsRow
                            key={key}
                            title={title[languageIndex]}
                            subtitle={detail[languageIndex]}
                            control={
                                <View style={styles.soundControlGroup}>
                                    <SettingsSelect
                                        testID={`web-sound-event-${key}`}
                                        accessibilityLabel={title[languageIndex]}
                                        title={title[languageIndex]}
                                        value={currentChoice}
                                        options={choiceOptions}
                                        align="right"
                                        menuMinWidth={168}
                                        onChange={(choice) => {
                                            update({ sounds: { ...settings.sounds, [key]: choice } });
                                            if (choice !== 'off') void preview(choice);
                                        }}
                                    />
                                    <Pressable
                                        accessibilityRole="button"
                                        accessibilityLabel={`${label('试听', 'Preview')} ${title[languageIndex]}`}
                                        testID={`web-sound-preview-${key}`}
                                        disabled={currentChoice === 'off'}
                                        onPress={() => { void preview(currentChoice); }}
                                        style={({ pressed }) => [
                                            styles.previewButton,
                                            { borderColor: theme.colors.divider },
                                            pressed && currentChoice !== 'off' && { backgroundColor: theme.colors.surfacePressed },
                                            currentChoice === 'off' && styles.disabled,
                                        ]}
                                    >
                                        <Ionicons name="play-outline" size={15} color={theme.colors.accent} />
                                    </Pressable>
                                </View>
                            }
                        />
                    );
                })}
            </ItemGroup>
        </ItemList>
    );
}

const styles = StyleSheet.create(() => ({
    sliderBlock: {
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: StyleSheet.hairlineWidth ?? 1,
    },
    sliderHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 4,
    },
    sliderLabel: {
        ...Typography.default('semiBold'),
        fontSize: 14.5,
        fontWeight: '500',
    },
    sliderValue: {
        ...Typography.default('regular'),
        fontSize: 13,
    },
    noticeRow: {
        paddingHorizontal: 16,
        paddingVertical: 10,
    },
    noticeText: {
        ...Typography.default('regular'),
        fontSize: 13,
        lineHeight: 18,
    },
    soundControlGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    previewButton: {
        width: 34,
        height: 34,
        borderRadius: 9,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    disabled: {
        opacity: 0.4,
    },
}));
