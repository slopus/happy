import * as React from 'react';
import { createPortal } from 'react-dom';
import { ActivityIndicator, Modal as RNModal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { GoalArchiveEntry, GoalAssociationTarget, GoalManagedCounts, GoalManagedKind, GoalProject, GoalTask, GoalTaskStatus, GoalTrashEntry } from '@slopus/happy-wire';
import { DesktopDialogFrame } from '@/components/DesktopDialogFrame';
import { Typography } from '@/constants/Typography';
import { multiplyColorOpacity } from '@/utils/colorOpacity';
import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import { GoalBoardButton as Button } from './GoalBoardButton';
import { buildLibraryProjectMatches, normalizeArchivePath, treeWorkspaceCopy, type WorkspaceLibraryTab } from './projectTreeWorkspaceModel.web';

export type ActionMenuRect = {
    x: number;
    y: number;
    width: number;
    height: number;
};

export type ActionMenuItem =
    | {
        type: 'divider';
        id: string;
    }
    | {
        type: 'note';
        id: string;
        text: string;
    }
    | {
        type: 'item';
        id: string;
        label: string;
        icon: React.ComponentProps<typeof Ionicons>['name'];
        destructive?: boolean;
        disabled?: boolean;
        testID?: string;
        onPress: () => void;
    };

export type AnchoredMenuState = {
    key: string;
    captionKind?: string;
    captionTitle?: string;
    anchor: ActionMenuRect;
    triggerElement?: HTMLElement | null;
    align?: 'right' | 'beside';
    items: ActionMenuItem[];
};

const MENU_WIDTH = 224;
const MENU_MARGIN = 10;

/**
 * react-native-web's Modal dismisses on `keyup` for Escape. When a child popover or
 * confirmation dialog consumes Escape on `keydown`, swallow the matching `keyup`
 * once so the underlying Manage Workspace modal stays open.
 */
function suppressNextEscapeKeyUp() {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') return;
    let active = true;
    const cleanup = () => {
        if (!active) return;
        active = false;
        window.removeEventListener('keyup', onKeyUp, true);
        document.removeEventListener('keyup', onKeyUp, true);
        clearTimeout(timer);
    };
    const onKeyUp = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        cleanup();
    };
    const timer = setTimeout(cleanup, 1500);
    window.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('keyup', onKeyUp, true);
}

export function AnchoredActionMenu({
    menu,
    onClose,
    portal = true,
}: {
    menu: AnchoredMenuState | null;
    onClose: () => void;
    portal?: boolean;
}) {
    const { theme } = useUnistyles();
    const panelRef = React.useRef<View>(null);
    const [hoveredId, setHoveredId] = React.useState<string | null>(null);
    const [measuredHeight, setMeasuredHeight] = React.useState(0);

    React.useEffect(() => {
        setHoveredId(null);
        setMeasuredHeight(0);
    }, [menu?.key]);

    useWebPopoverDismiss({
        enabled: !!menu,
        isInside: target => {
            const panelEl = panelRef.current as unknown as HTMLElement | null;
            if (panelEl?.contains?.(target)) return true;
            if (menu?.triggerElement?.contains?.(target)) return true;
            return false;
        },
        onDismiss: onClose,
    });

    React.useEffect(() => {
        if (!menu || Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.isComposing) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation?.();
                suppressNextEscapeKeyUp();
                const trigger = menu.triggerElement;
                onClose();
                if (trigger && trigger.isConnected) {
                    setTimeout(() => trigger.focus?.(), 0);
                }
                return;
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                const panelEl = panelRef.current as unknown as HTMLElement | null;
                if (!panelEl) return;
                const buttons = [...panelEl.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')];
                if (!buttons.length) return;
                event.preventDefault();
                const current = buttons.indexOf(document.activeElement as HTMLElement);
                const next = (current + buttons.length + (event.key === 'ArrowUp' ? -1 : 1)) % buttons.length;
                buttons[next]?.focus();
            }
        };
        const onScroll = (event: Event) => {
            const panelEl = panelRef.current as unknown as HTMLElement | null;
            if (panelEl && event.target instanceof Node && panelEl.contains(event.target)) return;
            onClose();
        };
        const onResize = () => onClose();
        document.addEventListener('keydown', onKeyDown, true);
        document.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', onResize);
        return () => {
            document.removeEventListener('keydown', onKeyDown, true);
            document.removeEventListener('scroll', onScroll, true);
            window.removeEventListener('resize', onResize);
        };
    }, [menu, onClose]);

    if (!menu) return null;

    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const estHeight = measuredHeight || Math.min(380, 52 + menu.items.length * 36);
    const alignRight = menu.align === 'right';
    const rawLeft = alignRight
        ? menu.anchor.x + menu.anchor.width - MENU_WIDTH
        : menu.anchor.x + menu.anchor.width + 6;
    const left = Math.max(MENU_MARGIN, Math.min(vw - MENU_WIDTH - MENU_MARGIN, rawLeft));
    let top: number;
    if (alignRight) {
        const below = menu.anchor.y + menu.anchor.height + 6;
        top = below + estHeight <= vh - MENU_MARGIN
            ? below
            : Math.max(MENU_MARGIN, menu.anchor.y - estHeight - 6);
    } else {
        top = Math.max(MENU_MARGIN, Math.min(menu.anchor.y, vh - estHeight - MENU_MARGIN));
    }

    const menuNode = (
        <View
            ref={panelRef}
            testID="goal-tree-action-menu"
            accessibilityRole="menu"
            onLayout={event => {
                const h = event.nativeEvent?.layout?.height;
                if (h && Math.abs(h - measuredHeight) > 2) setMeasuredHeight(h);
            }}
            style={[
                styles.popoverMenu,
                {
                    position: Platform.OS === 'web' ? ('fixed' as any) : 'absolute',
                    left,
                    top,
                    width: MENU_WIDTH,
                    maxHeight: Math.max(160, vh - MENU_MARGIN * 2),
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.divider,
                    shadowColor: theme.colors.shadow.color,
                    shadowOpacity: Math.max(0.24, theme.colors.shadow.opacity),
                },
            ]}
        >
            {(menu.captionKind || menu.captionTitle) && (
                <View style={styles.menuCaption}>
                    {!!menu.captionKind && <Text style={styles.menuCaptionKind}>{menu.captionKind}</Text>}
                    {!!menu.captionTitle && (
                        <Text numberOfLines={1} style={styles.menuCaptionTitle}>{menu.captionTitle}</Text>
                    )}
                </View>
            )}
            <ScrollView style={styles.menuScroll}>
                {menu.items.map(entry => {
                    if (entry.type === 'divider') {
                        return <View key={entry.id} style={styles.menuDivider} />;
                    }
                    if (entry.type === 'note') {
                        return (
                            <Text key={entry.id} style={styles.menuNote}>
                                {entry.text}
                            </Text>
                        );
                    }
                    const color = entry.destructive ? theme.colors.textDestructive : theme.colors.text;
                    const iconColor = entry.destructive ? theme.colors.textDestructive : theme.colors.textSecondary;
                    const hovered = hoveredId === entry.id && !entry.disabled;
                    return (
                        <Pressable
                            key={entry.id}
                            testID={entry.testID}
                            accessibilityRole="menuitem"
                            accessibilityLabel={entry.label}
                            accessibilityState={{ disabled: !!entry.disabled }}
                            disabled={entry.disabled}
                            onHoverIn={() => setHoveredId(entry.id)}
                            onHoverOut={() => setHoveredId(cur => (cur === entry.id ? null : cur))}
                            onPress={() => {
                                if (entry.disabled) return;
                                onClose();
                                entry.onPress();
                            }}
                            style={({ pressed }) => [
                                styles.menuItem,
                                !entry.disabled && (hovered || pressed) && {
                                    backgroundColor: entry.destructive
                                        ? theme.colors.box.error.background
                                        : theme.colors.surfaceSelected,
                                },
                                entry.disabled && styles.disabled,
                            ]}
                        >
                            <Ionicons name={entry.icon} size={15} color={iconColor} />
                            <Text numberOfLines={1} style={[styles.menuItemText, { color }]}>
                                {entry.label}
                            </Text>
                        </Pressable>
                    );
                })}
            </ScrollView>
        </View>
    );

    if (portal && Platform.OS === 'web' && typeof document !== 'undefined' && document.body) {
        return createPortal(menuNode, document.body);
    }
    return menuNode;
}

