import * as React from 'react';
import { createPortal } from 'react-dom';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import { getCurrentLanguage } from '@/text';
import {
    computeSelectPopoverPosition,
    filterSettingsSelectOptions,
    findBoundaryEnabledOptionIndex,
    findNextEnabledOptionIndex,
    notifySettingsSelectOpened,
    registerSettingsSelectInstance,
    resolveSettingsSelectTriggerLabel,
    type AnchorRect,
    type SettingsSelectOption,
    type SettingsSelectProps,
} from './SettingsSelect.types';

function isZhLocaleSafe(): boolean {
    try {
        return getCurrentLanguage().startsWith('zh');
    } catch {
        return false;
    }
}

function shouldShowFocusRing(event: any): boolean {
    const target = event?.target;
    if (typeof target?.matches === 'function') {
        return target.matches(':focus-visible');
    }
    return true;
}

function readAnchorRect(node: any): AnchorRect | null {
    if (!node) return null;
    if (typeof node.getBoundingClientRect === 'function') {
        const rect = node.getBoundingClientRect();
        if (rect && Number.isFinite(rect.left) && Number.isFinite(rect.top)) {
            return {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
            };
        }
    }
    return null;
}

function resolvePortalContainer(triggerNode: any): Element | null {
    if (typeof document === 'undefined') return null;
    if (typeof triggerNode?.closest === 'function') {
        const modalRoot = triggerNode.closest('[data-testid="desktop-modal-root"]');
        if (modalRoot) return modalRoot;
    }
    return document.body ?? null;
}

