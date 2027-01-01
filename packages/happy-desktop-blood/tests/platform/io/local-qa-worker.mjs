// Place alongside local-worker.mjs in a disposable loopback build only.
import {startLocalWorker} from './local-worker.mjs';
if (!/^http:\/\/(?:127\.0\.0\.1|localhost):[1-9][0-9]*$/.test(location.origin)) throw Error('Expected loopback');
const failure = Number(new URL(location.href).searchParams.get('fail'));
let attempts = 0;
const count = {reads:0, writes:0, bytesRead:0, bytesChanged:0};
startLocalWorker({
    midpoint() {
        if (++attempts === failure) throw new DOMException('Synthetic quota failure', 'QuotaExceededError');
    },
    observe(delta, storedBytes) {
        for (const key of Object.keys(count)) count[key] += delta[key];
        postMessage({metrics:{...count, storedBytes}});
    },
});
