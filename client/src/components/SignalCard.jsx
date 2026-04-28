import { CheckCircle, XCircle, TrendingUp, TrendingDown, Minus } from 'lucide-react';

export default function SignalCard({ signal, riskVerdict, onSave, onOpenTrade, compact = false }) {
  const isApproved = riskVerdict?.verdict === 'APPROVED';
  const dirIcon = signal.direction === 'BULL' ? <TrendingUp size={16} /> : signal.direction === 'BEAR' ? <TrendingDown size={16} /> : <Minus size={16} />;
  const dirColor = signal.direction === 'BULL' ? 'text-[var(--color-green)]' : signal.direction === 'BEAR' ? 'text-[var(--color-red)]' : 'text-[var(--color-amber)]';

  if (compact) {
    return (
      <div className={`signal-card ${!isApproved ? 'vetoed' : ''} p-3`}>
        <div className="flex items-center gap-3">
          <span className={`${dirColor} font-bold text-sm flex items-center gap-1`}>{dirIcon} {signal.direction}</span>
          <span className="text-[var(--color-text-primary)] text-sm font-medium">{signal.instrument}</span>
          <span className="font-mono text-xs text-[var(--color-text-dim)]">₹{signal.entry}</span>
          <span className="font-mono text-xs font-bold text-[var(--color-green)]">{signal.confidence}%</span>
          <span className="text-xs text-[var(--color-text-dim)]">{signal.consensus}/{signal.totalAgents}</span>
        </div>
      </div>
    );
  }

  return (
    <div className={`signal-card ${!isApproved ? 'vetoed' : ''} animate-fadeInUp`}>
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <span className="text-lg">🎯</span>
          <span className="font-bold text-[var(--color-agent-master)] text-sm uppercase tracking-wider">AlphaDesk Signal</span>
        </div>
        {riskVerdict && (
          <div className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
            isApproved
              ? 'bg-[var(--color-green)]/10 text-[var(--color-green)] border border-[var(--color-green)]/30'
              : 'bg-[var(--color-red)]/10 text-[var(--color-red)] border border-[var(--color-red)]/30'
          }`}>
            {isApproved ? <CheckCircle size={14} /> : <XCircle size={14} />}
            {riskVerdict.verdict}
          </div>
        )}
      </div>

      {/* Signal Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <div>
          <div className="text-[var(--color-text-dim)] text-[10px] uppercase tracking-wider mb-0.5">Direction</div>
          <div className={`${dirColor} font-bold text-sm flex items-center gap-1`}>{dirIcon} {signal.direction}</div>
        </div>
        <div>
          <div className="text-[var(--color-text-dim)] text-[10px] uppercase tracking-wider mb-0.5">Instrument</div>
          <div className="text-sm font-medium">{signal.instrument}</div>
        </div>
        <div>
          <div className="text-[var(--color-text-dim)] text-[10px] uppercase tracking-wider mb-0.5">Action</div>
          <div className={`font-bold text-sm ${signal.action === 'BUY' ? 'text-[var(--color-green)]' : 'text-[var(--color-red)]'}`}>{signal.action}</div>
        </div>
        <div>
          <div className="text-[var(--color-text-dim)] text-[10px] uppercase tracking-wider mb-0.5">Confidence</div>
          <div className="font-mono font-bold text-sm text-[var(--color-amber)]">{signal.confidence}%</div>
        </div>
      </div>

      {/* Price Levels */}
      <div className="grid grid-cols-3 gap-3 mb-4 p-3 rounded-lg bg-[var(--color-bg-primary)]/50">
        <div className="text-center">
          <div className="text-[var(--color-text-dim)] text-[10px] uppercase">Entry</div>
          <div className="font-mono font-bold text-lg">₹{signal.entry}</div>
        </div>
        <div className="text-center">
          <div className="text-[var(--color-text-dim)] text-[10px] uppercase">Target</div>
          <div className="font-mono font-bold text-lg text-[var(--color-green)]">₹{signal.target} <span className="text-xs">(+{signal.targetPct}%)</span></div>
        </div>
        <div className="text-center">
          <div className="text-[var(--color-text-dim)] text-[10px] uppercase">Stop Loss</div>
          <div className="font-mono font-bold text-lg text-[var(--color-red)]">₹{signal.stopLoss} <span className="text-xs">(-{signal.stopLossPct}%)</span></div>
        </div>
      </div>

      {/* Consensus */}
      <div className="mb-4">
        <div className="text-[var(--color-text-dim)] text-[10px] uppercase tracking-wider mb-1.5">Agent Consensus</div>
        <div className="font-mono text-sm">{signal.consensus} of {signal.totalAgents} agents agree</div>
        <div className="w-full h-2 bg-[var(--color-bg-primary)] rounded-full mt-1.5 overflow-hidden">
          <div className="h-full rounded-full bg-gradient-to-r from-[var(--color-green)] to-[var(--color-agent-master)]" style={{ width: `${(signal.consensus / signal.totalAgents) * 100}%` }} />
        </div>
      </div>

      {/* Explainability */}
      <div className="mb-4">
        <div className="text-[var(--color-text-dim)] text-[10px] uppercase tracking-wider mb-2">Explainability Breakdown</div>
        <div className="flex gap-1 h-3 rounded-full overflow-hidden">
          <div className="bg-[var(--color-blue)] rounded-l-full" style={{ width: `${signal.explainability.technical}%` }} title={`Technical ${signal.explainability.technical}%`} />
          <div className="bg-[var(--color-agent-momentum)]" style={{ width: `${signal.explainability.quantitative}%` }} title={`Quantitative ${signal.explainability.quantitative}%`} />
          <div className="bg-[var(--color-agent-perplexity)] rounded-r-full" style={{ width: `${signal.explainability.macro}%` }} title={`Macro ${signal.explainability.macro}%`} />
        </div>
        <div className="flex justify-between mt-1 text-[10px] text-[var(--color-text-dim)]">
          <span>🔵 Technical {signal.explainability.technical}%</span>
          <span>🟡 Quantitative {signal.explainability.quantitative}%</span>
          <span>🟣 Macro {signal.explainability.macro}%</span>
        </div>
      </div>

      {/* Reasoning */}
      <div className="mb-3">
        <div className="text-[var(--color-text-dim)] text-[10px] uppercase tracking-wider mb-1">Reasoning</div>
        <p className="text-sm text-[var(--color-text-secondary)] leading-relaxed">{signal.reasoning}</p>
      </div>

      {/* Dissent */}
      <div className="mb-4 p-2.5 rounded-lg bg-[var(--color-amber)]/5 border border-[var(--color-amber)]/15">
        <div className="text-[var(--color-amber)] text-[10px] uppercase tracking-wider mb-1 font-semibold">⚠️ Dissent</div>
        <p className="text-xs text-[var(--color-text-dim)]">{signal.dissent}</p>
      </div>

      {/* Risk Verdict Reason */}
      {riskVerdict && (
        <div className={`mb-4 p-2.5 rounded-lg ${isApproved ? 'bg-[var(--color-green)]/5 border border-[var(--color-green)]/15' : 'bg-[var(--color-red)]/5 border border-[var(--color-red)]/15'}`}>
          <div className={`text-[10px] uppercase tracking-wider mb-1 font-semibold ${isApproved ? 'text-[var(--color-green)]' : 'text-[var(--color-red)]'}`}>
            🛡 Risk Assessment
          </div>
          <p className="text-xs text-[var(--color-text-dim)]">{riskVerdict.reason}</p>
        </div>
      )}

      {/* Actions */}
      {isApproved && (onSave || onOpenTrade) && (
        <div className="flex gap-2 pt-2 border-t border-[var(--color-border-default)]">
          {onSave && (
            <button onClick={onSave} className="flex-1 py-2 px-4 rounded-lg bg-[var(--color-bg-elevated)] text-[var(--color-text-primary)] text-sm font-medium hover:bg-[var(--color-bg-hover)] transition-colors border border-[var(--color-border-default)]">
              💾 Save Signal
            </button>
          )}
          {onOpenTrade && (
            <button onClick={onOpenTrade} className="flex-1 py-2 px-4 rounded-lg bg-[var(--color-green)]/10 text-[var(--color-green)] text-sm font-bold hover:bg-[var(--color-green)]/20 transition-colors border border-[var(--color-green)]/30">
              📈 Open Paper Trade
            </button>
          )}
        </div>
      )}

      {/* Disclaimer */}
      <p className="text-[9px] text-[var(--color-text-muted)] mt-3 text-center italic">
        AlphaDesk signals are educational and for paper trading only. Not SEBI-registered investment advice.
      </p>
    </div>
  );
}
