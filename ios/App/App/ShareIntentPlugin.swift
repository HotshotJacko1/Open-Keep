// Copyright (c) 2026. Licensed under AGPLv3.
import Capacitor
import Foundation
import UIKit

/// Hands what the share extension left in ShareInbox to src/lib/share-intent.ts, which has Index
/// save each one as a note and then calls finishShare. Android's plugin has the same name but one
/// method, takePending: there the share itself opens the app.
@objc(ShareIntentPlugin)
public class ShareIntentPlugin: CAPPlugin, CAPBridgedPlugin {

    public let identifier = "ShareIntentPlugin"
    public let jsName = "ShareIntent"
    // Also in ShareIntentPlugin.m, which is the list that counts.
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "listShares", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finishShare", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(appBecameActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    /// Only a signal: the web side then asks for the shares.
    @objc private func appBecameActive() {
        if ShareInbox.hasShares() { notifyListeners("shareReceived", data: [:]) }
    }

    @objc func listShares(_ call: CAPPluginCall) {
        do {
            let shares: [JSObject] = try ShareInbox.list().map { share in
                [
                    "id": share.id,
                    "title": share.title,
                    "text": share.text,
                    "url": share.url,
                    "createdAt": share.createdAt
                ]
            }
            call.resolve(["shares": shares])
        } catch {
            call.reject("Could not read shared text: \(error)")
        }
    }

    @objc func finishShare(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else {
            call.reject("id is missing")
            return
        }
        do {
            try ShareInbox.remove(id: id)
            call.resolve()
        } catch {
            call.reject("Could not delete shared text: \(error)")
        }
    }
}
