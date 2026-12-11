import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, BarChart3, Cpu, Database, Download, FileArchive, FolderOpen, Globe, HardDrive, MemoryStick, RefreshCw, Server, ShieldCheck, Wifi } from 'lucide-react'
import {
  fetchBackups,
  fetchServerStats,
  formatBytes,
  formatMs,
  formatUptime,
  intranetStatsBaseUrl,
  type BackupsResult,
  type ComponentStatus,
  type MetricsBucket,
  type PathStat,
  type ServerStats,
  type SystemMetrics,
} from '../../../services/serverStats'
import { safeRatio } from '../../../utils/progress'


const POLL_INTERVAL_MS = 5000

const STATUS_COLOR: Record<ComponentStatus, string> = {
  ok: '#10B981',
  degraded: '#F59E0B',
  down: '#EF4444',
  unknown: '#94A3B8',
}

const STATUS_LABEL: Record<ComponentStatus, string> = {
  ok: 'Healthy',
  degraded: 'Degraded',
  down: 'Down',
  unknown: 'Unknown',
}

function statusIcon(status: ComponentStatus) {
  if (status === 'ok') return <ShieldCheck size={13} />
  if (status === 'degraded') return <Activity size={13} />
  if (status === 'down') return <Wifi size={13} />
  return <Activity size={13} />
}

/** Bar horizontal dengan rasio terisi (0..1). Guard NaN via safeRatio. */
function Meter({ ratio, color }: { ratio: number; color: string }) {
  const pct = safeRatio(ratio, 1) * 100
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-700/60">
      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, backgroundColor: color }} />
    </div>
  )
}

