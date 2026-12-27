import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { languages, parameters, readCatalog, render } from './catalogs.mjs';

// Some screens combine shared messages with iOS-specific strings.
const copy = Object.fromEntries(languages.map(code => {
    const native = JSON.parse(readFileSync(new URL(`../happy-ios/Localization/${code}.json`, import.meta.url), 'utf8'));
    return [code, { ...readCatalog(code).entries, ...native }];
}));

test('opposite actions have distinguishable labels', () => {
    const pairs = [
        ['cloudInvites.revoke', 'common.cancel'],
        ['native.members.removeAction', 'common.cancel'],
        ['native.agents.signOut', 'common.cancel'],
        ['native.agents.disconnect', 'common.cancel'],
        ['common.delete', 'common.cancel'],
        ['native.computerSignIn.match', 'native.computerSignIn.noMatch'],
    ];
    for (const [code, catalog] of Object.entries(copy)) {
        const label = key => render(catalog[key], {}).trim().normalize().toLocaleLowerCase(code);
        for (const [a, b] of pairs) assert.notEqual(label(a), label(b), `${code}: ${a} and ${b}`);
    }
});

test('localized instructions retain the commands people must run', () => {
    for (const [key, entry] of Object.entries(copy.en)) {
        const text = typeof entry === 'string' ? entry : entry.t;
        for (const [command] of text?.matchAll(/`(?:happy |claude |npm )[^`]+`/g) ?? []) {
            for (const [code, catalog] of Object.entries(copy)) {
                const translation = catalog[key];
                const value = typeof translation === 'string' ? translation : translation.t;
                assert.ok(value.includes(command), `${code}: ${key} missing ${command}`);
            }
        }
    }
});

test('computer sign-in instructions name the controls highlighted on screen', () => {
    for (const [code, catalog] of Object.entries(copy)) {
        const title = catalog['onboarding.welcomeTitle'];
        assert.ok(title.includes('Happy') && !title.includes('Cloud'), `${code}: neutral Happy welcome`);
        const hint = catalog['onboarding.scanHint'].normalize('NFKC');
        assert.ok(hint.includes('Happy Desktop'), `${code}: pairing instructions`);
        assert.ok(hint.includes('happy.engineering'), `${code}: visible download address`);
        const desktopButton = catalog['computerStep.desktopButton'];
        const cloud = 'Happy Cloud';
        const instruction = render(catalog['computerStep.switch'], { cloud, desktopButton });
        assert.ok(instruction.includes(cloud) && instruction.includes(desktopButton), `${code}: desktop controls`);
        if (code !== 'en') assert.notEqual(desktopButton, copy.en['computerStep.desktopButton'], `${code}: untranslated button`);
        const scan = catalog['onboarding.scanButton'];
        const phone = catalog['native.computerSignIn.text_3'];
        assert.ok(render(typeof phone === 'string' ? { t: phone } : phone, { scan }).includes(scan), `${code}: phone button`);
    }
});

test('revoking an invitation identifies the invitation or link that will stop working', () => {
    const email = 'reader+2@example.org';
    for (const [code, catalog] of Object.entries(copy)) {
        const invitation = render(catalog['cloudInvites.revokeMessage'], { email });
        const link = render(catalog['cloudInvites.revokeLinkMessage'], {});
        assert.ok(invitation.includes(email) && !link.includes(email), code);
        if (code === 'en') {
            assert.match(invitation, /invitation for reader\+2@example\.org/i);
            assert.match(link, /invitation link/i);
        }
    }
});

test('all locales have the same keys and declared template parameters', () => {
    const keys = Object.keys(readCatalog('en').entries).sort();
    assert.equal(keys.length, 963);
    for (const code of languages) {
        const catalog = readCatalog(code);
        assert.equal(catalog.code, code);
        assert.deepEqual(Object.keys(catalog.entries).sort(), keys);
        for (const [key, entry] of Object.entries(catalog.entries)) {
            if (typeof entry === 'string') continue;
            const types = parameters[key.split('.').at(-1)];
            assert.ok(types, `${code}: ${key}`);
            const templates = entry.t !== undefined ? [entry.t] : [...Object.values(entry.c), ...Object.values(entry.x ?? {})];
            if (entry.p) assert.ok(entry.p in types, `${key}: selector`);
            for (const template of templates) {
                assert.equal(typeof template, 'string');
                for (const [, name] of template.matchAll(/\$\{([^}]+)\}/g)) {
                    assert.ok(name in types, `${key}: ${name}`);
                }
            }
        }
    }
});

test('all native function vectors match JSON rendering', () => {
    const ios = JSON.parse(readFileSync(new URL('../happy-ios/Tests/HappyCoreTests/Fixtures/translation-vectors.json', import.meta.url), 'utf8'));
    const android = JSON.parse(readFileSync(new URL('../happy-android/app/src/test/resources/translation-vectors.json', import.meta.url), 'utf8')).vectors;
    for (const code of languages) {
        const { entries } = readCatalog(code);
        for (const vector of [...ios[code], ...android[code]]) {
            assert.equal(render(entries[vector.key], vector.args), vector.output, `${code}: ${vector.key}`);
        }
    }
});

test('collapsed diffs name the remaining lines in the right number', () => {
    const lines = (code, count) => render(copy[code]['diff.showMoreLines'], { count });
    assert.equal(lines('en', 1), 'Show 1 more line');
    assert.equal(lines('en', 2), 'Show 2 more lines');
    assert.equal(lines('pl', 1), 'Pokaż jeszcze 1 wiersz');
    assert.equal(lines('pl', 22), 'Pokaż jeszcze 22 wiersze');
    assert.equal(lines('pl', 12), 'Pokaż jeszcze 12 wierszy');
    assert.equal(lines('ru', 21), 'Показать ещё 21 строку');
});

test('plural categories, exact counts, choices and interpolation', () => {
    const russian = { p: 'count', k: 'plural-ru', c: { one: '${count} one', few: '${count} few', many: '${count} many' }, x: { 0: 'none' } };
    for (const [count, expected] of [[0, 'none'], [1, '1 one'], [2, '2 few'], [11, '11 many'], [21, '21 one'], [102, '102 few'], [-2, '-2 few']]) {
        assert.equal(render(russian, { count }), expected);
    }
    const polish = { ...russian, k: 'plural-pl' };
    assert.equal(render(polish, { count: 21 }), '21 many');
    assert.equal(render(polish, { count: 22 }), '22 few');
    const choice = { p: 'enabled', k: 'bool', c: { true: '${name} on', false: '${name} off' } };
    assert.equal(render(choice, { enabled: false, name: '${count} 100% <β>' }), '${count} 100% <β> off');
    assert.throws(() => render({ t: '${missing}' }, {}), /Missing translation argument/);
});
