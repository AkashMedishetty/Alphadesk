import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import MarketTicker from './MarketTicker';
import ToastContainer from './ToastContainer';
import CircuitBreakerBanner from './CircuitBreakerBanner';

export default function Layout() {
  return (
    <div className="app-layout">
      <Sidebar />
      <div className="app-main">
        {/* Circuit Breaker Banner */}
        <CircuitBreakerBanner />
        {/* Top Ticker Bar */}
        <header className="app-ticker-bar">
          <MarketTicker />
        </header>
        {/* Page Content */}
        <main className="app-content">
          <Outlet />
        </main>
      </div>
      {/* Toast Notifications */}
      <ToastContainer />
    </div>
  );
}