export function SettingsSelect<T extends string = string>(props: SettingsSelectProps<T>) {
    const {
        options,
        accessibilityLabel,
        triggerIcon,
        disabled = false,
        size = 'default',
        align = 'right',
        menuMinWidth = 220,
        maxTriggerWidth = 260,
        searchable = false,
        searchPlaceholder,
        emptyText,
        testID,
        menuTestID,
    } = props;

    const { theme } = useUnistyles();
    const isZh = isZhLocaleSafe();
    const instanceId = React.useId();
    const triggerRef = React.useRef<any>(null);
    const menuRef = React.useRef<any>(null);
    const searchInputRef = React.useRef<any>(null);
    const swallowNextEscapeKeyUpRef = React.useRef(false);

    const [open, setOpen] = React.useState(false);
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const [anchorRect, setAnchorRect] = React.useState<AnchorRect | null>(null);
    const [query, setQuery] = React.useState('');
    const [highlightedIndex, setHighlightedIndex] = React.useState(-1);
    const [viewport, setViewport] = React.useState(() => ({
        width: typeof window !== 'undefined' ? window.innerWidth : 1280,
        height: typeof window !== 'undefined' ? window.innerHeight : 900,
    }));

    const triggerLabel = resolveSettingsSelectTriggerLabel(props, isZh);
    const visibleOptions = React.useMemo(
        () => (searchable ? filterSettingsSelectOptions(options, query) : options),
        [options, query, searchable],
    );

    const isOptionSelected = React.useCallback((optionValue: T): boolean => {
        if (props.multiple) {
            return props.values.includes(optionValue);
        }
        return props.value === optionValue;
    }, [props]);

    const closeMenu = React.useCallback((reason: 'escape' | 'select' | 'toggle' | 'outside' | 'peer') => {
        setOpen(false);
        setQuery('');
        setHighlightedIndex(-1);
        if (reason === 'escape' || reason === 'select') {
            requestAnimationFrame(() => {
                triggerRef.current?.focus?.();
            });
        }
    }, []);

    React.useEffect(() => {
        return registerSettingsSelectInstance(instanceId, () => closeMenu('peer'));
    }, [instanceId, closeMenu]);

    React.useEffect(() => {
        if (disabled && open) {
            closeMenu('peer');
        }
    }, [disabled, open, closeMenu]);

    const measureAndSyncPosition = React.useCallback(() => {
        if (typeof window !== 'undefined') {
            setViewport({ width: window.innerWidth, height: window.innerHeight });
        }
        const rect = readAnchorRect(triggerRef.current);
        if (rect) {
            setAnchorRect(rect);
        }
        return rect;
    }, []);

    const openMenu = React.useCallback(() => {
        if (disabled) return;
        notifySettingsSelectOpened(instanceId);
        measureAndSyncPosition();
        setQuery('');
        const initialSelected = options.findIndex((option) => !option.disabled && isOptionSelected(option.value));
        setHighlightedIndex(initialSelected >= 0 ? initialSelected : findBoundaryEnabledOptionIndex(options, 'first'));
        setOpen(true);
        if (searchable) {
            requestAnimationFrame(() => {
                searchInputRef.current?.focus?.();
            });
        }
    }, [disabled, instanceId, isOptionSelected, measureAndSyncPosition, options, searchable]);

    const toggleMenu = React.useCallback(() => {
        if (disabled) return;
        if (open) {
            closeMenu('toggle');
        } else {
            openMenu();
        }
    }, [closeMenu, disabled, open, openMenu]);

    const selectOption = React.useCallback((option: SettingsSelectOption<T>) => {
        if (option.disabled) return;
        if (props.multiple) {
            const exists = props.values.includes(option.value);
            const next = exists
                ? props.values.filter((item) => item !== option.value)
                : [...props.values, option.value];
            props.onChange(next);
            return;
        }
        props.onChange(option.value);
        closeMenu('select');
    }, [closeMenu, props]);

    // Dismiss on outside primary pointerdown while allowing trigger re-click to toggle cleanly.
    useWebPopoverDismiss({
        enabled: open,
        isInside: (target) => {
            const triggerNode = triggerRef.current as { contains?: (node: Node) => boolean } | null;
            const menuNode = menuRef.current as { contains?: (node: Node) => boolean } | null;
            return Boolean(triggerNode?.contains?.(target) || menuNode?.contains?.(target));
        },
        onDismiss: () => closeMenu('outside'),
    });

    // Reposition on viewport resize or ancestor scroll; ignore scroll inside the popover list itself.
    React.useEffect(() => {
        if (!open || typeof window === 'undefined') return;
        const handleResize = () => {
            measureAndSyncPosition();
        };
        const handleScroll = (event: Event) => {
            const menuNode = menuRef.current as { contains?: (node: Node) => boolean } | null;
            if (event.target instanceof Node && menuNode?.contains?.(event.target)) {
                return;
            }
            const rect = measureAndSyncPosition();
            if (rect && (rect.top + rect.height < 0 || rect.top > window.innerHeight)) {
                closeMenu('outside');
            }
        };
        window.addEventListener('resize', handleResize);
        window.addEventListener('scroll', handleScroll, true);
        return () => {
            window.removeEventListener('resize', handleResize);
            window.removeEventListener('scroll', handleScroll, true);
        };
    }, [closeMenu, measureAndSyncPosition, open]);

    // Capture-phase keyboard handling: Escape closes ONLY this dropdown and swallows matching keyup
    // so React Native Web Modal's document keyup handler never dismisses DesktopSettingsModal.
    const keyboardStateRef = React.useRef({
        visibleOptions,
        highlightedIndex,
        selectOption,
        closeMenu,
    });
    keyboardStateRef.current = { visibleOptions, highlightedIndex, selectOption, closeMenu };

    React.useEffect(() => {
        if (typeof window === 'undefined') return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (!open || event.isComposing) return;
            const current = keyboardStateRef.current;

            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                swallowNextEscapeKeyUpRef.current = true;
                current.closeMenu('escape');
                return;
            }

            if (event.key === 'Tab') {
                current.closeMenu('outside');
                return;
            }

            if (event.key === 'ArrowDown') {
                event.preventDefault();
                event.stopPropagation();
                setHighlightedIndex((prev) => findNextEnabledOptionIndex(current.visibleOptions, prev, 1));
                return;
            }

            if (event.key === 'ArrowUp') {
                event.preventDefault();
                event.stopPropagation();
                setHighlightedIndex((prev) => findNextEnabledOptionIndex(current.visibleOptions, prev < 0 ? 0 : prev, -1));
                return;
            }

            if (event.key === 'Home') {
                event.preventDefault();
                event.stopPropagation();
                setHighlightedIndex(findBoundaryEnabledOptionIndex(current.visibleOptions, 'first'));
                return;
            }

            if (event.key === 'End') {
                event.preventDefault();
                event.stopPropagation();
                setHighlightedIndex(findBoundaryEnabledOptionIndex(current.visibleOptions, 'last'));
                return;
            }

            const targetTag = (event.target as HTMLElement | null)?.tagName;
            const isTypingInSearch = targetTag === 'INPUT' || targetTag === 'TEXTAREA';
            if (event.key === 'Enter' || (event.key === ' ' && !isTypingInSearch)) {
                const chosen = current.visibleOptions[current.highlightedIndex];
                if (chosen && !chosen.disabled) {
                    event.preventDefault();
                    event.stopPropagation();
                    current.selectOption(chosen);
                }
            }
        };

        const handleKeyUp = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || !swallowNextEscapeKeyUpRef.current) return;
            swallowNextEscapeKeyUpRef.current = false;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
        };

        window.addEventListener('keydown', handleKeyDown, true);
        window.addEventListener('keyup', handleKeyUp, true);
        return () => {
            window.removeEventListener('keydown', handleKeyDown, true);
            window.removeEventListener('keyup', handleKeyUp, true);
        };
    }, [open]);

    const estimatedMenuHeight = Math.min(
        340,
        (searchable ? 46 : 0)
        + 10
        + visibleOptions.reduce((sum, item) => sum + (item.description ? 50 : 36), 0),
    );

    const position = React.useMemo(() => computeSelectPopoverPosition({
        anchor: anchorRect ?? { left: 16, top: 80, width: 180, height: 34 },
        viewport,
        menuMinWidth,
        estimatedHeight: Math.max(52, estimatedMenuHeight),
        align,
    }), [align, anchorRect, estimatedMenuHeight, menuMinWidth, viewport]);

    const focusRingColor = theme.colors.textLink ?? theme.colors.accent;
    const popoverBorderColor = theme.colors.modal?.border ?? theme.colors.divider;
    const shadowColor = theme.colors.shadow?.color ?? 'rgba(0, 0, 0, 0.16)';

    const menuElement = open ? (
        <View
            ref={menuRef}
            testID={menuTestID ?? (testID ? `${testID}-menu` : undefined)}
            accessibilityRole={'listbox' as any}
            accessibilityLabel={accessibilityLabel}
            style={[
                styles.popover,
                {
                    position: 'fixed' as any,
                    left: position.left,
                    top: position.top,
                    width: position.width,
                    maxHeight: position.maxHeight,
                    backgroundColor: theme.colors.surface,
                    borderColor: popoverBorderColor,
                    boxShadow: `0 10px 28px ${shadowColor}, 0 2px 6px ${shadowColor}`,
                    zIndex: 10000,
                } as any,
            ]}
        >
            {searchable && (
                <View style={[styles.searchBox, { borderBottomColor: theme.colors.divider }]}>
                    <Ionicons name="search-outline" size={14} color={theme.colors.textSecondary} />
                    <TextInput
                        ref={searchInputRef}
                        testID={testID ? `${testID}-search` : undefined}
                        value={query}
                        onChangeText={(text) => {
                            setQuery(text);
                            setHighlightedIndex(0);
                        }}
                        placeholder={searchPlaceholder ?? (isZh ? '筛选选项…' : 'Filter options…')}
                        placeholderTextColor={theme.colors.input?.placeholder ?? theme.colors.textSecondary}
                        accessibilityLabel={searchPlaceholder ?? (isZh ? '筛选选项' : 'Filter options')}
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={[
                            styles.searchInput,
                            { color: theme.colors.text },
                            { outlineStyle: 'none', outlineWidth: 0 } as any,
                        ]}
                    />
                </View>
            )}
            <ScrollView
                style={styles.optionList}
                contentContainerStyle={styles.optionListContent}
                keyboardShouldPersistTaps="handled"
            >
                {visibleOptions.length === 0 ? (
                    <View style={styles.emptyBox}>
                        <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>
                            {emptyText ?? (isZh ? '没有匹配的选项' : 'No matching options')}
                        </Text>
                    </View>
                ) : (
                    visibleOptions.map((option, index) => {
                        const selected = isOptionSelected(option.value);
                        const highlighted = index === highlightedIndex;
                        const optionTestID = option.testID ?? (testID ? `${testID}-option-${option.value}` : undefined);
                        return (
                            <Pressable
                                key={option.value}
                                testID={optionTestID}
                                accessibilityRole={(props.multiple ? 'checkbox' : 'radio') as any}
                                accessibilityLabel={option.description ? `${option.label}, ${option.description}` : option.label}
                                accessibilityState={{
                                    checked: selected,
                                    selected,
                                    disabled: Boolean(option.disabled),
                                }}
                                aria-checked={selected}
                                aria-selected={selected}
                                disabled={option.disabled}
                                onPress={() => selectOption(option)}
                                onHoverIn={() => {
                                    if (!option.disabled) setHighlightedIndex(index);
                                }}
                                style={({ pressed }) => [
                                    styles.optionRow,
                                    selected && { backgroundColor: theme.colors.surfaceSelected },
                                    !selected && (highlighted || pressed) && { backgroundColor: theme.colors.surfacePressed },
                                    selected && (highlighted || pressed) && { backgroundColor: theme.colors.surfaceSelected },
                                    option.disabled && styles.disabled,
                                    { outlineStyle: 'none', outlineWidth: 0 } as any,
                                ]}
                            >
                                {option.icon ? <View style={styles.optionIcon}>{option.icon}</View> : null}
                                <View style={styles.optionTextCol}>
                                    <Text
                                        numberOfLines={1}
                                        style={[
                                            styles.optionLabel,
                                            { color: theme.colors.text },
                                            selected && styles.optionLabelSelected,
                                        ]}
                                    >
                                        {option.label}
                                    </Text>
                                    {option.description ? (
                                        <Text
                                            numberOfLines={2}
                                            style={[styles.optionDescription, { color: theme.colors.textSecondary }]}
                                        >
                                            {option.description}
                                        </Text>
                                    ) : null}
                                </View>
                                {option.meta ? (
                                    <Text numberOfLines={1} style={[styles.optionMeta, { color: theme.colors.textSecondary }]}>
                                        {option.meta}
                                    </Text>
                                ) : null}
                                <View style={styles.checkSlot}>
                                    {selected ? (
                                        <Ionicons name="checkmark" size={16} color={theme.colors.text} />
                                    ) : null}
                                </View>
                            </Pressable>
                        );
                    })
                )}
            </ScrollView>
        </View>
    ) : null;

    const portalContainer = open ? resolvePortalContainer(triggerRef.current) : null;

    return (
        <View style={styles.wrapper}>
            <Pressable
                ref={triggerRef}
                testID={testID}
                accessibilityRole="button"
                accessibilityLabel={`${accessibilityLabel}: ${triggerLabel}`}
                accessibilityState={{ disabled, expanded: open }}
                aria-haspopup="listbox"
                aria-expanded={open}
                disabled={disabled}
                onPress={toggleMenu}
                onHoverIn={() => setHovered(true)}
                onHoverOut={() => setHovered(false)}
                onFocus={(event: any) => setFocused(shouldShowFocusRing(event))}
                onBlur={() => setFocused(false)}
                {...({
                    onKeyDown: (event: any) => {
                        if (disabled || open) return;
                        const key = event?.nativeEvent?.key ?? event?.key;
                        if (key === 'ArrowDown' || key === 'ArrowUp') {
                            event.preventDefault?.();
                            openMenu();
                        }
                    },
                } as any)}
                style={({ pressed }) => [
                    styles.trigger,
                    size === 'compact' && styles.triggerCompact,
                    {
                        maxWidth: maxTriggerWidth,
                        backgroundColor: open
                            ? theme.colors.surfaceSelected
                            : (hovered || pressed) && !disabled
                                ? theme.colors.surfacePressed
                                : theme.colors.surface,
                        borderColor: focused || open ? focusRingColor : theme.colors.divider,
                    },
                    disabled && styles.disabled,
                    { outlineStyle: 'none', outlineWidth: 0 } as any,
                ]}
            >
                {triggerIcon ? <View style={styles.triggerIcon}>{triggerIcon}</View> : null}
                <Text
                    numberOfLines={1}
                    style={[
                        styles.triggerLabel,
                        size === 'compact' && styles.triggerLabelCompact,
                        { color: theme.colors.text },
                    ]}
                >
                    {triggerLabel}
                </Text>
                <Ionicons
                    name="chevron-down"
                    size={size === 'compact' ? 13 : 14}
                    color={theme.colors.textSecondary}
                    style={open ? styles.chevronOpen : undefined}
                />
            </Pressable>
            {menuElement ? (portalContainer ? createPortal(menuElement, portalContainer) : menuElement) : null}
        </View>
    );
}

