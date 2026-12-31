// Copyright (c) 2026. Licensed under AGPLv3.
import UIKit
import UniformTypeIdentifiers

/// "Open Keep" in the share sheet: keeps the shared text or link in ShareInbox and says so. The app
/// makes it a note the next time it's open (ShareIntentPlugin), because an extension can't open the
/// app, and can't open the notes database while App Lock is on.
@objc(ShareViewController)
final class ShareViewController: UIViewController {
    private let text = ShareText()
    private var started = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // Also called when the message below closes.
        guard !started else { return }
        started = true
        Task { await save() }
    }

    private func save() async {
        let shared = await readShared()
        guard !shared.title.isEmpty || !shared.text.isEmpty || !shared.url.isEmpty else {
            show(text("Couldn't save to Open Keep"), text("There was no text or link to save."), closesItself: false)
            return
        }
        do {
            try ShareInbox.add(title: shared.title, text: shared.text, url: shared.url)
            show(text("Saved to Open Keep"), text("It will be in your notes when you next open the app."), closesItself: true)
        } catch {
            show(text("Couldn't save to Open Keep"), text("Please try again."), closesItself: false)
        }
    }

    // MARK: - Reading what was shared

    private struct Shared {
        var title = ""
        var text = ""
        var url = ""
    }

    /// Apps fill these in differently. Safari sends the address as an attachment and the page's
    /// title as the item's text; others attach the text, or send only the item's text.
    /// buildSharedNote in share-intent.ts then tidies it up.
    private func readShared() async -> Shared {
        var shared = Shared()
        var texts: [String] = []
        var captions: [String] = []

        for case let item as NSExtensionItem in extensionContext?.inputItems ?? [] {
            if shared.title.isEmpty { shared.title = trimmed(item.attributedTitle?.string) }
            let caption = trimmed(item.attributedContentText?.string)
            if !caption.isEmpty { captions.append(caption) }

            for provider in item.attachments ?? [] {
                // A link can also be offered as text, so look for the link first.
                if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                   let url = await loadURL(provider) {
                    if shared.url.isEmpty { shared.url = url }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    let part = trimmed(await loadText(provider))
                    if !part.isEmpty, !texts.contains(part) { texts.append(part) }
                }
            }
        }

        shared.text = texts.joined(separator: "\n\n")
        // The items' own text can repeat what was attached. If it doesn't, keep it too: beside a link
        // or other text, one short line is the page's title.
        let caption = captions.joined(separator: "\n\n")
        if !caption.isEmpty, caption != shared.url, caption != shared.title, !shared.text.contains(caption) {
            let hasMore = !shared.text.isEmpty || !shared.url.isEmpty
            if hasMore, shared.title.isEmpty, !caption.contains("\n"), caption.count <= 300 {
                shared.title = caption
            } else {
                shared.text = shared.text.isEmpty ? caption : caption + "\n\n" + shared.text
            }
        }
        return shared
    }

    private func trimmed(_ value: String?) -> String {
        (value ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func loadURL(_ provider: NSItemProvider) async -> String? {
        let item = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier)
        let url = (item as? URL) ?? (item as? Data).flatMap { URL(dataRepresentation: $0, relativeTo: nil) }
        // A shared file is a URL too, but its address means nothing in a note.
        guard let url, !url.isFileURL else { return nil }
        return url.absoluteString
    }

    private func loadText(_ provider: NSItemProvider) async -> String? {
        let item = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier)
        if let string = item as? String { return string }
        if let attributed = item as? NSAttributedString { return attributed.string }
        if let data = item as? Data { return String(data: data, encoding: .utf8) }
        if let file = item as? URL, file.isFileURL { return try? String(contentsOf: file, encoding: .utf8) }
        return nil
    }

    // MARK: - Telling the user

    private func show(_ title: String, _ message: String, closesItself: Bool) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: text("OK"), style: .default) { [weak self] _ in self?.close() })
        present(alert, animated: true)

        // VoiceOver needs longer to read it out, so there it waits for OK.
        guard closesItself, !UIAccessibility.isVoiceOverRunning else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self, weak alert] in
            guard let self, let alert, alert.presentingViewController != nil, !alert.isBeingDismissed else { return }
            alert.dismiss(animated: true) { self.close() }
        }
    }

    private func close() {
        extensionContext?.completeRequest(returningItems: nil)
    }
}
