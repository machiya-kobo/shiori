import Foundation
import Security
import Synchronization
import Testing

/// The Mac's move from the login keychain to the data-protection keychain (`SharedKeychain`). This bundle has no
/// host app and no keychain-access-groups entitlement, so the data-protection keychain refuses it: the move runs
/// over an in-memory keychain of its own, and the real one is checked only for what this bundle can reach (the
/// login keychain, under throwaway services). The signed app is checked by hand (docs/signing-in.md).
@Suite struct KeychainMoveTests {
    typealias Place = SharedKeychain.Place
    static let team = "ABCDE12345"
    static let appID = "org.example.shiori"
    static let sharedGroup = Place(dataProtection: true, accessGroup: "\(team).\(appID).shared")
    static let appGroup = Place(dataProtection: true, accessGroup: "\(team).\(appID).app")

    /// A keychain in memory, by place, service and account; a place can be made to refuse reads or writes.
    nonisolated final class FakeKeychain: Sendable {
        struct State {
            var items: [String: String] = [:]
            var refuseReads: Set<Place> = []
            var refuseWrites: Set<Place> = []
            var writes = 0
            /// A delete in the login keychain also takes the same service and account in the data-protection
            /// keychain, as on the Mac (macOS 27).
            var loginDeleteReachesAll = false
        }
        let state = Mutex(State())

        static func key(_ place: Place, _ service: String, _ account: String) -> String {
            "\(place.dataProtection)|\(place.accessGroup ?? "-")|\(service)|\(account)"
        }

        subscript(place: Place, service: String, account: String) -> String? {
            get { state.withLock { $0.items[Self.key(place, service, account)] } }
            set { state.withLock { $0.items[Self.key(place, service, account)] = newValue } }
        }

        func store(place: Place, legacy: Place?, carriesOver: Bool) -> SharedKeychain.Store {
            SharedKeychain.Store(
                place: place, legacy: legacy, carriesOver: carriesOver,
                lookup: { service, account, at in
                    self.state.withLock { s in
                        if s.refuseReads.contains(at) { return .failed }
                        return s.items[Self.key(at, service, account)].map { .found($0) } ?? .missing
                    }
                },
                write: { value, service, account, at in
                    self.state.withLock { s in
                        if s.refuseWrites.contains(at) { return false }
                        s.writes += 1
                        s.items[Self.key(at, service, account)] = value.isEmpty ? nil : value
                        if value.isEmpty, !at.dataProtection, s.loginDeleteReachesAll {
                            s.items = s.items.filter { !$0.key.hasSuffix("|\(service)|\(account)") }
                        }
                        return true
                    }
                })
        }
    }

    // MARK: Where

    @Test func theGroupsAreFoundByNameAmongTheEntitledOnes() {
        let app = ["\(Self.team).\(Self.appID).app", "\(Self.team).\(Self.appID).shared"]
        #expect(SharedKeychain.macAccessGroup(.app, entitled: app, appID: Self.appID) == "\(Self.team).\(Self.appID).app")
        #expect(SharedKeychain.macAccessGroup(.shared, entitled: app, appID: Self.appID) == "\(Self.team).\(Self.appID).shared")
        // An extension is entitled to the shared group only: the app's own is never its.
        let ext = ["\(Self.team).\(Self.appID).shared"]
        #expect(SharedKeychain.macAccessGroup(.app, entitled: ext, appID: Self.appID) == nil)
        #expect(SharedKeychain.macAccessGroup(.shared, entitled: ext, appID: Self.appID) == "\(Self.team).\(Self.appID).shared")
        // Nothing entitled, another app's group, no team, or more than a team before the app's ID: none.
        #expect(SharedKeychain.macAccessGroup(.shared, entitled: [], appID: Self.appID) == nil)
        #expect(SharedKeychain.macAccessGroup(.shared, entitled: ["\(Self.team).org.other.shiori.shared"], appID: Self.appID) == nil)
        #expect(SharedKeychain.macAccessGroup(.shared, entitled: ["\(Self.appID).shared", ".\(Self.appID).shared"], appID: Self.appID) == nil)
        #expect(SharedKeychain.macAccessGroup(.shared, entitled: ["X.\(Self.team).\(Self.appID).shared"], appID: Self.appID) == nil)
        // The Mac's App Group has the app's own name: it is never taken for the app's keychain group.
        #expect(SharedKeychain.macAccessGroup(.app, entitled: ["\(Self.team).\(Self.appID)"], appID: Self.appID) == nil)
    }

