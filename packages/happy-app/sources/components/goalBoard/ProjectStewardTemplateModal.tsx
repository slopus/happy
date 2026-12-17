import * as React from 'react';
import {
    ActivityIndicator,
    Pressable,
    ScrollView,
    Text,
    TextInput,
    View,
    useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    PROJECT_STEWARD_TEMPLATES,
    type GoalAuthorAgent,
    type ProjectStewardTemplateId,
} from '@slopus/happy-wire';
import { DesktopDialogFrame } from '@/components/DesktopDialogFrame';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { GoalBoardButton as Button } from './GoalBoardButton';

export interface ProjectStewardLaunchRequest {
    templateId: ProjectStewardTemplateId;
    agent: GoalAuthorAgent;
    engineeringPath?: string;
}

export interface ProjectStewardTemplateModalProps {
    visible: boolean;
    scopeTitle: string;
    scopePath: string;
    initialEngineeringPath?: string;
    defaultAgent: GoalAuthorAgent;
    busy?: boolean;
    error?: string | null;
    onClose: () => void;
    onLaunch: (request: ProjectStewardLaunchRequest) => void | Promise<void>;
}

type TemplateVisual = {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    titleKey:
        | 'projectGoals.stewardTemplateMultiModelTitle'
        | 'projectGoals.stewardTemplateStagedTitle'
        | 'projectGoals.stewardTemplateBlankTitle';
    summaryKey:
        | 'projectGoals.stewardTemplateMultiModelSummary'
        | 'projectGoals.stewardTemplateStagedSummary'
        | 'projectGoals.stewardTemplateBlankSummary';
    firstKey:
        | 'projectGoals.stewardTemplateMultiModelFirst'
        | 'projectGoals.stewardTemplateStagedFirst'
        | 'projectGoals.stewardTemplateBlankFirst';
    previewKey:
        | 'projectGoals.stewardTemplateMultiModelPreview'
        | 'projectGoals.stewardTemplateStagedPreview'
        | 'projectGoals.stewardTemplateBlankPreview';
    capabilities: readonly (
        | 'projectGoals.stewardTemplateMultiModelCap1'
        | 'projectGoals.stewardTemplateMultiModelCap2'
        | 'projectGoals.stewardTemplateMultiModelCap3'
        | 'projectGoals.stewardTemplateStagedCap1'
        | 'projectGoals.stewardTemplateStagedCap2'
        | 'projectGoals.stewardTemplateStagedCap3'
        | 'projectGoals.stewardTemplateBlankCap1'
        | 'projectGoals.stewardTemplateBlankCap2'
        | 'projectGoals.stewardTemplateBlankCap3'
    )[];
};

const TEMPLATE_VISUALS: Record<ProjectStewardTemplateId, TemplateVisual> = {
    'multi-model-dev': {
        icon: 'git-network-outline',
        titleKey: 'projectGoals.stewardTemplateMultiModelTitle',
        summaryKey: 'projectGoals.stewardTemplateMultiModelSummary',
        firstKey: 'projectGoals.stewardTemplateMultiModelFirst',
        previewKey: 'projectGoals.stewardTemplateMultiModelPreview',
        capabilities: [
            'projectGoals.stewardTemplateMultiModelCap1',
            'projectGoals.stewardTemplateMultiModelCap2',
            'projectGoals.stewardTemplateMultiModelCap3',
        ],
    },
    'staged-creation': {
        icon: 'film-outline',
        titleKey: 'projectGoals.stewardTemplateStagedTitle',
        summaryKey: 'projectGoals.stewardTemplateStagedSummary',
        firstKey: 'projectGoals.stewardTemplateStagedFirst',
        previewKey: 'projectGoals.stewardTemplateStagedPreview',
        capabilities: [
            'projectGoals.stewardTemplateStagedCap1',
            'projectGoals.stewardTemplateStagedCap2',
            'projectGoals.stewardTemplateStagedCap3',
        ],
    },
    blank: {
        icon: 'sparkles-outline',
        titleKey: 'projectGoals.stewardTemplateBlankTitle',
        summaryKey: 'projectGoals.stewardTemplateBlankSummary',
        firstKey: 'projectGoals.stewardTemplateBlankFirst',
        previewKey: 'projectGoals.stewardTemplateBlankPreview',
        capabilities: [
            'projectGoals.stewardTemplateBlankCap1',
            'projectGoals.stewardTemplateBlankCap2',
            'projectGoals.stewardTemplateBlankCap3',
        ],
    },
};

