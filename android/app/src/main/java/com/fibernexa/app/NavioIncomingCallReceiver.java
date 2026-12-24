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
 * Passive PHONE_STATE and NEW_OUTGOING_CALL receiver that runs alongside Truecaller without
 * taking ROLE_CALL_SCREENING or ROLE_CALL_REDIRECTION, never answering or blocking calls.
 *
 * Incoming calls:
 * - Triggered on RINGING when incoming caller ID is enabled.
 * - Dismissed on OFFHOOK (answered) or IDLE (ended).
 *
 * Outgoing calls:
 * - First tries NEW_OUTGOING_CALL broadcast (requires PROCESS_OUTGOING_CALLS).
 * - Fallback: on IDLE -> OFFHOOK transition, waits ~1s and reads the single latest outgoing
 *   CallLog entry (requires READ_CALL_LOG), then discards the number immediately after matching.
 * - Dismissed only on IDLE (call ended).
 */
public class NavioIncomingCallReceiver extends BroadcastReceiver {
    private static final String TAG = "NavioIncomingCall";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final long OUTGOING_CALLLOG_INITIAL_DELAY_MS = 1100L;
    private static final long OUTGOING_CALLLOG_RETRY_DELAY_MS = 600L;

    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        final String action = intent.getAction();
        final Context appContext = context.getApplicationContext();

        if (Intent.ACTION_NEW_OUTGOING_CALL.equals(action)) {
            handleNewOutgoingCall(appContext, intent);
            return;
        }

        if (!TelephonyManager.ACTION_PHONE_STATE_CHANGED.equals(action)) return;

        String state = intent.getStringExtra(TelephonyManager.EXTRA_STATE);
        if (TextUtils.isEmpty(state)) return;

        String prevState = NavioCallerIdStore.getLastCallState(appContext);
        NavioCallerIdStore.setLastCallState(appContext, state);

        if (TelephonyManager.EXTRA_STATE_IDLE.equals(state)) {
            NavioCallerIdStore.clearCallTracking(appContext);
            NavioCallerOverlayService.dismiss(appContext);
            NavioCallerIdStore.cancelCallNotification(appContext);
            return;
        }

        if (TelephonyManager.EXTRA_STATE_OFFHOOK.equals(state)) {
            boolean wasOutgoing = NavioCallerIdStore.isOutgoingActive(appContext)
                || NavioCallerIdStore.wasOutgoingRecentlyHandled();
            boolean wasRinging = TelephonyManager.EXTRA_STATE_RINGING.equals(prevState);

            if (wasRinging && !wasOutgoing) {
                // Incoming call answered -> dismiss incoming card/notification.
                NavioCallerIdStore.clearLastRing(appContext);
                NavioCallerOverlayService.dismiss(appContext);
                NavioCallerIdStore.cancelCallNotification(appContext);
                return;
            }

            // Outgoing call started (IDLE -> OFFHOOK, or OFFHOOK without preceding RINGING).
            if (!wasRinging) {
                NavioCallerIdStore.setOutgoingActive(appContext, true);
                if (!NavioCallerIdStore.isOutgoingEnabled(appContext)) return;
                if (NavioCallerIdStore.wasOutgoingRecentlyHandled()) return;
                if (!NavioCallerIdStore.hasReadCallLogPermission(appContext)) return;

                handleOutgoingCallLogFallback(appContext);
            }
            return;
        }

        if (TelephonyManager.EXTRA_STATE_RINGING.equals(state)) {
            NavioCallerIdStore.setOutgoingActive(appContext, false);
            if (!NavioCallerIdStore.isIncomingEnabled(appContext)) return;

            String incomingNumber = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER);
            if (TextUtils.isEmpty(incomingNumber)) return;

            final String normalized = NavioCallerIdStore.normalizePhone(incomingNumber);
            if (normalized.isEmpty()) return;
            if (NavioCallerIdStore.shouldDedupeRing(appContext, normalized)) return;

