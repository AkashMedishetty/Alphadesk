import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  MessageSquare,
  Signal,
  BookOpen,
  Settings,
  FlaskConical,
  Trophy,
  Zap,
  ChevronLeft,
  ChevronRight,
  Bell,
  Check,
  CheckCheck,
  X,
} from 'lucide-react';
import { useState, useEffect, useRef, useCallback } from 'react';
import { getNotifications, markNotificationRead, markAllNotificationsRead } from '../services/api';

const navItems = [
  { to: '/', icon: LayoutDashboard, label: 'Dashboard', id: 'nav-dashboard' },
  { to: '/chat', icon: MessageSquare, label: 'Agent Chat', id: 'nav-chat' },
  { to: '/signals', icon: Signal, label: 'Signal Log', id: 'nav-signals' },
  { to: '/trades', icon: BookOpen, label: 'Trade Book', id: 'nav-trades' },
  { to: '/backtest', icon: FlaskConical, label: 'Backtest', id: 'nav-backtest' },
  { to: '/agents', icon: Trophy, label: 'Agent Performance', id: 'nav-agents' },
  { to: '/settings', icon: Settings, label: 'Settings', id: 'nav-settings' },
];

/** Map notification type to a display badge color class */
function typeBadgeClass(type) {
  switch (type) {
    case 'signal': return 'notif-badge--signal';
    case 'trade': return 'notif-badge--trade';
    case 'circuit_breaker': return 'notif-badge--circuit';
    case 'error': return 'notif-badge--error';
    default: return 'notif-badge--signal';
  }
}

/** Format a notification type for display */
function typeLabel(type) {
  switch (type) {
    case 'signal': return 'Signal';
    case 'trade': return 'Trade';
    case 'circuit_breaker': return 'Circuit';
    case 'error': return 'Error';
    default: return type;
  }
}

/** Format a timestamp to a relative or short string */
function formatTimestamp(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now - date;
  const diffMin = Math.floor(diffMs / 60000);
  const diffHr = Math.floor(diffMs / 3600000);
  const diffDay = Math.floor(diffMs / 86400000);

  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHr < 24) return `${diffHr}h ago`;
  if (diffDay < 7) return `${diffDay}d ago`;
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export default function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const panelRef = useRef(null);
  const bellRef = useRef(null);

  // Fetch notifications
  const fetchNotifications = useCallback(async () => {
    try {
      setLoading(true);
      const data = await getNotifications(50);
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch {
      // Silently fail — notifications are non-critical
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch on mount and poll every 30s
  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 30000);
    return () => clearInterval(interval);
  }, [fetchNotifications]);

  // Close panel on outside click
  useEffect(() => {
    function handleClickOutside(e) {
      if (
        panelOpen &&
        panelRef.current &&
        !panelRef.current.contains(e.target) &&
        bellRef.current &&
        !bellRef.current.contains(e.target)
      ) {
        setPanelOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [panelOpen]);

  const handleBellClick = () => {
    if (!panelOpen) {
      fetchNotifications();
    }
    setPanelOpen(!panelOpen);
  };

  const handleMarkRead = async (id) => {
    try {
      await markNotificationRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  return (
    <aside
      className={`sidebar ${collapsed ? 'sidebar--collapsed' : ''}`}
      style={{
        width: collapsed ? 64 : 220,
        minWidth: collapsed ? 64 : 220,
        transition: 'width 0.3s cubic-bezier(0.4, 0, 0.2, 1), min-width 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >
      {/* Logo */}
      <div className="sidebar-logo">
        <div className="sidebar-logo__icon">
          <Zap size={20} strokeWidth={2.5} />
        </div>
        {!collapsed && (
          <div className="sidebar-logo__text">
            <span className="sidebar-logo__title">AlphaDesk</span>
            <span className="sidebar-logo__sub">AI Trading Intelligence</span>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="sidebar-nav">
        {navItems.map(({ to, icon: Icon, label, id }) => (
          <NavLink
            key={id}
            to={to}
            id={id}
            end={to === '/'}
            className={({ isActive }) =>
              `sidebar-nav__item ${isActive ? 'sidebar-nav__item--active' : ''}`
            }
            title={collapsed ? label : undefined}
          >
            <Icon size={18} strokeWidth={1.8} />
            {!collapsed && <span>{label}</span>}
          </NavLink>
        ))}
      </nav>

      {/* Footer with notification bell */}
      <div className="sidebar-footer">
        {/* Notification Bell */}
        <button
          ref={bellRef}
          className="sidebar-notif-btn"
          onClick={handleBellClick}
          title="Notifications"
          aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ''}`}
        >
          <Bell size={18} strokeWidth={1.8} />
          {unreadCount > 0 && (
            <span className="sidebar-notif-badge">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>

        {!collapsed && (
          <div className="sidebar-ollama-status">
            <div className="sidebar-ollama-status__dot sidebar-ollama-status__dot--connected" />
            <span className="sidebar-ollama-status__text">Ollama Local</span>
          </div>
        )}
        <button
          className="sidebar-collapse-btn"
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>

      {/* Notification Panel */}
      {panelOpen && (
        <div className="notif-panel" ref={panelRef}>
          <div className="notif-panel__header">
            <span className="notif-panel__title">Notifications</span>
            <div className="notif-panel__actions">
              {unreadCount > 0 && (
                <button
                  className="notif-panel__mark-all"
                  onClick={handleMarkAllRead}
                  title="Mark all as read"
                >
                  <CheckCheck size={14} />
                  <span>Mark all read</span>
                </button>
              )}
              <button
                className="notif-panel__close"
                onClick={() => setPanelOpen(false)}
                title="Close"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div className="notif-panel__list">
            {loading && notifications.length === 0 ? (
              <div className="notif-panel__empty">Loading...</div>
            ) : notifications.length === 0 ? (
              <div className="notif-panel__empty">No notifications yet</div>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  className={`notif-item ${!n.read ? 'notif-item--unread' : ''}`}
                  onClick={() => !n.read && handleMarkRead(n.id)}
                  role={!n.read ? 'button' : undefined}
                  tabIndex={!n.read ? 0 : undefined}
                  onKeyDown={(e) => {
                    if (!n.read && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      handleMarkRead(n.id);
                    }
                  }}
                >
                  <div className="notif-item__top">
                    <span className={`notif-badge ${typeBadgeClass(n.type)}`}>
                      {typeLabel(n.type)}
                    </span>
                    <span className="notif-item__time">{formatTimestamp(n.createdAt)}</span>
                  </div>
                  <div className="notif-item__title">{n.title}</div>
                  <div className="notif-item__body">{n.body}</div>
                  <div className="notif-item__footer">
                    {!n.read && (
                      <span className="notif-item__unread-dot" title="Unread" />
                    )}
                    {n.read && (
                      <Check size={12} className="notif-item__read-icon" />
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
