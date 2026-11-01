import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AppShell } from './components/layout/AppShell'
import { WorkspaceProvider } from './context/WorkspaceContext'
import { AssistantPage } from './pages/AssistantPage'
import { ConnectPage } from './pages/ConnectPage'
import { InfrastructurePage } from './pages/InfrastructurePage'
import { SecurityPage } from './pages/SecurityPage'
import { YamlPage } from './pages/YamlPage'

export default function App() {
  return (
    <BrowserRouter>
      <WorkspaceProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<Navigate to="/assistant" replace />} />
            <Route path="/assistant" element={<AssistantPage />} />
            <Route path="/connect" element={<ConnectPage />} />
            <Route path="/infrastructure" element={<InfrastructurePage />} />
            <Route path="/yaml" element={<YamlPage />} />
            <Route path="/security" element={<SecurityPage />} />
            <Route path="*" element={<Navigate to="/assistant" replace />} />
          </Route>
        </Routes>
        <Toaster
          theme="dark"
          position="bottom-right"
          closeButton
          toastOptions={{
            style: {
              background: '#0e1726',
              border: '1px solid #223149',
              color: '#e9eff8',
              fontSize: '12px',
              borderRadius: '12px',
              boxShadow: '0 24px 60px -24px rgba(0,0,0,0.9)',
            },
            className: 'kube-toast',
          }}
        />
      </WorkspaceProvider>
    </BrowserRouter>
  )
}
