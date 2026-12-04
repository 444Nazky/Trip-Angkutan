package com.plantation.tripangkut;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Izin penyimpanan untuk folder ekspor Documents/Trip-Angkutan.
 *
 * Android 11+ tidak punya izin "folder" biasa: yang diminta adalah All files
 * access (MANAGE_EXTERNAL_STORAGE) lewat halaman pengaturan sistem. Android
 * 10 ke bawah memakai izin runtime WRITE_EXTERNAL_STORAGE.
 */
@CapacitorPlugin(name = "StoragePermission")
public class StoragePermissionPlugin extends Plugin {

    private static final int REQUEST_STORAGE = 7301;
    private PluginCall pendingCall;

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(statusResult());
    }

    @PluginMethod
    public void request(PluginCall call) {
        if (isGranted()) {
            call.resolve(statusResult());
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            pendingCall = call;
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                startActivityForResult(call, intent, "settingsResult");
            } catch (Exception e) {
                // Sebagian perangkat tidak punya halaman per-aplikasi.
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                    startActivityForResult(call, intent, "settingsResult");
                } catch (Exception ignored) {
                    pendingCall = null;
                    call.reject("Halaman izin folder tidak tersedia di perangkat ini");
                }
            }
            return;
        }

        pendingCall = call;
        getActivity().requestPermissions(
            new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE},
            REQUEST_STORAGE
        );
    }

    @ActivityCallback
    private void settingsResult(PluginCall call, ActivityResult result) {
        pendingCall = null;
        if (call != null) call.resolve(statusResult());
    }

    @Override
    public void handleRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.handleRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQUEST_STORAGE) return;
        PluginCall call = pendingCall;
        pendingCall = null;
        if (call != null) call.resolve(statusResult());
    }

    private boolean isGranted() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(
            getContext(), Manifest.permission.WRITE_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject statusResult() {
        JSObject ret = new JSObject();
        ret.put("granted", isGranted());
        ret.put("sdk", Build.VERSION.SDK_INT);
        return ret;
    }
}
