/** Indexed immutable chunks are independent; bound work in flight without changing the v1 wire contract. */
export async function uploadPortableContextChunks(
    text: string,
    append: (index: number, chunk: string) => Promise<void>,
    assertCurrent: () => void,
): Promise<number> {
    const chunkSize = 48_000;
    const chunks = Math.ceil(text.length / chunkSize);
    let next = 0;
    let failed = false;
    let failure: unknown;
    const upload = async () => {
        while (!failed && next < chunks) {
            try {
                assertCurrent();
                const index = next++;
                await append(index, text.slice(index * chunkSize, (index + 1) * chunkSize));
                assertCurrent();
            } catch (error) {
                if (!failed) { failed = true; failure = error; }
            }
        }
    };
    // Wait for every outstanding append even on failure; never commit a partial archive.
    await Promise.all(Array.from({ length: Math.min(8, chunks) }, upload));
    if (failed) throw failure;
    assertCurrent();
    return chunks;
}
