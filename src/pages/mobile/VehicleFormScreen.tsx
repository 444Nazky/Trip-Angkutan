import { useCallback, useEffect, useMemo, useState, useRef } from 'react'
import { ChevronLeft, Camera, Ban, Search, X, RefreshCw } from 'lucide-react'
import { golonganFor, unitLabel, useApp, vehicleTariff } from '../store'
import { checkPlate, type PlateCheck } from '../../services/plates'
import {
  getOfflineMaster,
  normalizePlateKey,
  pullOfflineMaster,
  type OfflinePlate,
} from '../../services/offlineMaster'
import MobileModal from '../../components/MobileModal'
import { internalPlatesFrom, isRegisteredInternalPlate } from '../../utils/internalPlate'
import type { MobileScreen } from '../types'
import {
  formatPlateNumber,
  validatePlate,
  sanitizePlateInput,
  PLATE_REGEX_STRICT,
} from '../../utils/plateFormatter'
import { loadChoiceApplies } from '../../utils/vehicleLoad'




interface VehicleFormScreenProps {
  go: (s: MobileScreen) => void
  onBack?: () => void
}

const TYPE_PLACEHOLDER = 'Pilih jenis kendaraan'
const CATEGORY_PLACEHOLDER = 'Pilih kategori'






export default function VehicleFormScreen({ go, onBack }: VehicleFormScreenProps) {
  const {
    draft,
    patchDraft,
    addVehicle,
    patchDraftVehicle,
    removeDraftVehicle,
    editDraftVehicle,
    tariffs,
    vehicleTypes: masterTypes,
    draftLocked,
    draftTtlMinutes,
  } = useApp()
  const { plate, type: vehicleType, category, load: vehicleLoad } = draft.vehicleForm
  const editingIndex = draft.editVehicleIndex ?? null
  const isEditing = editingIndex != null && !!draft.vehicles[editingIndex]
  const photoTaken = draft.vPhoto

  const [check, setCheck] = useState<PlateCheck | null>(null)
  const [plateError, setPlateError] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [platePickerOpen, setPlatePickerOpen] = useState(false)
  const [photoPreviewOpen, setPhotoPreviewOpen] = useState(false)
  const [plateSearch, setPlateSearch] = useState('')
  const [syncingMaster, setSyncingMaster] = useState(false)
  const [offlinePlates, setOfflinePlates] = useState<OfflinePlate[]>([])
  const [masterState, setMasterState] = useState<'loading' | 'ready' | 'empty'>('loading')

  const lastValueRef = useRef(plate)

  const loadMasterPlates = useCallback(() => {
    const pack = getOfflineMaster()
    setOfflinePlates(pack?.plates ?? [])
    setMasterState(pack ? 'ready' : 'empty')
  }, [])

  // Tarik paket master (region + plat + tarif) dari server. Ini sumber data
  // yang sama dengan dashboard admin, tapi lewat endpoint khusus petugas.
  // TTL internal mencegah request berulang saat form dibuka berkali-kali.
  useEffect(() => {
    let alive = true
    // Hanya tarik paket master bila belum ada di perangkat. Perubahan dari
    // dashboard admin sesudahnya diambil lewat tombol Sinkronisasi di Server.
    if (getOfflineMaster()) {
      loadMasterPlates()
      return () => { alive = false }
    }
    void (async () => {
      await pullOfflineMaster().catch(() => null)
      if (!alive) return
      loadMasterPlates()
    })()
    return () => { alive = false }
  }, [loadMasterPlates])

  /**
   * Pilihan jenis kendaraan.
   *
   * Sumbernya master jenis kendaraan di database (sama dengan yang dipakai
   * dashboard admin). Kalau master belum terisi - misalnya perangkat baru
   * belum pernah sync - dipakai daftar dari master tarif server.
   *
   * Dulu daftar ini DIHARDEKODE di sini ('Motor', 'Mobil', 'Truck Kecil', ...)
   * dan berbeda dari daftar admin, jadi pilihan di HP tidak sama dengan
   * pilihan di dashboard. Tidak ada lagi daftar hardcode.
   */
  const vehicleTypes = useMemo(() => {
    const fromMaster = masterTypes.map((t) => t.name).filter(Boolean)
    if (fromMaster.length > 0) return fromMaster
    return tariffs.map((t) => t.type).filter(Boolean)
  }, [masterTypes, tariffs])
  const categories = ['Internal', 'Eksternal', 'Lokal']
  const platesByStatus = useMemo(() => {
    const grouped: Record<'internal' | 'lokal' | 'eksternal', string[]> = {
      internal: [],
      lokal: [],
      eksternal: [],
    }
    for (const row of offlinePlates) grouped[row.status].push(row.plate)
    return grouped
  }, [offlinePlates])
  const internalPlates = useMemo(() => internalPlatesFrom(offlinePlates), [offlinePlates])
  const plateOptions = useMemo(() => {
    // Hanya plat yang benar-benar ada di master dashboard/admin.
    const base = category === 'Lokal'
      ? [...platesByStatus.lokal]
      : category === 'Internal'
        ? [...platesByStatus.internal]
        : category === 'Eksternal'
          ? [...platesByStatus.eksternal]
          : []
    return Array.from(new Set(base.map(value => value.toUpperCase())))
      .sort((a, b) => a.localeCompare(b))
  }, [category, platesByStatus])
  const filteredPlateOptions = useMemo(() => {
    const query = normalizePlateKey(plateSearch)
    if (!query) return plateOptions
    return plateOptions.filter(value => normalizePlateKey(value).includes(query))
  }, [plateOptions, plateSearch])

  const isInternalCategory = category === 'Internal'
  const plateFormatOk = PLATE_REGEX_STRICT.test(plate.trim())
  const internalPlateRegistered = !isInternalCategory
    || isRegisteredInternalPlate(plate, offlinePlates)
  const internalPlateError = isInternalCategory && plateFormatOk && !internalPlateRegistered
    ? masterState === 'loading'
      ? 'Sedang memuat data plat internal...'
      : masterState === 'empty'
        ? 'Data plat internal belum tersedia. Sambungkan server lalu sinkronkan.'
        : internalPlates.length === 0
          ? 'Belum ada nomor plat internal terdaftar di dashboard.'
          : 'Nomor plat tidak terdaftar sebagai kendaraan internal di dashboard.'
    : ''
  const plateOk = plateFormatOk && internalPlateRegistered

  const typeOk = !!vehicleType && vehicleType !== TYPE_PLACEHOLDER
  const categoryOk = !!category && category !== CATEGORY_PLACEHOLDER
  const isFormComplete = !!photoTaken && plateOk && typeOk && categoryOk

  // Kondisi kendaraan hanya ditanyakan untuk truk eksternal (lihat
  // utils/vehicleLoad.ts). Di luar itu tombol Muatan/Kosong tidak dirender.
  const loadApplies = loadChoiceApplies(category, vehicleType)

  const filledCount = [!!photoTaken, plateOk, typeOk, categoryOk].filter(Boolean).length

  // Stepper 0--0--0--0 berurutan kiri ke kanan: Foto, No. Pol, Kategori, Jenis.
  // Langkah selesai hanya bila dirinya valid DAN semua langkah sebelumnya valid.
  const stepValid = [!!photoTaken, plateOk, categoryOk, typeOk]
  const stepLabels = ['Foto', 'No. Pol', 'Kategori', 'Jenis']
  let sequentialDone = 0
  for (const ok of stepValid) {
    if (!ok) break
    sequentialDone += 1
  }
  const activeStep = sequentialDone >= 4 ? -1 : sequentialDone

  const runCheck = async (p: string) => {
    if (!p.trim()) return
    // Kategori Internal wajib cocok dengan master admin. Jangan tampilkan
    // status server yang bisa menyesatkan bila plat tidak terdaftar.
    if (isInternalCategory && internalPlates.length > 0 && !isRegisteredInternalPlate(p, offlinePlates)) {
      setPlateError('Nomor plat tidak terdaftar sebagai kendaraan internal di dashboard.')
      setCheck(null)
      return
    }
    setPlateError('')
    const res = await checkPlate(p, null)
    setCheck(res || null)
  }

  const setField = (p: Partial<{ plate: string; type: string; category: string; load: 'loaded' | 'empty' }>) => {
    const next = { ...draft.vehicleForm, ...p }
    // Saat kategori/jenis berubah ke kombinasi yang tidak memakai pilihan
    // muatan, nilai 'empty' lama tidak boleh ikut tersimpan tanpa bisa dilihat
    // petugas — kembalikan ke bawaan (muatan).
    if (!loadChoiceApplies(next.category, next.type)) next.load = 'loaded'
    patchDraft({ vehicleForm: next })
  }

  // `setField` menutup `draft.vehicleForm`, jadi identitasnya berubah setiap
  // render. Effect OCR di bawah hanya boleh dipicu oleh `draft.ocrResult`;
  // versi terbaru disimpan di ref supaya dependency array tetap sempit dan
  // effect tidak jalan ulang tiap kali form berubah.
  const setFieldRef = useRef(setField)
  useEffect(() => { setFieldRef.current = setField })

  const handlePlateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawValue = e.target.value
    const oldValue = lastValueRef.current
    const oldLength = oldValue.length
    const newLength = rawValue.length

    setPlateError('')

    if (newLength < oldLength) {
      const sanitized = sanitizePlateInput(rawValue)
      const formatted = formatPlateNumber(sanitized)
      lastValueRef.current = formatted
      setField({ plate: formatted })
      return
    }

    const sanitized = sanitizePlateInput(rawValue)
    const formatted = formatPlateNumber(sanitized)

    lastValueRef.current = formatted
    setField({ plate: formatted })
  }

  const validatePlateInput = (): boolean => {
    const result = validatePlate(plate)
    if (!result.valid) {
      setPlateError(result.error || 'Format no. polisi tidak valid')
      return false
    }
    if (isInternalCategory) {
      if (masterState === 'loading') {
        setPlateError('Sedang memuat data plat internal. Coba lagi sebentar.')
        return false
      }
      if (masterState === 'empty') {
        setPlateError('Data plat internal belum tersedia. Sambungkan server lalu sinkronkan.')
        return false
      }
      if (internalPlates.length === 0) {
        setPlateError('Belum ada nomor plat internal terdaftar di dashboard.')
        return false
      }
      if (!isRegisteredInternalPlate(plate, offlinePlates)) {
        setPlateError('Nomor plat tidak terdaftar sebagai kendaraan internal di dashboard.')
        return false
      }
    }
    setPlateError('')
    return true
  }

  const syncMasterPlates = async () => {
    setSyncingMaster(true)
    await pullOfflineMaster({ force: true }).catch(() => null)
    loadMasterPlates()
    setSyncingMaster(false)
  }

  const choosePlate = (value: string) => {
    const formatted = formatPlateNumber(sanitizePlateInput(value))
    lastValueRef.current = formatted
    setField({ plate: formatted })
    setPlateError('')
    setPlatePickerOpen(false)
    void runCheck(formatted)
  }

  useEffect(() => {
    if (draft.ocrResult) {
      const sanitized = sanitizePlateInput(draft.ocrResult)
      const formattedPlate = formatPlateNumber(sanitized)
      if (formattedPlate.length >= 3) {
        setFieldRef.current({ plate: formattedPlate })
        lastValueRef.current = formattedPlate
        void runCheck(formattedPlate)
      }
      patchDraft({ ocrResult: undefined })
    }
  }, [draft.ocrResult, patchDraft])

  const openCamera = (mode: 'photo' | 'ocr') => {
    patchDraft({ cameraFrom: 'vehicle-form', cameraMode: mode })
    go('camera')
  }

  const pushVehicle = () => {
    if (!validatePlateInput()) {
      return false
    }
    if (!isFormComplete) return false
    // Kategori = pilihan petugas (Internal / Eksternal / Lokal).
    // Golongan = gol master tarif (I..V) — BEDA hal, jangan dicampur.
    // Kendaraan Internal tidak ditagih (kebijakan: tarif Internal = Rp 0),
    // jadi nominal yang ditampilkan ikut 0 supaya sama dengan server.
    const entry = {
      plate: plate.trim().toUpperCase(),
      type: vehicleType,
      category,
      golongan: golonganFor(vehicleType),
      // Pilihan muatan hanya dipakai bila tombolnya memang tampil; di luar
      // itu kondisi kendaraan dicatat sebagai bawaan (muatan).
      load: loadApplies ? vehicleLoad : 'loaded' as const,
      tariff: vehicleTariff(vehicleType, category, loadApplies ? vehicleLoad : 'loaded'),
      photoUrl: draft.vPhotoUrl,
      photoCapturedAt: draft.vPhotoCapturedAt,
      photoLatitude: draft.vPhotoLatitude,
      photoLongitude: draft.vPhotoLongitude,
      plateStatus: check?.status,
    }
    if (isEditing) patchDraftVehicle(editingIndex, entry)
    else addVehicle(entry)
    patchDraft({
      vehicleForm: { plate: '', type: '', category: '', load: 'loaded' },
      vPhoto: false,
      vPhotoUrl: undefined,
      vPhotoCapturedAt: undefined,
      vPhotoLatitude: undefined,
      vPhotoLongitude: undefined,
      vehiclePhotoTarget: undefined,
      editVehicleIndex: null,
    })
    setCheck(null)
    lastValueRef.current = ''
    return true
  }

  const cancelEdit = () => {
    patchDraft({
      vehicleForm: { plate: '', type: '', category: '', load: 'loaded' },
      vPhoto: false,
      vPhotoUrl: undefined,
      vPhotoCapturedAt: undefined,
      vPhotoLatitude: undefined,
      vPhotoLongitude: undefined,
      vehiclePhotoTarget: undefined,
      editVehicleIndex: null,
    })
    setCheck(null)
    lastValueRef.current = ''
  }

  return (
    <div className="px-4 pt-2 pb-6">
      <button
        onClick={() => (onBack ? onBack() : go(isEditing ? 'trip-summary' : 'route-select'))}
        className="flex items-center gap-1.5 text-slate-500 text-sm mb-4"
      >
        <ChevronLeft size={16} /> {isEditing ? 'Kembali ke Ringkasan' : 'Kembali'}
      </button>

      <div className="flex items-baseline justify-between mb-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900">{isEditing ? 'Ubah Kendaraan' : 'Input Kendaraan'}</h2>
          <p className="text-[13px] text-slate-500 mt-0.5">
            {isEditing ? `Memperbaiki data ${unitLabel(draft.vehicles, editingIndex)}` : 'Semua kolom wajib diisi'}
          </p>
        </div>
        <span className={`text-xs font-semibold tabular-nums ${isFormComplete ? 'text-emerald-600' : 'text-slate-400'}`}>
          {filledCount}/4
        </span>
      </div>

      {/* Connected dot stepper 0--0--0--0: Foto, No. Pol, Kategori, Jenis */}
      <div className="mb-5" aria-label="Progres input kendaraan">
        <div className="flex items-start">
          {stepValid.map((ok, i) => {
            const completed = i < sequentialDone
            const active = i === activeStep
            void ok
            return (
              <div key={stepLabels[i]} className={`flex items-start ${i < stepValid.length - 1 ? 'flex-1' : 'shrink-0'}`}>
                <div className="flex flex-col items-center w-12 shrink-0">
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-colors ${
                      completed
                        ? 'bg-[#2563EB] border-[#2563EB] text-white'
                        : active
                          ? 'bg-white border-[#2563EB] text-[#2563EB]'
                          : 'bg-slate-100 border-slate-200 text-slate-400'
                    }`}
                    aria-current={active ? 'step' : undefined}
                  >
                    {completed ? <span className="text-sm leading-none">✓</span> : <span>{i + 1}</span>}
                  </div>
                  <span className={`mt-1 text-[10px] font-medium ${completed || active ? 'text-[#2563EB]' : 'text-slate-400'}`}>
                    {stepLabels[i]}
                  </span>
                </div>
                {i < stepValid.length - 1 && (
                  <div
                    className={`flex-1 h-[2px] mt-[13px] mx-1 rounded transition-colors ${i < sequentialDone ? 'bg-[#2563EB]' : 'bg-slate-200'}`}
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>

      {draftLocked && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[11px] text-red-700">
          <Ban size={14} className="mt-0.5 shrink-0" />
          <span>              Draft terkunci ({draftTtlMinutes} menit). Kirim trip dari Ringkasan atau batalkan.
          </span>
        </div>
      )}

      {/* Satu kartu — urutan: Foto, No. Polisi, Kategori, Jenis Kendaraan. */}
      <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
        {/* Foto Kendaraan — paling atas. Kamera belakang only: CameraScreen
            memakai facingMode environment di web dan kamera sistem di native,
            tanpa tombol ganti ke depan. */}
        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between mb-2">
            <label className="text-[13px] font-medium text-slate-600">
              Foto Kendaraan <span className="text-red-500">*</span>
            </label>
            {photoTaken && (
              <button onClick={() => openCamera('photo')} disabled={draftLocked} className="text-[11px] text-blue-600 font-medium disabled:text-slate-300">
                Ulangi
              </button>
            )}
          </div>
          {photoTaken && draft.vPhotoUrl ? (
            <div
              role="button"
              tabIndex={0}
              aria-label="Lihat pratinjau foto kendaraan"
              onClick={() => setPhotoPreviewOpen(true)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setPhotoPreviewOpen(true) }}
              className="w-full flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 cursor-pointer"
            >
              <img src={draft.vPhotoUrl} alt="Foto kendaraan" className="w-11 h-11 rounded-lg object-cover" />
              <span className="text-sm text-slate-700">Foto tersimpan</span>
              <button
                type="button"
                aria-label="Foto ulang kendaraan"
                title="Foto ulang"
                onClick={(e) => { e.stopPropagation(); openCamera('photo') }}
                disabled={draftLocked}
                className="ml-auto flex w-9 h-9 items-center justify-center rounded-lg text-[#2563EB] hover:bg-blue-50 disabled:text-slate-300"
              >
                <RefreshCw size={16} />
              </button>
            </div>
          ) : (
            <button
              onClick={() => openCamera('photo')}
              disabled={draftLocked}
              className="w-full flex items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 transition-colors disabled:opacity-50 hover:border-slate-400"
            >
              <span className="w-11 h-11 rounded-lg bg-slate-100 flex items-center justify-center">
                <Camera size={18} className="text-slate-500" />
              </span>
              <span className="text-sm text-slate-600">Foto kendaraan dari depan</span>
            </button>
          )}
        </div>

        {/* No. Polisi — urutan kedua */}
        <div className="px-4 py-3.5">
          <label htmlFor="v-plate" className="text-[13px] font-medium text-slate-600 block mb-2">
            No. Polisi <span className="text-red-500">*</span>
          </label>
          <div className="flex gap-2">
            <input
              id="v-plate"
              value={plate}
              onChange={handlePlateChange}
              disabled={draftLocked}
              onBlur={() => {
                if (validatePlateInput() && plate.trim()) void runCheck(plate)
              }}
              placeholder="B 1234 XY"
              maxLength={11}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-mono font-bold tracking-wider text-slate-900 placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
            <button
              type="button"
              onClick={() => { setPlateSearch(''); setPlatePickerOpen(true) }}
              disabled={draftLocked || !categoryOk}
              aria-label="Cari nomor plat tersedia"
              title={categoryOk ? 'Cari nomor plat tersedia' : 'Pilih kategori dulu'}
              className="flex w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300"
            >
              <Search size={17} />
            </button>
          </div>
          {(plateError || internalPlateError) && (
            <p className="text-xs text-red-500 mt-1">{plateError || internalPlateError}</p>
          )}
        </div>

        {/* Kategori — urutan ketiga */}
        <div className="px-4 py-3.5">
          <label htmlFor="v-category" className="text-[13px] font-medium text-slate-600 block mb-2">
            Kategori <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <select
              id="v-category"
              value={categoryOk ? category : ''}
              onChange={e => {
                setPlateError('')
                setCheck(null)
                setField({ category: e.target.value })
              }}
              disabled={draftLocked}
              className={`w-full appearance-none bg-slate-50 border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-blue-500 ${
                categoryOk ? 'border-slate-200 text-slate-900' : 'border-slate-300 text-slate-400'
              }`}
            >
              <option value="">{CATEGORY_PLACEHOLDER}</option>
              {categories.map(cat => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs">▾</span>
          </div>
        </div>

        {/* Jenis Kendaraan — urutan keempat / paling bawah */}
        <div className="px-4 py-3.5">
          <label htmlFor="v-type" className="text-[13px] font-medium text-slate-600 block mb-2">
            Jenis Kendaraan <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <select
              id="v-type"
              value={typeOk ? vehicleType : ''}
              onChange={e => setField({ type: e.target.value })}
              disabled={draftLocked}
              className={`w-full appearance-none bg-slate-50 border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-blue-500 ${
                typeOk ? 'border-slate-200 text-slate-900' : 'border-slate-300 text-slate-400'
              }`}
            >
              <option value="">{TYPE_PLACEHOLDER}</option>
              {vehicleTypes.map(vt => (
                <option key={vt} value={vt}>{vt}</option>
              ))}
            </select>
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs">▾</span>
          </div>
          {vehicleTypes.length === 0 && (
            <p className="mt-1.5 text-[11px] text-amber-600">
              Jenis kendaraan belum ada. Sambungkan server.
            </p>
          )}

          {/* Grup kondisi kendaraan: hanya untuk Eksternal + truk/trip. */}
          {loadApplies && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500">Kondisi kendaraan</span>
              <div className="flex shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-0.5" role="group" aria-label="Kondisi kendaraan">
                {([['loaded', 'Muatan'], ['empty', 'Kosong']] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setField({ load: value })}
                    disabled={draftLocked}
                    aria-pressed={vehicleLoad === value}
                    className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors ${
                      vehicleLoad === value ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Tombol Simpan — terkunci sampai 4/4 mengikuti urutan Foto, No. Pol, Kategori, Jenis */}
      <button
        onClick={() => isFormComplete && setShowModal(true)}
        disabled={!isFormComplete || draftLocked}
        className={`w-full py-3.5 mt-4 rounded-xl font-semibold text-sm transition-colors disabled:cursor-not-allowed ${
          isFormComplete && !draftLocked
            ? 'text-white hover:brightness-95'
            : 'bg-slate-200 text-slate-400'
        }`}
        style={
          isFormComplete && !draftLocked
            ? { backgroundColor: '#2563EB', color: '#fff' }
            : undefined
        }
      >
        {draftLocked
          ? 'Draft Kedaluwarsa'
          : !photoTaken
            ? 'Ambil Foto Kendaraan'
            : !plateFormatOk
              ? 'Isi No. Polisi'
              : !internalPlateRegistered
                ? 'Verifikasi No. Polisi Internal'
                : !categoryOk
                  ? 'Pilih Kategori'
                  : !typeOk
                    ? 'Pilih Jenis Kendaraan'
                    : 'Simpan & Lanjutkan'}
      </button>
      {/* Popup preview foto kendaraan */}
      <MobileModal
        open={photoPreviewOpen}
        onClose={() => setPhotoPreviewOpen(false)}
        panelClassName="max-w-md rounded-2xl bg-white p-4 shadow-2xl"
        labelledBy="vehicle-photo-preview-title"
      >
        <h3 id="vehicle-photo-preview-title" className="text-[15px] font-bold text-slate-900 px-1">
          Foto Kendaraan
        </h3>
        {draft.vPhotoUrl && (
          <img
            src={draft.vPhotoUrl}
            alt="Pratinjau foto kendaraan"
            className="mt-3 w-full max-h-[60dvh] rounded-xl object-contain bg-slate-100"
          />
        )}
        <div className="mt-4 flex gap-3">
          <button
            type="button"
            onClick={() => { setPhotoPreviewOpen(false); openCamera('photo') }}
            disabled={draftLocked}
            className="flex-1 py-2.5 rounded-xl font-semibold text-sm text-white disabled:opacity-50"
            style={{ backgroundColor: '#2563EB' }}
          >
            Foto Ulang
          </button>
          <button
            type="button"
            onClick={() => setPhotoPreviewOpen(false)}
            className="flex-1 py-2.5 rounded-xl font-semibold text-sm text-slate-700 border border-slate-200 hover:bg-slate-50"
          >
            Tutup
          </button>
        </div>
      </MobileModal>
      {isEditing && (
        <button
          onClick={cancelEdit}
          className="w-full py-3 mt-2 rounded-xl font-semibold text-sm text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors"
        >
          Batal Ubah
        </button>
      )}

      {/* Kendaraan Tersimpan */}
      {draft.vehicles.length > 0 && (
        <div className="mt-5">
          <p className="text-xs font-semibold text-slate-500 mb-2">
            Kendaraan Tersimpan <span className="text-slate-400">({draft.vehicles.length})</span>
          </p>
          <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            {draft.vehicles.map((v, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-2.5">
                {v.photoUrl && <img src={v.photoUrl} alt={`Foto ${unitLabel(draft.vehicles, i)}`} loading="lazy" decoding="async" className="w-8 h-8 rounded-md object-cover" />}
                <span className="text-[9px] font-black uppercase bg-slate-800 text-white px-1.5 py-0.5 rounded shrink-0">
                  {unitLabel(draft.vehicles, i)}
                </span>
                <span className="font-mono font-bold text-[13px] text-slate-800">{v.plate}</span>
                <span className="text-xs text-slate-500">
                  {v.category}
                  {loadChoiceApplies(v.category, v.type) ? ` · ${v.load === 'empty' ? 'Kosong' : 'Muatan'}` : ''}
                </span>
                {/* Edit sebelum submit — perbaiki atau buang kendaraan ini */}
                <button
                  onClick={() => editDraftVehicle(i)}
                  disabled={draftLocked}
                  className="text-[10px] font-black text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg px-2 py-1.5 shrink-0 disabled:opacity-40 disabled:hover:bg-blue-50"
                  title={`Ubah data ${unitLabel(draft.vehicles, i)}`}
                >
                  Ubah
                </button>
                <button
                  onClick={() => removeDraftVehicle(i)}
                  disabled={draftLocked}
                  className="text-[10px] font-black text-red-600 bg-red-50 hover:bg-red-100 rounded-lg px-2 py-1.5 shrink-0 disabled:opacity-40 disabled:hover:bg-red-50"
                  title={`Hapus ${unitLabel(draft.vehicles, i)} dari trip ini`}
                >
                  Hapus
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Mode ubah: jalan keluar harus kembali ke Ringkasan (bukan ke pilih rute) */}
      {isEditing && (
        <button
          onClick={() => go('trip-summary')}
          className="w-full mt-2 py-3.5 rounded-2xl text-slate-500 font-semibold text-[13px] hover:bg-slate-100 transition-colors"
        >
          Batal & Kembali ke Ringkasan
        </button>
      )}

      {/* Pencarian nomor plat — tombol terpisah di samping input */}
      <MobileModal
        open={platePickerOpen}
        onClose={() => setPlatePickerOpen(false)}
        panelClassName="max-w-md rounded-2xl bg-white p-5 shadow-2xl"
        labelledBy="plate-picker-title"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="plate-picker-title" className="text-[15px] font-bold text-slate-900">Cari Nomor Polisi</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Kategori: {category || '-'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPlatePickerOpen(false)}
            aria-label="Tutup pencarian nomor plat"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X size={17} />
          </button>
        </div>

        <div className="relative mt-3">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={plateSearch}
            onChange={e => setPlateSearch(e.target.value)}
            placeholder="Cari nomor plat..."
            autoFocus
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="mt-3 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
          {filteredPlateOptions.length === 0 ? (
            <p className="px-3 py-6 text-center text-[12px] text-slate-500">
              {!categoryOk
                ? 'Pilih kategori kendaraan dulu.'
                : category === 'Internal' && internalPlates.length === 0
                  ? 'Belum ada plat internal tersinkron. Tekan Sinkronkan.'
                  : 'Tidak ada nomor plat yang cocok.'}
            </p>
          ) : (
            filteredPlateOptions.map(value => (
              <button
                key={value}
                type="button"
                onClick={() => choosePlate(value)}
                className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-slate-50"
              >
                <span className="font-mono text-[13px] font-bold tracking-wide text-slate-800">{value}</span>
              </button>
            ))
          )}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => void syncMasterPlates()}
            disabled={syncingMaster}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:text-slate-400"
          >
            <RefreshCw size={13} className={syncingMaster ? 'animate-spin' : ''} />
            {syncingMaster ? 'Menyinkronkan...' : 'Sinkronkan'}
          </button>
          <button
            type="button"
            onClick={() => setPlatePickerOpen(false)}
            className="rounded-lg bg-slate-900 px-4 py-2 text-[11px] font-semibold text-white hover:bg-slate-800"
          >
            Tutup
          </button>
        </div>
      </MobileModal>

      {/* Modal Konfirmasi */}
      <MobileModal
        open={showModal}
        closeOnBackdrop={false}
        panelClassName="max-w-md rounded-2xl bg-white p-6 shadow-2xl"
      >
            <h3 className="text-center font-semibold text-slate-900 mb-4">{isEditing ? 'Perubahan Tersimpan' : 'Kendaraan Tersimpan'}</h3>

            <div className="bg-slate-50 rounded-xl p-4 mb-5 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">No. Polisi</span>
                <span className="font-mono font-bold">{plate}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Jenis</span>
                <span>{vehicleType}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Kategori</span>
                <span>{category}</span>
              </div>
              {loadApplies && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Kondisi</span>
                  <span>{vehicleLoad === 'empty' ? 'Tanpa Muatan' : 'Ada Muatan'}</span>
                </div>
              )}
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => {
                  if (!pushVehicle()) return
                  setShowModal(false)
                  if (isEditing) go('trip-summary')
                  else go('trip-summary')
                }}
                className="flex-1 py-3 rounded-xl border-2 border-slate-200 font-medium text-sm text-slate-700"
              >
                {isEditing ? 'Kembali ke Ringkasan' : 'Lanjut Trip'}
              </button>
              <button
                onClick={() => {
                  if (!pushVehicle()) return
                  setShowModal(false)
                  if (isEditing) go('trip-summary')
                }}
                className="flex-1 py-3 rounded-xl bg-blue-500 text-white font-medium text-sm"
              >
                {isEditing ? 'Selesai Ubah' : 'Tambah Lagi'}
              </button>
            </div>
      </MobileModal>
    </div>
  )
}
