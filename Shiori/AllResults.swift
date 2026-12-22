import NogonKit
import SwiftUI

/// Search → All, as on Shiori's search page and in the web app: the web's
/// results with a page of your pages, notes and media among them (taking
/// turns, spread evenly over the web's first page: `MixedResults`), each row
/// saying whose it is; their totals go on the Pages, Notes and Media pills
/// (`SearchSession.counts`). Web is the pill for the web alone.
/// Web Results switches the web off here too: then the list is yours.
struct AllResults: View {
    let query: String
    let showScope: (SearchScope) -> Void
    let search: (String) -> Void

    @Environment(AppState.self) private var app
    @Environment(\.palette) private var palette
    @Environment(SearchSession.self) private var session: SearchSession?
    @State private var pages: ResultsModel
    @State private var notes: ResultsModel
    @State private var web: WebResultsModel
    /// While your pages or notes are still coming, All keeps its spinner
    /// (600 ms at most): rows added to a list already on screen drew at a
    /// guessed height on the Mac, squashed titles for a third of a second,
    /// when a search from the sidebar brought its notes before its pages.
    /// Hister answers both in about 50 ms, so the list
    /// appears once, laid out. The web comes later, in its own section.
    @State private var holding = true
    /// While the web is on its way, All shows its spinner rather than yours
    /// alone, which then moved when the web's results landed among them
    /// (1.5 s at most, as the search page's `settling`). Set once that has
    /// passed, so a web joining after Return never blanks what's shown.
    @State private var webWaited = false
    /// How many code documents match, for the Code pill's count (never
    /// listed here: code shows only on its own pill).
    @State private var codeTotal = 0
    /// Related by Meaning came too late to be put in (`loadMeaning`).
    @State private var relatedLate = false
    /// Your Media (docs/media.md): among the web's results with your pages and notes, its count on the Media pill.
    /// Never to the AI Answer: that reads only the web's results.
    @State private var media: MediaSearchModel

    init(query: String, showScope: @escaping (SearchScope) -> Void, search: @escaping (String) -> Void) {
        self.query = query
        self.showScope = showScope
        self.search = search
        // Notes are under Your Notes, as on the search page and in the web app.
        // Pages from Hister (never the notes), notes from Kura.
        _pages = State(initialValue: ResultsModel(query: query, respellable: (query, { $0 })))
        _notes = State(initialValue: ResultsModel(query: query, source: .notes, respellable: (query, { $0 })))
        // The web gets the words, not Hister's syntax (label:bsd).
        _web = State(initialValue: WebResultsModel(query: SearxClient.webQuery(query)))
        _media = State(initialValue: MediaSearchModel(query: query))
    }

    /// Your pages and your notes in All: a page of each (as the web pages'
    /// 30, and every list's page), among the web's results (the rest on the
    /// Pages and Notes pills).
    static let count = 30

    /// Not for a search of Hister syntax alone (label:paper, @lanterns), and
    /// only for a search run on purpose (`SearchSession.webAllowed`): while
    /// typing, yours alone.
    private var webOn: Bool {
        app.allSearch.webResults && app.searx != nil && !web.query.isEmpty && (session == nil || session?.webAllowed == query)
    }

    var body: some View {
        content
            .task(id: "\(query)|\(app.searchPage.niwaURL)|\(app.notesFrom.rawValue)") { await load() }
            .task(id: "\(pages.loads)|\(app.searchPage.relatedByMeaning)") { await loadMeaning() }
            // Return after typing: the web joins what's already shown.
            .task(id: webOn) {
                if webOn, web.phase == .idle {
                    web.webSuggestions = { [app] in await app.webSuggestions(for: $0) }
                    await web.load(searx: app.searx, hister: app.client)
                }
            }
            .task {
                try? await Task.sleep(for: .milliseconds(600))
                holding = false
            }
            .task {
                try? await Task.sleep(for: .milliseconds(1500))
                webWaited = true
            }
            .pullToRefresh { await load() }
            .topBar {
                ListControls(model: pages, title: query, ordering: false) {}
            }
            .resultActions(query: query)
            // Their totals on the Pages and Notes pills ("Pages 31").
            .onChange(of: totals, initial: true) { _, totals in
                session?.setCounts([.hister: totals[0], .notes: totals[1], .code: totals[2], .media: totals[3]], for: query)
            }
    }

    /// Hister's total has no notes (they're Kura's); it counts the pages you
    /// opened, which are always shown.
    private var totals: [Int] {
        [max(pages.total, yourPages().count), max(notes.total, shown(notes, count: Self.count).count), codeTotal, media.items.count]
    }

    private func load() async {
        // In Hister's own order: the words alone beside the filtered search.
        pages.ranked = true
        pages.webSuggestions = { [app] in await app.webSuggestions(for: $0) }
        notes.webSuggestions = { [app] in await app.webSuggestions(for: $0) }
        notes.kura = app.notesKuraInUse
        notes.notesFromHister = app.notesFrom == .hister
        pages.keepOpened = { [app] in !app.isNotePage($0) && !LocalFiles.isLocalFile($0) }
        async let mine: Void = pages.load(using: app.client)
        async let vault: Void = notes.load(using: app.client)
        async let tunes: Void = loadMedia()
        // The Code pill's count: Hister's own index, nothing spent.
        if app.hasCodeDocs, let client = app.client, let page = try? await client.search(CodeDocs.query(query), limit: 1) {
            codeTotal = page.total
        }
        if webOn {
            web.webSuggestions = { [app] in await app.webSuggestions(for: $0) }
            await web.load(searx: app.searx, hister: app.client)
        }
        _ = await (mine, vault, tunes)
    }

