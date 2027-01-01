import assert from 'node:assert/strict';

// Shared with driver.blood. The low four digits are revision, server and phase.
export const phase = {boot: 0, signedOut: 1, authorizing: 2, connecting: 3, noServer: 4, failed: 5, ready: 6};
export const action = {inspect: 0, logout: 1, rejected: 2, removed: 3, switch: 4, cancel: 5, retry: 6, login: 7, stale: 8, reconcile: 9, staleFrame: 18};
export const studio = 116, orbit = 126, harbor = 136;

export async function bounded(promise, label) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), 6000);
        })]);
    } finally { clearTimeout(timer); }
}

export function counter(cloud) {
    let before = {};
    return (label, expected) => {
        const totals = cloud.stats();
        const observed = {};
        for (const [name, record] of Object.entries(totals)) {
            // Revocation is best effort and can finish on either side of a checkpoint.
            if (name === 'revoke') continue;
            const calls = record.calls - (before[name]?.calls ?? 0);
            if (calls) observed[name] = calls;
        }
        assert.deepEqual(observed, expected, label);
        before = totals;
        console.log('PASS', label, observed);
    };
}
