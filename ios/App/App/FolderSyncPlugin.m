#import <Capacitor/Capacitor.h>

// This list is the one Capacitor uses: it replaces pluginMethods in
// FolderSyncPlugin.swift, so a method missing here can't be called from the app.
// Add new methods to both.

CAP_PLUGIN(FolderSyncPlugin, "FolderSync",
    CAP_PLUGIN_METHOD(pick, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(list, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(read, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(write, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(remove, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(forget, CAPPluginReturnPromise);
)
