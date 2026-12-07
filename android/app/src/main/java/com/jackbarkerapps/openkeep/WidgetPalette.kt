package com.jackbarkerapps.openkeep

import android.content.Context
import android.content.res.Configuration
import androidx.annotation.ColorRes
import androidx.annotation.DrawableRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.glance.ColorFilter
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.unit.ColorProvider

/**
 * The widgets' colours for the Widget theme setting.
 *
 * On "system" every colour is handed over as a resource, so Android itself
 * switches between res/values and res/values-night. On "light" or "dark" the
 * same resources are read here from that set, and handed over as plain colours.
 */
class WidgetPalette(context: Context, private val theme: String) {

    private val forced: Context? = when (theme) {
        WidgetOptions.THEME_LIGHT -> context.withNightMode(Configuration.UI_MODE_NIGHT_NO)
        WidgetOptions.THEME_DARK -> context.withNightMode(Configuration.UI_MODE_NIGHT_YES)
        else -> null
    }

    fun color(@ColorRes id: Int): ColorProvider =
        if (forced == null) ColorProvider(id) else ColorProvider(Color(forced.getColor(id)))

    /** The note card background. */
    fun card(): ImageProvider = ImageProvider(
        when (theme) {
            WidgetOptions.THEME_LIGHT -> R.drawable.widget_note_card_light
            WidgetOptions.THEME_DARK -> R.drawable.widget_note_card_dark
            else -> R.drawable.widget_note_card
        }
    )

    /** The + button's background. */
    fun fab(): ImageProvider = ImageProvider(
        when (theme) {
            WidgetOptions.THEME_LIGHT -> R.drawable.widget_fab_light
            WidgetOptions.THEME_DARK -> R.drawable.widget_fab_dark
            else -> R.drawable.widget_fab
        }
    )

    /** A single-colour icon. [colorId] is the colour its drawable is drawn in. */
    @Composable
    fun Icon(@DrawableRes drawable: Int, @ColorRes colorId: Int, contentDescription: String?, modifier: GlanceModifier) {
        Image(
            provider = ImageProvider(drawable),
            contentDescription = contentDescription,
            modifier = modifier,
            colorFilter = if (forced == null) null else ColorFilter.tint(color(colorId))
        )
    }

    private fun Context.withNightMode(nightMode: Int): Context {
        val configuration = Configuration(resources.configuration)
        configuration.uiMode = (configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or nightMode
        return createConfigurationContext(configuration)
    }
}
