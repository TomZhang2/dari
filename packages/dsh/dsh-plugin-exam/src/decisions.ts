import {sessionName} from './runtime.ts';

const actions = new Map([
  ['Advance', 'advance'], ['AnswerClarificationRequest', 'clarify'],
  ['Approve', 'approve'], ['Follow', 'follow'], ['Unfollow', 'unfollow'],
]);

export async function runDecisions({items, timeout, request, wait}) {
  const requests = Object.entries(items).map(([session, value]) => {
    sessionName(session);
    const {kind, item_id, items: answers, advance, decision} = value as {
      kind: string; item_id?: string | null; items?: unknown; advance?: boolean; decision?: string;
    };
    const action = actions.get(kind);
    if (!action) throw Error('未知决策：' + kind);
    return {session, kind, action, payload: {defer: true, itemId: item_id, items: answers, advance, decision: decision?.toLowerCase()}};
  });
  const results = await Promise.all(requests.map(async ({session, kind, action, payload}) => {
    try {
      const body = await request('POST', '/' + action, session, payload);
      return {session_name: session, kind, status: 'accepted', ...body?.progress};
    } catch (error) {
      return {session_name: session, kind, status: 'failed', error: error.message};
    }
  }));
  const failed = results.some(result => result.status === 'failed');
  const next = await wait(failed ? 0 : timeout);
  if (failed) return {...next, status: 'failed', decisions: results};
  return results.length ? {...next, decisions: results} : next;
}
