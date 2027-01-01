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

const authKey = ['', 'auth', 'profile'];

function permits(owner, marker, account, clearing = false) {
    // Existing stores have no owner row until the first verified adoption.
    return !owner || owner.marker === marker && (!account || owner.a === account) &&
        (clearing || !owner.retired && !owner.pendingLayouts);
}

function descriptor(value, origin, marker, account) {
    if (!value || value.length > 65536) throw Error();
    const row = JSON.parse(value);
    if (row.version !== 1 || row.signal !== marker || row.origin !== origin || row.target !== origin ||
        !account || row.account?.id !== account) throw Error();
}

// Jump directly to the next account. Never load workspace values or pictures
// into the window, even when upgrading a store with multiple old owners.
function collectOtherOwners(store, account, owners) {
    const cursor = store.openKeyCursor(IDBKeyRange.lowerBound(['', []], true));
    return new Promise((resolve, reject) => {
        cursor.onerror = () => reject(Error());
        cursor.onsuccess = () => {
            const item = cursor.result;
            if (!item) { resolve(); return; }
            const [a, s] = item.key;
            if (typeof a !== 'string' || typeof s !== 'string' || !a || !s) { reject(Error()); return; }
            if (a !== account) owners.add(a);
            if (owners.size > 256) { reject(Error()); return; }
            item.continue([a, []]);
        };
    });
}

async function adoptionPlan({a, k:marker, value, origin}) {
    const text = decoder.decode(value);
    descriptor(text, origin, marker, a);
    return transaction(false, async (records, _c, meta, _r, pictures) => {
        const [owner, generation, size] = await Promise.all(['owner','generation','pictures'].map(key => request(meta.get(key))));
        const plan = {a, marker, origin, generation, previous:owner?.g, age:size?.age, text, bytes:value.length};
        if (owner?.marker === marker) {
            if (owner.retired || owner.a !== a) throw Error();
            return plan;
        }
        const old = new Set();
        if (owner && owner.a !== a) old.add(owner.a);
        await Promise.all([collectOtherOwners(records, a, old), collectOtherOwners(pictures, a, old)]);
        plan.retire = [...old];
        if (!old.size || !size?.n) return plan;
        const n = await request(pictures.count(range([a])));
        if (n === size.n) return plan;
        // Only a mixed legacy store needs to sum retained picture sizes. All
        // new stores have one owner, so ordinary switches drop a whole range.
        plan.pictures = {n, bytes:0, age:size.age};
        if (n) {
            const cursor = pictures.openCursor(range([a]));
            await new Promise((resolve, reject) => {
                cursor.onerror = () => reject(Error());
                cursor.onsuccess = () => {
                    const item = cursor.result;
                    if (!item) { resolve(); return; }
                    plan.pictures.bytes += item.value.bytes.length;
                    item.continue();
                };
            });
        }
        return plan;
    });
}

