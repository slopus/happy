import type * as React from 'react';

export interface SettingsSelectOption<T extends string = string> {
    /** Stable option value */
    readonly value: T;
    /** Primary display label shown in menu (and trigger unless triggerLabel is set) */
    readonly label: string;
    /** Optional shorter label shown inside the trigger button */
    readonly triggerLabel?: string;
    /** Optional muted description below the option label in the floating menu */
    readonly description?: string;
    /** Optional leading icon or badge rendered inside menu option */
    readonly icon?: React.ReactNode;
    /** Optional trailing metadata text (e.g. count or status) */
    readonly meta?: string;
    /** Disables selecting this option */
    readonly disabled?: boolean;
    /** Optional explicit testID for this option */
    readonly testID?: string;
}

export interface SettingsSelectBaseProps<T extends string = string> {
    readonly options: readonly SettingsSelectOption<T>[];
    /** Accessible name for trigger and listbox */
    readonly accessibilityLabel: string;
    /** Optional title shown in native modal sheet header */
    readonly title?: string;
    /** Placeholder when nothing is selected */
    readonly placeholder?: string;
    /** Explicit trigger text override (e.g. "默认 (Opus)" or unavailable legacy policy) */
    readonly displayLabel?: string;
    /** Optional leading icon shown inside the trigger button */
    readonly triggerIcon?: React.ReactNode;
    /** Disables opening the selector */
    readonly disabled?: boolean;
    /** Compact trigger size for scope bars */
    readonly size?: 'default' | 'compact';
    /** Horizontal alignment of the floating menu relative to the trigger */
    readonly align?: 'left' | 'right';
    /** Minimum width of the floating menu on Web */
    readonly menuMinWidth?: number;
    /** Maximum width of the trigger button */
    readonly maxTriggerWidth?: number;
    /** Enables search box inside the dropdown menu */
    readonly searchable?: boolean;
    /** Placeholder for search box when searchable */
    readonly searchPlaceholder?: string;
    /** Empty text when search matches nothing */
    readonly emptyText?: string;
    /** Trigger testID; options default to `${testID}-option-${value}` */
    readonly testID?: string;
    /** Optional explicit testID for the floating menu */
    readonly menuTestID?: string;
}

export interface SettingsSingleSelectProps<T extends string = string> extends SettingsSelectBaseProps<T> {
    readonly multiple?: false;
    readonly value: T | null | undefined;
    readonly onChange: (value: T) => void;
}

export interface SettingsMultiSelectProps<T extends string = string> extends SettingsSelectBaseProps<T> {
    readonly multiple: true;
    readonly values: readonly T[];
    readonly onChange: (values: T[]) => void;
    /** Custom summary formatter for trigger in multi-select mode */
    readonly formatMultiLabel?: (selected: readonly SettingsSelectOption<T>[], totalCount: number) => string;
}

export type SettingsSelectProps<T extends string = string> =
    | SettingsSingleSelectProps<T>
    | SettingsMultiSelectProps<T>;

export type AnchorRect = {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
};

export type PopoverPosition = {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly maxHeight: number;
    readonly side: 'below' | 'above';
};

const POPOVER_GAP = 6;
const VIEWPORT_MARGIN = 10;
const MAX_POPOVER_HEIGHT = 340;
const MIN_POPOVER_HEIGHT = 120;

