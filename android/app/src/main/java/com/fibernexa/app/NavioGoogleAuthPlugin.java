package com.fibernexa.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.util.Log;

import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginConfig;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationClient;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;

import java.security.MessageDigest;
import java.util.Collections;
import java.util.List;

/**
 * Native Android Google Drive OAuth plugin using Google Play Services AuthorizationClient.
 * Avoids Android WebView popup/disallowed_useragent failures by showing Google's native consent UI
 * and returning the OAuth 2.0 access token (drive.file scope only) to JS memory.
 */
@CapacitorPlugin(name = "NavioGoogleAuth")
public class NavioGoogleAuthPlugin extends Plugin {
    private static final String TAG = "NavioGoogleAuth";
    private static final String DEFAULT_DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
    private static final String LAUNCHER_KEY = "navio_google_drive_auth_launcher";

    private ActivityResultLauncher<IntentSenderRequest> authLauncher;
    private PluginCall pendingCall;

    @Override
    public void load() {
        Activity activity = getActivity();
        if (activity instanceof ComponentActivity) {
            ComponentActivity componentActivity = (ComponentActivity) activity;
            authLauncher = componentActivity.getActivityResultRegistry().register(
                LAUNCHER_KEY,
                new ActivityResultContracts.StartIntentSenderForResult(),
                this::handleAuthorizationActivityResult
            );
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (authLauncher != null) {
            authLauncher.unregister();
            authLauncher = null;
        }
        pendingCall = null;
        super.handleOnDestroy();
    }

    @PluginMethod
    public void authorizeDrive(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Activity unavailable", "ACTIVITY_UNAVAILABLE");
            return;
        }

        int playServicesStatus = GoogleApiAvailability.getInstance()
            .isGooglePlayServicesAvailable(activity);
        if (playServicesStatus != ConnectionResult.SUCCESS) {
            JSObject diag = buildDiagnosticObject(playServicesStatus);
            call.reject(
                "Google Play Services unavailable (status " + playServicesStatus + ")",
                "PLAY_SERVICES_UNAVAILABLE",
                diag
            );
            return;
        }

        if (pendingCall != null) {
            pendingCall.reject("Superseded by a new sign-in request", "CANCELLED", buildDiagnosticObject(-1));
            pendingCall = null;
        }

        String requestedScope = resolveDriveScope();
        List<Scope> scopes = Collections.singletonList(new Scope(requestedScope));
        AuthorizationRequest request = AuthorizationRequest.builder()
            .setRequestedScopes(scopes)
            .build();

        AuthorizationClient client = Identity.getAuthorizationClient(activity);
        client.authorize(request)
            .addOnSuccessListener(result -> handleAuthorizationSuccess(result, call))
            .addOnFailureListener(err -> rejectWithError(call, err));
    }

    @PluginMethod
    public void getAppSignatureSha1(PluginCall call) {
        JSObject ret = buildDiagnosticObject(0);
        call.resolve(ret);
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        // Access tokens are kept strictly in JS memory; nothing sensitive is persisted here.
        call.resolve();
    }

    private String resolveServerClientId() {
        PluginConfig config = getConfig();
        if (config != null) {
            String fromConfig = config.getString("serverClientId");
            if (fromConfig != null && !fromConfig.trim().isEmpty()) {
                return fromConfig.trim();
            }
        }
        try {
            return getContext().getString(R.string.google_web_client_id).trim();
        } catch (Exception e) {
            return "";
        }
    }

    private String resolveDriveScope() {
        PluginConfig config = getConfig();
        if (config != null) {
            String[] scopes = config.getArray("scopes", new String[0]);
            if (scopes != null && scopes.length > 0 && scopes[0] != null && !scopes[0].trim().isEmpty()) {
                return scopes[0].trim();
            }
        }
        return DEFAULT_DRIVE_FILE_SCOPE;
    }

    private JSObject buildDiagnosticObject(int statusCode) {
        JSObject data = new JSObject();
        data.put("statusCode", statusCode);
        data.put("packageName", getContext().getPackageName());
        data.put("sha1", computeSigningSha1());
        String clientId = resolveServerClientId();
        if (!clientId.isEmpty()) {
            data.put("serverClientId", clientId);
        }
        return data;
    }

