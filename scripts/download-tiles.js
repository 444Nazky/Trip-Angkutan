#!/usr/bin/env node
/**
 * Unduh ubin peta offline untuk area operasional ke
 * public/assets/maps/{z}/{x}/{y}.png.
 *
 * Pemakaian:
 *   npm run download-maps
 *   npm run download-maps -- --radius-km=5 --min-zoom=14 --max-zoom=17
 *
 * Sumber ubin bawaan: tile.openstreetmap.de. Hormati kebijakan penyedia
 * ubin: unduhan ini untuk satu area operasional kecil, bukan seluruh dunia.
 * Sertakan atribusi "© OpenStreetMap" di aplikasi (sudah ada di peta).
 */
const fs = require('node:fs')
const path = require('node:path')
const https = require('node:https')

const DEFAULTS = {
  // Area operasional nyata: dermaga Seberuang / SJRE (Kapuas Hulu).
  lat: 0.4341,
  lng: 111.8628,
  'radius-km': 3,
  'min-zoom': 14,
  'max-zoom': 17,
  out: 'public/assets/maps',
  // Server OSM Jerman menyajikan ubin standar tanpa blokir unduhan kecil.
  // Ganti lewat --source bila memakai penyedia/self-hosted lain.
  source: 'https://tile.openstreetmap.de',
  delay: 120,
  concurrency: 2,
}

function parseArgs(argv) {
  const args = {}
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue
    const [key, value] = arg.slice(2).split('=')
    args[key] = value ?? true
  }
  return { ...DEFAULTS, ...args }
}

const opts = parseArgs(process.argv.slice(2))
const lat = Number(opts.lat)
const lng = Number(opts.lng)
const radiusKm = Number(opts['radius-km'])
const minZoom = Number(opts['min-zoom'])
const maxZoom = Number(opts['max-zoom'])
const outDir = path.resolve(process.cwd(), String(opts.out))
const source = String(opts.source).replace(/\/$/, '')
const delayMs = Math.max(0, Number(opts.delay) || 0)
const concurrency = Math.max(1, Math.min(8, Number(opts.concurrency) || 4))

if (![lat, lng, radiusKm, minZoom, maxZoom].every(Number.isFinite)) {
  console.error('Argumen tidak valid. Contoh: npm run download-maps -- --lat=0.4341 --lng=111.8628 --radius-km=3')
  process.exit(1)
}
if (minZoom > maxZoom || minZoom < 1 || maxZoom > 19) {
  console.error('Rentang zoom tidak valid (1-19, min <= max).')
  process.exit(1)
}

const TILE = 256
const DEG = Math.PI / 180

function lonToTile(lon, z) {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, z))
}

function latToTile(latValue, z) {
  const rad = latValue * DEG
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, z),
  )
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function fetchTile(url, attempt = 1) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      headers: {
        'User-Agent': 'TripAngkutan-offline-map/1.0 (internal field app)',
        Accept: 'image/png,image/*;q=0.8',
      },
      timeout: 30_000,
    }, response => {
      const status = response.statusCode || 0
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume()
        resolve(fetchTile(new URL(response.headers.location, url).toString(), attempt))
        return
      }
      if (status === 429 || status >= 500) {
        response.resume()
        if (attempt >= 4) return reject(new Error(`HTTP ${status}`))
        const wait = attempt * 1500
        return setTimeout(() => {
          fetchTile(url, attempt + 1).then(resolve, reject)
        }, wait)
      }
      if (status !== 200) {
        response.resume()
        return reject(new Error(`HTTP ${status}`))
      }
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => resolve(Buffer.concat(chunks)))
      response.on('error', reject)
    })
    request.on('timeout', () => request.destroy(new Error('timeout')))
    request.on('error', reject)
  })
}

function tileRange() {
  const latDelta = radiusKm / 111.32
  const lngDelta = radiusKm / (111.32 * Math.cos(lat * DEG))
  const minLat = lat - latDelta
  const maxLat = lat + latDelta
  const minLng = lng - lngDelta
  const maxLng = lng + lngDelta

  const tasks = []
  for (let z = minZoom; z <= maxZoom; z += 1) {
    const xMin = lonToTile(minLng, z)
    const xMax = lonToTile(maxLng, z)
    const yMin = latToTile(maxLat, z)
    const yMax = latToTile(minLat, z)
    for (let x = xMin; x <= xMax; x += 1) {
      for (let y = yMin; y <= yMax; y += 1) {
        tasks.push({ z, x, y })
      }
    }
  }
  return tasks
}

async function main() {
  const tasks = tileRange()
  console.log(`Area: ${lat}, ${lng} · radius ${radiusKm} km · zoom ${minZoom}-${maxZoom}`)
  console.log(`Tujuan: ${path.relative(process.cwd(), outDir)}`)
  console.log(`Jumlah ubin: ${tasks.length}`)
  if (opts['dry-run']) return

  let next = 0
  let saved = 0
  let skipped = 0
  let failed = 0
  let bytes = 0

  async function worker() {
    while (next < tasks.length) {
      const task = tasks[next]
      next += 1
      const dir = path.join(outDir, String(task.z), String(task.x))
      const file = path.join(dir, `${task.y}.png`)
      if (fs.existsSync(file) && fs.statSync(file).size > 1000) {
        skipped += 1
        continue
      }
      try {
        const buffer = await fetchTile(`${source}/${task.z}/${task.x}/${task.y}.png`)
        if (buffer.length < 1000) throw new Error(`file terlalu kecil (${buffer.length} byte)`)
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(file, buffer)
        saved += 1
        bytes += buffer.length
      } catch (error) {
        failed += 1
        console.warn(`  gagal ${task.z}/${task.x}/${task.y}: ${error.message}`)
      }
      if ((saved + skipped) % 25 === 0) {
        console.log(`  ${saved + skipped}/${tasks.length} (baru ${saved}, gagal ${failed})`)
      }
      if (delayMs) await sleep(delayMs)
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  console.log(`\nSelesai: ${saved} ubin baru, ${skipped} sudah ada, ${failed} gagal.`)
  console.log(`Ukuran unduhan baru: ${(bytes / 1024 / 1024).toFixed(1)} MB`)
  console.log('Atribusi peta: © OpenStreetMap contributors')
}

main().catch(error => {
  console.error('Gagal mengunduh ubin:', error)
  process.exit(1)
})
