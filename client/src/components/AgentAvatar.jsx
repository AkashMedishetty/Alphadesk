import { AGENTS } from '../data/agents';

export default function AgentAvatar({ agentId, size = 'md', showBias = false, bias = null }) {
  const agent = AGENTS[agentId];
  if (!agent) return null;

  const sizeMap = {
    sm: 'w-7 h-7 text-sm',
    md: 'w-9 h-9 text-lg',
    lg: 'w-12 h-12 text-xl',
  };

  const biasColors = {
    BULL: 'bg-[var(--color-green)]',
    BEAR: 'bg-[var(--color-red)]',
    NEUTRAL: 'bg-[var(--color-amber)]',
  };

  return (
    <div className="relative inline-flex items-center justify-center">
      <div
        className={`${sizeMap[size]} rounded-full flex items-center justify-center shrink-0`}
        style={{ backgroundColor: agent.color + '20', border: `2px solid ${agent.color}40` }}
        title={agent.name}
      >
        <span>{agent.icon}</span>
      </div>
      {showBias && bias && (
        <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[var(--color-bg-primary)] ${biasColors[bias]}`} />
      )}
    </div>
  );
}

export function AgentBadge({ agentId }) {
  const agent = AGENTS[agentId];
  if (!agent) return null;

  return (
    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium"
      style={{ backgroundColor: agent.color + '15', color: agent.color, border: `1px solid ${agent.color}30` }}>
      <span>{agent.icon}</span>
      <span>{agent.name}</span>
    </div>
  );
}
