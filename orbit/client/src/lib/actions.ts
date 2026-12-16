/** Shared user actions (thin wrappers over store + REST with optimistic UI). */
import type { Approval, Device, HelperAction, Reminder, RunSheetItem } from '../../../shared/protocol.ts';
import { store } from './store.svelte.ts';
import { router } from './router.svelte.ts';

export const DESTRUCTIVE_KINDS = new Set<Approval['kind']>(['delete', 'run_on_device']);

export async function decide(a: Approval, decision: 'approve' | 'reject', editedText?: string) {
  const edited = editedText !== undefined && editedText !== a.editableText ? editedText : undefined;
  const res = await store.optimistic(
    'approvals',
    a.id,
    { state: decision === 'approve' ? 'approved' : 'rejected', decidedAt: new Date().toISOString(), ...(edited !== undefined ? { editableText: edited } : {}) },
    () => store.api<Approval>('POST', `/approvals/${a.id}/decide`, { decision, ...(edited !== undefined ? { editedText: edited } : {}) }),
    decision === 'approve' ? 'Could not approve' : 'Could not reject',
  );
  if (res) store.toast(decision === 'approve' ? 'success' : 'info', decision === 'approve' ? `Approved · ${a.title}` : `Rejected · ${a.title}`);
  return res;
}

export function toggleReminder(r: Reminder) {
  const done = !r.done;
  return store.optimistic('reminders', r.id, { done }, () => store.api<Reminder>('PATCH', `/reminders/${r.id}`, { done }), 'Could not update reminder');
}

export function patchRun(item: RunSheetItem, patch: Partial<RunSheetItem>) {
  return store.optimistic('runsheet', item.id, patch, () => store.api<RunSheetItem>('PATCH', `/runsheet/${item.id}`, patch), 'Could not update run-sheet');
}

export async function deviceAction(d: Device, action: HelperAction, args: Record<string, unknown> = {}) {
  try {
    const res = await store.api<{ requestId?: string } | Approval>('POST', `/devices/${d.id}/action`, { action, args });
    if (res && 'kind' in res) {
      store.put('approvals', res);
      store.toast('info', 'Sent for approval', { label: 'Review', run: () => router.go('/approvals/' + res.id) });
    } else store.toast('success', `Sent to ${d.name}`);
    return res;
  } catch (e) {
    store.toast('urgent', (e as Error).message);
    return undefined;
  }
}

export function markRead(ids: string[]) {
  for (const id of ids) {
    const m = store.get('inbox', id);
    if (m && !m.read) void store.optimistic('inbox', id, { read: true }, () => store.api('PATCH', `/inbox/${id}`, { read: true }), 'Could not mark read');
  }
}
