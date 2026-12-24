import * as React from 'react';
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    TextInput,
    View,
    useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { v4 as uuid } from 'uuid';
import {
    buildBlankStewardBotDefaults,
    listStewardBotTemplateCategories,
    listStewardBotTemplates,
    normalizeStewardBotSkillScope,
    toLegacyStewardBotAvatar,
    type GoalAuthorAgent,
    type StewardBotMascot as StewardBotAvatarKind,
    type StewardBotSkillScope,
    type StewardBotSpecialistTemplate,
    type StewardBotSummary,
    type StewardBotTemplateCategory,
} from '@slopus/happy-wire';
import { Text } from '@/components/StyledText';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { CodingAgentIcon } from '@/components/codingAgents/CodingAgentIcon';
import { SettingsSelect } from '@/components/settings/SettingsSelect';
import { machineCreateStewardBot } from '@/sync/ops';
import { useAllMachines } from '@/sync/storage';
import { getCurrentLanguage, t } from '@/text';
import { BotSkillScopeEditor } from './BotSkillScopeEditor';
import { STEWARD_BOT_SELECTABLE_AVATARS, StewardBotAvatar } from './StewardBotAvatar';
import { getStewardBotDriverLabel, notifyStewardBotsChanged } from './stewardBotUtils';
import { useStewardBotModelOptions } from './useStewardBotModelOptions';

export interface BotTemplateGalleryModalProps {
    visible: boolean;
    machineId: string | null;
    supportsStewardBots: boolean;
    existingBots: readonly StewardBotSummary[];
    onBotCreated: (bot: StewardBotSummary) => void;
    onOpenExistingBot: (bot: StewardBotSummary) => void;
    onClose: () => void;
}

type CategoryFilter = 'all' | StewardBotTemplateCategory;

const ENGINE_OPTIONS: ReadonlyArray<{ id: GoalAuthorAgent; label: string }> = [
    { id: 'antigravity', label: 'Antigravity' },
    { id: 'codex', label: 'Codex' },
    { id: 'claude', label: 'Claude' },
];

function isCreateRpcUnavailable(error: string | undefined): boolean {
    if (!error) return false;
    return /rpc method not available|method not found|unknown method|not registered|rpc call failed/i.test(error);
}

/**
 * Orca-aligned two-column Bot template gallery + "+ Blank Bot" creator.
 * Desktop (>=720px): master template list on the left, live preview or blank form on the right.
 * Mobile (<720px): single-column list with clean drill-in detail / blank creator view.
 */
