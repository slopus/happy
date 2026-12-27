#if canImport(AVFoundation) && canImport(ImageIO) && canImport(UniformTypeIdentifiers)
import Foundation
import ImageIO
import UniformTypeIdentifiers
#if canImport(UIKit)
import UIKit
#endif

/// One item of what another app handed over: its providers, and the words
/// it put beside them (a page's title). An item provider may be used from
/// any thread, though the SDK doesn't say so.
public struct ShareParcel: @unchecked Sendable {
    public var providers: [NSItemProvider]
    public var title: String?
    public var words: String?

    public init(providers: [NSItemProvider], title: String? = nil, words: String? = nil) {
        self.providers = providers; self.title = title; self.words = words
    }
}

/// Reads what was shared into a draft: files as files, one after another
/// and never whole in memory, moved into `staging`, which owns them.
public struct ShareLoader: Sendable {
    private let staging: ComposerAttachmentStaging
    /// Folders of our own, from which nothing is ever sent: a file address
    /// another app hands over may name anything.
    private let own: [URL]
    /// Keep text legible in screenshots. Above that size, only camera
    /// formats that ImageIO can subsample may be opened. At full camera
    /// resolution, asking for even one pixel above a decoder step can
    /// require the next larger bitmap before resizing.
    static func imageEdge(width: Double, height: Double, type: String?, batch: Bool = false) -> Int? {
        let pixels = width * height
        let heic = type == UTType.heic.identifier
        guard heic || type == UTType.jpeg.identifier else { return pixels <= 6_500_000 ? 3072 : nil }
        guard pixels <= 50_000_000 else { return nil }
        if pixels <= 4_000_000 { return 3072 }
        let longEdge = max(width, height)
        // A 48 MP camera frame needs quarter-size decoding. A 24 MP
        // frame fits at half size, including the 2856-pixel JPEG step.
        if pixels > 25_000_000 { return min(2048, max(2000, Int(longEdge / 4))) }
        // More memory stays in use between pictures in a single request.
        if batch { return 2048 }
        if pixels <= 7_000_000 { return heic ? 2304 : 3072 }
        if heic && pixels <= 13_000_000 { return 2560 }
        return min(heic ? 2560 : 2856, max(2000, Int(longEdge / 2)))
    }

    /// The longest text a message takes; longer goes as a file.
    static let maxText = 20_000

    public init(staging: ComposerAttachmentStaging, own: [URL] = []) {
        self.staging = staging; self.own = own
    }

    private enum PhotoError: Error { case tooManyPixels }

    private struct Piece: @unchecked Sendable {
        var provider: NSItemProvider
        var item: ShareItem
        var name: String?
    }

