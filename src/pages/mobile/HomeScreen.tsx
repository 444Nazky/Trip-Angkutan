import { ArrowRight, BarChart3, ChevronRight, Lock } from 'lucide-react'
import { useApp } from '../store'
import {
  draftRemainingMs,
  draftResumeTarget,
  hasDraftContent,
} from '../../services/tripDraft'
import DraftLockToast from '../../components/DraftLockToast'
import { routeSequenceFor } from '../../services/routeSequence'
import { useState, useCallback } from 'react'
import type { MobileScreen } from '../types'




interface HomeScreenProps {
  go: (s: MobileScreen) => void
  onStartTrip: () => void
}





export default function HomeScreen({ go, onStartTrip }: HomeScreenProps) {
  const { officer, trips, draft, draftInfo, draftLocked, draftCounted, resetDraft } = useApp()
  const [lockToastOpen, setLockToastOpen] = useState(false)

  const myTrips = trips.filter(t =>
    t.officerId ? String(t.officerId) === String(officer.id) : t.officer === officer.name,
  )
  const recordedTrips = myTrips.filter(t => !t.canceled)
  // Urutan rute hari ini: setelah trip pertama, petugas hanya bisa memilih
  // arah sebaliknya. Sebelum trip pertama, notifikasi belum muncul.
  const sequence = routeSequenceFor(recordedTrips, String(officer.id), officer.name)

  const hasDockAccess = (officer.dermagaAccess?.length ?? 0) > 0
  // Draft yang dipulihkan setelah aplikasi ditutup tidak boleh dihapus oleh
  // tombol mulai — petugas harus bisa melanjutkan isian yang sudah ada.
  //
  // ATURAN DRAFT: draft baru "berhitung" kalau petugas sudah menginput
  // minimal 1 kendaraan (untuk trip kosong: minimal foto bukti). Isian
  // sebagian (baru pilih status muatan / rute) BELUM dianggap draft: tidak
  // mengunci tombol Mulai Trip dan tidak mulai menghitung batas 15 menit.
  const hasPartialDraft = hasDraftContent(draft)

  // Lanjutkan isian draft yang sudah ada, dari layar terakhir yang sempat
  // dikerjakan. Draft yang sudah lewat batas umur langsung ke Ringkasan
  // (isiannya dibekukan: hanya kirim atau batalkan).
  const handleContinueDraft = useCallback(() => {
    if (draftLocked) { go('trip-summary'); return }
    const target = draftResumeTarget(draft)
    // Pilih rute butuh dermalaga aktif -> pakai alur mulai trip biasa.
    if (target === 'route-select') { onStartTrip(); return }
    go(target)
  }, [draft, draftLocked, go, onStartTrip])

  // Mulai / lanjutkan trip.
  //
  // - Draft TERHITUNG (sudah ada kendaraan): tombol "Mulai Trip" terkunci.
  //   Petugas diberi tahu lewat notifikasi: lanjutkan atau batalkan draft
  //   dengan alasan di halaman Riwayat.
  // - Isian sebagian: BELUM draft, jadi tombol tidak terkunci. Isian yang
  //   sudah ada tetap dipertahankan (dipakai lagi), bukan dihapus.
  // - Benar-benar kosong: draft dibersihkan lalu trip baru dimulai.
  const handleStart = useCallback(() => {
    if (draftCounted) { setLockToastOpen(true); return }
    if (!hasPartialDraft) resetDraft()
    onStartTrip()
  }, [draftCounted, hasPartialDraft, onStartTrip, resetDraft])

  return (
    <div className="flex flex-col px-4 pt-2 pb-4" style={{ gap: 16 }}>
      {/* Trip CTA */}
      <div className="bg-gradient-to-br from-blue-600 to-blue-700 rounded-[28px] p-5 relative overflow-hidden">
        <div className="absolute right-4 top-4 w-24 h-24 rounded-full bg-white/10" />
        <div className="absolute right-10 bottom-3 w-14 h-14 rounded-full bg-blue-800/40" />
        <div className="relative">
          {draftCounted && (
            <p className="text-blue-100 text-[13px] font-semibold mb-1">
              {draftLocked ? 'Draft terkunci' : 'Trip belum tersinkron'}
            </p>
          )}
          <h2 className="text-white font-black text-[22px] leading-tight mb-4">
            {draftCounted ? 'Lanjutkan Trip' : <>Mulai Trip<br />Baru Sekarang</>}
          </h2>
          {hasDockAccess ? (
            <div className="space-y-2">
              {draftCounted ? (
                <>
                  <button
                    onClick={handleContinueDraft}
                    className="bg-white text-blue-700 font-bold py-3.5 rounded-2xl text-[14px] hover:bg-blue-50 active:scale-95 transition-all w-full flex items-center justify-center gap-2 shadow-lg"
                  >
                    Lanjutkan Trip <ArrowRight size={16} />
                  </button>
                  {/* Mulai trip baru terkunci selama draft belum dikirim. */}
                  <button
                    onClick={() => setLockToastOpen(true)}
                    className="w-full rounded-2xl border border-white/35 bg-white/10 py-2.5 px-3 text-[12px] font-bold text-blue-100 flex items-center justify-center gap-1.5 hover:bg-white/20 active:scale-[0.99] transition-all"
                  >
                    <Lock size={13} /> Mulai Trip (terkunci)
                  </button>
                </>
              ) : (
                <button
                  onClick={handleStart}
                  className="bg-white text-blue-700 font-bold py-3.5 rounded-2xl text-[14px] hover:bg-blue-50 active:scale-95 transition-all w-full flex items-center justify-center gap-2 shadow-lg"
                >
                  Mulai Trip <ArrowRight size={16} />
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-white/15 border border-white/25 px-4 py-3.5 text-center">
              <p className="text-white font-black text-[13px]">Hubungi Admin</p>
              <p className="text-blue-100 text-[11px] leading-snug mt-1">
                Akun belum punya akses dermaga.
              </p>
            </div>
          )}
        </div>
      </div>

      {sequence.hasTrip && sequence.nextCode && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 hover:bg-amber-100 transition-colors">
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-amber-700">
            <ArrowRight size={13} /> Trip Selanjutnya
          </div>
          <p className="mt-1.5 text-[20px] font-black leading-tight text-slate-900">
            {sequence.nextFrom} <span className="text-slate-400">→</span> {sequence.nextTo}
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={() => go('recap')}
        aria-label="Buka rekap trip"
        className="w-full rounded-[24px] bg-[#0F172A] p-5 text-left text-white shadow-sm transition-all hover:bg-[#172338] active:scale-[0.99]"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-500/20 text-blue-300">
            <BarChart3 size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-black">Rekap Trip</p>
            <p className="mt-0.5 text-[11px] text-slate-400">Per tanggal, golongan & jenis kendaraan</p>
          </div>
          <ChevronRight size={18} className="shrink-0 text-slate-500" />
        </div>
      </button>

      {/* Panduan kalau tombol Mulai Trip terkunci karena masih ada draft */}
      <DraftLockToast
        visible={lockToastOpen}
        onClose={() => setLockToastOpen(false)}
        onGoHistory={() => { setLockToastOpen(false); go('history') }}
        onContinue={() => { setLockToastOpen(false); handleContinueDraft() }}
        remainingMs={draftRemainingMs(draftInfo)}
      />
    </div>
  )
}
