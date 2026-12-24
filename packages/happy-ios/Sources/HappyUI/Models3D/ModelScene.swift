#if canImport(UIKit)
import HappyCore
import ModelIO
import SceneKit
import SceneKit.ModelIO
import UIKit

/// A model read off the main thread: its nodes, not yet in any scene, and
/// what it holds. SceneKit's nodes may be built on any thread while no view
/// draws them, so it crosses to the main thread whole.
struct ModelContent: @unchecked Sendable {
    let node: SCNNode
    let stats: ModelStats
}

/// Reads a model file into SceneKit, as desktop's `modelParse` does with
/// three's loaders: glTF with our own reader (`GLTFModel`), OBJ, STL and
/// PLY with Model I/O, USD with SceneKit's own reader, XYZ point clouds by
/// line. Geometry with no material of its own is the bare grey, lit on both
/// sides; a printing format is stood up from Z-up.
enum ModelReading {
    enum Failure: Error, LocalizedError {
        case unreadable
        case empty
        case noReader

        var errorDescription: String? {
            switch self {
            case .unreadable: Strings.ModelViewer.unreadable
            case .empty: Strings.ModelViewer.empty
            case .noReader: Strings.ModelViewer.noPreviewDetail
            }
        }
    }

    nonisolated static func read(_ url: URL, format: ModelFormat) throws -> ModelContent {
        let node: SCNNode
        switch format.reader {
        case .gltf?:
            let data = try Data(contentsOf: url, options: .mappedIfSafe)
            node = gltf(try GLTFModel.read(data))
        case .modelIO?:
            guard MDLAsset.canImportFileExtension(url.pathExtension.lowercased()) else { throw Failure.noReader }
            let asset = MDLAsset(url: url)
            guard asset.count > 0 else { throw Failure.unreadable }
            asset.loadTextures()
            if format.isBare {
                for index in 0..<asset.count { normals(asset.object(at: index)) }
            }
            node = SCNNode()
            for child in SCNScene(mdlAsset: asset).rootNode.childNodes { node.addChildNode(child) }
        case .sceneKit?:
            guard let scene = try? SCNScene(url: url, options: [.checkConsistency: false]) else { throw Failure.unreadable }
            node = SCNNode()
            for child in scene.rootNode.childNodes { node.addChildNode(child) }
        case .points?:
            let text = String(decoding: try Data(contentsOf: url), as: UTF8.self)
            let read = ModelPoints.xyz(text)
            guard !read.positions.isEmpty else { throw Failure.empty }
            node = SCNNode(geometry: points(read.positions, colors: read.colors))
        case nil:
            throw Failure.noReader
        }
        if format.isBare { bare(node) }
        pointsWhereNoFaces(node)
        let stats = statsOf(node)
        if format.isZUp { node.eulerAngles.x = -.pi / 2 }
        return ModelContent(node: node, stats: stats)
    }

    /// Normals for a mesh Model I/O read without them: an STL's facets
    /// share no corners, so these are its flat faces.
    nonisolated private static func normals(_ object: MDLObject) {
        if let mesh = object as? MDLMesh, mesh.vertexDescriptor.attributeNamed(MDLVertexAttributeNormal) == nil {
            mesh.addNormals(withAttributeNamed: MDLVertexAttributeNormal, creaseThreshold: 0.5)
        }
        for child in object.children.objects { normals(child) }
    }

    // MARK: Materials

    nonisolated static func color(_ hex: UInt32, alpha: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
    }

    /// Desktop's bare material: matte grey (white under the file's own
    /// colours), on both sides, as a scan or a printed part is often open.
    nonisolated static func bareMaterial(coloured: Bool) -> SCNMaterial {
        let material = SCNMaterial()
        material.lightingModel = .physicallyBased
        material.diffuse.contents = coloured ? UIColor.white : color(ModelLook.bareColor)
        material.metalness.contents = 0.0
        material.roughness.contents = 0.65
        material.isDoubleSided = true
        return material
    }

    nonisolated private static func bare(_ node: SCNNode) {
        node.enumerateHierarchy { child, _ in
            guard let geometry = child.geometry else { return }
            let coloured = !geometry.sources(for: .color).isEmpty
            geometry.materials = [bareMaterial(coloured: coloured)]
        }
    }

    // MARK: Points

