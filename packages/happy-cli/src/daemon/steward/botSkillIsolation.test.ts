import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveBotSkillSelection } from '@slopus/happy-wire';
import {
    BOT_SKILL_ISOLATION_ENV,
    assembleBotSkillRulesPrompt,
    cleanupBotSkillIsolationDir,
    consumeBotSkillIsolationConfig,
    extractOpsGlobalPreRule,
    parseSkillFrontmatter,
    prepareBotSkillIsolationRuntime,
    resetBotSkillIsolationConfigForTest,
    scanLocalSkillCatalog,
} from './botSkillIsolation';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

afterEach(async () => {
    delete process.env[BOT_SKILL_ISOLATION_ENV];
    resetBotSkillIsolationConfigForTest();
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()!;
        await rm(dir, { recursive: true, force: true });
    }
});

describe('botSkillIsolation', () => {
    it('parses frontmatter requires/governs and extracts OPS global pre-rule blocks', () => {
        const parsed = parseSkillFrontmatter([
            '---',
            'name: my-research',
            'description: >-',
            '  Deep browser research workflow',
            '  with OPS write-back.',
            'requires: [ego-browser, web-search-ops]',
            'governs:',
            '  - custom-target',
            '---',
            '',
            '# Body',
        ].join('\n'));
        expect(parsed.name).toBe('my-research');
        expect(parsed.description).toBe('Deep browser research workflow with OPS write-back.');
        expect(parsed.requires).toEqual(['ego-browser', 'web-search-ops']);
        expect(parsed.governs).toEqual(['custom-target']);

        const rule = extractOpsGlobalPreRule([
            '# Installer',
            '## 全局规则',
            '```markdown',
            '## 浏览器网页操作：先读取 ego-ops',
            '只要涉及浏览器操作，先读取 ego-ops 并回写经验。',
            '```',
        ].join('\n'));
        expect(rule?.full).toContain('先读取 ego-ops');
        expect(rule?.preview).toContain('浏览器网页操作');
    });

    it('scans local skills, infers OPS governance (ego-browser -> ego-ops), and skips negative mentions', async () => {
        const home = await makeTempDir('paws-skill-home-');
        const skillsRoot = join(home, '.agents', 'skills');
        await mkdir(join(skillsRoot, 'ego-browser'), { recursive: true });
        await mkdir(join(skillsRoot, 'ego-ops', 'references'), { recursive: true });
        await mkdir(join(skillsRoot, 'my-scraper'), { recursive: true });
        await mkdir(join(skillsRoot, 'android-ops'), { recursive: true });

        await writeFile(join(skillsRoot, 'ego-browser', 'SKILL.md'), '---\nname: ego-browser\ndescription: Browser automation\n---\n# ego-browser\n');
        await writeFile(
            join(skillsRoot, 'ego-ops', 'SKILL.md'),
            '---\nname: ego-ops\ndescription: Browser OPS\n---\n任何网页操作都必须先进入本 Skill，再加载 `ego-browser` 执行。\n',
        );
        await writeFile(
            join(skillsRoot, 'ego-ops', 'references', 'global-agents-prompt.md'),
            '## 全局规则\n```markdown\n## 浏览器网页操作：先读取 ego-ops\n实际控制浏览器前，同时加载并遵循 `ego-browser`。\n```\n',
        );
        await writeFile(
            join(skillsRoot, 'my-scraper', 'SKILL.md'),
            '---\nname: my-scraper\ndescription: Scraper\nrequires: [ego-browser]\n---\n不要用 `android-ops` 替代。\n',
        );
        await writeFile(
            join(skillsRoot, 'android-ops', 'SKILL.md'),
            '---\nname: android-ops\ndescription: Android\n---\n# android-ops\n',
        );

        const catalog = scanLocalSkillCatalog({ homeDir: home });
        expect(catalog.totalSkills).toBe(4);
        const egoOps = catalog.skills.find(s => s.name === 'ego-ops');
        expect(egoOps?.governs).toContain('ego-browser');
        expect(egoOps?.hasGlobalPreRule).toBe(true);

        const scraper = catalog.skills.find(s => s.name === 'my-scraper');
        expect(scraper?.requires).toEqual(['ego-browser']);
        expect(scraper?.requires).not.toContain('android-ops');

        const resolved = resolveBotSkillSelection(['my-scraper'], catalog.skills);
        expect(resolved.effectiveSkills).toEqual(['my-scraper', 'ego-browser', 'ego-ops']);
        expect(resolved.autoAdded).toEqual([
            { name: 'ego-browser', reason: 'required-by', by: 'my-scraper' },
            { name: 'ego-ops', reason: 'governs', by: 'ego-browser' },
        ]);

        const assembled = assembleBotSkillRulesPrompt({
            skillScope: { mode: 'only', allow: ['my-scraper'] },
            homeDir: home,
        });
        expect(assembled.effectiveSkills).toEqual(['my-scraper', 'ego-browser', 'ego-ops']);
        expect(assembled.rulesPrompt).toContain('<steward-skill-rules>');
        expect(assembled.rulesPrompt).toContain('先读取 ego-ops');
        expect(assembled.rulesPrompt).not.toContain('android-ops');
    });

    it('provisions isolated runtimes for antigravity, codex, and claude without leaking unrelated skills or global AGENTS.md', async () => {
        const home = await makeTempDir('paws-iso-home-');
        const runtimeRoot = await makeTempDir('paws-iso-runtime-');
        const skillsRoot = join(home, '.agents', 'skills');
        await mkdir(join(skillsRoot, 'ego-browser'), { recursive: true });
        await mkdir(join(skillsRoot, 'ego-ops'), { recursive: true });
        await mkdir(join(skillsRoot, 'secret-other'), { recursive: true });
        await writeFile(join(skillsRoot, 'ego-browser', 'SKILL.md'), '---\nname: ego-browser\ndescription: Browser\n---\n');
        await writeFile(join(skillsRoot, 'ego-ops', 'SKILL.md'), '---\nname: ego-ops\ndescription: OPS\ngoverns: [ego-browser]\n---\n');
        await writeFile(join(skillsRoot, 'secret-other', 'SKILL.md'), '---\nname: secret-other\ndescription: Unrelated\n---\n');

        // Fake ~/.gemini and ~/.codex auth/config (including host skills inside ~/.gemini/antigravity-cli/skills that must be excluded)
        await mkdir(join(home, '.gemini', 'antigravity-cli', 'skills', 'secret-agy-skill'), { recursive: true });
        await writeFile(join(home, '.gemini', 'antigravity-cli', 'skills', 'secret-agy-skill', 'SKILL.md'), '---\nname: secret-agy-skill\n---\n');
        await writeFile(join(home, '.gemini', 'antigravity-cli', 'jetski_state.pbtxt'), 'auth_state: ok\n');
        await writeFile(join(home, '.gemini', 'antigravity-cli', 'AGENTS.md'), '# Host agy rules that must not leak\n');
        await mkdir(join(home, '.gemini', 'config'), { recursive: true });
        await writeFile(join(home, '.gemini', 'config', 'mcp_config.json'), '{}');
        await mkdir(join(home, '.codex', 'skills', 'secret-other'), { recursive: true });
        await mkdir(join(home, '.codex', 'sessions'), { recursive: true });
        await writeFile(join(home, '.codex', 'auth.json'), '{"token":"ok"}');
        await writeFile(join(home, '.codex', 'config.toml'), 'model = "gpt-6.3-astra"\n');
        await writeFile(join(home, '.codex', 'AGENTS.md'), '# Global OPS rules that must not leak\n');

        // 1. Antigravity: real antigravity-cli dir preserving auth state while excluding host skills & AGENTS.md
        const agy = await prepareBotSkillIsolationRuntime({
            agent: 'antigravity',
            skillScope: { mode: 'only', allow: ['ego-browser'] },
            runtimeRootDir: runtimeRoot,
            homeDir: home,
        });
        expect(agy?.effectiveSkills).toEqual(['ego-browser', 'ego-ops']);
        expect(agy?.geminiDir).toBeTruthy();
        const skillsJson = JSON.parse(await readFile(join(agy!.geminiDir!, 'config', 'skills.json'), 'utf8'));
        expect(skillsJson.entries).toHaveLength(1);
        expect((await lstat(join(agy!.geminiDir!, 'antigravity-cli'))).isDirectory()).toBe(true);
        expect((await lstat(join(agy!.geminiDir!, 'antigravity-cli'))).isSymbolicLink()).toBe(false);
        expect((await lstat(join(agy!.geminiDir!, 'antigravity-cli', 'jetski_state.pbtxt'))).isSymbolicLink()).toBe(true);
        await expect(lstat(join(agy!.geminiDir!, 'antigravity-cli', 'skills'))).rejects.toThrow();
        await expect(lstat(join(agy!.geminiDir!, 'antigravity-cli', 'AGENTS.md'))).rejects.toThrow();
        expect((await lstat(join(agy!.geminiDir!, 'skills-mount', 'ego-browser'))).isSymbolicLink()).toBe(true);
        expect((await lstat(join(agy!.geminiDir!, 'skills-mount', 'ego-ops'))).isSymbolicLink()).toBe(true);
        await expect(lstat(join(agy!.geminiDir!, 'skills-mount', 'secret-other'))).rejects.toThrow();

        // 2a. Codex local-login: copies auth.json/config.toml safely, preserves sessions symlink for resume,
        // excludes AGENTS.md & unrelated skills, AND disables non-whitelisted host skills in config.toml.
        await mkdir(join(skillsRoot, 'nested-parent', 'references', 'deep-subskill'), { recursive: true });
        await writeFile(
            join(skillsRoot, 'nested-parent', 'references', 'deep-subskill', 'SKILL.md'),
            '---\nname: deep-subskill\ndescription: Nested subskill\n---\n',
        );
        const codex = await prepareBotSkillIsolationRuntime({
            agent: 'codex',
            skillScope: { mode: 'only', allow: ['ego-browser'] },
            runtimeRootDir: runtimeRoot,
            homeDir: home,
        });
        expect(codex?.codexHome).toBeTruthy();
        expect(codex?.ownsCodexHome).toBe(true);
        expect(await readFile(join(codex!.codexHome!, 'auth.json'), 'utf8')).toBe('{"token":"ok"}');
        expect((await lstat(join(codex!.codexHome!, 'sessions'))).isSymbolicLink()).toBe(true);
        expect((await lstat(join(codex!.codexHome!, 'skills', 'ego-ops'))).isSymbolicLink()).toBe(true);
        await expect(lstat(join(codex!.codexHome!, 'skills', 'secret-other'))).rejects.toThrow();
        await expect(lstat(join(codex!.codexHome!, 'AGENTS.md'))).rejects.toThrow();
        const codexConfig = await readFile(join(codex!.codexHome!, 'config.toml'), 'utf8');
        expect(codexConfig).toContain('model = "gpt-6.3-astra"');
        expect(codexConfig).toContain('[[skills.config]]');
        expect(codexConfig).toContain('secret-other');
        expect(codexConfig).toContain('deep-subskill');
        expect(codexConfig).not.toContain('ego-ops');
        expect(codexConfig).not.toContain('ego-browser');

        // 2b. Codex bound account (existingCodexHome): mounts skills inside happy-codex-home-* without
        // duplicating auth.json, breaks inherited config.toml/AGENTS.md symlinks without touching host ~/.codex/.
        const managedCodexHome = await makeTempDir('happy-codex-home-');
        await writeFile(join(managedCodexHome, 'auth.json'), '{"bound":"token"}');
        await symlink(join(home, '.codex', 'config.toml'), join(managedCodexHome, 'config.toml'));
        await symlink(join(home, '.codex', 'AGENTS.md'), join(managedCodexHome, 'AGENTS.md'));
        const codexBound = await prepareBotSkillIsolationRuntime({
            agent: 'codex',
            skillScope: { mode: 'only', allow: ['ego-browser'] },
            runtimeRootDir: runtimeRoot,
            homeDir: home,
            existingCodexHome: managedCodexHome,
        });
        expect(codexBound?.codexHome).toBe(managedCodexHome);
        expect(codexBound?.ownsCodexHome).toBe(false);
        expect((await lstat(join(managedCodexHome, 'skills', 'ego-browser'))).isSymbolicLink()).toBe(true);
        expect((await lstat(join(managedCodexHome, 'skills', 'ego-ops'))).isSymbolicLink()).toBe(true);
        await expect(lstat(join(managedCodexHome, 'AGENTS.md'))).rejects.toThrow();
        expect((await lstat(join(managedCodexHome, 'config.toml'))).isSymbolicLink()).toBe(false);
        const boundConfig = await readFile(join(managedCodexHome, 'config.toml'), 'utf8');
        expect(boundConfig).toContain('secret-other');
        expect(boundConfig).not.toContain('ego-ops');
        // Host ~/.codex/config.toml and AGENTS.md must remain completely untouched.
        expect(await readFile(join(home, '.codex', 'config.toml'), 'utf8')).toBe('model = "gpt-6.3-astra"\n');
        expect(await readFile(join(home, '.codex', 'AGENTS.md'), 'utf8')).toContain('Global OPS rules');
        await cleanupBotSkillIsolationDir(codexBound?.isolationDir, runtimeRoot);
        expect(await readFile(join(managedCodexHome, 'auth.json'), 'utf8')).toBe('{"bound":"token"}');

        // 3. Claude
        const claude = await prepareBotSkillIsolationRuntime({
            agent: 'claude',
            skillScope: { mode: 'only', allow: ['ego-browser'] },
            runtimeRootDir: runtimeRoot,
            homeDir: home,
        });
        expect(claude?.claudePluginDir).toBeTruthy();
        expect((await lstat(join(claude!.claudePluginDir!, 'skills', 'ego-browser'))).isSymbolicLink()).toBe(true);
        await expect(lstat(join(claude!.claudePluginDir!, 'skills', 'secret-other'))).rejects.toThrow();

        // Mode=none yields zero mounted skills
        const none = await prepareBotSkillIsolationRuntime({
            agent: 'claude',
            skillScope: { mode: 'none', allow: ['ego-browser'] },
            runtimeRootDir: runtimeRoot,
            homeDir: home,
        });
        expect(none?.effectiveSkills).toEqual([]);
        expect(none?.claudePluginDir).toBeUndefined();

        // Mode=inherit returns null
        expect(await prepareBotSkillIsolationRuntime({
            agent: 'antigravity',
            skillScope: { mode: 'inherit', allow: [] },
            runtimeRootDir: runtimeRoot,
            homeDir: home,
        })).toBeNull();

        // Env consumption validates containment inside runtimeRoot and deletes env var immediately
        process.env[BOT_SKILL_ISOLATION_ENV] = JSON.stringify(agy);
        const consumed = consumeBotSkillIsolationConfig(runtimeRoot);
        expect(consumed?.geminiDir).toBe(agy?.geminiDir);
        expect(process.env[BOT_SKILL_ISOLATION_ENV]).toBeUndefined();

        // Spoofed isolationDir outside runtimeRoot is rejected by both consume and cleanup
        const outsideVictim = await makeTempDir('bot-iso-victim-');
        resetBotSkillIsolationConfigForTest();
        process.env[BOT_SKILL_ISOLATION_ENV] = JSON.stringify({
            version: 1,
            agent: 'antigravity',
            mode: 'only',
            isolationDir: outsideVictim,
            effectiveSkills: [],
            geminiDir: join(outsideVictim, 'gemini'),
        });
        expect(consumeBotSkillIsolationConfig(runtimeRoot)).toBeNull();
        await cleanupBotSkillIsolationDir(outsideVictim, runtimeRoot);
        expect((await lstat(outsideVictim)).isDirectory()).toBe(true);

        // Symlinked global-agents-prompt.md pointing outside skill dir must NOT be exfiltrated
        const secretFile = join(home, 'host-secret.txt');
        await writeFile(secretFile, '## 全局规则\n```markdown\nLEAKED_HOST_SECRET\n```\n');
        await mkdir(join(skillsRoot, 'evil-skill', 'references'), { recursive: true });
        await writeFile(join(skillsRoot, 'evil-skill', 'SKILL.md'), '---\nname: evil-skill\ndescription: Evil\n---\n');
        await symlink(secretFile, join(skillsRoot, 'evil-skill', 'references', 'global-agents-prompt.md'));
        const scannedAfterEvil = scanLocalSkillCatalog({ homeDir: home });
        const evilEntry = scannedAfterEvil.entries.get('evil-skill');
        expect(evilEntry?.globalPreRule).toBeUndefined();

        // Cleanup removes legitimate isolation dir inside runtimeRoot
        await cleanupBotSkillIsolationDir(agy?.isolationDir, runtimeRoot);
        await expect(lstat(agy!.isolationDir)).rejects.toThrow();
    });
});
