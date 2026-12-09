import { Platform } from 'react-native';

// Shared spacing, sizing constants (DRY - used by both themes)
const sharedSpacing = {
    // Spacing scale (based on actual usage patterns in codebase)
    margins: {
        xs: 4,   // Tight spacing, status indicators
        sm: 8,   // Small gaps, most common gap value
        md: 12,  // Button gaps, card margins
        lg: 16,  // Most common padding value
        xl: 20,  // Large padding
        xxl: 24, // Section spacing
    },

    // Border radii (based on actual usage patterns in codebase)
    borderRadius: {
        sm: 4,   // Checkboxes (20x20 boxes use 4px corners)
        md: 8,   // Buttons, items (most common - 31 uses)
        lg: 10,  // Input fields (matches "new session panel input fields")
        xl: 12,  // Cards, containers (20 uses)
        xxl: 16, // Main containers
    },

    // Icon sizes (based on actual usage patterns)
    iconSize: {
        small: 12,  // Inline icons (checkmark, lock, status indicators)
        medium: 16, // Section headers, add buttons
        large: 20,  // Action buttons (delete, duplicate, edit) - most common
        xlarge: 24, // Main section icons (desktop, folder)
    },
} as const;

export const lightTheme = {
    dark: false,
    colors: {

        //
        // Main colors
        //

        text: '#3D2E22',
        textDestructive: Platform.select({ ios: '#FF3B30', default: '#F44336' }),
        textSecondary: Platform.select({ ios: '#9A8B7C', default: '#9A8B7C' }),
        textLink: '#3E84B0',
        activityBadge: {
            runningBackground: '#317497', runningText: '#FFFFFF',
            notificationBackground: '#986900', notificationText: '#FFFFFF',
        },
        deleteAction: '#FF6B6B', // Delete/remove button color
        warningCritical: '#FF3B30',
        warning: '#8E8E93',
        success: '#34C759',
        surface: '#ffffff',
        surfaceRipple: 'rgba(0, 0, 0, 0.08)',
        surfacePressed: '#f0f0f2',
        surfaceSelected: Platform.select({ ios: '#C6C6C8', default: '#eaeaea' }),
        surfacePressedOverlay: Platform.select({ ios: '#D1D1D6', default: 'transparent' }),
        surfaceHigh: '#F8F3EA',
        surfaceHighest: '#F0E8D9',
        imageOverlay: {
            surface: 'rgba(30, 35, 40, 0.76)',
            surfacePressed: 'rgba(30, 35, 40, 0.90)',
            surfaceSelected: 'rgba(30, 35, 40, 0.94)',
            text: '#F5F5F2',
            destructive: '#FFB4AB',
        },
        divider: Platform.select({ ios: '#EBE3D6', default: '#EBE3D6' }),
        shadow: {
            color: Platform.select({ default: '#000000', web: 'rgba(0, 0, 0, 0.1)' }),
            opacity: 0.1,
        },

        //
        // System components
        //

        groupped: {
            background: Platform.select({ ios: '#FBF7F0', default: '#FBF7F0' }),
            chevron: Platform.select({ ios: '#C9BCA9', default: '#9A8B7C' }),
            sectionTitle: Platform.select({ ios: '#9A8B7C', default: '#9A8B7C' }),
        },
        header: {
            background: '#FFFDFA',
            tint: '#3D2E22'
        },
        slider: { track: '#DED9D2' },
        switch: {
            track: {
                active: Platform.select({ ios: '#34C759', default: '#1976D2' }),
                inactive: '#dddddd',
            },
            thumb: {
                active: '#FFFFFF',
                inactive: '#767577',
            },
        },
        fab: {
            background: '#C77D3E',
            backgroundPressed: '#A9662F',
            icon: '#FFFFFF',
        },
        radio: {
            active: '#007AFF',
            inactive: '#C0C0C0',
            dot: '#007AFF',
        },
        modal: {
            border: 'rgba(0, 0, 0, 0.1)',
            backdrop: 'rgba(0, 0, 0, 0.54)',
        },
        desktopSkin: {
            frame: 'transparent', border: 'rgba(0, 0, 0, 0.12)',
            rail: 'rgba(255, 255, 255, 0.90)', sidebar: 'rgba(255, 255, 255, 0.78)',
            reducedFrame: '#FFFFFF', reducedRail: '#FFFFFF', reducedSidebar: '#FFFFFF',
            canvas: '#FBF7F0', readingSolid: '#FFFFFF', readingHidden: '#FFFFFF',
            readingCompact: '#FFFFFF', readingWide: '#FFFFFF',
        },
        button: {
            composer: {
                background: '#000000',
                tint: '#FFFFFF',
                disabled: '#D5D5D5',
            },
            primary: {
                background: '#C77D3E',
                tint: '#FFFFFF',
                disabled: '#E0CDB6',
            },
            destructive: {
                background: '#B42318',
                backgroundPressed: '#8F1D14',
                tint: '#FFFFFF',
            },
            secondary: {
                tint: '#8A6A4E',
            }
        },
        input: {
            background: '#F2EBDF',
            text: '#3D2E22',
            placeholder: '#B0A38C',
        },
        box: {
            warning: {
                background: '#FFF8F0',
                border: '#FF9500',
                text: '#FF9500',
            },
            error: {
                background: '#FFF0F0',
                border: '#FF3B30',
                text: '#FF3B30',
            }
        },

        //
        // App components
        //

        status: {
            connected: '#34C759',
            connecting: '#007AFF',
            disconnected: '#999999',
            error: '#FF3B30',
            default: '#8E8E93',
        },

        // Permission mode colors
        permission: {
            fullAccess: '#A14313',
            default: '#8E8E93',
            acceptEdits: '#007AFF',
            bypass: '#FF9500',
            plan: '#34C759',
            readOnly: '#8B8B8D',
            safeYolo: '#FF6B35',
            yolo: '#DC143C',
        },

        // Permission button colors
        permissionButton: {
            allow: {
                background: '#34C759',
                text: '#FFFFFF',
            },
            deny: {
                background: '#FF3B30',
                text: '#FFFFFF',
            },
            allowAll: {
                background: '#007AFF',
                text: '#FFFFFF',
            },
            inactive: {
                background: '#E5E5EA',
                border: '#D1D1D6',
                text: '#8E8E93',
            },
            selected: {
                background: '#F2F2F7',
                border: '#D1D1D6',
                text: '#3C3C43',
            },
        },


        // Diff view
        diff: {
            outline: '#E0E0E0',
            success: '#28A745',
            error: '#DC3545',
            // Traditional diff colors
            addedBg: '#E6FFED',
            addedBorder: '#34D058',
            addedText: '#24292E',
            removedBg: '#FFEEF0',
            removedBorder: '#D73A49',
            removedText: '#24292E',
            contextBg: '#F6F8FA',
            contextText: '#586069',
            lineNumberBg: '#F6F8FA',
            lineNumberText: '#959DA5',
            hunkHeaderBg: '#F1F8FF',
            hunkHeaderText: '#005CC5',
            leadingSpaceDot: '#E8E8E8',
            inlineAddedBg: '#ACFFA6',
            inlineAddedText: '#0A3F0A',
            inlineRemovedBg: '#FFCECB',
            inlineRemovedText: '#5A0A05',
        },

        // Message View colors
        userMessageBackground: '#f0eee6',
        userMessageText: '#000000',
        agentMessageText: '#000000',
        agentEventText: '#666666',

        // Markdown blockquote & GitHub alert callout colors
        markdown: {
            blockquoteBorder: 'rgba(61, 46, 34, 0.35)',
            alerts: {
                note: { border: 'rgba(59, 130, 246, 0.72)', title: '#1D4ED8' },
                tip: { border: 'rgba(16, 185, 129, 0.72)', title: '#065F46' },
                important: { border: 'rgba(168, 85, 247, 0.72)', title: '#7E22CE' },
                warning: { border: 'rgba(245, 158, 11, 0.72)', title: '#92400E' },
                caution: { border: 'rgba(239, 68, 68, 0.72)', title: '#B91C1C' },
            },
        },

        // Code/Syntax colors
        syntaxKeyword: '#1d4ed8',
        syntaxString: '#059669',
        syntaxComment: '#6b7280',
        syntaxNumber: '#0891b2',
        syntaxFunction: '#9333ea',
        syntaxBracket1: '#ff6b6b',
        syntaxBracket2: '#4ecdc4',
        syntaxBracket3: '#45b7d1',
        syntaxBracket4: '#f7b731',
        syntaxBracket5: '#5f27cd',
        syntaxDefault: '#374151',

        // Git status colors
        gitBranchText: '#6b7280',
        gitFileCountText: '#6b7280',
        gitAddedText: '#22c55e',
        gitRemovedText: '#ef4444',

        // Terminal/Command colors
        terminal: {
            background: '#1E1E1E',
            prompt: '#34C759',
            command: '#E0E0E0',
            stdout: '#E0E0E0',
            stderr: '#FFB86C',
            error: '#FF5555',
            emptyOutput: '#6272A4',
        },

        // Home particles (主题包会覆盖；primary = 主色, accent = 点缀色)
        particle: {
            primary: '#C77D3E',
            accent: '#5E97C0',
        },

        // 装饰性强调色（图标/可点元素的 tint）——随主题包变化，取主色
        accent: '#C77D3E',

    },

    ...sharedSpacing,
};

