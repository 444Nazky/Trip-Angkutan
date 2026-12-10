import { useEffect, useRef, useState } from 'react'
import MobileShell from './MobileShell'
import HomeScreen from './HomeScreen'
import RecapScreen from './RecapScreen'
import RouteSelectScreen from './RouteSelectScreen'
import TripConditionScreen from './TripConditionScreen'
import VehicleFormScreen from './VehicleFormScreen'
import CameraScreen from './CameraScreen'
import TripSummaryScreen from './TripSummaryScreen'
import TripCompleteScreen from './TripCompleteScreen'
import HistoryScreen from './HistoryScreen'
import HistoryDetailScreen from './HistoryDetailScreen'
import OfficerSwitchScreen from './OfficerSwitchScreen'
import PinVerifyScreen from './PinVerifyScreen'
import ProfileScreen from './ProfileScreen'
import SyncTripsScreen from './SyncTripsScreen'
import ActiveLocationScreen from './ActiveLocationScreen'
import EndpointScreen from './EndpointScreen'
import DermagaSelectScreen from './DermagaSelectScreen'
import GeofenceConfigScreen from './GeofenceConfigScreen'
import SyncFailureToast from '../../components/SyncFailureToast'
import GuestLoginPrompt from '../../components/GuestLoginPrompt'
import SuccessToast from '../../components/SuccessToast'
import DailySyncGate from '../../components/DailySyncGate'
import type { MobileScreen } from '../types'
import type { Dermaga } from '../../services/auth'
import { useApp } from '../store'




type AnimKind = 'push' | 'pop' | 'zoom' | 'sheet' | 'tab'

const ZOOM_SCREENS: MobileScreen[] = ['camera', 'trip-summary', 'trip-complete', 'history-detail']
const SHEET_SCREENS: MobileScreen[] = ['trip-condition', 'vehicle-form', 'pin-verify']
const TAB_SCREENS: MobileScreen[] = ['home', 'history', 'location', 'endpoint', 'profile']

/**
 * Layar yang tertutup untuk tamu (mode lihat saja):
 * - 'location' + 'geofence-config' = daftar lokasi aktif (kontrak: diblokir,
 *   tampilkan notifikasi login).
 * - 'sync-trips' = antrean kirim trip (kontrak: "mengirim trip" diblokir).
 * Layar lain (termasuk Server/Endpoint & Profil) tetap boleh dibuka.
 */
const GUEST_BLOCKED_SCREENS: MobileScreen[] = ['location', 'geofence-config', 'sync-trips']




