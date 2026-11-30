import Foundation
import NogonKit
import Testing

/// The app's checks before anything about a page goes to Hister: a private
/// vault's note and a file never, the Library's `*` never remembered.
extension SharedVaultState {
struct NogonGuardTests {
    static let work = "https://kura.example/v/work/n/plan"
    static let file = "file:///home/user/notes.txt"
    static let page = "https://example.com/post"
    static let note = "https://kura.example/n/garden"

    private func stored(_ url: String) -> StoredPage {
        StoredPage(url: url, title: "Title", domain: "example.com", label: "", added: .now, updated: .now,
                   faviconKey: "", snippetHTML: "")
    }

    @Test func rememberWhatYouOpenSkipsPrivateNotesFilesAndBrowsing() {
        Notes.useVaults([])
        #expect(NogonGuard.mayRecordOpened(url: Self.page, query: "rust"))
        #expect(NogonGuard.mayRecordOpened(url: Self.note, query: "garden"))
        #expect(!NogonGuard.mayRecordOpened(url: Self.work, query: "plan"))
        #expect(!NogonGuard.mayRecordOpened(url: "https://kura.example/v/%77ork/n/plan", query: "plan"))
        #expect(!NogonGuard.mayRecordOpened(url: Self.file, query: "notes"))
        #expect(!NogonGuard.mayRecordOpened(url: Self.page, query: "*"))
        #expect(!NogonGuard.mayRecordOpened(url: Self.page, query: "  "))
    }

    @Test func labelsNeverGoToAPrivateNoteOrAFile() {
        Notes.useVaults([])
        #expect(NogonGuard.mayLabel(url: Self.page))
        #expect(!NogonGuard.mayLabel(url: Self.work))
        #expect(!NogonGuard.mayLabel(url: Self.file))
    }

    @Test func anExportLeavesPrivateNotesOut() {
        Notes.useVaults([])
        let pages = [Self.page, Self.work, Self.note, "https://kura.example/v/team/f/folder"].map(stored)
        #expect(NogonGuard.exportable(pages).map(\.url) == [Self.page, Self.note])
    }
}
}
