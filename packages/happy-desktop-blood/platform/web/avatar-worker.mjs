import {decodeThumb, isServerPicture} from './avatar.mjs';
import {readPicture, finishPicture} from './local-worker.mjs';
const limit = 1024 * 1024;

// Probe the encoded dimensions before allocating a decoder surface. The browser
// decoder still validates the full file and its decoded size is checked again.
function dimensions(data, mime) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (mime === 'image/gif' && view.getUint32(0) === 0x47494638 &&
        (view.getUint16(4) === 0x3761 || view.getUint16(4) === 0x3961)) {
        const width = view.getUint16(6, true), height = view.getUint16(8, true);
        let i = 13 + ((data[10] & 128) ? 6 << (data[10] & 7) : 0);
        while (data[i] === 0x21) {
            i += 2;
            while (data[i]) i += 1 + data[i];
            i++;
        }
        if (data[i] !== 0x2c) throw Error();
        const w = view.getUint16(i + 5, true), h = view.getUint16(i + 7, true);
        if (!w || !h || view.getUint16(i + 1, true) + w > width || view.getUint16(i + 3, true) + h > height) throw Error();
        return [width, height];
    }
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

async function decode(picture, server = false, persist = false) {
    const {bytes, mime} = picture;
    if (!bytes.length || bytes.length > (server ? 8 * limit : limit) || mime === 'image/gif' && !server) throw Error();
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
        // createImageBitmap returns a still of the first frame. Keep only the
        // small decoded picture for large originals and animated GIF input.
        if (persist && (bytes.length > limit || mime === 'image/gif')) {
            const png = await target.convertToBlob({type:'image/png'});
            if (!png.size || png.size > limit || png.type !== 'image/png') throw Error();
            picture.bytes = new Uint8Array(await png.arrayBuffer());
            picture.mime = png.type;
        } else if (persist && bytes.buffer.byteLength !== bytes.length) picture.bytes = bytes.slice();
        return target.transferToImageBitmap();
    } finally { input.close(); }
}

export async function prepareAvatar(input, ask) {
    if (typeof input === 'string') return decode(await ask('download'));
    const {path, name, onlyLocal, marker} = input;
    if (!name || name[2] !== path) throw Error();
    const server = isServerPicture(path, name);
    let cached;
    try { cached = await readPicture(name, marker); }
    catch { if (onlyLocal) throw Error(); return decode(await ask('download'), server); }
    if (cached.denied) throw Error();
    let bitmap, fresh;
    if (cached.picture) {
        try { bitmap = await decode(cached.picture); } catch { /* Retry corrupt image online. */ }
    }
    if (!bitmap) {
        if (onlyLocal) throw Error();
        fresh = await ask('download');
        bitmap = await decode(fresh, server, true);
    }
    try {
        if ((!fresh || await ask('store')) && await finishPicture(name, cached.generation, fresh, marker)) return bitmap;
    } catch { /* No verified access after a database failure. */ }
    bitmap.close();
    throw Error();
}

// One decode at a time per worker. The window owns all cookie-bearing fetches
// and revalidates permission before decoded bytes may enter the durable store.
if (typeof WorkerGlobalScope !== 'undefined') {
    let reply;
    function ask(step) {
        return new Promise(resolve => {
            reply = resolve;
            self.postMessage({step});
        });
    }
    self.onmessage = async ({data}) => {
        if (data?.thumb) {
            try {
                const {width, height} = data.thumb;
                const rgba = new Uint8ClampedArray(decodeThumb(data.thumb).buffer);
                const bitmap = await createImageBitmap(new ImageData(rgba, width, height));
                self.postMessage({token:data.token, bitmap}, [bitmap]);
            } catch { self.postMessage({token:data.token}); }
            return;
        }
        if (reply) {
            const resolve = reply;
            reply = undefined;
            resolve(data);
            return;
        }
        try {
            const bitmap = await prepareAvatar(data, ask);
            self.postMessage(bitmap, [bitmap]);
        } catch { self.postMessage(null); }
    };
}
