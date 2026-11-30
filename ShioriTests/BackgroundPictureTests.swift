import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

/// Settings → Appearance → Background → Your Picture: kept as a JPEG at most
/// 2,400 pixels on its long side, in the folder it's given (the app's own
/// Application Support), and gone on Remove.
struct BackgroundPictureTests {
    func png(width: Int, height: Int) -> Data {
        let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(red: 0.9, green: 0.4, blue: 0.6, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let out = NSMutableData()
        let destination = CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, context.makeImage()!, nil)
        #expect(CGImageDestinationFinalize(destination))
        return out as Data
    }

    func size(_ data: Data) -> (Int, Int, String?) {
        let source = CGImageSourceCreateWithData(data as CFData, nil)!
        let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as! [CFString: Any]
        return (props[kCGImagePropertyPixelWidth] as! Int, props[kCGImagePropertyPixelHeight] as! Int, CGImageSourceGetType(source) as String?)
    }

    @Test func aBigPictureIsScaledTo2400PixelsAsAJPEG() throws {
        let scaled = try #require(BackgroundPicture.scaled(png(width: 4000, height: 2000)))
        let (width, height, type) = size(scaled)
        #expect(width == 2400 && height == 1200)
        #expect(type == UTType.jpeg.identifier)
    }

    @Test func aSmallOneKeepsItsSize() throws {
        let scaled = try #require(BackgroundPicture.scaled(png(width: 800, height: 600)))
        #expect(size(scaled).0 == 800 && size(scaled).1 == 600)
    }

    @Test func somethingElseIsNoPicture() {
        #expect(BackgroundPicture.scaled(Data("not a picture".utf8)) == nil)
    }

    @Test func itIsKeptInItsFolderAndRemoved() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "bg-test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let picture = BackgroundPicture(folder: folder)
        #expect(!picture.exists)
        #expect(try picture.save(png(width: 100, height: 50)))
        #expect(picture.exists)
        #expect(try !picture.save(Data("nope".utf8)))
        picture.remove()
        #expect(!picture.exists)
    }

    @Test func itLivesInTheAppsOwnApplicationSupport() {
        #expect(BackgroundPicture.shared.folder.path.hasPrefix(URL.applicationSupportDirectory.path))
        #expect(!BackgroundPicture.shared.folder.path.contains("Group Containers"))
    }
}
