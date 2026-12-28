/**
 * Retired plugin IDs hidden across Paws Web and mobile clients.
 * Keeping the filter client-side guarantees that older servers returning
 * retired manifests never resurface them in the marketplace, rail, or sidebar.
 */
export const RETIRED_PLUGIN_IDS: ReadonlySet<string> = new Set([
    'relationship-advisor',
]);

export function isRetiredPluginId(pluginId: string): boolean {
    return RETIRED_PLUGIN_IDS.has(pluginId);
}
