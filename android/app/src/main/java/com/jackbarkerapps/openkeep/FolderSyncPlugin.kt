// Copyright (c) 2026. Licensed under AGPLv3.
package com.jackbarkerapps.openkeep

import android.app.Activity
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.FileNotFoundException
import java.io.IOException
import java.util.concurrent.Executors

/**
 * The folder for folder sync (src/lib/folder-access.ts, docs/plans/folder-sync.md).
 *
 * The user picks it in Android's own folder picker, which gives the app lasting
 * access to that folder and nothing else, so no storage permission is needed.
 * The web side never sends a path, and only the names SyncFolder knows can be
 * read, written or deleted.
 */
@CapacitorPlugin(name = "FolderSync")
class FolderSyncPlugin : Plugin() {

    // One at a time, in order: a write is several steps.
    private val worker = Executors.newSingleThreadExecutor()

    private val prefs by lazy { context.getSharedPreferences("folder_sync", Context.MODE_PRIVATE) }

    override fun handleOnDestroy() {
        worker.shutdown()
    }

    @PluginMethod
    fun pick(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        )
        try {
            startActivityForResult(call, intent, "folderPicked")
        } catch (e: android.content.ActivityNotFoundException) {
            call.reject("No folder picker on this device", "FOLDER_UNAVAILABLE", e)
        }
    }

    @ActivityCallback
    private fun folderPicked(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val tree = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || tree == null) {
            call.resolve(JSObject()) // cancelled
            return
        }
        run(call) {
            // Another app's folder (a cloud app, say) can answer from the network, or late, or
            // with a copy it hasn't uploaded. Only the phone's storage behaves like a folder.
            if (tree.authority != LOCAL_STORAGE) throw SyncFolderException("FOLDER_NOT_LOCAL", "Not a folder on this device")
            val resolver = context.contentResolver
            resolver.takePersistableUriPermission(tree, PERMISSION)
            val folder = SyncFolder(resolver, tree)
            try {
                folder.checkWritable()
            } catch (e: Exception) {
                if (tree.toString() != prefs.getString(TREE, null)) release(tree)
                throw e
            }
            val previous = prefs.getString(TREE, null)
            prefs.edit().putString(TREE, tree.toString()).commit()
            if (previous != null && previous != tree.toString()) release(Uri.parse(previous))
            JSObject().put("name", folder.name())
        }
    }

    @PluginMethod
    fun list(call: PluginCall) = run(call) {
        val files = JSArray()
        for (file in folder().list()) {
            files.put(JSObject().put("name", file.name).put("size", file.size).put("modified", file.modified))
        }
        JSObject().put("files", files)
    }

    @PluginMethod
    fun read(call: PluginCall) = run(call) {
        val data = folder().read(call.getString("name").orEmpty())
        // No "data" at all means the file isn't there.
        JSObject().apply { if (data != null) put("data", data) }
    }

    @PluginMethod
    fun write(call: PluginCall) = run(call) {
        val data = call.getString("data") ?: throw IllegalArgumentException("data is required")
        folder().write(call.getString("name").orEmpty(), data)
        JSObject()
    }

    @PluginMethod
    fun remove(call: PluginCall) = run(call) {
        folder().remove(call.getString("name").orEmpty())
        JSObject()
    }

    @PluginMethod
    fun forget(call: PluginCall) = run(call) {
        prefs.getString(TREE, null)?.let { release(Uri.parse(it)) }
        prefs.edit().remove(TREE).commit()
        JSObject()
    }

    private fun folder(): SyncFolder {
        val tree = prefs.getString(TREE, null) ?: throw SyncFolderException("FOLDER_UNAVAILABLE", "No folder chosen")
        return SyncFolder(context.contentResolver, Uri.parse(tree))
    }

    private fun release(tree: Uri) {
        try {
            context.contentResolver.releasePersistableUriPermission(tree, PERMISSION)
        } catch (e: SecurityException) {
            // Already gone.
        }
    }

    private fun run(call: PluginCall, work: () -> JSObject) {
        worker.execute {
            try {
                call.resolve(work())
            } catch (e: SyncFolderException) {
                call.reject(e.message, e.code, e)
            } catch (e: Exception) {
                call.reject(e.message ?: "The sync folder failed", e)
            }
        }
    }

    companion object {
        private const val TREE = "tree"
        /** Internal storage and SD cards. */
        private const val LOCAL_STORAGE = "com.android.externalstorage.documents"
        private const val PERMISSION = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    }
}

class SyncFolderException(val code: String, message: String, cause: Throwable? = null) : IOException(message, cause)

/**
 * The sync files in one picked folder, through Android's document API.
 *
 * That API can't replace a file: renaming onto a name that's taken makes
 * "notes (1).json". So a write goes: whole new file as "….tmp", read back and
 * compared, renamed "….new", original deleted, "….new" renamed into place. A
 * ".new" file is therefore always complete, and if the app is ended between the
 * last two steps, the next access finishes the job (recover).
 */
class SyncFolder(private val resolver: ContentResolver, private val tree: Uri) {

    class Entry(val id: String, val name: String, val size: Long, val modified: Long)

    private val folderId: String = DocumentsContract.getTreeDocumentId(tree)
    private val folderUri: Uri = DocumentsContract.buildDocumentUriUsingTree(tree, folderId)

