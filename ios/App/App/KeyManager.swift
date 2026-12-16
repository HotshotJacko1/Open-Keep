import Foundation
import CryptoKit
import CommonCrypto
import Security

class KeyManager {
    
    private let KEY_ALIAS = "db_master_key"
    private let ENCRYPTED_MASTER_KEY_V2 = "encrypted_master_key_v2"
    private let SALT_KEY = "kdf_salt"
    private let SALT_SIZE = 16
    private let ITERATIONS: UInt32 = 10000
    private let KEY_LENGTH = 32 // 256 bits
    private static let APP_GROUP = "group.com.jackbarkerapps.openkeep"
    /// Where builds up to 5.1.0 mirrored the raw master key for the widget: an App Group
    /// plist with no data protection that was included in device backups (C6-ESC).
    /// Only ever deleted now; see `purgeLegacySharedKey()`.
    private static let LEGACY_SHARED_DEFAULTS_KEY = "shared_master_key"

    // UserDefaults used for salt, like Android's standardPrefs
    private let defaults = UserDefaults.standard

    init() {}

    /// Keychain access group shared with the widget extension, e.g.
    /// `TEAMID.com.jackbarkerapps.openkeep`. Read from the `KeychainAccessGroup` Info.plist key,
    /// which both targets define as `$(AppIdentifierPrefix)com.jackbarkerapps.openkeep` to match
    /// their `keychain-access-groups` entitlement. Nil (use the default group, which is that same
    /// entitlement's first entry) if the prefix didn't expand, e.g. an unsigned simulator build.
    /// The widget's `SharedKeyManager` resolves it the same way.
    static let keychainAccessGroup: String? = {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "KeychainAccessGroup") as? String,
              !group.hasPrefix("."), !group.contains("$(") else {
            return nil
        }
        return group
    }()
    
    func getOrGenerateSalt() -> [UInt8] {
        if let saltString = defaults.string(forKey: SALT_KEY),
           let saltData = Data(base64Encoded: saltString) {
            return [UInt8](saltData)
        }
        
        var salt = [UInt8](repeating: 0, count: SALT_SIZE)
        _ = SecRandomCopyBytes(kSecRandomDefault, SALT_SIZE, &salt)
        
        let encodedSalt = Data(salt).base64EncodedString()
        defaults.set(encodedSalt, forKey: SALT_KEY)
        return salt
    }
    
    func deriveLocalKEK(pin: String) throws -> [UInt8] {
        let salt = getOrGenerateSalt()
        return try pbkdf2(password: pin, salt: salt, iterations: ITERATIONS, keyLength: KEY_LENGTH)
    }
    
    func deriveExportKEK(pin: String) throws -> [UInt8] {
        // "OpenKeepCloudExportSalt123" first 16 bytes
        let staticSaltStr = String("OpenKeepCloudExportSalt123".prefix(16))
        let staticSalt = [UInt8](staticSaltStr.data(using: .utf8)!)
        return try pbkdf2(password: pin, salt: staticSalt, iterations: ITERATIONS, keyLength: KEY_LENGTH)
    }
    
    private func pbkdf2(password: String, salt: [UInt8], iterations: UInt32, keyLength: Int) throws -> [UInt8] {
        guard let passwordData = password.data(using: .utf8) else {
            throw NSError(domain: "KeyManager", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid PIN"])
        }
        
        var derivedKey = [UInt8](repeating: 0, count: keyLength)
        
        let passwordPtr = [UInt8](passwordData)
        let status = CCKeyDerivationPBKDF(
            CCPBKDFAlgorithm(kCCPBKDF2),
            passwordPtr, passwordData.count,
            salt, salt.count,
            CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
            iterations,
            &derivedKey, keyLength
        )
        
        guard status == kCCSuccess else {
            throw NSError(domain: "KeyManager", code: Int(status), userInfo: [NSLocalizedDescriptionKey: "Key derivation failed"])
        }
        
        return derivedKey
    }
    
    private func encryptWithKEK(payload: [UInt8], kek: [UInt8]) throws -> String {
        let symmetricKey = SymmetricKey(data: kek)
        let ivData = [UInt8]((0..<12).map { _ in UInt8.random(in: 0...255) })
        let nonce = try AES.GCM.Nonce(data: ivData)
        
        let sealedBox = try AES.GCM.seal(payload, using: symmetricKey, nonce: nonce)
        let ciphertext = sealedBox.ciphertext
        // Tag is part of the sealedBox but we need to append it. Android does cipher.doFinal() which appends the 16-byte tag.
        // In CryptoKit, sealedBox.combined returns Nonce + Ciphertext + Tag. Wait, no.
        // Android AES/GCM/NoPadding appends the tag to the ciphertext.
        // So Android combined = IV (12) + Ciphertext + Tag (16)
        
        var combined = [UInt8]()
        combined.append(contentsOf: ivData)
        combined.append(contentsOf: ciphertext)
        combined.append(contentsOf: sealedBox.tag)
        
        return Data(combined).base64EncodedString()
    }
    
    private func decryptWithKEK(encryptedBase64: String, kek: [UInt8]) throws -> [UInt8] {
        guard let combinedData = Data(base64Encoded: encryptedBase64) else {
            throw NSError(domain: "KeyManager", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid base64 payload"])
        }
        
        let combined = [UInt8](combinedData)
        if combined.count < 12 + 16 { // IV + Tag
            throw NSError(domain: "KeyManager", code: 2, userInfo: [NSLocalizedDescriptionKey: "Invalid encrypted payload size"])
        }
        
        let iv = [UInt8](combined[0..<12])
        let ciphertextAndTag = [UInt8](combined[12...])
        
        // Split ciphertext and tag
        let ciphertext = [UInt8](ciphertextAndTag[0..<(ciphertextAndTag.count - 16)])
        let tag = [UInt8](ciphertextAndTag[(ciphertextAndTag.count - 16)...])
        
        let symmetricKey = SymmetricKey(data: kek)
        let nonce = try AES.GCM.Nonce(data: iv)
        let sealedBox = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
        
        let decryptedData = try AES.GCM.open(sealedBox, using: symmetricKey)
        return [UInt8](decryptedData)
    }
    
    func hasV2Key() -> Bool {
        return keychainGet(key: ENCRYPTED_MASTER_KEY_V2) != nil
    }
    
    func generateRandomMasterKeyAndSave(pin: String) throws -> [UInt8] {
        var masterKey = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, 32, &masterKey)
        
        let kek = try deriveLocalKEK(pin: pin)
        let encrypted = try encryptWithKEK(payload: masterKey, kek: kek)
        try keychainSet(key: ENCRYPTED_MASTER_KEY_V2, value: encrypted)
        
        return masterKey
    }
    
    func getMasterKeyForPin(pin: String) throws -> [UInt8] {
        if let v2Encoded = keychainGet(key: ENCRYPTED_MASTER_KEY_V2) {
            let kek = try deriveLocalKEK(pin: pin)
            return try decryptWithKEK(encryptedBase64: v2Encoded, kek: kek)
        }
        // Fallback V1
        return try deriveLocalKEK(pin: pin)
    }
    
    func upgradeToV2(masterKey: [UInt8], pin: String) throws {
        if keychainGet(key: ENCRYPTED_MASTER_KEY_V2) == nil {
            let kek = try deriveLocalKEK(pin: pin)
            let encrypted = try encryptWithKEK(payload: masterKey, kek: kek)
            try keychainSet(key: ENCRYPTED_MASTER_KEY_V2, value: encrypted)
        }
    }
    
    // The key that locks the cloud copy: the old PIN-derived export key, or the
    // encryption password's key (base64, 32 bytes) for the v2 key file. JS derives
    // that one with Argon2id (src/lib/cloud-key-v2.ts) and passes it in.
    private func cloudKEK(pin: String, kek: String?) throws -> [UInt8] {
        guard let kek = kek else { return try deriveExportKEK(pin: pin) }
        let cleaned = kek.components(separatedBy: .whitespacesAndNewlines).joined()
        guard let raw = Data(base64Encoded: cleaned), raw.count == 32 else {
            throw NSError(domain: "KeyManager", code: 3, userInfo: [NSLocalizedDescriptionKey: "Invalid key-encryption key"])
        }
        return [UInt8](raw)
    }

    func exportCloudMasterKey(pin: String, kek: String? = nil) throws -> String {
        let masterKey = try getMasterKeyForPin(pin: pin)
        let exportKEK = try cloudKEK(pin: pin, kek: kek)
        return try encryptWithKEK(payload: masterKey, kek: exportKEK)
    }
    
    func importCloudMasterKey(payload: String, pin: String, kek: String? = nil) throws {
        let exportKEK = try cloudKEK(pin: pin, kek: kek)
        let masterKey = try decryptWithKEK(encryptedBase64: payload, kek: exportKEK)
        if masterKey.count != 32 {
            throw NSError(domain: "KeyManager", code: 4, userInfo: [NSLocalizedDescriptionKey: "Invalid master key"])
        }
        
        let localKEK = try deriveLocalKEK(pin: pin)
        let encryptedLocal = try encryptWithKEK(payload: masterKey, kek: localKEK)
        try keychainSet(key: ENCRYPTED_MASTER_KEY_V2, value: encryptedLocal)
        
        try storeMasterKey(key: masterKey)
    }
    
    func canDecryptCloudMasterKey(payload: String, pin: String, kek: String? = nil) -> Bool {
        do {
            let exportKEK = try cloudKEK(pin: pin, kek: kek)
            _ = try decryptWithKEK(encryptedBase64: payload, kek: exportKEK)
            return true
        } catch {
            return false
        }
    }
    
    func verifyCloudMasterKeyMatch(payload: String, pin: String, kek: String? = nil) -> Bool {
        do {
            let exportKEK = try cloudKEK(pin: pin, kek: kek)
            let cloudMasterKey = try decryptWithKEK(encryptedBase64: payload, kek: exportKEK)
            let currentMasterKey = try getMasterKeyForPin(pin: pin)
            return cloudMasterKey == currentMasterKey
        } catch {
            return false
        }
    }
    
    func changePinV2(oldPin: String, newPin: String) throws {
        let masterKey = try getMasterKeyForPin(pin: oldPin)
        let newLocalKEK = try deriveLocalKEK(pin: newPin)
        let encryptedLocal = try encryptWithKEK(payload: masterKey, kek: newLocalKEK)
        try keychainSet(key: ENCRYPTED_MASTER_KEY_V2, value: encryptedLocal)
    }
    
    /// Stores the unlocked master key for this session. The widget extension reads the same
    /// Keychain item through the shared access group (`SharedKeyManager`), so it must stay
    /// readable while the device is locked (widgets refresh in the background), hence
    /// AfterFirstUnlock. `ThisDeviceOnly` keeps it out of backups. `clear()` deletes it on lock.
    func storeMasterKey(key: [UInt8]) throws {
        let encodedKey = Data(key).base64EncodedString()
        try keychainSet(key: KEY_ALIAS, value: encodedKey, accessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
        KeyManager.removeLegacySharedKey()
    }

    func getMasterKey() -> [UInt8]? {
        guard let encodedKey = keychainGet(key: KEY_ALIAS),
              let keyData = Data(base64Encoded: encodedKey) else {
            return nil
        }
        return [UInt8](keyData)
    }

    /// One-time migration for C6-ESC, run at every launch (a no-op once done). Deletes the
    /// cleartext key copy older builds kept in App Group UserDefaults, and re-saves the session
    /// key into the shared access group with the widget-readable, non-backed-up protection class.
    /// Items written by older builds carry `WhenUnlockedThisDeviceOnly` and possibly no explicit
    /// group, so they are looked up and deleted without a group filter.
    static func purgeLegacySharedKey() {
        let manager = KeyManager()
        let legacyQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: manager.KEY_ALIAS,
            kSecReturnAttributes as String: kCFBooleanTrue!,
            kSecReturnData as String: kCFBooleanTrue!,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        if SecItemCopyMatching(legacyQuery as CFDictionary, &result) == errSecSuccess,
           let item = result as? [String: Any],
           (item[kSecAttrAccessible as String] as? String) != (kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String),
           let data = item[kSecValueData as String] as? Data,
           let encodedKey = String(data: data, encoding: .utf8),
           let keyData = Data(base64Encoded: encodedKey) {
            manager.keychainDelete(key: manager.KEY_ALIAS)
            try? manager.storeMasterKey(key: [UInt8](keyData))
        }
        removeLegacySharedKey()
    }

    private static func removeLegacySharedKey() {
        guard let shared = UserDefaults(suiteName: APP_GROUP),
              shared.object(forKey: LEGACY_SHARED_DEFAULTS_KEY) != nil else { return }
        shared.removeObject(forKey: LEGACY_SHARED_DEFAULTS_KEY)
        shared.synchronize()
    }
    
    func encrypt(plaintext: String, key: [UInt8]? = nil) throws -> String {
        let activeKey = key ?? getMasterKey()
        guard let activeKey = activeKey else { throw NSError(domain: "KeyManager", code: 3, userInfo: [NSLocalizedDescriptionKey: "No master key available"]) }
        
        guard let plaintextData = plaintext.data(using: .utf8) else { throw NSError(domain: "KeyManager", code: 4, userInfo: [NSLocalizedDescriptionKey: "Invalid string"]) }
        return try encryptWithKEK(payload: [UInt8](plaintextData), kek: activeKey)
    }
    
    func decrypt(encryptedData: String, key: [UInt8]? = nil) throws -> String {
        let activeKey = key ?? getMasterKey()
        guard let activeKey = activeKey else { throw NSError(domain: "KeyManager", code: 3, userInfo: [NSLocalizedDescriptionKey: "No master key available"]) }
        
        let plaintextBytes = try decryptWithKEK(encryptedBase64: encryptedData, kek: activeKey)
        guard let plaintext = String(data: Data(plaintextBytes), encoding: .utf8) else { throw NSError(domain: "KeyManager", code: 5, userInfo: [NSLocalizedDescriptionKey: "Could not decode string"]) }
        return plaintext
    }
    
    func clear() {
        keychainDelete(key: KEY_ALIAS)
        KeyManager.removeLegacySharedKey()
    }
    
    func clearAll() {
        clear()
        keychainDelete(key: ENCRYPTED_MASTER_KEY_V2)
        // Salt lives in UserDefaults and is wiped on uninstall, but must be cleared
        // explicitly when resetting encryption state (matches Android key wipe behavior).
        defaults.removeObject(forKey: SALT_KEY)
    }
    
    // MARK: - Keychain Helpers
    
    /// Base query for one item. Every item lives in the access group shared with the widget,
    /// set explicitly rather than relying on the entitlement's default-group ordering.
    private func keychainQuery(key: String) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: key
        ]
        if let group = KeyManager.keychainAccessGroup {
            query[kSecAttrAccessGroup as String] = group
        }
        return query
    }

    private func keychainSet(key: String, value: String, accessible: CFString = kSecAttrAccessibleWhenUnlockedThisDeviceOnly) throws {
        guard let data = value.data(using: .utf8) else { return }

        let query = keychainQuery(key: key)
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: accessible
        ]

        // Update in place so a failed write leaves the existing item intact.
        // Delete-then-add would destroy the wrapped master key if the add failed.
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            let addQuery = query.merging(attributes) { _, new in new }
            status = SecItemAdd(addQuery as CFDictionary, nil)
        }

        if status != errSecSuccess {
            throw NSError(domain: "KeyManager", code: Int(status), userInfo: [NSLocalizedDescriptionKey: "Keychain write failed"])
        }
    }
    
    /// Reads from the shared group first. Falls back to any group so an item written before
    /// the group was set explicitly (C6-ESC) is still found; losing the wrapped master key
    /// would lock the user out of their notes.
    private func keychainGet(key: String) -> String? {
        var query = keychainQuery(key: key)
        query[kSecReturnData as String] = kCFBooleanTrue!
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var dataTypeRef: AnyObject?
        var status = SecItemCopyMatching(query as CFDictionary, &dataTypeRef)
        if status == errSecItemNotFound, query[kSecAttrAccessGroup as String] != nil {
            query.removeValue(forKey: kSecAttrAccessGroup as String)
            status = SecItemCopyMatching(query as CFDictionary, &dataTypeRef)
        }

        if status == errSecSuccess, let data = dataTypeRef as? Data {
            return String(data: data, encoding: .utf8)
        }
        return nil
    }

    /// Deletes the item from every group this app can see, not just the shared one, so a reset
    /// can't leave an old copy behind for `keychainGet`'s fallback to find.
    private func keychainDelete(key: String) {
        SecItemDelete([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: key
        ] as CFDictionary)
    }
}
