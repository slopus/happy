import { isRetiredSession } from '@/sync/retiredSessions';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { Modal, useModal } from '@/modal';
import { CommandPalette } from './CommandPalette';
import { Command } from './types';
import { useGlobalKeyboard } from '@/hooks/useGlobalKeyboard';
import { useAuth } from '@/auth/AuthContext';
import { storage } from '@/sync/storage';
import { useShallow } from 'zustand/react/shallow';
import { useNavigateToSession } from '@/hooks/useNavigateToSession';
import { useDesktopSettingsModal } from '@/components/DesktopSettingsModal';
import { getLanguageNativeName, SUPPORTED_LANGUAGES, t } from '@/text';
import { formatLastSeen } from '@/utils/sessionUtils';
import { isScratchSessionPath } from '@/utils/scratchWorkspace';
import type { Message } from '@/sync/typesMessage';
import { projectConversationSessions, resolveConversationSessionId, type ConversationSessionProjection } from '@/sync/conversationSession';

interface CommandPaletteLauncher {
    isAvailable: boolean;
    open: () => void;
}

const CommandPaletteLauncherContext = createContext<CommandPaletteLauncher | null>(null);

export function useCommandPaletteLauncher(): CommandPaletteLauncher | null {
    return useContext(CommandPaletteLauncherContext);
}

function normalizePath(path: string): string {
    return path.replace(/[\\/]+$/, '');
}

function projectNameFromPath(path: string): string {
    const normalized = normalizePath(path);
    return normalized.split(/[\\/]/).filter(Boolean).at(-1) ?? normalized;
}

function displayAgentFlavor(flavor: string | null | undefined): string | null {
    if (!flavor) return null;
    return flavor.charAt(0).toLocaleUpperCase() + flavor.slice(1);
}

export function firstUserMessageSummary(messages: Message[] | undefined): string | null {
    let firstUserMessage: Extract<Message, { kind: 'user-text' }> | null = null;
    for (const message of messages ?? []) {
        if (message.kind !== 'user-text') continue;
        if (!firstUserMessage || message.createdAt < firstUserMessage.createdAt) {
            firstUserMessage = message;
        }
    }
    if (!firstUserMessage) return null;

    const text = (firstUserMessage.displayText ?? firstUserMessage.text).replace(/\s+/g, ' ').trim();
    if (!text) return null;
    return text.length <= 180 ? text : `${text.slice(0, 177).trimEnd()}...`;
}

const unavailableLauncher: CommandPaletteLauncher = { isAvailable: false, open: () => {} };

export function CommandPaletteProvider({ children }: { children: React.ReactNode }) {
    // Only web registers the shortcut. Native search has its own route and
    // should not keep a second index of every session and message alive.
    if (Platform.OS !== 'web') {
        return <CommandPaletteLauncherContext.Provider value={unavailableLauncher}>
            {children}
        </CommandPaletteLauncherContext.Provider>;
    }
    return <WebCommandPaletteProvider>{children}</WebCommandPaletteProvider>;
}

