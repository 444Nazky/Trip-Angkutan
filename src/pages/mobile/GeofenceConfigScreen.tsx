import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, MapPin, RefreshCw, AlertTriangle } from 'lucide-react'
import {
  getStoredGeofencePoints,
  getActiveGeofenceSnapshot,
  GEOFENCE_UPDATED_EVENT,
  forceSyncGeofencesFromBackend,
  getLastGeofenceDiagnosis,
  scopedGeofencePoints,
  foreignRouteCodesForPoint,
  type GeofencePoint,
  type GeofenceScopeDiagnosis,
} from '../../services/geofence'
import { useApp } from '../store'
import type { MobileScreen } from '../types'
import { api } from '../../services/api'



interface GeofenceConfigScreenProps {
  go: (s: MobileScreen) => void
}



/**
 * Daftar titik geofence yang BENAR-BENAR diterima dari server.
 *
 * Layar ini sengaja hanya-baca. Dulu layar yang sama punya editor lokal yang
 * bisa membuat titik dengan id `geo-<timestamp>` dan kode rute ketikan
 * sendiri, lalu menyimpannya ke localStorage. Titik seperti itu tidak pernah
 * ada di database dan membuat aplikasi mengunci petugas pada area palsu.
 * Satu-satunya sumber titik geofence sekarang adalah dashboard admin + API.
 */
