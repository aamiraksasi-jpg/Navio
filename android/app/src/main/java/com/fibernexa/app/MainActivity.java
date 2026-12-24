package com.fibernexa.app;

import android.content.Intent;
import android.os.Bundle;
import android.text.TextUtils;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NavioPdfExportPlugin.class);
        registerPlugin(NavioGoogleAuthPlugin.class);
        registerPlugin(NavioCallerIdPlugin.class);
        captureCallerIdIntent(getIntent());
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (captureCallerIdIntent(intent) && getBridge() != null) {
            getBridge().triggerWindowJSEvent("navio-caller-id-launch-action");
        }
    }

    private boolean captureCallerIdIntent(Intent intent) {
        if (intent == null) return false;
        String action = intent.getStringExtra(NavioCallerIdStore.ACTION_EXTRA_NAME);
        if (TextUtils.isEmpty(action)) return false;

        String faultId = intent.getStringExtra(NavioCallerIdStore.EXTRA_FAULT_ID);
        String pboId = intent.getStringExtra(NavioCallerIdStore.EXTRA_PBO_ID);
        NavioCallerIdStore.savePendingLaunchAction(this, action, faultId, pboId);

        // Clear extras so orientation changes / resume do not re-trigger the same navigation.
        intent.removeExtra(NavioCallerIdStore.ACTION_EXTRA_NAME);
        intent.removeExtra(NavioCallerIdStore.EXTRA_FAULT_ID);
        intent.removeExtra(NavioCallerIdStore.EXTRA_PBO_ID);
        return true;
    }
}
