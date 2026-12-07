package com.jackbarkerapps.openkeep.data

import androidx.room.Database
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(entities = [NoteEntity::class], version = 5)
abstract class AppDatabase : RoomDatabase() {
    abstract fun noteDao(): NoteDao

    companion object {
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL("ALTER TABLE notes ADD COLUMN images TEXT NOT NULL DEFAULT '[]'")
            }
        }

        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL("ALTER TABLE notes ADD COLUMN reminder INTEGER")
                database.execSQL("ALTER TABLE notes ADD COLUMN recurrence TEXT")
            }
        }

        // Nullable, so every existing row reads back as NULL -> default colour.
        // Non-destructive and needs no backfill. Note a v4 database cannot be
        // opened by a v3 build, so do not sideload an older APK over it.
        val MIGRATION_3_4 = object : Migration(3, 4) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL("ALTER TABLE notes ADD COLUMN color TEXT")
            }
        }

        // Custom note order. Nullable like color: existing rows read back as
        // "never placed". Same caveat: a v4 build cannot open a v5 database.
        val MIGRATION_4_5 = object : Migration(4, 5) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL("ALTER TABLE notes ADD COLUMN position TEXT")
                database.execSQL("ALTER TABLE notes ADD COLUMN positionAt INTEGER")
            }
        }
    }
}
