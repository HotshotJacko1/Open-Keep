// Copyright (c) 2026. Licensed under AGPLv3.
import Capacitor
import Foundation
import UIKit
import UniformTypeIdentifiers

/// The folder for folder sync (src/lib/folder-access.ts, docs/plans/folder-sync.md).
///
/// The user picks it in the system's folder picker, and a bookmark keeps the
/// access across launches. The web side never sends a path, and only the names
/// isSyncFile knows can be read, written or deleted.
///
/// Every access goes through NSFileCoordinator, because another app (a Syncthing
/// client, or iCloud Drive) works in the same folder. For a file iCloud hasn't
/// downloaded yet, a coordinated read also fetches it.
@objc(FolderSyncPlugin)
public class FolderSyncPlugin: CAPPlugin, CAPBridgedPlugin {

    public let identifier = "FolderSyncPlugin"
    public let jsName = "FolderSync"
    // Also in FolderSyncPlugin.m, which is the list that counts.
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise)
    ]

    private static let bookmarkKey = "folder-sync-bookmark"
    private let queue = DispatchQueue(label: "com.jackbarkerapps.openkeep.folder-sync")
    /// The pick waiting for an answer. Main thread only.
    private var pickCall: CAPPluginCall?

    struct FolderError: LocalizedError {
        let code: String?
        let message: String
        var errorDescription: String? { message }

        static func unavailable(_ message: String) -> FolderError { FolderError(code: "FOLDER_UNAVAILABLE", message: message) }
    }

    // MARK: - Choosing the folder

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                call.reject("No screen to show the folder picker on")
                return
            }
            self.pickCall?.resolve([:])
            self.pickCall = call
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
            picker.delegate = self
            picker.allowsMultipleSelection = false
            presenter.present(picker, animated: true)
            picker.presentationController?.delegate = self
        }
    }

    private func cancelPick() {
        pickCall?.resolve([:])
        pickCall = nil
    }

    private func finishPick(_ folder: URL) {
        guard let call = pickCall else { return }
        pickCall = nil
        run(call) {
            let scoped = folder.startAccessingSecurityScopedResource()
            defer { if scoped { folder.stopAccessingSecurityScopedResource() } }

            let probe = folder.appendingPathComponent(".open-keep-check.tmp")
            do {
                try self.save(Data("ok".utf8), to: probe)
                try self.delete(probe)
            } catch {
                throw FolderError(code: "FOLDER_READ_ONLY", message: "Files can't be saved in this folder")
            }
            UserDefaults.standard.set(try folder.bookmarkData(), forKey: Self.bookmarkKey)
            return ["name": FileManager.default.displayName(atPath: folder.path)]
        }
    }

    // MARK: - Files

    @objc func list(_ call: CAPPluginCall) {
        run(call) {
            try self.inFolder { folder in
                let keys: Set<URLResourceKey> = [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey]
                var files: [[String: Any]] = []
                for url in try self.contents(of: folder, keys: keys) {
                    let name = Self.realName(url.lastPathComponent)
                    guard Self.isSyncFile(name) else { continue }
                    // Replaced or deleted since it was listed: left out, like any file that's gone.
                    guard let values = try? url.resourceValues(forKeys: keys), values.isDirectory != true else { continue }
                    files.append([
                        "name": name,
                        "size": values.fileSize ?? 0,
                        "modified": ((values.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000).rounded()
                    ])
                }
                return ["files": files]
            }
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        let name = call.getString("name") ?? ""
        run(call) {
            try self.inFolder { folder in
                let url = try self.file(name, in: folder)
                do {
                    // Damage shows up as text that doesn't parse, which the web side handles.
                    return ["data": String(decoding: try self.load(url), as: UTF8.self)]
                } catch where Self.isMissing(error) {
                    // Throws when it's the folder that's missing.
                    let names = try self.contents(of: folder, keys: []).map { Self.realName($0.lastPathComponent) }
                    if names.contains(name) { throw FolderError.unavailable("The file isn't on this device yet") }
                    return [:]
                }
            }
        }
    }

    @objc func write(_ call: CAPPluginCall) {
        let name = call.getString("name") ?? ""
        guard let text = call.getString("data") else {
            call.reject("data is required")
            return
        }
        run(call) {
            try self.inFolder { folder in
                try self.save(Data(text.utf8), to: self.file(name, in: folder))
                return [:]
            }
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        let name = call.getString("name") ?? ""
        run(call) {
            try self.inFolder { folder in
                do {
                    try self.delete(self.file(name, in: folder))
                } catch where Self.isMissing(error) {
                    _ = try self.contents(of: folder, keys: [])
                }
                return [:]
            }
        }
    }

    @objc func forget(_ call: CAPPluginCall) {
        run(call) {
            UserDefaults.standard.removeObject(forKey: Self.bookmarkKey)
            return [:]
        }
    }

    // MARK: - Helpers

    /// Runs the work off the main thread, one call at a time, and answers the call.
    private func run(_ call: CAPPluginCall, _ work: @escaping () throws -> [String: Any]) {
        queue.async {
            do {
                call.resolve(try work())
            } catch let error as FolderError {
                call.reject(error.message, error.code, error)
            } catch {
                call.reject(error.localizedDescription, nil, error)
            }
        }
    }

    /// Opens the chosen folder for the length of `work`.
    private func inFolder<T>(_ work: (URL) throws -> T) throws -> T {
        guard let bookmark = UserDefaults.standard.data(forKey: Self.bookmarkKey) else {
            throw FolderError.unavailable("No folder chosen")
        }
        var isStale = false
        guard let folder = try? URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &isStale) else {
            throw FolderError.unavailable("The folder isn't there")
        }
        // Before anything is read or renewed: the bookmark follows a deleted folder.
        if Self.isDeleted(folder) { throw FolderError.unavailable("The folder was deleted") }
        let scoped = folder.startAccessingSecurityScopedResource()
        defer { if scoped { folder.stopAccessingSecurityScopedResource() } }
        if isStale, let renewed = try? folder.bookmarkData() {
            UserDefaults.standard.set(renewed, forKey: Self.bookmarkKey)
        }
        return try work(folder)
    }

    /// Everything in the folder, hidden files included. Throws when it can't be opened.
    private func contents(of folder: URL, keys: Set<URLResourceKey>) throws -> [URL] {
        do {
            return try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys))
        } catch {
            throw FolderError.unavailable("The folder can't be opened")
        }
    }

    private func file(_ name: String, in folder: URL) throws -> URL {
        guard Self.isSyncFile(name) else { throw FolderError(code: nil, message: "Not a sync file name") }
        return folder.appendingPathComponent(name, isDirectory: false)
    }

    private func load(_ url: URL) throws -> Data {
        var coordinationError: NSError?
        var result: Result<Data, Error>?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordinationError) { actual in
            result = Result { try Data(contentsOf: actual) }
        }
        if let coordinationError { throw coordinationError }
        guard let result else { throw FolderError(code: nil, message: "The file couldn't be read") }
        return try result.get()
    }

    private func save(_ data: Data, to url: URL) throws {
        // Atomic: written beside the original in full, then swapped in.
        try change(url, .forReplacing) { try data.write(to: $0, options: .atomic) }
    }

    private func delete(_ url: URL) throws {
        try change(url, .forDeleting) { try FileManager.default.removeItem(at: $0) }
    }

    private func change(_ url: URL, _ options: NSFileCoordinator.WritingOptions, _ work: (URL) throws -> Void) throws {
        var coordinationError: NSError?
        var result: Result<Void, Error>?
        NSFileCoordinator().coordinate(writingItemAt: url, options: options, error: &coordinationError) { actual in
            result = Result { try work(actual) }
        }
        if let coordinationError { throw coordinationError }
        guard let result else { throw FolderError(code: nil, message: "The file couldn't be changed") }
        try result.get()
    }

    private static func isMissing(_ error: Error) -> Bool {
        let error = error as NSError
        return error.domain == NSCocoaErrorDomain
            && (error.code == NSFileReadNoSuchFileError || error.code == NSFileNoSuchFileError)
    }

    /// Whether the folder is in the Files app's "Recently Deleted". Deleting it there only moves
    /// it, and a bookmark follows a moved folder, so notes would go on syncing into a folder
    /// that no other app copies and iOS erases later. There's no official way to ask, but
    /// everything in "Recently Deleted" is under a folder called ".Trash".
    private static func isDeleted(_ folder: URL) -> Bool {
        if folder.standardizedFileURL.pathComponents.contains(".Trash") { return true }
        var relationship = FileManager.URLRelationship.other
        try? FileManager.default.getRelationship(&relationship, of: .trashDirectory, in: .allDomainsMask, toItemAt: folder)
        return relationship == .contains
    }

    /// iCloud Drive can show a file it hasn't downloaded as ".notes.json.icloud".
    private static func realName(_ name: String) -> String {
        guard name.hasPrefix("."), name.hasSuffix(".icloud") else { return name }
        return String(name.dropFirst().dropLast(".icloud".count))
    }

    /// The same rule as FOLDER_FILE_RE in src/lib/folder-access.ts.
    private static func isSyncFile(_ name: String) -> Bool {
        let pattern = #"(notes|encrypted_master_key|encrypted_master_key_v2)(\.sync-conflict-[0-9]{8}-[0-9]{6}(-[A-Za-z0-9]{1,20})?)?\.json"#
        guard let match = name.range(of: pattern, options: [.regularExpression, .anchored]) else { return false }
        return match.upperBound == name.endIndex
    }
}

extension FolderSyncPlugin: UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        if let folder = urls.first { finishPick(folder) } else { cancelPick() }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        cancelPick()
    }

    /// Swiped away.
    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        cancelPick()
    }
}