    /// Related by Meaning goes under the web's first page: coming once
    /// later ones are up, it would push them down under the reader.
    private func loadMeaning() async {
        let first = pages.meaning.isEmpty
        await pages.loadMeaning(using: app.client, wanted: app.searchPage.relatedByMeaning)
        if first || relatedLate { relatedLate = web.results.count > web.firstPageCount }
    }

    private func loadMedia() async {
        if app.media != nil { await media.load(using: app.media) }
    }

    private func shown(_ model: ResultsModel, count: Int) -> [StoredPage] {
        Array(model.documents.filter { !app.deletes.hidden.contains($0.url) }.prefix(count))
    }

    /// Any part that failed: with nothing to show, that's the answer, not
    /// "no results" (pages first, then notes, then the web).
    private var failure: (error: NogonError, service: String)? {
        var phases = [(pages.phase, "Nogon"), (notes.phase, app.notesFrom == .hister ? "Nogon" : "Kura")]
        if webOn { phases.append((web.phase, "SearXNG")) }
        for (phase, service) in phases {
            if case .failed(let error) = phase { return (error, service) }
        }
        return nil
    }

    /// Yours that failed while the rest showed: said above the results
    /// rather than read as "none of yours".
    private var partialFailure: String? {
        var parts: [String] = []
        if case .failed = pages.phase { parts.append("Your Pages") }
        if case .failed = notes.phase { parts.append("Your Notes") }
        return parts.isEmpty ? nil : parts.joined(separator: " and ") + " didn't load."
    }

    /// Asks again for yours that failed, never the web (each web search counts).
    private func retryYours() async {
        if case .failed = pages.phase { await pages.load(using: app.client) }
        if case .failed = notes.phase { await notes.load(using: app.client) }
    }

    private var mineLoading: Bool {
        [pages.phase, notes.phase].contains { $0 == .idle || $0 == .loading }
    }

    /// The web or your media is on its way and not yet waited out (1.5 s):
    /// nothing of yours shows ahead of it. Media later than that joins the
    /// list when it comes.
    private var holdingForWeb: Bool {
        guard !webWaited else { return false }
        let mediaComing = app.media != nil && (media.phase == .idle || media.phase == .loading)
        return mediaComing || (webOn && (web.phase == .idle || web.phase == .loading))
    }

    private var stillLoading: Bool {
        mineLoading || (webOn && (web.phase == .idle || web.phase == .loading))
            || (app.media != nil && (media.phase == .idle || media.phase == .loading))
    }

    /// Your Pages' five: the pages you opened for this search first (Hister
    /// ranks them first, counts them in the total, and sends them apart from
    /// the rest), then the rest. Always shown, marked only with Show Opened
    /// on: dropped, a page you opened went missing from its own search.
    private func yourPages() -> [StoredPage] {
        let all = OpenedFirst.pages(opened: pages.opened, documents: pages.documents) {
            !app.isNotePage($0) && !LocalFiles.isLocalFile($0)
        }
        // One video once, under whichever address Hister holds it (`SameItem`).
        return Array(SameItem.unique(all.filter { !app.deletes.hidden.contains($0.url) }, url: \.url).prefix(Self.count))
    }

