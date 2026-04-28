import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Zap, UserPlus, Eye, EyeOff } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';

export default function RegisterPage() {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();

  const { register, loading, error, clearError } = useAuthStore();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!username.trim() || !email.trim() || !password) return;
    const result = await register(username.trim(), email.trim(), password);
    if (result.success) {
      navigate('/login');
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        {/* Logo */}
        <div className="auth-logo">
          <div className="sidebar-logo__icon">
            <Zap size={22} strokeWidth={2.5} />
          </div>
          <div>
            <div className="sidebar-logo__title">AlphaDesk</div>
            <div className="sidebar-logo__sub">AI Trading Intelligence</div>
          </div>
        </div>

        <h1 className="auth-title">Create account</h1>
        <p className="auth-subtitle">Set up your trading desk</p>

        {error && (
          <div className="auth-banner auth-banner--error">{error}</div>
        )}

        <form onSubmit={handleSubmit} className="auth-form">
          <div className="auth-field">
            <label className="settings-label" htmlFor="reg-username">Username</label>
            <input
              id="reg-username"
              className="settings-input"
              type="text"
              autoComplete="username"
              placeholder="Choose a username"
              value={username}
              onChange={(e) => { setUsername(e.target.value); clearError(); }}
              disabled={loading}
            />
          </div>

          <div className="auth-field">
            <label className="settings-label" htmlFor="reg-email">Email</label>
            <input
              id="reg-email"
              className="settings-input"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => { setEmail(e.target.value); clearError(); }}
              disabled={loading}
            />
          </div>

          <div className="auth-field">
            <label className="settings-label" htmlFor="reg-password">Password</label>
            <div className="auth-password-wrapper">
              <input
                id="reg-password"
                className="settings-input"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Min 6 characters"
                value={password}
                onChange={(e) => { setPassword(e.target.value); clearError(); }}
                disabled={loading}
              />
              <button
                type="button"
                className="auth-password-toggle"
                onClick={() => setShowPassword(!showPassword)}
                tabIndex={-1}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            className="auth-submit"
            disabled={loading || !username.trim() || !email.trim() || !password}
          >
            {loading ? (
              <span className="auth-spinner" />
            ) : (
              <UserPlus size={16} />
            )}
            {loading ? 'Creating account…' : 'Create account'}
          </button>
        </form>

        <p className="auth-footer">
          Already have an account?{' '}
          <Link to="/login" className="auth-link">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
