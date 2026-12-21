#!/usr/bin/env node
// Generate the typed Swift catalogs and test vectors from plain JSON:
// happy-app's shared catalogs (packages/happy-i18n/translations) and this
// app's own words (packages/happy-ios/Localization).
//
// Every language becomes a struct conforming to `AppText`. Plain strings
// switch exhaustively on the language. Every key is a protocol requirement,
// and each language's `Plural` function requires every form
// its CLDR rules need. Check these here too, with the key, and check for
// placeholders a translation adds or leaves out.
//
// Run: node packages/happy-ios/scripts/generate-translations.mjs
//      node packages/happy-ios/scripts/generate-translations.mjs --check
// `--check` writes nothing and fails when the Swift is stale or the screens'
// sources say words outside `Strings` (scripts/check-localization.mjs).
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { languages, parameters, readCatalog, render } from '../../happy-i18n/catalogs.mjs';

const check = process.argv.includes('--check');
const draft = process.argv.includes('--draft');
function draftOf(code, english) {
    if (typeof english === 'string') return english;
    if (!english.plural) return english.t;
    const forms = Object.fromEntries(info[code].forms.map(form => [form, english[form] ?? english.other]));
    if (!info[code].forms.includes('one')) forms['=1'] = english.one;
    return forms;
}
const root = new URL('../', import.meta.url);
const generatedDir = new URL('Sources/HappyCore/Localization/Generated/', root);

// CLDR cardinal categories for integers, and each language's struct.
const info = {
    en: { type: 'EnglishText', plural: 'english', forms: ['one', 'other'] },
    ru: { type: 'RussianText', plural: 'russian', forms: ['one', 'few', 'many', 'other'] },
    pl: { type: 'PolishText', plural: 'polish', forms: ['one', 'few', 'many', 'other'] },
    es: { type: 'SpanishText', plural: 'spanish', forms: ['one', 'many', 'other'] },
    it: { type: 'ItalianText', plural: 'italian', forms: ['one', 'many', 'other'] },
    pt: { type: 'PortugueseText', plural: 'portuguese', forms: ['one', 'many', 'other'] },
    ca: { type: 'CatalanText', plural: 'catalan', forms: ['one', 'many', 'other'] },
    'zh-Hans': { type: 'SimplifiedChineseText', plural: 'chinese', forms: ['other'] },
    'zh-Hant': { type: 'TraditionalChineseText', plural: 'chinese', forms: ['other'] },
    ja: { type: 'JapaneseText', plural: 'japanese', forms: ['other'] },
    de: { type: 'GermanText', plural: 'german', forms: ['one', 'other'] },
    ko: { type: 'KoreanText', plural: 'korean', forms: ['other'] },
    fr: { type: 'FrenchText', plural: 'french', forms: ['one', 'many', 'other'] },
};

const errors = [];
const fail = message => errors.push(message);

// MARK: Swift helpers

const keywords = new Set(['associatedtype', 'class', 'deinit', 'enum', 'extension', 'fileprivate', 'func', 'import', 'init', 'inout', 'internal', 'let', 'open', 'operator', 'private', 'protocol', 'public', 'rethrows', 'static', 'struct', 'subscript', 'typealias', 'var', 'break', 'case', 'continue', 'default', 'defer', 'do', 'else', 'fallthrough', 'for', 'guard', 'if', 'in', 'repeat', 'return', 'switch', 'where', 'while', 'as', 'catch', 'false', 'is', 'nil', 'super', 'self', 'Self', 'throw', 'throws', 'true', 'try', 'Any', 'Type']);
const ident = name => keywords.has(name) ? `\`${name}\`` : name;
const member = key => key.replace(/[.-]/g, '_');
const languageCase = code => ident(code.replaceAll('-', ''));

