package com.fibernexa.app;

import android.Manifest;
import android.app.KeyguardManager;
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
import android.provider.CallLog;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Local-only SQLite store, Algerian phone normalizer, overlay preferences, and privacy-aware
 * notification helper for incoming fault call identification while NAVIO is closed and offline.
 *
 * NOTE: navio_caller_id.db is an isolated native cache separate from the app's IndexedDB (DB_VERSION=3).
 */
public final class NavioCallerIdStore {
    private static final String TAG = "NavioCallerId";

    static final String PREFS_NAME = "navio_caller_id_prefs";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_INCOMING_ENABLED = "incoming_enabled";
    private static final String KEY_OUTGOING_ENABLED = "outgoing_enabled";
    private static final String KEY_HIDE_FULL_NAME = "hide_full_name";
    private static final String KEY_HAS_OVERLAY_POS = "has_overlay_pos";
    private static final String KEY_OVERLAY_X = "overlay_x";
    private static final String KEY_OVERLAY_Y = "overlay_y";
    private static final String KEY_LAST_CALL_STATE = "last_call_state";
    private static final String KEY_OUTGOING_ACTIVE = "outgoing_active";
    private static final String KEY_LAST_SYNC_AT = "last_sync_at";
    private static final String KEY_PENDING_ACTION = "pending_launch_action";
    private static final String KEY_PENDING_FAULT_ID = "pending_launch_fault_id";
    private static final String KEY_PENDING_PBO_ID = "pending_launch_pbo_id";
    private static final long DEDUPE_WINDOW_MS = 6000L;
    private static final long OUTGOING_DEDUPE_WINDOW_MS = 10000L;
    private static final long CALL_LOG_LOOKBACK_MS = 15000L;

    // In-memory only dedupe markers: phone numbers from calls/CallLog are NEVER persisted to disk.
    private static volatile int lastIncomingHash = 0;
    private static volatile long lastIncomingAt = 0L;
    private static volatile int lastOutgoingHash = 0;
    private static volatile long lastOutgoingAt = 0L;
    private static volatile long lastOutgoingTriggerAt = 0L;

    static final String ACTION_EXTRA_NAME = "navio_caller_action";
    static final String EXTRA_FAULT_ID = "navio_fault_id";
    static final String EXTRA_PBO_ID = "navio_pbo_id";
    static final String ACTION_OPEN_FAULT = "open_fault";
    static final String ACTION_OPEN_MAP = "open_map";

    static final String DB_NAME = "navio_caller_id.db";
    private static final int DB_VERSION = 2;
    private static final String TABLE_INDEX = "caller_index";

    static final String CHANNEL_ID = "navio_incoming_fault_caller_id";
    private static final String CHANNEL_NAME = "هوية المتصل - أعطال NAVIO";
    static final String OVERLAY_CHANNEL_ID = "navio_caller_overlay_service";
    private static final String OVERLAY_CHANNEL_NAME = "بطاقة المتصل العائمة - NAVIO";
    private static final int NOTIFICATION_ID_CALL = 7401;
    private static final int NOTIFICATION_ID_TEST = 7402;
    static final String LOCKSCREEN_PUBLIC_TITLE = "زبون عطل";

    private static final Object DB_LOCK = new Object();

    private NavioCallerIdStore() {}

    static SharedPreferences getPrefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    static boolean isIncomingEnabled(Context context) {
        SharedPreferences prefs = getPrefs(context);
        if (prefs.contains(KEY_INCOMING_ENABLED)) {
            return prefs.getBoolean(KEY_INCOMING_ENABLED, false);
        }
        return prefs.getBoolean(KEY_ENABLED, false);
    }

    static boolean isOutgoingEnabled(Context context) {
        return getPrefs(context).getBoolean(KEY_OUTGOING_ENABLED, false);
    }

    static boolean isEnabled(Context context) {
        return isIncomingEnabled(context) || isOutgoingEnabled(context);
    }