const EXECUTOR_OPTIONS: ReadonlyArray<{ id: GoalAuthorAgent; label: string }> = [
    { id: 'codex', label: 'Codex' },
    { id: 'antigravity', label: 'Antigravity' },
    { id: 'claude', label: 'Claude' },
];

export function ProjectStewardTemplateModal(props: ProjectStewardTemplateModalProps) {
    const {
        visible,
        scopeTitle,
        scopePath,
        initialEngineeringPath,
        defaultAgent,
        busy = false,
        error,
        onClose,
        onLaunch,
    } = props;
    const { theme } = useUnistyles();
    const { width, height } = useWindowDimensions();
    const wide = width >= 760;

    const [selectedId, setSelectedId] = React.useState<ProjectStewardTemplateId>('multi-model-dev');
    const [selectedAgent, setSelectedAgent] = React.useState<GoalAuthorAgent>(defaultAgent);
    const [agentTouched, setAgentTouched] = React.useState(false);
    const [engineeringPath, setEngineeringPath] = React.useState(initialEngineeringPath ?? '');
    const [confirmDiscard, setConfirmDiscard] = React.useState(false);
    // Reserve space for DesktopDialogFrame header (~54px), optional discard bar, bounded 2-line error (~56px),
    // and sticky footer (~68px) inside 86% dialog maxHeight so the footer CTA is never clipped even at 1280x360.
    const chromeHeight = 132 + (confirmDiscard ? 56 : 0) + (error ? 62 : 0);
    const bodyMaxHeight = Math.min(540, Math.max(0, Math.floor(height * 0.86) - chromeHeight));
    const wasVisibleRef = React.useRef(false);
    const prevScopePathRef = React.useRef(scopePath);
    const baselineTemplateIdRef = React.useRef<ProjectStewardTemplateId>('multi-model-dev');
    const baselineAgentRef = React.useRef<GoalAuthorAgent>(defaultAgent);
    const baselineEngineeringPathRef = React.useRef((initialEngineeringPath ?? '').trim());

    // Only reset modal state when newly opening or switching to a different project/feature scope,
    // never wiping an in-progress engineeringPath or executor edit during background prop refreshes.
    React.useEffect(() => {
        const justOpened = visible && !wasVisibleRef.current;
        const scopeChanged = visible && prevScopePathRef.current !== scopePath;
        wasVisibleRef.current = visible;
        prevScopePathRef.current = scopePath;
        if (!visible) {
            setConfirmDiscard(false);
            return;
        }
        if (!justOpened && !scopeChanged) return;
        setSelectedId('multi-model-dev');
        setSelectedAgent(defaultAgent);
        setAgentTouched(false);
        setEngineeringPath(initialEngineeringPath ?? '');
        baselineTemplateIdRef.current = 'multi-model-dev';
        baselineAgentRef.current = defaultAgent;
        baselineEngineeringPathRef.current = (initialEngineeringPath ?? '').trim();
        setConfirmDiscard(false);
    }, [visible, scopePath, initialEngineeringPath, defaultAgent]);

    // Compare actual current field values against opening baseline so clicking the already-selected
    // executor never triggers a false dirty warning, while switching template/executor/path is protected.
    const hasUnsavedEdit =
        selectedId !== baselineTemplateIdRef.current
        || selectedAgent !== baselineAgentRef.current
        || engineeringPath.trim() !== baselineEngineeringPathRef.current;

    // Single unified close path for DesktopDialogFrame (Escape via Modal onRequestClose, backdrop tap, header X).
    const requestClose = React.useCallback(() => {
        if (busy) return;
        if (hasUnsavedEdit) {
            setConfirmDiscard(true);
            return;
        }
        setConfirmDiscard(false);
        onClose();
    }, [busy, hasUnsavedEdit, onClose]);

    const activeTemplate = React.useMemo(
        () => PROJECT_STEWARD_TEMPLATES.find(item => item.id === selectedId) ?? PROJECT_STEWARD_TEMPLATES[0],
        [selectedId],
    );
    const activeVisual = TEMPLATE_VISUALS[activeTemplate.id];
    const primaryBg = theme.colors.button?.primary?.background ?? theme.colors.textLink;
    const primaryTint = theme.colors.button?.primary?.tint ?? theme.colors.surface;
    const primaryDisabled = theme.colors.button?.primary?.disabled ?? theme.colors.surfaceSelected;

    const handleSelectTemplate = (templateId: ProjectStewardTemplateId) => {
        setSelectedId(templateId);
        if (!agentTouched) {
            if (templateId === baselineTemplateIdRef.current) {
                setSelectedAgent(baselineAgentRef.current);
            } else {
                const meta = PROJECT_STEWARD_TEMPLATES.find(item => item.id === templateId);
                if (meta) setSelectedAgent(meta.recommendedAgent);
            }
        }
    };

    const submit = (templateId: ProjectStewardTemplateId) => {
        if (busy) return;
        setConfirmDiscard(false);
        const trimmed = engineeringPath.trim();
        void onLaunch({
            templateId,
            agent: selectedAgent,
            ...(trimmed ? { engineeringPath: trimmed } : {}),
        });
    };

    const templateList = (
        <View style={[styles.leftCol, !wide && styles.leftColCompact]}>
            <Text style={styles.subtitle}>{t('projectGoals.stewardModalSubtitle')}</Text>
            <View style={styles.templateList}>
                {PROJECT_STEWARD_TEMPLATES.map(item => {
                    const visual = TEMPLATE_VISUALS[item.id];
                    const selected = item.id === activeTemplate.id;
                    return (
                        <Pressable
                            key={item.id}
                            accessibilityRole="button"
                            accessibilityLabel={t(visual.titleKey)}
                            accessibilityState={{ selected }}
                            disabled={busy}
                            onPress={() => handleSelectTemplate(item.id)}
                            testID={`steward-template-item-${item.id}`}
                            style={({ pressed }) => [
                                styles.templateCard,
                                selected && styles.templateCardSelected,
                                pressed && { backgroundColor: theme.colors.surfacePressed },
                            ]}
                        >
                            <View style={[styles.templateIcon, selected && styles.templateIconSelected]}>
                                <Ionicons
                                    name={visual.icon}
                                    size={18}
                                    color={selected ? theme.colors.textLink : theme.colors.textSecondary}
                                />
                            </View>
                            <View style={styles.templateCardText}>
                                <View style={styles.templateTitleRow}>
                                    <Text numberOfLines={1} style={[styles.templateTitle, selected && styles.templateTitleSelected]}>
                                        {t(visual.titleKey)}
                                    </Text>
                                    {item.id === 'multi-model-dev' && (
                                        <View style={styles.badge}>
                                            <Text style={styles.badgeText}>{t('projectGoals.stewardRecommended')}</Text>
                                        </View>
                                    )}
                                </View>
                                <Text numberOfLines={2} style={styles.templateSummary}>
                                    {t(visual.summaryKey)}
                                </Text>
                            </View>
                        </Pressable>
                    );
                })}
            </View>
        </View>
    );

    const previewPane = (
        <View style={styles.rightCol}>
            <View style={styles.previewHero}>
                <View style={styles.previewHeroIcon}>
                    <Ionicons name={activeVisual.icon} size={22} color={theme.colors.textLink} />
                </View>
                <View style={styles.flexOne}>
                    <Text style={styles.previewTitle}>{t(activeVisual.titleKey)}</Text>
                    <Text numberOfLines={1} style={styles.previewScope}>{scopeTitle}</Text>
                </View>
            </View>

            <Text style={styles.previewSummary}>{t(activeVisual.summaryKey)}</Text>

            <View style={styles.chatPreviewCard} testID="steward-template-chat-preview">
                <View style={styles.chatPreviewHeader}>
                    <Ionicons name="chatbubble-ellipses-outline" size={14} color={theme.colors.textLink} />
                    <Text style={styles.chatPreviewHeaderText}>{t('projectGoals.stewardChatPreviewHeader')}</Text>
                </View>
                <Text style={styles.chatPreviewBody}>{t(activeVisual.previewKey)}</Text>
            </View>

            <View style={styles.section}>
                <Text style={styles.sectionTitle}>{t('projectGoals.stewardWhatItDoesFirst')}</Text>
                <Text style={styles.sectionBody}>{t(activeVisual.firstKey)}</Text>
            </View>

            <View style={styles.section}>
                <Text style={styles.sectionTitle}>{t('projectGoals.stewardIncluded')}</Text>
                <View style={styles.capList}>
                    {activeVisual.capabilities.map(capKey => (
                        <View key={capKey} style={styles.capRow}>
                            <Ionicons name="checkmark-circle-outline" size={15} color={theme.colors.textLink} />
                            <Text style={styles.capText}>{t(capKey)}</Text>
                        </View>
                    ))}
                </View>
            </View>

            <View style={styles.section}>
                <Text style={styles.sectionTitle}>{t('projectGoals.stewardExecutor')}</Text>
                <View style={styles.executorRow}>
                    {EXECUTOR_OPTIONS.map(option => {
                        const selected = selectedAgent === option.id;
                        return (
                            <Pressable
                                key={option.id}
                                accessibilityRole="button"
                                accessibilityLabel={option.label}
                                accessibilityState={{ selected }}
                                disabled={busy}
                                onPress={() => {
                                    if (option.id !== selectedAgent) {
                                        setAgentTouched(true);
                                        setSelectedAgent(option.id);
                                    } else {
                                        setAgentTouched(true);
                                    }
                                }}
                                testID={`steward-executor-${option.id}`}
                                style={({ pressed }) => [
                                    styles.executorPill,
                                    selected && styles.executorPillSelected,
                                    pressed && { backgroundColor: theme.colors.surfacePressed },
                                ]}
                            >
                                <Text style={[styles.executorLabel, selected && styles.executorLabelSelected]}>
                                    {option.label}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>
                <Text style={styles.helperText}>{t('projectGoals.stewardExecutorHint')}</Text>
            </View>

            <View style={styles.section}>
                <Text style={styles.sectionTitle}>{t('projectGoals.stewardEngineeringRoot')}</Text>
                <TextInput
                    value={engineeringPath}
                    onChangeText={setEngineeringPath}
                    editable={!busy}
                    placeholder={t('projectGoals.stewardEngineeringRootPlaceholder')}
                    placeholderTextColor={theme.colors.input.placeholder}
                    accessibilityLabel={t('projectGoals.stewardEngineeringRoot')}
                    autoCapitalize="none"
                    autoCorrect={false}
                    maxLength={4096}
                    style={styles.input}
                    testID="steward-engineering-path-input"
                />
                <Text style={styles.helperText}>{t('projectGoals.stewardEngineeringRootHint')}</Text>
            </View>
        </View>
    );

    const footerBar = (
        <View style={styles.footerBar} testID="steward-template-footer">
            {!!error && (
                <View style={styles.errorBox} accessibilityRole="alert" testID="steward-template-error">
                    <Text numberOfLines={2} ellipsizeMode="tail" style={styles.errorText}>{error}</Text>
                </View>
            )}
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('projectGoals.stewardUseTemplate')}
                accessibilityState={{ disabled: busy, busy }}
                disabled={busy}
                onPress={() => submit(activeTemplate.id)}
                testID="steward-template-launch-primary"
                style={({ pressed }) => [
                    styles.primaryCta,
                    { backgroundColor: busy ? primaryDisabled : primaryBg },
                    pressed && !busy && { opacity: 0.9 },
                ]}
            >
                {busy ? (
                    <ActivityIndicator size="small" color={primaryTint} />
                ) : (
                    <Ionicons name="sparkles" size={16} color={primaryTint} />
                )}
                <Text style={[styles.primaryCtaText, { color: primaryTint }]}>
                    {busy ? t('projectGoals.stewardStarting') : t('projectGoals.stewardUseTemplate')}
                </Text>
            </Pressable>
        </View>
    );

    return (
        <DesktopDialogFrame
            visible={visible}
            onClose={requestClose}
            title={t('projectGoals.stewardModalTitle')}
            maxWidth={840}
            testID="project-steward-template-modal"
            headerActions={
                <Button
                    variant="toolbar"
                    label={t('projectGoals.stewardStartBlank')}
                    disabled={busy}
                    onPress={() => submit('blank')}
                    testID="steward-template-quick-blank"
                >
                    <Ionicons name="add-outline" size={15} color={theme.colors.textSecondary} />
                    <Text style={styles.headerActionText}>{t('projectGoals.stewardStartBlank')}</Text>
                </Button>
            }
        >
            {confirmDiscard && (
                <View style={styles.discardBar} accessibilityRole="alert" testID="steward-discard-confirm">
                    <Text style={styles.discardText}>{t('projectGoals.stewardDiscardTitle')}</Text>
                    <View style={styles.discardActions}>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('projectGoals.stewardDiscardKeep')}
                            onPress={() => setConfirmDiscard(false)}
                            testID="steward-discard-keep"
                            style={({ pressed }) => [styles.discardKeepBtn, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                        >
                            <Text style={styles.discardKeepText}>{t('projectGoals.stewardDiscardKeep')}</Text>
                        </Pressable>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('projectGoals.stewardDiscardConfirm')}
                            onPress={() => {
                                setConfirmDiscard(false);
                                onClose();
                            }}
                            testID="steward-discard-confirm-btn"
                            style={({ pressed }) => [styles.discardConfirmBtn, pressed && { opacity: 0.85 }]}
                        >
                            <Text style={styles.discardConfirmText}>{t('projectGoals.stewardDiscardConfirm')}</Text>
                        </Pressable>
                    </View>
                </View>
            )}
            {wide ? (
                <View style={[styles.splitBody, { maxHeight: bodyMaxHeight }]}>
                    <ScrollView style={styles.leftScroll} contentContainerStyle={styles.leftScrollContent}>
                        {templateList}
                    </ScrollView>
                    <ScrollView style={styles.rightScroll} contentContainerStyle={styles.rightScrollContent}>
                        {previewPane}
                    </ScrollView>
                </View>
            ) : (
                <ScrollView style={[styles.compactScroll, { maxHeight: bodyMaxHeight }]} contentContainerStyle={styles.compactScrollContent}>
                    {templateList}
                    <View style={styles.compactDivider} />
                    {previewPane}
                </ScrollView>
            )}
            {footerBar}
        </DesktopDialogFrame>
    );
}

const styles = StyleSheet.create(theme => ({
    splitBody: {
        flexDirection: 'row',
        minHeight: 0,
        flexShrink: 1,
        maxHeight: 540,
    },
    leftScroll: {
        width: 288,
        flexGrow: 0,
        flexShrink: 0,
        borderRightWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
    },
    leftScrollContent: {
        padding: 14,
    },
    rightScroll: {
        flex: 1,
        backgroundColor: theme.colors.surface,
    },
    rightScrollContent: {
        padding: 18,
    },
    compactScroll: {
        minHeight: 0,
        flexShrink: 1,
        maxHeight: 540,
        backgroundColor: theme.colors.surface,
    },
    compactScrollContent: {
        padding: 14,
        gap: 14,
    },
    compactDivider: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.colors.divider,
    },
    leftCol: {
        gap: 12,
    },
    leftColCompact: {
        gap: 10,
    },
    subtitle: {
        fontSize: 12,
        lineHeight: 18,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    templateList: {
        gap: 8,
    },
    templateCard: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        padding: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    templateCardSelected: {
        backgroundColor: theme.colors.surfaceSelected,
        borderColor: theme.colors.textLink,
    },
    templateIcon: {
        width: 34,
        height: 34,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        flexShrink: 0,
    },
    templateIconSelected: {
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.textLink,
    },
    templateCardText: {
        flex: 1,
        minWidth: 0,
        gap: 3,
    },
    templateTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    templateTitle: {
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.text,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    templateTitleSelected: {
        color: theme.colors.textLink,
    },
    templateSummary: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    badge: {
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 999,
        backgroundColor: theme.colors.surfaceSelected,
    },
    badgeText: {
        fontSize: 10,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    rightCol: {
        gap: 14,
    },
    previewHero: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    previewHeroIcon: {
        width: 44,
        height: 44,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.surfaceSelected,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    flexOne: {
        flex: 1,
        minWidth: 0,
    },
    previewTitle: {
        fontSize: 17,
        lineHeight: 23,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    previewScope: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    previewSummary: {
        fontSize: 13,
        lineHeight: 19,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    primaryCta: {
        minHeight: 42,
        borderRadius: 10,
        paddingHorizontal: 14,
        paddingVertical: 10,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
    },
    primaryCtaText: {
        fontSize: 13.5,
        ...Typography.default('semiBold'),
    },
    errorBox: {
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.box.error.background,
    },
    errorText: {
        fontSize: 12,
        lineHeight: 18,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
    chatPreviewCard: {
        padding: 12,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
        gap: 8,
    },
    chatPreviewHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    chatPreviewHeaderText: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    chatPreviewBody: {
        fontSize: 12.5,
        lineHeight: 19,
        color: theme.colors.text,
        ...Typography.default(),
    },
    section: {
        gap: 6,
    },
    sectionTitle: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    sectionBody: {
        fontSize: 12.5,
        lineHeight: 19,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    capList: {
        gap: 6,
    },
    capRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 8,
    },
    capText: {
        flex: 1,
        fontSize: 12.5,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default(),
    },
    executorRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
    },
    executorPill: {
        minHeight: 34,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
        alignItems: 'center',
        justifyContent: 'center',
    },
    executorPillSelected: {
        borderColor: theme.colors.textLink,
        backgroundColor: theme.colors.surfaceSelected,
    },
    executorLabel: {
        fontSize: 12.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    executorLabelSelected: {
        color: theme.colors.textLink,
    },
    input: {
        minHeight: 38,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.input.background,
        color: theme.colors.input.text,
        paddingHorizontal: 10,
        paddingVertical: 8,
        fontSize: 12.5,
        ...Typography.mono(),
    },
    helperText: {
        fontSize: 11.5,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    headerActionText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    discardBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 10,
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceSelected,
    },
    discardText: {
        flex: 1,
        minWidth: 160,
        fontSize: 12.5,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    discardActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    discardKeepBtn: {
        minHeight: 32,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        justifyContent: 'center',
    },
    discardKeepText: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    discardConfirmBtn: {
        minHeight: 32,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 7,
        backgroundColor: theme.colors.box.error.background,
        justifyContent: 'center',
    },
    discardConfirmText: {
        fontSize: 12,
        color: theme.colors.textDestructive,
        ...Typography.default('semiBold'),
    },
    footerBar: {
        paddingHorizontal: 18,
        paddingVertical: 12,
        gap: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
}));