function swiftChars(text) {
    let out = '';
    for (const ch of text) {
        const code = ch.codePointAt(0);
        if (ch === '\\') out += '\\\\';
        else if (ch === '"') out += '\\"';
        else if (ch === '\n') out += '\\n';
        else if (ch === '\r') out += '\\r';
        else if (ch === '\t') out += '\\t';
        else if (code < 0x20 || code === 0x7f || (code >= 0x2028 && code <= 0x2029)) out += `\\u{${code.toString(16)}}`;
        else out += ch;
    }
    return out;
}

const placeholderPattern = /\$\{([^}]+)\}/g;
const placeholders = text => [...text.matchAll(placeholderPattern)].map(match => match[1]);

/// A Swift string literal of `text`, its `${name}`s interpolated by `value(name)`.
function swiftTemplate(text, value) {
    let out = '"', last = 0;
    for (const match of text.matchAll(placeholderPattern)) {
        out += swiftChars(text.slice(last, match.index)) + `\\(${value(match[1])})`;
        last = match.index + match[0].length;
    }
    return out + swiftChars(text.slice(last)) + '"';
}

const docLine = text => text.replace(/\s+/g, ' ').slice(0, 160);

// MARK: Entries
//
// A key's shape, from English: `params` (ordered name -> Swift type) and
// how each language's text is made: `text`, `template`, `plural` (by a
// number) or `choice` (by a flag or a name), with the shared catalog's own
// plural rules (`sharedRule`) where it has them.

const entries = new Map(); // key -> { source, params, kind, english, plural, sharedRule }
const texts = Object.fromEntries(languages.map(code => [code, new Map()]));

// Shared catalogs: happy-app's wording and rules, kept as Android keeps them.
const sharedTypes = { text: 'String', number: 'Int', bool: 'Bool' };
const shared = Object.fromEntries(languages.map(code => [code, readCatalog(code).entries]));
let englishShared;
for (const code of languages) {
    const keys = Object.keys(shared[code]).sort();
    englishShared ??= keys;
    if (JSON.stringify(keys) !== JSON.stringify(englishShared)) fail(`shared ${code}: keys differ from English`);
}
for (const key of englishShared) {
    const english = shared.en[key];
    const types = parameters[key.split('.').at(-1)];
    const params = {};
    if (typeof english !== 'string') {
        if (!types) { fail(`shared ${key}: no parameters in parameters.json`); continue; }
        for (const [name, kind] of Object.entries(types)) params[name] = typeof kind === 'object' ? 'String' : sharedTypes[kind];
    }
    entries.set(key, { source: 'shared', params, types: types ?? {} });
    for (const code of languages) texts[code].set(key, shared[code][key]);
}

// This app's own words.
const ownDir = new URL('Localization/', root);
const own = Object.fromEntries(languages.map(code => [code, JSON.parse(readFileSync(new URL(`${code}.json`, ownDir), 'utf8'))]));
const pluralKey = name => name === 'plural' || name === 'params' || name === 'note' || name === 't' ? null : name;
for (const [key, english] of Object.entries(own.en)) {
    if (entries.has(key)) { fail(`${key}: also a shared key`); continue; }
    if (!/^[A-Za-z][A-Za-z0-9_.]*$/.test(key)) { fail(`${key}: a key is letters, digits, _ and .`); continue; }
    const params = {};
    let plural = null;
    if (typeof english === 'string') {
        for (const name of placeholders(english)) params[name] = 'String';
    } else {
        Object.assign(params, english.params ?? {});
        const templates = english.plural ? Object.entries(english).filter(([name]) => pluralKey(name)).map(([, text]) => text) : [english.t];
        for (const text of templates) {
            if (typeof text !== 'string') { fail(`en ${key}: a text is a string`); continue; }
            for (const name of placeholders(text)) params[name] ??= 'String';
        }
        if (english.plural) {
            plural = english.plural;
            if (params[plural] !== 'Int') fail(`en ${key}: plural parameter ${plural} needs "params": {"${plural}": "Int"}`);
        } else if (typeof english.t !== 'string') fail(`en ${key}: an object needs "t" or "plural"`);
    }
    for (const [name, type] of Object.entries(params)) {
        if (!['String', 'Int'].includes(type)) fail(`en ${key}: ${name} is String or Int, not ${type}`);
        if (!/^[a-z][A-Za-z0-9]*$/.test(name)) fail(`en ${key}: placeholder ${name} is a lowerCamel name`);
    }
    entries.set(key, { source: 'own', params, plural });
    for (const code of languages) {
        let value = own[code][key];
        // `--draft` builds before the translations are in: English's words
        // stand in. Never commit what it writes.
        if (value === undefined && draft) value = draftOf(code, english);
        if (value === undefined) { fail(`${code}: missing ${key}`); continue; }
        texts[code].set(key, value);
    }
}
for (const code of languages) {
    for (const key of Object.keys(own[code])) if (!(key in own.en)) fail(`${code}: ${key} is not in en.json`);
}

