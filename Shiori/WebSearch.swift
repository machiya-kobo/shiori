import NogonKit
import Observation
import SwiftUI

/// SearXNG results for the app's Search → Web, a page at a time (and
/// Images, Videos and News: its categories).
@Observable
final class WebResultsModel {
    let query: String
    /// SearXNG's category (images, videos, news), nil for its general search.
    let category: String?
    private(set) var results: [WebResult] = []
    /// Images' Animated switch: GIFs only (`WebChoices.animatedEngines`), a search of its own.
    private(set) var animated = false
    private(set) var suggestions: [String] = []
    /// The engines that didn't answer the first page ("No answer from …").
    private(set) var unanswered: [String] = []
    private(set) var phase: ResultsModel.Phase = .idle
    private(set) var isLoadingMore = false
    /// The next page didn't come: said under the list, with Try Again
    /// (never retried by itself: each web search counts).
    private(set) var moreFailed = false
    /// What Hister has of these results: URL → label ("" = visited).
    private(set) var saved: [String: String] = [:]
    /// How many results the first page brought: All spreads yours over
    /// those, so rows already seen stay put as later pages arrive.
    private(set) var firstPageCount = 0
    /// The web's autocomplete for a text (`AppState.webSuggestions`, never a
    /// web search): its respelling also names a site (`WebOrder`).
    var webSuggestions: ((String) async -> [String])?
    private var page = 1
    /// Every result URL so far, kept as pages arrive.
    private var known = Set<String>()
    private var exhausted = false

    init(query: String, category: String? = nil) {
        self.query = query
        self.category = category
    }

    func load(searx: SearxClient?, hister: NogonClient?, animated: Bool = false) async {
        guard let searx else {
            phase = .failed(.unreachable)
            return
        }
        let animated = animated && category == "images"
        if animated != self.animated {
            // Another search, not a filter: what's shown goes until it answers.
            self.animated = animated
            results = []
            saved = [:]
        }
        if results.isEmpty { phase = .loading }
        do {
            let first = try await fetch(searx, page: 1)
            // The general search in score order, the same page once, the site the search names
            // first; then Wikipedia's article first, for the general search alone.
            results = category == nil
                ? await wikipediaFirst(WebOrder.ordered(first.results, texts: [query]), searx: searx)
                : phrasesFirst(first.results)
            known = Set(results.map(\.url))
            firstPageCount = results.count
            suggestions = first.suggestions.filter { $0 != query }
            unanswered = first.unanswered
            page = 1
            exhausted = first.results.isEmpty
            phase = .loaded
            await respelledSiteFirst()
            await mark(first.results, hister: hister)
        } catch .cancelled {
        } catch {
            if results.isEmpty { phase = .failed(error) }
        }
    }

    /// "wiki" as a word in the search: Wikipedia's article first, as on
    /// the web pages (`WikipediaFirst`). The article is the first in the
    /// results in the reader's language, else from the search without
    /// "wiki". Only through SearXNG: the app never calls Wikipedia.
    private func wikipediaFirst(_ results: [WebResult], searx: SearxClient) async -> [WebResult] {
        guard let words = WikipediaFirst.query(query) else { return results }
        let languages = Locale.preferredLanguages
        var article = WikipediaFirst.article(in: results, languages: languages)
        var found: WebResult?
        if article.map({ !WikipediaFirst.inReadersLanguage($0, languages: languages) }) ?? true,
            let other = try? await searx.search(words, page: 1),
            let better = WikipediaFirst.article(in: other.results, languages: languages),
            article == nil || WikipediaFirst.inReadersLanguage(better, languages: languages)
        {
            article = better
            found = other.results[better.index]
        }
        return WikipediaFirst.ordered(results, article: article, found: found)
    }

    /// A misspelled search names its site only once respelled ("galerria
    /// cinemas"): when the autocomplete has a respelling (never a web
    /// search), the site it names comes first, unless Wikipedia's article
    /// is there. Asked after the results show, so they never wait for it.
    private func respelledSiteFirst() async {
        guard category == nil, let webSuggestions, WikipediaFirst.query(query) == nil,
            let fix = Respelling.didYouMean(query, suggestions: await webSuggestions(query))
        else { return }
        let moved = WebOrder.namedSiteFirst(results, texts: [fix])
        if moved.first?.url != results.first?.url { results = moved }
    }

