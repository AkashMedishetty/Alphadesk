import { ShieldAlert } from 'lucide-react';
import { useSettingsStore } from '../stores/settingsStore';

export default function CircuitBreakerBanner() {
  const circuitBreakerActive = useSettingsStore((s) => s.circuitBreakerActive);

  if (!circuitBreakerActive) return null;

  return (
    <div className="circuit-breaker-banner" role="alert">
      <ShieldAlert size={16} strokeWidth={2} />
      <span>
        Circuit breaker activated — daily loss limit reached. No new trades will be approved until the next trading day.
      </span>
    </div>
  );
}