export type GoalFormDialogState =
    | {
        mode: 'create';
        kind: GoalManagedKind;
        parentPath?: string;
        parentTrail: Array<{ kind: 'project' | 'feature'; title: string; path: string }>;
        existingSiblingTitles: string[];
        selectableParents?: Array<{ path: string; label: string; trail: Array<{ kind: 'project' | 'feature'; title: string; path: string }> }>;
    }
    | {
        mode: 'rename';
        kind: GoalManagedKind | 'session';
        targetPath: string;
        taskId?: string;
        sessionId?: string;
        initialTitle: string;
        initialSummary?: string;
        initialStatus?: GoalTaskStatus;
        parentTrail: Array<{ kind: 'project' | 'feature'; title: string; path: string }>;
        existingSiblingTitles: string[];
    }
    | {
        mode: 'move';
        kind: 'feature' | 'task';
        targetPath: string;
        taskId?: string;
        title: string;
        currentLocationLabel: string;
        options: Array<{ path: string; label: string; trail: Array<{ kind: 'project' | 'feature'; title: string; path: string }> }>;
    };

const TASK_STATUS_OPTIONS: Array<'pending' | 'running' | 'review' | 'done' | 'blocked'> = [
    'pending',
    'running',
    'review',
    'done',
    'blocked',
];

function kindIcon(kind: GoalManagedKind | 'session'): React.ComponentProps<typeof Ionicons>['name'] {
    if (kind === 'project') return 'briefcase-outline';
    if (kind === 'feature') return 'folder-outline';
    if (kind === 'task') return 'checkmark-circle-outline';
    return 'chatbubble-outline';
}

function kindLabel(kind: GoalManagedKind | 'session', copy: ReturnType<typeof treeWorkspaceCopy>): string {
    if (kind === 'project') return copy.kindProject;
    if (kind === 'feature') return copy.kindFeature;
    if (kind === 'task') return copy.kindTask;
    return copy.kindSession;
}

function taskStatusLabel(status: string, copy: ReturnType<typeof treeWorkspaceCopy>): string {
    if (status === 'running') return copy.taskStatusRunning;
    if (status === 'review') return copy.taskStatusReview;
    if (status === 'done') return copy.taskStatusDone;
    if (status === 'blocked') return copy.taskStatusBlocked;
    return copy.taskStatusPending;
}

function ProtectedModalFrame({
    visible,
    title,
    onCancel,
    busy,
    testID,
    maxWidth = 468,
    children,
    footer,
}: {
    visible: boolean;
    title: string;
    onCancel: () => void;
    busy?: boolean;
    testID: string;
    maxWidth?: number;
    children: React.ReactNode;
    footer: React.ReactNode;
}) {
    const { theme } = useUnistyles();

    React.useEffect(() => {
        if (!visible || Platform.OS !== 'web' || typeof document === 'undefined') return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.isComposing || busy) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation?.();
                suppressNextEscapeKeyUp();
                onCancel();
            }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [visible, busy, onCancel]);

    if (!visible) return null;

    return (
        <RNModal transparent visible={visible} animationType="fade" onRequestClose={() => { if (!busy) onCancel(); }}>
            <View style={styles.modalOverlay}>
                <View style={[styles.modalScrim, { backgroundColor: theme.colors.modal.backdrop }]} />
                <View
                    testID={testID}
                    accessibilityViewIsModal
                    style={[
                        styles.dialogCard,
                        {
                            maxWidth,
                            backgroundColor: theme.colors.surface,
                            borderColor: theme.colors.divider,
                            shadowColor: theme.colors.shadow.color,
                            shadowOpacity: Math.max(0.28, theme.colors.shadow.opacity),
                        },
                    ]}
                >
                    <View style={styles.dialogHead}>
                        <Text style={styles.dialogTitle}>{title}</Text>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={treeWorkspaceCopy().cancel}
                            disabled={busy}
                            onPress={onCancel}
                            style={({ pressed }) => [
                                styles.dialogCloseBtn,
                                pressed && { backgroundColor: theme.colors.surfacePressed },
                                busy && styles.disabled,
                            ]}
                        >
                            <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
                        </Pressable>
                    </View>
                    <ScrollView style={styles.dialogBodyScroll} contentContainerStyle={styles.dialogBody}>
                        {children}
                    </ScrollView>
                    <View style={styles.dialogFoot}>{footer}</View>
                </View>
            </View>
        </RNModal>
    );
}

