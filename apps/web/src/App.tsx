import {
  lazy,
  Suspense,
} from 'react';

import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
} from 'react-router-dom';

import { AuthProvider } from './context/AuthContext';
import { ErrorBoundary } from './components/errors/ErrorBoundary';
import { GuestRoute } from './components/routing/GuestRoute';
import { ProtectedRoute } from './components/routing/ProtectedRoute';
import WorkspaceLayout from './components/workspace/WorkspaceLayout';

const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage'));
const VerifyEmailPage = lazy(() => import('./pages/auth/VerifyEmailPage'));
const ForgotPasswordPage = lazy(() => import('./pages/auth/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/auth/ResetPasswordPage'));
const AuthCallbackPage = lazy(() => import('./pages/auth/AuthCallbackPage'));
const LegalPage = lazy(() => import('./pages/legal/LegalPage'));

const OverviewPage = lazy(() => import('./pages/workspace/OverviewPage'));
const ProjectsPage = lazy(() => import('./pages/workspace/ProjectsPage'));
const ActivityPage = lazy(() => import('./pages/workspace/ActivityPage'));
const ProjectDetailsPage = lazy(() => import('./pages/workspace/ProjectDetailsPage'));

const LocalAgentPage = lazy(() => import('./pages/agent/LocalAgentPage'));

const SettingsLayout = lazy(() => import('./pages/settings/SettingsLayout'));
const ProfileSettingsPage = lazy(() => import('./pages/settings/ProfileSettingsPage'));
const SecuritySettingsPage = lazy(() => import('./pages/settings/SecuritySettingsPage'));
const PreferencesSettingsPage = lazy(() => import('./pages/settings/PreferencesSettingsPage'));
const NotificationsSettingsPage = lazy(() => import('./pages/settings/NotificationsSettingsPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const HelpSettingsPage = lazy(() => import('./pages/settings/HelpSettingsPage'));

function RouteLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: 'grid',
        minHeight: '55vh',
        placeItems: 'center',
        padding: 24,
        color: '#a99aff',
      }}
    >
      <div
        style={{
          display: 'grid',
          justifyItems: 'center',
          gap: 14,
        }}
      >
        <span
          aria-hidden="true"
          style={{
            width: 30,
            height: 30,
            border: '2px solid rgba(169,154,255,0.18)',
            borderTopColor: '#a99aff',
            borderRadius: '50%',
            animation: 'kims-route-spin 0.8s linear infinite',
          }}
        />
        <span
          style={{
            color: '#9aa7bd',
            fontSize: 12,
            letterSpacing: '0.04em',
          }}
        >
          Loading workspace…
        </span>
      </div>
    </div>
  );
}

function ApplicationRoutes() {
  return (
    <Suspense fallback={<RouteLoading />}>
      <Routes>
        <Route
          path="/"
          element={<Navigate to="/studio" replace />}
        />

        <Route
          path="/auth/callback"
          element={<AuthCallbackPage />}
        />

        <Route
          path="/reset-password"
          element={<ResetPasswordPage />}
        />

        <Route path="/terms" element={<LegalPage />} />
        <Route path="/privacy" element={<LegalPage />} />

        <Route element={<GuestRoute />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
        </Route>

        <Route element={<ProtectedRoute />}>
          <Route element={<WorkspaceLayout />}>
            <Route path="/studio" element={<OverviewPage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/projects/:projectId" element={<ProjectDetailsPage />} />
            <Route path="/activity" element={<ActivityPage />} />
            <Route path="/agent" element={<LocalAgentPage />} />

            <Route path="/settings" element={<SettingsLayout />}>
              <Route
                index
                element={<Navigate to="/settings/profile" replace />}
              />
              <Route path="profile" element={<ProfileSettingsPage />} />
              <Route path="security" element={<SecuritySettingsPage />} />
              <Route path="preferences" element={<PreferencesSettingsPage />} />
              <Route path="notifications" element={<NotificationsSettingsPage />} />
              <Route path="help" element={<HelpSettingsPage />} />
            </Route>
          </Route>
        </Route>

        <Route
          path="/workspace"
          element={<Navigate to="/studio" replace />}
        />

        <Route
          path="*"
          element={<NotFoundPage />}
        />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <ApplicationRoutes />
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
