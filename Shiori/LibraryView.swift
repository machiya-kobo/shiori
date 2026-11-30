import NogonKit
import SwiftUI

/// The Mac's and iPad's layout, like Mail: a sidebar to browse (Library,
/// your search, the server's collections and labels), the results,
/// and the preview of the selected page. Search is in the toolbar, with
/// its scopes. With Settings → Preview Pane off, or a window under
/// `paneMinWidth`, it's two columns and a page opens in place, as on iPhone.
struct LibraryView: View {
    enum Item: Hashable {
        /// A search, by its text: the current one and the last few, each a
        /// row under Library.
        case recent
        case search(String)
        case alias(String)
        case label(String)
        case suggestedLabels
        case settings
    }

    @Environment(AppState.self) private var app
    @Environment(\.palette) private var palette
    /// The search and selection: RootView's, so they outlive this layout.
    @Environment(SearchSession.self) private var session
    @State private var item: Item? = .recent
    /// All three columns, or the preview alone (its Full Screen button).
    @State private var columns = NavigationSplitViewVisibility.all
    #if os(macOS)
    /// The Mac's own field (`MacSearchField`) reports and takes it.
    @State private var searchFocused = false
    @State private var fieldStore = MacSearchFieldStore()
    #else
    @FocusState private var searchFocused: Bool
    #endif
    private var request = SearchRequest.shared
    // The widths the user dragged the columns to. They're the columns'
    // ideal widths: SwiftUI snaps a column back to its ideal when its
    // contents change (starting a search reset them).
    // "…2": 0 until the user drags it, and then the golden ratio of the
    // results column (144 points beside 420 read as too narrow; the saved
    // one was often macOS's own restore).
    @AppStorage("sidebarWidth2") private var sidebarWidth = 0.0
    // "…2": the default doubled; a width saved before that
    // was often a squeezed one, so it starts fresh.
    @AppStorage("resultsWidth2") private var resultsWidth = 640.0
    // The live widths, saved only once they settle and only while the
    // preview still has room: a narrow window, Split View or Slide Over
    // squeezes the columns, and that isn't the user's choice.
    // Written on every frame of a drag or a resize, so kept out of the
    // view's state (each write redrew the whole layout): only what the
    // layout needs is state, and in steps.
    @State private var live = LiveWidths()
    /// The window's width in 20-point steps (rounded down): what decides
    /// the columns and their ideals.
    @State private var windowWidth = 0.0
    #if os(macOS)
    /// The results column's width in 4-point steps, for the field over it.
    @State private var resultsColumn = 0.0
    #endif
    /// The sidebar row, kept across launches (a search isn't).
    @SceneStorage("libraryItem") private var savedItem = "recent"
    /// The sidebar's Collections and Labels fold away (there can be
    /// dozens), and stay as left.
    @AppStorage("sidebarCollectionsOpen") private var collectionsOpen = true
    @AppStorage("sidebarLabelsOpen") private var labelsOpen = true
    /// Set while a Shortcut's search changes the scope, so the scope
    /// change doesn't run the search a second time.
    @State private var scopeSetBySearch = false
    /// The page in the pane: the selection, a moment after it settles while
    /// moving through the list fast, so each row passed over doesn't fetch
    /// its preview.
    @State private var previewed: StoredPage?
    /// The two columns' pushed pages: emptied when another sidebar row is
    /// picked, so it doesn't still show the last row's page.
    @State private var narrowPath = NavigationPath()
    /// Set while `onAppear` restores the sidebar row, so the selected page
    /// (kept by `SearchSession` across a layout switch) isn't let go.
    @State private var keepSelection = false

