// Agent performance tracking and reward system
// Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6

import logger from '../utils/logger.js';

const TIME_WINDOWS = ['7d', '30d', 'all'];

class AgentPerformanceTracker {
  constructor({ agentPerformanceRepo, agentMetricsRepo, signalRepo }) {
    this.agentPerformanceRepo = agentPerformanceRepo;
    this.agentMetricsRepo = agentMetricsRepo;
    this.signalRepo = signalRepo;
  }

  /**
   * Record each agent's contribution when a signal is created.
   * @param {string} signalId
   * @param {Object} agentBiases - { agentId: { bias: 'BULL'|'BEAR'|'NEUTRAL', confidence: number } }
   * @param {string} signalDirection - Final signal direction ('BULL' or 'BEAR')
   */
  async recordContributions(signalId, agentBiases, signalDirection) {
    try {
      for (const [agentId, { bias, confidence }] of Object.entries(agentBiases)) {
        this.agentPerformanceRepo.recordContribution({
          agentId,
          signalId,
          agentBias: bias,
          signalDirection,
          confidenceAtSignal: confidence ?? null,
        });
      }
      logger.info({ message: 'Recorded agent contributions', signalId, agentCount: Object.keys(agentBiases).length });
    } catch (err) {
      logger.error({ message: 'Failed to record agent contributions', signalId, error: err.message });
    }
  }

  /**
   * Update outcomes when a signal resolves to WIN/LOSS.
   * @param {string} signalId
   * @param {string} outcome - 'WIN' or 'LOSS'
   * @param {number} pnl - Total P&L for the signal
   */
  async resolveSignal(signalId, outcome, pnl) {
    try {
      const count = this.agentPerformanceRepo.resolveOutcome(signalId, outcome, pnl);
      if (count === 0) {
        logger.warn({ message: 'No agent records found for signal resolution', signalId });
        return;
      }

      // Get all agents that contributed to this signal and recompute their metrics
      const records = this.agentPerformanceRepo.findBySignal(signalId);
      const agentIds = [...new Set(records.map(r => r.agentId))];

      for (const agentId of agentIds) {
        await this._recomputeMetrics(agentId);
      }

      logger.info({ message: 'Resolved signal for agents', signalId, outcome, agentCount: agentIds.length });
    } catch (err) {
      logger.error({ message: 'Failed to resolve signal', signalId, error: err.message });
    }
  }

  /**
   * Compute reward score for an agent over a time window.
   * score = 0.4×direction_accuracy + 0.3×pnl_contribution_normalized + 0.2×confidence_calibration + 0.1×consensus_alignment
   * @param {string} agentId
   * @param {string} timeWindow - '7d', '30d', or 'all'
   * @returns {number} Reward score between 0.0 and 1.0
   */
  async computeRewardScore(agentId, timeWindow = 'all') {
    try {
      const records = this._getRecordsForWindow(agentId, timeWindow);
      const resolvedRecords = records.filter(r => r.outcome !== null);

      if (resolvedRecords.length < 10) {
        return 0.5; // Default for insufficient data
      }

      const directionAccuracy = this._computeDirectionAccuracy(resolvedRecords);
      const pnlNormalized = this._computePnlNormalized(agentId, resolvedRecords, timeWindow);
      const confidenceCalibration = this._computeConfidenceCalibration(resolvedRecords);
      const consensusAlignment = this._computeConsensusAlignment(resolvedRecords);

      const score = (0.4 * directionAccuracy) +
                    (0.3 * pnlNormalized) +
                    (0.2 * confidenceCalibration) +
                    (0.1 * consensusAlignment);

      return Math.max(0, Math.min(1, score));
    } catch (err) {
      logger.error({ message: 'Failed to compute reward score', agentId, timeWindow, error: err.message });
      return 0.5;
    }
  }

  /**
   * Get performance weight for master synthesis.
   * Range: 0.5 (worst) to 2.0 (best), default 1.0 for <10 signals.
   * Formula: weight = clamp(reward_score / avg_all_scores, 0.5, 2.0)
   * @param {string} agentId
   * @returns {number}
   */
  async getPerformanceWeight(agentId) {
    try {
      const records = this._getRecordsForWindow(agentId, 'all');
      const resolvedRecords = records.filter(r => r.outcome !== null);

      if (resolvedRecords.length < 10) {
        return 1.0;
      }

      const agentScore = await this.computeRewardScore(agentId, 'all');
      const leaderboard = this._getLeaderboardData();

      if (leaderboard.length === 0) {
        return 1.0;
      }

      const avgScore = leaderboard.reduce((sum, entry) => sum + entry.rewardScore, 0) / leaderboard.length;

      if (avgScore === 0) {
        return 1.0;
      }

      const weight = agentScore / avgScore;
      return Math.max(0.5, Math.min(2.0, weight));
    } catch (err) {
      logger.error({ message: 'Failed to get performance weight', agentId, error: err.message });
      return 1.0;
    }
  }

