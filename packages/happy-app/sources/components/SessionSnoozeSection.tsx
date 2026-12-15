import React from 'react';
import { AppState, Pressable } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { useNavigateToSession } from '@/hooks/useNavigateToSession';
import { sync } from '@/sync/sync';
import type { SessionRowData } from '@/sync/storage';
import { t } from '@/text';

export function useSessionSnoozeGroups(rows: SessionRowData[]) {
    const [expanded, setExpanded] = React.useState(false);
    const [revision, refresh] = React.useReducer(value => value + 1, 0);
    const groups = React.useMemo(() => {
        const now = Date.now();
        const later: SessionRowData[] = [];
        const due: SessionRowData[] = [];
        const sessions = rows.filter(row => {
            const wake = row.snoozeUntil;
            if (wake === undefined) return true;
            if (wake !== null && wake <= now) {
                due.push(row);
                return true; // keep the original project, list and pin as well
            }
            later.push(row);
            return false;
        });
        later.sort((a, b) => (a.snoozeUntil ?? Infinity) - (b.snoozeUntil ?? Infinity));
        due.sort((a, b) => b.snoozeUntil! - a.snoozeUntil!);
        return { sessions, later, due };
    }, [rows, revision]);

    const deadline = groups.later[0]?.snoozeUntil;
    React.useEffect(() => {
        if (deadline == null) return;
        // Only the nearest deadline owns a timer. Very distant dates exceed
        // the signed 32-bit delay supported by browsers and React Native.
        const timer = setTimeout(refresh, Math.min(2_147_483_647, Math.max(0, deadline - Date.now())));
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'active') refresh();
        });
        return () => {
            clearTimeout(timer);
            subscription.remove();
        };
    }, [deadline, revision]);

    const toggle = React.useCallback(() => setExpanded(value => !value), []);
    return { ...groups, expanded, toggle };
}

export function SessionSnoozeReminder({ session, selected }: { session: SessionRowData; selected: boolean }) {
    const { theme } = useUnistyles();
    const navigate = useNavigateToSession();
    const [hover, setHover] = React.useState(false);
    return (
        <Pressable accessibilityRole="button" testID={`session-snooze-due-${session.id}`}
            onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
            onPress={() => {
                if (selected) void sync.acknowledgeSessionSnooze(session.id);
                navigate(session.id);
            }}
            style={({ pressed }) => [styles.header, (hover || pressed) && styles.pressed]}>
            <Feather name="bell" size={15} color={theme.colors.accent} />
            <Text style={styles.due} numberOfLines={1}>{t('snooze.due')}</Text>
            <Text style={styles.title} numberOfLines={1}>{session.name}</Text>
        </Pressable>
    );
}

export function SessionSnoozeSection({ count, expanded, toggle }: {
    count: number;
    expanded: boolean;
    toggle: () => void;
}) {
    const { theme } = useUnistyles();
    const [hover, setHover] = React.useState(false);
    return (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} testID="session-snooze-toggle"
            onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)} onPress={toggle}
            style={({ pressed }) => [styles.header, (hover || pressed) && styles.pressed]}>
            <Feather name="clock" size={15} color={theme.colors.textSecondary} />
            <Text style={styles.label}>{t('snooze.later')} · {count}</Text>
            <Feather name={expanded ? 'chevron-down' : 'chevron-right'} size={16} color={theme.colors.textSecondary} />
        </Pressable>
    );
}

const styles = StyleSheet.create(theme => ({
    header: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 16 },
    pressed: { backgroundColor: theme.colors.surfacePressed },
    title: { fontSize: 13, flexShrink: 1, minWidth: 0, color: theme.colors.text, ...Typography.default() },
    due: { fontSize: 13, flexShrink: 0, color: theme.colors.accent, ...Typography.default('semiBold') },
    label: { fontSize: 13, color: theme.colors.textSecondary, flexShrink: 1, ...Typography.default('semiBold') },
}));
