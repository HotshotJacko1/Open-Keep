package com.jackbarkerapps.openkeep;

import com.getcapacitor.BridgeActivity;

// F-Droid flavor: no @capgo/capacitor-social-login (Google/Facebook sign-in),
// so none of the Google activity-result plumbing in src/play/.../MainActivity.java.
// Keep onCreate in sync with that file, except PlayBillingPlugin: Google Play
// Billing is Play-only, and the web side treats the missing plugin as unavailable.
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(NoteStoragePlugin.class);
        registerPlugin(ClipboardImagePlugin.class);
        registerPlugin(WebDavFolderPlugin.class);
        registerPlugin(FolderSyncPlugin.class);
        registerPlugin(ShareIntentPlugin.class);
        ShareIntentPlugin.forgetHandledShare(this, savedInstanceState);
        super.onCreate(savedInstanceState);
    }
}