    static void setIncomingEnabled(Context context, boolean enabled) {
        SharedPreferences prefs = getPrefs(context);
        boolean outgoing = prefs.getBoolean(KEY_OUTGOING_ENABLED, false);
        SharedPreferences.Editor editor = prefs.edit()
            .putBoolean(KEY_INCOMING_ENABLED, enabled)
            .putBoolean(KEY_ENABLED, enabled || outgoing);
        if (!enabled && !outgoing) {
            editor.remove(KEY_LAST_SYNC_AT);
            clearCallTracking(context);
        }
        editor.apply();
    }

    static void setOutgoingEnabled(Context context, boolean enabled) {
        SharedPreferences prefs = getPrefs(context);
        boolean incoming = isIncomingEnabled(context);
        SharedPreferences.Editor editor = prefs.edit()
            .putBoolean(KEY_INCOMING_ENABLED, incoming)
            .putBoolean(KEY_OUTGOING_ENABLED, enabled)
            .putBoolean(KEY_ENABLED, incoming || enabled);
        if (!incoming && !enabled) {
            editor.remove(KEY_LAST_SYNC_AT);
            clearCallTracking(context);
        }
        editor.apply();
    }

    static void setEnabled(Context context, boolean enabled) {
        setIncomingEnabled(context, enabled);
    }

    static boolean isHideFullName(Context context) {
        return getPrefs(context).getBoolean(KEY_HIDE_FULL_NAME, false);
    }

    static void setHideFullName(Context context, boolean hide) {
        getPrefs(context).edit().putBoolean(KEY_HIDE_FULL_NAME, hide).apply();
    }

    static boolean hasOverlayPosition(Context context) {
        return getPrefs(context).getBoolean(KEY_HAS_OVERLAY_POS, false);
    }

    static int getOverlayX(Context context, int defaultX) {
        return getPrefs(context).getInt(KEY_OVERLAY_X, defaultX);
    }

    static int getOverlayY(Context context, int defaultY) {
        return getPrefs(context).getInt(KEY_OVERLAY_Y, defaultY);
    }

    static void saveOverlayPosition(Context context, int x, int y) {
        getPrefs(context).edit()
            .putBoolean(KEY_HAS_OVERLAY_POS, true)
            .putInt(KEY_OVERLAY_X, x)
            .putInt(KEY_OVERLAY_Y, y)
            .apply();
    }

    static void savePendingLaunchAction(Context context, String action, String faultId, String pboId) {
        if (TextUtils.isEmpty(action)) return;
        getPrefs(context).edit()
            .putString(KEY_PENDING_ACTION, action)
            .putString(KEY_PENDING_FAULT_ID, safeTrim(faultId))
            .putString(KEY_PENDING_PBO_ID, safeTrim(pboId))
            .apply();
    }

    static PendingLaunchAction consumePendingLaunchAction(Context context) {
        SharedPreferences prefs = getPrefs(context);
        String action = prefs.getString(KEY_PENDING_ACTION, "");
        if (TextUtils.isEmpty(action)) return null;
        String faultId = prefs.getString(KEY_PENDING_FAULT_ID, "");
        String pboId = prefs.getString(KEY_PENDING_PBO_ID, "");
        prefs.edit()
            .remove(KEY_PENDING_ACTION)
            .remove(KEY_PENDING_FAULT_ID)
            .remove(KEY_PENDING_PBO_ID)
            .apply();
        return new PendingLaunchAction(action, faultId, pboId);
    }

