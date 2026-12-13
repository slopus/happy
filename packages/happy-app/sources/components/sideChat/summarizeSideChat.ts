import type { Message } from '@/sync/typesMessage';

export type BringBackVariant = 'balanced' | 'compact' | 'detailed';
export type BringBackVariants = Record<BringBackVariant, string>;

function stripMarkdownNoise(raw: string): string {
    return raw
        .replace(/<!--\s*happy:system-prompt:start\s*-->[\s\S]*?<!--\s*happy:system-prompt:end\s*-->/g, '')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/__([^_]+)__/g, '$1')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/^>\s?/gm, '')
        .replace(/\r\n/g, '\n')
        .trim();
}

function cleanLine(line: string): string {
    return line
        .replace(/^[-*•]\s+/, '')
        .replace(/^\d+[.)、]\s+/, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function truncate(text: string, maxChars: number): string {
    const trimmed = text.trim();
    if (trimmed.length <= maxChars) return trimmed;
    return `${trimmed.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function extractSentences(text: string): string[] {
    const withoutSystem = text
        .replace(/<!--\s*happy:system-prompt:start\s*-->[\s\S]*?<!--\s*happy:system-prompt:end\s*-->/g, '')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/\r\n/g, '\n')
        .trim();
    if (!withoutSystem) return [];
    const rawLines = withoutSystem.split('\n').map(line => line.trim()).filter(Boolean);
    const bodyLines = rawLines.filter(line => !/^#{1,6}\s+/.test(line));
    const chosen = bodyLines.length > 0 ? bodyLines : rawLines;
    const normalized = stripMarkdownNoise(chosen.join('\n'));
    if (!normalized) return [];
    const lines = normalized
        .split('\n')
        .map(cleanLine)
        .filter(line => line.length >= 4);
    const out: string[] = [];
    for (const line of lines) {
        const parts = line.split(/(?<=[。！？.!?])\s+/).map(part => part.trim()).filter(Boolean);
        if (parts.length > 0) out.push(...parts);
        else out.push(line);
    }
    return out;
}

function extractDetailedLines(text: string): string[] {
    const withoutSystem = text
        .replace(/<!--\s*happy:system-prompt:start\s*-->[\s\S]*?<!--\s*happy:system-prompt:end\s*-->/g, '')
        .replace(/\r\n/g, '\n')
        .trim();
    if (!withoutSystem) return [];
    return withoutSystem
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);
}

function stripCodeFencesKeepContent(raw: string): string {
    return raw
        .replace(/<!--\s*happy:system-prompt:start\s*-->[\s\S]*?<!--\s*happy:system-prompt:end\s*-->/g, '')
        .replace(/^```[^\n]*\n?/gm, '')
        .replace(/\n?```$/gm, '')
        .replace(/\r\n/g, '\n')
        .trim();
}

function firstMeaningfulFallback(raw: string, maxChars: number): string {
    const literal = stripCodeFencesKeepContent(raw);
    if (!literal) return '';
    const firstLine = literal.split('\n').map(line => line.trim()).find(Boolean) ?? literal;
    return truncate(firstLine, maxChars);
}

/**
 * Builds editable balanced / compact / detailed summary variants from a side chat transcript.
 * Returns null when the transcript contains no user or non-thinking assistant text.
 */
export function buildSideChatSummaryVariants(messages: readonly Message[]): BringBackVariants | null {
    const chronological = [...messages].sort((a, b) => a.createdAt - b.createdAt);
    const userTexts: string[] = [];
    const agentTexts: string[] = [];

    for (const message of chronological) {
        if (message.kind === 'user-text') {
            const text = (message.displayText ?? message.text).trim();
            if (text) userTexts.push(text);
        } else if (message.kind === 'agent-text' && !message.isThinking) {
            const text = message.text.trim();
            if (text) agentTexts.push(text);
        }
    }

    if (agentTexts.length === 0 && userTexts.length === 0) return null;

    const latestAgent = agentTexts.at(-1) ?? '';
    const allAgentPoints = agentTexts.flatMap(extractSentences);
    const latestAgentPoints = extractSentences(latestAgent);
    const latestAgentLiteral = latestAgent ? stripCodeFencesKeepContent(latestAgent) : '';
    const latestAgentFirstLine = latestAgent ? firstMeaningfulFallback(latestAgent, 180) : '';
    // If the latest reply is code-only (non-empty literal content, no prose sentences),
    // do NOT fall back to stale earlier prose from previous turns (R3-P2-1).
    const latestReplyIsCodeOnly = latestAgent.length > 0 && latestAgentPoints.length === 0 && latestAgentLiteral.length > 0;
    const primarySource = latestReplyIsCodeOnly
        ? []
        : (latestAgentPoints.length > 0 ? latestAgentPoints : allAgentPoints);

    // Detailed: preserves concrete technical lines, paths, identifiers, code, and latest full steps
    const detailedParts: string[] = [];
    if (userTexts.length > 0) {
        const firstQuestion = truncate(cleanLine(stripMarkdownNoise(userTexts[0])) || firstMeaningfulFallback(userTexts[0], 180), 180);
        if (firstQuestion) detailedParts.push(`Q: ${firstQuestion}`);
    }
    const recentReplies = agentTexts.slice(-2);
    for (const reply of recentReplies) {
        const lines = extractDetailedLines(reply).slice(0, 12);
        if (lines.length > 0) detailedParts.push(lines.join('\n'));
    }
    const detailedFallbackSource = latestAgent || userTexts.at(-1) || '';
    const detailed = truncate(detailedParts.join('\n\n') || stripCodeFencesKeepContent(detailedFallbackSource), 1400);
    if (!detailed) return null;

    // Compact: prefer latest prose sentence, then latest literal/code reply fallback BEFORE
    // ever falling back to just the user question (R2-P2-2).
    const compactRaw = primarySource[0]
        || latestAgentFirstLine
        || cleanLine(stripMarkdownNoise(userTexts.at(-1) ?? ''))
        || firstMeaningfulFallback(userTexts.at(-1) ?? '', 180)
        || firstMeaningfulFallback(detailed, 180);
    const compact = truncate(compactRaw, 180);

    // Balanced: 3-5 concise bullets combining latest takeaways; when the latest reply is
    // code-only (primarySource empty), prefer literal code lines over question-only text (R2-P2-2).
    const balancedBullets: string[] = [];
    const seen = new Set<string>();
    const pushUnique = (line: string) => {
        const cleaned = truncate(cleanLine(line), 160);
        if (!cleaned || seen.has(cleaned)) return;
        seen.add(cleaned);
        balancedBullets.push(`• ${cleaned}`);
    };

    if (primarySource.length > 0) {
        if (userTexts.length > 0 && primarySource.length < 3) {
            const topic = extractSentences(userTexts[0])[0];
            if (topic) pushUnique(topic);
        }
        for (const point of primarySource) {
            if (balancedBullets.length >= 4) break;
            pushUnique(point);
        }
        if (balancedBullets.length < 2) {
            for (const point of allAgentPoints) {
                if (balancedBullets.length >= 4) break;
                pushUnique(point);
            }
        }
    }
    const balanced = truncate(
        balancedBullets.length > 0
            ? balancedBullets.join('\n')
            : (truncate(latestAgentLiteral, 640) || compact || detailed),
        640,
    );

    if (!balanced.trim() || !compact.trim() || !detailed.trim()) return null;
    return { balanced, compact, detailed };
}

/** Builds editable variants for bringing a single assistant reply back into the main chat. */
export function buildSingleReplyVariants(replyText: string): BringBackVariants | null {
    const trimmed = replyText.trim();
    if (!trimmed) return null;
    const detailed = truncate(extractDetailedLines(trimmed).join('\n'), 1400);
    if (!detailed) return null;
    const points = extractSentences(trimmed);
    const literalFallback = truncate(stripCodeFencesKeepContent(trimmed), 640) || truncate(detailed, 640);
    const compact = truncate(points[0] || cleanLine(stripMarkdownNoise(trimmed)) || firstMeaningfulFallback(trimmed, 180), 180) || truncate(literalFallback, 180);
    const balanced = points.length > 1
        ? truncate(points.slice(0, 4).map(point => `• ${truncate(point, 160)}`).join('\n'), 640)
        : truncate(stripMarkdownNoise(trimmed), 640) || literalFallback;
    if (!balanced.trim() || !compact.trim() || !detailed.trim()) return null;
    return { balanced, compact, detailed };
}
