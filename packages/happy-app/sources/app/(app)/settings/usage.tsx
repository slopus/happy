import React from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { UsagePanel } from '@/components/usage/UsagePanel';

/**
 * Mobile Settings → Usage screen.
 * UsagePanel already owns its vertical ScrollView, so avoid nesting another vertical ScrollView (ItemList).
 */
export default function UsageSettingsScreen() {
    const router = useRouter();
    return (
        <View style={{ flex: 1 }}>
            <UsagePanel
                onNavigateManageAccounts={() => router.push('/settings/device-environment')}
            />
        </View>
    );
}