// MARK: Checks

const usedInEnglish = new Map();
for (const [key, entry] of entries) {
    if (entry.source !== 'own') continue;
    const value = texts.en.get(key);
    const all = typeof value === 'string' ? [value] : entry.plural ? Object.entries(value).filter(([n]) => pluralKey(n)).map(([, t]) => t) : [value.t];
    usedInEnglish.set(key, new Set(all.flatMap(placeholders)));
}

function checkOwn(code, key, entry, value) {
    const params = entry.params;
    const used = usedInEnglish.get(key);
    const checkText = (text, where, needed) => {
        if (typeof text !== 'string') { fail(`${code} ${key}${where}: not a string`); return; }
        for (const name of placeholders(text)) if (!(name in params)) fail(`${code} ${key}${where}: \${${name}} is not one of English's (${Object.keys(params).join(', ') || 'none'})`);
        for (const name of needed) if (!placeholders(text).includes(name)) fail(`${code} ${key}${where}: leaves out \${${name}}`);
    };
    if (!entry.plural) {
        // A language may choose its words by a number English only
        // interpolates ("${count} days", "21 день").
        if (code !== 'en' && typeof value === 'object' && value !== null && value.plural) {
            if (params[value.plural] !== 'Int') { fail(`${code} ${key}: plural parameter ${value.plural} isn't one of English's numbers`); return; }
            checkPlural(value, used, value.plural, false);
            return;
        }
        const text = typeof value === 'string' ? value : code === 'en' ? value.t : null;
        if (text === null) { fail(`${code} ${key}: a string, as English's`); return; }
        checkText(text, '', used);
        return;
    }
    checkPlural(value, used, entry.plural, code === 'en');
    return;
    function checkPlural(value, used, count, english) {
    if (typeof value !== 'object' || value === null) { fail(`${code} ${key}: plural forms, as English's`); return; }
    const forms = info[code].forms;
    for (const form of forms) if (!(form in value)) fail(`${code} ${key}: missing plural form "${form}" (${code} needs ${forms.join(', ')})`);
    for (const name of Object.keys(value)) {
        if (!pluralKey(name)) continue;
        if (!forms.includes(name) && !/^=\d+$/.test(name)) fail(`${code} ${key}: "${name}" is not a plural form of ${code} (${forms.join(', ')}) or an exact "=N"`);
    }
    // Every form says what English says, but the number itself may be
    // words ("a day") in any form.
    const needed = [...used].filter(name => name !== count);
    const said = new Set();
    for (const [name, text] of Object.entries(value)) if (pluralKey(name)) {
        checkText(text, ` (${name})`, []);
        if (typeof text === 'string') for (const placeholder of placeholders(text)) said.add(placeholder);
    }
    for (const name of needed) if (!said.has(name)) fail(`${code} ${key}: no form says \${${name}}`);
    }
}

for (const [key, entry] of entries) {
    if (entry.source !== 'own') continue;
    for (const code of languages) if (texts[code].has(key)) checkOwn(code, key, entry, texts[code].get(key));
}

