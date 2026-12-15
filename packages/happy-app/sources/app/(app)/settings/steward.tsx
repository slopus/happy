import * as React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { StewardSettingsManager } from '@/components/steward/StewardSettingsManager';

export default React.memo(function StewardSettingsScreen() {
    const params = useLocalSearchParams<{ machineId?: string | string[] }>();
    const machineId = Array.isArray(params.machineId) ? params.machineId[0] : params.machineId;
    return <StewardSettingsManager initialMachineId={machineId} />;
});
