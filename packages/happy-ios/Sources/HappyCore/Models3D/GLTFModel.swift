import Foundation

/// A glTF 2.0 model (`.glb` binary or `.gltf` JSON) read into plain
/// arrays a renderer draws: the nodes with their transforms, the meshes'
/// triangles, lines and points, and their materials and pictures. What
/// three's GLTFLoader gives desktop, less skins and motion.
///
/// A model is a document, so it reads only what it carries inside itself,
/// as desktop's viewer does: a buffer or a picture it names by an address
/// of its own is refused, never fetched. Draco- and meshopt-compressed
/// meshes are refused by name.
public struct GLTFModel: Sendable {
    public struct Image: Sendable {
        public var data: Data
        public var mimeType: String?
    }

    public struct Material: Sendable {
        /// RGBA, linear, 0…1.
        public var baseColor: [Float] = [1, 1, 1, 1]
        /// Indices into `images`.
        public var baseColorTexture: Int?
        public var metallic: Float = 1
        public var roughness: Float = 1
        /// Metalness in its blue channel, roughness in its green.
        public var metallicRoughnessTexture: Int?
        public var normalTexture: Int?
        public var occlusionTexture: Int?
        /// RGB.
        public var emissive: [Float] = [0, 0, 0]
        public var emissiveTexture: Int?
        public var doubleSided = false
        public var blends = false
        public var alphaCutoff: Float?
        /// `KHR_materials_unlit`: its colour as it is, never lit.
        public var unlit = false

        /// glTF's default: white, fully metallic and fully rough.
        public init() {}
    }

    public enum Mode: Int, Sendable {
        case points = 0, lines = 1, lineLoop = 2, lineStrip = 3, triangles = 4, triangleStrip = 5, triangleFan = 6
    }

    public struct Primitive: Sendable {
        public var mode: Mode
        /// xyz per vertex.
        public var positions: [Float]
        /// xyz per vertex.
        public var normals: [Float]?
        /// uv per vertex, glTF's origin at the top left.
        public var texcoords: [Float]?
        /// rgba per vertex.
        public var colors: [Float]?
        /// Every vertex in order when the primitive names none.
        public var indices: [UInt32]
        public var material: Int?
    }

    public struct Node: Sendable {
        public var mesh: Int?
        public var children: [Int]
        /// Column-major 4×4.
        public var matrix: [Float]
    }

    public var nodes: [Node]
    /// The scene's root nodes.
    public var roots: [Int]
    /// Each mesh's primitives.
    public var meshes: [[Primitive]]
    public var materials: [Material]
    public var images: [Image]

    public enum Failure: Error, Equatable, LocalizedError {
        case notGLTF
        case version(String)
        case compressed(String)
        case external
        case malformed(String)

        public var errorDescription: String? {
            switch self {
            case .notGLTF: "This is not a glTF model."
            case .version(let version): "This model is glTF \(version); only glTF 2.0 can be shown."
            case .compressed(let name): "This model is compressed with \(name), which this phone can’t read yet."
            case .external: "This model needs files beside it that it doesn’t carry."
            case .malformed(let what): "This model could not be read (\(what))."
            }
        }
    }

    // MARK: Reading