    @Test func iOSKeepsItsPlacesAndMovesNothing() {
        let shared = SharedKeychain.places(for: .shared, entitled: nil, appID: Self.appID, appGroup: "group.\(Self.appID)") { _ in true }
        #expect(shared.place == Place(dataProtection: false, accessGroup: "group.\(Self.appID)"))
        #expect(shared.legacy == nil)
        let app = SharedKeychain.places(for: .app, entitled: nil, appID: Self.appID, appGroup: "group.\(Self.appID)") { _ in true }
        #expect(app.place == Place(dataProtection: false, accessGroup: nil))
        #expect(app.legacy == nil)
    }

    @Test func theMacMovesOnlyWithAnEntitlementThatWorks() {
        let entitled = [Self.appGroup.accessGroup!, Self.sharedGroup.accessGroup!]
        let moving = SharedKeychain.places(for: .shared, entitled: entitled, appID: Self.appID, appGroup: "x") { _ in true }
        #expect(moving.place == Self.sharedGroup)
        #expect(moving.legacy == .login)
        let app = SharedKeychain.places(for: .app, entitled: entitled, appID: Self.appID, appGroup: "x") { _ in true }
        #expect(app.place == Self.appGroup)
        #expect(app.legacy == .login)
        // No entitlement (a free team, an ad-hoc build): the login keychain, as before.
        let none = SharedKeychain.places(for: .shared, entitled: [], appID: Self.appID, appGroup: "x") { _ in true }
        #expect(none.place == .login)
        #expect(none.legacy == nil)
        // Entitled but refused (no application identifier): the login keychain too, never a keychain that fails.
        let refused = SharedKeychain.places(for: .shared, entitled: entitled, appID: Self.appID, appGroup: "x") { _ in false }
        #expect(refused.place == .login)
        #expect(refused.legacy == nil)
    }

    @Test func theQueryNamesTheItemTheGroupAndTheKeychain() {
        let dp = SharedKeychain.query(service: "s", account: "a", at: Self.sharedGroup)
        #expect(dp[kSecClass as String] as? String == kSecClassGenericPassword as String)
        #expect(dp[kSecAttrService as String] as? String == "s")
        #expect(dp[kSecAttrAccount as String] as? String == "a")
        #expect(dp[kSecAttrAccessGroup as String] as? String == Self.sharedGroup.accessGroup)
        #expect(dp[kSecUseDataProtectionKeychain as String] as? Bool == true)
        let login = SharedKeychain.query(service: "s", account: "a", at: .login)
        #expect(login[kSecAttrAccessGroup as String] == nil)
        #expect(login[kSecUseDataProtectionKeychain as String] == nil)
        #expect(login.count == 3)
        // This device only in the data-protection keychain; the login keychain has no such attribute.
        let attributes = SharedKeychain.attributes("v", at: Self.sharedGroup)
        #expect(attributes[kSecAttrAccessible as String] as? String == kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
        #expect(attributes[kSecValueData as String] as? Data == Data("v".utf8))
        #expect(SharedKeychain.attributes("v", at: .login)[kSecAttrAccessible as String] == nil)
    }

    @Test func thisBundleWithoutTheEntitlementStaysOnTheLoginKeychain() {
        #expect(SharedKeychain.shared.place == .login)
        #expect(SharedKeychain.shared.legacy == nil)
        #expect(SharedKeychain.app.place == .login)
    }

    // MARK: The move

    @Test func theAppCarriesAnOldItemOverOnceAndDeletesItOnlyAfterTheWrite() {
        let k = FakeKeychain()
        k[.login, "Nogon", "token"] = "tok"
        let app = k.store(place: Self.sharedGroup, legacy: .login, carriesOver: true)
        #expect(app.read(service: "Nogon", account: "token") == .found("tok"))
        #expect(k[Self.sharedGroup, "Nogon", "token"] == "tok")
        #expect(k[.login, "Nogon", "token"] == nil)
        // Again: from the new place, nothing written.
        let writes = k.state.withLock { $0.writes }
        #expect(app.read(service: "Nogon", account: "token") == .found("tok"))
        #expect(k.state.withLock { $0.writes } == writes)
    }

