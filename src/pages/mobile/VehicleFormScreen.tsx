import { useCallback, useEffect, useMemo, useState, useRef } from 'react'
import { ChevronLeft, Camera, Ban, Wand2, RefreshCw } from 'lucide-react'
import { golonganFor, unitLabel, useApp, vehicleTariff } from '../store'
import { checkPlate, type PlateCheck } from '../../services/plates'
import {
  findOfflinePlate,
  getOfflineMaster,
  normalizePlateKey,
  OFFLINE_MASTER_SCHEMA_VERSION,
  pullOfflineMaster,
  type OfflinePlate,
} from '../../services/offlineMaster'
import MobileModal from '../../components/MobileModal'
import { notifyToast } from '../../services/toast'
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

/**
 * Status master plat -> kategori form. Satu-satunya pemetaan yang dipakai
 * auto-pilih kategori (lihat applyAutoCategory di bawah).
 */
const PLATE_STATUS_CATEGORY: Record<string, string> = {
  internal: 'Internal',
  lokal: 'Lokal',
  eksternal: 'Eksternal',
}

/**
 * Nomor polisi default per kategori untuk tombol isi-cepat.
 *
 * Nilai ini adalah plat DEFAULT yang didaftarkan admin di dashboard (lihat
 * `DEFAULT_PLATE_KEYS` di server). Dipakai sebagai cadangan bila paket master
 * belum tersinkron; bila tersedia, plat default diambil dari master.
 */
const DEFAULT_PLATE_BY_CATEGORY: Record<string, string> = {
  Internal: 'KB 9997 INT',
  Lokal: 'KB 9998 LKL',
  Eksternal: 'KB 9999 EXT',
}

/**
 * Nilai kolom Application yang layak dijadikan jenis kendaraan.
 *
 * "DEFAULT" hanya penanda baris plat default di dashboard, bukan jenis
 * kendaraan — jangan pernah mengisinya ke dropdown.
 */
function meaningfulApplication(raw: string | null | undefined): string {
  const value = String(raw ?? '').trim()
  if (!value || value.toUpperCase() === 'DEFAULT') return ''
  return value
}






