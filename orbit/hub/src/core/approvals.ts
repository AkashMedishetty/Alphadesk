import type { Approval, ApprovalKind, ID, Role, User } from '../../../shared/protocol.ts';
import type { ApprovalExecutor, Approvals, Logger, Notify } from '../context.ts';
import { HttpError, errorMessage } from '../util/errors.ts';
import type { SqliteStore } from './store.ts';

export const APPROVAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Kinds only an owner may approve. */
const OWNER_ONLY: ApprovalKind[] = ['agent_session', 'run_on_device'];

export function canDecide(role: Role, kind: ApprovalKind): boolean {
  if (role === 'owner') return true;
  if (role === 'member') return !OWNER_ONLY.includes(kind);
  return false;
}

export interface DecideInput {
  decision: 'approve' | 'reject';
  editedText?: string;
  user: Pick<User, 'id' | 'role'>;
  /** How long to wait for the executor before returning the 'approved' approval (it keeps running). */
  waitMs?: number;
}

export class ApprovalService implements Approvals {
  private executors = new Map<ApprovalKind, ApprovalExecutor>();
  /** In-flight executions, for callers (and tests) that want to await completion. */
  readonly running = new Map<ID, Promise<Approval>>();

  constructor(
    private store: SqliteStore,
    private notify: Notify,
    private log: Logger,
    private now: () => Date = () => new Date(),
  ) {}

  /** `opts.silent` skips the "Approval needed" notice/push (used when the requester approves right away). */
  request(input: Parameters<Approvals['request']>[0], opts: { silent?: boolean } = {}): Approval {
    const approval = this.store.put('approvals', {
      kind: input.kind,
      title: input.title,
      summary: input.summary,
      payload: input.payload,
      editableText: input.editableText,
      state: 'pending',
      requestedBy: input.requestedBy ?? 'agent',
      commandId: input.commandId,
      eventId: input.eventId,
      createdAt: this.now().toISOString(),
    });
    if (input.commandId) {
      const cmd = this.store.get('commands', input.commandId);
      if (cmd && !cmd.approvalIds.includes(approval.id)) {
        this.store.patch('commands', cmd.id, { approvalIds: [...cmd.approvalIds, approval.id] });
      }
    }
    if (opts.silent) return approval;
    this.notify.notice({
      level: 'warn',
      title: `Approval needed: ${approval.title}`,
      body: approval.summary.length > 280 ? approval.summary.slice(0, 279) + '…' : approval.summary,
      href: `/approvals/${approval.id}`,
    });
    return approval;
  }

  registerExecutor(kind: ApprovalKind, exec: ApprovalExecutor): void {
    this.executors.set(kind, exec);
  }

  hasExecutor(kind: ApprovalKind): boolean {
    return this.executors.has(kind);
  }

  /** Human decision. Throws HttpError (404/403/409). Approve runs the executor. */
  async decide(id: ID, input: DecideInput): Promise<Approval> {
    const approval = this.store.get('approvals', id);
    if (!approval) throw new HttpError(404, 'Approval not found');
    if (!canDecide(input.user.role, approval.kind)) {
      throw new HttpError(403, input.user.role === 'viewer' ? 'Viewers cannot decide approvals' : 'Only an owner can approve this');
    }
    if (approval.state !== 'pending') throw new HttpError(409, `Approval is already ${approval.state}`);

    const decidedAt = this.now().toISOString();
    if (input.decision === 'reject') {
      return this.store.patch('approvals', id, { state: 'rejected', decidedAt, decidedBy: input.user.id })!;
    }

    const patch: Partial<Approval> = { state: 'approved', decidedAt, decidedBy: input.user.id };
    if (input.editedText !== undefined) patch.editableText = input.editedText;
    const approved = this.store.patch('approvals', id, patch)!;
    const run = this.execute(approved, input.editedText);
    this.running.set(id, run);
    void run.finally(() => this.running.delete(id));

    const waitMs = input.waitMs ?? 8000;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<Approval>((resolve) => {
      timer = setTimeout(() => resolve(this.store.get('approvals', id) ?? approved), waitMs);
    });
    try {
      return await Promise.race([run, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async execute(approval: Approval, editedText?: string): Promise<Approval> {
    const exec = this.executors.get(approval.kind);
    if (!exec) {
      return this.finish(approval, 'failed', `No executor is registered for "${approval.kind}"`);
    }
    try {
      const result = await exec(approval, editedText);
      return this.finish(approval, 'executed', result);
    } catch (err) {
      this.log.warn(`approval ${approval.id} (${approval.kind}) failed`, { error: errorMessage(err) });
      return this.finish(approval, 'failed', errorMessage(err));
    }
  }

  private finish(approval: Approval, state: 'executed' | 'failed', result: string): Approval {
    const updated = this.store.patch('approvals', approval.id, { state, result }) ?? { ...approval, state, result };
    if (state === 'failed') {
      this.notify.notice({
        level: 'warn',
        title: `Failed: ${approval.title}`,
        body: result,
        href: `/approvals/${approval.id}`,
      });
    }
    return updated;
  }

  /** Marks pending approvals older than the TTL as expired. Returns how many expired. */
  expire(now: Date = this.now()): number {
    const cutoff = now.getTime() - APPROVAL_TTL_MS;
    let n = 0;
    for (const a of this.store.list('approvals', { state: 'pending' })) {
      if (Date.parse(a.createdAt) <= cutoff) {
        this.store.patch('approvals', a.id, { state: 'expired', decidedAt: now.toISOString() });
        n++;
      }
    }
    return n;
  }
}
