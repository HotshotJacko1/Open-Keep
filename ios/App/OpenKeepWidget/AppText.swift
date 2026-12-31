import Foundation
import SwiftUI

/// Text in the app's language: its own Language setting, as in the app, not simply the phone's.
/// The app sends the setting with the widget options (`NoteStoragePlugin.setWidgetOptions`), and
/// `AppGroupHelper.widgetLanguage` reads it. As in src/i18n, the English is the key; the translations
/// are in <language>.lproj/Localizable.strings, and en.lproj holds only the plurals.
/// Ported from HabitHub's AppText.swift; Android's is AppLanguage.kt.
///
/// What iOS shows itself (the widget gallery, Edit Widget) can't follow the setting: iOS looks those
/// texts up in the same files, in the phone's language.
struct AppText {
    /// The languages of src/i18n/languages.ts, each with an .lproj folder.
    static let languages = ["en", "ar", "de", "es", "fr", "he", "id", "pt"]

    /// Text in the language the app is set to, read now.
    static var current: AppText { AppText(setting: AppGroupHelper.widgetLanguage) }

    /// Laid out from right to left. Widgets are told (`inDirection(of:)`), as iOS would use the phone's language.
    let isRightToLeft: Bool
    private let language: String
    private let bundle: Bundle

    init(setting: String, device: [String] = Locale.preferredLanguages) {
        language = Self.base(Self.choose(setting, device))
        isRightToLeft = language == "ar" || language == "he"
        bundle = Bundle.main.path(forResource: language, ofType: "lproj").flatMap { Bundle(path: $0) } ?? .main
    }

    /// resolveLanguage of src/i18n: the setting's language, or for "system" the first of the
    /// phone's languages the app has, or English.
    static func choose(_ setting: String, _ device: [String]) -> String {
        if languages.contains(setting) { return device.first { base($0) == setting } ?? setting }
        return device.first { languages.contains(base($0)) } ?? "en"
    }

    private static func base(_ tag: String) -> String {
        String(tag.lowercased().prefix { $0 != "-" && $0 != "_" })
    }

    /// `text("Save")`
    func callAsFunction(_ english: String) -> String { look(english) }

    private func look(_ key: String) -> String { bundle.localizedString(forKey: key, value: key, table: nil) }

    /// A text about `count` things. Its forms are under "<english>_one", "<english>_other" and, in
    /// Hebrew, "_two", or in Arabic, four more. Indonesian has only "_other". Numbers are written 0-9 in every language, as in the app.
    func plural(_ english: String, count: Int) -> String {
        String(format: look(english + "_" + Self.pluralForm(language, count)), locale: Locale(identifier: "en_US_POSIX"), count)
    }

    /// Which form a count takes, as i18next (Intl.PluralRules) and Android choose it for the app.
    /// "many" for whole millions in Spanish, French and Portuguese is left out: no list is that long.
    static func pluralForm(_ language: String, _ count: Int) -> String {
        switch language {
        case "ar":
            switch (count, count % 100) {
            case (0, _): return "zero"
            case (1, _): return "one"
            case (2, _): return "two"
            case (_, 3...10): return "few"
            case (_, 11...99): return "many"
            default: return "other"
            }
        case "he": return count == 1 ? "one" : count == 2 ? "two" : "other"
        case "id": return "other"
        case "fr", "pt": return count == 0 || count == 1 ? "one" : "other"
        default: return count == 1 ? "one" : "other"
        }
    }
}

extension View {
    /// Lays a widget out in the app's direction. iOS would use the phone's, which is another
    /// language's when the Language setting isn't "System default".
    func inDirection(of text: AppText) -> some View {
        environment(\.layoutDirection, text.isRightToLeft ? .rightToLeft : .leftToRight)
    }
}
