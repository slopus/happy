#if canImport(UIKit)
import HappyCore
import SceneKit
import UIKit

/// One model on screen (desktop's `sceneCreate`): centred on the origin, so
/// a drag turns it about its own middle, on a floor that is only ever its
/// shadow. A drag orbits, a pinch brings it closer, two fingers move it.
/// The look (`ModelLook`) picks its surfaces, its lights and what it stands
/// in front of, and sets it or the lights turning. It draws only when
/// something changes, unless something turns or the model moves on its own.
@MainActor
final class ModelStage: UIView {
    let view = SCNView(frame: .zero, options: nil)
    private let scene = SCNScene()
    private let turntable = SCNNode()
    private let pivot = SCNNode()
    private let rig = SCNNode()
    private let ground = SCNNode()
    private let camera = SCNNode()
    private let ambient = SCNNode()
    private var lights: [SCNNode] = []
    /// Each mesh's own materials, which the Original surface puts back.
    private var originals: [(node: SCNNode, materials: [SCNMaterial])] = []
    private lazy var surfaces: [ModelLook.Surface: SCNMaterial] = Self.surfaceMaterials()
    private var radius: Float = 1
    private var look = ModelLook.default
    private let spin = ModelSpin()
    private(set) var stats: ModelStats?
    /// Whether the model moves on its own (a USD's animation).
    private var animated = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        view.scene = scene
        view.antialiasingMode = .multisampling4X
        view.backgroundColor = .clear
        view.allowsCameraControl = true
        view.defaultCameraController.interactionMode = .orbitTurntable
        view.defaultCameraController.inertiaEnabled = true
        view.delegate = spin
        view.accessibilityIdentifier = "model-stage"
        addSubview(view)
        scene.rootNode.addChildNode(turntable)
        turntable.addChildNode(pivot)
        scene.rootNode.addChildNode(rig)
        spin.rig = rig
        spin.scene = scene
        let light = SCNLight()
        light.type = .ambient
        ambient.light = light
        scene.rootNode.addChildNode(ambient)
        camera.camera = SCNCamera()
        scene.rootNode.addChildNode(camera)
        view.pointOfView = camera
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in
            if self.look.backdrop == .theme { self.applyBackdrop() }
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        if view.frame != bounds { view.frame = bounds }
    }

    /// Shows `content`, framed whole, the way `look` says.
    func show(_ content: ModelContent, look: ModelLook) throws {
        pivot.addChildNode(content.node)
        let box = Self.bounds(of: turntable)
        guard let box else {
            content.node.removeFromParentNode()
            throw ModelReading.Failure.empty
        }
        let center = (box.min + box.max) / 2
        pivot.simdPosition = -center
        radius = max(simd_length(box.max - box.min) / 2, 1e-6)
        stats = content.stats
        animated = content.node.hasAnimations
        // Every mesh casts a shadow on a floor that is only the shadow.
        content.node.enumerateHierarchy { node, _ in
            node.castsShadow = true
            guard let geometry = node.geometry, geometry.elements.contains(where: { $0.primitiveType == .triangles || $0.primitiveType == .triangleStrip || $0.primitiveType == .polygon }) else { return }
            self.originals.append((node, geometry.materials))
        }
        let plane = SCNPlane(width: CGFloat(radius * 12), height: CGFloat(radius * 12))
        let shadow = SCNMaterial()
        shadow.lightingModel = .shadowOnly
        shadow.isDoubleSided = false
        plane.materials = [shadow]
        ground.geometry = plane
        ground.eulerAngles.x = -.pi / 2
        ground.position = SCNVector3(0, box.min.y - center.y - radius * 0.002, 0)
        ground.castsShadow = false
        scene.rootNode.addChildNode(ground)
        let lens = camera.camera!
        lens.fieldOfView = CGFloat(ModelLook.fieldOfView)
        lens.zNear = Double(radius / 200)
        lens.zFar = Double(radius * 200)
        view.defaultCameraController.target = SCNVector3Zero
        apply(look, force: true)
        resetView()
    }

    /// The model's box, every mesh's corners where its parents put them.
    private static func bounds(of root: SCNNode) -> (min: SIMD3<Float>, max: SIMD3<Float>)? {
        var low = SIMD3<Float>(repeating: .greatestFiniteMagnitude)
        var high = SIMD3<Float>(repeating: -.greatestFiniteMagnitude)
        var found = false
        root.enumerateHierarchy { node, _ in
            guard node.geometry != nil else { return }
            let (a, b) = node.boundingBox
            guard a.x <= b.x else { return }
            for x in [a.x, b.x] {
                for y in [a.y, b.y] {
                    for z in [a.z, b.z] {
                        let point = node.simdConvertPosition(SIMD3(x, y, z), to: root)
                        low = simd_min(low, point)
                        high = simd_max(high, point)
                        found = true
                    }
                }
            }
        }
        guard found, low.x.isFinite, high.x.isFinite else { return nil }
        return (low, high)
    }

    // MARK: Look

    func apply(_ next: ModelLook, force: Bool = false) {
        let previous = look
        look = next
        if force || next.lighting != previous.lighting { applyLighting() }
        if force || next.backdrop != previous.backdrop { applyBackdrop() }
        if force || next.surface != previous.surface { applySurface() }
        if force || next.turntable != previous.turntable || next.lightSpin != previous.lightSpin { applyMotion() }
    }

    private func applyLighting() {
        for light in lights { light.removeFromParentNode() }
        let rig = ModelLook.rig(look.lighting)
        lights = rig.lights.map { spec in
            let light = SCNLight()
            light.type = .directional
            // three's intensities, in SceneKit's lumens.
            light.intensity = CGFloat(spec.intensity * 1000)
            let node = SCNNode()
            node.light = light
            let from = simd_normalize(SIMD3<Float>(Float(spec.from.x), Float(spec.from.y), Float(spec.from.z))) * radius * 4
            if spec.shadow {
                light.castsShadow = true
                light.shadowMode = .deferred
                light.shadowColor = UIColor(white: 0, alpha: 0.22)
                light.shadowMapSize = CGSize(width: 2048, height: 2048)
                light.shadowSampleCount = 8
                light.shadowRadius = 4
                light.orthographicScale = CGFloat(radius * 3)
                light.zNear = CGFloat(radius * 0.5)
                light.zFar = CGFloat(radius * 9)
                light.shadowBias = 0.001
            }
            if rig.headlight {
                // It rides with the camera, so whatever faces the reader is lit.
                node.simdPosition = simd_normalize(SIMD3<Float>(Float(spec.from.x), Float(spec.from.y), 0)) * radius * 0.5
                (view.pointOfView ?? camera).addChildNode(node)
            } else {
                node.simdPosition = from
                node.simdLook(at: .zero)
                self.rig.addChildNode(node)
            }
            return node
        }
        ambient.light?.intensity = CGFloat(rig.hemisphere * 400)
        scene.lightingEnvironment.intensity = CGFloat(rig.environment * 1.5)
    }

    private func applyBackdrop() {
        let ground = ModelLook.ground(look.backdrop)
        let room = ModelBackdrops.room()
        switch ground {
        case .none:
            scene.background.contents = nil
            scene.lightingEnvironment.contents = room
        case .room:
            scene.background.contents = room
            scene.lightingEnvironment.contents = room
        case .sky, .gradient:
            let image = ModelBackdrops.image(ground)
            scene.background.contents = image
            scene.lightingEnvironment.contents = image
        }
        view.backgroundColor = .clear
    }

    private func applySurface() {
        for (node, materials) in originals {
            node.geometry?.materials = look.surface == .original ? materials : [surfaces[look.surface]].compactMap { $0 }
        }
        // A wireframe or a normal map is a diagram, not an object on a floor.
        ground.isHidden = originals.isEmpty || !(look.surface == .original || look.surface == .clay)
        view.setNeedsDisplay()
    }

    private func applyMotion() {
        spin.turntable = look.turntable ? turntable : nil
        spin.spins = look.lightSpin
        spin.last = nil
        view.isPlaying = animated || look.turntable || look.lightSpin
        view.rendersContinuously = view.isPlaying
    }

    /// The shared materials a surface draws every mesh in; Original keeps each mesh's own.
    private static func surfaceMaterials() -> [ModelLook.Surface: SCNMaterial] {
        let clay = SCNMaterial()
        clay.lightingModel = .physicallyBased
        clay.diffuse.contents = ModelReading.color(ModelLook.clayColor)
        clay.metalness.contents = 0.0
        clay.roughness.contents = 0.92
        clay.isDoubleSided = true
        let wire = SCNMaterial()
        wire.lightingModel = .constant
        wire.diffuse.contents = ModelReading.color(ModelLook.wireColor)
        wire.fillMode = .lines
        wire.isDoubleSided = true
        let normals = SCNMaterial()
        normals.lightingModel = .constant
        normals.isDoubleSided = true
        // Three's MeshNormalMaterial: the view-space normal as a colour.
        normals.shaderModifiers = [.fragment: "_output.color = float4(normalize(_surface.normal) * 0.5 + 0.5, 1.0);"]
        return [.clay: clay, .wireframe: wire, .normals: normals]
    }

    // MARK: View

    /// The camera back where it started, fitted to the whole model, and the
    /// turn and the lights put back (desktop's `viewReset`).
    func resetView() {
        let aspect = bounds.height > 0 ? Double(bounds.width / bounds.height) : 1
        let distance = Float(ModelLook.viewDistance(radius: Double(radius), aspect: aspect))
        let direction = simd_normalize(SIMD3<Float>(Float(ModelLook.viewDirection.x), Float(ModelLook.viewDirection.y), Float(ModelLook.viewDirection.z)))
        if view.pointOfView !== camera { view.pointOfView = camera }
        camera.simdPosition = direction * distance
        camera.simdLook(at: .zero)
        view.defaultCameraController.target = SCNVector3Zero
        turntable.simdEulerAngles = .zero
        rig.simdEulerAngles = .zero
        spin.reset()
        view.setNeedsDisplay()
    }
}

