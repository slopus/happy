import { isHiddenRetiredSession as isRetiredSession } from '@/sync/retiredSessions';
import type { Router } from "expo-router"
import { useRouter } from "expo-router"
import { useCallback } from 'react';
import { Dimensions, Platform } from 'react-native';
import { projectSessionRoute } from '@/utils/projectSessionRoute';
import { userInteractionPriority } from '@/sync/userInteractionPriority';
import { storage } from '@/sync/storage';
import { trackSessionSwitched } from '@/track';
import { getConversationRootSessionId, resolveConversationSessionId } from '@/sync/conversationSession';

export function navigateToSession(
    router: Router,
    sessionId: string,
    options?: { roleConfigurationId?: string; directSessionRoute?: boolean },
) {
    const sessions = storage.getState().sessions;
    let session = sessions[sessionId];
    const executionId = resolveConversationSessionId(sessions, sessionId);
    if (session && executionId) {
        sessionId = getConversationRootSessionId(session);
        session = sessions[sessionId];
    }
    if (session) {
        trackSessionSwitched(executionId ? sessions[executionId] : session);
    }
    if (session && isRetiredSession(session)) {
        router.navigate('/bots');
        return;
    }


    // The native app stack compacts home + target atomically. NAVIGATE also
    // propagates focus to the parent drawer, so no intermediate home is painted.
    if (Platform.OS !== 'web') userInteractionPriority.afterPaint();
    const projectRoute = options?.directSessionRoute
        ? null
        : (Platform.OS !== 'web' || Dimensions.get('window').width < 1100)
            ? projectSessionRoute(sessionId, session?.metadata)
            : null;
    if (options?.roleConfigurationId && !projectRoute) router.navigate({ pathname: '/session/[id]', params: { id: sessionId, roleConfiguration: options.roleConfigurationId } });
    else router.navigate(projectRoute ?? `/session/${encodeURIComponent(sessionId)}`);
}

export function useNavigateToSession() {
    const router = useRouter();
    return useCallback((sessionId: string, options?: { roleConfigurationId?: string; directSessionRoute?: boolean }) => {
        navigateToSession(router, sessionId, options);
    }, [router]);
}
