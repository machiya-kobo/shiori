import Foundation

/// Kura, the notes' own search and reader: the apps ask it for notes,
/// never Hister's label:vault.
/// Its replies come back as a `SearchPage` of `label: vault` notes, so the
/// lists, grouping and paging built on Hister's pages take them unchanged;
/// the page key is the offset.
public struct KuraClient: Sendable {
    public let baseURL: URL
    let session: URLSession
    /// The Machiya sign-in, sent where its host rule allows (Kura's own
    /// origin, when it's one of the rooms); nil without the identity file.
    public var signIn: MachiyaSignIn?

    public init?(serverURL: String, session: URLSession = NogonClient.defaultSession, signIn: MachiyaSignIn? = nil) {
        var s = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        if !s.hasSuffix("/") { s += "/" }
        guard let url = URL(string: s), let scheme = url.scheme?.lowercased(),
            scheme == "https" || scheme == "http", url.host() != nil
        else { return nil }
        self.baseURL = url
        self.session = session
        self.signIn = signIn
    }

    /// A page of notes: a search, or the newest changed first for "*"
    /// (Kura's recent list). Hister's own operators and @collections are
    /// dropped (Kura reads words, "phrases", -word, word*, title:, tag:,
    /// folder:), as for the web.
    /// `vaults`: one name, a comma list or "all" (Kura's `vault`); nil is
    /// the default vault only. Only Shiori's Notes lists send it.
    public func search(
        _ text: String, sort: SearchSort = .relevance, pageKey: String? = nil, limit: Int = 30, vaults: String? = nil
    ) async throws(NogonError) -> SearchPage {
        let offset = Int(pageKey ?? "") ?? 0
        let url = Self.url(base: baseURL, text: text, sort: sort, limit: limit, offset: offset, vaults: vaults)
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.roomData(for: URLRequest(url: url), signIn: signIn)
        } catch let error as URLError where error.code == .cancelled {
            throw .cancelled
        } catch is CancellationError {
            throw .cancelled
        } catch {
            throw NogonError(transport: error)
        }
        guard let http = response as? HTTPURLResponse else { throw .badResponse }
        guard (200..<300).contains(http.statusCode) else { throw .server(status: http.statusCode, message: "") }
        guard let page = Self.page(from: data, offset: offset) else { throw .badResponse }
        return page
    }

    /// Kura's vaults (`/api/vaults`): the default one and the
    /// work vaults, with their titles and Obsidian vault names. Four
    /// seconds at most: a write waits on it (`Notes.isPrivateNoteNow`).
    /// Never from the cache: a vault made private counts at once.
    public func vaults() async throws(NogonError) -> [KuraVault] {
        struct Reply: Decodable { let vaults: [KuraVault] }
        let data: Data
        let response: URLResponse
        let request = URLRequest(url: baseURL.appending(path: "api/vaults"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4)
        do {
            (data, response) = try await session.roomData(for: request, signIn: signIn)
        } catch {
            throw NogonError(transport: error)
        }
        guard (response as? HTTPURLResponse)?.statusCode == 200,
            let reply = DecodeLog.decode(Reply.self, from: data, what: "Kura's vaults")
        else { throw .badResponse }
        return reply.vaults
    }

    /// A note's sanitized HTML from Kura (`/api/note`), for previewing a
    /// work note, which Hister never has. Not cached anywhere.
    public func noteHTML(path: String, vault: String) async throws(NogonError) -> String {
        struct Reply: Decodable { let html: String? }
        var components = URLComponents(url: baseURL.appending(path: "api/note"), resolvingAgainstBaseURL: false)!
        // No vault: Kura's default one.
        components.setQueryItems([URLQueryItem(name: "path", value: path)] + (vault.isEmpty ? [] : [URLQueryItem(name: "vault", value: vault)]))
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.roomData(for: URLRequest(url: components.url!), signIn: signIn)
        } catch {
            throw NogonError(transport: error)
        }
        guard let http = response as? HTTPURLResponse else { throw .badResponse }
        guard http.statusCode == 200 else { throw .server(status: http.statusCode, message: "") }
        guard let html = DecodeLog.decode(Reply.self, from: data, what: "Kura's note")?.html else { throw .badResponse }
        return html
    }

    /// Whether Kura wants Machiya's identity-file sign-in (Settings →
    /// Account → Sign in to Machiya, shown only then): asked with no
    /// sign-in, it answers 401 with a plain reason. A Kura in Hister
    /// sign-in mode names the helper's sign-in in its 401 (`signin`) and
    /// takes the Hister sign-in instead; one that answers needs none.
    /// False when it can't be reached.
    public func asksForIdentity() async -> Bool {
        var request = URLRequest(url: baseURL.appending(path: "api/vaults"), timeoutInterval: 6)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        guard let (data, response) = try? await session.roomData(for: request, signIn: nil),
            let http = response as? HTTPURLResponse
        else { return false }
        return Self.asksForIdentity(status: http.statusCode, body: data)
    }

    static func asksForIdentity(status: Int, body: Data) -> Bool {
        guard status == 401 else { return false }
        let reply = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
        return !(reply?["signin"] is String)
    }

    /// Whether Kura has a note at `path` in the default vault (`/api/note`
    /// answers 200): a repo's note, for its Code rows. False on any failure.
    public func hasNote(path: String) async -> Bool {
        var components = URLComponents(url: baseURL.appending(path: "api/note"), resolvingAgainstBaseURL: false)!
        components.setQueryItems([URLQueryItem(name: "path", value: path)])
        guard let (_, response) = try? await session.roomData(for: URLRequest(url: components.url!, timeoutInterval: 6), signIn: signIn)
        else { return false }
        return (response as? HTTPURLResponse)?.statusCode == 200
    }

    /// Kura's RSS of notes (`feed.xml`: the 50 most recently changed, or
    /// the newest 50 matching `q`), the Notes lists' feed.
    /// No prefix here: a feed is a saved search, not typing.
    public static func feedURL(serverURL: String, text: String) -> URL? {
        guard let kura = KuraClient(serverURL: serverURL) else { return nil }
        let words = SearxClient.webQuery(text)
        var components = URLComponents(url: kura.baseURL.appending(path: "feed.xml"), resolvingAgainstBaseURL: false)!
        if !words.isEmpty, words != "*" { components.setQueryItems([URLQueryItem(name: "q", value: words)]) }
        return components.url
    }

    /// The words Kura searches for, the last one a prefix
    /// (`SearchText.prefixLastWord`); "" means its recent list.
    static func query(_ text: String) -> String {
        let words = SearxClient.webQuery(text)
        return words == "*" ? "" : SearchText.prefixLastWord(words)
    }

    static func url(base: URL, text: String, sort: SearchSort, limit: Int, offset: Int, vaults: String? = nil) -> URL {
        let words = query(text)
        var items = [URLQueryItem(name: "limit", value: String(limit)), URLQueryItem(name: "offset", value: String(offset))]
        if let vaults, !vaults.isEmpty { items.append(URLQueryItem(name: "vault", value: vaults)) }
        if !words.isEmpty {
            items.append(URLQueryItem(name: "q", value: words))
            // Newest first is Kura's "changed" (the note's latest commit).
            items.append(URLQueryItem(name: "sort", value: sort == .newest ? "changed" : "relevance"))
        }
        var components = URLComponents(url: base.appending(path: words.isEmpty ? "api/recent" : "api/search"), resolvingAgainstBaseURL: false)!
        components.setQueryItems(items)
        return components.url!
    }

    /// Kura's reply as Hister's page: each note a `label: vault` document,
    /// its snippet (escaped HTML whose only markup is <mark>) as Hister's.
    static func page(from data: Data, offset: Int) -> SearchPage? {
        struct Reply: Decodable {
            struct Note: Decodable {
                let url: String
                let title: String?
                let path: String?
                let snippet: String?
                let summary: String?
                let created: Double?
                let changed: Double?
            }
            let total: Int?
            /// One note that doesn't read is skipped, not the page; none
            /// (missing or null) is an empty page.
            let results: Lenient<Note>?
        }
        guard let reply = DecodeLog.decode(Reply.self, from: data, what: "Kura's notes") else { return nil }
        let read = reply.results?.count ?? 0
        let notes = (reply.results?.elements ?? []).filter { $0.url.hasPrefix("https://") || $0.url.hasPrefix("http://") }
        let documents = notes.map { note in
            // No time is no date (`.distantPast`, left out), not 1970.
            let changed = note.changed ?? note.created
            return StoredPage(
                url: note.url, title: note.title ?? note.path ?? "", domain: URL(string: note.url)?.host() ?? "",
                label: Notes.label, added: histerDate(note.created ?? changed),
                updated: histerDate(changed), faviconKey: "", snippetHTML: note.snippet ?? note.summary ?? "")
        }
        let total = max(reply.total ?? documents.count, documents.count)
        let next = offset + read
        return SearchPage(
            total: total, documents: documents, nextPageKey: next < total && read > 0 ? String(next) : nil,
            suggestion: nil)
    }
}

