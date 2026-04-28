import { useState, useEffect, useCallback, useMemo } from 'react';
import { Trophy, ChevronDown, ChevronUp, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { getAgentLeaderboard, getAgentDetail } from '../services/api';
import StatCard from '../components/StatCard';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  LineChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';

/** Check if current time is within Indian market hours (9:15 AM - 3:30 PM IST) */
function isMarketHours() {
  const now = new Date();
  const istOffset = 5.5 * 60;
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const istMinutes = utcMinutes + istOffset;
  const marketOpen = 9 * 60 + 15;
  const marketClose = 15 * 60 + 30;
  const day = now.getUTCDay();
  return day >= 1 && day <= 5 && istMinutes >= marketOpen && istMinutes <= marketClose;
}

/** Rank change indicator */
function RankChange({ change }) {
  if (change == null || change === 0) {
    return <span className="text-[var(--color-text-dim)]"><Minus size={12} /></span>;
  }
  if (change > 0) {
    return (
      <span className="flex items-center gap-0.5 text-[var(--color-green)] font-mono text-xs">
        <TrendingUp size={12} /> +{change}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-0.5 text-[var(--color-red)] font-mono text-xs">
      <TrendingDown size={12} /> {change}
    </span>
  );
}

export default function AgentPerformancePage() {
  const [leaderboard, setLeaderboard] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expandedAgent, setExpandedAgent] = useState(null);
  const [agentDetail, setAgentDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Fetch leaderboard
  const fetchLeaderboard = useCallback(async () => {
    try {
      const data = await getAgentLeaderboard();
      setLeaderboard(data.leaderboard || []);
      setError('');
    } catch (err) {
      setError(err.message || 'Failed to load leaderboard');
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial fetch + auto-refresh every 60s during market hours
  useEffect(() => {
    fetchLeaderboard();
    const interval = setInterval(() => {
      if (isMarketHours()) {
        fetchLeaderboard();
      }
    }, 60000);
    return () => clearInterval(interval);
  }, [fetchLeaderboard]);

  // Fetch agent detail when expanded
  const handleAgentClick = async (agentId) => {
    if (expandedAgent === agentId) {
      setExpandedAgent(null);
      setAgentDetail(null);
      return;
    }
    setExpandedAgent(agentId);
    setDetailLoading(true);
    try {
      const data = await getAgentDetail(agentId);
      setAgentDetail(data);
    } catch {
      setAgentDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  // Compute system-wide summary
  const summary = useMemo(() => {
    if (!leaderboard.length) return null;
    const totalSignals = leaderboard.reduce((sum, a) => sum + (a.totalSignals || 0), 0);
    const totalCorrect = leaderboard.reduce((sum, a) => sum + (a.correctCalls || 0), 0);
    const overallWinRate = totalSignals > 0 ? totalCorrect / totalSignals : 0;
    const totalPnl = leaderboard.reduce((sum, a) => sum + (a.pnlContribution || 0), 0);
    const best = leaderboard[0];
    const worst = leaderboard[leaderboard.length - 1];
    return { overallWinRate, totalPnl, best, worst };
  }, [leaderboard]);

  return (
    <div className="page-container">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Agent Performance</h1>
          <p className="page-subtitle">
            Leaderboard, metrics, and competitive rankings for all 11 agents
          </p>
        </div>
        {isMarketHours() && (
          <span className="text-xs text-[var(--color-green)] flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[var(--color-green)] animate-pulse" />
            Live — auto-refreshing
          </span>
        )}
      </div>

      {/* System-wide Summary */}
      {summary && (
        <div className="dashboard-stats-grid">
          <StatCard
            label="Overall Win Rate"
            value={`${(summary.overallWinRate * 100).toFixed(1)}%`}
            icon="🎯"
            trend={summary.overallWinRate >= 0.5 ? 'up' : 'down'}
            color={summary.overallWinRate >= 0.5 ? 'green' : 'red'}
          />
          <StatCard
            label="Total P&L"
            value={`₹${Math.round(summary.totalPnl).toLocaleString('en-IN')}`}
            icon="💰"
            trend={summary.totalPnl >= 0 ? 'up' : 'down'}
            color={summary.totalPnl >= 0 ? 'green' : 'red'}
          />
          <StatCard
            label="Best Agent (Week)"
            value={summary.best?.agentName || '—'}
            subValue={summary.best ? `${(summary.best.winRate * 100).toFixed(0)}% win rate` : ''}
            icon="🏆"
            color="green"
          />
          <StatCard
            label="Worst Agent (Week)"
            value={summary.worst?.agentName || '—'}
            subValue={summary.worst ? `${(summary.worst.winRate * 100).toFixed(0)}% win rate` : ''}
            icon="📉"
            color="red"
          />
        </div>
      )}

      {/* Leaderboard Table */}
      <div className="signal-table-wrapper">
        {loading ? (
          <div className="p-8 text-center text-[var(--color-text-dim)] text-sm">
            Loading agent performance data…
          </div>
        ) : error ? (
          <div className="p-8 text-center text-[var(--color-red)] text-sm">
            {error}
          </div>
        ) : leaderboard.length === 0 ? (
          <div className="p-8 text-center text-[var(--color-text-muted)]">
            <Trophy size={32} className="mx-auto mb-3 opacity-40" />
            <p className="text-sm">No performance data yet</p>
            <p className="text-xs mt-1 text-[var(--color-text-dim)]">
              Agent metrics will appear after signals are resolved (WIN/LOSS)
            </p>
          </div>
        ) : (
          <table className="signal-table">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Agent</th>
                <th>Type</th>
                <th>Win Rate</th>
                <th>Signals</th>
                <th>Reward Score</th>
                <th>Weight</th>
                <th>Rank Δ</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((agent, idx) => (
                <AgentRow
                  key={agent.agentId}
                  agent={agent}
                  rank={idx + 1}
                  isExpanded={expandedAgent === agent.agentId}
                  onClick={() => handleAgentClick(agent.agentId)}
                  detail={expandedAgent === agent.agentId ? agentDetail : null}
                  detailLoading={expandedAgent === agent.agentId && detailLoading}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Challenge Round History */}
      {leaderboard.length > 0 && <ChallengeRoundHistory />}
    </div>
  );
}


/** Single agent row in the leaderboard table */
function AgentRow({ agent, rank, isExpanded, onClick, detail, detailLoading }) {
  const typeLabel = agent.agentType === 'llm' ? 'LLM' : 'Algo';
  const typeBadgeClass = agent.agentType === 'llm'
    ? 'bg-purple-500/20 text-purple-300'
    : 'bg-amber-500/20 text-amber-300';

  return (
    <>
      <tr
        className="signal-table__row cursor-pointer hover:bg-white/[0.02]"
        onClick={onClick}
      >
        <td className="signal-table__id font-mono">{rank}</td>
        <td className="font-medium">{agent.agentName || agent.agentId}</td>
        <td>
          <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${typeBadgeClass}`}>
            {typeLabel}
          </span>
        </td>
        <td className="signal-table__mono">
          {agent.winRate != null ? `${(agent.winRate * 100).toFixed(1)}%` : '—'}
        </td>
        <td className="signal-table__mono">{agent.totalSignals ?? 0}</td>
        <td className="signal-table__mono">
          {agent.rewardScore != null ? agent.rewardScore.toFixed(3) : '—'}
        </td>
        <td className="signal-table__mono">
          {agent.performanceWeight != null ? `${agent.performanceWeight.toFixed(2)}×` : '1.00×'}
        </td>
        <td>
          <RankChange change={agent.rankChange} />
        </td>
      </tr>
      {isExpanded && (
        <tr>
          <td colSpan={8} className="p-0">
            <AgentDetailPanel detail={detail} loading={detailLoading} />
          </td>
        </tr>
      )}
    </>
  );
}

/** Expanded detail panel for a single agent */
function AgentDetailPanel({ detail, loading }) {
  if (loading) {
    return (
      <div className="p-6 text-center text-[var(--color-text-dim)] text-sm">
        Loading agent details…
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="p-6 text-center text-[var(--color-text-dim)] text-sm">
        No detail data available
      </div>
    );
  }

  return (
    <div className="p-4 border-t border-[var(--color-border-default)] bg-[var(--color-bg-card)]/50">
      {/* Charts Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
        {/* Accuracy Over Time */}
        <div className="glass rounded-lg p-3">
          <h4 className="text-xs font-medium text-[var(--color-text-dim)] mb-2 uppercase tracking-wider">
            Accuracy Over Time
          </h4>
          {detail.accuracyHistory?.length > 0 ? (
            <ResponsiveContainer width="100%" height={140}>
              <LineChart data={detail.accuracyHistory}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1c1f35" vertical={false} />
                <XAxis dataKey="date" tick={{ fill: '#6b7196', fontSize: 9 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#6b7196', fontSize: 9 }} axisLine={false} tickLine={false} domain={[0, 1]} tickFormatter={(v) => `${(v * 100).toFixed(0)}%`} />
                <Tooltip contentStyle={{ background: '#0f1120', border: '1px solid #1c1f35', borderRadius: 8, fontSize: 11, color: '#e2e5f5' }} formatter={(v) => [`${(v * 100).toFixed(1)}%`, 'Accuracy']} />
                <Line type="monotone" dataKey="accuracy" stroke="#00e87a" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[140px] flex items-center justify-center text-xs text-[var(--color-text-dim)]">No data</div>
          )}
        </div>

        {/* P&L Contribution */}
        <div className="glass rounded-lg p-3">
          <h4 className="text-xs font-medium text-[var(--color-text-dim)] mb-2 uppercase tracking-wider">
            P&L Contribution
          </h4>
          {detail.pnlHistory?.length > 0 ? (
            <ResponsiveContainer width="100%" height={140}>
              <BarChart data={detail.pnlHistory}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1c1f35" vertical={false} />
                <XAxis dataKey="date" tick={{ fill: '#6b7196', fontSize: 9 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#6b7196', fontSize: 9 }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${v}`} />
                <Tooltip contentStyle={{ background: '#0f1120', border: '1px solid #1c1f35', borderRadius: 8, fontSize: 11, color: '#e2e5f5' }} formatter={(v) => [`₹${Number(v).toLocaleString('en-IN')}`, 'P&L']} />
                <Bar dataKey="pnl" fill="#6366f1" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[140px] flex items-center justify-center text-xs text-[var(--color-text-dim)]">No data</div>
          )}
        </div>

        {/* Confidence Calibration */}
        <div className="glass rounded-lg p-3">
          <h4 className="text-xs font-medium text-[var(--color-text-dim)] mb-2 uppercase tracking-wider">
            Confidence Calibration
          </h4>
          {detail.calibrationData?.length > 0 ? (
            <ResponsiveContainer width="100%" height={140}>
              <AreaChart data={detail.calibrationData}>
                <defs>
                  <linearGradient id="calibGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1c1f35" vertical={false} />
                <XAxis dataKey="confidence" tick={{ fill: '#6b7196', fontSize: 9 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#6b7196', fontSize: 9 }} axisLine={false} tickLine={false} domain={[0, 1]} tickFormatter={(v) => `${(v * 100).toFixed(0)}%`} />
                <Tooltip contentStyle={{ background: '#0f1120', border: '1px solid #1c1f35', borderRadius: 8, fontSize: 11, color: '#e2e5f5' }} formatter={(v) => [`${(v * 100).toFixed(1)}%`, 'Actual Win Rate']} />
                <Area type="monotone" dataKey="actualWinRate" stroke="#f59e0b" strokeWidth={2} fill="url(#calibGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[140px] flex items-center justify-center text-xs text-[var(--color-text-dim)]">No data</div>
          )}
        </div>
      </div>

      {/* Last 20 Signal Outcomes */}
      {detail.recentOutcomes?.length > 0 && (
        <div>
          <h4 className="text-xs font-medium text-[var(--color-text-dim)] mb-2 uppercase tracking-wider">
            Last 20 Signal Outcomes
          </h4>
          <div className="flex flex-wrap gap-1">
            {detail.recentOutcomes.map((outcome, i) => (
              <span
                key={i}
                className={`w-6 h-6 rounded flex items-center justify-center text-[10px] font-bold ${
                  outcome === 'WIN'
                    ? 'bg-[var(--color-green)]/20 text-[var(--color-green)]'
                    : outcome === 'LOSS'
                      ? 'bg-[var(--color-red)]/20 text-[var(--color-red)]'
                      : 'bg-white/5 text-[var(--color-text-dim)]'
                }`}
                title={`Signal ${i + 1}: ${outcome}`}
              >
                {outcome === 'WIN' ? 'W' : outcome === 'LOSS' ? 'L' : '—'}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Challenge Round History section */
function ChallengeRoundHistory() {
  const [rounds, setRounds] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchRounds() {
      try {
        const data = await (await fetch('http://localhost:3001/api/agents/performance', {
          headers: { 'Authorization': `Bearer ${localStorage.getItem('auth-token') || ''}` },
        })).json();
        setRounds(data.challengeRounds || []);
      } catch {
        // Non-critical
      } finally {
        setLoading(false);
      }
    }
    fetchRounds();
  }, []);

  if (loading) return null;
  if (rounds.length === 0) {
    return (
      <div className="settings-card mt-4">
        <div className="settings-card__header">
          <Trophy size={18} />
          <h2 className="settings-card__title">Challenge Rounds</h2>
        </div>
        <p className="text-[var(--color-text-muted)] text-xs mt-2">
          No challenge rounds completed yet. Rounds run daily at market close (3:30 PM IST).
        </p>
      </div>
    );
  }

  return (
    <div className="settings-card mt-4">
      <div className="settings-card__header">
        <Trophy size={18} />
        <h2 className="settings-card__title">Challenge Rounds (Last 10)</h2>
      </div>
      <div className="signal-table-wrapper mt-3">
        <table className="signal-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Winner</th>
              <th>Top Score</th>
              <th>Agents Evaluated</th>
            </tr>
          </thead>
          <tbody>
            {rounds.slice(0, 10).map((round, i) => {
              const results = typeof round.results === 'string' ? JSON.parse(round.results) : round.results;
              const winner = results?.rankings?.[0];
              return (
                <tr key={i} className="signal-table__row">
                  <td className="signal-table__date">{round.roundDate || round.round_date || '—'}</td>
                  <td className="font-medium">{winner?.agentName || winner?.agentId || '—'}</td>
                  <td className="signal-table__mono">{winner?.score?.toFixed(3) || '—'}</td>
                  <td className="signal-table__mono">{results?.rankings?.length || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
