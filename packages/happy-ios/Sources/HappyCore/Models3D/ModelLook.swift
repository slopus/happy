import Foundation

/// How a model is shown, desktop's `ModelLook` (`modelLook.ts`): what it is
/// drawn in, how it is lit, what it stands in front of, and what turns. A
/// property of looking at the model, so it lives with the viewer, not the file.
public struct ModelLook: Equatable, Sendable {
    /// What the model's surfaces are drawn with.
    public enum Surface: String, CaseIterable, Sendable {
        case original, clay, wireframe, normals

        public var label: String {
            switch self {
            case .original: L.native_modelLook_original
            case .clay: L.native_modelLook_clay
            case .wireframe: L.native_modelLook_wireframe
            case .normals: L.native_modelLook_normals
            }
        }
    }

    /// Where the light comes from.
    public enum Lighting: String, CaseIterable, Sendable {
        case studio, soft, dramatic, rim, headlight

        public var label: String {
            switch self {
            case .studio: L.native_modelLook_studio
            case .soft: L.native_modelLook_soft
            case .dramatic: L.native_modelLook_dramatic
            case .rim: L.native_modelLook_rim
            case .headlight: L.native_modelLook_headlight
            }
        }
    }

    /// What surrounds the model, and is reflected in it.
    public enum Backdrop: String, CaseIterable, Sendable {
        case theme, studio, sky, sunset, dusk, paper

        public var label: String {
            switch self {
            case .theme: L.native_modelLook_none
            case .studio: L.native_modelLook_studio
            case .sky: L.native_modelLook_sky
            case .sunset: L.native_modelLook_sunset
            case .dusk: L.native_modelLook_dusk
            case .paper: L.native_modelLook_paper
            }
        }
    }

    public var surface: Surface
    public var lighting: Lighting
    public var backdrop: Backdrop
    /// The model turns on its own, as on a turntable.
    public var turntable: Bool
    /// The lights and the backdrop circle the model.
    public var lightSpin: Bool

    public init(surface: Surface = .original, lighting: Lighting = .studio, backdrop: Backdrop = .theme, turntable: Bool = false, lightSpin: Bool = false) {
        self.surface = surface
        self.lighting = lighting
        self.backdrop = backdrop
        self.turntable = turntable
        self.lightSpin = lightSpin
    }

    /// Desktop's `MODEL_LOOK_DEFAULT`.
    public static let `default` = ModelLook()

    /// How fast the turntable and the circling lights go, in radians a second.
    public static let turnSpeed = 0.5

    /// One light of a setup: the direction it comes from, how strong it is,
    /// and whether it casts the model's shadow.
    public struct Light: Equatable, Sendable {
        public var from: (x: Double, y: Double, z: Double)
        public var intensity: Double
        public var shadow: Bool

        public static func == (a: Light, b: Light) -> Bool {
            a.from == b.from && a.intensity == b.intensity && a.shadow == b.shadow
        }
    }

    /// A lighting setup: its lights, the sky-and-ground fill, how much the
    /// backdrop lights it, and whether its one light rides with the camera.
    public struct Rig: Equatable, Sendable {
        public var lights: [Light]
        public var hemisphere: Double
        public var environment: Double
        public var headlight: Bool
    }

