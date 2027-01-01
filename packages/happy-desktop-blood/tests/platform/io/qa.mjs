// In a disposable unpacked web copy only, rename io.mjs to io-base.mjs and
// place this module beside it as io.mjs. Never include this wrapper in the ZIP.
import {createIO as createBase, pickerDestination} from './io-base.mjs';

export function createIO(options, logical = 'https://studio.happybases.com', destinations = {}) {
    if (!/^http:\/\/(?:127\.0\.0\.1|localhost):[1-9][0-9]*$/.test(location.origin) ||
        !/^https:\/\/(?:(?:studio|orbit|harbor|scale(?:0[1-9]|[1-4][0-9]|50))\.)?happybases\.com$/.test(logical)) throw Error('Expected isolated QA origin');
    if (globalThis.HB_QA_HOLD_ADOPTION === true) {
        let deliver, armed = true;
        globalThis.hbQAAdoption = Object.freeze({
            held:() => !!deliver,
            release() {
                const send = deliver;
                deliver = undefined;
                send?.();
            },
        });
        const factory = options.storageWorker;
        options = {...options, storageWorker() {
            const worker = factory ? factory() : new Worker(new URL('./local-worker.mjs', import.meta.url), {type:'module'});
            worker.addEventListener('message', event => {
                if (!armed || !event.data?.adoption) return;
                event.stopImmediatePropagation();
                armed = false;
                deliver = () => worker.onmessage?.(event);
            });
            return worker;
        }};
    }
    const base = createBase(options, logical);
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
        hb_avatar_prepare_scoped(p, n, tp, tn, ...rest) {
            const mapped = route(p, n);
            return mapped && !tn ? base.hb_avatar_prepare_scoped(...mapped, tp, tn, ...rest) : 0;
        },
        hb_navigate(p, n) {
            try {
                if (n < 1 || n > 16384) return 0;
                const value = decoder.decode(new Uint8Array(options.memory().buffer, p >>> 0, n));
                const target = logical !== 'https://happybases.com' && value === 'https://happybases.com/'
                    ? {slug:'picker', hash:''} : pickerDestination(logical, value);
                if (target) {
                    const origin = Object.hasOwn(destinations, target.slug) && destinations[target.slug];
                    if (!/^http:\/\/(?:localhost|127\.0\.0\.1):[1-9][0-9]{0,4}$/.test(origin) || new URL(origin).hostname === location.hostname) return 0;
                    base.hb_bind_signal(0, 0);
                    location.assign(origin + '/' + target.hash);
                    return 1;
                }
            } catch { return 0; }
            const mapped = route(p, n);
            return mapped ? base.hb_navigate(...mapped) : 0;
        },
        hb_profile_patch(p, n, tp, tn, ...rest) {
            const mapped = route(p, n);
            return mapped && !tn ? base.hb_profile_patch(...mapped, tp, tn, ...rest) : 0;
        },
        hb_request(mode, mp, mn, p, n, tp, tn, bp, bn) {
            const mapped = route(p, n);
            return mapped && !tn ? base.hb_request(mode, mp, mn, ...mapped, tp, tn, bp, bn) : 0;
        },
    };
}
