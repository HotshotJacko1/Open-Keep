import UIKit

// The window, opened links and moves to and from the background belong to SceneDelegate.
@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Move the widget's copy of the master key out of backed-up UserDefaults (C6-ESC).
        KeyManager.purgeLegacySharedKey()
        // CapacitorHttp uses URLSession.shared, which keeps answers to GET requests and
        // reuses them when the server gives no cache rules. A sync then read an old
        // notes.json without asking the server, so it missed other devices' changes and
        // its own uploads were refused. Set before the first request; the web view has
        // its own cache and isn't affected.
        URLCache.shared.removeAllCachedResponses()
        URLCache.shared = URLCache(memoryCapacity: 0, diskCapacity: 0)
        return true
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
