import {readPicture, finishPicture} from './local-worker.mjs';
const limit = 1024 * 1024;

// Probe the encoded dimensions before allocating a decoder surface. The browser
// decoder still validates the full file and its decoded size is checked again.
function dimensions(data, mime) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (mime === 'image/png' && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
        view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452) return [view.getUint32(16), view.getUint32(20)];
    if (mime === 'image/jpeg' && view.getUint16(0) === 0xffd8) {
        let offset = 2;
        while (offset < data.length && data[offset++] === 0xff) {
            while (data[offset] === 0xff) offset++;
            const type = data[offset++];
            const length = view.getUint16(offset);
            if (length < 2 || type === 0xda || type === 0xd9 || offset + length > data.length) break;
            if ([0xc0, 0xc1, 0xc2].includes(type) && length >= 8) {
                return [view.getUint16(offset + 5), view.getUint16(offset + 3)];
            }
            offset += length;
        }
    }
    if (mime === 'image/webp' && view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250) {
        const magic = view.getUint32(12);
        if (magic === 0x56503858) return [1 + view.getUint16(24, true) + 65536 * data[26], 1 + view.getUint16(27, true) + 65536 * data[29]];
        if (magic === 0x5650384c && data[20] === 47) return [1 + (view.getUint16(21, true) & 16383), 1 + ((view.getUint32(21, true) >>> 14) & 16383)];
        if (magic === 0x56503820) return [view.getUint16(26, true) & 16383, view.getUint16(28, true) & 16383];
    }
    throw Error();
}

function bounded(w, h) {
    return w > 0 && h > 0 && w <= 4096 && h <= 4096 && w * h <= 4 * limit;
}

async function download(path) {
    if (typeof path !== 'string' || !/^\/v0\/(?:node|(?:tasks|bots|sidebar\/folders|messaging\/channels)\/[a-z][a-z0-9]{1,95})\/avatar\?size=64&theme=(?:light|dark)$/.test(path)) throw Error();
    const response = await fetch(path, {
        method: 'GET', mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: {Accept: 'image/png,image/jpeg,image/webp'}, referrerPolicy: 'no-referrer',
    });
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (response.status !== 200 || response.redirected || Number(response.headers.get('content-length')) > limit ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(mime)) throw Error();
    const reader = response.body.getReader();
    const data = new Uint8Array(limit);
    let count = 0;
    for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        if (count + value.length > limit) { await reader.cancel(); throw Error(); }
        data.set(value, count);
        count += value.length;
    }
    return {bytes:data.slice(0, count), mime};
}

async function decode({bytes, mime}) {
    if (!bytes.length || bytes.length > limit) throw Error();
    if (!bounded(...dimensions(bytes, mime))) throw Error();
    const input = await createImageBitmap(new Blob([bytes], {type: mime}));
    try {
        const {width, height} = input;
        if (!bounded(width, height)) throw Error();
        const edge = Math.min(width, height);
        const target = new OffscreenCanvas(108, 108);
        const ctx = target.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(input, (width - edge) / 2, (height - edge) / 2, edge, edge, 0, 0, 108, 108);
        return target.transferToImageBitmap();
    } finally { input.close(); }
}

export async function prepareAvatar(input) {
    if (typeof input === 'string') return decode(await download(input));
    const {path, name, onlyLocal} = input;
    if (!name || name[2] !== path) throw Error();
    let cached;
    try { cached = await readPicture(name); }
    catch { if (onlyLocal) throw Error(); return decode(await download(path)); }
    let bitmap, fresh;
    if (cached.picture) {
        try { bitmap = await decode(cached.picture); } catch { /* Retry corrupt image online. */ }
    }
    if (!bitmap) {
        if (onlyLocal) throw Error();
        fresh = await download(path);
        bitmap = await decode(fresh);
    }
    try {
        if (await finishPicture(name, cached.generation, fresh)) return bitmap;
    } catch { /* No verified access after a database failure. */ }
    bitmap.close();
    throw Error();
}

if (typeof WorkerGlobalScope !== 'undefined') {
    self.onmessage = async ({data}) => {
        try {
            const bitmap = await prepareAvatar(data);
            self.postMessage(bitmap, [bitmap]);
        } catch { self.postMessage(null); }
    };
}
