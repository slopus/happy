const MiB = 1024 * 1024, maxCount = 4096, maxTotal = 32 * MiB;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});
const range = prefix => IDBKeyRange.bound(prefix, [...prefix, []]);
const request = req => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
});

let database;
async function open() {
    if (database) return database;
    const opening = indexedDB.open('engineering.happy.desktop.blood.local', 2);
    opening.onupgradeneeded = event => {
        const db = opening.result;
        if (event.oldVersion < 1) {
            db.createObjectStore('records');
            db.createObjectStore('checkpoints');
            db.createObjectStore('meta');
        }
        db.createObjectStore('revoked');
        db.createObjectStore('pictures').createIndex('age', 'age', {unique:true});
    };
    const db = await request(opening);
    db.onversionchange = db.onclose = () => { db.close(); if (db === database) database = null; };
    database = db;
    return db;
}

async function transaction(write, run) {
    const db = await open();
    const tx = db.transaction(['records', 'checkpoints', 'meta', 'revoked', 'pictures'], write ? 'readwrite' : 'readonly', {durability:'strict'});
    const complete = new Promise(resolve => {
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => resolve(false);
    });
    let result;
    try { result = await run(tx.objectStore('records'), tx.objectStore('checkpoints'), tx.objectStore('meta'), tx.objectStore('revoked'), tx.objectStore('pictures')); }
    catch {
        try { tx.abort(); } catch { /* The request may have aborted it already. */ }
        await complete;
        throw Error();
    }
    if (!await complete) throw Error();
    return result;
}

async function checkpoint(index, a, s) {
    const [row, floor] = await Promise.all([request(index.get([a, s])), request(index.get([a, '']))]);
    return {bytes:row?.bytes ?? 0, n:row?.n ?? 0, g:Math.max(row?.g ?? 0, floor?.g ?? 0)};
}

// Acknowledge a small group before fetching the next. Never await a UI reply
// within a database transaction. A peer change between pages invalidates the
// entire read, so a snapshot never commits mixed generations.
async function readSnapshot({a, s}, stats, emit) {
    let generation, last;
    for (;;) {
        const rows = [];
        const more = await transaction(false, async (records, checkpoints) => {
            const info = await checkpoint(checkpoints, a, s);
            if (generation === undefined) generation = info.g;
            if (generation !== info.g || info.n > maxCount || info.bytes > maxTotal) throw Error();
            const keys = last ? IDBKeyRange.bound([a, s, last], [a, s, []], true) : range([a, s]);
            const cursor = records.openCursor(keys);
            return new Promise((resolve, reject) => {
                let bytes = 0;
                cursor.onerror = () => reject(Error());
                cursor.onsuccess = () => {
                    const item = cursor.result;
                    if (!item) {
                        if (stats.reads !== info.n || stats.bytesRead !== info.bytes) reject(Error());
                        else resolve(false);
                        return;
                    }
                    const {v, size} = item.value;
                    last = item.key[2];
                    if (!/^[ -~]{1,256}$/.test(last) || typeof v !== 'string' || size > MiB ||
                        ++stats.reads > maxCount || (stats.bytesRead += size) > maxTotal) { reject(Error()); return; }
                    bytes += size;
                    rows.push(last + '\n' + v);
                    if (rows.length >= 4 || bytes >= 128 * 1024) resolve(true);
                    else item.continue();
                };
            });
        });
        if (rows.length && !await emit(rows)) throw Error();
        if (!more) return [stats.reads ? 1 : 2, String(generation)];
    }
}

