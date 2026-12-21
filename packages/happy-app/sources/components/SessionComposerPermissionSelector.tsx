import * as React from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { PermissionModeIcon } from './PermissionModeIcon';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { hapticsLight } from '@/components/haptics';
import { ComposerTooltip } from './DesktopShortcutTooltip';
import type { SessionTaskPermissionController } from '@/hooks/useSessionTaskPermission';
import type { TaskPermissionLevel } from '@/utils/taskPermissionModes';
import { NativeComposerSelectorSheet } from './NativeComposerSelectorSheet';

export type SessionComposerPermissionSelectorConfig = SessionTaskPermissionController & {
    compact?: boolean;
};

const LEVELS: TaskPermissionLevel[] = ['confirm', 'automatic', 'full-access'];

function labelForLevel(level: TaskPermissionLevel | null): string {
    if (level === 'full-access') {
        return t('agentInput.taskPermission.fullAccess');
    }
    if (level === 'automatic') return t('agentInput.taskPermission.automatic');
    return t('agentInput.taskPermission.confirm');
}

function shortLabelForLevel(level: TaskPermissionLevel | null): string {
    if (level === 'full-access') {
        return t('agentInput.taskPermission.fullAccessShort');
    }
    if (level === 'automatic') return t('agentInput.taskPermission.automatic');
    return t('agentInput.taskPermission.confirmShort');
}

function descriptionForLevel(level: TaskPermissionLevel): string {
    if (level === 'automatic') return t('agentInput.taskPermission.automaticDescription');
    return level === 'full-access'
        ? t('agentInput.taskPermission.fullAccessDescription')
        : t('agentInput.taskPermission.confirmDescription');
}