    /** What the picker called it, or the last part of its path. */
    fun name(): String {
        val shown = reachable {
            resolver.query(folderUri, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0) else null
            }
        }
        return shown ?: folderId.substringAfterLast('/').substringAfterLast(':')
    }

    fun list(): List<Entry> = recover(entries()).filter { isSyncFile(it.name) }

    fun read(name: String): String? {
        checkName(name)
        val entry = recover(entries()).find { it.name == name } ?: return null
        return try {
            readText(uriOf(entry.id))
        } catch (e: FileNotFoundException) {
            null // replaced or deleted since it was listed
        }
    }

    fun write(name: String, text: String) {
        checkName(name)
        val before = recover(entries())
        before.find { it.name == temporary(name) }?.let { delete(it.id) }

        var uri = create(temporary(name))
        try {
            (resolver.openOutputStream(uri, "wt") ?: throw IOException("Couldn't open the new file")).use {
                it.write(text.toByteArray(Charsets.UTF_8))
                it.flush()
            }
            if (readText(uri) != text) throw IOException("The new file wasn't saved whole")
        } catch (e: Exception) {
            try { DocumentsContract.deleteDocument(resolver, uri) } catch (ignored: Exception) {}
            throw e
        }
        uri = rename(uri, complete(name))
        before.find { it.name == name }?.let { delete(it.id) }
        rename(uri, name)
    }

    fun remove(name: String) {
        checkName(name)
        recover(entries()).find { it.name == name }?.let { delete(it.id) }
    }

    fun checkWritable() {
        entries().find { it.name == CHECK_FILE }?.let { delete(it.id) }
        try {
            val uri = create(CHECK_FILE)
            resolver.openOutputStream(uri, "wt")?.use { it.write(1) } ?: throw IOException("Couldn't open the file")
            DocumentsContract.deleteDocument(resolver, uri)
        } catch (e: SyncFolderException) {
            throw e
        } catch (e: Exception) {
            throw SyncFolderException("FOLDER_READ_ONLY", "Files can't be saved in this folder", e)
        }
    }

    /** Finishes a write that was cut off after its new file was complete. */
    private fun recover(entries: List<Entry>): List<Entry> {
        var changed = false
        for (entry in entries) {
            val name = finalNameOf(entry.name) ?: continue
            // The original is still there: that write never got to replace it, and the next sync redoes it.
            if (entries.any { it.name == name }) delete(entry.id) else rename(uriOf(entry.id), name)
            changed = true
        }
        return if (changed) entries() else entries
    }

    /**
     * Everything in the folder. For a folder that's gone Android answers with an
     * empty list, so the folder itself is looked up first.
     */
    private fun entries(): List<Entry> = reachable {
        val exists = resolver.query(folderUri, arrayOf(Document.COLUMN_MIME_TYPE), null, null, null)?.use {
            it.moveToFirst() && it.getString(0) == Document.MIME_TYPE_DIR
        } ?: false
        if (!exists) throw FileNotFoundException("The folder isn't there")

        val columns = arrayOf(
            Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_SIZE,
            Document.COLUMN_LAST_MODIFIED, Document.COLUMN_MIME_TYPE
        )
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, folderId)
        val found = mutableListOf<Entry>()
        val cursor = resolver.query(children, columns, null, null, null) ?: throw IOException("The folder can't be listed")
        cursor.use {
            while (it.moveToNext()) {
                if (it.getString(4) == Document.MIME_TYPE_DIR) continue
                val name = it.getString(1) ?: continue
                found.add(Entry(it.getString(0), name, it.getLong(2), it.getLong(3)))
            }
        }
        found
    }

    /** Turns "no such folder" and "access taken away" into the code the web side knows. */
    private fun <T> reachable(work: () -> T): T = try {
        work()
    } catch (e: SecurityException) {
        throw SyncFolderException("FOLDER_UNAVAILABLE", "No access to the folder any more", e)
    } catch (e: FileNotFoundException) {
        throw SyncFolderException("FOLDER_UNAVAILABLE", "The folder isn't there", e)
    } catch (e: IllegalArgumentException) {
        // What the storage provider throws for a path that no longer exists.
        throw SyncFolderException("FOLDER_UNAVAILABLE", "The folder isn't there", e)
    }

    private fun uriOf(id: String): Uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)

    private fun readText(uri: Uri): String =
        (resolver.openInputStream(uri) ?: throw FileNotFoundException()).use { it.readBytes().toString(Charsets.UTF_8) }

    // octet-stream, or Android adds an extension to match the type.
    private fun create(name: String): Uri =
        DocumentsContract.createDocument(resolver, folderUri, "application/octet-stream", name)
            ?: throw IOException("Couldn't create a file in the folder")

    private fun rename(uri: Uri, name: String): Uri =
        DocumentsContract.renameDocument(resolver, uri, name) ?: throw IOException("Couldn't rename a file in the folder")

    private fun delete(id: String) {
        try {
            DocumentsContract.deleteDocument(resolver, uriOf(id))
        } catch (e: FileNotFoundException) {
            // Already gone.
        } catch (e: IllegalArgumentException) {
            // The same, as the storage provider says it.
        }
    }

    companion object {
        private const val CHECK_FILE = ".open-keep-check.tmp"

        /** The same rule as FOLDER_FILE_RE in src/lib/folder-access.ts. */
        private val SYNC_FILE = Regex(
            "(notes|encrypted_master_key|encrypted_master_key_v2)" +
                "(\\.sync-conflict-[0-9]{8}-[0-9]{6}(-[A-Za-z0-9]{1,20})?)?\\.json"
        )

        fun isSyncFile(name: String): Boolean = SYNC_FILE.matches(name)

        private fun checkName(name: String) = require(isSyncFile(name)) { "Not a sync file name" }

        fun temporary(name: String) = ".open-keep-$name.tmp"
        fun complete(name: String) = ".open-keep-$name.new"

        /** "notes.json" for ".open-keep-notes.json.new"; null for any other name. */
        fun finalNameOf(name: String): String? =
            name.removeSurrounding(".open-keep-", ".new").takeIf { it != name && isSyncFile(it) }
    }
}
