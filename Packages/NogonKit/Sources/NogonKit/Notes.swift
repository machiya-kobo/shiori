import Foundation
import os
import Synchronization

/// Vault notes: the Obsidian notes Hister indexes (label:vault), stored
/// from their Niwa pages (/n/<path>) or Konbini cards (/p/<slug>).
public enum Notes {
    /// Hister's label for vault notes.
    public static let label = "vault"

    /// The query restricted to vault notes.
    public static func query(_ text: String) -> String {
        "\(text) label:\(label)".trimmingCharacters(in: .whitespaces)
    }

    /// Shiori reads notes only from Kura, so every Hister query leaves them
    /// out with this term. Hister has no exclude parameter (`exclude_label`
    /// is ignored, `NOT label:vault` is wrong), but a negated field works,
    /// with paging and exact totals.
    /// `metadata.source` too, so a note relabelled in Hister's own UI stays
    /// out (Kura marks every note with it; the totals are the same).
    public static let exclusion = "-label:\(label) -metadata.source:\(label)"
    private static let exclusionTerms = exclusion.split(separator: " ").map(String.init)

    /// `text` with the notes left out (once).
    public static func excluding(_ text: String) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        let words = trimmed.split(whereSeparator: \.isWhitespace).map(String.init)
        if exclusionTerms.allSatisfy(words.contains) { return trimmed }
        return trimmed.isEmpty ? exclusion : "\(trimmed) \(exclusion)"
    }

    /// A query as the user typed it, without the exclusion (the Opened
    /// list says what each page was opened from).
    public static func withoutExclusion(_ text: String) -> String {
        text.split(separator: " ", omittingEmptySubsequences: true).map(String.init)
            .filter { !exclusionTerms.contains($0) && !LocalFiles.exclusions.contains(String($0)) && $0 != CodeDocs.exclusion }.joined(separator: " ")
    }

    /// A Konbini card: its slug and its note's path in the vault.
    public struct Card: Codable, Sendable, Equatable {
        public var slug: String
        public var path: String

        public init(slug: String, path: String) {
            self.slug = slug
            self.path = path
        }
    }

    /// The vault a note belongs to ("work"), from its address: Kura
    /// keeps the default vault's notes at `/n/<slug>` for good and every
    /// other vault's at `/v/<vault>/n/<slug>`. Nil
    /// for the default vault, and for anything that isn't a note.
    /// Which vault, not whether it's private: that's `isPrivateNote`.
    ///
    /// Read as Kura reads it: Kura serves `/v/` however the path reaches it
    /// (its server folds a leading `//`, then it decodes `%XX` once), so
    /// `//v/…` and `/%76/…` are a work note too. Only ASCII escapes are
    /// decoded: a vault's name and the `/v/…/n/` around it are ASCII. The
    /// name is then used as it is, never decoded again (`/v/%2577ork/n/`
    /// is `%77ork`, which `isPrivateNote` holds private). Kura refuses a
    /// public address with a path, so `/v/` starts the path.
    /// search-core's `noteVault` is the twin.
    public static func otherVault(of url: String) -> String? {
        guard let path = kuraPath(of: url) else { return nil }
        let parts = path.split(separator: "/", omittingEmptySubsequences: false)
        // "", "v", vault, …: any page under /v/<name>/, a note (/n/…) and a
        // folder or tag page too, which lists the vault's titles
        // (over-inclusive, so safe); and /v/<name> itself, its home page.
        guard parts.count >= 3, parts[1] == "v", !parts[2].isEmpty else { return nil }
        return String(parts[2])
    }

    /// The path as Kura would serve it: `%XX` escapes of ASCII characters
    /// decoded once, leading slashes folded into one, `.` and `..` segments
    /// resolved (as search-core's `new URL` resolves them; after the
    /// decoding too, which is over-inclusive and so safe). A `\` in an
    /// http(s) address is a `/`, as a browser reads it. Nil when the
    /// address can't be parsed: `isPrivateNote` then holds it private.
    static func kuraPath(of url: String) -> String? {
        let lower = url.lowercased()
        let text = lower.hasPrefix("http://") || lower.hasPrefix("https://") ? url.replacingOccurrences(of: "\\", with: "/") : url
        guard let components = URLComponents(string: text) else { return nil }
        let decoded = decodingASCIIEscapes(components.percentEncodedPath)
        var segments: [Substring] = []
        for segment in decoded.dropFirst(decoded.hasPrefix("/") ? 1 : 0).split(separator: "/", omittingEmptySubsequences: false) {
            if segment == ".." {
                _ = segments.popLast()
            } else if segment != "." {
                segments.append(segment)
            }
        }
        // The slashes in front fold last: `/a/..//v/…` resolves to `//v/…`.
        return "/" + segments.drop(while: \.isEmpty).joined(separator: "/")
    }

    /// A vault name as Kura allows it: `[a-z0-9-]+`.
    static func isVaultName(_ name: String) -> Bool {
        !name.isEmpty && name.unicodeScalars.allSatisfy { (0x61...0x7A).contains($0.value) || (0x30...0x39).contains($0.value) || $0.value == 0x2D }
    }

    /// `%XX` escapes of ASCII characters decoded once; every other one left
    /// as it is.
    static func decodingASCIIEscapes(_ text: String) -> String {
        let scalars = Array(text.unicodeScalars)
        var out = String.UnicodeScalarView()
        var i = 0
        while i < scalars.count {
            if scalars[i] == "%", i + 2 < scalars.count,
               scalars[i + 1].properties.isASCIIHexDigit, scalars[i + 2].properties.isASCIIHexDigit,
               let byte = UInt8(String(Character(scalars[i + 1])) + String(Character(scalars[i + 2])), radix: 16),
               byte < 0x80 {
                out.append(Unicode.Scalar(byte))
                i += 3
            } else {
                out.append(scalars[i])
                i += 1
            }
        }
        return String(out)
    }

    /// A note's chip, naming its vault ("Work vault"), since Notes mix
    /// vaults: the vault from its address, else
    /// Kura's default one. `name` is "" while the default isn't known, and
    /// the text then is just "vault". search-core's `vaultChip` is the twin.
    public static func vaultChip(of url: String, vaults: [KuraVault]) -> (name: String, text: String) {
        let name = otherVault(of: url) ?? vaults.first(where: \.isDefault)?.name ?? ""
        guard !name.isEmpty else { return ("", "vault") }
        let title = vaults.first { $0.name == name }?.title ?? name
        return (name, "\(title) vault")
    }

    /// The vaults Kura marks shared (not the default, `private: false`),
    /// from the last `useVaults`. Empty until then, so every other vault is
    /// private until Kura says otherwise.
    private static let sharedVaults = Mutex<Set<String>>([])

    /// Kura's `/api/vaults` list, as last read; a failure passes `[]` and
    /// shares none. search-core's `useVaults` is the twin.
    public static func useVaults(_ vaults: [KuraVault]) {
        let shared = shared(vaults)
        sharedVaults.withLock { $0 = shared }
    }

    /// A private vault's note: another vault's, unless Kura marks that vault
    /// shared. Kept out of Hister, AI, on-device caches, exports and feeds.
    /// Fails closed: an address that can't be parsed, and a name that isn't
    /// one Kura allows, are private. search-core's `isPrivateNote` is the twin.
    public static func isPrivateNote(_ url: String) -> Bool {
        isPrivateNote(url, shared: sharedVaults.withLock { $0 })
    }

    private static func isPrivateNote(_ url: String, shared: Set<String>) -> Bool {
        guard kuraPath(of: url) != nil else { return true }
        guard let vault = otherVault(of: url) else { return false }
        return !isVaultName(vault) || !shared.contains(vault)
    }

    private static func shared(_ vaults: [KuraVault]) -> Set<String> {
        Set(vaults.filter { !$0.isDefault && !$0.isPrivate }.map(\.name))
    }

    /// Numbers the fresh reads: only an answer newer than the last one kept
    /// replaces it (a slow older one, landing later, doesn't).
    private static let reads = Mutex<(issued: Int, kept: Int)>((0, 0))

    /// `isPrivateNote` with Kura asked afresh: before another vault's note
    /// (its address, title or text) goes to Hister or an AI engine, since a
    /// shared vault can be made private again at any time. `read` answers
    /// `/api/vaults`; its answer is kept (`useVaults`), and a failed read
    /// shares none. The default vault's notes and other pages ask nothing.
    /// The cached `isPrivateNote` is enough for what's only shown.
    /// search-core's `isPrivateNoteNow` is the twin.
    /// The answer is this read's own; it's kept for the cached check when
    /// it's the newest, and a cancelled read (the asker gone) changes
    /// nothing kept. Either way a failure or a cancel is private.
    public static func isPrivateNoteNow(_ url: String, read: @Sendable () async throws -> [KuraVault]) async -> Bool {
        guard otherVault(of: url) != nil else { return isPrivateNote(url) }
        let ticket = reads.withLock { $0.issued += 1; return $0.issued }
        let vaults: [KuraVault]
        do {
            vaults = try await read()
        } catch {
            if Task.isCancelled { return true }
            vaults = []
        }
        let found = shared(vaults)
        let newest = reads.withLock { state in
            guard ticket > state.kept else { return false }
            state.kept = ticket
            return true
        }
        if newest { sharedVaults.withLock { $0 = found } }
        return isPrivateNote(url, shared: found)
    }

    /// The same, asking this Kura (none: every other vault is private).
    public static func isPrivateNoteNow(_ url: String, kura: KuraClient?) async -> Bool {
        await isPrivateNoteNow(url, read: {
            guard let kura else { return [] }
            return try await kura.vaults()
        })
    }

    /// Whether an address could be a note's, for what a note must never
    /// reach (a cloud engine): a list may not say what a page is, and Kura
    /// can be on any host. Any page of `rooms` (the Kura and Konbini
    /// addresses set up); a host named for a room; on any other site one of
    /// Kura's paths (a note, a vault, a tag, a folder, what's recent, its
    /// API); an address that can't be read. Over-inclusive, so safe, but for
    /// a forum's topics (/t/<name>/<number>), which only a room's address
    /// makes notes. search-core's `mayBeNote` is the twin, on
    /// scripts/notes-source-cases.json.
    public static func mayBeNote(_ url: String, rooms: [String] = []) -> Bool {
        guard let path = kuraPath(of: url), otherVault(of: url) == nil else { return true }
        let host = URLComponents(string: url)?.host?.lowercased() ?? ""
        if ["kura", "konbini", "niwa"].contains(host.prefix { $0 != "." }) { return true }
        for room in rooms {
            guard let base = URLComponents(string: room), let baseHost = base.host?.lowercased(), !baseHost.isEmpty else { continue }
            if host == baseHost, path.hasPrefix(base.path.isEmpty ? "/" : base.path) { return true }
        }
        let parts = path.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
        let rest = parts.dropFirst().filter { !$0.isEmpty }
        func isNumber(_ text: String) -> Bool { !text.isEmpty && text.utf8.allSatisfy { (0x30...0x39).contains($0) } }
        switch parts.first {
        case "n": return parts.count > 1
        case "f": return true
        case "t":
            let isTopic = rest.count <= 3 && rest.last.map(isNumber) == true && (rest.count < 3 || isNumber(rest[1]))
            return !isTopic
        case "recent": return rest.isEmpty
        case "api": return rest.count == 1 && ["note", "notes", "recent", "search", "tags", "folders", "links"].contains(rest[0])
        default: return false
        }
    }

    /// The vault path ("Projects/Example.md") of a note at this URL.
    public static func path(of url: String, cards: [Card]) -> String? {
        guard let components = URLComponents(string: url) else { return nil }
        var path = components.percentEncodedPath
        // A work vault's note: /v/<vault>/n/<slug>.
        if otherVault(of: url) != nil {
            path = "/" + path.split(separator: "/", omittingEmptySubsequences: false).dropFirst(3).joined(separator: "/")
        }
        if path.hasPrefix("/n/") {
            var rest = String(path.dropFirst(3))
            while rest.hasSuffix("/") { rest.removeLast() }
            guard !rest.isEmpty, let decoded = rest.removingPercentEncoding else { return nil }
            return decoded + ".md"
        }
        if path.hasPrefix("/p/") {
            let slug = path.dropFirst(3).split(separator: "/").first.map(String.init) ?? ""
            return cards.first { $0.slug == slug }?.path
        }
        return nil
    }

    public static func obsidianURL(vault: String, path: String) -> URL? {
        guard !vault.isEmpty else { return nil }
        var components = URLComponents()
        components.scheme = "obsidian"
        components.host = "open"
        components.setQueryItems([
            URLQueryItem(name: "vault", value: vault),
            URLQueryItem(name: "file", value: stripped(path)),
        ])
        return components.url
    }

    /// A note's reader page (Kura; Niwa before it): the
    /// note's own address when that already is a reader page (/n/…), else
    /// one built on the reader's address (a Konbini project card's note).
    public static func readerURL(page: String, base: String, path: String) -> URL? {
        if let components = URLComponents(string: page), components.percentEncodedPath.hasPrefix("/n/") || otherVault(of: page) != nil {
            return URL(string: page)
        }
        return niwaURL(base: base, path: path)
    }

    /// A vault tag's page in Kura (`/t/topic/docker`; `/t/topic` lists every
    /// topic/…). Kura owns browsing the vault by tag, folder and backlink:
    /// Shiori links there rather than growing its own.
    public static func tagURL(base: String, tag: String) -> URL? {
        let tag = tag.hasPrefix("#") ? String(tag.dropFirst()) : tag
        guard !tag.isEmpty, let base = URL(string: base.hasSuffix("/") ? base : base + "/"), base.scheme != nil
        else { return nil }
        var url = base.appending(path: "t")
        for segment in tag.split(separator: "/") { url = url.appending(path: String(segment)) }
        return url
    }

    public static func niwaURL(base: String, path: String) -> URL? {
        guard let base = URL(string: base.hasSuffix("/") ? base : base + "/"), !base.absoluteString.isEmpty,
            base.scheme != nil
        else { return nil }
        var url = base.appending(path: "n")
        for segment in stripped(path).split(separator: "/") { url = url.appending(path: String(segment)) }
        return url
    }

    public static func konbiniURL(base: String, path: String, cards: [Card]) -> URL? {
        guard let card = cards.first(where: { $0.path == path }),
            let base = URL(string: base.hasSuffix("/") ? base : base + "/"), base.scheme != nil
        else { return nil }
        return base.appending(path: "p").appending(path: card.slug)
    }

    /// Konbini's cards, for linking notes and cards both ways. `signIn`:
    /// the Machiya sign-in, sent where its host rule allows. Nil when
    /// Konbini didn't answer with them (out of reach, a sign-in, an error,
    /// a reply that doesn't read), so the caller can ask again later.
    public static func fetchCards(
        base: String, session: URLSession = NogonClient.defaultSession, signIn: MachiyaSignIn? = nil
    ) async -> [Card]? {
        guard let url = URL(string: (base.hasSuffix("/") ? base : base + "/") + "api/cards"), url.scheme != nil else {
            return []
        }
        struct Wrapped: Decodable { var cards: [Card] }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.roomData(for: URLRequest(url: url), signIn: signIn)
        } catch {
            // The error's text names the host: private.
            NogonClient.log.notice("Konbini cards not fetched: \(String(describing: error), privacy: .private)")
            return nil
        }
        if let status = (response as? HTTPURLResponse)?.statusCode, !(200..<300).contains(status) {
            NogonClient.log.notice("Konbini cards not fetched: it answered \(status, privacy: .public)")
            return nil
        }
        if let wrapped = try? JSONDecoder().decode(Wrapped.self, from: data) { return wrapped.cards }
        do {
            return try JSONDecoder().decode([Card].self, from: data)
        } catch {
            // Without the cards, notes lose their Konbini links, quietly.
            NogonClient.log.error("Konbini cards didn't decode: \(DecodeLog.describe(error), privacy: .public)")
            return nil
        }
    }

    private static func stripped(_ path: String) -> String {
        path.hasSuffix(".md") ? String(path.dropLast(3)) : path
    }
}
