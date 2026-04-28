// Sessions routes — list and retrieve analysis sessions
// Validates: Requirements 7.5, 10.7

import { Router } from 'express';
import * as sessionRepo from '../db/repositories/sessionRepo.js';

const router = Router();

/**
 * GET /api/sessions
 * List analysis sessions for the authenticated user with pagination.
 * Query params: page (default 1), pageSize (default 20)
 */
router.get('/', (req, res, next) => {
  try {
    const userId = req.user?.id ?? 1;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.max(1, Math.min(100, parseInt(req.query.pageSize, 10) || 20));

    const result = sessionRepo.findByUser(userId, { page, pageSize });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sessions/:id
 * Get a single analysis session with full agent responses.
 * JSON fields (agent_responses, master_signal, risk_verdict) are already parsed by the repo.
 */
router.get('/:id', (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid session ID' });
    }
    const session = sessionRepo.findById(id);
    res.json(session);
  } catch (err) {
    next(err);
  }
});

export default router;
