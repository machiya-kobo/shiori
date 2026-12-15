import Foundation

/// Files: from the folders Hister watches (its `indexer.directories`:
/// documents of type `local`, a `file://` address, served by Hister at
/// `/api/file`) and from other computers (`nogon import file`: type
/// `remote`, a `remote-file://` address, text only). They show only on the
/// Files pill: every other Hister query leaves both out
/// (`SearchText.forHister`). search-core.js's `isLocalFile` /
/// `localFileURL` / `filesQuery` are the twins, with the same tests.
public enum LocalFiles {
    /// Hister's filter for files, watched or sent.
    public static let term = "(type:local OR type:remote)"
    /// The two types, as query words.
    static let types = ["type:local", "type:remote"]
    /// Every other query's: never the files.
    public static let exclusions = types.map { "-\($0)" }

    /// A query that asks for files: `type:local` or `type:remote` among its
    /// words, bare or in a group.
    public static func asked(in text: String) -> Bool {
        text.split(whereSeparator: \.isWhitespace).contains { word in
            let bare = word.drop(while: { $0 == "(" }).reversed().drop(while: { $0 == ")" }).reversed()
            return types.contains(String(bare))
        }
    }

    /// The Files pill's query from what was typed (`*` for none). The term
    /// leads, so the last typed word still becomes a prefix.
    public static func query(_ typed: String) -> String {
        let words = SearchText.histerWords(typed, prefix: false)
        return "\(term) \(words.isEmpty ? "*" : words)"
    }

    /// A file, known by its address: a watched one (Hister's `type: 1`,
    /// `file://`) or one another computer sent with `nogon import file`
    /// (`type: 2`, `remote-file://<source>/<path>`). Either is a file
    /// everywhere: never recorded, labeled, deleted or given to a model.
    public static func isLocalFile(_ url: String) -> Bool {
        // The scheme alone, not the whole address lowercased (asked per row, several times).
        url.prefix(7).lowercased() == "file://" || isRemoteFile(url)
    }

    /// A file another computer sent (`remote-file://`): Hister holds its
    /// text only, so it opens in Hister's preview, not `/api/file`.
    public static func isRemoteFile(_ url: String) -> Bool {
        url.prefix(14).lowercased() == "remote-file://"
    }

    /// Hister's copy of a file: `/api/file?id=<its address>` for a watched
    /// one (the document's id on a server without users), Hister's preview
    /// page (`/preview?id=`) for one another computer sent.
    public static func servedURL(for url: String, server: URL) -> URL? {
        guard isLocalFile(url) else { return nil }
        let path = isRemoteFile(url) ? "preview" : "api/file"
        var components = URLComponents(url: server.appending(path: path), resolvingAgainstBaseURL: false)
        components?.setQueryItems([URLQueryItem(name: "id", value: url)])
        return components?.url
    }

    /// Where a file lives, for its row: the path without `file://`, or
    /// "<path> on <source>" for one another computer sent.
    public static func path(of url: String) -> String {
        guard isLocalFile(url) else { return url }
        if isRemoteFile(url) {
            let rest = String(url.dropFirst("remote-file://".count))
            let slash = rest.firstIndex(of: "/") ?? rest.endIndex
            let source = String(rest[..<slash]), file = String(rest[slash...])
            return "\(file.removingPercentEncoding ?? file) on \(source)"
        }
        let rest = String(url.dropFirst("file://".count))
        return rest.removingPercentEncoding ?? rest
    }
}
