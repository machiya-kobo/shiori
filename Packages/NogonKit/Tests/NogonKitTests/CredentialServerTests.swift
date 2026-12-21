import Testing

@testable import NogonKit

struct CredentialServerTests {
    @Test func anotherHostPortOrSchemeLeaves() {
        for server in [
            "https://other.example/", "https://nogon.example:8443/", "http://nogon.example/", "https://nogon.example.evil.example/",
            "https://sub.nogon.example/", "https://user:pw@other.example/", "https://nogon.example@other.example/",
        ] {
            #expect(CredentialServer.leaves(kept: "https://nogon.example/", for: server), "\(server)")
        }
    }

    @Test func theSameServerHoweverItsWrittenStays() {
        for server in ["https://nogon.example", "https://NOGON.example/", "https://nogon.example:443/", " https://nogon.example/ ", "https://nogon.example/path/", "https://user:pw@nogon.example/"] {
            #expect(!CredentialServer.leaves(kept: "https://nogon.example/", for: server), "\(server)")
        }
    }

    @Test func anEmptyOrHalfTypedAddressLeavesNothingAndIsNotKept() {
        for server in ["", " ", "https://", "nogon", "ftp://other.example/"] {
            #expect(!CredentialServer.leaves(kept: "https://nogon.example/", for: server), "\(server)")
            #expect(!CredentialServer.isServer(server), "\(server)")
        }
        // Whatever the client would send to is a server here, so nothing slips between the two.
        for server in ["https://user:pw@other.example/", "https://other.example:99/x", "HTTP://other.example", "https://[::1]:4433/"] {
            #expect(NogonClient(serverURL: server) != nil && CredentialServer.isServer(server), "\(server)")
        }
        // Cleared, then another: the kept one is still the first.
        #expect(CredentialServer.leaves(kept: "https://nogon.example/", for: "https://other.example/"))
        // Nothing kept yet (a first set-up).
        #expect(!CredentialServer.leaves(kept: "", for: "https://nogon.example/"))
    }
}
