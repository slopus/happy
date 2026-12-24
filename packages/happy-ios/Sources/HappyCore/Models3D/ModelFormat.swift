import Foundation

/// The 3D formats desktop's model viewer draws (`modelFormat.ts`), by the
/// parser that reads them. A file's name is the only thing that says it is
/// a model: none of these has a media type the hosts agree on, and several
/// are text that would otherwise be read as source. This is the one place
/// a name becomes a format; everything past it carries the format.
public enum ModelFormat: String, CaseIterable, Equatable, Sendable {
    case glb, gltf, stl, obj, ply, fbx
    case threeMF = "3mf"
    case amf, dae
    case threeDS = "3ds"
    case usd, usdz, wrl, step, iges, brep, gcode, pcd, xyz, vtk, vox, lwo, kmz

    private static let extensions: [String: ModelFormat] = [
        "3ds": .threeDS, "3mf": .threeMF, "amf": .amf, "brep": .brep, "dae": .dae, "fbx": .fbx, "gcode": .gcode,
        "glb": .glb, "gltf": .gltf, "iges": .iges, "igs": .iges, "kmz": .kmz, "lwo": .lwo, "obj": .obj, "pcd": .pcd,
        "ply": .ply, "step": .step, "stl": .stl, "stp": .step, "usd": .usd, "usda": .usd, "usdc": .usd, "usdz": .usdz,
        "vox": .vox, "vtk": .vtk, "vtp": .vtk, "wrl": .wrl, "xyz": .xyz,
    ]

    /// Every extension the viewer opens, desktop's `MODEL_EXTENSIONS`.
    public static var allExtensions: [String] { extensions.keys.sorted() }

    /// The format a path names, or nil when it is not a model.
    public init?(path: String) {
        let name = (path.split(separator: "/", omittingEmptySubsequences: false).last.map(String.init) ?? path).lowercased()
        guard let dot = name.lastIndex(of: "."), dot != name.startIndex,
              let format = Self.extensions[String(name[name.index(after: dot)...])] else { return nil }
        self = format
    }

    /// The `model/*` media types that name a format; `model/mtl` is an
    /// OBJ's materials, not a model.
    private static let mimeTypes: [String: ModelFormat] = [
        "3mf": .threeMF, "gltf-binary": .glb, "gltf+json": .gltf, "iges": .iges, "obj": .obj, "step": .step,
        "stl": .stl, "vnd.collada+xml": .dae, "vnd.usdz+zip": .usdz, "vrml": .wrl,
    ]

    /// The format a path names, else the one its `model/*` media type
    /// names (`model/x-stl` as `model/stl`), so a model a tool presented
    /// under an odd name is still one; nil when neither says it is a model.
    public init?(path: String, mimeType: String) {
        if let format = ModelFormat(path: path) { self = format; return }
        let type = (mimeType.split(separator: ";").first.map(String.init) ?? "").trimmingCharacters(in: .whitespaces).lowercased()
        guard type.hasPrefix("model/") else { return nil }
        let subtype = String(type.dropFirst("model/".count))
        let bare = subtype.hasPrefix("x-") ? String(subtype.dropFirst(2)) : subtype
        guard let format = Self.mimeTypes[subtype] ?? Self.mimeTypes[bare] ?? Self.extensions[bare] else { return nil }
        self = format
    }

    /// What reads it on this phone: SceneKit and Model I/O, or our own
    /// glTF and point readers. Desktop's other formats (FBX, 3MF, CAD and
    /// the rest) have no native reader here, so they have no preview, only
    /// their file to save.
    public enum Reader: Equatable, Sendable {
        /// `GLTFModel`.
        case gltf
        /// Model I/O (`MDLAsset`): its own materials, else the bare grey.
        case modelIO
        /// SceneKit's own scene reader, which keeps USD's materials and motion.
        case sceneKit
        /// `ModelPoints.xyz`.
        case points
    }

    public var reader: Reader? {
        switch self {
        case .glb, .gltf: .gltf
        case .stl, .obj, .ply: .modelIO
        case .usd, .usdz: .sceneKit
        case .xyz: .points
        default: nil
        }
    }

    /// Whether this phone draws it.
    public var isShown: Bool { reader != nil }

    /// Printing and CAD formats are Z-up; they are stood up in the Y-up scene.
    public var isZUp: Bool {
        switch self {
        case .stl, .threeMF, .amf, .threeDS, .step, .iges, .brep: true
        default: false
        }
    }

    /// Geometry with no material of its own, drawn in the bare grey on both sides.
    public var isBare: Bool {
        switch self {
        case .stl, .ply, .xyz, .vtk, .pcd: true
        default: false
        }
    }
}