export const SessionComposerPermissionSelector = React.memo(function SessionComposerPermissionSelector(
    props: SessionComposerPermissionSelectorConfig,
) {
    const { theme } = useUnistyles();
    const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
    const [open, setOpen] = React.useState(false);
    const [hovered, setHovered] = React.useState(false);
    const [hoveredLevel, setHoveredLevel] = React.useState<TaskPermissionLevel | null>(null);
    const [selecting, setSelecting] = React.useState(false);
    const triggerRef = React.useRef<any>(null);
    const firstOptionRef = React.useRef<any>(null);
    const wasOpenRef = React.useRef(false);
    const [anchor, setAnchor] = React.useState<{ x: number; y: number; width: number; height: number } | null>(null);
    const availableLevels = props.fullAccessOnly
        ? (['full-access'] as TaskPermissionLevel[])
        : LEVELS.filter(level => level !== 'automatic' || props.supportsAutomatic);
    const enabled = props.online && props.supported && !selecting && availableLevels.length > 1;
    const legacyLabel = props.currentMode === 'read-only' ? t('agentInput.codexPermissionMode.readOnly') : t('agentInput.codexPermissionMode.default');
    const unavailableAutomaticLabel = props.level === 'automatic' && !props.supportsAutomatic
        ? `${t('agentInput.taskPermission.automatic')} · ${t('agentInput.taskPermission.unavailable')}` : null;
    const currentFullLabel = props.supported
        ? (unavailableAutomaticLabel ?? (props.level === null ? legacyLabel : labelForLevel(props.level)))
        : t('agentInput.taskPermission.unavailable');
    const currentTriggerLabel = props.supported
        ? (unavailableAutomaticLabel ?? (props.level === null ? legacyLabel : shortLabelForLevel(props.level)))
        : t('agentInput.taskPermission.unavailable');

    React.useEffect(() => {
        if (!enabled) {
            setOpen(false);
        }
    }, [enabled]);

    React.useEffect(() => {
        if (Platform.OS !== 'web') {
            wasOpenRef.current = open;
            return;
        }
        const wasOpen = wasOpenRef.current;
        wasOpenRef.current = open;
        const timeout = setTimeout(() => {
            if (open) {
                firstOptionRef.current?.focus?.();
            } else if (wasOpen) {
                triggerRef.current?.focus?.();
            }
        }, 0);
        return () => clearTimeout(timeout);
    }, [open]);

    React.useEffect(() => {
        if (Platform.OS !== 'web' || !open || typeof window === 'undefined') {
            return;
        }
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [open]);

    const openPicker = React.useCallback(() => {
        if (!enabled) return;
        hapticsLight();
        setHoveredLevel(null);
        const node = triggerRef.current;
        if (Platform.OS === 'web' && node && typeof node.measureInWindow === 'function') {
            node.measureInWindow((x: number, y: number, width: number, height: number) => {
                setAnchor({ x, y, width, height });
                setOpen(true);
            });
            return;
        }
        setAnchor(null);
        setOpen(true);
    }, [enabled]);

    const selectLevel = React.useCallback(async (level: TaskPermissionLevel) => {
        if (!enabled || level === props.level) {
            setOpen(false);
            return;
        }
        setOpen(false);
        setSelecting(true);
        try {
            await props.onLevelChange(level);
        } finally {
            setSelecting(false);
            if (Platform.OS === 'web') {
                setTimeout(() => triggerRef.current?.focus?.(), 0);
            }
        }
    }, [enabled, props.level, props.onLevelChange]);

    const dialogWidth = Math.min(336, Math.max(0, viewportWidth - 32));

    return (
        <View
            testID="session-composer-permission-selector"
            style={[styles.container, { maxWidth: props.compact ? 112 : 148 }]}
        >
            <Pressable
                ref={triggerRef}
                collapsable={false}
                testID="session-composer-permission-trigger"
                accessibilityRole="button"
                accessibilityLabel={`${t('agentInput.taskPermission.title')}: ${currentFullLabel}`}
                accessibilityHint={enabled ? t('agentInput.taskPermission.changesNextMessages') : (props.unavailableReason ?? undefined)}
                accessibilityState={{ disabled: !enabled, expanded: open }}
                aria-expanded={open}
                disabled={!enabled}
                onPress={() => { setHovered(false); openPicker(); }}
                onHoverIn={() => setHovered(true)}
                onHoverOut={() => setHovered(false)}
                hitSlop={6}
                style={({ pressed }) => [
                    styles.trigger,
                    !enabled && styles.triggerDisabled,
                    (pressed || hovered) && styles.triggerPressed,
                ]}
            >
                <PermissionModeIcon
                    level={props.level}
                    size={16}
                    color={props.level === 'full-access' ? theme.colors.permission.fullAccess : theme.colors.textSecondary}
                />
                <Text
                    testID="session-composer-permission-trigger-label"
                    style={[styles.triggerText, props.compact && styles.triggerTextCompact, props.level === 'full-access' && { color: theme.colors.permission.fullAccess }]}
                    numberOfLines={1}
                >
                    {currentTriggerLabel}
                </Text>

            </Pressable>
            <ComposerTooltip testID="session-composer-permission-tooltip" label={t('agentInput.taskPermission.title')} visible={Platform.OS === 'web' && hovered && !open} />
            {props.online && props.unavailableReason ? (
                <Text testID="session-composer-permission-disabled-reason" style={styles.disabledReason} numberOfLines={1}>
                    {props.unavailableReason}
                </Text>
            ) : null}

            <PermissionPickerHost open={open} onClose={() => setOpen(false)}>
                    <View
                        role="dialog"
                        accessibilityLabel={t('agentInput.taskPermission.title')}
                        testID="session-composer-permission-picker"
                        style={[
                            styles.pickerSurface,
                            Platform.OS !== 'web' ? styles.nativePickerSurface : anchor
                                ? {
                                    position: 'absolute',
                                    left: Math.max(8, Math.min(anchor.x, viewportWidth - dialogWidth - 8)),
                                    bottom: Math.max(8, viewportHeight - anchor.y + 8),
                                }
                                : styles.pickerSurfaceFallback,
                            Platform.OS === 'web' && { width: dialogWidth, maxHeight: Math.max(0, viewportHeight - 64) },
                        ]}
                    >
                        <Text style={styles.pickerTitle}>{t('agentInput.taskPermission.pickerTitle')}</Text>
                        <PermissionOptionsScroll>
                        <View accessibilityRole="radiogroup">
                            {availableLevels.map((level) => {
                                const selected = level === props.level;
                                const label = labelForLevel(level);
                                const description = descriptionForLevel(level);
                                return (
                                    <Pressable
                                        ref={level === availableLevels[0] ? firstOptionRef : undefined}
                                        key={level}
                                        testID={`session-composer-permission-option-${level}`}
                                        accessibilityRole="radio"
                                        accessibilityState={{ checked: selected }}
                                        aria-checked={selected}
                                        accessibilityLabel={`${label}. ${description}`}
                                        onPress={() => void selectLevel(level)}
                                        {...(Platform.OS === 'web' ? { onKeyDown: (event: React.KeyboardEvent) => {
                                            if (event.key === ' ' && !event.repeat) {
                                                event.preventDefault();
                                                void selectLevel(level);
                                            }
                                        } } : {})}
                                        onHoverIn={() => setHoveredLevel(level)}
                                        onHoverOut={() => setHoveredLevel(null)}
                                        style={({ pressed }) => [styles.option, (pressed || hoveredLevel === level) && styles.optionPressed]}
                                    >
                                        <PermissionModeIcon level={level} color={level === 'full-access' ? theme.colors.permission.fullAccess : theme.colors.textSecondary} />
                                        <View style={styles.optionCopy}>
                                            <Text style={[styles.optionLabel, level === 'full-access' && { color: theme.colors.permission.fullAccess }]}>{label}</Text>
                                            <Text style={[styles.optionDescription, level === 'full-access' && { color: theme.colors.permission.fullAccess }]}>{description}</Text>
                                        </View>
                                        <View style={styles.checkmark}>
                                            {selected && <Ionicons name="checkmark" size={18} color={level === 'full-access' ? theme.colors.permission.fullAccess : theme.colors.text} />}
                                        </View>
                                    </Pressable>
                                );
                            })}

                        </View>
                        </PermissionOptionsScroll>
                    </View>
            </PermissionPickerHost>
        </View>
    );
});

function PermissionPickerHost({ open, onClose, children }: React.PropsWithChildren<{ open: boolean; onClose: () => void }>) {
    if (Platform.OS !== 'web') return <NativeComposerSelectorSheet open={open} onClose={onClose} scrimTestID="session-composer-permission-scrim">{children}</NativeComposerSelectorSheet>;
    return <Modal visible={open} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
        <View style={styles.modalRoot}>
            <Pressable testID="session-composer-permission-scrim" style={styles.modalBackdrop} onPress={onClose} />
            {children}
        </View>
    </Modal>;
}

function PermissionOptionsScroll({ children }: React.PropsWithChildren) {
    return Platform.OS === 'web' ? <>{children}</> : <ScrollView keyboardShouldPersistTaps="handled" style={styles.optionsScroll}>{children}</ScrollView>;
}

const styles = StyleSheet.create((theme) => ({
    container: {
        minWidth: 0,
        flexShrink: 1,
        alignItems: 'flex-start',
        marginLeft: 2,
    },
    trigger: {
        minWidth: 0,
        width: '100%',
        height: 32,
        paddingHorizontal: 7,
        borderRadius: 16,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-start',
        gap: 4,
    },
    triggerDisabled: {
        opacity: 0.58,
    },
    triggerPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    triggerText: {
        minWidth: 0,
        flexShrink: 1,
        color: theme.colors.text,
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    triggerTextCompact: {
        fontSize: 11,
    },
    disabledReason: {
        color: theme.colors.textSecondary,
        fontSize: 10,
        maxWidth: '100%',
        paddingHorizontal: 4,
        ...Typography.default(),
    },
    modalRoot: {
        flex: 1,
    },
    modalBackdrop: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
    },
    pickerSurface: {
        padding: 8,
        borderRadius: 16,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        overflow: 'hidden',
        shadowColor: theme.colors.shadow.color,
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: theme.colors.shadow.opacity,
        shadowRadius: 12,
        elevation: 8,
    },
    nativePickerSurface: { width: '100%', maxWidth: 416, maxHeight: '100%' },
    optionsScroll: { flexShrink: 1 },
    pickerSurfaceFallback: {
        alignSelf: 'center',
        marginTop: 120,
    },
    pickerTitle: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        paddingHorizontal: 8,
        paddingTop: 3,
        paddingBottom: 7,
        ...Typography.default(),
    },
    checkmark: { width: 18, alignSelf: 'center' },
    option: {
        minHeight: 52,
        paddingHorizontal: 8,
        paddingVertical: 8,
        borderRadius: 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    optionPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    optionCopy: {
        flex: 1,
        minWidth: 0,
    },
    optionLabel: {
        color: theme.colors.text,
        fontSize: 14,
        ...Typography.default('semiBold'),
    },
    optionDescription: {
        marginTop: 2,
        color: theme.colors.textSecondary,
        fontSize: 12,
        lineHeight: 16,
        ...Typography.default(),
    },
}));