export const BotTemplateGalleryModal = React.memo(function BotTemplateGalleryModal({
    visible,
    machineId,
    supportsStewardBots,
    existingBots,
    onBotCreated,
    onOpenExistingBot,
    onClose,
}: BotTemplateGalleryModalProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();
    const insets = useSafeAreaInsets();
    const isWide = windowWidth >= 720;

    const language = getCurrentLanguage();
    const categories = React.useMemo(() => listStewardBotTemplateCategories(language), [language]);
    const templates = React.useMemo(() => listStewardBotTemplates(language), [language]);
    const blankDefaults = React.useMemo(() => buildBlankStewardBotDefaults(language), [language]);

    const [query, setQuery] = React.useState('');
    const [category, setCategory] = React.useState<CategoryFilter>('all');
    const [selectedTemplateId, setSelectedTemplateId] = React.useState<string>('arch-reviewer');
    const [blankMode, setBlankMode] = React.useState(false);
    const [mobileView, setMobileView] = React.useState<'list' | 'detail'>('list');

    const [blankName, setBlankName] = React.useState('');
    const [blankAvatar, setBlankAvatar] = React.useState<StewardBotAvatarKind>(blankDefaults.mascot);
    const [blankAgent, setBlankAgent] = React.useState<GoalAuthorAgent>(blankDefaults.defaultAgent);
    const [blankModel, setBlankModel] = React.useState('');
    const [blankEffort, setBlankEffort] = React.useState('');
    const [blankSkillScope, setBlankSkillScope] = React.useState<StewardBotSkillScope>({ mode: 'inherit', allow: [] });
    const [blankMemoryEnabled, setBlankMemoryEnabled] = React.useState(true);
    const [blankAllowDelegation, setBlankAllowDelegation] = React.useState(false);
    const [blankRoleNotes, setBlankRoleNotes] = React.useState('');

    const machines = useAllMachines();
    const machine = React.useMemo(
        () => machines.find((item) => item.id === machineId) ?? null,
        [machines, machineId],
    );
    const supportsSkillIsolation = Boolean(machine?.metadata?.stewardBotSkillIsolation === 1);

    const blankModelCatalog = useStewardBotModelOptions({
        agent: blankAgent,
        machineId,
        selectedModel: blankModel,
        selectedEffort: blankEffort,
        enabled: visible && blankMode,
    });

    const [submittingId, setSubmittingId] = React.useState<string | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const submittingRef = React.useRef(false);
    const submitSeqRef = React.useRef(0);
    const machineIdRef = React.useRef<string | null>(machineId);
    machineIdRef.current = machineId;
    const aliveRef = React.useRef(true);

    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    React.useEffect(() => {
        if (!visible) return;
        setQuery('');
        setCategory('all');
        setSelectedTemplateId(templates[0]?.id ?? 'arch-reviewer');
        setBlankMode(false);
        setMobileView('list');
        setBlankName('');
        setBlankAvatar(blankDefaults.mascot);
        setBlankAgent(blankDefaults.defaultAgent);
        setBlankModel('');
        setBlankEffort('');
        setBlankSkillScope({ mode: 'inherit', allow: [] });
        setBlankMemoryEnabled(true);
        setBlankAllowDelegation(false);
        setBlankRoleNotes('');
        setError(null);
        if (!submittingRef.current) {
            setSubmittingId(null);
        }
    }, [visible, blankDefaults.mascot, blankDefaults.defaultAgent, templates]);

    const hasUnsavedBlankEdits = blankMode && (
        blankName.trim().length > 0
        || blankRoleNotes.trim().length > 0
        || blankModel.length > 0
        || blankEffort.length > 0
        || blankSkillScope.mode !== 'inherit'
        || blankSkillScope.allow.length > 0
        || !blankMemoryEnabled
        || blankAllowDelegation
    );

    const requestClose = React.useCallback((allowDiscard = true) => {
        if (submittingRef.current) return;
        if (!allowDiscard && hasUnsavedBlankEdits) return;
        onClose();
    }, [hasUnsavedBlankEdits, onClose]);

    React.useEffect(() => {
        if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.isComposing) return;
            if (event.key === 'Escape') {
                event.stopPropagation();
                requestClose(false);
            }
        };
        // Bubble phase so nested SettingsSelect popovers (capture phase) consume Escape first.
        window.addEventListener('keydown', onKeyDown, false);
        return () => window.removeEventListener('keydown', onKeyDown, false);
    }, [visible, requestClose]);

    const existingById = React.useMemo(() => {
        const map = new Map<string, StewardBotSummary>();
        for (const bot of existingBots) {
            if (bot.scope === 'global') {
                map.set(bot.botId, bot);
            }
        }
        return map;
    }, [existingBots]);

    const filteredTemplates = React.useMemo(() => {
        const needle = query.trim().toLowerCase();
        return templates.filter(item => {
            if (category !== 'all' && item.category !== category) return false;
            if (!needle) return true;
            return item.name.toLowerCase().includes(needle)
                || item.shortDesc.toLowerCase().includes(needle)
                || item.categoryLabel.toLowerCase().includes(needle);
        });
    }, [category, query, templates]);

    const activeTemplate: StewardBotSpecialistTemplate | null = React.useMemo(() => {
        return filteredTemplates.find(item => item.id === selectedTemplateId)
            ?? filteredTemplates[0]
            ?? templates[0]
            ?? null;
    }, [filteredTemplates, selectedTemplateId, templates]);

    const handleUseTemplate = React.useCallback(async (tpl: StewardBotSpecialistTemplate) => {
        if (submittingRef.current) return;
        const existing = existingById.get(tpl.id);
        if (existing) {
            onClose();
            onOpenExistingBot(existing);
            return;
        }
        if (!machineId || !supportsStewardBots) {
            setError(t('stewardBot.offlineHint'));
            return;
        }
        const targetMachineId = machineId;
        const seq = ++submitSeqRef.current;
        submittingRef.current = true;
        setSubmittingId(tpl.id);
        setError(null);
        try {
            const res = await machineCreateStewardBot(targetMachineId, {
                requestId: uuid(),
                templateId: tpl.id,
                language,
            });
            if (!aliveRef.current || submitSeqRef.current !== seq || machineIdRef.current !== targetMachineId) return;
            if (res.success) {
                notifyStewardBotsChanged();
                onClose();
                onBotCreated(res.bot);
                return;
            }
            if (res.code === 'ALREADY_EXISTS' && res.existing) {
                notifyStewardBotsChanged();
                onClose();
                onOpenExistingBot(res.existing);
                return;
            }
            setError(isCreateRpcUnavailable(res.error) ? t('stewardBot.createRequiresUpdatedCli') : res.error);
        } finally {
            if (submitSeqRef.current === seq) {
                submittingRef.current = false;
                if (aliveRef.current) {
                    setSubmittingId(null);
                }
            }
        }
    }, [existingById, language, machineId, onBotCreated, onClose, onOpenExistingBot, supportsStewardBots]);

    const handleCreateBlank = React.useCallback(async () => {
        if (submittingRef.current) return;
        if (!machineId || !supportsStewardBots) {
            setError(t('stewardBot.offlineHint'));
            return;
        }
        const targetMachineId = machineId;
        const seq = ++submitSeqRef.current;
        submittingRef.current = true;
        setSubmittingId('blank');
        setError(null);
        try {
            const trimmedName = (blankName.trim() || blankDefaults.name).slice(0, 120);
            const trimmedNotes = blankRoleNotes.trim().slice(0, 4000);
            const notesHeading = !language || language.toLowerCase().startsWith('zh')
                ? '## 专属说明'
                : '## Role Notes & Boundaries';
            const customSoul = trimmedNotes
                ? `${blankDefaults.soul}\n\n${notesHeading}\n${trimmedNotes}`
                : blankDefaults.soul;
            const normalizedScope = normalizeStewardBotSkillScope(blankSkillScope);
            const res = await machineCreateStewardBot(targetMachineId, {
                requestId: uuid(),
                name: trimmedName,
                avatar: toLegacyStewardBotAvatar(blankAvatar),
                mascot: blankAvatar,
                defaultAgent: blankAgent,
                ...(blankModel.trim() ? { model: blankModel.trim() } : {}),
                ...(blankEffort.trim() ? { effort: blankEffort.trim() } : {}),
                memoryEnabled: blankMemoryEnabled,
                allowDelegation: blankAgent === 'claude' ? false : blankAllowDelegation,
                skillScope: normalizedScope,
                soul: customSoul,
                memory: blankDefaults.memory,
                language,
            });
            if (!aliveRef.current || submitSeqRef.current !== seq || machineIdRef.current !== targetMachineId) return;
            if (res.success) {
                notifyStewardBotsChanged();
                onClose();
                onBotCreated(res.bot);
                return;
            }
            setError(isCreateRpcUnavailable(res.error) ? t('stewardBot.createRequiresUpdatedCli') : res.error);
        } finally {
            if (submitSeqRef.current === seq) {
                submittingRef.current = false;
                if (aliveRef.current) {
                    setSubmittingId(null);
                }
            }
        }
    }, [
        blankAgent,
        blankAllowDelegation,
        blankAvatar,
        blankDefaults.memory,
        blankDefaults.name,
        blankDefaults.soul,
        blankEffort,
        blankMemoryEnabled,
        blankModel,
        blankName,
        blankRoleNotes,
        blankSkillScope,
        language,
        machineId,
        onBotCreated,
        onClose,
        supportsStewardBots,
    ]);

    if (!visible) return null;

    const availableHeight = Math.max(280, windowHeight - insets.top - insets.bottom - 24);
    const modalHeight = Math.min(640, Math.min(availableHeight, Math.max(280, Math.round(windowHeight * 0.86))));
    const showListPane = isWide || mobileView === 'list';
    const showDetailPane = isWide || mobileView === 'detail';
    const canCreate = Boolean(machineId && supportsStewardBots);

    const renderBlankForm = () => (
        <ScrollView
            style={styles.detailScroll}
            contentContainerStyle={styles.detailContent}
            keyboardShouldPersistTaps="handled"
            testID="steward-bot-blank-form"
        >
            <View style={styles.detailHero}>
                <StewardBotAvatar avatar={blankAvatar} size={52} />
                <View style={styles.detailHeroMeta}>
                    <Text style={styles.detailTitle}>{t('stewardBot.templateBlankTitle')}</Text>
                    <Text style={styles.detailSub}>{t('stewardBot.templateBlankSubtitle')}</Text>
                </View>
            </View>

            <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>{t('stewardBot.botNameLabel')}</Text>
                <TextInput
                    value={blankName}
                    onChangeText={setBlankName}
                    maxLength={120}
                    placeholder={blankDefaults.name}
                    placeholderTextColor={theme.colors.input.placeholder}
                    style={[
                        styles.textInput,
                        {
                            color: theme.colors.input.text,
                            backgroundColor: theme.colors.input.background,
                            borderColor: theme.colors.divider,
                        },
                    ]}
                    testID="steward-bot-blank-name-input"
                />
            </View>

            <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>{t('stewardBot.templateBlankAvatarLabel')}</Text>
                <View style={styles.avatarGrid}>
                    {STEWARD_BOT_SELECTABLE_AVATARS.map(kind => {
                        const selected = blankAvatar === kind;
                        return (
                            <Pressable
                                key={kind}
                                accessibilityRole="button"
                                accessibilityState={{ selected }}
                                onPress={() => setBlankAvatar(kind)}
                                testID={`steward-bot-blank-avatar-${kind}`}
                                style={[
                                    styles.avatarChoice,
                                    {
                                        borderColor: selected ? theme.colors.accent : theme.colors.divider,
                                        backgroundColor: selected ? theme.colors.surfaceSelected : theme.colors.surfaceHigh,
                                    },
                                ]}
                            >
                                <StewardBotAvatar avatar={kind} size={36} />
                            </Pressable>
                        );
                    })}
                </View>
            </View>

            <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>{t('stewardBot.defaultEngineLabel')}</Text>
                <View style={styles.engineRow}>
                    {ENGINE_OPTIONS.map(option => {
                        const selected = blankAgent === option.id;
                        return (
                            <Pressable
                                key={option.id}
                                accessibilityRole="button"
                                accessibilityState={{ selected }}
                                onPress={() => {
                                    if (blankAgent !== option.id) {
                                        setBlankAgent(option.id);
                                        setBlankModel('');
                                        setBlankEffort('');
                                        if (option.id === 'claude') {
                                            setBlankAllowDelegation(false);
                                        }
                                    }
                                }}
                                testID={`steward-bot-blank-engine-${option.id}`}
                                style={[
                                    styles.engineChip,
                                    {
                                        borderColor: selected ? theme.colors.accent : theme.colors.divider,
                                        backgroundColor: selected ? theme.colors.surfaceSelected : theme.colors.surfaceHigh,
                                    },
                                ]}
                            >
                                <CodingAgentIcon agent={option.id} size={14} />
                                <Text style={[styles.engineChipText, selected && { color: theme.colors.text }]}>
                                    {option.label}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>
            </View>

            <View style={styles.fieldBlock}>
                <View style={styles.fieldLabelRow}>
                    <Text style={styles.fieldLabel}>{t('stewardBot.modelLabel')} / {t('stewardBot.effortLabel')}</Text>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('stewardBot.refreshCatalog')}
                        disabled={!blankModelCatalog.canRefresh || blankModelCatalog.loading || submittingId !== null}
                        onPress={() => { void blankModelCatalog.refresh().catch(() => {}); }}
                        testID="steward-bot-blank-model-refresh"
                        style={({ pressed }) => [
                            styles.inlineRefreshBtn,
                            {
                                backgroundColor: pressed ? theme.colors.surfacePressed : 'transparent',
                                opacity: (!blankModelCatalog.canRefresh || blankModelCatalog.loading || submittingId !== null) ? 0.45 : 1,
                            },
                        ]}
                    >
                        {blankModelCatalog.loading ? (
                            <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        ) : (
                            <Ionicons name="refresh-outline" size={14} color={theme.colors.textSecondary} />
                        )}
                        <Text style={styles.inlineRefreshText}>{t('stewardBot.refreshCatalog')}</Text>
                    </Pressable>
                </View>
                <View style={styles.selectPairRow}>
                    <View style={styles.selectPairItem}>
                        <Text style={styles.subFieldLabel}>{t('stewardBot.modelLabel')}</Text>
                        <SettingsSelect
                            value={blankModel}
                            options={blankModelCatalog.modelOptions}
                            displayLabel={blankModelCatalog.modelDisplayLabel}
                            onChange={(nextModel) => {
                                setBlankModel(nextModel);
                                setBlankEffort('');
                            }}
                            accessibilityLabel={t('stewardBot.modelLabel')}
                            title={t('stewardBot.modelLabel')}
                            size="compact"
                            align="left"
                            maxTriggerWidth={280}
                            disabled={submittingId !== null}
                            testID="steward-bot-blank-model-select"
                        />
                    </View>
                    <View style={styles.selectPairItem}>
                        <Text style={styles.subFieldLabel}>{t('stewardBot.effortLabel')}</Text>
                        <SettingsSelect
                            value={blankEffort}
                            options={blankModelCatalog.effortOptions}
                            displayLabel={blankModelCatalog.effortDisplayLabel}
                            onChange={setBlankEffort}
                            accessibilityLabel={t('stewardBot.effortLabel')}
                            title={t('stewardBot.effortLabel')}
                            size="compact"
                            align="left"
                            maxTriggerWidth={200}
                            disabled={submittingId !== null}
                            testID="steward-bot-blank-effort-select"
                        />
                    </View>
                </View>
                {blankModelCatalog.loading && blankModelCatalog.modelOptions.length <= 1 ? (
                    <Text style={styles.subFieldHint}>{t('stewardBot.modelCatalogLoading')}</Text>
                ) : blankModelCatalog.error ? (
                    <Text style={styles.subFieldHint}>{t('stewardBot.modelCatalogUnavailable')}</Text>
                ) : null}
            </View>

            <BotSkillScopeEditor
                machineId={machineId}
                supportsSkillIsolation={supportsSkillIsolation}
                value={blankSkillScope}
                onChange={setBlankSkillScope}
                disabled={submittingId !== null}
                testIDPrefix="steward-bot-blank-skill-scope"
            />

            <View
                style={[
                    styles.toggleCard,
                    {
                        backgroundColor: theme.colors.surfaceHigh,
                        borderColor: theme.colors.divider,
                    },
                ]}
            >
                <View style={styles.toggleRow}>
                    <View style={styles.toggleMeta}>
                        <Text style={styles.toggleTitle}>{t('stewardBot.memoryEnabledLabel')}</Text>
                        <Text style={styles.subFieldHint}>
                            {blankMemoryEnabled ? t('stewardBot.memoryEnabledHint') : t('stewardBot.memoryDisabledHint')}
                        </Text>
                    </View>
                    <Switch
                        value={blankMemoryEnabled}
                        onValueChange={setBlankMemoryEnabled}
                        disabled={submittingId !== null}
                        testID="steward-bot-blank-memory-switch"
                    />
                </View>
                <View style={[styles.toggleRow, styles.toggleRowBorder, { borderTopColor: theme.colors.divider }]}>
                    <View style={styles.toggleMeta}>
                        <Text style={styles.toggleTitle}>{t('stewardBot.allowDelegationLabel')}</Text>
                        <Text style={styles.subFieldHint}>
                            {blankAgent === 'claude'
                                ? t('stewardBot.allowDelegationClaudeHint')
                                : t('stewardBot.allowDelegationHint')}
                        </Text>
                    </View>
                    <Switch
                        value={blankAgent === 'claude' ? false : blankAllowDelegation}
                        onValueChange={setBlankAllowDelegation}
                        disabled={submittingId !== null || blankAgent === 'claude'}
                        testID="steward-bot-blank-delegation-switch"
                    />
                </View>
            </View>

            <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>{t('stewardBot.templateBlankNotesLabel')}</Text>
                <TextInput
                    multiline
                    maxLength={4000}
                    value={blankRoleNotes}
                    onChangeText={setBlankRoleNotes}
                    placeholder={t('stewardBot.templateBlankNotesPlaceholder')}
                    placeholderTextColor={theme.colors.input.placeholder}
                    style={[
                        styles.notesInput,
                        {
                            color: theme.colors.input.text,
                            backgroundColor: theme.colors.input.background,
                            borderColor: theme.colors.divider,
                        },
                    ]}
                    testID="steward-bot-blank-notes-input"
                />
            </View>

            <Pressable
                accessibilityRole="button"
                disabled={!canCreate || submittingId !== null}
                onPress={() => { void handleCreateBlank(); }}
                testID="steward-bot-blank-submit"
                style={({ pressed }) => [
                    styles.primaryBtn,
                    {
                        backgroundColor: theme.colors.button.primary.background,
                        opacity: (!canCreate || submittingId !== null) ? 0.5 : pressed ? 0.85 : 1,
                    },
                ]}
            >
                {submittingId === 'blank' ? (
                    <ActivityIndicator size="small" color={theme.colors.button.primary.tint} />
                ) : (
                    <Text style={[styles.primaryBtnText, { color: theme.colors.button.primary.tint }]}>
                        {t('stewardBot.templateBlankCreateCta')}
                    </Text>
                )}
            </Pressable>
        </ScrollView>
    );

    const renderTemplateDetail = (tpl: StewardBotSpecialistTemplate) => {
        const exists = existingById.has(tpl.id);
        const busy = submittingId === tpl.id;
        return (
            <ScrollView
                style={styles.detailScroll}
                contentContainerStyle={styles.detailContent}
                testID={`steward-bot-template-detail-${tpl.id}`}
            >
                <View style={styles.detailHero}>
                    <StewardBotAvatar avatar={tpl.mascot} size={52} />
                    <View style={styles.detailHeroMeta}>
                        <Text style={styles.detailTitle}>{tpl.name}</Text>
                        <View style={styles.detailEngineRow}>
                            <Text style={styles.detailSub}>{tpl.categoryLabel} · </Text>
                            <CodingAgentIcon agent={tpl.defaultAgent} size={13} />
                            <Text numberOfLines={1} style={styles.detailSub}>
                                {getStewardBotDriverLabel(tpl.defaultAgent)}
                            </Text>
                        </View>
                    </View>
                </View>

                <Text style={styles.detailDesc}>{tpl.shortDesc}</Text>

                <Pressable
                    accessibilityRole="button"
                    disabled={(!exists && !canCreate) || submittingId !== null}
                    onPress={() => { void handleUseTemplate(tpl); }}
                    testID={`steward-bot-template-cta-${tpl.id}`}
                    style={({ pressed }) => [
                        styles.primaryBtn,
                        {
                            backgroundColor: theme.colors.button.primary.background,
                            opacity: ((!exists && !canCreate) || submittingId !== null) ? 0.5 : pressed ? 0.85 : 1,
                        },
                    ]}
                >
                    {busy ? (
                        <ActivityIndicator size="small" color={theme.colors.button.primary.tint} />
                    ) : (
                        <Text style={[styles.primaryBtnText, { color: theme.colors.button.primary.tint }]}>
                            {exists ? t('stewardBot.templateOpenExistingCta') : t('stewardBot.templateUseCta')}
                        </Text>
                    )}
                </Pressable>

                <View
                    style={[
                        styles.previewBubble,
                        {
                            backgroundColor: theme.colors.surfaceHigh,
                            borderColor: theme.colors.divider,
                        },
                    ]}
                >
                    <View style={styles.previewBubbleHead}>
                        <StewardBotAvatar avatar={tpl.mascot} size={20} />
                        <Text style={styles.previewBubbleName}>{tpl.name}</Text>
                        <Text style={styles.previewBubbleHint}>{t('stewardBot.templateInItsChat')}</Text>
                    </View>
                    <Text style={styles.previewBubbleText}>{tpl.sampleMsg}</Text>
                </View>

                <View style={styles.block}>
                    <Text style={styles.blockTitle}>{t('stewardBot.templateFirstDoTitle')}</Text>
                    <Text style={styles.blockBody}>{tpl.firstDo}</Text>
                </View>

                <View style={styles.block}>
                    <Text style={styles.blockTitle}>{t('stewardBot.templateIncludesTitle')}</Text>
                    <View style={[styles.includesCard, { borderColor: theme.colors.divider, backgroundColor: theme.colors.surfaceHigh }]}>
                        {tpl.includes.map((inc, idx) => (
                            <View
                                key={`${tpl.id}-inc-${idx}`}
                                style={[
                                    styles.includeRow,
                                    idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.divider },
                                ]}
                            >
                                <Ionicons
                                    name={inc.icon as keyof typeof Ionicons.glyphMap}
                                    size={16}
                                    color={theme.colors.accent}
                                    style={styles.includeIcon}
                                />
                                <View style={styles.includeBody}>
                                    <Text style={styles.includeTitle}>{inc.title}</Text>
                                    <Text style={styles.includeDesc}>{inc.desc}</Text>
                                </View>
                            </View>
                        ))}
                    </View>
                </View>
            </ScrollView>
        );
    };

    return (
        <Modal
            transparent
            animationType="fade"
            visible={visible}
            onRequestClose={() => requestClose(false)}
        >
            <KeyboardAvoidingView
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                style={[
                    styles.backdrop,
                    {
                        backgroundColor: theme.colors.modal.backdrop,
                        paddingTop: Math.max(12, insets.top + 8),
                        paddingBottom: Math.max(12, insets.bottom + 8),
                    },
                ]}
            >
                <Pressable
                    style={styles.backdropDismiss}
                    onPress={() => requestClose(false)}
                    testID="steward-bot-template-backdrop"
                />
                <View
                    style={[
                        styles.sheet,
                        {
                            backgroundColor: theme.colors.surface,
                            borderColor: theme.colors.divider,
                            height: modalHeight,
                            maxWidth: isWide ? 860 : 520,
                        },
                    ]}
                    testID="steward-bot-template-modal"
                >
                    <View style={[styles.header, { borderBottomColor: theme.colors.divider }]}>
                        <View style={styles.headerLeft}>
                            {!isWide && mobileView === 'detail' ? (
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={t('stewardBot.templateBackToList')}
                                    onPress={() => {
                                        setMobileView('list');
                                        setBlankMode(false);
                                    }}
                                    testID="steward-bot-template-back"
                                    style={({ pressed }) => [styles.iconBtn, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                                >
                                    <Ionicons name="chevron-back" size={18} color={theme.colors.text} />
                                </Pressable>
                            ) : null}
                            <Text numberOfLines={1} style={styles.title}>{t('stewardBot.templateGalleryTitle')}</Text>
                        </View>
                        <View style={styles.headerRight}>
                            <Pressable
                                accessibilityRole="button"
                                onPress={() => {
                                    setError(null);
                                    if (blankMode) {
                                        setBlankMode(false);
                                        if (!isWide) setMobileView('list');
                                    } else {
                                        setBlankMode(true);
                                        if (!isWide) setMobileView('detail');
                                    }
                                }}
                                testID="steward-bot-open-blank"
                                style={({ pressed }) => [
                                    styles.blankToggleBtn,
                                    {
                                        borderColor: blankMode ? theme.colors.accent : theme.colors.divider,
                                        backgroundColor: blankMode
                                            ? theme.colors.surfaceSelected
                                            : pressed
                                                ? theme.colors.surfacePressed
                                                : theme.colors.surfaceHigh,
                                    },
                                ]}
                            >
                                <Ionicons
                                    name={blankMode ? 'grid-outline' : 'add'}
                                    size={14}
                                    color={blankMode ? theme.colors.accent : theme.colors.text}
                                />
                                <Text style={[styles.blankToggleText, blankMode && { color: theme.colors.accent }]}>
                                    {blankMode ? t('stewardBot.templateBrowseList') : t('stewardBot.templateBlankButton')}
                                </Text>
                            </Pressable>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('stewardBot.pickerCancel')}
                                onPress={() => requestClose(true)}
                                testID="steward-bot-template-close"
                                style={({ pressed }) => [styles.iconBtn, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                            >
                                <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
                            </Pressable>
                        </View>
                    </View>

                    {!canCreate ? (
                        <View style={[styles.noticeBanner, { backgroundColor: theme.colors.surfaceHigh, borderBottomColor: theme.colors.divider }]}>
                            <Ionicons name="information-circle-outline" size={15} color={theme.colors.textSecondary} />
                            <Text style={styles.noticeText}>{t('stewardBot.offlineHint')}</Text>
                        </View>
                    ) : null}

                    {error ? (
                        <View style={[styles.errorBanner, { backgroundColor: theme.colors.surfaceHigh, borderBottomColor: theme.colors.divider }]}>
                            <Text style={styles.errorText} testID="steward-bot-template-error">{error}</Text>
                        </View>
                    ) : null}

                    <View style={[styles.body, isWide && styles.bodyWide]}>
                        {showListPane ? (
                            <View
                                testID="steward-bot-template-left-pane"
                                style={[
                                    styles.leftPane,
                                    isWide && [styles.leftPaneWide, { borderRightColor: theme.colors.divider }],
                                ]}
                            >
                                <View style={[styles.searchBox, { backgroundColor: theme.colors.input.background, borderColor: theme.colors.divider }]}>
                                    <Ionicons name="search-outline" size={15} color={theme.colors.textSecondary} />
                                    <TextInput
                                        value={query}
                                        onChangeText={setQuery}
                                        placeholder={t('stewardBot.templateSearchPlaceholder')}
                                        placeholderTextColor={theme.colors.input.placeholder}
                                        style={[styles.searchInput, { color: theme.colors.input.text }]}
                                        testID="steward-bot-template-search"
                                    />
                                </View>

                                <ScrollView
                                    horizontal
                                    showsHorizontalScrollIndicator={false}
                                    style={styles.catScroll}
                                    contentContainerStyle={styles.catRow}
                                >
                                    <Pressable
                                        accessibilityRole="button"
                                        accessibilityState={{ selected: category === 'all' }}
                                        onPress={() => setCategory('all')}
                                        testID="steward-bot-template-cat-all"
                                        style={[
                                            styles.catPill,
                                            category === 'all'
                                                ? { backgroundColor: theme.colors.button.primary.background, borderColor: theme.colors.button.primary.background }
                                                : { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.catPillText,
                                                { color: category === 'all' ? theme.colors.button.primary.tint : theme.colors.textSecondary },
                                            ]}
                                        >
                                            {t('stewardBot.templateCategoryAll')}
                                        </Text>
                                    </Pressable>
                                    {categories.map(cat => {
                                        const active = category === cat.id;
                                        return (
                                            <Pressable
                                                key={cat.id}
                                                accessibilityRole="button"
                                                accessibilityState={{ selected: active }}
                                                onPress={() => setCategory(cat.id)}
                                                testID={`steward-bot-template-cat-${cat.id}`}
                                                style={[
                                                    styles.catPill,
                                                    active
                                                        ? { backgroundColor: theme.colors.button.primary.background, borderColor: theme.colors.button.primary.background }
                                                        : { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider },
                                                ]}
                                            >
                                                <Text
                                                    style={[
                                                        styles.catPillText,
                                                        { color: active ? theme.colors.button.primary.tint : theme.colors.textSecondary },
                                                    ]}
                                                >
                                                    {cat.label}
                                                </Text>
                                            </Pressable>
                                        );
                                    })}
                                </ScrollView>

                                <ScrollView
                                    style={styles.tplList}
                                    contentContainerStyle={styles.tplListContent}
                                    keyboardShouldPersistTaps="handled"
                                >
                                    {filteredTemplates.length === 0 ? (
                                        <View style={styles.emptyBox}>
                                            <Text style={styles.emptyText}>{t('stewardBot.templateSearchEmpty')}</Text>
                                        </View>
                                    ) : (
                                        filteredTemplates.map(tpl => {
                                            const selected = !blankMode && activeTemplate?.id === tpl.id;
                                            const exists = existingById.has(tpl.id);
                                            const busy = submittingId === tpl.id;
                                            return (
                                                <Pressable
                                                    key={tpl.id}
                                                    accessibilityRole="button"
                                                    accessibilityState={{ selected }}
                                                    onPress={() => {
                                                        setBlankMode(false);
                                                        setSelectedTemplateId(tpl.id);
                                                        setError(null);
                                                        if (!isWide) setMobileView('detail');
                                                    }}
                                                    testID={`steward-bot-template-row-${tpl.id}`}
                                                    style={({ pressed }) => [
                                                        styles.tplRow,
                                                        {
                                                            backgroundColor: selected
                                                                ? theme.colors.surfaceSelected
                                                                : pressed
                                                                    ? theme.colors.surfacePressed
                                                                    : 'transparent',
                                                            borderColor: selected ? theme.colors.divider : 'transparent',
                                                        },
                                                    ]}
                                                >
                                                    <StewardBotAvatar avatar={tpl.mascot} size={38} />
                                                    <View style={styles.tplRowInfo}>
                                                        <View style={styles.tplRowTitleWrap}>
                                                            <Text numberOfLines={1} style={styles.tplRowName}>{tpl.name}</Text>
                                                            <View
                                                                style={[
                                                                    styles.badgePill,
                                                                    {
                                                                        backgroundColor: theme.colors.surfaceHigh,
                                                                        borderColor: tpl.optional ? theme.colors.divider : theme.colors.accent,
                                                                    },
                                                                ]}
                                                            >
                                                                <Text
                                                                    numberOfLines={1}
                                                                    style={[
                                                                        styles.badgePillText,
                                                                        { color: tpl.optional ? theme.colors.textSecondary : theme.colors.accent },
                                                                    ]}
                                                                >
                                                                    {tpl.badge}
                                                                </Text>
                                                            </View>
                                                        </View>
                                                        <Text numberOfLines={1} style={styles.tplRowDesc}>{tpl.shortDesc}</Text>
                                                    </View>
                                                    <Pressable
                                                        accessibilityRole="button"
                                                        disabled={(!exists && !canCreate) || submittingId !== null}
                                                        onPress={event => {
                                                            event?.stopPropagation?.();
                                                            void handleUseTemplate(tpl);
                                                        }}
                                                        testID={`steward-bot-template-quick-${tpl.id}`}
                                                        style={({ pressed }) => [
                                                            styles.quickBtn,
                                                            {
                                                                borderColor: theme.colors.divider,
                                                                backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surfaceHigh,
                                                                opacity: ((!exists && !canCreate) || submittingId !== null) ? 0.5 : 1,
                                                            },
                                                        ]}
                                                    >
                                                        {busy ? (
                                                            <ActivityIndicator size="small" color={theme.colors.accent} />
                                                        ) : (
                                                            <Text style={styles.quickBtnText}>
                                                                {exists ? t('stewardBot.templateActionOpen') : t('stewardBot.templateActionUse')}
                                                            </Text>
                                                        )}
                                                    </Pressable>
                                                </Pressable>
                                            );
                                        })
                                    )}
                                </ScrollView>
                            </View>
                        ) : null}

                        {showDetailPane ? (
                            <View
                                testID="steward-bot-template-right-pane"
                                style={[styles.rightPane, isWide && styles.rightPaneWide]}
                            >
                                {blankMode
                                    ? renderBlankForm()
                                    : activeTemplate
                                        ? renderTemplateDetail(activeTemplate)
                                        : null}
                            </View>
                        ) : null}
                    </View>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    backdrop: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
    },
    backdropDismiss: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
    },
    sheet: {
        width: '100%',
        borderRadius: 16,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },
    header: {
        height: 52,
        flexShrink: 0,
        paddingHorizontal: 14,
        borderBottomWidth: StyleSheet.hairlineWidth,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    headerLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minWidth: 0,
        flex: 1,
    },
    headerRight: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexShrink: 0,
    },
    title: {
        flexShrink: 1,
        fontSize: 16,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    blankToggleBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
    },
    blankToggleText: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    iconBtn: {
        width: 30,
        height: 30,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    noticeBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    noticeText: {
        flex: 1,
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    errorBanner: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    errorText: {
        fontSize: 12,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
    body: {
        flex: 1,
        minHeight: 0,
    },
    bodyWide: {
        flexDirection: 'row',
    },
    leftPane: {
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        padding: 12,
        gap: 10,
    },
    leftPaneWide: {
        flex: 54,
        minWidth: 0,
        borderRightWidth: StyleSheet.hairlineWidth,
    },
    rightPane: {
        flex: 1,
        minHeight: 0,
        minWidth: 0,
    },
    rightPaneWide: {
        flex: 46,
        minWidth: 0,
    },
    searchBox: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
    },
    searchInput: {
        flex: 1,
        minWidth: 0,
        fontSize: 13,
        padding: 0,
        ...(Platform.OS === 'web' ? ({ outlineStyle: 'none', outlineWidth: 0 } as any) : {}),
        ...Typography.default(),
    },
    catScroll: {
        flexGrow: 0,
        flexShrink: 0,
    },
    catRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingVertical: 1,
    },
    catPill: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
    },
    catPillText: {
        fontSize: 11.5,
        ...Typography.default('semiBold'),
    },
    tplList: {
        flex: 1,
        minHeight: 0,
    },
    tplListContent: {
        gap: 4,
        paddingBottom: 6,
    },
    tplRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 9,
        paddingVertical: 9,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
    },
    tplRowInfo: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    tplRowTitleWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minWidth: 0,
    },
    tplRowName: {
        flexShrink: 1,
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    badgePill: {
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        flexShrink: 0,
    },
    badgePillText: {
        fontSize: 10,
        ...Typography.default('semiBold'),
    },
    tplRowDesc: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    quickBtn: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 7,
        borderWidth: StyleSheet.hairlineWidth,
        flexShrink: 0,
        minWidth: 44,
        alignItems: 'center',
    },
    quickBtnText: {
        fontSize: 11.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    emptyBox: {
        paddingVertical: 28,
        alignItems: 'center',
    },
    emptyText: {
        fontSize: 12.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    detailScroll: {
        flex: 1,
        minHeight: 0,
    },
    detailContent: {
        padding: 16,
        gap: 14,
    },
    detailHero: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    detailHeroMeta: {
        flex: 1,
        minWidth: 0,
        gap: 3,
    },
    detailTitle: {
        fontSize: 16.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    detailEngineRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    detailSub: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        flexShrink: 1,
        ...Typography.default(),
    },
    detailDesc: {
        fontSize: 13,
        lineHeight: 19,
        color: theme.colors.text,
        ...Typography.default(),
    },
    primaryBtn: {
        width: '100%',
        minHeight: 40,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 14,
        paddingVertical: 9,
    },
    primaryBtnText: {
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    previewBubble: {
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 12,
        gap: 6,
    },
    previewBubbleHead: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    previewBubbleName: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    previewBubbleHint: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    previewBubbleText: {
        fontSize: 12.5,
        lineHeight: 18.5,
        color: theme.colors.text,
        ...Typography.default(),
    },
    block: {
        gap: 6,
    },
    blockTitle: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    blockBody: {
        fontSize: 12.5,
        lineHeight: 19,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    includesCard: {
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 12,
        paddingVertical: 2,
    },
    includeRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 9,
        paddingVertical: 9,
    },
    includeIcon: {
        marginTop: 1,
        flexShrink: 0,
    },
    includeBody: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    includeTitle: {
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    includeDesc: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    fieldBlock: {
        gap: 6,
    },
    fieldLabel: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    textInput: {
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 11,
        paddingVertical: 9,
        fontSize: 13.5,
        ...Typography.default(),
    },
    notesInput: {
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 11,
        paddingVertical: 9,
        minHeight: 74,
        textAlignVertical: 'top',
        fontSize: 13,
        lineHeight: 18,
        ...Typography.default(),
    },
    avatarGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    avatarChoice: {
        padding: 4,
        borderRadius: 12,
        borderWidth: 1.5,
    },
    engineRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    engineChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
    },
    engineChipText: {
        fontSize: 12.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    fieldLabelRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    inlineRefreshBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
    },
    inlineRefreshText: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    selectPairRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 10,
    },
    selectPairItem: {
        flex: 1,
        minWidth: 160,
        gap: 4,
    },
    subFieldLabel: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    subFieldHint: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    toggleCard: {
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 11,
        paddingVertical: 2,
    },
    toggleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingVertical: 9,
    },
    toggleRowBorder: {
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    toggleMeta: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    toggleTitle: {
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
}));
