import { useState } from 'react'
import { Outlet } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false)

  return (
    <div className="relative min-h-screen">
      <div className="app-background" />
      <div className="dot-grid" />
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
      <div className="relative z-10 lg:pl-[252px]">
        <Topbar onMenu={() => setMobileOpen(true)} />
        <main className="min-h-[calc(100vh-68px)]">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
