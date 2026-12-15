package com.jackbarkerapps.openkeep

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import com.jackbarkerapps.openkeep.data.NoteEntity
import kotlinx.coroutines.flow.MutableStateFlow
import java.text.Collator

/**
 * What the app tells the home-screen widgets: the Widget theme setting, the
 * order its notes are sorted in, and the Language setting ("system" or a code,
 * see [AppLanguage]). The web app owns all three (lib/widget-options.ts) and
 * sends them through NoteStoragePlugin.setWidgetOptions.
 */
data class WidgetOptions(val theme: String, val sort: String, val language: String = LANGUAGE_SYSTEM) {

    /** Pinned notes first, then the app's sort order (Index.tsx). */
    fun noteOrder(): Comparator<NoteEntity> {
        val pinnedFirst = compareByDescending<NoteEntity> { it.isPinned }
        if (sort != SORT_ALPHABETICAL) return pinnedFirst.thenByDescending { it.updatedAt }
        // The same language-aware order as the app's localeCompare.
        val collator = Collator.getInstance()
        return pinnedFirst
            .thenComparator { a, b -> collator.compare(a.title, b.title) }
            .thenByDescending { it.updatedAt }
    }

    fun save(context: Context) {
        prefs(context).edit()
            .putString(KEY_THEME, theme)
            .putString(KEY_SORT, sort)
            .putString(KEY_LANGUAGE, language)
            .apply()
        live(context).value = this
    }

    companion object {
        const val THEME_SYSTEM = "system"
        const val THEME_LIGHT = "light"
        const val THEME_DARK = "dark"
        const val SORT_RECENT = "recent"
        const val SORT_ALPHABETICAL = "alphabetical"
        const val LANGUAGE_SYSTEM = "system"

        private const val KEY_THEME = "theme"
        private const val KEY_SORT = "sort"
        private const val KEY_LANGUAGE = "language"

        private fun prefs(context: Context) =
            context.getSharedPreferences("widget_options", Context.MODE_PRIVATE)

        @Volatile
        private var liveOptions: MutableStateFlow<WidgetOptions>? = null

        private fun live(context: Context): MutableStateFlow<WidgetOptions> =
            liveOptions ?: synchronized(this) {
                liveOptions ?: MutableStateFlow(read(context)).also { liveOptions = it }
            }

        private fun read(context: Context): WidgetOptions = prefs(context).let {
            WidgetOptions(
                theme = it.getString(KEY_THEME, null) ?: THEME_SYSTEM,
                sort = it.getString(KEY_SORT, null) ?: SORT_RECENT,
                language = it.getString(KEY_LANGUAGE, null) ?: LANGUAGE_SYSTEM,
            )
        }

        fun load(context: Context): WidgetOptions = live(context).value

        /**
         * The options, for a widget's content. A widget drawn in the last minute
         * or so still has a running Glance session, and asking that for an update
         * doesn't compose it again unless something it observes has changed.
         */
        @Composable
        fun observe(context: Context): WidgetOptions = live(context).collectAsState().value
    }
}
