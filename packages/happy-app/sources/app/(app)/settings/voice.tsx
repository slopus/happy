import React from 'react';
import {
    ActivityIndicator,
    Platform,
    Pressable,
    TextInput,
    View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Text } from '@/components/StyledText';
import { Item } from '@/components/Item';
import { ItemGroup } from '@/components/ItemGroup';
import { ItemList } from '@/components/ItemList';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { useSettingsRouter } from '@/components/DesktopSettingsNavigation';
import { useAuth } from '@/auth/AuthContext';
import { useSettingMutable } from '@/sync/storage';
import { findLanguageByCode, getLanguageDisplayName, LANGUAGES } from '@/constants/Languages';
import { testVolcengineVoiceConnection, type VolcengineSpeedTestResult } from '@/sync/apiVoice';
import { getCurrentLanguage } from '@/text';
import { openExternalUrl } from '@/utils/openExternalUrl';
import {
    captureVoiceShortcutFromKeyEvent,
    DEFAULT_VOLCENGINE_ENDPOINT,
    DEFAULT_VOLCENGINE_RESOURCE_ID,
    DEFAULT_VOICE_SHORTCUT,
    formatVoiceShortcutKeys,
    formatVoiceShortcutLabel,
    hasVolcengineCredentials,
    isMacPlatform,
    resolveVolcengineAsrRequestConfig,
    VOLCENGINE_ASR_DOCS_URL,
    VOLCENGINE_ASR_MODELS,
    VOLCENGINE_CONSOLE_KEY_URL,
    type VoiceDictationMode,
    type VolcengineAccessVersion,
} from '@/voice/volcengineVoiceConfig';

const ACCESS_VERSIONS: ReadonlyArray<{
    id: VolcengineAccessVersion;
    titleZh: string;
    titleEn: string;
    hintZh: string;
    hintEn: string;
}> = [
    {
        id: 'v3-key',
        titleZh: '新版',
        titleEn: 'New API Key',
        hintZh: '单 API Key 鉴权（推荐）',
        hintEn: 'Single X-Api-Key auth',
    },
    {
        id: 'legacy',
        titleZh: '旧版',
        titleEn: 'Legacy',
        hintZh: 'App ID + Access Token',
        hintEn: 'App ID + Access Token',
    },
    {
        id: 'agent-plan',
        titleZh: 'Agent Plan',
        titleEn: 'Agent Plan',
        hintZh: '方舟套餐专属密钥',
        hintEn: 'ModelArk Agent Plan key',
    },
];

const DICTATION_MODES: ReadonlyArray<{
    id: VoiceDictationMode;
    titleZh: string;
    titleEn: string;
}> = [
    { id: 'auto', titleZh: '自动', titleEn: 'Auto' },
    { id: 'hold', titleZh: '保持', titleEn: 'Hold' },
    { id: 'toggle', titleZh: '切换', titleEn: 'Toggle' },
];

