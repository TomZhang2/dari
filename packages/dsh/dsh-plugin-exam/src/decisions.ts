import {sessionName} from './runtime.ts';

export async function runDecisions({decisions = [], timeout = 180, request, questions}) {
  if (!Array.isArray(decisions)) throw Error('决策必须是数组');
  if (!Number.isFinite(timeout) || timeout < 0) throw Error('等待时长必须为非负秒数');
  const {composeAsk, questionId, questionFile} = questions;
  const submittedBySession = new Map();
  const requests = decisions.map(command => {
    const {action, session, item, text = '', select, decision, answers} = command;
    if (!['follow', 'unfollow', 'ask', 'submit', 'approve', 'ack'].includes(action)) throw Error('未知决策：' + action);
    sessionName(session);
    if (['submit', 'approve', 'ack'].includes(action) && typeof item !== 'string') throw Error('需要 item 指定待办 ID');
    const previous = submittedBySession.get(session);
    if (previous && (action !== 'submit' || !previous.clarifications || previous.items.has(item))) {
      throw Error('同一会话在一批中只能提交一项决策，或回答多个不同的澄清待办：' + session);
    }
    if (previous) previous.items.add(item);
    else submittedBySession.set(session, {clarifications: action === 'submit', items: new Set([item])});
    if (action === 'submit' && !text && select === undefined && answers === undefined) throw Error('submit 需要 text、select 或 answers');
    if (answers !== undefined && (text || select !== undefined)) throw Error('answers 与 text、select 互斥');
    if (action === 'approve' && !['allow', 'reject'].includes(decision)) throw Error('approve 需要 allow 或 reject');
    const prompt = action === 'ask' ? composeAsk(command) ?? text : text;
    if (action === 'ask' && !prompt.trim()) throw Error('ask 需要题号或文本');
    const payload = {defer: true, itemId: item, text: prompt, select, decision, answers,
      questionId: command.question ? questionId(questionFile(String(command.question))) : undefined};
    return {session, action, payload};
  });
  const results = await Promise.all(requests.map(async ({session, action, payload}) => {
    try {
      await request('POST', '/' + action, session, payload);
      return {session, action, status: 'accepted'};
    } catch (error) {
      return {session, action, status: 'failed', error: error.message};
    }
  }));
  if (results.some(result => result.status === 'failed')) return {status: 'failed', decisions: results};
  const next = await request('GET', '/next?' + new URLSearchParams({timeout: String(timeout)}));
  return results.length ? {...next, decisions: results} : next;
}
