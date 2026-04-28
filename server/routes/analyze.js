// Analysis pipeline SSE endpoint — uses ProviderRouter, MarketDataService, AlgoEngine, RiskEngine, WebSearchService
// Validates: Requirements 7.5, 10.3, 17.2, 17.3

import { Router } from 'express';
import logger from '../utils/logger.js';

/**
 * Extract a directional bias from free-text LLM output.
 * @param {string} text
 * @returns {'BULL'|'BEAR'|'NEUTRAL'}
 */
function extractBias(text) {
  const upper = text.toUpperCase();
  const bullMatches = (upper.match(/BULL/g) || []).length;
  const bearMatches = (upper.match(/BEAR/g) || []).length;
  if (bullMatches > bearMatches) return 'BULL';
  if (bearMatches > bullMatches) return 'BEAR';
  return 'NEUTRAL';
}

/**
 * Factory function that creates the /api/analyze route.
 *
 * @param {Object} deps
 * @param {import('../services/providerRouter.js').ProviderRouter} deps.providerRouter
 * @param {import('../services/marketData.js').MarketDataService} deps.marketDataService
 * @param {import('../services/algoEngine.js').AlgoEngine} deps.algoEngine
 * @param {import('../services/riskEngine.js').RiskEngine} deps.riskEngine
 * @param {import('../services/webSearch.js').WebSearchService} deps.webSearchService
 * @param {Object} deps.sessionRepo - sessionRepo module
 * @param {Object} deps.signalRepo - signalRepo module
 * @param {Object} deps.tradeRepo - tradeRepo module
 * @param {Object} deps.AGENT_PROMPTS
 * @param {string} deps.MASTER_SYSTEM_PROMPT
 * @param {string} deps.RISK_SYSTEM_PROMPT
 * @param {Object} [deps.dataInjectionService] - DataInjectionService instance
 * @param {Object} [deps.agentPerformanceTracker] - AgentPerformanceTracker instance
 * @param {Object} [deps.technicalIndicators] - technicalIndicators module
 * @param {Object} [deps.priceSeriesStore] - PriceSeriesStore instance
 * @returns {import('express').Router}
 */
