import Foundation
import NogonKit
import ImageIO
import UniformTypeIdentifiers

/// Settings → Appearance → Background → Your Picture: a copy scaled to
/// 2,400 pixels on its long side (JPEG), as the web pages keep it, in the
/// app's own Application Support. Never the App Group (Safari's extension
/// never sees it), never iCloud, never uploaded.
nonisolated struct BackgroundPicture: Sendable {
    /// The folder it lives in (the app's Application Support/Backgrounds).
    let folder: URL

    static let shared = BackgroundPicture(folder: URL.applicationSupportDirectory.appending(path: "Backgrounds", directoryHint: .isDirectory))

    var file: URL { folder.appending(path: "picture.jpg") }

    var exists: Bool { FileManager.default.fileExists(atPath: file.path) }

    /// Keeps a picture (any format ImageIO reads), scaled; false when it
    /// can't be read as one.
    func save(_ data: Data) throws -> Bool {
        guard let jpeg = Self.scaled(data) else { return false }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try jpeg.write(to: file, options: .atomic)
        return true
    }

    func remove() {
        try? FileManager.default.removeItem(at: file)
    }

    /// `data` as a JPEG at most `maxPixels` on its long side, turned upright.
    static func scaled(_ data: Data, maxPixels: Int = Backgrounds.pictureMaxPixels) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0,
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = props[kCGImagePropertyPixelWidth] as? Int, let height = props[kCGImagePropertyPixelHeight] as? Int
        else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(maxPixels, max(width, height)),
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        let out = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        return CGImageDestinationFinalize(destination) ? out as Data : nil
    }
}
