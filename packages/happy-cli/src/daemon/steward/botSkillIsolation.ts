import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync, statSync, type Dirent } from 'node:fs';
import { chmod, lstat, mkdir, readdir, readFile, realpath, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import {
    StewardBotSkillNameSchema,
    normalizeStewardBotSkillScope,
    resolveBotSkillSelection,
    type GoalAuthorAgent,
    type StewardBotSkillInfo,
    type StewardBotSkillScope,
    type StewardBotSkillScopeMode,
} from '@slopus/happy-wire';
import { resolveCodexHome } from '@/codex/codexHome';
import { configuration } from '@/configuration';

export const BOT_SKILL_ISOLATION_ENV = 'HAPPY_BOT_SKILL_ISOLATION_JSON';

const MAX_SKILL_MD_BYTES = 64 * 1024;
const MAX_GLOBAL_PROMPT_BYTES = 32 * 1024;
const MAX_PRE_RULE_CHARS = 4_000;
const MAX_ASSEMBLED_RULES_CHARS = 12_000;
const MAX_PRE_RULE_PREVIEW_CHARS = 240;
const MAX_SCAN_DEPTH = 4;
const ISOLATION_DIR_PREFIX = 'bot-iso-';
const STALE_ISOLATION_AGE_MS = 24 * 60 * 60 * 1000;
const ANTIGRAVITY_EXCLUDED_CLI_ENTRIES = new Set([
    'skills',
    'plugins',
    'rules',
    'agents',
    'customizations',
    'agents.md',
    'gemini.md',
    'claude.md',
]);
const CODEX_ISOLATION_TOML_START = '# paws-bot-skill-isolation:start';
const CODEX_ISOLATION_TOML_END = '# paws-bot-skill-isolation:end';
const CODEX_EXCLUDED_MANAGED_ENTRIES = ['AGENTS.md', 'AGENTS.override.md', 'plugins', 'rules', 'skills'] as const;
const MAX_CODEX_DISABLE_SCAN_DEPTH = 8;

export function resolveBotSkillIsolationRootDir(happyHomeDir?: string): string {
    return resolve(join(happyHomeDir ?? configuration.happyHomeDir, 'bot-skill-isolation'));
}

export interface LocalSkillEntry {
    info: StewardBotSkillInfo;
    dirPath: string;
    skillMdPath: string;
    globalPreRule?: string;
}

export interface LocalSkillCatalog {
    totalSkills: number;
    skills: StewardBotSkillInfo[];
    entries: Map<string, LocalSkillEntry>;
}

export interface BotSkillIsolationRuntimeConfig {
    version: 1;
    agent: GoalAuthorAgent;
    mode: Exclude<StewardBotSkillScopeMode, 'inherit'>;
    isolationDir: string;
    effectiveSkills: string[];
    geminiDir?: string;
    codexHome?: string;
    /** False when reusing a daemon-managed CodexAccountLaunch home (happy-codex-home-*). */
    ownsCodexHome?: boolean;
    claudePluginDir?: string;
}

let consumedIsolation = false;
let launchIsolationConfig: BotSkillIsolationRuntimeConfig | null = null;

function isPathInsideRealDir(candidate: string, realRoot: string): boolean {
    const normalizedRoot = realRoot.endsWith('/') || realRoot.endsWith('\\') ? realRoot : `${realRoot}/`;
    const normalizedWinRoot = realRoot.endsWith('\\') ? realRoot : `${realRoot}\\`;
    return candidate.startsWith(normalizedRoot) || candidate.startsWith(normalizedWinRoot);
}

function validateIsolationConfigPaths(
    parsed: BotSkillIsolationRuntimeConfig,
    runtimeRootDir: string,
): BotSkillIsolationRuntimeConfig | null {
    try {
        if (!isAbsolute(parsed.isolationDir)) return null;
        const resolvedIso = resolve(parsed.isolationDir);
        if (!basename(resolvedIso).startsWith(ISOLATION_DIR_PREFIX)) return null;
        const isoInfo = lstatSync(resolvedIso);
        if (isoInfo.isSymbolicLink() || !isoInfo.isDirectory()) return null;
        const realRoot = realpathSync(resolve(runtimeRootDir));
        const realParent = realpathSync(dirname(resolvedIso));
        if (realParent !== realRoot) return null;
        const realIso = realpathSync(resolvedIso);

        if (parsed.geminiDir) {
            if (!isAbsolute(parsed.geminiDir)) return null;
            const realGemini = realpathSync(resolve(parsed.geminiDir));
            if (!isPathInsideRealDir(realGemini, realIso)) return null;
        }
        if (parsed.claudePluginDir) {
            if (!isAbsolute(parsed.claudePluginDir)) return null;
            const realPlugin = realpathSync(resolve(parsed.claudePluginDir));
            if (!isPathInsideRealDir(realPlugin, realIso)) return null;
        }
        if (parsed.codexHome) {
            if (!isAbsolute(parsed.codexHome)) return null;
            const resolvedCodexHome = resolve(parsed.codexHome);
            const codexInfo = lstatSync(resolvedCodexHome);
            if (codexInfo.isSymbolicLink() || !codexInfo.isDirectory()) return null;
            const realCodexHome = realpathSync(resolvedCodexHome);
            if (parsed.ownsCodexHome === false) {
                if (!basename(realCodexHome).startsWith('happy-codex-home-')) return null;
            } else if (!isPathInsideRealDir(realCodexHome, realIso)) {
                return null;
            }
        }
        return parsed;
    } catch {
        return null;
    }
}

/**
 * Consume the daemon-trusted bot skill isolation config once on worker startup
 * and immediately delete it from `process.env` before any child subprocesses spawn.
 */
export function consumeBotSkillIsolationConfig(runtimeRootDir?: string): BotSkillIsolationRuntimeConfig | null {
    if (!consumedIsolation) {
        consumedIsolation = true;
        const raw = process.env[BOT_SKILL_ISOLATION_ENV];
        delete process.env[BOT_SKILL_ISOLATION_ENV];
        if (typeof raw === 'string' && raw.trim() && raw.length <= 64_000) {
            try {
                const parsed = JSON.parse(raw) as Partial<BotSkillIsolationRuntimeConfig>;
                if (
                    parsed
                    && parsed.version === 1
                    && (parsed.agent === 'antigravity' || parsed.agent === 'codex' || parsed.agent === 'claude')
                    && (parsed.mode === 'only' || parsed.mode === 'none')
                    && typeof parsed.isolationDir === 'string'
                    && parsed.isolationDir.length > 0
                    && Array.isArray(parsed.effectiveSkills)
                ) {
                    const candidate: BotSkillIsolationRuntimeConfig = {
                        version: 1,
                        agent: parsed.agent,
                        mode: parsed.mode,
                        isolationDir: parsed.isolationDir,
                        effectiveSkills: parsed.effectiveSkills.filter((s): s is string => typeof s === 'string'),
                        ...(typeof parsed.geminiDir === 'string' ? { geminiDir: parsed.geminiDir } : {}),
                        ...(typeof parsed.codexHome === 'string' ? { codexHome: parsed.codexHome } : {}),
                        ...(typeof parsed.ownsCodexHome === 'boolean' ? { ownsCodexHome: parsed.ownsCodexHome } : {}),
                        ...(typeof parsed.claudePluginDir === 'string' ? { claudePluginDir: parsed.claudePluginDir } : {}),
                    };
                    launchIsolationConfig = validateIsolationConfigPaths(
                        candidate,
                        runtimeRootDir ?? resolveBotSkillIsolationRootDir(),
                    );
                } else {
                    launchIsolationConfig = null;
                }
            } catch {
                launchIsolationConfig = null;
            }
        } else {
            launchIsolationConfig = null;
        }
    }
    return launchIsolationConfig;
}

/** Read the already-consumed isolation config without reading or mutating process.env. */
export function getActiveBotSkillIsolationConfig(): BotSkillIsolationRuntimeConfig | null {
    return launchIsolationConfig;
}

/** Test-only helper to reset consumed isolation config between test cases. */
export function resetBotSkillIsolationConfigForTest(): void {
    consumedIsolation = false;
    launchIsolationConfig = null;
}

function readBoundedUtf8(filePath: string, maxBytes: number, expectedRootDir?: string): string | null {
    let fd: number | null = null;
    try {
        const linfo = lstatSync(filePath);
        if (linfo.isSymbolicLink() || !linfo.isFile() || linfo.size === 0 || linfo.size > maxBytes * 4) {
            return null;
        }
        if (expectedRootDir) {
            const realRoot = realpathSync(expectedRootDir);
            const realFile = realpathSync(filePath);
            if (!isPathInsideRealDir(realFile, realRoot)) {
                return null;
            }
        }
        const openFlags = constants.O_RDONLY
            | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
            | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0);
        fd = openSync(filePath, openFlags);
        const finfo = fstatSync(fd);
        if (!finfo.isFile() || finfo.size === 0 || finfo.size > maxBytes * 4) {
            return null;
        }
        const readLen = Math.min(finfo.size, maxBytes);
        const buf = Buffer.allocUnsafe(readLen);
        let offset = 0;
        while (offset < readLen) {
            const n = readSync(fd, buf, offset, readLen - offset, offset);
            if (n <= 0) break;
            offset += n;
        }
        return offset > 0 ? buf.subarray(0, offset).toString('utf8') : null;
    } catch {
        return null;
    } finally {
        if (fd !== null) {
            try { closeSync(fd); } catch { /* ignore */ }
        }
    }
}