    nonisolated static func points(_ positions: [Float], colors: [Float]?) -> SCNGeometry {
        let count = positions.count / 3
        var sources = [source(positions, semantic: .vertex, components: 3)]
        if let colors { sources.append(source(colors, semantic: .color, components: 4)) }
        let element = SCNGeometryElement(data: nil, primitiveType: .point, primitiveCount: count, bytesPerIndex: 4)
        element.pointSize = 2
        element.minimumPointScreenSpaceRadius = 1
        element.maximumPointScreenSpaceRadius = 2
        let geometry = SCNGeometry(sources: sources, elements: [element])
        let material = SCNMaterial()
        material.lightingModel = .constant
        material.diffuse.contents = colors == nil ? color(ModelLook.bareColor) : UIColor.white
        geometry.materials = [material]
        return geometry
    }

    /// A point cloud Model I/O read as a mesh with no faces (a PLY of
    /// vertices alone) is drawn as its points, as desktop draws one.
    nonisolated private static func pointsWhereNoFaces(_ node: SCNNode) {
        node.enumerateHierarchy { child, _ in
            guard let geometry = child.geometry, geometry.elements.isEmpty || geometry.elements.allSatisfy({ $0.primitiveCount == 0 }),
                  let vertices = geometry.sources(for: .vertex).first, vertices.vectorCount > 0 else { return }
            let element = SCNGeometryElement(data: nil, primitiveType: .point, primitiveCount: vertices.vectorCount, bytesPerIndex: 4)
            element.pointSize = 2
            element.minimumPointScreenSpaceRadius = 1
            element.maximumPointScreenSpaceRadius = 2
            let points = SCNGeometry(sources: geometry.sources, elements: [element])
            let material = SCNMaterial()
            material.lightingModel = .constant
            material.diffuse.contents = geometry.sources(for: .color).isEmpty ? color(ModelLook.bareColor) : UIColor.white
            points.materials = [material]
            child.geometry = points
        }
    }

    // MARK: glTF

    nonisolated private static func source(_ values: [Float], semantic: SCNGeometrySource.Semantic, components: Int) -> SCNGeometrySource {
        let data = values.withUnsafeBufferPointer { Data(buffer: $0) }
        return SCNGeometrySource(data: data, semantic: semantic, vectorCount: values.count / components, usesFloatComponents: true,
                                 componentsPerVector: components, bytesPerComponent: 4, dataOffset: 0, dataStride: components * 4)
    }

    nonisolated static func gltf(_ model: GLTFModel) -> SCNNode {
        let pictures = model.images.map { $0.data.isEmpty ? nil : UIImage(data: $0.data) }
        let materials = model.materials.map { material($0, pictures: pictures) }
        let meshes: [[SCNGeometry]] = model.meshes.map { primitives in
            primitives.compactMap { primitive in
                let geometry = geometry(primitive)
                if let index = primitive.material, materials.indices.contains(index) {
                    geometry?.materials = [materials[index]]
                } else {
                    geometry?.materials = [material(GLTFModel.Material(), pictures: [])]
                }
                return geometry
            }
        }
        let root = SCNNode()
        func build(_ index: Int, depth: Int) -> SCNNode {
            let source = model.nodes[index]
            let node = SCNNode()
            let m = source.matrix
            node.simdTransform = simd_float4x4(columns: (
                SIMD4(m[0], m[1], m[2], m[3]), SIMD4(m[4], m[5], m[6], m[7]),
                SIMD4(m[8], m[9], m[10], m[11]), SIMD4(m[12], m[13], m[14], m[15])
            ))
            if let mesh = source.mesh, meshes.indices.contains(mesh) {
                for geometry in meshes[mesh] { node.addChildNode(SCNNode(geometry: geometry)) }
            }
            // A node that holds itself, however deep, is read once.
            if depth < 64 {
                for child in source.children where model.nodes.indices.contains(child) { node.addChildNode(build(child, depth: depth + 1)) }
            }
            return node
        }
        for index in model.roots { root.addChildNode(build(index, depth: 0)) }
        return root
    }

