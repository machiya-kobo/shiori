import NogonKit
import SwiftUI

extension EnvironmentValues {
    /// The theme's palette for the colour scheme in effect.
    @Entry var palette: Palette = .night
}

/// Applies the appearance and theme settings at the root: forces (or
/// follows) the colour scheme, then hands the theme's matching palette and
/// accent down. Colour stays
/// on the content layer; bars, tabs and sheets keep the system material
/// (Liquid Glass on 26+).
///
/// The appearance is set on the app (Mac) or its windows (iOS), not with
/// `.preferredColorScheme`: going back to nil there left the app in the
/// last forced scheme instead of following the system again.
struct ThemedRoot: ViewModifier {
    let theme: AppTheme
    let palette: AppPalette

    func body(content: Content) -> some View {
        content
            .modifier(PaletteFromScheme(theme: palette))
            .onChange(of: theme, initial: true) { _, theme in Self.apply(theme) }
    }

    static func apply(_ theme: AppTheme) {
        #if SHIORI_EXTENSION
        // A share sheet follows its host app's appearance.
        #elseif os(macOS)
        NSApplication.shared.appearance = switch theme {
        case .system: nil
        case .day: NSAppearance(named: .aqua)
        case .night: NSAppearance(named: .darkAqua)
        }
        #else
        let style: UIUserInterfaceStyle = switch theme {
        case .system: .unspecified
        case .day: .light
        case .night: .dark
        }
        for scene in UIApplication.shared.connectedScenes {
            for window in (scene as? UIWindowScene)?.windows ?? [] {
                window.overrideUserInterfaceStyle = style
            }
        }
        #endif
    }
}

private struct PaletteFromScheme: ViewModifier {
    let theme: AppPalette
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let palette = theme.palette(for: scheme)
        content
            .environment(\.palette, palette)
            .tint(palette.accent)
    }
}

extension View {
    /// The palette's background behind a scrolling content view.
    func themedBackground() -> some View {
        modifier(ThemedBackground())
    }
}

private struct ThemedBackground: ViewModifier {
    @Environment(\.palette) private var palette

    func body(content: Content) -> some View {
        // Over a background (Settings → Appearance → Background) the list
        // is a glass panel and its container lets the scene through. One
        // branch either way, so a change keeps the list (and its place).
        content
            .scrollContentBackground(.hidden)
            .background {
                if palette.overBackdrop {
                    GlassPanel(colour: palette.background, palette: palette).background { ClearsContainers() }.ignoresSafeArea()
                } else {
                    palette.background
                }
            }
            .navigationContainerBackground(palette.overBackdrop ? .clear : palette.background)
    }
}

extension View {
    /// A sheet's content keeps the theme's own colours over a background
    /// (sheets are content, with the theme's background).
    func solidPanels() -> some View {
        transformEnvironment(\.palette) { $0 = $0.overBackdrop(false) }
    }
}

/// A panel over a background (`Backgrounds.glass`): in a dark theme the
/// blurred backdrop, dimmed to 16%, under half the panel's colour, as the
/// web's glass, so text keeps 4.5:1 over anything (BackgroundsTests holds
/// it against the brightest each scene gets and against white, the most any
/// blur can give). Solid in a light theme and with Reduce Transparency.
struct GlassPanel: View {
    let colour: Color
    let palette: Palette
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        if Backgrounds.glassPanels(palette, reduceTransparency: reduceTransparency) {
            ZStack {
                Rectangle().fill(.ultraThinMaterial).environment(\.colorScheme, .dark)
                Color.black.opacity(Backgrounds.glassDim)
                colour.opacity(Backgrounds.glassMix)
            }
        } else {
            colour
        }
    }
}

extension View {
    /// Says `text` to VoiceOver when it shows and whenever it changes: a
    /// result that arrives on its own (an answer, a summary, Test
    /// Connection, new items) doesn't move VoiceOver's focus to it.
    func announces(_ text: String) -> some View {
        onChange(of: text, initial: true) { _, said in
            guard !said.isEmpty else { return }
            AccessibilityNotification.Announcement(said).post()
        }
    }

    /// A larger target to tap than the control draws (toward the 44 points
    /// the HIG asks for): `vertical` and `horizontal` points more on each
    /// side, the layout unchanged. On a Button, or its label.
    func tapArea(vertical: CGFloat, horizontal: CGFloat = 0) -> some View {
        padding(.vertical, vertical)
            .padding(.horizontal, horizontal)
            .contentShape(.rect)
            .padding(.vertical, -vertical)
            .padding(.horizontal, -horizontal)
    }
}

/// A small capsule naming a page's topic label.
struct LabelChip: View {
    let label: String
    /// What VoiceOver says, when the chip isn't a label (a note's vault).
    var spoken: String?
    @Environment(\.palette) private var palette

    var body: some View {
        let colour = palette.chipColor(for: label)
        Text(label)
            .textStyle(.caption, weight: .medium)
            .foregroundStyle(colour)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            // Outlined, as the search page draws its tags.
            .overlay(Capsule().strokeBorder(colour, lineWidth: 1))
            .accessibilityLabel(spoken ?? "Label: \(label)")
    }
}

/// Over a background, the UIKit containers SwiftUI puts between a list and
/// the window (the tab bar controller's view, a tab's hosting view) paint
/// the system background, which hid the scene; SwiftUI has no placement
/// for them on iOS. Placed under a glass panel, this clears the opaque ones
/// above it up to the backdrop's own container, and `restoreAll()` puts
/// them back when the background goes Off. Bars and tabs are never touched:
/// only the views that hold this one.
struct ClearsContainers {
    #if os(iOS)
    final class Clearer: UIView {
        /// The backdrop's own place in the window: never cleared, nor above it.
        static weak var backdrop: UIView?
        private static var cleared: [(view: Weak, colour: UIColor)] = []
        final class Weak { weak var view: UIView?; init(_ v: UIView) { view = v } }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            DispatchQueue.main.async { [weak self] in self?.clearAbove() }
        }

        private func clearAbove() {
            var view = superview
            while let v = view, !(v is UIWindow) {
                if let backdrop = Self.backdrop, backdrop.isDescendant(of: v) { return }
                if let colour = v.backgroundColor, colour.cgColor.alpha > 0 {
                    Self.cleared.append((Weak(v), colour))
                    v.backgroundColor = .clear
                }
                view = v.superview
            }
        }

        static func restoreAll() {
            for (weak, colour) in cleared { weak.view?.backgroundColor = colour }
            cleared = []
        }
    }
    #endif

    static func restoreAll() {
        #if os(iOS)
        Clearer.restoreAll()
        #endif
    }
}

#if os(iOS)
extension ClearsContainers: UIViewRepresentable {
    func makeUIView(context: Context) -> Clearer {
        let view = Clearer()
        view.isUserInteractionEnabled = false
        return view
    }
    func updateUIView(_ view: Clearer, context: Context) {}
}
#else
extension ClearsContainers: View {
    var body: some View { Color.clear }
}
#endif

extension View {
    /// The navigation container's own background (iOS; the Mac's columns
    /// draw none of their own).
    @ViewBuilder
    func navigationContainerBackground(_ colour: Color) -> some View {
        #if os(iOS)
        containerBackground(colour, for: .navigation)
        #else
        self
        #endif
    }
}