    static boolean canDrawOverlays(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return true;
        }
        try {
            return Settings.canDrawOverlays(context.getApplicationContext());
        } catch (Exception e) {
            return false;
        }
    }

    static boolean isDeviceLocked(Context context) {
        try {
            KeyguardManager km = (KeyguardManager) context.getApplicationContext()
                .getSystemService(Context.KEYGUARD_SERVICE);
            if (km == null) return false;
            return km.isKeyguardLocked();
        } catch (Exception e) {
            return false;
        }
    }

    static long getLastSyncAt(Context context) {
        return getPrefs(context).getLong(KEY_LAST_SYNC_AT, 0L);
    }

    static String getLastCallState(Context context) {
        return getPrefs(context).getString(KEY_LAST_CALL_STATE, "");
    }

    static void setLastCallState(Context context, String state) {
        getPrefs(context).edit().putString(KEY_LAST_CALL_STATE, safeTrim(state)).apply();
    }

    static boolean isOutgoingActive(Context context) {
        return getPrefs(context).getBoolean(KEY_OUTGOING_ACTIVE, false);
    }

    static void setOutgoingActive(Context context, boolean active) {
        getPrefs(context).edit().putBoolean(KEY_OUTGOING_ACTIVE, active).apply();
    }

    static boolean shouldDedupeRing(Context context, String normalizedPhone) {
        if (TextUtils.isEmpty(normalizedPhone)) return true;
        long now = System.currentTimeMillis();
        int hash = normalizedPhone.hashCode();
        if (hash == lastIncomingHash && (now - lastIncomingAt) >= 0 && (now - lastIncomingAt) < DEDUPE_WINDOW_MS) {
            return true;
        }
        lastIncomingHash = hash;
        lastIncomingAt = now;
        return false;
    }

    static boolean shouldDedupeOutgoing(String normalizedPhone) {
        if (TextUtils.isEmpty(normalizedPhone)) return true;
        long now = System.currentTimeMillis();
        int hash = normalizedPhone.hashCode();
        if (hash == lastOutgoingHash && (now - lastOutgoingAt) >= 0 && (now - lastOutgoingAt) < OUTGOING_DEDUPE_WINDOW_MS) {
            return true;
        }
        lastOutgoingHash = hash;
        lastOutgoingAt = now;
        lastOutgoingTriggerAt = now;
        return false;
    }

    static void markOutgoingBroadcastReceived() {
        lastOutgoingTriggerAt = System.currentTimeMillis();
    }

    static boolean wasOutgoingRecentlyHandled() {
        long elapsed = System.currentTimeMillis() - lastOutgoingTriggerAt;
        return lastOutgoingTriggerAt > 0L && elapsed >= 0L && elapsed < OUTGOING_DEDUPE_WINDOW_MS;
    }

    static void clearLastRing(Context context) {
        lastIncomingHash = 0;
        lastIncomingAt = 0L;
    }

    static void clearCallTracking(Context context) {
        lastIncomingHash = 0;
        lastIncomingAt = 0L;
        lastOutgoingHash = 0;
        lastOutgoingAt = 0L;
        lastOutgoingTriggerAt = 0L;
        getPrefs(context).edit()
            .putBoolean(KEY_OUTGOING_ACTIVE, false)
            .apply();
    }

    static boolean hasReadCallLogPermission(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG)
            == PackageManager.PERMISSION_GRANTED;
    }

    @SuppressWarnings("deprecation")
    static boolean hasProcessOutgoingCallsPermission(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.PROCESS_OUTGOING_CALLS)
            == PackageManager.PERMISSION_GRANTED;
    }

    static boolean hasReadPhoneStatePermission(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_PHONE_STATE)
            == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * Fallback reader for outgoing calls on Android 10+ where NEW_OUTGOING_CALL may not fire.
     * Privacy: queries ONLY the single most recent outgoing row within the last 15 seconds,
     * returns the number strictly for immediate matching, and never stores or logs call history.
     */
    static String readLatestOutgoingNumberFromCallLog(Context context) {
        Context appContext = context.getApplicationContext();
        if (!hasReadCallLogPermission(appContext)) {
            return null;
        }
        Cursor cursor = null;
        try {
            long minTime = System.currentTimeMillis() - CALL_LOG_LOOKBACK_MS;
            String[] projection = new String[]{
                CallLog.Calls.NUMBER,
                CallLog.Calls.DATE,
                CallLog.Calls.TYPE
            };
            String selection = CallLog.Calls.TYPE + " = ? AND " + CallLog.Calls.DATE + " >= ?";
            String[] selectionArgs = new String[]{
                String.valueOf(CallLog.Calls.OUTGOING_TYPE),
                String.valueOf(minTime)
            };
            cursor = appContext.getContentResolver().query(
                CallLog.Calls.CONTENT_URI,
                projection,
                selection,
                selectionArgs,
                CallLog.Calls.DATE + " DESC"
            );
            if (cursor != null && cursor.moveToFirst()) {
                return cursor.getString(0);
            }
            return null;
        } catch (Exception e) {
            Log.w(TAG, "Unable to read latest outgoing call entry", e);
            return null;
        } finally {
            if (cursor != null) {
                cursor.close();
            }
        }
    }

    static void cancelCallNotification(Context context) {
        try {
            NotificationManagerCompat.from(context.getApplicationContext()).cancel(NOTIFICATION_ID_CALL);
        } catch (Exception ignored) {
        }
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

    static boolean isFaultOpen(String status) {
        return !"completed".equals(status);
    }

    static String formatDateShort(long timestampMs) {
        if (timestampMs <= 0L) return "";
        try {
            SimpleDateFormat sdf = new SimpleDateFormat("dd/MM/yyyy", Locale.US);
            return sdf.format(new Date(timestampMs));
        } catch (Exception e) {
            return "";
        }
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
                        String faultId = safeTrim(item.optString("faultId", ""));
                        String pboId = safeTrim(item.optString("pboId", ""));
                        int hasLocation = item.optBoolean("hasLocation", false) ? 1 : 0;
                        long faultDate = item.optLong("faultDate", updatedAt);

                        ContentValues values = new ContentValues();
                        values.put("phone_key", phoneKey);
                        values.put("customer_name", customerName);
                        values.put("neighborhood", neighborhood);
                        values.put("pbo_number", pboNumber);
                        values.put("fault_status", status);
                        values.put("status_label", statusLabel);
                        values.put("status_priority", statusPriority(status));
                        values.put("updated_at", updatedAt);
                        values.put("fault_id", faultId);
                        values.put("pbo_id", pboId);
                        values.put("has_location", hasLocation);
                        values.put("fault_date", faultDate);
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
            cancelCallNotification(appContext);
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
            Cursor countCursor = null;
            try {
                db = helper.getReadableDatabase();
                String whereClause = "phone_key = ?";
                String[] whereArgs = new String[]{phoneKey};
                String sql = "SELECT customer_name, neighborhood, pbo_number, fault_status, status_label, "
                    + "updated_at, fault_id, pbo_id, has_location, fault_date "
                    + "FROM " + TABLE_INDEX + " "
                    + "WHERE " + whereClause + " "
                    + "ORDER BY fault_date DESC, updated_at DESC "
                    + "LIMIT 1";
                cursor = db.rawQuery(sql, whereArgs);
                if (!cursor.moveToFirst()) {
                    // Fallback: match by trailing digits (handles +213 / 0 / prefix differences).
                    cursor.close();
                    cursor = null;
                    if (phoneKey.length() < 8) {
                        return null;
                    }
                    String suffix = phoneKey.length() >= 9
                        ? phoneKey.substring(phoneKey.length() - 9)
                        : phoneKey.substring(phoneKey.length() - 8);
                    whereClause = "phone_key LIKE ?";
                    whereArgs = new String[]{"%" + suffix};
                    sql = "SELECT customer_name, neighborhood, pbo_number, fault_status, status_label, "
                        + "updated_at, fault_id, pbo_id, has_location, fault_date "
                        + "FROM " + TABLE_INDEX + " "
                        + "WHERE " + whereClause + " "
                        + "ORDER BY fault_date DESC, updated_at DESC "
                        + "LIMIT 1";
                    cursor = db.rawQuery(sql, whereArgs);
                    if (!cursor.moveToFirst()) {
                        return null;
                    }
                }

                int totalFaults = 1;
                try {
                    String countSql = "SELECT COUNT(DISTINCT CASE WHEN fault_id IS NOT NULL AND fault_id != '' "
                        + "THEN fault_id ELSE CAST(id AS TEXT) END) "
                        + "FROM " + TABLE_INDEX + " WHERE " + whereClause;
                    countCursor = db.rawQuery(countSql, whereArgs);
                    if (countCursor.moveToFirst()) {
                        totalFaults = Math.max(1, countCursor.getInt(0));
                    }
                } catch (Exception ignored) {
                }

                return new CallerMatch(
                    phoneKey,
                    safeTrim(cursor.getString(0)),
                    safeTrim(cursor.getString(1)),
                    safeTrim(cursor.getString(2)),
                    safeTrim(cursor.getString(3)),
                    safeTrim(cursor.getString(4)),
                    cursor.getLong(5),
                    safeTrim(cursor.getString(6)),
                    safeTrim(cursor.getString(7)),
                    cursor.getInt(8) == 1,
                    cursor.getLong(9),
                    Math.max(0, totalFaults - 1)
                );
            } catch (Exception e) {
                Log.e(TAG, "Failed to query caller ID index", e);
                return null;
            } finally {
                if (countCursor != null) countCursor.close();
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
        return showMatchNotification(context, match, isTest, false);
    }

    static boolean showMatchNotification(
        Context context,
        CallerMatch match,
        boolean isTest,
        boolean isOutgoing
    ) {
        if (match == null) return false;
        Context appContext = context.getApplicationContext();
        if (!canPostNotifications(appContext)) {
            return false;
        }

        ensureNotificationChannel(appContext);

        Intent openIntent = new Intent(appContext, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (!TextUtils.isEmpty(match.faultId)) {
            openIntent.putExtra(ACTION_EXTRA_NAME, ACTION_OPEN_FAULT);
            openIntent.putExtra(EXTRA_FAULT_ID, match.faultId);
        }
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

        int callIcon = isOutgoing
            ? android.R.drawable.sym_call_outgoing
            : android.R.drawable.sym_call_incoming;

        // Lock-screen public notification: strictly hides customer name and details.
        Notification publicVersion = new NotificationCompat.Builder(appContext, CHANNEL_ID)
            .setSmallIcon(callIcon)
            .setContentTitle(LOCKSCREEN_PUBLIC_TITLE)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .build();

        boolean locked = !isTest && isDeviceLocked(appContext);
        boolean hideName = isHideFullName(appContext);

        // When phone is locked, show ONLY "زبون عطل" with zero personal details.
        if (locked) {
            Notification lockedNotification = new NotificationCompat.Builder(appContext, CHANNEL_ID)
                .setSmallIcon(callIcon)
                .setContentTitle(LOCKSCREEN_PUBLIC_TITLE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setPublicVersion(publicVersion)
                .setAutoCancel(true)
                .setContentIntent(contentIntent)
                .setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_VIBRATE)
                .build();
            NotificationManagerCompat.from(appContext).notify(NOTIFICATION_ID_CALL, lockedNotification);
            return true;
        }

        String directionLabel = isOutgoing ? "مكالمة صادرة" : "مكالمة واردة";
        String areaPbo = buildAreaPboLabel(match.neighborhood, match.pboNumber);
        String title;
        if (hideName) {
            title = areaPbo.isEmpty() ? LOCKSCREEN_PUBLIC_TITLE : areaPbo;
        } else {
            title = match.customerName.isEmpty() ? LOCKSCREEN_PUBLIC_TITLE : match.customerName;
        }
        if (isTest) {
            title = "[اختبار] " + title;
        }

        String openClosedLabel = isFaultOpen(match.faultStatus) ? "مفتوح" : "مغلق";
        String dateLabel = formatDateShort(match.faultDate > 0 ? match.faultDate : match.updatedAt);

        List<String> summaryParts = new ArrayList<>();
        summaryParts.add(directionLabel);
        if (!hideName && !areaPbo.isEmpty()) {
            summaryParts.add(areaPbo);
        }
        summaryParts.add(openClosedLabel);
        if (!dateLabel.isEmpty()) {
            summaryParts.add(dateLabel);
        }
        if (match.extraFaultsCount > 0) {
            summaryParts.add("+" + match.extraFaultsCount + " أخرى");
        }
        String compactText = TextUtils.join(" • ", summaryParts);

        List<String> bigParts = new ArrayList<>();
        bigParts.add(directionLabel);
        if (!areaPbo.isEmpty()) {
            bigParts.add(areaPbo);
        }
        bigParts.add("الحالة: " + openClosedLabel + (dateLabel.isEmpty() ? "" : " (" + dateLabel + ")"));
        if (match.extraFaultsCount > 0) {
            bigParts.add("أعطال أخرى لنفس الرقم: " + match.extraFaultsCount);
        }
        String bigText = bigParts.isEmpty() ? compactText : TextUtils.join("\n", bigParts);

        Notification notification = new NotificationCompat.Builder(appContext, CHANNEL_ID)
            .setSmallIcon(callIcon)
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

    static String buildAreaPboLabel(String neighborhood, String pboNumber) {
        String area = safeTrim(neighborhood);
        String pbo = safeTrim(pboNumber);
        if (!area.isEmpty() && !pbo.isEmpty()) {
            return area + " PBO " + pbo;
        }
        if (!pbo.isEmpty()) {
            return "PBO " + pbo;
        }
        return area;
    }

    static void ensureOverlayServiceChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        if (manager.getNotificationChannel(OVERLAY_CHANNEL_ID) != null) return;

        NotificationChannel channel = new NotificationChannel(
            OVERLAY_CHANNEL_ID,
            OVERLAY_CHANNEL_NAME,
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("إشعار خفيف أثناء عرض بطاقة المتصل العائمة");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        channel.setShowBadge(false);
        channel.enableVibration(false);
        channel.setSound(null, null);
        manager.createNotificationChannel(channel);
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

    private static String safeTrim(String value) {
        return value == null ? "" : value.trim();
    }

    static final class PendingLaunchAction {
        final String action;
        final String faultId;
        final String pboId;

        PendingLaunchAction(String action, String faultId, String pboId) {
            this.action = action;
            this.faultId = faultId;
            this.pboId = pboId;
        }
    }

    static final class CallerMatch {
        final String phoneKey;
        final String customerName;
        final String neighborhood;
        final String pboNumber;
        final String faultStatus;
        final String statusLabel;
        final long updatedAt;
        final String faultId;
        final String pboId;
        final boolean hasLocation;
        final long faultDate;
        final int extraFaultsCount;

        CallerMatch(
            String phoneKey,
            String customerName,
            String neighborhood,
            String pboNumber,
            String faultStatus,
            String statusLabel,
            long updatedAt,
            String faultId,
            String pboId,
            boolean hasLocation,
            long faultDate,
            int extraFaultsCount
        ) {
            this.phoneKey = phoneKey;
            this.customerName = customerName;
            this.neighborhood = neighborhood;
            this.pboNumber = pboNumber;
            this.faultStatus = faultStatus;
            this.statusLabel = statusLabel;
            this.updatedAt = updatedAt;
            this.faultId = faultId;
            this.pboId = pboId;
            this.hasLocation = hasLocation;
            this.faultDate = faultDate;
            this.extraFaultsCount = extraFaultsCount;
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
                    + "updated_at INTEGER NOT NULL DEFAULT 0, "
                    + "fault_id TEXT, "
                    + "pbo_id TEXT, "
                    + "has_location INTEGER NOT NULL DEFAULT 0, "
                    + "fault_date INTEGER NOT NULL DEFAULT 0"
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