    public func load(_ parcels: [ShareParcel], now: Date = Date()) async -> ShareDraft {
        var draft = ShareDraft()
        var words: [String] = [], links: [(title: String?, url: URL)] = []
        let sorted = parcels.map(Self.pieces)
        let offered = sorted.reduce(0) { $0 + $1.pieces.filter(\.item.isAttachment).count }
        let reads = ShareDraft.reads(of: offered)
        let batch = sorted.flatMap(\.pieces).filter { if case .photo = $0.item { true } else { false } }.count > 1
        var room = reads.read
        draft.leaveOut(reads.leftOut)
        for (parcel, (pieces, isPlace, unknown)) in zip(parcels, sorted) {
            for name in unknown { draft.refuse(name, .unreadable) }
            // The words beside a page are its title; beside anything else, the person's.
            var said = isPlace ? [] : [parcel.title, parcel.words].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
            for piece in pieces {
                if Task.isCancelled { return draft }
                do {
                    switch piece.item {
                    case .link:
                        guard let url = try await url(piece.provider), ShareDraft.isSendable(url) else { throw ComposerImageError.unreadable }
                        links.append((said.isEmpty ? nil : said.removeFirst(), url))
                    case .text:
                        // UIKit also offers the selection as an attributed string.
                        // Some hosts declare public.plain-text but supply no data
                        // representation besides those words.
                        if pieces.count == 1, piece.provider.registeredTypeIdentifiers == [UTType.plainText.identifier],
                           let selection = parcel.words, !selection.isEmpty {
                            words.append(selection)
                            continue
                        }
                        if let text = try await text(piece.provider) { words.append(text); continue }
                        // Words in a form of their own (a web page's source): as a file.
                        guard draft.attachments.count < ShareDraft.maxAttachments, let type = piece.provider.registeredTypeIdentifiers.lazy.compactMap({ UTType($0) }).first(where: { $0.conforms(to: .text) }) else { throw ComposerImageError.unreadable }
                        draft.add(try await asItIs(piece, type: type, photo: false))
                    case .photo, .gif, .video, .file:
                        guard room > 0 else { continue }
                        room -= 1
                        draft.add(try await attachment(piece, now: now, batch: batch))
                    }
                } catch is CancellationError {
                    return draft
                } catch PhotoError.tooManyPixels {
                    draft.refuse(piece.name ?? "", .pictureTooLarge)
                } catch ComposerImageError.tooLarge(let photo) {
                    draft.refuse(piece.name ?? "", photo ? .photoTooLarge : .fileTooLarge)
                } catch {
                    if case .photo = piece.item { draft.refuse(piece.name ?? "", .cannotPreparePhoto) }
                    else { draft.refuse(piece.name ?? "", .unreadable) }
                }
            }
            let names = Set(pieces.compactMap(\.name))
            words += said.filter { !names.contains($0) }
        }
        var once: Set<String> = []
        let text = ShareDraft.text(words: words.filter { once.insert($0.trimmingCharacters(in: .whitespacesAndNewlines)).inserted }, links: links)
        if text.unicodeScalars.count > Self.maxText, draft.attachments.count < ShareDraft.maxAttachments, let file = try? staging.newFile(extension: "txt") {
            let bytes = Data(text.utf8)
            if (try? bytes.write(to: file)) != nil {
                draft.add(OutgoingAttachment(fileURL: file, name: "text.txt", mimeType: "text/plain", size: bytes.count))
                return draft
            }
        }
        draft.text = text
        return draft
    }

    /// A parcel's providers as what they are; what none can be read as, by name.
    private static func pieces(_ parcel: ShareParcel) -> (pieces: [Piece], isPlace: Bool, unknown: [String]) {
        func isMapItem(_ provider: NSItemProvider) -> Bool { provider.registeredTypeIdentifiers.contains("com.apple.mapkit.map-item") }
        let isPlace = parcel.providers.contains(where: isMapItem)
        let items = parcel.providers.map { provider in
            isMapItem(provider) ? nil : ShareItem(types: provider.registeredTypeIdentifiers, isNamedFile: provider.suggestedName.map { !($0 as NSString).pathExtension.isEmpty } ?? false)
        }
        let pieces = ShareItem.place(items, isPlace: isPlace).map { Piece(provider: parcel.providers[$0], item: items[$0]!, name: parcel.providers[$0].suggestedName) }
        let unknown = isPlace ? [] : zip(parcel.providers, items).filter { $0.1 == nil }.map { $0.0.suggestedName ?? "" }
        return (pieces, isPlace, unknown)
    }

    // MARK: Attachments