    /// Reads a `.glb` or a self-contained `.gltf`.
    public static func read(_ data: Data) throws -> GLTFModel {
        let (json, binary) = try split(data)
        let document: Document
        do {
            document = try JSONDecoder().decode(Document.self, from: json)
        } catch {
            throw Failure.notGLTF
        }
        guard let version = document.asset?.version else { throw Failure.notGLTF }
        guard version.hasPrefix("2") else { throw Failure.version(version) }
        for required in document.extensionsRequired ?? [] {
            switch required {
            case "KHR_draco_mesh_compression": throw Failure.compressed("Draco")
            case "EXT_meshopt_compression", "KHR_meshopt_compression": throw Failure.compressed("meshopt")
            default: continue
            }
        }
        let buffers = try (document.buffers ?? []).enumerated().map { index, buffer -> Data in
            if let uri = buffer.uri { return try decode(uri) }
            guard index == 0, let binary else { throw Failure.malformed("buffer \(index) has no data") }
            return binary
        }
        let reader = Accessors(document: document, buffers: buffers)
        var meshes: [[Primitive]] = []
        for mesh in document.meshes ?? [] {
            var primitives: [Primitive] = []
            for primitive in mesh.primitives {
                if primitive.extensions?["KHR_draco_mesh_compression"] != nil { throw Failure.compressed("Draco") }
                guard let position = primitive.attributes["POSITION"] else { continue }
                let positions = try reader.floats(position, components: 3)
                let count = positions.count / 3
                let indices = try primitive.indices.map { try reader.indices($0) } ?? (0..<UInt32(count)).map { $0 }
                guard indices.allSatisfy({ Int($0) < count }) else { throw Failure.malformed("an index past its vertices") }
                let mode = Mode(rawValue: primitive.mode ?? 4) ?? .triangles
                primitives.append(Primitive(
                    mode: mode, positions: positions,
                    normals: try primitive.attributes["NORMAL"].map { try reader.floats($0, components: 3) }.flatMap { $0.count == positions.count ? $0 : nil },
                    texcoords: try primitive.attributes["TEXCOORD_0"].map { try reader.floats($0, components: 2) }.flatMap { $0.count == count * 2 ? $0 : nil },
                    colors: try primitive.attributes["COLOR_0"].map { try reader.colors($0) }.flatMap { $0.count == count * 4 ? $0 : nil },
                    indices: indices, material: primitive.material
                ))
            }
            meshes.append(primitives)
        }
        let textures = document.textures ?? []
        func image(_ info: Document.TextureInfo?) -> Int? {
            guard let index = info?.index, textures.indices.contains(index) else { return nil }
            return textures[index].source
        }
        let materials = (document.materials ?? []).map { source -> Material in
            var material = Material()
            if let pbr = source.pbrMetallicRoughness {
                if let color = pbr.baseColorFactor, color.count == 4 { material.baseColor = color }
                material.baseColorTexture = image(pbr.baseColorTexture)
                material.metallic = pbr.metallicFactor ?? 1
                material.roughness = pbr.roughnessFactor ?? 1
                material.metallicRoughnessTexture = image(pbr.metallicRoughnessTexture)
            }
            material.normalTexture = image(source.normalTexture)
            material.occlusionTexture = image(source.occlusionTexture)
            if let emissive = source.emissiveFactor, emissive.count == 3 { material.emissive = emissive }
            material.emissiveTexture = image(source.emissiveTexture)
            material.doubleSided = source.doubleSided ?? false
            material.blends = source.alphaMode == "BLEND"
            if source.alphaMode == "MASK" { material.alphaCutoff = source.alphaCutoff ?? 0.5 }
            material.unlit = source.extensions?["KHR_materials_unlit"] != nil
            return material
        }
        // A picture it can't read leaves its surface untextured rather than the model unshown.
        let images = (document.images ?? []).map { image -> Image in
            if let uri = image.uri { return Image(data: (try? decode(uri)) ?? Data(), mimeType: image.mimeType) }
            if let view = image.bufferView, let data = try? reader.view(view) { return Image(data: data, mimeType: image.mimeType) }
            return Image(data: Data(), mimeType: image.mimeType)
        }
        let nodes = (document.nodes ?? []).map { node in
            Node(mesh: node.mesh, children: node.children ?? [], matrix: node.matrix.flatMap { $0.count == 16 ? $0 : nil } ?? transform(node))
        }
        var roots: [Int]
        if let scenes = document.scenes, !scenes.isEmpty {
            roots = scenes[min(max(document.scene ?? 0, 0), scenes.count - 1)].nodes ?? []
        } else {
            // No scene: every node no other node holds.
            let held = Set(nodes.flatMap(\.children))
            roots = nodes.indices.filter { !held.contains($0) }
        }
        roots = roots.filter { nodes.indices.contains($0) }
        return GLTFModel(nodes: nodes, roots: roots, meshes: meshes, materials: materials, images: images)
    }

    /// The JSON and the binary chunk of a `.glb`, or the JSON of a `.gltf`.
    static func split(_ data: Data) throws -> (json: Data, binary: Data?) {
        let bytes = [UInt8](data)
        func word(_ at: Int) -> UInt32 {
            UInt32(bytes[at]) | UInt32(bytes[at + 1]) << 8 | UInt32(bytes[at + 2]) << 16 | UInt32(bytes[at + 3]) << 24
        }
        guard bytes.count >= 12, word(0) == 0x4654_6C67 else {
            // Text: a `.gltf`, which starts as JSON does.
            guard let first = bytes.first(where: { ![0x20, 0x09, 0x0A, 0x0D, 0xEF, 0xBB, 0xBF].contains($0) }), first == UInt8(ascii: "{") else { throw Failure.notGLTF }
            return (data, nil)
        }
        guard word(4) == 2 else { throw Failure.version(String(word(4))) }
        let length = min(Int(word(8)), bytes.count)
        var offset = 12
        var json: Data?
        var binary: Data?
        while offset + 8 <= length {
            let size = Int(word(offset))
            let type = word(offset + 4)
            let start = offset + 8
            guard start + size <= length else { throw Failure.malformed("a chunk past the file's end") }
            if type == 0x4E4F_534A, json == nil { json = Data(bytes[start..<(start + size)]) }
            if type == 0x004E_4942, binary == nil { binary = Data(bytes[start..<(start + size)]) }
            offset = start + size
        }
        guard let json else { throw Failure.notGLTF }
        return (json, binary)
    }

