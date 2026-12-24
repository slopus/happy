#!/usr/bin/env bash
set -euo pipefail

# Test the actual --continue lookup with disposable Claude histories, including
# the legacy ID formats. Never inspect a developer's sessions.
cd "$(dirname "$0")/.."
exec pnpm exec vitest run --project unit \
    src/claude/utils/claudeCheckSession.test.ts \
    src/claude/utils/claudeFindLastSession.test.ts