export function computeSelectPopoverPosition(params: {
    anchor: AnchorRect;
    viewport: { width: number; height: number };
    menuMinWidth?: number;
    estimatedHeight: number;
    align?: 'left' | 'right';
}): PopoverPosition {
    const {
        anchor,
        viewport,
        menuMinWidth = 220,
        estimatedHeight,
        align = 'right',
    } = params;

    const maxAvailableWidth = Math.max(160, viewport.width - VIEWPORT_MARGIN * 2);
    const width = Math.min(Math.max(anchor.width, menuMinWidth), maxAvailableWidth);

    const spaceBelow = viewport.height - (anchor.top + anchor.height + POPOVER_GAP) - VIEWPORT_MARGIN;
    const spaceAbove = anchor.top - POPOVER_GAP - VIEWPORT_MARGIN;

    const side: 'below' | 'above' = (spaceBelow >= estimatedHeight || spaceBelow >= spaceAbove)
        ? 'below'
        : 'above';

    const availableVertical = Math.max(MIN_POPOVER_HEIGHT, side === 'below' ? spaceBelow : spaceAbove);
    const maxHeight = Math.min(MAX_POPOVER_HEIGHT, availableVertical);
    const renderedHeight = Math.min(estimatedHeight, maxHeight);

    const top = side === 'below'
        ? Math.max(VIEWPORT_MARGIN, Math.min(anchor.top + anchor.height + POPOVER_GAP, viewport.height - renderedHeight - VIEWPORT_MARGIN))
        : Math.max(VIEWPORT_MARGIN, anchor.top - POPOVER_GAP - renderedHeight);

    const rawLeft = align === 'right'
        ? anchor.left + anchor.width - width
        : anchor.left;
    const left = Math.max(VIEWPORT_MARGIN, Math.min(viewport.width - width - VIEWPORT_MARGIN, rawLeft));

    return { left, top, width, maxHeight, side };
}

export function resolveSettingsSelectTriggerLabel<T extends string>(
    props: SettingsSelectProps<T>,
    isZh: boolean,
): string {
    if (props.displayLabel !== undefined) {
        return props.displayLabel;
    }

    if (props.multiple) {
        const selected = props.options.filter((option) => props.values.includes(option.value));
        if (props.formatMultiLabel) {
            return props.formatMultiLabel(selected, props.options.length);
        }
        return isZh
            ? `已开启 ${selected.length}/${props.options.length} 项`
            : `${selected.length}/${props.options.length} selected`;
    }

    const active = props.options.find((option) => option.value === props.value);
    if (active) {
        return active.triggerLabel ?? active.label;
    }
    if (props.value !== null && props.value !== undefined && String(props.value).length > 0) {
        return String(props.value);
    }
    return props.placeholder ?? (isZh ? '请选择' : 'Select');
}

export function filterSettingsSelectOptions<T extends string>(
    options: readonly SettingsSelectOption<T>[],
    query: string,
): readonly SettingsSelectOption<T>[] {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return options;
    return options.filter((option) => {
        const haystack = [option.label, option.triggerLabel, option.description, option.meta]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return haystack.includes(trimmed);
    });
}

export function findNextEnabledOptionIndex<T extends string>(
    options: readonly SettingsSelectOption<T>[],
    currentIndex: number,
    direction: 1 | -1,
): number {
    if (options.length === 0) return -1;
    for (let step = 1; step <= options.length; step++) {
        const candidate = (currentIndex + direction * step + options.length) % options.length;
        if (!options[candidate]?.disabled) {
            return candidate;
        }
    }
    return -1;
}

export function findBoundaryEnabledOptionIndex<T extends string>(
    options: readonly SettingsSelectOption<T>[],
    edge: 'first' | 'last',
): number {
    if (edge === 'first') {
        return options.findIndex((option) => !option.disabled);
    }
    for (let index = options.length - 1; index >= 0; index--) {
        if (!options[index]?.disabled) return index;
    }
    return -1;
}

const activeSelectClosers = new Map<string, () => void>();

export function registerSettingsSelectInstance(id: string, close: () => void): () => void {
    activeSelectClosers.set(id, close);
    return () => {
        activeSelectClosers.delete(id);
    };
}

export function notifySettingsSelectOpened(id: string): void {
    for (const [otherId, closeOther] of activeSelectClosers) {
        if (otherId !== id) {
            closeOther();
        }
    }
}

export function closeAllSettingsSelects(): void {
    for (const close of activeSelectClosers.values()) {
        close();
    }
}