export default function VehicleFormScreen({ go, onBack }: VehicleFormScreenProps) {
  const {
    draft,
    patchDraft,
    addVehicle,
    patchDraftVehicle,
    resetDraft,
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
  const [photoPreviewOpen, setPhotoPreviewOpen] = useState(false)
  const [offlinePlates, setOfflinePlates] = useState<OfflinePlate[]>([])
  const [masterState, setMasterState] = useState<'loading' | 'ready' | 'empty'>('loading')
  /**
   * Hasil pengenalan nomor polisi dari master (dashboard admin / cache offline).
   *
   * Selama terisi, kategori (dan jenis kendaraan bila diisi dari kolom
   * Application) DIKUNCI: nilainya mengikuti master, bukan pilihan petugas.
   * Dikosongkan lagi begitu nomor polisi diubah/dihapus.
   */
  const [plateResolved, setPlateResolved] = useState<{ category: string; application: string | null } | null>(null)
  /** Jenis kendaraan yang terakhir diisi otomatis (untuk dibersihkan saat plat berubah). */
  const autoTypeRef = useRef<string | null>(null)
  /** false setelah layar ditinggalkan: jawaban async tidak boleh menulis draft. */
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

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
    // Paket master yang sudah ada langsung dipakai. Bila versi skemanya lama
    // (sebelum plat membawa `application`), tarik ulang di latar belakang —
    // cache lama tetap dipakai sampai paket baru tiba.
    const cached = getOfflineMaster()
    if (cached) loadMasterPlates()
    const stale = !cached || (cached.version ?? 1) < OFFLINE_MASTER_SCHEMA_VERSION
    if (!stale) return () => { alive = false }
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
  const internalPlates = useMemo(() => internalPlatesFrom(offlinePlates), [offlinePlates])

  // Plat default per kategori: utamakan yang terdaftar admin (application
  // "DEFAULT"), cadangan konstanta bila paket master belum tersinkron.
  const defaultPlateFor = (cat: string): string => {
    const status = cat === 'Internal' ? 'internal' : cat === 'Lokal' ? 'lokal' : cat === 'Eksternal' ? 'eksternal' : ''
    if (!status) return ''
    const registered = offlinePlates.find(
      row => row.status === status
        && (row.isDefault === true
          || String(row.application ?? '').trim().toUpperCase() === 'DEFAULT'),
    )
    return registered?.plate || DEFAULT_PLATE_BY_CATEGORY[cat] || ''
  }

  const isInternalCategory = category === 'Internal'
  /**
   * Server sudah memastikan plat ini internal.
   *
   * Paket master offline hanya memuat plat sesuai unit petugas, jadi plat
   * internal yang sah bisa saja tidak ada di cache. Jawaban server untuk
   * nomor yang sama tetap boleh dipakai sebagai bukti.
   */
  const serverConfirmsInternal = (plateValue: string): boolean =>
    check?.found === true
    && (check.registeredStatus ?? check.status) === 'internal'
    && normalizePlateKey(check.plate) === normalizePlateKey(plateValue)

  const plateFormatOk = PLATE_REGEX_STRICT.test(plate.trim())
  const internalPlateRegistered = !isInternalCategory
    || isRegisteredInternalPlate(plate, offlinePlates)
    || serverConfirmsInternal(plate)
  const internalPlateError = isInternalCategory && plateFormatOk && !internalPlateRegistered
    ? masterState === 'loading'
      ? 'Sedang memuat data plat internal...'
      : masterState === 'empty'
        ? 'Data plat internal belum tersedia. Sambungkan server lalu sinkronkan.'
        : internalPlates.length === 0
          ? 'Belum ada nomor plat internal terdaftar di dashboard.'
          : 'Nomor plat ini bukan kendaraan internal. Plat internal wajib didaftarkan admin di dashboard.'
    : ''
  const plateOk = plateFormatOk && internalPlateRegistered

  // Nomor polisi dikenali master -> kategori mengikuti dashboard dan tidak
  // bisa diubah. Jenis kendaraan ikut terkunci bila diisi dari Application.
  const categoryLocked = plateResolved != null
  const typeLocked = plateResolved?.application != null
  const vehicleTypeOptions = useMemo(() => {
    const autoType = plateResolved?.application
    if (!autoType) return vehicleTypes
    if (vehicleTypes.some(vt => vt.toLowerCase() === autoType.toLowerCase())) return vehicleTypes
    return [autoType, ...vehicleTypes]
  }, [vehicleTypes, plateResolved])
  const defaultPlate = defaultPlateFor(category)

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

  // `setField` menutup `draft.vehicleForm`, jadi identitasnya berubah setiap
  // render. Lanjutan async `runCheck` (jawaban server) bisa tiba setelah form
  // berubah — baca form terbaru lewat ref supaya auto-kategori tidak
  // menimpa ketikan/format plat yang lebih baru. Ref diisi saat render (bukan
  // effect) agar jawaban async selalu melihat nilai paling baru.
  const vehicleFormRef = useRef(draft.vehicleForm)
  vehicleFormRef.current = draft.vehicleForm

  /**
   * Terapkan hasil pengenalan nomor polisi dari master.
   *
   * Plat dikenali (internal/lokal/eksternal) -> kategori diisi otomatis dan
   * DIKUNCI. Untuk plat internal, kolom Application ikut mengisi jenis
   * kendaraan (mis. "LIGHT VEHICLE INVENTARIS STAFF") dan ikut dikunci.
   * Plat tak dikenal tidak menyentuh apa pun — tetap pilihan manual petugas.
   */
  const applyPlateMaster = (
    plateValue: string,
    status: string | null | undefined,
    application: string | null | undefined,
    opts?: { guardPlate?: boolean },
  ) => {
    const autoCategory = (status && PLATE_STATUS_CATEGORY[status]) || ''
    if (!autoCategory) return
    // Jawaban async bisa tiba setelah petugas mengganti nomor polisi. Untuk
    // jalur offline yang sinkron, `plateValue` memang plat yang baru diisi.
    if (opts?.guardPlate !== false
      && normalizePlateKey(vehicleFormRef.current.plate) !== normalizePlateKey(plateValue)) return
    if (!mountedRef.current) return
    const autoType = status === 'internal' ? meaningfulApplication(application) : ''
    autoTypeRef.current = autoType || null
    setPlateResolved({ category: autoCategory, application: autoType || null })
    const next = { ...vehicleFormRef.current, category: autoCategory }
    // Jalur sinkron (offline/isi-cepat) bisa berjalan sebelum render: ref
    // masih berisi nomor plat lama, jadi nomor yang baru ikut ditulis ulang.
    if (opts?.guardPlate === false) {
      next.plate = formatPlateNumber(sanitizePlateInput(plateValue)) || vehicleFormRef.current.plate
    }
    if (autoType) next.type = autoType
    if (!loadChoiceApplies(next.category, next.type)) next.load = 'loaded'
    patchDraft({ vehicleForm: next })
  }

  const runCheck = async (p: string) => {
    if (!p.trim()) return
    setPlateError('')
    // Jalur cepat offline: master di perangkat langsung menentukan kategori
    // tanpa menunggu server (penting saat sinyal hilang di lapangan).
    const offlineHit = findOfflinePlate(p)
    if (offlineHit?.status) {
      applyPlateMaster(p, offlineHit.status, offlineHit.application, { guardPlate: false })
    }
    const res = await checkPlate(p, null)
    // Layar sudah ditinggalkan / plat sudah diganti: jangan tulis apa pun.
    if (!mountedRef.current) return
    if (normalizePlateKey(vehicleFormRef.current.plate) !== normalizePlateKey(p)) return

    setCheck(res || null)
    // Status MENTAH (registeredStatus) menentukan kunci kategori. Plat
    // 'tambahan' tetap boleh digolongkan petugas walau status turunannya
    // lokal/eksternal untuk keperluan tarif.
    const rawStatus = res?.registeredStatus ?? res?.status
    // Plat DIKENALI master (server maupun cache offline, found=true) ->
    // kategori mengikuti status master, petugas tidak perlu memilih manual.
    // Plat TAK DIKENAL (found=false / null) -> kategori tetap pilihan manual
    // petugas, dan penyimpanan memakai status 'tambahan' (lihat pushVehicle).
    if (res?.found && rawStatus) applyPlateMaster(p, rawStatus, res.application)

    // Kategori Internal hanya sah untuk plat internal. Cek ke server dulu
    // karena paket offline bisa terfilter per unit petugas.
    if (
      isInternalCategory
      && !isRegisteredInternalPlate(p, offlinePlates)
      && res != null
      && !(res.found && rawStatus === 'internal')
    ) {
      setPlateError('Nomor plat ini bukan kendaraan internal. Plat internal wajib didaftarkan admin di dashboard.')
      setCheck(null)
    }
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
    const sanitized = sanitizePlateInput(rawValue)
    const formatted = formatPlateNumber(sanitized)
    const plateChanged = formatted !== lastValueRef.current

    lastValueRef.current = formatted
    setPlateError('')

    // Perubahan yang tidak mengubah nilai efektif (mis. ketikan tersanitasi
    // habis) tidak me-reset apa pun supaya pilihan manual tidak hilang.
    if (!plateChanged) {
      setField({ plate: formatted })
      return
    }

    // Nomor polisi berubah -> buka kunci hasil master dan bersihkan isian
    // otomatis. Jenis kendaraan hasil Application ikut dikosongkan supaya
    // tidak menempel ke nomor polisi yang berbeda.
    const autoType = autoTypeRef.current
    autoTypeRef.current = null
    setPlateResolved(null)
    setCheck(null)

    // Nomor polisi dihapus -> halaman input kembali ke kondisi awal.
    if (!formatted.trim()) {
      setField({ plate: '', category: '', type: '', load: 'loaded' })
      return
    }

    const typePatch = autoType && vehicleFormRef.current.type === autoType ? { type: '' } : {}
    setField({ plate: formatted, category: '', ...typePatch })
  }

  const validatePlateInput = (): boolean => {
    const result = validatePlate(plate)
    if (!result.valid) {
      setPlateError(result.error || 'Format no. polisi tidak valid')
      return false
    }
    // Plat internal sah bila terdaftar di master offline ATAU sudah
    // dikonfirmasi server (paket offline bisa terfilter per unit petugas).
    if (isInternalCategory && !isRegisteredInternalPlate(plate, offlinePlates) && !serverConfirmsInternal(plate)) {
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
      setPlateError('Nomor plat ini bukan kendaraan internal. Plat internal wajib didaftarkan admin di dashboard.')
      return false
    }
    setPlateError('')
    return true
  }

  /**
   * Tombol isi-cepat di samping input: isi nomor polisi default sesuai
   * kategori yang dipilih, lalu jalankan pengenalan master seperti biasa.
   * Tidak lagi membuka daftar nomor polisi.
   */
  const fillDefaultPlate = () => {
    if (!defaultPlate) return
    const formatted = formatPlateNumber(sanitizePlateInput(defaultPlate))
    lastValueRef.current = formatted
    autoTypeRef.current = null
    setPlateResolved(null)
    setCheck(null)
    setField({ plate: formatted })
    setPlateError('')
    void runCheck(formatted)
  }

  useEffect(() => {
    if (draft.ocrResult) {
      const sanitized = sanitizePlateInput(draft.ocrResult)
      const formattedPlate = formatPlateNumber(sanitized)
      if (formattedPlate.length >= 3) {
        autoTypeRef.current = null
        setPlateResolved(null)
        setCheck(null)
        setFieldRef.current({ plate: formattedPlate })
        lastValueRef.current = formattedPlate
        void runCheck(formattedPlate)
      }
      patchDraft({ ocrResult: undefined })
    }
  }, [draft.ocrResult, patchDraft])

  const openCamera = (mode: 'photo' | 'ocr') => {
    leavingOkRef.current = true
    patchDraft({ cameraFrom: 'vehicle-form', cameraMode: mode })
    go('camera')
  }

  // Form dibuka dengan nomor polisi yang sudah terisi (mode ubah) -> kenali
  // dari master sejak awal agar kategori/jenis langsung terkunci.
  useEffect(() => {
    if (draft.vehicleForm.plate.trim()) void runCheck(draft.vehicleForm.plate)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keluar layar TANPA lewat tombol kembali (mis. pindah tab bawah,
  // yang meng-unmount form): bila belum ada 1 pun kendaraan tersimpan
  // dan bukan mode edit, draft belum dihitung — hapus seluruh isian.
  // Pengecualian: navigasi yang dipicu dari dalam form (kamera, submit,
  // pintasan) menandai leavingOkRef supaya cleanup tidak menghapus data
  // yang baru saja disimpan (ref draft bisa basi saat unmount sinkron).
  const draftRef = useRef(draft)
  draftRef.current = draft
  const leavingOkRef = useRef(false)
  useEffect(() => () => {
    const d = draftRef.current
    if (!leavingOkRef.current && d.editVehicleIndex == null && d.vehicles.length === 0) {
      resetDraft()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pushVehicle = () => {
    if (!validatePlateInput()) {
      return false
    }
    if (!isFormComplete) return false
    // Kontrak dengan dashboard admin:
    // - plat TERDAFTAR  -> plateStatus = status normal (internal/lokal/eksternal)
    // - plat TAK TERDAFTAR (kasus eksternal/lokal baru) -> plateStatus = 'tambahan'
    //   agar masuk kartu "Tambahan" di dashboard. Kategori form tetap apa yang
    //   terlihat (hasil auto-pilih atau pilihan manual) supaya validasi server
    //   (Internal/Eksternal/Lokal) tetap lolos; yang menandai "baru" hanyalah
    //   plateStatus/status di payload.
    // `check` diutamakan (jawaban server terbaru); cache offline sebagai
    // cadangan saat server tidak terjangkau. Jawaban untuk nomor lain tidak
    // boleh dipakai (mis. plat diganti lalu Simpan ditekan cepat).
    const offlineHit = findOfflinePlate(plate)
    const matchedCheck = check && normalizePlateKey(check.plate) === normalizePlateKey(plate) ? check : null
    const isNew = matchedCheck ? (matchedCheck.isNew ?? !matchedCheck.found) : !offlineHit
    const resolvedStatus =
      (matchedCheck?.found
        ? (matchedCheck.registeredStatus ?? matchedCheck.status)
        : null) ?? offlineHit?.status ?? null
    const resolvedApplication = matchedCheck?.application ?? offlineHit?.application ?? null
    const plateStatus = !isNew && resolvedStatus ? resolvedStatus : 'tambahan'
    // Master menang atas pilihan manual: plat yang dikenali tetap disimpan
    // dengan kategori (dan jenis internal dari Application) menurut dashboard,
    // walau petugas menekan Simpan sebelum hasil auto-check tampil di layar.
    const masterCategory = resolvedStatus ? PLATE_STATUS_CATEGORY[resolvedStatus] ?? '' : ''
    const effectiveCategory = masterCategory || category
    const effectiveType = resolvedStatus === 'internal'
      ? (meaningfulApplication(resolvedApplication) || vehicleType)
      : vehicleType
    const effectiveLoadApplies = loadChoiceApplies(effectiveCategory, effectiveType)
    const effectiveLoad = effectiveLoadApplies ? vehicleLoad : 'loaded'
    // Kategori = pilihan petugas (Internal / Eksternal / Lokal).
    // Golongan = gol master tarif (I..V) — BEDA hal, jangan dicampur.
    // Kendaraan Internal tidak ditagih (kebijakan: tarif Internal = Rp 0),
    // jadi nominal yang ditampilkan ikut 0 supaya sama dengan server.
    const entry = {
      plate: plate.trim().toUpperCase(),
      type: effectiveType,
      category: effectiveCategory,
      golongan: golonganFor(effectiveType),
      // Pilihan muatan hanya dipakai bila tombolnya memang tampil; di luar
      // itu kondisi kendaraan dicatat sebagai bawaan (muatan).
      load: effectiveLoad as 'loaded' | 'empty',
      tariff: vehicleTariff(effectiveType, effectiveCategory, effectiveLoad),
      photoUrl: draft.vPhotoUrl,
      photoCapturedAt: draft.vPhotoCapturedAt,
      photoLatitude: draft.vPhotoLatitude,
      photoLongitude: draft.vPhotoLongitude,
      plateStatus,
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
    autoTypeRef.current = null
    setPlateResolved(null)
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
    autoTypeRef.current = null
    setPlateResolved(null)
    setCheck(null)
    lastValueRef.current = ''
  }

  return (
    <div className="flex flex-col justify-start px-4 pt-3 pb-6">
      <button
        onClick={() => {
          // Keluar dari form tanpa 1 pun kendaraan lengkap = belum dihitung
          // sebagai draft: hapus seluruh isian sebagian (rute, muatan, form)
          // supaya tidak tersimpan sebagai draft menggantung.
          if (!isEditing && draft.vehicles.length === 0) resetDraft()
          if (onBack) onBack()
          else go(isEditing ? 'trip-summary' : 'route-select')
        }}
        className="inline-flex items-center gap-1 self-start text-slate-500 text-[14px] font-medium mb-4 active:opacity-65"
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
                    className={`relative w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      completed
                        ? 'bg-[#2563EA] border-[#2563EA] text-white'
                        : active
                          ? 'bg-white border-[#2563EA] text-[#2563EA]'
                          : 'bg-slate-100 border-slate-200 text-slate-400'
                    }`}
                    aria-current={active ? 'step' : undefined}
                  >
                    {active && (
                      <span aria-hidden="true" className="step-halo absolute inset-0 rounded-full bg-[#2563EA]" />
                    )}
                    {completed
                      ? <span key={`check-${i}`} className="step-pop text-sm leading-none">✓</span>
                      : <span>{i + 1}</span>}
                  </div>
                  <span className={`mt-1 text-[10px] font-medium transition-colors duration-300 ${completed || active ? 'text-[#2563EA]' : 'text-slate-400'}`}>
                    {stepLabels[i]}
                  </span>
                </div>
                {i < stepValid.length - 1 && (
                  <div className="flex-1 h-[2px] mt-[13px] mx-1 rounded bg-slate-200 overflow-hidden">
                    <div
                      className={`h-full rounded bg-[#2563EA] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${i < sequentialDone ? 'w-full' : 'w-0'}`}
                    />
                  </div>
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
      <div className="tcard rounded-2xl divide-y divide-slate-100 overflow-hidden">
        {/* Foto Kendaraan — paling atas. Kamera belakang only: CameraScreen
            memakai facingMode environment di web dan kamera sistem di native,
            tanpa tombol ganti ke depan. */}
        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between mb-2">
            <label className="text-[13px] font-medium text-slate-600">
              Foto Kendaraan <span className="text-red-500">*</span>
            </label>
            {photoTaken && (
              <button onClick={() => openCamera('photo')} disabled={draftLocked} className="tbtn-amber rounded-xl px-3 py-1.5 text-[11px] font-semibold disabled:opacity-40">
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
                className="ml-auto flex w-9 h-9 items-center justify-center rounded-xl text-[#2563EA] hover:bg-blue-50 disabled:text-slate-300"
              >
                <RefreshCw size={16} />
              </button>
            </div>
          ) : (
            <button
              onClick={() => openCamera('photo')}
              disabled={draftLocked}
              className="tdropzone w-full flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors disabled:opacity-50"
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
              className="min-w-0 flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-mono font-bold tracking-wider text-slate-900 placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
            <button
              type="button"
              onClick={fillDefaultPlate}
              disabled={draftLocked || !categoryOk || !defaultPlate || categoryLocked}
              aria-label="Isi nomor polisi default sesuai kategori"
              title={
                !categoryOk
                  ? 'Pilih kategori dulu'
                  : `Isi otomatis ${defaultPlate}`
              }
              className="flex w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-[#2563EA] hover:bg-blue-50 disabled:cursor-not-allowed disabled:text-slate-300"
            >
              <Wand2 size={17} />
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
              disabled={draftLocked || categoryLocked}
              className={`w-full appearance-none bg-slate-50 border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-blue-500 disabled:text-slate-500 ${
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
          {categoryLocked && (
            <p className="mt-1.5 text-[11px] text-slate-500">
              Kategori terkunci mengikuti data nomor polisi di dashboard admin.
            </p>
          )}
          {isInternalCategory && plateFormatOk && !internalPlateRegistered && (
            <p className="mt-1.5 text-[11px] text-slate-500">
              Plat internal hanya bisa dipakai bila sudah didaftarkan admin.
            </p>
          )}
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
              disabled={draftLocked || typeLocked}
              className={`w-full appearance-none bg-slate-50 border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-blue-500 disabled:text-slate-500 ${
                typeOk ? 'border-slate-200 text-slate-900' : 'border-slate-300 text-slate-400'
              }`}
            >
              <option value="">{TYPE_PLACEHOLDER}</option>
              {vehicleTypeOptions.map(vt => (
                <option key={vt} value={vt}>{vt}</option>
              ))}
            </select>
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs">▾</span>
          </div>
          {typeLocked && (
            <p className="mt-1.5 text-[11px] text-slate-500">
              Jenis kendaraan terkunci mengikuti kolom Application nomor polisi.
            </p>
          )}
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
                      vehicleLoad === value ? 'tbtn-primary' : 'text-slate-500 hover:text-slate-700'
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

      {/* Tombol Simpan — mode edit langsung simpan ke Ringkasan tanpa popup,
          mode tambah membuka popup konfirmasi. Terkunci sampai 4/4. */}
      <button
        onClick={() => {
          if (!isFormComplete || draftLocked) return
          // Ubah Kendaraan: simpan langsung, tanpa popup konfirmasi.
          if (isEditing) {
            if (!pushVehicle()) return
            notifyToast('Perubahan kendaraan berhasil disimpan')
            leavingOkRef.current = true
            go('trip-summary')
            return
          }
          setShowModal(true)
        }}
        disabled={!isFormComplete || draftLocked}
        className={`tbtn-primary w-full py-3.5 mt-4 rounded-xl font-semibold text-sm transition-colors disabled:cursor-not-allowed ${isFormComplete && !draftLocked ? '' : 'tbtn-disabled'}`}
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
      {/* Jalan pintas ke Ringkasan — hanya saat mode "Tambah Lagi"
          (sudah ada ≥1 kendaraan tersimpan, bukan mode edit). */}
      {!isEditing && draft.vehicles.length > 0 && (
        <button
          type="button"
          onClick={() => { leavingOkRef.current = true; go('trip-summary') }}
          disabled={draftLocked}
          className="tbtn-secondary w-full py-3 mt-2 rounded-xl font-semibold text-sm transition-colors disabled:opacity-50"
        >
          Pergi ke Halaman Ringkasan
        </button>
      )}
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
            className="tbtn-amber flex-1 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50"
          >
            Foto Ulang
          </button>
          <button
            type="button"
            onClick={() => setPhotoPreviewOpen(false)}
            className="tbtn-secondary flex-1 py-2.5 rounded-xl font-semibold text-sm"
          >
            Tutup
          </button>
        </div>
      </MobileModal>
      {isEditing && (
        <button
          onClick={() => { cancelEdit(); leavingOkRef.current = true; go('trip-summary') }}
          className="tbtn-secondary w-full py-3 mt-2 rounded-xl font-semibold text-sm transition-colors disabled:opacity-50"
        >
          Batal & Kembali ke Ringkasan
        </button>
      )}

      {/* Daftar "Kendaraan Tersimpan" sengaja tidak dirender di form
          (mode tambah maupun edit) — pengecekan daftar cukup di halaman
          Ringkasan agar tampilan bersih dan tidak membingungkan. */}

      {/* Mode ubah: tidak ada tombol duplikat di bawah — satu-satunya jalan
          keluar ada tepat di bawah tombol submit ("Batal & Kembali ke Ringkasan"). */}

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
                  notifyToast('Kendaraan berhasil ditambahkan')
                  leavingOkRef.current = true
                  if (isEditing) go('trip-summary')
                  else go('trip-summary')
                }}
                className="tbtn-secondary flex-1 py-3 rounded-xl font-medium text-sm"
              >
                {isEditing ? 'Kembali ke Ringkasan' : 'Lanjut Trip'}
              </button>
              <button
                onClick={() => {
                  if (!pushVehicle()) return
                  setShowModal(false)
                  notifyToast('Kendaraan berhasil ditambahkan')
                  leavingOkRef.current = true
                  if (isEditing) go('trip-summary')
                }}
                className="tbtn-primary flex-1 py-3 rounded-xl font-medium text-sm"
              >
                {isEditing ? 'Selesai Ubah' : 'Tambah Lagi'}
              </button>
            </div>
      </MobileModal>
    </div>
  )
}
