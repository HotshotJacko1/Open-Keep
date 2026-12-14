import SwiftUI
import UIKit

/// Fills the space left and shows `content` from the top, cutting off what doesn't
/// fit. Widgets can't scroll: iOS draws a yellow "not supported" sign over a
/// ScrollView in one.
struct ClippedToFit<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        Color.clear
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay(alignment: .topLeading) {
                content
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .clipped()
    }
}

/// Home-screen widget colours: the app's own theme tokens (src/globals.css),
/// with a light and a dark value each, so the widgets look like the app.
/// Android uses the same values in res/values/widget_colors.xml and
/// res/values-night/widget_colors.xml; change all three together.
enum WidgetPalette {
    /// background: the app's page colour.
    static var background: Color { dynamic(light: 0xFCEADE, dark: 0x221811) }
    /// foreground: widget titles.
    static var heading: Color { dynamic(light: 0x201B18, dark: 0xEBE6E0) }
    /// secondary-foreground: text on note cards.
    static var textPrimary: Color { dynamic(light: 0x211E1C, dark: 0xEDEBE8) }
    /// muted-foreground: previews, counts and hints.
    static var textSecondary: Color { dynamic(light: 0x70645C, dark: 0xB0A59B) }
    /// foreground: checklist items and note text.
    static var textList: Color { dynamic(light: 0x201B18, dark: 0xEBE6E0) }
    /// foreground at 70%: checked items, which are also struck through as in the app.
    static var textChecked: Color { dynamic(light: 0x201B18, dark: 0xEBE6E0, alpha: 0.7) }
    /// secondary: the app's unselected-icon colour.
    static var icon: Color { dynamic(light: 0x78726D, dark: 0x9E9894) }
    /// outline-variant: dividers.
    static var divider: Color { dynamic(light: 0xDED5CE, dark: 0x534B46) }
    /// card: note cards.
    static var card: Color { dynamic(light: 0xFFF8F5, dark: 0x1A1614) }
    /// outline-variant: note card outline.
    static var cardStroke: Color { dynamic(light: 0xDED5CE, dark: 0x534B46) }
    /// muted-foreground: unchecked box.
    static var checkbox: Color { dynamic(light: 0x70645C, dark: 0xB0A59B) }
    /// success: checked tick.
    static var check: Color { dynamic(light: 0x157F3C, dark: 0x4ADE80) }
    /// brand-container: the + button, like the app's.
    static var fab: Color { dynamic(light: 0xFAD89E, dark: 0x8A610F) }
    /// brand-container-foreground: the plus on it.
    static var fabIcon: Color { dynamic(light: 0x3D240B, dark: 0xFBF0DA) }
    /// highlight: the pinned icon.
    static var highlight: Color { dynamic(light: 0xFFBE00, dark: 0xFFBE00) }

    private static func dynamic(light: UInt32, dark: UInt32, alpha: CGFloat = 1) -> Color {
        // The app's Widget theme setting. Computed properties above, so it is
        // read again every time a widget is drawn.
        switch AppGroupHelper.widgetTheme {
        case "light":
            return Color(uiColor: rgb(light, alpha: alpha))
        case "dark":
            return Color(uiColor: rgb(dark, alpha: alpha))
        default:
            return Color(uiColor: UIColor { traits in
                rgb(traits.userInterfaceStyle == .dark ? dark : light, alpha: alpha)
            })
        }
    }

    private static func rgb(_ hex: UInt32, alpha: CGFloat) -> UIColor {
        UIColor(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: alpha
        )
    }
}
