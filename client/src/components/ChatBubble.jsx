import { AGENTS } from '../data/agents';
import AgentAvatar from './AgentAvatar';

export default function ChatBubble({ agentId, content, isStreaming = false, animate = false }) {
  const agent = AGENTS[agentId];
  if (!agent) return null;

  return (
    <div className={`flex gap-3 ${animate ? 'animate-fadeInUp' : ''}`}>
      <div className="shrink-0 pt-1">
        <AgentAvatar agentId={agentId} size="md" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-sm font-semibold" style={{ color: agent.color }}>{agent.name}</span>
          <span className="text-[10px] text-[var(--color-text-muted)]">{agent.type === 'llm' ? agent.model : 'Algo Engine'}</span>
          {isStreaming && (
            <span className="flex items-center gap-1 text-[10px] text-[var(--color-green)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-green)] animate-pulse-dot" />
              streaming
            </span>
          )}
        </div>
        <div
          className="chat-bubble text-[var(--color-text-secondary)]"
          style={{ borderLeft: `3px solid ${agent.color}30`, backgroundColor: `${agent.color}08` }}
        >
          {/* Render content with basic markdown-like formatting */}
          {content.split('\n').map((line, i) => {
            if (line.startsWith('**') && line.endsWith('**')) {
              return <div key={i} className="font-bold text-[var(--color-text-primary)] mt-2 mb-1">{line.replace(/\*\*/g, '')}</div>;
            }
            if (line.startsWith('- ')) {
              return <div key={i} className="pl-3 text-sm">• {line.slice(2)}</div>;
            }
            if (line.startsWith('| ')) {
              return null; // Skip table formatting for now
            }
            if (line.trim() === '') return <div key={i} className="h-2" />;
            return <div key={i} className="text-sm leading-relaxed">{line.replace(/\*\*(.*?)\*\*/g, '$1')}</div>;
          })}
          {isStreaming && <span className="inline-block w-2 h-4 bg-[var(--color-text-primary)] ml-0.5 animate-pulse" />}
        </div>
      </div>
    </div>
  );
}

export function UserBubble({ content }) {
  return (
    <div className="flex justify-end animate-fadeInUp">
      <div className="chat-bubble user max-w-[70%]">
        <p className="text-sm">{content}</p>
      </div>
    </div>
  );
}
