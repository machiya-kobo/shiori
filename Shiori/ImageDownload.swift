import NogonKit
import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// Download in the picture viewer: the picture itself through SearXNG's image
/// proxy (the real .gif, not Giphy's page or a video), under its title
/// (`WebChoices.downloadName`). On iOS the share sheet takes it (Save Image
/// keeps a GIF moving in Photos; Save to Files, Messages, AirDrop); on the Mac
/// it goes to Downloads and Finder shows it.
struct ImageDownloadButton: View {
    let url: URL
    let name: String

    private enum Phase: Equatable { case idle, downloading, done, failed }
    @State private var phase = Phase.idle
    #if os(iOS)
    @State private var shared: SharedFile?
    #endif

    var body: some View {
        Button(title) {
            Task { await download() }
        }
        .disabled(phase == .downloading)
        .onChange(of: url) { phase = .idle }
        #if os(iOS)
        .sheet(item: $shared) { file in
            ActivitySheet(items: [file.url])
                .presentationDetents([.medium, .large])
        }
        #endif
    }

    private var title: String {
        switch phase {
        case .idle: "Download"
        case .downloading: "Downloading…"
        #if os(iOS)
        case .done: "Download"
        #else
        case .done: "Saved to Downloads"
        #endif
        case .failed: "Didn't Download · Try Again"
        }
    }

    private func download() async {
        phase = .downloading
        do {
            let (data, response) = try await NogonClient.defaultSession.data(from: url)
            guard (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false, !data.isEmpty else {
                throw URLError(.badServerResponse)
            }
            #if os(iOS)
            let folder = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let file = folder.appending(path: name)
            try data.write(to: file)
            shared = SharedFile(url: file)
            #else
            let file = Self.freeName(name, in: URL.downloadsDirectory)
            try data.write(to: file, options: .withoutOverwriting)
            NSWorkspace.shared.activateFileViewerSelecting([file])
            #endif
            phase = .done
        } catch {
            phase = .failed
        }
    }

    #if os(macOS)
    /// "name.gif", else "name 2.gif", "name 3.gif"…: never over a file already there.
    static func freeName(_ name: String, in folder: URL) -> URL {
        let base = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        var candidate = folder.appending(path: name)
        var n = 2
        while FileManager.default.fileExists(atPath: candidate.path(percentEncoded: false)) {
            candidate = folder.appending(path: ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
            n += 1
        }
        return candidate
    }
    #endif
}

#if os(iOS)
private struct SharedFile: Identifiable {
    let url: URL
    var id: URL { url }
}

/// The system share sheet for a file already on the device.
private struct ActivitySheet: UIViewControllerRepresentable {
    let items: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
#endif