/// What turns while it is on: the model on its turntable, the lights and
/// the backdrop around it. Called on SceneKit's render thread; everything
/// it touches is SceneKit's own, which may change there.
private final class ModelSpin: NSObject, SCNSceneRendererDelegate, @unchecked Sendable {
    weak var rig: SCNNode?
    weak var scene: SCNScene?
    weak var turntable: SCNNode?
    var spins = false
    var last: TimeInterval?
    private var angle: Float = 0

    func reset() {
        angle = 0
        scene?.lightingEnvironment.contentsTransform = SCNMatrix4Identity
        scene?.background.contentsTransform = SCNMatrix4Identity
    }

    func renderer(_ renderer: any SCNSceneRenderer, updateAtTime time: TimeInterval) {
        let delta = Float(min(time - (last ?? time), 0.1))
        last = time
        let turn = delta * Float(ModelLook.turnSpeed)
        if let turntable { turntable.simdEulerAngles.y += turn }
        guard spins, let rig, let scene else { return }
        angle += turn
        rig.simdEulerAngles.y = angle
        let rotation = SCNMatrix4MakeRotation(angle, 0, 1, 0)
        scene.lightingEnvironment.contentsTransform = rotation
        scene.background.contentsTransform = rotation
    }
}

/// What a model stands in front of, drawn once each as an equirectangular
/// picture: SceneKit both draws it behind the model and lights the model by it.
enum ModelBackdrops {
    @MainActor private static var cache: [String: UIImage] = [:]