    var body: some View {
        @Bindable var session = session
        Group {
            if threeColumns {
                NavigationSplitView(columnVisibility: $columns) {
                    sidebar
                } content: {
                    searchField(content)
                        .environment(\.previewSelection, $session.selected)
                        // A label tag opens the label as its sidebar row.
                        .environment(\.openLabel, OpenLabelAction(id: "library") { item = .label($0) })
                        #if os(macOS)
                        // A floor the split view can't restore past: macOS
                        // brings back its remembered divider (it came back
                        // at 200 points) without the column's minimum.
                        .frame(minWidth: 420)
                        #endif
                        .navigationSplitViewColumnWidth(min: 420, ideal: resultsIdeal, max: 960)
                        .onGeometryChange(for: Double.self) { $0.size.width } action: {
                            live.results = $0
                            scheduleSave()
                        }
                        #if os(macOS)
                        .onGeometryChange(for: Double.self) { ($0.size.width / 4).rounded() * 4 } action: { resultsColumn = $0 }
                        #endif
                } detail: {
                    preview
                        .task(id: session.selected?.url) {
                            guard let selected = session.selected else { previewed = nil; return }
                            if previewed != nil {
                                try? await Task.sleep(for: .milliseconds(200))
                                if Task.isCancelled { return }
                            }
                            previewed = selected
                        }
                        .environment(\.previewFocus, PreviewFocus(isOn: columns == .detailOnly) {
                            withAnimation { columns = columns == .detailOnly ? .all : .detailOnly }
                        })
                }
            } else {
                NavigationSplitView {
                    sidebar
                } detail: {
                    // The field inside the stack (outside it, the iPad drew
                    // none), and the stack kept: another sidebar row empties
                    // its path instead of making a new stack, which made a
                    // new field mid-typing when clearing it went back to the
                    // Library.
                    NavigationStack(path: $narrowPath) {
                        searchField(content
                            .withDestinations()
                            .environment(\.openLabel, OpenLabelAction(id: "library") { item = .label($0) }))
                    }
                }
            }
        }
        // Balanced: the list keeps its width, rather than the preview
        // taking the room (it was squeezed to ~170 points).
        .navigationSplitViewStyle(.balanced)
        #if os(macOS)
        // The search field on the split view, not the results column: the
        // column's view changes (Library → a search), and SwiftUI rebuilt
        // a toolbar item hung on it, so the field lost the keyboard as the
        // first results came in. Its place is still the
        // leading end, over the results.
        .toolbar {
            ToolbarItem(placement: .navigation) {
                MacSearchField(
                    text: session.within == nil ? $session.text : $session.withinText,
                    prompt: session.within.map { "Search in \($0.title)" } ?? session.scope.prompt, focused: $searchFocused,
                    width: searchWidth, store: fieldStore, typeAhead: session.within == nil) {
                    // Within a collection: the list's own search, on Return too.
                    if session.within == nil { run() } else { session.withinSubmitted = session.withinText }
                    app.resultsFocusRequests += 1
                }
            }
        }
        // No title beside the field: the sidebar's row says what's shown,
        // and the toolbar's background goes, so the columns run up under
        // it.
        .toolbar(removing: .title)
        .toolbarBackgroundVisibility(.hidden, for: .windowToolbar)
        #endif
        .onGeometryChange(for: Double.self) { $0.size.width } action: {
            live.window = $0
            scheduleSave()
        }
        .onGeometryChange(for: Double.self) { ($0.size.width / 20).rounded(.down) * 20 } action: { windowWidth = $0 }
        // Narrowed past the pane's width or widened again: the page that was
        // open stays open, pushed over the results or shown in the pane.
        .onChange(of: threeColumns) { _, three in
            if three, session.selected == nil, let page = session.reading {
                session.selected = page
            } else if !three, let page = session.selected {
                narrowPath = NavigationPath()
                narrowPath.append(page)
            }
        }
        // No search while typing (the user's call): Return, a recent search
        // or a pill runs it, and the field keeps the keyboard meanwhile.
        .onChange(of: session.scope) { _, scope in
            // A universal link's pill: the link runs its own search.
            if session.takeLinkScope(scope) { return }
            // A tap on the Web pill (or Images, Videos, News) asks the web: that's on purpose.
            if scope.searchesWeb { session.webAllowed = session.text.trimmingCharacters(in: .whitespaces) }
            // A pill runs a search of the words in the field (the rule, as
            // the iPhone has it), not only while one is on screen.
            if scopeSetBySearch {
                scopeSetBySearch = false
            } else if case .search = item {
                run(recording: false)
            } else if session.within == nil, !session.text.trimmingCharacters(in: .whitespaces).isEmpty {
                run(recording: false)
            }
        }
        .onChange(of: searchFocused) { _, focused in
            if focused { app.reloadRecentSearches() }
        }
        .onChange(of: app.searchFocusRequests) { _, _ in searchFocused = true }
        #if os(iOS)
        // shiori://settings: the iPad's Settings is a sidebar row.
        // Initial too: a link that launched the app arrived before this view.
        .onChange(of: app.settingsRequests, initial: true) { _, requests in
            guard requests > app.settingsRequestsSeen else { return }
            app.settingsRequestsSeen = requests
            item = .settings
        }
        #endif
        // Cleared (the field's X, ⌘A and delete, Escape), on the Mac and the
        // iPad alike: back to the Library's newest, the search's rows and its
        // sidebar row let go. Not while the field searches within a
        // collection or label.
        .onSessionTextChange { new in
            guard new.trimmingCharacters(in: .whitespaces).isEmpty, session.within == nil else { return }
            session.submitted = nil
            if case .search = item { item = .recent }
        }
        .onChange(of: item) { _, new in
            if keepSelection { keepSelection = false } else { session.selected = nil }
            narrowPath = NavigationPath()
            if let new, let raw = new.storedValue { savedItem = raw }
            // An earlier search picked from the sidebar: search it again
            // (no reordering of Recent: it's being revisited, not typed).
            if case .search(let query) = new, query != session.submitted {
                session.text = query
                session.submitted = query
                session.webAllowed = query
            }
        }
        .onAppear {
            // The sidebar lists them, not only the field's suggestions.
            app.reloadRecentSearches()
            var restored = Item(storedValue: savedItem) ?? item
            // Back from the tabs (an iPad widened again) with a search up.
            if let submitted = session.submitted { restored = .search(submitted) }
            // Set once, and the page it had selected stays selected.
            if restored != item {
                keepSelection = session.selected != nil
                item = restored
            }
        }
        .onChange(of: request.pending, initial: true) { _, query in
            guard let query else { return }
            request.pending = nil
            session.text = query
            // The shortcut is "Search Hister": Hister's scope, one search.
            if session.scope != .hister {
                scopeSetBySearch = true
                session.scope = .hister
            }
            run()
        }
        // A universal link (AppLinks.swift), on the Mac and a wide iPad; the
        // tabs open theirs in RootView. Initial too: a link that launched the app.
        .onChange(of: app.appLinkRequest, initial: true) { _, link in
            guard let link else { return }
            app.appLinkRequest = nil
            open(link)
        }
        .task { await app.loadCardsIfNeeded() }
    }

