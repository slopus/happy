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
