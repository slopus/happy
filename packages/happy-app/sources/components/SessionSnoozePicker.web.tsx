import React from 'react';
import { useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { localDateTime } from '@/utils/sessionSnoozeTime';

export function SessionSnoozePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    const { theme } = useUnistyles();
    return <input type="datetime-local" aria-label={t('snooze.custom')} min={localDateTime(Date.now() + 60_000)}
        value={value} onChange={event => onChange(event.currentTarget.value)}
        style={{ boxSizing: 'border-box', width: '100%', minHeight: 44, padding: 10, borderRadius: 10,
            fontSize: 16, fontFamily: 'inherit', colorScheme: theme.dark ? 'dark' : 'light',
            background: theme.colors.input.background, color: theme.colors.input.text, border: '1px solid ' + theme.colors.divider }} />;
}