    /// A buffer's or a picture's `data:` address; any other is refused.
    static func decode(_ uri: String) throws -> Data {
        guard uri.hasPrefix("data:"), let comma = uri.firstIndex(of: ",") else { throw Failure.external }
        let header = uri[uri.index(uri.startIndex, offsetBy: 5)..<comma]
        let payload = String(uri[uri.index(after: comma)...])
        if header.hasSuffix(";base64") {
            guard let data = Data(base64Encoded: payload, options: .ignoreUnknownCharacters) else { throw Failure.malformed("a buffer's data") }
            return data
        }
        return Data((payload.removingPercentEncoding ?? payload).utf8)
    }

    /// A node's translation, rotation and scale as one column-major matrix.
    static func transform(_ node: Document.Node) -> [Float] {
        let t = node.translation.flatMap { $0.count == 3 ? $0 : nil } ?? [0, 0, 0]
        let r = node.rotation.flatMap { $0.count == 4 ? $0 : nil } ?? [0, 0, 0, 1]
        let s = node.scale.flatMap { $0.count == 3 ? $0 : nil } ?? [1, 1, 1]
        let (x, y, z, w) = (r[0], r[1], r[2], r[3])
        let rotation: [Float] = [
            1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
            2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
            2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
        ]
        return [
            rotation[0] * s[0], rotation[1] * s[0], rotation[2] * s[0], 0,
            rotation[3] * s[1], rotation[4] * s[1], rotation[5] * s[1], 0,
            rotation[6] * s[2], rotation[7] * s[2], rotation[8] * s[2], 0,
            t[0], t[1], t[2], 1,
        ]
    }

    // MARK: Accessors

    private struct Accessors {
        let document: Document
        let buffers: [Data]

        func accessor(_ index: Int) throws -> Document.Accessor {
            guard let accessors = document.accessors, accessors.indices.contains(index) else { throw Failure.malformed("accessor \(index)") }
            return accessors[index]
        }

        /// A buffer view's bytes.
        func view(_ index: Int) throws -> Data {
            guard let views = document.bufferViews, views.indices.contains(index) else { throw Failure.malformed("buffer view \(index)") }
            let view = views[index]
            guard buffers.indices.contains(view.buffer) else { throw Failure.malformed("buffer \(view.buffer)") }
            let buffer = buffers[view.buffer]
            let start = view.byteOffset ?? 0
            guard start >= 0, start + view.byteLength <= buffer.count else { throw Failure.malformed("a view past its buffer") }
            return buffer.subdata(in: (buffer.startIndex + start)..<(buffer.startIndex + start + view.byteLength))
        }

        static func width(_ type: String) -> Int {
            switch type {
            case "SCALAR": 1
            case "VEC2": 2
            case "VEC3": 3
            case "VEC4": 4
            case "MAT2": 4
            case "MAT3": 9
            case "MAT4": 16
            default: 0
            }
        }

        static func size(_ component: Int) -> Int {
            switch component {
            case 5120, 5121: 1
            case 5122, 5123: 2
            case 5125, 5126: 4
            default: 0
            }
        }

