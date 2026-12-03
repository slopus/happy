import * as z from 'zod';

/** Reference lives inside the encrypted message; blob bytes use the session blob key. */
export const ToolPayloadBlobRefSchema = z.object({
    version: z.literal(1),
    encoding: z.literal('json'),
    ref: z.string().min(1).max(2048),
    byteLength: z.number().int().positive().max(50 * 1024 * 1024),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

export type ToolPayloadBlobRef = z.infer<typeof ToolPayloadBlobRefSchema>;
