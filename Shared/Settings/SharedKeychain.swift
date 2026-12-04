import Foundation
import os
import Security
import Synchronization

/// Shiori's Keychain items. Every query names service AND account;
/// update-then-add; `AfterFirstUnlockThisDeviceOnly` (never in a backup,
/// never off this device); never synced. Values are never logged.
///
/// Two groups (`Group`):
/// - `.shared`: what the app and its extensions share, the Machiya sign-in
///   (`MachiyaKeychain`) and Nogon's token and sign-in (`NogonKeychain`).
///   In Shared/ because the Safari extension's handler and the share
///   extension read them too.
/// - `.app`: the app's own, never readable by an extension: the AI keys
///   (`AIKeychain`) and the media tokens (`MediaKeychain`).
///
/// Where they live (`places`):
/// - iOS, as always: `.shared` in the App Group's access group, `.app` in
///   the app's default one (its application identifier).
/// - The Mac, with the build's `keychain-access-groups` entitlement
///   (local.yml's `SHIORI_KEYCHAIN_SHARING`, for a team whose builds get a
///   provisioning profile): the data-protection keychain, `.shared` in
///   `<team>.<prefix>.shiori.shared` (the app, Safari's extension and the
///   share extension), `.app` in `<team>.<prefix>.shiori.app` (the app
///   only). Not the App Group: on the Mac that is `<team>.<prefix>.shiori`,
///   the same name as the app's identifier, and the extensions are in it.
/// - The Mac without it (a free team, an ad-hoc or release build): the
///   login keychain, as before, where an item belongs to the program that
///   made it and an extension's read may be refused.
///
/// Moving to the data-protection keychain: a read that finds nothing there
/// reads the login keychain, and the app (never an extension: the old item
/// belongs to the app) carries the item over, written to the new place and
/// only then deleted from the old one. A save or a delete in the app also
/// deletes any old item, so nothing forgotten comes back from it.
nonisolated enum SharedKeychain {
    enum Group: Sendable {
        case shared, app

        /// The last part of the group's name: `<team>.<app id>.<suffix>`.
        var suffix: String {
            switch self {
            case .shared: "shared"
            case .app: "app"
            }
        }
    }

    /// Where a group's items are kept.
    struct Place: Hashable, Sendable {
        /// `kSecUseDataProtectionKeychain`: the Mac's data-protection keychain. iOS has only that one, and its
        /// queries never carried the flag, so they stay as they were.
        var dataProtection: Bool
        /// `kSecAttrAccessGroup`, or nil for the default.
        var accessGroup: String?

        /// The Mac's login keychain (on iOS, the default access group).
        static let login = Place(dataProtection: false, accessGroup: nil)
    }

    /// A read: the value, nothing there, or the Keychain refused (locked, not allowed), never taken for "nothing".
    enum Lookup: Equatable, Sendable {
        case found(String)
        case missing
        case failed

        /// The value, or "" (nothing there, or refused).
        var value: String {
            if case .found(let value) = self { return value }
            return ""
        }
    }

    /// The app itself, not one of its extensions (an `.appex`).
    static let isApp = Bundle.main.bundleURL.pathExtension == "app"

    // MARK: The shared items (Nogon, Machiya)

    /// The value, or "" when there is none (or it can't be read).
    static func read(service: String, account: String) -> String {
        shared.read(service: service, account: account).value
    }

    /// Saves a value, or deletes it when empty. False when the Keychain refused.
    @discardableResult
    static func save(_ raw: String, service: String, account: String) -> Bool {
        shared.save(raw, service: service, account: account)
    }

    /// This process's stores, worked out once.
    static let shared = Store.system(.shared)
    static let app = Store.system(.app)

    // MARK: Where

    /// The access group for `group` among the groups this process is entitled to (`keychain-access-groups`), for
    /// the app `appID` ("<prefix>.shiori"): `<team>.<appID>.<suffix>`, the team one part with no dot. nil when
    /// it isn't there (an extension has no `.app`; a build without the entitlement has neither).
    static func macAccessGroup(_ group: Group, entitled: [String], appID: String) -> String? {
        let tail = "." + appID + "." + group.suffix
        return entitled.first { name in
            guard name.hasSuffix(tail) else { return false }
            let team = name.dropLast(tail.count)
            return !team.isEmpty && !team.contains(".")
        }
    }

    /// Where `group` lives, and the old place to carry items over from.
    /// - `entitled`: the Mac's `keychain-access-groups`; nil on iOS.
    /// - `usable`: whether the data-protection keychain answers for that group (a signed build without an
    ///   application identifier is refused, `errSecMissingEntitlement`); if not, the login keychain as before.
    static func places(
        for group: Group, entitled: [String]?, appID: String, appGroup: String, usable: (Place) -> Bool
    ) -> (place: Place, legacy: Place?) {
        guard let entitled else {
            // iOS, unchanged: shared through the App Group; the app's own in its default group.
            return (Place(dataProtection: false, accessGroup: group == .shared ? appGroup : nil), nil)
        }
        guard let name = macAccessGroup(group, entitled: entitled, appID: appID) else { return (.login, nil) }
        let place = Place(dataProtection: true, accessGroup: name)
        return usable(place) ? (place, .login) : (.login, nil)
    }

    /// The query for one item: always service and account.
    static func query(service: String, account: String, at place: Place) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let group = place.accessGroup { query[kSecAttrAccessGroup as String] = group }
        if place.dataProtection { query[kSecUseDataProtectionKeychain as String] = true }
        return query
    }

    /// What a write sets besides the value: this device only, wherever that is honored (iOS and the Mac's
    /// data-protection keychain; the login keychain has no such attribute).
    static func attributes(_ value: String, at place: Place) -> [String: Any] {
        var attributes: [String: Any] = [kSecValueData as String: Data(value.utf8)]
        #if os(iOS)
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        #else
        if place.dataProtection {
            attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        }
        #endif
        return attributes
    }

    // MARK: The Keychain itself

    /// Names, places and status codes only, never a value.
    static let log = Logger(subsystem: ShioriID.app, category: "keychain")

    static func describe(_ place: Place) -> String {
        (place.dataProtection ? "data-protection " : "login ") + (place.accessGroup ?? "default group")
    }

    static func lookup(service: String, account: String, at place: Place) -> Lookup {
        var query = SharedKeychain.query(service: service, account: account, at: place)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            log.debug("read \(service, privacy: .public)/\(account, privacy: .public) in \(describe(place), privacy: .public): not there")
            return .missing
        }
        guard status == errSecSuccess, let data = result as? Data, let value = String(data: data, encoding: .utf8) else {
            log.error("read \(service, privacy: .public)/\(account, privacy: .public) in \(describe(place), privacy: .public) refused: \(status)")
            return .failed
        }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? .missing : .found(trimmed)
    }

    /// Writes a value (update-then-add, never delete-then-add, which races and drops the item's attributes), or
    /// deletes the item when empty. False when the Keychain refused.
    static func write(_ value: String, service: String, account: String, at place: Place) -> Bool {
        let query = SharedKeychain.query(service: service, account: account, at: place)
        if value.isEmpty {
            let status = SecItemDelete(query as CFDictionary)
            if status != errSecSuccess, status != errSecItemNotFound {
                log.error("delete \(service, privacy: .public)/\(account, privacy: .public) in \(describe(place), privacy: .public) refused: \(status)")
            }
            return status == errSecSuccess || status == errSecItemNotFound
        }
        let attributes = SharedKeychain.attributes(value, at: place)
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil)
        }
        if status != errSecSuccess {
            log.error("write \(service, privacy: .public)/\(account, privacy: .public) in \(describe(place), privacy: .public) refused: \(status)")
        }
        return status == errSecSuccess
    }

    #if os(macOS)
    /// This process's `keychain-access-groups` entitlement ([] without one).
    static func entitledAccessGroups() -> [String] {
        guard let task = SecTaskCreateFromSelf(nil) else { return [] }
        return SecTaskCopyValueForEntitlement(task, "keychain-access-groups" as CFString, nil) as? [String] ?? []
    }
    #endif

    /// Whether the Keychain answers for `place`: a lookup of an item that isn't there says "not found", not
    /// "missing entitlement".
    static func answers(_ place: Place) -> Bool {
        var query = SharedKeychain.query(service: "shiori.keychain.probe", account: "probe", at: place)
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        if status != errSecItemNotFound, status != errSecSuccess {
            log.error("\(describe(place), privacy: .public) doesn't answer: \(status)")
        }
        return status == errSecItemNotFound || status == errSecSuccess
    }

    // MARK: A group's items

    /// One group's items: where they are, where they were, and whether this process carries them over. Its
    /// Keychain is two closures, so a test can run it over one of its own.
    struct Store: Sendable {
        var place: Place
        /// The login keychain while moving to the data-protection one; nil when nothing moves.
        var legacy: Place?
        /// The app moves items and deletes old ones; an extension only reads an old one.
        var carriesOver: Bool
        var lookup: @Sendable (_ service: String, _ account: String, _ place: Place) -> Lookup
        var write: @Sendable (_ value: String, _ service: String, _ account: String, _ place: Place) -> Bool

        /// The item, else the old one, carried over when `carriesOver`: written to `place`, and the old one
        /// deleted only after that write succeeded. A refused read is never taken for "nothing there", so
        /// nothing is moved or deleted on a doubt.
        func read(service: String, account: String) -> Lookup {
            let current = lookup(service, account, place)
            guard current == .missing, let legacy else { return current }
            let old = lookup(service, account, legacy)
            guard case .found(let value) = old else { return old }
            // The old item goes first, then the new one is written; if that write is refused the old one is put
            // back. Never the other way round: on the Mac a delete aimed at the login keychain also took the
            // data-protection item of the same service and account, so every item carried over was lost.
            if carriesOver, write("", service, account, legacy), !write(value, service, account, place) {
                _ = write(value, service, account, legacy)
            }
            return old
        }

        /// Keeps a value (deletes it when empty). In the app any old item goes too, first (see `read`), so a
        /// sign-out can't be undone by carrying an old item over: a delete counts only when both are gone.
        func save(_ raw: String, service: String, account: String) -> Bool {
            let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard carriesOver, let legacy else { return write(value, service, account, place) }
            let oldGone = write("", service, account, legacy)
            let kept = write(value, service, account, place)
            return value.isEmpty ? kept && oldGone : kept
        }

        /// This process's store for `group`.
        static func system(_ group: Group) -> Store {
            #if os(macOS)
            let entitled: [String]? = entitledAccessGroups()
            #else
            let entitled: [String]? = nil
            #endif
            let (place, legacy) = places(
                for: group, entitled: entitled, appID: ShioriID.app, appGroup: SharedSettings.appGroup,
                usable: answers)
            log.info("\(group.suffix, privacy: .public) items: \(describe(place), privacy: .public)\(legacy == nil ? "" : ", moving from the login keychain", privacy: .public)")
            // Once an old item is known to be gone it isn't asked for again: nothing writes there any more.
            let gone = GoneItems()
            return Store(
                place: place, legacy: legacy, carriesOver: isApp,
                lookup: { service, account, at in
                    let old = legacy != nil && at == legacy
                    if old, gone.contains(service, account) { return .missing }
                    let result = SharedKeychain.lookup(service: service, account: account, at: at)
                    if old, result == .missing { gone.insert(service, account) }
                    return result
                },
                write: { value, service, account, at in
                    let ok = SharedKeychain.write(value, service: service, account: account, at: at)
                    if ok, value.isEmpty, legacy != nil, at == legacy { gone.insert(service, account) }
                    return ok
                })
        }
    }

    /// The old items known to be gone, by service and account.
    private final class GoneItems: Sendable {
        private let keys = Mutex<Set<[String]>>([])
        func contains(_ service: String, _ account: String) -> Bool { keys.withLock { $0.contains([service, account]) } }
        func insert(_ service: String, _ account: String) { keys.withLock { _ = $0.insert([service, account]) } }
    }
}

