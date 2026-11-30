import NogonKit
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import PhotosUI
#endif

/// Settings → Appearance → Background, as the web pages' rows: Background
/// (Off, the scenes by group, Your Picture), its Preview, Rain, and Your
/// Picture's Choose… and Remove. This device's own (UserDefaults.standard
/// and Application Support), never the account or Safari's extension. A
/// video of your own is the web's alone for now.
struct BackgroundSection: View {
    @Environment(AppState.self) private var app
    @Environment(\.palette) private var palette
    @State private var choosing = false
    @State private var note: String?
    #if os(iOS)
    @State private var photo: PhotosPickerItem?
    #endif

    /// Your Picture with none kept reads as Off, as on the web.
    private var shown: String {
        app.backgroundScene == Backgrounds.custom && !app.hasBackgroundPicture ? Backgrounds.off : app.backgroundScene
    }

    var body: some View {
        @Bindable var app = app
        Section {
            Picker("Background", selection: Binding(get: { shown }, set: pick)) {
                Text("Off").tag(Backgrounds.off)
                ForEach(Backgrounds.groups, id: \.self) { group in
                    Section(group) {
                        ForEach(Backgrounds.scenes.filter { $0.group == group }) { scene in
                            Text(scene.name).tag(scene.id)
                        }
                    }
                }
                Section(Backgrounds.customGroup) {
                    Text("Your Picture").tag(Backgrounds.custom)
                }
            }
            if shown != Backgrounds.off {
                LabeledContent("Preview") {
                    BackgroundThumb(scene: shown, pictureID: app.backgroundPictureID)
                }
                Toggle("Rain", isOn: $app.backgroundRain)
            }
            LabeledContent("Your Picture") {
                HStack(spacing: 16) {
                    Button(app.hasBackgroundPicture ? "Choose Another…" : "Choose…") { choosing = true }
                    if app.hasBackgroundPicture {
                        Button("Remove", role: .destructive, action: remove)
                            .tint(palette.danger)
                    }
                }
                .buttonStyle(.borderless)
            }
            if let note {
                Text(note).foregroundStyle(palette.danger)
            }
        } header: {
            Text("Background")
        } footer: {
            Text("This device’s own; your picture is never uploaded.")
        }
        .listRowBackground(palette.surface)
        #if os(iOS)
        .photosPicker(isPresented: $choosing, selection: $photo, matching: .images)
        .onChange(of: photo) { _, item in
            guard let item else { return }
            photo = nil
            Task { await keep { try await item.loadTransferable(type: Data.self) } }
        }
        #else
        .fileImporter(isPresented: $choosing, allowedContentTypes: [.image]) { result in
            guard case .success(let url) = result else { return }
            Task {
                await keep {
                    let scoped = url.startAccessingSecurityScopedResource()
                    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                    return try Data(contentsOf: url)
                }
            }
        }
        #endif
    }

    private func pick(_ value: String) {
        note = nil
        // Your Picture with none yet: pick one first (the choice stays until you do).
        if value == Backgrounds.custom, !app.hasBackgroundPicture {
            choosing = true
            return
        }
        app.backgroundScene = value
    }

    /// A picked picture: scaled and kept, then shown.
    private func keep(_ read: () async throws -> Data?) async {
        note = nil
        guard let data = try? await read() else {
            note = "Shiori can’t read that picture."
            return
        }
        let picture = BackgroundPicture.shared
        let saved = await Task.detached(priority: .userInitiated) { (try? picture.save(data)) ?? false }.value
        guard saved else {
            note = "Shiori can’t read that picture."
            return
        }
        app.hasBackgroundPicture = true
        app.backgroundPictureID += 1
        app.backgroundScene = Backgrounds.custom
    }

    private func remove() {
        BackgroundPicture.shared.remove()
        app.hasBackgroundPicture = false
        app.backgroundPictureID += 1
        if app.backgroundScene == Backgrounds.custom { app.backgroundScene = Backgrounds.off }
    }
}

/// The chosen scene's preview (the web's own, assets/backgrounds/), or your picture.
private struct BackgroundThumb: View {
    let scene: String
    let pictureID: Int
    @Environment(\.palette) private var palette
    @State private var image: Image?

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        Color(red: 0x1A / 255, green: 0x1B / 255, blue: 0x26 / 255)
            .overlay { image?.resizable().scaledToFill() }
            .frame(width: 168, height: 70)
            .clipShape(shape)
            .overlay(shape.strokeBorder(palette.secondaryText.opacity(0.25)))
            .accessibilityHidden(true)
            .task(id: "\(scene)-\(pictureID)") {
                let file = scene == Backgrounds.custom
                    ? BackgroundPicture.shared.file
                    : Bundle.main.url(forResource: "bg-\(scene)", withExtension: "jpg", subdirectory: "backgrounds")
                let data = await Task.detached(priority: .utility) { file.flatMap { try? Data(contentsOf: $0) } }.value
                #if os(macOS)
                image = data.flatMap(NSImage.init(data:)).map(Image.init(nsImage:))
                #else
                image = data.flatMap(UIImage.init(data:)).map(Image.init(uiImage:))
                #endif
            }
    }
}
