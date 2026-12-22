import Foundation
@testable import HappyCore
import XCTest

/// The 3D viewer's model side: which names are models, the glTF reader,
/// point clouds, the framing and what the viewer says a model holds.
final class ModelViewerTests: XCTestCase {
    // MARK: Formats

    func testANamesExtensionIsItsFormat() {
        XCTAssertEqual(ModelFormat(path: "renders/Desk Scene.GLB"), .glb)
        XCTAssertEqual(ModelFormat(path: "part.stp"), .step)
        XCTAssertEqual(ModelFormat(path: "scene.usda"), .usd)
        XCTAssertEqual(ModelFormat(path: "model.3mf"), .threeMF)
        XCTAssertNil(ModelFormat(path: "notes.md"))
        XCTAssertNil(ModelFormat(path: ".glb"))
        XCTAssertNil(ModelFormat(path: "glb"))
    }

    func testAModelTypeNamesTheFormatAnOddNameDoesNot() {
        XCTAssertEqual(ModelFormat(path: "Robot.GLB", mimeType: "application/octet-stream"), .glb)
        XCTAssertEqual(ModelFormat(path: "robot", mimeType: "model/gltf-binary"), .glb)
        XCTAssertEqual(ModelFormat(path: "part", mimeType: "model/x-stl"), .stl)
        XCTAssertEqual(ModelFormat(path: "mesh.data", mimeType: "model/obj"), .obj)
        XCTAssertEqual(ModelFormat(path: "scene", mimeType: "model/vnd.usdz+zip"), .usdz)
        // An OBJ's materials are its companion, never a model.
        XCTAssertNil(ModelFormat(path: "materials", mimeType: "model/mtl"))
        XCTAssertNil(ModelFormat(path: "notes.txt", mimeType: "text/plain"))
    }

    func testAModelArtifactIsNamedAndDrawnAsOne() {
        XCTAssertEqual(Search.artifactTypeLabel("model"), "3D model")
        XCTAssertEqual(Search.artifactGlyph("model"), "cube-outline")
        // A type this app doesn't know is an artifact all the same.
        XCTAssertEqual(Search.artifactTypeLabel("spreadsheet"), "Artifact")
    }

    func testOnlyFormatsThisPhoneReadsArePreviewed() {
        XCTAssertEqual(ModelFormat.glb.reader, .gltf)
        XCTAssertEqual(ModelFormat.stl.reader, .modelIO)
        XCTAssertEqual(ModelFormat.usdz.reader, .sceneKit)
        XCTAssertEqual(ModelFormat.xyz.reader, .points)
        XCTAssertFalse(ModelFormat.fbx.isShown)
        XCTAssertFalse(ModelFormat.step.isShown)
        // Desktop's list, every one of them recognised as a model.
        XCTAssertEqual(ModelFormat.allExtensions.count, 28)
    }

    // MARK: glTF

