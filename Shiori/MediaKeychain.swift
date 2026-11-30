import Foundation
import NogonKit

/// The media services' tokens (Settings → Search → Media; docs/media.md), in
/// the Keychain: one service, one account per media service. AIKeychain's
/// rules: the app's own items (`SharedKeychain.app`; on the Mac with the
/// build's keychain groups the data-protection keychain, a token in the
/// login keychain moving there the first time it's read, else the login
/// keychain), `AfterFirstUnlockThisDeviceOnly`, never synced, never logged,
/// never in a URL. Only the app uses them: Safari's extension has no Media.
nonisolated enum MediaKeychain {
    /// "<app id>.media", derived from the app's bundle ID (`ShioriID.app`).
    static let service = ShioriID.app + ".media"

    static func read(_ media: MediaService) -> String {
        SharedKeychain.app.read(service: service, account: media.rawValue).value
    }

    /// Saves a token, or deletes it when empty. Update-then-add.
    @discardableResult
    static func save(_ raw: String, for media: MediaService) -> Bool {
        SharedKeychain.app.save(raw, service: service, account: media.rawValue)
    }
}
