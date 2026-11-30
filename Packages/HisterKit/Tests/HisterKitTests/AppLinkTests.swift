import Foundation
import Testing

@testable import HisterKit

/// Universal links: a web app address as the view the apps open, on
/// scripts/app-link-cases.json (shiori-web's test holds the same cases
/// against the apple-app-site-association it serves).
struct AppLinkTests {
    static func cases() throws -> [String: Any] {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("scripts/app-link-cases.json")
        return try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
    }

    /// A case's `want` as the link it names.
    static func link(_ want: [String: Any]) throws -> AppLink {
        let scope = want["scope"] as? String
        switch try #require(want["view"] as? String) {
        case "library": return .library(scope: scope)
        case "labels": return .labels
        case "list": return .list(query: try #require(want["q"] as? String), title: try #require(want["title"] as? String))
        case "search": return .search(query: try #require(want["q"] as? String), scope: scope, web: want["web"] as? Bool ?? false)
        case "page": return .page(url: try #require(want["url"] as? String))
        case "settings": return .settings
        case let other: throw CocoaError(.coderInvalidValue, userInfo: [NSDebugDescriptionErrorKey: other])
        }
    }

    @Test func eachAddressOpensTheSameViewAsTheWebApp() throws {
        let all = try Self.cases()
        let hosts = AppLink.hosts(all["hosts"] as? String)
        let cases = try #require(all["cases"] as? [[String: Any]])
        #expect(cases.count > 20)
        for c in cases {
            let address = try #require(c["url"] as? String)
            let url = try #require(URL(string: address), "\(address)")
            let got = AppLink(url: url, hosts: hosts)
            if let want = c["want"] as? [String: Any] {
                #expect(got == (try Self.link(want)), "\(address)")
            } else {
                #expect(got == nil, "\(address)")
            }
        }
    }

    @Test func hostsFromTheBuildSetting() {
        #expect(AppLink.hosts(nil).isEmpty)
        #expect(AppLink.hosts("").isEmpty)
        #expect(AppLink.hosts("$(SHIORI_APPLINKS_HOSTS)") == ["$(shiori_applinks_hosts)"])
        #expect(AppLink.hosts(" A.example.ts.net,b.example.com:8443  c.example.org. ") == ["a.example.ts.net", "b.example.com:8443", "c.example.org"])
    }

    @Test func noHostsNoLinks() throws {
        let url = try #require(URL(string: "https://shiori.example.ts.net/#/labels"))
        #expect(AppLink(url: url, hosts: []) == nil)
        #expect(AppLink(url: url, hosts: AppLink.hosts("")) == nil)
    }

    @Test func everyScopeIsAPillTheWebAppHas() throws {
        let hosts = ["shiori.example.ts.net"]
        for scope in AppLink.scopes {
            let url = try #require(URL(string: "https://shiori.example.ts.net/#/library?s=\(scope)"))
            #expect(AppLink(url: url, hosts: hosts) == .library(scope: scope))
        }
    }
}
