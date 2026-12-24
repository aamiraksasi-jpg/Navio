package com.fibernexa.app;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.IBinder;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Native floating caller ID card displayed above all apps (including the dialer) via
 * WindowManager + TYPE_APPLICATION_OVERLAY.
 *
 * Features:
 * - Compact card positioned at the top of the screen by default (never blocks Answer/Decline).
 * - Freely draggable anywhere on screen; remembers last saved position in SharedPreferences.
 * - Sideways swipe dismisses the card immediately without overwriting the saved position.
 * - Respects "hide full name" setting and never displays when device is locked.
 * - Automatically dismissed on call end (IDLE) or answer (OFFHOOK).
 */
public class NavioCallerOverlayService extends Service {
    private static final String TAG = "NavioCallerOverlay";
    private static final int FG_NOTIFICATION_ID = 7403;

    static final String ACTION_SHOW = "com.fibernexa.app.action.SHOW_CALLER_OVERLAY";
    static final String ACTION_DISMISS = "com.fibernexa.app.action.DISMISS_CALLER_OVERLAY";

    private static final String EXTRA_PHONE_KEY = "extra_phone_key";
    private static final String EXTRA_CUSTOMER_NAME = "extra_customer_name";
    private static final String EXTRA_NEIGHBORHOOD = "extra_neighborhood";
    private static final String EXTRA_PBO_NUMBER = "extra_pbo_number";
    private static final String EXTRA_FAULT_STATUS = "extra_fault_status";
    private static final String EXTRA_FAULT_DATE = "extra_fault_date";
    private static final String EXTRA_UPDATED_AT = "extra_updated_at";
    private static final String EXTRA_FAULT_ID = "extra_fault_id";
    private static final String EXTRA_PBO_ID = "extra_pbo_id";
    private static final String EXTRA_HAS_LOCATION = "extra_has_location";
    private static final String EXTRA_EXTRA_COUNT = "extra_extra_count";
    private static final String EXTRA_IS_TEST = "extra_is_test";
    private static final String EXTRA_IS_OUTGOING = "extra_is_outgoing";

    private WindowManager windowManager;
    private View overlayView;
    private WindowManager.LayoutParams layoutParams;

    static void show(Context context, NavioCallerIdStore.CallerMatch match, boolean isTest) {
        show(context, match, isTest, false);
    }