function stripQuotes(raw: string): string {
    const trimmed = raw.trim();
    if (
        (trimmed.startsWith('"') && trimmed.endsWith('"'))
        || (trimmed.startsWith('\'') && trimmed.endsWith('\''))
    ) {
        return trimmed.slice(1, -1).trim();
    }
    return trimmed;
}

function parseSkillNameList(raw: string): string[] {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    const inner = trimmed.startsWith('[') && trimmed.endsWith(']')
        ? trimmed.slice(1, -1)
        : trimmed;
    const out: string[] = [];
    for (const part of inner.split(/[\s,]+/)) {
        const clean = stripQuotes(part);
        if (clean && StewardBotSkillNameSchema.safeParse(clean).success && !out.includes(clean)) {
            out.push(clean);
        }
    }
    return out;
}

interface ParsedFrontmatter {
    name?: string;
    description: string;
    requires: string[];
    governs: string[];
    body: string;
}

export function parseSkillFrontmatter(contents: string): ParsedFrontmatter {
    const result: ParsedFrontmatter = {
        description: '',
        requires: [],
        governs: [],
        body: contents,
    };
    if (!contents.startsWith('---')) {
        return result;
    }
    const endMatch = /\r?\n---(?=\r?\n|$)/.exec(contents.slice(3));
    if (!endMatch || endMatch.index === undefined) {
        return result;
    }
    const fmBlock = contents.slice(3, 3 + endMatch.index);
    result.body = contents.slice(3 + endMatch.index + endMatch[0].length);
    const lines = fmBlock.split(/\r?\n/);

    let currentKey: string | null = null;
    let multilineMode: 'folded' | 'literal' | 'list' | null = null;
    let buffer: string[] = [];

    const flush = () => {
        if (!currentKey) return;
        const key = currentKey.toLowerCase();
        if (multilineMode === 'list') {
            const values = buffer
                .map(v => stripQuotes(v))
                .filter(v => StewardBotSkillNameSchema.safeParse(v).success);
            if (key === 'requires' || key === 'depends_on' || key === 'dependson') {
                for (const v of values) if (!result.requires.includes(v)) result.requires.push(v);
            } else if (key === 'governs' || key === 'triggers_with' || key === 'triggerswith') {
                for (const v of values) if (!result.governs.includes(v)) result.governs.push(v);
            }
        } else if (multilineMode === 'folded' || multilineMode === 'literal') {
            const joined = multilineMode === 'folded'
                ? buffer.map(l => l.trim()).filter(Boolean).join(' ')
                : buffer.join('\n').trim();
            if (key === 'description') result.description = joined.slice(0, 600);
        }
        currentKey = null;
        multilineMode = null;
        buffer = [];
    };

    for (const line of lines) {
        if (currentKey && (line.startsWith(' ') || line.startsWith('\t'))) {
            const trimmed = line.trim();
            if (multilineMode === 'list' || trimmed.startsWith('- ')) {
                multilineMode = 'list';
                if (trimmed.startsWith('- ')) buffer.push(trimmed.slice(2).trim());
            } else {
                buffer.push(line.replace(/^\s+/, ''));
            }
            continue;
        }
        flush();
        const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
        if (!kv) continue;
        const key = kv[1].toLowerCase();
        const rawVal = kv[2].trim();
        if (rawVal === '>' || rawVal === '>-' || rawVal === '>+') {
            currentKey = key;
            multilineMode = 'folded';
            continue;
        }
        if (rawVal === '|' || rawVal === '|-' || rawVal === '|+') {
            currentKey = key;
            multilineMode = 'literal';
            continue;
        }
        if (rawVal === '') {
            if (['requires', 'depends_on', 'dependson', 'governs', 'triggers_with', 'triggerswith'].includes(key)) {
                currentKey = key;
                multilineMode = 'list';
            }
            continue;
        }
        if (key === 'name') {
            const clean = stripQuotes(rawVal);
            if (StewardBotSkillNameSchema.safeParse(clean).success) result.name = clean;
        } else if (key === 'description') {
            result.description = stripQuotes(rawVal).slice(0, 600);
        } else if (key === 'requires' || key === 'depends_on' || key === 'dependson') {
            for (const v of parseSkillNameList(rawVal)) {
                if (!result.requires.includes(v)) result.requires.push(v);
            }
        } else if (key === 'governs' || key === 'triggers_with' || key === 'triggerswith') {
            for (const v of parseSkillNameList(rawVal)) {
                if (!result.governs.includes(v)) result.governs.push(v);
            }
        }
    }
    flush();
    return result;
}

