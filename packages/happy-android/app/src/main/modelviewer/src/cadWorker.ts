/// <reference lib="webworker" />
/**
 * Tessellates a CAD file (STEP, IGES, BREP) with OpenCascade, off the page's
 * thread: a large assembly takes seconds to mesh, and the window must keep
 * answering while it does. The WebAssembly build ships beside the app and is
 * fetched from there, never from a CDN.
 */
import occtImport from "occt-import-js";
import wasmUrl from "occt-import-js/dist/occt-import-js.wasm?url";
import type { CadMesh, CadReply, CadRequest } from "./cadTypes";

let occt: ReturnType<typeof occtImport> | undefined;

self.onmessage = (event: MessageEvent<CadRequest>) => {
    void cadRead(event.data).then(
        (reply) =>
            self.postMessage(
                reply,
                reply.type === "meshes"
                    ? reply.meshes.flatMap((mesh) => [
                          mesh.position.buffer,
                          mesh.index.buffer,
                          ...(mesh.normal ? [mesh.normal.buffer] : []),
                      ])
                    : [],
            ),
        (error: unknown) =>
            self.postMessage({
                type: "error",
                message:
                    error instanceof Error && error.message
                        ? error.message
                        : "The CAD file could not be read.",
            } satisfies CadReply),
    );
};

async function cadRead(request: CadRequest): Promise<CadReply> {
    occt ??= occtImport({ locateFile: () => new URL(wasmUrl, self.location.href).href });
    const module = await occt;
    const result = module.ReadFile(request.format, new Uint8Array(request.bytes), null);
    if (!result.success) return { type: "error", message: "This CAD file could not be read." };
    const meshes: CadMesh[] = result.meshes.map((mesh) => ({
        position: Float32Array.from(mesh.attributes.position.array),
        ...(mesh.attributes.normal
            ? { normal: Float32Array.from(mesh.attributes.normal.array) }
            : {}),
        index: Uint32Array.from(mesh.index.array),
        color: mesh.color ?? null,
        faces: (mesh.brep_faces ?? []).map((face) => ({
            first: face.first,
            last: face.last,
            color: face.color ?? null,
        })),
    }));
    return { type: "meshes", meshes };
}
