package com.fibernexa.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.telephony.TelephonyManager;
import android.text.TextUtils;
import android.util.Log;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Passive PHONE_STATE receiver that runs alongside Truecaller without taking ROLE_CALL_SCREENING,
 * never answering or blocking calls, and showing a local notification only when matched.
 */
public class NavioIncomingCallReceiver extends BroadcastReceiver {
    private static final String TAG = "NavioIncomingCall";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!TelephonyManager.ACTION_PHONE_STATE_CHANGED.equals(intent.getAction())) return;

        final Context appContext = context.getApplicationContext();
        if (!NavioCallerIdStore.isEnabled(appContext)) return;

        String state = intent.getStringExtra(TelephonyManager.EXTRA_STATE);
        if (TelephonyManager.EXTRA_STATE_IDLE.equals(state)
            || TelephonyManager.EXTRA_STATE_OFFHOOK.equals(state)) {
            NavioCallerIdStore.clearLastRing(appContext);
            return;
        }
        if (!TelephonyManager.EXTRA_STATE_RINGING.equals(state)) return;

        String incomingNumber = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER);
        if (TextUtils.isEmpty(incomingNumber)) return;

        final String normalized = NavioCallerIdStore.normalizePhone(incomingNumber);
        if (normalized.isEmpty()) return;
        if (NavioCallerIdStore.shouldDedupeRing(appContext, normalized)) return;

        final PendingResult pendingResult = goAsync();
        EXECUTOR.execute(() -> {
            try {
                if (!NavioCallerIdStore.isEnabled(appContext)) return;
                NavioCallerIdStore.CallerMatch match = NavioCallerIdStore.findMatch(appContext, normalized);
                if (match != null) {
                    NavioCallerIdStore.showMatchNotification(appContext, match, false);
                }
            } catch (Exception e) {
                Log.e(TAG, "Error handling incoming call lookup", e);
            } finally {
                pendingResult.finish();
            }
        });
    }
}
