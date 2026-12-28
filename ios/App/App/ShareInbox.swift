// Copyright (c) 2026. Licensed under AGPLv3.
import CryptoKit
import Foundation
import Security

/// Text shared to Open Keep that isn't a note yet. In both the app and the share extension
/// (OpenKeepShare), which can't write notes itself: with App Lock on, only the PIN opens the
/// database.
///
/// Each share is one file in the App Group container, encrypted with a key made only for this and
/// kept in the shared Keychain group. The extension adds files; the app lists them
/// (ShareIntentPlugin) and deletes each one only after its note is saved, so closing the app
/// behind the lock screen loses nothing.
enum ShareInbox {
    struct Share: Codable {
        /// Also the note's id, so a share saved twice is still one note.
        let id: String
        let title: String
        let text: String
        let url: String
        /// Milliseconds since 1970, as in JavaScript.
        let createdAt: Double
    }

    enum InboxError: Error {
        case noContainer
        case keychain(OSStatus)
        case encryption
    }

    private static let appGroup = "group.com.jackbarkerapps.openkeep"
    private static let keyAccount = "share_inbox_key"
    private static let fileExtension = "share"

    static func add(title: String, text: String, url: String) throws {
        let share = Share(
            id: UUID().uuidString.lowercased(),
            title: title,
            text: text,
            url: url,
            createdAt: (Date().timeIntervalSince1970 * 1000).rounded()
        )
        let sealed = try AES.GCM.seal(JSONEncoder().encode(share), using: key())
        guard let data = sealed.combined else { throw InboxError.encryption }
        let file = try folder().appendingPathComponent(share.id).appendingPathExtension(fileExtension)
        try data.write(to: file, options: [.atomic, .completeFileProtection])
    }

    static func hasShares() -> Bool {
        guard let waiting = try? files() else { return false }
        return !waiting.isEmpty
    }

    /// The waiting shares, oldest first. One that can't be read is left where it is.
    static func list() throws -> [Share] {
        let waiting = try files()
        if waiting.isEmpty { return [] }
        let inboxKey = try key()
        return waiting.compactMap { file -> Share? in
            guard let data = try? Data(contentsOf: file),
                  let box = try? AES.GCM.SealedBox(combined: data),
                  let plain = try? AES.GCM.open(box, using: inboxKey) else { return nil }
            return try? JSONDecoder().decode(Share.self, from: plain)
        }.sorted { $0.createdAt < $1.createdAt }
    }

    /// Deletes one share. The id is only compared with the files there, never used as a path.
    static func remove(id: String) throws {
        for file in try files() where file.deletingPathExtension().lastPathComponent == id {
            try FileManager.default.removeItem(at: file)
        }
    }

    /// Deletes every waiting share, when the app's data is cleared.
    static func clear() {
        for file in (try? files()) ?? [] {
            try? FileManager.default.removeItem(at: file)
        }
    }

    // MARK: - Files

    private static func folder() throws -> URL {
        guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
            throw InboxError.noContainer
        }
        var folder = container.appendingPathComponent("shared-to-app", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        // The key never leaves this device, so a backup of these files couldn't be read.
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? folder.setResourceValues(values)
        return folder
    }

    private static func files() throws -> [URL] {
        try FileManager.default.contentsOfDirectory(at: folder(), includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == fileExtension }
    }

    // MARK: - Key

    /// Reads the key, making it the first time. Any Keychain error other than "not there" is
    /// thrown: a new key would make the waiting shares unreadable.
    private static func key() throws -> SymmetricKey {
        if let existing = try readKey() { return existing }

        let new = SymmetricKey(size: .bits256)
        var item = keychainItem()
        item[kSecValueData as String] = new.withUnsafeBytes { Data($0) }
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecSuccess { return new }
        // The app and the extension can both get here at once: use the key that was kept.
        if status == errSecDuplicateItem, let existing = try readKey() { return existing }
        throw InboxError.keychain(status)
    }

    private static func readKey() throws -> SymmetricKey? {
        var query = keychainItem()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw InboxError.keychain(status) }
        return SymmetricKey(data: data)
    }

    /// In the group both targets share, found the same way as `KeyManager.keychainAccessGroup`.
    private static func keychainItem() -> [String: Any] {
        var item: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: keyAccount
        ]
        if let group = Bundle.main.object(forInfoDictionaryKey: "KeychainAccessGroup") as? String,
           !group.hasPrefix("."), !group.contains("$(") {
            item[kSecAttrAccessGroup as String] = group
        }
        return item
    }
}