    /// Try Again after a next page that didn't come.
    func retryMore(searx: SearxClient?, hister: NogonClient?) async {
        guard moreFailed, let last = results.last else { return }
        moreFailed = false
        await loadMoreIfNeeded(after: last, searx: searx, hister: hister)
    }

    func loadMoreIfNeeded(after result: WebResult, searx: SearxClient?, hister: NogonClient?) async {
        guard let searx, !exhausted, !isLoadingMore, !moreFailed,
            let index = results.lastIndex(where: { $0.url == result.url }), index >= results.count - 5
        else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        moreFailed = false
        guard let next = try? await fetch(searx, page: page + 1) else {
            moreFailed = true
            return
        }
        page += 1
        let fresh = (category == nil ? WebOrder.byScore(next.results) : next.results).filter { known.insert($0.url).inserted }
        exhausted = fresh.isEmpty
        results += phrasesFirst(fresh)
        await mark(fresh, hister: hister)
    }

    /// One page of the category's results; with Animated, Giphy's and Bing's for the words with "gif", GIFs only.
    private func fetch(_ searx: SearxClient, page: Int) async throws(NogonError) -> WebPage {
        guard animated else { return try await searx.search(query, page: page, category: category) }
        var reply = try await searx.search(WebChoices.animatedQuery(query), page: page, engines: WebChoices.animatedEngines)
        reply.results = reply.results.filter { WebChoices.isAnimated($0.choiceItem) }
        return reply
    }

    /// Images naming the search's quoted phrases lead, a page at a time, so
    /// pictures already seen stay put as later pages arrive.
    private func phrasesFirst(_ batch: [WebResult]) -> [WebResult] {
        category == "images" ? WebChoices.phrasesFirst(query, batch, fields: \.phraseFields) : batch
    }

    private func mark(_ batch: [WebResult], hister: NogonClient?) async {
        guard let hister else { return }
        let labels = await hister.savedLabels(for: batch.map(\.url))
        saved.merge(labels) { _, new in new }
    }
}

/// Web results, a page at a time (rows: `WebItem`).
struct WebResultsList: View {
    let model: WebResultsModel
    let search: (String) -> Void

    @Environment(AppState.self) private var app
    @Environment(SearchSession.self) private var session: SearchSession?
    @Environment(\.palette) private var palette

    /// Images' Animated switch, for this list.
    private var animated: Bool { model.category == "images" && (session?.animatedImages ?? false) }

    var body: some View {
        content
            .task(id: "\(model.query)\n\(animated)") {
                model.webSuggestions = { [app] in await app.webSuggestions(for: $0) }
                await model.load(searx: app.searx, hister: app.client, animated: animated)
            }
            // No pull to refresh: the same words find the same web, and each
            // web search counts.
            .resultActions()
    }

    @ViewBuilder private var content: some View {
        // Images keep their row when nothing came, so the Animated switch can go off again.
        if model.category != nil, model.phase == .loaded, !model.results.isEmpty || model.category == "images" {
            // Images, Videos and News: their own row of choices, and a grid for Images.
            WebCategoryResults(model: model)
        } else {
            plain
        }
    }

    @ViewBuilder private var plain: some View {
        switch model.phase {
        case .idle, .loading:
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .themedBackground()
        case .failed(let error):
            if app.searx == nil {
                ContentUnavailableView {
                    Label("No Web Search Set", systemImage: "globe")
                } description: {
                    Text("Add your SearXNG server's address in Settings → Search.")
                }
                .themedBackground()
            } else {
                FailureView(error: error, hasServer: true, service: "SearXNG") {
                    Task {
                        model.webSuggestions = { [app] in await app.webSuggestions(for: $0) }
                        await model.load(searx: app.searx, hister: app.client, animated: animated)
                    }
                }
                .themedBackground()
            }
        case .loaded:
            if model.results.isEmpty, model.unanswered.isEmpty {
                ContentUnavailableView.search(text: model.query)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .themedBackground()
            } else if model.results.isEmpty {
                ContentUnavailableView("No Web Results", systemImage: "magnifyingglass", description: Text(EngineHealth.line(model.unanswered)))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .themedBackground()
            } else {
                list
            }
        }
    }