// Only the window can inspect the live session signal. Prepare in the serial
// worker, then run a short IndexedDB compare-and-swap here. No asynchronous
// messages or non-database awaits are needed inside this transaction.
export async function commitAdoption(plan, active, cleanup) {
    if (!active()) return false;
    const pending = await transaction(true, async (records, checkpoints, meta, revoked, pictures) => {
        const {a, marker, text, bytes} = plan;
        const [owner, generation, size] = await Promise.all(['owner','generation','pictures'].map(key => request(meta.get(key))));
        if (!active()) throw Error();
        if (owner?.marker === marker) {
            if (owner.retired || owner.a !== a) throw Error();
            const row = await request(records.get(authKey));
            descriptor(row?.v, plan.origin, marker, a);
            return owner.pendingLayouts ? owner.g : 0;
        }
        if (owner?.g !== plan.previous || generation !== plan.generation || size?.age !== plan.age || !plan.retire) throw Error();
        const g = (generation ?? 0) + 1;
        if (!Number.isSafeInteger(g)) throw Error();
        for (const old of plan.retire) {
            if (!old || old === a) throw Error();
            const all = range([old]);
            await Promise.all([records, checkpoints, revoked, pictures].map(store => request(store.delete(all))));
            await request(checkpoints.put({g, bytes:0, n:0}, [old, '']));
            await request(revoked.put(g, [old, '']));
        }
        if (plan.pictures) await request(meta.put(plan.pictures, 'pictures'));
        const [info, last] = await Promise.all([checkpoint(checkpoints, '', 'auth'), request(records.get(authKey))]);
        const n = info.n + Number(!last), total = info.bytes + bytes - (last?.size ?? 0);
        if (n > maxCount || total < 0 || total > maxTotal) throw Error();
        await Promise.all([
            request(records.put({v:text, size:bytes}, authKey)),
            request(checkpoints.put({g, n, bytes:total}, ['', 'auth'])),
            request(meta.put({a, marker, g, pendingLayouts:true}, 'owner')),
            request(meta.put(g, 'generation')),
        ]);
        if (!active()) throw Error(); // Cancel or a newer signal rolls the entire transaction back.
        return g;
    });
    // Layout preferences use Web Storage. Keep all protected records closed
    // until cleanup has succeeded. A verified peer can resume after a crash.
    if (!pending) return active();
    if (!active() || !cleanup(plan.a, active) || !active()) return false;
    return transaction(true, async (_r, _c, meta) => {
        const owner = await request(meta.get('owner'));
        if (owner?.g !== pending || owner.a !== plan.a || owner.marker !== plan.marker || owner.retired || !active()) throw Error();
        if (owner.pendingLayouts) await request(meta.put({...owner, pendingLayouts:false}, 'owner'));
        if (!active()) throw Error();
        return true;
    });
}

// Acknowledge a small group before fetching the next. Never await a UI reply
// within a database transaction. A peer change between pages invalidates the
// entire read, so a snapshot never commits mixed generations.
async function readSnapshot({a, s, marker}, stats, emit) {
    let generation, last;
    for (;;) {
        const rows = [];
        const more = await transaction(false, async (records, checkpoints, meta) => {
            const [info, owner] = await Promise.all([checkpoint(checkpoints, a, s), request(meta.get('owner'))]);
            if (!permits(owner, marker, a)) throw Error();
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

async function apply({op, a, s, k, value, marker, origin}, stats, hooks) {
    const input = decoder.decode(value);
    const batch = op === 4 ? JSON.parse(input) : [{key:k, value:input, remove:op === 2}];
    if (!Array.isArray(batch) || batch.length > maxCount) throw Error();
    return transaction(op !== 0, async (records, checkpoints, meta, revoked, pictures) => {
        const profile = !a && s === 'auth' && k === 'profile';
        const owner = a || profile ? await request(meta.get('owner')) : null;
        if (!permits(owner, marker, a, op === 2 || op >= 5)) return op === 0 ? [2] : [0];
        if (profile && op === 1 && owner) descriptor(input, origin, marker, owner.a);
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
        if (owner && (op === 6 || profile && op === 2)) await request(meta.put({...owner, retired:true, g}, 'owner'));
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

export function readPicture(key, marker) {
    return transaction(false, async (_r, _c, meta, revoked, pictures) => {
        if (!permits(await request(meta.get('owner')), marker, key[0])) return {denied:true};
        return {generation:await epoch(revoked, key), picture:await request(pictures.get(key))};
    });
}

// Recheck the deletion epoch after decoding, even on cache hits. A logout in a
// different document must win over a late fetch from this one.
export function finishPicture(key, generation, data, marker) {
    return transaction(!!data, async (_r, _c, meta, revoked, pictures) => {
        if (!permits(await request(meta.get('owner')), marker, key[0])) return false;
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
                if (op === 7) {
                    const adoption = await adoptionPlan(job);
                    result = await new Promise(resolve => {
                        replies.set(id, success => resolve([success ? 1 : 0]));
                        postMessage({id, adoption});
                    });
                } else result = op === 3 ? await readSnapshot(job, stats, rows => new Promise(resolve => {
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