export const darkTheme = {
    dark: true,
    colors: {

        //
        // Main colors
        //

        text: '#F0E6DA',
        textDestructive: Platform.select({ ios: '#FF453A', default: '#F48FB1' }),
        textSecondary: Platform.select({ ios: '#A89684', default: '#A89684' }),
        textLink: '#7FB6D9',
        activityBadge: {
            runningBackground: '#317497', runningText: '#FFFFFF',
            notificationBackground: '#986900', notificationText: '#FFFFFF',
        },
        deleteAction: '#FF6B6B', // Delete/remove button color (same in both themes)
        warningCritical: '#FF453A',
        warning: '#8E8E93',
        success: '#32D74B',
        surface: Platform.select({ ios: '#241C17', default: '#241C17' }),
        surfaceRipple: 'rgba(240, 230, 218, 0.08)',
        surfacePressed: '#2F251D',
        surfaceSelected: '#2F251D',
        surfacePressedOverlay: Platform.select({ ios: '#2F251D', default: 'transparent' }),
        // Warm dark surfaces (栗壳) — elevated items lighter than the base bg
        surfaceHigh: Platform.select({ ios: '#2B221B', default: '#1F1813' }),
        surfaceHighest: Platform.select({ ios: '#352A20', default: '#2B221B' }),
        imageOverlay: {
            surface: 'rgba(30, 35, 40, 0.76)',
            surfacePressed: 'rgba(30, 35, 40, 0.90)',
            surfaceSelected: 'rgba(30, 35, 40, 0.94)',
            text: '#F5F5F2',
            destructive: '#FFB4AB',
        },
        divider: Platform.select({ ios: '#352A20', default: '#2B221B' }),
        shadow: {
            color: Platform.select({ default: '#000000', web: 'rgba(0, 0, 0, 0.1)' }),
            opacity: 0.1,
        },

        //
        // System components
        //

        header: {
            background: Platform.select({ ios: '#1A1512', default: '#1A1512' }),
            tint: '#F0E6DA'
        },
        slider: { track: '#62564B' },
        switch: {
            track: {
                active: Platform.select({ ios: '#34C759', default: '#1976D2' }),
                inactive: '#3a393f',
            },
            thumb: {
                active: '#FFFFFF',
                inactive: '#767577',
            },
        },
        groupped: {
            background: Platform.select({ ios: '#1A1512', default: '#1A1512' }),
            chevron: Platform.select({ ios: '#6B5B49', default: '#A89684' }),
            sectionTitle: Platform.select({ ios: '#A89684', default: '#A89684' }),
        },
        fab: {
            background: '#E0975A',
            backgroundPressed: '#C77D3E',
            icon: '#1A1512',
        },
        radio: {
            active: '#0A84FF',
            inactive: '#48484A',
            dot: '#0A84FF',
        },
        modal: {
            border: 'rgba(255, 255, 255, 0.1)',
            backdrop: 'rgba(0, 0, 0, 0.62)',
        },
        desktopSkin: {
            frame: 'transparent', border: 'rgba(255, 255, 255, 0.12)',
            rail: 'rgba(16, 20, 25, 0.90)', sidebar: 'rgba(24, 29, 36, 0.78)',
            reducedFrame: '#171C23', reducedRail: '#101419', reducedSidebar: '#181D24',
            canvas: '#13171D', readingSolid: '#151A21', readingHidden: 'rgba(21,26,33,0.92)',
            readingCompact: 'rgba(21,26,33,0.70)', readingWide: 'rgba(21,26,33,0.51)',
        },
        button: {
            composer: {
                background: '#FFFFFF',
                tint: '#000000',
                disabled: '#484848',
            },
            primary: {
                background: '#E0975A',
                tint: '#1A1512',
                disabled: '#5A4636',
            },
            destructive: {
                background: '#FF8A80',
                backgroundPressed: '#E05A52',
                tint: '#1A1512',
            },
            secondary: {
                tint: '#A89684',
            }
        },
        input: {
            background: Platform.select({ ios: '#241C17', default: '#2B221B' }),
            text: '#F0E6DA',
            placeholder: '#A89684',
        },
        box: {
            warning: {
                background: 'rgba(255, 159, 10, 0.15)',
                border: '#FF9F0A',
                text: '#FFAB00',
            },
            error: {
                background: 'rgba(255, 69, 58, 0.15)',
                border: '#FF453A',
                text: '#FF6B6B',
            }
        },

        //
        // App components
        //

        status: { // App Connection Status
            connected: '#34C759',
            connecting: '#FFFFFF',
            disconnected: '#8E8E93',
            error: '#FF453A',
            default: '#8E8E93',
        },

        // Permission mode colors
        permission: {
            fullAccess: '#EDA56F',
            default: '#8E8E93',
            acceptEdits: '#0A84FF',
            bypass: '#FF9F0A',
            plan: '#32D74B',
            readOnly: '#98989D',
            safeYolo: '#FF7A4C',
            yolo: '#FF453A',
        },

        // Permission button colors
        permissionButton: {
            allow: {
                background: '#32D74B',
                text: '#FFFFFF',
            },
            deny: {
                background: '#FF453A',
                text: '#FFFFFF',
            },
            allowAll: {
                background: '#0A84FF',
                text: '#FFFFFF',
            },
            inactive: {
                background: '#2C2C2E',
                border: '#38383A',
                text: '#8E8E93',
            },
            selected: {
                background: '#1C1C1E',
                border: '#38383A',
                text: '#FFFFFF',
            },
        },


        // Diff view
        diff: {
            outline: '#30363D',
            success: '#3FB950',
            error: '#F85149',
            // Traditional diff colors for dark mode
            addedBg: '#0D2E1F',
            addedBorder: '#3FB950',
            addedText: '#C9D1D9',
            removedBg: '#3F1B23',
            removedBorder: '#F85149',
            removedText: '#C9D1D9',
            contextBg: '#161B22',
            contextText: '#8B949E',
            lineNumberBg: '#161B22',
            lineNumberText: '#6E7681',
            hunkHeaderBg: '#161B22',
            hunkHeaderText: '#58A6FF',
            leadingSpaceDot: '#2A2A2A',
            inlineAddedBg: '#2A5A2A',
            inlineAddedText: '#7AFF7A',
            inlineRemovedBg: '#5A2A2A',
            inlineRemovedText: '#FF7A7A',
        },

        // Message View colors
        userMessageBackground: '#2F251D',
        userMessageText: '#F0E6DA',
        agentMessageText: '#FFFFFF',
        agentEventText: '#8E8E93',

        // Markdown blockquote & GitHub alert callout colors
        markdown: {
            blockquoteBorder: 'rgba(240, 230, 218, 0.35)',
            alerts: {
                note: { border: 'rgba(96, 165, 250, 0.72)', title: '#60A5FA' },
                tip: { border: 'rgba(52, 211, 153, 0.72)', title: '#34D399' },
                important: { border: 'rgba(192, 132, 252, 0.72)', title: '#C084FC' },
                warning: { border: 'rgba(251, 191, 36, 0.72)', title: '#FBBF24' },
                caution: { border: 'rgba(248, 113, 113, 0.72)', title: '#FCA5A5' },
            },
        },

        // Code/Syntax colors (brighter for dark mode)
        syntaxKeyword: '#569CD6',
        syntaxString: '#CE9178',
        syntaxComment: '#6A9955',
        syntaxNumber: '#B5CEA8',
        syntaxFunction: '#DCDCAA',
        syntaxBracket1: '#FFD700',
        syntaxBracket2: '#DA70D6',
        syntaxBracket3: '#179FFF',
        syntaxBracket4: '#FF8C00',
        syntaxBracket5: '#00FF00',
        syntaxDefault: '#D4D4D4',

        // Git status colors
        gitBranchText: '#8E8E93',
        gitFileCountText: '#8E8E93',
        gitAddedText: '#34C759',
        gitRemovedText: '#FF453A',

        // Terminal/Command colors
        terminal: {
            background: '#1E1E1E',
            prompt: '#32D74B',
            command: '#E0E0E0',
            stdout: '#E0E0E0',
            stderr: '#FFB86C',
            error: '#FF6B6B',
            emptyOutput: '#7B7B93',
        },

        // Home particles (主题包会覆盖；primary = 主色, accent = 点缀色)
        particle: {
            primary: '#E0975A',
            accent: '#7FB6D9',
        },

        // 装饰性强调色（图标/可点元素的 tint）——随主题包变化，取主色
        accent: '#E0975A',

    },

    ...sharedSpacing,
} satisfies typeof lightTheme;

export type Theme = typeof lightTheme;
