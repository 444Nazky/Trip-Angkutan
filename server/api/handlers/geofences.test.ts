/**
 * Uji normalisasi flag `enabled` titik geofence (server/api/handlers/geofences.ts).
 *
 * Fokusnya: `enabled: true` dari dashboard admin harus selalu tersimpan
 * sebagai 1. Dulu nilai ini bisa berakhir sebagai 0 — titik jadi nonaktif,
 * disaring oleh aplikasi petugas, dan dermaga tampak punya 0 titik geofence.
 * Klien lama yang mengirim teks ("true"/"false") juga tidak boleh salah tafsir.
 *
 * Jalankan:
 *   deno test --allow-env server/api/handlers/geofences.test.ts
 */

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { enabledFlagToInt } from "./geofences.ts";

Deno.test("enabledFlagToInt menyimpan enabled=true dari dashboard sebagai 1", () => {
  assertEquals(enabledFlagToInt(true), 1);
  assertEquals(enabledFlagToInt("true"), 1);
  assertEquals(enabledFlagToInt(1), 1);
});

Deno.test("enabledFlagToInt tetap mendukung penonaktifan eksplisit", () => {
  assertEquals(enabledFlagToInt(false), 0);
  assertEquals(enabledFlagToInt("false"), 0);
  assertEquals(enabledFlagToInt(0), 0);
  assertEquals(enabledFlagToInt("0"), 0);
  assertEquals(enabledFlagToInt(""), 0);
});

Deno.test("enabledFlagToInt tidak menganggap nilai asing sebagai nonaktif", () => {
  // Kalau ragu, titik harus tetap aktif: titik hilang lebih berbahaya
  // daripada titik yang tampil padahal seharusnya disembunyikan.
  assertEquals(enabledFlagToInt("ya"), 1);
  assertEquals(enabledFlagToInt("1"), 1);
  assertEquals(enabledFlagToInt(2), 1);
});