export function GoalCreateOrEditDialog({
    state,
    busy,
    error,
    onCancel,
    onSubmitCreate,
    onSubmitRename,
    onSubmitMove,
}: {
    state: GoalFormDialogState | null;
    busy: boolean;
    error: string | null;
    onCancel: () => void;
    onSubmitCreate: (payload: {
        kind: GoalManagedKind;
        parentPath?: string;
        title: string;
        summary?: string;
        status?: 'pending' | 'running' | 'review' | 'done' | 'blocked';
    }) => void;
    onSubmitRename: (payload: {
        kind: GoalManagedKind | 'session';
        targetPath: string;
        taskId?: string;
        sessionId?: string;
        title: string;
        summary?: string;
        status?: 'pending' | 'running' | 'review' | 'done' | 'blocked';
    }) => void;
    onSubmitMove: (payload: {
        kind: 'feature' | 'task';
        targetPath: string;
        taskId?: string;
        destinationParentPath: string;
    }) => void;
}) {
    const { theme } = useUnistyles();
    const copy = treeWorkspaceCopy();
    const [title, setTitle] = React.useState('');
    const [summary, setSummary] = React.useState('');
    const [status, setStatus] = React.useState<'pending' | 'running' | 'review' | 'done' | 'blocked'>('pending');
    const [selectedParentPath, setSelectedParentPath] = React.useState('');

    React.useEffect(() => {
        if (!state) return;
        if (state.mode === 'create') {
            setTitle('');
            setSummary('');
            setStatus('pending');
            setSelectedParentPath(state.parentPath ?? state.selectableParents?.[0]?.path ?? '');
        } else if (state.mode === 'rename') {
            setTitle(state.initialTitle);
            setSummary(state.initialSummary ?? '');
            setStatus(state.initialStatus && state.initialStatus !== 'unknown' ? state.initialStatus : 'pending');
            setSelectedParentPath('');
        } else {
            setTitle(state.title);
            setSummary('');
            setStatus('pending');
            setSelectedParentPath(state.options[0]?.path ?? '');
        }
    }, [state]);

    if (!state) return null;

    const trimmedTitle = title.trim();
    const duplicate = state.mode !== 'move'
        && !!trimmedTitle
        && state.existingSiblingTitles.some(item => item.trim().toLowerCase() === trimmedTitle.toLowerCase());

    const activeTrail = (() => {
        if (state.mode === 'move') {
            return state.options.find(opt => opt.path === selectedParentPath)?.trail ?? [];
        }
        if (state.mode === 'create' && state.selectableParents?.length) {
            return state.selectableParents.find(opt => opt.path === selectedParentPath)?.trail ?? state.parentTrail;
        }
        return state.parentTrail;
    })();

    const canSubmit = state.mode === 'move'
        ? !busy && !!selectedParentPath && state.options.length > 0
        : !busy && !!trimmedTitle && !duplicate && (state.mode !== 'create' || state.kind === 'project' || !!selectedParentPath);

    const dialogTitle = state.mode === 'create'
        ? `${state.kind === 'project' ? copy.newProject : state.kind === 'feature' ? copy.newFeature : copy.newTask}`
        : state.mode === 'move'
            ? `${state.kind === 'feature' ? copy.kindFeature : copy.kindTask}`
            : state.kind === 'task'
                ? copy.editTask
                : `${copy.rename}${kindLabel(state.kind, copy)}`;

    const submitLabel = state.mode === 'create'
        ? (state.kind === 'project' ? copy.newProject : state.kind === 'feature' ? copy.newFeature : copy.newTask)
        : state.mode === 'move'
            ? copy.confirmMove
            : copy.save;

    const handleSubmit = () => {
        if (!canSubmit) return;
        if (state.mode === 'create') {
            onSubmitCreate({
                kind: state.kind,
                parentPath: state.kind === 'project' ? undefined : selectedParentPath,
                title: trimmedTitle,
                ...(summary.trim() ? { summary: summary.trim() } : {}),
                ...(state.kind === 'task' ? { status } : {}),
            });
            return;
        }
        if (state.mode === 'rename') {
            onSubmitRename({
                kind: state.kind,
                targetPath: state.targetPath,
                taskId: state.taskId,
                sessionId: state.sessionId,
                title: trimmedTitle,
                ...(state.kind === 'task' ? { summary: summary.trim(), status } : {}),
            });
            return;
        }
        onSubmitMove({
            kind: state.kind,
            targetPath: state.targetPath,
            taskId: state.taskId,
            destinationParentPath: selectedParentPath,
        });
    };

    const showLocationPreview = state.kind !== 'session' && (state.mode !== 'move' || !!selectedParentPath);

    return (
        <ProtectedModalFrame
            visible={!!state}
            title={state.mode === 'move' ? (state.kind === 'feature' ? copy.moveTargetProjectLabel : copy.moveTargetFeatureLabel) : dialogTitle}
            onCancel={onCancel}
            busy={busy}
            testID="goal-manage-form-dialog"
            footer={
                <>
                    <Button variant="toolbar" label={copy.cancel} disabled={busy} onPress={onCancel} testID="goal-form-cancel">
                        <Text style={styles.secondaryBtnText}>{copy.cancel}</Text>
                    </Button>
                    <Pressable
                        testID="goal-form-submit"
                        accessibilityRole="button"
                        accessibilityLabel={submitLabel}
                        disabled={!canSubmit}
                        onPress={handleSubmit}
                        style={({ pressed }) => [
                            styles.primaryBtn,
                            { backgroundColor: theme.colors.button.primary.background },
                            pressed && canSubmit && { opacity: 0.88 },
                            !canSubmit && styles.disabled,
                        ]}
                    >
                        {busy && <ActivityIndicator size="small" color={theme.colors.button.primary.tint} />}
                        <Text style={[styles.primaryBtnText, { color: theme.colors.button.primary.tint }]}>{submitLabel}</Text>
                    </Pressable>
                </>
            }
        >
            {state.mode === 'move' ? (
                <View style={styles.formBlock}>
                    <Text style={styles.moveTitle}>{state.title}</Text>
                    <Text style={styles.mutedLine}>{`${copy.currentLocation}  ${state.currentLocationLabel}`}</Text>
                    {state.options.length > 0 ? (
                        <View style={styles.fieldGroup}>
                            <Text style={styles.fieldLabel}>
                                {state.kind === 'feature' ? copy.moveTargetProjectLabel : copy.moveTargetFeatureLabel}
                            </Text>
                            <View style={styles.optionList}>
                                {state.options.map(option => {
                                    const selected = selectedParentPath === option.path;
                                    return (
                                        <Pressable
                                            key={option.path}
                                            testID={`goal-move-option-${option.path}`}
                                            accessibilityRole="radio"
                                            accessibilityState={{ selected }}
                                            onPress={() => setSelectedParentPath(option.path)}
                                            style={({ pressed }) => [
                                                styles.optionRow,
                                                {
                                                    borderColor: selected ? theme.colors.textLink : theme.colors.divider,
                                                    backgroundColor: selected
                                                        ? theme.colors.surfaceSelected
                                                        : pressed
                                                            ? theme.colors.surfacePressed
                                                            : theme.colors.surfaceHigh,
                                                },
                                            ]}
                                        >
                                            <Ionicons
                                                name={selected ? 'radio-button-on' : 'radio-button-off-outline'}
                                                size={16}
                                                color={selected ? theme.colors.textLink : theme.colors.textSecondary}
                                            />
                                            <Text numberOfLines={1} style={styles.optionText}>{option.label}</Text>
                                        </Pressable>
                                    );
                                })}
                            </View>
                        </View>
                    ) : null}
                    <View style={styles.noteRow}>
                        <Ionicons name="information-circle-outline" size={16} color={theme.colors.textLink} />
                        <Text style={styles.noteText}>
                            {state.options.length > 0 ? copy.moveNote : copy.noOtherMoveTarget}
                        </Text>
                    </View>
                </View>
            ) : (
                <View style={styles.formBlock}>
                    <View style={styles.fieldGroup}>
                        <Text style={styles.fieldLabel}>{`${kindLabel(state.kind, copy)}${copy.nameLabel}`}</Text>
                        <TextInput
                            testID="goal-form-title-input"
                            value={title}
                            onChangeText={setTitle}
                            autoFocus
                            maxLength={120}
                            placeholder={`${kindLabel(state.kind, copy)}${copy.nameLabel}`}
                            placeholderTextColor={theme.colors.input.placeholder}
                            onSubmitEditing={handleSubmit}
                            style={[
                                styles.textInput,
                                {
                                    backgroundColor: theme.colors.input.background,
                                    color: theme.colors.input.text,
                                    borderColor: duplicate ? theme.colors.textDestructive : theme.colors.divider,
                                },
                            ]}
                        />
                    </View>

                    {state.kind === 'task' && (
                        <>
                            <View style={styles.fieldGroup}>
                                <Text style={styles.fieldLabel}>{copy.summaryLabel}</Text>
                                <TextInput
                                    testID="goal-form-summary-input"
                                    value={summary}
                                    onChangeText={setSummary}
                                    multiline
                                    maxLength={500}
                                    placeholder={copy.summaryPlaceholder}
                                    placeholderTextColor={theme.colors.input.placeholder}
                                    style={[
                                        styles.textArea,
                                        {
                                            backgroundColor: theme.colors.input.background,
                                            color: theme.colors.input.text,
                                            borderColor: theme.colors.divider,
                                        },
                                    ]}
                                />
                            </View>
                            <View style={styles.fieldGroup}>
                                <Text style={styles.fieldLabel}>{copy.statusLabel}</Text>
                                <View style={styles.statusRow}>
                                    {TASK_STATUS_OPTIONS.map(option => {
                                        const selected = status === option;
                                        return (
                                            <Pressable
                                                key={option}
                                                testID={`goal-form-status-${option}`}
                                                accessibilityRole="button"
                                                accessibilityState={{ selected }}
                                                onPress={() => setStatus(option)}
                                                style={({ pressed }) => [
                                                    styles.statusChip,
                                                    {
                                                        borderColor: selected ? theme.colors.textLink : theme.colors.divider,
                                                        backgroundColor: selected
                                                            ? theme.colors.surfaceSelected
                                                            : pressed
                                                                ? theme.colors.surfacePressed
                                                                : theme.colors.surfaceHigh,
                                                    },
                                                ]}
                                            >
                                                <Text style={[styles.statusChipText, selected && { color: theme.colors.text }]}>
                                                    {taskStatusLabel(option, copy)}
                                                </Text>
                                            </Pressable>
                                        );
                                    })}
                                </View>
                            </View>
                        </>
                    )}

                    {state.mode === 'create' && state.kind === 'project' && (
                        <View style={styles.noteRow}>
                            <Ionicons name="information-circle-outline" size={16} color={theme.colors.textLink} />
                            <Text style={styles.noteText}>{copy.createProjectNote}</Text>
                        </View>
                    )}
                </View>
            )}

            {showLocationPreview && (
                <View style={[styles.locationBox, { backgroundColor: theme.colors.surfaceHigh }]} testID="goal-form-location-preview">
                    <Text style={styles.locationLabel}>{copy.saveLocation}</Text>
                    {activeTrail.map((item, idx) => (
                        <View key={item.path} style={[styles.locationRow, { paddingLeft: idx * 14 }]}>
                            <Ionicons name={kindIcon(item.kind)} size={14} color={theme.colors.textSecondary} />
                            <Text numberOfLines={1} style={styles.locationText}>{item.title}</Text>
                        </View>
                    ))}
                    <View style={[styles.locationRow, { paddingLeft: activeTrail.length * 14 }]}>
                        <Ionicons name={kindIcon(state.kind)} size={14} color={theme.colors.textLink} />
                        <Text numberOfLines={1} style={[styles.locationText, { color: theme.colors.textLink, fontWeight: '600' }]}>
                            {trimmedTitle || `${copy.newShort}${kindLabel(state.kind, copy)}`}
                        </Text>
                        <View style={[styles.kindTag, { backgroundColor: theme.colors.surfaceSelected }]}>
                            <Text style={[styles.kindTagText, { color: theme.colors.textLink }]}>{kindLabel(state.kind, copy)}</Text>
                        </View>
                    </View>
                </View>
            )}

            {duplicate && (
                <Text accessibilityRole="alert" style={styles.errorText}>
                    {copy.duplicateNameError(kindLabel(state.kind, copy))}
                </Text>
            )}
            {!!error && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}
        </ProtectedModalFrame>
    );
}

