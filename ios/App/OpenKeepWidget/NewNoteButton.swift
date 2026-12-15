import SwiftUI
import WidgetKit

/// The + button in the bottom corner of the Note Collection and Single Note
/// widgets, like Google Keep's: it opens a new note (openkeep://new-text, the
/// New Note widget's link). Put it in an overlay(alignment: .bottomTrailing).
/// Android's is NewNoteButton in WidgetNewNoteButton.kt; keep them alike.
struct NewNoteButton: View {
    /// The app's language, for the button's spoken name.
    let text: AppText

    // Spelt out: the private property below would make the synthesized one fileprivate.
    init(text: AppText) {
        self.text = text
    }
    // iOS 18's tinted home screen draws everything in one tint by opacity, so a
    // solid fill would hide the plus. Outside full colour, keep only the outline.
    @Environment(\.widgetRenderingMode) private var renderingMode

    var body: some View {
        Link(destination: URL(string: "openkeep://new-text")!) {
            Image(systemName: "plus")
                .font(.system(size: 20, weight: .semibold))
                .foregroundColor(WidgetPalette.fabIcon)
                .frame(width: 44, height: 44)
                // The app's + button: brand-container, 16pt corners on 56pt (scaled here).
                .background(
                    RoundedRectangle(cornerRadius: 13, style: .continuous)
                        .fill(renderingMode == .fullColor ? WidgetPalette.fab : Color.clear)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 13, style: .continuous)
                        .strokeBorder(renderingMode == .fullColor ? Color.clear : WidgetPalette.cardStroke, lineWidth: 1)
                )
        }
        .accessibilityLabel(text("New note"))
    }
}