    /// A universal link as a sidebar row: the Library (Labels are in the
    /// sidebar), a search, a label or collection, or a page in the pane
    /// (pushed over the results in two columns).
    private func open(_ link: AppLink) {
        switch link {
        case .library(let scope):
            session.text = ""
            session.submitted = nil
            session.chooseLinkScope(app.appLinkScope(scope))
            item = .recent
        case .labels:
            item = .recent
        case .search(let query, let scope, let web):
            search(link: query, scope: scope, web: web)
        case .list(let query, _):
            if let row = AppLinkList.item(query: query) { item = row } else { search(link: query, scope: nil, web: false) }
        case .page(let url):
            let page = app.appLinkPage(url)
            if threeColumns {
                session.selected = page
            } else {
                narrowPath = NavigationPath()
                narrowPath.append(page)
            }
        case .settings:
            // `settingsRequests` opens it (AppState.openAppLink).
            break
        }
    }

    /// A link's search: shown as the sidebar's current search, not put in
    /// Recent (it wasn't typed); the web only when the link says so.
    private func search(link query: String, scope: String?, web: Bool) {
        session.text = query
        session.webAllowed = web ? query : nil
        session.chooseLinkScope(app.appLinkScope(scope))
        session.submitted = query
        item = .search(query)
        session.selected = nil
    }

    /// The widths saved 400 ms after the last change, once they settle.
    private func scheduleSave() {
        live.saving?.cancel()
        live.saving = Task { await saveWidths() }
    }

    private func saveWidths() async {
        try? await Task.sleep(for: .milliseconds(400))
        guard !Task.isCancelled, live.window > 0 else { return }
        let columns = live.sidebar + (threeColumns ? live.results : 0)
        guard live.window - columns >= Self.previewRoom else { return }
        // Only a width dragged to: the golden default keeps following the
        // results column until then.
        if live.sidebar > 0, abs(live.sidebar - sidebarIdeal) > 1 { sidebarWidth = live.sidebar }
        if live.results > 0, threeColumns { resultsWidth = live.results }
    }

