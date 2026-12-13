import React from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { localDateTime, parseLocalDateTime, tomorrowMorning, wakeLabel } from '@/utils/sessionSnoozeTime';
import { SessionSnoozePicker } from './SessionSnoozePicker';

const hour = 3_600_000;

function Choice({ label, detail, onPress, disabled, primary }: {
    label: string; detail?: string; onPress: () => void; disabled: boolean; primary?: boolean;
}) {
    const [hover, setHover] = React.useState(false);
    return <Pressable accessibilityRole="button" disabled={disabled} accessibilityState={{ disabled }}
        onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
        onPress={onPress} style={({ pressed }) => [styles.choice, (hover || pressed) && styles.pressed]}>
        <Text style={[styles.label, primary && styles.primary]}>{label}</Text>
        {detail && <Text style={styles.detail}>{detail}</Text>}
    </Pressable>;
}

export function SessionSnoozeDialog({ current, onSave, onClose }: {
    current?: number | null;
    onSave: (until: number | null | undefined) => Promise<void>;
    onClose: () => void;
}) {
    const { width, height } = useWindowDimensions();
    const [opened] = React.useState(Date.now);
    const tomorrow = tomorrowMorning(opened);
    const [custom, setCustom] = React.useState(false);
    const [value, setValue] = React.useState(() => localDateTime(current && current > opened ? current : tomorrow));
    const [error, setError] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const saving = React.useRef(false);
    const save = async (until: number | null | undefined) => {
        if (saving.current) return;
        if (typeof until === 'number' && (!Number.isFinite(until) || until <= Date.now())) {
            setError(t('snooze.future'));
            return;
        }
        saving.current = true;
        setBusy(true);
        setError('');
        try {
            await onSave(until);
            onClose();
        } catch {
            setError(t('snooze.failed'));
            saving.current = false;
            setBusy(false);
        }
    };
    return <View style={[styles.card, { width: Math.min(width - 32, 340), maxHeight: height * 0.85 }]}>
        <ScrollView keyboardShouldPersistTaps="handled">
            <Text accessibilityRole="header" style={styles.title}>{custom ? t('snooze.custom') : t('snooze.later')}</Text>
            {custom ? <>
                <View style={styles.picker}>
                    <SessionSnoozePicker value={value} onChange={next => { setValue(next); setError(''); }} />
                </View>
                <Choice primary label={t('common.save')} disabled={busy} onPress={() => save(parseLocalDateTime(value) ?? NaN)} />
            </> : <>
                {current !== undefined && <>
                    <Choice primary label={t('snooze.wake')} disabled={busy} onPress={() => save(undefined)}
                        detail={current === null ? t('snooze.indefinite') : wakeLabel(current, opened)} />
                    <View style={styles.divider} />
                </>}
                {([1, 3] as const).map(hours =>
                    <Choice key={hours} label={hours === 1 ? t('snooze.hour') : t('snooze.threeHours')}
                        detail={wakeLabel(opened + hours * hour, opened)} disabled={busy}
                        onPress={() => save(Date.now() + hours * hour)} />)}
                <Choice label={t('snooze.tomorrow')} detail={wakeLabel(tomorrow, tomorrow)} disabled={busy} onPress={() => save(tomorrow)} />
                <Choice label={t('snooze.indefinite')} disabled={busy} onPress={() => save(null)} />
                <View style={styles.divider} />
                <Choice label={t('snooze.custom')} disabled={busy} onPress={() => { setError(''); setCustom(true); }} />
            </>}
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
            <Choice label={busy ? t('snooze.saving') : t('common.cancel')} disabled={busy}
                onPress={() => { if (custom) { setError(''); setCustom(false); } else onClose(); }} />
        </ScrollView>
    </View>;
}

const styles = StyleSheet.create(theme => ({
    card: { padding: 8, backgroundColor: theme.colors.surface, borderRadius: 16 },
    title: { padding: 12, fontSize: 17, color: theme.colors.text, ...Typography.default('semiBold') },
    choice: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, paddingHorizontal: 12, borderRadius: 10, gap: 8 },
    pressed: { backgroundColor: theme.colors.surfacePressed },
    label: { fontSize: 16, color: theme.colors.text, flexShrink: 1, ...Typography.default() },
    primary: { color: theme.colors.textLink, ...Typography.default('semiBold') },
    detail: { fontSize: 15, color: theme.colors.textSecondary, ...Typography.default() },
    divider: { height: StyleSheet.hairlineWidth, marginHorizontal: 12, marginVertical: 4, backgroundColor: theme.colors.divider },
    picker: { margin: 12 },
    error: { color: theme.colors.textDestructive, padding: 12, ...Typography.default() },
}));