export default function MobileApp() {
  const { officer, setActiveDermaga, isGuest, requireAuth } = useApp()
  const [screen, setScreen] = useState<MobileScreen>('home')
  const [anim, setAnim] = useState<AnimKind>('tab')
  const [pendingDermagas, setPendingDermagas] = useState<Dermaga[] | null>(null)
  const [selectedDockId, setSelectedDockId] = useState<string | null>(null)
  const stack = useRef<MobileScreen[]>(['home'])

  useEffect(() => { setPendingDermagas(null) }, [officer?.id])

  const fullscreenScreens: MobileScreen[] = [
    'camera',
    'officer-switch',
    'pin-verify',
    'trip-complete',
  ]

  const activeNav = ['history', 'history-detail'].includes(screen)
    ? 'history'
    : ['trip-summary', 'trip-complete', 'sync-trips'].includes(screen)
      ? 'home'
      : ['location', 'geofence-config'].includes(screen)
        ? 'location'
        : screen === 'endpoint'
          ? 'endpoint'
          : screen === 'profile'
            ? 'profile'
            : 'home'

  const screenMap: Record<MobileScreen, React.ReactNode> = {
    home: <HomeScreen go={go} onStartTrip={handleStartTrip} />,
    recap: <RecapScreen go={go} onBack={goBack} />,
    'route-select': <RouteSelectScreen go={go} onBack={goBack} selectedDockId={selectedDockId} />,
    'trip-condition': <TripConditionScreen go={go} onBack={goBack} />,
    'vehicle-form': <VehicleFormScreen go={go} onBack={goBack} />,
    camera: <CameraScreen go={go} />,
    'trip-summary': <TripSummaryScreen go={go} onBack={goBack} />,
    'trip-complete': <TripCompleteScreen go={go} />,
    history: <HistoryScreen go={go} />,
    'history-detail': <HistoryDetailScreen go={go} onBack={goBack} />,
    'sync-trips': <SyncTripsScreen go={go} onBack={goBack} />,
    location: <ActiveLocationScreen go={go} />,
    'officer-switch': <OfficerSwitchScreen go={go} />,
    'pin-verify': <PinVerifyScreen go={go} />,
    profile: <ProfileScreen go={go} />,
    endpoint: <EndpointScreen />,
    'geofence-config': <GeofenceConfigScreen go={go} />,
  }

  function go(next: MobileScreen) {
    if (next === screen) return
    // Tamu mode lihat saja: layar aksi kirim/lokasi diblokir di pintu
    // navigasi (lapis kedua setelah guard store). Pratinjau layar lain
    // tetap boleh.
    if (isGuest && GUEST_BLOCKED_SCREENS.includes(next)) {
      requireAuth(next === 'sync-trips' ? 'mengirim trip' : 'membuka daftar lokasi aktif')
      return
    }
    const path = stack.current
    const at = path.lastIndexOf(next)
    let kind: AnimKind
    if (TAB_SCREENS.includes(next)) kind = 'tab'
    else if (at >= 0) kind = 'pop'
    else if (ZOOM_SCREENS.includes(next)) kind = 'zoom'
    else if (SHEET_SCREENS.includes(next)) kind = 'sheet'
    else kind = 'push'
    stack.current = at >= 0 ? path.slice(0, at + 1) : [...path, next]
    setAnim(kind)
    setScreen(next)
  }

  function goBack() {
    const path = stack.current
    if (path.length < 2) {
      stack.current = ['home']
      setAnim('pop')
      setScreen('home')
      return
    }
    path.pop()
    setAnim('pop')
    setScreen(path[path.length - 1])
  }

  function handleStartTrip() {
    // Tamu tidak boleh memulai trip (notifikasi + batal).
    if (!requireAuth('memulai trip')) return
    const accesses = officer.dermagaAccess || []
    if (accesses.length > 1) {
      setSelectedDockId(null)
      setPendingDermagas(accesses as Dermaga[])
      return
    }
    if (accesses.length === 0) {
      return
    }
    setPendingDermagas(null)
    setSelectedDockId(accesses[0]?.id ?? null)
    setActiveDermaga(accesses[0]?.id ?? null)
    go('trip-condition')
  }

  function goTab(next: MobileScreen) {
    if (next === screen) return
    // Penjagaan yang sama dengan go(): tab Lokasi Aktif tertutup untuk tamu.
    if (isGuest && GUEST_BLOCKED_SCREENS.includes(next)) {
      requireAuth(next === 'sync-trips' ? 'mengirim trip' : 'membuka daftar lokasi aktif')
      return
    }
    const path = stack.current
    const at = path.lastIndexOf(next)
    stack.current = at >= 0 ? path.slice(0, at + 1) : [...path, next]
    setAnim('tab')
    setScreen(next)
  }

  const handleDermagaSelected = (dermaga: Dermaga) => {
    setPendingDermagas(null)
    setSelectedDockId(dermaga.id)
    setActiveDermaga(dermaga.id)
    go('trip-condition')
  }

  const handleDermagaCancel = () => {
    setPendingDermagas(null)
    setSelectedDockId(null)
    go('home')
  }

  const framed = (content: React.ReactNode) => <div className="app-frame">{content}</div>

  if (pendingDermagas && pendingDermagas.length > 1) {
    return (
      <>
        {framed(
          <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar screen-scroll">
            <DermagaSelectScreen
              dermagas={pendingDermagas}
              onSelected={handleDermagaSelected}
              onCancel={handleDermagaCancel}
              go={go}
            />
          </div>,
        )}
        <SyncFailureToast />
        <DailySyncGate />
        <GuestLoginPrompt />
        <SuccessToast />
      </>
    )
  }

  if (fullscreenScreens.includes(screen)) {
    return (
      <>
        {framed(
          <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar screen-scroll">
            {screenMap[screen]}
          </div>,
        )}
        <SyncFailureToast />
        <DailySyncGate />
        <GuestLoginPrompt />
        <SuccessToast />
      </>
    )
  }

  return (
    <MobileShell activeNav={activeNav} onNav={goTab}>
      <div key={screen} className={`scr-anim scr-anim-${anim} min-h-full`}>{screenMap[screen]}</div>
      <SyncFailureToast />
      <DailySyncGate />
      <GuestLoginPrompt />
      <SuccessToast />
    </MobileShell>
  )
}
