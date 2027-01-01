// Offline-only. The runner supplies an isolated context and intercepts all URLs.
export async function runAdoption() {
    const {createIO} = await import('./io.mjs');
    const {readPicture, finishPicture} = await import('./local-worker.mjs');
    const logical = 'https://studio.happybases.com';
    const dbName = 'engineering.happy.desktop.blood.local';
    const session = 'engineering.happy.desktop.blood.signal.session';
    const logout = 'engineering.happy.desktop.blood.cloud.logout';
    const scope = 'primary', other = 'inactive';
    const request = req => new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    const check = (ok, label) => { if (!ok) throw Error(label); };
    const picture = (a, s) => [a, s, '/v0/node/avatar?size=64&theme=dark', 'r0'];
    const payload = {bytes:new Uint8Array([8,9,10]), mime:'image/png'};
    const descriptor = (a, signal) => JSON.stringify({version:1, account:{id:a}, origin:logical, target:logical, signal});
    const marker = i => i.toString(16).padStart(32, '0');
    const prefix = 'engineering.happy.desktop.blood.';
    const layout = name => `shell.v1.${new TextEncoder().encode(name).length}.${name}.primary`;
    const summary = [];
    let main;
    async function inspect(label, a, expected, extra = 0) {
        main ??= await request(indexedDB.open(dbName, 2));
        const tx = main.transaction(['records', 'pictures', 'meta'], 'readonly');
        const rows = tx.objectStore('records'), photos = tx.objectStore('pictures'), meta = tx.objectStore('meta');
        const prefix = IDBKeyRange.bound([a],[a,[]]);
        const [allRows,owned,allPhotos,ownedPhotos,stored,info,owner] = await Promise.all([
            rows.count(), rows.count(prefix), photos.count(), photos.count(prefix), rows.get(['','auth','profile']),
            meta.get('pictures'), meta.get('owner'),
        ].map(request));
        check(JSON.parse(stored.v).account.id === a && owner.a === a, label + ' profile');
        check(owned === expected && allRows === owned + 1 + extra, label + ' rows');
        check(ownedPhotos === expected && allPhotos === ownedPhotos + extra, label + ' photos');
        check((info?.n ?? 0) === allPhotos && (info?.bytes ?? 0) === allPhotos * payload.bytes.length, label + ' accounting');
        summary.push({label, owned, ownedPhotos, formerRows:allRows - owned - 1, formerPictures:allPhotos - ownedPhotos});
        return owner.g;
    }
    function tab(a, epoch, origin = logical) {
        const memory = new WebAssembly.Memory({initial:3});
        const input = new Uint8Array(memory.buffer), encoder = new TextEncoder(), jobs = new Map();
        const signal = marker(epoch);
        let offset, worker, hold = false;
        const held = [];
        function put(s) { const p = offset, b = encoder.encode(s); input.set(b,offset); offset += b.length; return [p,b.length]; }
        const io = createIO({memory:() => memory, storageWorker() {
            worker = new Worker('./local-worker.mjs', {type:'module'});
            const post = worker.postMessage.bind(worker);
            worker.postMessage = (msg, list) => {
                if (hold && msg.op !== undefined) held.push(() => post(msg, list));
                else post(msg, list);
            };
            return worker;
        }, receive(kind, id, status, text) {
            if (kind !== 18) return;
            const job = jobs.get(id);
            if (!job) throw Error('unexpected or canceled delivery');
            if (status === 4) job.rows.push(text);
            else { jobs.delete(id); job.resolve({status, text, rows:job.rows}); }
        }}, origin);
        function submit(op, account='', target='', key='', value='') {
            offset = 0;
            const id = io.hb_local(op, ...put(account), ...put(target), ...put(key), ...put(value));
            if (!id) return {id, result:Promise.resolve({status:0})};
            const wait = Promise.withResolvers();
            jobs.set(id, {...wait, rows:[]});
            return {id, result:wait.promise};
        }
        function bind(local = true) {
            offset = 0;
            localStorage.setItem(session, signal);
            check(io.hb_bind_signal(...put((local ? 'local:' : '') + signal)), 'bind failed');
        }
        function adopt(body=descriptor(a, signal)) { return submit(7, a, 'auth', signal, body); }
        async function seed(s) {
            const previous = await submit(3, a, s).result;
            check(previous.status === 2, 'unexpected old state');
            const result = await submit(4, a, s, previous.text, edit).result;
            check(result.status === 1, 'seed failed');
            const key = picture(a,s);
            const old = await readPicture(key, signal);
            check(await finishPicture(key, old.generation, payload, signal), 'picture failed');
            return result.text;
        }
        return {signal, submit, bind, seed, adopt,
            store(k, v) { offset = 0; return io.hb_store(0,...put(k),...put(v)); },
            flush() { return io.hb_flush_preferences(); },
            hold() { hold = true; },
            release() { hold = false; for (const deliver of held.splice(0)) deliver(); },
            cancel(id) { jobs.delete(id); io.hb_cancel(id); },
            close() { worker?.terminate(); },
        };
    }
    const edit = JSON.stringify([{key:'pending', value:'one', remove:false}]);
    async function expect(job, wanted, label) {
        const row = await job.result;
        check(row.status === wanted, label + ' returned ' + row.status);
        return row;
    }
    // Simulate a previous build which accumulated rows under multiple owners
    // before there was an owner marker. Keep one account during migration.
    const legacy = tab('former', 90);
    legacy.bind();
    await legacy.seed(scope);
    await legacy.seed(other);
    const orphan = picture('pictures-only', other);
    const initialPicture = await readPicture(orphan, legacy.signal);
    check(await finishPicture(orphan, initialPicture.generation, payload, legacy.signal), 'seed orphan');
    const a = tab('A', 1);
    check(!a.adopt().id, 'unverified adoption accepted');
    a.bind();
    const generation = await a.seed(scope);
    await expect(a.adopt(), 1, 'initial login');
    await inspect('legacy migration', 'A', 1);
    check(a.store(layout('A'), 'one') && a.store('device.language', 'fr') && a.flush(), 'initial layout');
    await a.seed(other);
    const first = await inspect('initial', 'A', 2);
    const peer = tab('A', 1);
    peer.bind();
    await expect(peer.adopt(), 1, 'join');
    check(await inspect('peer', 'A', 2) === first, 'duplicate epoch');
    const same = tab('A', 2);
    same.bind();
    await expect(same.adopt(), 1, 'new login by same account');
    check(await inspect('same owner', 'A', 2) > first, 'missing activation epoch');
    const rows = await expect(same.submit(3, 'A', scope), 1, 'same owner pending');
    check(rows.rows[0] === 'pending\none', 'lost pending edit');
    check(localStorage.getItem(prefix + layout('A')) === 'one', 'lost same-account layout');
    check(same.store(layout('A'), 'late'), 'enqueue late layout');
    const key = picture('A', scope);
    const old = await readPicture(key, same.signal);
    same.hold();
    const lateCommit = same.submit(4, 'A', scope, generation, edit);
    const lateProfile = same.submit(1, '', 'auth', 'profile', descriptor('A', same.signal));
    const lateClear = same.submit(2, '', 'auth', 'profile');
    const b = tab('B', 3);
    b.bind();
    await expect(b.adopt(descriptor('A', b.signal)), 0, 'descriptor mismatch');
    localStorage.setItem(logout, 'pending');
    check(!b.adopt().id, 'pending logout');
    localStorage.removeItem(logout);
    b.bind();
    await inspect('no verified change', 'A', 2);
    await expect(b.adopt(), 1, 'replacement');
    same.flush();
    check(!localStorage.getItem(prefix + layout('A')), 'former layout restored by older flush');
    check(localStorage.getItem(prefix + 'device.language') === 'fr', 'device preference removed');
    await b.seed(scope);
    await inspect('replacement', 'B', 1);
    same.release();
    for (const job of [lateCommit, lateProfile, lateClear]) check((await job.result).status !== 1, 'stale mutation succeeded');
    check(!await finishPicture(key, old.generation, payload, same.signal), 'stale picture');
    await inspect('former writes released', 'B', 1);
    const c = tab('C', 4);
    c.bind(); c.hold();
    const delayed = c.adopt();
    const d = tab('A', 5);
    d.bind();
    await expect(d.adopt(), 1, 'return login');
    await d.seed(scope);
    c.release();
    await expect(delayed, 0, 'superseded adoption');
    await inspect('superseded change', 'A', 1);
    check(!await finishPicture(key, old.generation, payload, same.signal), 'old picture after return');
    const canceled = tab('C', 6);
    canceled.bind(); canceled.hold();
    const queued = canceled.adopt();
    check(queued.id, 'canceled job');
    canceled.cancel(queued.id);
    canceled.release();
    await canceled.submit(0, '', 'test', 'barrier').result;
    await inspect('canceled', 'A', 1);
    const again = tab('C', 6);
    again.bind();
    await expect(again.adopt(), 1, 'recovered adoption');
    await inspect('recovered change', 'C', 0);
    const keyKeep = prefix + layout('é'), keyOld = prefix + layout('éx');
    localStorage.setItem(keyKeep, 'keep'); localStorage.setItem(keyOld, 'remove');
    localStorage.setItem(prefix + 'shell.v1.1.é.primary', 'bad-length');
    const interrupted = tab('é', 7);
    interrupted.bind();
    const remove = Storage.prototype.removeItem;
    try {
        Storage.prototype.removeItem = function(k) {
            if (k === keyOld) throw Error('simulated interruption');
            return remove.call(this, k);
        };
        await expect(interrupted.adopt(), 0, 'storage interruption');
    } finally { Storage.prototype.removeItem = remove; }
    await expect(interrupted.submit(0, '', 'auth', 'profile'), 2, 'unconfirmed descriptor');
    await expect(interrupted.submit(3, 'é', scope), 0, 'unconfirmed snapshot');
    const restarted = tab('é', 7);
    restarted.bind();
    await expect(restarted.adopt(), 1, 'resumed cleanup');
    check(localStorage.getItem(keyKeep) === 'keep' && !localStorage.getItem(keyOld) &&
        !localStorage.getItem(prefix + 'shell.v1.1.é.primary'), 'layout prefix mismatch');
    await restarted.seed(scope);
    await inspect('cleanup resumed', 'é', 1);
    const wrong = tab('é', 8, 'https://happybases.com');
    wrong.bind(); check(!wrong.adopt().id, 'picker host accepted');
    const full = tab('é', 9);
    full.bind(false); check(!full.adopt().id, 'already active binding accepted');
    const fresh = tab('A', 10);
    fresh.bind();
    const target = Storage.prototype.getItem;
    let checked = 0;
    try {
        // Simulate a changed session seen only on the final pre-commit check.
        Storage.prototype.getItem = function(k) {
            if (k === session && ++checked === 5) localStorage.setItem(k, marker(11));
            return target.call(this, k);
        };
        await expect(fresh.adopt(), 0, 'interrupted owner swap');
    } finally { Storage.prototype.getItem = target; }
    await inspect('aborted commit', 'é', 1);
    const final = tab('é', 12);
    final.bind();
    await expect(final.adopt(), 1, 'final confirmation');
    await expect(final.submit(1, '', 'auth', 'profile', descriptor('é', final.signal)), 1, 'confirmed profile update');
    await expect(final.submit(1, '', 'auth', 'profile', descriptor('A', final.signal)), 0, 'cross-owner profile denied');
    await expect(final.submit(3, 'A', scope), 0, 'cross-owner read denied');
    await expect(final.submit(6, 'A'), 0, 'cross-owner removal denied');
    const lastPicture = picture('é', scope);
    const held = await readPicture(lastPicture, final.signal);
    localStorage.removeItem(session);
    await expect(final.submit(2, '', 'auth', 'profile'), 1, 'logout descriptor');
    await expect(final.submit(6, 'é'), 1, 'logout owner');
    check(!await finishPicture(lastPicture, held.generation, payload, final.signal), 'post-logout photo');
    const transaction = main.transaction(['records','pictures','meta'], 'readonly');
    const [n, images, owner] = await Promise.all([request(transaction.objectStore('records').count()),
        request(transaction.objectStore('pictures').count()), request(transaction.objectStore('meta').get('owner'))]);
    check(n === 0 && images === 0 && owner.retired, 'logout retained data');
    summary.push({label:'cleared', rows:n, images});
    for (const t of [legacy, a, peer, same, b, c, d, canceled, again, interrupted, restarted, wrong, full, fresh, final]) t.close();
    main.close();
    return summary;
}
