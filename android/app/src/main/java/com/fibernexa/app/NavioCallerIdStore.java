package com.fibernexa.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.os.Build;
import android.text.TextUtils;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Local-only SQLite store, Algerian phone normalizer, and privacy-aware notification helper
 * for incoming fault call identification while NAVIO is closed and offline.
 */
public final class NavioCallerIdStore {
    private static final String TAG = "NavioCallerId";

    static final String PREFS_NAME = "navio_caller_id_prefs";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_LAST_RING_PHONE = "last_ring_phone";
    private static final String KEY_LAST_RING_AT = "last_ring_at";
    private static final String KEY_LAST_SYNC_AT = "last_sync_at";
    private static final long DEDUPE_WINDOW_MS = 6000L;

    static final String DB_NAME = "navio_caller_id.db";
    private static final int DB_VERSION = 1;
    private static final String TABLE_INDEX = "caller_index";

    private static final String CHANNEL_ID = "navio_incoming_fault_caller_id";
    private static final String CHANNEL_NAME = "هوية المتصل - أعطال NAVIO";
    private static final int NOTIFICATION_ID_CALL = 7401;
    private static final int NOTIFICATION_ID_TEST = 7402;
    private static final String LOCKSCREEN_PUBLIC_TITLE = "زبون عطل";

    private static final Object DB_LOCK = new Object();

    private NavioCallerIdStore() {}

    static SharedPreferences getPrefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    static boolean isEnabled(Context context) {
        return getPrefs(context).getBoolean(KEY_ENABLED, false);
    }

    static void setEnabled(Context context, boolean enabled) {
        SharedPreferences.Editor editor = getPrefs(context).edit().putBoolean(KEY_ENABLED, enabled);
        if (!enabled) {
            editor.remove(KEY_LAST_RING_PHONE);
            editor.remove(KEY_LAST_RING_AT);
            editor.remove(KEY_LAST_SYNC_AT);
        }
        editor.apply();
    }

    static long getLastSyncAt(Context context) {
        return getPrefs(context).getLong(KEY_LAST_SYNC_AT, 0L);
    }

    static boolean shouldDedupeRing(Context context, String normalizedPhone) {
        if (TextUtils.isEmpty(normalizedPhone)) return true;
        SharedPreferences prefs = getPrefs(context);
        long now = System.currentTimeMillis();
        String prevPhone = prefs.getString(KEY_LAST_RING_PHONE, "");
        long prevAt = prefs.getLong(KEY_LAST_RING_AT, 0L);
        if (normalizedPhone.equals(prevPhone) && (now - prevAt) >= 0 && (now - prevAt) < DEDUPE_WINDOW_MS) {
            return true;
        }
        prefs.edit()
            .putString(KEY_LAST_RING_PHONE, normalizedPhone)
            .putLong(KEY_LAST_RING_AT, now)
            .apply();
        return false;
    }

    static void clearLastRing(Context context) {
        getPrefs(context).edit()
            .remove(KEY_LAST_RING_PHONE)
            .remove(KEY_LAST_RING_AT)
            .apply();
    }

    /**
     * Normalizes Algerian mobile/landline phone numbers across +213 / 00213 / 213 / 0 formats
     * and converts Arabic-Indic digits to ASCII digits.
     */
    static String normalizePhone(String raw) {
        if (raw == null) return "";
        StringBuilder digits = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if (ch >= '0' && ch <= '9') {
                digits.append(ch);
            } else if (ch >= '\u0660' && ch <= '\u0669') {
                digits.append((char) ('0' + (ch - '\u0660')));
            } else if (ch >= '\u06F0' && ch <= '\u06F9') {
                digits.append((char) ('0' + (ch - '\u06F0')));
            }
        }
        String d = digits.toString();
        if (d.isEmpty()) return "";

