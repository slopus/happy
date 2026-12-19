import { useCallback, useEffect, useState } from 'react';
import { MMKV } from '@/persistence/deviceStorage';
import {
    getLastViewedTitle,
    setLastViewedTitle,
    loadChangelogData,
} from '@/changelog';

const mmkv = new MMKV();

export function useChangelog() {
    const [latestTitle, setLatestTitle] = useState('');
    const [loading, setLoading] = useState(true);
    const [hasUnread, setHasUnread] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void loadChangelogData().then((data) => {
            if (cancelled) return;
            const title = data.latestTitle;
            setLatestTitle(title);
            setLoading(false);

            if (!title) return;

            const lastViewed = getLastViewedTitle();

            if (!lastViewed) {
                const hadOldKey = mmkv.contains('changelog-last-viewed-version');
                if (!hadOldKey) {
                    setLastViewedTitle(title);
                    setHasUnread(false);
                    return;
                }
                setHasUnread(true);
                return;
            }

            setHasUnread(title !== lastViewed);
        });
        return () => {
            cancelled = true;
        };
    }, []);

    const markAsRead = useCallback(() => {
        if (latestTitle) {
            setLastViewedTitle(latestTitle);
            setHasUnread(false);
        }
    }, [latestTitle]);

    return {
        hasUnread,
        latestTitle,
        loading,
        markAsRead,
    };
}
