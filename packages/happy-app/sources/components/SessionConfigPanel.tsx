import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import { SessionComposerPermissionSelector } from './SessionComposerPermissionSelector';
import { getAgentPermissionModeForTaskLevel, getTaskPermissionLevelForAgentMode, supportsTaskPermissionLevel, isTaskPermissionModeSelectable } from '@/utils/taskPermissionModes';
import { ComposerTooltip } from './DesktopShortcutTooltip';
import { SessionComposerModeSelector } from './SessionComposerModeSelector';
import { useMagpieModelCatalog } from '@/hooks/useMagpieModelCatalog';
import { resolveAgentDefaultConfig } from '@/sync/agentDefaults';
import React from 'react';
import { useRouter } from 'expo-router';
import { useDesktopSettingsModal } from './DesktopSettingsModal';
import { Modal as AppModal } from '@/modal';
import { enabledCodingAgents } from '@/utils/codingAgentSelection';
import {
    View,
    Text,
    Platform,
    Pressable,
    TextInput,
    ScrollView,
    LayoutAnimation,
    KeyboardAvoidingView,
    type GestureResponderEvent,
    TextInputSelectionChangeEventData,
    NativeSyntheticEvent,
    Image as RNImage,
    ActivityIndicator,
    Modal,
    useWindowDimensions,
} from 'react-native';
import { GlassView } from 'expo-glass-effect';
import { Ionicons, Octicons } from '@expo/vector-icons';
import { Typography } from '@/constants/Typography';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { useAllMachines, useLocalSetting, useSessions, useSetting } from '@/sync/storage';
import type { NewSessionAgentType } from '@/sync/persistence';
import { isMachineOnline } from '@/utils/machineUtils';
import { listWorktrees } from '@/utils/worktree';
import { machineBrowseDirectory, type BrowseDirectoryRoot } from '@/sync/ops';
import { DirectoryRootPicker } from './DirectoryRootPicker';
import { NoProjectIcon } from './NoProjectIcon';
import { resolveAbsolutePath } from '@/utils/pathUtils';
import { SCRATCH_WORKSPACE_SENTINEL, isScratchSessionPath, isScratchWorkspaceSelection } from '@/utils/scratchWorkspace';
import { formatPathRelativeToHome, formatLastSeen } from '@/utils/sessionUtils';
import { useNewSessionDraft } from '@/hooks/useNewSessionDraft';
import { useCodexAccounts } from '@/hooks/useCodexAccounts';
import { useClaudeModelCatalog } from '@/hooks/useClaudeModelCatalog';
import { useAntigravityModelCatalog } from '@/hooks/useAntigravityModelCatalog';
import { useCodexModelCatalog } from '@/hooks/useCodexModelCatalog';
import { useShallow } from 'zustand/react/shallow';
import type { Machine, Session } from '@/sync/storageTypes';
import {
    getKnownPermissionModes,
    getSuggestedModelModes,
    getEffortLevelsForModel,
    normalizeModelEffortKey,
    getSupportsWorktree,
    type PermissionMode,
    type ModelMode,
    type EffortLevel,
} from '@/components/modelModeOptions';
import { getAgentPickerItems, getModePickerItems } from '@/utils/newSessionPickerItems';
import { resolveNewSessionModeSelection } from '@/utils/newSessionModeSelection';
import { buildCodexCatalogMetadata, getLatestSessionModelMetadata } from '@/utils/newSessionModelMetadata';
import { supportsCodexFast } from '@/utils/codexFast';
import {
    getSessionConfigExperience,
} from '@/utils/newSessionExperience';
import { isRunningOnMac } from '@/utils/platform';

// Agent icon assets
const agentIcons = {
    claude: require('@/assets/images/icon-claude.png'),
    codex: require('@/assets/images/icon-gpt.png'),
    opencode: require('@/assets/images/icon-gpt.png'),
    antigravity: require('@/assets/images/icon-antigravity.png'),
    openclaw: require('@/assets/images/icon-openclaw.png'),
    gemini: require('@/assets/images/icon-gemini.png'),
};

type AgentKey = NewSessionAgentType;
const ALL_AGENTS: { key: AgentKey; label: string }[] = [
    { key: 'opencode', label: 'OpenCode' },
    { key: 'antigravity', label: 'Antigravity' },
    { key: 'claude', label: 'Claude Code' },
    { key: 'codex', label: 'Codex' },
];

export type PickerItem = { key: string; label: string; subtitle?: string; dimmed?: boolean };

type PickerType = 'machine' | 'path' | 'worktree' | 'agent' | 'model' | 'effort' | 'permission';

type PermissionStyle = { color: string; icon: 'play-forward' | 'pause' };

const WORKTREE_PATH_DEBOUNCE_MS = 300;

function trimPathInput(path: string | null | undefined): string {
    return path?.trim() ?? '';
}

function trimTrailingPathSeparator(path: string): string {
    if (path === '/' || /^[A-Za-z]:[\\/]?$/.test(path)) {
        return path;
    }
    return path.replace(/[\\/]+$/, '');
}

function normalizePathForComparison(path: string | null | undefined, homeDir?: string): string | null {
    const trimmed = trimPathInput(path);
    if (!trimmed) {
        return null;
    }
    return trimTrailingPathSeparator(resolveAbsolutePath(trimmed, homeDir));
}

function getPermissionStyle(key: string): PermissionStyle | null {
    switch (key) {
        case 'acceptEdits':
        case 'auto_edit':
            return { color: '#A78BFA', icon: 'play-forward' };
        case 'plan':
            return { color: '#5EABA4', icon: 'pause' };
        case 'dontAsk':
        case 'safe-yolo':
            return { color: '#FBBF24', icon: 'play-forward' };
        case 'bypassPermissions':
        case 'yolo':
            return { color: '#F87171', icon: 'play-forward' };
        case 'read-only':
            return { color: '#60A5FA', icon: 'pause' };
        default:
            return null;
    }
}

// Option-list wrapper. Embedded (inline accordion under a row) renders a
// bounded, scrollable ScrollView — same pattern as the directory browser below.
// It was previously a plain content-sized View, on the theory that a ScrollView
// collapses to zero height inside an unbounded parent on native. That collapse
// only happens for a *flex-sized* ScrollView; giving it an explicit maxHeight
// keeps it visible AND lets it scroll. The old View clipped long lists (e.g.
// agents like opencode expose 100+ models) off the bottom of the screen with no
// way to scroll them. nestedScrollEnabled lets it scroll inside a parent
// ScrollView on Android.
function OptionListContainer({ embedded, children }: { embedded: boolean; children: React.ReactNode }) {
    const { height } = useWindowDimensions();
    if (embedded) {
        return (
            <ScrollView
                style={pickerStyles.embeddedOptionList}
                contentContainerStyle={pickerStyles.embeddedOptionListContent}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
            >
                {children}
            </ScrollView>
        );
    }
    return (
        <ScrollView
            style={[pickerStyles.optionList, Platform.OS === 'android' && { maxHeight: Math.min(360, height * 0.48) }]}
            nestedScrollEnabled={Platform.OS === 'android'}
            keyboardShouldPersistTaps="handled"
        >
            {children}
        </ScrollView>
    );
}

// Generic picker content — reused for machine, path, and worktree selection
export function PickerContent({
    title,
    fixedItems,
    items,
    selectedKey,
    onSelect,
    searchPlaceholder,
    embedded = false,
}: {
    title: string;
    fixedItems?: PickerItem[];
    items: PickerItem[];
    selectedKey: string | null;
    onSelect: (key: string) => void;
    searchPlaceholder?: string;
    embedded?: boolean;
}) {
    const { theme } = useUnistyles();
    const [search, setSearch] = React.useState('');
    const [hoveredOption, setHoveredOption] = React.useState<string | null>(null);
    const shouldShowSearch = !embedded || items.length + (fixedItems?.length ?? 0) > 4;

    const filtered = React.useMemo(() => {
        if (!shouldShowSearch || !search) return items;
        const q = search.toLowerCase();
        return items.filter(item => item.label.toLowerCase().includes(q));
    }, [shouldShowSearch, search, items]);

    const renderOption = (item: PickerItem) => {
        const isSelected = item.key === selectedKey;
        return (
            <Pressable
                key={item.key}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected, disabled: item.dimmed }}
                aria-checked={isSelected}
                accessibilityLabel={item.subtitle ? `${item.label}, ${item.subtitle}` : item.label}
                style={(p: { pressed: boolean; hovered?: boolean }) => [
                    pickerStyles.option,
                    embedded && pickerStyles.embeddedOption,
                    (p.pressed || hoveredOption === item.key) && pickerStyles.optionPressed,
                    item.dimmed && { opacity: 0.45 },
                ]}
                onPress={() => onSelect(item.key)}
                onHoverIn={() => setHoveredOption(item.key)}
                onHoverOut={() => setHoveredOption(null)}
            >
                <Octicons
                    name={isSelected ? 'check-circle-fill' : 'circle'}
                    size={16}
                    color={isSelected ? theme.colors.button.primary.background : theme.colors.textSecondary}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[pickerStyles.optionText, { color: theme.colors.text }]} numberOfLines={1}>
                        {item.label}
                    </Text>
                    {item.subtitle && (
                        <Text style={[pickerStyles.optionText, { color: theme.colors.textSecondary, fontSize: 13 }]} numberOfLines={1}>
                            {item.subtitle}
                        </Text>
                    )}
                </View>
            </Pressable>
        );
    };

    return (
        <View style={[pickerStyles.container, embedded && pickerStyles.embeddedContainer]}>
            {!embedded && (
                <Text style={[pickerStyles.title, { color: theme.colors.text }]}>{title}</Text>
            )}

            {shouldShowSearch && (
                <View style={[
                    pickerStyles.searchRow,
                    { backgroundColor: embedded ? 'transparent' : theme.colors.input.background },
                    embedded && pickerStyles.embeddedSearchRow,
                ]}>
                    <Ionicons name="search" size={16} color={theme.colors.textSecondary} />
                    <TextInput
                        value={search}
                        onChangeText={setSearch}
                        placeholder={searchPlaceholder ?? 'search...'}
                        placeholderTextColor={theme.colors.textSecondary}
                        style={[pickerStyles.searchInput, { color: theme.colors.text }]}
                        autoCapitalize="none"
                        autoCorrect={false}
                        autoFocus={!embedded && Platform.OS === 'web'}
                        accessibilityLabel={searchPlaceholder ?? 'search...'}
                    />
                </View>
            )}

            <OptionListContainer embedded={embedded}>
                {fixedItems?.map(renderOption)}
                {fixedItems && fixedItems.length > 0 && filtered.length > 0 && (
                    <View style={[pickerStyles.divider, { backgroundColor: theme.colors.divider }]} />
                )}
                {filtered.map(renderOption)}
                {filtered.length === 0 && (!fixedItems || fixedItems.length === 0) && (
                    <Text style={[pickerStyles.emptyText, { color: theme.colors.textSecondary }]}>
                        {search.length > 0 ? 'no results' : 'no options'}
                    </Text>
                )}
            </OptionListContainer>
        </View>
    );
}

// A single breadcrumb step: a display label and the absolute path it points to.
type Crumb = { label: string; path: string };

// Keep breadcrumbs inside the root authorized by the daemon. Old daemons
// still use home-rooted navigation without the optional roots metadata.
function buildCrumbs(absPath: string | undefined, home: string | undefined, root?: BrowseDirectoryRoot): Crumb[] {
    if (!absPath) return [];
    if (root && (absPath === root.path || absPath.startsWith(`${root.path}/`))) {
        let acc = root.path;
        const out: Crumb[] = [{ label: root.kind === 'home' ? '~' : root.name, path: acc }];
        for (const segment of absPath.slice(root.path.length).split('/').filter(Boolean)) {
            acc = `${acc}/${segment}`;
            out.push({ label: segment, path: acc });
        }
        return out;
    }
    if (home && absPath === home) return [{ label: '~', path: home }];
    if (home && absPath.startsWith(home + '/')) {
        const rel = absPath.slice(home.length + 1).split('/').filter(Boolean);
        let acc = home;
        const out: Crumb[] = [{ label: '~', path: home }];
        for (const seg of rel) {
            acc = `${acc}/${seg}`;
            out.push({ label: seg, path: acc });
        }
        return out;
    }
    const parts = absPath.split('/').filter(Boolean);
    let acc = '';
    const out: Crumb[] = [{ label: '/', path: '/' }];
    for (const seg of parts) {
        acc = `${acc}/${seg}`;
        out.push({ label: seg, path: acc });
    }
    return out;
}

