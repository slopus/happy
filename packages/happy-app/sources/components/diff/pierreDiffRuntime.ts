import * as main from '@pierre/diffs';
import * as react from '@pierre/diffs/react';

export type PierreDiffRuntime = {
    main: typeof main;
    react: typeof react;
};

export function getPierreDiffRuntime(): PierreDiffRuntime {
    return { main, react };
}
