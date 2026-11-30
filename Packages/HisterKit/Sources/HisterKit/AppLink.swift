import Foundation

/// An address of the hosted web app as the view the apps open: universal
/// links (docs/app-links.md). The web app routes on the fragment
/// (`https://<host>/#/<view>?<params>`, `route()` in web/app/app.js), and
/// this reads it the same way: the view, then its parameters as
/// `URLSearchParams` does ("+" a space, `%XX` decoded, the first of a name).
/// A view the web app doesn't have is its Library, as there.
///
/// Pure: which link opens what is the app's (`AppState.openAppLink`). The
/// cases are scripts/app-link-cases.json, which shiori-web's test also holds
/// against the apple-app-site-association it serves.
public enum AppLink: Hashable, Sendable {
    /// The Library, with a pill (`s`): nil for the default, All.
    case library(scope: String?)
    /// The labels and collections.
    case labels
    /// A label's or collection's list (`q`, `t` its title).
    case list(query: String, title: String)
    /// A search (`q`) in a pill (`s`); `web` when it was run on purpose
    /// (`w=1`), the only kind that asks the web.
    case search(query: String, scope: String?, web: Bool)
    /// One page's preview (`url`), http(s) only.
    case page(url: String)
    case settings

    /// The pills' keys, as the web app's `s` has them (`hister` is Pages).
    public static let scopes: Set<String> = [
        "all", "hister", "notes", "web", "images", "videos", "news", "smallweb", "files", "code", "media", "opened",
    ]

    /// The hosts a build answers for (`SHIORI_APPLINKS_HOSTS`: comma- or
    /// space-separated, a port only when it isn't https's), lowercased.
    public static func hosts(_ setting: String?) -> [String] {
        (setting ?? "")
            .split(whereSeparator: { $0 == "," || $0.isWhitespace })
            .map { $0.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".")) }
            .filter { !$0.isEmpty }
    }

    /// The view an address opens, or nil when it isn't one of the web app's:
    /// https only, a host in `hosts`, the page itself (`/`).
    public init?(url: URL, hosts: [String]) {
        guard url.scheme?.lowercased() == "https", var host = url.host(percentEncoded: false)?.lowercased() else { return nil }
        if host.hasSuffix(".") { host.removeLast() }
        if let port = url.port, port != 443 { host += ":\(port)" }
        guard hosts.contains(host) else { return nil }
        let path = url.path(percentEncoded: true)
        guard path.isEmpty || path == "/" else { return nil }
        // `location.hash.replace(/^#\/?/, '')`, then the view and its parameters.
        var fragment = Substring(url.fragment(percentEncoded: true) ?? "")
        if fragment.hasPrefix("/") { fragment = fragment.dropFirst() }
        let view: Substring, query: Substring
        if let mark = fragment.firstIndex(of: "?") {
            view = fragment[..<mark]
            query = fragment[fragment.index(after: mark)...]
        } else {
            (view, query) = (fragment, "")
        }
        let params = Self.params(query)
        func get(_ name: String) -> String? {
            params.first { $0.0 == name }.map(\.1).flatMap { $0.isEmpty ? nil : $0 }
        }
        // `scopeOf` in the web app: `s`, else the older `f` (`pages` was Pages).
        let scope = (get("s") ?? get("f").map { $0 == "pages" ? "hister" : $0 }).flatMap { Self.scopes.contains($0) ? $0 : nil }
        switch view {
        case "labels":
            self = .labels
        case "list":
            let q = get("q") ?? "*"
            self = .list(query: q, title: get("t") ?? q)
        case "search":
            let q = (get("q") ?? "").trimmingCharacters(in: .whitespaces)
            // No words: the Library, as the web app goes there.
            self = q.isEmpty ? .library(scope: scope) : .search(query: q, scope: scope, web: get("w") == "1")
        case "page":
            guard let page = SafeHref.url(get("url")) else {
                self = .library(scope: nil)
                return
            }
            self = .page(url: page.absoluteString)
        case "settings":
            self = .settings
        default:
            // "library", none, or a view the web app doesn't have: its Library.
            self = .library(scope: scope)
        }
    }

    /// A query string as `URLSearchParams` reads it, in order.
    static func params(_ query: Substring) -> [(String, String)] {
        query.split(separator: "&", omittingEmptySubsequences: true).map { pair in
            let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            func decode(_ s: Substring) -> String {
                let spaced = s.replacingOccurrences(of: "+", with: " ")
                return spaced.removingPercentEncoding ?? spaced
            }
            return (decode(parts[0]), parts.count > 1 ? decode(parts[1]) : "")
        }
    }
}
