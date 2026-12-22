import Foundation

/// Related by Meaning: pages of yours that are about what you searched for
/// without holding its words, where the server has semantic search set up.
/// Hister sends them apart (`semantic_hits`), and its vector search reads no
/// filter: it takes `-label:vault` for words to match and finds notes, files
/// and code. So it's asked with the plain words alone (`RankedPages.text`),
/// in a request of its own (a slow embedder never holds up the results), and
/// what isn't a page of yours is dropped here. search-core.js's
/// `meaningPages` / `meaningShown` are its twins, on
/// scripts/meaning-cases.json.
public enum MeaningMatches {
    /// As many as a list shows. Not a similarity cut-off: what a good match
    /// scores depends on the server's model.
    public static let most = 10

    /// The matches that are pages of yours, best first.
    static func pages(_ hits: [SemanticHitWire]) -> [StoredPage] {
        hits.enumerated()
            .compactMap { index, hit -> (index: Int, similarity: Double, page: StoredPage)? in
                // No document: it's among the keyword results already.
                guard var page = hit.document?.document, !page.url.isEmpty,
                      // Another vault's address is a note's, shared or not.
                      RankedPages.isOwnPage(page), Notes.otherVault(of: page.url) == nil, !Notes.isPrivateNote(page.url)
                else { return nil }
                // The page's own words, not the marked-up HTML a search sends.
                let text = hit.matched_chunk.flatMap { $0.isEmpty ? nil : $0 } ?? page.snippetHTML
                page.snippetHTML = text.replacing("&", with: "&amp;").replacing("<", with: "&lt;").replacing(">", with: "&gt;")
                return (index, hit.similarity ?? 0, page)
            }
            .sorted { ($1.similarity, $0.index) < ($0.similarity, $1.index) }
            .map(\.page)
    }

    /// The ones to list under results that already show `besides` (addresses):
    /// each item once (`SameItem`), `most` at most.
    public static func shown(_ found: [StoredPage], besides: some Sequence<String>, most: Int = most) -> [StoredPage] {
        var seen = Set(besides.map(SameItem.key))
        return Array(SameItem.unique(found, seen: &seen, url: \.url).prefix(most))
    }
}

/// One of Hister's `semantic_hits`.
struct SemanticHitWire: Decodable {
    var similarity: Double?
    /// The part of the page that matched, as plain text.
    var matched_chunk: String?
    var document: DocumentWire?
}
