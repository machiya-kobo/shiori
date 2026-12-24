import Foundation
import Testing

@testable import NogonKit

@Suite(.serialized)
struct SavingTests {
    static let host = "saving.example"
    let client: NogonClient
    let dir: URL

    init() throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        client = NogonClient(serverURL: "https://\(Self.host)", session: URLSession(configuration: config))!
        StubProtocol.reset(Self.host)
        dir = FileManager.default.temporaryDirectory.appending(path: "outbox-\(UUID().uuidString)")
    }

    func page(_ url: String, added: Int? = nil) -> NewPage {
        NewPage(url: url, title: "T", html: "<p>x</p>", label: "books", added: added, via: "share", clientVersion: "1.2")
    }

    @Test func addPostsTheDocumentWithProvenanceAndNoSkipRules() async throws {
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        try await client.add(page("https://a.example/"))
        let request = try #require(StubProtocol.requests(Self.host).first)
        #expect(request.url?.path() == "/api/add")
        let body = try jsonBody(request)
        #expect(body["url"] as? String == "https://a.example/")
        #expect(body["label"] as? String == "books")
        let metadata = try #require(body["metadata"] as? [String: Any])
        #expect(metadata["client"] as? String == "shiori")
        #expect(metadata["source"] as? String == "shiori")
        #expect(metadata["client_version"] as? String == "1.2")
        #expect(metadata["via"] as? String == "share")
        #expect(metadata["ignore_skip_rules"] as? Bool == true)
    }

    @Test func refusalsThatRetryingCantChangeAreRejections() async {
        StubProtocol.handle(Self.host) { _ in (406, Data()) }
        await #expect(throws: NogonError.rejected(Rejection(status: 406, message: ""))) {
            try await client.add(page("https://a.example/"))
        }
    }

    @Test func anEmptyLabelIsLeftOut() throws {
        let p = NewPage(url: "u", title: "t", label: "", via: "share")
        let body = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(p)) as? [String: Any])
        #expect(body["label"] == nil)
    }

    @Test func theOutboxStampsTheVisitTimeAndKeepsOnePerURL() throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://a.example/"), now: Date(timeIntervalSince1970: 100))
        try outbox.enqueue(page("https://b.example/"), now: Date(timeIntervalSince1970: 200))
        try outbox.enqueue(page("https://a.example/"), now: Date(timeIntervalSince1970: 300))
        #expect(outbox.pages.map(\.url) == ["https://b.example/", "https://a.example/"])
        #expect(outbox.pages.last?.added == 100)
        // Oldest by the time it was saved, not by when it was queued.
        #expect(outbox.status() == Outbox.Status(count: 2, oldest: Date(timeIntervalSince1970: 100)))
    }

    @Test func drainingSendsInOrderAndDropsRejections() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://ok.example/"), now: Date(timeIntervalSince1970: 1))
        try outbox.enqueue(page("https://skip.example/"), now: Date(timeIntervalSince1970: 2))
        StubProtocol.handle(Self.host) { request in
            let body = try jsonBody(request)
            return ((body["url"] as? String) == "https://skip.example/" ? 406 : 201, Data())
        }
        // The pages are stamped at seconds 1 and 2: drain on their clock.
        let result = await outbox.drain(using: client, now: Date(timeIntervalSince1970: 3))
        #expect(result == .sent(1))
        #expect(outbox.status().count == 0)
        let first = try jsonBody(try #require(StubProtocol.requests(Self.host).first))
        #expect(first["added"] as? Int == 1)
        // The refused page is listed, with why.
        #expect(outbox.notSaved() == [Outbox.NotSaved(
            url: "https://skip.example/", title: "T", reason: "Nogon skips this site.", date: Date(timeIntervalSince1970: 3))])
    }

    @Test func drainingStopsWhenUnreachableAndKeepsEverything() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://a.example/"))
        try outbox.enqueue(page("https://b.example/"))
        StubProtocol.handle(Self.host) { _ in throw URLError(.cannotFindHost) }
        #expect(await outbox.drain(using: client) == .stopped(sent: 0))
        #expect(outbox.status().count == 2)
    }

    /// Down, or busy, for as long as it takes: no page is given up on.
    @Test(arguments: [404, 429, 500, 502, 503]) func aServerThatsDownCostsNoTry(status: Int) async throws {
        let outbox = Outbox(directory: dir)
        for host in ["a", "b", "c"] { try outbox.enqueue(page("https://\(host).example/")) }
        StubProtocol.handle(Self.host) { _ in (status, Data()) }
        for _ in 0..<(Outbox.maxAttempts * 3) {
            #expect(await outbox.drain(using: client) == .stopped(sent: 0))
        }
        #expect(outbox.status().count == 3)
        #expect(outbox.notSaved().isEmpty)
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        #expect(await outbox.drain(using: client) == .sent(3))
    }

    @Test func aPageOnlyItselfToBlameGetsFiveTriesAndHoldsUpNoOther() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://bad.example/"))
        StubProtocol.handle(Self.host) { request in
            ((try jsonBody(request)["url"] as? String) == "https://bad.example/" ? 500 : 201, Data())
        }
        for i in 1...Outbox.maxAttempts {
            #expect(outbox.pages.map(\.url) == ["https://bad.example/"])
            try outbox.enqueue(page("https://good.example/\(i)"))
            #expect(await outbox.drain(using: client, now: .now.addingTimeInterval(Double(i) * 3700)) == .sent(1))
        }
        #expect(outbox.pages.isEmpty)
        #expect(outbox.notSaved().map(\.reason) == ["Nogon answered 500 5 times."])
    }

    @Test func twoFailingPagesSideBySideNeverHoldUpTheOthers() async throws {
        let outbox = Outbox(directory: dir)
        for host in ["bad1", "bad2", "g1", "g2", "g3"] { try outbox.enqueue(page("https://\(host).example/")) }
        StubProtocol.handle(Self.host) { request in
            ((try jsonBody(request)["url"] as? String)?.contains("bad") == true ? 500 : 201, Data())
        }
        #expect(await outbox.drain(using: client) == .stopped(sent: 0))
        #expect(await outbox.drain(using: client) == .stopped(sent: 3))
        #expect(outbox.pages.map(\.url) == ["https://bad1.example/", "https://bad2.example/"])
        // A few minutes of other pages cost one try, not all of them.
        for i in 0..<20 {
            try outbox.enqueue(page("https://live.example/\(i)"))
            await outbox.drain(using: client)
        }
        #expect(outbox.pages.count == 2)
        // And each goes out no more than twice meanwhile: before Hister took
        // another page, and when that cost it the try.
        func sent(_ host: String) throws -> Int {
            try StubProtocol.requests(Self.host).filter { try jsonBody($0)["url"] as? String == "https://\(host).example/" }.count
        }
        #expect(try sent("bad1") <= 2 && sent("bad2") <= 2)
        // Unless the user asks (Send Now).
        let before = try sent("bad1")
        await outbox.drain(using: client, asked: true)
        #expect(try sent("bad1") == before + 1)
        #expect(outbox.pages.count == 2)
        // Five tries each, an hour apart, while Hister takes others, and they're listed.
        for hour in 1...Outbox.maxAttempts {
            try outbox.enqueue(page("https://more.example/\(hour)"))
            await outbox.drain(using: client, now: .now.addingTimeInterval(Double(hour) * 3700))
        }
        #expect(outbox.pages.isEmpty)
        #expect(outbox.notSaved().count == 2)
    }

    @Test func aRowOfFailingPagesLetsTheGoodOnesBehindThemThrough() async throws {
        let outbox = Outbox(directory: dir)
        for host in ["bad1", "bad2", "bad3", "bad4", "bad5", "g1", "g2", "g3"] { try outbox.enqueue(page("https://\(host).example/")) }
        StubProtocol.handle(Self.host) { request in
            ((try jsonBody(request)["url"] as? String)?.contains("bad") == true ? 500 : 201, Data())
        }
        for minute in 0..<3 { await outbox.drain(using: client, now: .now.addingTimeInterval(Double(minute) * 60)) }
        #expect(Set(outbox.pages.map(\.url)) == Set((1...5).map { "https://bad\($0).example/" }))
    }

    /// The last page failed after others went: that page's fault, so the app
    /// doesn't say Hister is out of reach; the page still waits.
    @Test func aFailureAfterOthersWentIsThePagesOwn() async throws {
        let outbox = Outbox(directory: dir)
        for host in ["g1", "bad1"] { try outbox.enqueue(page("https://\(host).example/")) }
        StubProtocol.handle(Self.host) { request in
            ((try jsonBody(request)["url"] as? String)?.contains("bad") == true ? 500 : 201, Data())
        }
        #expect(await outbox.drain(using: client) == .sent(1))
        #expect(outbox.pages.map(\.url) == ["https://bad1.example/"])
    }

    @Test func aLinkSharedOfflineWaitsHoweverManyDrainsFindNoNetwork() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(NewPage(url: "https://later.example/", title: "later.example", via: "share"))
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        for _ in 0..<(Outbox.maxAttempts * 3) {
            await outbox.drain(using: client, fetch: { _ in throw URLError(.notConnectedToInternet) })
        }
        #expect(outbox.status().count == 1)
        #expect(outbox.notSaved().isEmpty)
        let result = await outbox.drain(using: client, fetch: { _ in
            PageFetcher.Fetched(url: "https://later.example/", title: "Later", html: "<p>later</p>")
        })
        #expect(result == .sent(1))
    }

    @Test func aBusySiteIsCountedOnceAnHour() async throws {
        let outbox = Outbox(directory: dir)
        let start = Date(timeIntervalSince1970: 1_000_000)
        try outbox.enqueue(NewPage(url: "https://busy.example/", title: "", via: "share"), now: start)
        let busy: @Sendable (URL) async throws -> PageFetcher.Fetched = { _ in throw PageFetcher.SiteError(status: 503) }
        // Many drains in a few minutes are one try.
        for minute in 0..<20 { await outbox.drain(using: client, now: start + Double(minute) * 60, fetch: busy) }
        #expect(outbox.status().count == 1)
        for hour in 1..<Outbox.maxAttempts {
            #expect(outbox.status().count == 1)
            await outbox.drain(using: client, now: start + Double(hour) * 3700, fetch: busy)
        }
        #expect(outbox.notSaved().map(\.reason) == ["Couldn't download it in 5 tries."])
    }

    @Test func aPageSharedAgainAsALinkKeepsItsContentAndLabel() throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://a.example/"), now: Date(timeIntervalSince1970: 100))
        try outbox.enqueue(NewPage(url: "https://a.example/", title: "a.example", via: "share"), now: Date(timeIntervalSince1970: 200))
        let kept = try #require(outbox.pages.first)
        #expect(outbox.pages.count == 1)
        #expect(kept.html == "<p>x</p>")
        #expect(kept.title == "T")
        #expect(kept.label == "books")
        #expect(kept.added == 100)
        // A newer copy of the page, with a label of its own, replaces both.
        try outbox.enqueue(NewPage(url: "https://a.example/", title: "New", html: "<p>new</p>", label: "films", via: "share"),
                           now: Date(timeIntervalSince1970: 300))
        #expect(outbox.pages.map(\.html) == ["<p>new</p>"])
        #expect(outbox.pages.map(\.title) == ["New"])
        #expect(outbox.pages.map(\.label) == ["films"])
    }

    @Test func aDownloadedLinkIsntDownloadedAgainWhenNogonIsOutOfReach() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(NewPage(url: "https://later.example/", title: "", via: "share"))
        StubProtocol.handle(Self.host) { _ in throw URLError(.cannotFindHost) }
        #expect(await outbox.drain(using: client, fetch: { _ in
            PageFetcher.Fetched(url: "https://later.example/", title: "Later", html: "<p>later</p>")
        }) == .stopped(sent: 0))
        #expect(outbox.pages.map(\.html) == ["<p>later</p>"])
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        #expect(await outbox.drain(using: client, fetch: { _ in throw URLError(.notConnectedToInternet) }) == .sent(1))
    }

    /// A file as 1.37.1 wrote it, on its last try.
    @Test func aPageQueuedByTheVersionBeforeStillWaitsAndGoes() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://a.example/", added: Int(Date.now.timeIntervalSince1970)))
        let file = try #require(try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil).first)
        var old = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        old["attempts"] = 4
        old["triedAt"] = nil
        try JSONSerialization.data(withJSONObject: old).write(to: file)
        StubProtocol.handle(Self.host) { _ in (502, Data()) }
        #expect(await outbox.drain(using: client) == .stopped(sent: 0))
        #expect(outbox.status().count == 1)
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        #expect(await outbox.drain(using: client) == .sent(1))
    }

    @Test func pagesOlderThanTwoWeeksAreDroppedUnsent() async throws {
        let outbox = Outbox(directory: dir)
        let now = Date(timeIntervalSince1970: 2_000_000)
        try outbox.enqueue(page("https://new.example/"), now: now)
        try outbox.enqueue(page("https://old.example/", added: Int(now.timeIntervalSince1970 - Outbox.maxAge - 1)), now: now)
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        #expect(await outbox.drain(using: client, now: now) == .sent(1))
        #expect(outbox.status().count == 0)
        let sent = try jsonBody(try #require(StubProtocol.requests(Self.host).first))
        #expect(sent["url"] as? String == "https://new.example/")
        #expect(outbox.notSaved().map(\.url) == ["https://old.example/"])
        #expect(outbox.notSaved().first?.reason == "Waited more than 14 days.")
    }

    @Test func queueingAPageDropsOnesTooOldToSend() throws {
        let outbox = Outbox(directory: dir)
        let now = Date(timeIntervalSince1970: 2_000_000)
        try outbox.enqueue(page("https://old.example/", added: Int(now.timeIntervalSince1970 - Outbox.maxAge - 1)), now: now)
        try outbox.enqueue(page("https://new.example/"), now: now)
        #expect(outbox.pages.map(\.url) == ["https://new.example/"])
        #expect(outbox.notSaved().map(\.url) == ["https://old.example/"])
    }

    @Test func anUnreadableEntryIsDroppedAndTheRestSent() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://a.example/"))
        try Data("not json".utf8).write(to: dir.appending(path: "0000000000.000000-broken.json"))
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        #expect(await outbox.drain(using: client) == .sent(1))
        #expect(outbox.status().count == 0)
    }

    @Test func theOutboxIsKeptOutOfBackups() throws {
        try Outbox(directory: dir).enqueue(page("https://a.example/"))
        #expect(try dir.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
    }

    @Test func titlesAndCapsForFetchedPages() {
        #expect(PageFetcher.title(in: "<html><head><TITLE> A &amp; B </TITLE></head>") == "A & B")
        #expect(PageFetcher.title(in: "<p>none</p>") == "")
        let big = "<p>" + String(repeating: "a", count: PageFetcher.maxHTMLCharacters) + "</p>"
        let cut = PageFetcher.capped(big)
        #expect(cut == "<p>")
        #expect(PageFetcher.capped("<p>été</p>") == "<p>été</p>")
    }

    @Test func aFetchedPageIsCappedAndOnlyHTMLOrText() async throws {
        let host = "fetch.example"
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        let session = URLSession(configuration: config)
        defer { StubProtocol.reset(host) }
        let url = try #require(URL(string: "https://\(host)/page"))
        let big = "<title>Big</title>" + String(repeating: "a", count: PageFetcher.maxBytes + 100_000)
        StubProtocol.headers(host, ["Content-Type": "text/html; charset=utf-8"])
        StubProtocol.handle(host) { _ in (200, Data(big.utf8)) }
        let fetched = try await PageFetcher.fetch(url, session: session)
        #expect(fetched.title == "Big")
        #expect(fetched.url == url.absoluteString)
        #expect(fetched.html.utf8.count <= PageFetcher.maxHTMLCharacters)
        #expect(fetched.html.hasPrefix("<title>Big</title>"))

        StubProtocol.headers(host, ["Content-Type": "text/html"])
        StubProtocol.handle(host) { _ in (200, Data("<title>Small</title><p>x</p>".utf8)) }
        #expect(try await PageFetcher.fetch(url, session: session).html == "<title>Small</title><p>x</p>")

        StubProtocol.headers(host, ["Content-Type": "application/pdf"])
        StubProtocol.handle(host) { _ in (200, Data("%PDF".utf8)) }
        #expect(try await PageFetcher.fetch(url, session: session) == PageFetcher.Fetched(url: url.absoluteString, title: "", html: ""))
    }

    @Test func aSiteErrorIsThrownNotReturnedAsThePage() async throws {
        let host = "fetch-error.example"
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        let session = URLSession(configuration: config)
        defer { StubProtocol.reset(host) }
        let url = try #require(URL(string: "https://\(host)/page"))
        StubProtocol.headers(host, ["Content-Type": "text/html"])
        for status in [404, 403, 429, 503] {
            StubProtocol.handle(host) { _ in (status, Data("<title>\(status) Error</title>".utf8)) }
            await #expect(throws: PageFetcher.SiteError(status: status)) { try await PageFetcher.fetch(url, session: session) }
        }
        #expect(PageFetcher.SiteError(status: 404).isTemporary == false)
        #expect(PageFetcher.SiteError(status: 429).isTemporary)
        #expect(PageFetcher.SiteError(status: 502).isTemporary)
    }

    @Test func onlyWebAddressesAreFetched() async {
        for raw in ["file:///etc/hosts", "ftp://example.com/x", "data:text/html,hi"] {
            await #expect(throws: URLError(.unsupportedURL)) { try await PageFetcher.fetch(URL(string: raw)!) }
        }
    }

    @Test func aFailedLookupThrowsRatherThanReadingAsNotHeld() async throws {
        StubProtocol.handle(Self.host) { _ in (502, Data()) }
        await #expect(throws: NogonError.self) { try await client.heldLabels(for: ["gemini://example.org/"]) }
        // The best-effort form, for marks only, reads it as nothing known.
        #expect(await client.savedLabels(for: ["gemini://example.org/"]).isEmpty)
    }

    @Test func aQueuedLinkThatLeadsToAnotherVaultsNoteIsNeverSent() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(NewPage(url: "https://short.example/x", title: "short.example", via: "share"))
        // Queued whole by an earlier version.
        try outbox.enqueue(NewPage(url: "https://kura.example/v/work/n/Old", title: "Old", html: "<p>old</p>", via: "share"))
        try outbox.enqueue(NewPage(url: "https://a.example/", title: "A", html: "<p>a</p>", via: "share"))
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        let result = await outbox.drain(using: client, fetch: { _ in
            PageFetcher.Fetched(url: "https://kura.example/v/work/n/Plan", title: "Secret plan", html: "<p>secret</p>")
        })
        #expect(result == .sent(1))
        #expect(StubProtocol.requests(Self.host).count == 1)
        #expect(outbox.pages.isEmpty)
        #expect(outbox.notSaved().map(\.reason) == [Outbox.otherVaultsNote, Outbox.otherVaultsNote])
    }

    @Test func aLinkKeptAloneIsDownloadedWhenTheOutboxDrains() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(NewPage(url: "https://later.example/", title: "later.example", via: "share"))
        try outbox.enqueue(NewPage(url: "https://gone.example/", title: "", via: "share"))
        try outbox.enqueue(NewPage(url: "https://busy.example/", title: "", via: "share"))
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        let result = await outbox.drain(using: client, fetch: { url in
            switch url.host() {
            case "later.example": return PageFetcher.Fetched(url: "https://later.example/", title: "Later", html: "<p>later</p>")
            case "gone.example": throw PageFetcher.SiteError(status: 410)
            default: throw PageFetcher.SiteError(status: 503)
            }
        })
        #expect(result == .sent(1))
        let sent = try jsonBody(try #require(StubProtocol.requests(Self.host).first))
        #expect(sent["title"] as? String == "Later")
        #expect((sent["html"] as? String)?.contains("later") == true)
        // The gone page is dropped; the busy one waits for the next drain.
        #expect(outbox.pages.map(\.url) == ["https://busy.example/"])
        #expect(outbox.notSaved().map(\.reason) == ["The site answered 410: not saved."])
    }

    @Test func signedOutKeepsEveryPageAndCountsNoTry() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://a.example/"))
        try outbox.enqueue(page("https://b.example/"))
        StubProtocol.handle(Self.host) { _ in (401, Data()) }
        // Far more drains than tries: a sign-in never runs a page out of them.
        for _ in 0..<(Outbox.maxAttempts * 2) {
            #expect(await outbox.drain(using: client) == .signedOut(sent: 0))
        }
        #expect(outbox.status().count == 2)
        #expect(outbox.notSaved().isEmpty)
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        #expect(await outbox.drain(using: client) == .sent(2))
    }

    @Test func aBusyServerIsAskedOnceADrain() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://a.example/"))
        try outbox.enqueue(page("https://b.example/"))
        StubProtocol.handle(Self.host) { _ in (429, Data()) }
        #expect(await outbox.drain(using: client) == .stopped(sent: 0))
        #expect(StubProtocol.requests(Self.host).count == 1)
        #expect(outbox.status().count == 2)
    }

    @Test func aMisroutedServerIsRetriedNotDropped() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://a.example/"))
        // A proxy that answers 404 or 405 for api/add: the page waits.
        for status in [404, 405, 408] {
            StubProtocol.handle(Self.host) { _ in (status, Data()) }
            #expect(await outbox.drain(using: client) == .stopped(sent: 0))
        }
        #expect(outbox.status().count == 1)
        #expect(outbox.notSaved().isEmpty)
    }

    @Test func aBadRequestIsDroppedAndListed() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(page("https://a.example/"), now: Date(timeIntervalSince1970: 10))
        StubProtocol.handle(Self.host) { _ in (400, Data(#"{"error":"no url"}"#.utf8)) }
        #expect(await outbox.drain(using: client, now: Date(timeIntervalSince1970: 20)) == .sent(0))
        #expect(outbox.notSaved() == [Outbox.NotSaved(
            url: "https://a.example/", title: "T", reason: "Nogon refused it: no url", date: Date(timeIntervalSince1970: 20))])
        outbox.clearNotSaved()
        #expect(outbox.notSaved().isEmpty)
    }

    @Test func theNotSavedListKeepsTheNewest() async throws {
        let outbox = Outbox(directory: dir)
        StubProtocol.handle(Self.host) { _ in (422, Data()) }
        for i in 0..<(Outbox.notSavedLimit + 5) {
            try outbox.enqueue(page("https://\(i).example/"), now: Date(timeIntervalSince1970: TimeInterval(i + 1)))
            await outbox.drain(using: client, now: Date(timeIntervalSince1970: TimeInterval(i + 1)))
        }
        let listed = outbox.notSaved()
        #expect(listed.count == Outbox.notSavedLimit)
        #expect(listed.first?.url == "https://\(Outbox.notSavedLimit + 4).example/")
    }

    @Test func aFullOutboxRefusesANewPageButTakesAReplacement() throws {
        let outbox = Outbox(directory: dir)
        let now = Date.now
        for i in 0..<Outbox.maxCount {
            try outbox.enqueue(page("https://\(i).example/"), now: now.addingTimeInterval(TimeInterval(i) / 1000))
        }
        #expect(throws: Outbox.Full.self) { try outbox.enqueue(page("https://more.example/")) }
        try outbox.enqueue(page("https://0.example/"))
        #expect(outbox.status().count == Outbox.maxCount)
        #expect(outbox.notSaved().isEmpty)
    }

    @Test func aPageTooBigForTheSpaceLeftIsRefused() throws {
        let outbox = Outbox(directory: dir)
        let big = String(repeating: "a", count: Outbox.maxBytes / 2 + 1)
        try outbox.enqueue(NewPage(url: "https://a.example/", title: "A", html: big, via: "share"))
        #expect(throws: Outbox.Full.self) {
            try outbox.enqueue(NewPage(url: "https://b.example/", title: "B", html: big, via: "share"))
        }
        #expect(outbox.status().count == 1)
    }

    @Test func pagesQueuedUnderTheOldNamesStillCount() async throws {
        let outbox = Outbox(directory: dir)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let old = Outbox.Entry(page: page("https://old-name.example/", added: 50), attempts: 0)
        try JSONEncoder().encode(old).write(to: dir.appending(path: "0000000050.000000-\(UUID().uuidString).json"))
        #expect(outbox.status() == Outbox.Status(count: 1, oldest: Date(timeIntervalSince1970: 50)))
        // Queued again: replaced, keeping its first time.
        try outbox.enqueue(page("https://old-name.example/"), now: Date(timeIntervalSince1970: 60))
        #expect(outbox.pages.map(\.added) == [50])
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        #expect(await outbox.drain(using: client, now: Date(timeIntervalSince1970: 70)) == .sent(1))
    }

    @Test func aFolderWithASpaceIsListed() async throws {
        // The Mac's App Group lives in "Group Containers".
        let spaced = dir.appending(path: "Group Containers", directoryHint: .isDirectory)
        let outbox = Outbox(directory: spaced)
        try outbox.enqueue(page("https://a.example/"))
        #expect(outbox.status().count == 1)
        StubProtocol.handle(Self.host) { _ in (201, Data()) }
        #expect(await outbox.drain(using: client) == .sent(1))
        #expect(outbox.status().count == 0)
    }

    @Test func aLinkThatMovedIsFoundUnderItsNewAddress() async throws {
        let outbox = Outbox(directory: dir)
        try outbox.enqueue(NewPage(url: "https://short.example/x", title: "", via: "share"))
        StubProtocol.handle(Self.host) { _ in (503, Data()) }
        await outbox.drain(using: client, fetch: { _ in
            PageFetcher.Fetched(url: "https://long.example/article", title: "Article", html: "<p>a</p>")
        })
        #expect(outbox.pages.map(\.url) == ["https://long.example/article"])
        // Saved again under the address it landed on: one page, not two.
        try outbox.enqueue(page("https://long.example/article"))
        #expect(outbox.status().count == 1)
    }
}
