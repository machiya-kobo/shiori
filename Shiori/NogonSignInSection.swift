import AuthenticationServices
import NogonKit
import SwiftUI
#if os(iOS)
import UIKit
#endif

/// Settings → Account → Sign in to Hister (docs/signing-in.md): for a Hister
/// with users. Inert until then: shown only while the sign-in helper on
/// Hister's host says Hister has users (`NogonAccount.available`), or
/// while this device is signed in. Two ways in: the name and password
/// (Hister's own login, traded with the helper for an id), or the
/// helper's sign-in page in a private browser session (its other ways in,
/// such as the tailnet's sign-in provider). Sign Out ends the session
/// everywhere, through the helper.
struct NogonSignInSection: View {
    @Environment(AppState.self) private var app
    @Environment(\.palette) private var palette
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var username = ""
    @State private var password = ""
    @State private var working = false
    @State private var problem: String?
    /// Saved Password and the name and password, shown under Tailscale on request.
    @State private var otherWays = false
    /// The server's answer about this device's session (nil: not asked yet).
    @State private var stillSignedIn: Bool?

    /// The device's name on the helper's sessions page.
    static var deviceLabel: String {
        #if os(iOS)
        "Shiori on \(UIDevice.current.model)"
        #else
        "Shiori on Mac"
        #endif
    }

    var body: some View {
        // AppState checks whether to offer it (`histerSignInOffered`): a
        // `.task` here would never run while this is empty.
        if app.histerAccount != nil || app.histerSignInOffered {
            section
                .task(id: app.serverURL) { await check() }
        }
    }

    private var section: some View {
        Section {
            if let account = app.histerAccount {
                LabeledContent("Signed In As") {
                    Text(account.username.isEmpty ? "You" : account.username)
                        .foregroundStyle(palette.secondaryText)
                }
                if stillSignedIn == false {
                    Label("Nogon signed this device out. Sign out here, then sign in again.", systemImage: "exclamationmark.triangle")
                        .textStyle(.footnote)
                        .foregroundStyle(palette.secondaryText)
                }
                HStack {
                    Button("Sign Out", role: .destructive) {
                        working = true
                        Task {
                            await app.signOutOfHister()
                            working = false
                            stillSignedIn = nil
                        }
                    }
                    .tint(palette.danger)
                    .disabled(working)
                    if working { ProgressView().controlSize(.small) }
                }
            } else {
                // The tailnet's sign-in (Hister's OIDC provider), when it has
                // one: one tap, no form, and the only way shown; the others
                // wait under Other Ways to Sign In.
                let tailscale = app.histerOAuthProviders.contains("oidc")
                if tailscale {
                    HStack {
                        Button("Sign In with Tailscale", systemImage: "network") { signInWithBrowser(provider: "oidc") }
                            .disabled(working)
                        if working { ProgressView().controlSize(.small) }
                    }
                    Button(otherWays ? "Fewer Ways to Sign In" : "Other Ways to Sign In…") { otherWays.toggle() }
                        .foregroundStyle(palette.secondaryText)
                }
                if !tailscale || otherWays {
                    // The sign-in helper's page in a Safari sheet, where
                    // Safari's AutoFill (Passwords, Bitwarden) offers the saved
                    // login for Nogon's host. The fields below get the same
                    // offer only in a build with Associated Domains for that
                    // host (SHIORI_WEBCREDENTIALS_HOSTS, docs/signing-in.md);
                    // a public build has none, so the page stays.
                    Button("Sign In with Saved Password…", systemImage: "key.fill") { signInWithBrowser() }
                        .disabled(working)
                    // AutoFill reads the two content types: the saved login
                    // for Nogon's host is offered here, and after a sign-in
                    // the system may offer to save a new one.
                    TextField("Name", text: $username, prompt: Text("Name"))
                        .textContentType(.username)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                        .autocorrectionDisabled()
                    SecureField("Password", text: $password, prompt: Text("Password"))
                        .textContentType(.password)
                        .onSubmit(signInWithPassword)
                        // Emptied only once the field has gone: iOS reads the
                        // name and password as the fields leave, to offer to
                        // save them, and an empty one is never offered.
                        .onDisappear { password = "" }
                    HStack {
                        Button("Sign In", action: signInWithPassword)
                            .disabled(working || username.trimmingCharacters(in: .whitespaces).isEmpty || password.isEmpty)
                        if working && !tailscale { ProgressView().controlSize(.small) }
                    }
                }
            }
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle")
                    .textStyle(.footnote)
                    .foregroundStyle(palette.secondaryText)
            }
        } header: {
            Text("Sign in to Nogon")
        } footer: {
            Text("Sign in once on this device for Nogon, Kura and Konbini. It stays in this device's Keychain.")
        }
        .buttonStyle(.borderless)
    }

    /// Whether to offer sign-in again, and whether this device's session still holds.
    private func check() async {
        await app.checkHisterSignIn()
        guard let server = app.client?.baseURL else { return }
        if let account = app.histerAccount {
            // nil when Hister can't say (out of reach), false when it says the session is gone.
            do {
                stillSignedIn = try await NogonAccount.username(server: server, hister: account.session) != nil
            } catch {
                stillSignedIn = nil
            }
        }
    }

    private func signInWithPassword() {
        guard !working, let server = app.client?.baseURL, !password.isEmpty else { return }
        working = true
        problem = nil
        let name = username.trimmingCharacters(in: .whitespaces)
        Task {
            do {
                let signedIn = try await NogonAccount.signIn(
                    server: server, username: name, password: password, label: Self.deviceLabel)
                problem = app.keepHisterSignIn(signedIn)
                if problem == nil {
                    // The fields leave with the password still in them (the
                    // save offer reads it then); `onDisappear` empties it.
                    stillSignedIn = true
                } else {
                    password = ""
                }
            } catch {
                problem = (error as? NogonAccount.SignInError ?? .unavailable).message
                password = ""
            }
            working = false
        }
    }

    private func signInWithBrowser(provider: String? = nil) {
        guard !working, let server = app.client?.baseURL else { return }
        working = true
        problem = nil
        Task {
            defer { working = false }
            let callback: URL
            do {
                // A private browser session: the app's Hister session is its
                // own, never Safari's.
                callback = try await webAuthenticationSession.authenticate(
                    using: NogonAccount.browserSignInURL(server: server, provider: provider),
                    callbackURLScheme: NogonAccount.callbackScheme,
                    preferredBrowserSession: .ephemeral)
            } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
                return
            } catch {
                problem = NogonAccount.SignInError.unavailable.message
                return
            }
            do {
                let signedIn = try await NogonAccount.finishBrowserSignIn(server: server, callback: callback)
                problem = app.keepHisterSignIn(signedIn)
                if problem == nil { stillSignedIn = true }
            } catch {
                problem = (error as? NogonAccount.SignInError ?? .unavailable).message
            }
        }
    }
}
