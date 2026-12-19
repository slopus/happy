import type { PierreDiffRuntime } from './pierreDiffRuntime';

export function getPierreDiffRuntime(): PierreDiffRuntime {
    throw new Error('Pierre diff runtime is only available on web');
}
