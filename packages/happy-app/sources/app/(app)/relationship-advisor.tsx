import * as React from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';

/** Retired route: gracefully redirects legacy links and bookmarks back to Home. */
export default React.memo(function RetiredRelationshipAdvisorScreen() {
    const router = useRouter();
    React.useEffect(() => {
        router.replace('/');
    }, [router]);
    return <View testID="relationship-advisor-retired-redirect" />;
});
