import { useEffect, useState, useCallback } from 'react'
import { ChevronLeft, MapPin, Package, Ban, Pencil, Plus, Trash2, User, X, ShieldCheck, Camera } from 'lucide-react'
import { activeRoutes } from '../data'
import { useApp } from '../store'
import MobileModal from '../../components/MobileModal'
import TripAuthDialog from '../../components/TripAuthDialog'
import { notifyToast } from '../../services/toast'
import type { MobileScreen } from '../types'




interface ConfirmDialog {
  isOpen: boolean
  message: string
  pendingAction: (() => void) | null
  countdown: number
}




interface TripSummaryScreenProps {
  go: (s: MobileScreen) => void
  onBack?: () => void
}




export default function TripSummaryScreen({ go, onBack }: TripSummaryScreenProps) {
  const {
    draft, startTrip, patchDraft, editDraftVehicle, draftLocked, draftTtlMinutes,
    finishEmptyTrip, finishMuatanTrip, removeDraftVehicle, requireAuth,
  } = useApp()

  const hasSelfie = !!draft.selfieUrl
  const hasProof = !!draft.proofUrl
  const [authOpen, setAuthOpen] = useState(false)

  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialog>({
    isOpen: false,
    message: '',
    pendingAction: null,
    countdown: 0,
  })

  // Foto yang sedang dipratinjau (popup pembesar) beserta aksi foto ulang.
  const [photoPreview, setPhotoPreview] = useState<{
    url: string
    title: string
    onRetake?: () => void
  } | null>(null)

  const openConfirmDialog = useCallback((message: string, action: () => void) => {
    setConfirmDialog({
      isOpen: true,
      message,
      pendingAction: action,
      countdown: 3,
    })
  }, [])

  const closeConfirmDialog = useCallback(() => {
    setConfirmDialog({ isOpen: false, message: '', pendingAction: null, countdown: 0 })
  }, [])

  // Destruktur di luar callback: dependency cukup `pendingAction`, bukan seluruh
  // objek `confirmDialog` yang berubah setiap detik saat hitungan mundur jalan.
  const pendingAction = confirmDialog.pendingAction
  const executeConfirm = useCallback(() => {
    if (pendingAction) {
      pendingAction()
    }
    closeConfirmDialog()
  }, [pendingAction, closeConfirmDialog])

  

  useEffect(() => {
    if (!confirmDialog.isOpen || confirmDialog.countdown <= 0) return
    const timer = window.setInterval(() => {
      setConfirmDialog(prev => {
        if (prev.countdown <= 1) {
          clearInterval(timer)
          return { ...prev, countdown: 0 }
        }
        return { ...prev, countdown: prev.countdown - 1 }
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [confirmDialog.isOpen, confirmDialog.countdown])

  // Rute ringkasan HARUS berasal dari draft yang dipilih petugas. Jangan
  // pernah jatuh ke `activeRoutes()[0]`: kalau rute dihapus/diubah admin,
  // layar dulu menampilkan rute lain (data palsu) atau crash saat cache kosong.
  const knownRoute = activeRoutes().find(r => r.code === draft.routeCode)
  // Nama asal/tujuan hanya boleh dari master rute. Kode rute tidak dipecah
  // dengan '-' karena hasilnya bisa tampak seperti nama tempat yang palsu.
  const routeCode = String(draft.routeCode ?? '').trim()
  const masterRoute = knownRoute?.from?.trim() && knownRoute?.to?.trim() ? knownRoute : undefined
  const vehicles = draft.vehicles
  // Draft terkunci (lewat 15 menit) tidak bisa diedit lagi, jadi tombol
  // kembali tidak boleh membuka langkah yang bisa mengubah isian.
  const backTo = draftLocked
    ? 'home'
    : draft.editingTripId
      ? 'history-detail'
      : draft.condition === 'kosong' ? 'route-select' : 'vehicle-form'
  const missingVehiclePhoto = vehicles.filter(v => !v.photoUrl).length
  // Swafoto + foto bukti muatan wajib untuk semua trip; foto kendaraan tetap wajib.
  const canSubmit = hasSelfie && hasProof && missingVehiclePhoto === 0

  const doSubmit = async () => {
    if (!canSubmit) return
    startTrip()
    if (draft.condition === 'kosong') finishEmptyTrip()
    else finishMuatanTrip()
    go('trip-complete')
  }

  // Sidik jari/passkey wajib sebelum data dikirim — tidak ada cadangan PIN.
  // Tamu tidak boleh mengirim: kunci di sini (lapis UI) selain guard store.
  const handleSubmit = () => {
    if (!canSubmit) return
    if (!requireAuth('mengirim trip')) return
    setAuthOpen(true)
  }

  const handleAddVehicle = () => {
    patchDraft({
      vehicleForm: { plate: '', type: '', category: '', load: 'loaded' },
      editVehicleIndex: null,
      vPhoto: false,
      vPhotoUrl: undefined,
      vPhotoCapturedAt: undefined,
      vPhotoLatitude: undefined,
      vPhotoLongitude: undefined,
      vehiclePhotoTarget: undefined,
      cameraReturn: undefined,
    })
    go('vehicle-form')
  }

  return (
    <div className="min-h-screen bg-slate-100">
      <div className="mx-auto max-w-md">
        <header className="page-enter flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-4 backdrop-blur-sm">
          <button onClick={() => openConfirmDialog('Apakah Anda yakin ingin kembali?', () => (onBack ? onBack() : go(backTo)))} className="tbtn-secondary flex h-9 w-9 items-center justify-center rounded-full">
            <ChevronLeft size={18} />
          </button>
          <div>
            <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-slate-400">Trip</p>
            <h2 className="text-base font-semibold text-slate-900">Ringkasan</h2>
          </div>
        </header>

        <main className="anim-stagger space-y-3 p-4">
          <section className="rounded-2xl bg-[#0F172A] p-4 text-white shadow-sm">
            <div className="rounded-xl bg-white/5 p-4 ring-1 ring-white/10">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-white/60">
                  <MapPin size={16} className="text-emerald-400" />
                  <span className="text-[10px] font-medium uppercase tracking-[0.16em]">Rute</span>
                </div>
                <span className="rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-white">
                  {draft.condition === 'kosong' ? 'Ponton tanpa muatan' : 'Ponton dengan muatan'}
                </span>
              </div>
              <p className="text-3xl font-black leading-tight tracking-tight text-white">
                {masterRoute
                  ? <>{masterRoute.from} <span className="text-white/50">→</span> {masterRoute.to}</>
                  : routeCode
                    ? <span className="text-xl">{routeCode}</span>
                    : <span className="text-xl">Rute tidak tersedia</span>}
              </p>
            </div>
          </section>

          {draft.condition !== 'kosong' && (
          <section className="tcard p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Package size={14} className="text-slate-500" />
                <h3 className="text-sm font-semibold text-slate-800">Kendaraan</h3>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-slate-400">{vehicles.length} unit</span>
                {!draftLocked && (
                  <button
                    onClick={handleAddVehicle}
                    className="tbtn-secondary inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[10px] font-semibold transition-colors active:scale-[0.98]"
                  >
                    <Plus size={12} /> Tambah
                  </button>
                )}
              </div>
            </div>

            {vehicles.length === 0 ? (
              <p className="tinner p-3 text-[12px] text-slate-500">
                Belum ada kendaraan.
              </p>
            ) : (
              <div className="space-y-2">
                {vehicles.map((v, i) => (
                  <div key={`${v.plate}-${i}`} className="tinner flex items-center gap-3 p-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-medium text-slate-800">{v.plate}</p>
                      <p className="text-[10px] text-slate-500">
                        {v.type} · {v.category} · {v.load === 'empty' ? 'Tanpa muatan' : 'Dengan muatan'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {v.photoUrl ? (
                        <button
                          type="button"
                          onClick={() => setPhotoPreview({
                            url: v.photoUrl ?? '',
                            title: 'Foto Kendaraan',
                            onRetake: () => {
                              setPhotoPreview(null)
                              patchDraft({ cameraFrom: 'vehicle-form', cameraMode: 'photo', cameraReturn: 'trip-summary', vehiclePhotoTarget: i })
                              go('camera')
                            },
                          })}
                          aria-label={`Lihat foto kendaraan ${v.plate}`}
                          title="Lihat foto"
                          className="shrink-0 rounded-xl transition-transform active:scale-[0.97]"
                        >
                          <img src={v.photoUrl} alt={`Foto kendaraan ${v.plate}`} className="h-24 w-24 rounded-xl object-cover ring-1 ring-slate-200" />
                        </button>
                      ) : (
                        <button
                          onClick={() => { patchDraft({ cameraFrom: 'vehicle-form', cameraMode: 'photo', cameraReturn: 'trip-summary', vehiclePhotoTarget: i }); go('camera') }}
                          disabled={draftLocked}
                          className="tbtn-amber rounded-xl px-2.5 py-1.5 text-[10px] font-medium transition-colors disabled:opacity-40"
                        >
                          Foto
                        </button>
                      )}
                      {/* Edit di atas, Hapus di bawah — kolom vertikal ramping. */}
                      <div className="flex flex-col items-center gap-1.5">
                      <button
                        onClick={() => { editDraftVehicle(i); go('vehicle-form') }}
                        disabled={draftLocked}
                        className="tbtn-edit flex h-8 w-8 items-center justify-center rounded-xl transition-colors disabled:opacity-40"
                        aria-label={`Edit kendaraan ${v.plate}`}
                        title="Edit kendaraan"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        onClick={() => {
                          if (window.confirm(`Hapus kendaraan ${v.plate} dari trip ini?`)) {
                            removeDraftVehicle(i)
                            notifyToast('Data kendaraan berhasil dihapus')
                          }
                        }}
                        disabled={draftLocked}
                        className="tbtn-delete flex h-8 w-8 items-center justify-center rounded-xl transition-colors disabled:opacity-40"
                        aria-label={`Hapus kendaraan ${v.plate}`}
                        title="Hapus kendaraan"
                      >
                        <Trash2 size={13} />
                      </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              )}
          </section>
          )}

          {draft.editingTripId && (
            <div className="flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-[11px] text-blue-800">
              <ShieldCheck size={14} className="mt-0.5 shrink-0" />
              <span>Mode edit. Data trip ini akan diperbarui.</span>
            </div>
          )}

          <section className={`tcard rounded-2xl p-4 ${hasSelfie ? '' : 'treq-photo'}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${hasSelfie ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-600'}`}>
                  <User size={16} />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-800">Selfie Petugas</p>
                  <p className="text-[10px] text-slate-500">
                    {hasSelfie ? 'Tersimpan' : 'Wajib diambil'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => { patchDraft({ cameraFrom: 'trip-summary', cameraMode: 'selfie', cameraReturn: 'trip-summary' }); go('camera') }}
                disabled={draftLocked}
                className="tbtn-amber rounded-xl px-3 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-40"
              >
                {hasSelfie ? 'Ulangi' : 'Ambil'}
              </button>
            </div>

            {hasSelfie && draft.selfieUrl && (
              <button
                type="button"
                onClick={() => setPhotoPreview({
                  url: draft.selfieUrl ?? '',
                  title: 'Selfie Petugas',
                  onRetake: () => {
                    setPhotoPreview(null)
                    patchDraft({ cameraFrom: 'trip-summary', cameraMode: 'selfie', cameraReturn: 'trip-summary' })
                    go('camera')
                  },
                })}
                aria-label="Lihat selfie petugas"
                title="Lihat foto"
                className="mt-3 block w-full rounded-xl transition-transform active:scale-[0.99]"
              >
                <img src={draft.selfieUrl} alt="Selfie petugas" className="h-32 w-full rounded-xl object-cover ring-1 ring-slate-200" />
              </button>
            )}
          </section>

          <section className={`tcard rounded-2xl p-4 ${hasProof ? '' : 'treq-photo'}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${hasProof ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-600'}`}>
                  <Camera size={16} />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-800">
                    Foto Ponton secara keseluruhan
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {hasProof ? 'Tersimpan' : 'Wajib diambil'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => { patchDraft({ cameraFrom: 'trip-summary', cameraMode: 'proof', cameraReturn: 'trip-summary' }); go('camera') }}
                disabled={draftLocked}
                className="tbtn-amber rounded-xl px-3 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-40"
              >
                {hasProof ? 'Ulangi' : 'Ambil'}
              </button>
            </div>

            {hasProof && draft.proofUrl && (
              <button
                type="button"
                onClick={() => setPhotoPreview({
                  url: draft.proofUrl ?? '',
                  title: 'Foto Ponton secara keseluruhan',
                  onRetake: () => {
                    setPhotoPreview(null)
                    patchDraft({ cameraFrom: 'trip-summary', cameraMode: 'proof', cameraReturn: 'trip-summary' })
                    go('camera')
                  },
                })}
                aria-label="Lihat foto ponton"
                title="Lihat foto"
                className="mt-3 block w-full rounded-xl transition-transform active:scale-[0.99]"
              >
                <img
                  src={draft.proofUrl}
                  alt="Foto Ponton secara keseluruhan"
                  className="h-32 w-full rounded-xl object-cover ring-1 ring-slate-200"
                />
              </button>
            )}
          </section>

          {!canSubmit && (
            <p className="talert-warn rounded-xl px-3 py-2.5 text-[11px]">
              {!hasSelfie
                ? 'Selfie petugas belum diambil.'
                : !hasProof
                  ? 'Foto Ponton secara keseluruhan belum diambil.'
                  : `${missingVehiclePhoto} unit kendaraan belum memiliki foto.`}
            </p>
          )}

          {draftLocked && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[11px] text-red-700">
              <Ban size={14} className="mt-0.5 shrink-0" />
              <span>
                Draft terkunci ({draftTtlMinutes} menit). Kirim trip atau hapus.
              </span>
            </div>
          )}

          <div className="space-y-3 pt-1">
            <button
              onClick={handleSubmit}
              disabled={!canSubmit}
              className={`tbtn-primary w-full rounded-xl py-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed ${!canSubmit ? 'tbtn-disabled' : ''}`}
            >
              Kirim Trip
            </button>
          </div>
        </main>
      </div>

      <TripAuthDialog
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onVerified={() => { setAuthOpen(false); void doSubmit() }}
      />

      <MobileModal
        open={confirmDialog.isOpen}
        onClose={closeConfirmDialog}
        panelClassName="max-w-xs rounded-2xl bg-white p-5 shadow-xl"
      >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Konfirmasi</h3>
              <button
                onClick={closeConfirmDialog}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition-colors hover:bg-slate-200"
              >

                <X size={16} />
              </button>
            </div>
            <p className="mb-5 text-sm text-slate-600">{confirmDialog.message}</p>
            <div className="flex gap-2">
              <button
                onClick={closeConfirmDialog}
                className="tbtn-secondary flex-1 rounded-xl py-2.5 text-sm font-medium transition-colors"
              >
                Batal
              </button>
              <button
                onClick={executeConfirm}
                disabled={confirmDialog.countdown > 0}
                className={`flex-1 rounded-xl py-2.5 text-sm font-semibold text-white transition-all ${
                  confirmDialog.countdown > 0
                    ? 'tbtn-disabled cursor-not-allowed'
                    : 'bg-red-500 hover:bg-red-600 active:scale-[0.98]'
                }`}
              >
                {confirmDialog.countdown > 0 ? `Yakin (${confirmDialog.countdown})` : 'Yakin'}
              </button>
            </div>
      </MobileModal>

      {/* Popup preview foto (kendaraan, selfie, ponton) + foto ulang. */}
      <MobileModal
        open={photoPreview !== null}
        onClose={() => setPhotoPreview(null)}
        panelClassName="max-w-md rounded-2xl bg-white p-4 shadow-2xl"
        labelledBy="summary-photo-preview-title"
      >
        <h3 id="summary-photo-preview-title" className="px-1 text-[15px] font-bold text-slate-900">
          {photoPreview?.title ?? 'Foto'}
        </h3>
        {photoPreview && (
          <img
            src={photoPreview.url}
            alt={`Pratinjau ${photoPreview.title}`}
            className="mt-3 max-h-[60dvh] w-full rounded-xl bg-slate-100 object-contain"
          />
        )}
        <div className="mt-4 flex gap-3">
          {photoPreview?.onRetake && (
            <button
              type="button"
              onClick={photoPreview.onRetake}
              disabled={draftLocked}
              className="tbtn-amber flex-1 rounded-xl py-2.5 text-sm font-semibold disabled:opacity-50"
            >
              Foto Ulang
            </button>
          )}
          <button
            type="button"
            onClick={() => setPhotoPreview(null)}
            className="tbtn-secondary flex-1 rounded-xl py-2.5 text-sm font-semibold"
          >
            Tutup
          </button>
        </div>
      </MobileModal>
    </div>
  )
}
