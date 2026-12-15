package com.jackbarkerapps.openkeep

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.appWidgetBackground
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.text.FontWeight

class NewNoteWidget : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = NewNoteGlanceWidget()
}

class NewNoteGlanceWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent {
            val options = WidgetOptions.observe(context)
            val text = AppLanguage.localized(context, options.language)
            AppLanguage.InDirection(context, text) {
                WidgetContent(context, text, WidgetPalette(context, options.theme))
            }
        }
    }

    override suspend fun providePreview(context: Context, widgetCategory: Int) {
        provideContent {
            val text = AppLanguage.localized(context)
            AppLanguage.InDirection(context, text) {
                WidgetContent(context, text, WidgetPalette(context, WidgetOptions.THEME_SYSTEM))
            }
        }
    }

    /** [text] is an [AppLanguage.localized] context, for the labels. */
    @Composable
    private fun WidgetContent(context: Context, text: Context, palette: WidgetPalette) {
        val textIntent = Intent(Intent.ACTION_VIEW).apply {
            data = Uri.parse("openkeep://new-text")
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            component = ComponentName(context.packageName, "com.jackbarkerapps.openkeep.MainActivity")
        }

        val listIntent = Intent(Intent.ACTION_VIEW).apply {
            data = Uri.parse("openkeep://new-list")
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            component = ComponentName(context.packageName, "com.jackbarkerapps.openkeep.MainActivity")
        }

        Row(
            modifier = GlanceModifier
                .fillMaxSize()
                .appWidgetBackground()
                .background(palette.color(R.color.widget_background))
                .cornerRadius(16.dp)
                .padding(0.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Start button
            Column(
                modifier = GlanceModifier
                    .defaultWeight()
                    .fillMaxHeight()
                    .clickable(actionStartActivity(textIntent))
                    .padding(8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                palette.Icon(
                    drawable = R.drawable.ic_widget_plus,
                    colorId = R.color.widget_icon,
                    contentDescription = text.getString(R.string.widget_new_text_note),
                    modifier = GlanceModifier.size(32.dp)
                )
                Text(
                    text = text.getString(R.string.widget_new_note),
                    style = TextStyle(
                        fontSize = 11.sp,
                        color = palette.color(R.color.widget_label),
                        fontWeight = FontWeight.Medium
                    ),
                    modifier = GlanceModifier.padding(top = 4.dp)
                )
            }

            // Divider
            Spacer(
                modifier = GlanceModifier
                    .width(1.dp)
                    .fillMaxHeight()
                    .background(palette.color(R.color.widget_divider))
            )

            // End button
            Column(
                modifier = GlanceModifier
                    .defaultWeight()
                    .fillMaxHeight()
                    .clickable(actionStartActivity(listIntent))
                    .padding(8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                palette.Icon(
                    drawable = R.drawable.ic_widget_checkbox,
                    colorId = R.color.widget_icon,
                    contentDescription = text.getString(R.string.widget_new_list_note),
                    modifier = GlanceModifier.size(32.dp)
                )
                Text(
                    text = text.getString(R.string.widget_new_list),
                    style = TextStyle(
                        fontSize = 11.sp,
                        color = palette.color(R.color.widget_label),
                        fontWeight = FontWeight.Medium
                    ),
                    modifier = GlanceModifier.padding(top = 4.dp)
                )
            }
        }
    }
}