// Shared: placeholders a language uses must be declared.
for (const [key, entry] of entries) {
    if (entry.source !== 'shared') continue;
    for (const code of languages) {
        const value = texts[code].get(key);
        const all = typeof value === 'string' ? [] : value.t !== undefined ? [value.t] : [...Object.values(value.c), ...Object.values(value.x ?? {})];
        for (const text of all) for (const name of placeholders(text)) if (!(name in entry.params)) fail(`shared ${code} ${key}: \${${name}} isn't declared in parameters.json`);
    }
}

// MARK: Swift

function signature(key, entry) {
    const names = Object.entries(entry.params);
    if (names.length === 0 && entry.kind !== 'function') return `var ${member(key)}: String`;
    return `func ${member(key)}(${names.map(([name, type]) => `${name}: ${type}`).join(', ')}) -> String`;
}

function interpolation(code, entry) {
    return name => {
        const type = entry.params[name];
        if (entry.source === 'own' && type === 'Int') return `TextNumber.format(${ident(name)}, \"${code}\")`;
        return ident(name);
    };
}

/// The body of `key`'s member in `code`.
function body(code, key, entry) {
    const value = texts[code].get(key);
    const value_ = interpolation(code, entry);
    if (entry.source === 'own') {
        const chosenBy = entry.plural ?? (typeof value === 'object' ? value.plural : null);
        if (!chosenBy) return swiftTemplate(typeof value === 'string' ? value : value.t, value_);
        const count = ident(chosenBy);
        const forms = info[code].forms.map(form => `${form}: ${swiftTemplate(value[form], value_)}`).join(', ');
        let expression = `Plural.${info[code].plural}(${count}, ${forms})`;
        const exact = Object.entries(value).filter(([name]) => /^=\d+$/.test(name));
        for (const [name, text] of exact.reverse()) expression = `${count} == ${name.slice(1)} ? ${swiftTemplate(text, value_)} : ${expression}`;
        return expression;
    }
    if (typeof value === 'string') return swiftTemplate(value, value_);
    if (value.t !== undefined) return swiftTemplate(value.t, value_);
    const parameter = ident(value.p);
    const cases = value.c;
    if (value.k.startsWith('plural')) {
        // The shared catalog's own rules (happy-app's), as Android maps them.
        const rule = { plural: 'oneOther', 'plural-ru': 'russian', 'plural-pl': 'polish', 'plural-fr': 'french' }[value.k];
        if (!rule) { fail(`shared ${code} ${key}: unknown rule ${value.k}`); return '""'; }
        const forms = { oneOther: ['one', 'other'], french: ['one', 'many', 'other'] }[rule] ?? ['one', 'few', 'many'];
        for (const form of forms) if (typeof cases[form] !== 'string') fail(`shared ${code} ${key}: missing ${form}`);
        let expression = `Plural.shared(.${rule}, ${parameter}, ${forms.map(form => `${form}: ${swiftTemplate(cases[form] ?? '', value_)}`).join(', ')})`;
        for (const [number, text] of Object.entries(value.x ?? {}).reverse()) expression = `${parameter} == ${number} ? ${swiftTemplate(text, value_)} : ${expression}`;
        return expression;
    }
    if (value.k === 'bool') return `${parameter} ? ${swiftTemplate(cases.true, value_)} : ${swiftTemplate(cases.false, value_)}`;
    // A name among the declared values; any other reads as the first.
    const names = entry.types[value.p]?.values ?? Object.keys(cases);
    const lines = names.slice(1).map(name => `case ${JSON.stringify(name)}: ${swiftTemplate(cases[name], value_)}`);
    return `switch ${parameter} {\n        ${lines.join('\n        ')}\n        default: ${swiftTemplate(cases[names[0]], value_)}\n        }`;
}

