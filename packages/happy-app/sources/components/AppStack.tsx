import * as React from 'react';
import type { NativeStackNavigationOptions, NativeStackNavigationEventMap, NativeStackNavigatorProps } from '@react-navigation/native-stack';
import { createNativeStackNavigator } from 'expo-router/build/fork/native-stack/createNativeStackNavigator';
import type { ParamListBase, StackNavigationState } from '@react-navigation/native';
import { withLayoutContext } from 'expo-router';
import { stackRouterOverride } from 'expo-router/build/layouts/StackClient';
import { compactSessionNavigation } from '@/navigation/nativeSessionRouter';

const Navigator = createNativeStackNavigator().Navigator;
const NativeStack = withLayoutContext<NativeStackNavigationOptions, typeof Navigator, StackNavigationState<ParamListBase>, NativeStackNavigationEventMap>(Navigator);
const override: NonNullable<NativeStackNavigatorProps['UNSTABLE_router']> = router => {
    const expoRouter = { ...router, ...stackRouterOverride(router) };
    return { getStateForAction: (state, action, config) => compactSessionNavigation(expoRouter, state, action, config) };
};
function AppStack(props: React.ComponentProps<typeof NativeStack>) {
    return <NativeStack {...props} UNSTABLE_router={override} />;
}
export const Stack = Object.assign(AppStack, { Screen: NativeStack.Screen, Protected: NativeStack.Protected });
