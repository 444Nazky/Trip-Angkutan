import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, MapPin, Navigation, RefreshCw, Settings2 } from 'lucide-react'
import { useApp } from '../store'
import OfflineMapPreview from './OfflineMapPreview'
import { regionDisplayName } from '../../services/adminPull'
import type { MobileScreen } from '../types'
import {
  getActiveGeofenceSnapshot,
  getCurrentPosition,
  getLastKnownPosition,
  GEOFENCE_UPDATED_EVENT,
  GPS_FIX_EVENT,
  type ActiveSnapshot,
  type GpsPosition,
} from '../../services/geofence'

interface ActiveLocationScreenProps {
  go: (s: MobileScreen) => void
}

/**
 * Lokasi aktif petugas dan titik geofence yang sedang terdeteksi.
 *
 * Status dihitung dari fix GPS terakhir lebih dulu supaya langsung terlihat,
 * lalu diperbarui saat GPS watch mengirim fix baru. Tidak lagi menunggu
 * polling 30 detik atau permintaan GPS baru selesai.
 */
export default function ActiveLocationScreen({ go }: ActiveLocationScreenProps) {
  const { officer } = useApp()
  const [gps, setGps] = useState<GpsPosition | null>(null)
  const [snapshot, setSnapshot] = useState<ActiveSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const requestRef = useRef(0)

  const applyPosition = useCallback(async (position: GpsPosition) => {
    const request = ++requestRef.current
    setGps(position)
    const result = await getActiveGeofenceSnapshot({
      latitude: position.lat,
      longitude: position.lng,
    })
    if (request !== requestRef.current) return
    setSnapshot(result)
    setLoading(false)
  }, [])

  const refresh = useCallback(async () => {
    const last = getLastKnownPosition()
    if (last) {
      // Tampilkan posisi yang sudah diketahui seketika; jangan menahan layar.
      void applyPosition({ lat: last.lat, lng: last.lng, accuracy: last.accuracy })
      if (Date.now() - last.timestamp < 5_000) return
    } else {
      setLoading(true)
    }

    const position = await getCurrentPosition({ force: true })
    if (position) await applyPosition(position)
    else setLoading(false)
  }, [applyPosition])

  useEffect(() => {
    void refresh()

    const onGeofenceUpdate = () => { void refresh() }
    const onGpsFix = (event: Event) => {
      const fix = (event as CustomEvent<{
        latitude?: number
        longitude?: number
        accuracy?: number
      }>).detail
      const lat = Number(fix?.latitude)
      const lng = Number(fix?.longitude)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return
      void applyPosition({ lat, lng, accuracy: fix?.accuracy })
    }

    window.addEventListener(GEOFENCE_UPDATED_EVENT, onGeofenceUpdate)
    window.addEventListener(GPS_FIX_EVENT, onGpsFix)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 30_000)

    return () => {
      requestRef.current += 1
      window.removeEventListener(GEOFENCE_UPDATED_EVENT, onGeofenceUpdate)
      window.removeEventListener(GPS_FIX_EVENT, onGpsFix)
      window.clearInterval(timer)
    }
  }, [applyPosition, refresh])

  const point = snapshot?.activePoint
  const active = snapshot?.valid === true && !!point
  const pending = loading && !snapshot
  const unavailable = !active && !!snapshot?.reason?.toLowerCase().includes('gps')
  const configMissing = !active && snapshot?.configMissing === true
  const neutral = pending || unavailable
  const title = pending
    ? 'Memeriksa lokasi…'
    : active
      ? 'Di dalam titik geofence'
      : unavailable
        ? 'Lokasi belum terdeteksi'
        : configMissing
          ? 'Area geofence belum tersedia'
          : 'Di luar titik geofence'

  return (
    <div className="space-y-4 px-4 pb-6 pt-2">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-black text-slate-900">Lokasi Aktif</h2>
          <p className="mt-0.5 text-[11px] text-slate-500">GPS dan geofence saat ini.</p>
        </div>
        <button
          onClick={() => void refresh()}
          disabled={loading}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-[11px] font-bold text-slate-700 disabled:opacity-40"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          Perbarui
        </button>
      </div>

      <section className={`rounded-2xl border p-4 ${
        neutral
          ? 'border-slate-200 bg-slate-50'
          : active
            ? 'border-emerald-200 bg-emerald-50'
            : 'border-amber-200 bg-amber-50'
      }`}>
        <div className="flex items-start gap-3">
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
            neutral
              ? 'bg-slate-100 text-slate-500'
              : active
                ? 'bg-emerald-100 text-emerald-600'
                : 'bg-amber-100 text-amber-600'
          }`}>
            {neutral
              ? <Navigation size={19} className={pending ? 'animate-pulse' : ''} />
              : active
                ? <CheckCircle2 size={19} />
                : <AlertTriangle size={19} />}
          </span>
          <div className="min-w-0 flex-1">
            <p className={`text-sm font-bold ${
              neutral ? 'text-slate-700' : active ? 'text-emerald-900' : 'text-amber-900'
            }`}>
              {title}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-600">
              {point
                ? `${point.name} · radius ${point.radiusMeters} m`
                : pending
                  ? 'Mencari sinyal GPS…'
                  : configMissing
                    ? 'Hubungi admin untuk mengatur titik.'
                    : snapshot?.reason ?? 'Titik aktif belum tersedia.'}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex items-center gap-2">
          <Navigation size={14} className="text-slate-500" />
          <h3 className="text-xs font-bold text-slate-800">Koordinat Perangkat</h3>
        </div>
        {gps ? (
          <div className="space-y-1.5 text-[11px]">
            <div className="flex justify-between gap-3">
              <span className="text-slate-500">Latitude</span>
              <span className="font-mono font-semibold text-slate-800">{gps.lat.toFixed(6)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500">Longitude</span>
              <span className="font-mono font-semibold text-slate-800">{gps.lng.toFixed(6)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500">Akurasi</span>
              <span className="font-semibold text-slate-800">
                {gps.accuracy != null ? `${Math.round(gps.accuracy)} m` : '-'}
              </span>
            </div>
          </div>
        ) : (
          <p className="text-[11px] text-slate-500">
            GPS belum tersedia. Aktifkan izin lokasi.
          </p>
        )}
      </section>

      {gps && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <MapPin size={14} className="text-slate-500" />
            <h3 className="text-xs font-bold text-slate-800">Peta Lokasi</h3>
            <span className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold ${
              neutral
                ? 'bg-slate-100 text-slate-600'
                : active
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-amber-100 text-amber-700'
            }`}>
              {neutral ? 'Menunggu GPS' : active ? 'Di dalam area' : 'Di luar area'}
            </span>
          </div>
          <OfflineMapPreview
            lat={gps.lat}
            lng={gps.lng}
            accuracy={gps.accuracy}
            inside={active}
            geofence={point
              ? {
                  lat: point.latitude,
                  lng: point.longitude,
                  radiusMeters: point.radiusMeters,
                  name: point.name,
                }
              : null}
          />
          <p className="mt-2 text-[10px] text-slate-500">
            Titik biru = posisi petugas, lingkaran biru = akurasi GPS, lingkaran hijau/merah = batas area tugas.
          </p>
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-2">
          <MapPin size={14} className="text-slate-500" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-800">Petugas</p>
            <p className="text-[11px] text-slate-500">
              {officer.name} · {regionDisplayName(officer.region, officer.regionName)}
            </p>
          </div>
        </div>
      </section>

      <button
        onClick={() => go('geofence-config')}
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-3 text-[12px] font-bold text-slate-700 active:bg-slate-50"
      >
        <Settings2 size={14} /> Daftar Lokasi Aktif
      </button>
    </div>
  )
}