    @Test func anExtensionReadsAnOldItemAndLeavesItWhereItIs() {
        let k = FakeKeychain()
        k[.login, "Machiya", "token"] = "mch"
        let ext = k.store(place: Self.sharedGroup, legacy: .login, carriesOver: false)
        #expect(ext.read(service: "Machiya", account: "token") == .found("mch"))
        #expect(k[Self.sharedGroup, "Machiya", "token"] == nil)
        #expect(k[.login, "Machiya", "token"] == "mch")
        #expect(k.state.withLock { $0.writes } == 0)
    }

    @Test func aFailedWriteKeepsTheOldItem() {
        let k = FakeKeychain()
        k[.login, "Nogon", "token"] = "tok"
        k.state.withLock { _ = $0.refuseWrites.insert(Self.sharedGroup) }
        let app = k.store(place: Self.sharedGroup, legacy: .login, carriesOver: true)
        #expect(app.read(service: "Nogon", account: "token") == .found("tok"))
        #expect(k[.login, "Nogon", "token"] == "tok")
        // Once the new place takes writes, the next read moves it.
        k.state.withLock { $0.refuseWrites = [] }
        #expect(app.read(service: "Nogon", account: "token") == .found("tok"))
        #expect(k[Self.sharedGroup, "Nogon", "token"] == "tok")
        #expect(k[.login, "Nogon", "token"] == nil)
    }

    @Test func aRefusedReadIsNeverTakenForNothingThere() {
        let k = FakeKeychain()
        k[.login, "Nogon", "token"] = "old"
        // The new place refuses: the old item isn't consulted, moved or deleted.
        k.state.withLock { _ = $0.refuseReads.insert(Self.sharedGroup) }
        let app = k.store(place: Self.sharedGroup, legacy: .login, carriesOver: true)
        #expect(app.read(service: "Nogon", account: "token") == .failed)
        #expect(k[.login, "Nogon", "token"] == "old")
        // The old place refuses (a locked login keychain): nothing written.
        k.state.withLock { $0.refuseReads = [.login] }
        #expect(app.read(service: "Nogon", account: "token") == .failed)
        #expect(k.state.withLock { $0.writes } == 0)
    }

    @Test func theNewItemWinsOverAnOldOne() {
        let k = FakeKeychain()
        k[.login, "Nogon", "token"] = "stale"
        k[Self.sharedGroup, "Nogon", "token"] = "new"
        let app = k.store(place: Self.sharedGroup, legacy: .login, carriesOver: true)
        #expect(app.read(service: "Nogon", account: "token") == .found("new"))
    }

    @Test func aSignOutInTheAppDeletesTheOldItemSoNothingComesBack() {
        let k = FakeKeychain()
        k[.login, "Nogon", "session"] = "stale"
        k[Self.sharedGroup, "Nogon", "session"] = "current"
        let app = k.store(place: Self.sharedGroup, legacy: .login, carriesOver: true)
        #expect(app.save("", service: "Nogon", account: "session"))
        #expect(app.read(service: "Nogon", account: "session") == .missing)
        #expect(k[.login, "Nogon", "session"] == nil)
        // A save deletes it too: the new value is the only one.
        k[.login, "Nogon", "token"] = "stale"
        #expect(app.save(" fresh ", service: "Nogon", account: "token"))
        #expect(k[Self.sharedGroup, "Nogon", "token"] == "fresh")
        #expect(k[.login, "Nogon", "token"] == nil)
    }

    @Test func aSignOutThatCantDeleteTheOldItemSaysSo() {
        let k = FakeKeychain()
        k[.login, "Machiya", "token"] = "stale"
        k.state.withLock { _ = $0.refuseWrites.insert(.login) }
        let app = k.store(place: Self.sharedGroup, legacy: .login, carriesOver: true)
        #expect(app.save("", service: "Machiya", account: "token") == false)
        // A new value is still kept: it wins over the old one on every read.
        #expect(app.save("mch", service: "Machiya", account: "token"))
        #expect(app.read(service: "Machiya", account: "token") == .found("mch"))
    }

    @Test func theHisterToNogonCarryOverRunsThroughTheMove() {
        let k = FakeKeychain()
        k[.login, "Hister", "token"] = "tok"
        let app = k.store(place: Self.sharedGroup, legacy: .login, carriesOver: true)
        #expect(NogonKeychain.read("token", service: "Nogon", oldService: "Hister", carryOver: true, in: app) == "tok")
        // One item left: "Nogon" in the shared group; none under "Hister", none in the login keychain.
        #expect(k[Self.sharedGroup, "Nogon", "token"] == "tok")
        #expect(k[Self.sharedGroup, "Hister", "token"] == nil)
        #expect(k[.login, "Hister", "token"] == nil)
        #expect(k[.login, "Nogon", "token"] == nil)
        #expect(k.state.withLock { $0.items.count } == 1)
    }