    /// A studio room (three's RoomEnvironment, in brief): a grey room
    /// brighter overhead, with soft boxes high on its walls.
    @MainActor static func room() -> UIImage {
        if let kept = cache["room"] { return kept }
        let size = CGSize(width: 512, height: 256)
        let image = renderer(size).image { context in
            let cg = context.cgContext
            gradient(cg, size: size) { y in
                let t = smoothstep(-0.35, 0.75, y)
                return mix(0x3A3A3E, 0xD8D8DC, t)
            }
            UIColor(white: 1, alpha: 0.9).setFill()
            for x in stride(from: CGFloat(24), to: size.width, by: 128) {
                cg.fill(CGRect(x: x, y: 52, width: 72, height: 34))
            }
            UIColor(white: 1, alpha: 1).setFill()
            cg.fill(CGRect(x: 0, y: 0, width: size.width, height: 10))
        }
        cache["room"] = image
        return image
    }

    @MainActor static func image(_ ground: ModelLook.Ground) -> UIImage? {
        let key = "\(ground)"
        if let kept = cache[key] { return kept }
        let size = CGSize(width: 512, height: 256)
        let image: UIImage
        switch ground {
        case .none, .room: return room()
        case .sky(let zenith, let horizon, let below):
            image = renderer(size).image { context in
                gradient(context.cgContext, size: size) { y in
                    y >= 0 ? mix(horizon, zenith, pow(y, 0.6)) : mix(horizon, below, min(1, -y * 3))
                }
            }
        case .gradient(let top, let bottom):
            image = renderer(size).image { context in
                gradient(context.cgContext, size: size) { y in mix(bottom, top, smoothstep(-0.35, 0.75, y)) }
            }
        }
        cache[key] = image
        return image
    }

    private static func renderer(_ size: CGSize) -> UIGraphicsImageRenderer {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format)
    }

    /// One row a line, coloured by how high its direction looks (1 straight up, −1 straight down).
    private static func gradient(_ cg: CGContext, size: CGSize, color: (Double) -> UIColor) {
        for row in 0..<Int(size.height) {
            let polar = (Double(row) + 0.5) / Double(size.height) * .pi
            color(cos(polar)).setFill()
            cg.fill(CGRect(x: 0, y: CGFloat(row), width: size.width, height: 1))
        }
    }

    private static func smoothstep(_ low: Double, _ high: Double, _ x: Double) -> Double {
        let t = min(max((x - low) / (high - low), 0), 1)
        return t * t * (3 - 2 * t)
    }

    private static func mix(_ a: UInt32, _ b: UInt32, _ t: Double) -> UIColor {
        func channel(_ value: UInt32, _ shift: UInt32) -> Double { Double((value >> shift) & 0xFF) / 255 }
        let t = min(max(t, 0), 1)
        return UIColor(red: channel(a, 16) + (channel(b, 16) - channel(a, 16)) * t, green: channel(a, 8) + (channel(b, 8) - channel(a, 8)) * t,
                       blue: channel(a, 0) + (channel(b, 0) - channel(a, 0)) * t, alpha: 1)
    }
}

private extension SCNNode {
    /// Whether it or anything under it plays an animation of its own.
    var hasAnimations: Bool {
        var found = !animationKeys.isEmpty
        enumerateChildNodes { node, stop in
            if !node.animationKeys.isEmpty { found = true; stop.pointee = true }
        }
        return found
    }
}
#endif