        /// Every value of accessor `index` as a float, `components` a vertex,
        /// a normalized integer read as 0…1 (or −1…1).
        func floats(_ index: Int, components: Int) throws -> [Float] {
            let accessor = try accessor(index)
            let width = Self.width(accessor.type)
            let size = Self.size(accessor.componentType)
            guard width > 0, size > 0 else { throw Failure.malformed("accessor \(index)'s type") }
            var out = [Float](repeating: 0, count: accessor.count * width)
            if let viewIndex = accessor.bufferView {
                let data = try view(viewIndex)
                let stride = document.bufferViews?[viewIndex].byteStride ?? width * size
                let offset = accessor.byteOffset ?? 0
                guard accessor.count == 0 || offset + (accessor.count - 1) * stride + width * size <= data.count else { throw Failure.malformed("accessor \(index) past its view") }
                let normalized = accessor.normalized ?? false
                data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
                    for element in 0..<accessor.count {
                        let base = offset + element * stride
                        for component in 0..<width {
                            let at = base + component * size
                            out[element * width + component] = Self.value(raw, at: at, type: accessor.componentType, normalized: normalized)
                        }
                    }
                }
            }
            if let sparse = accessor.sparse {
                let where_ = try view(sparse.indices.bufferView)
                let values = try view(sparse.values.bufferView)
                let indexSize = Self.size(sparse.indices.componentType)
                where_.withUnsafeBytes { (indexRaw: UnsafeRawBufferPointer) in
                    values.withUnsafeBytes { (valueRaw: UnsafeRawBufferPointer) in
                        for item in 0..<sparse.count {
                            let at = (sparse.indices.byteOffset ?? 0) + item * indexSize
                            guard at + indexSize <= indexRaw.count else { return }
                            let target = Int(Self.value(indexRaw, at: at, type: sparse.indices.componentType, normalized: false))
                            guard target < accessor.count else { continue }
                            for component in 0..<width {
                                let from = (sparse.values.byteOffset ?? 0) + (item * width + component) * size
                                guard from + size <= valueRaw.count else { return }
                                out[target * width + component] = Self.value(valueRaw, at: from, type: accessor.componentType, normalized: accessor.normalized ?? false)
                            }
                        }
                    }
                }
            }
            guard width == components else {
                // Only a colour comes as either width; anything else must be what it says.
                throw Failure.malformed("accessor \(index) has \(width) components, not \(components)")
            }
            return out
        }

        /// A colour accessor as RGBA, an RGB one opaque.
        func colors(_ index: Int) throws -> [Float] {
            let accessor = try accessor(index)
            let width = Self.width(accessor.type)
            let values = try floats(index, components: width)
            guard width == 3 else { return width == 4 ? values : [] }
            var out: [Float] = []
            out.reserveCapacity(values.count / 3 * 4)
            for start in stride(from: 0, to: values.count, by: 3) { out += [values[start], values[start + 1], values[start + 2], 1] }
            return out
        }

        func indices(_ index: Int) throws -> [UInt32] {
            let accessor = try accessor(index)
            guard Self.width(accessor.type) == 1 else { throw Failure.malformed("indices that aren't scalars") }
            return try floats(index, components: 1).map { UInt32(max(0, $0)) }
        }

        static func value(_ raw: UnsafeRawBufferPointer, at offset: Int, type: Int, normalized: Bool) -> Float {
            switch type {
            case 5126: return raw.loadUnaligned(fromByteOffset: offset, as: Float32.self)
            case 5125: return Float(UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: offset, as: UInt32.self)))
            case 5123:
                let value = UInt16(littleEndian: raw.loadUnaligned(fromByteOffset: offset, as: UInt16.self))
                return normalized ? Float(value) / 65535 : Float(value)
            case 5122:
                let value = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: offset, as: Int16.self))
                return normalized ? max(Float(value) / 32767, -1) : Float(value)
            case 5121:
                let value = raw[offset]
                return normalized ? Float(value) / 255 : Float(value)
            case 5120:
                let value = Int8(bitPattern: raw[offset])
                return normalized ? max(Float(value) / 127, -1) : Float(value)
            default: return 0
            }
        }
    }

    // MARK: Document

    struct Document: Decodable {
        struct Asset: Decodable { var version: String? }
        struct Scene: Decodable { var nodes: [Int]? }
        struct Node: Decodable {
            var mesh: Int?
            var children: [Int]?
            var matrix: [Float]?
            var translation: [Float]?
            var rotation: [Float]?
            var scale: [Float]?
        }
        struct Primitive: Decodable {
            var attributes: [String: Int]
            var indices: Int?
            var material: Int?
            var mode: Int?
            var extensions: [String: Ignored]?
        }
        struct Mesh: Decodable { var primitives: [Primitive] }
        struct Buffer: Decodable { var uri: String? }
        struct BufferView: Decodable {
            var buffer: Int
            var byteOffset: Int?
            var byteLength: Int
            var byteStride: Int?
        }
        struct Sparse: Decodable {
            struct Indices: Decodable { var bufferView: Int; var byteOffset: Int?; var componentType: Int }
            struct Values: Decodable { var bufferView: Int; var byteOffset: Int? }
            var count: Int
            var indices: Indices
            var values: Values
        }
        struct Accessor: Decodable {
            var bufferView: Int?
            var byteOffset: Int?
            var componentType: Int
            var normalized: Bool?
            var count: Int
            var type: String
            var sparse: Sparse?
        }
        struct TextureInfo: Decodable { var index: Int }
        struct PBR: Decodable {
            var baseColorFactor: [Float]?
            var baseColorTexture: TextureInfo?
            var metallicFactor: Float?
            var roughnessFactor: Float?
            var metallicRoughnessTexture: TextureInfo?
        }
        struct Material: Decodable {
            var pbrMetallicRoughness: PBR?
            var normalTexture: TextureInfo?
            var occlusionTexture: TextureInfo?
            var emissiveTexture: TextureInfo?
            var emissiveFactor: [Float]?
            var alphaMode: String?
            var alphaCutoff: Float?
            var doubleSided: Bool?
            var extensions: [String: Ignored]?
        }
        struct Texture: Decodable { var source: Int? }
        struct Image: Decodable {
            var uri: String?
            var mimeType: String?
            var bufferView: Int?
        }
        /// Anything, read past.
        struct Ignored: Decodable {
            init(from decoder: Decoder) throws {}
        }

        var asset: Asset?
        var scene: Int?
        var scenes: [Scene]?
        var nodes: [Node]?
        var meshes: [Mesh]?
        var buffers: [Buffer]?
        var bufferViews: [BufferView]?
        var accessors: [Accessor]?
        var materials: [Material]?
        var textures: [Texture]?
        var images: [Image]?
        var extensionsRequired: [String]?
    }
}

