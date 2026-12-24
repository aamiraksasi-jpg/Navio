package com.fibernexa.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

/**
 * Capacitor plugin exposing incoming fault caller ID settings, overlay permission checks,
 * hide-name privacy option, atomic SQLite index rebuilds, database deletion on disable,
 * test lookup (overlay or notification fallback), pending launch actions, and battery settings.
 */
@CapacitorPlugin(
    name = "NavioCallerId",
    permissions = {
        @Permission(alias = "phoneState", strings = {Manifest.permission.READ_PHONE_STATE}),
        @Permission(alias = "callLog", strings = {Manifest.permission.READ_CALL_LOG}),
        @Permission(alias = "outgoingCalls", strings = {Manifest.permission.PROCESS_OUTGOING_CALLS}),
        @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS})
    }
)
public class NavioCallerIdPlugin extends Plugin {
    private static final String ALIAS_PHONE_STATE = "phoneState";
    private static final String ALIAS_CALL_LOG = "callLog";
    private static final String ALIAS_OUTGOING_CALLS = "outgoingCalls";
    private static final String ALIAS_NOTIFICATIONS = "notifications";

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        applyIncomingEnabled(enabled);
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void setIncomingEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        applyIncomingEnabled(enabled);
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void setOutgoingEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        Context context = getContext();
        NavioCallerIdStore.setOutgoingEnabled(context, enabled);
        if (!NavioCallerIdStore.isEnabled(context)) {
            NavioCallerOverlayService.dismiss(context);
            NavioCallerIdStore.deleteDatabase(context);
        }
        call.resolve(buildStatusObject());
    }

    private void applyIncomingEnabled(boolean enabled) {
        Context context = getContext();
        NavioCallerIdStore.setIncomingEnabled(context, enabled);
        if (!NavioCallerIdStore.isEnabled(context)) {
            NavioCallerOverlayService.dismiss(context);
            NavioCallerIdStore.deleteDatabase(context);
        }
    }

    @PluginMethod
    public void setHideFullName(PluginCall call) {
        boolean hide = Boolean.TRUE.equals(call.getBoolean("hide", false));
        NavioCallerIdStore.setHideFullName(getContext(), hide);
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void requestCallerIdPermissions(PluginCall call) {
        List<String> needed = new ArrayList<>();
        Context context = getContext();
        if (!isGranted(context, Manifest.permission.READ_PHONE_STATE)) {
            needed.add(ALIAS_PHONE_STATE);
        }
        if (!isGranted(context, Manifest.permission.READ_CALL_LOG)) {
            needed.add(ALIAS_CALL_LOG);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && !isGranted(context, Manifest.permission.POST_NOTIFICATIONS)) {
            needed.add(ALIAS_NOTIFICATIONS);
        }

        if (needed.isEmpty()) {
            call.resolve(buildStatusObject());
            return;
        }

        requestPermissionForAliases(
            needed.toArray(new String[0]),
            call,
            "onCallerIdPermissionsResult"
        );
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void requestOutgoingCallPermissions(PluginCall call) {
        List<String> needed = new ArrayList<>();
        Context context = getContext();
        if (!isGranted(context, Manifest.permission.READ_PHONE_STATE)) {
            needed.add(ALIAS_PHONE_STATE);
        }
        if (!isGranted(context, Manifest.permission.READ_CALL_LOG)) {
            needed.add(ALIAS_CALL_LOG);
        }
        if (!isGranted(context, Manifest.permission.PROCESS_OUTGOING_CALLS)) {
            needed.add(ALIAS_OUTGOING_CALLS);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && !isGranted(context, Manifest.permission.POST_NOTIFICATIONS)) {
            needed.add(ALIAS_NOTIFICATIONS);
        }

        if (needed.isEmpty()) {
            call.resolve(buildStatusObject());
            return;
        }

        requestPermissionForAliases(
            needed.toArray(new String[0]),
            call,
            "onCallerIdPermissionsResult"
        );
    }

    @PermissionCallback
    private void onCallerIdPermissionsResult(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        Context context = getContext();
        boolean opened = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + context.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                opened = true;
            } catch (Exception ignored) {
            }
        }
        if (!opened) {
            try {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + context.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                opened = true;
            } catch (Exception ignored) {
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingLaunchAction(PluginCall call) {
        NavioCallerIdStore.PendingLaunchAction pending =
            NavioCallerIdStore.consumePendingLaunchAction(getContext());
        JSObject ret = new JSObject();
        if (pending == null) {
            ret.put("action", "");
        } else {
            ret.put("action", pending.action);
            ret.put("faultId", pending.faultId);
            ret.put("pboId", pending.pboId);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void syncIndex(PluginCall call) {
        Context context = getContext();
        if (!NavioCallerIdStore.isEnabled(context)) {
            NavioCallerIdStore.deleteDatabase(context);
            JSObject ret = buildStatusObject();
            ret.put("synced", false);
            call.resolve(ret);
            return;
        }

        JSArray records = call.getArray("records", new JSArray());
        try {
            int inserted = NavioCallerIdStore.rebuildIndex(context, records);
            JSObject ret = buildStatusObject();
            ret.put("synced", true);
            ret.put("indexedCount", inserted);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to rebuild caller ID index: " + e.getMessage(), "INDEX_SYNC_FAILED");
        }
    }

    @PluginMethod
    public void testNumber(PluginCall call) {
        String rawPhone = call.getString("phone", "");
        String normalized = NavioCallerIdStore.normalizePhone(rawPhone);
        if (normalized.isEmpty()) {
            call.reject("Invalid phone number", "INVALID_PHONE");
            return;
        }

        Context context = getContext();
        JSObject ret = new JSObject();
        ret.put("normalizedPhone", normalized);
        ret.put("enabled", NavioCallerIdStore.isEnabled(context));
        ret.put("indexedCount", NavioCallerIdStore.getIndexedCount(context));

        NavioCallerIdStore.CallerMatch match = NavioCallerIdStore.findMatch(context, normalized);
        if (match == null) {
            ret.put("matched", false);
            ret.put("notificationPosted", false);
            ret.put("overlayShown", false);
            call.resolve(ret);
            return;
        }

        boolean isOutgoing = Boolean.TRUE.equals(call.getBoolean("isOutgoing", false));
        boolean canOverlay = NavioCallerIdStore.canDrawOverlays(context);
        boolean overlayShown = false;
        boolean posted = false;

        if (canOverlay && !NavioCallerIdStore.isDeviceLocked(context)) {
            NavioCallerOverlayService.show(context, match, true, isOutgoing);
            overlayShown = true;
        } else {
            posted = NavioCallerIdStore.showMatchNotification(context, match, true, isOutgoing);
        }

        ret.put("matched", true);
        ret.put("notificationPosted", posted);
        ret.put("overlayShown", overlayShown);
        ret.put("customerName", match.customerName);
        ret.put("neighborhood", match.neighborhood);
        ret.put("pboNumber", match.pboNumber);
        ret.put("status", match.faultStatus);
        ret.put("statusLabel", match.statusLabel);
        ret.put("extraFaultsCount", match.extraFaultsCount);
        ret.put("hasLocation", match.hasLocation);
        call.resolve(ret);
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        Context context = getContext();
        boolean opened = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                Intent intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                opened = true;
            } catch (Exception ignored) {
            }
        }
        if (!opened) {
            try {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + context.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                opened = true;
            } catch (Exception ignored) {
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @SuppressWarnings("deprecation")
    private JSObject buildStatusObject() {
        Context context = getContext();
        boolean incomingEnabled = NavioCallerIdStore.isIncomingEnabled(context);
        boolean outgoingEnabled = NavioCallerIdStore.isOutgoingEnabled(context);
        boolean enabled = incomingEnabled || outgoingEnabled;
        boolean readPhoneState = isGranted(context, Manifest.permission.READ_PHONE_STATE);
        boolean readCallLog = isGranted(context, Manifest.permission.READ_CALL_LOG);
        boolean processOutgoingCalls = isGranted(context, Manifest.permission.PROCESS_OUTGOING_CALLS);
        boolean outgoingPermissionMissing = !readPhoneState || (!processOutgoingCalls && !readCallLog);
        boolean overlayPermission = NavioCallerIdStore.canDrawOverlays(context);
        boolean hideFullName = NavioCallerIdStore.isHideFullName(context);
        boolean postNotifications;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            postNotifications = isGranted(context, Manifest.permission.POST_NOTIFICATIONS)
                && NotificationManagerCompat.from(context).areNotificationsEnabled();
        } else {
            postNotifications = NotificationManagerCompat.from(context).areNotificationsEnabled();
        }
        boolean ignoringBattery = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            ignoringBattery = pm != null && pm.isIgnoringBatteryOptimizations(context.getPackageName());
        }

        JSObject status = new JSObject();
        status.put("enabled", enabled);
        status.put("incomingEnabled", incomingEnabled);
        status.put("outgoingEnabled", outgoingEnabled);
        status.put("readPhoneState", readPhoneState);
        status.put("readCallLog", readCallLog);
        status.put("processOutgoingCalls", processOutgoingCalls);
        status.put("outgoingPermissionMissing", outgoingPermissionMissing);
        status.put("postNotifications", postNotifications);
        status.put("overlayPermission", overlayPermission);
        status.put("hideFullName", hideFullName);
        status.put("ignoringBatteryOptimizations", ignoringBattery);
        status.put("indexedCount", NavioCallerIdStore.getIndexedCount(context));
        status.put("lastSyncAt", NavioCallerIdStore.getLastSyncAt(context));
        status.put("dbExists", context.getDatabasePath(NavioCallerIdStore.DB_NAME).exists());
        return status;
    }

    private boolean isGranted(Context context, String permission) {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
    }
}
