import NogonKit
import SwiftUI
import WebKit
import os

/// Settings → Appearance → Background (docs/backgrounds.md): a scene, the
/// rain over it, or your picture, behind the content layer of the whole
/// window (behind the columns on the Mac and iPad, the tabs on the iPhone).
///
/// The scenes are the web pages' own engine, `patches/shiori/bg.js`, in a
/// transparent web view no tap or click reaches, loading a small page from
/// the app's bundle (Shiori/Backdrop/) by its own scheme: no network, a CSP
/// of 'self'. Off draws nothing: no web view, no page, no timers.
///
/// It moves at bg.js's pace on Apple (about 30 frames a second) and holds a
/// still frame while the app isn't active, in Low Power Mode and with
/// Reduce Motion (`Backgrounds.motion`).
struct BackdropLayer: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var power = PowerState()

    var body: some View {
        if app.backgroundShows {
            let custom = app.backgroundScene == Backgrounds.custom
            let motion = Backgrounds.motion(active: scenePhase == .active, lowPower: power.lowPower, reduceMotion: reduceMotion)
            ZStack {
                // Behind everything, bg.js's night sky (its C.sky0): what
                // the window shows while a scene loads.
                Color(red: 7 / 255, green: 8 / 255, blue: 26 / 255)
                BackdropMarker()
                if custom {
                    BackdropPicture(id: app.backgroundPictureID)
                }
                if !custom || app.backgroundRain {
                    BackdropWebView(state: BackdropState(
                        scene: custom ? "" : app.backgroundScene,
                        words: Backgrounds.signWords(pills: app.searchScopes.map(\.title)),
                        rain: app.backgroundRain,
                        still: motion == .still))
                }
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }
}

/// Low Power Mode, watched: a background holds still while it's on.
@Observable
final class PowerState {
    var lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
    @ObservationIgnored nonisolated(unsafe) private var observer: (any NSObjectProtocol)?

    init() {
        observer = NotificationCenter.default.addObserver(
            forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled }
        }
    }

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
    }
}

/// Your picture, filling the window (the web's `.bgimg`: centred, cover).
private struct BackdropPicture: View {
    let id: Int
    @State private var image: Image?
    @State private var loaded = -1

    var body: some View {
        GeometryReader { geo in
            if let image {
                image.resizable().scaledToFill().frame(width: geo.size.width, height: geo.size.height).clipped()
            }
        }
        .task(id: id) {
            guard loaded != id else { return }
            loaded = id
            let file = BackgroundPicture.shared.file
            let data = await Task.detached(priority: .utility) { try? Data(contentsOf: file) }.value
            #if os(macOS)
            image = data.flatMap(NSImage.init(data:)).map(Image.init(nsImage:))
            #else
            image = data.flatMap(UIImage.init(data:)).map(Image.init(uiImage:))
            #endif
        }
    }
}

/// What the backdrop's page draws: a scene's id ("" for none), the signs'
/// words, the rain, and whether it holds still.
struct BackdropState: Equatable {
    var scene: String
    var words: [String]
    var rain: Bool
    var still: Bool
}

/// The backdrop's page, from the app's bundle and nothing else: the scheme
/// handler serves these files only, each with the page's CSP.
final class BackdropFiles: NSObject, WKURLSchemeHandler {
    static let scheme = "shiori-backdrop"
    static let page = URL(string: "\(scheme)://app/backdrop.html")!
    static let policy = "default-src 'none'; script-src 'self'; style-src 'self'"
    private static let files: [String: String] = [
        "backdrop.html": "text/html", "backdrop.css": "text/css",
        "backdrop.js": "text/javascript", "bg.js": "text/javascript",
    ]

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url, url.host() == "app",
              case let name = url.lastPathComponent, let type = Self.files[name],
              let file = Bundle.main.url(forResource: (name as NSString).deletingPathExtension, withExtension: (name as NSString).pathExtension),
              let data = try? Data(contentsOf: file),
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
                  "Content-Type": "\(type); charset=utf-8", "Content-Security-Policy": Self.policy,
              ])
        else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