/// One of Kura's vaults (`/api/vaults`).
public struct KuraVault: Sendable, Equatable, Hashable, Identifiable, Decodable {
    public var id: String { name }
    public var name: String
    public var title: String
    public var isDefault: Bool
    /// A work vault: kept out of Hister, AI, caches, exports and feeds.
    public var isPrivate: Bool
    /// Its name in Obsidian, for obsidian://open.
    public var obsidian: String
    public var notes: Int?

    public init(name: String, title: String, isDefault: Bool, isPrivate: Bool, obsidian: String, notes: Int? = nil) {
        self.name = name
        self.title = title
        self.isDefault = isDefault
        self.isPrivate = isPrivate
        self.obsidian = obsidian
        self.notes = notes
    }

    private enum Keys: String, CodingKey { case name, title, notes, obsidian, isDefault = "default", isPrivate = "private" }
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        name = try c.decode(String.self, forKey: .name)
        title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? name
        isDefault = (try? c.decodeIfPresent(Bool.self, forKey: .isDefault)) ?? false
        isPrivate = (try? c.decodeIfPresent(Bool.self, forKey: .isPrivate)) ?? !isDefault
        obsidian = (try? c.decodeIfPresent(String.self, forKey: .obsidian)) ?? name
        notes = try? c.decodeIfPresent(Int.self, forKey: .notes)
    }
}
