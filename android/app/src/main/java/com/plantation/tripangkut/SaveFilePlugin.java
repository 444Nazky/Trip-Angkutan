package com.plantation.tripangkut;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.database.Cursor;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.util.Base64;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Simpan file lewat file manager Android.
 *
 * ACTION_CREATE_DOCUMENT membuka pemilih lokasi bawaan Android. Pengguna bebas
 * memilih folder (Download, WhatsApp, dokumen, dsb.) dan aplikasi hanya
 * menulis ke URI yang dipilih, tanpa meminta izin penyimpanan luas.
 *
 * Penulisan dilakukan BERTAHAP (begin → append → finish), bukan sekali kirim.
 * Ekspor data trip berisi foto sehingga berkas (JSON atau ZIP) bisa puluhan
 * MB; mengirim seluruh isinya lewat jembatan JS dan menulisnya sekaligus
 * membuat memori habis (aplikasi tertutup) dan menyisakan berkas 0 byte.
 *
 * `append` menerima teks UTF-8 (bawaan) atau potongan base64 (`base64: true`)
 * untuk arsip biner seperti ZIP.
 */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {

    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private OutputStream pendingOutput;
    private Uri pendingUri;
    /** Entri MediaStore yang masih berstatus pending dan harus diaktifkan saat finish. */
    private Uri pendingMediaUri;
    private String pendingName;
    private long pendingBytes;

    /** Folder aplikasi khusus backup: Android/data/<paket>/files/backup. */
    private File backupDir() {
        File dir = new File(getContext().getExternalFilesDir(null), "backup");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    /** Mulai menulis langsung ke folder /backup aplikasi, tanpa file manager. */
    @PluginMethod
    public void beginBackup(PluginCall call) {
        String filename = call.getString("filename");
        if (filename == null || filename.trim().isEmpty()) {
            call.reject("Nama file wajib diisi");
            return;
        }
        String name = filename.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
        io.execute(() -> {
            try {
                closeQuietly();
                File file = new File(backupDir(), name);
                pendingOutput = new FileOutputStream(file);
                pendingUri = Uri.fromFile(file);
                pendingName = name;
                pendingBytes = 0;
                JSObject ret = new JSObject();
                ret.put("uri", file.getAbsolutePath());
                ret.put("name", name);
                getActivity().runOnUiThread(() -> call.resolve(ret));
            } catch (Exception e) {
                clearPending();
                getActivity().runOnUiThread(() -> call.reject(
                    "Gagal membuka folder backup: " + e.getMessage(), e));
            }
        });
    }

    /**
     * Mulai menulis ke folder bersama Documents/Trip-Angkutan.
     *
     * Android 10+ memakai MediaStore (RELATIVE_PATH Documents/Trip-Angkutan)
     * sehingga berkas muncul di file manager tanpa izin penyimpanan. Android 9
     * ke bawah menulis langsung ke direktori publik Documents.
     */
    @PluginMethod
    public void beginDocuments(PluginCall call) {
        String filename = call.getString("filename");
        String mimeType = call.getString("mimeType", "application/zip");
        if (filename == null || filename.trim().isEmpty()) {
            call.reject("Nama file wajib diisi");
            return;
        }
        String name = filename.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
        io.execute(() -> {
            try {
                closeQuietly();
                pendingMediaUri = null;
                OutputStream output;
                Uri uri;
                if (canWritePublicStorage()) {
                    // Izin folder sudah diberikan: tulis langsung supaya folder
                    // Documents/Trip-Angkutan pasti ada (bukan di Downloads).
                    File dir = new File(
                        Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS),
                        "Trip-Angkutan");
                    if (!dir.exists() && !dir.mkdirs()) {
                        throw new IllegalStateException("Folder Documents/Trip-Angkutan tidak bisa dibuat");
                    }
                    File file = new File(dir, name);
                    output = new FileOutputStream(file);
                    uri = Uri.fromFile(file);
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    // Tanpa izin folder: MediaStore tetap boleh menulis ke
                    // Documents lewat koleksi Files (Downloads menolak RELATIVE_PATH
                    // Documents/... di sebagian perangkat).
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                        Environment.DIRECTORY_DOCUMENTS + "/Trip-Angkutan");
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    uri = getContext().getContentResolver().insert(
                        MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values);
                    if (uri == null) throw new IllegalStateException("Folder Documents tidak bisa dibuka");
                    output = getContext().getContentResolver().openOutputStream(uri, "w");
                    if (output == null) throw new IllegalStateException("File tujuan tidak bisa dibuka");
                    pendingMediaUri = uri;
                } else {
                    throw new IllegalStateException(
                        "Izin akses folder belum diberikan. Buka Profil lalu izinkan akses penyimpanan.");
                }
                pendingOutput = output;
                pendingUri = uri;
                pendingName = name;
                pendingBytes = 0;
                JSObject ret = new JSObject();
                ret.put("uri", uri.toString());
                ret.put("name", name);
                getActivity().runOnUiThread(() -> call.resolve(ret));
            } catch (Exception e) {
                closeQuietly();
                clearPending();
                getActivity().runOnUiThread(() -> call.reject(
                    "Gagal membuka Documents/Trip-Angkutan: " + e.getMessage(), e));
            }
        });
    }

    /** Daftar arsip di folder /backup (untuk restore tanpa file manager). */
    @PluginMethod
    public void listBackups(PluginCall call) {
        io.execute(() -> {
            try {
                File[] files = backupDir().listFiles((dir, name) -> name.toLowerCase().endsWith(".zip"));
                com.getcapacitor.JSArray items = new com.getcapacitor.JSArray();
                if (files != null) {
                    java.util.Arrays.sort(files, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
                    for (File f : files) {
                        JSObject item = new JSObject();
                        item.put("name", f.getName());
                        item.put("size", f.length());
                        item.put("modified", f.lastModified());
                        items.put(item);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("files", items);
                getActivity().runOnUiThread(() -> call.resolve(ret));
            } catch (Exception e) {
                getActivity().runOnUiThread(() -> call.reject(
                    "Gagal membaca folder backup: " + e.getMessage(), e));
            }
        });
    }

    @PluginMethod
    public void begin(PluginCall call) {
        String filename = call.getString("filename");
        String mimeType = call.getString("mimeType", "application/json");
        if (filename == null || filename.trim().isEmpty()) {
            call.reject("Nama file wajib diisi");
            return;
        }
        if (pendingOutput != null) {
            closeQuietly();
        }
        pendingName = filename.trim();
        pendingUri = null;
        pendingBytes = 0;

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType);
        intent.putExtra(Intent.EXTRA_TITLE, pendingName);
        startActivityForResult(call, intent, "saveResult");
    }

    @ActivityCallback
    private void saveResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        if (result.getResultCode() != Activity.RESULT_OK) {
            clearPending();
            call.reject("Ekspor dibatalkan", "CANCELLED");
            return;
        }

        Intent data = result.getData();
        Uri uri = data != null ? data.getData() : null;
        if (uri == null) {
            clearPending();
            call.reject("Lokasi penyimpanan tidak dipilih");
            return;
        }

        pendingUri = uri;
        io.execute(() -> {
            try {
                OutputStream output = getContext().getContentResolver().openOutputStream(uri);
                if (output == null) throw new IllegalStateException("Tidak bisa membuka lokasi simpan");
                pendingOutput = output;

                JSObject ret = new JSObject();
                ret.put("uri", uri.toString());
                ret.put("name", resolveDisplayName(uri));
                getActivity().runOnUiThread(() -> call.resolve(ret));
            } catch (Exception e) {
                closeQuietly();
                getActivity().runOnUiThread(() -> call.reject(
                    "Gagal membuka file: " + e.getMessage(), e));
            }
        });
    }

    @PluginMethod
    public void append(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("Isi file wajib diisi");
            return;
        }
        if (pendingOutput == null) {
            call.reject("Belum ada file tujuan", "NOT_STARTED");
            return;
        }
        boolean isBase64 = Boolean.TRUE.equals(call.getBoolean("base64", false));

        io.execute(() -> {
            try {
                byte[] bytes = isBase64
                    ? Base64.decode(data, Base64.DEFAULT)
                    : data.getBytes(StandardCharsets.UTF_8);
                pendingOutput.write(bytes);
                pendingBytes += bytes.length;
                JSObject ret = new JSObject();
                ret.put("bytes", pendingBytes);
                getActivity().runOnUiThread(() -> call.resolve(ret));
            } catch (Exception e) {
                // Jangan tutup stream di sini: JS akan memanggil abort/finish.
                getActivity().runOnUiThread(() -> call.reject(
                    "Gagal menulis file: " + e.getMessage(), e));
            }
        });
    }

    @PluginMethod
    public void finish(PluginCall call) {
        if (pendingOutput == null) {
            call.reject("Belum ada file tujuan", "NOT_STARTED");
            return;
        }

        io.execute(() -> {
            try {
                long written = pendingBytes;
                pendingOutput.flush();
                pendingOutput.close();
                pendingOutput = null;

                // MediaStore menandai berkas pending supaya tidak terbaca
                // setengah jadi. Setelah selesai, statusnya dilepas.
                if (pendingMediaUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    getContext().getContentResolver().update(pendingMediaUri, done, null, null);
                    pendingMediaUri = null;
                }

                JSObject ret = new JSObject();
                ret.put("bytes", written);
                ret.put("uri", pendingUri != null ? pendingUri.toString() : "");
                ret.put("name", pendingName != null ? pendingName : "");
                pendingBytes = 0;
                pendingUri = null;
                pendingName = null;
                getActivity().runOnUiThread(() -> call.resolve(ret));
            } catch (Exception e) {
                closeQuietly();
                clearPending();
                getActivity().runOnUiThread(() -> call.reject(
                    "Gagal menyelesaikan file: " + e.getMessage(), e));
            }
        });
    }

    @PluginMethod
    public void abort(PluginCall call) {
        io.execute(() -> {
            closeQuietly();
            clearPending();
            call.resolve();
        });
    }

    private String resolveDisplayName(Uri uri) {
        String displayName = pendingName;
        try (Cursor cursor = getContext().getContentResolver().query(
            uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) displayName = cursor.getString(index);
            }
        } catch (Exception ignored) {
            // Nama dari file manager bersifat opsional.
        }
        return displayName;
    }

    /** True bila aplikasi boleh menulis langsung ke Documents publik. */
    private boolean canWritePublicStorage() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(
            getContext(), Manifest.permission.WRITE_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private void closeQuietly() {
        if (pendingOutput != null) {
            try {
                pendingOutput.close();
            } catch (Exception ignored) {
                // Berkas sudah tidak bisa ditulis; tidak ada yang bisa dipulihkan.
            }
            pendingOutput = null;
        }
    }

    private void clearPending() {
        if (pendingMediaUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Berkas setengah jadi tidak boleh tertinggal di Documents.
            try { getContext().getContentResolver().delete(pendingMediaUri, null, null); } catch (Exception ignored) { }
        }
        pendingMediaUri = null;
        pendingUri = null;
        pendingName = null;
        pendingBytes = 0;
    }
}
