package com.jackbarkerapps.openkeep

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.glance.GlanceModifier
import androidx.glance.action.clickable
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Spacer
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size

private val FAB_SIZE = 48.dp
private val FAB_MARGIN = 12.dp

/**
 * The + button in the bottom corner of the Note Collection and Single Note
 * widgets, like Google Keep's: it opens a new note (openkeep://new-text, the
 * New Note widget's link). Draw it last in a Box with
 * contentAlignment = Alignment.BottomEnd so it sits on top of the notes. [text]
 * is an [AppLanguage.localized] context, for its description.
 * iOS's is ios/App/OpenKeepWidget/NewNoteButton.swift; keep them alike.
 */
@Composable
fun NewNoteButton(context: Context, text: Context, palette: WidgetPalette) {
    val newNoteIntent = Intent(Intent.ACTION_VIEW).apply {
        data = Uri.parse("openkeep://new-text")
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        component = ComponentName(context.packageName, "com.jackbarkerapps.openkeep.MainActivity")
    }
    Box(modifier = GlanceModifier.padding(FAB_MARGIN)) {
        Box(
            modifier = GlanceModifier
                .size(FAB_SIZE)
                .background(palette.fab())
                .clickable(actionStartActivity(newNoteIntent)),
            contentAlignment = Alignment.Center
        ) {
            palette.Icon(
                drawable = R.drawable.ic_widget_fab_plus,
                colorId = R.color.widget_fab_icon,
                contentDescription = text.getString(R.string.widget_new_note_button),
                modifier = GlanceModifier.size(24.dp)
            )
        }
    }
}

/** Space at the end of a widget's list, so its last item can scroll clear of the + button. */
@Composable
fun NewNoteButtonClearance() {
    Spacer(modifier = GlanceModifier.height(FAB_SIZE))
}
