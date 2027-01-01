const MiB = 1024 * 1024, maxWire = 40 * MiB;
const keyPattern = /^[ -~]{1,256}$/;

// Copies from Wasm before returning. Decoding the batch, validating records and
// touching IndexedDB are all worker tasks. No credentials belong in this store.
export function createLocal({begin, bytes, text, storageWorker, onClear}) {
    const jobs = new Map();
    let queued = 0, worker;
    function complete(id, result) {
        const job = jobs.get(id);
        if (!job) return;
        jobs.delete(id);
        queued -= job.size;
        job.done(result);
    }
    function open() {
        if (worker) return worker;
        const current = storageWorker ? storageWorker() : new Worker(new URL('./local-worker.mjs', import.meta.url), {type:'module'});
        worker = current;
        current.onerror = current.onmessageerror = () => {
            if (current !== worker) return;
            worker = null;
            current.terminate();
            for (const id of jobs.keys()) complete(id, [0]);
        };
        current.onmessage = ({data:{id, rows, result}}) => {
            const job = jobs.get(id);
            if (current !== worker || !job) return;
            if (rows) {
                let keep = false;
                try {
                    for (const row of rows) {
                        if (!job.signal || job.signal.aborted) break;
                        job.emit(4, row);
                    }
                    keep = !!job.signal && !job.signal.aborted;
                } finally { current.postMessage({ack:id, keep}); }
            } else {
                if (job.op === 4) current.postMessage({forget:id});
                complete(id, result);
            }
        };
        return current;
    }
    function hb_local(op, ap, an, sp, sn, kp, kn, vp, vn) {
        try {
            const a = text(ap, an, 256), s = text(sp, sn, 2048), k = text(kp, kn, 256);
            if (op < 0 || op > 6 || (op >= 3) !== !!a || (op !== 6) !== !!s || a.includes('\0') || s.includes('\0') ||
                (op < 3 || op === 4 ? !keyPattern.test(k) : !!k) || (vn && op !== 1 && op !== 4) ||
                (vn >>> 0) > (op === 4 ? maxWire : MiB) || jobs.size >= 32 || queued + vn > 2 * maxWire) return 0;
            let prior = 0;
            if (op === 4) {
                if (/^@[1-9][0-9]{0,9}$/.test(k)) {
                    prior = Number(k.slice(1));
                    const ref = jobs.get(prior);
                    if (ref?.op !== 4 || ref.canceled || ref.a !== a || ref.s !== s) return 0;
                } else if (!/^(0|[1-9][0-9]{0,18})$/.test(k)) return 0;
            }
            const value = bytes(vp, vn).slice(), job = {op, a, s, size:vn};
            const completion = new Promise(resolve => { job.done = resolve; });
            const id = begin(18, (control, emit) => {
                job.signal = control.signal;
                job.emit = emit;
                return completion;
            });
            if (!id) return 0;
            if (op >= 5) onClear(a, s);
            queued += vn;
            jobs.set(id, job);
            // Enqueue writes even if the caller cancels a completion immediately.
            try { open().postMessage({id, op, a, s, k, value, prior}, [value.buffer]); }
            catch { complete(id, [0]); }
            return id;
        } catch { return 0; }
    }
    function cancelLocal(id) {
        const job = jobs.get(id);
        if (!job) return;
        job.canceled = true;
        if (job.op === 4) worker?.postMessage({cancel:id});
    }
    return {hb_local, cancelLocal};
}
