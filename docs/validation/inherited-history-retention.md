# Inherited history survives source-session deletion

## Behavior and scope

An independent continuation reads the immutable portable archive already committed to its own execution machine. Removing the source session does not remove that inherited text. Live segments inside one logical conversation still use their own message windows; the frozen prefix is included once at the conversation root. Later source messages never enter an independent branch. Clear/reset revokes inheritance, and archive authentication or descriptor failures remain explicit errors.

Historical tools render as evidence text and cannot restore approvals or execute commands. Historical attachments appear in the transcript using existing image/document/media viewers and current theme tokens. No composer controls or permanent input-area content are added.

Portable attachments retain byte-identical encrypted copies under destination session ownership before the archive is acknowledged. Source IDs and keys remain provenance and decryption authority; a separate storage locator controls downloads. A receiver must advertise support bound to its current worker PID before installing a new archive containing these locators. New continuations from old retained archives normalize the old prefix's destination-owned copies before exporting it again.

Before deletion through the updated client, a complete authenticated session catalog is read with keyset pagination. Remaining dependents are checked, legacy attachment copies are confirmed, and the catalog is checked again before new deletion plans are persisted or workers are killed. A missing archive, unavailable machine, old running receiver, failed copy, account change, or changed catalog stops deletion. Already stopped receivers can resume with the updated CLI. Retry can confirm destination-owned copies after their original source has disappeared.

## Security and resource bounds

The retention endpoint validates the complete batch, authenticates the destination and each uncopied source, and only copies exact session attachment paths. It does not decrypt blobs or accept arbitrary URLs/paths. Retained objects are immutable through the normal upload endpoint and are cleaned with their owning session. Copying uses native filesystem/object-store operations, without buffering whole media files in server memory.

UI source keys remain in a manifest-scoped reader closure. Account, snapshot, worker/clear and lifecycle guards fence reads and late results. Legacy downloads try the deterministic destination copy first; only a real HTTP 404 permits reading the original source. Authentication, server, network, and integrity errors never permit fallback. Preview resources are released when closed, replaced, invalidated or unmounted.

## Validation

Focused suites cover frozen history after source deletion, multi-agent live segments and paging, clear/integrity/account changes, cross-account/path rejection, idempotent retention and original removal, encrypted attachment read after CLI restart, legacy re-export, complete catalog pagination, failed preservation before destructive actions, and worker capability compatibility. The upload suite checks the digest of the actual copied archive before metadata binding. App, CLI and server typechecks/build results and rollout evidence are recorded separately in the delivery record.

Final local App regression after fixing eager optional-media/deletion imports: **722 files / 7,453 tests passed**. CLI/API: **133 passed**, atomic build passed; complete CLI unit suite with two workers: **3,140 passed / 9 skipped**. Existing kernel-lock fixtures allocate an available identity and preserve same-identity ownership assertions; race failures include their original diagnostic results. Server attachment/storage: **50 passed**. App/Server typechecks, shared wire build and diff checks passed. These are local checks; current-head CI and live-device acceptance remain separate.

Visual evidence: before/after screenshots were offered under the repository policy; no selection had been received when this document was written. Automated renderer checks do not constitute real-device validation.

## Limits

- Text can be recovered only from an existing archive or independent native history. Previously destroyed originals without either cannot be reconstructed. Already deleted attachment bytes cannot be recreated from a manifest.
- The updated client protects legacy dependencies before deletion. Older clients and direct server DELETE requests can bypass that preflight. A server-side dependency registry/fence would be required for an atomic guarantee across arbitrary clients and dependencies created after the final catalog read.
- Native Claude/Codex fork text uses its existing independent native replay. This change does not retrofit missing historical Paws attachment events into native Claude JSONL replay; that pre-existing replay gap is separate from portable snapshot retention.
- Web/OTA, the server endpoint and execution-machine CLI must all be activated and validated separately. Existing workers do not hot-upgrade when a new daemon/CLI is installed. Code or CI success alone does not establish device availability.
