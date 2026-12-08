import { useState } from 'react'
import { CloudDownload, RefreshCw } from 'lucide-react'
import EndpointPicker from '../../components/EndpointPicker'
import { renewSessionIfNeeded } from '../../services/auth'
import { prefetchAllCriticalData } from '../../services/prefetch'

export default function EndpointScreen() {
  const [busy, setBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  async function handleReloadSession() {
    setBusy(true)
    setStatus(null)
    setFailed(false)
    try {
      const ok = await renewSessionIfNeeded().catch(() => false)
      if (!ok) {
        setFailed(true)
        setStatus('Gagal memperbarui sesi. Coba login ulang.')
        return
      }
      const res = await prefetchAllCriticalData({ force: true })
      const routeCount = res.routes?.length ?? 0
      const pointCount = res.geofencePoints?.length ?? 0
      if (res.success) {
        setFailed(false)
        setStatus(`Sesi aktif — ${routeCount} rute, ${pointCount} titik`)
      } else {
        setFailed(true)
        const detail = res.errors.length > 0 ? res.errors[0] : 'Coba lagi atau login ulang.'
        setStatus(`Sesi aktif, tetapi sinkron data gagal: ${detail}`)
      }
    } catch {
      setFailed(true)
      setStatus('Gagal memuat ulang sesi. Coba login ulang.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSyncFromAdmin() {
    setSyncing(true)
    setStatus(null)
    setFailed(false)
    try {
      const res = await prefetchAllCriticalData({ force: true })
      const routeCount = res.routes?.length ?? 0
      const pointCount = res.geofencePoints?.length ?? 0
      if (res.success) {
        setFailed(false)
        setStatus(`Sinkronisasi selesai — ${routeCount} rute, ${pointCount} titik`)
      } else {
        setFailed(true)
        const detail = res.errors.length > 0 ? res.errors[0] : 'Coba lagi saat jaringan tersedia.'
        setStatus(`Sinkronisasi gagal: ${detail}`)
      }
    } catch {
      setFailed(true)
      setStatus('Sinkronisasi gagal. Periksa koneksi lalu coba lagi.')
    } finally {
      setSyncing(false)
    }
  }

  return (
    <div className="flex flex-col px-4 pb-6 pt-3" style={{ gap: 16 }}>
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <EndpointPicker showExtraActions={false} showManualInput={false} />
      </div>
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => void handleReloadSession()}
          disabled={busy || syncing}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
        >
          <RefreshCw size={16} className={busy ? 'animate-spin' : ''} />
          {busy ? 'Memproses…' : 'Refresh'}
        </button>
        <button
          type="button"
          onClick={() => void handleSyncFromAdmin()}
          disabled={busy || syncing}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#0F172A] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50"
        >
          <CloudDownload size={16} className={syncing ? 'animate-pulse' : ''} />
          {syncing ? 'Menyinkronkan…' : 'Sinkronisasi'}
        </button>
        {status && (
          <p className={`mt-2 text-[12px] ${failed ? 'text-red-600' : 'text-emerald-700'}`}>
            {status}
          </p>
        )}
      </div>
    </div>
  )
}
