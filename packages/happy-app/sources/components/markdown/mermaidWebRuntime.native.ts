import type { MermaidRuntime } from './mermaidRuntime';

export function getWebMermaidRuntime(): Promise<MermaidRuntime> {
    return Promise.reject(new Error('Web Mermaid runtime is only available on web'));
}