    private func attachment(_ piece: Piece, now: Date, batch: Bool) async throws -> OutgoingAttachment {
        switch piece.item {
        case .photo(let type):
            var (file, _) = try await file(piece, type: type, photo: true)
            defer { staging.remove(file) }
            func read() -> (CGImageSource, [CFString: Any])? {
                guard let source = CGImageSourceCreateWithURL(file as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
                      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else { return nil }
                return (source, properties)
            }
            var opened = read()
            if opened == nil {
                // A picture in memory comes as its archive, not as a picture's file.
                staging.remove(file)
                file = try await object(piece, identifier: type.identifier, photo: true)
                opened = read()
            }
            guard let (source, properties) = opened else { throw ComposerImageError.unreadable }
            let sides = [kCGImagePropertyPixelWidth, kCGImagePropertyPixelHeight].map { (properties[$0] as? NSNumber)?.doubleValue ?? 0 }
            guard sides.allSatisfy({ $0 > 0 }) else { throw ComposerImageError.unreadable }
            guard let edge = Self.imageEdge(width: sides[0], height: sides[1], type: CGImageSourceGetType(source) as String?, batch: batch) else { throw PhotoError.tooManyPixels }
            let image = try autoreleasepool { try ComposerImageNormalizer.normalize(source, into: staging, maximumEdge: edge) }
            if ShareDraft.refusal(size: image.size, photo: true) != nil {
                staging.remove(image.fileURL)
                throw ComposerImageError.tooLarge(photo: true)
            }
            let name = piece.name.map { AttachmentRules.safeName($0) }
            return OutgoingAttachment(fileURL: image.fileURL, name: ComposerAttachmentRules.jpegName(name, now: now), mimeType: "image/jpeg", size: image.size, width: image.width, height: image.height)
        case .gif:
            return try await asItIs(piece, type: .gif, photo: true)
        case .video(let type), .file(let type):
            return try await asItIs(piece, type: type, photo: false)
        case .link, .text:
            throw ComposerImageError.unreadable
        }
    }

    private func asItIs(_ piece: Piece, type: UTType, photo: Bool) async throws -> OutgoingAttachment {
        let (file, named) = try await file(piece, type: type, photo: photo)
        let own = type == .data ? nil : type
        let name = ShareDraft.name(piece.name ?? named, file: file, preferredExtension: own?.preferredFilenameExtension)
        let mime = UTType(filenameExtension: (name as NSString).pathExtension)?.preferredMIMEType ?? own?.preferredMIMEType ?? "application/octet-stream"
        let shape = await ComposerImageNormalizer.shape(file, mimeType: mime)
        return OutgoingAttachment(fileURL: file, name: name, mimeType: mime, size: try size(file), width: shape.map { Int($0.width) }, height: shape.map { Int($0.height) })
    }

    private func size(_ file: URL) throws -> Int {
        // A new URL: one keeps the values it read first.
        guard let size = try URL(fileURLWithPath: file.path).resourceValues(forKeys: [.fileSizeKey]).fileSize else { throw ComposerImageError.unreadable }
        return size
    }

    // MARK: Providers

    private final class Loading: @unchecked Sendable {
        private let lock = NSLock()
        private var progress: Progress?
        private var cancelled = false
        func hold(_ next: Progress?) { if lock.withLock({ progress = next; return cancelled }) { next?.cancel() } }
        func cancel() { lock.withLock { cancelled = true; return progress }?.cancel() }
    }

    /// Its file, moved into staging. A picture is measured once converted,
    /// anything else before a byte of it is copied.
    /// With the name its address gives it, where it has one.
    private func file(_ piece: Piece, type: UTType, photo: Bool) async throws -> (URL, String?) {
        // Its address is looked at first: the provider would open one of ours as readily.
        let address = piece.provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) ? try? await address(piece) : nil
        if let address, isOurs(address) { throw ComposerImageError.unreadable }
        return (try await contents(piece, type: type, photo: photo), address?.lastPathComponent)
    }

    private func address(_ piece: Piece) async throws -> URL {
        try await loading { done in
            piece.provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { value, error in
                done(Result {
                    guard let url = value as? URL ?? (value as? Data).flatMap({ URL(dataRepresentation: $0, relativeTo: nil) }), url.isFileURL else { throw error ?? ComposerImageError.unreadable }
                    return url
                })
            }
            return nil
        }
    }

    private func isOurs(_ file: URL) -> Bool {
        let path = file.resolvingSymlinksInPath().path
        return own.contains { path.hasPrefix($0.resolvingSymlinksInPath().path + "/") }
    }

