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

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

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

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        WidgetDeepLinkReplay.store(url)
        let handledByCapacitor = ApplicationDelegateProxy.shared.application(app, open: url, options: options)
        return handledByCapacitor || url.scheme == "openkeep"
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}