export function PathPickerContent({
    title,
    items,
    value,
    homeDir,
    machineId,
    machineOnline,
    onChangeValue,
    onDone,
    embedded = false,
    allowNoProject = false,
    manualInput = true,
    inputPlaceholder,
    customPathLabel = 'using custom path above',
    recentLabel = 'Recent',
    emptyRecentLabel = 'no recent projects yet',
}: {
    title: string;
    items: PickerItem[];
    value: string | null;
    homeDir?: string;
    machineId: string | null;
    machineOnline: boolean;
    onChangeValue: (value: string) => void;
    onDone?: () => void;
    embedded?: boolean;
    allowNoProject?: boolean;
    manualInput?: boolean;
    inputPlaceholder?: string;
    customPathLabel?: string;
    recentLabel?: string;
    emptyRecentLabel?: string;
}) {
    const { theme } = useUnistyles();
    const { height } = useWindowDimensions();
    const inputRef = React.useRef<TextInput>(null);
    const currentValue = value ?? '';
    const isScratchSelected = allowNoProject && isScratchWorkspaceSelection(currentValue);
    const inputValue = isScratchSelected ? '' : currentValue;
    const [selection, setSelection] = React.useState<{ start: number; end: number } | undefined>(undefined);

    // Point-and-click browse mode. Off by default so opening the picker no
    // longer forces the keyboard up — typing is opt-in via the field below.
    const [browsing, setBrowsing] = React.useState(false);
    const [browseDirs, setBrowseDirs] = React.useState<{ name: string; path: string; isProjectRoot: boolean }[]>([]);
    const [browsePath, setBrowsePath] = React.useState<string | undefined>(undefined);
    const [browseHome, setBrowseHome] = React.useState<string | undefined>(undefined);
    const [browseRoot, setBrowseRoot] = React.useState<string | undefined>(undefined);
    const [browseRoots, setBrowseRoots] = React.useState<BrowseDirectoryRoot[]>([]);
    const browseRequest = React.useRef(0);
    const [browseLoading, setBrowseLoading] = React.useState(false);
    const [browseError, setBrowseError] = React.useState<string | null>(null);

    React.useEffect(() => {
        setBrowsing(false);
        setBrowsePath(undefined);
        setBrowseRoots([]);
        setBrowseDirs([]);
        setBrowseError(null);
        setBrowseLoading(false);
        return () => { browseRequest.current += 1; };
    }, [machineId]);

    // Each user action discovers the current mounts; no polling or cached roots.
    const loadDir = React.useCallback(async (path: string) => {
        if (!machineId || !machineOnline) return;
        const request = ++browseRequest.current;
        setBrowseLoading(true);
        setBrowseError(null);
        setBrowsePath(undefined);
        setBrowseDirs([]);
        try {
            const res = await machineBrowseDirectory(machineId, path);
            if (request !== browseRequest.current) return;
            setBrowseRoots(res.roots ?? []);
            setBrowseHome(res.home ?? homeDir);
            setBrowseRoot(res.root);
            if (res.success && res.path) {
                setBrowseDirs(res.directories ?? []);
                setBrowsePath(res.path);
            } else {
                setBrowseError(res.error ?? t('directoryPicker.loadError'));
            }
        } catch {
            if (request === browseRequest.current) setBrowseError(t('directoryPicker.loadError'));
        } finally {
            if (request === browseRequest.current) setBrowseLoading(false);
        }
    }, [machineId, machineOnline, homeDir]);

    const startBrowsing = React.useCallback(() => {
        setBrowsing(true);
        const trimmed = inputValue.trim();
        // Seed from the current selection if any, otherwise from home.
        loadDir(trimmed ? resolveAbsolutePath(trimmed, homeDir) : '');
    }, [inputValue, homeDir, loadDir]);

    const selectFolder = React.useCallback((path: string) => {
        onChangeValue(path);
        onDone?.();
    }, [onChangeValue, onDone]);

    const crumbs = React.useMemo(() => buildCrumbs(browsePath, browseHome ?? homeDir, browseRoots.find((root) => root.path === browseRoot)), [browsePath, browseHome, homeDir, browseRoots, browseRoot]);

    const matchedItemKey = React.useMemo(() => {
        if (isScratchSelected) {
            return null;
        }
        const normalizedValue = normalizePathForComparison(inputValue, homeDir);
        if (!normalizedValue) {
            return null;
        }

        const match = items.find((item) =>
            normalizePathForComparison(item.key, homeDir) === normalizedValue,
        );

        return match?.key ?? null;
    }, [inputValue, isScratchSelected, homeDir, items]);

    // Recent rows now select-and-close directly (no longer just fill the field).
    const handleSuggestionPress = React.useCallback((item: PickerItem) => {
        selectFolder(item.key);
    }, [selectFolder]);

    const isCustomPath = !isScratchSelected && inputValue.trim().length > 0 && matchedItemKey === null;
    const handleSelectionChange = React.useCallback((event: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => {
        setSelection(event.nativeEvent.selection);
    }, []);
    const doneIconColor = theme.colors.header.tint;
    const canBrowse = !!machineId && machineOnline;
    const currentFolderName = browsePath ? (crumbs[crumbs.length - 1]?.label ?? browsePath) : '';
    const pathInputRow = (
        <View
            style={[
                pickerStyles.pathInputRow,
                {
                    backgroundColor: embedded ? 'transparent' : theme.colors.input.background,
                    borderColor: embedded ? 'transparent' : theme.colors.divider,
                },
                embedded && pickerStyles.embeddedPathInputRow,
            ]}
        >
            <Ionicons name="folder-outline" size={16} color={theme.colors.textSecondary} />
            <View style={pickerStyles.pathInputField}>
                <TextInput
                    ref={inputRef}
                    value={inputValue}
                    onChangeText={onChangeValue}
                    onSelectionChange={handleSelectionChange}
                    selection={selection}
                    accessibilityLabel={title}
                    placeholder={inputPlaceholder ?? (manualInput ? 'Enter project path' : 'Select project path')}
                    placeholderTextColor={theme.colors.textSecondary}
                    style={[
                        pickerStyles.pathTextInput,
                        embedded && pickerStyles.embeddedPathTextInput,
                        { color: theme.colors.text },
                    ]}
                    editable={manualInput}
                    autoCapitalize="none"
                    autoCorrect={false}
                    multiline={false}
                    numberOfLines={1}
                    returnKeyType="done"
                    onSubmitEditing={onDone}
                />
            </View>
        </View>
    );

    return (
        <View style={[pickerStyles.container, embedded && pickerStyles.embeddedContainer]}>
            {!embedded && (
                <View style={pickerStyles.titleRow}>
                    <Text style={[pickerStyles.title, { color: theme.colors.text }]}>{title}</Text>
                    {Platform.OS !== 'web' && onDone && (
                        <Pressable
                            onPress={onDone}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            style={({ pressed }) => [
                                pickerStyles.doneButtonPressable,
                                { opacity: pressed ? 0.82 : 1 },
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel="Done"
                        >
                            <GlassView
                                glassEffectStyle="regular"
                                tintColor="rgba(255,255,255,0.10)"
                                isInteractive={true}
                                style={[
                                    pickerStyles.doneButtonGlass,
                                    { borderColor: 'rgba(255,255,255,0.16)' },
                                ]}
                            >
                                <Ionicons
                                    name="checkmark"
                                    size={20}
                                    color={doneIconColor}
                                />
                            </GlassView>
                        </Pressable>
                    )}
                </View>
            )}

            {browsing ? (
                <>
                    <DirectoryRootPicker roots={browseRoots} currentPath={browsePath} disabled={!canBrowse || browseLoading} onSelect={loadDir} />
                    {/* Breadcrumb + exit-browse control */}
                    <View style={pickerStyles.breadcrumbRow}>
                        <Pressable
                            onPress={() => { browseRequest.current += 1; setBrowsing(false); }}
                            hitSlop={8}
                            style={(p: { pressed: boolean; hovered?: boolean }) => [pickerStyles.crumbBack, (p.pressed || p.hovered) && pickerStyles.optionPressed]}
                            accessibilityLabel={t('directoryPicker.closeBrowser')}
                        >
                            <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
                        </Pressable>
                        <ScrollView
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            style={pickerStyles.crumbScroll}
                            contentContainerStyle={pickerStyles.crumbScrollContent}
                            keyboardShouldPersistTaps="handled"
                        >
                            {crumbs.map((c, i) => {
                                const isLast = i === crumbs.length - 1;
                                return (
                                    <React.Fragment key={c.path}>
                                        {i > 0 && (
                                            <Ionicons name="chevron-forward" size={12} color={theme.colors.textSecondary} style={pickerStyles.crumbSep} />
                                        )}
                                        <Pressable testID={`path-picker-crumb-${c.path}`} disabled={isLast || browseLoading || !canBrowse} onPress={() => loadDir(c.path)} hitSlop={6} style={(p: { pressed: boolean; hovered?: boolean }) => [{ borderRadius: 6, paddingHorizontal: 3 }, (p.pressed || p.hovered) && pickerStyles.optionPressed]}>
                                            <Text
                                                style={[
                                                    pickerStyles.crumbText,
                                                    { color: isLast ? theme.colors.text : theme.colors.textSecondary },
                                                ]}
                                                numberOfLines={1}
                                            >
                                                {c.label}
                                            </Text>
                                        </Pressable>
                                    </React.Fragment>
                                );
                            })}
                        </ScrollView>
                    </View>

                    {browseError ? (
                        <Text style={[pickerStyles.emptyText, { color: theme.colors.textSecondary }]}>
                            {browseError}
                        </Text>
                    ) : browseLoading && browseDirs.length === 0 ? (
                        <View style={pickerStyles.browseLoading}>
                            <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        </View>
                    ) : (
                        // Bounded, scrollable list: directory listings can be long, and the
                        // embedded picker (a plain View) would otherwise clip them with no
                        // way to scroll. nestedScrollEnabled lets it scroll inside the
                        // parent ScrollView on Android.
                        <ScrollView
                            style={[pickerStyles.dirScroll, Platform.OS === 'android' && { maxHeight: Math.min(300, height * 0.36) }]}
                            contentContainerStyle={pickerStyles.embeddedOptionListContent}
                            nestedScrollEnabled
                            keyboardShouldPersistTaps="handled"
                        >
                            {browseDirs.map((dir) => (
                                <Pressable
                                    key={`${dir.name}:${dir.path}`}
                                    testID={`path-picker-directory-${dir.path}`}
                                    disabled={browseLoading || !canBrowse}
                                    style={(p: { pressed: boolean; hovered?: boolean }) => [
                                        pickerStyles.option,
                                        embedded && pickerStyles.embeddedOption,
                                        (p.pressed || p.hovered) && pickerStyles.optionPressed,
                                    ]}
                                    onPress={() => loadDir(dir.path)}
                                >
                                    <Ionicons name="folder-outline" size={16} color={theme.colors.textSecondary} />
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Text style={[pickerStyles.optionText, { color: theme.colors.text }]} numberOfLines={1}>
                                            {dir.name}
                                        </Text>
                                    </View>
                                    {dir.isProjectRoot && (
                                        <Octicons name="git-branch" size={13} color={theme.colors.textSecondary} />
                                    )}
                                    <Ionicons name="chevron-forward" size={14} color={theme.colors.textSecondary} />
                                </Pressable>
                            ))}
                            {browseDirs.length === 0 && (
                                <Text style={[pickerStyles.emptyText, { color: theme.colors.textSecondary }]}>
                                    {t('directoryPicker.empty')}
                                </Text>
                            )}
                        </ScrollView>
                    )}

                    {/* Confirm the directory we're currently standing in */}
                    {!!browsePath && !browseLoading && !browseError && (
                        <Pressable
                            testID="path-picker-select-current"
                            disabled={!canBrowse}
                            onPress={() => selectFolder(browsePath)}
                            accessibilityRole="button"
                            accessibilityLabel={t('directoryPicker.selectCurrent', { name: browsePath })}
                            style={(p: { pressed: boolean; hovered?: boolean }) => [
                                pickerStyles.selectButton,
                                { backgroundColor: theme.colors.button.primary.background },
                                (p.pressed || p.hovered) && pickerStyles.optionPressed,
                            ]}
                        >
                            <Ionicons name="checkmark" size={16} color={theme.colors.button.primary.tint} />
                            <Text style={[pickerStyles.selectButtonText, { color: theme.colors.button.primary.tint }]} numberOfLines={1}>
                                {t('directoryPicker.selectCurrent', { name: currentFolderName })}
                            </Text>
                        </Pressable>
                    )}
                </>
            ) : (
                <>
                    {manualInput ? pathInputRow : (
                        <Pressable
                            onPress={canBrowse ? startBrowsing : undefined}
                            disabled={!canBrowse}
                            accessibilityRole="button"
                            accessibilityLabel="Select project path"
                            style={(p: { pressed: boolean; hovered?: boolean }) => [(p.pressed || p.hovered) && pickerStyles.optionPressed]}
                        >
                            {pathInputRow}
                        </Pressable>
                    )}

                    {manualInput && isCustomPath && (
                        <Text style={[pickerStyles.pathMetaText, { color: theme.colors.textSecondary }]}>
                            {customPathLabel}
                        </Text>
                    )}

                    {allowNoProject && (
                        <Pressable
                            testID="path-picker-no-project"
                            onPress={() => selectFolder(SCRATCH_WORKSPACE_SENTINEL)}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: isScratchSelected }}
                            aria-checked={isScratchSelected}
                            accessibilityLabel={`${t('directoryPicker.noProject')}, ${t('directoryPicker.noProjectDescription')}`}
                            style={(p: { pressed: boolean; hovered?: boolean }) => [
                                pickerStyles.option,
                                embedded && pickerStyles.embeddedOption,
                                isScratchSelected && { backgroundColor: theme.colors.surfaceSelected },
                                (p.pressed || p.hovered) && { backgroundColor: theme.colors.surfacePressed },
                            ]}
                        >
                            <NoProjectIcon
                                size={16}
                                color={isScratchSelected ? theme.colors.text : theme.colors.textSecondary}
                            />
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={[pickerStyles.optionText, { color: theme.colors.text }]} numberOfLines={1}>
                                    {t('directoryPicker.noProject')}
                                </Text>
                                <Text style={[pickerStyles.optionSubtitle, { color: theme.colors.textSecondary }]} numberOfLines={2}>
                                    {t('directoryPicker.noProjectDescription')}
                                </Text>
                            </View>
                            {isScratchSelected && (
                                <Ionicons
                                    name="checkmark-circle"
                                    size={18}
                                    color={theme.colors.button.primary.background}
                                />
                            )}
                        </Pressable>
                    )}

                    {/* Point-and-click browse entry — no typing required */}
                    {canBrowse && (
                        <Pressable
                            testID="path-picker-browse"
                            onPress={startBrowsing}
                            accessibilityRole="button"
                            accessibilityLabel={t('directoryPicker.browse')}
                            style={(p: { pressed: boolean; hovered?: boolean }) => [
                                pickerStyles.option,
                                embedded && pickerStyles.embeddedOption,
                                (p.pressed || p.hovered) && pickerStyles.optionPressed,
                            ]}
                        >
                            <Ionicons name="folder-open-outline" size={16} color={theme.colors.button.primary.background} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={[pickerStyles.optionText, { color: theme.colors.button.primary.background }]} numberOfLines={1}>
                                    {t('directoryPicker.browse')}
                                </Text>
                            </View>
                            <Ionicons name="chevron-forward" size={14} color={theme.colors.textSecondary} />
                        </Pressable>
                    )}

                    <Text style={[pickerStyles.sectionLabel, { color: theme.colors.textSecondary }]}>
                        {recentLabel}
                    </Text>

                    <OptionListContainer embedded={embedded}>
                        {items.map((item) => {
                            const isSelected = item.key === matchedItemKey;

                            return (
                                <Pressable
                                    key={item.key}
                                    style={(p: { pressed: boolean; hovered?: boolean }) => [
                                        pickerStyles.option,
                                        embedded && pickerStyles.embeddedOption,
                                        (p.pressed || p.hovered) && pickerStyles.optionPressed,
                                    ]}
                                    onPress={() => handleSuggestionPress(item)}
                                >
                                    <Ionicons
                                        name="folder-outline"
                                        size={16}
                                        color={theme.colors.textSecondary}
                                    />
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Text style={[pickerStyles.optionText, { color: theme.colors.text }]} numberOfLines={1}>
                                            {item.label}
                                        </Text>
                                    </View>
                                    {isSelected && (
                                        <Ionicons
                                            name="checkmark-circle"
                                            size={18}
                                            color={theme.colors.button.primary.background}
                                        />
                                    )}
                                </Pressable>
                            );
                        })}

                        {items.length === 0 && (
                            <Text style={[pickerStyles.emptyText, { color: theme.colors.textSecondary }]}>
                                {emptyRecentLabel}
                            </Text>
                        )}
                    </OptionListContainer>
                </>
            )}
        </View>
    );
}

// Helper: get machine display name
function getMachineName(machine: Machine): string {
    return machine.metadata?.displayName || machine.metadata?.host || 'unknown';
}

const WORKTREE_FIXED_ITEMS: PickerItem[] = [
    { key: '__none__', label: 'no worktree' },
    { key: '__new__', label: 'new worktree' },
];

/**
 * The selection keys the consumer (e.g. /new's handleSend) needs at send time.
 * These mirror the panel's local index-based selection — which can legitimately
 * diverge from the persisted draft right after an agent switch resets the
 * indices to that agent's defaults — so they're exposed imperatively rather than
 * read back from the draft store.
 */
export interface SessionConfigSelection {
    modelUnavailable?: boolean;
    permissionKey?: string;
    modelKey?: string;
    effortKey: string | null;
    /** '__none__' | '__new__' | <existing worktree absolute path>. */
    worktreeKey: string;
    fastMode: boolean;
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string;
}

export interface SessionConfigPanelHandle {
    getSelection(): SessionConfigSelection;
    closePickers(): void;
}

export interface SessionConfigPanelProps {
    /**
     * 'inline' — phone/narrow: full-width config box; Android pickers open in
     * bottom sheets, iOS pickers expand inline, and desktop Web uses a modal.
     * 'sidebar' — desktop: config box with embedded popovers; the host owns the
     * shell-level click-away backdrop (see onPickerOpenChange/closePickers).
     * 'composer' — compact controls inside the new-session message composer.
     */
    layout?: 'inline' | 'sidebar' | 'composer';
    /**
     * When false the box stays fully expanded and the collapse chevron is hidden —
     * used when the host (ComposeHome) controls show/hide itself. Defaults to true.
     */
    collapsible?: boolean;
    /** Fired (in an effect) whenever a picker opens/closes — for host backdrops. */
    onPickerOpenChange?: (open: boolean) => void;
    /**
     * Lock machine and working directory to an external workspace (such as a Goal First
     * project or task draft) without mutating global `/new` machine/path/worktree state.
     * Live model catalogs and CLI availability strictly scope to this locked workspace.
     */
    lockedWorkspace?: {
        machineId: string;
        directory: string;
    };
    renderComposer?: (controls: { leading: React.ReactNode; trailing: React.ReactNode; below: React.ReactNode }) => React.ReactNode;
}

/**
 * The new-session configuration surface: machine / path / agent / model / effort /
 * permission / worktree, plus the pickers that drive them. Extracted from the
 * /new screen so both /new and the compose-first home can render the same panel.
 * It reads and writes the shared `useNewSessionDraft` store for the persisted
 * fields (machine/path/agent/permission/model/effort/worktree) and keeps the
 * model/permission/effort *indices* as local state, exposed via the imperative
 * handle.
 */
export const SessionConfigPanel = React.forwardRef<SessionConfigPanelHandle, SessionConfigPanelProps>(
    function SessionConfigPanel({ layout = 'inline', collapsible = true, onPickerOpenChange, lockedWorkspace, renderComposer }, ref) {
        const { theme } = useUnistyles();
        const viewport = useWindowDimensions();
        const router = useRouter();
        const { openRoute: openSettingsRoute } = useDesktopSettingsModal();
        const codingAgentMachines = useSetting('codingAgentMachines');
        const isSidebar = layout === 'sidebar';
        const isComposer = layout === 'composer';

        // Real data sources
        const allMachines = useAllMachines({ includeOffline: true });
        const sessions = useSessions();
        const agentDefaultOverrides = useSetting('agentDefaultOverrides');
        const codexAccounts = useCodexAccounts();

        const draft = useNewSessionDraft(useShallow((s) => ({
            selectedMachineId: s.selectedMachineId,
            setMachineId: s.setMachineId,
            selectedPath: s.selectedPath,
            setPath: s.setPath,
            agentType: s.agentType,
            setAgentType: s.setAgentType,
            permissionMode: s.permissionMode,
            permissionSelection: s.permissionSelection,
            setPermissionMode: s.setPermissionMode,
            modelMode: s.modelMode,
            useMagpie: s.useMagpie,
            modelSelection: s.modelSelection,
            effortSelection: s.effortSelection,
            setModelMode: s.setModelMode,
            effortLevel: s.effortLevel,
            setEffortLevel: s.setEffortLevel,
            fastMode: s.fastMode,
            setFastMode: s.setFastMode,
            reconcileCodexDefaults: s.reconcileCodexDefaults,
            sessionType: s.sessionType,
            setSessionType: s.setSessionType,
            worktreeKey: s.worktreeKey,
            setWorktreeKey: s.setWorktreeKey,
        })));
        React.useEffect(() => {
            draft.reconcileCodexDefaults();
        }, [agentDefaultOverrides, draft.reconcileCodexDefaults]);
        const hasText = useNewSessionDraft((s) => s.input.trim().length > 0);
        const hasLockedWorkspace = Boolean(lockedWorkspace);
        const selectedAgent = draft.agentType;
        const setSelectedAgent = draft.setAgentType;
        const selectedMachineId = lockedWorkspace ? lockedWorkspace.machineId : draft.selectedMachineId;
        const setSelectedMachineId = React.useCallback((id: string | null) => {
            if (hasLockedWorkspace) return;
            draft.setMachineId(id);
        }, [hasLockedWorkspace, draft.setMachineId]);
        const selectedPath = lockedWorkspace ? lockedWorkspace.directory : draft.selectedPath;
        const setSelectedPath = React.useCallback((path: string | null) => {
            if (hasLockedWorkspace) return;
            draft.setPath(path);
        }, [hasLockedWorkspace, draft.setPath]);
        const [worktreeKey, setWorktreeKey] = React.useState<string>(
            hasLockedWorkspace || isScratchWorkspaceSelection(draft.selectedPath)
                ? '__none__'
                : draft.worktreeKey ?? (draft.sessionType === 'worktree' ? '__new__' : '__none__')
        );
        React.useEffect(() => {
            if (hasLockedWorkspace) {
                setWorktreeKey((current) => (current === '__none__' ? current : '__none__'));
                return;
            }
            if (isScratchWorkspaceSelection(draft.selectedPath) || (draft.worktreeKey === null && draft.sessionType !== 'worktree')) {
                setWorktreeKey((current) => (current === '__none__' ? current : '__none__'));
            }
        }, [hasLockedWorkspace, draft.selectedPath, draft.worktreeKey, draft.sessionType]);
        React.useEffect(() => {
            if (hasLockedWorkspace) return;
            const nextWorktreeKey = isScratchWorkspaceSelection(draft.selectedPath) ? '__none__' : worktreeKey;
            draft.setSessionType(nextWorktreeKey !== '__none__' ? 'worktree' : 'simple');
            draft.setWorktreeKey(nextWorktreeKey === '__none__' ? null : nextWorktreeKey);
        }, [hasLockedWorkspace, worktreeKey, draft.selectedPath]);

        // Picker selections are local UI state; selected values that affect sends
        // are persisted through the shared new-session draft store.
        const [permissionIndex, setPermissionIndex] = React.useState(0);
        const [selectedModelKey, setSelectedModelKey] = React.useState<string | null>(null);
        const [effortIndex, setEffortIndex] = React.useState(0);
        const { fastMode, setFastMode } = draft;
        const [hoveredComposerControl, setHoveredComposerControl] = React.useState<'machine' | 'path' | 'permission' | null>(null);
        const [activePicker, setActivePicker] = React.useState<PickerType | null>(null);
        const activePickerRef = React.useRef<PickerType | null>(null);
        const previousPickerRef = React.useRef<PickerType | null>(null);
        const pickerTriggerRefs = React.useRef<Partial<Record<PickerType, HTMLElement>>>({});
        const inlinePickerRef = React.useRef<View>(null);
        const webPickerDialogRef = React.useRef<any>(null);
        const webPickerCloseRef = React.useRef<any>(null);
        activePickerRef.current = activePicker;

        const capturePickerTrigger = React.useCallback((type: PickerType, node: unknown) => {
            if (
                Platform.OS !== 'web'
                || typeof HTMLElement === 'undefined'
            ) {
                return;
            }
            if (node instanceof HTMLElement) {
                pickerTriggerRefs.current[type] = node;
            }
        }, []);

        // Config collapse — auto-collapses when typing, expands when empty
        const [isConfigExpanded, setIsConfigExpanded] = React.useState(true);

        // Notify the host when a picker opens/closes (used for desktop backdrops).
        React.useEffect(() => {
            onPickerOpenChange?.(activePicker !== null);
        }, [activePicker, onPickerOpenChange]);

        // Auto-select first machine when none selected (first-ever use, no draft)
        React.useEffect(() => {
            if (hasLockedWorkspace || selectedMachineId) return;
            if (allMachines.length > 0) {
                setSelectedMachineId(allMachines[0].id);
            }
        }, [allMachines, hasLockedWorkspace, selectedMachineId, setSelectedMachineId]);

        const selectedMachine = React.useMemo(
            () => allMachines.find(m => m.id === selectedMachineId) ?? null,
            [allMachines, selectedMachineId],
        );
        const selectedHomeDir = selectedMachine?.metadata?.homeDir;
        const selectedHappyHomeDir = selectedMachine?.metadata?.happyHomeDir;
        const isNoProject = isScratchWorkspaceSelection(selectedPath);

        // Build machine picker items: online first, then offline
        const machineItems = React.useMemo<PickerItem[]>(() => {
            const sorted = [...allMachines].sort((a, b) => {
                const aOnline = isMachineOnline(a) ? 0 : 1;
                const bOnline = isMachineOnline(b) ? 0 : 1;
                return aOnline - bOnline;
            });
            return sorted.map(m => ({
                key: m.id,
                label: getMachineName(m),
                subtitle: isMachineOnline(m) ? t('status.online') : t('status.lastSeen', { time: formatLastSeen(m.activeAt, false) }),
                dimmed: !isMachineOnline(m),
            }));
        }, [allMachines]);

        // Build path items from session history for selected machine
        const pathItems = React.useMemo<PickerItem[]>(() => {
            if (!selectedMachineId || !sessions) return [];
            const paths = new Set<string>();
            const homeDir = selectedMachine?.metadata?.homeDir;
            const happyHomeDir = selectedMachine?.metadata?.happyHomeDir;
            for (const s of sessions) {
                if (typeof s === 'string') continue;
                const session = s as Session;
                const sessionPath = session.metadata?.path;
                if (session.metadata?.machineId === selectedMachineId && sessionPath) {
                    if (isScratchSessionPath(sessionPath, {
                        happyHomeDir: session.metadata?.happyHomeDir ?? happyHomeDir,
                        homeDir: session.metadata?.homeDir ?? homeDir,
                    })) {
                        continue;
                    }
                    paths.add(sessionPath);
                }
            }
            return Array.from(paths).sort().map(p => ({
                key: p,
                label: formatPathRelativeToHome(p, homeDir),
            }));
        }, [selectedMachineId, sessions, selectedMachine]);

        // Auto-select first path when machine changes
        React.useEffect(() => {
            if (hasLockedWorkspace || !selectedMachineId || selectedPath !== null) {
                return;
            }

            setSelectedPath(pathItems[0]?.label ?? '~');
        }, [hasLockedWorkspace, selectedMachineId, pathItems, selectedPath, setSelectedPath]);

        const resolvedSelectedPath = React.useMemo(() => {
            if (isNoProject) {
                return null;
            }
            return normalizePathForComparison(selectedPath, selectedHomeDir);
        }, [isNoProject, selectedHomeDir, selectedPath]);

        const handleSelectedPathChange = React.useCallback((nextPath: string) => {
            const nextIsNoProject = isScratchWorkspaceSelection(nextPath);
            const nextResolvedPath = nextIsNoProject ? null : normalizePathForComparison(nextPath, selectedHomeDir);
            if (nextIsNoProject || nextResolvedPath !== resolvedSelectedPath) {
                setWorktreeKey('__none__');
            }
            setSelectedPath(nextPath);
        }, [resolvedSelectedPath, selectedHomeDir, setSelectedPath]);

        const [debouncedPathState, setDebouncedPathState] = React.useState<{
            machineId: string | null;
            path: string | null;
        }>({ machineId: selectedMachineId, path: resolvedSelectedPath });

        React.useEffect(() => {
            if (!resolvedSelectedPath) {
                setDebouncedPathState({ machineId: selectedMachineId, path: null });
                return;
            }
            if (hasLockedWorkspace || debouncedPathState.machineId !== selectedMachineId) {
                setDebouncedPathState({ machineId: selectedMachineId, path: resolvedSelectedPath });
                return;
            }

            const timeout = setTimeout(() => {
                setDebouncedPathState({ machineId: selectedMachineId, path: resolvedSelectedPath });
            }, WORKTREE_PATH_DEBOUNCE_MS);

            return () => clearTimeout(timeout);
        }, [hasLockedWorkspace, debouncedPathState.machineId, resolvedSelectedPath, selectedMachineId]);

        const debouncedResolvedSelectedPath = hasLockedWorkspace
            ? resolvedSelectedPath
            : debouncedPathState.machineId === selectedMachineId
                ? (resolvedSelectedPath ? debouncedPathState.path : null)
                : resolvedSelectedPath;

        // Fetch existing worktrees from the selected machine/path
        const [worktreeItems, setWorktreeItems] = React.useState<PickerItem[] | null>(null);
        React.useEffect(() => {
            if (hasLockedWorkspace || !selectedMachineId || !debouncedResolvedSelectedPath) {
                setWorktreeItems(null);
                return;
            }
            if (!selectedMachine || !isMachineOnline(selectedMachine)) {
                setWorktreeItems(null);
                return;
            }
            const needsExistingWorktreeLabel = worktreeKey !== '__none__' && worktreeKey !== '__new__';
            if (activePicker !== 'worktree' && !needsExistingWorktreeLabel) {
                return;
            }
            let cancelled = false;
            listWorktrees(selectedMachineId, debouncedResolvedSelectedPath).then(worktrees => {
                if (cancelled) return;
                setWorktreeItems(worktrees.map(wt => ({
                    key: wt.path,
                    label: wt.branch,
                    subtitle: wt.path,
                })));
            });
            return () => { cancelled = true; };
        }, [activePicker, debouncedResolvedSelectedPath, hasLockedWorkspace, selectedMachineId, selectedMachine, worktreeKey]);

        React.useEffect(() => {
            if (worktreeKey === '__none__' || worktreeKey === '__new__') {
                return;
            }

            if (worktreeItems === null) {
                return;
            }

            if (!worktreeItems.some((item) => item.key === worktreeKey)) {
                setWorktreeKey('__none__');
            }
        }, [worktreeItems, worktreeKey]);

        // Filter available coding agents based on CLI availability from machine metadata.
        const availableAgents = React.useMemo(() => {
            const availability = selectedMachine?.metadata?.cliAvailability;
            const codingAgents = ALL_AGENTS;
            return enabledCodingAgents(codingAgents, selectedMachineId, codingAgentMachines, availability);
        }, [selectedMachine, selectedMachineId, codingAgentMachines]);

        // If current coding agent is not available on this machine, switch to the
        // first available coding agent.
        React.useEffect(() => {
            if (availableAgents.length > 0 && !availableAgents.find(a => a.key === selectedAgent)) {
                switchComposerAgent(availableAgents[0].key);
            }
        }, [availableAgents, selectedAgent, setSelectedAgent]);

        // Derive options from agent type
        const codexAccountProfileId = codexAccounts.loading || codexAccounts.error
            ? undefined
            : codexAccounts.bindings.find(binding => binding.machineId === selectedMachineId)?.profileId ?? null;
        const getNewSessionModels = React.useCallback((agent: string, metadata: Session['metadata']) =>
            agent === 'codex' && (codexAccountProfileId === undefined || !metadata?.models?.length)
                ? [{ key: 'default', name: t('agentInput.model.cliAutomatic'), description: null }]
                : getSuggestedModelModes(agent, metadata, t), [codexAccountProfileId]);
        const effectiveWorktreeKey = hasLockedWorkspace || isNoProject ? '__none__' : worktreeKey;
        const scratchFallbackCatalogDir = isNoProject ? (selectedHomeDir ?? selectedHappyHomeDir ?? null) : null;
        const catalogDirectory = effectiveWorktreeKey && !['__none__', '__new__'].includes(effectiveWorktreeKey)
            ? effectiveWorktreeKey
            : resolvedSelectedPath ?? selectedHomeDir ?? scratchFallbackCatalogDir;
        const canDiscoverMagpie = selectedAgent === 'codex' && !!selectedMachine && isMachineOnline(selectedMachine) && !!selectedMachine.metadata?.magpieModelCatalog
            && availableAgents.some(agent => agent.key === 'codex');
        const magpie = useMagpieModelCatalog(selectedMachineId, catalogDirectory, canDiscoverMagpie);
        const useMagpie = selectedAgent === 'codex' && draft.useMagpie === true;
        const discoverLocalDefault = canDiscoverMagpie && codexAccountProfileId === null;
        React.useEffect(() => {
            if ((useMagpie || discoverLocalDefault) && !magpie.resolved) void magpie.refresh().catch(() => {});
        }, [useMagpie, discoverLocalDefault, magpie.resolved, magpie.refresh]);
        const magpieMetadata = React.useMemo((): Session['metadata'] => magpie.catalog ? {
            path: catalogDirectory ?? '', host: selectedMachine?.metadata?.host ?? '', flavor: 'codex', ...magpie.catalog,
        } : null, [magpie.catalog, catalogDirectory, selectedMachine?.metadata?.host]);
        const magpieModels = React.useMemo(() => magpieMetadata ? getSuggestedModelModes('codex', magpieMetadata, t) : [], [magpieMetadata]);
        const permissionModes = React.useMemo<PermissionMode[]>(
            () => getKnownPermissionModes(selectedAgent, t),
            [selectedAgent],
        );
        const modelMetadata = React.useMemo(
            () => getLatestSessionModelMetadata({
                sessions,
                selectedMachineId,
                agent: selectedAgent,
                codexAccountProfileId,
            }),
            [selectedAgent, selectedMachineId, sessions, codexAccountProfileId],
        );
        const pendingClaudeSelection = React.useRef<{ model: string | null; effort: string | null; machineId: string | null } | null>(null);
        const claudeCatalogDirectory = effectiveWorktreeKey && !['__none__', '__new__'].includes(effectiveWorktreeKey)
            ? effectiveWorktreeKey
            : resolvedSelectedPath ?? scratchFallbackCatalogDir;
        const claudeSelectionScope = JSON.stringify([selectedMachineId, claudeCatalogDirectory]);
        const verifiedClaudeSelection = React.useRef<{ scope: string; model: ModelMode } | null>(null);
        const claudeModels = useClaudeModelCatalog({
            machineId: selectedMachineId,
            directory: claudeCatalogDirectory,
            enabled: selectedAgent === 'claude' && !!selectedMachine && isMachineOnline(selectedMachine),
        });
        const codexCatalogDirectory = effectiveWorktreeKey && !['__none__', '__new__'].includes(effectiveWorktreeKey)
            ? effectiveWorktreeKey
            : debouncedResolvedSelectedPath ?? selectedHomeDir ?? scratchFallbackCatalogDir;
        const canDiscoverCodex = selectedAgent === 'codex'
            && !!selectedMachine
            && isMachineOnline(selectedMachine)
            && codexAccountProfileId !== undefined
            && selectedMachine.metadata?.codexModelCatalog === 1
            && Boolean(codexCatalogDirectory)
            && availableAgents.some(agent => agent.key === 'codex')
            && !(discoverLocalDefault && (!magpie.resolved || Boolean(magpieMetadata)));
        const codexCatalog = useCodexModelCatalog({
            machineId: selectedMachineId,
            directory: codexCatalogDirectory,
            accountScopeKey: codexAccountProfileId ?? null,
            expectedCodexAccountProfileId: codexAccountProfileId,
            enabled: canDiscoverCodex,
            cacheEnabled: selectedAgent === 'codex'
                && codexAccountProfileId !== undefined
                && Boolean(codexCatalogDirectory)
                && availableAgents.some(agent => agent.key === 'codex')
                && !(discoverLocalDefault && (!magpie.resolved || Boolean(magpieMetadata))),
        });
        const codexMetadata = React.useMemo((): Session['metadata'] => codexCatalog.catalog ? buildCodexCatalogMetadata({
            catalog: codexCatalog.catalog,
            fallbackMetadata: modelMetadata,
            host: selectedMachine?.metadata?.host ?? '',
            path: codexCatalogDirectory ?? '',
            machineId: selectedMachineId,
            codexAccountProfileId,
        }) : modelMetadata, [codexCatalog.catalog, codexCatalogDirectory, selectedMachine?.metadata?.host, selectedMachineId, codexAccountProfileId, modelMetadata]);
        const antigravityModels = useAntigravityModelCatalog({
            machineId: selectedMachineId, directory: catalogDirectory,
            enabled: selectedAgent === 'antigravity' && !!selectedMachine && isMachineOnline(selectedMachine),
        });
        // Same-machine options stay visible while the current launch directory is verified.
        const antigravityMetadata = React.useMemo((): Session['metadata'] => antigravityModels.catalog ? ({
            path: catalogDirectory ?? '', host: selectedMachine?.metadata?.host ?? '', flavor: 'antigravity',
            machineId: selectedMachineId ?? undefined, ...antigravityModels.catalog,
            modelsUpdatedAt: antigravityModels.catalog.observedAt,
        }) : modelMetadata,
        [antigravityModels.catalog, catalogDirectory, selectedMachineId, selectedMachine?.metadata?.host, modelMetadata]);
        const effectiveModelMetadata = React.useMemo(() => {
            if (selectedAgent === 'antigravity') return antigravityMetadata;
            // While discovery is pending, leave the default to the native CLI.
            if (useMagpie || (discoverLocalDefault && (!magpie.resolved || magpieMetadata))) return magpieMetadata;
            if (selectedAgent === 'codex') return codexMetadata;
            if (selectedAgent !== 'claude' || !claudeModels.catalog) return modelMetadata;
            return {
                ...modelMetadata,
                path: claudeCatalogDirectory ?? '', host: modelMetadata?.host ?? '', flavor: 'claude',
                machineId: selectedMachineId ?? undefined,
                models: claudeModels.catalog.models, modelsUpdatedAt: claudeModels.catalog.observedAt,
            };
        }, [antigravityMetadata, codexMetadata, useMagpie, discoverLocalDefault, magpie.resolved, magpieMetadata, selectedAgent, claudeModels.catalog, modelMetadata, selectedMachineId, claudeCatalogDirectory]);
        React.useEffect(() => {
            const pending = pendingClaudeSelection.current;
            if (selectedAgent !== 'claude' || !claudeModels.catalog || !pending) return;
            pendingClaudeSelection.current = null;
            if (pending.machineId === selectedMachineId && claudeModels.catalog.models.some(model => model.code === pending.model)) {
                draft.setModelMode(pending.model!);
                draft.setEffortLevel(pending.effort);
                setSelectedModelKey(pending.model);
            }
        }, [selectedAgent, selectedMachineId, claudeModels.catalog, draft.setModelMode, draft.setEffortLevel]);
        const verifiedChoice = selectedAgent === 'claude' ? claudeModels.catalog?.models.find(model => model.code === draft.modelMode) : null;
        if (verifiedChoice) verifiedClaudeSelection.current = { scope: claudeSelectionScope, model: { key: verifiedChoice.code, name: verifiedChoice.value } };
        const modelModes = React.useMemo<ModelMode[]>(
            () => {
                const models = selectedAgent === 'antigravity' && antigravityModels.catalog?.models.length === 0 ? []
                    : useMagpie ? magpieModels : getNewSessionModels(selectedAgent, effectiveModelMetadata);
                // A saved explicit identifier remains the user's choice if discovery fails or a catalog removes it.
                const verified = verifiedClaudeSelection.current;
                if (selectedAgent === 'claude' && verified?.scope === claudeSelectionScope && verified.model.key === draft.modelMode
                    && !models.some(model => model.key === draft.modelMode)) {
                    return [...models, verified.model];
                }
                return models;
            },
            [antigravityModels.catalog, effectiveModelMetadata, selectedAgent, getNewSessionModels, draft.modelMode, claudeSelectionScope, useMagpie, magpieModels],
        );
        const composerModels = React.useMemo(() => {
            const currentModels = useMagpie ? getNewSessionModels('codex', codexMetadata) : modelModes;
            const concrete = selectedAgent === 'claude' ? currentModels : currentModels.filter(model => model.key !== 'default');
            const labels = magpieModels.length > 0 && selectedAgent === 'codex' && codexAccountProfileId
                ? { connectionLabel: 'ChatGPT' } : {};
            const normal = selectedAgent === 'codex' && magpieModels.length > 0 && codexAccountProfileId === null
                ? [] : (concrete.length ? concrete : currentModels).map(model => ({
                    ...model, ...labels, key: `${selectedAgent}::${model.key}`,
                }));
            return [...normal, ...(selectedAgent === 'codex' ? magpieModels : []).map(model => ({
                ...model, key: `magpie::${model.key}`, connectionLabel: 'Magpie',
            }))];
        }, [modelModes, magpieModels, selectedAgent, codexAccountProfileId, useMagpie, getNewSessionModels, codexMetadata]);
        // Keep only explicit selections from this composer. Never carry a
        // connection or a stale default across machines, projects or accounts.
        const codexScope = JSON.stringify([selectedMachineId, catalogDirectory, codexAccountProfileId]);
        const previousCodexPick = React.useRef<Pick<typeof draft, 'modelMode' | 'modelSelection' | 'useMagpie' | 'effortLevel' | 'effortSelection'> & { scope: string } | null>(null);
        function switchComposerAgent(key: string) {
            const nextAgent = availableAgents.find(agent => agent.key === key)?.key as NewSessionAgentType | undefined;
            if (!nextAgent || nextAgent === selectedAgent) return;
            if (selectedAgent === 'codex') {
                const { modelMode, modelSelection, useMagpie, effortLevel, effortSelection } = draft;
                previousCodexPick.current = codexAccountProfileId === undefined ? null
                    : { scope: codexScope, modelMode, modelSelection, useMagpie, effortLevel, effortSelection };
            }
            if (nextAgent === 'claude') {
                pendingClaudeSelection.current = { model: draft.modelMode, effort: draft.effortLevel, machineId: selectedMachineId };
                draft.setAgentType(nextAgent);
                const fallback = resolveNewSessionModeSelection({ agent: 'claude', permissionMode: 'default', modelMode: null,
                    effortLevel: draft.effortLevel, agentDefaultOverrides, modelOptions: getNewSessionModels('claude', null) });
                draft.setModelMode(fallback.modelMode);
                draft.setPermissionMode(fallback.permissionMode);
                draft.setEffortLevel(fallback.effortLevel);
                setSelectedModelKey(fallback.modelMode);
                setFastMode(false);
                return;
            }
            // Enter Antigravity on automatic. Its active directory catalog can resolve
            // the native current model without turning historical state into a user pick.
            const metadata = nextAgent === 'antigravity' ? null
                : getLatestSessionModelMetadata({ sessions, selectedMachineId, agent: nextAgent, codexAccountProfileId });
            const selection = resolveNewSessionModeSelection({
                agent: nextAgent,
                permissionMode: 'default',
                modelMode: nextAgent === 'antigravity' ? null : draft.modelMode,
                effortLevel: nextAgent === 'antigravity' ? null : draft.effortLevel,
                modelSelection: draft.modelSelection,
                effortSelection: draft.effortSelection,
                agentDefaultOverrides,
                modelOptions: getNewSessionModels(nextAgent, metadata),
                effortMetadata: metadata,
            });
            draft.setAgentType(nextAgent);
            draft.setPermissionMode(selection.permissionMode);
            if (nextAgent === 'codex') {
                const pick = previousCodexPick.current;
                const defaults = resolveAgentDefaultConfig(agentDefaultOverrides, 'codex');
                if (pick?.scope === codexScope && codexAccountProfileId !== undefined) {
                    if (pick.useMagpie || (pick.modelSelection?.agent === 'codex' && pick.modelSelection.defaultValue === defaults.modelMode)) {
                        draft.setModelMode(pick.modelMode, pick.useMagpie);
                    }
                    if (pick.effortSelection?.agent === 'codex' && pick.effortSelection.defaultValue === defaults.effortLevel) {
                        draft.setEffortLevel(pick.effortLevel);
                    }
                }
            } else {
                draft.setModelMode(selection.modelMode);
                draft.setEffortLevel(selection.effortLevel);
            }
            setSelectedModelKey(selection.modelMode);
            setFastMode(false);
        }
        const configExperience = React.useMemo(
            () => getSessionConfigExperience(selectedAgent),
            [selectedAgent],
        );

        const resolvedModeSelection = React.useMemo(() => (
            resolveNewSessionModeSelection({
                agent: selectedAgent,
                permissionMode: draft.permissionMode,
                permissionSelection: draft.permissionSelection,
                modelMode: draft.modelMode,
                effortLevel: draft.effortLevel,
                modelSelection: useMagpie ? { agent: 'codex', defaultValue: resolveAgentDefaultConfig(agentDefaultOverrides, 'codex').modelMode } : draft.modelSelection,
                effortSelection: draft.effortSelection,
                agentDefaultOverrides,
                modelOptions: modelModes,
                effortMetadata: effectiveModelMetadata,
            })
        ), [agentDefaultOverrides, draft.effortLevel, draft.modelMode, draft.modelSelection, draft.effortSelection, draft.permissionMode, draft.permissionSelection, effectiveModelMetadata, modelModes, selectedAgent, useMagpie]);

        // CLI automatic is an explicit reset even after a concrete catalog arrives.
        const currentModel = selectedAgent === 'antigravity' && resolvedModeSelection.modelMode !== 'default'
            ? modelModes.find(model => model.key === resolvedModeSelection.modelMode) ?? { key: resolvedModeSelection.modelMode, name: resolvedModeSelection.modelMode }
            : useMagpie
            ? magpieModels.find(model => model.key === draft.modelMode) ?? { key: draft.modelMode, name: draft.modelMode }
            : selectedAgent === 'codex' && resolvedModeSelection.modelMode === 'default'
            ? { key: 'default', name: t('agentInput.model.cliAutomatic') }
            : modelModes.find(model => model.key === (selectedAgent === 'codex' ? resolvedModeSelection.modelMode : selectedModelKey ?? resolvedModeSelection.modelMode))
            ?? modelModes.find(model => model.key === resolvedModeSelection.modelMode)
            ?? modelModes[0];
        const currentModelKey = currentModel?.key ?? 'default';
        const explicitCodexMissing = selectedAgent === 'codex' && draft.modelMode !== 'default' && (
            useMagpie ? !magpieModels.some(model => model.key === draft.modelMode)
                : draft.modelSelection?.agent === 'codex'
                  && draft.modelSelection.defaultValue === resolveAgentDefaultConfig(agentDefaultOverrides, 'codex').modelMode
                  && !modelModes.some(model => model.key === draft.modelMode)
        );
        const explicitAntigravityMissing = selectedAgent === 'antigravity' && antigravityModels.verified && !!antigravityModels.catalog
            && resolvedModeSelection.modelMode !== 'default'
            && !antigravityModels.catalog.models.some(model => model.code === resolvedModeSelection.modelMode);
        const displayedModel = explicitCodexMissing && !useMagpie ? { key: draft.modelMode, name: draft.modelMode } : currentModel;

        const effortLevels = React.useMemo<EffortLevel[]>(
            () => selectedAgent === 'codex' && !effectiveModelMetadata?.models?.length ? []
                : getEffortLevelsForModel(selectedAgent, currentModelKey, effectiveModelMetadata),
            [selectedAgent, currentModelKey, effectiveModelMetadata, codexAccountProfileId],
        );

        const antigravityEffortRange = selectedAgent === 'antigravity'
            ? effectiveModelMetadata?.models?.find(model => model.code === currentModelKey)?.supportedEffortLevels : undefined;
        const explicitAntigravityEffortMissing = selectedAgent === 'antigravity' && antigravityModels.verified && !!antigravityModels.catalog
            && !!resolvedModeSelection.effortLevel && resolvedModeSelection.effortLevel !== 'default' && antigravityEffortRange !== undefined
            && !antigravityEffortRange.includes(resolvedModeSelection.effortLevel);
        const antigravitySelectionUnavailable = explicitAntigravityMissing || explicitAntigravityEffortMissing
            || (selectedAgent === 'antigravity' && antigravityModels.verified && antigravityModels.catalog?.models.length === 0);
        const supportsWorktree = !isNoProject && configExperience.showWorktree && getSupportsWorktree(selectedAgent);
        const showModel = configExperience.showModeDetails && modelModes.length > 1;
        const showEffort = configExperience.showModeDetails && (effortLevels.length > 0 || (selectedAgent === 'antigravity' && !!resolvedModeSelection.effortLevel && resolvedModeSelection.effortLevel !== 'default'));
        const supportsFast = selectedAgent === 'codex' && supportsCodexFast(effectiveModelMetadata, currentModelKey);
        const showPermission = configExperience.showPermission && permissionModes.length > 1;



        const resetAntigravityEffortForModel = React.useCallback((nextModel: string) => {
            if (selectedAgent !== 'antigravity' || !resolvedModeSelection.effortLevel) return;
            const supported = getEffortLevelsForModel('antigravity', nextModel, effectiveModelMetadata);
            // A deliberate selection, including reselecting the current model, recovers
            // its native default unless the current effort is still advertised.
            if (!supported.some(level => level.key === resolvedModeSelection.effortLevel)) draft.setEffortLevel(null);
        }, [selectedAgent, resolvedModeSelection.effortLevel, effectiveModelMetadata, draft.setEffortLevel]);

        const modelSelectionScope = JSON.stringify([
            selectedMachineId, selectedAgent, codexAccountProfileId, resolvedModeSelection.modelMode,
        ]);
        const previousModelSelectionScope = React.useRef<string | null>(null);

        // Reset on a new selection/connection, but retain identity on catalog reorder.
        React.useEffect(() => {
            const defaultPermIdx = permissionModes.findIndex(m => m.key === resolvedModeSelection.permissionMode);
            setPermissionIndex(defaultPermIdx >= 0 ? defaultPermIdx : 0);

            const defaultModelIdx = modelModes.findIndex(m => m.key === resolvedModeSelection.modelMode);
            const fallbackKey = selectedAgent === 'antigravity' && resolvedModeSelection.modelMode !== 'default' ? resolvedModeSelection.modelMode
                : modelModes[defaultModelIdx >= 0 ? defaultModelIdx : 0]?.key ?? null;
            const scopeChanged = previousModelSelectionScope.current !== modelSelectionScope;
            previousModelSelectionScope.current = modelSelectionScope;
            setSelectedModelKey(previous => !scopeChanged && modelModes.some(model => model.key === previous)
                ? previous : fallbackKey);

            if (!supportsWorktree) setWorktreeKey('__none__');
        }, [permissionModes, modelModes, modelSelectionScope, supportsWorktree, resolvedModeSelection.permissionMode, resolvedModeSelection.modelMode, selectedAgent]);

        // Wait for the selected model to follow the draft before validating its effort.
        // Otherwise an intermediate model/agent render can overwrite a valid choice.
        React.useEffect(() => {
            // An absent Codex catalog means the connection is still hydrating,
            // not that the chosen model has no effort controls. Do not erase
            // the persisted choice before its capabilities can be validated.
            if (selectedAgent === 'antigravity') return;
            if (selectedAgent === 'codex' && !effectiveModelMetadata?.models?.length) return;
            if (currentModelKey !== resolvedModeSelection.modelMode) return;
            const defaultEffort = resolvedModeSelection.effortLevel;
            if (defaultEffort && effortLevels.length > 0) {
                const idx = effortLevels.findIndex(e => e.key === defaultEffort);
                setEffortIndex(idx >= 0 ? idx : effortLevels.length - 1);
                if (selectedAgent !== 'codex') draft.setEffortLevel(idx >= 0 ? defaultEffort : effortLevels[effortLevels.length - 1]?.key ?? null);
            } else {
                setEffortIndex(0);
                if (selectedAgent !== 'codex') draft.setEffortLevel(effortLevels[0]?.key ?? null);
            }
        }, [draft.setEffortLevel, resolvedModeSelection.effortLevel, resolvedModeSelection.modelMode, currentModelKey, effortLevels, selectedAgent, effectiveModelMetadata]);

        // Auto collapse config once when user starts typing (mobile only, collapsible).
        // On desktop (web / Mac Catalyst) the panel stays expanded. Also skip on
        // the initial render when draft text is restored.
        const hasCollapsedOnceRef = React.useRef(false);
        const isInitialRef = React.useRef(true);
        const isDesktop = Platform.OS === 'web' || isRunningOnMac();
        React.useEffect(() => {
            if (isInitialRef.current) {
                isInitialRef.current = false;
                return;
            }
            if (!collapsible || isSidebar || isDesktop) return;
            if (hasText && !hasCollapsedOnceRef.current) {
                hasCollapsedOnceRef.current = true;
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setIsConfigExpanded(false);
            }
        }, [hasText, collapsible, isSidebar, isDesktop]);

        const toggleConfig = React.useCallback(() => {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setActivePicker(null);
            setIsConfigExpanded(v => !v);
        }, []);

        // iOS uses an inline picker. Android and regular Web render a modal.
        const togglePicker = React.useCallback((type: PickerType, event?: GestureResponderEvent) => {
            if (
                Platform.OS === 'web'
                && event
                && typeof HTMLElement !== 'undefined'
                && event.currentTarget instanceof HTMLElement
            ) {
                pickerTriggerRefs.current[type] = event.currentTarget;
            }
            if (Platform.OS === 'ios') {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            }
            setActivePicker(v => v === type ? null : type);
        }, []);

        // Collapse the open picker (option picked / dismissed).
        const dismissPicker = React.useCallback(() => {
            if (Platform.OS === 'ios') {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            }
            setActivePicker(null);
        }, []);

        const usesModalPicker = !isSidebar && (Platform.OS === 'web' || Platform.OS === 'android');
        useWebPopoverDismiss({
            enabled: !!activePicker && !usesModalPicker,
            onDismiss: dismissPicker,
            isInside: (target) => {
                const panel = inlinePickerRef.current as unknown as HTMLElement | null;
                return !!panel?.contains(target) || Object.values(pickerTriggerRefs.current).some(trigger => trigger?.contains(target));
            },
        });

        React.useEffect(() => {
            const previousPicker = previousPickerRef.current;
            previousPickerRef.current = activePicker;

            if (
                Platform.OS !== 'web'
                || isSidebar
                || activePicker !== null
                || previousPicker === null
                || typeof window === 'undefined'
            ) {
                return;
            }

            const trigger = pickerTriggerRefs.current[previousPicker];
            if (!trigger) {
                return;
            }

            const frame = window.requestAnimationFrame(() => {
                if (
                    activePickerRef.current === null
                    && trigger.isConnected
                ) {
                    trigger.focus();
                }
            });

            return () => window.cancelAnimationFrame(frame);
        }, [activePicker, isSidebar]);

        React.useEffect(() => {
            if (Platform.OS !== 'web' || isSidebar || !activePicker || typeof window === 'undefined') return;
            const handleKeyDown = (event: KeyboardEvent) => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                dismissPicker();
            };
            window.addEventListener('keydown', handleKeyDown, true);
            return () => window.removeEventListener('keydown', handleKeyDown, true);
        }, [activePicker, dismissPicker, isSidebar]);

        React.useEffect(() => {
            if (Platform.OS !== 'web' || isSidebar || !activePicker) return;

            const focusTimer = setTimeout(() => webPickerCloseRef.current?.focus?.(), 0);
            if (typeof window === 'undefined' || typeof document === 'undefined') {
                return () => clearTimeout(focusTimer);
            }

            const handleTabKey = (event: KeyboardEvent) => {
                if (event.key !== 'Tab') return;
                const dialog = webPickerDialogRef.current as unknown as HTMLElement | null;
                if (!dialog) return;
                const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
                    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
                )).filter((element) => !element.hasAttribute('disabled') && element.getAttribute('aria-hidden') !== 'true');
                if (focusable.length === 0) {
                    event.preventDefault();
                    return;
                }
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                const current = document.activeElement;
                if (!dialog.contains(current)) {
                    event.preventDefault();
                    first.focus();
                } else if (event.shiftKey && current === first) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && current === last) {
                    event.preventDefault();
                    first.focus();
                }
            };
            window.addEventListener('keydown', handleTabKey, true);
            return () => {
                clearTimeout(focusTimer);
                window.removeEventListener('keydown', handleTabKey, true);
            };
        }, [activePicker, isSidebar]);

        const isOffline = selectedMachine ? !isMachineOnline(selectedMachine) : false;
        const agent = availableAgents.find(a => a.key === selectedAgent) ?? ALL_AGENTS.find(a => a.key === selectedAgent) ?? availableAgents[0] ?? ALL_AGENTS[0];
        const currentPermission = permissionModes[permissionIndex] ?? permissionModes[0];
        const currentEffort = selectedAgent === 'antigravity'
            ? effortLevels.find(level => level.key === resolvedModeSelection.effortLevel)
                ?? (resolvedModeSelection.effortLevel ? { key: resolvedModeSelection.effortLevel, name: resolvedModeSelection.effortLevel } : null)
            : effortLevels[effortIndex] ?? effortLevels[0] ?? null;
        const permissionStyle = currentPermission?.key !== 'default' ? getPermissionStyle(currentPermission.key) : null;

        // Display values
        const machineName = selectedMachine ? getMachineName(selectedMachine) : 'Select machine';
        const pathName = isNoProject
            ? t('directoryPicker.noProject')
            : trimPathInput(selectedPath)
                ? formatPathRelativeToHome(trimPathInput(selectedPath), selectedHomeDir)
                : '~';
        const worktreeLabel = worktreeKey === '__none__'
            ? 'no worktree'
            : worktreeKey === '__new__'
                ? 'new worktree'
            : worktreeItems?.find(wt => wt.key === worktreeKey)?.label || worktreeKey;

        // Picker data derived from active picker type
        const pickerData = React.useMemo(() => {
            switch (activePicker) {
                case 'machine':
                    return { title: 'Machine', items: machineItems, selectedKey: selectedMachineId, searchPlaceholder: 'search machines...' };
                case 'worktree':
                    return { title: 'Worktree', fixedItems: WORKTREE_FIXED_ITEMS, items: worktreeItems ?? [], selectedKey: worktreeKey, searchPlaceholder: 'search worktrees...' };
                case 'agent':
                    return { title: 'Agent', items: getAgentPickerItems(availableAgents), selectedKey: selectedAgent, searchPlaceholder: 'search agents...' };
                case 'model':
                    return { title: 'Model', items: getModePickerItems(modelModes), selectedKey: currentModelKey, searchPlaceholder: 'search models...' };
                case 'effort':
                    return { title: 'Effort', items: getModePickerItems(effortLevels), selectedKey: currentEffort?.key ?? null, searchPlaceholder: 'search efforts...' };
                case 'permission':
                    return { title: 'Permissions', items: getModePickerItems(permissionModes.filter(mode => isTaskPermissionModeSelectable(selectedAgent, mode.key))), selectedKey: currentPermission?.key ?? null, searchPlaceholder: 'search permissions...' };
                default:
                    return null;
            }
        }, [
            activePicker,
            availableAgents,
            currentEffort?.key,
            currentModelKey,
            currentPermission?.key,
            effortLevels,
            machineItems,
            modelModes,
            permissionModes,
            selectedAgent,
            selectedMachineId,
            worktreeKey,
            worktreeItems,
        ]);

        const handlePickerSelect = React.useCallback((key: string) => {
            switch (activePicker) {
                case 'machine':
                    if (key !== selectedMachineId) {
                        setWorktreeKey('__none__');
                    }
                    setSelectedMachineId(key);
                    break;
                case 'worktree':
                    setWorktreeKey(key);
                    break;
                case 'agent':
                    if (availableAgents.some((candidate) => candidate.key === key)) {
                        switchComposerAgent(key);
                    }
                    break;
                case 'model': {
                    const next = modelModes.findIndex((mode) => mode.key === key);
                    if (next >= 0) {
                        resetAntigravityEffortForModel(key);
                        setSelectedModelKey(key);
                        draft.setModelMode(modelModes[next]?.key ?? 'default');
                        if (!supportsCodexFast(effectiveModelMetadata, key)) setFastMode(false);
                    }
                    break;
                }
                case 'effort': {
                    const next = effortLevels.findIndex((level) => level.key === key);
                    if (next >= 0) {
                        setEffortIndex(next);
                        draft.setEffortLevel(effortLevels[next]?.key ?? null);
                    }
                    break;
                }
                case 'permission': {
                    if (!isTaskPermissionModeSelectable(selectedAgent, key)) break;
                    const next = permissionModes.findIndex((mode) => mode.key === key);
                    if (next >= 0) {
                        if (selectedAgent === 'antigravity' && key === 'bypassPermissions' && draft.permissionMode !== key) {
                            void AppModal.confirm(t('agentInput.taskPermission.riskTitle'), t('agentInput.taskPermission.riskMessage'),
                                { cancelText: t('common.cancel'), confirmText: t('agentInput.taskPermission.riskConfirm'), destructive: true }).then(confirmed => {
                                    if (confirmed) { setPermissionIndex(next); draft.setPermissionMode(key); }
                                });
                            break;
                        }
                        setPermissionIndex(next);
                        draft.setPermissionMode(permissionModes[next]?.key ?? 'default');
                    }
                    break;
                }
            }
            dismissPicker();
        }, [
            activePicker,
            availableAgents,
            dismissPicker,
            draft.setEffortLevel,
            draft.setModelMode,
            effectiveModelMetadata,
            selectedAgent,
            setFastMode,
            draft.setPermissionMode,
            effortLevels,
            modelModes,
            permissionModes,
            selectedMachineId,
            setSelectedAgent,
            switchComposerAgent,
            resetAntigravityEffortForModel,
            setSelectedMachineId,
            setWorktreeKey,
        ]);

        // Expose the live selection + a way to dismiss pickers to the host.
        const antigravityDefaults = resolveAgentDefaultConfig(agentDefaultOverrides, 'antigravity');
        const awaitingNativeAntigravityModel = selectedAgent === 'antigravity' && !antigravityModels.verified
            && (!draft.modelMode || draft.modelMode === 'default') && antigravityDefaults.modelMode === 'default';
        const awaitingNativeAntigravityEffort = selectedAgent === 'antigravity' && !antigravityModels.verified
            && (!draft.effortLevel || draft.effortLevel === 'default') && (!antigravityDefaults.effortLevel || antigravityDefaults.effortLevel === 'default');
        React.useImperativeHandle(ref, () => ({
            getSelection: () => ({
                ...(explicitCodexMissing || antigravitySelectionUnavailable || (selectedAgent === 'claude' && draft.modelMode && !modelModes.some(model => model.key === draft.modelMode))
                    ? { modelUnavailable: true } : {}),
                permissionKey: currentPermission?.key,
                modelKey: currentModelKey === 'default' || awaitingNativeAntigravityModel ? undefined : currentModelKey,
                effortKey: selectedAgent === 'antigravity' ? (awaitingNativeAntigravityEffort ? null : resolvedModeSelection.effortLevel) : selectedAgent === 'codex' && !effectiveModelMetadata?.models?.length ? null
                    : selectedAgent === 'codex' && resolvedModeSelection.effortLevel === 'default' ? 'default'
                    : normalizeModelEffortKey(selectedAgent, currentModelKey, resolvedModeSelection.effortLevel ?? null, effectiveModelMetadata) ?? null,
                worktreeKey: effectiveWorktreeKey,
                fastMode: supportsFast && fastMode,
                ...(useMagpie ? { magpieModel: draft.modelMode, expectedCodexAccountProfileId: null }
                    : selectedAgent === 'codex' && codexAccountProfileId !== undefined
                      ? { expectedCodexAccountProfileId: codexAccountProfileId } : {}),
            }),
            closePickers: dismissPicker,
        }), [currentPermission?.key, currentModelKey, draft.modelMode, modelModes, draft.effortLevel, resolvedModeSelection.effortLevel, effectiveWorktreeKey, fastMode, supportsFast, dismissPicker, selectedAgent, codexAccountProfileId, effectiveModelMetadata, explicitCodexMissing, antigravitySelectionUnavailable, awaitingNativeAntigravityModel, awaitingNativeAntigravityEffort, useMagpie]);

        // Android uses a bottom sheet so options do not expand inside the
        // composer. iOS and desktop sidebars retain their existing inline layout.
        const isWeb = Platform.OS === 'web';
        const isAndroid = Platform.OS === 'android';

        const renderPickerContent = React.useCallback((type: PickerType, embedded: boolean) => (
            type === 'path' ? (
                <PathPickerContent
                    title="Project"
                    items={pathItems}
                    value={selectedPath}
                    homeDir={selectedHomeDir}
                    machineId={selectedMachineId}
                    machineOnline={selectedMachine ? isMachineOnline(selectedMachine) : false}
                    onChangeValue={handleSelectedPathChange}
                    onDone={dismissPicker}
                    embedded={embedded}
                    allowNoProject
                />
            ) : pickerData ? (
                <PickerContent
                    {...pickerData}
                    onSelect={handlePickerSelect}
                    embedded={embedded}
                />
            ) : null
        ), [
            dismissPicker,
            handleSelectedPathChange,
            handlePickerSelect,
            pathItems,
            pickerData,
            selectedHomeDir,
            selectedMachine,
            selectedMachineId,
            selectedPath,
        ]);

        const renderActivePickerPopover = React.useCallback((type: PickerType) => {
            if (activePicker !== type || usesModalPicker) {
                return null;
            }

            const embedded = isSidebar || !isWeb;
            return (
                <View ref={inlinePickerRef} testID={`session-config-inline-picker-${type}`} style={[
                    styles.popover,
                    isSidebar
                        ? styles.sidebarPopover
                        : isWeb
                            ? { backgroundColor: theme.colors.header.background }
                            : styles.inlinePopover,
                ]}>
                    {renderPickerContent(type, embedded)}
                </View>
            );
        }, [
            activePicker,
            isSidebar,
            isWeb,
            renderPickerContent,
            theme.colors.header.background,
            usesModalPicker,
        ]);

        const modalBody = activePicker && usesModalPicker ? (
            <>
                <Pressable
                    testID="session-config-picker-scrim"
                    style={styles.webPickerScrim}
                    onPress={dismissPicker}
                    accessibilityRole="button"
                    accessibilityLabel={t('devTools.close')}
                />
                <View
                    ref={isWeb ? webPickerDialogRef : undefined}
                    role="dialog"
                    accessibilityViewIsModal
                    testID={`session-config-picker-${activePicker}`}
                    style={isAndroid ? [
                        styles.androidPickerSheet,
                        { maxHeight: Math.min(640, viewport.height * 0.82) },
                    ] : [
                        styles.webPickerDialog,
                        {
                            width: Math.min(520, Math.max(0, viewport.width - 64)),
                            maxHeight: Math.min(560, Math.max(0, viewport.height - 64)),
                        },
                    ]}
                >
                    {isAndroid && <View style={styles.androidPickerHandle} />}
                    <Pressable
                        ref={isWeb ? webPickerCloseRef : undefined}
                        testID="session-config-picker-close"
                        onPress={dismissPicker}
                        accessibilityRole="button"
                        accessibilityLabel={t('devTools.close')}
                        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                            isAndroid ? styles.androidPickerClose : styles.webPickerClose,
                            (pressed || hovered) && styles.configRowPressed,
                        ]}
                    >
                        <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
                    </Pressable>
                    {isAndroid ? (
                        <ScrollView
                            style={styles.androidPickerContentScroll}
                            nestedScrollEnabled
                            keyboardShouldPersistTaps="handled"
                        >
                            {renderPickerContent(activePicker, false)}
                        </ScrollView>
                    ) : renderPickerContent(activePicker, false)}
                </View>
            </>
        ) : null;

        const modalPicker = modalBody ? (
            <Modal
                visible
                transparent
                animationType={isAndroid ? 'slide' : 'fade'}
                onRequestClose={dismissPicker}
            >
                {isAndroid ? (
                    <KeyboardAvoidingView behavior="height" style={styles.androidPickerModalRoot}>
                        {modalBody}
                    </KeyboardAvoidingView>
                ) : (
                    <View style={styles.webPickerModalRoot}>
                        {modalBody}
                    </View>
                )}
            </Modal>
        ) : null;

        if (isComposer) {
            const machineControls = <View testID="new-session-composer-context" style={styles.composerContextRow}>
                            <Pressable
                                ref={(node) => capturePickerTrigger('machine', node)}
                                testID="session-config-machine-trigger"
                                accessibilityRole="button"
                                accessibilityLabel={`${t('devTools.machine')}: ${machineName}`}
                                accessibilityState={{ expanded: activePicker === 'machine' }}
                                aria-expanded={activePicker === 'machine'}
                                onPress={(event) => togglePicker('machine', event)}
                                onHoverIn={() => setHoveredComposerControl('machine')}
                                onHoverOut={() => setHoveredComposerControl(null)}
                                style={(p: { pressed: boolean; hovered?: boolean }) => [styles.composerConfigChip, (p.pressed || hoveredComposerControl === 'machine') && styles.composerConfigChipPressed]}
                            >
                                <View style={[styles.composerStatusDot, {
                                    backgroundColor: isOffline ? theme.colors.status.disconnected : theme.colors.status.connected,
                                }]} />
                                <Text style={styles.composerConfigChipText} numberOfLines={1}>{machineName}</Text>
                                <Ionicons name="chevron-down" size={11} color={theme.colors.textSecondary} />
                            <ComposerTooltip testID="composer-machine-tooltip" label={t('devTools.machine')} visible={isWeb && hoveredComposerControl === 'machine' && activePicker !== 'machine'} />
                                </Pressable>

                            {!isOffline && configExperience.showPath && (
                                <Pressable
                                    ref={(node) => capturePickerTrigger('path', node)}
                                    testID="session-config-path-trigger"
                                    accessibilityRole="button"
                                    accessibilityLabel={isNoProject ? t('directoryPicker.noProject') : `Project: ${pathName}`}
                                    accessibilityState={{ expanded: activePicker === 'path' }}
                                    aria-expanded={activePicker === 'path'}
                                    onPress={(event) => togglePicker('path', event)}
                                onHoverIn={() => setHoveredComposerControl('path')}
                                onHoverOut={() => setHoveredComposerControl(null)}
                                    style={(p: { pressed: boolean; hovered?: boolean }) => [styles.composerConfigChip, (p.pressed || hoveredComposerControl === 'path') && styles.composerConfigChipPressed]}
                                >
                                    {isNoProject ? (
                                        <NoProjectIcon size={14} color={theme.colors.textSecondary} />
                                    ) : (
                                        <Ionicons name="folder-outline" size={14} color={theme.colors.textSecondary} />
                                    )}
                                    <Text style={styles.composerConfigChipText} numberOfLines={1}>{pathName}</Text>
                                    <Ionicons name="chevron-down" size={11} color={theme.colors.textSecondary} />
                                <ComposerTooltip testID="composer-path-tooltip" label={isNoProject ? t('directoryPicker.noProject') : 'Project'} visible={isWeb && hoveredComposerControl === 'path' && activePicker !== 'path'} />
                                </Pressable>
                            )}

            </View>;
            const permissionControl = isWeb ? <>{
!isOffline && showPermission && (selectedAgent === 'claude' || selectedAgent === 'codex' || selectedAgent === 'antigravity' ? (
                                <SessionComposerPermissionSelector
                                    online supported supportsAutomatic={supportsTaskPermissionLevel(selectedAgent, 'automatic')}
                                    fullAccessOnly
                                    level={getTaskPermissionLevelForAgentMode(selectedAgent, currentPermission?.key)}
                                    currentMode={currentPermission?.key}
                                    unavailableReason={null}
                                    onLevelChange={async level => {
                                        const mode = getAgentPermissionModeForTaskLevel(selectedAgent, level);
                                        const index = permissionModes.findIndex(option => option.key === mode);
                                        if (index < 0 || !mode) return false;
                                        if (selectedAgent === 'antigravity' && level === 'full-access' && currentPermission?.key !== mode
                                            && !await AppModal.confirm(t('agentInput.taskPermission.riskTitle'), t('agentInput.taskPermission.riskMessage'),
                                                { cancelText: t('common.cancel'), confirmText: t('agentInput.taskPermission.riskConfirm'), destructive: true })) return false;
                                        setPermissionIndex(index);
                                        draft.setPermissionMode(mode);
                                        return true;
                                    }}
                                />
                            ) : (
                                <Pressable
                                    ref={(node) => capturePickerTrigger('permission', node)}
                                    testID="session-config-permission-trigger"
                                    accessibilityRole="button"
                                    accessibilityLabel={`Permissions: ${currentPermission?.name}`}
                                    accessibilityState={{ expanded: activePicker === 'permission' }}
                                    aria-expanded={activePicker === 'permission'}
                                    onPress={(event) => togglePicker('permission', event)}
                                onHoverIn={() => setHoveredComposerControl('permission')}
                                onHoverOut={() => setHoveredComposerControl(null)}
                                    style={(p: { pressed: boolean; hovered?: boolean }) => [styles.composerConfigCompactTrigger, (p.pressed || hoveredComposerControl === 'permission') && styles.composerConfigCompactPressed]}
                                >
                                    <Ionicons
                                        name={permissionStyle?.icon ?? 'shield-outline'}
                                        size={14}
                                        color={permissionStyle?.color ?? theme.colors.textSecondary}
                                    />
                                    <Text style={styles.composerConfigCompactText} numberOfLines={1}>{currentPermission?.name}</Text>
                                <ComposerTooltip testID="composer-permission-tooltip" label={t('agentInput.taskPermission.title')} visible={isWeb && hoveredComposerControl === 'permission' && activePicker !== 'permission'} />
                                </Pressable>
                            ))
            }</> : null;
            const modelControl = <>{
!isOffline && (availableAgents.length === 0 ? (
                                <Pressable testID="session-composer-configure-agents" accessibilityRole="button"
                                    accessibilityLabel={t('codingAgents.noneEnabled')}
                                    onPress={() => openSettingsRoute('/settings/coding-agents', { machineId: selectedMachineId ?? '' })}
                                    style={({ pressed }) => [styles.composerConfigCompactTrigger, pressed && styles.composerConfigCompactPressed]}>
                                    <Ionicons name="settings-outline" size={16} color={theme.colors.textSecondary} />
                                    <Text style={styles.composerConfigCompactText} numberOfLines={1}>{t('settings.codingAgents')}</Text>
                                </Pressable>
                            ) : (
                                <SessionComposerModeSelector
                                    compact={!isWeb || viewport.width < 600}
                                    unifiedCodex={selectedAgent === 'codex'}
                                    online={!isOffline}
                                    preferModelList={canDiscoverMagpie}
                                    modelsLoading={(selectedAgent === 'antigravity' && antigravityModels.loading)
                                        || (selectedAgent === 'codex' && canDiscoverCodex && !useMagpie && !codexMetadata?.models?.length && codexCatalog.loading)}
                                    modelsError={(selectedAgent === 'antigravity' && antigravityModels.error)
                                        || (selectedAgent === 'codex' && canDiscoverCodex && !useMagpie && !codexMetadata?.models?.length && codexCatalog.error)}
                                    selectionUnavailable={antigravitySelectionUnavailable}
                                    ownerScope={JSON.stringify([selectedMachineId, catalogDirectory, codexAccountProfileId])}
                                    model={displayedModel ? { ...displayedModel, key: `${useMagpie || (selectedAgent === 'codex' && codexAccountProfileId === null && magpieModels.some(model => model.key === displayedModel.key)) ? 'magpie' : selectedAgent}::${displayedModel.key}` } : null}
                                    modelOptions={composerModels}
                                    refreshScope={JSON.stringify([
                                        selectedMachineId,
                                        selectedAgent,
                                        selectedAgent === 'claude'
                                            ? claudeCatalogDirectory
                                            : selectedAgent === 'codex'
                                                ? codexCatalogDirectory
                                                : catalogDirectory,
                                        selectedAgent === 'codex' ? codexAccountProfileId : null,
                                    ])}
                                    onOpenModels={selectedAgent === 'antigravity' ? antigravityModels.ensureFresh : undefined}
                                    onRefreshModels={canDiscoverMagpie || canDiscoverCodex || selectedAgent === 'claude' || selectedAgent === 'antigravity'
                                        ? async () => {
                                            const results = await Promise.allSettled([
                                                canDiscoverMagpie ? magpie.refresh() : Promise.resolve(),
                                                canDiscoverCodex ? codexCatalog.refresh() : Promise.resolve(),
                                                selectedAgent === 'claude' ? claudeModels.refresh() : Promise.resolve(),
                                                selectedAgent === 'antigravity' ? antigravityModels.refresh() : Promise.resolve(),
                                            ]);
                                            const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
                                            if (rejected) throw rejected.reason;
                                        } : undefined}
                                    effort={showEffort ? currentEffort : null}
                                    effortOptions={showEffort ? effortLevels : []}
                                    fastMode={fastMode}
                                    supportsFast={supportsFast}
                                    onFastModeChange={setFastMode}
                                    agentSwitcher={{
                                        id: selectedAgent,
                                        current: useMagpie ? 'Magpie' : ALL_AGENTS.find(agent => agent.key === selectedAgent)?.label ?? selectedAgent,
                                        options: availableAgents,
                                        onSelect: switchComposerAgent,
                                    }}
                                    onModelChange={(key) => {
                                        pendingClaudeSelection.current = null;
                                        if (key.startsWith('magpie::')) {
                                            const modelId = key.slice('magpie::'.length);
                                            if (!canDiscoverMagpie || !magpieModels.some(model => model.key === modelId)) return;
                                            if (selectedAgent !== 'codex') {
                                                draft.setAgentType('codex');
                                                draft.setPermissionMode('default');
                                                draft.setEffortLevel(null);
                                            }
                                            setSelectedModelKey(modelId);
                                            draft.setModelMode(modelId, true);
                                            setFastMode(false);
                                            return;
                                        }
                                        const prefix = `${selectedAgent}::`;
                                        if (!key.startsWith(prefix)) return;
                                        const nextModel = key.slice(prefix.length);
                                        if (!(useMagpie ? getNewSessionModels('codex', codexMetadata) : modelModes).some(mode => mode.key === nextModel)) return;
                                        if (selectedAgent === 'claude') {
                                            verifiedClaudeSelection.current = { scope: claudeSelectionScope, model: modelModes.find(mode => mode.key === nextModel)! };
                                        }
                                        resetAntigravityEffortForModel(nextModel);
                                        setSelectedModelKey(nextModel);
                                        draft.setModelMode(nextModel);
                                        if (!supportsCodexFast(selectedAgent === 'codex' ? codexMetadata : effectiveModelMetadata, nextModel)) setFastMode(false);
                                    }}
                                    onEffortChange={(key) => {
                                        const next = effortLevels.findIndex((level) => level.key === key);
                                        if (next >= 0) { setEffortIndex(next); draft.setEffortLevel(effortLevels[next].key); }
                                    }}
                                />
                            ))
            }</>;
            const pickers = <>
                {!hasLockedWorkspace && renderActivePickerPopover('machine')}
                {!hasLockedWorkspace && configExperience.showPath && renderActivePickerPopover('path')}
                {renderActivePickerPopover('permission')}
                {modalPicker}
            </>;
            if (renderComposer) {
                return <>{renderComposer({ leading: permissionControl, trailing: modelControl, below: hasLockedWorkspace ? null : machineControls })}{pickers}</>;
            }
            return <>
                <View testID="new-session-composer-config" style={[styles.composerConfigBox, activePicker && isWeb && styles.configBoxWithPopover]}>
                    <View testID="new-session-composer-config-controls" style={styles.composerConfigContent}>
                        {machineControls}{permissionControl}{modelControl}
                    </View>
                    {pickers}
                </View>
            </>;
        }

        return (
            <>
                <View style={[
                    styles.configBox,
                    // Web popovers overflow the box (shadow/positioning); native inline
                    // pickers stay clipped inside the rounded box like an accordion.
                    activePicker && isWeb && styles.configBoxWithPopover,
                    isSidebar && styles.sidebarConfigBox,
                ]}>
                    {isSidebar || isConfigExpanded ? (
                        <>
                            <View style={styles.configRowWithToggle}>
                                <Pressable
                                    ref={(node) => capturePickerTrigger('machine', node)}
                                    testID="session-config-machine-trigger"
                                    accessibilityRole="button"
                                    accessibilityLabel={`${t('devTools.machine')}: ${machineName}`}
                                    accessibilityState={{ expanded: activePicker === 'machine' }}
                                    aria-expanded={activePicker === 'machine'}
                                    style={(p: { pressed: boolean; hovered?: boolean }) => [
                                        styles.configRow,
                                        { flex: 1 },
                                        (p.pressed || p.hovered) && styles.configRowPressed,
                                    ]}
                                    onPress={(event) => togglePicker('machine', event)}
                                >
                                    <Ionicons name="desktop-outline" size={15} color={theme.colors.textSecondary} />
                                    <Text style={[styles.configLabel, styles.configValueText]} numberOfLines={1}>
                                        {machineName}
                                    </Text>
                                    <Ionicons name="chevron-down" size={13} color={theme.colors.textSecondary} />
                                </Pressable>
                                {collapsible && !isSidebar && (
                                    <Pressable
                                        onPress={toggleConfig}
                                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                        style={(p: { pressed: boolean; hovered?: boolean }) => [styles.collapseToggle, (p.pressed || p.hovered) && styles.configRowPressed]}
                                    >
                                        <Ionicons name="chevron-up" size={16} color={theme.colors.textSecondary} />
                                    </Pressable>
                                )}
                            </View>
                            {renderActivePickerPopover('machine')}

                            {isOffline && (
                                <View style={styles.offlineHelp}>
                                    <Ionicons name="cloud-offline-outline" size={14} color={theme.colors.status.disconnected} />
                                    <View style={{ flex: 1 }}>
                                        <Text style={[styles.offlineHelpTitle, { color: theme.colors.status.disconnected }]}>
                                            {t('newSession.machineOffline')}
                                        </Text>
                                        <Text style={[styles.offlineHelpText, { color: theme.colors.textSecondary }]}>
                                            {t('machine.offlineHelp')}
                                            {'\n'}{t('newSession.switchMachinesHint')}
                                        </Text>
                                    </View>
                                </View>
                            )}

                            <View style={{ opacity: isOffline ? 0.4 : 1, pointerEvents: isOffline ? 'none' : 'auto' }}>
                                {configExperience.showPath && (
                                    <>
                                        <Pressable
                                            testID="session-config-path-trigger"
                                            style={(p: { pressed: boolean; hovered?: boolean }) => [styles.configRow, (p.pressed || p.hovered) && styles.configRowPressed]}
                                            onPress={(event) => togglePicker('path', event)}
                                        >
                                            {isNoProject ? (
                                                <NoProjectIcon size={15} color={theme.colors.textSecondary} />
                                            ) : (
                                                <Ionicons name="folder-outline" size={15} color={theme.colors.textSecondary} />
                                            )}
                                            <Text style={[styles.configLabel, styles.configValueText]} numberOfLines={1}>
                                                {pathName}
                                            </Text>
                                            <Ionicons name="chevron-down" size={13} color={theme.colors.textSecondary} />
                                        </Pressable>
                                        {renderActivePickerPopover('path')}
                                    </>
                                )}

                                {(
                                    <>
                                        <View style={styles.configRow}>
                                            <Pressable
                                                ref={(node) => capturePickerTrigger('agent', node)}
                                                testID="session-config-agent-trigger"
                                                onPress={(event) => togglePicker('agent', event)}
                                                accessibilityRole="button"
                                                accessibilityLabel={`${t('agents.title')}: ${agent.label}`}
                                                accessibilityState={{ expanded: activePicker === 'agent' }}
                                                aria-expanded={activePicker === 'agent'}
                                                style={(p: { pressed: boolean; hovered?: boolean }) => [styles.configInlineField, (p.pressed || p.hovered) && styles.configRowPressed]}
                                            >
                                                <RNImage
                                                    source={agentIcons[agent.key]}
                                                    style={[styles.agentIcon, { tintColor: theme.colors.textSecondary }]}
                                                    resizeMode="contain"
                                                />
                                                <Text style={[styles.configLabel, styles.configInlineText]} numberOfLines={1}>
                                                    {agent.label}
                                                </Text>
                                                <Ionicons name="chevron-down" size={12} color={theme.colors.textSecondary} />
                                            </Pressable>

                                            {showModel && (
                                                <>
                                                    <Text style={[styles.configLabel, { color: theme.colors.textSecondary }]}>·</Text>
                                                    <Pressable
                                                        onPress={(event) => togglePicker('model', event)}
                                                        accessibilityRole="button"
                                                        accessibilityLabel={currentModel.name}
                                                        accessibilityState={{ expanded: activePicker === 'model' }}
                                                        testID="session-config-model-trigger"
                                                        style={(p: { pressed: boolean; hovered?: boolean }) => [styles.configInlineField, (p.pressed || p.hovered) && styles.configRowPressed]}
                                                    >
                                                        <Text style={[styles.configLabel, styles.configInlineText, { color: theme.colors.textSecondary }]} numberOfLines={1}>
                                                            {currentModel.name}
                                                        </Text>
                                                        <Ionicons name="chevron-down" size={12} color={theme.colors.textSecondary} />
                                                    </Pressable>
                                                </>
                                            )}

                                            {showEffort && (
                                                <>
                                                    <Text style={[styles.configLabel, { color: theme.colors.textSecondary }]}>·</Text>
                                                    <Pressable onPress={(event) => togglePicker('effort', event)} style={(p: { pressed: boolean; hovered?: boolean }) => [styles.configInlineField, (p.pressed || p.hovered) && styles.configRowPressed]}>
                                                        <Text style={[styles.configLabel, styles.configInlineText, { color: theme.colors.textSecondary }]} numberOfLines={1}>
                                                            {currentEffort?.name}
                                                        </Text>
                                                        <Ionicons name="chevron-down" size={12} color={theme.colors.textSecondary} />
                                                    </Pressable>
                                                </>
                                            )}
                                            {supportsFast && (
                                                <>
                                                    <Text style={[styles.configLabel, { color: theme.colors.textSecondary }]}>·</Text>
                                                    <Pressable
                                                        accessibilityRole="switch"
                                                        accessibilityLabel="Fast"
                                                        accessibilityState={{ checked: fastMode }}
                                                        testID="session-config-fast-toggle"
                                                        onPress={() => setFastMode(!fastMode)}
                                                        style={(p: { pressed: boolean; hovered?: boolean }) => [styles.configFastToggle, (p.pressed || p.hovered) && styles.configRowPressed]}
                                                    >
                                                        <Ionicons name="flash-outline" size={14} color={fastMode ? theme.colors.accent : theme.colors.textSecondary} />
                                                    </Pressable>
                                                </>
                                            )}
                                        </View>
                                        {renderActivePickerPopover('agent')}
                                        {renderActivePickerPopover('model')}
                                        {renderActivePickerPopover('effort')}
                                    </>
                                )}

                                {showPermission && (
                                    <Pressable
                                        style={(p: { pressed: boolean; hovered?: boolean }) => [styles.configRow, (p.pressed || p.hovered) && styles.configRowPressed]}
                                        onPress={(event) => togglePicker('permission', event)}
                                    >
                                        <Ionicons
                                            name={permissionStyle?.icon ?? 'shield-outline'}
                                            size={15}
                                            color={theme.colors.textSecondary}
                                        />
                                        <Text style={[styles.configLabel, styles.configValueText]} numberOfLines={1}>
                                            {currentPermission?.name}
                                        </Text>
                                        <Ionicons name="chevron-down" size={13} color={theme.colors.textSecondary} />
                                    </Pressable>
                                )}
                                {renderActivePickerPopover('permission')}

                                {supportsWorktree && (
                                    <>
                                        <Pressable
                                            testID="session-config-worktree-trigger"
                                            style={(p: { pressed: boolean; hovered?: boolean }) => [styles.configRow, (p.pressed || p.hovered) && styles.configRowPressed]}
                                            onPress={(event) => togglePicker('worktree', event)}
                                        >
                                            <Ionicons name="git-branch-outline" size={15} color={theme.colors.textSecondary} />
                                            <Text style={[styles.configLabel, styles.configValueText]} numberOfLines={1}>
                                                {worktreeLabel}
                                            </Text>
                                            <Ionicons name="chevron-down" size={13} color={theme.colors.textSecondary} />
                                        </Pressable>
                                        {renderActivePickerPopover('worktree')}
                                    </>
                                )}
                            </View>
                        </>
                    ) : (
                        <>
                            <View style={styles.configRowWithToggle}>
                                <Pressable
                                    style={(p: { pressed: boolean; hovered?: boolean }) => [styles.collapsedRow, { flex: 1 }, (p.pressed || p.hovered) && styles.configRowPressed]}
                                    onPress={(event) => togglePicker('path', event)}
                                >
                                    {isNoProject ? (
                                        <NoProjectIcon size={15} color={theme.colors.textSecondary} />
                                    ) : (
                                        <Ionicons
                                            name={'folder-outline'}
                                            size={15}
                                            color={theme.colors.textSecondary}
                                        />
                                    )}
                                    <Text style={[styles.configLabel, { flex: 1 }]} numberOfLines={1}>
                                        {pathName}
                                    </Text>
                                </Pressable>
                                <Pressable
                                    onPress={toggleConfig}
                                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                    style={(p: { pressed: boolean; hovered?: boolean }) => [styles.collapseToggle, (p.pressed || p.hovered) && styles.configRowPressed]}
                                >
                                    <Ionicons name="chevron-down" size={16} color={theme.colors.textSecondary} />
                                </Pressable>
                            </View>
                            {configExperience.showPath && renderActivePickerPopover('path')}

                            <View style={styles.collapsedIconsRow}>
                                <Pressable
                                    onPress={(event) => togglePicker('machine', event)}
                                    hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                    style={(p: { pressed: boolean; hovered?: boolean }) => [styles.collapsedIconButton, (p.pressed || p.hovered) && styles.configRowPressed]}
                                >
                                    <Ionicons name="desktop-outline" size={14} color={isOffline ? theme.colors.status.disconnected : theme.colors.textSecondary} />
                                </Pressable>

                                {(
                                    <Pressable
                                        onPress={(event) => togglePicker('agent', event)}
                                        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                        style={(p: { pressed: boolean; hovered?: boolean }) => [styles.collapsedIconButton, (p.pressed || p.hovered) && styles.configRowPressed]}
                                    >
                                        <RNImage
                                            source={agentIcons[agent.key]}
                                            style={[styles.collapsedAgentIcon, { tintColor: theme.colors.textSecondary }]}
                                            resizeMode="contain"
                                        />
                                    </Pressable>
                                )}

                                {showModel && (
                                    <Pressable
                                        onPress={(event) => togglePicker('model', event)}
                                        accessibilityRole="button"
                                        accessibilityLabel={currentModel.name}
                                        accessibilityState={{ expanded: activePicker === 'model' }}
                                        testID="session-config-model-trigger"
                                        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                        style={(p: { pressed: boolean; hovered?: boolean }) => [styles.collapsedIconButton, (p.pressed || p.hovered) && styles.configRowPressed]}
                                    >
                                        <Ionicons name="hardware-chip-outline" size={14} color={theme.colors.textSecondary} />
                                    </Pressable>
                                )}

                                {showEffort && (
                                    <Pressable
                                        onPress={(event) => togglePicker('effort', event)}
                                        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                        style={(p: { pressed: boolean; hovered?: boolean }) => [styles.collapsedIconButton, (p.pressed || p.hovered) && styles.configRowPressed]}
                                    >
                                        <Ionicons name="speedometer-outline" size={14} color={theme.colors.textSecondary} />
                                    </Pressable>
                                )}

                                {showPermission && (
                                    <Pressable
                                        onPress={(event) => togglePicker('permission', event)}
                                        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                        style={(p: { pressed: boolean; hovered?: boolean }) => [styles.collapsedIconButton, (p.pressed || p.hovered) && styles.configRowPressed]}
                                    >
                                        <Ionicons
                                            name={permissionStyle?.icon ?? 'shield-outline'}
                                            size={14}
                                            color={permissionStyle?.color ?? theme.colors.textSecondary}
                                        />
                                    </Pressable>
                                )}

                                {supportsWorktree && (
                                    <Pressable
                                        onPress={(event) => togglePicker('worktree', event)}
                                        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                        style={(p: { pressed: boolean; hovered?: boolean }) => [styles.collapsedIconButton, (p.pressed || p.hovered) && styles.configRowPressed]}
                                    >
                                        <Ionicons name="git-branch-outline" size={14} color={theme.colors.textSecondary} />
                                    </Pressable>
                                )}
                            </View>
                            {renderActivePickerPopover('machine')}
                            {renderActivePickerPopover('agent')}
                            {renderActivePickerPopover('model')}
                            {renderActivePickerPopover('effort')}
                            {renderActivePickerPopover('permission')}
                            {renderActivePickerPopover('worktree')}

                            {isOffline && (
                                <View style={styles.offlineHelp}>
                                    <Ionicons name="cloud-offline-outline" size={14} color={theme.colors.status.disconnected} />
                                    <View style={{ flex: 1 }}>
                                        <Text style={[styles.offlineHelpTitle, { color: theme.colors.status.disconnected }]}>
                                            {t('newSession.machineOffline')}
                                        </Text>
                                        <Text style={[styles.offlineHelpText, { color: theme.colors.textSecondary }]}>
                                            {t('machine.offlineHelp')}
                                            {'\n'}{t('newSession.switchMachinesHint')}
                                        </Text>
                                    </View>
                                </View>
                            )}
                        </>
                    )}
                </View>

                {modalPicker}
            </>
        );
    },
);