  /**
   * Get leaderboard data for all agents ranked by reward score.
   * @returns {Array}
   */
  async getLeaderboard() {
    try {
      return this._getLeaderboardData();
    } catch (err) {
      logger.error({ message: 'Failed to get leaderboard', error: err.message });
      return [];
    }
  }

  /**
   * Recompute all metrics for an agent across all time windows.
   * @param {string} agentId
   */
  async _recomputeMetrics(agentId) {
    try {
      for (const timeWindow of TIME_WINDOWS) {
        const records = this._getRecordsForWindow(agentId, timeWindow);
        const resolvedRecords = records.filter(r => r.outcome !== null);

        const totalSignals = resolvedRecords.length;
        const correctCalls = resolvedRecords.filter(r => r.agentBias === r.signalDirection && r.outcome === 'WIN').length;
        const winRate = totalSignals > 0 ? correctCalls / totalSignals : null;

        const winRecords = resolvedRecords.filter(r => r.outcome === 'WIN');
        const lossRecords = resolvedRecords.filter(r => r.outcome === 'LOSS');

        const avgWinConfidence = winRecords.length > 0
          ? winRecords.reduce((sum, r) => sum + (r.confidenceAtSignal || 0), 0) / winRecords.length
          : null;
        const avgLossConfidence = lossRecords.length > 0
          ? lossRecords.reduce((sum, r) => sum + (r.confidenceAtSignal || 0), 0) / lossRecords.length
          : null;

        const pnlContribution = resolvedRecords.reduce((sum, r) => sum + (r.pnlContribution || 0), 0);

        const rewardScore = await this.computeRewardScore(agentId, timeWindow);
        const performanceWeight = totalSignals >= 10
          ? await this._computeWeightForWindow(agentId, rewardScore, timeWindow)
          : 1.0;

        this.agentMetricsRepo.upsertMetrics({
          agentId,
          timeWindow,
          winRate,
          totalSignals,
          correctCalls,
          avgWinConfidence,
          avgLossConfidence,
          pnlContribution,
          rewardScore,
          performanceWeight,
        });
      }
    } catch (err) {
      logger.error({ message: 'Failed to recompute metrics', agentId, error: err.message });
    }
  }

  // ─── Private helpers ──────────────────────────────────────────────

  _getRecordsForWindow(agentId, timeWindow) {
    const allRecords = this.agentPerformanceRepo.findByAgent(agentId, { limit: 10000 });

    if (timeWindow === 'all') {
      return allRecords;
    }

    const days = timeWindow === '7d' ? 7 : 30;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const cutoffStr = cutoff.toISOString();

    return allRecords.filter(r => r.createdAt >= cutoffStr);
  }

  _computeDirectionAccuracy(resolvedRecords) {
    if (resolvedRecords.length === 0) return 0;
    const correctCalls = resolvedRecords.filter(
      r => r.agentBias === r.signalDirection && r.outcome === 'WIN'
    ).length;
    return correctCalls / resolvedRecords.length;
  }

  _computePnlNormalized(agentId, resolvedRecords, timeWindow) {
    const agentPnl = resolvedRecords.reduce((sum, r) => sum + (r.pnlContribution || 0), 0);

    // Get all agents' PnL for normalization
    const leaderboard = this._getLeaderboardData();
    if (leaderboard.length === 0) {
      return agentPnl > 0 ? 1.0 : 0.0;
    }

    const maxPnl = Math.max(...leaderboard.map(e => e.pnlContribution), agentPnl);
    if (maxPnl <= 0) return 0;

    return Math.max(0, Math.min(1, agentPnl / maxPnl));
  }

  _computeConfidenceCalibration(resolvedRecords) {
    const recordsWithConfidence = resolvedRecords.filter(r => r.confidenceAtSignal != null);
    if (recordsWithConfidence.length === 0) return 0.5;

    const predictedWinRate = recordsWithConfidence.reduce(
      (sum, r) => sum + (r.confidenceAtSignal / 100), 0
    ) / recordsWithConfidence.length;

    const actualWinRate = recordsWithConfidence.filter(r => r.outcome === 'WIN').length / recordsWithConfidence.length;

    return Math.max(0, 1.0 - Math.abs(predictedWinRate - actualWinRate));
  }

  _computeConsensusAlignment(resolvedRecords) {
    if (resolvedRecords.length === 0) return 0;
    const agreedWithWinner = resolvedRecords.filter(
      r => r.agentBias === r.signalDirection && r.outcome === 'WIN'
    ).length;
    return agreedWithWinner / resolvedRecords.length;
  }

  _getLeaderboardData() {
    try {
      return this.agentMetricsRepo.getLeaderboard('all');
    } catch {
      return [];
    }
  }

  async _computeWeightForWindow(agentId, rewardScore, timeWindow) {
    const leaderboard = this._getLeaderboardData();
    if (leaderboard.length === 0) return 1.0;

    const avgScore = leaderboard.reduce((sum, e) => sum + e.rewardScore, 0) / leaderboard.length;
    if (avgScore === 0) return 1.0;

    const weight = rewardScore / avgScore;
    return Math.max(0.5, Math.min(2.0, weight));
  }
}

export default AgentPerformanceTracker;
