import HisterKit
import SwiftUI

/// Universal links (docs/app-links.md): an address of the hosted web app
/// (`https://<host>/#/search?q=…`) opens the same view here. HisterKit's
/// `AppLink` reads the address; this decides what each view is in the app.
/// Only the hosts this build was given (`SHIORI_APPLINKS_HOSTS`, Info.plist's
/// `ShioriAppLinkHosts`) count; a build without them has no entitlement, so
/// no such link reaches it.
extension AppLink {
    static let buildHosts = AppLink.hosts(Bundle.main.object(forInfoDictionaryKey: "ShioriAppLinkHosts") as? String)
}

extension AppState {
    /// Takes a link if it's one of the web app's, for the layout on screen to
    /// open (`appLinkRequest`); false for any other address.
    @discardableResult
    func openAppLink(_ url: URL) -> Bool {
        guard let link = AppLink(url: url, hosts: AppLink.buildHosts) else { return false }
        if let last = lastAppLink, last.url == url, Date.now.timeIntervalSince(last.at) < 2 { return true }
        lastAppLink = (url, .now)
        if link == .settings {
            settingsRequests += 1
        } else {
            appLinkRequest = link
        }
        return true
    }

    /// A link's pill, if this device shows it (Settings → Search → Pills,
    /// Show Opened); else All, as the web app falls back.
    func appLinkScope(_ key: String?) -> SearchScope {
        guard let key, let scope = SearchScope(rawValue: key), searchScopes.contains(scope) else { return .all }
        return scope
    }

    /// A page known by its address alone, as an opened result is: a note by
    /// its address, which its preview then reads from Kura (or Hister).
    func appLinkPage(_ url: String) -> StoredPage {
        var page = StoredPage(opened: OpenedResult(url: url, title: ""))
        if isNotePage(url) { page.label = Notes.label }
        return page
    }
}

/// A list link (`#/list?q=…`) as a sidebar row where it is one: a label or a
/// collection; nil for any other query, which is searched instead.
enum AppLinkList {
    static func item(query: String) -> LibraryView.Item? {
        if query.hasPrefix("label:") {
            let label = String(query.dropFirst(6))
            return !label.isEmpty && label.allSatisfy { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" } ? .label(label) : nil
        }
        if query.hasPrefix("@"), query.count > 1, !query.contains(where: \.isWhitespace) { return .alias(query) }
        return nil
    }
}