const styles = StyleSheet.create((theme) => ({
    androidPickerModalRoot: {
        flex: 1,
        justifyContent: 'flex-end',
    },
    androidPickerSheet: {
        width: '100%',
        flexShrink: 1,
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        backgroundColor: theme.colors.header.background,
        paddingTop: 8,
        paddingBottom: 16,
        overflow: 'hidden',
    },
    androidPickerHandle: {
        width: 36,
        height: 4,
        alignSelf: 'center',
        borderRadius: 2,
        backgroundColor: theme.colors.divider,
        marginBottom: 4,
    },
    androidPickerClose: {
        width: 44,
        height: 36,
        alignSelf: 'flex-end',
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 12,
        borderRadius: 18,
        backgroundColor: theme.colors.surface,
    },
    androidPickerContentScroll: {
        flexGrow: 0,
        flexShrink: 1,
    },
    webPickerModalRoot: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 32,
    },
    webPickerScrim: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.46)',
    },
    webPickerDialog: {
        borderRadius: 16,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.header.background,
        overflow: 'hidden',
        ...Platform.select({
            web: {
                boxShadow: '0 24px 70px rgba(0, 0, 0, 0.32)',
            },
            default: {},
        }),
    },
    webPickerClose: {
        position: 'absolute',
        top: 10,
        right: 10,
        zIndex: 2,
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.surface,
    },
    composerContextRow: {
        flexDirection: 'row', alignItems: 'center', gap: 4,
        minWidth: 0, minHeight: 42, paddingHorizontal: 10, paddingVertical: 4,
        marginHorizontal: 10, marginTop: -1,
        borderBottomLeftRadius: 16, borderBottomRightRadius: 16,
        borderWidth: StyleSheet.hairlineWidth, borderTopWidth: 0,
        borderColor: theme.colors.divider, backgroundColor: theme.colors.surfaceHighest,
    },
    composerConfigBox: {
        minWidth: 0,
        flex: 1,
        flexShrink: 1,
        overflow: 'hidden',
    },
    composerConfigContent: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 4,
        paddingRight: 4,
    },
    composerConfigChip: {
        height: 32,
        minWidth: 0,
        maxWidth: '100%',
        flexShrink: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 9,
        borderRadius: 10,
    },
    composerConfigCompactTrigger: {
        height: 32,
        minWidth: 0,
        flexShrink: 1,
        maxWidth: 168,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 7,
        borderRadius: 9,
    },
    composerConfigCompactPressed: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    composerFastToggle: {
        width: 32,
        height: 32,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 9,
    },
    composerConfigChipPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    composerStatusDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        flexShrink: 0,
    },
    composerAgentIcon: {
        width: 14,
        height: 14,
        flexShrink: 0,
    },
    composerConfigChipText: {
        minWidth: 0,
        flexShrink: 1,
        color: theme.colors.button.secondary.tint,
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    composerConfigCompactText: {
        minWidth: 0,
        flexShrink: 1,
        color: theme.colors.textSecondary,
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    configBox: {
        backgroundColor: theme.colors.input.background,
        borderRadius: Platform.select({ default: 16, android: 20 }),
        paddingVertical: 4,
        paddingHorizontal: 4,
        overflow: 'hidden',
    },
    configBoxWithPopover: {
        overflow: 'visible',
    },
    sidebarConfigBox: {
        backgroundColor: 'transparent',
        borderRadius: 0,
        paddingVertical: 0,
        paddingHorizontal: 0,
        overflow: 'visible',
    },
    popover: {
        borderRadius: 12,
        paddingVertical: 4,
        marginTop: 4,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        ...Platform.select({
            web: {
                boxShadow: '0 4px 20px rgba(0, 0, 0, 0.12)',
            },
            default: {
                shadowColor: '#000',
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.12,
                shadowRadius: 10,
                elevation: 8,
            },
        }),
    },
    sidebarPopover: {
        minWidth: 0,
        alignSelf: 'stretch',
        backgroundColor: 'transparent',
        borderRadius: 0,
        borderWidth: 0,
        overflow: 'hidden',
        paddingVertical: 0,
        marginTop: -2,
        marginRight: 6,
        marginBottom: 6,
        marginLeft: 24,
        ...Platform.select({
            web: {
                boxShadow: 'none',
            },
            default: {
                shadowOpacity: 0,
                elevation: 0,
            },
        }),
    },
    // Native inline picker: flush accordion under the row, mirroring the running
    // session's SessionInfoDropdown option list (subtle raised surface, no border).
    inlinePopover: {
        marginTop: 2,
        marginBottom: 4,
        marginHorizontal: 4,
        paddingHorizontal: 8,
        borderRadius: 12,
        borderWidth: 0,
        backgroundColor: theme.colors.surfaceHigh,
        shadowOpacity: 0,
        elevation: 0,
    },
    configRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        minWidth: 0,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 12,
    },
    configRowWithToggle: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    collapseToggle: {
        paddingHorizontal: 12,
        paddingVertical: 10,
        justifyContent: 'center',
        alignItems: 'center',
    },
    collapsedRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 12,
    },
    collapsedIconsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        paddingHorizontal: 4,
        paddingBottom: 8,
    },
    collapsedIconButton: {
        width: 34,
        height: 28,
        borderRadius: 8,
        justifyContent: 'center',
        alignItems: 'center',
    },
    configRowPressed: {
        opacity: 0.6,
    },
    agentIcon: {
        width: 15,
        height: 15,
    },
    collapsedAgentIcon: {
        width: 14,
        height: 14,
    },
    configLabel: {
        minWidth: 0,
        fontSize: 14,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
        ...Platform.select({ web: { userSelect: 'none' } as any, default: {} }),
    },
    configValueText: {
        flex: 1,
        flexShrink: 1,
    },
    configInlineField: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        minWidth: 0,
        flexShrink: 1,
    },
    configFastToggle: {
        width: 24,
        height: 24,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 8,
    },
    configInlineText: {
        minWidth: 0,
        flexShrink: 1,
    },
    offlineHelp: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 12,
    },
    offlineHelpTitle: {
        fontSize: 13,
        ...Typography.default('semiBold'),
        marginBottom: 4,
    },
    offlineHelpText: {
        fontSize: 12,
        lineHeight: 18,
        ...Typography.default(),
    },
}));