    /// Three columns with Preview Pane on and room for a usable preview;
    /// below it (a narrow iPad, Split View, a small Mac window) two, and a
    /// page opens over the results. Until the window is measured, three.
    private var threeColumns: Bool {
        app.searchPage.previewPane && (windowWidth == 0 || windowWidth >= Self.paneMinWidth)
    }

    /// The narrowest window that gets the preview pane.
    private static let paneMinWidth = 1000.0

    /// The results column's ideal: the one dragged to, but never so wide
    /// that the preview keeps less than `previewRoom` (a width saved in a
    /// big window applied to every smaller one).
    private var resultsIdeal: Double {
        guard windowWidth > 0 else { return resultsWidth }
        return max(420, min(resultsWidth, windowWidth - sidebarIdeal - Self.previewRoom))
    }

    /// The sidebar's width: the one dragged to, else the results column's
    /// divided by the golden ratio (about 260 beside 420), within bounds.
    private var sidebarIdeal: Double {
        if sidebarWidth > 0 { return sidebarWidth }
        let results = threeColumns ? resultsWidth : 420
        return min(320, max(220, (results / 1.618).rounded()))
    }

    /// What the preview keeps, or the widths aren't the user's to save.
    private static let previewRoom = 360.0

    /// `recording`: into Recent (Return, a recent), not a live search.
    private func run(recording: Bool = true) {
        let query = session.text.trimmingCharacters(in: .whitespaces)
        guard !query.isEmpty else { return }
        if recording {
            app.recordSearch(query)
            session.webAllowed = query
        }
        session.submitted = query
        item = .search(query)
        session.selected = nil
    }

    /// The search field. The iPad draws the system's on the results column,
    /// under its title, above the pills; the Mac has its own in the toolbar
    /// over the results (`MacSearchField`, set on the split view). No
    /// suggestions under it: recent searches
    /// are in the sidebar. The scopes sit on the results as pills, not in a
    /// bar that appears with the field: that stacked on the Library's own
    /// switch and pushed the column down (Mac).
    private func searchField(_ column: some View) -> some View {
        #if os(macOS)
        return column
        #else
        @Bindable var session = session
        return column
            .searchable(
                text: session.within == nil ? $session.text : $session.withinText, placement: .toolbar,
                prompt: Text(session.within.map { "Search in \($0.title)" } ?? session.scope.prompt))
            // Query words are case-sensitive (label:books), and Hister
            // remembers what you opened by the exact query.
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .searchFocused($searchFocused)
            .onSubmit(of: .search) {
                if session.within == nil { run() } else { session.withinSubmitted = session.withinText }
                app.resultsFocusRequests += 1
            }
        #endif
    }

    #if os(macOS)
    /// The field spans the results column with even margins (it starts 8
    /// points in); the two-column layout (Preview Pane off) has no results
    /// column to span.
    private var searchWidth: CGFloat {
        let column = threeColumns && resultsColumn > 0 ? resultsColumn : 420
        return max(220, column - 16)
    }
    #endif

    // MARK: Sidebar

    /// Recent's, five at most, led by the current search only when it
    /// isn't one of them (a live search, not yet kept). A recent one keeps
    /// its place when picked: lifting it to the top left the pointer on
    /// the search just left.
    private var sidebarSearches: [String] {
        let recent = app.recentSearches
        var out: [String] = []
        if let current = session.submitted, !recent.contains(where: { $0.caseInsensitiveCompare(current) == .orderedSame }) {
            out.append(current)
        }
        for query in recent where !out.contains(where: { $0.caseInsensitiveCompare(query) == .orderedSame }) {
            out.append(query)
        }
        return Array(out.prefix(5))
    }

