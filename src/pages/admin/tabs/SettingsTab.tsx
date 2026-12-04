import { ServerStatsPanel } from '../components/ServerStatsPanel'

export function SettingsTab() {
  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-black text-[var(--admin-text)] text-lg">Pengaturan</h3>
        <p className="text-[var(--admin-text-muted)] text-[12px]">Server, endpoint, dan tampilan dashboard admin.</p>
      </div>
      <ServerStatsPanel />
    </div>
  )
}