async function apply({op, a, s, k, value}, stats, hooks) {
    const input = decoder.decode(value);
    const batch = op === 4 ? JSON.parse(input) : [{key:k, value:input, remove:op === 2}];
    if (!Array.isArray(batch) || batch.length > maxCount) throw Error();
    return transaction(op !== 0, async (records, checkpoints, meta, revoked, pictures) => {
        if (op === 0) {
            const old = await request(records.get([a, s, k]));
            stats.reads++;
            stats.bytesRead += old?.size ?? 0;
            return old ? [1, old.v] : [2];
        }
        const info = await checkpoint(checkpoints, a, s);
        if (op === 4 && String(info.g) !== k) return [3, String(info.g)];
        let {bytes, n} = info;
        if (op >= 5) {
            const prefix = op === 6 ? [a] : [a, s];
            if (hooks.observe) {
                const entries = await request(checkpoints.getAll(range(prefix)));
                for (const item of entries) { stats.writes += item.n; stats.bytesChanged += item.bytes; }
            }
            await request(records.delete(range(prefix)));
            await clearPictures(meta, pictures, prefix);
            if (op === 6) await request(revoked.delete(range([a])));
            if (op === 6) await request(checkpoints.delete(range([a])));
            bytes = n = 0;
        } else {
            const seen = new Set();
            for (const item of batch) {
                if (!item || Object.keys(item).length !== 3 || typeof item.key !== 'string' || !/^[ -~]{1,256}$/.test(item.key) ||
                    seen.has(item.key) || typeof item.value !== 'string' || typeof item.remove !== 'boolean' ||
                    /[\uD800-\uDFFF]/u.test(item.value)) throw Error();
                seen.add(item.key);
                const size = encoder.encode(item.value).length;
                if (size > MiB) throw Error();
                const name = [a, s, item.key];
                const old = await request(records.get(name));
                if (item.remove ? !!old : old?.v !== item.value) {
                    if (item.remove) await request(records.delete(name));
                    else await request(records.put({v:item.value, size}, name));
                    bytes += (item.remove ? 0 : size) - (old?.size ?? 0);
                    n += Number(!item.remove) - Number(!!old);
                    stats.writes++;
                    stats.bytesChanged += item.remove ? old.size : size;
                }
                if (op === 4 && seen.size === Math.ceil(batch.length / 2)) hooks.midpoint?.();
            }
            if (bytes < 0 || bytes > maxTotal || n < 0 || n > maxCount) throw Error();
            if (!stats.writes) return op === 4 ? [1, k] : [1];
        }
        const g = (await request(meta.get('generation')) ?? 0) + 1;
        if (!Number.isSafeInteger(g) || g <= info.g) throw Error();
        await request(meta.put(g, 'generation'));
        if (op >= 5) await request(revoked.put(g, [a, s]));
        await request(checkpoints.put({g, bytes, n}, [a, s]));
        return op === 4 ? [1, String(g)] : [1];
    });
}

async function epoch(revoked, [a, s]) {
    return Math.max(await request(revoked.get([a, s])) ?? 0, await request(revoked.get([a, ''])) ?? 0);
}

async function clearPictures(meta, pictures, prefix) {
    const size = await request(meta.get('pictures'));
    if (!size) return;
    const entries = pictures.openCursor(range(prefix));
    await new Promise((resolve, reject) => {
        entries.onerror = () => reject(Error());
        entries.onsuccess = () => {
            const item = entries.result;
            if (!item) { resolve(); return; }
            size.bytes -= item.value.bytes.length;
            size.n--;
            item.delete();
            item.continue();
        };
    });
    await request(meta.put(size, 'pictures'));
}

export function readPicture(key) {
    return transaction(false, async (_r, _c, _m, revoked, pictures) => ({
        generation:await epoch(revoked, key), picture:await request(pictures.get(key)),
    }));
}

// Recheck the deletion epoch after decoding, even on cache hits. A logout in a
// different document must win over a late fetch from this one.
export function finishPicture(key, generation, data) {
    return transaction(!!data, async (_r, _c, meta, revoked, pictures) => {
        if (await epoch(revoked, key) !== generation) return false;
        if (!data) return true;
        if (!data.bytes?.length || data.bytes.length > MiB) return false;
        const size = await request(meta.get('pictures')) ?? {bytes:0, n:0, age:0};
        const previous = await request(pictures.get(key));
        if (previous) size.bytes -= previous.bytes.length;
        else size.n++;
        size.bytes += data.bytes.length;
        await request(pictures.put({...data, age:++size.age}, key));
        while (size.n > 4096 || size.bytes > 128 * MiB) {
            const oldest = await request(pictures.index('age').openCursor());
            size.bytes -= oldest.value.bytes.length;
            size.n--;
            await request(oldest.delete());
        }
        await request(meta.put(size, 'pictures'));
        return true;
    });
}

export function startLocalWorker(hooks = {}) {
    const commits = new Map(), replies = new Map();
    let tail = Promise.resolve();
    globalThis.onmessage = ({data:job}) => {
        if (job.ack) { replies.get(job.ack)?.(job.keep); replies.delete(job.ack); return; }
        if (job.cancel) { const old = commits.get(job.cancel); if (old) old.canceled = true; return; }
        if (job.forget) { commits.delete(job.forget); return; }
        const {op, id, prior} = job, predecessor = commits.get(prior);
        if (op === 4) commits.set(id, job);
        tail = tail.then(async () => {
            const stats = {reads:0, writes:0, bytesRead:0, bytesChanged:0};
            let result;
            try {
                if (prior) {
                    if (!predecessor?.committed || predecessor.canceled || predecessor.a !== job.a || predecessor.s !== job.s) throw Error();
                    job.k = predecessor.committed;
                }
                result = op === 3 ? await readSnapshot(job, stats, rows => new Promise(resolve => {
                    replies.set(id, resolve);
                    postMessage({id, rows});
                })) : await apply(job, stats, hooks);
                if (op === 4 && result[0] === 1) job.committed = result[1];
                if (hooks.observe) {
                    const entries = await transaction(false, (_, scopes) => request(scopes.getAll()));
                    hooks.observe(stats, entries.reduce((n, entry) => n + entry.bytes, 0));
                }
            } catch { result = [0]; }
            job.value = null;
            postMessage({id, result});
        });
    };
}
if (globalThis.location?.href === import.meta.url) startLocalWorker();
