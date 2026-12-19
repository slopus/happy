import type { LanguageRegistration } from '@shikijs/types';

import bat from '@shikijs/langs/bat';
import c from '@shikijs/langs/c';
import cmake from '@shikijs/langs/cmake';
import codeowners from '@shikijs/langs/codeowners';
import cpp from '@shikijs/langs/cpp';
import csharp from '@shikijs/langs/csharp';
import css from '@shikijs/langs/css';
import dart from '@shikijs/langs/dart';
import diff from '@shikijs/langs/diff';
import docker from '@shikijs/langs/docker';
import dotenv from '@shikijs/langs/dotenv';
import elixir from '@shikijs/langs/elixir';
import gitCommit from '@shikijs/langs/git-commit';
import gitRebase from '@shikijs/langs/git-rebase';
import go from '@shikijs/langs/go';
import graphql from '@shikijs/langs/graphql';
import groovy from '@shikijs/langs/groovy';
import hcl from '@shikijs/langs/hcl';
import html from '@shikijs/langs/html';
import ini from '@shikijs/langs/ini';
import java from '@shikijs/langs/java';
import javascript from '@shikijs/langs/javascript';
import json from '@shikijs/langs/json';
import json5 from '@shikijs/langs/json5';
import jsonc from '@shikijs/langs/jsonc';
import jsonl from '@shikijs/langs/jsonl';
import jsx from '@shikijs/langs/jsx';
import kotlin from '@shikijs/langs/kotlin';
import less from '@shikijs/langs/less';
import lua from '@shikijs/langs/lua';
import make from '@shikijs/langs/make';
import markdown from '@shikijs/langs/markdown';
import mdx from '@shikijs/langs/mdx';
import mermaid from '@shikijs/langs/mermaid';
import nginx from '@shikijs/langs/nginx';
import objectiveC from '@shikijs/langs/objective-c';
import objectiveCpp from '@shikijs/langs/objective-cpp';
import perl from '@shikijs/langs/perl';
import php from '@shikijs/langs/php';
import powershell from '@shikijs/langs/powershell';
import prisma from '@shikijs/langs/prisma';
import proto from '@shikijs/langs/proto';
import python from '@shikijs/langs/python';
import r from '@shikijs/langs/r';
import ruby from '@shikijs/langs/ruby';
import rust from '@shikijs/langs/rust';
import scala from '@shikijs/langs/scala';
import scss from '@shikijs/langs/scss';
import shellscript from '@shikijs/langs/shellscript';
import sql from '@shikijs/langs/sql';
import svelte from '@shikijs/langs/svelte';
import swift from '@shikijs/langs/swift';
import toml from '@shikijs/langs/toml';
import tsx from '@shikijs/langs/tsx';
import typescript from '@shikijs/langs/typescript';
import vue from '@shikijs/langs/vue';
import xml from '@shikijs/langs/xml';
import yaml from '@shikijs/langs/yaml';
import zig from '@shikijs/langs/zig';

const rawWebLanguages: Record<string, LanguageRegistration[]> = {
    // Web / TypeScript / JavaScript
    typescript,
    ts: typescript,
    cts: typescript,
    mts: typescript,
    tsx,
    javascript,
    js: javascript,
    cjs: javascript,
    mjs: javascript,
    jsx,
    json,
    jsonc,
    json5,
    jsonl,
    html,
    htm: html,
    css,
    scss,
    less,
    vue,
    svelte,
    markdown,
    md: markdown,
    mdx,
    mermaid,
    mmd: mermaid,

    // Config / Data / DevOps
    yaml,
    yml: yaml,
    toml,
    xml,
    ini,
    properties: ini,
    dotenv,
    env: dotenv,
    nginx,
    docker,
    dockerfile: docker,
    make,
    makefile: make,
    cmake,
    hcl,
    tf: hcl,
    tfvars: hcl,
    terraform: hcl,
    proto,
    protobuf: proto,
    graphql,
    gql: graphql,
    prisma,
    sql,
    diff,
    patch: diff,
    'git-commit': gitCommit,
    'git-rebase': gitRebase,
    codeowners,

    // Shell / Scripting
    shellscript,
    sh: shellscript,
    bash: shellscript,
    zsh: shellscript,
    shell: shellscript,
    bat,
    batch: bat,
    cmd: bat,
    powershell,
    ps: powershell,
    ps1: powershell,

    // Systems / Backend / Mobile
    python,
    py: python,
    go,
    rust,
    rs: rust,
    java,
    kotlin,
    kt: kotlin,
    kts: kotlin,
    swift,
    c,
    cpp,
    'c++': cpp,
    h: objectiveCpp,
    hpp: cpp,
    cc: cpp,
    cxx: cpp,
    csharp,
    'c#': csharp,
    cs: csharp,
    'objective-c': objectiveC,
    objc: objectiveC,
    'objective-cpp': objectiveCpp,
    mm: objectiveCpp,
    ruby,
    rb: ruby,
    php,
    lua,
    dart,
    zig,
    groovy,
    perl,
    r,
    scala,
    elixir,
};

export const SHIKI_WEB_LANGUAGES: Record<string, LanguageRegistration[]> = Object.assign(
    Object.create(null) as Record<string, LanguageRegistration[]>,
    rawWebLanguages,
);

/**
 * Ensures the requested language/alias identifier is declared on the primary
 * grammar registration so Shiki recognizes aliases like "cmd" or "tf" that
 * @pierre/diffs maps from filenames even when the underlying grammar omits them.
 */
export function resolveBundledWebLanguage(lang: string): LanguageRegistration[] | null {
    const registrations = SHIKI_WEB_LANGUAGES[lang];
    if (!registrations || registrations.length === 0) {
        return null;
    }
    const alreadyDeclared = registrations.some(
        (reg) => reg.name === lang || (Array.isArray(reg.aliases) && reg.aliases.includes(lang)),
    );
    if (alreadyDeclared) {
        return registrations;
    }
    const lastIndex = registrations.length - 1;
    const primary = registrations[lastIndex];
    const next = registrations.slice();
    next[lastIndex] = {
        ...primary,
        aliases: [...(primary.aliases ?? []), lang],
    };
    return next;
}