    private var list: some View {
        List {
            // On request only: collapsed until opened.
            if AIAnswerSection.offered(in: app, results: model.results) {
                AIAnswerSection(query: model.query, results: model.results)
            }
            EngineHealthRow(names: model.unanswered)
            if !model.suggestions.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack {
                        ForEach(model.suggestions.prefix(6), id: \.self) { suggestion in
                            Button(suggestion) { search(suggestion) }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                        }
                    }
                }
                .fadesOverflow()
                .listRowBackground(palette.page)
            }
            ForEach(model.results) { result in
                WebItem(result: result, query: model.query, saved: model.saved[result.url])
                    .task {
                        await model.loadMoreIfNeeded(after: result, searx: app.searx, hister: app.client)
                    }
            }
            if model.isLoadingMore {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .listRowBackground(palette.page)
            } else if model.moreFailed {
                // Asked again only on a tap: each web search counts.
                ListFailureRow(text: "More didn't load.") {
                    Task { await model.retryMore(searx: app.searx, hister: app.client) }
                }
            }
        }
        .listStyle(.plain)
        .themedBackground()
    }
}

/// The web engines that didn't answer, above the results, as Small Web
/// says its own and the web pages say this: nothing when all answered.
struct EngineHealthRow: View {
    let names: [String]
    @Environment(\.palette) private var palette

    var body: some View {
        if !names.isEmpty {
            Text(EngineHealth.line(names))
                .textStyle(.footnote)
                .foregroundStyle(palette.secondaryText)
                .listRowBackground(palette.page)
                .listRowSeparator(.hidden)
        }
    }
}

/// One web result: title, where, the snippet with the query's words in
/// bold, a proxied thumbnail, and whether Hister has it (not which engines
/// found it).
struct WebRow: View {
    let result: WebResult
    let query: String
    let saved: String?
    @Environment(\.palette) private var palette
    @ScaledMetric(relativeTo: .headline) private var scaledThumb: CGFloat = 64
    @Environment(\.macTextScale) private var macScale
    @State private var image: Image?
    private var thumb: CGFloat { scaledThumb * macScale }

    /// A video's length, "3:45" or "1:02:10" (nil for anything else).
    private var length: String? {
        guard let seconds = WebChoices.lengthSeconds(result.length), seconds > 0 else { return nil }
        let (h, m, s) = (seconds / 3600, seconds / 60 % 60, seconds % 60)
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(result.host)
                        .textStyle(.caption, design: .monospaced)
                        .lineLimit(1)
                    if let published = result.published {
                        Text("·").accessibilityHidden(true)
                        Text(published, format: .dateTime.year().month(.abbreviated).day())
                            .textStyle(.caption)
                    }
                    // A video's length, here when there's no thumbnail to carry it.
                    if result.thumbnail == nil, let length {
                        Text("·").accessibilityHidden(true)
                        Text(length).textStyle(.caption).monospacedDigit()
                    }
                }
                .foregroundStyle(palette.secondaryText)
                Text(result.title)
                    .textStyle(.headline)
                    .foregroundStyle(palette.accent)
                    .lineLimit(2)
                if !result.content.isEmpty {
                    Text(bolded(result.content))
                        .textStyle(.subheadline)
                        .foregroundStyle(palette.secondaryText)
                        .lineLimit(3)
                }
                if let saved {
                    LabelChip(label: saved.isEmpty ? "visited" : saved)
                        .padding(.top, 2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let thumbnail = result.thumbnail {
                Group {
                    if let image {
                        image.resizable().scaledToFill()
                    } else {
                        palette.raised
                    }
                }
                .frame(width: thumb, height: thumb)
                // A video's length on its picture, as video sites show it.
                .overlay(alignment: .bottomTrailing) {
                    if let length {
                        Text(length)
                            .textStyle(.caption2, weight: .semibold)
                            .monospacedDigit()
                            .foregroundStyle(.white)
                            .padding(.horizontal, 4)
                            .padding(.vertical, 1)
                            .background(.black.opacity(0.75), in: .rect(cornerRadius: 4))
                            .padding(4)
                    }
                }
                .clipShape(.rect(cornerRadius: 10))
                .accessibilityHidden(true)
                // Downloaded once, decoded off the main actor at the size
                // it's drawn, kept for the session (`Thumbnails`).
                .task(id: thumbnail) {
                    let size = thumb
                    image = await Thumbnails.shared.image(thumbnail.absoluteString, points: size) {
                        guard let (data, response) = try? await NogonClient.defaultSession.data(from: thumbnail),
                              (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false
                        else { return nil }
                        return data
                    }.map(Image.init(platformImage:))
                }
            }
        }
        .padding(.vertical, 4)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isLink)
        .accessibilityHint("Opens in Safari")
    }

