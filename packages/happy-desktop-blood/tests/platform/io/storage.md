# Isolated storage checks

Run `bash tests/platform/io/run.sh --offline` from this package on a Mac. All test writes go under a new private workspace scratch directory. A process seeds the database and asks for termination immediately. A second profile sees no records. A third process opens the original profile, fails halfway through a change set, and reads the old generation and both original records. A fourth process verifies the same state after a restart, then checks incremental edits, conflict handling, cancellation, final edits queued behind a pending write, and scope and account deletion. The picture check opens a stored synthetic PNG in another process without a token, then checks account and revision isolation, immediate handle revocation and rejection of an old image write.

Run `bash tests/platform/io/run.sh --local` only in an assigned loopback window. It uses `PW_PREINSTALLED` for the approved local Chromium executable and Playwright available to `require`, e.g. through `NODE_PATH`. The test binds one ephemeral `127.0.0.1` listener and launches Chromium three times sequentially with a disposable profile. It serves static test modules on each run. The first launch seeds real IndexedDB and loads one picture. The second injects a quota error and verifies rollback. The third checks record contents, generation, account and revision boundaries, an edit to two records, dependencies between writes, deletion and local-only picture restore. This verifies the I/O layer. The installed app test separately checks offline delivery of static files and Wasm.

## Failure injection

On the native QA binary only, set `HAPPY_BLOOD_QA_FAIL_COMMIT=1` and use a clean absolute `HAPPY_BLOOD_PROFILE`. The number selects an operation-4 attempt with matching generation, starting at one in each process. Use a valid, nonempty batch. The adapter fails after applying half the entries, rounded up. The transaction aborts and the callback reports status zero. The normal binary omits the switch and metrics function. Call `NSDictionary *hb_local_qa_metrics(void)` on the main queue after the completion.

For the browser, copy `local-qa-worker.mjs` into a disposable loopback fixture next to the production `local-worker.mjs`. Supply a worker factory in the `createIO` options. The fixture rejects non-loopback origins. No URL parameter, local preference or production launch option enables this test.

```js
const storageWorker = () => {
    const worker = new Worker('./local-qa-worker.mjs?fail=1', {type:'module'});
    worker.addEventListener('message', ({data}) => {
        if (data.metrics) recordAggregate(data.metrics);
    });
    return worker;
};
```

The browser ordinal counts nonempty checkpoint commits reaching the midpoint on that worker. Omit the query to collect counts without injecting an error. `reads` counts delivered records or single-record lookup attempts. `writes` counts changed or removed records committed. `bytesRead`, `bytesChanged` and `storedBytes` refer to uncompressed UTF-8 values, including profile metadata. A removed record contributes its old size. These logical counts exclude image bytes, transaction metadata, partial failures, duplicate writes and physical database overhead. No key, account ID or record value appears in the counters.

## Delivery and limits

An accepted write is queued even when its caller cancels the completion. The browser worker can be terminated on page exit, so only a successful acknowledgement proves persistence. Dispatch edits promptly. On Mac the asynchronous termination group includes storage operations and writes queued from their callbacks. A final edit may reference a still-pending successful predecessor with `@` followed by its request number, scoped to the same account, workspace and instance. A late, unknown or canceled reference is rejected. The follow-up transaction compares the predecessor generation again, so a conflicting write or clear wins.

A scope holds up to 4,096 records with at most 1 MiB in each value and 32 MiB in total. Encoded commits are capped at 40 MiB. The I/O adapter bounds queued local requests at 32 and queued payloads at 80 MiB. Reads deliver at most four records per group, stopping after a record crosses 128 KiB. A browser peer changing a generation during paged restoration fails the read. Only publish the snapshot after terminal success. The picture cache accepts only validated endpoints and decoded image formats, uses account, server scope, URL and revision as identity, and evicts the oldest insertions beyond 4,096 pictures or 128 MiB. Access revocation increments a separate deletion generation in the same transaction as data removal.

## Replaying a workspace write trace

Run `bash tests/platform/io/replay.sh < synthetic-batches.jsonl` on a Mac with this package's platform sources and shared header in place. Each input line is one compact operation-4 JSON changes array. Use synthetic data only. The runner reserves a new private profile and cleans it up after the process exits. It neither starts a server nor sends requests.

Each batch uses the prior committed generation and outputs aggregate counts. The summary includes total elapsed submission-to-acknowledgement time and SQLite page writes since initialization via `SQLITE_DBSTATUS_CACHE_WRITE`. Multiplying by the configured page size measures page payload written to SQLite's journal. It excludes frame headers, filesystem effects, subsequent checkpoints, and SSD write amplification. Database and WAL sizes are point-in-time file lengths, which can stop growing when SQLite reuses journal pages. The included QA counters add some work to each timing. Keep the same mode for comparisons.

## Stopping at an action commit on Mac

Use the `HB_QA=1` binary in a disposable, private `HAPPY_BLOOD_PROFILE`. Launch it directly with `HAPPY_BLOOD_QA_ACTION_BOUNDARY=before` or `HAPPY_BLOOD_QA_ACTION_BOUNDARY=after`. Leave the failure injection switch unset. Once initial restore has finished, create an empty `qa-action-arm` file under the profile's `io` directory. Use a fresh directory or remove prior test markers before arming.

The next valid workspace commit that changes the exact actions record consumes the arm. A zero-byte `qa-action-before` appears immediately before the commit. A zero-byte `qa-action-after` appears only when SQLite reports success. The storage worker holds at the selected boundary for up to ten seconds. Stop only the specific child launched for this check after observing the selected file. Restart with the same profile without the switch. Neither file includes identifiers, counters or record content. A conflict, invalid batch, identical write or similarly named key cannot consume the arm.

`hb_local_qa_metrics()` includes `checkpointGeneration` from the most recent checkpoint read, successful commit or conflict, `actionCommits` for successful changed action commits in this process, and `lastReadHasActionRecord` for the most recent completed snapshot. Counters update on main-queue delivery. Use the marker for the in-flight boundary and the new process's read for recovery. A stored action record can contain an empty list. The application owns the actual pending action count.

`run.sh --offline` launches two isolated cases with a synthetic record and cursor. It stops each test process at its selected boundary and verifies the recovered data and generation from a fresh process. The production executable is checked for accidental marker strings.