function WebCommandPaletteProvider({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const { isDesktop, openRoute, openSettings } = useDesktopSettingsModal();
    const { logout } = useAuth();
    const { state: modalState, showModal } = useModal();
    const paletteOpeningRef = useRef(false);
    const sessions = storage(useShallow((state) => state.sessions));
    const firstUserMessageSummaries = storage(useShallow((state) => {
        const summaries: Record<string, string> = {};
        for (const [sessionId, data] of Object.entries(state.sessionMessages)) {
            const summary = firstUserMessageSummary(data.messages);
            if (summary) summaries[sessionId] = summary;
        }
        return summaries;
    }));
    const machines = storage(useShallow((state) => state.machines));
    const themePreference = storage(useShallow((state) => state.localSettings.themePreference));
    const preferredLanguage = storage(useShallow((state) => state.settings.preferredLanguage));
    const currentViewingSessionId = storage(useShallow((state) => state.currentViewingSessionId));
    const navigateToSession = useNavigateToSession();
    const paletteIsOpen = modalState.modals.some((modal) => (
        modal.type === 'custom' && modal.component === CommandPalette
    ));

    useEffect(() => {
        paletteOpeningRef.current = paletteIsOpen;
    }, [paletteIsOpen]);

    const confirmLogout = useCallback(async () => {
        const confirmed = await Modal.confirm(
            t('common.logout'),
            t('settingsAccount.logoutConfirm'),
            { confirmText: t('common.logout'), destructive: true },
        );
        if (confirmed) {
            await logout();
        }
    }, [logout]);

    // Define available commands
    const commands = useMemo((): Command[] => {
        const cmds: Command[] = [
            // Navigation commands
            {
                id: 'new-session',
                title: t('newSession.title'),
                subtitle: t('commandPalette.newSessionSubtitle'),
                icon: 'add-circle-outline',
                category: t('sessionHistory.title'),
                shortcut: '⌘N',
                action: () => {
                    router.navigate('/new');
                }
            },
            {
                id: 'sessions',
                title: t('sessionHistory.viewAll'),
                subtitle: t('commandPalette.allSessionsSubtitle'),
                icon: 'chatbubbles-outline',
                category: t('sessionHistory.title'),
                action: () => {
                    openRoute('/session/search');
                }
            },
            {
                id: 'settings',
                title: t('settings.title'),
                subtitle: t('commandPalette.settingsSubtitle'),
                icon: 'settings-outline',
                category: t('commandPalette.navigation'),
                shortcut: '⌘,',
                action: openSettings,
            },
            {
                id: 'account',
                title: t('settings.account'),
                subtitle: t('settings.accountSubtitle'),
                icon: 'person-circle-outline',
                category: t('commandPalette.navigation'),
                action: () => {
                    openRoute('/settings/account');
                }
            },
            ...(!isDesktop ? [{
                id: 'connect',
                title: t('settingsAccount.linkNewDevice'),
                subtitle: t('settingsAccount.linkNewDeviceSubtitle'),
                icon: 'link-outline' as const,
                category: t('commandPalette.navigation'),
                action: () => {
                    router.push('/terminal/connect');
                }
            }] : []),
            {
                id: 'device-environment',
                title: t('deviceEnvironment.title'),
                subtitle: t('deviceEnvironment.subtitle'),
                keywords: [t('settings.machines')],
                icon: 'desktop-outline',
                category: t('commandPalette.navigation'),
                showWhenEmpty: false,
                action: () => openRoute('/settings/device-environment'),
            },
            {
                id: 'theme-settings',
                title: t('settings.theme'),
                subtitle: themePreference === 'light'
                    ? t('settingsAppearance.themeOptions.light')
                    : themePreference === 'dark'
                        ? t('settingsAppearance.themeOptions.dark')
                        : t('settingsAppearance.themeOptions.adaptive'),
                keywords: [
                    t('settings.appearance'),
                    t('settings.appearanceSubtitle'),
                    t('settingsAppearance.themeOptions.adaptive'),
                    t('settingsAppearance.themeOptions.light'),
                    t('settingsAppearance.themeOptions.dark'),
                ],
                icon: 'contrast-outline',
                category: t('commandPalette.navigation'),
                showWhenEmpty: false,
                action: () => openRoute('/settings/appearance'),
            },
            {
                id: 'language-settings',
                title: t('settings.language'),
                subtitle: preferredLanguage && preferredLanguage in SUPPORTED_LANGUAGES
                    ? getLanguageNativeName(preferredLanguage as keyof typeof SUPPORTED_LANGUAGES)
                    : t('settingsLanguage.automatic'),
                keywords: Object.values(SUPPORTED_LANGUAGES).flatMap((language) => [
                    language.nativeName,
                    language.englishName,
                ]),
                icon: 'language-outline',
                category: t('commandPalette.navigation'),
                showWhenEmpty: false,
                action: () => openRoute('/settings/language'),
            },
        ];

        const recentSessions = projectConversationSessions(sessions).filter(session => !isRetiredSession(session)).sort((a, b) => b.updatedAt - a.updatedAt);
        const currentExecutionId = currentViewingSessionId ? resolveConversationSessionId(sessions, currentViewingSessionId) : null;
        const currentSession = currentExecutionId ? sessions[currentExecutionId] : undefined;
        const projectSession: ConversationSessionProjection | undefined = currentSession?.metadata?.path
            ? currentSession
            : recentSessions.find((session) => Boolean(session.metadata?.path) && resolveConversationSessionId(sessions, session.id) !== null);

        // Reuse the existing session file browser. The focused variant lands directly in its search input.
        if (projectSession) {
            const filesRoute = `/session/${projectSession.executionSessionId ?? projectSession.id}/files`;
            const projectMachine = projectSession.metadata?.machineId ? machines[projectSession.metadata.machineId] : undefined;
            const projectIsScratch = isScratchSessionPath(projectSession.metadata?.path, {
                happyHomeDir: projectSession.metadata?.happyHomeDir ?? projectMachine?.metadata?.happyHomeDir,
                homeDir: projectSession.metadata?.homeDir ?? projectMachine?.metadata?.homeDir,
            });
            const projectPath = (projectIsScratch ? t('directoryPicker.noProject') : projectSession.metadata?.path) ?? t('common.files');
            cmds.push(
                {
                    id: 'open-project-folder',
                    title: t('rightPanelCapabilityHub.blocks.folderBrowser'),
                    subtitle: projectPath,
                    icon: 'folder-open-outline',
                    category: t('commandPalette.navigation'),
                    action: () => openRoute(filesRoute),
                },
                {
                    id: 'search-project-files',
                    title: t('tools.names.searchFiles'),
                    subtitle: projectPath,
                    icon: 'search-outline',
                    category: t('commandPalette.navigation'),
                    action: () => openRoute(filesRoute, { focus: 'search' }),
                },
            );
        }

        // Add session-specific commands. metadata.summary is the generated session title;
        // the first loaded user message remains a separate searchable/displayed summary.
        recentSessions.forEach((session, index) => {
            const path = session.metadata?.path ?? '';
            const machineId = session.metadata?.machineId;
            const machine = machineId ? machines[machineId] : undefined;
            const isScratch = isScratchSessionPath(path, {
                happyHomeDir: session.metadata?.happyHomeDir ?? machine?.metadata?.happyHomeDir,
                homeDir: session.metadata?.homeDir ?? machine?.metadata?.homeDir,
            });
            const projectName = isScratch
                ? t('directoryPicker.noProject')
                : path
                    ? projectNameFromPath(path)
                    : null;
            const machineName = machine?.metadata?.displayName
                || machine?.metadata?.host
                || session.metadata?.host
                || machineId
                || null;
            const flavorName = displayAgentFlavor(session.metadata?.flavor);
            const agentName = flavorName;
            const sessionName = session.metadata?.summary?.text
                || session.metadata?.name
                || `${t('machine.untitledSession')} ${session.id.slice(0, 6)}`;
            const firstMessageSummary = firstUserMessageSummaries[session.id] ?? null;
            cmds.push({
                id: `session-${session.id}`,
                title: sessionName,
                subtitle: (isScratch ? t('directoryPicker.noProject') : path) || t('commandPalette.switchToSession'),
                metadata: [
                    ...(firstMessageSummary ? [{ icon: 'chatbubble-outline', text: firstMessageSummary }] : []),
                    ...(projectName ? [{ icon: 'folder-outline', text: projectName }] : []),
                    ...(machineName ? [{ icon: 'desktop-outline', text: machineName }] : []),
                    ...(agentName ? [{ icon: 'sparkles-outline', text: agentName }] : []),
                    { icon: 'time-outline', text: formatLastSeen(session.updatedAt) },
                ],
                keywords: [
                    isScratch ? null : path,
                    firstMessageSummary,
                    projectName,
                    machineName,
                    session.metadata?.flavor,
                ].filter((value): value is string => Boolean(value)),
                icon: 'time-outline',
                category: t('commandPalette.recentSessions'),
                showWhenEmpty: index < 5,
                action: () => {
                    navigateToSession(session.id);
                }
            });
        });

        // System commands
        cmds.push({
            id: 'sign-out',
            title: t('settingsAccount.logout'),
            subtitle: t('settingsAccount.logoutSubtitle'),
            icon: 'log-out-outline',
            category: t('commandPalette.system'),
            action: confirmLogout,
        });

        // Dev commands (if in development)
        if (__DEV__) {
            cmds.push({
                id: 'dev-menu',
                title: t('settings.developerTools'),
                subtitle: t('commandPalette.developerSubtitle'),
                icon: 'code-slash-outline',
                category: t('settings.developer'),
                action: () => {
                    router.push('/dev');
                }
            });
        }

        return cmds;
    }, [router, sessions, firstUserMessageSummaries, machines, themePreference, preferredLanguage, currentViewingSessionId, navigateToSession, confirmLogout, isDesktop, openRoute, openSettings]);

    const showCommandPalette = useCallback(() => {
        if (Platform.OS !== 'web' || paletteOpeningRef.current) return;

        // Guard synchronously as well as from modal state so a held/repeated
        // shortcut cannot enqueue two palettes before React re-renders.
        paletteOpeningRef.current = true;
        showModal({
            type: 'custom',
            component: CommandPalette,
            props: {
                commands,
            }
        } as any);
    }, [commands, showModal]);

    useGlobalKeyboard(showCommandPalette, { onOpenSettings: openSettings });

    const launcher = useMemo((): CommandPaletteLauncher => ({
        isAvailable: Platform.OS === 'web',
        open: showCommandPalette,
    }), [showCommandPalette]);

    return (
        <CommandPaletteLauncherContext.Provider value={launcher}>
            {children}
        </CommandPaletteLauncherContext.Provider>
    );
}
