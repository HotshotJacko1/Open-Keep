package com.jackbarkerapps.openkeep

import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import android.view.View
import android.widget.RemoteViews
import androidx.compose.runtime.Composable
import androidx.glance.appwidget.AndroidRemoteViews
import java.util.Locale

/**
 * The language native text is shown in: the app's own Language setting, as in
 * the app, not simply the phone's. The widgets and their setup screens take
 * their text from [localized]; the text itself is in res/values and a
 * res/values-xx for each other language. The web app sends the setting with
 * the widget options (lib/widget-options.ts). Ported from HabitHub's AppLanguage.java.
 */
object AppLanguage {

    /** The languages of src/i18n/languages.ts, each but English with a res/values-xx folder (Hebrew's is values-iw, Indonesian's values-in). */
    val LANGUAGES = listOf("en", "ar", "de", "es", "fr", "he", "id", "pt")

    /** A locale's code as the app writes it: Android says "iw" for Hebrew and "in" for Indonesian, the app "he" and "id". */
    private fun codeOf(locale: Locale): String = when (val code = locale.language) {
        "iw" -> "he"
        "in" -> "id"
        else -> code
    }

    /** This context with its resources in the app's language. */
    fun localized(context: Context, setting: String = WidgetOptions.load(context).language): Context {
        val only = Configuration()
        only.fontScale = 0f // unset, so the phone's font size still applies
        only.setLocale(choose(setting, deviceLocales()))
        return context.createConfigurationContext(only)
    }

    /** Whether text from a [localized] context is read from right to left. */
    fun isRightToLeft(localized: Context): Boolean =
        localized.resources.configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL

    /** Whether the phone itself, and so the launcher, lays things out from right to left. */
    private fun phoneIsRightToLeft(): Boolean =
        Resources.getSystem().configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL

    /**
     * Lays a widget's content out in the app's direction. The launcher would
     * otherwise use the phone's, which is another language's when the Language
     * setting isn't "system". Only then is the content wrapped: a plain frame
     * whose direction its children inherit (res/layout/widget_direction.xml).
     */
    @Composable
    fun InDirection(context: Context, localized: Context, content: @Composable () -> Unit) {
        val rtl = isRightToLeft(localized)
        if (rtl == phoneIsRightToLeft()) {
            content()
            return
        }
        val frame = RemoteViews(context.packageName, R.layout.widget_direction)
        frame.setInt(
            R.id.widget_direction,
            "setLayoutDirection",
            if (rtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR,
        )
        AndroidRemoteViews(frame, R.id.widget_direction) { content() }
    }

    /** The phone's languages, best first, whatever this app's own resources are set to. */
    private fun deviceLocales(): List<Locale> {
        val list = Resources.getSystem().configuration.locales
        return (0 until list.size()).map { list[it] }
    }

    /**
     * resolveLanguage of src/i18n: the setting's language, or for "system" the
     * first of the phone's languages the app has, or English. Given with the
     * phone's own region where it speaks that language (pt-PT).
     */
    fun choose(setting: String, device: List<Locale>): Locale {
        val language = setting.takeIf { it in LANGUAGES }
        val match = device.firstOrNull { if (language == null) codeOf(it) in LANGUAGES else codeOf(it) == language }
        return withWesternDigits(match ?: if (language == null) Locale.ENGLISH else Locale.forLanguageTag(language))
    }

    /** Arabic in some regions writes ٠١٢٣ by itself. The app and its widgets use 0-9 everywhere. */
    private fun withWesternDigits(locale: Locale): Locale {
        if (locale.language != "ar") return locale
        return Locale.Builder().setLocale(locale).setUnicodeLocaleKeyword("nu", "latn").build()
    }
}
