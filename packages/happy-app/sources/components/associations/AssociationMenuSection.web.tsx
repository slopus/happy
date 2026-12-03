import * as React from 'react';
import { Pressable, type PressableStateCallbackType, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useUnistyles } from 'react-native-unistyles';
import { Text } from '@/components/StyledText';
import { getCurrentLanguage } from '@/text';
import type { AssociationMenuSectionProps } from './types';

const copy = (zh: string, en: string) => getCurrentLanguage().startsWith('zh') ? zh : en;
// React Native Web supplies hover state to the style callback as well as pressed.
type WebPressableState = PressableStateCallbackType & { hovered?: boolean };

export function AssociationMenuSection(props: AssociationMenuSectionProps) {
    const { theme } = useUnistyles();
    const disabled = props.disabled || props.pending;
    const action = (label: string, icon: React.ComponentProps<typeof Ionicons>['name'], onPress: () => void, testID: string, compact = false, dismiss = true) => <Pressable
        accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={() => { props.onBeforeAction?.(dismiss); onPress(); }} testID={testID}
        {...({ title: label } as any)}
        style={({ pressed, hovered }: WebPressableState) => ({ minHeight: 34, minWidth: 32, borderRadius: 6, paddingHorizontal: compact ? 7 : 9, flexDirection: 'row', alignItems: 'center', gap: 7,
            opacity: disabled ? 0.45 : 1, backgroundColor: !disabled && (pressed || hovered) ? theme.colors.surfacePressed : 'transparent' })}>
        <Ionicons name={icon} color={theme.colors.textSecondary} size={15} />
        {!compact && <Text style={{ fontSize: 12, color: theme.colors.text }}>{label}</Text>}
    </Pressable>;
    const reference = (id: string, title: string, subtitle: string, open: (() => void) | undefined, edit: () => void, remove: () => void) => <View key={id} style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 9 }}>
        <Pressable disabled={disabled || !open} onPress={() => { props.onBeforeAction?.(); open?.(); }} accessibilityRole={open ? 'button' : undefined} accessibilityLabel={title}
            testID={`association-open-${id}`} style={({ pressed, hovered }: WebPressableState) => ({ flex: 1, minWidth: 0, paddingVertical: 5, borderRadius: 6, opacity: disabled ? 0.45 : 1,
                backgroundColor: !disabled && open && (pressed || hovered) ? theme.colors.surfacePressed : 'transparent' })}>
            <Text numberOfLines={2} style={{ fontSize: 12, color: theme.colors.text }}>{title}</Text>
            <Text numberOfLines={1} style={{ fontSize: 10, color: theme.colors.textSecondary }}>{subtitle}</Text>
        </Pressable>
        {action(copy('编辑关联', 'Edit association'), 'create-outline', edit, `association-edit-${id}`, true)}
        {action(copy('移除关联', 'Remove association'), 'close-outline', remove, `association-remove-${id}`, true, false)}
    </View>;
    return <View testID="association-menu-section" style={{ borderTopWidth: 1, borderTopColor: theme.colors.divider, paddingVertical: 5 }}>
        <Text style={{ fontSize: 10, color: theme.colors.textSecondary, paddingHorizontal: 9, paddingVertical: 4 }}>{copy('当前关联', 'Associations')}</Text>
        {props.goal ? reference('goal', props.goal.title,
            props.goal.kind === 'project' ? 'Goal First · ' + copy('项目', 'Project') : props.goal.projectTitle + (props.goal.taskId ? ` · ${props.goal.taskId}` : ''),
            props.onOpenGoal, props.onEditGoal, props.onRemoveGoal)
            : action(copy('关联 Goal First', 'Associate Goal First'), 'albums-outline', props.onAddGoal, 'association-add-goal')}
        {props.films.map(film => reference(`film-${film.projectId}`, film.title, copy('影片工程', 'Film project'),
            props.onOpenFilm ? () => props.onOpenFilm!(film.projectId) : undefined,
            () => props.onEditFilm(film.projectId), () => props.onRemoveFilm(film.projectId)))}
        {action(copy('关联影片', 'Associate film'), 'film-outline', props.onAddFilm, 'association-add-film')}
        {props.error ? <Text accessibilityRole="alert" style={{ fontSize: 11, color: theme.colors.warning, paddingHorizontal: 9, paddingVertical: 4 }}>{props.error}</Text> : null}
        {props.error && props.onRetry ? action(copy('重新读取关联', 'Reload associations'), 'refresh', props.onRetry, 'association-retry', false, false) : null}
    </View>;
}
