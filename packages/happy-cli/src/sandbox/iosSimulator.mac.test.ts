import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import shellquote from 'shell-quote';
import { SandboxConfigSchema } from '@/persistence';
import { initializeSandbox, wrapCommand } from './manager';
import { simulatorDeveloperDir, simulatorEnabled } from './iosSimulator';

it.skipIf(process.platform !== 'darwin' || process.env.HAPPY_TEST_IOS_SIMULATOR !== '1')(
    'runs real simctl in the production profile on a dedicated device', async () => {
        const work = mkdtempSync('/private/tmp/happy-simulator-');
        const home = { ...process.env };
        const developer = simulatorDeveloperDir(home);
        if (developer) home.DEVELOPER_DIR = developer;
        const config = SandboxConfigSchema.parse({ denyWritePaths: [join(work, 'protected')] });
        const run = async (...args: string[]) => {
            const wrapped = await wrapCommand(shellquote.quote(args));
            return execFileSync('/bin/sh', ['-c', wrapped], { cwd: work, env: home, encoding: 'utf8', timeout: 120000,
                windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
        };
        const sim = (...args: string[]) => run('/usr/bin/xcrun', 'simctl', ...args);
        const off = await initializeSandbox(config, work);
        try {
            await expect(sim('list', 'devices', 'available', '-j')).rejects.toThrow();
        } finally { await off(); }
        const allowed = simulatorEnabled(config, 'owner-choice', { HAPPY_INITIAL_IOS_SIMULATOR: '1' });
        const cleanup = await initializeSandbox(config, work, 'owner-choice', allowed);
        let device = '';
        try {
            await expect(run('/usr/bin/touch', join(work, 'protected'))).rejects.toThrow();
            JSON.parse(await sim('list', 'devices', 'available', '-j'));
            const { runtimes } = JSON.parse(await sim('list', 'runtimes', '-j')) as { runtimes: {
                identifier: string; isAvailable: boolean; availabilityError?: string; supportedDeviceTypes?: { identifier: string }[];
            }[] };
            if (!runtimes.length) throw Error('No simulator runtimes visible inside the sandbox');
            const phones = runtimes.flatMap(runtime => runtime.isAvailable && runtime.identifier.includes('.iOS-')
                ? (runtime.supportedDeviceTypes ?? []).filter(type => type.identifier.includes('.iPhone-'))
                    .map(type => ({ type: type.identifier, runtime: runtime.identifier })) : []);
            const target = phones.find(phone => phone.runtime.endsWith('.iOS-26-5')) ?? phones[0];
            if (!target) throw Error('No usable iPhone runtime. ' + runtimes.map(runtime => runtime.availabilityError).filter(Boolean).join(', '));
            const created = await sim('create', 'Happy-' + randomUUID(), target.type, target.runtime);
            expect(created).toMatch(/^[A-F0-9-]{36}$/i);
            device = created;
            console.info('Dedicated simulator', device);
            await sim('boot', device);
            await sim('bootstatus', device, '-b');
            expect(await sim('spawn', device, 'launchctl', 'list')).toContain('PID');
            const app = join(work, 'Example.app');
            mkdirSync(app);
            writeFileSync(join(app, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
                <key>CFBundleIdentifier</key><string>org.example.HappySim</string><key>CFBundleVersion</key><string>1</string>
                <key>CFBundleExecutable</key><string>Example</string><key>CFBundlePackageType</key><string>APPL</string>
                <key>MinimumOSVersion</key><string>16.0</string><key>CFBundleName</key><string>Example</string></dict></plist>`);
            writeFileSync(join(work, 'main.m'), '#import <UIKit/UIKit.h>\nint main(int argc, char **argv) { return UIApplicationMain(argc, argv, nil, nil); }');
            await run('/usr/bin/xcrun', '--sdk', 'iphonesimulator', 'clang', '-mios-simulator-version-min=16.0',
                '-framework', 'UIKit', 'main.m', '-o', 'Example.app/Example');
            await sim('install', device, app);
            expect(await sim('launch', device, 'org.example.HappySim')).toContain('org.example.HappySim:');
            await sim('privacy', device, 'grant', 'location', 'org.example.HappySim');
            await sim('location', device, 'set', '37.5,127.0');
            await sim('openurl', device, 'https://example.invalid/');
            await sim('status_bar', device, 'override', '--time', '09:41');
            await sim('io', device, 'screenshot', join(work, 'screen.png'));
            expect(statSync(join(work, 'screen.png')).size).toBeGreaterThan(100);
        } finally {
            try { if (device) await sim('shutdown', device); }
            finally { await cleanup(); }
        }
    }, 300000);