            lookupAndShow(appContext, normalized, false);
        }
    }

    @SuppressWarnings("deprecation")
    private void handleNewOutgoingCall(final Context appContext, Intent intent) {
        if (!NavioCallerIdStore.isOutgoingEnabled(appContext)) return;

        String rawNumber = intent.getStringExtra(Intent.EXTRA_PHONE_NUMBER);
        if (TextUtils.isEmpty(rawNumber)) return;

        NavioCallerIdStore.setOutgoingActive(appContext, true);
        NavioCallerIdStore.markOutgoingBroadcastReceived();

        final String normalized = NavioCallerIdStore.normalizePhone(rawNumber);
        if (normalized.isEmpty()) return;
        if (NavioCallerIdStore.shouldDedupeOutgoing(normalized)) return;

        lookupAndShow(appContext, normalized, true);
    }

    private void handleOutgoingCallLogFallback(final Context appContext) {
        final PendingResult pendingResult = goAsync();
        EXECUTOR.execute(() -> {
            try {
                Thread.sleep(OUTGOING_CALLLOG_INITIAL_DELAY_MS);
                if (!NavioCallerIdStore.isOutgoingEnabled(appContext)) return;
                if (!TelephonyManager.EXTRA_STATE_OFFHOOK.equals(NavioCallerIdStore.getLastCallState(appContext))) {
                    return;
                }
                if (NavioCallerIdStore.wasOutgoingRecentlyHandled()) return;

                String rawNumber = NavioCallerIdStore.readLatestOutgoingNumberFromCallLog(appContext);
                if (TextUtils.isEmpty(rawNumber)) {
                    Thread.sleep(OUTGOING_CALLLOG_RETRY_DELAY_MS);
                    if (!NavioCallerIdStore.isOutgoingEnabled(appContext)) return;
                    if (!TelephonyManager.EXTRA_STATE_OFFHOOK.equals(NavioCallerIdStore.getLastCallState(appContext))) {
                        return;
                    }
                    if (NavioCallerIdStore.wasOutgoingRecentlyHandled()) return;
                    rawNumber = NavioCallerIdStore.readLatestOutgoingNumberFromCallLog(appContext);
                }

                if (TextUtils.isEmpty(rawNumber)) return;
                String normalized = NavioCallerIdStore.normalizePhone(rawNumber);
                rawNumber = null; // discard raw number immediately after normalizing
                if (normalized.isEmpty()) return;
                if (NavioCallerIdStore.shouldDedupeOutgoing(normalized)) return;

                performMatchAndShow(appContext, normalized, true);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } catch (Exception e) {
                Log.e(TAG, "Error handling outgoing call log fallback", e);
            } finally {
                pendingResult.finish();
            }
        });
    }

    private void lookupAndShow(final Context appContext, final String normalized, final boolean isOutgoing) {
        final PendingResult pendingResult = goAsync();
        EXECUTOR.execute(() -> {
            try {
                performMatchAndShow(appContext, normalized, isOutgoing);
            } catch (Exception e) {
                Log.e(TAG, "Error handling call lookup", e);
            } finally {
                pendingResult.finish();
            }
        });
    }

    private void performMatchAndShow(Context appContext, String normalized, boolean isOutgoing) {
        if (isOutgoing ? !NavioCallerIdStore.isOutgoingEnabled(appContext) : !NavioCallerIdStore.isIncomingEnabled(appContext)) {
            return;
        }
        NavioCallerIdStore.CallerMatch match = NavioCallerIdStore.findMatch(appContext, normalized);
        if (match == null) return;

        boolean locked = NavioCallerIdStore.isDeviceLocked(appContext);
        boolean canOverlay = NavioCallerIdStore.canDrawOverlays(appContext);

        // Privacy: when locked, NEVER show the overlay or full name — only "زبون عطل" notification.
        if (!locked && canOverlay) {
            NavioCallerOverlayService.show(appContext, match, false, isOutgoing);
        } else {
            NavioCallerIdStore.showMatchNotification(appContext, match, false, isOutgoing);
        }
    }
}
