/**
 * Bar filter laporan yang dipakai bersama oleh:
 *
 *   - Laporan Trip      (`tabs/ReportsTab.tsx`)
 *   - Laporan Spreadsheet (`ReportSheet.tsx`)
 *   - Rekap Trip        (`RecapSheet.tsx`)
 *
 * Satu komponen untuk ketiganya supaya urutan field, label, sumber opsi, dan
 * tombol "Terapkan" persis sama di semua halaman. Sebelumnya tiap halaman punya
 * susunan filter sendiri (Spreadsheet: tanggal dulu + pencarian + status
 * muatan; Rekap: tanpa dermaga/jenis), sehingga laporan yang dibuka dari
 * Laporan Trip terasa seperti aplikasi berbeda.
 *
 * Urutan field mengikuti Laporan Trip: Dermaga → Rute → Jenis → Golongan →
 * Tanggal, lalu tombol Terapkan. Filter hanya dianggap berlaku setelah
 * Terapkan ditekan; komponen ini hanya mengubah draft (`onChange`).
 *
 * Warna memakai variabel tema admin dengan fallback slate, jadi tampilan tetap
 * benar di dashboard (bertema) maupun di halaman laporan penuh (tema terang).
 */
import { useState } from 'react'
import {
  dayKeyWib,
  OPERATIONAL_CATEGORIES,
  type ReportFilterOptions,
  type ReportFilters,
  type ReportRouteOption,
} from '../../../services/trips'
import { hasCompleteDateRange } from '../../../services/reportFilters'

interface ReportFilterBarProps {
  /** Draft filter yang sedang diedit (belum tentu sudah diterapkan). */
  value: ReportFilters
  /** Opsi dari `/reports/trips/filters` (sumber yang sama dengan Laporan Trip). */
  options: ReportFilterOptions
  /** Pengganti daftar jenis (mis. master `vehicle_types`) bila lebih lengkap. */
  jenisOptions?: string[]
  /** Ubah draft; dipanggil dengan potongan filter yang berubah. */
  onChange: (patch: Partial<ReportFilters>) => void
  /** Terapkan draft ke laporan. */
  onApply: () => void
  /** Kembalikan filter ke default dashboard (opsional). */
  onReset?: () => void
  /** Wajibkan kedua tanggal sebelum laporan diterapkan. */
  requireDateRange?: boolean
  /** Nonaktifkan tombol saat data sedang dimuat. */
  applying?: boolean
}

const LABEL = 'text-[11px] font-bold text-[var(--admin-text-muted)] block mb-1.5'
const FIELD =
  'border border-[var(--admin-border)] rounded-xl px-3 py-2 text-sm bg-[var(--admin-surface)] text-[var(--admin-text-soft)]'
const BTN_APPLY =
  'rounded-xl bg-[var(--admin-accent)] px-5 py-2.5 text-sm font-bold text-[var(--admin-accent-contrast)] hover:bg-[var(--admin-accent-hover)] disabled:opacity-50'

// Nama dermaga tidak ditampilkan lagi: filter Dermaga sudah memilih konteksnya.
const routeLabel = (r: ReportRouteOption) =>
  r.name || `${r.route_from} → ${r.route_to}`

