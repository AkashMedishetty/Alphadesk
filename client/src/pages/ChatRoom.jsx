import { useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Send, Loader2, Sparkles, RotateCcw, AlertCircle, Wifi, WifiOff,
  History, Clock, CheckCircle2, XCircle, Globe, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { useChatStore } from '../stores/chatStore';
import { useSignalStore } from '../stores/signalStore';
import { useTradeStore } from '../stores/tradeStore';
import { useSettingsStore } from '../stores/settingsStore';
import { AGENTS, LLM_AGENTS, ALGO_AGENTS, TEMPLATE_PROMPTS } from '../data/agents';
import { runAnalysis, getSessions, getSession } from '../services/api';
import ChatBubble, { UserBubble } from '../components/ChatBubble';
import AlgoSignalCard from '../components/AlgoSignalCard';
import SignalCard from '../components/SignalCard';
import AgentAvatar from '../components/AgentAvatar';
import TradeModal from '../components/TradeModal';

const AGENT_ORDER = [...LLM_AGENTS.map(a => a.id), ...ALGO_AGENTS.map(a => a.id)];

export default function ChatRoom() {
  const location = useLocation();
  const [inputValue, setInputValue] = useState('');
  const chatEndRef = useRef(null);
  const inputRef = useRef(null);
  const [tradeModalSignal, setTradeModalSignal] = useState(null);

  const {
    isAnalyzing, agentResponses, masterSignal, masterRaw, riskVerdict,
    currentAgentId, analysisError,
    createSession, setAnalyzing, setCurrentAgent, addAgentResponse,
    setMasterSignal, setRiskVerdict, setAnalysisError,
    resetAnalysis, setAbortFn, completeSession,
  } = useChatStore();

  const addSignal = useSignalStore((s) => s.addSignal);
  const settings = useSettingsStore();

  const [userPrompt, setUserPrompt] = useState(null);
  const [showSignalCard, setShowSignalCard] = useState(false);
  const [showRisk, setShowRisk] = useState(false);
  const [serverOnline, setServerOnline] = useState(null);

  // Session history state
  const [sessionHistory, setSessionHistory] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [loadingSessionId, setLoadingSessionId] = useState(null);

  // Web search status
  const [webSearchStatus, setWebSearchStatus] = useState(null); // null | 'searching' | 'complete' | 'error'
  const [webSearchResultCount, setWebSearchResultCount] = useState(0);

  // Server session ID from SSE
  const [serverSessionId, setServerSessionId] = useState(null);

  // Check if backend is available on mount
  useEffect(() => {
    fetch('http://localhost:3001/api/health')
      .then(r => r.ok ? setServerOnline(true) : setServerOnline(false))
      .catch(() => setServerOnline(false));
  }, []);

  // Fetch session history on mount and when server comes online
  useEffect(() => {
    if (serverOnline) {
      fetchSessions();
    }
  }, [serverOnline]);

  const fetchSessions = async () => {
    setSessionsLoading(true);
    try {
      const data = await getSessions(1, 50);
      setSessionHistory(data.items || []);
    } catch {
      // Silently fail — sessions are a nice-to-have
    } finally {
      setSessionsLoading(false);
    }
  };

  // Pre-fill from quick prompt navigation
  useEffect(() => {
    if (location.state?.prompt) {
      setInputValue(location.state.prompt);
      window.history.replaceState({}, document.title);
    }
  }, [location.state]);

  // Auto-scroll
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [agentResponses, masterSignal, riskVerdict, showSignalCard, showRisk, currentAgentId, analysisError, webSearchStatus]);

  // Load a previous session into the chat view
  const loadSession = async (sessionId) => {
    if (isAnalyzing || loadingSessionId) return;
    setLoadingSessionId(sessionId);
    try {
      const session = await getSession(sessionId);
      resetAnalysis();
      setUserPrompt(session.prompt);
      setWebSearchStatus(null);
      setWebSearchResultCount(0);

      // Load agent responses
      if (session.agentResponses) {
        const { llm, algo } = session.agentResponses;
        if (llm) {
          for (const [agentId, response] of Object.entries(llm)) {
            addAgentResponse(agentId, response);
          }
        }
        if (algo) {
          for (const [agentId, response] of Object.entries(algo)) {
            addAgentResponse(agentId, response);
          }
        }
      }

      // Load master signal
      if (session.masterSignal) {
        setMasterSignal(session.masterSignal, JSON.stringify(session.masterSignal));
        setShowSignalCard(true);
      }

      // Load risk verdict
      if (session.riskVerdict) {
        setRiskVerdict(session.riskVerdict);
        setShowRisk(true);
      }
    } catch {
      setAnalysisError('Failed to load session');
    } finally {
      setLoadingSessionId(null);
    }
  };

  // ─── Run Real Ollama Analysis Pipeline ───
  const startAnalysis = (prompt) => {
    setUserPrompt(prompt);
    setShowSignalCard(false);
    setShowRisk(false);
    setWebSearchStatus(null);
    setWebSearchResultCount(0);
    setServerSessionId(null);
    resetAnalysis();
    createSession(prompt);
    setAnalyzing(true);

    const abort = runAnalysis(
      {
        model: settings.selectedModel,
        prompt,
        enabledLLMAgents: settings.enabledLLMAgents,
        enabledAlgoAgents: settings.enabledAlgoAgents,
        webSearchEnabled: settings.webSearchEnabled ?? false,
        sensitivities: settings.algoSensitivity || {},
        riskParams: {
          paperCapital: settings.paperCapital,
          maxRiskPct: settings.maxRiskPct,
          minRRRatio: settings.minRRRatio,
          dailyLossLimit: settings.dailyLossLimit,
          weeklyLossLimit: settings.weeklyLossLimit,
          maxOpenTrades: settings.maxOpenTrades,
          circuitBreakerEnabled: settings.circuitBreakerActive ?? false,
          blockNearExpiryMinutes: settings.blockNearExpiryMinutes ?? 30,
        },
      },
      {
        onSessionCreated: (sessionId) => {
          setServerSessionId(sessionId);
        },
        onWebSearchStart: () => {
          setWebSearchStatus('searching');
        },
        onWebSearchComplete: (resultCount) => {
          setWebSearchStatus('complete');
          setWebSearchResultCount(resultCount);
        },
        onWebSearchError: () => {
          setWebSearchStatus('error');
        },
        onAgentStart: (agentId) => {
          setCurrentAgent(agentId);
        },
        onAgentComplete: (agentId, content, bias) => {
          addAgentResponse(agentId, { content, bias });
        },
        onAlgoComplete: (agentId, data) => {
          addAgentResponse(agentId, {
            bias: data.bias,
            strength: data.strength,
            confidence: data.confidence,
            reason: data.reason,
          });
        },
        onAgentError: (agentId, error) => {
          addAgentResponse(agentId, {
            content: `⚠️ Error: ${error}`,
            bias: 'NEUTRAL',
            error: true,
          });
        },
        onMasterComplete: (content, parsedSignal) => {
          if (parsedSignal) {
            setMasterSignal(parsedSignal, content);
          } else {
            // Try harder to parse
            try {
              const jsonMatch = content.match(/\{[\s\S]*\}/);
              if (jsonMatch) {
                setMasterSignal(JSON.parse(jsonMatch[0]), content);
              } else {
                setMasterSignal(buildFallbackSignal(agentResponses), content);
              }
            } catch {
              setMasterSignal(buildFallbackSignal(agentResponses), content);
            }
          }
          setShowSignalCard(true);
        },
        onMasterError: (error) => {
          setMasterSignal(buildFallbackSignal(agentResponses), `Master synthesis error: ${error}`);
          setShowSignalCard(true);
        },
        onPipelineError: (error) => {
          setAnalysisError(error);
        },
        onRiskComplete: (data) => {
          setRiskVerdict(data);
          setShowRisk(true);
        },
        onDone: () => {
          setAnalyzing(false);
          completeSession();
          // Refresh session history after analysis completes
          fetchSessions();
        },
        onError: (error) => {
          setAnalysisError(error);
          setAnalyzing(false);
        },
      }
    );

    setAbortFn(() => abort);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!inputValue.trim() || isAnalyzing) return;
    const prompt = inputValue.trim();
    setInputValue('');
    startAnalysis(prompt);
  };

  const handleQuickPrompt = (prompt) => {
    if (isAnalyzing) return;
    setInputValue('');
    startAnalysis(prompt);
  };

  const handleSaveSignal = () => {
    if (!masterSignal) return;
    const signal = {
      ...masterSignal,
      date: new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
      riskVerdict: riskVerdict?.verdict || 'PENDING',
      status: 'ACTIVE',
      pnl: null,
    };
    addSignal(signal);
  };

  const handleOpenTrade = () => {
    if (!masterSignal || riskVerdict?.verdict !== 'APPROVED') return;
    setTradeModalSignal(masterSignal);
  };

  const respondedAgents = Object.keys(agentResponses);

  const formatSessionTime = (dateStr) => {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    const now = new Date();
    const diffMs = now - d;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  };

  const getStatusIcon = (status) => {
    switch (status) {
      case 'completed':
        return <CheckCircle2 size={12} className="session-status-icon session-status-icon--completed" />;
      case 'error':
        return <XCircle size={12} className="session-status-icon session-status-icon--error" />;
      case 'running':
        return <Loader2 size={12} className="session-status-icon session-status-icon--running animate-spin" />;
      default:
        return <Clock size={12} className="session-status-icon session-status-icon--default" />;
    }
  };

  return (
    <div className="chatroom-wrapper">
      {/* Session History Sidebar */}
      <div className={`session-sidebar ${sidebarOpen ? 'session-sidebar--open' : 'session-sidebar--closed'}`}>
        <div className="session-sidebar__header">
          {sidebarOpen && (
            <>
              <History size={16} />
              <span className="session-sidebar__title">Sessions</span>
            </>
          )}
          <button
            className="session-sidebar__toggle"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
            aria-label={sidebarOpen ? 'Collapse session sidebar' : 'Expand session sidebar'}
          >
            {sidebarOpen ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
          </button>
        </div>

        {sidebarOpen && (
          <div className="session-sidebar__list">
            {sessionsLoading ? (
              <div className="session-sidebar__loading">
                <Loader2 size={16} className="animate-spin" />
                <span>Loading...</span>
              </div>
            ) : sessionHistory.length === 0 ? (
              <div className="session-sidebar__empty">
                <span>No sessions yet</span>
              </div>
            ) : (
              sessionHistory.map((session) => (
                <button
                  key={session.id}
                  className={`session-item ${serverSessionId === session.id ? 'session-item--active' : ''}`}
                  onClick={() => loadSession(session.id)}
                  disabled={isAnalyzing || loadingSessionId === session.id}
                  title={session.prompt}
                >
                  <div className="session-item__top">
                    {getStatusIcon(session.status)}
                    <span className="session-item__time">{formatSessionTime(session.createdAt)}</span>
                  </div>
                  <div className="session-item__prompt">
                    {session.prompt?.length > 50
                      ? session.prompt.slice(0, 50) + '…'
                      : session.prompt}
                  </div>
                  {loadingSessionId === session.id && (
                    <Loader2 size={12} className="session-item__loader animate-spin" />
                  )}
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* Main Chat Area */}
      <div className="chatroom">
        {/* Agent Status Bar */}
        <div className="chatroom-agents-bar">
          <div className="chatroom-agents-bar__scroll">
            {AGENT_ORDER.map((agentId) => {
              const hasResponded = respondedAgents.includes(agentId);
              const isStreaming = currentAgentId === agentId;
              const response = agentResponses[agentId];
              const bias = response?.bias || null;

              return (
                <div
                  key={agentId}
                  className={`agent-status-chip ${hasResponded ? 'agent-status-chip--done' : ''} ${isStreaming ? 'agent-status-chip--streaming' : ''}`}
                >
                  <AgentAvatar agentId={agentId} size="sm" showBias={hasResponded} bias={bias} />
                  <span className="agent-status-chip__name">{AGENTS[agentId].name}</span>
                  {isStreaming && <Loader2 size={12} className="agent-status-chip__spinner" />}
                </div>
              );
            })}
            {/* Master + Risk */}
            <div className={`agent-status-chip ${showSignalCard ? 'agent-status-chip--done' : ''} ${currentAgentId === 'master' ? 'agent-status-chip--streaming' : ''}`}>
              <AgentAvatar agentId="master" size="sm" />
              <span className="agent-status-chip__name">Master</span>
              {currentAgentId === 'master' && <Loader2 size={12} className="agent-status-chip__spinner" />}
            </div>
            <div className={`agent-status-chip ${showRisk ? 'agent-status-chip--done' : ''} ${currentAgentId === 'risk' ? 'agent-status-chip--streaming' : ''}`}>
              <AgentAvatar agentId="risk" size="sm" />
              <span className="agent-status-chip__name">Risk</span>
              {currentAgentId === 'risk' && <Loader2 size={12} className="agent-status-chip__spinner" />}
            </div>
          </div>
        </div>

        {/* Chat Messages Area */}
        <div className="chatroom-messages">
          {/* Server status banner */}
          {serverOnline === false && (
            <div className="chatroom-banner chatroom-banner--warning">
              <WifiOff size={16} />
              <span>Backend server not running. Start it with: <code>cd server && npm run dev</code></span>
            </div>
          )}

          {/* Web search status banner */}
          {webSearchStatus === 'searching' && (
            <div className="chatroom-banner chatroom-banner--info">
              <Globe size={16} className="animate-spin" />
              <span>Searching the web for latest market context...</span>
            </div>
          )}
          {webSearchStatus === 'complete' && (
            <div className="chatroom-banner chatroom-banner--success">
              <Globe size={16} />
              <span>Web search complete — {webSearchResultCount} result{webSearchResultCount !== 1 ? 's' : ''} found</span>
            </div>
          )}
          {webSearchStatus === 'error' && (
            <div className="chatroom-banner chatroom-banner--warning">
              <Globe size={16} />
              <span>Web search failed — proceeding without web context</span>
            </div>
          )}

          {!userPrompt && !isAnalyzing && (
            <div className="chatroom-empty">
              <div className="chatroom-empty__icon">
                <Sparkles size={40} />
              </div>
              <h2 className="chatroom-empty__title">What do you want to analyze?</h2>
              <p className="chatroom-empty__desc">
                Ask a question and 13 AI agents will debate, analyze, and generate a risk-gated trading signal.
              </p>
              <div className="chatroom-empty__prompts">
                {TEMPLATE_PROMPTS.map((tp, i) => (
                  <button
                    key={i}
                    className="chatroom-prompt-btn"
                    onClick={() => handleQuickPrompt(tp.prompt)}
                    id={`chat-prompt-${i}`}
                  >
                    {tp.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* User Message */}
          {userPrompt && <UserBubble content={userPrompt} />}

          {/* Agent Responses */}
          {AGENT_ORDER.map((agentId) => {
            const response = agentResponses[agentId];
            if (!response) return null;
            const agent = AGENTS[agentId];

            if (agent.type === 'llm') {
              return (
                <ChatBubble
                  key={agentId}
                  agentId={agentId}
                  content={response.content}
                  animate
                />
              );
            } else {
              return (
                <div key={agentId} className="animate-fadeInUp">
                  <AlgoSignalCard agentId={agentId} signal={response} animate />
                </div>
              );
            }
          })}

          {/* Streaming Indicator */}
          {isAnalyzing && currentAgentId && currentAgentId !== 'master' && currentAgentId !== 'risk' && !agentResponses[currentAgentId] && (
            <div className="chatroom-typing">
              <AgentAvatar agentId={currentAgentId} size="sm" />
              <div className="chatroom-typing__dots">
                <span /><span /><span />
              </div>
              <span className="chatroom-typing__label">{AGENTS[currentAgentId]?.name} is analyzing...</span>
            </div>
          )}

          {/* Master synthesizing indicator */}
          {isAnalyzing && currentAgentId === 'master' && !showSignalCard && (
            <div className="chatroom-typing chatroom-typing--master">
              <AgentAvatar agentId="master" size="sm" />
              <div className="chatroom-typing__dots">
                <span /><span /><span />
              </div>
              <span className="chatroom-typing__label">MasterAgent is synthesizing all signals...</span>
            </div>
          )}

          {/* Risk indicator */}
          {isAnalyzing && currentAgentId === 'risk' && !showRisk && (
            <div className="chatroom-typing chatroom-typing--risk">
              <AgentAvatar agentId="risk" size="sm" />
              <div className="chatroom-typing__dots">
                <span /><span /><span />
              </div>
              <span className="chatroom-typing__label">RiskAgent evaluating...</span>
            </div>
          )}

          {/* Error Banner */}
          {analysisError && (
            <div className="chatroom-banner chatroom-banner--error">
              <AlertCircle size={16} />
              <span>{analysisError}</span>
            </div>
          )}

          {/* Signal Card */}
          {showSignalCard && masterSignal && (
            <div className="animate-fadeInUp">
              <SignalCard
                signal={masterSignal}
                riskVerdict={showRisk ? riskVerdict : null}
                onSave={handleSaveSignal}
                onOpenTrade={handleOpenTrade}
              />
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Input Bar */}
        <div className="chatroom-input-bar">
          <form className="chatroom-input-form" onSubmit={handleSubmit}>
            <input
              ref={inputRef}
              type="text"
              className="chatroom-input"
              placeholder={serverOnline === false ? "Start the backend server first..." : "Ask your trading question..."}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              disabled={isAnalyzing || serverOnline === false}
              id="chat-input"
            />
            <button
              type="submit"
              className="chatroom-send-btn"
              disabled={!inputValue.trim() || isAnalyzing || serverOnline === false}
              id="chat-send-btn"
            >
              {isAnalyzing ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
            </button>
            {userPrompt && !isAnalyzing && (
              <button
                type="button"
                className="chatroom-reset-btn"
                onClick={() => {
                  resetAnalysis();
                  setUserPrompt(null);
                  setShowSignalCard(false);
                  setShowRisk(false);
                  setWebSearchStatus(null);
                  setWebSearchResultCount(0);
                  inputRef.current?.focus();
                }}
                title="New analysis"
              >
                <RotateCcw size={16} />
              </button>
            )}
          </form>
        </div>

        {/* Trade Modal */}
        {tradeModalSignal && (
          <TradeModal
            signal={tradeModalSignal}
            onClose={() => setTradeModalSignal(null)}
          />
        )}
      </div>
    </div>
  );
}

// Fallback signal when master agent JSON parsing fails
function buildFallbackSignal(agentResponses) {
  const biases = Object.values(agentResponses).map(r => r.bias).filter(Boolean);
  const bullCount = biases.filter(b => b === 'BULL').length;
  const bearCount = biases.filter(b => b === 'BEAR').length;
  const direction = bullCount > bearCount ? 'BULL' : bearCount > bullCount ? 'BEAR' : 'NEUTRAL';

  return {
    direction,
    instrument: direction === 'BULL' ? 'NIFTY CE' : direction === 'BEAR' ? 'NIFTY PE' : 'NIFTY (watch)',
    action: direction === 'BEAR' ? 'BUY PE' : 'BUY CE',
    entry: 120,
    target: 180,
    targetPct: 50,
    stopLoss: 80,
    stopLossPct: 33,
    confidence: Math.round((bullCount + bearCount) / Math.max(biases.length, 1) * 100),
    consensus: Math.max(bullCount, bearCount),
    totalAgents: biases.length,
    reasoning: `${Math.max(bullCount, bearCount)} of ${biases.length} agents agree on ${direction} direction. Signal synthesized from consensus.`,
    dissent: `${biases.length - Math.max(bullCount, bearCount)} agents dissented.`,
    explainability: { technical: 35, quantitative: 40, macro: 25 },
  };
}