    static void show(
        Context context,
        NavioCallerIdStore.CallerMatch match,
        boolean isTest,
        boolean isOutgoing
    ) {
        if (context == null || match == null) return;
        Context appContext = context.getApplicationContext();
        Intent intent = new Intent(appContext, NavioCallerOverlayService.class);
        intent.setAction(ACTION_SHOW);
        intent.putExtra(EXTRA_PHONE_KEY, match.phoneKey);
        intent.putExtra(EXTRA_CUSTOMER_NAME, match.customerName);
        intent.putExtra(EXTRA_NEIGHBORHOOD, match.neighborhood);
        intent.putExtra(EXTRA_PBO_NUMBER, match.pboNumber);
        intent.putExtra(EXTRA_FAULT_STATUS, match.faultStatus);
        intent.putExtra(EXTRA_FAULT_DATE, match.faultDate);
        intent.putExtra(EXTRA_UPDATED_AT, match.updatedAt);
        intent.putExtra(EXTRA_FAULT_ID, match.faultId);
        intent.putExtra(EXTRA_PBO_ID, match.pboId);
        intent.putExtra(EXTRA_HAS_LOCATION, match.hasLocation);
        intent.putExtra(EXTRA_EXTRA_COUNT, match.extraFaultsCount);
        intent.putExtra(EXTRA_IS_TEST, isTest);
        intent.putExtra(EXTRA_IS_OUTGOING, isOutgoing);

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(appContext, intent);
            } else {
                appContext.startService(intent);
            }
        } catch (Exception e) {
            Log.e(TAG, "Failed to start overlay service; falling back to notification", e);
            NavioCallerIdStore.showMatchNotification(appContext, match, isTest, isOutgoing);
        }
    }

    static void dismiss(Context context) {
        if (context == null) return;
        Context appContext = context.getApplicationContext();
        try {
            Intent intent = new Intent(appContext, NavioCallerOverlayService.class);
            intent.setAction(ACTION_DISMISS);
            appContext.stopService(intent);
        } catch (Exception e) {
            Log.w(TAG, "Error stopping overlay service", e);
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_DISMISS.equals(intent.getAction())) {
            removeOverlayView();
            stopSelfCleanly();
            return START_NOT_STICKY;
        }

        if (!ACTION_SHOW.equals(intent.getAction())) {
            stopSelfCleanly();
            return START_NOT_STICKY;
        }

        boolean isTest = intent.getBooleanExtra(EXTRA_IS_TEST, false);
        boolean isOutgoing = intent.getBooleanExtra(EXTRA_IS_OUTGOING, false);

        // Foreground promotion MUST run immediately on Android 8+ when started with startForegroundService.
        startForegroundSafe(isOutgoing);
        NavioCallerIdStore.CallerMatch match = new NavioCallerIdStore.CallerMatch(
            safe(intent.getStringExtra(EXTRA_PHONE_KEY)),
            safe(intent.getStringExtra(EXTRA_CUSTOMER_NAME)),
            safe(intent.getStringExtra(EXTRA_NEIGHBORHOOD)),
            safe(intent.getStringExtra(EXTRA_PBO_NUMBER)),
            safe(intent.getStringExtra(EXTRA_FAULT_STATUS)),
            "",
            intent.getLongExtra(EXTRA_UPDATED_AT, 0L),
            safe(intent.getStringExtra(EXTRA_FAULT_ID)),
            safe(intent.getStringExtra(EXTRA_PBO_ID)),
            intent.getBooleanExtra(EXTRA_HAS_LOCATION, false),
            intent.getLongExtra(EXTRA_FAULT_DATE, 0L),
            intent.getIntExtra(EXTRA_EXTRA_COUNT, 0)
        );

        boolean featureEnabled = isTest
            ? NavioCallerIdStore.isEnabled(this)
            : (isOutgoing ? NavioCallerIdStore.isOutgoingEnabled(this) : NavioCallerIdStore.isIncomingEnabled(this));

        // Enforce privacy: disabled, no overlay permission, or locked screen -> fall back safely.
        if (!featureEnabled
            || !NavioCallerIdStore.canDrawOverlays(this)
            || (!isTest && NavioCallerIdStore.isDeviceLocked(this))) {
            if (featureEnabled) {
                NavioCallerIdStore.showMatchNotification(this, match, isTest, isOutgoing);
            }
            removeOverlayView();
            stopSelfCleanly();
            return START_NOT_STICKY;
        }

        try {
            showOverlayView(match, isTest, isOutgoing);
        } catch (Exception e) {
            Log.e(TAG, "Unable to attach WindowManager overlay; falling back to notification", e);
            NavioCallerIdStore.showMatchNotification(this, match, isTest, isOutgoing);
            removeOverlayView();
            stopSelfCleanly();
        }
        return START_NOT_STICKY;
    }

    private void startForegroundSafe(boolean isOutgoing) {
        try {
            NavioCallerIdStore.ensureOverlayServiceChannel(this);
            Notification notification = new NotificationCompat.Builder(this, NavioCallerIdStore.OVERLAY_CHANNEL_ID)
                .setSmallIcon(isOutgoing ? android.R.drawable.sym_call_outgoing : android.R.drawable.sym_call_incoming)
                .setContentTitle(NavioCallerIdStore.LOCKSCREEN_PUBLIC_TITLE)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setOngoing(true)
                .setSilent(true)
                .build();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    FG_NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                );
            } else {
                startForeground(FG_NOTIFICATION_ID, notification);
            }
        } catch (Exception e) {
            Log.w(TAG, "startForeground failed", e);
        }
    }

    private void showOverlayView(
        NavioCallerIdStore.CallerMatch match,
        boolean isTest,
        boolean isOutgoing
    ) {
        removeOverlayView();

        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        if (windowManager == null) {
            throw new IllegalStateException("WindowManager unavailable");
        }

        DisplayMetrics dm = getResources().getDisplayMetrics();
        int screenWidth = dm.widthPixels;
        int screenHeight = dm.heightPixels;
        int cardWidth = Math.min(screenWidth - dp(24), dp(360));

        int overlayType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;

        int paramsFlags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
            | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
            | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;

        int defaultY = getStatusBarHeight() + dp(12);
        int startX = NavioCallerIdStore.hasOverlayPosition(this)
            ? NavioCallerIdStore.getOverlayX(this, 0)
            : 0;
        int startY = NavioCallerIdStore.hasOverlayPosition(this)
            ? NavioCallerIdStore.getOverlayY(this, defaultY)
            : defaultY;

        int maxOffsetX = Math.max(0, (screenWidth - cardWidth) / 2);
        startX = Math.max(-maxOffsetX, Math.min(maxOffsetX, startX));
        startY = Math.max(dp(8), Math.min(screenHeight - dp(120), startY));

        layoutParams = new WindowManager.LayoutParams(
            cardWidth,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            paramsFlags,
            PixelFormat.TRANSLUCENT
        );
        layoutParams.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        layoutParams.x = startX;
        layoutParams.y = startY;

        overlayView = buildCardView(match, isTest, isOutgoing, screenWidth);
        windowManager.addView(overlayView, layoutParams);
    }

    private View buildCardView(
        NavioCallerIdStore.CallerMatch match,
        boolean isTest,
        boolean isOutgoing,
        int screenWidth
    ) {
        boolean hideName = NavioCallerIdStore.isHideFullName(this);
        boolean isOpen = NavioCallerIdStore.isFaultOpen(match.faultStatus);
        String areaPbo = NavioCallerIdStore.buildAreaPboLabel(match.neighborhood, match.pboNumber);
        String dateText = NavioCallerIdStore.formatDateShort(match.faultDate > 0 ? match.faultDate : match.updatedAt);

        final LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        card.setPadding(dp(12), dp(10), dp(12), dp(10));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            card.setElevation(dp(10));
        }

        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#F20F172A"));
        cardBg.setCornerRadius(dp(16));
        cardBg.setStroke(dp(1), isOpen ? Color.parseColor("#9906B6D4") : Color.parseColor("#8839FF14"));
        card.setBackground(cardBg);

        // --- Header row: title + close (✕) ---
        LinearLayout headerRow = new LinearLayout(this);
        headerRow.setOrientation(LinearLayout.HORIZONTAL);
        headerRow.setGravity(Gravity.CENTER_VERTICAL);

        LinearLayout titleCol = new LinearLayout(this);
        titleCol.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams titleColLp = new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        );
        titleCol.setLayoutParams(titleColLp);

        String primaryTitle;
        if (hideName) {
            primaryTitle = areaPbo.isEmpty() ? NavioCallerIdStore.LOCKSCREEN_PUBLIC_TITLE : areaPbo;
        } else {
            primaryTitle = match.customerName.isEmpty()
                ? NavioCallerIdStore.LOCKSCREEN_PUBLIC_TITLE
                : match.customerName;
        }
        if (isTest) {
            primaryTitle = "[اختبار] " + primaryTitle;
        }

        TextView dirBadge = new TextView(this);
        dirBadge.setText(isOutgoing ? "↗ مكالمة صادرة" : "↙ مكالمة واردة");
        dirBadge.setTextColor(Color.parseColor(isOutgoing ? "#34D399" : "#67E8F9"));
        dirBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        dirBadge.setTypeface(Typeface.DEFAULT_BOLD);
        dirBadge.setPadding(0, 0, 0, dp(2));
        titleCol.addView(dirBadge);

        TextView titleView = new TextView(this);
        titleView.setText(primaryTitle);
        titleView.setTextColor(Color.parseColor("#F8FAFC"));
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleCol.addView(titleView);

        // Area + PBO subtitle (when name is visible)
        if (!hideName && !areaPbo.isEmpty()) {
            TextView boxView = new TextView(this);
            boxView.setText(areaPbo);
            boxView.setTextColor(Color.parseColor("#67E8F9"));
            boxView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            boxView.setTypeface(Typeface.DEFAULT_BOLD);
            boxView.setSingleLine(true);
            boxView.setEllipsize(TextUtils.TruncateAt.END);
            boxView.setPadding(0, dp(2), 0, 0);
            titleCol.addView(boxView);
        } else if (hideName) {
            TextView privView = new TextView(this);
            privView.setText("NAVIO • الاسم مخفي");
            privView.setTextColor(Color.parseColor("#94A3B8"));
            privView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
            privView.setPadding(0, dp(1), 0, 0);
            titleCol.addView(privView);
        }

        headerRow.addView(titleCol);

        TextView closeBtn = createChipButton("✕", "#334155", "#E2E8F0", "#475569");
        LinearLayout.LayoutParams closeLp = new LinearLayout.LayoutParams(dp(30), dp(28));
        closeLp.setMarginStart(dp(8));
        closeBtn.setLayoutParams(closeLp);
        closeBtn.setOnClickListener(v -> dismissSelf());
        headerRow.addView(closeBtn);

        card.addView(headerRow);

        // --- Status + Date + Extra Faults Row ---
        LinearLayout metaRow = new LinearLayout(this);
        metaRow.setOrientation(LinearLayout.HORIZONTAL);
        metaRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams metaLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        metaLp.topMargin = dp(6);
        metaRow.setLayoutParams(metaLp);

        TextView statusBadge = new TextView(this);
        statusBadge.setText(isOpen ? "مفتوح" : "مغلق");
        statusBadge.setTextColor(Color.parseColor(isOpen ? "#FDE68A" : "#6EE7B7"));
        statusBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
        statusBadge.setTypeface(Typeface.DEFAULT_BOLD);
        statusBadge.setPadding(dp(8), dp(2), dp(8), dp(2));
        GradientDrawable statusBg = new GradientDrawable();
        statusBg.setColor(Color.parseColor(isOpen ? "#33F59E0B" : "#3310B981"));
        statusBg.setCornerRadius(dp(6));
        statusBg.setStroke(dp(1), Color.parseColor(isOpen ? "#88F59E0B" : "#8810B981"));
        statusBadge.setBackground(statusBg);
        metaRow.addView(statusBadge);

        if (!dateText.isEmpty()) {
            TextView dateView = new TextView(this);
            dateView.setText(dateText);
            dateView.setTextColor(Color.parseColor("#CBD5E1"));
            dateView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            LinearLayout.LayoutParams dateLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
            );
            dateLp.setMarginStart(dp(8));
            dateView.setLayoutParams(dateLp);
            metaRow.addView(dateView);
        }

        if (match.extraFaultsCount > 0) {
            TextView extraView = new TextView(this);
            String extraLabel = match.extraFaultsCount == 1
                ? "(+1 عطل آخر)"
                : "(+" + match.extraFaultsCount + " أخرى)";
            extraView.setText(extraLabel);
            extraView.setTextColor(Color.parseColor("#93C5FD"));
            extraView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
            extraView.setTypeface(Typeface.DEFAULT_BOLD);
            LinearLayout.LayoutParams extraLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
            );
            extraLp.setMarginStart(dp(8));
            extraView.setLayoutParams(extraLp);
            metaRow.addView(extraView);
        }

        card.addView(metaRow);

        // --- Action buttons row: "فتح العطل" & "الصندوق على الخريطة" (only if located) ---
        LinearLayout actionsRow = new LinearLayout(this);
        actionsRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams actionsLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        actionsLp.topMargin = dp(8);
        actionsRow.setLayoutParams(actionsLp);

        TextView openFaultBtn = createChipButton("فتح العطل", "#2606B6D4", "#67E8F9", "#8806B6D4");
        LinearLayout.LayoutParams openFaultLp = new LinearLayout.LayoutParams(
            0, dp(32), 1f
        );
        openFaultBtn.setLayoutParams(openFaultLp);
        openFaultBtn.setOnClickListener(v -> launchNavio(NavioCallerIdStore.ACTION_OPEN_FAULT, match.faultId, ""));
        actionsRow.addView(openFaultBtn);

        if (match.hasLocation && !TextUtils.isEmpty(match.pboId)) {
            TextView mapBtn = createChipButton("الصندوق على الخريطة", "#2639FF14", "#39FF14", "#8839FF14");
            LinearLayout.LayoutParams mapLp = new LinearLayout.LayoutParams(
                0, dp(32), 1.15f
            );
            mapLp.setMarginStart(dp(8));
            mapBtn.setLayoutParams(mapLp);
            mapBtn.setOnClickListener(v -> launchNavio(NavioCallerIdStore.ACTION_OPEN_MAP, "", match.pboId));
            actionsRow.addView(mapBtn);
        }

        card.addView(actionsRow);

        // Attach drag-to-move + swipe-sideways-to-dismiss touch listener
        attachDragAndSwipeListener(card, screenWidth);
        return card;
    }

    private TextView createChipButton(String text, String bgHex, String textHex, String strokeHex) {
        TextView btn = new TextView(this);
        btn.setText(text);
        btn.setTextColor(Color.parseColor(textHex));
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setGravity(Gravity.CENTER);
        btn.setSingleLine(true);
        btn.setEllipsize(TextUtils.TruncateAt.END);
        btn.setPadding(dp(8), 0, dp(8), 0);
        btn.setClickable(true);
        btn.setFocusable(true);

        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor(bgHex));
        bg.setCornerRadius(dp(9));
        bg.setStroke(dp(1), Color.parseColor(strokeHex));
        btn.setBackground(bg);
        return btn;
    }

    private void attachDragAndSwipeListener(View root, int screenWidth) {
        final int touchSlop = ViewConfiguration.get(this).getScaledTouchSlop();
        final float dismissDistanceThreshold = screenWidth * 0.35f;
        final float dismissVelocityThreshold = dp(900);

        root.setOnTouchListener(new View.OnTouchListener() {
            private float downRawX;
            private float downRawY;
            private int initialX;
            private int initialY;
            private boolean dragging;
            private VelocityTracker velocityTracker;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                if (windowManager == null || layoutParams == null || overlayView == null) {
                    return false;
                }
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downRawX = event.getRawX();
                        downRawY = event.getRawY();
                        initialX = layoutParams.x;
                        initialY = layoutParams.y;
                        dragging = false;
                        if (velocityTracker != null) {
                            velocityTracker.recycle();
                        }
                        velocityTracker = VelocityTracker.obtain();
                        velocityTracker.addMovement(event);
                        return true;

                    case MotionEvent.ACTION_MOVE: {
                        if (velocityTracker != null) {
                            velocityTracker.addMovement(event);
                        }
                        float dx = event.getRawX() - downRawX;
                        float dy = event.getRawY() - downRawY;
                        if (!dragging && Math.hypot(dx, dy) > touchSlop) {
                            dragging = true;
                        }
                        if (dragging) {
                            layoutParams.x = initialX + Math.round(dx);
                            layoutParams.y = Math.max(dp(8), initialY + Math.round(dy));
                            float absDx = Math.abs(dx);
                            float alpha = absDx > dp(60)
                                ? Math.max(0.35f, 1f - (absDx - dp(60)) / Math.max(1f, dismissDistanceThreshold))
                                : 1f;
                            v.setAlpha(alpha);
                            try {
                                windowManager.updateViewLayout(overlayView, layoutParams);
                            } catch (Exception ignored) {
                            }
                        }
                        return true;
                    }

                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL: {
                        float dx = event.getRawX() - downRawX;
                        float vx = 0f;
                        if (velocityTracker != null) {
                            velocityTracker.addMovement(event);
                            velocityTracker.computeCurrentVelocity(1000);
                            vx = velocityTracker.getXVelocity();
                            velocityTracker.recycle();
                            velocityTracker = null;
                        }

                        if (dragging) {
                            boolean shouldDismiss = Math.abs(dx) >= dismissDistanceThreshold
                                || (Math.abs(vx) >= dismissVelocityThreshold && Math.abs(dx) >= dp(60));
                            if (shouldDismiss) {
                                dismissSelf();
                            } else {
                                v.setAlpha(1f);
                                int screenH = getResources().getDisplayMetrics().heightPixels;
                                int maxOffsetX = Math.max(0, (screenWidth - layoutParams.width) / 2);
                                int clampedX = Math.max(-maxOffsetX, Math.min(maxOffsetX, layoutParams.x));
                                int clampedY = Math.max(dp(8), Math.min(screenH - dp(120), layoutParams.y));
                                layoutParams.x = clampedX;
                                layoutParams.y = clampedY;
                                try {
                                    windowManager.updateViewLayout(overlayView, layoutParams);
                                } catch (Exception ignored) {
                                }
                                NavioCallerIdStore.saveOverlayPosition(
                                    NavioCallerOverlayService.this,
                                    clampedX,
                                    clampedY
                                );
                            }
                        }
                        dragging = false;
                        return true;
                    }
                    default:
                        return false;
                }
            }
        });
    }

    private void launchNavio(String action, String faultId, String pboId) {
        NavioCallerIdStore.savePendingLaunchAction(this, action, faultId, pboId);
        try {
            Intent intent = new Intent(this, MainActivity.class);
            intent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            intent.putExtra(NavioCallerIdStore.ACTION_EXTRA_NAME, action);
            if (!TextUtils.isEmpty(faultId)) {
                intent.putExtra(NavioCallerIdStore.EXTRA_FAULT_ID, faultId);
            }
            if (!TextUtils.isEmpty(pboId)) {
                intent.putExtra(NavioCallerIdStore.EXTRA_PBO_ID, pboId);
            }
            startActivity(intent);
        } catch (Exception e) {
            Log.e(TAG, "Failed to open MainActivity from overlay", e);
        }
        dismissSelf();
    }

    private void dismissSelf() {
        removeOverlayView();
        stopSelfCleanly();
    }

    private void removeOverlayView() {
        if (windowManager != null && overlayView != null) {
            try {
                windowManager.removeView(overlayView);
            } catch (Exception ignored) {
            }
        }
        overlayView = null;
        layoutParams = null;
    }

    private void stopSelfCleanly() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Exception ignored) {
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        removeOverlayView();
        super.onDestroy();
    }

    private int dp(int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
            )
        );
    }

    private int getStatusBarHeight() {
        int resId = getResources().getIdentifier("status_bar_height", "dimen", "android");
        if (resId > 0) {
            return getResources().getDimensionPixelSize(resId);
        }
        return dp(24);
    }

    private static String safe(String s) {
        return s == null ? "" : s.trim();
    }
}
