import Foundation
import NogonKit
import Observation
import os

/// One list of search results, loaded a page at a time.
@Observable
final class ResultsModel {
    enum Phase: Equatable {
        case idle
        case loading
        case loaded
        case failed(NogonError)
    }

    /// What was searched, before any filters (a respelling replaces it).
    private(set) var baseQuery: String
    /// For a typed search: its text and how this list wraps it, so one
    /// that finds nothing can retry a respelling.
    let respellable: (text: String, wrap: (String) -> String)?
    /// The web's related searches for a text (`AppState.webSuggestions`),
    /// set by the list before it loads.
    var webSuggestions: ((String) async -> [String])?
    /// The spelling searched instead, when the typed one found nothing
    /// ("pyhton tutorial" → "python tutorial"): Hister matches words exactly.
    private(set) var respelledAs: String?
    /// Filter words added to it (`domain:github.com`, `updated:<7d`, …):
    /// Hister reads filters as query words, so they're kept apart only to
    /// show and remove them one at a time. Changing them reloads.
    private(set) var filters: [String] = []
    /// A custom date range (the presets are filter words).
    private(set) var dateRange: ClosedRange<Date>?
    /// Offers the filters (and their counts).
    let filterable: Bool
    /// What's searched: the base query and its filters.
    var query: String { ([baseQuery] + filters).joined(separator: " ") }

    /// How the list is ordered. All but Title are Hister's own sorts.
    enum Order: String, CaseIterable, Identifiable {
        case bestMatch, newest, oldest, mostVisited, site, title
        var id: Self { self }
        var name: String {
            switch self {
            case .bestMatch: "Best Match"
            case .newest: "Newest"
            case .oldest: "Oldest"
            case .mostVisited: "Most Visited"
            case .site: "Site A–Z"
            case .title: "Title A–Z"
            }
        }
        var serverSort: SearchSort {
            switch self {
            case .bestMatch: .relevance
            case .newest, .title: .newest
            case .oldest: .oldest
            case .mostVisited: .mostVisited
            case .site: .domain
            }
        }
        init(_ sort: SearchSort) {
            switch sort {
            case .relevance: self = .bestMatch
            case .newest: self = .newest
            case .oldest: self = .oldest
            case .mostVisited: self = .mostVisited
            case .domain: self = .site
            }
        }
    }

    /// Sections the list is split into, each with its count.
    enum Grouping: String, CaseIterable, Identifiable {
        case none, day, month, label, site
        var id: Self { self }
        var name: String {
            switch self {
            case .none: "None"
            case .day: "By Day"
            case .month: "By Month"
            case .label: "By Label"
            case .site: "By Site"
            }
        }
    }

    private(set) var order: Order
    private(set) var grouping = Grouping.none
    var sort: SearchSort { order.serverSort }
    /// Title order and label or site groups need every result at once (up
    /// to `allLimit`): Hister can't sort by those, and a group's count must
    /// be the whole group's, not the loaded part's.
    var loadsAll: Bool { order == .title || grouping == .label || grouping == .site }
    static let allLimit = 1000
    /// Loaded everything the server would give, but stopped at `allLimit`.
    private(set) var capped = false
    /// Where the list comes from:
    /// your pages from Hister (which never sends notes, `SearchText`), your
    /// notes from Kura, or both, newest first (the Library's All).
    enum Source {
        case pages, notes, all
    }

    let source: Source

