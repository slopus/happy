import type { FileReference } from '@/components/fileWorkspace/context';
export async function transferMotionReference(_source: string, _target: string, reference: FileReference, prompt: string, _active: () => boolean) {
    if (reference.motion) throw new Error('Film collaboration handoff requires the Web workbench.');
    return { reference, prompt };
}
