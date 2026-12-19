import * as React from 'react';
import * as RN from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { getCurrentLanguage } from '@/text';
import {
    filterSettingsSelectOptions,
    notifySettingsSelectOpened,
    registerSettingsSelectInstance,
    resolveSettingsSelectTriggerLabel,
    type SettingsSelectOption,
    type SettingsSelectProps,
} from './SettingsSelect.types';

const { Pressable, Text, View } = RN;
function optionalRN<T>(name: string, fallback: T): T {
    try {
        const value = (RN as Record<string, unknown>)[name];
        return (value ?? fallback) as T;
    } catch {
        return fallback;
    }
}
const FallbackModal = ({ visible, children }: { visible?: boolean; children?: React.ReactNode }) =>
    (visible ? React.createElement(View, null, children) : null);
const ModalHost: React.ComponentType<any> = optionalRN('Modal', FallbackModal);
const ScrollContainer: React.ComponentType<any> = optionalRN('ScrollView', View);
const SearchInputHost: React.ComponentType<any> | null = optionalRN('TextInput', null);

function isZhLocaleSafe(): boolean {
    try {
        return getCurrentLanguage().startsWith('zh');
    } catch {
        return false;
    }
}

export function SettingsSelect<T extends string = string>(props: SettingsSelectProps<T>) {
    const {
        options,
        accessibilityLabel,
        title,
        triggerIcon,
        disabled = false,
        size = 'default',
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
    const [open, setOpen] = React.useState(false);
    const [query, setQuery] = React.useState('');

    const triggerLabel = resolveSettingsSelectTriggerLabel(props, isZh);
    const visibleOptions = React.useMemo(
        () => (searchable ? filterSettingsSelectOptions(options, query) : options),
        [options, query, searchable],
    );

    const closeMenu = React.useCallback(() => {
        setOpen(false);
        setQuery('');
    }, []);

    React.useEffect(() => {
        return registerSettingsSelectInstance(instanceId, closeMenu);
    }, [instanceId, closeMenu]);

    React.useEffect(() => {
        if (disabled && open) {
            closeMenu();
        }
    }, [disabled, open, closeMenu]);

    const isOptionSelected = React.useCallback((optionValue: T): boolean => {
        if (props.multiple) {
            return props.values.includes(optionValue);
        }
        return props.value === optionValue;
    }, [props]);

    const toggleMenu = React.useCallback(() => {
        if (disabled) return;
        if (open) {
            closeMenu();
        } else {
            notifySettingsSelectOpened(instanceId);
            setQuery('');
            setOpen(true);
        }
    }, [closeMenu, disabled, instanceId, open]);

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
        closeMenu();
    }, [closeMenu, props]);

    const backdropColor = theme.colors.modal?.backdrop ?? 'rgba(0, 0, 0, 0.45)';
    const borderColor = theme.colors.modal?.border ?? theme.colors.divider;

    return (
        <View style={styles.wrapper}>
            <Pressable
                testID={testID}
                accessibilityRole="button"
                accessibilityLabel={`${accessibilityLabel}: ${triggerLabel}`}
                accessibilityState={{ disabled, expanded: open }}
                aria-haspopup="listbox"
                aria-expanded={open}
                disabled={disabled}
                onPress={toggleMenu}
                style={({ pressed }) => [
                    styles.trigger,
                    size === 'compact' && styles.triggerCompact,
                    {
                        maxWidth: maxTriggerWidth,
                        backgroundColor: pressed && !disabled ? theme.colors.surfacePressed : theme.colors.surface,
                        borderColor: open ? (theme.colors.textLink ?? theme.colors.accent) : theme.colors.divider,
                    },
                    disabled && styles.disabled,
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
                />
            </Pressable>

            <ModalHost
                visible={open}
                transparent
                animationType="fade"
                onRequestClose={closeMenu}
            >
                <View style={styles.modalBackdropContainer}>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={isZh ? '关闭选择列表' : 'Close selector'}
                        style={[styles.backdrop, { backgroundColor: backdropColor }]}
                        onPress={closeMenu}
                    />
                    <View
                        testID={menuTestID ?? (testID ? `${testID}-menu` : undefined)}
                        accessibilityRole={props.multiple ? 'list' : 'radiogroup'}
                        accessibilityLabel={accessibilityLabel}
                        style={[
                            styles.sheet,
                            {
                                backgroundColor: theme.colors.surface,
                                borderColor,
                            },
                        ]}
                    >
                        <View style={[styles.sheetHeader, { borderBottomColor: theme.colors.divider }]}>
                            <Text numberOfLines={1} style={[styles.sheetTitle, { color: theme.colors.text }]}>
                                {title ?? accessibilityLabel}
                            </Text>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={isZh ? '关闭' : 'Close'}
                                onPress={closeMenu}
                                style={({ pressed }) => [
                                    styles.closeButton,
                                    pressed && { backgroundColor: theme.colors.surfacePressed },
                                ]}
                            >
                                <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
                            </Pressable>
                        </View>

                        {searchable && SearchInputHost ? (
                            <View style={[styles.searchBox, { borderBottomColor: theme.colors.divider }]}>
                                <Ionicons name="search-outline" size={16} color={theme.colors.textSecondary} />
                                <SearchInputHost
                                    testID={testID ? `${testID}-search` : undefined}
                                    value={query}
                                    onChangeText={setQuery}
                                    placeholder={searchPlaceholder ?? (isZh ? '筛选选项…' : 'Filter options…')}
                                    placeholderTextColor={theme.colors.input?.placeholder ?? theme.colors.textSecondary}
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                    style={[styles.searchInput, { color: theme.colors.text }]}
                                />
                            </View>
                        ) : null}

                        <ScrollContainer style={styles.optionList} contentContainerStyle={styles.optionListContent}>
                            {visibleOptions.length === 0 ? (
                                <View style={styles.emptyBox}>
                                    <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>
                                        {emptyText ?? (isZh ? '没有匹配的选项' : 'No matching options')}
                                    </Text>
                                </View>
                            ) : (
                                visibleOptions.map((option) => {
                                    const selected = isOptionSelected(option.value);
                                    const optionTestID = option.testID ?? (testID ? `${testID}-option-${option.value}` : undefined);
                                    return (
                                        <Pressable
                                            key={option.value}
                                            testID={optionTestID}
                                            accessibilityRole={props.multiple ? 'checkbox' : 'radio'}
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
                                            style={({ pressed }) => [
                                                styles.optionRow,
                                                selected && { backgroundColor: theme.colors.surfaceSelected },
                                                !selected && pressed && { backgroundColor: theme.colors.surfacePressed },
                                                option.disabled && styles.disabled,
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
                                                    <Ionicons name="checkmark" size={18} color={theme.colors.text} />
                                                ) : null}
                                            </View>
                                        </Pressable>
                                    );
                                })
                            )}
                        </ScrollContainer>
                    </View>
                </View>
            </ModalHost>
        </View>
    );
}

const styles = StyleSheet.create((theme) => ({
    wrapper: {
        flexShrink: 1,
    },
    trigger: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        minHeight: 36,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: 9,
        borderWidth: 1,
    },
    triggerCompact: {
        minHeight: 32,
        paddingHorizontal: 10,
        paddingVertical: 5,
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
        fontSize: 14,
        lineHeight: 19,
        flexShrink: 1,
    },
    triggerLabelCompact: {
        fontSize: 13,
        lineHeight: 17,
    },
    modalBackdropContainer: {
        flex: 1,
        justifyContent: 'flex-end',
        alignItems: 'center',
        padding: 16,
    },
    backdrop: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
    },
    sheet: {
        width: '100%',
        maxWidth: 420,
        maxHeight: '72%',
        borderRadius: 16,
        borderWidth: 1,
        overflow: 'hidden',
    },
    sheetHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: StyleSheet.hairlineWidth ?? 1,
    },
    sheetTitle: {
        ...Typography.default('semiBold'),
        fontSize: 15,
        flex: 1,
        marginRight: 8,
    },
    closeButton: {
        width: 30,
        height: 30,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    searchBox: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth ?? 1,
    },
    searchInput: {
        ...Typography.default('regular'),
        flex: 1,
        fontSize: 14,
    },
    optionList: {
        flexGrow: 0,
    },
    optionListContent: {
        padding: 8,
        gap: 2,
    },
    optionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 44,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 10,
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
        fontSize: 15,
        lineHeight: 20,
    },
    optionLabelSelected: {
        ...Typography.default('semiBold'),
    },
    optionDescription: {
        ...Typography.default('regular'),
        fontSize: 12.5,
        lineHeight: 17,
        marginTop: 2,
    },
    optionMeta: {
        ...Typography.default('regular'),
        fontSize: 12.5,
        flexShrink: 0,
    },
    checkSlot: {
        width: 22,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    emptyBox: {
        paddingVertical: 18,
        alignItems: 'center',
    },
    emptyText: {
        ...Typography.default('regular'),
        fontSize: 13.5,
    },
    disabled: {
        opacity: 0.45,
    },
}));

export type {
    SettingsMultiSelectProps,
    SettingsSelectOption,
    SettingsSelectProps,
    SettingsSingleSelectProps,
} from './SettingsSelect.types';