/// Nogon's (formerly Hister's) credentials, in the Keychain under the service "Nogon":
/// - the access token (Settings → Safari → Safari Extension Token): your Hister user's
///   one token, entered once per device, sent as `X-Access-Token` by
///   the app, the share extension and (through the `hister` native
///   message) Safari's extension;
/// - the app's own sign-in (Settings → Account → Sign in to Hister): its
///   Hister session (`Cookie: hister=…` to Hister, the app and the share
///   extension only), the sign-in helper's id (`Bearer mhs_…` to the
///   rooms) and who it is.
/// Empty: nothing is sent.
///
/// Before Nogon the service was "Hister". An item still there is read from
/// it, and the app (never an extension: on the Mac an old item may still be
/// in the login keychain, where it belongs to the program that made it)
/// carries it over the first time: written under "Nogon", then removed from
/// "Hister". A save or a sign-out removes the old item too, so nothing
/// forgotten comes back from it. On a Mac moving to the data-protection
/// keychain (`SharedKeychain`), each service's item moves first, so a
/// "Hister" item in the login keychain ends as "Nogon" in the shared group.
nonisolated enum NogonKeychain {
    static let service = "Nogon"
    static let oldService = "Hister"
    static let account = "token"
    /// The app itself, not one of its extensions (an `.appex`).
    static let isApp = SharedKeychain.isApp

    enum Account: String {
        case token, session, sessionID, username
    }

    /// The token, or "" when there's none.
    static var token: String { read(.token) }
    static var session: String { read(.session) }
    static var sessionID: String { read(.sessionID) }
    static var username: String { read(.username) }

    static func read(_ account: Account) -> String {
        read(account.rawValue, service: service, oldService: oldService, carryOver: isApp)
    }

    /// The item under `service`, else the one under `oldService`, carried over (`carryOver`): the old item goes only
    /// after the new one is kept. The services and the store are arguments so a test can use its own.
    static func read(
        _ account: String, service: String, oldService: String, carryOver: Bool,
        in store: SharedKeychain.Store = SharedKeychain.shared
    ) -> String {
        let value = store.read(service: service, account: account).value
        guard value.isEmpty else { return value }
        let old = store.read(service: oldService, account: account).value
        if !old.isEmpty, carryOver, store.save(old, service: service, account: account) {
            _ = store.save("", service: oldService, account: account)
        }
        return old
    }

    /// Keeps one item under `service` (removed when empty), and removes any left under `oldService`.
    static func save(
        _ value: String, _ account: String, service: String, oldService: String,
        in store: SharedKeychain.Store = SharedKeychain.shared
    ) -> Bool {
        let kept = store.save(value, service: service, account: account)
        return store.save("", service: oldService, account: account) && kept
    }

    private static func save(_ value: String, _ account: Account) -> Bool {
        save(value, account.rawValue, service: service, oldService: oldService)
    }

    /// Keeps a token, or removes it when empty. False when the Keychain refused.
    @discardableResult
    static func save(_ token: String) -> Bool {
        save(token, .token)
    }

    /// Keeps a sign-in (all three or none). False when the Keychain refused.
    @discardableResult
    static func saveSignIn(session: String, sessionID: String, username: String) -> Bool {
        let kept = save(session, .session) && save(sessionID, .sessionID) && save(username, .username)
        if !kept { signOut() }
        return kept
    }

    /// Forgets the sign-in (the token stays).
    @discardableResult
    static func signOut() -> Bool {
        [Account.session, .sessionID, .username]
            .map { save("", $0) }
            .allSatisfy { $0 }
    }
}
