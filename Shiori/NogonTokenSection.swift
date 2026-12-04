import NogonKit
import SwiftUI

/// Settings → Safari → Safari Extension Token: Hister's token for this
/// device, when the server has users. It's Safari's extension's credential:
/// an extension can't send the sign-in's session (no `Cookie` header), so
/// it asks the app for this token. The app itself carries it beside the
/// sign-in (Hister reads the session first) and leans on it only when
/// signed out. Hister keeps one token per user (making a new one breaks
/// every device at once), so it's pasted from where it's kept, not made
/// here. The Keychain holds it (`NogonKeychain`). Never shown back.
struct NogonTokenSection: View {
    @Environment(AppState.self) private var app
    @Environment(\.palette) private var palette
    @State private var entry = ""
    @State private var problem: String?

    var body: some View {
        // Only with Hister's users (or a token kept, to remove it): without
        // them Hister asks nothing of the extension.
        if app.histerSignInOffered || app.histerAccount != nil || !app.histerToken.isEmpty {
            section
        }
    }

    private var section: some View {
        Section {
            LabeledContent("Token") {
                SecureField(
                    "Token", text: $entry,
                    prompt: Text(app.histerToken.isEmpty ? "Not Set" : "Saved"))
                    .labelsHidden()
                    .lineLimit(1)
                    .frame(minWidth: 0, maxWidth: .infinity)
                    .multilineTextAlignment(.trailing)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .keyboardType(.asciiCapable)
                    #endif
                    .autocorrectionDisabled()
                    .textStyle(.callout, design: .monospaced)
                    .onSubmit(save)
            }
            HStack {
                Button(app.histerToken.isEmpty ? "Save Token" : "Replace Token", action: save)
                    .disabled(NogonToken.clean(entry) == nil)
                Spacer()
                if !app.histerToken.isEmpty {
                    Button("Remove", role: .destructive) {
                        entry = ""
                        problem = app.setHisterToken("")
                    }
                    .tint(palette.danger)
                }
            }
            .buttonStyle(.borderless)
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle")
                    .textStyle(.footnote)
                    .foregroundStyle(palette.secondaryText)
            }
        } header: {
            Text("Safari Extension Token")
        } footer: {
            Text("Safari's extension saves pages with your Nogon token. Signed in as an administrator, Shiori fills it in; otherwise paste it here once. It goes only to your Nogon.")
        }
    }

    private func save() {
        guard NogonToken.clean(entry) != nil else { return }
        problem = app.setHisterToken(entry)
        if problem == nil { entry = "" }
    }
}