    /// Bolded once per result, query and palette, not on every redraw.
    private func bolded(_ text: String) -> AttributedString {
        // The hits take the theme's text colour: the theme keys it (two
        // themes share a scheme, so the scheme alone kept the old colour).
        let key = "\(result.url)\u{1F}\(query)\u{1F}\(palette.textStyleKey)"
        if let cached = Self.boldedCache[key] { return cached }
        let out = makeBolded(text)
        if Self.boldedCache.count > 500 { Self.boldedCache.removeAll() }
        Self.boldedCache[key] = out
        return out
    }

    private static var boldedCache: [String: AttributedString] = [:]

    private func makeBolded(_ text: String) -> AttributedString {
        var out = AttributedString(text)
        let terms = query.split(separator: " ").map(String.init)
            .filter { $0.count >= 2 && !$0.contains(":") && !$0.hasPrefix("-") && !$0.hasPrefix("!") }
        for term in terms {
            var searchRange = out.startIndex..<out.endIndex
            while let found = out[searchRange].range(of: term, options: .caseInsensitive) {
                out[found].inlinePresentationIntent = .stronglyEmphasized
                out[found].foregroundColor = palette.text
                searchRange = found.upperBound..<out.endIndex
            }
        }
        return out
    }
}

/// Save a web page to Hister, with an optional label: the share sheet's
/// path (and outbox when Hister is out of reach), from inside the app.
struct SaveSheet: View {
    let input: Saver.Input
    /// Add Page's way back to its address step; nil elsewhere.
    var back: (() -> Void)? = nil
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.palette) private var palette
    @State private var label = ""
    @State private var outcome: Saver.Outcome?
    @State private var saving = false
    @State private var saveTask: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(input.title ?? input.url.absoluteString)
                            .textStyle(.headline)
                            .foregroundStyle(palette.text)
                            .lineLimit(2)
                        Text(input.url.host() ?? input.url.absoluteString)
                            .textStyle(.caption, design: .monospaced)
                            .foregroundStyle(palette.secondaryText)
                    }
                }
                .listRowBackground(palette.surface)
                Section {
                    Picker("Label", selection: $label) {
                        Text("None").tag("")
                        ForEach(app.rules.labels, id: \.self) { Text($0).tag($0) }
                    }
                } footer: {
                    Text("A label marks the page as kept.")
                }
                .listRowBackground(palette.surface)
                if let outcome {
                    Section {
                        Text(outcome.message).foregroundStyle(palette.text)
                    }
                    .listRowBackground(palette.surface)
                }
            }
            .formStyle(.grouped)
            .themedBackground()
            .navigationTitle("Save to Nogon")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if let back, outcome?.isKept != true {
                        Button("Back") {
                            saveTask?.cancel()
                            back()
                        }
                    } else {
                        Button(outcome == nil ? "Cancel" : "Done") {
                            // Cancel stops a save in flight; it isn't queued either.
                            saveTask?.cancel()
                            dismiss()
                        }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else if outcome == nil {
                        Button("Save") { saveTask = Task { await save() } }
                    }
                }
            }
            .task { await app.loadRulesIfNeeded() }
        }
        #if os(macOS)
        .frame(minWidth: 380, minHeight: 300)
        #endif
        // Closed by a swipe, as Cancel: a save in flight stops.
        .onDisappear { saveTask?.cancel() }
    }

    private func save() async {
        saving = true
        let result = await Saver.save(input, label: label.isEmpty ? nil : label, via: "app")
        saving = false
        guard result != .cancelled else { return }
        outcome = result
        // Said aloud: nothing moves VoiceOver's focus to the outcome.
        AccessibilityNotification.Announcement(result.message).post()
        // Gone after a moment, unless a screen reader is still reading it:
        // then Done closes it.
        if result.isKept, !AppState.voiceOverRunning {
            try? await Task.sleep(for: .seconds(1))
            dismiss()
        }
    }
}
