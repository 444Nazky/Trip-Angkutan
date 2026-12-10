import { useEffect, useState } from 'react'
import { ChevronLeft, Package, Truck } from 'lucide-react'
import { useApp } from '../store'
import { getCurrentPosition } from '../../services/geofence'
import type { MobileScreen } from '../types'




interface TripConditionScreenProps {
  go: (s: MobileScreen) => void
  onBack?: () => void
}




export default function TripConditionScreen({ go, onBack }: TripConditionScreenProps) {
  const { draft, patchDraft, draftLocked } = useApp()
  const [condition, setCondition] = useState<'kosong' | 'muatan' | null>(draft.condition)
  useEffect(() => { setCondition(draft.condition) }, [draft.condition])

  // Draft yang lewat batas 15 menit tidak bisa diubah lagi: status muatan
  // hanya bisa dipilih saat draft masih muda. Setelah itu petugas langsung
  // ke Ringkasan untuk mengirim atau membatalkan.
  useEffect(() => {
    if (draftLocked) go('trip-summary')
  }, [draftLocked, go])

  useEffect(() => { void getCurrentPosition() }, [])

  const bgForCondition = (key: string) => {
    if (condition !== key) return 'bg-slate-100'
    return key === 'muatan' ? 'bg-blue-100' : 'bg-slate-200'
  }
  const textColor = (key: string, selected: boolean) => {
    if (!selected) return 'text-slate-400'
    return key === 'muatan' ? 'text-blue-600' : 'text-slate-700'
  }
  const borderClass = (key: string) => {
    if (condition !== key) return 'border-slate-100 bg-white hover:border-slate-200'
    // Putih terang HANYA saat tema gelap aplikasi aktif — diatur di index.css
    // via `html[data-mobile-theme="dark"] button.condition-selected`.
    // Jangan pakai `dark:` Tailwind: itu mengikuti OS, bukan toggle aplikasi.
    // `sel-card-selected` = kontrak tema (theme/tokens.css): bg #EFF6FF /
    // rgba(37,99,235,.14) + outline 1.5px #2563EB/#3B82F6. Kelas outline lama
    // dipertahankan sebagai basis light mode.
    return key === 'muatan'
      ? 'border-blue-500 bg-blue-50 condition-selected sel-card-selected'
      : 'border-slate-400 bg-slate-50 condition-selected sel-card-selected'
  }
  const dotColor = (key: string) => {
    if (condition !== key) return 'border-slate-200'
    // Radio selalu biru saat opsi aktif (kedua opsi status).
    return 'border-blue-500 bg-blue-500 condition-dot'
  }
  // Titik putih di dalam: bg-[#ffffff] (bukan bg-white) supaya tetap putih
  // di dark — aturan `.bg-white` di index.css memetakannya ke navy (preceden:
  // knob toggle ProfileScreen).

  return (
    <div className="px-4 pt-2 pb-4">
      <button onClick={() => (onBack ? onBack() : go('home'))} className="flex items-center gap-1.5 text-slate-500 text-[13px] mb-4 hover:text-slate-700 font-medium">
        <ChevronLeft size={16} /> Kembali
      </button>
      <h2 className="font-black text-slate-900 text-[20px] mb-0.5">Status Muatan</h2>
      <p className="text-slate-500 text-[13px] mb-4">Pilih status muatan.</p>

      <div className="space-y-3 mb-5">
        <button
          onClick={() => {
            setCondition('kosong')
            patchDraft({
              condition: 'kosong',
              vehicles: [],
              vehicleForm: { plate: '', type: '', category: '', load: 'loaded' },
              photo: false,
              photoUrl: undefined,
              photoCapturedAt: undefined,
              photoLatitude: undefined,
              photoLongitude: undefined,
              vPhoto: false,
              vPhotoUrl: undefined,
              vPhotoCapturedAt: undefined,
              vPhotoLatitude: undefined,
              vPhotoLongitude: undefined,
              retakeTarget: undefined,
              cameraFrom: undefined,
              cameraMode: undefined,
              ocrResult: undefined,
              ocrError: undefined,
            })
          }}
          className={`w-full rounded-2xl p-5 text-left border-2 transition-all ${borderClass('kosong')}`}
        >
          <div className="flex items-start gap-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${bgForCondition('kosong')}`}>
              <Truck size={20} className={textColor('kosong', condition === 'kosong')} />
            </div>
            <div className="flex-1">
              <p className="font-bold text-slate-900 text-[13px]">Ponton Tanpa Muatan</p>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                Mulai trip baru dengan kondisi ponton tanpa muatan.
              </p>
            </div>
            <div className={`w-5 h-5 rounded-full border-2 shrink-0 mt-0.5 flex items-center justify-center ${dotColor('kosong')}`}>
              {condition === 'kosong' && <div className="w-2 h-2 rounded-full bg-[#ffffff]" />}
            </div>
          </div>
        </button>

        {/* Muatan */}
        <button
          onClick={() => {
            setCondition('muatan')
            patchDraft({ condition: 'muatan' })
          }}
          className={`w-full rounded-2xl p-5 text-left border-2 transition-all ${borderClass('muatan')}`}
        >
          <div className="flex items-start gap-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${bgForCondition('muatan')}`}>
              <Package size={20} className={textColor('muatan', condition === 'muatan')} />
            </div>
            <div className="flex-1">
              <p className="font-bold text-slate-900 text-[13px]">Ponton dengan Muatan</p>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                Mulai trip baru dengan kondisi ponton dengan muatan.
              </p>
            </div>
            <div className={`w-5 h-5 rounded-full border-2 shrink-0 mt-0.5 flex items-center justify-center ${dotColor('muatan')}`}>
              {condition === 'muatan' && <div className="w-2 h-2 rounded-full bg-[#ffffff]" />}
            </div>
          </div>
        </button>
      </div>

      <button
        onClick={() => go('route-select')}
        disabled={!condition}
        className={`tbtn-primary btn-dark-primary w-full bg-[#0F172A] text-white font-bold py-4 rounded-xl text-[13px] hover:bg-slate-800 active:scale-[0.98] transition-all disabled:cursor-not-allowed ${!condition ? 'tbtn-disabled' : ''}`}
      >
        {condition === 'muatan' ? 'Lanjut Pilih Rute' : condition === 'kosong' ? 'Lanjut Pilih Rute' : 'Pilih Status Muatan'}
      </button>
    </div>
  )
}
