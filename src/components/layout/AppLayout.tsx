import { Suspense, useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import PageHeader from './PageHeader'
import Sidebar from './Sidebar'
import SystemHeader from './SystemHeader'
import SessionTimeoutGuard from './SessionTimeoutGuard'
import ConnectionBanner from './ConnectionBanner'
import DepartmentSetupBanner from './DepartmentSetupBanner'
import ActiveSemesterProvider from './ActiveSemesterProvider'
import RouteLoadingBar from '../ui/RouteLoadingBar'
import WhatsNewPrompt from '../releases/WhatsNewPrompt'
import { useActiveSemester } from '../../hooks/useActiveSemester'
import { SIDEBAR_PIN_QUERY, useMediaQuery } from '../../hooks/useMediaQuery'
import { getStoredUser, hasStoredCapability, type StoredUser } from '../../lib/storedUser'
import { annotateNav } from '../../navigation/navLocks'
import { useLiveRevision } from '../../hooks/useLiveRefresh'
import { fetchCurrentUser } from '../../lib/currentUser'
import { startLiveUpdates } from '../../lib/liveUpdates'
import { vpaaNav } from '../../navigation/vpaaNav'
import { deanNav } from '../../navigation/deanNav'
import { secretaryNav } from '../../navigation/secretaryNav'
import { directorNav } from '../../navigation/directorNav'
import { dashboardPathForRole } from '../../lib/roles'
import { programHeadNav } from '../../navigation/programHeadNav'
import type { NavSection } from '../../navigation/types'

export default function AppLayout() {
  const userId = getStoredUser()?.id
  return <ActiveSemesterProvider key={userId} userId={userId}><AuthenticatedLayout /></ActiveSemesterProvider>
}

function AuthenticatedLayout() {
  // Wide screens pin the expanded sidebar beside the page; narrower ones keep the 64px rail (hidden on
  // phones) and open the sidebar over the page, so content keeps its width. Crossing the threshold
  // (resize, zoom, docking a laptop) resets the sidebar to that size's default.
  const sidebarPinned = useMediaQuery(SIDEBAR_PIN_QUERY)
  const [sidebarOpen, setSidebarOpen] = useState(() => window.matchMedia(SIDEBAR_PIN_QUERY).matches)
  const [pinnedSeen, setPinnedSeen] = useState(sidebarPinned)
  if (pinnedSeen !== sidebarPinned) {
    setPinnedSeen(sidebarPinned)
    setSidebarOpen(sidebarPinned)
  }
  const sidebarOverlay = sidebarOpen && !sidebarPinned
  const location = useLocation()
  const { semester: activeSemester } = useActiveSemester()

  const [user, setUser] = useState<StoredUser | null>(() => getStoredUser())
  const userId = user?.id

  useEffect(() => {
    if (userId) void startLiveUpdates(Number(userId))
  }, [userId])

  // Adding or removing a program publishes the `departments` topic; refetch so program-bound
  // modules unlock or relock without a reload.
  const departmentsRevision = useLiveRevision(['departments'])
  useEffect(() => {
    fetchCurrentUser({ force: departmentsRevision > 0 })
      .then((data) => {
        if (data) setUser(data)
      })
      .catch(() => {})
  }, [departmentsRevision])

  const processNav = (nav: NavSection[]): NavSection[] =>
    annotateNav(nav, { noProgram: user?.scheduling_ready === false, departmentProgramCount: user?.department_program_count, hasCapability: hasStoredCapability })

  const getNavItems = (): NavSection[] => {
    const role = user?.role?.toLowerCase();

    if (role === 'vpaa') return processNav(vpaaNav);
    if (role === 'dean') return processNav(deanNav);
    if (role === 'secretary') return processNav(secretaryNav);
    if (role === 'director') return processNav(directorNav);
    if (role === 'program_head') return processNav(programHeadNav);
    if (location.pathname.startsWith('/dean')) return processNav(deanNav);
    if (location.pathname.startsWith('/secretary')) return processNav(secretaryNav);
    if (location.pathname.startsWith('/director')) return processNav(directorNav);
    if (location.pathname.startsWith('/program_head')) return processNav(programHeadNav);
    return processNav(vpaaNav);
  }

  const navItems = getNavItems()
  const role = user?.role?.toLowerCase()
  const homePath = dashboardPathForRole(role)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && sidebarOpen) {
        setSidebarOpen(false)
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [sidebarOpen])

  useEffect(() => {
    if (!sidebarOverlay) return

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [sidebarOverlay])

  // Keep the frame fixed when scrollIntoView scrolls the page content to a target.
  return (
    <div className="fixed inset-0 flex overflow-clip bg-[#F7F5F2] print:static print:h-auto print:w-full print:overflow-visible print:bg-white">

      <SessionTimeoutGuard />
      <WhatsNewPrompt />

      <div
        className={`fixed inset-0 z-[55] bg-black/50 transition-opacity duration-300 ease-in-out print:hidden ${sidebarOverlay ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      <Sidebar
        isOpen={sidebarOpen}
        pinned={sidebarPinned}
        onClose={() => setSidebarOpen(false)}
        onOpen={() => setSidebarOpen(true)}
        navItems={navItems}
      />

      <div className={`
        flex-shrink-0 transition-[width] duration-300 ease-in-out print:hidden
        ${sidebarOpen && sidebarPinned ? 'w-72' : 'w-0 md:w-16'}
      `} />

      <div
        className="flex flex-col flex-1 min-w-0 overflow-hidden print:block print:w-full print:overflow-visible"
      >
        <div className="print:hidden">
          <SystemHeader activeSemester={activeSemester ?? null} sidebarOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen(prev => !prev)} />
          <ConnectionBanner />
          <DepartmentSetupBanner user={user} />
        </div>
        <main className="min-h-0 flex-1 overflow-y-auto p-4 print:block print:w-full print:overflow-visible print:p-0 print:m-0">
          <div className="print:hidden">
            <PageHeader navItems={navItems} homePath={homePath} />
          </div>
          <Suspense key={location.pathname} fallback={<RouteLoadingBar />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  )
}