        if (d.startsWith("002130") && d.length() >= 14) {
            return d.substring(5);
        }
        if (d.startsWith("00213") && d.length() >= 13) {
            return "0" + d.substring(5);
        }
        if (d.startsWith("2130") && d.length() >= 12) {
            return d.substring(3);
        }
        if (d.startsWith("213") && d.length() >= 11) {
            return "0" + d.substring(3);
        }
        if (d.startsWith("0")) {
            return d;
        }
        if (d.length() == 9 && (d.charAt(0) == '5' || d.charAt(0) == '6' || d.charAt(0) == '7')) {
            return "0" + d;
        }
        if (d.length() == 8 && (d.charAt(0) == '2' || d.charAt(0) == '3' || d.charAt(0) == '4')) {
            return "0" + d;
        }
        return d;
    }

    static int statusPriority(String status) {
        if ("in_progress".equals(status)) return 3;
        if ("pending".equals(status)) return 2;
        if ("completed".equals(status)) return 1;
        return 0;
    }

    /**
     * Fully rebuilds navio_caller_id.db inside a single atomic transaction
     * so deleted faults disappear immediately.
     */
    static int rebuildIndex(Context context, JSONArray records) {
        Context appContext = context.getApplicationContext();
        synchronized (DB_LOCK) {
            CallerIdDbHelper helper = new CallerIdDbHelper(appContext);
            SQLiteDatabase db = null;
            int inserted = 0;
            try {
                db = helper.getWritableDatabase();
                db.beginTransaction();
                db.delete(TABLE_INDEX, null, null);
                if (records != null) {
                    for (int i = 0; i < records.length(); i++) {
                        JSONObject item = records.optJSONObject(i);
                        if (item == null) continue;
                        String phoneKey = normalizePhone(item.optString("phoneKey", item.optString("phone", "")));
                        if (phoneKey.isEmpty()) continue;

                        String customerName = safeTrim(item.optString("customerName", ""));
                        String neighborhood = safeTrim(item.optString("neighborhood", ""));
                        String pboNumber = safeTrim(item.optString("pboNumber", ""));
                        String status = safeTrim(item.optString("status", ""));
                        String statusLabel = safeTrim(item.optString("statusLabel", ""));
                        long updatedAt = item.optLong("updatedAt", 0L);

                        ContentValues values = new ContentValues();
                        values.put("phone_key", phoneKey);
                        values.put("customer_name", customerName);
                        values.put("neighborhood", neighborhood);
                        values.put("pbo_number", pboNumber);
                        values.put("fault_status", status);
                        values.put("status_label", statusLabel);
                        values.put("status_priority", statusPriority(status));
                        values.put("updated_at", updatedAt);
                        db.insert(TABLE_INDEX, null, values);
                        inserted++;
                    }
                }
                db.setTransactionSuccessful();
                getPrefs(appContext).edit().putLong(KEY_LAST_SYNC_AT, System.currentTimeMillis()).apply();
            } catch (Exception e) {
                Log.e(TAG, "Failed to rebuild caller ID index", e);
                throw e;
            } finally {
                if (db != null) {
                    if (db.inTransaction()) {
                        db.endTransaction();
                    }
                    db.close();
                }
                helper.close();
            }
            return inserted;
        }
    }

    /**
     * Completely deletes navio_caller_id.db from device storage when the feature is disabled.
     */
    static boolean deleteDatabase(Context context) {
        Context appContext = context.getApplicationContext();
        synchronized (DB_LOCK) {
            try {
                NotificationManagerCompat.from(appContext).cancel(NOTIFICATION_ID_CALL);
            } catch (Exception ignored) {
            }
            try {
                return appContext.deleteDatabase(DB_NAME);
            } catch (Exception e) {
                Log.e(TAG, "Failed to delete caller ID database", e);
                return false;
            }
        }
    }

    static int getIndexedCount(Context context) {
        Context appContext = context.getApplicationContext();
        synchronized (DB_LOCK) {
            if (!appContext.getDatabasePath(DB_NAME).exists()) {
                return 0;
            }
            CallerIdDbHelper helper = new CallerIdDbHelper(appContext);
            SQLiteDatabase db = null;
            Cursor cursor = null;
            try {
                db = helper.getReadableDatabase();
                cursor = db.rawQuery("SELECT COUNT(*) FROM " + TABLE_INDEX, null);
                if (cursor.moveToFirst()) {
                    return cursor.getInt(0);
                }
                return 0;
            } catch (Exception e) {
                Log.w(TAG, "Unable to count caller ID rows", e);
                return 0;
            } finally {
                if (cursor != null) cursor.close();
                if (db != null) db.close();
                helper.close();
            }
        }
    }

    static CallerMatch findMatch(Context context, String rawPhone) {
        String phoneKey = normalizePhone(rawPhone);
        if (phoneKey.isEmpty()) return null;

        Context appContext = context.getApplicationContext();
        synchronized (DB_LOCK) {
            if (!appContext.getDatabasePath(DB_NAME).exists()) {
                return null;
            }
            CallerIdDbHelper helper = new CallerIdDbHelper(appContext);
            SQLiteDatabase db = null;
            Cursor cursor = null;
            try {
                db = helper.getReadableDatabase();
                String sql = "SELECT customer_name, neighborhood, pbo_number, fault_status, status_label, updated_at "
                    + "FROM " + TABLE_INDEX + " "
                    + "WHERE phone_key = ? "
                    + "ORDER BY status_priority DESC, updated_at DESC "
                    + "LIMIT 1";
                cursor = db.rawQuery(sql, new String[]{phoneKey});
                if (cursor.moveToFirst()) {
                    return new CallerMatch(
                        phoneKey,
                        safeTrim(cursor.getString(0)),
                        safeTrim(cursor.getString(1)),
                        safeTrim(cursor.getString(2)),
                        safeTrim(cursor.getString(3)),
                        safeTrim(cursor.getString(4)),
                        cursor.getLong(5)
                    );
                }
                return null;
            } catch (Exception e) {
                Log.e(TAG, "Failed to query caller ID index", e);
                return null;
            } finally {
                if (cursor != null) cursor.close();
                if (db != null) db.close();
                helper.close();
            }
        }
    }

    static boolean canPostNotifications(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    static boolean showMatchNotification(Context context, CallerMatch match, boolean isTest) {
        if (match == null) return false;
        Context appContext = context.getApplicationContext();
        if (!canPostNotifications(appContext)) {
            return false;
        }

        ensureNotificationChannel(appContext);

        Intent openIntent = new Intent(appContext, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(
            appContext,
            isTest ? NOTIFICATION_ID_TEST : NOTIFICATION_ID_CALL,
            openIntent,
            piFlags
        );

        // Lock-screen public notification: strictly hides customer name and details.
        Notification publicVersion = new NotificationCompat.Builder(appContext, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(LOCKSCREEN_PUBLIC_TITLE)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .build();

        String title = match.customerName.isEmpty() ? LOCKSCREEN_PUBLIC_TITLE : match.customerName;
        if (isTest) {
            title = "[اختبار] " + title;
        }

        List<String> summaryParts = new ArrayList<>();
        if (!match.neighborhood.isEmpty()) {
            summaryParts.add(match.neighborhood);
        }
        if (!match.pboNumber.isEmpty()) {
            summaryParts.add("PBO " + match.pboNumber);
        }
        String statusText = !match.statusLabel.isEmpty() ? match.statusLabel : fallbackStatusLabel(match.faultStatus);
        if (!statusText.isEmpty()) {
            summaryParts.add(statusText);
        }
        String compactText = TextUtils.join(" • ", summaryParts);

        List<String> bigParts = new ArrayList<>();
        if (!match.neighborhood.isEmpty()) {
            bigParts.add("الحي: " + match.neighborhood);
        }
        if (!match.pboNumber.isEmpty()) {
            bigParts.add("PBO: " + match.pboNumber);
        }
        if (!statusText.isEmpty()) {
            bigParts.add("الحالة: " + statusText);
        }
        String bigText = bigParts.isEmpty() ? compactText : TextUtils.join("\n", bigParts);

        Notification notification = new NotificationCompat.Builder(appContext, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(title)
            .setContentText(compactText)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(bigText))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicVersion)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)
            .setContentIntent(contentIntent)
            .setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_VIBRATE)
            .build();

        NotificationManagerCompat.from(appContext)
            .notify(isTest ? NOTIFICATION_ID_TEST : NOTIFICATION_ID_CALL, notification);
        return true;
    }

    private static void ensureNotificationChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel existing = manager.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("إشعار محلي عند ورود مكالمة من رقم مسجل في أعطال NAVIO");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        channel.enableVibration(true);
        manager.createNotificationChannel(channel);
    }

    private static String fallbackStatusLabel(String status) {
        if ("in_progress".equals(status)) return "قيد المعالجة";
        if ("pending".equals(status)) return "قيد الانتظار";
        if ("completed".equals(status)) return "مكتمل";
        return status != null ? status : "";
    }

    private static String safeTrim(String value) {
        return value == null ? "" : value.trim();
    }

    static final class CallerMatch {
        final String phoneKey;
        final String customerName;
        final String neighborhood;
        final String pboNumber;
        final String faultStatus;
        final String statusLabel;
        final long updatedAt;

        CallerMatch(
            String phoneKey,
            String customerName,
            String neighborhood,
            String pboNumber,
            String faultStatus,
            String statusLabel,
            long updatedAt
        ) {
            this.phoneKey = phoneKey;
            this.customerName = customerName;
            this.neighborhood = neighborhood;
            this.pboNumber = pboNumber;
            this.faultStatus = faultStatus;
            this.statusLabel = statusLabel;
            this.updatedAt = updatedAt;
        }
    }

    private static final class CallerIdDbHelper extends SQLiteOpenHelper {
        CallerIdDbHelper(Context context) {
            super(context, DB_NAME, null, DB_VERSION);
        }

        @Override
        public void onCreate(SQLiteDatabase db) {
            db.execSQL(
                "CREATE TABLE IF NOT EXISTS " + TABLE_INDEX + " ("
                    + "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                    + "phone_key TEXT NOT NULL, "
                    + "customer_name TEXT, "
                    + "neighborhood TEXT, "
                    + "pbo_number TEXT, "
                    + "fault_status TEXT, "
                    + "status_label TEXT, "
                    + "status_priority INTEGER NOT NULL DEFAULT 0, "
                    + "updated_at INTEGER NOT NULL DEFAULT 0"
                    + ")"
            );
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_caller_phone_key ON " + TABLE_INDEX + "(phone_key)");
        }

        @Override
        public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
            db.execSQL("DROP TABLE IF EXISTS " + TABLE_INDEX);
            onCreate(db);
        }
    }
}
