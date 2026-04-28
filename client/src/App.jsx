import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from './stores/authStore';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import ChatRoom from './pages/ChatRoom';
import SignalLog from './pages/SignalLog';
import TradeBook from './pages/TradeBook';
import SettingsPage from './pages/SettingsPage';
import BacktestPage from './pages/BacktestPage';
import AgentPerformancePage from './pages/AgentPerformancePage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';

/** Redirects to /login when no auth token is present. */
function RequireAuth({ children }) {
  const token = useAuthStore((s) => s.token);
  const location = useLocation();

  if (!token) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
}

export default function App() {
  return (
    <Routes>
      {/* Public routes */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />

      {/* Protected routes */}
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="chat" element={<ChatRoom />} />
        <Route path="signals" element={<SignalLog />} />
        <Route path="trades" element={<TradeBook />} />
        <Route path="backtest" element={<BacktestPage />} />
        <Route path="agents" element={<AgentPerformancePage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      {/* Catch-all */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
