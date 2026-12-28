import * as React from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';

/** Retired route: gracefully redirects legacy plugin settings links back to Home. */
export default React.memo(function RetiredRelationshipAdvisorSettingsScreen() {
    const router = useRouter();
    React.useEffect(() => {
        router.replace('/');
    }, [router]);
    return <View testID="relationship-advisor-settings-retired-redirect" />;
});
