/**
 * The 3D formats the model viewer can draw, by the parser that reads them.
 *
 * A file's name is the only thing that says it is a model: none of these has a
 * media type the hosts agree on, and several are text that would otherwise be
 * read as source. This is the one boundary where the name is turned into a
 * format; everything past it carries the format explicitly.
 */
export type ModelFormat =
    | "glb"
    | "gltf"
    | "stl"
    | "obj"
    | "ply"
    | "fbx"
    | "3mf"
    | "amf"
    | "dae"
    | "3ds"
    | "usd"
    | "usdz"
    | "wrl"
    | "step"
    | "iges"
    | "brep"
    | "gcode"
    | "pcd"
    | "xyz"
    | "vtk"
    | "vox"
    | "lwo"
    | "kmz";

const EXTENSION_FORMAT: Readonly<Record<string, ModelFormat>> = {
    "3ds": "3ds",
    "3mf": "3mf",
    amf: "amf",
    brep: "brep",
    dae: "dae",
    fbx: "fbx",
    gcode: "gcode",
    glb: "glb",
    gltf: "gltf",
    iges: "iges",
    igs: "iges",
    kmz: "kmz",
    lwo: "lwo",
    obj: "obj",
    pcd: "pcd",
    ply: "ply",
    step: "step",
    stl: "stl",
    stp: "step",
    usd: "usd",
    usda: "usd",
    usdc: "usd",
    usdz: "usdz",
    vox: "vox",
    vtk: "vtk",
    vtp: "vtk",
    wrl: "wrl",
    xyz: "xyz",
};

/** Every extension the model viewer opens. */
export const MODEL_EXTENSIONS: readonly string[] = Object.keys(EXTENSION_FORMAT);

/** The format a path names, or `undefined` when it is not a model this viewer reads. */
export function modelFormat(path: string): ModelFormat | undefined {
    const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
    const dot = name.lastIndexOf(".");
    return dot > 0 ? EXTENSION_FORMAT[name.slice(dot + 1)] : undefined;
}
