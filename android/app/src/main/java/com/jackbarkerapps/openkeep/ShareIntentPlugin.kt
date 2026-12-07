// Copyright (c) 2026. Licensed under AGPLv3.
package com.jackbarkerapps.openkeep

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Text shared to Open Keep from another app (Android's share sheet, ACTION_SEND
 * text/plain in AndroidManifest.xml). src/lib/share-intent.ts takes it with
 * takePending() and Index saves it as a new note.
 *
 * The text is held here in memory only, never written to disk unencrypted. It
 * waits until the web side asks for it, so a share that arrives while the lock
 * screen is up becomes a note after unlocking.
 */
@CapacitorPlugin(name = "ShareIntent")
class ShareIntentPlugin : Plugin() {
    private var pending: JSObject? = null

    override fun load() {
        val activity = activity ?: return
        val share = readShare(activity.intent) ?: return
        pending = share
        // Taken: a reload of the web view must not make a second note from it.
        activity.intent = Intent(Intent.ACTION_MAIN)
    }

    override fun handleOnNewIntent(intent: Intent) {
        val share = readShare(intent) ?: return
        pending = share
        // Only a signal: the web side calls takePending(), so it can't get it twice.
        notifyListeners("shareReceived", JSObject())
    }

    @PluginMethod
    fun takePending(call: PluginCall) {
        val share = pending
        pending = null
        call.resolve(share ?: JSObject())
    }

    companion object {
        private fun readShare(intent: Intent?): JSObject? {
            if (intent == null || intent.action != Intent.ACTION_SEND) return null
            // Reopened from Recents: Android hands back the original share.
            if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
            if (intent.type?.startsWith("text/") != true) return null
            val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
            val subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString().orEmpty()
            if (text.isBlank() && subject.isBlank()) return null
            return JSObject().apply {
                put("title", subject)
                put("text", text)
            }
        }

        /**
         * Called from MainActivity.onCreate before the bridge starts. When Android
         * recreates the activity (after ending the process in the background), it
         * passes the original share again, which was already made into a note.
         */
        @JvmStatic
        fun forgetHandledShare(activity: Activity, savedInstanceState: Bundle?) {
            if (savedInstanceState != null && activity.intent?.action == Intent.ACTION_SEND) {
                activity.intent = Intent(Intent.ACTION_MAIN)
            }
        }
    }
}
