import type { NavigationAction, ParamListBase, Router, StackNavigationState } from '@react-navigation/native';
type State = StackNavigationState<ParamListBase>;
/** Compact in the owning app stack in one action. Parent drawers still receive
 * normal NAVIGATE focus propagation; detail and modal actions stay untouched. */
export function compactSessionNavigation<Action extends NavigationAction>(
    router: Router<State, Action>, state: State, action: Action,
    config: Parameters<Router<State, Action>['getStateForAction']>[2],
): State | null {
    const payload = 'payload' in action ? action.payload : undefined;
    const params = payload && 'params' in payload ? payload.params as Record<string, unknown> | undefined : undefined;
    const target = payload && 'name' in payload ? payload.name : undefined;
    const entersChat = action.type === 'NAVIGATE' && (target === 'session/[id]'
        || (target === 'projects' && params?.view === 'chat' && typeof params?.conversation === 'string'));
    const resolve = (input: State) => {
        const next = router.getStateForAction(input, action, config);
        return next && (next.stale === false ? next : router.getRehydratedState(next, config));
    };
    if (!entersChat || (action.target && action.target !== state.key)) return resolve(state);
    const current = state.routes[state.index];
    if (current.name === target && current.params && target === 'session/[id]'
        && (current.params as { id?: unknown }).id === params?.id) return resolve(state);
    // Use a real route from this navigator, never reset a guessed root state.
    const home = state.routes.find(route => route.name === 'index');
    if (!home) return resolve(state);
    return resolve({ ...state, routes: [home], index: 0 });
}