export default React.memo(function VoiceSettingsScreen() {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const router = useSettingsRouter();
    const auth = useAuth();
    const isZh = getCurrentLanguage().startsWith('zh');
    const tr = React.useCallback((zh: string, en: string) => (isZh ? zh : en), [isZh]);
    const isMac = React.useMemo(() => isMacPlatform(), []);

    const [voiceDictationEnabled, setVoiceDictationEnabled] = useSettingMutable('voiceDictationEnabled');
    const [voiceDictationMode, setVoiceDictationMode] = useSettingMutable('voiceDictationMode');
    const [voiceDictationShortcut, setVoiceDictationShortcut] = useSettingMutable('voiceDictationShortcut');
    const [voiceAssistantLanguage] = useSettingMutable('voiceAssistantLanguage');
    const [voiceVolcengineVersion, setVoiceVolcengineVersion] = useSettingMutable('voiceVolcengineVersion');
    const [voiceVolcengineApiKey, setVoiceVolcengineApiKey] = useSettingMutable('voiceVolcengineApiKey');
    const [voiceVolcengineAppId, setVoiceVolcengineAppId] = useSettingMutable('voiceVolcengineAppId');
    const [voiceVolcengineAccessToken, setVoiceVolcengineAccessToken] = useSettingMutable('voiceVolcengineAccessToken');
    const [voiceVolcengineResourceId, setVoiceVolcengineResourceId] = useSettingMutable('voiceVolcengineResourceId');
    const [voiceVolcengineCustomEndpoint, setVoiceVolcengineCustomEndpoint] = useSettingMutable('voiceVolcengineCustomEndpoint');

    const [showApiKey, setShowApiKey] = React.useState(false);
    const [showAccessToken, setShowAccessToken] = React.useState(false);
    const [showAdvanced, setShowAdvanced] = React.useState(() => Boolean(voiceVolcengineCustomEndpoint?.trim()));
    const [resourceIdDraft, setResourceIdDraft] = React.useState(voiceVolcengineResourceId);
    const [isRecordingShortcut, setIsRecordingShortcut] = React.useState(false);
    const [speedTesting, setSpeedTesting] = React.useState(false);
    const [speedTestResult, setSpeedTestResult] = React.useState<VolcengineSpeedTestResult | null>(null);
    const mountedRef = React.useRef(true);
    const speedTestTokenRef = React.useRef(0);

    React.useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            speedTestTokenRef.current += 1;
        };
    }, []);

    React.useEffect(() => {
        setResourceIdDraft(voiceVolcengineResourceId);
    }, [voiceVolcengineResourceId]);

    const invalidateSpeedTest = React.useCallback(() => {
        speedTestTokenRef.current += 1;
        setSpeedTesting(false);
        setSpeedTestResult(null);
    }, []);

    const currentLanguage = findLanguageByCode(voiceAssistantLanguage) || LANGUAGES[0];
    const currentLanguageLabel = currentLanguage.code
        ? getLanguageDisplayName(currentLanguage)
        : tr('自动检测', 'Auto-detect');

    const configured = hasVolcengineCredentials({
        voiceVolcengineVersion,
        voiceVolcengineApiKey,
        voiceVolcengineAppId,
        voiceVolcengineAccessToken,
    });

    const shortcutKeys = React.useMemo(
        () => formatVoiceShortcutKeys(voiceDictationShortcut, isMac),
        [voiceDictationShortcut, isMac],
    );
    const shortcutLabel = React.useMemo(
        () => formatVoiceShortcutLabel(voiceDictationShortcut, isMac),
        [voiceDictationShortcut, isMac],
    );

    const modeDescription = React.useMemo(() => {
        if (Platform.OS !== 'web') {
            switch (voiceDictationMode) {
                case 'hold':
                    return tr('按住输入框语音图标说话，松开自动停止', 'Hold the composer mic button while speaking, release to stop');
                case 'toggle':
                    return tr('点按语音图标开始录音，再次点按停止', 'Tap the mic button to start, tap again to stop');
                default:
                    return tr('轻点开始/停止，或说话时持续按住', 'Tap to toggle, or press and hold while speaking');
            }
        }
        switch (voiceDictationMode) {
            case 'hold':
                return tr(
                    `按住 ${shortcutLabel} 或语音图标说话，松开自动停止`,
                    `Hold ${shortcutLabel} or the mic button while speaking, release to stop`,
                );
            case 'toggle':
                return tr(
                    `按 ${shortcutLabel} 或点击图标开始，再次触发停止`,
                    `Press ${shortcutLabel} or click the mic button to start and stop`,
                );
            default:
                return tr(
                    `轻按 ${shortcutLabel} 开始和停止，或说话时按住`,
                    `Tap ${shortcutLabel} to start and stop, or hold while speaking`,
                );
        }
    }, [voiceDictationMode, shortcutLabel, tr]);

    // Capture keyboard shortcut when editing shortcut on Web.
    // On Escape, swallow BOTH keydown AND the matching keyup in capture phase so
    // react-native-web's ModalContent (which closes dialogs on document keyup) stays open.
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !isRecordingShortcut || typeof window === 'undefined') {
            return;
        }
        const swallowNextEscapeKeyUp = (upEvent: KeyboardEvent) => {
            if (upEvent.key !== 'Escape') return;
            upEvent.preventDefault();
            upEvent.stopImmediatePropagation();
            window.removeEventListener('keyup', swallowNextEscapeKeyUp, true);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (event.key === 'Escape') {
                window.addEventListener('keyup', swallowNextEscapeKeyUp, true);
                setIsRecordingShortcut(false);
                return;
            }
            const captured = captureVoiceShortcutFromKeyEvent(event, isMac);
            if (captured) {
                setVoiceDictationShortcut(captured);
                setIsRecordingShortcut(false);
            }
        };
        window.addEventListener('keydown', handleKeyDown, true);
        return () => {
            window.removeEventListener('keydown', handleKeyDown, true);
        };
    }, [isRecordingShortcut, isMac, setVoiceDictationShortcut]);

    const handleRunSpeedTest = React.useCallback(async () => {
        if (speedTesting) return;
        const testToken = ++speedTestTokenRef.current;
        if (!configured) {
            setSpeedTestResult({
                ok: false,
                error: voiceVolcengineVersion === 'legacy'
                    ? tr('请先填写火山引擎 App ID 和 Access Token', 'Enter your Volcengine App ID and Access Token first')
                    : tr('请先填写火山引擎 API Key', 'Enter your Volcengine API Key first'),
                totalMs: 0,
            });
            return;
        }
        if (!auth.credentials) {
            setSpeedTestResult({
                ok: false,
                error: tr('当前账号未登录，无法通过服务端测试连接', 'Sign in first to run the server-relayed speed test'),
                totalMs: 0,
            });
            return;
        }

        setSpeedTesting(true);
        setSpeedTestResult(null);
        try {
            const asrConfig = resolveVolcengineAsrRequestConfig({
                voiceAssistantLanguage,
                voiceVolcengineVersion,
                voiceVolcengineApiKey,
                voiceVolcengineAppId,
                voiceVolcengineAccessToken,
                voiceVolcengineResourceId: resourceIdDraft.trim() || voiceVolcengineResourceId,
                voiceVolcengineCustomEndpoint,
            });
            const result = await testVolcengineVoiceConnection(auth.credentials, asrConfig);
            if (!mountedRef.current || speedTestTokenRef.current !== testToken) return;
            setSpeedTestResult(result);
        } catch (error) {
            if (!mountedRef.current || speedTestTokenRef.current !== testToken) return;
            setSpeedTestResult({
                ok: false,
                error: error instanceof Error
                    ? error.message
                    : tr('测试请求失败，请检查服务端连接', 'Speed test failed. Check server connectivity.'),
                totalMs: 0,
            });
        } finally {
            if (mountedRef.current && speedTestTokenRef.current === testToken) {
                setSpeedTesting(false);
            }
        }
    }, [
        speedTesting,
        configured,
        voiceVolcengineVersion,
        auth.credentials,
        voiceAssistantLanguage,
        voiceVolcengineApiKey,
        voiceVolcengineAppId,
        voiceVolcengineAccessToken,
        resourceIdDraft,
        voiceVolcengineResourceId,
        voiceVolcengineCustomEndpoint,
        tr,
    ]);

    const statusBadge = React.useMemo(() => {
        if (!voiceDictationEnabled) {
            return {
                dotColor: theme.colors.textSecondary,
                label: tr('未开启', 'Off'),
            };
        }
        if (!configured) {
            return {
                dotColor: theme.colors.box.warning.border,
                label: tr('待配置密钥', 'Key needed'),
            };
        }
        return {
            dotColor: theme.colors.status.connected,
            label: tr('火山引擎已就绪', 'Volcengine ready'),
        };
    }, [voiceDictationEnabled, configured, theme.colors.status.connected, theme.colors.textSecondary, theme.colors.box.warning.border, tr]);

    const activeResourceId = voiceVolcengineResourceId?.trim() || DEFAULT_VOLCENGINE_RESOURCE_ID;

    return (
        <ItemList style={{ paddingTop: 0 }}>
            {/* Orca-style Intro Header */}
            <View style={styles.introHeader} testID="voice-settings-header">
                <View style={styles.introTextGroup}>
                    <Text style={styles.introTitle}>{tr('语音', 'Voice')}</Text>
                    <Text style={styles.introSubtitle}>
                        {tr(
                            '在输入框中用说话代替打字，火山引擎实时转写填入草稿，不自动发送。',
                            'Speak instead of typing in the composer. Volcengine streams text into your draft without auto-sending.',
                        )}
                    </Text>
                </View>
                <View style={styles.statusPill} testID="voice-settings-status-pill">
                    <View style={[styles.statusDot, { backgroundColor: statusBadge.dotColor }]} />
                    <Text style={styles.statusPillText}>{statusBadge.label}</Text>
                </View>
            </View>

            {/* Section 1: Orca-inspired Dictation Controls */}
            <ItemGroup
                title={tr('听写', 'Dictation')}
                footer={tr(
                    '仅在开启听写后，输入框发送键左侧才会显示语音图标。',
                    'The microphone button appears next to Send in the composer only when dictation is enabled.',
                )}
            >
                <Item
                    testID="voice-dictation-enable-row"
                    title={tr('开启听写', 'Enable dictation')}
                    subtitle={tr(
                        '在会话与新建输入框中启用语音转文字',
                        'Enable speech-to-text in session and home composers',
                    )}
                    icon={<Ionicons name="mic-outline" size={26} color={theme.colors.accent} />}
                    rightElement={
                        <Switch
                            testID="voice-dictation-enable-switch"
                            value={voiceDictationEnabled}
                            onValueChange={setVoiceDictationEnabled}
                        />
                    }
                    showChevron={false}
                />

                {Platform.OS === 'web' && (
                    <View style={styles.controlRow} testID="voice-shortcut-row">
                        <View style={styles.controlLabelCol}>
                            <Text style={styles.rowTitle}>{tr('快捷键', 'Shortcut')}</Text>
                            <Text style={styles.rowSubtitle}>
                                {isRecordingShortcut
                                    ? tr('请按下带修饰键的新组合键（Esc 取消）', 'Press a new key combination with modifier (Esc to cancel)')
                                    : tr('在任意对话页面直接触发语音输入', 'Trigger dictation directly inside the active composer')}
                            </Text>
                        </View>
                        <View style={styles.shortcutActions}>
                            <View style={styles.keycapRow}>
                                {shortcutKeys.map((keycap, index) => (
                                    <View key={`${keycap}-${index}`} style={styles.keycap}>
                                        <Text style={styles.keycapText}>{keycap}</Text>
                                    </View>
                                ))}
                            </View>
                            <Pressable
                                testID="voice-shortcut-change-button"
                                accessibilityRole="button"
                                accessibilityLabel={isRecordingShortcut ? tr('取消修改快捷键', 'Cancel shortcut capture') : tr('更改快捷键', 'Change shortcut')}
                                onPress={() => setIsRecordingShortcut((prev) => !prev)}
                                style={({ pressed }) => [
                                    styles.inlineActionButton,
                                    isRecordingShortcut && styles.inlineActionButtonActive,
                                    pressed && styles.surfacePressed,
                                ]}
                            >
                                <Text style={[
                                    styles.inlineActionText,
                                    isRecordingShortcut && styles.inlineActionTextActive,
                                ]}>
                                    {isRecordingShortcut ? tr('按键中…', 'Listening…') : tr('更改', 'Change')}
                                </Text>
                            </Pressable>
                            {voiceDictationShortcut !== DEFAULT_VOICE_SHORTCUT && !isRecordingShortcut && (
                                <Pressable
                                    testID="voice-shortcut-reset-button"
                                    accessibilityRole="button"
                                    onPress={() => setVoiceDictationShortcut(DEFAULT_VOICE_SHORTCUT)}
                                    style={({ pressed }) => [
                                        styles.inlineGhostButton,
                                        pressed && styles.surfacePressed,
                                    ]}
                                >
                                    <Text style={styles.inlineGhostText}>{tr('重置', 'Reset')}</Text>
                                </Pressable>
                            )}
                        </View>
                    </View>
                )}

                <View style={styles.controlRow} testID="voice-mode-row">
                    <View style={styles.controlLabelCol}>
                        <Text style={styles.rowTitle}>{tr('模式', 'Mode')}</Text>
                        <Text style={styles.rowSubtitle}>{modeDescription}</Text>
                    </View>
                    <View style={styles.segmentedTrack} accessibilityRole="radiogroup">
                        {DICTATION_MODES.map((modeOption) => {
                            const selected = voiceDictationMode === modeOption.id;
                            return (
                                <Pressable
                                    key={modeOption.id}
                                    testID={`voice-mode-${modeOption.id}`}
                                    accessibilityRole="radio"
                                    accessibilityState={{ checked: selected }}
                                    onPress={() => setVoiceDictationMode(modeOption.id)}
                                    style={({ pressed }) => [
                                        styles.segmentedOption,
                                        selected && styles.segmentedOptionSelected,
                                        pressed && !selected && styles.surfacePressed,
                                    ]}
                                >
                                    <Text style={[
                                        styles.segmentedOptionText,
                                        selected && styles.segmentedOptionTextSelected,
                                    ]}>
                                        {tr(modeOption.titleZh, modeOption.titleEn)}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </View>
                </View>

                <Item
                    testID="voice-language-row"
                    title={tr('听写语言', 'Dictation language')}
                    subtitle={tr('自动检测支持中英混说，也可指定固定语言', 'Auto-detect handles mixed speech or pick a fixed language')}
                    icon={<Ionicons name="language-outline" size={24} color={theme.colors.accent} />}
                    detail={currentLanguageLabel}
                    onPress={() => router.push('/settings/voice/language')}
                />
            </ItemGroup>

            {/* Section 2: Volcengine ASR Provider Settings */}
            <ItemGroup
                title={tr('火山引擎 · 语音识别服务商', 'Volcengine · Speech Recognition')}
                footer={tr(
                    '密钥仅保存在您的账号端到端加密设置中，多端自动同步；录音时由 Paws 服务端内存转发至火山引擎，不落盘、不打印日志。',
                    'Credentials sync end-to-end encrypted with your account and are relayed in memory only during active dictation.',
                )}
            >
                <View style={styles.providerBlock}>
                    {/* Provider Title & Tutorial Link */}
                    <View style={styles.providerHeaderRow}>
                        <View style={styles.providerBrandRow}>
                            <View style={styles.providerIconBadge}>
                                <Ionicons name="sparkles" size={18} color={theme.colors.accent} />
                            </View>
                            <View style={styles.providerTitleCol}>
                                <Text style={styles.providerTitle}>{tr('火山引擎 设置', 'Volcengine Settings')}</Text>
                                <Text style={styles.providerSubtitle}>
                                    {tr('豆包大模型流式语音识别（OpenSpeech V3）', 'Doubao Streaming ASR (OpenSpeech V3)')}
                                </Text>
                            </View>
                        </View>
                        <Pressable
                            testID="voice-volcengine-docs-link"
                            accessibilityRole="link"
                            onPress={() => void openExternalUrl(VOLCENGINE_ASR_DOCS_URL)}
                            style={({ pressed }) => [styles.linkButton, pressed && styles.surfacePressed]}
                        >
                            <Ionicons name="open-outline" size={14} color={theme.colors.textLink} />
                            <Text style={styles.linkText}>{tr('接入教程', 'Setup guide')}</Text>
                        </Pressable>
                    </View>

                    {/* Access Version Selector */}
                    <View style={styles.fieldGroup}>
                        <Text style={styles.fieldLabel}>{tr('接入版本', 'Access version')}</Text>
                        <View style={styles.versionGrid} accessibilityRole="radiogroup">
                            {ACCESS_VERSIONS.map((version) => {
                                const selected = voiceVolcengineVersion === version.id;
                                return (
                                    <Pressable
                                        key={version.id}
                                        testID={`voice-volcengine-version-${version.id}`}
                                        accessibilityRole="radio"
                                        accessibilityState={{ checked: selected }}
                                        onPress={() => {
                                            setVoiceVolcengineVersion(version.id);
                                            invalidateSpeedTest();
                                        }}
                                        style={(state: any) => [
                                            styles.versionCard,
                                            selected && styles.versionCardSelected,
                                            (state.pressed || state.hovered) && !selected && styles.surfacePressed,
                                        ]}
                                    >
                                        <View style={styles.versionCardTop}>
                                            <Ionicons
                                                name={selected ? 'radio-button-on' : 'radio-button-off'}
                                                size={18}
                                                color={selected ? theme.colors.accent : theme.colors.textSecondary}
                                            />
                                            <Text style={[
                                                styles.versionCardTitle,
                                                selected && styles.versionCardTitleSelected,
                                            ]}>
                                                {tr(version.titleZh, version.titleEn)}
                                            </Text>
                                        </View>
                                        <Text style={styles.versionCardHint} numberOfLines={1}>
                                            {tr(version.hintZh, version.hintEn)}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                    </View>

                    {/* Credentials Inputs */}
                    {voiceVolcengineVersion === 'legacy' ? (
                        <>
                            <View style={styles.fieldGroup}>
                                <View style={styles.fieldLabelRow}>
                                    <Text style={styles.fieldLabel}>App ID</Text>
                                    <Pressable
                                        accessibilityRole="link"
                                        onPress={() => void openExternalUrl(VOLCENGINE_CONSOLE_KEY_URL)}
                                        style={({ pressed }) => [styles.inlineLink, pressed && { opacity: 0.7 }]}
                                    >
                                        <Text style={styles.linkText}>{tr('前往控制台获取', 'Open console')}</Text>
                                    </Pressable>
                                </View>
                                <View style={styles.inputBox}>
                                    <TextInput
                                        testID="voice-volcengine-app-id-input"
                                        style={styles.textInput}
                                        value={voiceVolcengineAppId ?? ''}
                                        onChangeText={(value) => {
                                            setVoiceVolcengineAppId(value.trim() || null);
                                            invalidateSpeedTest();
                                        }}
                                        placeholder={tr('输入旧版应用 App ID', 'Enter legacy App ID')}
                                        placeholderTextColor={theme.colors.input.placeholder}
                                        autoCapitalize="none"
                                        autoCorrect={false}
                                    />
                                </View>
                            </View>

                            <View style={styles.fieldGroup}>
                                <Text style={styles.fieldLabel}>Access Token</Text>
                                <View style={styles.inputBox}>
                                    <TextInput
                                        testID="voice-volcengine-access-token-input"
                                        style={styles.textInput}
                                        value={voiceVolcengineAccessToken ?? ''}
                                        onChangeText={(value) => {
                                            setVoiceVolcengineAccessToken(value.trim() || null);
                                            invalidateSpeedTest();
                                        }}
                                        placeholder={tr('输入旧版 Access Token', 'Enter legacy Access Token')}
                                        placeholderTextColor={theme.colors.input.placeholder}
                                        secureTextEntry={!showAccessToken}
                                        autoCapitalize="none"
                                        autoCorrect={false}
                                    />
                                    <Pressable
                                        testID="voice-volcengine-toggle-token-visibility"
                                        accessibilityRole="button"
                                        accessibilityLabel={showAccessToken ? tr('隐藏 Token', 'Hide token') : tr('显示 Token', 'Show token')}
                                        onPress={() => setShowAccessToken((prev) => !prev)}
                                        style={({ pressed }) => [styles.inputIconButton, pressed && styles.surfacePressed]}
                                    >
                                        <Ionicons
                                            name={showAccessToken ? 'eye-outline' : 'eye-off-outline'}
                                            size={18}
                                            color={theme.colors.textSecondary}
                                        />
                                    </Pressable>
                                </View>
                            </View>
                        </>
                    ) : (
                        <View style={styles.fieldGroup}>
                            <View style={styles.fieldLabelRow}>
                                <Text style={styles.fieldLabel}>API Key</Text>
                                <Pressable
                                    testID="voice-volcengine-get-key-link"
                                    accessibilityRole="link"
                                    onPress={() => void openExternalUrl(VOLCENGINE_CONSOLE_KEY_URL)}
                                    style={({ pressed }) => [styles.inlineLink, pressed && { opacity: 0.7 }]}
                                >
                                    <Text style={styles.linkText}>{tr('点击这里获取密钥', 'Get API Key')}</Text>
                                </Pressable>
                            </View>
                            <View style={styles.inputBox}>
                                <TextInput
                                    testID="voice-volcengine-api-key-input"
                                    style={styles.textInput}
                                    value={voiceVolcengineApiKey ?? ''}
                                    onChangeText={(value) => {
                                        setVoiceVolcengineApiKey(value.trim() || null);
                                        invalidateSpeedTest();
                                    }}
                                    placeholder={
                                        voiceVolcengineVersion === 'agent-plan'
                                            ? tr('输入火山方舟 Agent Plan API Key', 'Enter Volcengine Agent Plan API Key')
                                            : tr('输入豆包语音控制台 API Key（X-Api-Key）', 'Enter Doubao Speech API Key (X-Api-Key)')
                                    }
                                    placeholderTextColor={theme.colors.input.placeholder}
                                    secureTextEntry={!showApiKey}
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                />
                                {Boolean(voiceVolcengineApiKey) && (
                                    <Pressable
                                        testID="voice-volcengine-clear-key"
                                        accessibilityRole="button"
                                        accessibilityLabel={tr('清除 API Key', 'Clear API Key')}
                                        onPress={() => {
                                            setVoiceVolcengineApiKey(null);
                                            invalidateSpeedTest();
                                        }}
                                        style={({ pressed }) => [styles.inputIconButton, pressed && styles.surfacePressed]}
                                    >
                                        <Ionicons name="close-circle-outline" size={18} color={theme.colors.textSecondary} />
                                    </Pressable>
                                )}
                                <Pressable
                                    testID="voice-volcengine-toggle-key-visibility"
                                    accessibilityRole="button"
                                    accessibilityLabel={showApiKey ? tr('隐藏密钥', 'Hide API Key') : tr('显示密钥', 'Show API Key')}
                                    onPress={() => setShowApiKey((prev) => !prev)}
                                    style={({ pressed }) => [styles.inputIconButton, pressed && styles.surfacePressed]}
                                >
                                    <Ionicons
                                        name={showApiKey ? 'eye-outline' : 'eye-off-outline'}
                                        size={18}
                                        color={theme.colors.textSecondary}
                                    />
                                </Pressable>
                            </View>
                            {voiceVolcengineVersion === 'agent-plan' && (
                                <Text style={styles.fieldHint}>
                                    {tr(
                                        '如 Agent Plan 控制台提供专属接入点或资源 ID，可在下方「高级配置」填写覆盖。',
                                        'If your Agent Plan console provides a dedicated endpoint or resource ID, set it in Advanced below.',
                                    )}
                                </Text>
                            )}
                        </View>
                    )}

                    {/* Model Selection Cards */}
                    <View style={styles.fieldGroup} testID="voice-volcengine-model-list">
                        <View style={styles.fieldLabelRow}>
                            <Text style={styles.fieldLabel}>{tr('模型', 'Model')}</Text>
                            <Pressable
                                accessibilityRole="link"
                                onPress={() => void openExternalUrl(VOLCENGINE_ASR_DOCS_URL)}
                                style={({ pressed }) => [styles.inlineLink, pressed && { opacity: 0.7 }]}
                            >
                                <Text style={styles.linkText}>{tr('查看火山引擎文档', 'View docs')}</Text>
                            </Pressable>
                        </View>
                        <View style={styles.modelList}>
                            {VOLCENGINE_ASR_MODELS.map((model) => {
                                const selected = activeResourceId === model.resourceId;
                                return (
                                    <Pressable
                                        key={model.resourceId}
                                        testID={`voice-volcengine-model-${model.resourceId}`}
                                        accessibilityRole="radio"
                                        accessibilityState={{ checked: selected }}
                                        onPress={() => {
                                            setVoiceVolcengineResourceId(model.resourceId);
                                            invalidateSpeedTest();
                                        }}
                                        style={(state: any) => [
                                            styles.modelCard,
                                            selected && styles.modelCardSelected,
                                            (state.pressed || state.hovered) && !selected && styles.surfacePressed,
                                        ]}
                                    >
                                        <View style={[styles.modelIconBox, selected && styles.modelIconBoxSelected]}>
                                            <Ionicons
                                                name="sparkles-outline"
                                                size={18}
                                                color={selected ? theme.colors.accent : theme.colors.textSecondary}
                                            />
                                        </View>
                                        <View style={styles.modelBody}>
                                            <View style={styles.modelTitleRow}>
                                                <Text style={styles.modelTitle}>
                                                    {tr(model.titleZh, model.titleEn)}
                                                </Text>
                                                {model.recommended && (
                                                    <View style={styles.recommendBadge}>
                                                        <Text style={styles.recommendBadgeText}>
                                                            {tr('推荐', 'Recommended')}
                                                        </Text>
                                                    </View>
                                                )}
                                            </View>
                                            <Text style={styles.modelSubtitle} numberOfLines={2}>
                                                {tr(model.subtitleZh, model.subtitleEn)}
                                            </Text>
                                            <Text style={styles.modelResourceId}>{model.resourceId}</Text>
                                        </View>
                                        {selected ? (
                                            <View style={styles.activeModelPill}>
                                                <Ionicons name="checkmark" size={14} color={theme.colors.accent} />
                                                <Text style={styles.activeModelPillText}>
                                                    {tr('当前使用', 'Active')}
                                                </Text>
                                            </View>
                                        ) : null}
                                    </Pressable>
                                );
                            })}
                        </View>
                    </View>

                    {/* Advanced Overrides (Collapsed by Default) */}
                    <View style={styles.advancedSection}>
                        <Pressable
                            testID="voice-volcengine-advanced-toggle"
                            accessibilityRole="button"
                            accessibilityState={{ expanded: showAdvanced }}
                            onPress={() => setShowAdvanced((prev) => !prev)}
                            style={({ pressed }) => [styles.advancedToggle, pressed && styles.surfacePressed]}
                        >
                            <Text style={styles.advancedToggleText}>
                                {tr('高级配置（自定义 Resource ID / 接入点）', 'Advanced (Custom Resource ID / Endpoint)')}
                            </Text>
                            <Ionicons
                                name={showAdvanced ? 'chevron-up' : 'chevron-down'}
                                size={16}
                                color={theme.colors.textSecondary}
                            />
                        </Pressable>

                        {showAdvanced && (
                            <View style={styles.advancedBody}>
                                <View style={styles.fieldGroup}>
                                    <Text style={styles.fieldLabel}>X-Api-Resource-Id</Text>
                                    <View style={styles.inputBox}>
                                        <TextInput
                                            testID="voice-volcengine-resource-id-input"
                                            style={styles.textInput}
                                            value={resourceIdDraft}
                                            onChangeText={(value) => {
                                                setResourceIdDraft(value);
                                                if (value.trim()) {
                                                    setVoiceVolcengineResourceId(value.trim());
                                                }
                                                invalidateSpeedTest();
                                            }}
                                            onBlur={() => {
                                                const normalized = resourceIdDraft.trim() || DEFAULT_VOLCENGINE_RESOURCE_ID;
                                                setResourceIdDraft(normalized);
                                                setVoiceVolcengineResourceId(normalized);
                                            }}
                                            placeholder={DEFAULT_VOLCENGINE_RESOURCE_ID}
                                            placeholderTextColor={theme.colors.input.placeholder}
                                            autoCapitalize="none"
                                            autoCorrect={false}
                                        />
                                    </View>
                                </View>

                                <View style={styles.fieldGroup}>
                                    <Text style={styles.fieldLabel}>{tr('自定义 WebSocket 端点（留空走官方默认）', 'Custom WebSocket Endpoint (optional)')}</Text>
                                    <View style={styles.inputBox}>
                                        <TextInput
                                            testID="voice-volcengine-endpoint-input"
                                            style={styles.textInput}
                                            value={voiceVolcengineCustomEndpoint ?? ''}
                                            onChangeText={(value) => {
                                                setVoiceVolcengineCustomEndpoint(value.trim() || null);
                                                invalidateSpeedTest();
                                            }}
                                            placeholder={DEFAULT_VOLCENGINE_ENDPOINT}
                                            placeholderTextColor={theme.colors.input.placeholder}
                                            autoCapitalize="none"
                                            autoCorrect={false}
                                        />
                                    </View>
                                    <Text style={styles.fieldHint}>
                                        {tr(
                                            '仅允许 wss:// 协议且指向火山引擎 / 字节跳动官方域名。',
                                            'Only wss:// endpoints hosted on official Volcengine / ByteDance / BytePlus domains are permitted.',
                                        )}
                                    </Text>
                                </View>
                            </View>
                        )}
                    </View>

                    {/* Divider + Speed Test Section */}
                    <View style={styles.sectionDivider} />

                    <View style={styles.speedTestBlock} testID="voice-volcengine-speed-test">
                        <View style={styles.speedTestHeader}>
                            <View style={styles.controlLabelCol}>
                                <Text style={styles.rowTitle}>{tr('语音识别速度测试', 'Recognition speed test')}</Text>
                                <Text style={styles.rowSubtitle}>
                                    {tr(
                                        '校验密钥与模型资源授权，并实测 WebSocket 握手与首包响应延迟',
                                        'Verify credentials, model grant, and measure WebSocket handshake & response latency',
                                    )}
                                </Text>
                            </View>
                            <Pressable
                                testID="voice-volcengine-speed-test-button"
                                accessibilityRole="button"
                                disabled={speedTesting}
                                onPress={() => void handleRunSpeedTest()}
                                style={({ pressed }) => [
                                    styles.primaryActionButton,
                                    speedTesting && styles.primaryActionButtonDisabled,
                                    pressed && !speedTesting && { opacity: 0.85 },
                                ]}
                            >
                                {speedTesting ? (
                                    <ActivityIndicator size="small" color={theme.colors.button.primary.tint} />
                                ) : (
                                    <Ionicons name="play" size={14} color={theme.colors.button.primary.tint} />
                                )}
                                <Text style={styles.primaryActionButtonText}>
                                    {speedTesting ? tr('测试中…', 'Testing…') : tr('运行速度测试', 'Run speed test')}
                                </Text>
                            </Pressable>
                        </View>

                        {speedTestResult && (
                            <View
                                testID="voice-volcengine-speed-test-result"
                                style={[
                                    styles.speedTestResultBox,
                                    speedTestResult.ok ? styles.speedTestResultSuccess : styles.speedTestResultError,
                                ]}
                            >
                                <Ionicons
                                    name={speedTestResult.ok ? 'checkmark-circle' : 'alert-circle'}
                                    size={18}
                                    color={speedTestResult.ok ? theme.colors.success : theme.colors.box.error.text}
                                />
                                <Text
                                    style={[
                                        styles.speedTestResultText,
                                        !speedTestResult.ok && { color: theme.colors.box.error.text },
                                    ]}
                                >
                                    {speedTestResult.ok
                                        ? tr(
                                            `连接正常 · 握手 ${speedTestResult.connectMs} ms · 首包 ${speedTestResult.firstResponseMs} ms（总计 ${speedTestResult.totalMs} ms）`,
                                            `Connected · handshake ${speedTestResult.connectMs} ms · first response ${speedTestResult.firstResponseMs} ms (total ${speedTestResult.totalMs} ms)`,
                                        )
                                        : speedTestResult.error}
                                </Text>
                            </View>
                        )}
                    </View>
                </View>
            </ItemGroup>
        </ItemList>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    introHeader: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 12,
        paddingHorizontal: 16,
        paddingTop: 12,
        paddingBottom: 4,
    },
    introTextGroup: {
        flex: 1,
        minWidth: 0,
        gap: 4,
    },
    introTitle: {
        fontSize: 22,
        lineHeight: 28,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    introSubtitle: {
        fontSize: 13,
        lineHeight: 19,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    statusPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 999,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        flexShrink: 0,
    },
    statusDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
    },
    statusPillText: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    controlRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
    },
    controlLabelCol: {
        flex: 1,
        minWidth: 180,
        gap: 3,
    },
    rowTitle: {
        fontSize: 15,
        lineHeight: 20,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    rowSubtitle: {
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    shortcutActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flexShrink: 0,
    },
    keycapRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    keycap: {
        minWidth: 28,
        height: 28,
        paddingHorizontal: 8,
        borderRadius: 7,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        alignItems: 'center',
        justifyContent: 'center',
    },
    keycapText: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.mono('semiBold'),
    },
    inlineActionButton: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    inlineActionButtonActive: {
        backgroundColor: theme.colors.surfaceSelected,
        borderColor: theme.colors.accent,
    },
    inlineActionText: {
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    inlineActionTextActive: {
        color: theme.colors.accent,
    },
    inlineGhostButton: {
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 8,
    },
    inlineGhostText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    segmentedTrack: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: theme.colors.surfaceHigh,
        borderRadius: 10,
        padding: 3,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        gap: 2,
    },
    segmentedOption: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 7,
        minWidth: 52,
        alignItems: 'center',
        justifyContent: 'center',
    },
    segmentedOptionSelected: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    segmentedOptionText: {
        fontSize: 13,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    segmentedOptionTextSelected: {
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    providerBlock: {
        padding: 16,
        gap: 16,
    },
    providerHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 10,
    },
    providerBrandRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        flex: 1,
        minWidth: 200,
    },
    providerIconBadge: {
        width: 36,
        height: 36,
        borderRadius: 10,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        alignItems: 'center',
        justifyContent: 'center',
    },
    providerTitleCol: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    providerTitle: {
        fontSize: 16,
        lineHeight: 22,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    providerSubtitle: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    linkButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
    },
    inlineLink: {
        paddingVertical: 2,
    },
    linkText: {
        fontSize: 13,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    fieldGroup: {
        gap: 8,
    },
    fieldLabelRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    fieldLabel: {
        fontSize: 14,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    fieldHint: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    versionGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    versionCard: {
        flex: 1,
        minWidth: 130,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        gap: 4,
    },
    versionCardSelected: {
        backgroundColor: theme.colors.surfaceSelected,
        borderColor: theme.colors.accent,
    },
    versionCardTop: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    versionCardTitle: {
        fontSize: 14,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    versionCardTitleSelected: {
        color: theme.colors.text,
    },
    versionCardHint: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        paddingLeft: 26,
        ...Typography.default(),
    },
    inputBox: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: theme.colors.input.background,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        paddingHorizontal: 12,
        minHeight: 42,
        gap: 6,
    },
    textInput: {
        flex: 1,
        minWidth: 0,
        fontSize: 14,
        color: theme.colors.input.text,
        paddingVertical: 8,
        ...Typography.mono(),
    },
    inputIconButton: {
        width: 30,
        height: 30,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    modelList: {
        gap: 8,
    },
    modelCard: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    modelCardSelected: {
        backgroundColor: theme.colors.surfaceSelected,
        borderColor: theme.colors.accent,
    },
    modelIconBox: {
        width: 36,
        height: 36,
        borderRadius: 10,
        backgroundColor: theme.colors.surfaceHigh,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    modelIconBoxSelected: {
        backgroundColor: theme.colors.surface,
    },
    modelBody: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    modelTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
    },
    modelTitle: {
        fontSize: 14,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    recommendBadge: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 5,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    recommendBadgeText: {
        fontSize: 11,
        color: theme.colors.accent,
        ...Typography.default('semiBold'),
    },
    modelSubtitle: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    modelResourceId: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
    activeModelPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.accent,
        flexShrink: 0,
    },
    activeModelPillText: {
        fontSize: 12,
        color: theme.colors.accent,
        ...Typography.default('semiBold'),
    },
    advancedSection: {
        gap: 10,
    },
    advancedToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 8,
    },
    advancedToggleText: {
        fontSize: 13,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    advancedBody: {
        gap: 12,
        padding: 12,
        borderRadius: 10,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    sectionDivider: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.colors.divider,
    },
    speedTestBlock: {
        gap: 10,
    },
    speedTestHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
    },
    primaryActionButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: 10,
        backgroundColor: theme.colors.button.primary.background,
        flexShrink: 0,
    },
    primaryActionButtonDisabled: {
        opacity: 0.55,
    },
    primaryActionButtonText: {
        fontSize: 14,
        color: theme.colors.button.primary.tint,
        ...Typography.default('semiBold'),
    },
    speedTestResultBox: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 10,
        borderWidth: 1,
    },
    speedTestResultSuccess: {
        backgroundColor: theme.colors.surfaceHigh,
        borderColor: theme.colors.success,
    },
    speedTestResultError: {
        backgroundColor: theme.colors.box.error.background,
        borderColor: theme.colors.box.error.border,
    },
    speedTestResultText: {
        flex: 1,
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default(),
    },
    surfacePressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
}));