/// Geometry a renderer needs that a file may leave out.
public enum ModelGeometry {
    /// Smooth vertex normals for triangles that state none: each face's
    /// normal, weighted by its area, summed at its corners.
    public static func normals(positions: [Float], triangles indices: [UInt32]) -> [Float] {
        var normals = [Float](repeating: 0, count: positions.count)
        var corner = 0
        while corner + 2 < indices.count {
            let (a, b, c) = (Int(indices[corner]) * 3, Int(indices[corner + 1]) * 3, Int(indices[corner + 2]) * 3)
            corner += 3
            guard a + 2 < positions.count, b + 2 < positions.count, c + 2 < positions.count else { continue }
            let (ux, uy, uz) = (positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2])
            let (vx, vy, vz) = (positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2])
            let (nx, ny, nz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
            for vertex in [a, b, c] {
                normals[vertex] += nx
                normals[vertex + 1] += ny
                normals[vertex + 2] += nz
            }
        }
        for vertex in stride(from: 0, to: normals.count, by: 3) {
            let length = (normals[vertex] * normals[vertex] + normals[vertex + 1] * normals[vertex + 1] + normals[vertex + 2] * normals[vertex + 2]).squareRoot()
            if length > 0 {
                normals[vertex] /= length
                normals[vertex + 1] /= length
                normals[vertex + 2] /= length
            } else {
                normals[vertex + 1] = 1
            }
        }
        return normals
    }

    /// A strip's, a fan's or a loop's vertices as the plain triangles or
    /// segments they make.
    public static func expand(_ indices: [UInt32], mode: GLTFModel.Mode) -> [UInt32] {
        switch mode {
        case .triangleStrip:
            guard indices.count >= 3 else { return [] }
            var out: [UInt32] = []
            for index in 0..<(indices.count - 2) {
                // Every other triangle is wound the other way, as a strip's are.
                out += index % 2 == 0 ? [indices[index], indices[index + 1], indices[index + 2]] : [indices[index + 1], indices[index], indices[index + 2]]
            }
            return out
        case .triangleFan:
            guard indices.count >= 3 else { return [] }
            return (1..<(indices.count - 1)).flatMap { [indices[0], indices[$0], indices[$0 + 1]] }
        case .lineStrip, .lineLoop:
            guard indices.count >= 2 else { return [] }
            var out = (0..<(indices.count - 1)).flatMap { [indices[$0], indices[$0 + 1]] }
            if mode == .lineLoop { out += [indices[indices.count - 1], indices[0]] }
            return out
        case .points, .lines, .triangles:
            return indices
        }
    }
}

/// Point clouds written as text, one point a line.
public enum ModelPoints {
    /// `.xyz`, three's XYZLoader: "x y z" and, when there are six numbers,
    /// its colour as 0…255. Blank lines and `#` comments are passed over.
    public static func xyz(_ text: String) -> (positions: [Float], colors: [Float]?) {
        var positions: [Float] = []
        var colors: [Float] = []
        var coloured = true
        for line in text.split(whereSeparator: \.isNewline) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard !trimmed.isEmpty, !trimmed.hasPrefix("#") else { continue }
            let numbers = trimmed.split(whereSeparator: { $0 == " " || $0 == "\t" || $0 == "," }).compactMap { Float($0) }
            guard numbers.count >= 3 else { continue }
            positions += numbers[0..<3]
            if numbers.count >= 6 { colors += [numbers[3] / 255, numbers[4] / 255, numbers[5] / 255, 1] } else { coloured = false }
        }
        return (positions, coloured && !colors.isEmpty ? colors : nil)
    }
}