export function createAnalyzeRoute(deps) {
  const {
    providerRouter,
    marketDataService,
    algoEngine,
    riskEngine,
    webSearchService,
    sessionRepo,
    signalRepo,
    tradeRepo,
    AGENT_PROMPTS,
    MASTER_SYSTEM_PROMPT,
    RISK_SYSTEM_PROMPT,
    dataInjectionService,
    agentPerformanceTracker,
  } = deps;

  const router = Router();

  /**
   * POST /api/analyze
   * SSE endpoint — runs the full 13-agent analysis pipeline.
   */
  router.post('/', async (req, res, next) => {
    try {
      const {
        prompt,
        enabledLLMAgents,
        enabledAlgoAgents,
        riskParams,
        sensitivities,
        webSearchEnabled = false,
      } = req.body;

      if (!prompt) {
        return res.status(400).json({ error: 'prompt is required' });
      }

      // SSE headers
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
      const userId = req.user?.id ?? 1;

      // Create analysis session in DB
      let session = null;
      try {
        session = sessionRepo.create({
          userId,
          prompt,
          title: prompt.slice(0, 100),
          status: 'running',
        });
        send({ type: 'session_created', sessionId: session.id });
      } catch (err) {
        logger.warn({ message: 'Failed to create analysis session', error: err.message });
      }

      const llmAgentIds = enabledLLMAgents || ['claude', 'gpt4o', 'gemini', 'grok', 'perplexity'];
      const algoAgentIds = enabledAlgoAgents || ['momentum', 'meanrev', 'oiwatch', 'pcr', 'vix', 'ivcrush'];
      const results = {};
      const algoResults = {};

      // Phase 0: Web search augmentation
      let webContext = '';
      let webData = null;
      if (webSearchEnabled && webSearchService) {
        try {
          send({ type: 'web_search_start' });
          const searchResults = await webSearchService.search(`${prompt} Indian stock market NSE`);
          if (searchResults.length > 0) {
            webContext = '\n\n## Recent Market News & Context\n' +
              searchResults.slice(0, 5).map((r, i) =>
                `${i + 1}. **${r.title}**\n   ${r.snippet}\n   Source: ${r.url}`
              ).join('\n\n') + '\n\n---\n\n';
            webData = { searchResults, headlines: searchResults.slice(0, 5) };
          }
          send({ type: 'web_search_complete', resultCount: searchResults.length });
        } catch (err) {
          logger.warn({ message: 'Web search failed, proceeding without context', error: err.message });
          send({ type: 'web_search_error', error: err.message });
        }
      }

      // Phase 0.5: Fetch market data + FII/DII for algo agents and data injection
      let marketData = null;
      let optionsChain = null;
      let fiiDii = null;
      try {
        const [indicesResult, chainResult, fiiDiiResult] = await Promise.all([
          marketDataService.getLiveIndices(),
          marketDataService.getOptionsChain('NIFTY', ''),
          marketDataService.getFiiDiiFlows(),
        ]);
        marketData = indicesResult.data ?? indicesResult;
        optionsChain = chainResult.data ?? chainResult;
        fiiDii = fiiDiiResult.data ?? fiiDiiResult;
      } catch (err) {
        logger.warn({ message: 'Failed to fetch market data for analysis', error: err.message });
      }

      // Phase 1: Run LLM agents
      let successCount = 0;
      const augmentedPrompt = webContext + prompt;

      for (const agentId of llmAgentIds) {
        const agentConfig = AGENT_PROMPTS[agentId];
        if (!agentConfig) continue;

        send({ type: 'agent_start', agentId });

        try {
          // Use DataInjectionService if available, otherwise fall back to simple concatenation
          let userContent = augmentedPrompt;
          if (dataInjectionService) {
            const context = {
              marketData,
              optionsChain,
              fiiDii,
              webData,
              algoResults: {},
              llmResults: results,
              indicators: null,
            };
            userContent = await dataInjectionService.buildAugmentedPrompt(agentId, prompt, context);
          }

          const response = await providerRouter.chat(agentId, [
            { role: 'system', content: agentConfig.systemPrompt },
            { role: 'user', content: userContent },
          ]);

          const content = response.content || '';
          const bias = extractBias(content);
          results[agentId] = { content, bias, provider: response.provider, model: response.model };
          successCount++;

          send({ type: 'agent_complete', agentId, content, bias });
        } catch (err) {
          logger.warn({ message: `LLM agent ${agentId} failed`, error: err.message });
          send({ type: 'agent_error', agentId, error: err.message });
        }
      }

      // Abort pipeline if fewer than 3 LLM agents succeed
      if (successCount < 3) {
        const errorMsg = `Pipeline aborted: only ${successCount} of ${llmAgentIds.length} LLM agents succeeded (minimum 3 required)`;
        send({ type: 'pipeline_error', error: errorMsg });

        if (session) {
          try {
            sessionRepo.update(session.id, {
              status: 'error',
              completedAt: new Date().toISOString(),
            });
          } catch (e) { /* ignore */ }
        }

        send({ type: 'done' });
        return res.end();
      }

      // Phase 2: Run Algo agents
      if (marketData && optionsChain) {
        const algoSignals = algoEngine.computeSignals(marketData, optionsChain, sensitivities || {});
        for (const agentId of algoAgentIds) {
          if (!algoSignals[agentId]) continue;
          send({ type: 'agent_start', agentId });

          await new Promise((r) => setTimeout(r, 200));

          const signal = algoSignals[agentId];
          algoResults[agentId] = signal;
          send({ type: 'algo_complete', agentId, ...signal });
        }
      } else {
        // Fallback: no market data available
        for (const agentId of algoAgentIds) {
          send({ type: 'agent_start', agentId });
          await new Promise((r) => setTimeout(r, 100));
          const fallback = { bias: 'NEUTRAL', strength: 'weak', confidence: 0, reason: 'No market data available', metrics: {}, sensitivityApplied: 5 };
          algoResults[agentId] = fallback;
          send({ type: 'algo_complete', agentId, ...fallback });
        }
      }

      // Phase 3: Master synthesis
      send({ type: 'agent_start', agentId: 'master' });
      let parsedSignal = null;

      try {
        // Build performance weights section for master prompt
        let performanceWeightsSection = '';
        if (agentPerformanceTracker) {
          try {
            const weights = {};
            const allAgentIds = [...llmAgentIds, ...algoAgentIds];
            for (const id of allAgentIds) {
              weights[id] = await agentPerformanceTracker.getPerformanceWeight(id);
            }
            performanceWeightsSection = '\n\n## Agent Performance Weights\n' +
              Object.entries(weights)
                .map(([id, w]) => `- ${AGENT_PROMPTS[id]?.name || id}: ${w.toFixed(2)}`)
                .join('\n');
          } catch (err) {
            logger.warn({ message: 'Failed to get performance weights for master', error: err.message });
          }
        }

        const llmSummary = Object.entries(results)
          .map(([id, r]) => `### ${AGENT_PROMPTS[id]?.name || id}\nBias: ${r.bias}\n${r.content}`)
          .join('\n\n---\n\n');

        const algoSummary = Object.entries(algoResults)
          .map(([id, s]) => `### ${id}: Bias=${s.bias}, Confidence=${s.confidence}%, ${s.reason}`)
          .join('\n');

        const masterPrompt = `Here are all agent analyses for the query: "${prompt}"

## LLM Agent Analyses
${llmSummary}

## Algorithmic Agent Signals
${algoSummary}
${performanceWeightsSection}

Based on ALL analyses above, synthesize a single trading signal. Output ONLY valid JSON.`;

        const masterResponse = await providerRouter.chat('master', [
          { role: 'system', content: MASTER_SYSTEM_PROMPT },
          { role: 'user', content: masterPrompt },
        ]);

        const masterContent = masterResponse.content || '';

        try {
          const jsonMatch = masterContent.match(/\{[\s\S]*\}/);
          if (jsonMatch) parsedSignal = JSON.parse(jsonMatch[0]);
        } catch { /* failed to parse, will send raw */ }

        send({ type: 'master_complete', content: masterContent, signal: parsedSignal });
      } catch (err) {
        logger.error({ message: 'Master synthesis failed', error: err.message });
        send({ type: 'master_error', error: err.message });
      }

      // Phase 4: Risk evaluation
      send({ type: 'agent_start', agentId: 'risk' });
      await new Promise((r) => setTimeout(r, 300));

      const allBiases = [
        ...Object.values(results).map((r) => r.bias),
        ...Object.values(algoResults).map((a) => a.bias),
      ];
      const bullCount = allBiases.filter((b) => b === 'BULL').length;
      const bearCount = allBiases.filter((b) => b === 'BEAR').length;
      const avgConfidence =
        Object.values(algoResults).reduce((s, a) => s + a.confidence, 0) /
        Math.max(Object.values(algoResults).length, 1);

      // Build signal for risk evaluation
      const syntheticSignal = parsedSignal || {
        entry: 120,
        target: 180,
        stopLoss: 80,
        confidence: Math.round(avgConfidence),
        consensus: Math.max(bullCount, bearCount),
        instrument: prompt.includes('BANK') ? 'BANKNIFTY CE' : 'NIFTY CE',
      };

      // Get open trades count and loss data for risk context
      let openTradesCount = 0;
      let todayLoss = 0;
      let weekLoss = 0;
      try {
        const { total } = tradeRepo.findByUser(userId, { status: 'OPEN', pageSize: 1 });
        openTradesCount = total;
      } catch { /* ignore */ }

      const riskResult = riskEngine.evaluate(
        syntheticSignal,
        riskParams || {},
        {
          openTrades: openTradesCount,
          todayLoss,
          weekLoss,
          circuitBreakerEnabled: riskParams?.circuitBreakerEnabled ?? false,
          blockNearExpiryMinutes: riskParams?.blockNearExpiryMinutes ?? 0,
        },
      );

      send({ type: 'risk_complete', ...riskResult });

      // Store session results in DB
      if (session) {
        try {
          sessionRepo.update(session.id, {
            agentResponses: { llm: results, algo: algoResults },
            masterSignal: parsedSignal,
            riskVerdict: riskResult,
            status: 'completed',
            completedAt: new Date().toISOString(),
          });
        } catch (err) {
          logger.warn({ message: 'Failed to update session', error: err.message });
        }
      }

      // Auto-create signal if master produced a valid signal
      if (parsedSignal && parsedSignal.direction && parsedSignal.instrument) {
        try {
          const createdSignal = signalRepo.create({
            userId,
            sessionId: session?.id ?? null,
            direction: parsedSignal.direction,
            instrument: parsedSignal.instrument,
            action: parsedSignal.action || 'BUY',
            entry: parsedSignal.entry || 0,
            target: parsedSignal.target || 0,
            stopLoss: parsedSignal.stopLoss || 0,
            confidence: parsedSignal.confidence || 0,
            consensus: parsedSignal.consensus || 0,
            totalAgents: 11,
            reasoning: parsedSignal.reasoning || '',
            dissent: parsedSignal.dissent || '',
            explainability: parsedSignal.explainability || null,
            riskVerdict: riskResult.verdict,
            riskReason: riskResult.reason,
          });

          // Record agent contributions for performance tracking
          if (agentPerformanceTracker && createdSignal?.id) {
            try {
              const agentBiases = {};
              // LLM agents
              for (const [id, r] of Object.entries(results)) {
                agentBiases[id] = { bias: r.bias, confidence: parsedSignal.confidence };
              }
              // Algo agents
              for (const [id, a] of Object.entries(algoResults)) {
                agentBiases[id] = { bias: a.bias, confidence: a.confidence };
              }
              await agentPerformanceTracker.recordContributions(
                createdSignal.id,
                agentBiases,
                parsedSignal.direction
              );
            } catch (perfErr) {
              logger.warn({ message: 'Failed to record agent contributions', error: perfErr.message });
            }
          }
        } catch (err) {
          logger.warn({ message: 'Failed to auto-create signal', error: err.message });
        }
      }

      send({ type: 'done' });
      res.end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export default createAnalyzeRoute;