/**
 * Extract the reusable global pre-trigger rule block from `references/global-agents-prompt.md`
 * (convention used across OPS skills like `ego-ops`, `web-search-ops`, etc.).
 */
export function extractOpsGlobalPreRule(promptMarkdown: string): { full: string; preview: string } | null {
    const trimmed = promptMarkdown.trim();
    if (!trimmed) return null;

    // Prefer the fenced markdown block under `## 全局规则` / `## Global Rules`.
    const sectionIdx = trimmed.search(/^##\s+(?:全局规则|Global Rules?)/mi);
    const searchRegion = sectionIdx >= 0 ? trimmed.slice(sectionIdx) : trimmed;
    const fenceMatch = /```(?:markdown|md)?\s*\r?\n([\s\S]*?)```/i.exec(searchRegion);
    let extracted = (fenceMatch?.[1] ?? '').trim();
    if (!extracted && sectionIdx >= 0) {
        // Fallback: plain markdown body directly under `## 全局规则` up to the next `## ` heading.
        const afterHeading = searchRegion.replace(/^##[^\r\n]*\r?\n?/, '');
        const nextHeadingIdx = afterHeading.search(/^##\s+/m);
        extracted = (nextHeadingIdx >= 0 ? afterHeading.slice(0, nextHeadingIdx) : afterHeading).trim();
    }
    if (!extracted) return null;

    const full = extracted.length > MAX_PRE_RULE_CHARS
        ? `${extracted.slice(0, MAX_PRE_RULE_CHARS)}\n[...truncated]`
        : extracted;

    const plainLines = full
        .split(/\r?\n/)
        .map(line => line.replace(/^#+\s*/, '').replace(/^[-*]\s*/, '').trim())
        .filter(Boolean);
    const previewRaw = plainLines.slice(0, 2).join(' · ');
    const preview = previewRaw.length > MAX_PRE_RULE_PREVIEW_CHARS
        ? `${previewRaw.slice(0, MAX_PRE_RULE_PREVIEW_CHARS - 1)}…`
        : previewRaw;
    return { full, preview };
}

const NEGATIVE_LINE_PATTERN = /(?:不用于|不触发|不要用|无需调用|不替代|不再|并非|not for|do not use|don't use|instead of|never use)/i;
const POSITIVE_DEP_CUE = /(?:依赖|加载|调用|读取|先进入|先读|交给|遵循|委托|配合|require|depends on|load|invoke|read|via|delegate to|follow)/i;
const OPS_GOVERN_CUE = /(?:必须先(?:进入|读取)|先读取|实际控制.*同时加载|再加载|治理|govern|before any .* task)/i;

function inferBodyDependencies(
    skillName: string,
    body: string,
    globalPreRule: string | undefined,
    knownSkillNames: ReadonlySet<string>,
): { requires: string[]; governs: string[] } {
    const requires: string[] = [];
    const governs: string[] = [];
    const isOpsSkill = skillName.endsWith('-ops');
    const combinedText = globalPreRule ? `${body}\n${globalPreRule}` : body;

    // Inspect line by line so negative scope sentences never create false dependencies.
    const lines = combinedText.split(/\r?\n/).slice(0, 260);
    for (const line of lines) {
        if (!line.includes('`') || NEGATIVE_LINE_PATTERN.test(line)) continue;
        const hasDepCue = POSITIVE_DEP_CUE.test(line);
        const hasGovCue = isOpsSkill && OPS_GOVERN_CUE.test(line);
        if (!hasDepCue && !hasGovCue) continue;

        for (const match of line.matchAll(/`([a-zA-Z0-9][a-zA-Z0-9._:@-]{1,127})`/g)) {
            const candidate = match[1];
            if (candidate === skillName || !knownSkillNames.has(candidate)) continue;
            if (hasGovCue && !candidate.endsWith('-ops') && !governs.includes(candidate)) {
                governs.push(candidate);
            }
            if (hasDepCue && !requires.includes(candidate)) {
                requires.push(candidate);
            }
        }
    }
    return { requires, governs };
}

function defaultSkillRoots(homeDir: string): string[] {
    return [
        join(homeDir, '.agents', 'skills'),
        join(homeDir, '.codex', 'skills'),
        join(homeDir, '.claude', 'skills'),
        join(homeDir, '.gemini', 'skills'),
        join(homeDir, '.gemini', 'antigravity-cli', 'skills'),
    ];
}

function collectSkillDirs(root: string): Array<{ dirPath: string; skillMdPath: string }> {
    const found: Array<{ dirPath: string; skillMdPath: string }> = [];
    const seenRealDirs = new Set<string>();

    const visit = (dir: string, depth: number) => {
        if (depth > MAX_SCAN_DEPTH || !existsSync(dir)) return;
        let realDir: string;
        try {
            if (!statSync(dir).isDirectory()) return;
            realDir = realpathSync(dir);
        } catch {
            return;
        }
        if (seenRealDirs.has(realDir)) return;
        seenRealDirs.add(realDir);

        const skillMd = join(realDir, 'SKILL.md');
        try {
            if (existsSync(skillMd) && statSync(skillMd).isFile()) {
                found.push({ dirPath: realDir, skillMdPath: skillMd });
                return;
            }
        } catch {
            // Continue scanning children if SKILL.md is unreadable.
        }

        let entries: Dirent<string>[];
        try {
            entries = readdirSync(realDir, { withFileTypes: true, encoding: 'utf8' });
        } catch {
            return;
        }
        for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
            const child = join(realDir, entry.name);
            if (entry.isDirectory()) {
                visit(child, depth + 1);
            } else if (entry.isSymbolicLink()) {
                try {
                    if (statSync(child).isDirectory()) visit(child, depth + 1);
                } catch {
                    // Ignore broken symlinks.
                }
            }
        }
    };

    visit(root, 0);
    return found;
}

/**
 * Scan local machine skills across standard Agent / Codex / Claude / Gemini roots,
 * parse frontmatter + OPS global-agents-prompt rules, and infer deterministic
 * `requires` and `governs` edges.
 */
export function scanLocalSkillCatalog(opts?: {
    homeDir?: string;
    roots?: readonly string[];
}): LocalSkillCatalog {
    const homeDir = resolve(opts?.homeDir ?? os.homedir());
    const roots = opts?.roots ? opts.roots.map(r => resolve(r)) : defaultSkillRoots(homeDir);

    const rawRecords = new Map<string, {
        name: string;
        dirPath: string;
        skillMdPath: string;
        parsed: ParsedFrontmatter;
        globalPreRule?: string;
        globalPreRulePreview?: string;
    }>();

    for (const root of roots) {
        for (const item of collectSkillDirs(root)) {
            const contents = readBoundedUtf8(item.skillMdPath, MAX_SKILL_MD_BYTES, item.dirPath);
            if (!contents) continue;
            const parsed = parseSkillFrontmatter(contents);
            const fallbackDirName = basename(item.dirPath);
            const skillName = parsed.name
                ?? (StewardBotSkillNameSchema.safeParse(fallbackDirName).success ? fallbackDirName : null);
            if (!skillName || rawRecords.has(skillName)) continue;

            let globalPreRule: string | undefined;
            let globalPreRulePreview: string | undefined;
            const globalPromptPath = join(item.dirPath, 'references', 'global-agents-prompt.md');
            const globalPromptRaw = readBoundedUtf8(globalPromptPath, MAX_GLOBAL_PROMPT_BYTES, item.dirPath);
            if (globalPromptRaw) {
                const extracted = extractOpsGlobalPreRule(globalPromptRaw);
                if (extracted) {
                    globalPreRule = extracted.full;
                    globalPreRulePreview = extracted.preview;
                }
            }

            rawRecords.set(skillName, {
                name: skillName,
                dirPath: item.dirPath,
                skillMdPath: item.skillMdPath,
                parsed,
                globalPreRule,
                globalPreRulePreview,
            });
        }
    }

    const knownNames = new Set(rawRecords.keys());
    const entries = new Map<string, LocalSkillEntry>();
    const skills: StewardBotSkillInfo[] = [];

    for (const rec of rawRecords.values()) {
        const inferred = inferBodyDependencies(rec.name, rec.parsed.body, rec.globalPreRule, knownNames);
        const requires = Array.from(new Set([...rec.parsed.requires, ...inferred.requires]))
            .filter(dep => dep !== rec.name)
            .sort((a, b) => a.localeCompare(b))
            .slice(0, 50);
        const governs = Array.from(new Set([...rec.parsed.governs, ...inferred.governs]))
            .filter(target => target !== rec.name)
            .sort((a, b) => a.localeCompare(b))
            .slice(0, 50);

        const info: StewardBotSkillInfo = {
            name: rec.name,
            description: rec.parsed.description,
            requires,
            governs,
            hasGlobalPreRule: Boolean(rec.globalPreRule),
            ...(rec.globalPreRulePreview ? { globalPreRulePreview: rec.globalPreRulePreview } : {}),
        };
        entries.set(rec.name, {
            info,
            dirPath: rec.dirPath,
            skillMdPath: rec.skillMdPath,
            ...(rec.globalPreRule ? { globalPreRule: rec.globalPreRule } : {}),
        });
        skills.push(info);
    }

    skills.sort((a, b) => a.name.localeCompare(b.name));
    return {
        totalSkills: skills.length,
        skills,
        entries,
    };
}

/**
 * Assemble the OPS pre-trigger and experience write-back rule blocks ONLY for skills
 * present in an isolated Bot's resolved whitelist.
 */
export function assembleBotSkillRulesPrompt(input: {
    skillScope?: StewardBotSkillScope | null;
    homeDir?: string;
    roots?: readonly string[];
}): { mode: StewardBotSkillScopeMode; effectiveSkills: string[]; rulesPrompt: string | null } {
    const scope = normalizeStewardBotSkillScope(input.skillScope);
    if (scope.mode === 'inherit') {
        return { mode: 'inherit', effectiveSkills: [], rulesPrompt: null };
    }
    if (scope.mode === 'none') {
        return {
            mode: 'none',
            effectiveSkills: [],
            rulesPrompt: [
                '<steward-skill-isolation mode="none" skills="">',
                'Skill hard isolation is active (mode=none): global host skills are disabled for this session. Rely on your SOUL.md and built-in reasoning/tools only.',
                '</steward-skill-isolation>',
            ].join('\n'),
        };
    }

    const catalog = scanLocalSkillCatalog({ homeDir: input.homeDir, roots: input.roots });
    const resolved = resolveBotSkillSelection(scope.allow, catalog.skills);
    const sections: string[] = [];
    let totalChars = 0;

    for (const skillName of resolved.effectiveSkills) {
        const entry = catalog.entries.get(skillName);
        if (!entry?.globalPreRule) continue;
        const sanitizedRule = entry.globalPreRule.replace(
            /<\/(steward-skill-rules|steward-skill-isolation|paws-steward-bot)\s*>/gi,
            '<\\/$1>',
        );
        const block = `### [${skillName}] 自动装配前置规则\n${sanitizedRule}`;
        if (totalChars + block.length > MAX_ASSEMBLED_RULES_CHARS) break;
        sections.push(block);
        totalChars += block.length;
    }

    const lines: string[] = [
        `<steward-skill-isolation mode="only" skills="${resolved.effectiveSkills.join(',')}">`,
        `Skill hard isolation is active: only the ${resolved.effectiveSkills.length} whitelisted skill(s) above are mounted for this Bot (all other global host skills are hidden).`,
        'Mounted skills reference the shared global skill library directly; verified OPS experience updates write back to the shared source of truth.',
    ];
    if (sections.length > 0) {
        lines.push('', '<steward-skill-rules>', ...sections, '</steward-skill-rules>');
    }
    lines.push('</steward-skill-isolation>');
    return {
        mode: 'only',
        effectiveSkills: resolved.effectiveSkills,
        rulesPrompt: lines.join('\n'),
    };
}

function safeMountDirName(skillName: string): string {
    if (/^[a-zA-Z0-9._-]+$/.test(skillName)) {
        return skillName;
    }
    const sanitized = skillName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const suffix = createHash('sha256').update(skillName).digest('hex').slice(0, 8);
    return `${sanitized}-${suffix}`;
}

async function linkDirOrCopy(source: string, dest: string): Promise<void> {
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(source, dest, linkType);
}

async function pathExists(target: string): Promise<boolean> {
    try {
        await lstat(target);
        return true;
    } catch {
        return false;
    }
}

/**
 * Recursively collect every host `SKILL.md` path under `~/.agents/skills`, `~/.codex/skills`,
 * and `sourceCodexHome/skills` whose resolved skill directory is NOT in `allowedRealDirs`.
 * Codex CLI natively scans `$HOME/.agents/skills` regardless of `CODEX_HOME`, so disabling
 * non-whitelisted entries via `[[skills.config]]` in the isolated `config.toml` prevents host
 * skills from leaking without altering `HOME` or any host-global files.
 */
function collectDisabledCodexSkillPaths(input: {
    homeDir: string;
    sourceCodexHome: string;
    allowedRealDirs: ReadonlySet<string>;
}): string[] {
    const disabledPaths = new Set<string>();
    const visitedDirs = new Set<string>();

    const walk = (dir: string, depth: number): void => {
        if (depth > MAX_CODEX_DISABLE_SCAN_DEPTH) return;
        let realDir: string;
        try {
            realDir = realpathSync(dir);
        } catch {
            return;
        }
        if (visitedDirs.has(realDir)) return;
        visitedDirs.add(realDir);
        if (input.allowedRealDirs.has(realDir)) return;

        let entries: Dirent[];
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            if (entry.name === '.git' || entry.name === 'node_modules') continue;
            const fullPath = join(dir, entry.name);
            if (entry.name === 'SKILL.md') {
                try {
                    if (statSync(fullPath).isFile()) {
                        disabledPaths.add(fullPath);
                        try {
                            disabledPaths.add(realpathSync(fullPath));
                        } catch {
                            // Keep raw path when realpath fails.
                        }
                    }
                } catch {
                    // Ignore broken symlink or unreadable file.
                }
                continue;
            }
            if (entry.isDirectory() || entry.isSymbolicLink()) {
                try {
                    if (statSync(fullPath).isDirectory()) {
                        walk(fullPath, depth + 1);
                    }
                } catch {
                    // Ignore broken symlink or inaccessible directory.
                }
            }
        }
    };

    const roots = [
        join(input.homeDir, '.agents', 'skills'),
        join(input.homeDir, '.codex', 'skills'),
        join(input.sourceCodexHome, 'skills'),
    ];
    for (const root of roots) {
        if (existsSync(root)) {
            walk(root, 0);
        }
    }
    return Array.from(disabledPaths).sort((a, b) => a.localeCompare(b));
}

function stripManagedCodexIsolationBlock(toml: string): string {
    const startIdx = toml.indexOf(CODEX_ISOLATION_TOML_START);
    if (startIdx < 0) return toml;
    const endIdx = toml.indexOf(CODEX_ISOLATION_TOML_END, startIdx);
    if (endIdx < 0) {
        return toml.slice(0, startIdx).trimEnd();
    }
    const before = toml.slice(0, startIdx).trimEnd();
    const after = toml.slice(endIdx + CODEX_ISOLATION_TOML_END.length).trimStart();
    if (!before) return after;
    if (!after) return before;
    return `${before}\n\n${after}`;
}

async function writeCodexSkillIsolationConfigToml(
    codexHome: string,
    disabledPaths: readonly string[],
): Promise<void> {
    const configPath = join(codexHome, 'config.toml');
    let existing = '';
    let isSymlink = false;
    try {
        const info = await lstat(configPath);
        isSymlink = info.isSymbolicLink();
        existing = await readFile(configPath, 'utf8').catch(() => '');
    } catch {
        // Fresh config.toml when source did not have one.
    }

    // Never write through a symlink back into host `~/.codex/config.toml`.
    if (isSymlink) {
        await unlink(configPath).catch(() => undefined);
    }

    const base = stripManagedCodexIsolationBlock(existing).trimEnd();
    const lines: string[] = [];
    if (base) lines.push(base, '');
    if (disabledPaths.length > 0) {
        lines.push(CODEX_ISOLATION_TOML_START);
        for (const skillMdPath of disabledPaths) {
            lines.push('[[skills.config]]');
            lines.push(`path = ${JSON.stringify(skillMdPath)}`);
            lines.push('enabled = false');
        }
        lines.push(CODEX_ISOLATION_TOML_END);
    }
    const nextContent = lines.length > 0 ? `${lines.join('\n')}\n` : '';
    await writeFile(configPath, nextContent, { mode: 0o600 });
}

/**
 * Provision an isolated per-session engine directory so the spawned worker ONLY sees
 * the Bot's resolved skill whitelist (or zero skills for `mode="none"`), completely
 * blocking all other host global skills while preserving engine authentication.
 */
export async function prepareBotSkillIsolationRuntime(input: {
    agent: GoalAuthorAgent;
    skillScope?: StewardBotSkillScope | null;
    runtimeRootDir: string;
    homeDir?: string;
    skillRoots?: readonly string[];
    sourceCodexHome?: string;
    /** When reusing a daemon-managed CodexAccountLaunch home, mount skills directly inside it without duplicating auth.json. */
    existingCodexHome?: string;
}): Promise<BotSkillIsolationRuntimeConfig | null> {
    const scope = normalizeStewardBotSkillScope(input.skillScope);
    if (scope.mode === 'inherit') return null;

    const homeDir = resolve(input.homeDir ?? os.homedir());
    const catalog = scanLocalSkillCatalog({ homeDir, roots: input.skillRoots });
    const effectiveSkills = scope.mode === 'only'
        ? resolveBotSkillSelection(scope.allow, catalog.skills).effectiveSkills
        : [];

    const rootDir = resolve(input.runtimeRootDir);
    await mkdir(rootDir, { recursive: true, mode: 0o700 });
    const isolationDir = join(rootDir, `${ISOLATION_DIR_PREFIX}${randomUUID()}`);
    await mkdir(isolationDir, { recursive: true, mode: 0o700 });
    await chmod(isolationDir, 0o700);

    try {
        if (input.agent === 'antigravity') {
            const geminiDir = join(isolationDir, 'gemini');
            const configDir = join(geminiDir, 'config');
            const agyDir = join(geminiDir, 'antigravity-cli');
            const skillsMountDir = join(geminiDir, 'skills-mount');
            await mkdir(configDir, { recursive: true, mode: 0o700 });
            await mkdir(agyDir, { recursive: true, mode: 0o700 });
            await mkdir(skillsMountDir, { recursive: true, mode: 0o700 });

            // Preserve native Antigravity login, model catalog cache, and conversation storage while
            // explicitly excluding host `skills/`, `plugins/`, `rules/`, `agents/`, and global `.md` files.
            const realAgyDir = join(homeDir, '.gemini', 'antigravity-cli');
            if (await pathExists(realAgyDir)) {
                const entries = await readdir(realAgyDir, { withFileTypes: true }).catch(() => []);
                for (const entry of entries) {
                    if (ANTIGRAVITY_EXCLUDED_CLI_ENTRIES.has(entry.name.toLowerCase())) continue;
                    const src = join(realAgyDir, entry.name);
                    const dst = join(agyDir, entry.name);
                    try {
                        if (entry.isDirectory()) {
                            await linkDirOrCopy(src, dst);
                        } else {
                            await symlink(src, dst);
                        }
                    } catch {
                        // Ignore race or broken host entry.
                    }
                }
            }
            const realMcpConfig = join(homeDir, '.gemini', 'config', 'mcp_config.json');
            if (await pathExists(realMcpConfig)) {
                await symlink(realMcpConfig, join(configDir, 'mcp_config.json'));
            }

            let mountedCount = 0;
            for (const skillName of effectiveSkills) {
                const entry = catalog.entries.get(skillName);
                if (!entry) continue;
                const dest = join(skillsMountDir, safeMountDirName(skillName));
                if (!(await pathExists(dest))) {
                    await linkDirOrCopy(entry.dirPath, dest);
                    mountedCount++;
                }
            }

            const skillsJson = mountedCount > 0
                ? { entries: [{ path: skillsMountDir }] }
                : { entries: [] };
            await writeFile(join(configDir, 'skills.json'), JSON.stringify(skillsJson, null, 2), { mode: 0o600 });

            return {
                version: 1,
                agent: 'antigravity',
                mode: scope.mode,
                isolationDir,
                effectiveSkills,
                geminiDir,
            };
        }

        if (input.agent === 'codex') {
            const sourceHome = input.sourceCodexHome
                ? resolve(input.sourceCodexHome)
                : resolveCodexHome({ homeDir });
            const allowedRealDirs = new Set<string>();
            for (const skillName of effectiveSkills) {
                const entry = catalog.entries.get(skillName);
                if (!entry) continue;
                try {
                    allowedRealDirs.add(realpathSync(entry.dirPath));
                } catch {
                    allowedRealDirs.add(resolve(entry.dirPath));
                }
            }
            const disabledHostSkillPaths = collectDisabledCodexSkillPaths({
                homeDir,
                sourceCodexHome: sourceHome,
                allowedRealDirs,
            });

            if (input.existingCodexHome) {
                // Bound Codex account (`happy-codex-home-*`): keep the single authoritative CODEX_HOME
                // so OAuth token refresh, credential recovery, rollout resume, and usage attribution stay intact,
                // while stripping inherited host rule/skill symlinks and materializing a private config.toml.
                const managedCodexHome = resolve(input.existingCodexHome);
                for (const excluded of CODEX_EXCLUDED_MANAGED_ENTRIES) {
                    await rm(join(managedCodexHome, excluded), { recursive: true, force: true }).catch(() => undefined);
                }
                const skillsDir = join(managedCodexHome, 'skills');
                await mkdir(skillsDir, { recursive: true, mode: 0o700 });
                for (const skillName of effectiveSkills) {
                    const entry = catalog.entries.get(skillName);
                    if (!entry) continue;
                    const dest = join(skillsDir, safeMountDirName(skillName));
                    if (!(await pathExists(dest))) {
                        await linkDirOrCopy(entry.dirPath, dest);
                    }
                }
                await writeCodexSkillIsolationConfigToml(managedCodexHome, disabledHostSkillPaths);
                return {
                    version: 1,
                    agent: 'codex',
                    mode: scope.mode,
                    isolationDir,
                    effectiveSkills,
                    codexHome: managedCodexHome,
                    ownsCodexHome: false,
                };
            }

            const codexHome = join(isolationDir, 'codex-home');
            const skillsDir = join(codexHome, 'skills');
            await mkdir(skillsDir, { recursive: true, mode: 0o700 });

            if (await pathExists(sourceHome)) {
                const entries = await readdir(sourceHome, { withFileTypes: true }).catch(() => []);
                for (const entry of entries) {
                    // Inherit regular non-symlink auth + config files only; deliberately skip `skills`, `plugins`,
                    // and global `AGENTS.md` so unrelated global OPS rules and skills cannot leak into this Bot.
                    if (
                        entry.isFile()
                        && (entry.name === 'auth.json' || entry.name === 'config.toml' || entry.name.endsWith('.config.toml'))
                    ) {
                        const src = join(sourceHome, entry.name);
                        const dst = join(codexHome, entry.name);
                        try {
                            const content = await readFile(src);
                            await writeFile(dst, content, { mode: 0o600, flag: 'wx' });
                        } catch {
                            // Ignore unreadable optional config files.
                        }
                    }
                }
                // Preserve local-login thread rollouts across `--resume` without copying history into temp dirs.
                const sourceSessionsDir = join(sourceHome, 'sessions');
                try {
                    await mkdir(sourceSessionsDir, { recursive: true, mode: 0o700 });
                    const sessInfo = await lstat(sourceSessionsDir);
                    if (!sessInfo.isSymbolicLink() && sessInfo.isDirectory()) {
                        await linkDirOrCopy(sourceSessionsDir, join(codexHome, 'sessions'));
                    }
                } catch {
                    // Best-effort rollout preservation.
                }
            }

            for (const skillName of effectiveSkills) {
                const entry = catalog.entries.get(skillName);
                if (!entry) continue;
                const dest = join(skillsDir, safeMountDirName(skillName));
                if (!(await pathExists(dest))) {
                    await linkDirOrCopy(entry.dirPath, dest);
                }
            }
            await writeCodexSkillIsolationConfigToml(codexHome, disabledHostSkillPaths);

            return {
                version: 1,
                agent: 'codex',
                mode: scope.mode,
                isolationDir,
                effectiveSkills,
                codexHome,
                ownsCodexHome: true,
            };
        }

        // Claude Code: disable global setting sources (`settingSources: []`) and optionally
        // mount a single local plugin containing symlinks to ONLY the whitelisted skills.
        let claudePluginDir: string | undefined;
        if (effectiveSkills.length > 0) {
            const pluginDir = join(isolationDir, 'claude-plugin');
            const pluginMetaDir = join(pluginDir, '.claude-plugin');
            const pluginSkillsDir = join(pluginDir, 'skills');
            await mkdir(pluginMetaDir, { recursive: true, mode: 0o700 });
            await mkdir(pluginSkillsDir, { recursive: true, mode: 0o700 });
            await writeFile(
                join(pluginMetaDir, 'plugin.json'),
                JSON.stringify({ name: 'paws-bot-skills', version: '1.0.0' }, null, 2),
                { mode: 0o600 },
            );

            let mountedCount = 0;
            for (const skillName of effectiveSkills) {
                const entry = catalog.entries.get(skillName);
                if (!entry) continue;
                const dest = join(pluginSkillsDir, safeMountDirName(skillName));
                if (!(await pathExists(dest))) {
                    await linkDirOrCopy(entry.dirPath, dest);
                    mountedCount++;
                }
            }
            if (mountedCount > 0) {
                claudePluginDir = pluginDir;
            }
        }

        return {
            version: 1,
            agent: 'claude',
            mode: scope.mode,
            isolationDir,
            effectiveSkills,
            ...(claudePluginDir ? { claudePluginDir } : {}),
        };
    } catch (error) {
        await rm(isolationDir, { recursive: true, force: true }).catch(() => undefined);
        throw error;
    }
}

export async function cleanupBotSkillIsolationDir(
    isolationDir: string | null | undefined,
    runtimeRootDir?: string,
): Promise<void> {
    if (!isolationDir || !isAbsolute(isolationDir)) return;
    const resolvedDir = resolve(isolationDir);
    if (!basename(resolvedDir).startsWith(ISOLATION_DIR_PREFIX)) return;
    try {
        const info = await lstat(resolvedDir);
        if (info.isSymbolicLink() || !info.isDirectory()) return;
        const resolvedRoot = resolve(runtimeRootDir ?? resolveBotSkillIsolationRootDir());
        const [realRoot, realParent] = await Promise.all([
            realpath(resolvedRoot),
            realpath(dirname(resolvedDir)),
        ]);
        if (realParent !== realRoot) return;
        await rm(resolvedDir, { recursive: true, force: true });
    } catch {
        // Ignore already-deleted or unverifiable paths.
    }
}

export async function cleanupStaleBotSkillIsolationDirs(runtimeRootDir: string, maxAgeMs = STALE_ISOLATION_AGE_MS): Promise<void> {
    const resolvedRoot = resolve(runtimeRootDir);
    let entries;
    try {
        entries = await readdir(resolvedRoot, { withFileTypes: true });
    } catch {
        return;
    }
    const cutoff = Date.now() - maxAgeMs;
    for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.startsWith(ISOLATION_DIR_PREFIX)) continue;
        const target = join(resolvedRoot, entry.name);
        try {
            const info = await stat(target);
            if (info.mtimeMs < cutoff) {
                await rm(target, { recursive: true, force: true }).catch(() => undefined);
            }
        } catch {
            // Ignore race with concurrent deletion.
        }
    }
}