const styles = StyleSheet.create((theme) => ({
    wrapper: {
        position: 'relative',
        flexShrink: 1,
    },
    trigger: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        minHeight: 34,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: 9,
        borderWidth: 1,
        cursor: 'pointer' as any,
    },
    triggerCompact: {
        minHeight: 30,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 8,
        gap: 6,
    },
    triggerIcon: {
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
    },
    triggerLabel: {
        ...Typography.default('regular'),
        fontSize: 13.5,
        lineHeight: 18,
        flexShrink: 1,
    },
    triggerLabelCompact: {
        fontSize: 13,
        lineHeight: 17,
    },
    chevronOpen: {
        transform: [{ rotate: '180deg' }],
    },
    popover: {
        borderRadius: 12,
        borderWidth: 1,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
    },
    searchBox: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderBottomWidth: StyleSheet.hairlineWidth ?? 1,
    },
    searchInput: {
        ...Typography.default('regular'),
        flex: 1,
        fontSize: 13,
        lineHeight: 18,
        paddingVertical: 0,
    },
    optionList: {
        flexGrow: 0,
    },
    optionListContent: {
        padding: 4,
        gap: 1,
    },
    optionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        minHeight: 34,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 8,
        cursor: 'pointer' as any,
    },
    optionIcon: {
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
    },
    optionTextCol: {
        flex: 1,
        minWidth: 0,
    },
    optionLabel: {
        ...Typography.default('regular'),
        fontSize: 13.5,
        lineHeight: 18,
    },
    optionLabelSelected: {
        ...Typography.default('semiBold'),
    },
    optionDescription: {
        ...Typography.default('regular'),
        fontSize: 12,
        lineHeight: 16,
        marginTop: 1,
    },
    optionMeta: {
        ...Typography.default('regular'),
        fontSize: 12,
        lineHeight: 16,
        flexShrink: 0,
    },
    checkSlot: {
        width: 18,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    emptyBox: {
        paddingHorizontal: 12,
        paddingVertical: 14,
        alignItems: 'center',
    },
    emptyText: {
        ...Typography.default('regular'),
        fontSize: 13,
    },
    disabled: {
        opacity: 0.45,
        cursor: 'default' as any,
    },
}));

export type {
    SettingsMultiSelectProps,
    SettingsSelectOption,
    SettingsSelectProps,
    SettingsSingleSelectProps,
} from './SettingsSelect.types';