/** Grafik batang CSS: tinggi tetap, tidak ada SVG yang bisa keluar batas. */
function TrafficBars({ buckets }: { buckets: MetricsBucket[] }) {
  const data = useMemo(() => buckets.slice(-60), [buckets])
  const max = Math.max(1, ...data.map(b => (Number.isFinite(b.total) ? b.total : 0)))
  const peak = data.reduce((acc, b) => (b.total > acc.total ? b : acc), { minute: 0, total: 0, ok: 0, err: 0 })
  const total = data.reduce((sum, b) => sum + b.total, 0)
  const label = (minute: number) => minute
    ? new Date(minute).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
    : '-'

  return (
    <div className="flex min-h-40 flex-1 flex-col rounded-xl border border-slate-700/60 bg-slate-900/40 p-3">
      <div
        className="flex h-[180px] items-end gap-[2px] overflow-hidden rounded-lg bg-slate-900/30 px-1 pt-2"
        role="img"
        aria-label="Requests per minute bar chart"
      >
        {data.length === 0 ? (
          <div className="flex h-full w-full items-center justify-center text-[11px] text-slate-500">
            No request data yet.
          </div>
        ) : data.map(b => {
          const height = b.total ? Math.max(2, safeRatio(b.total, max) * 100) : 0
          const errorHeight = b.total ? safeRatio(b.err, b.total) * 100 : 0
          return (
            <div
              key={b.minute}
              className="flex h-full min-w-0 flex-1 items-end rounded-[2px] bg-slate-800/40"
              title={`${label(b.minute)} · ${b.total} requests · ${b.err} errors`}
            >
              <div
                className="relative w-full rounded-t-[2px] bg-gradient-to-t from-blue-600 to-cyan-300"
                style={{ height: `${height}%` }}
              >
                {b.err > 0 && (
                  <div
                    className="absolute inset-x-0 top-0 rounded-t-[2px] bg-red-500/80"
                    style={{ height: `${errorHeight}%` }}
                  />
                )}
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex items-center justify-between text-[10px] text-slate-500">
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-full bg-[#22D3EE]" /> requests</span>
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-full bg-[#EF4444]" /> errors</span>
        </span>
        <span className="font-mono">
          {data.length > 0 ? `${label(data[0].minute)} – ${label(data[data.length - 1].minute)}` : ''}
        </span>
        <span className="font-mono">peak {peak.total}/min · total {total} req</span>
      </div>
    </div>
  )
}

/** Tabel angka pendamping grafik: 10 menit terakhir, terbaru di atas. */
function TrafficTable({ buckets }: { buckets: MetricsBucket[] }) {
  const rows = useMemo(() => buckets.slice(-10).reverse(), [buckets])
  if (rows.length === 0) return null

  return (
    <div className="mt-3 overflow-x-auto rounded-xl border border-slate-700/60">
      <table className="w-full text-left text-[11px]">
        <thead className="bg-slate-800/60 text-[10px] uppercase tracking-wide text-slate-400">
          <tr>
            <th className="px-3 py-2 font-semibold">Time</th>
            <th className="px-3 py-2 font-semibold">Requests</th>
            <th className="px-3 py-2 font-semibold">Success</th>
            <th className="px-3 py-2 font-semibold">Errors</th>
            <th className="px-3 py-2 font-semibold">Success Rate</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800">
          {rows.map(b => {
            // Tanpa request sama sekali tidak ada tingkat keberhasilan yang
            // bisa dihitung: tampilkan "-", bukan "100%".
            const rate = b.total ? Math.round((b.ok / b.total) * 100) : null
            return (
              <tr key={b.minute} className="text-slate-300">
                <td className="px-3 py-1.5 font-mono text-[10px]">
                  {new Date(b.minute).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                </td>
                <td className="px-3 py-1.5 font-mono">{b.total}</td>
                <td className="px-3 py-1.5 font-mono" style={{ color: '#10B981' }}>{b.ok}</td>
                <td className="px-3 py-1.5 font-mono" style={{ color: b.err ? '#EF4444' : '#64748B' }}>{b.err}</td>
                <td
                  className="px-3 py-1.5 font-mono"
                  style={{ color: rate === null ? '#64748B' : rate >= 95 ? '#10B981' : rate >= 80 ? '#F59E0B' : '#EF4444' }}
                >{rate === null ? '-' : `${rate}%`}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Panel kondisi hardware mesin server: processor, RAM, storage, load
 * average, dan uptime mesin. Data berasal dari `/proc` + `df` di server.
 */
function SystemPanel({ system }: { system: SystemMetrics }) {
  const cpu = system.cpu
  const mem = system.memory
  const cpuPct = cpu.usagePercent ?? cpu.averageSinceBootPercent
  const cpuColor = cpuPct >= 85 ? '#EF4444' : cpuPct >= 60 ? '#F59E0B' : '#22D3EE'
  const memColor = mem.usedPercent >= 85 ? '#EF4444' : mem.usedPercent >= 60 ? '#F59E0B' : '#3B82F6'

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-700/60 bg-slate-800/40 px-3 py-2 font-mono text-[10px] text-slate-400">
        <span className="flex items-center gap-1.5 text-slate-200">
          <Server size={12} /> {system.hostname}
        </span>
        <span>{system.os}</span>
        <span>host uptime {formatUptime(system.uptimeSeconds * 1000)}</span>
        {!system.available && <span className="text-amber-400">system metrics unavailable on this server</span>}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {/* Processor */}
        <div className="rounded-xl border border-slate-700/60 bg-slate-800/40 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
              <Cpu size={12} /> Processor
            </span>
            <span className="font-mono text-[11px] font-bold" style={{ color: cpuColor }}>{cpuPct.toFixed(1)}%</span>
          </div>
          <Meter ratio={cpuPct / 100} color={cpuColor} />
          <p className="mt-1.5 truncate text-[10px] text-slate-500" title={cpu.model}>{cpu.model}</p>
          <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[10px] text-slate-400">
            <span>{cpu.cores || '-'} core</span>
            <span>{cpu.mhz ? `${cpu.mhz} MHz` : '-'}</span>
            <span className="text-right">
              load {cpu.loadAvg.map(v => v.toFixed(2)).join(' / ')}
            </span>
          </div>
          <p className="mt-1 text-[10px] text-slate-600">
average since boot {cpu.averageSinceBootPercent.toFixed(1)}%
          </p>
        </div>

        {/* Memori */}
        <div className="rounded-xl border border-slate-700/60 bg-slate-800/40 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
              <MemoryStick size={12} /> Memory (RAM)
            </span>
            <span className="font-mono text-[11px] font-bold" style={{ color: memColor }}>
              {mem.usedPercent.toFixed(1)}%
            </span>
          </div>
          <Meter ratio={mem.usedPercent / 100} color={memColor} />
          <p className="mt-1.5 font-mono text-[10px] text-slate-300">
            {formatBytes(mem.used)} / {formatBytes(mem.total)}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-[10px] text-slate-400">
            <span>free {formatBytes(mem.available)}</span>
            <span className="text-right">
              swap {formatBytes(mem.swapUsed)} / {formatBytes(mem.swapTotal)}
            </span>
          </div>
        </div>

        {/* Storage */}
        <div className="rounded-xl border border-slate-700/60 bg-slate-800/40 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
              <HardDrive size={12} /> Storage
            </span>
            <span className="font-mono text-[10px] text-slate-500">
              {system.disks.length} filesystem
            </span>
          </div>
          {system.disks.length === 0 ? (
            <p className="text-[10px] text-slate-500">Disk information unavailable.</p>
          ) : (
            <div className="space-y-2.5">
              {system.disks.map(d => (
                <div key={d.path}>
                  <div className="flex items-center justify-between font-mono text-[10px]">
                    <span className="text-slate-300">{d.label}</span>
                    <span className="text-slate-400">{d.usedPercent.toFixed(1)}%</span>
                  </div>
                  <div className="mt-1">
                    <Meter ratio={d.usedPercent / 100} color={d.usedPercent >= 85 ? '#EF4444' : d.usedPercent >= 60 ? '#F59E0B' : '#10B981'} />
                  </div>
                  <p className="mt-0.5 font-mono text-[10px] text-slate-500" title={d.path}>
                    {formatBytes(d.used)} used / {formatBytes(d.total)} · {formatBytes(d.free)} free
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function BackupCard({
  result,
}: {
  /** null selama daftar belum pernah diambil (bukan berarti kosong). */
  result: BackupsResult | null
}) {
  const loading = result === null
  const files = result?.ok ? result.files : []

  return (
    <div className="col-span-2 flex min-h-[132px] flex-col rounded-xl border border-slate-700/60 bg-slate-800/40 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
          <FolderOpen size={12} /> backups
        </span>
        <span className="font-mono text-[10px] text-slate-500">
          {loading ? 'loading…' : result.ok ? `${result.files.length} zip` : 'unavailable'}
        </span>
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-auto pr-1">
        {loading && (
          <p className="rounded-lg border border-dashed border-slate-700 px-3 py-3 text-[10px] text-slate-500">
            Listing backups…
          </p>
        )}
        {!loading && !result.ok && (
          <p className="rounded-lg border border-dashed border-red-500/40 px-3 py-3 text-[10px] text-red-300">
            Could not list backups: {result.error}
          </p>
        )}
        {!loading && result.ok && files.length === 0 && (
          <p className="rounded-lg border border-dashed border-slate-700 px-3 py-3 text-[10px] text-slate-500">
            No backup ZIPs in <span className="font-mono">/data/storage/backup</span>.
          </p>
        )}
        {files.map(file => (
          <a
            key={file.name}
            href={file.url}
            download
            className="flex items-center gap-2 rounded-lg border border-slate-700/60 bg-slate-900/30 px-2.5 py-1.5 text-slate-300 transition-colors hover:border-cyan-500/40 hover:bg-slate-800"
            title={`Download ${file.name}`}
          >
            <FileArchive size={14} className="shrink-0 text-cyan-300" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-mono text-[10px] text-slate-200">{file.name}</span>
              <span className="block text-[9px] text-slate-500">
                {formatBytes(file.size)} · {file.modified ? formatAgo(Date.now() - file.modified) : '-'}
              </span>
            </span>
            <Download size={12} className="shrink-0 text-slate-500" />
          </a>
        ))}
      </div>
    </div>
  )
}

/** Bukti presentasi: beban endpoint laporan sebelum/sesudah filter-first. */
function ReportLoadPanel({ paths }: { paths: PathStat[] }) {
  const report = paths.find(p => p.path === '/reports/trips')
  const trips = paths.find(p => p.path === '/trips')
  const requests = report?.count ?? 0
  const rows = report?.rows ?? 0
  const errors = report?.errors ?? 0
  const avgMs = report?.avgMs ?? 0

  return (
    <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 size={14} className="text-cyan-300" />
          <p className="text-[11px] font-bold uppercase tracking-wide text-cyan-200">Report Load Evidence</p>
        </div>
        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
          15-day default: ON
        </span>
      </div>
      <p className="mb-3 text-[11px] text-slate-400">
        The dashboard opens with only the <strong className="text-slate-200">last 15 days</strong>.
        Older trips and wider ranges are requested only after
        <strong className="text-slate-200"> Apply</strong>.
      </p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          ['Report requests', requests.toLocaleString('en-US'), '#22D3EE'],
          ['Rows returned', rows.toLocaleString('en-US'), '#A78BFA'],
          ['Avg report latency', formatMs(avgMs), '#34D399'],
          ['Report errors', errors.toLocaleString('en-US'), errors ? '#EF4444' : '#64748B'],
        ].map(([label, value, color]) => (
          <div key={label} className="rounded-lg border border-slate-700/60 bg-slate-900/40 px-3 py-2">
            <p className="text-[9px] font-bold uppercase tracking-wide text-slate-500">{label}</p>
            <p className="mt-1 font-mono text-sm font-black" style={{ color }}>{value}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 overflow-x-auto rounded-lg border border-slate-700/60">
        <table className="w-full text-left text-[10px]">
          <thead className="bg-slate-800/60 uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-1.5 font-semibold">Endpoint</th>
              <th className="px-3 py-1.5 font-semibold">Requests</th>
              <th className="px-3 py-1.5 font-semibold">Rows</th>
              <th className="px-3 py-1.5 font-semibold">Avg</th>
              <th className="px-3 py-1.5 font-semibold">Errors</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800 text-slate-300">
            {[report, trips].filter(Boolean).map(p => (
              <tr key={p!.path}>
                <td className="px-3 py-1.5 font-mono">{p!.path}</td>
                <td className="px-3 py-1.5 font-mono">{p!.count.toLocaleString('en-US')}</td>
                <td className="px-3 py-1.5 font-mono">{(p!.rows ?? 0).toLocaleString('en-US')}</td>
                <td className="px-3 py-1.5 font-mono">{formatMs(p!.avgMs)}</td>
                <td className="px-3 py-1.5 font-mono" style={{ color: p!.errors ? '#EF4444' : '#64748B' }}>{p!.errors}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10px] text-slate-500">
        How to verify: open the dashboard Network tab → one <span className="font-mono text-slate-400">/reports/trips</span> request
        limited to 15 days; change the range and press Apply → one new request. Rows returned is a
        proxy for payload size.
      </p>
    </div>
  )
}

export function ServerStatsPanel() {
  const [stats, setStats] = useState<ServerStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const [backups, setBackups] = useState<BackupsResult | null>(null)
  const mounted = useRef(true)

  const load = async () => {
    const res = await fetchServerStats()
    if (!mounted.current) return
    if (res.ok) {
      setStats(res.data)
      setError(null)
    } else {
      setError(res.error)
      setStats(null)
    }
    setLoading(false)
  }

  const loadBackups = async () => {
    // Jangan kosongkan hasil lama: null dipakai sebagai penanda "belum/sedang
    // memuat", jadi kartu tidak sempat mengklaim tidak ada ZIP.
    const res = await fetchBackups()
    if (!mounted.current) return
    setBackups(res)
  }

  useEffect(() => {
    mounted.current = true
    void load()
    void loadBackups()
    const id = setInterval(() => { void load() }, POLL_INTERVAL_MS)
    return () => { mounted.current = false; clearInterval(id) }
  }, [])

  // Tick 1 detik supaya teks waktu relatif ("3 detik lalu") terus bergerak
  // walau data statistik tidak berubah.
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 1000)
    return () => clearInterval(id)
  }, [])

  const base = intranetStatsBaseUrl()
  const m = stats?.metrics

  return (
    <div className="flex min-h-screen w-full flex-col bg-slate-900 p-5">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <Server size={18} />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-100">Server Statistics · Port 3000</h3>
            <p className="font-mono text-[10px] text-slate-500">{base}/server-stats</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {stats && (
            <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-400">
              {stats.mode === 'intranet' ? 'Intranet' : 'Cloud'} · {stats.instance}
            </span>
          )}
          <button
            onClick={() => { setLoading(true); void load(); void loadBackups() }}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-[11px] font-semibold text-slate-300 transition-colors hover:bg-slate-800"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
Reload
          </button>
        </div>
      </div>

      {/* Status koneksi */}
      {!stats && (
        <div className={`rounded-xl border px-4 py-3 text-[12px] ${error ? 'border-red-500/40 bg-red-500/10 text-red-300' : 'border-slate-700 bg-slate-800/40 text-slate-400'}`}>
          {error
            ? `Server unreachable: ${error}. Check port 3000 and the URL.`
            : 'Contacting intranet server on port 3000…'}
        </div>
      )}

      {stats && m && (
        <div className="flex flex-1 flex-col gap-4">
          {/* Kartu metrik utama */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            <StatCard label="Total Requests" value={m.total.toLocaleString('en-US')} hint={`${m.ok} success · ${m.clientError} 4xx · ${m.serverError} 5xx`} color="#3B82F6" />
            <StatCard
              label="Success Rate"
              value={m.total > 0 ? `${m.successRate}%` : '-'}
              hint={m.total > 0
                ? `${m.clientError + m.serverError} failed of ${m.total} requests`
                : 'No requests recorded yet'}
              color={m.total > 0 ? (m.successRate >= 95 ? '#10B981' : m.successRate >= 80 ? '#F59E0B' : '#EF4444') : '#64748B'}
            />
            <BackupCard result={backups} />
            <StatCard label="Requests / Minute" value={String(m.rpsLastMinute)} hint={`${m.requestsLastHour} requests in the last hour`} color="#22D3EE" />
            <StatCard label="Average Latency" value={formatMs(m.avgMs)} hint={`p95 ${formatMs(m.p95Ms)} · max ${formatMs(m.maxMs)}`} color="#A78BFA" />
          </div>

          <ReportLoadPanel paths={m.topPaths} />

          {/* Bilah sumber daya + uptime */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-slate-700/60 bg-slate-800/40 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                  <HardDrive size={12} /> RSS Memory
                </span>
                <span className="font-mono text-[11px] font-bold text-slate-200">{formatBytes(m.memory.rss)}</span>
              </div>
              {/* Server tidak mengirim batas memori, jadi tidak ada rasio
                  kapasitas yang sah untuk digambar sebagai persentase. */}
              <p className="mt-1.5 text-[10px] text-slate-500">
                Heap {formatBytes(m.memory.heapUsed)} / {formatBytes(m.memory.heapTotal)}
              </p>
            </div>

            <div className="rounded-xl border border-slate-700/60 bg-slate-800/40 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                  <Cpu size={12} /> Uptime
                </span>
                <span className="font-mono text-[11px] font-bold text-slate-200">{formatUptime(m.uptimeMs)}</span>
              </div>
              {/* Tidak ada target uptime dari server: tanpa meter 24 jam. */}
              <p className="mt-1.5 text-[10px] text-slate-500">
Started {new Date(m.startedAt).toLocaleString('en-US')}
              </p>
            </div>

            <div className="rounded-xl border border-slate-700/60 bg-slate-800/40 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                  <Globe size={12} /> Active Clients
                </span>
                <span className="font-mono text-[11px] font-bold text-slate-200">{m.uniqueClientsLastHour}</span>
              </div>
              {/* Jumlah klien unik bukan kapasitas: jangan digambar sebagai
                  persentase dari angka karangan. */}
              <p className="mt-1.5 text-[10px] text-slate-500">Unique IPs in the last hour</p>
            </div>
          </div>

          {/* Kondisi hardware mesin server */}
          {stats.system && (
            <div className="flex flex-col">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                <Cpu size={12} /> Server Hardware
              </p>
              <SystemPanel system={stats.system} />
            </div>
          )}

          {/* Grafik + status komponen */}
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-5">
            <div className="flex min-h-0 flex-col lg:col-span-3">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                <Activity size={12} /> Requests per Minute
              </p>
              <TrafficBars buckets={m.buckets} />
              <TrafficTable buckets={m.buckets} />
            </div>

            <div className="min-h-0 lg:col-span-2">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                <Database size={12} /> Server Component Status
              </p>
              <div className="space-y-2">
                {stats.components.map(c => (
                  <div key={c.id} className="flex items-start gap-2.5 rounded-lg border border-slate-700/60 bg-slate-800/40 px-3 py-2">
                    <span className="mt-0.5" style={{ color: STATUS_COLOR[c.status] }}>{statusIcon(c.status)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-200">{c.label}</span>
                        <span className="font-mono text-[10px] font-bold" style={{ color: STATUS_COLOR[c.status] }}>
                          {STATUS_LABEL[c.status]}{c.ms ? ` · ${c.ms} ms` : ''}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[10px] text-slate-500" title={c.detail}>{c.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Rincian error — penyebab langsung turunnya Success Rate */}
          <div className="flex min-h-0 flex-1 flex-col">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">Errors by Status &amp; Endpoint</p>
            {(() => {
              const groups = m.topErrors ?? []
              if (groups.length === 0) {
                return (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-[11px] text-emerald-300">
                    No failed requests since the server started.
                  </div>
                )
              }
              return (
                <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-700/60">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-800/60 text-[10px] uppercase tracking-wide text-slate-400">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Code</th>
                        <th className="px-3 py-2 font-semibold">Path</th>
                        <th className="px-3 py-2 font-semibold">Count</th>
                        <th className="px-3 py-2 font-semibold">Last</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {groups.map(g => (
                        <tr key={`${g.status}-${g.path}`} className="text-slate-300">
                          <td className="px-3 py-1.5 font-mono font-bold" style={{ color: g.status >= 500 ? '#EF4444' : '#F59E0B' }}>{g.status}</td>
                          <td className="px-3 py-1.5 font-mono text-[10px]">{g.path}</td>
                          <td className="px-3 py-1.5 font-mono">{g.count}</td>
                          <td className="px-3 py-1.5 text-slate-400">{formatAgo(Date.now() - g.lastAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            })()}
            {(m.recentErrors?.length ?? 0) > 0 && (
              <p className="mt-2 truncate text-[10px] text-slate-500" title={(m.recentErrors ?? []).map(e => `${new Date(e.at).toLocaleTimeString('id-ID')} ${e.method} ${e.path} → ${e.status} (${e.ip ?? '-'})`).join('\n')}>
                Last: {m.recentErrors?.[0].method} {m.recentErrors?.[0].path} → {m.recentErrors?.[0].status}
                {' '}· {m.recentErrors?.[0].ip ?? '-'} · {m.recentErrors?.[0].at ? new Date(m.recentErrors[0].at).toLocaleTimeString('id-ID') : '-'}
              </p>
            )}
          </div>

          {/* Top endpoint */}
          {m.topPaths.length > 0 && (
            <div className="flex min-h-0 flex-1 flex-col">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">Busiest Endpoints</p>
              <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-700/60">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-800/60 text-[10px] uppercase tracking-wide text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Path</th>
                      <th className="px-3 py-2 font-semibold">Requests</th>
                      <th className="px-3 py-2 font-semibold">Errors</th>
                      <th className="px-3 py-2 font-semibold">Avg</th>
                      <th className="px-3 py-2 font-semibold">Last</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {m.topPaths.map(p => (
                      <tr key={p.path} className="text-slate-300">
                        <td className="px-3 py-1.5 font-mono text-[10px]">{p.path}</td>
                        <td className="px-3 py-1.5 font-mono">{p.count}</td>
                        <td className="px-3 py-1.5 font-mono" style={{ color: p.errors ? '#EF4444' : '#64748B' }}>{p.errors}</td>
                        <td className="px-3 py-1.5 font-mono">{formatMs(p.avgMs)}</td>
                        <td className="px-3 py-1.5 font-mono">{formatMs(p.lastMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <p className="text-[10px] text-slate-600">
            Updated {new Date(stats.generatedAt).toLocaleTimeString('en-US')}
            {m.lastRequestAt ? ` · last request ${formatMs(Date.now() - m.lastRequestAt)} ago` : ''}
          </p>
          <span className="hidden" aria-hidden="true">{tick}</span>
        </div>
      )}
    </div>
  )
}

function formatAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m ago`
}

function StatCard({
  label,
  value,
  hint,
  color,
}: {
  label: string
  value: string
  hint: string
  color: string
}) {
  return (
    <div className="rounded-xl border border-slate-700/60 bg-slate-800/40 p-3">
      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 font-mono text-xl font-black" style={{ color }}>{value}</p>
      <p className="mt-0.5 text-[10px] text-slate-500">{hint}</p>
    </div>
  )
}
