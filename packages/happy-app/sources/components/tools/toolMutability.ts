/**
 * Lightweight, React-free mutability lookup for known agent tools.
 * Kept separate from `knownTools.tsx` so `sources/sync/storage.ts` does not
 * pull all 45+ tool view UI components into the initial `/new` bundle.
 */
const READ_ONLY_KNOWN_TOOLS = new Set<string>([
    'Skill',
    'Glob',
    'Grep',
    'LS',
    'ExitPlanMode',
    'exit_plan_mode',
    'Read',
    'read',
    'WebFetch',
    'NotebookRead',
    'TodoWrite',
    'WebSearch',
    'CodexReasoning',
    'GeminiReasoning',
    'think',
    'change_title',
    'search',
    'CodexPatch',
    'CodexDiff',
    'GeminiDiff',
    'AskUserQuestion',
    'interactive-preview',
    'html-render',
    'ToolSearch',
]);

/**
 * Check if a tool is mutable (can potentially modify files).
 * Unknown tools default to `true` (mutable) for safety.
 */
export function isMutableTool(toolName: string): boolean {
    return !READ_ONLY_KNOWN_TOOLS.has(toolName);
}
