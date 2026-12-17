package com.fibernexa.app;

import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.annotation.RequiresApi;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

@CapacitorPlugin(name = "NavioPdfExport")
public class NavioPdfExportPlugin extends Plugin {

    private static final String PDF_MIME = "application/pdf";
    private static final byte[] PDF_MAGIC = "%PDF-".getBytes(StandardCharsets.US_ASCII);

    @PluginMethod
    public void savePdf(PluginCall call) {
        String rawBase64 = call.getString("base64Data", "");
        String requestedName = call.getString("fileName", "NAVIO_Rapport.pdf");

        if (rawBase64 == null || rawBase64.trim().isEmpty()) {
            call.reject("EMPTY_PDF_DATA", "EMPTY_PDF_DATA");
            return;
        }

        final byte[] pdfBytes;
        try {
            String cleanBase64 = stripDataUrlPrefix(rawBase64);
            pdfBytes = Base64.decode(cleanBase64, Base64.DEFAULT);
        } catch (IllegalArgumentException ex) {
            call.reject("INVALID_BASE64", ex.getMessage(), ex);
            return;
        }

        if (!isValidPdfBytes(pdfBytes)) {
            call.reject("INVALID_PDF_HEADER", "INVALID_PDF_HEADER");
            return;
        }

        final String safeBaseName = sanitizePdfFileName(requestedName);

        getBridge().execute(() -> {
            try {
                JSObject result;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    result = saveWithMediaStoreDownloads(safeBaseName, pdfBytes);
                } else {
                    result = saveToLegacyDownloads(safeBaseName, pdfBytes);
                }
                call.resolve(result);
            } catch (Exception ex) {
                call.reject("SAVE_FAILED", ex.getMessage() != null ? ex.getMessage() : "SAVE_FAILED", ex);
            }
        });
    }

    @PluginMethod
    public void openPdf(PluginCall call) {
        String uriStr = call.getString("uri", "");
        if (uriStr == null || uriStr.trim().isEmpty()) {
            call.reject("INVALID_URI", "INVALID_URI");
            return;
        }

        Uri pdfUri = Uri.parse(uriStr);
        Intent viewIntent = new Intent(Intent.ACTION_VIEW);
        viewIntent.setDataAndType(pdfUri, PDF_MIME);
        viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        PackageManager pm = getContext().getPackageManager();
        List<ResolveInfo> handlers = pm.queryIntentActivities(viewIntent, PackageManager.MATCH_DEFAULT_ONLY);
        if (handlers == null || handlers.isEmpty()) {
            call.reject("NO_PDF_VIEWER", "NO_PDF_VIEWER");
            return;
        }

        try {
            Intent chooser = Intent.createChooser(viewIntent, "Ouvrir / فتح التقرير PDF");
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (getActivity() != null) {
                getActivity().startActivity(chooser);
            } else {
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);
            }
            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (ActivityNotFoundException ex) {
            call.reject("NO_PDF_VIEWER", "NO_PDF_VIEWER", ex);
        } catch (Exception ex) {
            call.reject("OPEN_FAILED", ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void sharePdf(PluginCall call) {
        String uriStr = call.getString("uri", "");
        String title = call.getString("title", "NAVIO Rapport PDF");
        if (uriStr == null || uriStr.trim().isEmpty()) {
            call.reject("INVALID_URI", "INVALID_URI");
            return;
        }

        Uri pdfUri = Uri.parse(uriStr);
        Intent shareIntent = new Intent(Intent.ACTION_SEND);
        shareIntent.setType(PDF_MIME);
        shareIntent.putExtra(Intent.EXTRA_STREAM, pdfUri);
        shareIntent.putExtra(Intent.EXTRA_SUBJECT, title);
        shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

        try {
            Intent chooser = Intent.createChooser(shareIntent, title);
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (getActivity() != null) {
                getActivity().startActivity(chooser);
            } else {
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);
            }
            JSObject res = new JSObject();
            res.put("shared", true);
            call.resolve(res);
        } catch (Exception ex) {
            call.reject("SHARE_FAILED", ex.getMessage(), ex);
        }
    }

    @RequiresApi(api = Build.VERSION_CODES.Q)
    private JSObject saveWithMediaStoreDownloads(String baseFileName, byte[] pdfBytes) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        String uniqueName = resolveUniqueMediaStoreName(resolver, baseFileName);

        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, uniqueName);
        values.put(MediaStore.Downloads.MIME_TYPE, PDF_MIME);
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.Downloads.IS_PENDING, 1);

        Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (itemUri == null) {
            throw new IOException("Failed to create MediaStore Downloads entry");
        }

        boolean writeCompleted = false;
        try {
            try (OutputStream out = resolver.openOutputStream(itemUri, "w")) {
                if (out == null) {
                    throw new IOException("Unable to open MediaStore output stream");
                }
                out.write(pdfBytes);
                out.flush();
            }

            ContentValues publishValues = new ContentValues();
            publishValues.put(MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(itemUri, publishValues, null, null);
            writeCompleted = true;

            long verifiedBytes = verifyPdfStream(resolver.openInputStream(itemUri), pdfBytes.length);
            String actualDisplayName = queryDisplayName(resolver, itemUri, uniqueName);

            JSObject res = new JSObject();
            res.put("saved", true);
            res.put("uri", itemUri.toString());
            res.put("fileName", actualDisplayName);
            res.put("location", "Download/" + actualDisplayName);
            res.put("relativePath", Environment.DIRECTORY_DOWNLOADS + "/" + actualDisplayName);
            res.put("bytesWritten", verifiedBytes);
            res.put("method", "MediaStore.Downloads");
            return res;
        } finally {
            if (!writeCompleted) {
                try {
                    resolver.delete(itemUri, null, null);
                } catch (Exception ignored) {}
            }
        }
    }

    private JSObject saveToLegacyDownloads(String baseFileName, byte[] pdfBytes) throws IOException {
        Context context = getContext();
        File publicDownloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File targetDir = publicDownloads;
        boolean usingPublicDownloads = true;

        if (targetDir == null || (!targetDir.exists() && !targetDir.mkdirs()) || !targetDir.canWrite()) {
            targetDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            usingPublicDownloads = false;
        }
        if (targetDir == null || (!targetDir.exists() && !targetDir.mkdirs())) {
            throw new IOException("Downloads directory is not writable");
        }

        File outFile = resolveUniqueFile(targetDir, baseFileName);
        try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
            fos.write(pdfBytes);
            fos.flush();
            fos.getFD().sync();
        }

        if (!outFile.exists() || outFile.length() <= 0) {
            throw new IOException("PDF file verification failed after write");
        }

        long verifiedBytes = verifyPdfStream(new FileInputStream(outFile), pdfBytes.length);

        if (usingPublicDownloads) {
            MediaScannerConnection.scanFile(
                context,
                new String[] { outFile.getAbsolutePath() },
                new String[] { PDF_MIME },
                null
            );
        }

        Uri contentUri = FileProvider.getUriForFile(
            context,
            context.getPackageName() + ".fileprovider",
            outFile
        );

        String displayLocation = usingPublicDownloads
            ? "Download/" + outFile.getName()
            : outFile.getAbsolutePath();

        JSObject res = new JSObject();
        res.put("saved", true);
        res.put("uri", contentUri.toString());
        res.put("fileName", outFile.getName());
        res.put("location", displayLocation);
        res.put("relativePath", displayLocation);
        res.put("bytesWritten", verifiedBytes);
        res.put("method", usingPublicDownloads ? "LegacyPublicDownloads" : "AppExternalDownloads");
        return res;
    }

    @RequiresApi(api = Build.VERSION_CODES.Q)
    private String resolveUniqueMediaStoreName(ContentResolver resolver, String baseFileName) {
        int dotIdx = baseFileName.lastIndexOf('.');
        String stem = dotIdx > 0 ? baseFileName.substring(0, dotIdx) : baseFileName;
        String ext = dotIdx > 0 ? baseFileName.substring(dotIdx) : ".pdf";

        String candidate = baseFileName;
        for (int i = 1; i <= 100; i++) {
            if (!mediaStoreFileExists(resolver, candidate)) {
                return candidate;
            }
            candidate = stem + "_(" + (i + 1) + ")" + ext;
        }
        return stem + "_" + System.currentTimeMillis() + ext;
    }

    @RequiresApi(api = Build.VERSION_CODES.Q)
    private boolean mediaStoreFileExists(ContentResolver resolver, String displayName) {
        String[] projection = new String[] { MediaStore.Downloads._ID };
        String selection = MediaStore.Downloads.DISPLAY_NAME + " = ?";
        String[] selectionArgs = new String[] { displayName };
        try (Cursor cursor = resolver.query(
            MediaStore.Downloads.EXTERNAL_CONTENT_URI,
            projection,
            selection,
            selectionArgs,
            null
        )) {
            return cursor != null && cursor.moveToFirst();
        } catch (Exception ex) {
            return false;
        }
    }

    @RequiresApi(api = Build.VERSION_CODES.Q)
    private String queryDisplayName(ContentResolver resolver, Uri uri, String fallbackName) {
        String[] projection = new String[] { MediaStore.Downloads.DISPLAY_NAME };
        try (Cursor cursor = resolver.query(uri, projection, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(MediaStore.Downloads.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) {
                        return name;
                    }
                }
            }
        } catch (Exception ignored) {}
        return fallbackName;
    }

    private File resolveUniqueFile(File dir, String baseFileName) {
        int dotIdx = baseFileName.lastIndexOf('.');
        String stem = dotIdx > 0 ? baseFileName.substring(0, dotIdx) : baseFileName;
        String ext = dotIdx > 0 ? baseFileName.substring(dotIdx) : ".pdf";

        File candidate = new File(dir, baseFileName);
        for (int i = 1; i <= 100 && candidate.exists(); i++) {
            candidate = new File(dir, stem + "_(" + (i + 1) + ")" + ext);
        }
        if (candidate.exists()) {
            candidate = new File(dir, stem + "_" + System.currentTimeMillis() + ext);
        }
        return candidate;
    }

    private long verifyPdfStream(InputStream in, int expectedBytes) throws IOException {
        if (in == null) {
            throw new IOException("Unable to re-open saved PDF for verification");
        }
        try (InputStream stream = in) {
            byte[] header = new byte[PDF_MAGIC.length];
            int headerRead = stream.read(header);
            if (headerRead < PDF_MAGIC.length || !isValidPdfBytes(header)) {
                throw new IOException("Saved file failed %PDF- signature verification");
            }
            long totalRead = headerRead;
            byte[] buf = new byte[8192];
            int n;
            while ((n = stream.read(buf)) != -1) {
                totalRead += n;
            }
            if (totalRead != expectedBytes || totalRead <= 0) {
                throw new IOException("Saved PDF byte count mismatch: " + totalRead + " vs " + expectedBytes);
            }
            return totalRead;
        }
    }

    private static String stripDataUrlPrefix(String raw) {
        int comma = raw.indexOf(',');
        return comma >= 0 ? raw.substring(comma + 1).trim() : raw.trim();
    }

    private static boolean isValidPdfBytes(byte[] bytes) {
        if (bytes == null || bytes.length < PDF_MAGIC.length) {
            return false;
        }
        for (int i = 0; i < PDF_MAGIC.length; i++) {
            if (bytes[i] != PDF_MAGIC[i]) {
                return false;
            }
        }
        return true;
    }

    private static String sanitizePdfFileName(String raw) {
        String base = (raw == null ? "NAVIO_Rapport.pdf" : raw).trim();
        base = base.replaceAll("[^A-Za-z0-9._-]", "_");
        if (base.isEmpty() || base.equals(".pdf")) {
            base = "NAVIO_Rapport.pdf";
        }
        if (!base.toLowerCase().endsWith(".pdf")) {
            base = base + ".pdf";
        }
        return base;
    }
}
