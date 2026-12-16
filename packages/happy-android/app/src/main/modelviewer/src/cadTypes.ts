/** The CAD formats OpenCascade reads, as its reader names them. */
export type CadFormat = "step" | "iges" | "brep";

export interface CadRequest {
    readonly format: CadFormat;
    readonly bytes: ArrayBuffer;
}

type Rgb = readonly [number, number, number];

/** One tessellated body: triangles, and the CAD faces they came from with their colors. */
export interface CadMesh {
    readonly position: Float32Array;
    readonly normal?: Float32Array;
    readonly index: Uint32Array;
    /** The body's own color, 0–1 per channel, or `null` when the file gives none. */
    readonly color: Rgb | null;
    /** Triangle ranges, inclusive, of each face, and the face's color when it has its own. */
    readonly faces: readonly {
        readonly first: number;
        readonly last: number;
        readonly color: Rgb | null;
    }[];
}

export type CadReply =
    | { readonly type: "meshes"; readonly meshes: readonly CadMesh[] }
    | { readonly type: "error"; readonly message: string };
