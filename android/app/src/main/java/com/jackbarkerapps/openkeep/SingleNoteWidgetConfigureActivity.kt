package com.jackbarkerapps.openkeep

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.ListView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import com.jackbarkerapps.openkeep.data.NoteEntity
import com.jackbarkerapps.openkeep.data.NoteRepository
import com.jackbarkerapps.openkeep.security.KeyManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking

class SingleNoteWidgetConfigureActivity : AppCompatActivity() {

    private var appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID
    private val notes = mutableListOf<NoteEntity>()

    /** In the app's language, which may not be the phone's. */
    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(AppLanguage.localized(newBase))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.widget_configure_activity)
        WidgetConfigStyle.applySystemBars(this)

        // Find the widget id from the intent
        appWidgetId = intent?.getIntExtra(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID

        // If widget ID is invalid, finish
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }

        // Set result to cancelled initially
        setResult(RESULT_CANCELED)

        val listView = findViewById<ListView>(R.id.config_notes_list)
        val emptyView = findViewById<TextView>(R.id.config_empty_text)
        listView.emptyView = emptyView

        // Try to load notes
        try {
            val keyManager = KeyManager(this)
            val masterKey = keyManager.getMasterKey()

            if (masterKey == null) {
                // App hasn't been unlocked yet
                emptyView.text = getString(R.string.widget_config_unlock_first)
                return
            }

            if (!NoteRepository.isInitialized()) {
                NoteRepository.initialize(this, masterKey)
            }

            CoroutineScope(Dispatchers.IO).launch {
                try {
                    val dao = NoteRepository.getDatabase().noteDao()
                    val allNotes = dao.getAllNotes().first()
                        .filter { !it.deleted }
                        .sortedByDescending { it.updatedAt }

                    runOnUiThread {
                        notes.clear()
                        notes.addAll(allNotes)

                        if (allNotes.isEmpty()) {
                            emptyView.text = getString(R.string.widget_config_no_notes)
                            return@runOnUiThread
                        }

                        val adapter = object : ArrayAdapter<NoteEntity>(
                            this@SingleNoteWidgetConfigureActivity,
                            R.layout.widget_configure_note_item,
                            android.R.id.text1,
                            allNotes
                        ) {
                            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                                val view = super.getView(position, convertView, parent)
                                val note = getItem(position)
                                val text1 = view.findViewById<TextView>(android.R.id.text1)
                                val text2 = view.findViewById<TextView>(android.R.id.text2)

                                if (note != null) {
                                    val title = note.title.ifBlank {
                                        note.content.lines()
                                            .firstOrNull { it.isNotBlank() }
                                            ?.let { formatPreviewLine(it) }
                                            ?.takeIf { it.isNotBlank() }
                                            ?.take(60)
                                            ?: getString(R.string.widget_untitled)
                                    }
                                    text1.text = title
                                    val preview = buildPreview(note)
                                    text2.text = preview
                                    text2.visibility = if (preview.isBlank()) View.GONE else View.VISIBLE
                                }
                                return view
                            }
                        }

                        listView.adapter = adapter
                    }
                } catch (e: Exception) {
                    android.util.Log.e("SingleNoteWidgetConfig", "Failed to load notes", e)
                    runOnUiThread {
                        emptyView.text = getString(R.string.widget_config_notes_failed)
                    }
                }
            }
        } catch (e: Exception) {
            android.util.Log.e("SingleNoteWidgetConfig", "Config error", e)
            emptyView.text = getString(R.string.widget_config_error, e.message ?: "")
        }

        // Handle note selection
        listView.onItemClickListener = AdapterView.OnItemClickListener { _, _, position, _ ->
            val selectedNote = notes.getOrNull(position) ?: return@OnItemClickListener
            saveNoteSelection(selectedNote.id)
        }
    }

    private fun saveNoteSelection(noteId: String) {
        val prefs = getSharedPreferences(
            "single_note_widget_prefs",
            Context.MODE_PRIVATE
        )
        android.util.Log.d("SingleNoteWidget", "Configured note $noteId for appWidgetId $appWidgetId")
        prefs.edit().putString("note_id_$appWidgetId", noteId).apply()

        CoroutineScope(Dispatchers.Main).launch {
            try {
                val glanceId = androidx.glance.appwidget.GlanceAppWidgetManager(this@SingleNoteWidgetConfigureActivity).getGlanceIdBy(appWidgetId)
                androidx.glance.appwidget.state.updateAppWidgetState(
                    context = this@SingleNoteWidgetConfigureActivity,
                    glanceId = glanceId
                ) { prefs ->
                    prefs[androidx.datastore.preferences.core.stringPreferencesKey("note_id")] = noteId
                }
                SingleNoteGlanceWidget().update(this@SingleNoteWidgetConfigureActivity, glanceId)
                android.util.Log.d("SingleNoteWidget", "Glance update successful for glanceId: $glanceId")
            } catch (e: Exception) {
                android.util.Log.e("SingleNoteWidget", "Glance update failed, falling back to broadcast", e)
                // Trigger widget update via broadcast (Glance receiver handles it)
                val updateIntent = Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE).apply {
                    component = android.content.ComponentName(this@SingleNoteWidgetConfigureActivity, SingleNoteWidget::class.java)
                    putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, intArrayOf(appWidgetId))
                }
                sendBroadcast(updateIntent)
            }

            // Set result OK and finish
            val resultValue = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
            setResult(RESULT_OK, resultValue)
            finish()
        }
    }

    /**
     * One-line body preview for the note picker.
     *
     * The raw `content` column is either checklist markdown (`- [x] Milk`) or the
     * editor's HTML (`<p>...</p>`), so showing it verbatim leaked both the markdown
     * checkbox markers and the HTML tags into this list. Checklist markers become real
     * checkbox glyphs; everything else is run through the HTML parser so tags and
     * entities resolve to plain text.
     */
    private fun buildPreview(note: NoteEntity): String {
        return note.content.lines()
            .asSequence()
            .filter { it.isNotBlank() }
            .map { formatPreviewLine(it) }
            .filter { it.isNotBlank() }
            .take(3)
            .joinToString("   ")
            .take(120)
    }

    // Shared with the widgets so the picker and the home screen agree.
    private fun formatPreviewLine(raw: String): String = WidgetText.previewLine(raw)
}
