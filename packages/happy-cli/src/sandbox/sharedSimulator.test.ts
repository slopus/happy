import { expect, it } from 'vitest';
import { readGuestPolicy, guestCapability } from './sharedSimulator';
const rule = { machineId: 'mac', projectId: 'p', userId: 'u', companyId: 'org', accountId: 'acct' };
const read = (patch = {}, model = 'VirtualMac2,1') => readGuestPolicy('mac', () => JSON.stringify({ ...rule, ...patch }), () => model);
it('binds the guest to a single registration, organization, user and project', () => {
    expect(guestCapability(read())).toEqual('vm:["org","u","p"]');
    for (const patch of [{ machineId: 'other' }, { userId: '*' }, { projectId: '' }, { accountId: null }]) {
        expect(read(patch)).toBeNull();
    }
    expect(read({}, 'MacBookPro18,1')).toBeNull();
    expect(readGuestPolicy('mac', () => '{', () => 'VirtualMac2,1')).toBeNull();
    expect(readGuestPolicy('mac', () => { throw Error(); })).toBeNull();
});

it('rechecks revocation and account binding before launch', async () => {
    const { guestMatches } = await import('./sharedSimulator');
    const grant = guestCapability(rule);
    expect(guestMatches(rule, grant, 'p', 'acct')).toBe(true);
    for (const policy of [null, undefined, read({ userId: 'other' }), read({ companyId: 'other' })]) {
        expect(guestMatches(policy, grant, 'p', 'acct')).toBe(false);
    }
    expect(guestMatches(rule, grant, 'other', 'acct')).toBe(false);
    expect(guestMatches(rule, grant, 'p', 'other')).toBe(false);
});

it('accepts a dedicated standard Mac user only with the matching admin assignment and private home', async () => {
    const { readHostPolicy, guestMatches } = await import('./sharedSimulator');
    const identity = { uid: 550, username: 'sayios_alice', homedir: '/Users/sayios_alice', groups: [20] };
    const home = { uid: 550, mode: 0o40700, isDirectory: () => true };
    const policy = { ...rule, uid: 550, username: 'sayios_alice' };
    const parse = (user = {}, dir = {}, patch = {}) => readHostPolicy('mac', { ...identity, ...user },
        () => ({ ...home, ...dir }), () => JSON.stringify({ ...policy, ...patch }));
    const approved = parse();
    expect(guestCapability(approved)).toBe('mac:["org","u","p"]');
    expect(guestMatches(approved, guestCapability(approved), 'p', 'acct')).toBe(true);
    expect(guestMatches(approved, guestCapability(rule), 'p', 'acct')).toBe(false);
    for (const user of [{ uid: 0 }, { uid: 551 }, { groups: [20, 80] }, { homedir: '/Users/shared' }]) expect(parse(user)).toBeNull();
    for (const dir of [{ uid: 551 }, { mode: 0o40750 }, { isDirectory: () => false }]) expect(parse({}, dir)).toBeNull();
    for (const patch of [{ machineId: 'other' }, { username: 'sayios_bob' }, { userId: '*' }, { uid: '550' }]) expect(parse({}, {}, patch)).toBeNull();
    expect(readHostPolicy('mac', identity, () => home, () => { throw Object.assign(Error(), { code: 'ENOENT' }); })).toBeNull();
});

it('requires an explicit shared policy and the server-confirmed project user', async () => {
    const { readSharedPolicy, verifySharedCaller } = await import('./sharedSimulator');
    const policy = { ...rule, mode: 'shared', uid: 502, username: '테스트' };
    const user = { uid: 502, username: '테스트' };
    const approved = readSharedPolicy('mac', user, policy);
    expect(guestCapability(approved)).toBe('shared:["org","u","p"]');
    for (const patch of [{ uid: 501 }, { mode: undefined }, { username: 'someone' }, { machineId: 'other' }, { local: true }])
        expect(readSharedPolicy('mac', user, { ...policy, ...patch })).toBeNull();
    const check = (userId: string) => verifySharedCaller(approved!, 'https://studio.test', 'token', 'grant', async () =>
        Response.json({ grant: Buffer.from(JSON.stringify({ userId, projectId: 'p', machineId: 'mac' })).toString('base64url') + '.sig' }));
    expect(await check('u')).toBe(true);
    expect(await check('other')).toBe(false);
    for (const claims of [{ projectId: 'other' }, { machineId: 'other' }, { automation: true }]) {
        const payload = { userId: 'u', projectId: 'p', machineId: 'mac', ...claims };
        expect(await verifySharedCaller(approved!, 'https://studio.test', 'token', 'grant', async () =>
            Response.json({ grant: Buffer.from(JSON.stringify(payload)).toString('base64url') + '.sig' }))).toBe(false);
    }
    expect(await verifySharedCaller(approved!, 'https://studio.test', 'token', 'grant', async () =>
        new Response(null, { status: 403 }))).toBe(false);
    expect(await verifySharedCaller(approved!, 'https://studio.test', 'token', 'grant', async () => {
        throw Error('offline');
    })).toBe(false);
    expect(await verifySharedCaller(approved!, null, 'token', 'grant')).toBe(false);
});

it('advises once for missing simulator access only on relevant failures', async () => {
    const { simulatorFailureNotice } = await import('./iosSimulator');
    const notice = simulatorFailureNotice(false);
    const error = 'CoreSimulatorService connection became invalid.';
    expect(notice('git status', error)).toBeUndefined();
    expect(notice('xcrun simctl list', 'No devices')).toBeUndefined();
    expect(notice('xcrun simctl list', error)).toContain('Project settings');
    expect(notice('xcrun simctl list', error)).toBeUndefined();
    expect(simulatorFailureNotice(true)('xcrun simctl list', error)).toBeUndefined();
});