    /// Desktop's `LIGHTINGS`, light for light.
    public static func rig(_ lighting: Lighting) -> Rig {
        func light(_ x: Double, _ y: Double, _ z: Double, _ intensity: Double, shadow: Bool = false) -> Light {
            Light(from: (x, y, z), intensity: intensity, shadow: shadow)
        }
        switch lighting {
        // Key, fill, and a rim from behind: the classic three-point setup.
        case .studio: return Rig(lights: [light(-1, 1.2, 1, 2.2, shadow: true), light(1.3, 0.5, 0.8, 0.6), light(0.2, 0.9, -1.4, 1.3)], hemisphere: 0.5, environment: 0.6, headlight: false)
        // An overcast day: mostly the sky, one gentle light from overhead.
        case .soft: return Rig(lights: [light(0.2, 1.6, 0.5, 0.8, shadow: true)], hemisphere: 1.3, environment: 1, headlight: false)
        // One hard light low from the side, and little else.
        case .dramatic: return Rig(lights: [light(-1.6, 0.55, 0.3, 4, shadow: true)], hemisphere: 0.04, environment: 0.08, headlight: false)
        // Two lights from behind, outlining the silhouette.
        case .rim: return Rig(lights: [light(1.3, 0.7, -1, 3), light(-1.3, 0.7, -1, 3), light(0, 0.6, 1.2, 0.35, shadow: true)], hemisphere: 0.1, environment: 0.2, headlight: false)
        // A lamp on the camera, so whatever faces the reader is lit.
        case .headlight: return Rig(lights: [light(0.4, 0.8, 1, 2)], hemisphere: 0.3, environment: 0.4, headlight: true)
        }
    }

    /// What a backdrop is drawn as: nothing (the screen's own ground, a
    /// studio room lighting it), the room itself, a sky from the zenith
    /// down through the horizon, or a plain vertical gradient. Colours are
    /// 0xRRGGBB.
    public enum Ground: Equatable, Sendable {
        case none
        case room
        case sky(zenith: UInt32, horizon: UInt32, below: UInt32)
        case gradient(top: UInt32, bottom: UInt32)
    }

    /// Desktop's `BACKDROPS`, as gradients a phone draws: its sky and sunset
    /// are three's Sky at the same sun's height, read off its colours.
    public static func ground(_ backdrop: Backdrop) -> Ground {
        switch backdrop {
        case .theme: .none
        case .studio: .room
        case .sky: .sky(zenith: 0x3E6FB0, horizon: 0xC9DDF0, below: 0x8A97A6)
        case .sunset: .sky(zenith: 0x2C3C6E, horizon: 0xF29A5B, below: 0x4A3A3C)
        case .dusk: .gradient(top: 0x24355C, bottom: 0x06080F)
        case .paper: .gradient(top: 0xFFFFFF, bottom: 0xCFCAC2)
        }
    }

    /// A plain matte grey for formats that carry geometry and no material.
    public static let bareColor: UInt32 = 0xB4B4B4
    /// Fired clay: a warm, rough, unpainted surface that shows form and nothing else.
    public static let clayColor: UInt32 = 0xD9D3CA
    /// Happy teal, the one accent the wireframe is drawn in.
    public static let wireColor: UInt32 = 0x2BACCC
    /// The direction the camera first looks from: above, in front, a little to the side.
    public static let viewDirection = (x: 0.9, y: 0.65, z: 1.4)
    public static let fieldOfView = 40.0

    /// How far the camera stands for a model of `radius` to fill a view of
    /// `aspect` (width over height) whole, desktop's `viewReset`.
    public static func viewDistance(radius: Double, aspect: Double) -> Double {
        let vertical = fieldOfView * .pi / 180
        let horizontal = 2 * atan(tan(vertical / 2) * aspect)
        return radius / sin(min(vertical, horizontal) / 2) * 1.05
    }
}

/// What a model holds, as the viewer states it beside it (desktop's `ModelStats`).
public enum ModelStats: Equatable, Sendable {
    case mesh(triangles: Int)
    case points(Int)
    case lines(segments: Int)

    /// What it reads as: "12,480 triangles".
    public var label: String {
        switch self {
        case .mesh(let triangles): return L.native_modelLook_triangles(count: triangles)
        case .points(let points): return L.native_modelLook_points(count: points)
        case .lines(let segments): return L.native_modelLook_segments(count: segments)
        }
    }

    /// Desktop's `statsOf`: a mesh when it has any triangles, else whichever
    /// of points and segments it has more of.
    public static func of(triangles: Int, points: Int, segments: Int) -> ModelStats {
        if triangles > 0 || (points == 0 && segments == 0) { return .mesh(triangles: triangles) }
        return points >= segments ? .points(points) : .lines(segments: segments)
    }
}