/// The dynamic index's lookup for `key`: `TranslationCatalog`'s
/// `catalog(key, values)`, which the words made off the main thread read.
function lookup(key, entry) {
    const names = Object.entries(entry.params);
    if (names.length === 0) return `{ text, _ in text.${member(key)} }`;
    const guards = [], args = [];
    for (const [name, type] of names) {
        const kind = entry.source === 'shared' ? entry.types[name] : type === 'Int' ? 'number' : 'text';
        if (kind === 'number') { guards.push(`let ${ident(name)} = values.number(${JSON.stringify(name)})`); args.push(`${name}: ${ident(name)}`); }
        else if (kind === 'bool') { guards.push(`let ${ident(name)} = values.flag(${JSON.stringify(name)})`); args.push(`${name}: ${ident(name)}`); }
        else if (typeof kind === 'object') { guards.push(`let ${ident(name)} = values.name(${JSON.stringify(name)}, among: ${JSON.stringify(kind.values)})`); args.push(`${name}: ${ident(name)}`); }
        else args.push(`${name}: values.text(${JSON.stringify(name)})`);
    }
    const call = `text.${member(key)}(${args.join(', ')})`;
    return guards.length ? `{ text, values in\n            guard ${guards.join(', ')} else { return nil }\n            return ${call}\n        }` : `{ text, values in ${call} }`;
}

const header = `// Generated by scripts/generate-translations.mjs from
// packages/happy-i18n/translations and packages/happy-ios/Localization.
// Do not edit: edit the JSON and run the script again.
`;

const files = new Map();
// The guest chat (\`native.guest.*\`) is also built into the App Clip,
// which has none of HappyCore: its words are their own small protocol.
const guestPrefix = 'native.guest.';
const guestWords = (code, key) => { const value = texts[code].get(key); return typeof value === 'object' && value !== null && !value.plural ? value.t : value; };
const guestKeys = [...entries.keys()].filter(key => key.startsWith(guestPrefix));
const keys = [...entries.keys()].filter(key => !key.startsWith(guestPrefix));
for (const key of guestKeys) {
    const entry = entries.get(key);
    if (entry.plural || Object.values(entry.params).some(type => type !== 'String')) fail(`${key}: the guest chat's words take only String placeholders`);
    for (const code of languages) if (typeof guestWords(code, key) !== 'string') fail(`${code} ${key}: the guest chat's words are plain strings`);
}
const guestFile = new URL('Sources/HappyGuestUI/GuestText.swift', root);
const members = new Map();
for (const key of keys) {
    const name = member(key);
    if (members.has(name)) fail(`${key} and ${members.get(name)} are both ${name}`);
    members.set(name, key);
}