export type GoalConfirmDialogState =
    | {
        action: 'archive' | 'delete' | 'purge';
        kind: GoalManagedKind;
        title: string;
        parentLabel?: string;
        targetPath?: string;
        featurePath?: string;
        taskId?: string;
        archiveId?: string;
        trashId?: string;
        summary?: GoalManagedCounts;
        returnToLibraryTab?: WorkspaceLibraryTab;
    }
    | {
        action: 'emptyTrash';
        count: number;
        summary?: GoalManagedCounts;
        returnToLibraryTab?: WorkspaceLibraryTab;
    };

function formatCountsText(counts: GoalManagedCounts | undefined, copy: ReturnType<typeof treeWorkspaceCopy>): string {
    if (!counts) return '';
    return copy.formatCounts(counts.features ?? 0, counts.tasks ?? 0);
}

export function GoalActionConfirmDialog({
    state,
    busy,
    error,
    onCancel,
    onConfirm,
}: {
    state: GoalConfirmDialogState | null;
    busy: boolean;
    error: string | null;
    onCancel: () => void;
    onConfirm: () => void;
}) {
    const { theme } = useUnistyles();
    const copy = treeWorkspaceCopy();
    if (!state) return null;

    const isEmptyTrash = state.action === 'emptyTrash';
    const isDestructive = state.action !== 'archive';
    const countsText = formatCountsText(state.summary, copy);

    const modalTitle = isEmptyTrash
        ? copy.confirmEmptyTrashTitle
        : state.action === 'archive'
            ? copy.confirmArchiveTitle(kindLabel(state.kind, copy))
            : state.action === 'purge'
                ? copy.confirmPurgeTitle(kindLabel(state.kind, copy))
                : copy.confirmDeleteTitle(kindLabel(state.kind, copy));

    const confirmText = isEmptyTrash
        ? copy.emptyTrash
        : state.action === 'archive'
            ? copy.archiveAction
            : state.action === 'purge'
                ? copy.purgeConfirm
                : copy.moveToTrashConfirm;

    const noteText = isEmptyTrash
        ? copy.emptyTrashConfirmNote
        : state.action === 'archive'
            ? copy.archiveConfirmNote
            : state.action === 'purge'
                ? copy.purgeConfirmNote
                : copy.deleteConfirmNote;

    const noteIcon: React.ComponentProps<typeof Ionicons>['name'] = state.action === 'archive'
        ? 'archive-outline'
        : state.action === 'delete'
            ? 'trash-outline'
            : 'alert-circle-outline';

    return (
        <ProtectedModalFrame
            visible={!!state}
            title={modalTitle}
            onCancel={onCancel}
            busy={busy}
            testID="goal-manage-confirm-dialog"
            footer={
                <>
                    <Button variant="toolbar" label={copy.cancel} disabled={busy} onPress={onCancel} testID="goal-confirm-cancel">
                        <Text style={styles.secondaryBtnText}>{copy.cancel}</Text>
                    </Button>
                    <Pressable
                        testID="goal-confirm-submit"
                        accessibilityRole="button"
                        accessibilityLabel={confirmText}
                        disabled={busy}
                        onPress={onConfirm}
                        style={({ pressed }) => [
                            styles.primaryBtn,
                            {
                                backgroundColor: isDestructive
                                    ? theme.colors.button.destructive.background
                                    : theme.colors.button.primary.background,
                            },
                            pressed && !busy && { opacity: 0.88 },
                            busy && styles.disabled,
                        ]}
                    >
                        {busy && (
                            <ActivityIndicator
                                size="small"
                                color={isDestructive ? theme.colors.button.destructive.tint : theme.colors.button.primary.tint}
                            />
                        )}
                        <Text
                            style={[
                                styles.primaryBtnText,
                                { color: isDestructive ? theme.colors.button.destructive.tint : theme.colors.button.primary.tint },
                            ]}
                        >
                            {confirmText}
                        </Text>
                    </Pressable>
                </>
            }
        >
            <View style={[styles.impactBox, { backgroundColor: theme.colors.surfaceHigh }]}>
                <Text style={styles.mutedLine}>
                    {isEmptyTrash ? copy.trash : (state.parentLabel || copy.topLevelProject)}
                </Text>
                <Text style={styles.impactTitle}>
                    {isEmptyTrash ? copy.emptyTrashCountText(state.count) : state.title}
                </Text>
                {!!countsText && (
                    <Text style={styles.impactDesc}>
                        {state.action === 'purge'
                            ? copy.impactPurgeDesc(countsText)
                            : isEmptyTrash
                                ? copy.impactEmptyTrashDesc(countsText)
                                : copy.impactActionDesc(confirmText, countsText)}
                    </Text>
                )}
            </View>
            <View style={styles.noteRow}>
                <Ionicons
                    name={noteIcon}
                    size={16}
                    color={state.action === 'purge' || isEmptyTrash ? theme.colors.textDestructive : theme.colors.textLink}
                />
                <Text style={styles.noteText}>{noteText}</Text>
            </View>
            {!!error && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}
        </ProtectedModalFrame>
    );
}