    /// One triangle, its three corners and their indices, in one buffer.
    private static let triangle: Data = {
        var data = Data()
        for value: Float in [0, 0, 0, 1, 0, 0, 0, 1, 0] { withUnsafeBytes(of: value.bitPattern.littleEndian) { data.append(contentsOf: $0) } }
        for value: UInt16 in [0, 1, 2] { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        data.append(contentsOf: [0, 0])
        return data
    }()

    private static func document(buffer uri: String?, version: String = "2.0", required: [String] = []) -> String {
        let buffer = uri.map { #"{"byteLength":44,"uri":"\#($0)"}"# } ?? #"{"byteLength":44}"#
        return """
        {"asset":{"version":"\(version)"},"extensionsRequired":[\(required.map { "\"\($0)\"" }.joined(separator: ","))],"buffers":[\(buffer)],
        "bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":36},{"buffer":0,"byteOffset":36,"byteLength":6}],
        "accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"},{"bufferView":1,"componentType":5123,"count":3,"type":"SCALAR"}],
        "materials":[{"pbrMetallicRoughness":{"baseColorFactor":[1,0.5,0,1],"metallicFactor":0},"alphaMode":"MASK"}],
        "meshes":[{"primitives":[{"attributes":{"POSITION":0},"indices":1,"material":0}]}],
        "nodes":[{"mesh":0,"translation":[2,0,0]}],"scenes":[{"nodes":[0]}],"scene":0}
        """
    }

    private static func glb(json: String, binary: Data) -> Data {
        var json = Data(json.utf8)
        while json.count % 4 != 0 { json.append(0x20) }
        var data = Data()
        func word(_ value: UInt32) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        data.append(contentsOf: Array("glTF".utf8))
        word(2)
        word(UInt32(12 + 8 + json.count + 8 + binary.count))
        word(UInt32(json.count)); word(0x4E4F_534A); data.append(json)
        word(UInt32(binary.count)); word(0x004E_4942); data.append(binary)
        return data
    }

    private func checkTriangle(_ model: GLTFModel) {
        XCTAssertEqual(model.roots, [0])
        XCTAssertEqual(model.meshes.count, 1)
        let primitive = model.meshes[0][0]
        XCTAssertEqual(primitive.mode, .triangles)
        XCTAssertEqual(primitive.positions, [0, 0, 0, 1, 0, 0, 0, 1, 0])
        XCTAssertEqual(primitive.indices, [0, 1, 2])
        XCTAssertNil(primitive.normals)
        XCTAssertEqual(primitive.material, 0)
        XCTAssertEqual(model.materials[0].baseColor, [1, 0.5, 0, 1])
        XCTAssertEqual(model.materials[0].metallic, 0)
        XCTAssertEqual(model.materials[0].alphaCutoff, 0.5)
        // Its translation as a column-major matrix, the offset last.
        XCTAssertEqual(Array(model.nodes[0].matrix[12...14]), [2, 0, 0])
    }

    func testABinaryGLTFReadsItsTriangle() throws {
        checkTriangle(try GLTFModel.read(Self.glb(json: Self.document(buffer: nil), binary: Self.triangle)))
    }

    func testATextGLTFReadsItsEmbeddedBuffer() throws {
        let uri = "data:application/octet-stream;base64," + Self.triangle.base64EncodedString()
        checkTriangle(try GLTFModel.read(Data(Self.document(buffer: uri).utf8)))
    }

    func testWhatTheReaderRefusesSaysWhy() {
        XCTAssertThrowsError(try GLTFModel.read(Data("solid cube".utf8))) { XCTAssertEqual($0 as? GLTFModel.Failure, .notGLTF) }
        XCTAssertThrowsError(try GLTFModel.read(Data(Self.document(buffer: "scene.bin").utf8))) { XCTAssertEqual($0 as? GLTFModel.Failure, .external) }
        XCTAssertThrowsError(try GLTFModel.read(Data(Self.document(buffer: nil, version: "1.0").utf8))) { XCTAssertEqual($0 as? GLTFModel.Failure, .version("1.0")) }
        let draco = Self.document(buffer: nil, required: ["KHR_draco_mesh_compression"])
        XCTAssertThrowsError(try GLTFModel.read(Self.glb(json: draco, binary: Self.triangle))) { XCTAssertEqual($0 as? GLTFModel.Failure, .compressed("Draco")) }
    }

    func testStripsAndFansBecomeTriangles() {
        XCTAssertEqual(ModelGeometry.expand([0, 1, 2, 3], mode: .triangleStrip), [0, 1, 2, 2, 1, 3])
        XCTAssertEqual(ModelGeometry.expand([0, 1, 2, 3], mode: .triangleFan), [0, 1, 2, 0, 2, 3])
        XCTAssertEqual(ModelGeometry.expand([0, 1, 2], mode: .lineLoop), [0, 1, 1, 2, 2, 0])
    }

    func testAFlatTrianglesNormalsFaceOut() {
        let normals = ModelGeometry.normals(positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangles: [0, 1, 2])
        XCTAssertEqual(normals, [0, 0, 1, 0, 0, 1, 0, 0, 1])
    }

    // MARK: Points

    func testXYZPointsKeepTheirColoursOnlyWhenEveryPointHasOne() {
        let coloured = ModelPoints.xyz("# scan\n0 0 0 255 0 0\n\n1 2 3 0 255 0\n")
        XCTAssertEqual(coloured.positions, [0, 0, 0, 1, 2, 3])
        XCTAssertEqual(coloured.colors, [1, 0, 0, 1, 0, 1, 0, 1])
        let plain = ModelPoints.xyz("0 0 0 255 0 0\n1,2,3\nnot a point")
        XCTAssertEqual(plain.positions, [0, 0, 0, 1, 2, 3])
        XCTAssertNil(plain.colors)
    }

    // MARK: Look

    func testTheModelFillsTheNarrowerSideOfTheView() {
        // 40° tall: a sphere of 1 fits at 1 / sin(20°), and 5% more.
        XCTAssertEqual(ModelLook.viewDistance(radius: 1, aspect: 2), 1.05 / sin(20 * .pi / 180), accuracy: 1e-9)
        // Narrower than tall, the width decides.
        let horizontal = 2 * atan(tan(20 * Double.pi / 180) * 0.5)
        XCTAssertEqual(ModelLook.viewDistance(radius: 1, aspect: 0.5), 1.05 / sin(horizontal / 2), accuracy: 1e-9)
    }

    func testTheViewerSaysWhatTheModelHolds() {
        XCTAssertEqual(ModelStats.of(triangles: 12_480, points: 0, segments: 0).label, "12,480 triangles")
        XCTAssertEqual(ModelStats.of(triangles: 0, points: 900, segments: 10), .points(900))
        XCTAssertEqual(ModelStats.of(triangles: 0, points: 0, segments: 42).label, "42 segments")
        XCTAssertEqual(ModelStats.of(triangles: 0, points: 0, segments: 0), .mesh(triangles: 0))
    }
}
