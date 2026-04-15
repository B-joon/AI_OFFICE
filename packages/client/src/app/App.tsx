import { Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { MainLayout } from './MainLayout';
import { LoginPage } from '../features/auth/LoginPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { ProjectList } from '../features/projects/ProjectList';
import { ProjectDetail } from '../features/projects/ProjectDetail';
import { useAuthStore } from '../stores/authStore';
import { bootstrap } from '../lib/bootstrap';

function AuthGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, verifyToken } = useAuthStore();
  const [checking, setChecking] = useState(true);
  const [bootstrapping, setBootstrapping] = useState(false);

  useEffect(() => {
    verifyToken().finally(() => setChecking(false));
  }, [verifyToken]);

  // Bootstrap after authentication is confirmed
  useEffect(() => {
    if (!checking && isAuthenticated && !bootstrapping) {
      setBootstrapping(true);
      bootstrap().catch((err) => {
        console.error('[App] Bootstrap failed:', err);
      });
    }
  }, [checking, isAuthenticated, bootstrapping]);

  if (checking) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--color-bg)]">
        <div className="text-[var(--color-text-muted)]">Loading...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/settings"
        element={
          <AuthGuard>
            <SettingsPage />
          </AuthGuard>
        }
      />
      <Route
        path="/projects"
        element={
          <AuthGuard>
            <ProjectList />
          </AuthGuard>
        }
      />
      <Route
        path="/projects/:id"
        element={
          <AuthGuard>
            <ProjectDetail />
          </AuthGuard>
        }
      />
      <Route
        path="/*"
        element={
          <AuthGuard>
            <MainLayout />
          </AuthGuard>
        }
      />
    </Routes>
  );
}
