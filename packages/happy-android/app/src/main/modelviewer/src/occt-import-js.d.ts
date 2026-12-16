/** The part of occt-import-js's interface the CAD worker uses; the package ships no types. */
declare module "occt-import-js" {
    type Rgb = [number, number, number];
    interface OcctMesh {
        name?: string;
        color?: Rgb;
        brep_faces?: { first: number; last: number; color?: Rgb | null }[];
        attributes: {
            position: { array: number[] };
            normal?: { array: number[] };
        };
        index: { array: number[] };
    }
    interface OcctResult {
        success: boolean;
        meshes: OcctMesh[];
    }
    interface Occt {
        ReadFile(format: string, content: Uint8Array, params: object | null): OcctResult;
    }
    export default function occtImport(overrides?: {
        locateFile?: (path: string) => string;
    }): Promise<Occt>;
}
