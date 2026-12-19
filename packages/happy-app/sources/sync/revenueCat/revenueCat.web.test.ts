import { describe, expect, it } from 'vitest';
import RevenueCatWeb from './revenueCat.web';
import { LogLevel, PaywallResult } from './types';

describe('revenueCat.web', () => {
    it('refuses configuration and sync so retired web billing never overwrites local entitlements', async () => {
        RevenueCatWeb.setLogLevel(LogLevel.DEBUG);
        expect(() => RevenueCatWeb.configure({ apiKey: 'test_key', appUserID: 'user_123' }))
            .toThrow('Web purchases are disabled');

        await expect(RevenueCatWeb.syncPurchases()).rejects.toThrow('Web purchases are disabled');
        await expect(RevenueCatWeb.getCustomerInfo()).rejects.toThrow('Web purchases are disabled');
        await expect(RevenueCatWeb.getOfferings()).resolves.toEqual({ current: null, all: {} });
        await expect(RevenueCatWeb.getProducts(['pro'])).resolves.toEqual([]);
        await expect(RevenueCatWeb.presentPaywall()).resolves.toBe(PaywallResult.NOT_PRESENTED);
        await expect(
            RevenueCatWeb.presentPaywallIfNeeded({ requiredEntitlementIdentifier: 'pro' }),
        ).resolves.toBe(PaywallResult.NOT_PRESENTED);

        await expect(
            RevenueCatWeb.purchaseStoreProduct({
                identifier: 'pro',
                priceString: '$0',
                price: 0,
                currencyCode: 'USD',
                title: 'Pro',
                description: '',
            }),
        ).rejects.toThrow('Web purchases are disabled');
    });
});
