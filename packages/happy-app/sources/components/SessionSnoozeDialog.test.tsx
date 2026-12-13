import React, { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';
import { SessionSnoozeDialog } from './SessionSnoozeDialog';
import { appThemes } from '@/themePacks';

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (options: any) => options.web ?? options.default },
    Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
    useWindowDimensions: () => ({ width: 320, height: 600 }),
}));
vi.mock('./SessionSnoozePicker', () => ({ SessionSnoozePicker: 'Picker' }));
vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks');
    return { StyleSheet: { create: (factory: any) => factory(appThemes.ginghamDark), hairlineWidth: 1 } };
});
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));

const save = vi.fn();
const close = vi.fn();
let renderer: any;
const start = new Date(2026, 11, 13, 19, 20).getTime();

function mount(current?: number | null) {
    act(() => { renderer = TestRenderer.create(<SessionSnoozeDialog onSave={save} current={current} onClose={close} />); });
}
function action(label: string) {
    return renderer.root.findAllByType('Pressable').find((button: any) =>
        button.findAllByType('Text')[0].props.children === label);
}
async function press(label: string) {
    await act(async () => { await action(label).props.onPress(); });
}
beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    vi.setSystemTime(start);
    vi.clearAllMocks();
});
afterEach(() => {
    act(() => renderer?.unmount());
    vi.useRealTimers();
});

it('shows local times and starts the relative delay on selection', async () => {
    mount();
    expect(renderer.root.findAllByType('Text').map((n: any) => n.props.children))
        .toEqual(expect.arrayContaining(['20:20', '22:20', '09:00']));
    const choice = action('snooze.hour');
    expect(choice.props.style({ pressed: true })[1].backgroundColor).toBe(appThemes.ginghamDark.colors.surfacePressed);
    vi.advanceTimersByTime(10000);
    await press('snooze.hour');
    expect(save).toHaveBeenCalledExactlyOnceWith(start + 3610000);
    expect(close).toHaveBeenCalledOnce();
});

it('rejects an expired calendar choice rather than rolling forward silently', async () => {
    mount();
    vi.advanceTimersByTime(24 * 3600000);
    await press('snooze.tomorrow');
    expect(save).not.toHaveBeenCalled();
    expect(renderer.root.findByProps({ accessibilityRole: 'alert' }).props.children).toBe('snooze.future');
    await press('common.cancel');
    expect(close).toHaveBeenCalledOnce();
});

it('rejects a past custom time and preserves the selection after a failed write', async () => {
    mount();
    await press('snooze.custom');
    const pick = (value: string) => act(() => renderer.root.findByType('Picker').props.onChange(value));
    pick('2026-12-13T19:10');
    await press('common.save');
    expect(save).not.toHaveBeenCalled();
    pick('2026-12-13T20:10');
    save.mockRejectedValueOnce(new Error('offline'));
    await press('common.save');
    expect(renderer.root.findByType('Picker').props.value).toBe('2026-12-13T20:10');
    expect(renderer.root.findByProps({ accessibilityRole: 'alert' }).props.children).toBe('snooze.failed');
    expect(close).not.toHaveBeenCalled();
    await press('common.save');
    expect(save).toHaveBeenLastCalledWith(start + 50 * 60000);
    expect(close).toHaveBeenCalledOnce();
});

it('distinguishes indefinite deferral from returning now', async () => {
    mount();
    await press('snooze.indefinite');
    expect(save).toHaveBeenLastCalledWith(null);
    act(() => renderer.unmount());
    mount(null);
    await press('snooze.wake');
    expect(save).toHaveBeenLastCalledWith(undefined);
});