    @Test func anExtensionReadsAnOldHisterItemWithoutMovingIt() {
        let k = FakeKeychain()
        k[.login, "Hister", "sessionID"] = "mhs_x"
        let ext = k.store(place: Self.sharedGroup, legacy: .login, carriesOver: false)
        #expect(NogonKeychain.read("sessionID", service: "Nogon", oldService: "Hister", carryOver: false, in: ext) == "mhs_x")
        #expect(k[.login, "Hister", "sessionID"] == "mhs_x")
        #expect(k.state.withLock { $0.writes } == 0)
    }

    @Test func theAppsOwnKeysMoveIntoTheAppsGroupNotTheSharedOne() {
        let k = FakeKeychain()
        k[.login, "org.example.shiori.ai", "anthropicAPIKey"] = "sk"
        let app = k.store(place: Self.appGroup, legacy: .login, carriesOver: true)
        #expect(app.read(service: "org.example.shiori.ai", account: "anthropicAPIKey") == .found("sk"))
        #expect(k[Self.appGroup, "org.example.shiori.ai", "anthropicAPIKey"] == "sk")
        #expect(k[Self.sharedGroup, "org.example.shiori.ai", "anthropicAPIKey"] == nil)
        // The extension's store is the shared group: it never finds the key.
        let ext = k.store(place: Self.sharedGroup, legacy: .login, carriesOver: false)
        #expect(ext.read(service: "org.example.shiori.ai", account: "anthropicAPIKey") == .missing)
    }

    @Test func theRealLoginKeychainRoundTripsThroughTheSameCode() {
        let service = "shiori.tests.move." + UUID().uuidString
        defer { _ = SharedKeychain.write("", service: service, account: "token", at: .login) }
        #expect(SharedKeychain.lookup(service: service, account: "token", at: .login) == .missing)
        #expect(SharedKeychain.write("v", service: service, account: "token", at: .login))
        #expect(SharedKeychain.lookup(service: service, account: "token", at: .login) == .found("v"))
        #expect(SharedKeychain.write("", service: service, account: "token", at: .login))
        #expect(SharedKeychain.lookup(service: service, account: "token", at: .login) == .missing)
    }

    // MARK: A delete that reaches both keychains (the Mac)

    @Test func aCarriedOverItemSurvivesADeleteThatReachesBothKeychains() {
        let keychain = FakeKeychain()
        keychain.state.withLock { $0.loginDeleteReachesAll = true }
        keychain[.login, "Nogon", "session"] = "kept"
        let store = keychain.store(place: Self.sharedGroup, legacy: .login, carriesOver: true)
        #expect(store.read(service: "Nogon", account: "session") == .found("kept"))
        #expect(keychain[Self.sharedGroup, "Nogon", "session"] == "kept")
        #expect(keychain[.login, "Nogon", "session"] == nil)
        #expect(store.read(service: "Nogon", account: "session") == .found("kept"))
    }

    @Test func aSaveSurvivesADeleteThatReachesBothKeychains() {
        let keychain = FakeKeychain()
        keychain.state.withLock { $0.loginDeleteReachesAll = true }
        let store = keychain.store(place: Self.sharedGroup, legacy: .login, carriesOver: true)
        #expect(store.save("new", service: "Nogon", account: "session"))
        #expect(store.read(service: "Nogon", account: "session") == .found("new"))
        #expect(store.save("", service: "Nogon", account: "session"))
        #expect(store.read(service: "Nogon", account: "session") == .missing)
    }

    @Test func aRefusedMovePutsTheOldItemBack() {
        let keychain = FakeKeychain()
        keychain[.login, "Nogon", "token"] = "kept"
        keychain.state.withLock { $0.refuseWrites = [Self.sharedGroup] }
        let store = keychain.store(place: Self.sharedGroup, legacy: .login, carriesOver: true)
        #expect(store.read(service: "Nogon", account: "token") == .found("kept"))
        #expect(keychain[.login, "Nogon", "token"] == "kept")
    }
}