    private var sidebar: some View {
        List(selection: $item) {
            Section {
                // The Library has the All / Pages / Notes filter.
                Label { Text("Library") } icon: { RowIcon(symbol: "books.vertical") }
                    .sidebarHover(item != .recent, palette: palette)
                    .tag(Item.recent)
                // The search on screen, then the last few (up to five in
                // all), so going back to one is a click.
                ForEach(sidebarSearches, id: \.self) { query in
                    Label { Text(query) } icon: { RowIcon(symbol: "magnifyingglass") }
                        .lineLimit(1)
                        .sidebarHover(item != .search(query), palette: palette)
                        .tag(Item.search(query))
                }
            }
            if app.rules.aliases.isEmpty, app.rules.labels.isEmpty {
                // As the iPhone's Labels tab says it: why there are none.
                Section {
                    if app.client == nil {
                        Text("Add your Nogon server in Settings.")
                            .foregroundStyle(palette.secondaryText)
                    } else {
                        // The server didn't answer: why, not "no labels".
                        Text(app.rulesFailure?.userMessage ?? "No labels from Nogon yet.")
                            .foregroundStyle(palette.secondaryText)
                        Button("Try Again", systemImage: "arrow.clockwise") {
                            Task { await app.reloadRules() }
                        }
                    }
                } header: {
                    SidebarDivider(title: "Labels")
                }
            }
            if app.ai.enabled && (app.ai.autoLabel || app.ai.autoCollections) || app.labeller.waiting > 0
            {
                Section {
                    SuggestedLabelsRow()
                        .sidebarHover(item != .suggestedLabels, palette: palette)
                        .tag(Item.suggestedLabels)
                } header: {
                    SidebarDivider()
                }
            }
            if !app.rules.aliases.isEmpty {
                Section(isExpanded: $collectionsOpen) {
                    ForEach(app.rules.aliases.keys.sorted(), id: \.self) { alias in
                        CollectionLabel(name: alias)
                            .sidebarHover(item != .alias(alias), palette: palette)
                            .tag(Item.alias(alias))
                            .contextMenu { FeedButtons(feed: app.feedURL(query: alias, title: CollectionIcon.title(for: alias))) }
                    }
                } header: {
                    // Folded, it says how many are inside (SidebarDivider
                    // draws it in teal, apart from the rows).
                    SidebarDivider(title: collectionsOpen ? "Collections" : "Collections (\(app.rules.aliases.count))")
                }
            }
            if !app.rules.labels.isEmpty {
                Section(isExpanded: $labelsOpen) {
                    ForEach(app.rules.labels, id: \.self) { label in
                        Label {
                            Text(label)
                        } icon: {
                            RowDot(color: palette.chipColor(for: label))
                        }
                        .sidebarHover(item != .label(label), palette: palette)
                        .tag(Item.label(label))
                        .contextMenu { FeedButtons(feed: app.feedURL(query: "label:\(label)", title: label)) }
                    }
                } header: {
                    SidebarDivider(title: labelsOpen ? "Labels" : "Labels (\(app.rules.labels.count))")
                }
            }
            #if os(iOS)
            // The Mac has its own Settings window (⌘,).
            Section {
                Label { Text("Settings") } icon: { RowIcon(symbol: "gearshape") }
                    .sidebarHover(item != .settings, palette: palette)
                    .tag(Item.settings)
            } header: {
                SidebarDivider()
            }
            #endif
        }
        .navigationTitle("Shiori")
        #if os(macOS)
        // A floor macOS can't restore past, as the results column has: it
        // restores its own remembered divider over the ideal width (144
        // points), which neither a new identity nor clearing
        // the split view's saved frames changed.
        .frame(minWidth: 220)
        #endif
        .navigationSplitViewColumnWidth(min: 220, ideal: sidebarIdeal, max: 360)
        #if os(iOS)
        // The iPad's Add Page (the iPhone has its + tab, the Mac File →
        // Add Page…): on the sidebar, not the list, whose bar has none.
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Add Page…", systemImage: "plus") { app.addPageRequests += 1 }
                    .help("Save a page in Nogon by its address")
            }
        }
        #endif
        .onGeometryChange(for: Double.self) { $0.size.width } action: {
            live.sidebar = $0
            scheduleSave()
        }
        .pullToRefresh { await app.reloadRules() }
    }

    // MARK: Results

    @ViewBuilder private var content: some View {
        @Bindable var session = session
        switch item ?? .recent {
        case .recent:
            // The sidebar's selected row already says Library.
            RecentScreen(titled: false)
        case .search:
            if let submitted = session.submitted {
                SearchResultsView(query: submitted, scope: session.scope) { session.scope = $0 } search: { suggestion in
                    session.text = suggestion
                    run()
                }
                .id("\(session.scope.rawValue):\(submitted)")
                .topChoices("Search in", selection: $session.scope, choices: app.searchScopes, title: \.title, tint: \.tint,
                            count: { session.count(for: $0) })
                .navigationTitle(submitted)
            }
        case .alias(let alias):
            ResultsScreen(route: QueryRoute(title: CollectionIcon.title(for: alias), query: alias), windowField: true)
                .id(alias)
        case .label(let label):
            ResultsScreen(route: QueryRoute(title: label, query: "label:\(label)"), windowField: true)
                .id(label)
        case .suggestedLabels:
            SuggestedLabelsView()
        case .settings:
            SettingsView()
        }
    }

    // MARK: Preview

    #if os(macOS)
    private static let previewHint = "Select a page to preview it. Double-click to open it."
    #else
    private static let previewHint = "Select a page to preview it."
    #endif

    @ViewBuilder private var preview: some View {
        // The selection itself once it's the one previewed (its label may
        // have changed since), else the page still showing while it settles.
        let shown = previewed?.url == session.selected?.url ? session.selected : previewed
        if let selected = shown, session.selected != nil, !app.deletes.hidden.contains(selected.url) {
            NavigationStack {
                DocumentView(document: selected)
            }
            .id(selected.url)
        } else if palette.overBackdrop {
            // Over a background the preview's column is open, as the web
            // app's: the scene, with the hint on a glass card.
            ContentUnavailableView(
                "No Page Selected", systemImage: "doc.text.magnifyingglass",
                description: Text(Self.previewHint))
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: 360)
                .padding(.vertical, 8)
                .background { GlassPanel(colour: palette.background, palette: palette).clipShape(.rect(cornerRadius: 14)) }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background { ClearsContainers() }
                .navigationContainerBackground(.clear)
        } else {
            ContentUnavailableView(
                "No Page Selected", systemImage: "doc.text.magnifyingglass",
                description: Text(Self.previewHint))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .themedBackground()
        }
    }
}