    private(set) var documents: [StoredPage] = []
    private(set) var total = 0
    private(set) var phase: Phase = .idle
    private(set) var isLoadingMore = false
    /// The next page didn't come: the list says so, with Try Again
    /// (`retryMore`), rather than just ending.
    private(set) var moreFailed = false
    /// A reload failed while rows were on screen: they stay, and the list
    /// says the reload didn't work.
    private(set) var refreshFailure: NogonError?
    /// Results you opened before for this search (first page), shown first.
    private(set) var opened: [OpenedResult] = []
    /// Counts per filter value, from the first page.
    private(set) var facets: Facets?
    /// How many results arrived since the list loaded (`checkForNew`), for
    /// the "N New Items" banner: the list itself stays as it is, so a
    /// place in it isn't lost, until the banner is tapped. 0 after a load.
    private(set) var newCount = 0
    /// Set by the list from Settings before it loads.
    var wantsFacets = false
    /// Related by Meaning (`loadMeaning`): pages about the search without
    /// its words, best first, for a section under the results.
    private(set) var meaning: [StoredPage] = []
    /// The search `meaning` answers: another's never shows here.
    private var meaningFor = ""
    /// Set by the list from Settings before it loads.
    var wantsMeaning = false
    /// Counts the loads that worked: each asks for `meaning` again.
    private(set) var loads = 0
    /// Still on their way, for a search whose words found nothing (3 s at
    /// most): the list says so, with a spinner, before its empty view.
    private(set) var meaningPending = false
    /// Kura, for a notes list and the Library's All (nil without a Kura
    /// address in Settings → Search → Notes: then there are no notes). Set by the
    /// list before it loads.
    var kura: KuraClient?
    /// Notes from Hister instead (`AppState.notesFrom`): the default vault's
    /// alone (`NogonClient.searchNotes`). Set by the list before it loads.
    var notesFromHister = false
    /// The pages you opened for this search, shown as ordinary results
    /// first (Show Opened off) rather than in `opened`: Hister takes them
    /// out of `documents`, so they'd be missing from their own search.
    /// `keepOpened` leaves out what this list doesn't show (a note, a file).
    var openedInline = false
    @ObservationIgnored var keepOpened: (String) -> Bool = { _ in true }
    /// Leaves out of Related by Meaning whatever may be a note, any page of
    /// Kura's and Konbini's included.
    @ObservationIgnored var mayBeNote: (String) -> Bool = { Notes.mayBeNote($0) }
    /// The first page in Hister's own order (`NogonClient.rankedSearch`):
    /// any filter turns off Hister's phrase and home-page bonuses, and every
    /// query of Shiori's has some. Best match only; paging stays the
    /// filtered search's. Set by All's pages.
    var ranked = false
    /// Whether this list has notes to show at all.
    private var hasNotes: Bool { notesFromHister || kura != nil }
    /// Which of Kura's vaults a notes list searches ("all", or a name);
    /// nil for the default only. Set by the list (`AppState.notesVault`).
    var vaults: String?
    /// A Library list's name for its offline copy ("all", "pages",
    /// "notes"; `OfflineStore`), and the server and Kura it belongs to
    /// (set by the list before it loads). Nil for every other list.
    var offlineName: String?
    var offlineOrigin = ""
    /// When the copy on screen was saved, while Hister can't be reached;
    /// nil once a load gets through.
    private(set) var offlineAsOf: Date?
    /// The Library's All while it merges (newest first, no filters).
    private var merge: NewestFirstMerge?
    private var nextPageKey: String?
    /// Bumped on every fresh load, so a stale page never lands.
    private var generation = 0
    /// `OfflineStore.epoch` as the load set off: a page fetched before a
    /// sign-out is never kept after it.
    @ObservationIgnored private var offlineEpoch = 0

    init(
        query: String, sort: SearchSort = .relevance, source: Source = .pages, filterable: Bool = true,
        respellable: (text: String, wrap: (String) -> String)? = nil, offlineName: String? = nil
    ) {
        self.offlineName = offlineName
        self.baseQuery = query
        self.respellable = respellable
        self.order = Order(sort)
        self.source = source
        self.filterable = filterable
    }

    /// The caller reloads.
    func setOrder(_ order: Order) {
        self.order = order
        // Day and month groups follow the date; any other order would
        // scatter a day across the list.
        if order != .newest, order != .oldest, grouping == .day || grouping == .month { grouping = .none }
    }

    func setGrouping(_ grouping: Grouping) {
        self.grouping = grouping
        if grouping == .day || grouping == .month, order != .newest, order != .oldest { order = .newest }
    }

