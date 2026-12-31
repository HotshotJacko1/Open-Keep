// Copyright (c) 2026. Licensed under AGPLv3.
import Foundation

/// The extension's text in the app's language: its Language setting, else the phone's. A short
/// version of the widgets' AppText.swift, without plurals. The English is the key, and the
/// translations are in <language>.lproj/Localizable.strings.
struct ShareText {
    static let languages = ["en", "ar", "de", "es", "fr", "he", "id", "pt"]

    private let bundle: Bundle

    init() {
        // Written by NoteStoragePlugin.setWidgetOptions: "system" or a code.
        let setting = UserDefaults(suiteName: "group.com.jackbarkerapps.openkeep")?.string(forKey: "widget_language") ?? "system"
        let device = Locale.preferredLanguages.map { String($0.lowercased().prefix { $0 != "-" && $0 != "_" }) }
        let language = Self.languages.contains(setting) ? setting : device.first { Self.languages.contains($0) } ?? "en"
        bundle = Bundle.main.path(forResource: language, ofType: "lproj").flatMap { Bundle(path: $0) } ?? .main
    }

    /// `text("Saved to Open Keep")`
    func callAsFunction(_ english: String) -> String {
        bundle.localizedString(forKey: english, value: english, table: nil)
    }
}
