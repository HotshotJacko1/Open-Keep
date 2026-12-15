package com.jackbarkerapps.openkeep

import android.content.Context

/**
 * Represents the user's filter choice for a Note Collection widget instance.
 * Saved to SharedPreferences per appWidgetId.
 */
data class FilterPrefs(
    val type: String,
    val value: String
) {
    companion object {
        const val FILTER_ALL = "all"
        const val FILTER_PINNED = "pinned"
        const val FILTER_LABEL = "label"
    }

    /** The widget's heading. [text] is an [AppLanguage.localized] context. */
    fun displayName(text: Context): String = when (type) {
        FILTER_PINNED -> text.getString(R.string.widget_pinned_notes)
        FILTER_LABEL -> text.getString(R.string.widget_label_filter, value)
        else -> text.getString(R.string.widget_all_notes)
    }
}