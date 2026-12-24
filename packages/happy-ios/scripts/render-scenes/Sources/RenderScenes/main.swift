import AppKit
import Lottie

// RenderScenes <scene.json> <out-dir> <pixels> <fps>
//
// Draws every frame of a Lottie scene with Lottie's main-thread engine into a
// square bitmap `pixels` wide, transparent where the scene draws nothing, and
// writes them as `frame-0000.png` and on, with `durations.txt`: one frame's
// time in milliseconds per line, whole milliseconds that add up to the
// scene's own length (`(op - ip) / fr`). At `fps` below the scene's frame rate
// every so many frames are taken, still on the scene's own clock.

@MainActor
func render(json: URL, out: URL, pixels: Int, fps: Double) throws {
    guard let animation = LottieAnimation.filepath(json.path) else { throw Failure("can't read \(json.path)") }
    let layer = LottieAnimationLayer(animation: animation, configuration: LottieConfiguration(renderingEngine: .mainThread))
    layer.frame = CGRect(origin: .zero, size: animation.size)
    layer.layoutIfNeeded()
    let first = animation.startFrame, last = animation.endFrame
    let rate = animation.framerate
    let seconds = Double(last - first) / rate
    let count = max(1, Int((seconds * fps).rounded()))
    try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    var durations: [Int] = []
    for index in 0..<count {
        // On the scene's clock: the frame showing at this moment.
        let time = Double(index) / fps
        layer.currentFrame = first + AnimationFrameTime(time * rate)
        layer.forceDisplayUpdate()
        // The layer lays its scene out as a view would; offscreen nobody
        // does, so the scene's own layer is centred on it here.
        for sub in layer.sublayers ?? [] { sub.position = CGPoint(x: animation.size.width / 2, y: animation.size.height / 2) }
        layer.displayIfNeeded()
        let image = try draw(layer, size: animation.size, pixels: pixels)
        let rep = NSBitmapImageRep(cgImage: image)
        guard let png = rep.representation(using: .png, properties: [:]) else { throw Failure("no png") }
        try png.write(to: out.appendingPathComponent(String(format: "frame-%04d.png", index)))
        let start = (Double(index) * 1000 / fps).rounded(), end = (Double(index + 1) * 1000 / fps).rounded()
        durations.append(Int(end - start))
    }
    try (durations.map(String.init).joined(separator: "\n") + "\n").write(to: out.appendingPathComponent("durations.txt"), atomically: true, encoding: .utf8)
    print("\(json.lastPathComponent): \(count) frames at \(fps) fps, \(durations.reduce(0, +)) ms (scene: \(Int((seconds * 1000).rounded())) ms at \(rate) fps)")
}

@MainActor
func draw(_ layer: CALayer, size: CGSize, pixels: Int) throws -> CGImage {
    guard let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Failure("no context") }
    context.interpolationQuality = .high
    context.setShouldAntialias(true)
    // Lottie's layers are drawn top-down, as on iOS.
    context.translateBy(x: 0, y: CGFloat(pixels))
    context.scaleBy(x: CGFloat(pixels) / size.width, y: -CGFloat(pixels) / size.height)
    layer.render(in: context)
    guard let image = context.makeImage() else { throw Failure("no image") }
    return image
}

struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

let arguments = CommandLine.arguments
guard arguments.count == 5, let pixels = Int(arguments[3]), let fps = Double(arguments[4]) else {
    FileHandle.standardError.write(Data("usage: RenderScenes <scene.json> <out-dir> <pixels> <fps>\n".utf8))
    exit(2)
}
do {
    try MainActor.assumeIsolated {
        try render(json: URL(fileURLWithPath: arguments[1]), out: URL(fileURLWithPath: arguments[2]), pixels: pixels, fps: fps)
    }
} catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
