# Gemini / Antigravity session fork

User request: support the existing Fork action for Gemini coding sessions. The observed gap is that Paws only routes native Claude/Codex forks. This implementation also covers Antigravity, the Gemini coding-agent integration.

## Behavior

Use the existing message Fork button and session actions. A new independent session receives immutable history through the selected response; selecting a user rewind point retains that question and its completed turn. The source session, provider conversation and logical conversation authority remain unchanged. Full-session Fork freezes the complete captured history. A later source reply never appears in the branch. Existing Claude/Codex paths remain unchanged, and the composer receives no new UI.

## Approach

Use the existing encrypted portable-history archive, authenticated chunk upload, MCP thread_read/thread_attachment, and first-message context injection. Gemini already uses this shared runtime; installed Antigravity 1.5.21 advertises load/resume but no fork. ACP fork has no message boundary parameter. Resuming the same provider session would share history, while copying a visible UI window would omit older history. A complete detached portable snapshot is therefore the implementation choice.

The target receives portableFork=1, parentSessionId, optional forkedFromMessageId, continuationOfSessionId, and the verified portableContext descriptor in one metadata update after upload commit. It does not join the parent's logical conversation. Frozen history is rendered from the verified archive, never live parent message windows. Future continuations reuse this frozen prefix. The reset/clear boundary remains a separate concept.

## Validation

Cover full detached history, exact response/within-record cutoff, selected user turns, inherited prefixes, original attachments and narrowed keys, missing/stale boundaries, account/source changes, failed upload and known target recovery, independent lineage and unchanged source, frozen-history pagination, and first-prompt compatibility. Run relevant App tests/typecheck and existing CLI portable/runtime tests. Browser evidence and actual model requests must be reported separately from automated verification. No production publication is implied by this feature implementation.
