// In a disposable unpacked web copy only, rename io.mjs to io-base.mjs and
// place this module beside it as io.mjs. Never include this wrapper in the ZIP.
import {createIO as createBase} from './io-base.mjs';

export function createIO(options, logical = 'https://studio.happybases.com') {
    if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]*$/.test(location.origin) ||
        !/^https:\/\/(?:(?:studio|orbit|harbor|scale(?:0[1-9]|[1-4][0-9]|50))\.)?happybases\.com$/.test(logical)) throw Error('Expected isolated QA origin');
    const base = createBase(options);
    const decoder = new TextDecoder('utf-8', {fatal: true});
    const origin = new TextEncoder().encode(logical);
    function route(p, n) {
        if (n <= 0 || n > 16384) return null;
        const value = decoder.decode(new Uint8Array(options.memory().buffer, p >>> 0, n));
        const skip = value.startsWith(logical + '/') ? origin.length : 0;
        const path = value.slice(skip);
        if (!path.startsWith('/') || path.startsWith('//') || /[\x00-\x20\\]/.test(path)) return null;
        return [p + skip, n - skip];
    }
    return {
        ...base,
        hb_origin(p, n) {
            if (n >= origin.length) new Uint8Array(options.memory().buffer, p >>> 0, origin.length).set(origin);
            return origin.length;
        },
        hb_open() { return 0; },
        hb_avatar_prepare(p, n, tp, tn) {
            const mapped = route(p, n);
            return mapped && !tn ? base.hb_avatar_prepare(...mapped, tp, tn) : 0;
        },
        hb_navigate(p, n) {
            const mapped = route(p, n);
            return mapped ? base.hb_navigate(...mapped) : 0;
        },
        hb_request(mode, mp, mn, p, n, tp, tn, bp, bn) {
            const mapped = route(p, n);
            return mapped && !tn ? base.hb_request(mode, mp, mn, ...mapped, tp, tn, bp, bn) : 0;
        },
    };
}
