import { z } from 'zod';
const identifier = z.string().min(1).max(256).refine(value => value.trim().length > 0);
export const ApplicationSessionMetadataSchema = z.object({ appId: identifier, bindingId: identifier }).strict();
export type ApplicationSessionMetadata = z.infer<typeof ApplicationSessionMetadataSchema>;
/** Provenance is explicit metadata; paths and titles never classify a session. */
export function isApplicationSession(metadata: unknown): metadata is { application: ApplicationSessionMetadata } {
    if (!metadata || typeof metadata !== 'object') return false;
    const application = (metadata as Record<string, unknown>).application;
    // Ordinary sessions have no application. Avoid allocating validation
    // failures for every row, but still validate all supplied metadata.
    return application != null && ApplicationSessionMetadataSchema.safeParse(application).success;
}
