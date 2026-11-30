import Foundation

/// One of bg.js's scenes (patches/shiori/bg.js, from annai), as Settings
/// offers it: its id, its name and its group.
public struct BackgroundScene: Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let group: String
}

/// The backgrounds (docs/backgrounds.md): a scene drawn behind the content,
/// the rain over it, or a picture of your own. The apps' choices and names
/// are the web pages' (patches/shiori/backgrounds.js); scripts/backgrounds.test.mjs
/// holds `scenes` to bg.js's `annaiBg.scenes` and to the web's list.
///
/// They are this device's own: never the settings that follow the person,
/// never the App Group (so never Safari's extension). Off by default, and
/// Off draws nothing.
public enum Backgrounds {
    /// No background (the default).
    public static let off = "off"
    /// Your picture.
    public static let custom = "custom"

    /// The web's list, in its order: Japan, Asia, Americas, Films and Games.
    public static let scenes: [BackgroundScene] = [
        .init(id: "city", name: "Tokyo", group: "Japan"),
        .init(id: "alley", name: "Tokyo Alley", group: "Japan"),
        .init(id: "osaka", name: "Osaka", group: "Japan"),
        .init(id: "seoul", name: "Seoul", group: "Asia"),
        .init(id: "hk", name: "Hong Kong", group: "Asia"),
        .init(id: "sh", name: "Shanghai", group: "Asia"),
        .init(id: "tp", name: "Taipei", group: "Asia"),
        .init(id: "sg", name: "Singapore", group: "Asia"),
        .init(id: "bkk", name: "Bangkok", group: "Asia"),
        .init(id: "sf", name: "San Francisco", group: "Americas"),
        .init(id: "la", name: "Los Angeles", group: "Americas"),
        .init(id: "chicago", name: "Chicago", group: "Americas"),
        .init(id: "lv", name: "Las Vegas", group: "Americas"),
        .init(id: "br", name: "Los Angeles, 2019", group: "Films and Games"),
        .init(id: "akira", name: "Neo-Tokyo", group: "Films and Games"),
        .init(id: "stray", name: "Walled City (with a Cat)", group: "Films and Games"),
    ]

    /// The groups, in the list's order.
    public static var groups: [String] {
        scenes.reduce(into: [String]()) { if !$0.contains($1.group) { $0.append($1.group) } }
    }

    /// The group your picture sits in, as the web's ("Yours").
    public static let customGroup = "Yours"

    /// A stored choice: a scene's id, `custom`, else `off`.
    public static func resolve(_ raw: String?) -> String {
        guard let raw else { return off }
        return raw == custom || scenes.contains { $0.id == raw } ? raw : off
    }

    /// This device's own keys (UserDefaults.standard, never the App Group).
    public static let sceneKey = "backgroundScene"
    public static let rainKey = "backgroundRain"

    /// The signs' words: Shiori, then the pills on show (the web's
    /// `['Shiori', ...words()]`).
    public static func signWords(pills: [String]) -> [String] {
        ["Shiori"] + pills
    }

    /// A picture of your own is kept scaled to this many pixels on its long side.
    public static let pictureMaxPixels = 2400

    // MARK: Motion

    /// How a scene and the rain draw.
    public enum Motion: Sendable, Equatable {
        /// About 30 frames a second (bg.js's SCENE_MS, 33 on Apple).
        case animated
        /// One frame, held: while the app isn't active, in Low Power Mode
        /// and with Reduce Motion.
        case still
    }

    public static func motion(active: Bool, lowPower: Bool, reduceMotion: Bool) -> Motion {
        active && !lowPower && !reduceMotion ? .animated : .still
    }

    // MARK: The glass

    /// A dark theme's panels over a background are glass, as the web's
    /// (patches/shiori/backgrounds.css): what's behind is dimmed to this
    /// brightness, then lies under the panel's colour at `glassMix`. So a
    /// panel only ever gets darker than its theme, and the text on it keeps
    /// 4.5:1 over anything, white included.
    public static let glassBrightness = 0.16
    public static let glassMix = 0.5
    /// The black laid over the blurred backdrop to dim it (1 − brightness).
    public static var glassDim: Double { 1 - glassBrightness }

    /// The panel's colour over `behind`, as the glass shows it.
    public static func glass(panel: UInt32, behind: UInt32) -> UInt32 {
        Palette.mix(panel, dimmed(behind, glassBrightness), glassMix)
    }

    /// Whether a palette's panels are glass: a dark theme's, unless the
    /// system asks for less transparency. A light theme's stay solid.
    public static func glassPanels(_ palette: Palette, reduceTransparency: Bool) -> Bool {
        palette.isDark && !reduceTransparency
    }

    /// The brightest each scene gets under the frost, as the web's test has
    /// them (scripts/theme-contrast.test.mjs, BRIGHTEST_UNDER_GLASS; twins,
    /// held by scripts/backgrounds.test.mjs), then white: your own picture.
    public static let brightestUnderGlass: [UInt32] = [
        0xD97750, 0x9A948E, 0x7562C4, 0x847DB2, 0x6B81A0, 0x757C8C, 0xEA42A8, 0x797B81, 0x19B078,
        0x5A72C9, 0x4D7660, 0xA49F93, 0x53A17D, 0x91868B, 0x3A709F, 0x875B99, 0x11BC90, 0x34688F, 0xAEABA8, 0xAEA299, 0xFFFFFF,
    ]

    static func dimmed(_ hex: UInt32, _ factor: Double) -> UInt32 {
        [16, 8, 0].reduce(UInt32(0)) { out, shift in
            let c = Double((hex >> UInt32(shift)) & 0xFF)
            return out | (UInt32((c * factor).rounded()) << UInt32(shift))
        }
    }
}