    private func contents(_ piece: Piece, type: UTType, photo: Bool) async throws -> URL {
        if type != .data || piece.provider.hasItemConformingToTypeIdentifier(UTType.data.identifier) {
            let identifier = type == .data ? piece.provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .data) == true && UTType($0)?.conforms(to: .url) == false } ?? type.identifier : type.identifier
            do {
                return try await loading { done in
                    piece.provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, error in
                        done(Result {
                            guard let url else { throw error ?? ComposerImageError.unreadable }
                            return try take(url, photo: photo, converted: converts(piece), moves: true)
                        })
                    }
                }
            } catch let error as ComposerImageError where !error.isUnreadable {
                throw error
            } catch let error where !(error is CancellationError) {
                try Task.checkCancellation()
                return try await object(piece, identifier: identifier, photo: photo)
            }
        }
        return try await object(piece, identifier: UTType.fileURL.identifier, photo: photo)
    }

    private func converts(_ piece: Piece) -> Bool { if case .photo = piece.item { true } else { false } }

    /// A provider that hands over an object rather than a file: a picture
    /// made in memory (a screenshot being edited), or a file's address.
    private func object(_ piece: Piece, identifier: String, photo: Bool) async throws -> URL {
        try await loading { done in
            piece.provider.loadItem(forTypeIdentifier: identifier, options: nil) { value, error in
                done(Result {
                    if let url = value as? URL, url.isFileURL {
                        let scoped = url.startAccessingSecurityScopedResource()
                        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                        return try take(url, photo: photo, converted: converts(piece), moves: false)
                    }
                    var data = value as? Data
                    #if canImport(UIKit)
                    if data == nil { data = (value as? UIImage)?.jpegData(compressionQuality: 1) }
                    #endif
                    guard let data else { throw error ?? ComposerImageError.unreadable }
                    let file = try staging.newFile(extension: UTType(identifier)?.preferredFilenameExtension ?? "data")
                    try data.write(to: file)
                    return file
                })
            }
            return nil
        }
    }

    /// `source` into staging. A folder (a document that is one) goes zipped,
    /// as the system zips one; a link to elsewhere, or one of our own files, never.
    private func take(_ source: URL, photo: Bool, converted: Bool, moves: Bool) throws -> URL {
        guard moves || !isOurs(source) else { throw ComposerImageError.unreadable }
        let values = try URL(fileURLWithPath: source.path).resourceValues(forKeys: [.isRegularFileKey, .isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey])
        guard values.isSymbolicLink != true else { throw ComposerImageError.unreadable }
        if values.isDirectory == true {
            var result: Result<URL, any Error> = .failure(ComposerImageError.unreadable)
            var failed: NSError?
            NSFileCoordinator().coordinate(readingItemAt: source, options: .forUploading, error: &failed) { zipped in
                result = Result { try self.take(zipped, photo: false, converted: false, moves: true) }
            }
            if let failed { throw failed }
            return try result.get()
        }
        guard values.isRegularFile == true, let size = values.fileSize else { throw ComposerImageError.unreadable }
        if !converted, ShareDraft.refusal(size: size, photo: photo) != nil { throw ComposerImageError.tooLarge(photo: photo) }
        let file = try staging.newFile(extension: source.pathExtension)
        if moves, (try? FileManager.default.moveItem(at: source, to: file)) != nil { return file }
        try FileManager.default.copyItem(at: source, to: file)
        return file
    }

    private func url(_ provider: NSItemProvider) async throws -> URL? {
        let piece = Piece(provider: provider, item: .link)
        return try await loading { done in piece.provider.loadObject(ofClass: URL.self) { url, error in done(url.map { .success($0) } ?? .failure(error ?? ComposerImageError.unreadable)) } }
    }

    private func text(_ provider: NSItemProvider) async throws -> String? {
        let piece = Piece(provider: provider, item: .text)
        if provider.canLoadObject(ofClass: String.self) {
            return try await loading { done in piece.provider.loadObject(ofClass: String.self) { text, error in done(text.map { .success($0) } ?? .failure(error ?? ComposerImageError.unreadable)) } }
        }
        guard let type = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .rtf) == true }) else { return nil }
        let data: Data = try await loading { done in piece.provider.loadDataRepresentation(forTypeIdentifier: type) { data, error in done(data.map { .success($0) } ?? .failure(error ?? ComposerImageError.unreadable)) } }
        #if canImport(UIKit)
        return try NSAttributedString(data: data, options: [.documentType: NSAttributedString.DocumentType.rtf], documentAttributes: nil).string
        #else
        return nil
        #endif
    }

    private func loading<T: Sendable>(_ start: (@escaping @Sendable (Result<T, any Error>) -> Void) -> Progress?) async throws -> T {
        let loading = Loading()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                loading.hold(start { continuation.resume(with: $0) })
            }
        } onCancel: { loading.cancel() }
    }
}

private extension ComposerImageError {
    var isUnreadable: Bool { if case .unreadable = self { true } else { false } }
}
#endif
