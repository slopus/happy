# Inherited tool output presentation

Base revision: `9231ac20f068f495e4c2721b86d08ca0f2681c5d`.

Portable history preserves large tool inputs/results as encrypted JSON originals. These were displayed by the ordinary inherited-file list outside collapsed work groups, producing standalone full-width `tool-output.json` cards. The saved descriptors now distinguish tool originals by their exact manifest identity and role. Their controls render alongside the corresponding expanded evidence; ordinary inherited images/documents retain their visible controls. All inherited lists use the current session reading width.

No archive/schema migration is required. Classification uses the identity convention already produced by `toolPayloadOriginal`, together with the tool role, file kind and JSON MIME type. User filenames alone never select the internal presentation. No download, authentication, execution or historical status behavior changes.

## Acceptance

| Case | Expected behavior | Verification |
| --- | --- | --- |
| C1 | Internal JSON hides with Worked, opens from expanded details, and remains accessible with grouping disabled | Real transcript/group components with Web work-group virtualization in Ego; one actual JSON download parsed successfully; component integration |
| C2 | Ordinary images/documents, including a user file named tool-output.json, stay visible | Existing inherited-image pipeline tests, identity negative tests, and the same-named ordinary file in the browser fixture |
| C3 | Attachment controls follow reading width, with no measured horizontal overflow at 390px | Ego at 700/520 reading widths: all three controls measured 668/488 CSS pixels; at a 390 CSS pixel viewport, document width was 390 and controls were 318; light and ginghamDark surfaces inspected |
| C4 | Empty-text saved tool results still expose their JSON originals | Two integration cases, grouping enabled/disabled; the manifest-only row retains its original identity |

The browser fixture uses the actual descriptor projection, continuation composition, ConversationTranscript, ToolGroupView, AgentWorkGroupView, FrozenAttachmentList and Web work-group viewport. Message bodies, application services, byte resolution and the document-opening adapter are fixture seams. The real browser downloaded and parsed synthetic JSON; this does not verify the production sharing/download chain. It performs no backend writes or model calls. It is desktop component acceptance with a narrow-Web geometry check, not full mobile usability or a claim that the complete deployed app or an Android device was tested.

Focused automated checks: 10 files / 138 tests passed, covering the descriptor/reader, inherited attachment list and actual group component integration, continuation/frozen history, portable archives, browser progress, saved role results, and Android runtime contract. App typecheck and diff whitespace checks passed. Independent code review passed; its suggested empty-result JSON cases were added and passed.

Rerun from `packages/happy-app`:

```sh
pnpm exec vitest run sources/sync/frozenAttachmentDescriptor.test.ts sources/sync/frozenContextAttachments.test.ts sources/components/FrozenAttachmentList.test.tsx sources/components/ConversationTranscript.frozenAttachments.integration.test.tsx sources/components/continuationTranscript.test.ts sources/hooks/useContinuationHistory.test.tsx sources/sync/portableContext.test.ts sources/components/ConversationTranscript.browserProgress.integration.test.tsx sources/components/ConversationTranscript.roleResult.integration.test.tsx sources/utils/otaRuntimeConfig.test.ts
pnpm typecheck
```

## Delivery boundaries

Before/after screenshots were requested as an optional preference and remain unanswered; none were collected or published. Screenshot comparison is not a merge gate under the repository contract. Video was not requested. Original device/Chrome and native Android interaction remain unverified. CI, deployment and the real original session are verified separately in the task's private delivery record; this document does not imply a release from local checks alone.
