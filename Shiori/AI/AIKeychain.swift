import Foundation
import Synchronization

/// The AI engines' keys (Settings → AI), in the Keychain. One service,
/// one account per provider. `AfterFirstUnlockThisDeviceOnly`: encrypted
/// at rest, never in a backup, never off this device. Never synced.
///
/// The app's own items (`SharedKeychain.app`), never the group the
/// extensions share: only the app uses them (the Safari handler never runs
/// a model; the web summaries have their own key on the server). On iOS
/// the app's default access group; on the Mac, with the build's keychain
/// groups, the data-protection keychain's `<team>.<prefix>.shiori.app`
/// (a key in the login keychain moves there the first time it's read),
/// else the login keychain. Every query names service AND account: an
/// unscoped delete can reach another item.
nonisolated enum AIKeychain {
    enum Account: String {
        case anthropic = "anthropicAPIKey"
        case openAI = "openAIAPIKey"
        /// Optional: stock Ollama takes none.
        case local = "localServerToken"
    }

    /// "<app id>.ai", derived from the app's bundle ID (`ShioriID.app`),
    /// so keys saved by an earlier build of the same app are still found.
    static let service = ShioriID.app + ".ai"

    /// Read once, then from memory: the engines are built on every use (each
    /// page of a labelling run), and a Keychain read on the Mac's login
    /// keychain takes milliseconds on the main thread. `save` keeps it
    /// current; only an answer the Keychain gave (found, or not there) is
    /// kept, never a read that failed (a locked keychain).
    static func read(_ account: Account) -> String {
        if let known = cache.withLock({ $0[account] }) { return known }
        switch SharedKeychain.app.read(service: service, account: account.rawValue) {
        case .found(let key):
            cache.withLock { $0[account] = key }
            return key
        case .missing:
            cache.withLock { $0[account] = "" }
            return ""
        case .failed:
            return ""
        }
    }

    private static let cache = Mutex<[Account: String]>([:])

    /// Saves a key, or deletes it when empty. Update-then-add, never
    /// delete-then-add (which races and drops the item's attributes).
    @discardableResult
    static func save(_ raw: String, for account: Account) -> Bool {
        let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        // Read afresh next time unless this one is known to have landed.
        cache.withLock { $0[account] = nil }
        let saved = SharedKeychain.app.save(value, service: service, account: account.rawValue)
        if saved { cache.withLock { $0[account] = value } }
        return saved
    }

    static func has(_ account: Account) -> Bool { !read(account).isEmpty }
}