let guestSwift = '';
if (errors.length === 0) {
    const methods = [];
    const literals = new Map();
    let protocol = `${header}
extension AppLanguage {
    public enum Code: String, Sendable {
${languages.map(code => `        case ${languageCase(code)} = ${JSON.stringify(code)}`).join('\n')}
    }
}

/// Every key is a requirement so custom catalogs supply their own words
/// even when accessed through a generic, an existential or a key path.
public protocol AppText: Sendable {
    /// The language code, from \`AppLanguage.supported\`.
    var language: String { get }
`;
    for (const key of keys) {
        const entry = entries.get(key);
        const english = texts.en.get(key);
        const shown = typeof english === 'string' ? english : english.t ?? english.other ?? english.c?.other ?? Object.values(english.c ?? {})[0] ?? '';
        let doc = `    /// ${key}: ${docLine(shown)}`.trimEnd() + '\n';
        if (entry.source === 'own' && typeof english === 'object' && english.note) doc += `    /// - Note: ${docLine(english.note)}`.trimEnd() + '\n';
        const sig = signature(key, entry);
        protocol += `${doc}    ${sig}${sig.startsWith('var') ? ' { get }' : ''}\n`;
        if (sig.startsWith('func')) {
            methods.push(key);
            continue;
        }

        // Group by initial to keep edits local and interleave the files
        // with the language structs in Swift's alphabetical compile batches.
        const initial = key.replace(/^native\./, '')[0].toLowerCase();
        if (!literals.has(initial)) literals.set(initial, { getters: '', switches: '' });
        const group = literals.get(initial);
        group.getters += `    ${sig} { languageCode.${member(key)} }\n`;

        // Keep the switch on the concrete enum and out of line. Otherwise
        // -O specializes it again for each of the 13 language witnesses.
        const cases = languages.map(code => `        case .${languageCase(code)}: ${body(code, key, entry)}`).join('\n');
        group.switches += `    @inline(never) ${sig} {\n        switch self {\n${cases}\n        }\n    }\n`;
    }
    for (const [initial, { getters, switches }] of literals) {
        files.set(`AppText+${initial}-literals.swift`, `${header}
public extension GeneratedAppText {
${getters}}

private extension AppLanguage.Code {
${switches}}
`);
    }
    protocol += `}

/// Only the generated catalogs share the exhaustive language switches.
public protocol GeneratedAppText: AppText {
    var languageCode: AppLanguage.Code { get }
}

public extension GeneratedAppText {
    var language: String { languageCode.rawValue }
}

extension AppText where Self == EnglishText {
    public static var english: EnglishText { EnglishText() }
}

/// Each language's struct, by code; English for any other.
public func appText(for language: String) -> any AppText {
    switch language {
${languages.filter(code => code !== 'en').map(code => `    case ${JSON.stringify(code)}: ${info[code].type}()`).join('\n')}
    default: EnglishText()
    }
}

extension TranslationCatalog {
    /// \`catalog(key, values)\`: each key's member, its parameters read from
    /// \`values\`; nil when one that chooses the words is missing.
    static let index: [String: Lookup] = {
        var index: [String: Lookup] = [:]
        index.reserveCapacity(${keys.length})
${Array.from({ length: Math.ceil(keys.length / 200) }, (_, i) => `        fill${i}(&index)`).join('\n')}
        return index
    }()
`;
    for (let i = 0; i * 200 < keys.length; i++) {
        protocol += `\n    private static func fill${i}(_ index: inout [String: Lookup]) {\n`;
        for (const key of keys.slice(i * 200, i * 200 + 200)) protocol += `        index[${JSON.stringify(key)}] = ${lookup(key, entries.get(key))}\n`;
        protocol += `    }\n`;
    }
    protocol += `}\n`;
    files.set('AppText.swift', protocol);

    guestSwift = `${header}
/// The guest chat's words, one conforming struct per language, so a
/// language can't lack one. \`GuestLanguage\` picks the struct.
protocol GuestText: Sendable {
`;
    for (const key of guestKeys) {
        guestSwift += `    /// ${docLine(guestWords('en', key))}\n    ${signature(key, entries.get(key)).replace(member(key), member(key.slice(guestPrefix.length)))}${Object.keys(entries.get(key).params).length ? '' : ' { get }'}\n`;
    }
    guestSwift += `}

/// Each language's guest words, by code; English for any other.
func guestText(for language: String) -> any GuestText {
    switch language {
${languages.filter(code => code !== 'en').map(code => `    case ${JSON.stringify(code)}: Guest${info[code].type}()`).join('\n')}
    default: GuestEnglishText()
    }
}
`;
    for (const code of languages) {
        guestSwift += `\nstruct Guest${info[code].type}: GuestText {\n`;
        for (const key of guestKeys) {
            const entry = entries.get(key);
            const sig = signature(key, entry).replace(member(key), member(key.slice(guestPrefix.length)));
            const text = swiftTemplate(guestWords(code, key), name => ident(name));
            guestSwift += sig.startsWith('var') ? `    ${sig} { ${text} }\n` : `    ${sig} { ${text} }\n`;
        }
        guestSwift += `}\n`;
    }

    for (const code of languages) {
        let swift = `${header}
public struct ${info[code].type}: GeneratedAppText {
    public init() {}
    public var languageCode: AppLanguage.Code { .${languageCase(code)} }
}

extension ${info[code].type} {
`;
        for (const key of methods) {
            const entry = entries.get(key);
            const text = body(code, key, entry);
            swift += `    public ${signature(key, entry)} {\n        ${text}\n    }\n`;
        }
        swift += `}\n`;
        files.set(`AppText+${code}.swift`, swift);
    }
}

