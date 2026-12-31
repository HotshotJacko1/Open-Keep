import UIKit
import Capacitor

enum WidgetDeepLinkReplay {
    static let pendingURLKey = "openkeep.pendingWidgetUrl"
    static let notification = Notification.Name("OpenKeepWidgetDeepLinkReceived")

    static func store(_ url: URL) {
        guard url.scheme == "openkeep" else { return }

        let urlString = url.absoluteString
        UserDefaults.standard.set(urlString, forKey: pendingURLKey)
        NotificationCenter.default.post(name: notification, object: urlString)
    }
}

// Apps built with Xcode 27 or later must use scenes. iOS sends opened links here, and no longer
// to AppDelegate. SceneDelegateProxy passes them on to Capacitor's plugins (appUrlOpen).
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        // The link that started the app, if any. Stored before the view controller exists,
        // because it replays a stored link as it loads.
        connectionOptions.urlContexts.forEach { WidgetDeepLinkReplay.store($0.url) }

        // BridgeViewController, not Capacitor's own CAPBridgeViewController: it registers the
        // note storage and folder sync plugins.
        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = BridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        URLContexts.forEach { WidgetDeepLinkReplay.store($0.url) }
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
