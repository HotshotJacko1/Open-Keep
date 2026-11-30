package com.jackbarkerapps.openkeep

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/**
 * Tells running widgets that notes were saved or deleted.
 *
 * A widget drawn in the last minute or so still has a running Glance session.
 * Asking that for an update composes the same content again without running
 * provideGlance, so the widget kept its old notes: an item ticked on it stayed
 * unticked on screen, and a second tap unticked it for real. Content that loads
 * notes observes [observeRevision] and loads them again when it changes.
 */
object WidgetNotes {
    private val revisions = MutableStateFlow(0)

    val revision: Int get() = revisions.value

    /** Call after a save or delete, before asking the widgets to update. */
    fun changed() = revisions.update { it + 1 }

    @Composable
    fun observeRevision(): Int = revisions.collectAsState().value
}