extension LibraryView.Item {
    /// For @SceneStorage: the rows worth coming back to (not a search).
    var storedValue: String? {
        switch self {
        case .recent: "recent"
        case .alias(let alias): "alias:" + alias
        case .label(let label): "label:" + label
        case .search, .settings, .suggestedLabels: nil
        }
    }

    init?(storedValue: String) {
        if storedValue == "recent" {
            self = .recent
        } else if storedValue.hasPrefix("alias:") {
            self = .alias(String(storedValue.dropFirst(6)))
        } else if storedValue.hasPrefix("label:") {
            self = .label(String(storedValue.dropFirst(6)))
        } else {
            return nil
        }
    }
}

/// What the search field's suggestions load for: the text, while the
/// field has the keyboard.
private struct SuggestionsKey: Equatable {
    let text: String
    let focused: Bool
}

/// A line between the sidebar's sections, over the section's heading if it
/// has one: the sections ran together and read as one ragged list. The
/// web app's `#sidebar h2` draws the same line.
private extension View {
    /// A sidebar row's hover: the accent, lightly, across the whole row, as
    /// the selection is drawn, never on the chosen row. The row's cell is the
    /// label plus 6 points all round (a 32-point row for a 20-point label):
    /// the pointer is caught, and the fill drawn, out to those edges, so the
    /// gap between two rows is never dead. The layout keeps the label's size.
    func sidebarHover(_ active: Bool, palette: Palette) -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .padding(6)
            .contentShape(.rect)
            .hoverFill(RoundedRectangle(cornerRadius: 6), color: palette.accent, active: active,
                       outset: EdgeInsets(top: 1, leading: 0, bottom: 1, trailing: 0))
            .padding(-6)
    }
}

private struct SidebarDivider: View {
    var title: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Divider()
            if let title {
                Text(title).sidebarHeading()
            }
        }
        .padding(.top, 4)
    }
}

private extension View {
    /// The sidebar's section titles: the rows' size, semibold, in teal, so
    /// they read apart from the rows under them (in the rows' white they
    /// looked like one more row; the accent read as purple beside the
    /// selection; the system's small grey ones were hard to see).
    func sidebarHeading() -> some View {
        modifier(SidebarHeading())
    }
}

private struct SidebarHeading: ViewModifier {
    @Environment(\.palette) private var palette

    func body(content: Content) -> some View {
        content
            .textStyle(.body, weight: .semibold)
            .foregroundStyle(palette.tint(.teal))
            .textCase(nil)
    }
}

/// The columns' widths as they are, frame by frame, and the pending save:
/// a reference, not observed, so a drag doesn't redraw the layout.
private final class LiveWidths {
    var window = 0.0
    var sidebar = 0.0
    var results = 0.0
    var saving: Task<Void, Never>?
}
