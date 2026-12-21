import * as React from 'react';
import { createPortal } from 'react-dom';
import { useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { MAIN_SESSION_TAB_ID } from './splitPaneTree';
import { registerDraggableSplitTab } from './splitTabDrag';
import {
    CollapseSplitIcon,
    MaximizePaneIcon,
    RestorePaneIcon,
    SplitHorizontalIcon,
    SplitVerticalIcon,
} from './SideChatSplitControls.web';
import type { MainHeaderSplitControlsProps, MainPaneDragHandleProps } from './MainHeaderSplitControls';

const COMPACT_FUSED_MAIN_WIDTH = 460;

/** Crisp vector icon for the 1-click Sidebar entry button — uses currentColor, zero hardcoded hex. */
function SidebarPanelIcon({ size = 15 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.35" />
            <line x1="10.25" y1="2.5" x2="10.25" y2="13.5" stroke="currentColor" strokeWidth="1.35" />
        </svg>
    );
}

/** Subtle 6-dot drag handle so fused Main Chat stays freely draggable across Orca panes. */
function DragGripIcon({ size = 12 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <circle cx="5.5" cy="4" r="1.15" />
            <circle cx="10.5" cy="4" r="1.15" />
            <circle cx="5.5" cy="8" r="1.15" />
            <circle cx="10.5" cy="8" r="1.15" />
            <circle cx="5.5" cy="12" r="1.15" />
            <circle cx="10.5" cy="12" r="1.15" />
        </svg>
    );
}

/**
 * Draggable grip rendered at the left edge of Main Chat's fused native header so users can
 * still drag Main Chat onto any other pane's edges or center without a stacked [主对话] tab bar.
 */
export const MainPaneDragHandle = React.memo(function MainPaneDragHandle({
    parentRootId,
    paneId,
}: MainPaneDragHandleProps) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const handleRef = React.useRef<HTMLDivElement | null>(null);
    const [hovered, setHovered] = React.useState(false);

    React.useEffect(() => registerDraggableSplitTab(handleRef.current, {
        parentRootId,
        tabId: MAIN_SESSION_TAB_ID,
        sourcePaneId: paneId,
        title: t('sideChat.mainSessionTab'),
        previewSurface: c.surface,
        previewTextColor: c.text,
        previewBorderColor: c.accent,
    }), [c.accent, c.surface, c.text, paneId, parentRootId]);

    return (
        <div
            ref={handleRef}
            data-testid="main-pane-drag-handle"
            role="button"
            tabIndex={-1}
            aria-label={t('sideChat.dragMainPane')}
            title={t('sideChat.dragMainPane')}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            style={{
                width: 22,
                height: 26,
                borderRadius: 6,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'grab',
                flexShrink: 0,
                color: hovered ? c.text : c.textSecondary,
                background: hovered ? c.surfacePressed : 'transparent',
                opacity: hovered ? 1 : 0.72,
                transition: 'background-color 110ms ease, color 110ms ease, opacity 110ms ease',
                userSelect: 'none',
            }}
        >
            <DragGripIcon size={12} />
        </div>
    );
});

/**
 * Scheme A fused Main Session header controls:
 * - Collapsed single-pane: 1-click "Sidebar" button (+ quick vertical split) directly inside Main's native header.
 * - Split-open & Main pane single-tab (`fusedHeader: true`): hosts [+], [|], [-], [⤢] (+ [>] if top-right) inline
 *   with zero stacked double header; collapses into a compact overflow menu when Main pane is narrow.
 * - Split-open & Main pane multi-tab (`fusedHeader: false`): yields cleanly to SideChatSplitStage's auto-revealed tab bar.
 */
