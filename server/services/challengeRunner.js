// Challenge Runner — runs daily at market close (3:30 PM IST)
// Evaluates all agents' predictions from that day against actual market outcomes
// Validates: Requirements 5.5, 5.6

import logger from '../utils/logger.js';

/** All agent IDs that participate in challenge rounds */
const ALL_AGENT_IDS = [
  'claude', 'gpt4o', 'gemini', 'grok', 'perplexity',
  'momentum', 'meanrev', 'oiwatch', 'pcr', 'vix', 'ivcrush',
];

class ChallengeRunner {
  /**
   * @param {Object} deps
   * @param {Object} deps.agentPerformanceTracker
   * @param {Object} deps.agentPerformanceRepo
   * @param {Object} deps.agentMetricsRepo
   * @param {Object} deps.challengeRoundRepo
   * @param {Object} deps.signalRepo
   */
  constructor({ agentPerformanceTracker, agentPerformanceRepo, agentMetricsRepo, challengeRoundRepo, signalRepo }) {
    this._agentPerformanceTracker = agentPerformanceTracker;
    this._agentPerformanceRepo = agentPerformanceRepo;
    this._agentMetricsRepo = agentMetricsRepo;
    this._challengeRoundRepo = challengeRoundRepo;
    this._signalRepo = signalRepo;
    this._lastRunDate = null;
  }

  /**
   * Run the challenge round if it's due (3:30 PM IST and hasn't run today).
   * Called by the scheduler every 60s during market hours.
   */
  async runIfDue() {
    const now = new Date();
    // Convert to IST
    const utcMs = now.getTime() + now.getTimezoneOffset() * 60_000;
    const istMs = utcMs + 5.5 * 60 * 60_000;
    const ist = new Date(istMs);

    const hours = ist.getHours();
    const minutes = ist.getMinutes();
    const todayDate = ist.toISOString().split('T')[0];

    // Run at 3:30 PM IST (15:30) — check within a 2-minute window
    if (hours === 15 && minutes >= 30 && minutes <= 31) {
      if (this._lastRunDate === todayDate) {
        return; // Already ran today
      }
      this._lastRunDate = todayDate;
      await this.runRound(todayDate);
    }
  }

  /**
   * Execute a challenge round for a given date.
   * @param {string} roundDate - YYYY-MM-DD format
   */
  async runRound(roundDate) {
    logger.info({ message: `Running challenge round for ${roundDate}` });

    try {
      const results = {};

      for (const agentId of ALL_AGENT_IDS) {
        try {
          // Get today's contributions for this agent
          const records = this._agentPerformanceRepo.findByAgent(agentId, { limit: 50 });
          const todayRecords = records.filter(r => r.createdAt && r.createdAt.startsWith(roundDate));
          const resolvedToday = todayRecords.filter(r => r.outcome != null);

          const totalToday = todayRecords.length;
          const wins = resolvedToday.filter(r => r.outcome === 'WIN').length;
          const losses = resolvedToday.filter(r => r.outcome === 'LOSS').length;
          const accuracy = resolvedToday.length > 0 ? wins / resolvedToday.length : null;
          const pnl = resolvedToday.reduce((sum, r) => sum + (r.pnlContribution || 0), 0);

          // Compute reward score
          const rewardScore = await this._agentPerformanceTracker.computeRewardScore(agentId, 'all');
          const weight = await this._agentPerformanceTracker.getPerformanceWeight(agentId);

          results[agentId] = {
            totalSignals: totalToday,
            resolvedSignals: resolvedToday.length,
            wins,
            losses,
            accuracy,
            pnl,
            rewardScore,
            performanceWeight: weight,
          };
        } catch (err) {
          logger.warn({ message: `Challenge round: failed to evaluate ${agentId}`, error: err.message });
          results[agentId] = { error: err.message };
        }
      }

      // Store round results
      this._challengeRoundRepo.create({
        roundDate,
        results,
      });

      logger.info({ message: `Challenge round completed for ${roundDate}`, agentCount: ALL_AGENT_IDS.length });
    } catch (err) {
      logger.error({ message: `Challenge round failed for ${roundDate}`, error: err.message });
    }
  }
}

export { ChallengeRunner, ALL_AGENT_IDS };
export default ChallengeRunner;
