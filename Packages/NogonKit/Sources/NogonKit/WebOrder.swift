import Foundation

/// The web's own order for All. SearXNG sorts by score, then groups results
/// by whether they have a thumbnail: led by one without, up to eight more
/// without come before Google's (which have one), whatever their scores.
/// And the same page from two engines, each with its own tag on the
/// address, stayed two, missing the score engines agreeing earn. All puts
/// them back in order: the same page once with its scores added, by score,
/// then the site the search names first ("acme shoes" → acme.example).
/// search-core.js's `webByScore`, `siteName`, `namesSite`, `namedSiteFirst`
/// and `webOrder` are the twins, on scripts/web-order-cases.json.
public enum WebOrder {
    /// The results with the same page once (`SameItem.key`), its scores
    /// added and engines joined, by score; ties keep SearXNG's order.
    public static func byScore(_ results: [WebResult]) -> [WebResult] {
        var merged: [WebResult] = []
        var at: [String: Int] = [:]
        for result in results {
            let key = SameItem.key(result.url)
            if let i = at[key] {
                merged[i].score += result.score
                for engine in result.engines where !merged[i].engines.contains(engine) { merged[i].engines.append(engine) }
            } else {
                at[key] = merged.count
                merged.append(result)
            }
        }
        return merged.enumerated()
            .sorted { $0.element.score > $1.element.score || ($0.element.score == $1.element.score && $0.offset < $1.offset) }
            .map(\.element)
    }

    /// Second-level labels under a country's domain: the site's name is the label before them (acme.co.uk → acme).
    static let secondLevel: Set<String> = ["ac", "co", "com", "edu", "go", "gov", "ne", "net", "or", "org"]

    /// A site's name: its registrable domain's first label (www.acme.example → acme, acme.co.uk → acme), "" when there's none.
    public static func siteName(_ url: String) -> String {
        guard let host = URLComponents(string: url)?.host?.lowercased() else { return "" }
        let labels = host.split(separator: ".").map(String.init)
        let n = labels.count
        guard n >= 2 else { return "" }
        return n >= 3 && labels[n - 1].count == 2 && secondLevel.contains(labels[n - 2]) ? labels[n - 3] : labels[n - 2]
    }

    /// A search's words for naming a site: lowercase letters and digits ("joe's" → joe, s).
    public static func siteWords(_ text: String) -> [String] {
        text.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init)
    }

    /// Whether a search's `words` name the site `name`: a word of four or
    /// more letters that is the name ("acme shoes" → acme), a word before
    /// the last when there are several, since the last is usually the
    /// thing looked for ("shoes"); or words in a row run together ("home
    /// depot" → homedepot, "joe's" → joes). Never a name a word only
    /// starts: "running shoes" isn't runningwarehouse (but see `calledByOthers`).
    public static func namesSite(_ words: [String], _ name: String) -> Bool {
        guard name.count >= 3 else { return false }
        let lead = words.count > 1 ? Array(words.dropLast()) : words
        return lead.contains { $0.unicodeScalars.count >= 4 && $0 == name } || runTogether(words, name)
    }

    /// Whether two or more of `words`, in a row, run together into `name`.
    static func runTogether(_ words: [String], _ name: String) -> Bool {
        for i in words.indices {
            var joined = words[i]
            var j = i + 1
            while j < words.count, joined.count < name.count {
                joined += words[j]
                if joined == name { return true }
                j += 1
            }
        }
        return false
    }

    /// Whether a search's `words` start the site's `name` (a word of five
    /// or more letters, before the last when there are several) and the
    /// titles of two or more other sites in `results` spell all of it: for
    /// "galleria cinemas", galleriafilmhouse.example when others are titled
    /// "Galleria Film House". Nobody else's title says Running Warehouse
    /// for "running shoes".
    static func calledByOthers(_ words: [String], _ name: String, in results: [WebResult]) -> Bool {
        let lead = words.count > 1 ? Array(words.dropLast()) : words
        guard lead.contains(where: { $0.unicodeScalars.count >= 5 && $0 != name && name.hasPrefix($0) }) else { return false }
        var others: Set<String> = []
        for result in results {
            let site = siteName(result.url)
            if !site.isEmpty, site != name, runTogether(siteWords(result.title), name) { others.insert(site) }
        }
        return others.count >= 2
    }

    /// The best result (of the first `within`) from a site a text names,
    /// moved to the top; the rest in order. `texts`: the search, and its
    /// respelling when it has one. Of several, the one whose title and
    /// address hold the most of the search's words, then the first: "acme
    /// roadrunner traps" names acme and roadrunner, and "Acme Roadrunner
    /// Traps" beats "Acme Rentals". With none named, the first from a site
    /// whose name the text starts and other sites spell out (`calledByOthers`).
    public static func namedSiteFirst(_ results: [WebResult], texts: [String], within: Int = 10) -> [WebResult] {
        let words = texts.map(siteWords).filter { !$0.isEmpty }
        let all = Set(words.flatMap { $0 })
        var at = -1, most = -1
        for (i, result) in results.prefix(within).enumerated() {
            let name = siteName(result.url)
            guard words.contains(where: { namesSite($0, name) }) else { continue }
            let held = Set(siteWords("\(result.title) \(result.url)"))
            let hits = all.filter { held.contains($0) }.count
            if hits > most { (at, most) = (i, hits) }
        }
        if at < 0 {
            at = results.prefix(within).firstIndex { result in
                let name = siteName(result.url)
                return words.contains { calledByOthers($0, name, in: results) }
            } ?? -1
        }
        guard at > 0 else { return results }
        var list = results
        list.insert(list.remove(at: at), at: 0)
        return list
    }

    /// All's first page of web results in order: by score with the same page once, the named site first.
    public static func ordered(_ results: [WebResult], texts: [String]) -> [WebResult] {
        namedSiteFirst(byScore(results), texts: texts)
    }
}
