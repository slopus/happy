#!/usr/bin/env node
// Refuses words that would reach the screens without a translation, and
// display code that formats for American English whatever the language.
//
// 1. A string literal with English words handed to something people read
//    (a label's text, a button's title, a placeholder, VoiceOver, an alert,
//    a menu) in the screens' sources. Their words come from `L` (the typed
//    catalogs, Localization/*.json) or `Strings`.
// 2. `Locale(identifier: "en_US")` anywhere in Sources: display code uses
//    `AppLocalization.locale`; machine formats use `en_US_POSIX`.
// 3. `.formatted(…)` of a date or number in the screens' sources without
//    `AppLocalization.locale`: it would follow the device's language, not
//    the one the screens speak.
//
// A line that must keep its literal says why with `// localization: ignore`
// (a brand, a debug-only screen) or `// localization: machine` (a format
// nobody reads as words).
//
// Run: node packages/happy-ios/scripts/check-localization.mjs
// (also run by generate-translations.mjs --check, through check-localization.sh)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('../Sources/', import.meta.url).pathname;
const screens = ['HappyUI', 'HappyGuestUI', 'HappyApp'];
// Debug screens, fixtures and generated words are not the app's own copy.
const skipped = /\/(Strings|Generated|Fixtures|Perf|Debug)\/|Preview|Fixtures?ViewController|GuestText\.swift$/;

// Where a literal is read by people.
const sinks = [
    /\.(text|title|placeholder|string|accessibilityLabel|accessibilityHint|accessibilityValue|prompt|message)\s*=\s*$/,
    /\b(setTitle|Alerts\.show|Alerts\.confirm|showNotice|terminate)\(\s*$/,
    /\b(UIAlertAction|UIAction|UIMenu|RoundButton|UIAlertController|UIBarButtonItem|Entry|SettingsRow|ItemRowView|ItemGroupView)\((?:[^()]*,)?\s*(title|message|label|subtitle|detail|footer):\s*$/,
    /\b(title|message|label|placeholder|accessibilityLabel|subtitle|footer|detail):\s*$/,
];
const words = text => /[A-Za-z]{2,}/.test(text) && (/\s/.test(text.trim()) || /^[A-Z][a-z]/.test(text));
const marked = line => /\/\/\s*localization:\s*(ignore|machine)/.test(line);

function* swiftFiles(dir) {
    for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) yield* swiftFiles(path);
        else if (name.endsWith('.swift')) yield path;
    }
}

/// Each string literal on `line` that is not inside a comment, with what
/// precedes it on the line.
function literals(line) {
    const found = [];
    let i = 0;
    while (i < line.length) {
        if (line.startsWith('//', i)) break;
        if (line[i] === '#' && line[i + 1] === '"') { const end = line.indexOf('"#', i + 2); i = end < 0 ? line.length : end + 2; continue; }
        if (line[i] !== '"' || line.startsWith('"""', i)) { i++; continue; }
        let j = i + 1, text = '', depth = 0;
        while (j < line.length) {
            if (depth === 0 && line[j] === '"') break;
            if (line[j] === '\\' && line[j + 1] === '(') { depth++; j += 2; text += ' '; continue; }
            if (depth > 0 && line[j] === ')') { depth--; j++; continue; }
            if (line[j] === '\\') { j += 2; continue; }
            if (depth === 0) text += line[j];
            j++;
        }
        found.push({ before: line.slice(0, i), text });
        i = j + 1;
    }
    return found;
}

const problems = [];
for (const top of screens) {
    for (const path of swiftFiles(join(root, top))) {
        const name = relative(root, path);
        if (skipped.test('/' + name)) continue;
        readFileSync(path, 'utf8').split('\n').forEach((line, index) => {
            if (marked(line) || /^\s*(\/\/|\*|\/\*)/.test(line) || /\b(Log|NSLog|print|os_log|event|note|assertionFailure|fatalError|precondition)\(/.test(line)) return;
            for (const { before, text } of literals(line)) {
                if (!words(text)) continue;
                const lead = before.replace(/\s+$/, '').replace(/\s*\?\?\s*$/, ' = ').replace(/[?:]\s*$/, m => m) + (before.endsWith(' ') ? ' ' : '');
                const context = before.trimEnd();
                const ternary = /[?:]$/.test(context) && /\b(text|title|placeholder|accessibilityLabel)\s*=|title:|setTitle\(/.test(context);
                if (ternary || sinks.some(sink => sink.test(context) || sink.test(lead))) {
                    problems.push(`${name}:${index + 1}: "${text}" reaches the screens untranslated; add it to Localization/en.json and read it from L`);
                }
            }
        });
    }
}
for (const path of swiftFiles(root)) {
    const name = relative(root, path);
    if (/\/Generated\//.test('/' + name)) continue;
    readFileSync(path, 'utf8').split('\n').forEach((line, index) => {
        if (marked(line) || /^\s*\/\//.test(line)) return;
        if (/Locale\(identifier:\s*"en_US"\)/.test(line)) {
            problems.push(`${name}:${index + 1}: en_US formats for American English; use AppLocalization.locale (or en_US_POSIX for a machine format)`);
        }
        const screen = screens.some(top => name.startsWith(top + '/')) && !/Fixture/.test(name);
        if (screen && /\.formatted\((?!\s*\.iso8601)/.test(line) && !/locale/i.test(line)) {
            problems.push(`${name}:${index + 1}: .formatted follows the device's language; add .locale(AppLocalization.locale)`);
        }
    });
}

if (problems.length) {
    console.error(problems.join('\n'));
    console.error(`\n${problems.length} localization problem${problems.length === 1 ? '' : 's'}. Mark a line that must keep its literal with // localization: ignore (or: machine).`);
    process.exit(1);
}
console.log('Localization check: no untranslated words, en_US or device-language formats in the screens.');
