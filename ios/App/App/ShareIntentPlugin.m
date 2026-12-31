#import <Capacitor/Capacitor.h>

// This list is the one Capacitor uses: it replaces pluginMethods in
// ShareIntentPlugin.swift, so a method missing here can't be called from the app.
// Add new methods to both.

CAP_PLUGIN(ShareIntentPlugin, "ShareIntent",
    CAP_PLUGIN_METHOD(listShares, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(finishShare, CAPPluginReturnPromise);
)