    nonisolated private static func geometry(_ primitive: GLTFModel.Primitive) -> SCNGeometry? {
        let indices = ModelGeometry.expand(primitive.indices, mode: primitive.mode)
        guard !indices.isEmpty else { return nil }
        let type: SCNGeometryPrimitiveType
        let count: Int
        switch primitive.mode {
        case .points: (type, count) = (.point, indices.count)
        case .lines, .lineLoop, .lineStrip: (type, count) = (.line, indices.count / 2)
        case .triangles, .triangleStrip, .triangleFan: (type, count) = (.triangles, indices.count / 3)
        }
        var sources = [source(primitive.positions, semantic: .vertex, components: 3)]
        if type == .triangles {
            let normals = primitive.normals ?? ModelGeometry.normals(positions: primitive.positions, triangles: indices)
            sources.append(source(normals, semantic: .normal, components: 3))
        }
        if let texcoords = primitive.texcoords { sources.append(source(texcoords, semantic: .texcoord, components: 2)) }
        if let colors = primitive.colors { sources.append(source(colors, semantic: .color, components: 4)) }
        let data = indices.withUnsafeBufferPointer { Data(buffer: $0) }
        let element = SCNGeometryElement(data: data, primitiveType: type, primitiveCount: count, bytesPerIndex: 4)
        if type == .point {
            element.pointSize = 2
            element.minimumPointScreenSpaceRadius = 1
            element.maximumPointScreenSpaceRadius = 2
        }
        return SCNGeometry(sources: sources, elements: [element])
    }

    nonisolated private static func material(_ source: GLTFModel.Material, pictures: [UIImage?]) -> SCNMaterial {
        func picture(_ index: Int?) -> UIImage? {
            guard let index, pictures.indices.contains(index) else { return nil }
            return pictures[index]
        }
        let material = SCNMaterial()
        material.lightingModel = source.unlit ? .constant : .physicallyBased
        let base = source.baseColor
        let tint = UIColor(red: CGFloat(base[0]), green: CGFloat(base[1]), blue: CGFloat(base[2]), alpha: CGFloat(base[3]))
        if let texture = picture(source.baseColorTexture) {
            material.diffuse.contents = texture
            if base[0] < 1 || base[1] < 1 || base[2] < 1 { material.multiply.contents = tint }
        } else {
            material.diffuse.contents = tint
        }
        if let texture = picture(source.metallicRoughnessTexture) {
            material.metalness.contents = texture
            material.metalness.textureComponents = .blue
            material.metalness.intensity = CGFloat(source.metallic)
            material.roughness.contents = texture
            material.roughness.textureComponents = .green
            material.roughness.intensity = CGFloat(source.roughness)
        } else {
            material.metalness.contents = NSNumber(value: source.metallic)
            material.roughness.contents = NSNumber(value: source.roughness)
        }
        if let texture = picture(source.normalTexture) { material.normal.contents = texture }
        if let texture = picture(source.occlusionTexture) {
            material.ambientOcclusion.contents = texture
            material.ambientOcclusion.textureComponents = .red
        }
        if let texture = picture(source.emissiveTexture) {
            material.emission.contents = texture
        } else if source.emissive.contains(where: { $0 > 0 }) {
            material.emission.contents = UIColor(red: CGFloat(source.emissive[0]), green: CGFloat(source.emissive[1]), blue: CGFloat(source.emissive[2]), alpha: 1)
        }
        for property in [material.diffuse, material.metalness, material.roughness, material.normal, material.ambientOcclusion, material.emission] {
            property.wrapS = .repeat
            property.wrapT = .repeat
        }
        material.isDoubleSided = source.doubleSided
        if source.blends {
            material.blendMode = .alpha
            material.transparencyMode = .dualLayer
        } else if let cutoff = source.alphaCutoff {
            material.shaderModifiers = [.fragment: "if (_output.color.a < \(cutoff)) { discard_fragment(); }"]
        } else {
            // Opaque: whatever alpha its colour or picture carries is ignored.
            material.transparencyMode = .singleLayer
            material.blendMode = .replace
        }
        return material
    }

    // MARK: Stats

    nonisolated static func statsOf(_ node: SCNNode) -> ModelStats {
        var (triangles, points, segments) = (0, 0, 0)
        node.enumerateHierarchy { child, _ in
            for element in child.geometry?.elements ?? [] {
                switch element.primitiveType {
                case .triangles, .triangleStrip: triangles += element.primitiveCount
                case .point: points += element.primitiveCount
                case .line: segments += element.primitiveCount
                case .polygon: triangles += element.primitiveCount
                @unknown default: break
                }
            }
        }
        return ModelStats.of(triangles: triangles, points: points, segments: segments)
    }
}
#endif
