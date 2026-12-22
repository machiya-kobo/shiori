import Foundation
import Testing
@testable import NogonKit

/// Related by Meaning, on scripts/meaning-cases.json: the cases search-core
/// is tested on too.
@Suite(.serialized)
struct MeaningMatchesTests {
    static let host = "meaning.example"
    let client: NogonClient

    init() {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        client = NogonClient(serverURL: "https://\(Self.host)", session: URLSession(configuration: config))!
        StubProtocol.reset(Self.host)
    }

    static func cases(_ key: String) throws -> [[String: Any]] {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("scripts/meaning-cases.json")
        let object = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        return try #require(object[key] as? [[String: Any]])
    }

    @Test func onlyPagesOfYoursBestFirstTheirTextNeverMarkup() async throws {
        for c in try Self.cases("pages") {
            let name = try #require(c["name"] as? String)
            let reply = try JSONSerialization.data(withJSONObject: try #require(c["reply"]))
            StubProtocol.handle(Self.host) { _ in (200, reply) }
            let found = try await client.meaningMatches("old macs")
            #expect(found.map(\.url) == c["urls"] as? [String], "\(name)")
            #expect(found.map(\.snippetHTML) == c["texts"] as? [String], "\(name)")
        }
    }

    @Test func eachOnceNeverOneAlreadyShownTenAtMost() throws {
        for c in try Self.cases("shown") {
            let name = try #require(c["name"] as? String)
            let found = try #require(c["found"] as? [String]).map {
                StoredPage(url: $0, title: "", domain: "", label: "", added: .distantPast, updated: .distantPast, faviconKey: "", snippetHTML: "")
            }
            let shown = MeaningMatches.shown(found, besides: try #require(c["besides"] as? [String]))
            #expect(shown.map(\.url) == c["shown"] as? [String], "\(name)")
        }
    }

    @Test func asksWithThePlainWordsAloneAndNotAtAllForSyntax() async throws {
        StubProtocol.handle(Self.host) { _ in (200, Data(#"{"total":0}"#.utf8)) }
        _ = try await client.meaningMatches("old macs")
        for syntax in ["label:retro macs", "@retro macs", "*", "macs -apple", ""] { #expect(try await client.meaningMatches(syntax).isEmpty) }
        let requests = StubProtocol.requests(Self.host)
        #expect(requests.count == 1)
        let url = try #require(requests.first?.url)
        let sent = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "query" }?.value)
        let query = try #require(try JSONSerialization.jsonObject(with: Data(sent.utf8)) as? [String: Any])
        #expect(query["text"] as? String == "old macs")
        #expect(query["semantic_enabled"] as? Bool == true)
        #expect(query["limit"] as? Int == 1)
        #expect(query.count == 3)
    }

    /// The keyword searches never ask for it: Hister would add the matches
    /// to their total and list them apart, unseen.
    @Test func theKeywordSearchesNeverAskForIt() async throws {
        StubProtocol.handle(Self.host) { _ in (200, Data(#"{"total":0,"documents":[]}"#.utf8)) }
        _ = try await client.rankedSearch("old macs")
        _ = try await client.search("old macs")
        #expect(StubProtocol.requests(Self.host).count == 3)
        #expect(StubProtocol.requests(Self.host).allSatisfy { $0.url?.absoluteString.contains("semantic") == false })
    }
}
