import Foundation
import Testing

@testable import NogonKit

/// Signing in to Hister from the apps, against stubs only (never a live Hister).
@Suite(.serialized)
struct NogonAccountTests {
    static let host = "account.example"
    static let server = URL(string: "https://account.example/")!
    static let S = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde"   // 43 characters
    static let sid = "mhs_" + "Z".repeat43
    let session: URLSession

    init() {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        session = URLSession(configuration: config)
        StubProtocol.reset(Self.host)
    }

    var requests: [URLRequest] { StubProtocol.requests(Self.host) }

    @Test func valuesAreChecked() {
        #expect(NogonAccount.session(Self.S) == Self.S)
        #expect(NogonAccount.session("short") == nil)
        #expect(NogonAccount.session(Self.S + "x") == nil)
        #expect(NogonAccount.session(String(Self.S.dropLast()) + "=") == nil)
        #expect(NogonAccount.sessionID(Self.sid) == Self.sid)
        #expect(NogonAccount.sessionID("mch_" + String(Self.sid.dropFirst(4))) == nil)
        #expect(NogonAccount.sessionID(Self.S) == nil)
    }

    @Test func theBrowserFlowsAnswerIsReadFromTheFragment() {
        let url = URL(string: "shiori://signed-in#sid=\(Self.sid)&hister=\(Self.S)")!
        #expect(NogonAccount.callback(url)?.sessionID == Self.sid)
        #expect(NogonAccount.callback(url)?.session == Self.S)
        #expect(NogonAccount.callback(URL(string: "shiori://signed-in?sid=\(Self.sid)&hister=\(Self.S)")!) == nil)
        #expect(NogonAccount.callback(URL(string: "evil://signed-in#sid=\(Self.sid)&hister=\(Self.S)")!) == nil)
        #expect(NogonAccount.callback(URL(string: "shiori://signed-in#sid=nope&hister=\(Self.S)")!) == nil)
        // nogon-login 0.9.0 names the session "nogon"; it wins over the old "hister", which a helper before it sends alone.
        let other = String(repeating: "N", count: 43)
        #expect(NogonAccount.callback(URL(string: "shiori://signed-in#sid=\(Self.sid)&nogon=\(Self.S)")!)?.session == Self.S)
        #expect(NogonAccount.callback(URL(string: "shiori://signed-in#sid=\(Self.sid)&hister=\(other)&nogon=\(Self.S)")!)?.session == Self.S)
        let start = NogonAccount.browserSignInURL(server: Self.server).absoluteString
        #expect(start == "https://account.example/machiya/signin?app=1&return=shiori://signed-in")
        #expect(NogonAccount.browserSignInURL(server: Self.server, provider: "oidc").absoluteString
            == "https://account.example/machiya/signin?app=1&return=shiori://signed-in&provider=oidc")
        #expect(NogonAccount.browserSignInURL(server: Self.server, provider: "evil&x=1").absoluteString == start)
    }

    @Test func availableOnlyWhenTheHelperSaysHisterHasUsers() async {
        for (status, body, want) in [
            (200, #"{"ok":true,"hister":"ok"}"#, true),
            (200, #"{"ok":true,"hister":"user-handling-off"}"#, false),
            (200, #"{"ok":true,"hister":"down"}"#, false),
            // nogon-login 0.8.0 names it "nogon" beside "hister", and it wins.
            (200, #"{"ok":true,"nogon":"ok","hister":"ok"}"#, true),
            (200, #"{"ok":true,"nogon":"ok"}"#, true),
            (200, #"{"ok":true,"nogon":"down","hister":"ok"}"#, false),
            (404, "not found", false),
        ] {
            StubProtocol.handle(Self.host) { _ in (status, Data(body.utf8)) }
            #expect(await NogonAccount.available(server: Self.server, session: session) == want)
        }
    }

    @Test func aPasswordSignInTradesTheSessionForAnId() async throws {
        StubProtocol.headers(Self.host, ["Set-Cookie": "hister=\(Self.S); Path=/; HttpOnly; Secure"])
        StubProtocol.handle(Self.host) { request in
            switch request.url?.path() {
            case "/api/login": (200, Data(#"{"username":"alex"}"#.utf8))
            case "/machiya/api/app-session": (200, Data(#"{"sid":"\#(Self.sid)","username":"alex","user_id":1}"#.utf8))
            default: (404, Data())
            }
        }
        let signedIn = try await NogonAccount.signIn(server: Self.server, username: "alex", password: "pw", label: "iPhone", session: session)
        #expect(signedIn == NogonAccount.SignedIn(session: Self.S, sessionID: Self.sid, username: "alex"))
        let login = try #require(requests.first)
        #expect(login.value(forHTTPHeaderField: "Origin") == "nogon://")
        #expect(login.httpMethod == "POST")
        let trade = try #require(requests.last)
        let body = try JSONSerialization.jsonObject(with: trade.httpBody ?? Data()) as? [String: String]
        #expect(body == ["nogon": Self.S, "label": "iPhone"])
        #expect(trade.value(forHTTPHeaderField: "Cookie") == nil)
    }

    @Test func wrongPasswordAndPasswordOff() async {
        StubProtocol.handle(Self.host) { _ in (401, Data("invalid credentials".utf8)) }
        await #expect(throws: NogonAccount.SignInError.invalidCredentials) {
            try await NogonAccount.signIn(server: Self.server, username: "a", password: "b", label: "", session: session)
        }
        StubProtocol.handle(Self.host) { _ in (403, Data()) }
        await #expect(throws: NogonAccount.SignInError.passwordOff) {
            try await NogonAccount.signIn(server: Self.server, username: "a", password: "b", label: "", session: session)
        }
    }

    @Test func aSessionTheHelperWontTakeIsLoggedOut() async throws {
        StubProtocol.headers(Self.host, ["Set-Cookie": "hister=\(Self.S); Path=/"])
        StubProtocol.handle(Self.host) { request in
            request.url?.path() == "/api/login" ? (200, Data("{}".utf8)) : (503, Data(#"{"error":"sign-in is unavailable"}"#.utf8))
        }
        await #expect(throws: NogonAccount.SignInError.unavailable) {
            try await NogonAccount.signIn(server: Self.server, username: "a", password: "b", label: "", session: session)
        }
        let logout = try #require(requests.last)
        #expect(logout.url?.path() == "/api/logout")
        #expect(logout.value(forHTTPHeaderField: "Cookie") == "hister=\(Self.S)")
    }

    @Test func theProvidersComeFromHistersConfig() async {
        StubProtocol.handle(Self.host) { _ in (200, Data(#"{"oauthProviders":["oidc"],"semanticEnabled":false}"#.utf8)) }
        #expect(await NogonAccount.oauthProviders(server: Self.server, session: session) == ["oidc"])
        StubProtocol.handle(Self.host) { _ in (200, Data(#"{"semanticEnabled":false}"#.utf8)) }
        #expect(await NogonAccount.oauthProviders(server: Self.server, session: session) == [])
        StubProtocol.handle(Self.host) { _ in (403, Data()) }
        #expect(await NogonAccount.oauthProviders(server: Self.server, session: session) == [])
    }

    @Test func signOutGoesThroughTheHelperWithTheId() async throws {
        StubProtocol.handle(Self.host) { _ in (204, Data()) }
        await NogonAccount.signOut(server: Self.server, sessionID: Self.sid, session: session)
        let request = try #require(requests.first)
        #expect(request.url?.path() == "/machiya/signout")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer \(Self.sid)")
    }

    @Test func anAdministratorsOwnTokenIsReadNeverReplaced() async {
        let token = "nogon-token-0123456789"
        StubProtocol.handle(Self.host) { request in
            switch request.url?.path {
            case "/api/profile": (200, Data(#"{"user_id":7,"username":"owner","is_admin":true,"revision":3}"#.utf8))
            case "/api/users/7/token": (200, Data(#"{"token":"\#(token)"}"#.utf8))
            default: (404, Data())
            }
        }
        let got = await NogonAccount.accessToken(server: Self.server, hister: Self.S, session: session)
        #expect(got == token)
        #expect(requests.map { $0.url?.path } == ["/api/profile", "/api/users/7/token"])
        for request in requests {
            #expect(request.httpMethod == "GET")   // a POST would make a new token and break every other device
            #expect(request.value(forHTTPHeaderField: "Cookie") == "hister=\(Self.S)")
            #expect(request.value(forHTTPHeaderField: "Origin") == "nogon://")
        }
    }

    @Test func noTokenForAnyoneElseOrOnAnyOtherAnswer() async {
        for (profile, tokenReply) in [
            ((200, #"{"user_id":7,"username":"someone","is_admin":false,"revision":1}"#), (200, #"{"token":"nogon-token-0123456789"}"#)),
            ((403, ""), (200, #"{"token":"nogon-token-0123456789"}"#)),
            ((200, #"{"user_id":7,"is_admin":true}"#), (403, #"{"error":"admin_required"}"#)),
            ((200, #"{"user_id":7,"is_admin":true}"#), (200, #"{"token":"has spaces in it"}"#)),
            ((200, #"{"user_id":0,"is_admin":true}"#), (200, #"{"token":"nogon-token-0123456789"}"#)),
        ] {
            StubProtocol.reset(Self.host)
            StubProtocol.handle(Self.host) { request in
                let (status, body) = request.url?.path == "/api/profile" ? profile : tokenReply
                return (status, Data(body.utf8))
            }
            #expect(await NogonAccount.accessToken(server: Self.server, hister: Self.S, session: session) == nil)
        }
        // Not an administrator: the token is never even asked for.
        StubProtocol.reset(Self.host)
        StubProtocol.handle(Self.host) { _ in (200, Data(#"{"user_id":7,"is_admin":false}"#.utf8)) }
        _ = await NogonAccount.accessToken(server: Self.server, hister: Self.S, session: session)
        #expect(requests.map { $0.url?.path } == ["/api/profile"])
    }

    @Test func theClientSendsTheSessionAndHearsASignOut() async throws {
        StubProtocol.handle(Self.host) { _ in (403, Data()) }
        let client = try #require(NogonClient(serverURL: "https://\(Self.host)", histerSession: Self.S, session: session))
        #expect(client.sendsSession)
        await #expect(throws: NogonError.signedOut) { try await client.search("x") }
        #expect(requests.first?.value(forHTTPHeaderField: "Cookie") == "hister=\(Self.S)")
        let none = try #require(NogonClient(serverURL: "https://\(Self.host)", histerSession: "nope", session: session))
        #expect(!none.sendsSession)
    }

    @Test func theRoomsGetTheIdAsABearer() throws {
        let signIn = try #require(MachiyaSignIn(sessionID: Self.sid, rooms: ["https://kura.example"]))
        let request = signIn.authorize(URLRequest(url: URL(string: "https://kura.example/api/search")!))
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer \(Self.sid)")
        let elsewhere = signIn.authorize(URLRequest(url: URL(string: "https://hister.example/search")!))
        #expect(elsewhere.value(forHTTPHeaderField: "Authorization") == nil)
        #expect(MachiyaSignIn(sessionID: "mch_abcdefgh", rooms: []) == nil)
    }
}

private extension String {
    var repeat43: String { String(repeating: self, count: 43) }
}

/// Against a throwaway Hister with users (never the live one: a login
/// writes a session): HISTER_USERS_URL, HISTER_USERS_NAME and
/// HISTER_USERS_PASSWORD. Skipped without them.
@Suite(.enabled(if: ProcessInfo.processInfo.environment["HISTER_USERS_URL"] != nil))
struct NogonUsersLiveTests {
    let env = ProcessInfo.processInfo.environment

    @Test func passwordLoginProfileAndASignedInSearch() async throws {
        let server = try #require(URL(string: env["HISTER_USERS_URL"] ?? ""))
        let hister = try await NogonAccount.login(
            server: server, username: env["HISTER_USERS_NAME"] ?? "", password: env["HISTER_USERS_PASSWORD"] ?? "",
            session: NogonClient.defaultSession)
        #expect(NogonAccount.session(hister) == hister)
        #expect(try await NogonAccount.username(server: server, hister: hister) == env["HISTER_USERS_NAME"])
        let signedIn = try #require(NogonClient(serverURL: server.absoluteString, histerSession: hister))
        _ = try await signedIn.search("*", limit: 1)
        let anonymous = try #require(NogonClient(serverURL: server.absoluteString))
        await #expect(throws: NogonError.signedOut) { try await anonymous.search("*", limit: 1) }
        await NogonAccount.logout(server: server, hister: hister, session: NogonClient.defaultSession)
        #expect(try await NogonAccount.username(server: server, hister: hister) == nil)
        // The user's token (HISTER_USERS_TOKEN, optional) works on its own.
        if let token = env["HISTER_USERS_TOKEN"] {
            let byToken = try #require(NogonClient(serverURL: server.absoluteString, token: token))
            _ = try await byToken.search("*", limit: 1)
        }
        await #expect(throws: NogonAccount.SignInError.invalidCredentials) {
            _ = try await NogonAccount.login(server: server, username: "nobody", password: "wrong", session: NogonClient.defaultSession)
        }
    }
}

/// What the rooms get: the same cases as machiya.test.mjs's.
struct RoomCredentialsTests {
    static let rooms = ["https://kura.example"]
    static let hister = "ABCDEFGHJKLMNPQRSTUVWXYZ23"
    static let identity = "mch_q9xa_" + String(repeating: "A", count: 43)
    static let sid = "mhs_" + String(repeating: "Z", count: 43)

    func headers(_ signIn: MachiyaSignIn?, _ url: String = "https://kura.example/api/search") -> (String?, String?) {
        let request = signIn?.authorize(URLRequest(url: URL(string: url)!)) ?? URLRequest(url: URL(string: url)!)
        return (request.value(forHTTPHeaderField: "Authorization"), request.value(forHTTPHeaderField: "X-Access-Token"))
    }

    @Test func theRoomsNeverGetHistersToken() throws {
        let signIn = try #require(MachiyaSignIn(token: Self.identity, rooms: Self.rooms))
        #expect(headers(signIn) == ("Bearer \(Self.identity)", nil))
        #expect(headers(signIn, "https://hister.example/search") == (nil, nil))
        // Hister's token isn't a room's credential.
        #expect(MachiyaSignIn(token: Self.hister, rooms: Self.rooms) == nil)
        // One a request carried already is taken off.
        var request = URLRequest(url: URL(string: "https://kura.example/")!)
        request.setValue(Self.hister, forHTTPHeaderField: "X-Access-Token")
        #expect(signIn.authorize(request).value(forHTTPHeaderField: "X-Access-Token") == nil)
    }

    @Test func aSignedInDeviceSendsItsIdAlone() throws {
        let signIn = try #require(MachiyaSignIn(sessionID: Self.sid, rooms: Self.rooms))
        #expect(headers(signIn) == ("Bearer \(Self.sid)", nil))
    }

    @Test func aRedirectElsewhereDropsBoth() {
        var original = URLRequest(url: URL(string: "https://kura.example/a")!)
        original.setValue("Bearer \(Self.identity)", forHTTPHeaderField: "Authorization")
        original.setValue(Self.hister, forHTTPHeaderField: "X-Access-Token")
        var next = original
        next.url = URL(string: "https://evil.example/b")
        let out = Machiya.redirected(next, from: original, rooms: Self.rooms)
        #expect(out.value(forHTTPHeaderField: "Authorization") == nil)
        #expect(out.value(forHTTPHeaderField: "X-Access-Token") == nil)
    }
}
