import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'
import { ApiError, api } from '../lib/api'
import type {
  ConnectPayload,
  HealthInfo,
  ScanResult,
  SessionInfo,
  Snapshot,
} from '../lib/types'

interface WorkspaceValue {
  backendOnline: boolean | null
  bootstrapped: boolean
  health: HealthInfo | null
  session: SessionInfo | null
  snapshot: Snapshot | null
  scan: ScanResult | null
  loadingSnapshot: boolean
  connecting: boolean
  scanning: boolean
  snapshotError: string | null
  connect: (payload: ConnectPayload) => Promise<SessionInfo>
  disconnect: () => Promise<void>
  refreshSnapshot: (force?: boolean) => Promise<Snapshot | null>
  runScan: () => Promise<ScanResult>
  scanResource: (id: string) => Promise<ScanResult>
  refreshHealth: () => Promise<void>
  clearScan: () => void
}

const WorkspaceContext = createContext<WorkspaceValue | null>(null)

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null)
  const [bootstrapped, setBootstrapped] = useState(false)
  const [health, setHealth] = useState<HealthInfo | null>(null)
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [scan, setScan] = useState<ScanResult | null>(null)
  const [loadingSnapshot, setLoadingSnapshot] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [snapshotError, setSnapshotError] = useState<string | null>(null)

  const refreshHealth = useCallback(async () => {
    try {
      const data = await api.health()
      setHealth(data)
      setBackendOnline(true)
    } catch {
      setBackendOnline(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    const boot = async () => {
      const healthPromise = api.health()
      const statusPromise = api.status()
      try {
        const data = await healthPromise
        if (!cancelled) {
          setHealth(data)
          setBackendOnline(true)
        }
      } catch {
        if (!cancelled) setBackendOnline(false)
      }
      try {
        const status = await statusPromise
        if (!cancelled && status.connected && status.session) {
          setSession(status.session)
          try {
            const snapshotData = await api.explore()
            if (!cancelled) setSnapshot(snapshotData)
          } catch (error) {
            if (!cancelled && error instanceof ApiError && error.status === 401) {
              setSession(null)
            }
          }
        }
      } catch {
        if (!cancelled) setBackendOnline(false)
      }
      if (!cancelled) setBootstrapped(true)
    }

    void boot()
    const interval = window.setInterval(() => {
      void refreshHealth()
    }, 30000)
    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [refreshHealth])

  const refreshSnapshot = useCallback(async (force = false) => {
    setLoadingSnapshot(true)
    setSnapshotError(null)
    try {
      const data = await api.explore(force)
      setSnapshot(data)
      setBackendOnline(true)
      if (force) setScan(null)
      return data
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setSession(null)
        setSnapshot(null)
      } else if (error instanceof ApiError && error.status === 0) {
        setBackendOnline(false)
      }
      setSnapshotError(error instanceof Error ? error.message : 'Could not load the cluster.')
      return null
    } finally {
      setLoadingSnapshot(false)
    }
  }, [])

  const connect = useCallback(async (payload: ConnectPayload) => {
    setConnecting(true)
    setSnapshotError(null)
    try {
      const { session: nextSession } = await api.connect(payload)
      setSession(nextSession)
      setBackendOnline(true)
      setScan(null)
      toast.success(`Connected to ${nextSession.name}`, {
        description: `${nextSession.provider || 'Kubernetes'} ${nextSession.version || ''}`.trim(),
      })
      try {
        const data = await api.explore(true)
        setSnapshot(data)
        setSnapshotError(null)
      } catch (error) {
        setSnapshotError(error instanceof Error ? error.message : 'Connected, but the inventory could not be loaded.')
      }
      return nextSession
    } catch (error) {
      if (error instanceof ApiError && error.status === 0) setBackendOnline(false)
      throw error
    } finally {
      setConnecting(false)
    }
  }, [])

  const disconnect = useCallback(async () => {
    try {
      await api.disconnect()
    } catch {
      // Clearing local state is still correct if the API already lost the session.
    }
    setSession(null)
    setSnapshot(null)
    setScan(null)
    setSnapshotError(null)
    toast.success('Cluster disconnected')
  }, [])

  const runScan = useCallback(async () => {
    setScanning(true)
    try {
      const result = await api.scan()
      setScan(result)
      setBackendOnline(true)
      toast.success('Cluster scan complete', {
        description: `${result.summary.total} findings · risk ${result.summary.risk_score}/100 (${result.summary.grade})`,
      })
      return result
    } catch (error) {
      toast.error('Scan failed', { description: error instanceof Error ? error.message : 'Unknown error' })
      throw error
    } finally {
      setScanning(false)
    }
  }, [])

  const scanResource = useCallback(async (id: string) => {
    return api.scan(id)
  }, [])

  const clearScan = useCallback(() => setScan(null), [])

  return (
    <WorkspaceContext.Provider
      value={{
        backendOnline,
        bootstrapped,
        health,
        session,
        snapshot,
        scan,
        loadingSnapshot,
        connecting,
        scanning,
        snapshotError,
        connect,
        disconnect,
        refreshSnapshot,
        runScan,
        scanResource,
        refreshHealth,
        clearScan,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  )
}

export function useWorkspace(): WorkspaceValue {
  const context = useContext(WorkspaceContext)
  if (!context) throw new Error('useWorkspace must be used inside WorkspaceProvider')
  return context
}
