import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from './hooks/useAuth.js';
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import NewProject from './pages/NewProject.jsx';
import Templates from './pages/Templates.jsx';
import Keywords from './pages/Keywords.jsx';
import Analytics from './pages/Analytics.jsx';
import Integrations from './pages/Integrations.jsx';
import Settings from './pages/Settings.jsx';
import PseoAgentHome from './pages/pseo-agent/PseoAgentHome.jsx';
import PseoAgentSetup from './pages/pseo-agent/PseoAgentSetup.jsx';
import PseoAgentRun from './pages/pseo-agent/PseoAgentRun.jsx';
import PseoAgentConnections from './pages/pseo-agent/PseoAgentConnections.jsx';
import ProjectDetail from './pages/ProjectDetail.jsx';
import PseoPlan from './pages/PseoPlan.jsx';
import PseoPages from './pages/PseoPages.jsx';
import PseoPageEditor from './pages/PseoPageEditor.jsx';

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-6 h-6 text-gray-400 animate-spin" />
      </div>
    );
  }
  return user ? children : <Navigate to="/login" replace />;
}

// "/" now serves the public Figma marketing page to a signed-out visitor
// instead of redirecting straight to /login — every OTHER route's path is
// unchanged, so this is the only place auth state decides which page
// renders rather than gating access to one.
function RootRoute() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-6 h-6 text-gray-400 animate-spin" />
      </div>
    );
  }
  return user ? <Dashboard /> : <Landing />;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<RootRoute />} />
        <Route path="/login" element={<Login />} />
        <Route
          path="/new"
          element={
            <RequireAuth>
              <NewProject />
            </RequireAuth>
          }
        />
        <Route
          path="/templates"
          element={
            <RequireAuth>
              <Templates />
            </RequireAuth>
          }
        />
        <Route
          path="/keywords"
          element={
            <RequireAuth>
              <Keywords />
            </RequireAuth>
          }
        />
        <Route
          path="/analytics"
          element={
            <RequireAuth>
              <Analytics />
            </RequireAuth>
          }
        />
        <Route
          path="/integrations"
          element={
            <RequireAuth>
              <Integrations />
            </RequireAuth>
          }
        />
        <Route
          path="/settings"
          element={
            <RequireAuth>
              <Settings />
            </RequireAuth>
          }
        />
        <Route
          path="/pseo-agent"
          element={
            <RequireAuth>
              <PseoAgentHome />
            </RequireAuth>
          }
        />
        <Route
          path="/pseo-agent/new"
          element={
            <RequireAuth>
              <PseoAgentSetup />
            </RequireAuth>
          }
        />
        <Route
          path="/pseo-agent/projects/:id"
          element={
            <RequireAuth>
              <PseoAgentRun />
            </RequireAuth>
          }
        />
        <Route
          path="/pseo-agent/projects/:id/connections"
          element={
            <RequireAuth>
              <PseoAgentConnections />
            </RequireAuth>
          }
        />
        <Route
          path="/projects/:id"
          element={
            <RequireAuth>
              <ProjectDetail />
            </RequireAuth>
          }
        />
        <Route
          path="/projects/:id/pseo"
          element={
            <RequireAuth>
              <PseoPlan />
            </RequireAuth>
          }
        />
        <Route
          path="/projects/:id/pseo/pages"
          element={
            <RequireAuth>
              <PseoPages />
            </RequireAuth>
          }
        />
        <Route
          path="/projects/:id/pseo/edit/:entryId"
          element={
            <RequireAuth>
              <PseoPageEditor />
            </RequireAuth>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