export default function GeofenceConfigScreen({ go }: GeofenceConfigScreenProps) {
  const { officer } = useApp()

  const [dermagaMap, setDermagaMap] = useState(() => {
    const map = new Map<string, { id: string; name: string; code?: string }>()
    for (const d of (officer.dermagaAccess ?? [])) {
      map.set(d.id, d)
    }
    return map
  })

  useEffect(() => {
    const map = new Map<string, { id: string; name: string; code?: string }>()
    for (const d of (officer.dermagaAccess ?? [])) {
      map.set(d.id, d)
    }
    setDermagaMap(map)
  }, [officer.dermagaAccess])

  const [points, setPoints] = useState<GeofencePoint[]>(() => scopedGeofencePoints(getStoredGeofencePoints()))
  const [error, setError] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [diag, setDiag] = useState<GeofenceScopeDiagnosis | null>(() => getLastGeofenceDiagnosis())
  /** Auto-tarik sekali per mount — mencegah loop saat event update memicu render. */
  const autoSyncedRef = useRef(false)

  const getDermagaDisplay = (dermagaId: string | undefined): string | null => {
    if (!dermagaId) return null
    const found = dermagaMap.get(dermagaId)
    if (found) return found.name
    console.warn(`[GeofenceConfig] dermagaId "${dermagaId}" tidak ditemukan di akses petugas.`)
    return null
  }

  const refresh = () => {
    setPoints(scopedGeofencePoints(getStoredGeofencePoints()))
    setDiag(getLastGeofenceDiagnosis())
  }

  useEffect(() => {
    const onUpdate = () => refresh()
    window.addEventListener(GEOFENCE_UPDATED_EVENT, onUpdate)
    return () => window.removeEventListener(GEOFENCE_UPDATED_EVENT, onUpdate)
  }, [])

  useEffect(() => {
    void getActiveGeofenceSnapshot().then(r => {
      if (r.valid && r.activePoint) setActiveId(r.activePoint.id)
    })
  }, [])

  const handleSync = async () => {
    setSyncing(true)
    setError(null)
    try {
      const { renewSessionIfNeeded } = await import('../../services/auth')
      await renewSessionIfNeeded().catch(() => false)

      const result = await forceSyncGeofencesFromBackend()

      if (result.reason === 'unauthorized') {
        const cachedPoints = getStoredGeofencePoints()
        setError(cachedPoints.length > 0
          ? `Sesi belum siap — memakai data tersimpan (${cachedPoints.length} titik).`
          : 'Sesi server belum siap. Coba lagi saat online.')
      } else if (result.reason === 'network') {
        const cachedPoints = getStoredGeofencePoints()
        setError(cachedPoints.length > 0
          ? `Gagal terhubung — memakai data tersimpan (${cachedPoints.length} titik).`
          : 'Gagal terhubung ke server. Periksa koneksi.')
      } else if (result.count === 0) {
        // Kalau server memang mengirim titik tetapi semuanya nonaktif, biarkan
        // blok diagnosa di bawah yang menjelaskan; jangan menampilkan pesan
        // "admin belum mengatur" yang menyesatkan.
        const d = getLastGeofenceDiagnosis()
        const disabledOnly = !!d && d.received > 0 && d.active === 0
        if (!disabledOnly) setError('Admin belum mengatur titik geofence untuk area ini.')
      }
      refresh()
    } catch (e) {
      console.error('[GeofenceConfig] Sync error:', e)
      setError('Gagal menyinkronkan. Coba lagi nanti.')
    } finally {
      setSyncing(false)
    }
  }

  // Tarik data otomatis saat layar dibuka (sekali per mount) supaya titik yang
  // baru diaktifkan admin langsung terlihat tanpa menekan tombol sinkron.
  // Offline / sesi belum siap: tidak melakukan apa pun, tombol manual tetap
  // tersedia.
  useEffect(() => {
    if (autoSyncedRef.current) return
    autoSyncedRef.current = true
    if (!api.isAuthenticated) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    void handleSync()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="min-h-full">
      <div className="flex items-center px-4 py-3 border-b border-slate-200">
        <button onClick={() => go('location')} className="w-11 h-11 flex items-center justify-start -ml-2">
          <ChevronLeft size={20} className="text-blue-600" />
        </button>
        <h1 className="flex-1 text-center text-[17px] font-semibold text-slate-900 mr-11">Daftar Lokasi Aktif</h1>
        <button
          onClick={() => void handleSync()}
          disabled={syncing}
          className="w-10 h-10 flex items-center justify-center text-blue-600 disabled:opacity-50"
          title="Sinkronkan dari server"
        >
          <RefreshCw size={18} className={syncing ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="px-4 py-5 space-y-3">
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-[12px] text-red-700">
            {error}
          </div>
        )}

        <div className="space-y-3">
          {points.map(p => (
            <div key={p.id} className={p.id === activeId ? 'sel-card-selected rounded-2xl p-4' : 'tcard p-4'}>
              <div className="flex items-start gap-3">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  p.enabled ? 'bg-emerald-100' : 'bg-slate-100'
                }`}>
                  <MapPin size={16} className={p.enabled ? 'text-emerald-600' : 'text-slate-400'} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[14px] font-bold text-slate-900">{p.name || p.id}</p>
                  <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                    {p.latitude}, {p.longitude}
                  </p>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {p.dermagaId && (
                      (() => {
                        const dermagaName = getDermagaDisplay(p.dermagaId)
                        return dermagaName ? (
                          <span className="text-[10px] font-bold bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full">
                            Dermaga: {dermagaName}
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full" title={`ID: ${p.dermagaId}`}>
                            <span className="flex items-center gap-2">
                              <AlertTriangle size={16} className="text-amber-500" />
                              Dermaga tidak dikenal
                            </span>
                          </span>
                        )
                      })()
                    )}
                    <span className="text-[10px] font-bold bg-slate-800 text-white px-2 py-0.5 rounded-full">
                      R {p.radiusMeters}m
                    </span>
                    {p.allowedRoutes.map(r => (
                      <span key={r} className="text-[10px] font-bold bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">{r}</span>
                    ))}
                    {p.allowedRoutes.length === 0 && (
                      <span className="text-[10px] font-bold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
                        Semua rute
                      </span>
                    )}
                    {(() => {
                      const asing = foreignRouteCodesForPoint(p)
                      return asing.length > 0 ? (
                        <span
                          className="text-[10px] font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full"
                          title={`Rute ${asing.join(', ')} tidak termasuk penugasan rute petugas ini. Titik tetap data resmi dari admin.`}
                        >
                          <span className="flex items-center gap-2">
                            <AlertTriangle size={16} className="text-amber-500" />
                            Di luar penugasan: {asing.join(', ')}
                          </span>
                        </span>
                      ) : null
                    })()}
                    {!p.enabled && (
                      <span className="text-[10px] font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">Nonaktif</span>
                    )}
                    {p.id === activeId && (
                      <span className="text-[10px] font-bold bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full">Anda di sini</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}

          {points.length === 0 && (
            <div className="talert-warn rounded-2xl p-4 text-[12px]">
              <p className="font-semibold mb-1">Belum ada titik geofence tersimpan.</p>
              <p>Sinkronkan dari server atau minta admin mengatur titik lokasi.</p>
              {diag && (
                <p className="mt-2 text-[11px] text-amber-700">
                  Sync: {diag.received} titik, {diag.active} aktif, {diag.scoped} cocok
                  {diag.assignedCodes.length > 0 ? ` (${diag.assignedCodes.join(', ')})` : ''}.
                  {diag.received > 0 && diag.active === 0
                    ? ' Titik dari server ada tetapi dinonaktifkan admin. Minta admin mengaktifkan titik.'
                    : diag.received > 0 && diag.scoped === 0
                      ? ' Minta admin daftarkan titik rute ini.'
                      : ''}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