if (errors.length) {
    console.error(errors.slice(0, process.env.ALL_ERRORS ? errors.length : 200).join('\n'));
    if (!process.env.ALL_ERRORS && errors.length > 200) console.error(`…and ${errors.length - 200} more`);
    console.error(`\n${errors.length} problem${errors.length === 1 ? '' : 's'} in the catalogs; nothing written.`);
    process.exit(1);
}

// MARK: Test vectors (the shared catalogs, rendered as JavaScript does)

const vectorCounts = [0, 1, 2, 3, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111, 112, 1000, 1001, 1002];

function sampleArgs(types) {
    const base = {};
    for (const [name, kind] of Object.entries(types)) {
        if (kind === 'text') base[name] = `Text ${name} «β»`;
        else if (kind === 'number') base[name] = 42;
        else if (kind === 'bool') base[name] = true;
        else base[name] = kind.values[0];
    }
    const cases = [base];
    for (const [name, kind] of Object.entries(types)) {
        if (kind === 'number') for (const value of vectorCounts) cases.push({ ...base, [name]: value });
        else if (kind === 'bool') cases.push({ ...base, [name]: false });
        else if (typeof kind === 'object') for (const value of kind.values.slice(1)) cases.push({ ...base, [name]: value });
    }
    return cases;
}

const vectors = {};
for (const code of languages) {
    vectors[code] = [];
    for (const [key, entry] of Object.entries(shared[code])) {
        if (typeof entry === 'string') continue;
        for (const args of sampleArgs(parameters[key.split('.').at(-1)])) vectors[code].push({ key, args, output: render(entry, args) });
    }
}
const vectorLines = Object.entries(vectors).map(([code, list]) => `${JSON.stringify(code)}:${JSON.stringify(list)}`);
const vectorFile = new URL('Tests/HappyCoreTests/Fixtures/translation-vectors.json', root);
const vectorText = `{\n${vectorLines.join(',\n')}\n}\n`;

// MARK: Write or check

// Rewriting an identical file makes the Swift driver recompile it too.
const stale = [];
function writeOrCheck(url, text) {
    if (existsSync(url) && readFileSync(url, 'utf8') === text) return;
    if (check) stale.push(url.pathname.slice(root.pathname.length));
    else writeFileSync(url, text);
}

const wanted = new Set(files.keys());
if (!check) mkdirSync(generatedDir, { recursive: true });
if (existsSync(generatedDir)) for (const name of readdirSync(generatedDir)) {
    if (wanted.has(name)) continue;
    if (check) stale.push(`Sources/HappyCore/Localization/Generated/${name} (not generated)`);
    else rmSync(new URL(name, generatedDir));
}
for (const [name, text] of files) writeOrCheck(new URL(name, generatedDir), text);
writeOrCheck(vectorFile, vectorText);
writeOrCheck(guestFile, guestSwift);

if (check) {
    if (stale.length) {
        console.error(`Stale: ${stale.join(', ')}.\nRun node packages/happy-ios/scripts/generate-translations.mjs`);
        process.exit(1);
    }
    try {
        execFileSync(process.execPath, [new URL('check-localization.mjs', import.meta.url).pathname], { stdio: 'inherit' });
    } catch {
        process.exit(1);
    }
    console.log(`${entries.size} keys in ${languages.length} languages: up to date.`);
} else {
    const ownCount = [...entries.values()].filter(entry => entry.source === 'own').length;
    console.log(`${entries.size} keys (${entries.size - ownCount} shared, ${ownCount} this app's, ${guestKeys.length} of them the guest chat's) in ${languages.length} languages.`);
}
