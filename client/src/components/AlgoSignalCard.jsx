import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import AgentAvatar from './AgentAvatar';

export default function AlgoSignalCard({ agentId, signal, animate = false }) {
  const biasIcon = signal.bias === 'BULL' ? <TrendingUp size={14} /> : signal.bias === 'BEAR' ? <TrendingDown size={14} /> : <Minus size={14} />;
  const biasColor = signal.bias === 'BULL' ? 'text-[var(--color-green)]' : signal.bias === 'BEAR' ? 'text-[var(--color-red)]' : 'text-[var(--color-amber)]';

  return (
    <div className={`algo-card ${animate ? 'animate-fadeInUp' : ''}`}>
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <AgentAvatar agentId={agentId} size="sm" />
          <span className="text-xs font-semibold text-[var(--color-text-secondary)]">{agentId.toUpperCase()}</span>
        </div>
        <div className={`flex items-center gap-1 ${biasColor} font-bold text-xs`}>
          {biasIcon} {signal.bias}
        </div>
      </div>
      <div className="flex items-center justify-between mb-2">
        <div className="text-[10px] text-[var(--color-text-dim)] uppercase">Strength: <span className="text-[var(--color-text-secondary)]">{signal.strength}</span></div>
        <div className="text-[10px] text-[var(--color-text-dim)] uppercase">Confidence: <span className="text-[var(--color-amber)] font-bold">{signal.confidence}%</span></div>
      </div>
      {/* Confidence bar */}
      <div className="w-full h-1 bg-[var(--color-bg-primary)] rounded-full mb-2 overflow-hidden">
        <div className={`h-full rounded-full ${signal.confidence > 70 ? 'bg-[var(--color-green)]' : signal.confidence > 50 ? 'bg-[var(--color-amber)]' : 'bg-[var(--color-red)]'}`} style={{ width: `${signal.confidence}%` }} />
      </div>
      <p className="text-[11px] text-[var(--color-text-dim)] leading-relaxed">{signal.reason}</p>
    </div>
  );
}
