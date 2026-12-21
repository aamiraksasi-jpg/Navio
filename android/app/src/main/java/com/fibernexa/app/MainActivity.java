package com.fibernexa.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NavioPdfExportPlugin.class);
        registerPlugin(NavioGoogleAuthPlugin.class);
        registerPlugin(NavioCallerIdPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
