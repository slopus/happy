import {
    RevenueCatInterface,
    CustomerInfo,
    Product,
    Offerings,
    PurchaseResult,
    RevenueCatConfig,
    LogLevel,
    PaywallResult,
    PaywallOptions,
} from './types';

const WEB_PURCHASES_DISABLED_ERROR = 'Web purchases are disabled';

// Web billing / Stripe checkout is retired in Paws Web.
// Keep the platform interface without importing @revenuecat/purchases-js, and
// refuse configuration/sync so stale Stripe env vars never overwrite cached local entitlements.
class RevenueCatWeb implements RevenueCatInterface {
    configure(_config: RevenueCatConfig): void {
        throw new Error(WEB_PURCHASES_DISABLED_ERROR);
    }

    async getCustomerInfo(): Promise<CustomerInfo> {
        throw new Error(WEB_PURCHASES_DISABLED_ERROR);
    }

    async getOfferings(): Promise<Offerings> {
        return {
            current: null,
            all: {},
        };
    }

    async getProducts(_productIds: string[]): Promise<Product[]> {
        return [];
    }

    async purchaseStoreProduct(_product: Product): Promise<PurchaseResult> {
        throw new Error(WEB_PURCHASES_DISABLED_ERROR);
    }

    async syncPurchases(): Promise<void> {
        throw new Error(WEB_PURCHASES_DISABLED_ERROR);
    }

    setLogLevel(_level: LogLevel): void {
        // No-op on Web.
    }

    async presentPaywall(_options?: PaywallOptions): Promise<PaywallResult> {
        return PaywallResult.NOT_PRESENTED;
    }

    async presentPaywallIfNeeded(
        _options?: PaywallOptions & { requiredEntitlementIdentifier: string },
    ): Promise<PaywallResult> {
        return PaywallResult.NOT_PRESENTED;
    }
}

export default new RevenueCatWeb();
