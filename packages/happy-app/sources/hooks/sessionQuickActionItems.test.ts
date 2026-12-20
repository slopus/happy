import { describe, expect, it, vi } from 'vitest';
import { buildSessionQuickActionItems } from './sessionQuickActionItems';

const labels = {
    pin: 'Pin',
    unpin: 'Unpin',
    details: 'Details',
    resume: 'Resume',
    rename: 'Rename',
    regenerateTitle: 'Regenerate title',
    fork: 'Fork',
    duplicate: 'Duplicate',
    copyMetadata: 'Copy metadata',
    copyMetadataAndLogs: 'Copy metadata & logs',
    archive: 'Archive',
    restore: 'Restore',
    delete: 'Delete',
    select: 'Select',
};

const callbacks = {
    togglePinSession: vi.fn(),
    openDetails: vi.fn(),
    resumeSession: vi.fn(),
    renameSession: vi.fn(),
    regenerateTitle: vi.fn(),
    forkSession: vi.fn(),
    openDuplicateSheet: vi.fn(),
    copySessionMetadata: vi.fn(),
    copySessionMetadataAndLogs: vi.fn(),
    archiveSession: vi.fn(),
    restoreSession: vi.fn(),
    deleteSession: vi.fn(),
};

describe('buildSessionQuickActionItems', () => {
    it('offers snooze next to pin only for active conversations', () => {
        const openSnooze = vi.fn();
        const actions = (active: boolean) => buildSessionQuickActionItems({
            labels: { ...labels, snooze: 'Snooze' }, callbacks: { ...callbacks, openSnooze },
            canShowResume: false, canRegenerateTitle: false, canFork: false, canCopySessionMetadata: false,
            sessionPinned: false, sessionActive: active, sessionArchived: !active,
        });
        const item = actions(true)[1];
        expect(item).toMatchObject({ id: 'snooze', icon: 'time-outline' });
        item.onPress();
        expect(openSnooze).toHaveBeenCalledOnce();
        expect(actions(false).some(action => action.id === 'snooze')).toBe(false);
    });

    it('offers pin, rename, archive, and delete for active unpinned sessions', () => {
        const items = buildSessionQuickActionItems({
            labels,
            callbacks: {
                ...callbacks,
                selectSession: vi.fn(),
            },
            canShowResume: false,
            canRegenerateTitle: false,
            canFork: false,
            canCopySessionMetadata: false,
            sessionPinned: false,
            sessionActive: true,
            sessionArchived: false,
            canSelect: true,
        });

        expect(items.map(item => item.id)).toEqual([
            'select',
            'pin',
            'details',
            'rename',
            'archive',
            'delete',
        ]);
    });

    it('offers unpin for pinned sessions', () => {
        const items = buildSessionQuickActionItems({
            labels,
            callbacks,
            canShowResume: false,
            canRegenerateTitle: false,
            canFork: false,
            canCopySessionMetadata: false,
            sessionPinned: true,
            sessionActive: false,
            sessionArchived: true,
            canSelect: false,
        });

        expect(items.map(item => item.id)).toEqual([
            'unpin',
            'details',
            'rename',
            'restore',
            'delete',
        ]);
    });

    it('offers restore but neither archive nor resume for archived sessions', () => {
        const items = buildSessionQuickActionItems({
            labels,
            callbacks: {
                ...callbacks,
                selectSession: vi.fn(),
            },
            canShowResume: true,
            canRegenerateTitle: false,
            canFork: false,
            canCopySessionMetadata: false,
            sessionPinned: false,
            sessionActive: false,
            sessionArchived: true,
            canSelect: false,
        });

        expect(items.map(item => item.id)).toEqual([
            'pin',
            'details',
            'rename',
            'restore',
            'delete',
        ]);
    });

    it('offers title regeneration only when the session reports support', () => {
        const items = buildSessionQuickActionItems({
            labels,
            callbacks,
            canShowResume: false,
            canRegenerateTitle: true,
            canFork: false,
            canCopySessionMetadata: false,
            sessionPinned: false,
            sessionActive: true,
            sessionArchived: false,
        });

        expect(items.map(item => item.id)).toEqual([
            'pin',
            'details',
            'rename',
            'regenerate-title',
            'archive',
            'delete',
        ]);
    });
});

it('offers fresh continuation independently of Resume and native fork eligibility', () => {
    const continuation = vi.fn();
    const items = buildSessionQuickActionItems({
        labels: { ...labels, continueFresh: 'Fresh continuation' },
        callbacks: { ...callbacks, continueSession: continuation },
        canContinue: true, canShowResume: false, canFork: false, canRegenerateTitle: false,
        canCopySessionMetadata: false, sessionPinned: false, sessionActive: true, sessionArchived: false,
    });
    expect(items.some(item => item.id === 'resume')).toBe(false);
    items.find(item => item.id === 'continue-fresh')!.onPress();
    expect(continuation).toHaveBeenCalledOnce();
});

it('offers the cross-agent action independently of native fork experiments', () => {
 const onPress = vi.fn();
 const items = buildSessionQuickActionItems({ labels: { ...labels, continueWithAgent: 'New Claude session' }, callbacks: { ...callbacks, continueWithAgent: onPress },
  canShowResume: false, canContinueWithAgent: true, canRegenerateTitle: false, canFork: false, canCopySessionMetadata: false, sessionPinned: false, sessionActive: false, sessionArchived: true });
 const action = items.find(x => x.id === 'continue-with-agent'); expect(action?.label).toBe('New Claude session'); action?.onPress(); expect(onPress).toHaveBeenCalledOnce();
});

it('offers one-click handoff to Steward Bot only when eligible', () => {
    const onHandoff = vi.fn();
    const withHandoff = buildSessionQuickActionItems({
        labels: { ...labels, handoffToStewardBot: '交给大总管' },
        callbacks: { ...callbacks, handoffToStewardBot: onHandoff },
        canHandoffToStewardBot: true,
        canShowResume: false,
        canRegenerateTitle: false,
        canFork: false,
        canCopySessionMetadata: false,
        sessionPinned: false,
        sessionActive: true,
        sessionArchived: false,
    });
    const item = withHandoff.find(x => x.id === 'handoff-steward-bot');
    expect(item).toMatchObject({ id: 'handoff-steward-bot', icon: 'paw-outline', label: '交给大总管' });
    item!.onPress();
    expect(onHandoff).toHaveBeenCalledOnce();

    const withoutHandoff = buildSessionQuickActionItems({
        labels: { ...labels, handoffToStewardBot: '交给大总管' },
        callbacks: { ...callbacks, handoffToStewardBot: onHandoff },
        canHandoffToStewardBot: false,
        canShowResume: false,
        canRegenerateTitle: false,
        canFork: false,
        canCopySessionMetadata: false,
        sessionPinned: false,
        sessionActive: true,
        sessionArchived: false,
    });
    expect(withoutHandoff.some(x => x.id === 'handoff-steward-bot')).toBe(false);
});