export const MainHeaderSplitControls = React.memo(function MainHeaderSplitControls({
    splitOpen,
    fusedHeader,
    mainPaneId,
    paneWidth,
    compact = false,
    canSplitMore,
    isMaximized,
    isCollapseHost,
    canShowFilePanel,
    canShowPrWatch = false,
    linkedSideChatCount = 0,
    hasActiveSideChat = false,
    shortcutLabel,
    shortcutAria,
    onOpenSidebar,
    onSplitHorizontal,
    onSplitVertical,
    onAddSideChatInMain,
    onAddFilesInMain,
    onAddCapabilitiesInMain,
    onOpenPrWatchInMain,
    onAddLinkedInMain,
    onToggleMaximize,
    onCollapseSplit,
}: MainHeaderSplitControlsProps) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const [hoveredKey, setHoveredKey] = React.useState<string | null>(null);
    const [openMenu, setOpenMenu] = React.useState<'add' | 'more' | null>(null);
    const [menuPos, setMenuPos] = React.useState<{ left: number; top: number } | null>(null);
    const triggerRef = React.useRef<HTMLButtonElement | null>(null);
    const menuRef = React.useRef<HTMLDivElement | null>(null);

    const compactSplitActions = splitOpen && paneWidth > 0 && paneWidth < COMPACT_FUSED_MAIN_WIDTH;

    React.useEffect(() => {
        setOpenMenu(null);
    }, [splitOpen, fusedHeader, mainPaneId, compactSplitActions]);

    // Non-modal popover dismiss: outside primary pointerdown preserves new focus; Escape restores trigger focus.
    React.useEffect(() => {
        if (!openMenu || typeof document === 'undefined') return;
        const onPointerDown = (event: PointerEvent) => {
            if (event.button !== 0 || !(event.target instanceof Node)) return;
            if (triggerRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return;
            setOpenMenu(null);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.isComposing) return;
            event.stopPropagation();
            setOpenMenu(null);
            triggerRef.current?.focus({ preventScroll: true });
        };
        const onWindowResize = () => setOpenMenu(null);
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('resize', onWindowResize);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('resize', onWindowResize);
        };
    }, [openMenu]);

    // When split is open and Main pane has merged multiple tabs, SideChatSplitStage's smart tab bar owns the controls.
    if (splitOpen && !fusedHeader) {
        return null;
    }

    const toggleAnchoredMenu = (kind: 'add' | 'more', anchor: HTMLButtonElement) => {
        if (openMenu === kind) {
            setOpenMenu(null);
            return;
        }
        const rect = anchor.getBoundingClientRect();
        const menuWidth = 192;
        const estimatedHeight = kind === 'add' ? 200 : 240;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
        const left = Math.max(8, Math.min(vw - menuWidth - 8, rect.right - menuWidth));
        const top = Math.max(8, Math.min(vh - estimatedHeight - 8, rect.bottom + 6));
        setMenuPos({ left, top });
        setOpenMenu(kind);
    };

    const iconBtnStyle = (key: string, highlighted = false, disabled = false): React.CSSProperties => ({
        border: 0,
        background: disabled
            ? 'transparent'
            : highlighted
                ? c.surfaceSelected
                : hoveredKey === key
                    ? c.surfacePressed
                    : 'transparent',
        color: disabled
            ? c.textSecondary
            : highlighted
                ? c.accent
                : hoveredKey === key
                    ? c.text
                    : c.header.tint,
        opacity: disabled ? 0.38 : 1,
        borderRadius: 8,
        width: 30,
        height: 30,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: disabled ? 'not-allowed' : 'pointer',
        font: 'inherit',
        fontSize: 14,
        flexShrink: 0,
        padding: 0,
        transition: 'background-color 110ms ease, color 110ms ease',
    });

    const menuItemStyle = (key: string, highlighted = false, disabled = false): React.CSSProperties => ({
        width: '100%',
        border: 0,
        borderRadius: 8,
        padding: '7px 10px',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        background: disabled
            ? 'transparent'
            : highlighted
                ? c.surfaceSelected
                : hoveredKey === key
                    ? c.surfacePressed
                    : 'transparent',
        color: disabled ? c.textSecondary : highlighted ? c.accent : c.text,
        opacity: disabled ? 0.42 : 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
        font: 'inherit',
        fontSize: 12.5,
        textAlign: 'left',
        boxSizing: 'border-box',
    });

    const dividerEl = (
        <span
            aria-hidden="true"
            style={{
                width: 1,
                height: 16,
                background: c.divider,
                margin: '0 2px',
                flexShrink: 0,
                display: 'inline-block',
            }}
        />
    );

    const openSidebarTooltipBase = linkedSideChatCount > 0
        ? t('sideChat.openSidebarWithCountTooltip', { count: linkedSideChatCount })
        : t('sideChat.openSidebarTooltip');
    const openSidebarTitle = shortcutLabel
        ? `${openSidebarTooltipBase} (${shortcutLabel})`
        : openSidebarTooltipBase;

    const renderPopover = () => {
        if (!openMenu || !menuPos || typeof document === 'undefined') return null;
        const menuNode = (
            <div
                ref={menuRef}
                role="menu"
                data-testid={openMenu === 'add' ? `split-pane-add-menu-${mainPaneId}` : `split-pane-more-menu-${mainPaneId}`}
                style={{
                    position: 'fixed',
                    left: menuPos.left,
                    top: menuPos.top,
                    width: 192,
                    zIndex: 4000,
                    borderRadius: 12,
                    padding: 4,
                    background: c.surface,
                    border: `1px solid ${c.divider}`,
                    boxShadow: `0 12px 30px ${c.shadow.color}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    boxSizing: 'border-box',
                    fontFamily: 'inherit',
                }}
            >
                <button
                    type="button"
                    role="menuitem"
                    data-testid={`main-header-add-sidechat-${mainPaneId}`}
                    onClick={() => { setOpenMenu(null); onAddSideChatInMain(); }}
                    onMouseEnter={() => setHoveredKey('mi-sc')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'mi-sc' ? null : curr))}
                    style={menuItemStyle('mi-sc')}
                >
                    <span>{t('sideChat.newSideChat')}</span>
                </button>
                {canShowFilePanel && (
                    <>
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`main-header-add-files-${mainPaneId}`}
                            onClick={() => { setOpenMenu(null); onAddFilesInMain('allFiles'); }}
                            onMouseEnter={() => setHoveredKey('mi-files')}
                            onMouseLeave={() => setHoveredKey(curr => (curr === 'mi-files' ? null : curr))}
                            style={menuItemStyle('mi-files')}
                        >
                            <span>{t('sideChat.filesItem')}</span>
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`main-header-add-diff-${mainPaneId}`}
                            onClick={() => { setOpenMenu(null); onAddFilesInMain('changes'); }}
                            onMouseEnter={() => setHoveredKey('mi-diff')}
                            onMouseLeave={() => setHoveredKey(curr => (curr === 'mi-diff' ? null : curr))}
                            style={menuItemStyle('mi-diff')}
                        >
                            <span>{t('sideChat.diffItem')}</span>
                        </button>
                    </>
                )}
                <button
                    type="button"
                    role="menuitem"
                    data-testid={`main-header-add-capabilities-${mainPaneId}`}
                    onClick={() => { setOpenMenu(null); onAddCapabilitiesInMain(); }}
                    onMouseEnter={() => setHoveredKey('mi-cap')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'mi-cap' ? null : curr))}
                    style={menuItemStyle('mi-cap')}
                >
                    <span>{t('sideChat.capabilitiesItem')}</span>
                </button>
                {canShowPrWatch && onOpenPrWatchInMain && (
                    <button
                        type="button"
                        role="menuitem"
                        data-testid={`main-header-add-pr-watch-${mainPaneId}`}
                        onClick={() => { setOpenMenu(null); onOpenPrWatchInMain(); }}
                        onMouseEnter={() => setHoveredKey('mi-pr')}
                        onMouseLeave={() => setHoveredKey(curr => (curr === 'mi-pr' ? null : curr))}
                        style={menuItemStyle('mi-pr')}
                    >
                        <span>{t('prWatch.splitMenuItem')}</span>
                    </button>
                )}
                <button
                    type="button"
                    role="menuitem"
                    data-testid={`main-header-add-linked-${mainPaneId}`}
                    onClick={() => { setOpenMenu(null); onAddLinkedInMain(); }}
                    onMouseEnter={() => setHoveredKey('mi-linked')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'mi-linked' ? null : curr))}
                    style={{ ...menuItemStyle('mi-linked'), justifyContent: 'space-between' }}
                >
                    <span>{t('sideChat.linkedItems')}</span>
                    {linkedSideChatCount > 0 && (
                        <span
                            data-testid={`main-header-add-linked-badge-${mainPaneId}`}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                padding: '0 6px',
                                height: 18,
                                borderRadius: 999,
                                fontSize: 11,
                                fontWeight: 600,
                                background: c.surfaceSelected,
                                color: hasActiveSideChat ? c.accent : c.textSecondary,
                            }}
                        >
                            {hasActiveSideChat && (
                                <span
                                    style={{
                                        width: 5,
                                        height: 5,
                                        borderRadius: 999,
                                        background: c.accent,
                                    }}
                                />
                            )}
                            {linkedSideChatCount}
                        </span>
                    )}
                </button>

                {openMenu === 'more' && (
                    <>
                        <div style={{ height: 1, background: c.divider, margin: '3px 6px' }} />
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`split-pane-horizontal-${mainPaneId}`}
                            disabled={!canSplitMore}
                            aria-disabled={!canSplitMore || undefined}
                            onClick={() => { if (!canSplitMore) return; setOpenMenu(null); onSplitHorizontal(); }}
                            onMouseEnter={() => setHoveredKey('mi-sh')}
                            onMouseLeave={() => setHoveredKey(curr => (curr === 'mi-sh' ? null : curr))}
                            style={menuItemStyle('mi-sh', false, !canSplitMore)}
                        >
                            <SplitHorizontalIcon size={14} />
                            <span>{t('sideChat.splitHorizontal')}</span>
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`split-pane-vertical-${mainPaneId}`}
                            disabled={!canSplitMore}
                            aria-disabled={!canSplitMore || undefined}
                            onClick={() => { if (!canSplitMore) return; setOpenMenu(null); onSplitVertical(); }}
                            onMouseEnter={() => setHoveredKey('mi-sv')}
                            onMouseLeave={() => setHoveredKey(curr => (curr === 'mi-sv' ? null : curr))}
                            style={menuItemStyle('mi-sv', false, !canSplitMore)}
                        >
                            <SplitVerticalIcon size={14} />
                            <span>{t('sideChat.splitVertical')}</span>
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`split-pane-maximize-${mainPaneId}`}
                            onClick={() => { setOpenMenu(null); onToggleMaximize(); }}
                            onMouseEnter={() => setHoveredKey('mi-max')}
                            onMouseLeave={() => setHoveredKey(curr => (curr === 'mi-max' ? null : curr))}
                            style={menuItemStyle('mi-max', isMaximized)}
                        >
                            {isMaximized ? <RestorePaneIcon size={14} /> : <MaximizePaneIcon size={14} />}
                            <span>{t(isMaximized ? 'sideChat.restore' : 'sideChat.maximize')}</span>
                        </button>
                        {isCollapseHost && (
                            <button
                                type="button"
                                role="menuitem"
                                data-testid="sidechat-collapse-split"
                                onClick={() => { setOpenMenu(null); onCollapseSplit(); }}
                                onMouseEnter={() => setHoveredKey('mi-col')}
                                onMouseLeave={() => setHoveredKey(curr => (curr === 'mi-col' ? null : curr))}
                                style={menuItemStyle('mi-col')}
                            >
                                <CollapseSplitIcon size={14} />
                                <span>{t('sideChat.collapseSplit')}</span>
                            </button>
                        )}
                    </>
                )}
            </div>
        );
        return createPortal(menuNode, document.body);
    };

    // State 1: Collapsed single-pane -> clean 1-click "Sidebar" entry (+ optional quick vertical split)
    if (!splitOpen) {
        return (
            <div
                data-testid="session-header-split-controls"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
            >
                {dividerEl}
                <button
                    type="button"
                    data-testid="session-header-sidebar-toggle"
                    aria-expanded={false}
                    aria-label={openSidebarTitle}
                    aria-keyshortcuts={shortcutAria}
                    title={openSidebarTitle}
                    onClick={onOpenSidebar}
                    onMouseEnter={() => setHoveredKey('open-sidebar')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'open-sidebar' ? null : curr))}
                    style={{
                        border: `1px solid ${hoveredKey === 'open-sidebar' ? c.accent : c.divider}`,
                        background: hoveredKey === 'open-sidebar' ? c.surfacePressed : c.surfaceHigh,
                        color: c.header.tint,
                        borderRadius: 9,
                        height: 30,
                        padding: compact ? '0 8px' : '0 10px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 5,
                        cursor: 'pointer',
                        font: 'inherit',
                        fontSize: 12.5,
                        fontWeight: 500,
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                        transition: 'background-color 110ms ease, border-color 110ms ease, color 110ms ease',
                    }}
                >
                    <SidebarPanelIcon size={15} />
                    {!compact && <span>{t('sideChat.sidebarEntry')}</span>}
                    {linkedSideChatCount > 0 && (
                        <span
                            data-testid="session-header-sidechat-count"
                            data-active={hasActiveSideChat ? 'true' : 'false'}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 4,
                                minWidth: 18,
                                height: 18,
                                padding: '0 5px',
                                borderRadius: 999,
                                fontSize: 11,
                                fontWeight: 600,
                                lineHeight: '14px',
                                background: c.surfaceSelected,
                                color: hasActiveSideChat ? c.accent : c.header.tint,
                            }}
                        >
                            {hasActiveSideChat && (
                                <span
                                    data-testid="session-header-sidechat-active-dot"
                                    style={{
                                        width: 5,
                                        height: 5,
                                        borderRadius: 999,
                                        background: c.accent,
                                        flexShrink: 0,
                                    }}
                                />
                            )}
                            {linkedSideChatCount}
                        </span>
                    )}
                </button>
                {!compact && (
                    <button
                        type="button"
                        data-testid="session-header-split-vertical"
                        aria-label={t('sideChat.splitVertical')}
                        title={t('sideChat.splitVertical')}
                        onClick={onSplitVertical}
                        onMouseEnter={() => setHoveredKey('open-vert')}
                        onMouseLeave={() => setHoveredKey(curr => (curr === 'open-vert' ? null : curr))}
                        style={iconBtnStyle('open-vert')}
                    >
                        <SplitVerticalIcon size={15} />
                    </button>
                )}
            </div>
        );
    }

    // State 2: Split-open & Main pane single-tab (fused native header — zero stacked double bar!)
    return (
        <div
            data-testid="session-header-split-controls"
            data-fused-header="true"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 2, flexShrink: 0 }}
        >
            {dividerEl}
            {compactSplitActions ? (
                <button
                    ref={triggerRef}
                    type="button"
                    data-testid={`split-pane-more-${mainPaneId}`}
                    aria-haspopup="menu"
                    aria-expanded={openMenu === 'more'}
                    aria-label={t('sideChat.moreActions')}
                    title={t('sideChat.moreActions')}
                    onClick={event => toggleAnchoredMenu('more', event.currentTarget)}
                    onMouseEnter={() => setHoveredKey('more')}
                    onMouseLeave={() => setHoveredKey(curr => (curr === 'more' ? null : curr))}
                    style={iconBtnStyle('more', openMenu === 'more')}
                >
                    <SplitHorizontalIcon size={14} />
                </button>
            ) : (
                <>
                    <button
                        ref={triggerRef}
                        type="button"
                        data-testid={`split-pane-add-${mainPaneId}`}
                        aria-haspopup="menu"
                        aria-expanded={openMenu === 'add'}
                        aria-label={t('sideChat.openPanel')}
                        title={t('sideChat.openPanel')}
                        onClick={event => toggleAnchoredMenu('add', event.currentTarget)}
                        onMouseEnter={() => setHoveredKey('add')}
                        onMouseLeave={() => setHoveredKey(curr => (curr === 'add' ? null : curr))}
                        style={{ ...iconBtnStyle('add', openMenu === 'add'), fontSize: 17 }}
                    >
                        +
                    </button>
                    <button
                        type="button"
                        data-testid={`split-pane-horizontal-${mainPaneId}`}
                        aria-label={t('sideChat.splitHorizontal')}
                        title={t('sideChat.splitHorizontal')}
                        disabled={!canSplitMore}
                        aria-disabled={!canSplitMore || undefined}
                        onClick={() => { if (canSplitMore) onSplitHorizontal(); }}
                        onMouseEnter={() => setHoveredKey('sh')}
                        onMouseLeave={() => setHoveredKey(curr => (curr === 'sh' ? null : curr))}
                        style={iconBtnStyle('sh', false, !canSplitMore)}
                    >
                        <SplitHorizontalIcon size={14} />
                    </button>
                    <button
                        type="button"
                        data-testid={`split-pane-vertical-${mainPaneId}`}
                        aria-label={t('sideChat.splitVertical')}
                        title={t('sideChat.splitVertical')}
                        disabled={!canSplitMore}
                        aria-disabled={!canSplitMore || undefined}
                        onClick={() => { if (canSplitMore) onSplitVertical(); }}
                        onMouseEnter={() => setHoveredKey('sv')}
                        onMouseLeave={() => setHoveredKey(curr => (curr === 'sv' ? null : curr))}
                        style={iconBtnStyle('sv', false, !canSplitMore)}
                    >
                        <SplitVerticalIcon size={14} />
                    </button>
                    <button
                        type="button"
                        data-testid={`split-pane-maximize-${mainPaneId}`}
                        aria-pressed={isMaximized}
                        aria-label={t(isMaximized ? 'sideChat.restore' : 'sideChat.maximize')}
                        title={t(isMaximized ? 'sideChat.restore' : 'sideChat.maximize')}
                        onClick={onToggleMaximize}
                        onMouseEnter={() => setHoveredKey('max')}
                        onMouseLeave={() => setHoveredKey(curr => (curr === 'max' ? null : curr))}
                        style={iconBtnStyle('max', isMaximized)}
                    >
                        {isMaximized ? <RestorePaneIcon size={15} /> : <MaximizePaneIcon size={15} />}
                    </button>
                    {isCollapseHost && (
                        <button
                            type="button"
                            data-testid="sidechat-collapse-split"
                            aria-label={t('sideChat.collapseSplit')}
                            title={t('sideChat.collapseSplit')}
                            onClick={onCollapseSplit}
                            onMouseEnter={() => setHoveredKey('col')}
                            onMouseLeave={() => setHoveredKey(curr => (curr === 'col' ? null : curr))}
                            style={iconBtnStyle('col')}
                        >
                            <CollapseSplitIcon size={15} />
                        </button>
                    )}
                </>
            )}
            {renderPopover()}
        </div>
    );
});