    @ViewBuilder private var content: some View {
        let mine = yourPages()
        let vault = shown(notes, count: Self.count)
        let webResults = webOn ? web.results : []
        // Not one of the web's first page either (later pages arriving don't
        // take away what's been seen).
        let related = relatedLate ? [] : pages.related(besides: mine.map(\.url) + webResults.prefix(web.firstPageCount).map(\.url), hidden: app.deletes.hidden)
        if (mine.isEmpty && vault.isEmpty && webResults.isEmpty && media.items.isEmpty && related.isEmpty) || (holding && mineLoading) || holdingForWeb {
            Group {
                if stillLoading {
                    ProgressView()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let failure {
                    FailureView(error: failure.error, hasServer: app.client != nil, service: failure.service) {
                        Task { await load() }
                    }
                } else {
                    ContentUnavailableView.search(text: query)
                }
            }
            // The whole column: sized to itself, the Mac's column shrank
            // around it, and the pills and Did you mean floated mid-column.
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .themedBackground()
        } else {
            ResultsListContainer {
                if let partialFailure {
                    HStack {
                        Label(partialFailure, systemImage: "exclamationmark.triangle")
                            .textStyle(.footnote)
                            .foregroundStyle(palette.secondaryText)
                        Spacer()
                        Button("Try Again") { Task { await retryYours() } }
                            .buttonStyle(.borderless)
                            .textStyle(.footnote, weight: .semibold)
                    }
                    .listRowBackground(palette.page)
                }
                // On request only: collapsed until opened.
                if webOn, AIAnswerSection.offered(in: app, results: webResults) {
                    AIAnswerSection(query: web.query, results: webResults)
                }
                // No headings: the web's results, yours among them. No "You
                // Opened" here either: it only grew, and pushed the rest down.
                let opened = app.searchPage.showOpened ? Set(pages.opened.map(\.url)) : []
                let mediaItems = Array(media.items.prefix(Self.count))
                let yours = Self.alternate(mine, vault, mediaItems)
                if webOn {
                    webSection(webResults, yours: yours, mine: mine, vault: vault, media: mediaItems, opened: opened, related: related)
                } else {
                    ForEach(yours) { mixed($0, opened: opened) }
                    RelatedByMeaning(pages: related)
                }
            }
            .listStyle(.plain)
            .themedBackground()
        }
    }

    /// Yours, in the order they go among the web's: a page, a note, then
    /// media, and so on (whichever run out, the others carry on).
    struct Yours: Identifiable {
        var page: StoredPage?
        var media: MediaItem?
        let kind: SearchScope
        var id: String { page.map { "\(kind.rawValue):\($0.url)" } ?? "media:\(media?.id ?? "")" }
    }

    static func alternate(_ pages: [StoredPage], _ notes: [StoredPage], _ media: [MediaItem] = []) -> [Yours] {
        MixedResults.alternate(
            pages.map { Yours(page: $0, kind: .hister) },
            notes.map { Yours(page: $0, kind: .notes) },
            media.map { Yours(media: $0, kind: .media) })
    }

    @ViewBuilder private func mixed(_ item: Yours, opened: Set<String>) -> some View {
        if let page = item.page {
            DocumentItem(document: page, opened: opened.contains(page.url))
                .environment(\.mixedIn, item.kind)
        } else if let media = item.media {
            MediaItemRow(item: media)
                .environment(\.mixedIn, .media)
        }
    }

    /// `yours` while the web is away; with it, a web result that's one of
    /// `mine` is drawn as your page in the web's place (`SameItem.fold`: its
    /// title opens the website), and the rest of yours spread among them.
    @ViewBuilder private func webSection(
        _ results: [WebResult], yours: [Yours], mine: [StoredPage], vault: [StoredPage], media: [MediaItem], opened: Set<String>,
        related: [StoredPage]
    ) -> some View {
        switch web.phase {
        case .idle, .loading:
            // Yours first, while the web is on its way.
            ForEach(yours) { mixed($0, opened: opened) }
            ProgressView()
                .frame(maxWidth: .infinity)
                .listRowBackground(palette.page)
        case .failed:
            Text("The web search didn't answer.")
                .textStyle(.callout)
                .foregroundStyle(palette.secondaryText)
                .listRowBackground(palette.page)
            ForEach(yours) { mixed($0, opened: opened) }
            RelatedByMeaning(pages: related)
        case .loaded:
            EngineHealthRow(names: web.unanswered)
            if results.isEmpty {
                if yours.isEmpty {
                    Text("No web results.")
                        .textStyle(.callout)
                        .foregroundStyle(palette.secondaryText)
                        .listRowBackground(palette.page)
                }
                ForEach(yours) { mixed($0, opened: opened) }
                RelatedByMeaning(pages: related)
            }
            if !web.suggestions.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack {
                        ForEach(web.suggestions.prefix(6), id: \.self) { suggestion in
                            Button(suggestion) { search(suggestion) }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                        }
                    }
                }
                .fadesOverflow()
                .listRowBackground(palette.page)
            }
            // Yours spread evenly over the web's first page (later pages
            // arriving don't move what's been seen).
            let fold = SameItem.fold(web: results.map(\.url), mine: mine.map(\.url))
            let rest = Self.alternate(fold.rest.map { mine[$0] }, vault, media)
            let slots = MixedResults.counts(web: fold.rows.filter { $0.web < web.firstPageCount }.count, mine: rest.count)
            let starts = slots.reduce(into: [0]) { $0.append($0.last! + $1) }
            ForEach(Array(fold.rows.enumerated()), id: \.element.web) { index, row in
                let result = results[row.web]
                Group {
                    if let own = row.mine {
                        mixed(Yours(page: mine[own], kind: .hister), opened: opened)
                    } else {
                        WebItem(result: result, query: web.query, saved: web.saved[result.url])
                    }
                }
                .task {
                    await web.loadMoreIfNeeded(after: result, searx: app.searx, hister: app.client)
                }
                if index < slots.count {
                    ForEach(rest[starts[index]..<starts[index + 1]]) { mixed($0, opened: opened) }
                }
                // Under the web's first page: its later ones load as you scroll,
                // so under those it was never reached.
                if index == slots.count - 1 { RelatedByMeaning(pages: related, webFollows: index < fold.rows.count - 1) }
            }
            if slots.isEmpty, !results.isEmpty {
                ForEach(rest) { mixed($0, opened: opened) }
                RelatedByMeaning(pages: related)
            }
            if web.isLoadingMore {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .listRowBackground(palette.page)
            }
        }
    }
}
