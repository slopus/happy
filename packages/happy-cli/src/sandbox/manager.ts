import { resolve, sep } from 'node:path';
import type { SandboxRuntimeConfig } from '@anthropic-ai/sandbox-runtime';
import type { SandboxConfig } from '@/persistence';
import { buildSandboxRuntimeConfig } from './config';
import { allowElectronInSeatbelt } from './electronSeatbelt';
import { simulatorPolicyAllows } from './iosSimulator';
import type { SandboxPolicyMode } from './sandboxPolicy';

/**
 * 런타임은 wrap 시점 cwd 기준으로 DANGEROUS_FILES·디렉터리(.vscode, .idea 등)를 스스로 쓰기 금지한다.
 * 같은 경로가 denyWrite 에도 있으면 bwrap 인자에 두 번 들어가고, 그 경로가 아직 없으면 /dev/null 을
 * 두 번 덮다가 bwrap 0.4.0(Ubuntu 20.04)이 "Can't create file ... Permission denied" 로 죽는다.
 * 금지 디렉터리 아래 경로(.vscode/settings.json)도 같은 자리에 빈 디렉터리를 먼저 덮어 똑같이 죽고,
 * 디렉터리 전체가 이미 막혀 있으므로 함께 뺀다.
 */
async function withoutRuntimeMandatoryDenies(config: SandboxRuntimeConfig, cwd: string): Promise<SandboxRuntimeConfig> {
    const { DANGEROUS_FILES, getDangerousDirectories } = await import('@anthropic-ai/sandbox-runtime/dist/sandbox/sandbox-utils.js');
    const runtimeDeniedFiles = new Set(DANGEROUS_FILES.map((name) => resolve(cwd, name)));
    const runtimeDeniedDirs = getDangerousDirectories().map((name) => resolve(cwd, name));
    const isRuntimeDenied = (path: string) => runtimeDeniedFiles.has(path)
        || runtimeDeniedDirs.some((dir) => path === dir || path.startsWith(`${dir}${sep}`));
    return {
        ...config,
        filesystem: {
            ...config.filesystem,
            denyWrite: config.filesystem.denyWrite.filter((path) => !isRuntimeDenied(path)),
        },
    };
}

/**
 * 이 부트스트랩을 열면 샌드박스 안 에이전트가 host_tool 승인 없이 사용자 로그인 세션이 있는
 * ego lite 브라우저를 조작한다. 무인 예약 작업에서 ego-browser 를 쓰려면 이 대가가 필요하다.
 * - 네트워크를 막거나 도메인을 제한한 샌드박스에서 열면 그 제한을 브라우저로 우회하게 되므로 열지 않는다.
 * - 조직이 관리하는(mandatory) 머신에서는 머신 소유자가 고른 정책이 아니므로 열지 않는다.
 * SandboxManager 가 프로세스 단위 싱글턴이므로 같은 수명으로 둔다.
 */
let egoBrowserAllowed = false;
let simulatorAllowed = false;

/**
 * The runtime (and lodash-es under it) takes about 0.09s to load, and only a sandboxed session uses
 * it. Every Codex conversation is a fresh process, so it is loaded on first use, not at startup.
 */
function loadSandboxRuntime() {
    return import('@anthropic-ai/sandbox-runtime');
}

/** Starts loading the runtime early, for a session that will wrap its provider; failures surface at use. */
export function preloadSandboxRuntime(): void {
    loadSandboxRuntime().catch(() => {});
}

export async function initializeSandbox(
    sandboxConfig: SandboxConfig,
    sessionPath: string,
    /** 생략하면 개인 머신(owner-choice)으로 본다 — sandboxPolicy.ts */
    policyMode: SandboxPolicyMode = 'owner-choice',
    iosSimulator = false,
): Promise<() => Promise<void>> {
    simulatorAllowed = false;
    const { SandboxManager } = await loadSandboxRuntime();
    const runtimeConfig = await withoutRuntimeMandatoryDenies(
        buildSandboxRuntimeConfig(sandboxConfig, sessionPath, policyMode),
        process.cwd(),
    );
    await SandboxManager.initialize(runtimeConfig);
    simulatorAllowed = iosSimulator && simulatorPolicyAllows(sandboxConfig, policyMode);
    egoBrowserAllowed = sandboxConfig.networkMode === 'allowed' && policyMode === 'owner-choice';

    return async () => {
        simulatorAllowed = false;
        egoBrowserAllowed = false;
        await SandboxManager.reset();
    };
}

export async function wrapCommand(command: string): Promise<string> {
    // macOS seatbelt 는 Electron 부팅에 필요한 mach 서비스를 닫아 둔다 — electronSeatbelt.ts 참조.
    // Linux(bwrap) 등 다른 래퍼에는 손대지 않는다.
    const { SandboxManager } = await loadSandboxRuntime();
    const wrapped = allowElectronInSeatbelt(await SandboxManager.wrapWithSandbox(command),
        { egoBrowser: egoBrowserAllowed, iosSimulator: simulatorAllowed });
    if (simulatorAllowed && !wrapped.includes('com.apple.CoreSimulator.CoreSimulatorService')) {
        throw new Error('CoreSimulator seatbelt profile unavailable');
    }
    return wrapped;
}

export async function wrapForMcpTransport(
    command: string,
    args: string[],
): Promise<{ command: 'sh'; args: ['-c', string] }> {
    const wrappedCommand = await wrapCommand(`${command} ${args.join(' ')}`.trim());
    return {
        command: 'sh',
        args: ['-c', wrappedCommand],
    };
}
