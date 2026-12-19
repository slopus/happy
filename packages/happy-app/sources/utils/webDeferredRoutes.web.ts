import type * as React from 'react';

export type ExpoRouterRequireContext = {
    (id: string): { default?: React.ComponentType<any>; [key: string]: unknown };
    keys(): string[];
    resolve(id: string): string;
    id: string;
};

/**
 * Single lazy chunk holding all non-`/new` routes on Web (sessions, projects,
 * scheduled tasks, settings, artifacts, machine, public share, dev tools).
 * Keeping them in one lazy context avoids pairwise async-chunk intersections
 * that would cause Metro's `extractCommonChunk` to re-emit an eager `__common.js`.
 */
export const deferredRoutesCtx: ExpoRouterRequireContext = (require as unknown as {
    context: (dir: string, recursive: boolean, filter: RegExp, mode: 'sync') => ExpoRouterRequireContext;
}).context(
    '../app',
    true,
    /^(?:\.\/)(?!(?:(?:.+\/)?_layout\.[tj]sx?$|\(app\)\/index\.[tj]sx?$|\(app\)\/new\/index\.[tj]sx?$|\+html\.[tj]sx?$|.*(?:\+api|\+middleware|\+native-intent)\.[tj]sx?$|.*\.test\.[cm]?[jt]sx?$|.*\.d\.ts$|.*\.(?:ios|android|native)\.[tj]sx?$)).*\.[tj]sx?$/,
    'sync',
);