    struct Section: Identifiable {
        var id: String
        var title: String
        var pages: [StoredPage]
    }

    /// The loaded pages in their groups: in list order for days and
    /// months, A to Z for labels and sites (no label last).
    func sections(of pages: [StoredPage], calendar: Calendar = .current, now: Date = .now) -> [Section] {
        switch grouping {
        case .none:
            return [Section(id: "all", title: "", pages: pages)]
        case .day, .month:
            var out: [Section] = []
            for page in pages {
                let key = grouping == .day
                    ? calendar.startOfDay(for: page.updated)
                    : calendar.date(from: calendar.dateComponents([.year, .month], from: page.updated)) ?? page.updated
                let id = key.timeIntervalSince1970.description
                if out.last?.id == id {
                    out[out.count - 1].pages.append(page)
                } else if let i = out.firstIndex(where: { $0.id == id }) {
                    out[i].pages.append(page)
                } else {
                    out.append(Section(id: id, title: Self.title(for: key, byDay: grouping == .day, calendar: calendar, now: now), pages: [page]))
                }
            }
            return out
        case .label, .site:
            let groups = Dictionary(grouping: pages) { grouping == .label ? $0.label : $0.domain }
            return groups.keys.sorted { a, b in
                if a.isEmpty != b.isEmpty { return !a.isEmpty }
                return a.localizedStandardCompare(b) == .orderedAscending
            }.map { key in
                Section(id: key, title: key.isEmpty ? (grouping == .label ? "No Label" : "No Site") : key, pages: groups[key] ?? [])
            }
        }
    }

