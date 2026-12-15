import WidgetKit
import SwiftUI

struct NewNoteWidgetEntry: TimelineEntry {
    let date: Date
    /// The app's language, read when the entry is made.
    var text = AppText.current
}

struct NewNoteWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> NewNoteWidgetEntry {
        NewNoteWidgetEntry(date: Date())
    }

    func getSnapshot(in context: Context, completion: @escaping (NewNoteWidgetEntry) -> Void) {
        completion(NewNoteWidgetEntry(date: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NewNoteWidgetEntry>) -> Void) {
        let entry = NewNoteWidgetEntry(date: Date())
        // No refresh needed — the widget is purely a launcher
        let timeline = Timeline(entries: [entry], policy: .never)
        completion(timeline)
    }
}

struct NewNoteWidgetEntryView: View {
    var entry: NewNoteWidgetEntry

    var body: some View {
        HStack(spacing: 0) {
            // New Text Note
            Link(destination: URL(string: "openkeep://new-text")!) {
                VStack(spacing: 4) {
                    Image(systemName: "plus")
                        .font(.system(size: 24, weight: .medium))
                        .foregroundColor(WidgetPalette.icon)
                    Text(entry.text("New Note"))
                        .font(.system(size: 11, weight: .medium))
                        .foregroundColor(WidgetPalette.textSecondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            // Divider
            Rectangle()
                .fill(WidgetPalette.divider)
                .frame(width: 1)
                .padding(.vertical, 16)

            // New List Note
            Link(destination: URL(string: "openkeep://new-list")!) {
                VStack(spacing: 4) {
                    Image(systemName: "checkmark.square")
                        .font(.system(size: 24, weight: .medium))
                        .foregroundColor(WidgetPalette.icon)
                    Text(entry.text("New List"))
                        .font(.system(size: 11, weight: .medium))
                        .foregroundColor(WidgetPalette.textSecondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .padding(8)
        .containerBackground(for: .widget) {
            WidgetPalette.background
        }
    }
}

struct NewNoteWidget: Widget {
    let kind: String = "com.jackbarkerapps.openkeep.widget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: NewNoteWidgetProvider()) { entry in
            NewNoteWidgetEntryView(entry: entry).inDirection(of: entry.text)
        }
        .configurationDisplayName("New Note")
        .description("Quickly create new text or list notes")
        .supportedFamilies([.systemSmall])
    }
}