// Picker styles
const pickerStyles = {
    container: {
        paddingHorizontal: 16,
        paddingBottom: 8,
    } as const,
    embeddedContainer: {
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
        alignSelf: 'stretch',
        paddingHorizontal: 0,
        paddingBottom: 2,
    } as const,
    title: {
        fontSize: Platform.OS === 'web' ? 16 : 18,
        paddingVertical: 12,
        paddingHorizontal: 4,
        ...Typography.default('semiBold'),
        ...Platform.select({ web: { userSelect: 'none' } as any, default: {} }),
    } as const,
    titleRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        justifyContent: 'space-between' as const,
    },
    doneButtonPressable: {
        width: 44,
        height: 44,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    },
    doneButtonGlass: {
        width: 40,
        height: 36,
        borderRadius: 18,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        overflow: 'hidden' as const,
        borderWidth: 1,
        backgroundColor: 'rgba(255,255,255,0.08)',
    },
    searchRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 12,
        marginBottom: 8,
    },
    embeddedSearchRow: {
        width: '100%',
        minWidth: 0,
        paddingHorizontal: 4,
        paddingVertical: 8,
        borderRadius: 0,
        marginBottom: 4,
    } as const,
    searchInput: {
        flex: 1,
        minWidth: 0,
        fontSize: Platform.OS === 'web' ? 14 : 15,
        padding: 0,
        ...Typography.default(),
        ...Platform.select({ web: { outlineStyle: 'none' } as any, default: {} }),
    } as const,
    pathInputRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        gap: 10,
        paddingHorizontal: 12,
        minHeight: 46,
        borderRadius: 12,
        marginBottom: 8,
        borderWidth: 1,
    },
    embeddedPathInputRow: {
        width: '100%',
        minWidth: 0,
        paddingHorizontal: 4,
        minHeight: 38,
        borderRadius: 0,
        borderWidth: 0,
        marginBottom: 4,
    } as const,
    pathInputField: {
        flex: 1,
        minWidth: 0,
    } as const,
    pathTextInput: {
        fontSize: 16,
        minHeight: 44,
        paddingVertical: 0,
        ...Typography.default(),
        ...Platform.select({
            android: { textAlignVertical: 'center' as const },
            web: { outlineStyle: 'none' } as any,
            default: {},
        }),
    } as const,
    embeddedPathTextInput: {
        fontSize: 15,
        minHeight: 34,
    } as const,
    pathMetaText: {
        fontSize: 13,
        paddingHorizontal: 4,
        paddingBottom: 8,
        ...Typography.default(),
        ...Platform.select({ web: { userSelect: 'none' } as any, default: {} }),
    } as const,
    sectionLabel: {
        fontSize: 13,
        paddingHorizontal: 4,
        paddingBottom: 8,
        ...Typography.default('semiBold'),
        ...Platform.select({ web: { userSelect: 'none' } as any, default: {} }),
    } as const,
    option: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        gap: 12,
        paddingHorizontal: 12,
        paddingVertical: Platform.OS === 'web' ? 9 : 12,
        borderRadius: 12,
    },
    embeddedOption: {
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
        paddingHorizontal: 4,
        paddingVertical: 8,
        borderRadius: 0,
    } as const,
    optionPressed: {
        opacity: 0.6,
    } as const,
    optionText: {
        minWidth: 0,
        flexShrink: 1,
        fontSize: Platform.OS === 'web' ? 14 : 15,
        ...Typography.default(),
        ...Platform.select({ web: { userSelect: 'none' } as any, default: {} }),
    } as const,
    optionSubtitle: {
        minWidth: 0,
        flexShrink: 1,
        fontSize: 12,
        marginTop: 2,
        ...Typography.default(),
        ...Platform.select({ web: { userSelect: 'none' } as any, default: {} }),
    } as const,
    divider: {
        height: 1,
        marginHorizontal: 12,
        marginVertical: 4,
    } as const,
    optionList: {
        flexGrow: 0,
        flexShrink: 1,
        maxHeight: Platform.OS === 'web' ? 360 : undefined,
    } as const,
    embeddedOptionList: {
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
        // Bounded scroll viewport for the inline picker. Short lists (machine,
        // agent) size to content; long ones (opencode's 100+ models) scroll
        // inside this box instead of overflowing off-screen.
        maxHeight: 220,
    } as const,
    embeddedOptionListContent: {
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
    } as const,
    emptyText: {
        fontSize: 14,
        textAlign: 'center' as const,
        paddingVertical: 20,
        ...Typography.default(),
        ...Platform.select({ web: { userSelect: 'none' } as any, default: {} }),
    } as const,
    // --- Directory browser (point-and-click path picker) ---
    breadcrumbRow: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        gap: 6,
        paddingVertical: 6,
        marginBottom: 2,
    } as const,
    crumbBack: {
        width: 28,
        height: 28,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        borderRadius: 8,
    } as const,
    crumbScroll: {
        flex: 1,
        minWidth: 0,
    } as const,
    crumbScrollContent: {
        alignItems: 'center' as const,
        gap: 2,
        paddingRight: 8,
    } as const,
    crumbText: {
        fontSize: 14,
        maxWidth: 160,
        paddingHorizontal: 2,
        ...Typography.default('semiBold'),
        ...Platform.select({ web: { userSelect: 'none' } as any, default: {} }),
    } as const,
    crumbSep: {
        marginHorizontal: 1,
    } as const,
    browseLoading: {
        paddingVertical: 28,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    } as const,
    dirScroll: {
        maxHeight: 300,
        flexGrow: 0,
    } as const,
    selectButton: {
        flexDirection: 'row' as const,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        gap: 8,
        marginTop: 8,
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: 12,
    } as const,
    selectButtonText: {
        fontSize: 15,
        ...Typography.default('semiBold'),
        ...Platform.select({ web: { userSelect: 'none' } as any, default: {} }),
    } as const,
};