    private void handleAuthorizationSuccess(AuthorizationResult result, PluginCall call) {
        if (result == null) {
            call.reject("Empty authorization result", "UNKNOWN", buildDiagnosticObject(-1));
            return;
        }

        if (result.hasResolution()) {
            PendingIntent pendingIntent = result.getPendingIntent();
            if (pendingIntent == null) {
                call.reject("Missing authorization consent intent", "UNKNOWN", buildDiagnosticObject(-1));
                return;
            }
            if (authLauncher == null) {
                call.reject("Authorization launcher unavailable", "LAUNCHER_UNAVAILABLE", buildDiagnosticObject(-1));
                return;
            }
            try {
                pendingCall = call;
                IntentSenderRequest senderRequest = new IntentSenderRequest.Builder(
                    pendingIntent.getIntentSender()
                ).build();
                authLauncher.launch(senderRequest);
            } catch (Exception e) {
                pendingCall = null;
                Log.e(TAG, "Failed to launch Google authorization consent UI", e);
                rejectWithError(call, e);
            }
            return;
        }

        resolveWithToken(call, result);
    }

    private void handleAuthorizationActivityResult(ActivityResult activityResult) {
        PluginCall call = pendingCall;
        pendingCall = null;
        if (call == null) {
            return;
        }

        Activity activity = getActivity();
        Intent data = activityResult != null ? activityResult.getData() : null;
        if (activityResult == null || activityResult.getResultCode() != Activity.RESULT_OK || data == null) {
            if (activity != null && data != null) {
                try {
                    Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(data);
                } catch (Exception e) {
                    rejectWithError(call, e);
                    return;
                }
            }
            int resCode = activityResult != null ? activityResult.getResultCode() : -1;
            call.reject(
                "Sign-in was cancelled or rejected by Google Play Services (resultCode=" + resCode + ")",
                "CANCELLED",
                buildDiagnosticObject(resCode)
            );
            return;
        }

        if (activity == null) {
            call.reject("Activity unavailable", "ACTIVITY_UNAVAILABLE", buildDiagnosticObject(-1));
            return;
        }

        try {
            AuthorizationResult authResult = Identity.getAuthorizationClient(activity)
                .getAuthorizationResultFromIntent(data);
            resolveWithToken(call, authResult);
        } catch (Exception e) {
            rejectWithError(call, e);
        }
    }

    private void resolveWithToken(PluginCall call, AuthorizationResult result) {
        String accessToken = result != null ? result.getAccessToken() : null;
        if (accessToken == null || accessToken.isEmpty()) {
            call.reject("Google did not return an access token", "NO_TOKEN", buildDiagnosticObject(-1));
            return;
        }
        JSObject ret = new JSObject();
        ret.put("accessToken", accessToken);
        call.resolve(ret);
    }

    private void rejectWithError(PluginCall call, Throwable err) {
        String code = "UNKNOWN";
        int statusCode = -1;
        if (err instanceof ApiException) {
            statusCode = ((ApiException) err).getStatusCode();
            if (statusCode == CommonStatusCodes.DEVELOPER_ERROR) {
                code = "DEVELOPER_ERROR";
            } else if (statusCode == CommonStatusCodes.CANCELED) {
                code = "CANCELLED";
            } else if (statusCode == CommonStatusCodes.NETWORK_ERROR) {
                code = "NETWORK_ERROR";
            } else if (statusCode == CommonStatusCodes.SIGN_IN_REQUIRED) {
                code = "SIGN_IN_REQUIRED";
            } else {
                code = "API_" + statusCode;
            }
        }

        String detail = err != null && err.getMessage() != null ? err.getMessage() : "Authorization failed";
        Log.e(TAG, "Google Drive auth failed [" + code + ", status=" + statusCode + "] " + detail);
        call.reject(detail, code, buildDiagnosticObject(statusCode));
    }

    @SuppressWarnings("deprecation")
    private String computeSigningSha1() {
        try {
            PackageManager pm = getContext().getPackageManager();
            String pkg = getContext().getPackageName();
            Signature[] signatures;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                if (info.signingInfo == null) return "";
                signatures = info.signingInfo.hasMultipleSigners()
                    ? info.signingInfo.getApkContentsSigners()
                    : info.signingInfo.getSigningCertificateHistory();
            } else {
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
                signatures = info.signatures;
            }
            if (signatures == null || signatures.length == 0) return "";
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] digest = md.digest(signatures[0].toByteArray());
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < digest.length; i++) {
                if (i > 0) sb.append(':');
                sb.append(String.format("%02X", digest[i]));
            }
            return sb.toString();
        } catch (Exception e) {
            Log.w(TAG, "Unable to read signing SHA-1", e);
            return "";
        }
    }
}
