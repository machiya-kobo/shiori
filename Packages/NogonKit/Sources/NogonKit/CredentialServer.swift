import Foundation

/// Which server this device's Nogon sign-in and token belong to
/// (docs/signing-in.md): the one they were made for, by origin (scheme,
/// host and port). Another server never gets them.
public enum CredentialServer {
    /// Whether going from the server the credentials are kept for to
    /// `server` leaves it, so they must be forgotten first. An address
    /// that's empty or half typed leaves nothing (no request goes there),
    /// and the kept server still stands for the next one.
    public static func leaves(kept: String, for server: String) -> Bool {
        guard let from = origin(kept), let to = origin(server) else { return false }
        return from != to
    }

    /// Whether `server` is one to keep credentials for from now on.
    public static func isServer(_ server: String) -> Bool { origin(server) != nil }

    /// Of any address `NogonClient` would send to: one with a user name in
    /// it names a server too (`Machiya.origin` alone takes it for none).
    private static func origin(_ server: String) -> String? {
        guard let base = NogonClient(serverURL: server)?.baseURL,
            var components = URLComponents(url: base, resolvingAgainstBaseURL: true)
        else { return nil }
        components.user = nil
        components.password = nil
        return components.url.flatMap(Machiya.origin(of:))
    }
}