export function ReportFilterBar({
  value,
  options,
  jenisOptions,
  onChange,
  onApply,
  onReset,
  requireDateRange = false,
  applying = false,
}: ReportFilterBarProps) {
  const [dateError, setDateError] = useState('')
  const dermagaOptions = options.dermagas ?? []
  const allRoutes = options.routes ?? []
  // Rute mengikuti dermaga yang sedang dipilih di draft filter.
  const routeOptions = value.dermagaId
    ? allRoutes.filter(r => r.dermaga_id === value.dermagaId)
    : allRoutes
  const golonganOptions = options.golongan.length > 0 ? options.golongan : OPERATIONAL_CATEGORIES
  const typeOptions = jenisOptions && jenisOptions.length > 0 ? jenisOptions : options.vehicleTypes

  /**
   * Tanggal mulai/akhir diisi sendiri-sendiri: kalau hanya salah satu diisi,
   * pasangannya dilengkapi otomatis supaya server tidak menerima rentang
   * setengah jadi (aturan yang sama dengan Laporan Trip).
   */
  const changeDate = (key: 'startDate' | 'endDate', v: string) => {
    const patch: Partial<ReportFilters> = {}
    if (key === 'startDate') {
      patch.startDate = v || undefined
      if (!v) patch.endDate = undefined
      else if (!value.endDate) patch.endDate = dayKeyWib(new Date().toISOString())
    } else {
      patch.endDate = v || undefined
      if (!v) patch.startDate = undefined
      else if (!value.startDate) patch.startDate = '1970-01-01'
    }
    onChange(patch)
  }

  return (
    <div className="bg-[var(--admin-surface)] rounded-2xl p-4 border border-[var(--admin-border)] shadow-sm flex flex-wrap items-end gap-2.5">
      <div className="min-w-0">
        <label className={LABEL}>Dermaga</label>
        <select
          aria-label="Filter dermaga"
          value={value.dermagaId || ''}
          onChange={e => {
            const dermagaId = e.target.value || undefined
            const patch: Partial<ReportFilters> = { dermagaId }
            if (dermagaId && value.routeId) {
              const selected = allRoutes.find(r => r.id === value.routeId)
              if (!selected || selected.dermaga_id !== dermagaId) patch.routeId = undefined
            }
            onChange(patch)
          }}
          className={`${FIELD} w-[140px] min-w-0`}
        >
          <option value="">Semua</option>
          {dermagaOptions.map(d => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </select>
      </div>

      <div className="min-w-0">
        <label className={LABEL}>Rute</label>
        <select
          aria-label="Filter rute"
          value={value.routeId || ''}
          onChange={e => onChange({ routeId: e.target.value || undefined })}
          className={`${FIELD} w-[150px] min-w-0`}
        >
          <option value="">Semua</option>
          {routeOptions.map(r => (
            <option key={r.id} value={r.id}>{routeLabel(r)}</option>
          ))}
        </select>
      </div>

      <div className="min-w-0">
        <label className={LABEL}>Jenis</label>
        <select
          aria-label="Filter jenis kendaraan"
          value={value.vehicleType || ''}
          onChange={e => onChange({ vehicleType: e.target.value || undefined })}
          className={`${FIELD} w-[125px] min-w-0`}
        >
          <option value="">Semua</option>
          {typeOptions.map(t => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </div>

      <div className="min-w-0">
        <label className={LABEL}>Golongan</label>
        <select
          aria-label="Filter golongan"
          value={value.golongan || ''}
          onChange={e => onChange({ golongan: e.target.value || undefined })}
          className={`${FIELD} w-[115px] min-w-0`}
        >
          <option value="">Semua</option>
          {golonganOptions.map(g => (
            <option key={g} value={g}>{g}</option>
          ))}
        </select>
      </div>

      <div className="min-w-0">
        <label className={LABEL}>Tanggal</label>
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            aria-label="Tanggal mulai"
            value={value.startDate || ''}
            onChange={e => changeDate('startDate', e.target.value)}
            className={`${FIELD} w-[140px] min-w-0 px-1.5 text-[12px]`}
          />
          <span className="text-[11px] text-[var(--admin-text-faint)]">s/d</span>
          <input
            type="date"
            aria-label="Tanggal akhir"
            value={value.endDate || ''}
            onChange={e => changeDate('endDate', e.target.value)}
            className={`${FIELD} w-[140px] min-w-0 px-1.5 text-[12px]`}
          />
        </div>
      </div>

      {onReset && (
        <button
          type="button"
          onClick={() => { setDateError(''); onReset?.() }}
          className="rounded-xl border border-[var(--admin-border)] px-4 py-2.5 text-sm font-bold text-[var(--admin-text-muted)] hover:bg-[var(--admin-surface-hover)]"
        >
          Reset
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          if (requireDateRange && !hasCompleteDateRange(value)) {
            setDateError('Isi tanggal mulai dan tanggal akhir terlebih dahulu.')
            return
          }
          setDateError('')
          onApply()
        }}
        disabled={applying}
        className={BTN_APPLY}
      >
        Terapkan
      </button>
      {dateError && (
        <p className="basis-full text-[11px] font-semibold text-[var(--admin-danger-text)]">
          {dateError}
        </p>
      )}
    </div>
  )
}
