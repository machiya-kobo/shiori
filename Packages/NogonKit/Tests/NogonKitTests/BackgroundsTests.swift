import Foundation
import Testing

@testable import NogonKit

struct BackgroundsTests {
    static let root = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent()

    static func read(_ path: String) throws -> String {
        try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }

    /// The same scenes as bg.js draws, and the same names and groups as the
    /// web pages' Settings (patches/shiori/backgrounds.js), in its order.
    @Test func theScenesAreTheWebsAndBgJssOwn() throws {
        let engine = try Self.read("patches/shiori/bg.js")
        let line = try #require(engine.split(separator: "\n").first { $0.contains("const SCENES = [") })
        let ids = line.split(separator: "\"").enumerated().filter { $0.offset % 2 == 1 }.map { String($0.element) }
        #expect(Set(ids) == Set(Backgrounds.scenes.map(\.id)))
        #expect(ids.count == Backgrounds.scenes.count)

        let web = try Self.read("patches/shiori/backgrounds.js")
        let triple = try NSRegularExpression(pattern: #"\['([a-z]+)', '([^']+)', '([^']+)'\]"#)
        let start = try #require(web.range(of: "const SCENES = ["))
        let end = try #require(web.range(of: "];", range: start.upperBound..<web.endIndex))
        let block = String(web[start.upperBound..<end.lowerBound])
        let scenes = triple.matches(in: block, range: NSRange(block.startIndex..., in: block)).map { m in
            BackgroundScene(id: String(block[Range(m.range(at: 1), in: block)!]),
                            name: String(block[Range(m.range(at: 2), in: block)!]),
                            group: String(block[Range(m.range(at: 3), in: block)!]))
        }
        #expect(scenes == Backgrounds.scenes)
        #expect(Backgrounds.groups == ["Japan", "Asia", "Americas", "Films and Games"])
    }

    @Test func aStoredChoiceIsASceneYourPictureOrOff() {
        #expect(Backgrounds.resolve(nil) == "off")
        #expect(Backgrounds.resolve("city") == "city")
        #expect(Backgrounds.resolve("custom") == "custom")
        #expect(Backgrounds.resolve("atlantis") == "off")
    }

    @Test func theSignsSayShioriAndThePills() {
        #expect(Backgrounds.signWords(pills: ["All", "Pages", "Notes"]) == ["Shiori", "All", "Pages", "Notes"])
    }

    /// Thirty frames a second while the app is in front; a still frame while
    /// it isn't, in Low Power Mode and with Reduce Motion.
    @Test func itMovesOnlyWhileActiveWithPowerAndMotion() {
        #expect(Backgrounds.motion(active: true, lowPower: false, reduceMotion: false) == .animated)
        #expect(Backgrounds.motion(active: false, lowPower: false, reduceMotion: false) == .still)
        #expect(Backgrounds.motion(active: true, lowPower: true, reduceMotion: false) == .still)
        #expect(Backgrounds.motion(active: true, lowPower: false, reduceMotion: true) == .still)
    }

    /// The brightest each scene gets under the frost: the web's test's own
    /// list, white last.
    @Test func theBrightestAreTheWebsTestsOwn() throws {
        let test = try Self.read("scripts/theme-contrast.test.mjs")
        let start = try #require(test.range(of: "const BRIGHTEST_UNDER_GLASS = ["))
        let end = try #require(test.range(of: "];", range: start.upperBound..<test.endIndex))
        let hexes = test[start.upperBound..<end.lowerBound].split(separator: "'", omittingEmptySubsequences: false).enumerated()
            .filter { $0.offset % 2 == 1 }.compactMap { UInt32($0.element.dropFirst(), radix: 16) }
        #expect(hexes == Backgrounds.brightestUnderGlass)
        #expect(Backgrounds.brightestUnderGlass.last == 0xFFFFFF)
    }

    /// Over a background a dark theme's panels are glass: every text colour
    /// stays 4.5:1 on the list's glass (the background's colour) and on
    /// Settings rows' (the surface's) over the brightest each scene gets, and
    /// over white, the brightest anything can be (so whatever the system's
    /// blur adds). A light theme's panels stay solid, and so does any panel
    /// with Reduce Transparency.
    @Test(arguments: ThemeTests.variants)
    func textStaysReadableOnTheGlass(name: String, palette: Palette) {
        guard Backgrounds.glassPanels(palette, reduceTransparency: false) else {
            #expect(!palette.isDark, "\(name)")
            return
        }
        #expect(!Backgrounds.glassPanels(palette, reduceTransparency: true))
        let h = palette.hex
        for panel in [h.background, h.surface] {
            for behind in Backgrounds.brightestUnderGlass {
                let glass = Backgrounds.glass(panel: panel, behind: behind)
                for colour in [h.text, h.secondaryText, h.accent, h.danger, h.slate] + h.chips {
                    #expect(Palette.contrast(colour, glass) >= 4.5,
                            "\(name): \(Palette.css(colour)) on \(Palette.css(panel)) glass over \(Palette.css(behind))")
                }
            }
        }
    }

    @Test func overABackgroundThePageGivesWay() {
        #expect(!Palette.night.overBackdrop)
        #expect(Palette.night.overBackdrop(true).overBackdrop)
        #expect(Palette.night.overBackdrop(true).hex.background == Palette.night.hex.background)
    }
}
