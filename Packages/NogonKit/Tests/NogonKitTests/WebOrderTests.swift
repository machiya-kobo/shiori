import Foundation
import Testing

@testable import NogonKit

/// The web's order for All, on scripts/web-order-cases.json
/// (search-core.test.mjs runs the same cases on `S.siteName`, `S.namesSite`,
/// `S.webOrder` and `S.respellings`).
struct WebOrderTests {
    struct Cases: Decodable {
        struct SiteName: Decodable { let url, name: String }
        struct Names: Decodable { let name: String; let words: [String]; let site: String; let named: Bool }
        struct Result: Decodable { let url: String; let title: String?; let score: Double?; let engines: [String]? }
        struct Order: Decodable { let name: String; let texts: [String]; let results: [Result]; let want: [String]; let engines: [[String]]? }
        struct Respell: Decodable { let name, query: String; let suggestions, want: [String] }
        let siteNames: [SiteName]
        let names: [Names]
        let orders: [Order]
        let respellings: [Respell]
    }

    let cases: Cases

    init() throws {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("scripts/web-order-cases.json")
        cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: file))
    }

    @Test func aSitesNameIsItsDomainsFirstLabel() {
        #expect(!cases.siteNames.isEmpty)
        for c in cases.siteNames { #expect(WebOrder.siteName(c.url) == c.name, "\(c.url)") }
    }

    @Test func aSearchNamesASiteByAWordBeforeTheLast() {
        for c in cases.names { #expect(WebOrder.namesSite(c.words, c.site) == c.named, "\(c.name)") }
    }

    @Test func byScoreTheSamePageOnceTheNamedSiteFirst() {
        for c in cases.orders {
            let results = c.results.map {
                WebResult(url: $0.url, title: $0.title ?? "", content: "", engines: $0.engines ?? [], thumbnail: nil, published: nil, score: $0.score ?? 0)
            }
            let ordered = WebOrder.ordered(results, texts: c.texts)
            #expect(ordered.map(\.url) == c.want, "\(c.name)")
            if let engines = c.engines { #expect(ordered.map(\.engines) == engines, "\(c.name)") }
        }
    }

    @Test func didYouMeansRespellingFirstThenTheCorrectedWords() {
        for c in cases.respellings { #expect(Respelling.candidates(c.query, suggestions: c.suggestions) == c.want, "\(c.name)") }
    }
}
