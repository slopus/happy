import React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { localDateTime, parseLocalDateTime } from '@/utils/sessionSnoozeTime';

export function SessionSnoozePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    const { theme } = useUnistyles();
    const date = new Date(parseLocalDateTime(value) ?? Date.now());
    if (Platform.OS === 'ios') {
        return <DateTimePicker value={date} mode="datetime" minimumDate={new Date()} display="compact"
            themeVariant={theme.dark ? 'dark' : 'light'}
            onChange={(_, next) => { if (next) onChange(localDateTime(next.getTime())); }} />;
    }
    return <View style={styles.fields}>
        {(['date', 'time'] as const).map(mode => (
            <Pressable accessibilityRole="button" key={mode} style={({ pressed }) => [styles.field, pressed && styles.pressed]}
                onPress={() => DateTimePickerAndroid.open({
                    value: date, mode, is24Hour: true, minimumDate: mode === 'date' ? new Date() : undefined,
                    onChange: (event, next) => {
                        if (event.type === 'set' && next) onChange(localDateTime(next.getTime()));
                    },
                })}>
                <Text style={styles.value}>{value.split('T')[mode === 'date' ? 0 : 1]}</Text>
            </Pressable>
        ))}
    </View>;
}

const styles = StyleSheet.create(theme => ({
    fields: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    field: { flexGrow: 1, backgroundColor: theme.colors.surfaceHigh, padding: 12, minHeight: 48, borderRadius: 10 },
    pressed: { backgroundColor: theme.colors.surfacePressed },
    value: { color: theme.colors.text, fontSize: 16, textAlign: 'center', ...Typography.default() },
}));
