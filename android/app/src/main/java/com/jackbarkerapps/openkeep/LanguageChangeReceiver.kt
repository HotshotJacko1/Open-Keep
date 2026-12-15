package com.jackbarkerapps.openkeep

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent

/**
 * The phone's language changed: redraw every widget, whose text follows it
 * while the Language setting is "system" (AppLanguage). The text the launcher
 * draws itself (names in the widget picker, previews) follows it anyway.
 */
class LanguageChangeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_LOCALE_CHANGED) return
        val manager = AppWidgetManager.getInstance(context)
        for (provider in listOf(NewNoteWidget::class.java, NoteCollectionWidget::class.java, SingleNoteWidget::class.java)) {
            val component = ComponentName(context, provider)
            val ids = manager.getAppWidgetIds(component)
            if (ids.isEmpty()) continue
            context.sendBroadcast(
                Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
                    .setComponent(component)
                    .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
            )
        }
    }
}