    /// "Today", "Yesterday", "Friday, Sep 26"; "September 2026".
    static func title(for date: Date, byDay: Bool, calendar: Calendar = .current, now: Date = .now) -> String {
        guard byDay else { return date.formatted(.dateTime.month(.wide).year()) }
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
            return "Yesterday"
        }
        let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: now)
        return sameYear
            ? date.formatted(.dateTime.weekday(.wide).month(.abbreviated).day())
            : date.formatted(.dateTime.weekday(.wide).month(.abbreviated).day().year())
    }

    private var options: SearchOptions {
        SearchOptions(
            facets: filterable && wantsFacets, dateFrom: dateRange?.lowerBound, dateTo: dateRange?.upperBound)
    }

    /// Adds or removes one filter word; the caller reloads.
    func toggleFilter(_ word: String) {
        if let i = filters.firstIndex(of: word) { filters.remove(at: i) } else { filters.append(word) }
    }

    /// Replaces the filter words that start with `prefix` (one date preset
    /// at a time, say) with `word`, or removes them for nil.
    func setFilter(_ word: String?, replacing prefix: String) {
        filters.removeAll { $0.hasPrefix(prefix) }
        if let word { filters.append(word) }
        if word != nil, prefix.hasPrefix("updated:") { dateRange = nil }
    }

    func setDateRange(_ range: ClosedRange<Date>?) {
        dateRange = range
        if range != nil { filters.removeAll { $0.hasPrefix("updated:") } }
    }

    func clearFilters() {
        filters = []
        dateRange = nil
    }

    /// Drops one opened result from the list shown (after forgetting it).
    func removeOpened(_ url: String) {
        opened.removeAll { $0.url == url }
    }

    /// Every URL in `documents`, kept as they're added (not rebuilt from
    /// the whole list for each page).
    private var seen = Set<String>()
    /// The items listed (`SameItem.key`): Hister holds a video once for
    /// each address it was seen at, and the list shows it once.
    private var items = Set<String>()

    /// Appends what's new, returning how many were.
    @discardableResult
    private func append(_ page: [StoredPage]) -> Int {
        let fresh = page.filter { seen.insert($0.url).inserted && items.insert(SameItem.key($0.url)).inserted }
        documents += fresh
        return fresh.count
    }

    var hasMore: Bool { merge.map { !$0.finished } ?? (nextPageKey != nil) }

    /// One page from Hister, or from Kura for a notes list (it takes no
    /// filters or facets; its page key is an offset). No Kura, no notes.
    private func search(
        _ client: NogonClient, _ text: String, sort: SearchSort, pageKey: String? = nil, limit: Int = 30,
        options: SearchOptions = SearchOptions()
    ) async throws(NogonError) -> SearchPage {
        guard source == .notes else {
            // A first page to show, not a count (limit 1) or a whole-list load.
            if ranked, pageKey == nil, sort == .relevance, limit > 1, !loadsAll {
                return try await client.rankedSearch(text, limit: limit, options: options)
            }
            return try await client.search(text, sort: sort, pageKey: pageKey, limit: limit, options: options)
        }
        return try await fetchNotes(client, text, sort: sort, pageKey: pageKey, limit: limit, vaults: vaults)
            ?? SearchPage(total: 0, documents: [], nextPageKey: nil, suggestion: nil)
    }

    /// A page of notes from wherever they come from: Hister (the default
    /// vault's alone; `vaults` doesn't apply) or Kura; nil with neither.
    private func fetchNotes(
        _ client: NogonClient, _ text: String, sort: SearchSort, pageKey: String? = nil, limit: Int = 30,
        vaults: String? = nil
    ) async throws(NogonError) -> SearchPage? {
        if notesFromHister { return try await client.searchNotes(text, sort: sort, pageKey: pageKey, limit: limit) }
        guard let kura else { return nil }
        return try await kura.search(text, sort: sort, pageKey: pageKey, limit: limit, vaults: vaults)
    }

    /// The Library's All interleaves your notes only newest first and
    /// unfiltered: Kura has no visits, sites or Hister's filter words, so
    /// any other order, a filter, or a whole-list sort shows your pages.
    private var merges: Bool {
        source == .all && hasNotes && order == .newest && filters.isEmpty && dateRange == nil && !loadsAll
    }

    /// The Library's All, first page: a page of each, placed by date.
    private func loadMerged(using client: NogonClient, generation mine: Int, keeping kept: NewestFirstMerge? = nil) async {
        do {
            async let notesPage = try? fetchNotes(client, query, sort: .newest)
            let pages = try await client.search(query, sort: .newest, options: options)
            let notes = await notesPage
            guard mine == generation else { return }
            var merge = NewestFirstMerge()
            merge.add(pages: pages.documents, next: pages.nextPageKey)
            if let notes { merge.add(notes: notes.documents, next: notes.nextPageKey) } else { merge.endNotes() }
            documents = []
            seen = []
            items = []
            append(merge.take())
            self.merge = merge
            nextPageKey = nil
            total = pages.total + (notes?.total ?? 0)
            opened = []
            if pages.facets != nil || !options.facets { facets = pages.facets }
            phase = .loaded
            refreshFailure = nil
            savedOnline()
        } catch .cancelled {
        } catch {
            guard mine == generation else { return }
            if documents.isEmpty {
                if !showOffline(for: error) { phase = .failed(error) }
            } else {
                // A reload that failed kept the rows; paging goes on from them.
                merge = kept
                refreshFailure = error
            }
        }
    }

    /// The Library's All, on scrolling: the next page of whichever list
    /// ran out, until something can be placed (a few tries at most).
    private func loadMoreMerged(using client: NogonClient) async {
        guard var merge, hasNotes, !isLoadingMore else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        let mine = generation
        moreFailed = false
        for _ in 0..<6 where !merge.finished {
            if merge.needsPages, let key = merge.pagesKey {
                guard let page = await Self.nextPage({ () async throws(NogonError) -> SearchPage in
                    try await client.search(query, sort: .newest, pageKey: key, options: options)
                }) else {
                    if mine == generation { moreFailed = true }
                    return
                }
                merge.add(pages: page.documents, next: page.nextPageKey)
            }
            if merge.needsNotes, let key = merge.notesKey {
                if let page = try? await fetchNotes(client, query, sort: .newest, pageKey: key) {
                    merge.add(notes: page.documents, next: page.nextPageKey)
                } else {
                    merge.endNotes()
                }
            }
            guard mine == generation else { return }
            let placed = merge.take()
            self.merge = merge
            if !placed.isEmpty {
                append(placed)
                return
            }
        }
    }

    private func loadEverything(using client: NogonClient, generation mine: Int) async {
        do {
            // The first page for its extras (opened results, counts, total).
            let first = try await search(client, query, sort: sort, options: options)
            var all = try await allResults(using: client, limit: Self.allLimit)
            guard mine == generation else { return }
            if openedInline { all = OpenedFirst.pages(opened: first.opened, documents: all, keep: keepOpened) }
            if order == .title {
                all = await Self.byTitle(all)
                guard mine == generation else { return }
            }
            seen = Set(all.map(\.url))
            all = SameItem.unique(all, url: \.url)
            documents = all
            items = Set(all.map { SameItem.key($0.url) })
            total = first.total
            nextPageKey = nil
            capped = all.count >= Self.allLimit
            opened = openedInline ? [] : first.opened
            if first.facets != nil || !options.facets { facets = first.facets }
            phase = .loaded
            refreshFailure = nil
        } catch .cancelled {
        } catch {
            guard mine == generation else { return }
            if documents.isEmpty { phase = .failed(error) } else { refreshFailure = error }
        }
    }

    /// Up to a thousand titles in A–Z order (each a localized compare), off
    /// the main actor: `@concurrent`, since this target's functions run on
    /// the main actor unless they say otherwise.
    @concurrent
    nonisolated private static func byTitle(_ pages: [StoredPage]) async -> [StoredPage] {
        pages.sorted { $0.displayTitle.localizedStandardCompare($1.displayTitle) == .orderedAscending }
    }

    /// Every result for Export, up to `limit`, paging on from the first
    /// (not only what's been scrolled to).
    func allResults(using client: NogonClient, limit: Int = 1000) async throws(NogonError) -> [StoredPage] {
        var out: [StoredPage] = []
        var urls = Set<String>()
        var key: String?
        let range = SearchOptions(dateFrom: dateRange?.lowerBound, dateTo: dateRange?.upperBound)
        repeat {
            let page = try await search(client, query, sort: sort, pageKey: key, limit: 100, options: range)
            // No work note leaves the device in an export.
            out += NogonGuard.exportable(page.documents).filter { urls.insert($0.url).inserted }
            key = page.nextPageKey
        } while key != nil && out.count < limit
        return Array(out.prefix(limit))
    }

    /// Only the plain list, newest first, unfiltered, is the Library's own.
    private var keepsOffline: Bool {
        offlineName != nil && order == .newest && filters.isEmpty && dateRange == nil && respelledAs == nil && !loadsAll
    }

    /// A first page that loaded: kept for offline reading.
    private func savedOnline() {
        offlineAsOf = nil
        if keepsOffline, let offlineName { OfflineStore.saveList(offlineName, origin: offlineOrigin, pages: documents, epoch: offlineEpoch) }
    }

    /// Hister (or Kura) out of reach with nothing on screen: the copy kept
    /// from the last time, if there is one. False to show the error.
    private func showOffline(for error: NogonError) -> Bool {
        guard error == .unreachable, keepsOffline, let offlineName,
              let copy = OfflineStore.list(offlineName, origin: offlineOrigin)
        else { return false }
        documents = []
        seen = []
        items = []
        append(copy.pages)
        total = documents.count
        nextPageKey = nil
        merge = nil
        opened = []
        offlineAsOf = copy.savedAt
        phase = .loaded
        return true
    }

    func load(using client: NogonClient?) async {
        guard let client else {
            phase = .failed(.unreachable)
            return
        }
        newCount = 0
        generation += 1
        meaningPending = false
        let mine = generation
        offlineEpoch = OfflineStore.epoch
        if documents.isEmpty { phase = .loading }
        moreFailed = false
        // Kept for a failed reload: the rows stay, and so does their paging.
        let kept = merge
        merge = nil
        if merges {
            await loadMerged(using: client, generation: mine, keeping: kept)
            return
        }
        if loadsAll {
            await loadEverything(using: client, generation: mine)
            return
        }
        capped = false
        do {
            var page = try await search(client, query, sort: sort, options: options)
            guard mine == generation else { return }
            if page.total == 0, page.opened.isEmpty, let respelled = await respelled(using: client, generation: mine) {
                page = respelled
            }
            guard mine == generation else { return }
            documents = []
            seen = []
            items = []
            append(openedInline ? OpenedFirst.pages(opened: page.opened, documents: page.documents, keep: keepOpened) : page.documents)
            total = page.total
            nextPageKey = page.nextPageKey
            opened = openedInline ? [] : page.opened
            if page.facets != nil || !options.facets { facets = page.facets }
            meaningPending = wantsMeaning && relates && documents.isEmpty && opened.isEmpty
            phase = .loaded
            loads += 1
            refreshFailure = nil
            savedOnline()
        } catch .cancelled {
            // A newer load (or leaving the screen) superseded this one.
        } catch {
            guard mine == generation else { return }
            // Keep what is already on screen, and say the reload failed;
            // only an empty list shows the error, or the Library's offline copy.
            if documents.isEmpty {
                if !showOffline(for: error) { phase = .failed(error) }
            } else {
                refreshFailure = error
            }
        }
    }

    /// Whether Related by Meaning goes with this list: only a plain search
    /// of your pages, best match first. A filter, a date or a group would
    /// have to hold for them too, and Hister's vector search reads none.
    private var relates: Bool {
        source == .pages && order == .bestMatch && grouping == .none && filters.isEmpty && dateRange == nil
    }

    /// The pages related by meaning, asked for once the list has loaded, in
    /// a request and a task of their own (`.task(id: loads)`): they come
    /// under the results, so a slow embedder never holds those up, nor a
    /// reload. One that fails is silent (they're an extra) and leaves what's
    /// shown.
    func loadMeaning(using client: NogonClient?, wanted: Bool) async {
        guard let client, wanted, loads > 0, relates else {
            meaning = []
            meaningPending = false
            return
        }
        let mine = generation
        let asked = query
        let patience = Task {
            try? await Task.sleep(for: .seconds(3))
            if !Task.isCancelled, mine == generation { meaningPending = false }
        }
        let found = try? await client.meaningMatches(asked)
        patience.cancel()
        guard mine == generation else { return }
        meaningPending = false
        guard let found else { return }
        meaning = found
        meaningFor = asked
    }

    /// What Related by Meaning lists: not what the list shows already.
    func related(besides shown: [String] = [], hidden: Set<String>) -> [StoredPage] {
        guard !meaning.isEmpty, relates, meaningFor == query else { return [] }
        return MeaningMatches.shown(
            meaning.filter { !hidden.contains($0.url) && !mayBeNote($0.url) },
            besides: documents.map(\.url) + opened.map(\.url) + shown)
    }

    /// The first page for a respelling of a typed search that found
    /// nothing, taken from the web's autocomplete: Did you mean's first,
    /// then the corrected words (`Respelling.candidates`; Hister matches
    /// words exactly); nil when there's none, or none finds anything
    /// either. Switches the list to it.
    private func respelled(using client: NogonClient, generation mine: Int) async -> SearchPage? {
        guard respelledAs == nil, let respellable, let webSuggestions else { return nil }
        let candidates = Respelling.candidates(respellable.text, suggestions: await webSuggestions(respellable.text))
        for fixed in candidates {
            guard mine == generation else { return nil }
            let wrapped = respellable.wrap(fixed)
            guard let page = try? await search(client, ([wrapped] + filters).joined(separator: " "), sort: sort, options: options),
                mine == generation
            else { return nil }
            guard page.total > 0 || !page.opened.isEmpty else { continue }
            baseQuery = wrapped
            respelledAs = fixed
            return page
        }
        return nil
    }

    /// Whether anything arrived since the list loaded, without touching the
    /// list: a newest-first list counts the first page's results it hasn't
    /// shown (the Library's All, your pages' and notes' first pages both);
    /// any other order, how much Hister's total grew. Only Hister and Kura
    /// are asked (never the web), with no facets. Sets `newCount`.
    func checkForNew(using client: NogonClient?) async {
        // An offline copy is replaced as soon as the list loads again.
        if offlineAsOf != nil {
            await load(using: client)
            return
        }
        guard let client, phase == .loaded, !isLoadingMore else { return }
        let mine = generation
        let plain = SearchOptions(dateFrom: dateRange?.lowerBound, dateTo: dateRange?.upperBound)
        var count = 0
        if merge != nil, hasNotes {
            async let notesPage = try? fetchNotes(client, query, sort: .newest)
            guard let pages = try? await client.search(query, sort: .newest, options: plain) else { return }
            let notes = await notesPage
            count = NewItems.count(pages.documents + (notes?.documents ?? []), seen: seen, newestShown: newestShown)
        } else if order == .newest, !loadsAll {
            guard let page = try? await search(client, query, sort: sort, options: plain) else { return }
            count = NewItems.count(page.documents, seen: seen, newestShown: newestShown)
        } else {
            guard let page = try? await search(client, query, sort: sort, limit: 1, options: plain) else { return }
            count = max(0, page.total - total)
        }
        guard mine == generation else { return }
        newCount = count
    }

    /// The newest result on screen (a newest-first list's top), for `NewItems`.
    private var newestShown: Date? { documents.map(\.updated).max() }

    /// Fetches the next page when `document` is near the end of the list.
    func loadMoreIfNeeded(after document: StoredPage, using client: NogonClient?, tries: Int = 0) async {
        // After a failure, only Try Again asks (`retryMore`), not every row
        // that scrolls into view.
        guard !moreFailed else { return }
        if merge != nil {
            guard let client, let index = documents.lastIndex(where: { $0.url == document.url }), index >= documents.count - 5
            else { return }
            await loadMoreMerged(using: client)
            return
        }
        guard let client, let key = nextPageKey, !isLoadingMore, tries < 6,
            let index = documents.lastIndex(where: { $0.url == document.url }), index >= documents.count - 5
        else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        let mine = generation
        moreFailed = false
        guard let page = await Self.nextPage({ () async throws(NogonError) -> SearchPage in
            try await search(client, query, sort: sort, pageKey: key, options: options)
        }) else {
            if mine == generation { moreFailed = true }
            return
        }
        guard mine == generation else { return }
        let added = append(page.documents)
        nextPageKey = page.nextPageKey
        // Nothing new (all seen already): keep going.
        if added == 0, nextPageKey != nil, let last = documents.last {
            isLoadingMore = false
            await loadMoreIfNeeded(after: last, using: client, tries: tries + 1)
        }
    }

    private static let log = Logger(subsystem: ShioriID.app, category: "network")

    /// A next page, asked once more after a moment when the first try fails: a phone's link drops a request now and
    /// then, and "More didn't load" came up for that alone. Why it failed is logged (the error's kind, never content).
    private static func nextPage(_ ask: () async throws(NogonError) -> SearchPage) async -> SearchPage? {
        for attempt in 1...2 {
            do {
                return try await ask()
            } catch .cancelled {
                return nil
            } catch {
                log.error("Next page failed (try \(attempt, privacy: .public)): \(String(describing: error), privacy: .public)")
                if attempt == 1 { try? await Task.sleep(for: .seconds(1)) }
            }
        }
        return nil
    }

    /// Try Again after a next page that didn't come.
    func retryMore(using client: NogonClient?) async {
        guard moreFailed, let last = documents.last else { return }
        moreFailed = false
        await loadMoreIfNeeded(after: last, using: client)
    }
}
