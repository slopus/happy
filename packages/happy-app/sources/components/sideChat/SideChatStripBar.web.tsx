import * as React from 'react';
import { useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import {
    CollapseSplitIcon,
    GridSplitIcon,
    HorizontalStripIcon,
    PinPaneIcon,
    SlidersIcon,
} from './SideChatSplitControls.web';
import {
    STRIP_COLUMN_WIDTH_PRESETS,
    STRIP_MAX_COLUMN_WIDTH,
    STRIP_MIN_COLUMN_WIDTH,
    STRIP_MINIMAP_HEIGHT,
    type SplitStripPreferences,
    type StripPaneStatus,
    type StripVisibilitySummary,
} from './splitStripLayout.web';

export type StripBarItem = {
    paneId: string;
    orderIndex: number;
    isMain: boolean;
    title: string;
    status: StripPaneStatus;
    isWidened: boolean;
};

type SideChatStripBarProps = {
    items: readonly StripBarItem[];
    focusedPaneId: string;
    visibility: StripVisibilitySummary;
    preferences: SplitStripPreferences;
    pinMainActive: boolean;
    canPinMain: boolean;
    stageWidth: number;
    surfaceColor: string;
    atMaxLeaves: boolean;
    onSelectPane: (paneId: string) => void;
    onAddColumn: () => void;
    onUpdatePreferences: (patch: Partial<SplitStripPreferences>) => void;
    onCollapseSplit: () => void;
};

function formatRangeLabel(range: StripVisibilitySummary['range']): string {
    if (range.kind === 'empty') return '';
    if (range.kind === 'pinned-split') {
        return range.restFirst === range.restLast
            ? t('sideChat.stripVisiblePinnedSingle', { restIndex: range.restFirst, total: range.total })
            : t('sideChat.stripVisiblePinnedRange', { restFirst: range.restFirst, restLast: range.restLast, total: range.total });
    }
    return range.first === range.last
        ? t('sideChat.stripVisibleSingle', { index: range.first, total: range.total })
        : t('sideChat.stripVisibleRange', { first: range.first, last: range.last, total: range.total });
}

function statusAccessibleLabel(status: StripPaneStatus): string {
    if (status === 'attention') return t('sideChat.stripStatusAttention');
    if (status === 'running') return t('sideChat.stripStatusRunning');
    if (status === 'done') return t('sideChat.stripStatusDone');
    return '';
}

export const SideChatStripBar = React.memo(function SideChatStripBar({
    items,
    focusedPaneId,
    visibility,
    preferences,
    pinMainActive,
    canPinMain,
    stageWidth,
    surfaceColor,
    atMaxLeaves,
    onSelectPane,
    onAddColumn,
    onUpdatePreferences,
    onCollapseSplit,
}: SideChatStripBarProps) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const [hoveredKey, setHoveredKey] = React.useState<string | null>(null);
    const [settingsOpen, setSettingsOpen] = React.useState(false);
    const settingsTriggerRef = React.useRef<HTMLButtonElement | null>(null);
    const settingsPopoverRef = React.useRef<HTMLDivElement | null>(null);
    const pillsContainerRef = React.useRef<HTMLDivElement | null>(null);
    const pillRefs = React.useRef(new Map<string, HTMLButtonElement | null>());

    // Keep focused column pill visible inside the pill strip directly (without scrolling ancestor containers).
    React.useEffect(() => {
        const el = pillRefs.current.get(focusedPaneId);
        const strip = pillsContainerRef.current;
        if (!el || !strip) return;
        if (strip.clientWidth > 0 && el.offsetWidth > 0) {
            const left = el.offsetLeft;
            const right = left + el.offsetWidth;
            if (left < strip.scrollLeft) {
                strip.scrollLeft = left;
            } else if (right > strip.scrollLeft + strip.clientWidth) {
                strip.scrollLeft = right - strip.clientWidth;
            }
        }
    }, [focusedPaneId, items.length]);

    // Non-modal popover dismiss (overlay-interaction-standard.md):
    // reuse shared useWebPopoverDismiss; Escape restores trigger focus; resize dismisses.
    useWebPopoverDismiss({
        enabled: settingsOpen,
        isInside: (target) => Boolean(
            settingsTriggerRef.current?.contains(target)
            || settingsPopoverRef.current?.contains(target),
        ),
        onDismiss: () => setSettingsOpen(false),
    });

    React.useEffect(() => {
        if (!settingsOpen || typeof document === 'undefined') return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.isComposing) return;
            event.stopPropagation();
            setSettingsOpen(false);
            settingsTriggerRef.current?.focus({ preventScroll: true });
        };
        const onResize = () => setSettingsOpen(false);
        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('resize', onResize);
        return () => {
            document.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('resize', onResize);
        };
    }, [settingsOpen]);

    const statusDotColor = (status: StripPaneStatus): string => {
        if (status === 'attention') return c.box.warning.border;
        if (status === 'running') return c.accent;
        if (status === 'done') return c.success;
        return c.textSecondary;
    };

    const actionButtonStyle = (key: string, active = false, disabled = false): React.CSSProperties => ({
        border: `1px solid ${active ? c.accent : 'transparent'}`,
        background: disabled
            ? 'transparent'
            : active
                ? c.surfaceSelected
                : hoveredKey === key
                    ? c.surfacePressed
                    : 'transparent',
        color: disabled
            ? c.textSecondary
            : active
                ? c.accent
                : hoveredKey === key
                    ? c.text
                    : c.textSecondary,
        opacity: disabled ? 0.42 : 1,
        borderRadius: 7,
        height: 24,
        minWidth: 24,
        padding: '0 6px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        font: 'inherit',
        fontSize: 11.5,
        cursor: disabled ? 'not-allowed' : 'pointer',
        flexShrink: 0,
        whiteSpace: 'nowrap',
        transition: 'background-color 120ms ease, color 120ms ease, border-color 120ms ease',
    });

    const segmentButtonStyle = (active: boolean, hovered: boolean): React.CSSProperties => ({
        flex: 1,
        border: 0,
        borderRadius: 6,
        padding: '5px 8px',
        background: active ? c.surfaceSelected : hovered ? c.surfacePressed : 'transparent',
        color: active ? c.accent : c.text,
        font: 'inherit',
        fontSize: 12,
        fontWeight: active ? 600 : 500,
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        whiteSpace: 'nowrap',
        transition: 'background-color 110ms ease, color 110ms ease',
    });

    const rangeLabel = formatRangeLabel(visibility.range);
    const showCounter = stageWidth >= 680 && rangeLabel.length > 0;
    const compactAdd = stageWidth < 560;
    const leftAttnCount = visibility.leftAttentionPaneIds.length;
    const rightAttnCount = visibility.rightAttentionPaneIds.length;

    return (
        <div
            data-testid="split-strip-bar"
            role="toolbar"
            aria-label={t('sideChat.stripMode')}
            style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: STRIP_MINIMAP_HEIGHT,
                zIndex: 30,
                pointerEvents: 'auto',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '0 8px',
                borderRadius: 12,
                background: surfaceColor,
                border: `1px solid ${c.divider}`,
                boxSizing: 'border-box',
                userSelect: 'none',
            }}
        >
            {/* Left off-screen attention jump chip (hosted in bar — zero pane overlap) */}
            {leftAttnCount > 0 && (
                <button
                    type="button"
                    data-testid="split-strip-alert-left"
                    onClick={() => onSelectPane(visibility.leftAttentionPaneIds[0])}
                    onMouseEnter={() => setHoveredKey('alert-left')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'alert-left' ? null : curr))}
                    style={{
                        height: 24,
                        padding: '0 8px',
                        borderRadius: 999,
                        border: `1px solid ${c.box.warning.border}`,
                        background: c.box.warning.background,
                        color: c.box.warning.text,
                        font: 'inherit',
                        fontSize: 11,
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                        opacity: hoveredKey === 'alert-left' ? 1 : 0.92,
                    }}
                >
                    <span
                        aria-hidden="true"
                        style={{
                            width: 6,
                            height: 6,
                            borderRadius: 999,
                            background: c.box.warning.border,
                            flexShrink: 0,
                        }}
                    />
                    <span>{t('sideChat.stripLeftAttention', { count: leftAttnCount })}</span>
                </button>
            )}

            {/* Scrollable column status pills */}
            <div
                ref={pillsContainerRef}
                data-testid="split-strip-pills"
                className="paws-split-strip-pills"
                style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    overflowX: 'auto',
                    scrollbarWidth: 'none',
                    padding: '2px 0',
                }}
            >
                {items.map(item => {
                    const inView = visibility.visiblePaneIds.has(item.paneId);
                    const isFocused = item.paneId === focusedPaneId;
                    const isAttention = item.status === 'attention';
                    const isHovered = hoveredKey === `pill:${item.paneId}`;
                    const indexBadge = item.isMain ? t('sideChat.stripMainBadge') : `#${item.orderIndex + 1}`;
                    const statusText = statusAccessibleLabel(item.status);
                    const pillTitle = statusText ? `${indexBadge} ${item.title} (${statusText})` : `${indexBadge} ${item.title}`;

                    return (
                        <button
                            key={item.paneId}
                            ref={el => { pillRefs.current.set(item.paneId, el); }}
                            type="button"
                            data-testid={`split-strip-pill-${item.paneId}`}
                            data-in-view={inView ? 'true' : 'false'}
                            data-status={item.status}
                            aria-current={isFocused ? 'true' : undefined}
                            title={pillTitle}
                            onClick={() => onSelectPane(item.paneId)}
                            onMouseEnter={() => setHoveredKey(`pill:${item.paneId}`)}
                            onMouseLeave={() => setHoveredKey(curr => (curr === `pill:${item.paneId}` ? null : curr))}
                            style={{
                                position: 'relative',
                                height: 24,
                                maxWidth: 176,
                                padding: '0 8px',
                                borderRadius: 7,
                                border: `1px solid ${
                                    isFocused
                                        ? c.accent
                                        : isAttention
                                            ? c.box.warning.border
                                            : inView
                                                ? c.divider
                                                : 'transparent'
                                }`,
                                background: isAttention
                                    ? c.box.warning.background
                                    : inView
                                        ? c.surfaceSelected
                                        : isHovered
                                            ? c.surfacePressed
                                            : 'transparent',
                                color: isAttention
                                    ? c.box.warning.text
                                    : inView || isFocused
                                        ? c.text
                                        : c.textSecondary,
                                font: 'inherit',
                                fontSize: 11.5,
                                fontWeight: isFocused ? 600 : 500,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                cursor: 'pointer',
                                whiteSpace: 'nowrap',
                                flexShrink: 0,
                                transition: 'background-color 120ms ease, border-color 120ms ease, color 120ms ease',
                            }}
                        >
                            <span
                                aria-hidden="true"
                                className={item.status === 'running' || item.status === 'attention' ? 'paws-strip-dot-pulse' : undefined}
                                style={{
                                    width: 6,
                                    height: 6,
                                    borderRadius: 999,
                                    background: statusDotColor(item.status),
                                    flexShrink: 0,
                                }}
                            />
                            <span
                                style={{
                                    fontSize: 10.5,
                                    fontWeight: 600,
                                    fontVariantNumeric: 'tabular-nums',
                                    opacity: inView || isAttention ? 0.92 : 0.7,
                                    flexShrink: 0,
                                }}
                            >
                                {indexBadge}
                            </span>
                            <span
                                style={{
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    minWidth: 0,
                                }}
                            >
                                {item.title}
                            </span>
                            {inView && (
                                <span
                                    aria-hidden="true"
                                    style={{
                                        position: 'absolute',
                                        left: 8,
                                        right: 8,
                                        bottom: 0,
                                        height: 2,
                                        borderRadius: 999,
                                        background: isFocused ? c.accent : c.textSecondary,
                                        opacity: isFocused ? 0.9 : 0.45,
                                        pointerEvents: 'none',
                                    }}
                                />
                            )}
                        </button>
                    );
                })}
            </div>

            {/* Right off-screen attention jump chip */}
            {rightAttnCount > 0 && (
                <button
                    type="button"
                    data-testid="split-strip-alert-right"
                    onClick={() => onSelectPane(visibility.rightAttentionPaneIds[0])}
                    onMouseEnter={() => setHoveredKey('alert-right')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'alert-right' ? null : curr))}
                    style={{
                        height: 24,
                        padding: '0 8px',
                        borderRadius: 999,
                        border: `1px solid ${c.box.warning.border}`,
                        background: c.box.warning.background,
                        color: c.box.warning.text,
                        font: 'inherit',
                        fontSize: 11,
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                        opacity: hoveredKey === 'alert-right' ? 1 : 0.92,
                    }}
                >
                    <span
                        aria-hidden="true"
                        style={{
                            width: 6,
                            height: 6,
                            borderRadius: 999,
                            background: c.box.warning.border,
                            flexShrink: 0,
                        }}
                    />
                    <span>{t('sideChat.stripRightAttention', { count: rightAttnCount })}</span>
                </button>
            )}

            {/* Right control cluster */}
            <div
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    paddingLeft: 6,
                    borderLeft: `1px solid ${c.divider}`,
                    flexShrink: 0,
                }}
            >
                {showCounter && (
                    <span
                        data-testid="split-strip-counter"
                        style={{
                            fontSize: 11,
                            color: c.textSecondary,
                            fontVariantNumeric: 'tabular-nums',
                            whiteSpace: 'nowrap',
                            paddingRight: 2,
                        }}
                    >
                        {rangeLabel}
                    </span>
                )}

                <button
                    type="button"
                    data-testid="split-strip-pin-main"
                    disabled={!canPinMain}
                    aria-disabled={!canPinMain || undefined}
                    aria-pressed={pinMainActive}
                    aria-label={t(pinMainActive ? 'sideChat.stripUnpinMain' : 'sideChat.stripPinMain')}
                    title={t(pinMainActive ? 'sideChat.stripUnpinMain' : 'sideChat.stripPinMain')}
                    onClick={() => {
                        if (canPinMain) onUpdatePreferences({ pinMain: !preferences.pinMain });
                    }}
                    onMouseEnter={() => setHoveredKey('pin')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'pin' ? null : curr))}
                    style={actionButtonStyle('pin', pinMainActive, !canPinMain)}
                >
                    <PinPaneIcon size={13} />
                </button>

                <button
                    ref={settingsTriggerRef}
                    type="button"
                    data-testid="split-strip-settings-trigger"
                    aria-haspopup="menu"
                    aria-expanded={settingsOpen}
                    aria-label={t('sideChat.stripSettings')}
                    title={t('sideChat.stripSettings')}
                    onClick={() => setSettingsOpen(curr => !curr)}
                    onMouseEnter={() => setHoveredKey('settings')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'settings' ? null : curr))}
                    style={actionButtonStyle('settings', settingsOpen)}
                >
                    <SlidersIcon size={13} />
                </button>

                <button
                    type="button"
                    data-testid="split-strip-add-column"
                    disabled={atMaxLeaves}
                    aria-disabled={atMaxLeaves || undefined}
                    aria-label={t('sideChat.stripAddColumnTitle')}
                    title={t('sideChat.stripAddColumnTitle')}
                    onClick={() => {
                        if (!atMaxLeaves) onAddColumn();
                    }}
                    onMouseEnter={() => setHoveredKey('add-col')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'add-col' ? null : curr))}
                    style={{
                        ...actionButtonStyle('add-col', false, atMaxLeaves),
                        border: `1px solid ${c.divider}`,
                        background: hoveredKey === 'add-col' && !atMaxLeaves ? c.surfacePressed : c.surfaceHigh,
                        color: atMaxLeaves ? c.textSecondary : c.text,
                        padding: compactAdd ? '0 6px' : '0 8px',
                    }}
                >
                    <span style={{ fontSize: 14, lineHeight: 1 }}>+</span>
                    {!compactAdd && <span>{t('sideChat.stripAddColumn')}</span>}
                </button>

                <button
                    type="button"
                    data-testid="split-strip-collapse-split"
                    aria-label={t('sideChat.collapseSplit')}
                    title={t('sideChat.collapseSplit')}
                    onClick={onCollapseSplit}
                    onMouseEnter={() => setHoveredKey('collapse-strip')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'collapse-strip' ? null : curr))}
                    style={actionButtonStyle('collapse-strip')}
                >
                    <CollapseSplitIcon size={14} />
                </button>
            </div>

            {/* Anchored Strip Layout Settings Popover */}
            {settingsOpen && (
                <div
                    ref={settingsPopoverRef}
                    data-testid="split-strip-settings-popover"
                    role="region"
                    aria-label={t('sideChat.stripSettings')}
                    style={{
                        position: 'absolute',
                        top: STRIP_MINIMAP_HEIGHT + 6,
                        right: 8,
                        width: 268,
                        maxWidth: 'calc(100vw - 24px)',
                        zIndex: 40,
                        borderRadius: 12,
                        padding: 12,
                        background: c.surface,
                        border: `1px solid ${c.divider}`,
                        boxShadow: `0 12px 32px ${c.shadow.color}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 11,
                        boxSizing: 'border-box',
                        color: c.text,
                    }}
                >
                    {/* Layout Mode: Strip vs Free Split Grid */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: c.textSecondary }}>
                            {t('sideChat.stripLayoutModeLabel')}
                        </span>
                        <div
                            style={{
                                display: 'flex',
                                gap: 3,
                                padding: 3,
                                borderRadius: 8,
                                background: c.surfaceHigh,
                                border: `1px solid ${c.divider}`,
                            }}
                        >
                            <button
                                type="button"
                                data-testid="split-strip-mode-strip"
                                aria-pressed={preferences.mode === 'strip'}
                                onClick={() => onUpdatePreferences({ mode: 'strip' })}
                                onMouseEnter={() => setHoveredKey('m-strip')}
                                onMouseLeave={() => setHoveredKey(curr => (curr === 'm-strip' ? null : curr))}
                                style={segmentButtonStyle(preferences.mode === 'strip', hoveredKey === 'm-strip')}
                            >
                                <HorizontalStripIcon size={13} />
                                <span>{t('sideChat.stripMode')}</span>
                            </button>
                            <button
                                type="button"
                                data-testid="split-strip-mode-grid"
                                aria-pressed={preferences.mode === 'grid'}
                                onClick={() => {
                                    setSettingsOpen(false);
                                    onUpdatePreferences({ mode: 'grid' });
                                }}
                                onMouseEnter={() => setHoveredKey('m-grid')}
                                onMouseLeave={() => setHoveredKey(curr => (curr === 'm-grid' ? null : curr))}
                                style={segmentButtonStyle(preferences.mode === 'grid', hoveredKey === 'm-grid')}
                            >
                                <GridSplitIcon size={13} />
                                <span>{t('sideChat.gridMode')}</span>
                            </button>
                        </div>
                    </div>

                    {/* Sizing strategy: Adaptive vs Fixed Uniform */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: c.textSecondary }}>
                            {t('sideChat.stripSizingLabel')}
                        </span>
                        <div
                            style={{
                                display: 'flex',
                                gap: 3,
                                padding: 3,
                                borderRadius: 8,
                                background: c.surfaceHigh,
                                border: `1px solid ${c.divider}`,
                            }}
                        >
                            <button
                                type="button"
                                data-testid="split-strip-sizing-adaptive"
                                aria-pressed={preferences.sizing === 'adaptive'}
                                onClick={() => onUpdatePreferences({ sizing: 'adaptive' })}
                                onMouseEnter={() => setHoveredKey('s-adapt')}
                                onMouseLeave={() => setHoveredKey(curr => (curr === 's-adapt' ? null : curr))}
                                style={segmentButtonStyle(preferences.sizing === 'adaptive', hoveredKey === 's-adapt')}
                            >
                                {t('sideChat.stripSizingAdaptive')}
                            </button>
                            <button
                                type="button"
                                data-testid="split-strip-sizing-fixed"
                                aria-pressed={preferences.sizing === 'fixed'}
                                onClick={() => onUpdatePreferences({ sizing: 'fixed' })}
                                onMouseEnter={() => setHoveredKey('s-fixed')}
                                onMouseLeave={() => setHoveredKey(curr => (curr === 's-fixed' ? null : curr))}
                                style={segmentButtonStyle(preferences.sizing === 'fixed', hoveredKey === 's-fixed')}
                            >
                                {t('sideChat.stripSizingFixed')}
                            </button>
                        </div>
                    </div>

                    {/* Uniform Column Width slider + quick presets */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <span style={{ fontSize: 11, fontWeight: 600, color: c.textSecondary }}>
                                {t('sideChat.stripColumnWidthLabel')}
                            </span>
                            <span
                                data-testid="split-strip-width-value"
                                style={{ fontSize: 11.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: c.text }}
                            >
                                {preferences.columnWidth}px
                            </span>
                        </div>
                        <input
                            type="range"
                            data-testid="split-strip-width-slider"
                            aria-label={t('sideChat.stripColumnWidthLabel')}
                            min={STRIP_MIN_COLUMN_WIDTH}
                            max={STRIP_MAX_COLUMN_WIDTH}
                            step={10}
                            value={preferences.columnWidth}
                            onChange={event => onUpdatePreferences({ columnWidth: Number(event.target.value) })}
                            style={{ width: '100%', accentColor: c.accent, cursor: 'pointer' }}
                        />
                        <div style={{ display: 'flex', gap: 5 }}>
                            {STRIP_COLUMN_WIDTH_PRESETS.map(preset => {
                                const active = preferences.columnWidth === preset;
                                const key = `preset-${preset}`;
                                return (
                                    <button
                                        key={preset}
                                        type="button"
                                        data-testid={`split-strip-width-preset-${preset}`}
                                        aria-pressed={active}
                                        onClick={() => onUpdatePreferences({ columnWidth: preset })}
                                        onMouseEnter={() => setHoveredKey(key)}
                                        onMouseLeave={() => setHoveredKey(curr => (curr === key ? null : curr))}
                                        style={{
                                            flex: 1,
                                            height: 24,
                                            borderRadius: 6,
                                            border: `1px solid ${active ? c.accent : c.divider}`,
                                            background: active ? c.surfaceSelected : hoveredKey === key ? c.surfacePressed : c.surfaceHigh,
                                            color: active ? c.accent : c.textSecondary,
                                            font: 'inherit',
                                            fontSize: 11,
                                            fontWeight: active ? 600 : 500,
                                            fontVariantNumeric: 'tabular-nums',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        {preset}px
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Snap toggle */}
                    <label
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            paddingTop: 6,
                            borderTop: `1px solid ${c.divider}`,
                            fontSize: 12,
                            color: c.text,
                            cursor: 'pointer',
                        }}
                    >
                        <span>{t('sideChat.stripSnapToggle')}</span>
                        <input
                            type="checkbox"
                            data-testid="split-strip-snap-toggle"
                            checked={preferences.snap}
                            onChange={event => onUpdatePreferences({ snap: event.target.checked })}
                            style={{ accentColor: c.accent, cursor: 'pointer' }}
                        />
                    </label>
                </div>
            )}
        </div>
    );
});
