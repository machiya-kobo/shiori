import Foundation
import Testing

@testable import NogonKit

@Suite(.serialized)
struct SearxTests {
    static let host = "searx.example"
    let client: SearxClient

    init() {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        client = SearxClient(serverURL: "https://\(Self.host)", session: URLSession(configuration: config))!
        StubProtocol.reset(Self.host)
    }

    @Test func resultsKeepOnlyProxiedThumbnailsAndDropDuplicates() async throws {
        StubProtocol.handle(Self.host) { _ in
            (200, Data(#"""
            {"results":[
              {"url":"https://a.example/","title":"A","content":"x","engines":["bing","brave"],
               "thumbnail":"https://searx.example/image_proxy?url=u&h=1","publishedDate":"2026-06-25T03:32:37"},
              {"url":"https://a.example/","title":"A again"},
              {"url":"https://b.example/","title":"B","engine":"google","thumbnail":"https://gstatic.example/t.jpg"},
              {"url":"ftp://c.example/","title":"C"}
            ],"suggestions":["s1"],"corrections":[]}
            """#.utf8))
        }
        let page = try await client.search("q", page: 2)
        let request = try #require(StubProtocol.requests(Self.host).first)
        let items = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!.queryItems!
        #expect(items.first { $0.name == "pageno" }?.value == "2")
        #expect(items.first { $0.name == "format" }?.value == "json")
        #expect(page.results.map(\.url) == ["https://a.example/", "https://b.example/"])
        #expect(page.results[0].thumbnail?.host() == "searx.example")
        #expect(page.results[0].engines == ["bing", "brave"])
        #expect(page.results[0].published != nil)
        #expect(page.results[1].thumbnail == nil)
        #expect(page.results[1].engines == ["google"])
        #expect(page.suggestions == ["s1"])
    }

    @Test func aResultsScoreIsReadLoosely() async throws {
        StubProtocol.handle(Self.host) { _ in
            (200, Data(#"{"results":[{"url":"https://a.example/","title":"A","score":1.5},{"url":"https://b.example/","title":"B","score":"0.25"},{"url":"https://c.example/","title":"C"}]}"#.utf8))
        }
        let page = try await client.search("q")
        #expect(page.results.map(\.score) == [1.5, 0.25, 0])
    }

    @Test func oneResultThatDoesntReadIsSkippedAndTheHealthStillReads() async throws {
        StubProtocol.handle(Self.host) { _ in
            (200, Data(#"""
            {"results":[{"url":"https://a.example/","title":"A"},{"url":"https://b.example/","title":["odd"]}],
             "suggestions":null,"unresponsive_engines":[["alpha","timeout"]]}
            """#.utf8))
        }
        let page = try await client.search("q")
        #expect(page.results.map(\.url) == ["https://a.example/"])
        #expect(page.suggestions.isEmpty)
        #expect(page.unanswered == ["alpha"])
    }

    @Test func unreachableIsUnreachable() async {
        StubProtocol.handle(Self.host) { _ in throw URLError(.cannotFindHost) }
        await #expect(throws: NogonError.unreachable) { try await client.search("q") }
    }

    @Test func imageProxyLinksForAnotherAddressComeHere() {
        let searx = SearxClient(serverURL: "https://searxng.example/")!
        let moved = searx.proxied("https://search.example/image_proxy?url=https%3A%2F%2Fi.example%2Fa.png&h=abc")
        #expect(moved?.absoluteString == "https://searxng.example/image_proxy?url=https%3A%2F%2Fi.example%2Fa.png&h=abc")
        // SearXNG's proxy is /image since its 2026-10 release: kept as named.
        let renamed = searx.proxied("https://search.example/image?url=https%3A%2F%2Fi.example%2Fa.png&h=abc")
        #expect(renamed?.absoluteString == "https://searxng.example/image?url=https%3A%2F%2Fi.example%2Fa.png&h=abc")
        // Anything but the image proxy, elsewhere: dropped.
        #expect(searx.proxied("https://tracker.example/pixel.gif") == nil)
        #expect(searx.proxied("https://search.example/search?q=x") == nil)
        #expect(searx.proxied("https://search.example/images?url=x") == nil)
    }

    // The same cases as search-core.test.mjs's isImageProxy.
    @Test func imageProxyPaths() {
        for yes in ["/image", "/image_proxy", "/searx/image", "/searx/image_proxy"] {
            #expect(SearxClient.isImageProxy(URL(string: "https://s.example\(yes)")!), "\(yes)")
        }
        for no in ["/images", "/image/x", "/search", "/my_image", "/"] {
            #expect(!SearxClient.isImageProxy(URL(string: "https://s.example\(no)")!), "\(no)")
        }
    }
}

struct WebQueryTests {
    @Test func histerSyntaxStaysOutOfTheWebSearch() {
        #expect(SearxClient.webQuery("label:foo") == "")
        #expect(SearxClient.webQuery("label:foo rust book") == "rust book")
        #expect(SearxClient.webQuery("rust -domain:reddit.com") == "rust")
        #expect(SearxClient.webQuery("Metadata.client:shiori x") == "x")
        #expect(SearxClient.webQuery("raspberry pi") == "raspberry pi")
        #expect(SearxClient.webQuery("@alpha amiga") == "amiga")
    }
}
