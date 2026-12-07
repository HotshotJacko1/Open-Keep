package com.jackbarkerapps.openkeep.data

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "notes")
data class NoteEntity(
    @PrimaryKey
    val id: String,
    val title: String,
    val content: String, // MD content or JSON string for lists
    val type: String, // "TEXT" or "LIST"
    val createdAt: Long,
    val updatedAt: Long,
    val isPinned: Boolean,
    val isArchived: Boolean,
    val deleted: Boolean,
    val tags: String, // Serialized JSON array
    val syncState: String, // SYNCED, PENDING, FAILED
    val images: String = "[]", // Serialized JSON array
    val reminder: Long? = null,
    val recurrence: String? = null, // Serialized JSON object
    val color: String? = null, // Palette id from src/lib/note-colors.ts; null = default
    // Custom order (docs/plans/custom-note-order.md): a key from src/lib/note-order.ts,
    // and when the note was last moved. null = never placed.
    val position: String? = null,
    val positionAt: Long? = null
)