/// The web view behind the content: transparent, never touched, and torn
/// down (`annaiBg.stop()`, then released) when the background goes Off.
struct BackdropWebView {
    let state: BackdropState

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, WKNavigationDelegate {
        let webView: WKWebView
        private var loaded = false
        private var state: BackdropState?
        private let log = Logger(subsystem: ShioriID.app, category: "app")

        override init() {
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            config.setURLSchemeHandler(BackdropFiles(), forURLScheme: BackdropFiles.scheme)
            config.suppressesIncrementalRendering = true
            #if os(iOS)
            config.allowsInlineMediaPlayback = false
            config.dataDetectorTypes = []
            #endif
            webView = BackdropWKWebView(frame: .zero, configuration: config)
            super.init()
            webView.navigationDelegate = self
            webView.allowsBackForwardNavigationGestures = false
            #if os(iOS)
            webView.isOpaque = false
            webView.backgroundColor = .clear
            webView.scrollView.backgroundColor = .clear
            webView.scrollView.isScrollEnabled = false
            webView.scrollView.contentInsetAdjustmentBehavior = .never
            webView.isUserInteractionEnabled = false
            webView.accessibilityElementsHidden = true
            #else
            // The page is transparent: the window's content shows through it.
            webView.setValue(false, forKey: "drawsBackground")
            webView.underPageBackgroundColor = .clear
            webView.setAccessibilityElement(false)
            #endif
            webView.load(URLRequest(url: BackdropFiles.page))
        }

        func show(_ next: BackdropState) {
            guard next != state else { return }
            state = next
            if loaded { push() }
        }

        private func push() {
            guard let state else { return }
            let value: [String: Any] = ["scene": state.scene, "words": state.words, "rain": state.rain, "still": state.still]
            webView.callAsyncJavaScript("return shioriBackdrop.show(state)", arguments: ["state": value], in: nil, in: .page) { [log] result in
                if case .failure(let error) = result { log.error("background: \(error.localizedDescription, privacy: .public)") }
            }
        }

        /// Off: the scene and the rain stop, and the page goes.
        func stop() {
            webView.navigationDelegate = nil
            webView.callAsyncJavaScript("shioriBackdrop.stop()", arguments: [:], in: nil, in: .page) { _ in }
            webView.stopLoading()
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            loaded = true
            push()
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            // Draw again from the start, as it was.
            loaded = false
            webView.load(URLRequest(url: BackdropFiles.page))
        }

        func webView(
            _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
            decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
        ) {
            // The backdrop's own page, and nothing else.
            decisionHandler(action.request.url?.scheme == BackdropFiles.scheme ? .allow : .cancel)
        }
    }
}

/// A web view no tap, click or pointer reaches: everything goes to the
/// content in front of it.
final class BackdropWKWebView: WKWebView {
    #if os(macOS)
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override var acceptsFirstResponder: Bool { false }
    #else
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? { nil }
    override var canBecomeFirstResponder: Bool { false }
    #endif
}

#if os(iOS)
extension BackdropWebView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView { context.coordinator.webView }
    func updateUIView(_ webView: WKWebView, context: Context) { context.coordinator.show(state) }
    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) { coordinator.stop() }
}
#else
extension BackdropWebView: NSViewRepresentable {
    func makeNSView(context: Context) -> WKWebView { context.coordinator.webView }
    func updateNSView(_ webView: WKWebView, context: Context) { context.coordinator.show(state) }
    static func dismantleNSView(_ webView: WKWebView, coordinator: Coordinator) { coordinator.stop() }
}
#endif

/// Marks the backdrop's place in the window, so `ClearsContainers` stops
/// below it (it clears only what lies between the content and the scene).
private struct BackdropMarker {}

#if os(iOS)
extension BackdropMarker: UIViewRepresentable {
    final class Marker: UIView {
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window != nil { ClearsContainers.Clearer.backdrop = self }
        }
    }
    func makeUIView(context: Context) -> Marker {
        let view = Marker()
        view.isUserInteractionEnabled = false
        return view
    }
    func updateUIView(_ view: Marker, context: Context) {}
}
#else
extension BackdropMarker: View {
    var body: some View { Color.clear }
}
#endif
