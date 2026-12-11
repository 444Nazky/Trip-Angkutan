import EndpointPicker from '../../../components/EndpointPicker'
import { AppSettingsPanel } from '../components/AppSettingsPanel'
import { DermagaUnitsPanel } from '../components/DermagaUnitsPanel'
import { RegionUnitsPanel } from '../components/RegionUnitsPanel'

interface EndpointTabProps {
  showToast: (msg: string, type?: 'success' | 'error') => void
}

export function EndpointTab({ showToast }: EndpointTabProps) {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-black text-[var(--admin-text)]">Pengaturan</h3>
        <p className="mt-0.5 text-[12px] text-[var(--admin-text-muted)]">
          Atur batas umur draft trip dan endpoint server yang dipakai dashboard.
        </p>
      </div>
      <AppSettingsPanel showToast={showToast} />
      <DermagaUnitsPanel showToast={showToast} />
      <RegionUnitsPanel showToast={showToast} />
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
        <EndpointPicker onApplied={() => showToast('Endpoint diterapkan')} />
      </div>
    </div>
  )
}