export function ProjectWorkspaceLibraryModal({
    visible,
    initialTab = 'all',
    onClose,
    projects,
    boards,
    availableScopePaths,
    activeProjectPaths,
    goalTreeProjectPaths,
    archived,
    trashed,
    loadingArchiveState,
    error,
    overlay,
    onToggleProjectVisibility,
    onToggleProjectGoalTree,
    onSelectProject,
    onSelectGoalTarget,
    onSearchCatalog,
    onCreateProject,
    onOpenArchiveItemMenu,
    onOpenTrashItemMenu,
    onRequestEmptyTrash,
    createDisabled,
    readOnly,
    offline,
}: {
    visible: boolean;
    initialTab?: WorkspaceLibraryTab;
    onClose: () => void;
    projects: GoalProject[];
    boards?: Record<string, { snapshot: { tasks: GoalTask[] } }>;
    availableScopePaths?: ReadonlySet<string>;
    activeProjectPaths: ReadonlySet<string>;
    goalTreeProjectPaths?: ReadonlySet<string>;
    archived: GoalArchiveEntry[];
    trashed: GoalTrashEntry[];
    loadingArchiveState?: boolean;
    error?: string | null;
    overlay?: React.ReactNode;
    onToggleProjectVisibility: (project: GoalProject, currentlyInWorkspace: boolean) => void;
    onToggleProjectGoalTree?: (project: GoalProject, currentlyShown: boolean) => void;
    onSelectProject: (project: GoalProject) => void;
    onSelectGoalTarget?: (target: { projectPath: string; featurePath: string; taskId?: string }) => void;
    onSearchCatalog?: (query: string) => Promise<GoalAssociationTarget[]>;
    onCreateProject: () => void;
    onOpenArchiveItemMenu: (entry: GoalArchiveEntry, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => void;
    onOpenTrashItemMenu: (entry: GoalTrashEntry, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => void;
    onRequestEmptyTrash: () => void;
    createDisabled: boolean;
    readOnly: boolean;
    offline: boolean;
}) {
    const { theme } = useUnistyles();
    const copy = treeWorkspaceCopy();
    const [tab, setTab] = React.useState<WorkspaceLibraryTab>(initialTab);
    const [query, setQuery] = React.useState('');
    const [searchFocused, setSearchFocused] = React.useState(false);
    const [catalogHits, setCatalogHits] = React.useState<GoalAssociationTarget[]>([]);
    const [searchingCatalog, setSearchingCatalog] = React.useState(false);
    const [hoveredSubId, setHoveredSubId] = React.useState<string | null>(null);
    const [focusedSubId, setFocusedSubId] = React.useState<string | null>(null);
    const searchSeqRef = React.useRef(0);

    React.useEffect(() => {
        if (visible) {
            setTab(initialTab);
            setQuery('');
            setSearchFocused(false);
            setCatalogHits([]);
            setSearchingCatalog(false);
            setHoveredSubId(null);
            setFocusedSubId(null);
        }
    }, [visible, initialTab]);

    const trimmedQuery = query.trim();
    const q = trimmedQuery.toLowerCase();

    const prevSearchCatalogRef = React.useRef(onSearchCatalog);
    React.useEffect(() => {
        const catalogChanged = prevSearchCatalogRef.current !== onSearchCatalog;
        prevSearchCatalogRef.current = onSearchCatalog;
        const seq = ++searchSeqRef.current;
        if (!visible || !trimmedQuery || (tab !== 'all' && tab !== 'hidden') || !onSearchCatalog || offline) {
            setCatalogHits([]);
            setSearchingCatalog(false);
            return;
        }
        if (catalogChanged) {
            setCatalogHits([]);
        }
        setSearchingCatalog(true);
        let active = true;
        const timer = setTimeout(() => {
            void onSearchCatalog(trimmedQuery)
                .then(items => {
                    if (!active || searchSeqRef.current !== seq) return;
                    setCatalogHits(items);
                })
                .catch(() => {
                    if (!active || searchSeqRef.current !== seq) return;
                    setCatalogHits([]);
                })
                .finally(() => {
                    if (active && searchSeqRef.current === seq) {
                        setSearchingCatalog(false);
                    }
                });
        }, 150);
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [visible, trimmedQuery, tab, offline, onSearchCatalog]);

    const hiddenProjects = projects.filter(p => !activeProjectPaths.has(normalizeArchivePath(p.projectPath)));

    const matchedProjects = buildLibraryProjectMatches({
        projects: tab === 'hidden' ? hiddenProjects : projects,
        query: trimmedQuery,
        catalogTargets: catalogHits,
        boards,
        availableScopePaths,
    });
    const filteredArchived = archived.filter(
        item => !q || `${item.id} ${item.title} ${item.parentTitle ?? ''} ${item.originalPath}`.toLowerCase().includes(q),
    );
    const filteredTrashed = trashed.filter(
        item => !q || `${item.id} ${item.title} ${item.parentTitle ?? ''} ${item.originalPath}`.toLowerCase().includes(q),
    );

    const explanation = tab === 'all'
        ? copy.libraryExplainAll
        : tab === 'hidden'
            ? copy.libraryExplainHidden
            : tab === 'archived'
                ? copy.libraryExplainArchived
                : '';

    const measureAndInvoke = (
        event: any,
        invoke: (anchor: ActionMenuRect, triggerEl: HTMLElement | null) => void,
    ) => {
        const raw = (event?.currentTarget ?? event?.target) as HTMLElement | null;
        const el = (raw?.closest?.('[role="button"]') as HTMLElement | null) ?? raw;
        const rect = el?.getBoundingClientRect?.();
        if (rect) {
            invoke({ x: rect.left, y: rect.top, width: rect.width, height: rect.height }, el);
        } else {
            invoke({ x: 480, y: 240, width: 28, height: 28 }, el);
        }
    };

    return (
        <DesktopDialogFrame
            visible={visible}
            onClose={onClose}
            overlay={overlay}
            title={copy.libraryModalTitle}
            maxWidth={580}
            testID="project-workspace-library-modal"
        >
            <View style={styles.libraryBody}>
                <View style={styles.libraryTabs} testID="library-modal-tabs">
                    {([
                        ['all', copy.libraryTabAll, null],
                        ['hidden', copy.libraryTabHidden, hiddenProjects.length],
                        ['archived', copy.libraryTabArchived, archived.length],
                        ['trash', copy.libraryTabTrash, trashed.length],
                    ] as const).map(([key, label, count]) => {
                        const selected = tab === key;
                        return (
                            <Pressable
                                key={key}
                                testID={`library-tab-${key}`}
                                accessibilityRole="tab"
                                accessibilityState={{ selected }}
                                onPress={() => setTab(key)}
                                style={({ pressed }) => [
                                    styles.libraryTabBtn,
                                    selected && { backgroundColor: theme.colors.surfaceSelected },
                                    !selected && pressed && { backgroundColor: theme.colors.surfacePressed },
                                ]}
                            >
                                <Text
                                    style={[
                                        styles.libraryTabText,
                                        { color: selected ? theme.colors.textLink : theme.colors.textSecondary },
                                        selected && styles.libraryTabTextActive,
                                    ]}
                                >
                                    {count === null ? label : `${label} ${count}`}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>

                <View
                    style={[
                        styles.librarySearchWrap,
                        {
                            borderColor: searchFocused ? theme.colors.textLink : theme.colors.divider,
                            backgroundColor: theme.colors.input.background,
                        },
                    ]}
                >
                    <Ionicons name="search-outline" size={14} color={theme.colors.textSecondary} />
                    <TextInput
                        testID="library-modal-search"
                        value={query}
                        onChangeText={setQuery}
                        onFocus={() => setSearchFocused(true)}
                        onBlur={() => setSearchFocused(false)}
                        placeholder={copy.librarySearch}
                        placeholderTextColor={theme.colors.input.placeholder}
                        accessibilityLabel={copy.librarySearch}
                        style={[styles.librarySearchInput, { color: theme.colors.input.text }]}
                    />
                    {searchingCatalog && (
                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                    )}
                    {!!query && (
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={copy.clearSearch}
                            onPress={() => setQuery('')}
                            style={styles.clearBtn}
                        >
                            <Ionicons name="close" size={14} color={theme.colors.textSecondary} />
                        </Pressable>
                    )}
                </View>

                {!!explanation && (
                    <Text style={styles.libraryExplanation} testID="library-modal-explanation">
                        {explanation}
                    </Text>
                )}
                {!!error && (
                    <Text accessibilityRole="alert" style={styles.errorText} testID="library-modal-error">
                        {error}
                    </Text>
                )}

                <ScrollView style={styles.libraryList} contentContainerStyle={styles.libraryListContent} testID="library-modal-list">
                    {(tab === 'all' || tab === 'hidden') && (
                        matchedProjects.length === 0 ? (
                            <View style={styles.emptyBlock}>
                                {searchingCatalog ? (
                                    <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                ) : (
                                    <Text style={styles.mutedLine}>
                                        {q ? copy.emptyFilter : tab === 'hidden' ? copy.libraryEmptyHidden : copy.libraryEmptyAll}
                                    </Text>
                                )}
                            </View>
                        ) : matchedProjects.map(({ project, subMatches }) => {
                            const normPath = normalizeArchivePath(project.projectPath);
                            const inWorkspace = activeProjectPaths.has(normPath);
                            const goalTreeShown = !!goalTreeProjectPaths?.has(normPath);
                            return (
                                <View key={project.projectPath} style={styles.recordGroup} testID={`library-modal-item-${project.projectPath}`}>
                                    <View style={styles.recordRowInner}>
                                        <Ionicons name={goalTreeShown ? 'git-branch-outline' : 'briefcase-outline'} size={17} color={theme.colors.textLink} />
                                        <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={project.title}
                                            onPress={() => {
                                                onSelectProject(project);
                                                onClose();
                                            }}
                                            style={styles.recordMain}
                                        >
                                            <Text numberOfLines={1} style={styles.recordTitle}>{project.title}</Text>
                                            <Text numberOfLines={1} style={styles.recordSub}>
                                                {[
                                                    copy.kindProject,
                                                    inWorkspace ? copy.libraryInWorkspace : copy.libraryRemovedFromWorkspace,
                                                    inWorkspace && goalTreeShown ? copy.goalConfiguredTag : '',
                                                    subMatches.length > 0 ? copy.subMatchesCount(subMatches.length) : '',
                                                ].filter(Boolean).join(' · ')}
                                            </Text>
                                        </Pressable>
                                        <View style={styles.recordActions}>
                                            {inWorkspace && !readOnly && onToggleProjectGoalTree && (
                                                <Pressable
                                                    testID={`library-modal-goal-tree-${project.projectPath}`}
                                                    accessibilityRole="button"
                                                    accessibilityLabel={goalTreeShown ? copy.goalTasksToggleOff : copy.goalTasksToggleOn}
                                                    accessibilityState={{ selected: goalTreeShown }}
                                                    onPress={() => onToggleProjectGoalTree(project, goalTreeShown)}
                                                    style={({ pressed }) => [
                                                        styles.recordActionBtn,
                                                        styles.recordGoalBtn,
                                                        goalTreeShown
                                                            ? { backgroundColor: theme.colors.surfaceSelected }
                                                            : { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider, borderWidth: 1 },
                                                        pressed && { opacity: 0.84 },
                                                    ]}
                                                >
                                                    <Ionicons
                                                        name="git-branch-outline"
                                                        size={13}
                                                        color={goalTreeShown ? theme.colors.textLink : theme.colors.textSecondary}
                                                    />
                                                    <Text
                                                        style={[
                                                            styles.recordActionText,
                                                            { color: goalTreeShown ? theme.colors.textLink : theme.colors.textSecondary },
                                                        ]}
                                                    >
                                                        {copy.showGoalTasksShort}
                                                    </Text>
                                                </Pressable>
                                            )}
                                            <Pressable
                                                testID={`library-modal-pin-${project.projectPath}`}
                                                accessibilityRole="button"
                                                accessibilityLabel={inWorkspace ? copy.unpinFromWorkspace : copy.pinToWorkspace}
                                                onPress={() => onToggleProjectVisibility(project, inWorkspace)}
                                                style={({ pressed }) => [
                                                    styles.recordActionBtn,
                                                    inWorkspace
                                                        ? { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider, borderWidth: 1 }
                                                        : { backgroundColor: theme.colors.surfaceSelected },
                                                    pressed && { opacity: 0.84 },
                                                ]}
                                            >
                                                <Text
                                                    style={[
                                                        styles.recordActionText,
                                                        { color: inWorkspace ? theme.colors.text : theme.colors.textLink },
                                                    ]}
                                                >
                                                    {inWorkspace ? copy.unpinFromWorkspace : copy.pinToWorkspace}
                                                </Text>
                                            </Pressable>
                                        </View>
                                    </View>
                                    {subMatches.length > 0 && (
                                        <View style={styles.subMatchesList}>
                                            {subMatches.map(sub => {
                                                const isTask = sub.kind === 'task';
                                                const accent = isTask ? theme.colors.textLink : theme.colors.success;
                                                const hovered = hoveredSubId === sub.id;
                                                const focused = focusedSubId === sub.id;
                                                return (
                                                    <Pressable
                                                        key={sub.id}
                                                        testID={`library-modal-submatch-${sub.id}`}
                                                        accessibilityRole="button"
                                                        accessibilityLabel={`${isTask ? copy.kindTask : copy.kindFeature} · ${sub.label}`}
                                                        onHoverIn={() => setHoveredSubId(sub.id)}
                                                        onHoverOut={() => setHoveredSubId(cur => (cur === sub.id ? null : cur))}
                                                        onFocus={() => setFocusedSubId(sub.id)}
                                                        onBlur={() => setFocusedSubId(cur => (cur === sub.id ? null : cur))}
                                                        onPress={() => {
                                                            if (onSelectGoalTarget) {
                                                                onSelectGoalTarget({
                                                                    projectPath: sub.projectPath,
                                                                    featurePath: sub.featurePath,
                                                                    taskId: sub.taskId,
                                                                });
                                                            } else {
                                                                onSelectProject(project);
                                                            }
                                                            onClose();
                                                        }}
                                                        style={({ pressed }) => [
                                                            styles.subMatchRow,
                                                            { borderColor: focused ? theme.colors.textLink : 'transparent' },
                                                            pressed
                                                                ? { backgroundColor: theme.colors.surfacePressed }
                                                                : hovered
                                                                    ? { backgroundColor: theme.colors.surfaceHigh }
                                                                    : undefined,
                                                        ]}
                                                    >
                                                        <View style={[styles.subMatchBadge, { backgroundColor: multiplyColorOpacity(accent, 0.14) }]}>
                                                            <Text style={[styles.subMatchBadgeText, { color: accent }]}>
                                                                {isTask ? copy.kindTask : copy.kindFeature}
                                                            </Text>
                                                        </View>
                                                        <Text numberOfLines={1} style={styles.subMatchLabel}>{sub.label}</Text>
                                                        <Text style={[styles.subMatchJump, { color: theme.colors.textLink }]}>
                                                            {copy.jumpDirect} →
                                                        </Text>
                                                    </Pressable>
                                                );
                                            })}
                                        </View>
                                    )}
                                </View>
                            );
                        })
                    )}

                    {tab === 'archived' && (
                        loadingArchiveState && filteredArchived.length === 0 ? (
                            <View style={styles.emptyBlock}><ActivityIndicator size="small" color={theme.colors.textSecondary} /></View>
                        ) : filteredArchived.length === 0 ? (
                            <View style={styles.emptyBlock}>
                                <Text style={styles.mutedLine}>{q ? copy.emptyFilter : copy.libraryEmptyArchived}</Text>
                            </View>
                        ) : filteredArchived.map(entry => (
                            <View key={entry.id} style={styles.recordRow} testID={`library-archived-item-${entry.id}`}>
                                <Ionicons name={kindIcon(entry.kind)} size={17} color={theme.colors.textLink} />
                                <View style={styles.recordMain}>
                                    <Text numberOfLines={1} style={styles.recordTitle}>{entry.title}</Text>
                                    <Text numberOfLines={1} style={styles.recordSub}>
                                        {`${kindLabel(entry.kind, copy)} · ${entry.parentTitle || copy.topLevelProject}`}
                                    </Text>
                                </View>
                                <Pressable
                                    testID={`library-archived-more-${entry.id}`}
                                    accessibilityRole="button"
                                    accessibilityLabel={`${copy.moreActions} · ${entry.title}`}
                                    disabled={readOnly || offline}
                                    onPress={event => measureAndInvoke(event, (anchor, el) => onOpenArchiveItemMenu(entry, anchor, el))}
                                    style={({ pressed }) => [
                                        styles.recordMoreBtn,
                                        pressed && { backgroundColor: theme.colors.surfaceSelected },
                                        (readOnly || offline) && styles.disabled,
                                    ]}
                                >
                                    <Ionicons name="ellipsis-horizontal" size={17} color={theme.colors.textSecondary} />
                                </Pressable>
                            </View>
                        ))
                    )}

                    {tab === 'trash' && (
                        loadingArchiveState && filteredTrashed.length === 0 ? (
                            <View style={styles.emptyBlock}><ActivityIndicator size="small" color={theme.colors.textSecondary} /></View>
                        ) : filteredTrashed.length === 0 ? (
                            <View style={styles.emptyBlock}>
                                <Text style={styles.mutedLine}>{q ? copy.emptyFilter : copy.libraryEmptyTrash}</Text>
                            </View>
                        ) : filteredTrashed.map(entry => (
                            <View key={entry.id} style={styles.recordRow} testID={`library-trash-item-${entry.id}`}>
                                <Ionicons name={kindIcon(entry.kind)} size={17} color={theme.colors.textLink} />
                                <View style={styles.recordMain}>
                                    <Text numberOfLines={1} style={styles.recordTitle}>{entry.title}</Text>
                                    <Text numberOfLines={1} style={styles.recordSub}>
                                        {`${kindLabel(entry.kind, copy)} · ${entry.parentTitle || copy.topLevelProject}`}
                                    </Text>
                                </View>
                                <Pressable
                                    testID={`library-trash-more-${entry.id}`}
                                    accessibilityRole="button"
                                    accessibilityLabel={`${copy.moreActions} · ${entry.title}`}
                                    disabled={readOnly || offline}
                                    onPress={event => measureAndInvoke(event, (anchor, el) => onOpenTrashItemMenu(entry, anchor, el))}
                                    style={({ pressed }) => [
                                        styles.recordMoreBtn,
                                        pressed && { backgroundColor: theme.colors.surfaceSelected },
                                        (readOnly || offline) && styles.disabled,
                                    ]}
                                >
                                    <Ionicons name="ellipsis-horizontal" size={17} color={theme.colors.textSecondary} />
                                </Pressable>
                            </View>
                        ))
                    )}
                </ScrollView>

                <View style={styles.libraryFooter}>
                    {tab === 'trash' ? (
                        trashed.length > 0 && !readOnly && !offline ? (
                            <Pressable
                                testID="library-empty-trash-btn"
                                accessibilityRole="button"
                                accessibilityLabel={copy.emptyTrash}
                                onPress={onRequestEmptyTrash}
                                style={({ pressed }) => [
                                    styles.subtleDangerBtn,
                                    pressed && { backgroundColor: theme.colors.box.error.background },
                                ]}
                            >
                                <Ionicons name="trash-outline" size={15} color={theme.colors.textDestructive} />
                                <Text style={[styles.subtleDangerText, { color: theme.colors.textDestructive }]}>
                                    {copy.emptyTrash}
                                </Text>
                            </Pressable>
                        ) : <View />
                    ) : (
                        <Pressable
                            testID="library-modal-create-project"
                            accessibilityRole="button"
                            accessibilityLabel={copy.createProject}
                            disabled={createDisabled}
                            onPress={() => {
                                onClose();
                                onCreateProject();
                            }}
                            style={({ pressed }) => [
                                styles.neutralBtn,
                                { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider },
                                pressed && !createDisabled && { backgroundColor: theme.colors.surfacePressed },
                                createDisabled && styles.disabled,
                            ]}
                        >
                            <Ionicons name="add" size={15} color={theme.colors.text} />
                            <Text style={styles.secondaryBtnText}>{copy.createProject}</Text>
                        </Pressable>
                    )}

                    <Pressable
                        testID="library-modal-done"
                        accessibilityRole="button"
                        accessibilityLabel={copy.done}
                        onPress={onClose}
                        style={({ pressed }) => [
                            styles.primaryBtn,
                            { backgroundColor: theme.colors.button.primary.background },
                            pressed && { opacity: 0.88 },
                        ]}
                    >
                        <Text style={[styles.primaryBtnText, { color: theme.colors.button.primary.tint }]}>{copy.done}</Text>
                    </Pressable>
                </View>
            </View>
        </DesktopDialogFrame>
    );
}

const styles = StyleSheet.create(theme => ({
    popoverMenu: {
        zIndex: 9999,
        borderRadius: 12,
        borderWidth: 1,
        padding: 6,
        shadowOffset: { width: 0, height: 10 },
        shadowRadius: 28,
        elevation: 16,
    },
    menuCaption: {
        paddingHorizontal: 10,
        paddingTop: 6,
        paddingBottom: 9,
    },
    menuCaptionKind: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    menuCaptionTitle: {
        marginTop: 2,
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    menuScroll: {
        flexGrow: 0,
    },
    menuDivider: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.colors.divider,
        marginVertical: 5,
        marginHorizontal: 6,
    },
    menuItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 34,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 7,
    },
    menuItemText: {
        flex: 1,
        minWidth: 0,
        fontSize: 13,
        ...Typography.default(),
    },
    menuNote: {
        paddingHorizontal: 10,
        paddingTop: 2,
        paddingBottom: 6,
        fontSize: 11,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    modalOverlay: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
    },
    modalScrim: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
    },
    dialogCard: {
        width: '100%',
        maxHeight: '86%',
        borderRadius: 16,
        borderWidth: 1,
        overflow: 'hidden',
        shadowOffset: { width: 0, height: 12 },
        shadowRadius: 32,
        elevation: 14,
    },
    dialogHead: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 18,
        paddingVertical: 14,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    dialogTitle: {
        flex: 1,
        fontSize: 16,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    dialogCloseBtn: {
        width: 30,
        height: 30,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    dialogBodyScroll: {
        flexGrow: 0,
    },
    dialogBody: {
        padding: 18,
        gap: 14,
    },
    dialogFoot: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 8,
        paddingHorizontal: 18,
        paddingVertical: 12,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
    },
    formBlock: {
        gap: 14,
    },
    fieldGroup: {
        gap: 6,
    },
    fieldLabel: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    textInput: {
        height: 38,
        borderRadius: 8,
        borderWidth: 1,
        paddingHorizontal: 10,
        fontSize: 13,
        ...({ outlineStyle: 'none' } as any),
        ...Typography.default(),
    },
    textArea: {
        minHeight: 72,
        borderRadius: 8,
        borderWidth: 1,
        paddingHorizontal: 10,
        paddingVertical: 8,
        fontSize: 13,
        textAlignVertical: 'top',
        ...({ outlineStyle: 'none' } as any),
        ...Typography.default(),
    },
    statusRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
    },
    statusChip: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 7,
        borderWidth: 1,
    },
    statusChipText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    optionList: {
        gap: 6,
    },
    optionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 9,
        borderRadius: 8,
        borderWidth: 1,
    },
    optionText: {
        flex: 1,
        minWidth: 0,
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default(),
    },
    moveTitle: {
        fontSize: 15,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    locationBox: {
        borderRadius: 10,
        padding: 12,
        gap: 6,
    },
    locationLabel: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    locationRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
    },
    locationText: {
        flexShrink: 1,
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default(),
    },
    kindTag: {
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 4,
    },
    kindTagText: {
        fontSize: 10.5,
        ...Typography.default('semiBold'),
    },
    impactBox: {
        borderRadius: 10,
        padding: 14,
        gap: 6,
    },
    impactTitle: {
        fontSize: 15,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    impactDesc: {
        marginTop: 4,
        fontSize: 12.5,
        lineHeight: 18,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    noteRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 8,
    },
    noteText: {
        flex: 1,
        fontSize: 12,
        lineHeight: 18,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    mutedLine: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    errorText: {
        fontSize: 12,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
    primaryBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: 34,
        paddingHorizontal: 14,
        borderRadius: 8,
    },
    primaryBtnText: {
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    neutralBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: 34,
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
    },
    secondaryBtnText: {
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    subtleDangerBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: 34,
        paddingHorizontal: 10,
        borderRadius: 8,
    },
    subtleDangerText: {
        fontSize: 12.5,
        ...Typography.default('semiBold'),
    },
    disabled: {
        opacity: 0.45,
    },
    libraryBody: {
        paddingTop: 12,
        gap: 10,
    },
    libraryTabs: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 16,
    },
    libraryTabBtn: {
        paddingHorizontal: 10,
        height: 30,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    libraryTabText: {
        fontSize: 12,
        ...Typography.default(),
    },
    libraryTabTextActive: {
        ...Typography.default('semiBold'),
    },
    librarySearchWrap: {
        marginHorizontal: 16,
        height: 36,
        borderRadius: 8,
        borderWidth: 1,
        paddingHorizontal: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    librarySearchInput: {
        flex: 1,
        minWidth: 0,
        fontSize: 12.5,
        ...({ outlineStyle: 'none' } as any),
        ...Typography.default(),
    },
    clearBtn: {
        width: 22,
        height: 22,
        borderRadius: 5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    libraryExplanation: {
        paddingHorizontal: 16,
        fontSize: 12,
        lineHeight: 18,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    libraryList: {
        maxHeight: 380,
    },
    libraryListContent: {
        paddingHorizontal: 16,
        paddingBottom: 6,
    },
    emptyBlock: {
        paddingVertical: 28,
        alignItems: 'center',
    },
    recordGroup: {
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    recordRowInner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 11,
    },
    subMatchesList: {
        paddingLeft: 24,
        paddingBottom: 8,
        gap: 3,
    },
    subMatchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
    },
    subMatchBadge: {
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        flexShrink: 0,
    },
    subMatchBadgeText: {
        fontSize: 10,
        lineHeight: 14,
        ...Typography.default('semiBold'),
    },
    subMatchLabel: {
        flex: 1,
        minWidth: 0,
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.text,
        ...Typography.default(),
    },
    subMatchJump: {
        flexShrink: 0,
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    recordRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 11,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    recordMain: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    recordTitle: {
        fontSize: 13.5,
        lineHeight: 19,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    recordSub: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    recordActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexShrink: 0,
    },
    recordActionBtn: {
        minHeight: 30,
        paddingHorizontal: 10,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    recordGoalBtn: {
        flexDirection: 'row',
        gap: 4,
    },
    recordActionText: {
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    recordMoreBtn: {
        width: 30,
        height: 30,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    libraryFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
    },
}));
