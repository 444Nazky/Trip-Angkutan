import { useEffect, useState } from 'react'
import { FolderOpen, ShieldCheck } from 'lucide-react'
import MobileModal from './MobileModal'
import {
  checkStorageAccess,
  requestStorageAccess,
  STORAGE_PROMPT_KEY,
} from '../services/storagePermission'

const OPEN_EVENT = 'trip:storage-permission:open'
let waiters: Array<(granted: boolean) => void> = []

/** Minta izin lewat popup aplikasi; resolve setelah pengguna memilih. */
export function askStoragePermission(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)
  return new Promise(resolve => {
    waiters.push(resolve)
    window.dispatchEvent(new Event(OPEN_EVENT))
  })
}

function settle(granted: boolean): void {
  const pending = waiters
  waiters = []
  for (const resolve of pending) resolve(granted)
}

function wasAsked(): boolean {
  try {
    return localStorage.getItem(STORAGE_PROMPT_KEY) === '1'
  } catch {
    return false
  }
}

function markAsked(): void {
  try {
    localStorage.setItem(STORAGE_PROMPT_KEY, '1')
  } catch {
    // Storage penuh/mode privat: popup tetap boleh muncul lagi.
  }
}

/**
 * Popup izin folder: muncul sekali setelah instal dan saat tombol ekspor
 * ditekan (lewat askStoragePermission). Tanpa izin, ekspor masih dicoba
 * lewat MediaStore, tetapi folder Documents/Trip-Angkutan belum tentu dibuat.
 */
export default function StoragePermissionPrompt() {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [granted, setGranted] = useState(false)

  useEffect(() => {
    let alive = true
    void checkStorageAccess().then(status => {
      if (!alive) return
      setGranted(status.granted)
      if (status.native && !status.granted && !wasAsked()) {
        markAsked()
        setOpen(true)
      }
    })
    const onOpen = () => setOpen(true)
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => {
      alive = false
      window.removeEventListener(OPEN_EVENT, onOpen)
    }
  }, [])

  const close = (ok: boolean) => {
    markAsked()
    setOpen(false)
    settle(ok)
  }

  const allow = async () => {
    setBusy(true)
    try {
      const status = await requestStorageAccess()
      setGranted(status.granted)
      close(status.granted)
    } finally {
      setBusy(false)
    }
  }

  return (
    <MobileModal
      open={open}
      onClose={() => close(granted)}
      labelledBy="storage-permission-title"
      panelClassName="rounded-3xl bg-white p-5 shadow-2xl"
    >
      <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
        {granted ? <ShieldCheck size={28} /> : <FolderOpen size={28} />}
      </div>
      <h3 id="storage-permission-title" className="text-center text-base font-black text-slate-900">
        {granted ? 'Akses folder aktif' : 'Izinkan akses folder'}
      </h3>
      <p className="mt-2 text-center text-[12px] leading-relaxed text-slate-500">
        {granted
          ? 'Tombol Ekspor Data Trip bisa langsung menyimpan ke Documents/Trip-Angkutan.'
          : 'Aplikasi perlu izin folder agar hasil ekspor (ZIP data + foto) tersimpan di Documents/Trip-Angkutan dan tidak gagal saat dibuka.'}
      </p>
      {!granted && (
        <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-center text-[10px] leading-relaxed text-slate-500">
          Tanpa izin, ekspor tetap dicoba lewat penyimpanan aman Android. Beri izin
          hanya sekali — setelah itu aplikasi bekerja penuh tanpa internet.
        </p>
      )}
      <div className="mt-5 flex gap-2">
        {!granted && (
          <button
            type="button"
            onClick={() => close(false)}
            className="flex-1 rounded-xl border border-slate-200 py-3 text-[12px] font-bold text-slate-600 active:bg-slate-50"
          >
            Nanti
          </button>
        )}
        <button
          type="button"
          onClick={() => void (granted ? close(true) : allow())}
          disabled={busy}
          className="flex-1 rounded-xl bg-blue-600 py-3 text-[12px] font-bold text-white disabled:opacity-60"
        >
          {busy ? 'Membuka…' : granted ? 'Selesai' : 'Izinkan Akses Folder'}
        </button>
      </div>
    </MobileModal>
  )
}
