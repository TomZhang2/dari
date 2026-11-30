import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function rpc(state, method: string, body: object, signal?: AbortSignal) {
  const res = await fetch(`${state.base}/api/${method}`, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', cookie: state.cookie ?? '' },
    body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload: { args: { request: body } } }),
  });
  if (res.status === 401) throw new Error('401 未认证');
  const json = JSON.parse(await res.text());
  if (!json.result?.ok) throw new Error(`${method}: ${json.result?.error?.code ?? 'unknown'} ${json.result?.error?.message ?? ''}`);
  return json.result.value;
}

const textOf = (ev) => {
  const content = ev?.data?.message?.content ?? ev?.data?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter((p) => p?.type === 'text').map((p) => p.text).join('');
  return '';
};

function findQuestions(node) {
  const queue = [node];
  while (queue.length) {
    const item = queue.shift();
    if (!item || typeof item !== 'object') continue;
    if (Array.isArray(item.questions) && item.questions.length && item.questions[0]?.id) return item.questions;
    for (const value of Object.values(item)) if (value && typeof value === 'object') queue.push(value);
  }
  return undefined;
}

// 审批是「带固定动作的阻塞请求」：客户端监听 approval/request，返回审批结论字符串。
// 结论词表由宿主定义：allowed-once / rejected（另有 cancelled、unavailable 用于异常路径）。
function findApproval(node) {
  const queue = [node];
  while (queue.length) {
    const item = queue.shift();
    if (!item || typeof item !== 'object') continue;
    if (item.toolName) {
      return {
        toolName: String(item.toolName),
        callId: item.callId ?? null,
        reason: item.reason ?? item.displayReason ?? '',
      };
    }
    for (const value of Object.values(item)) if (value && typeof value === 'object') queue.push(value);
  }
  return undefined;
}

// 交给调用方看的形状：只暴露「是什么、要我决定什么」，不带投递用的内部字段。
function publicItem(item) {
  if (item.kind === 'question') return { kind: 'question', questions: item.questions };
  return { kind: 'approval', toolName: item.toolName, reason: item.reason };
}

// ── 服务 ───────────────────────────────────────────────────────────────────────

function sessionHandler(state, cwd, loadState) {
  // 状态机：none → idle → running → pending → running → idle
  let sessionId = state.sessionId;
  let phase = state.phase ?? (sessionId ? 'running' : 'none');
  // 所有阻塞型交互（澄清、审批）统一进这个队列，由考官逐条决定，工具不预设立场。
  const pendingInputs = [];
  const offered = new Map();
  let seqAtTurnStart = state.seqAtTurnStart ?? -1;
  let lastReply = '';
  let completed;
  let question = state.question ?? null;
  const answering = new Set();
  let lastReconcile = -Infinity;
  let reconciliation;
  let sendingPrompt = false;
  let recovering = false;
  let inputRevision = 0;
  let generation = 0;
  // 事件流必须能自愈：DSH 重启会关掉旧的 WebSocket，不重连就再也收不到澄清请求。
  let ws;
  let stopping = false;
  const onFrame = (socket, message) => {
    if (socket !== ws) return;
    let frame;
    try { frame = JSON.parse(String(message.data)); } catch { return; }
    const value = frame?.value;
    if (!value) return;
    if (value.type === 'ready') {
      socket.clientId = value.clientId;
      return;
    }
    if (value.type === 'cancel') {
      const index = pendingInputs.findIndex(item => item.eventId === value.eventId);
      if (index >= 0) pendingInputs.splice(index, 1);
      if (phase === 'pending' && !pendingInputs.length) phase = 'running';
      return;
    }
    if (value.type !== 'waterfall' || phase === 'idle' || !sessionId || !socket.clientId ||
        String(value.agentId ?? value.request?.agentId) !== sessionId) return;
    let details;
    if (value.event === 'user-questions/request') {
      const questions = findQuestions(value.request);
      if (questions) details = { kind: 'question', questions };
    } else if (value.event === 'approval/request') {
      const view = findApproval(value.request);
      if (view) details = { kind: 'approval', ...view };
    }
    if (!details) return;
    const existing = pendingInputs.find(item => item.eventId === value.eventId);
    if (existing) Object.assign(existing, details, { clientId: socket.clientId });
    else pendingInputs.push({ ...details, eventId: value.eventId, clientId: socket.clientId });
    inputRevision += 1;
    recovering = false;
    phase = 'pending';
  };
  const openEvents = () => {
    if (stopping) return;
    // 每次重连都重新读 state：run-tester 可能已换过 Cookie。
    const fresh = loadState();
    const socket = new (WebSocket as unknown as new (url: string, options: {headers: Record<string, string>}) => WebSocket & {clientId?: string})(`${fresh.base.replace(/^http/, 'ws')}/api/remote.mux`, { headers: { cookie: fresh.cookie ?? '' } });
    ws = socket;
    socket.addEventListener('open', () => socket.send(JSON.stringify({ type: 'open', streamId: randomUUID(), endpoint: '$events', payload: { args: {} } })));
    socket.addEventListener('message', message => onFrame(socket, message));
    socket.addEventListener('error', () => { try { socket.close(); } catch {} });
    socket.addEventListener('close', () => {
      if (socket !== ws) return;
      ws = undefined;
      pendingInputs.length = 0;
      if (phase === 'pending') {
        phase = 'running';
        recovering = true;
      }
      if (!stopping) setTimeout(openEvents, 1000);
    });
  };
  openEvents();

  async function reconcile(timeoutMs) {
    if (reconciliation) return reconciliation;
    const currentGeneration = generation;
    const observedInputRevision = inputRevision;
    lastReconcile = performance.now();
    reconciliation = (async () => {
      const result = await rpc(loadState(), 'session/wait', {
        sessionId, afterSeq: seqAtTurnStart, timeoutMs, maxMessages: 20,
      }, AbortSignal.timeout(timeoutMs + 3000));
      if (currentGeneration !== generation) return;
      if (result.reason === 'idle' && observedInputRevision === inputRevision && !result.state.queue?.length &&
          result.state.cursor > seqAtTurnStart) {
        pendingInputs.length = 0;
        recovering = false;
        phase = 'idle';
        lastReply = result.output.records.map(record => textOf(record.event)).find(Boolean) ?? '';
        if (seqAtTurnStart >= 0 && state.acknowledged !== JSON.stringify([sessionId, seqAtTurnStart])) completed = {kind: 'completed', id: JSON.stringify([sessionId, seqAtTurnStart]), reply: lastReply};
      } else if (result.reason === 'input-required' && !pendingInputs.length) {
        recovering = true;
        ws?.close();
      }
    })();
    try { await reconciliation; } finally { reconciliation = undefined; }
  }

  async function waitSettled(timeoutMs) {
    const deadline = performance.now() + timeoutMs;
    const currentGeneration = generation;
    for (;;) {
      if (currentGeneration !== generation) return { status: 'aborted' };
      if (pendingInputs.length) {
        for (const item of pendingInputs) {
          if (!pendingInputs.some(candidate => candidate.eventId === offered.get(item.kind))) offered.set(item.kind, item.eventId);
        }
        const items = pendingInputs.filter(item => offered.get(item.kind) === item.eventId);
        return { status: 'pending', items: items.map(publicItem) };
      }
      if (phase === 'idle') return { status: 'done', reply: lastReply };
      if (!sessionId) throw Error('还没有会话，先 new-session');
      const remaining = deadline - performance.now();
      if (remaining <= 0) {
        if (recovering) throw Error('宿主仍在等待介入，待办详情尚未恢复，可用 wait 重试');
        return { status: 'waiting' };
      }
      if (!sendingPrompt && performance.now() - lastReconcile >= 10_000) {
        await reconcile(Math.ceil(Math.min(1000, remaining)));
      } else {
        await sleep(Math.min(250, remaining));
      }
    }
  }

  const answerPending = async (item, text, select, byQuestion) => {
    if (!item) throw new Error('当前没有待澄清的问题');
    const currentGeneration = generation;
    const { eventId, clientId, questions } = item;
    const labelsOf = (q) => (q.options ?? []).map((o) => o.label ?? String(o));
    const pick = (q, choice) => {
      const labels = labelsOf(q);
      const picked = String(choice).split(/[,，]/).map((s) => s.trim()).filter(Boolean).map((part) => {
        const hit = /^\d+$/.test(part) ? labels[Number(part) - 1] : labels.find((l) => l === part) ?? labels.find((l) => l.includes(part));
        if (!hit) throw new Error(`没有匹配的选项：${part}；可选 ${labels.join(' / ')}`);
        return hit;
      });
      if (!q.multiSelect && picked.length > 1) throw new Error(`该问题只能选一个：${labels.join(' / ')}`);
      return picked;
    };
    // 多问题：--select / 文本用分号按问题顺序分段；只有一个问题时整段不拆。
    const partsOf = (value) => {
      const raw = String(value ?? '');
      if (questions.length <= 1) return [raw];
      return raw.split(/[;；]/).map((s) => s.trim());
    };
    let answers;
    if (byQuestion !== undefined) {
      if (!byQuestion || typeof byQuestion !== 'object' || Array.isArray(byQuestion) ||
          Object.keys(byQuestion).length !== questions.length ||
          questions.some(q => !Object.hasOwn(byQuestion, q.id) || typeof byQuestion[q.id] !== 'string')) {
        throw Error('answers 必须按问题 ID 为待办中的每个问题提供文本');
      }
      answers = questions.map(q => ({id: q.id, selected: [], custom: byQuestion[q.id]}));
    } else {
      const parts = select !== undefined ? partsOf(select) : partsOf(text);
      if (parts.length > questions.length) throw new Error(`给了 ${parts.length} 段，本轮只有 ${questions.length} 个问题`);
      answers = questions.map((q, index) => {
        const part = parts[index];
        if (select !== undefined) return { id: q.id, selected: part ? pick(q, part) : [] };
        return { id: q.id, selected: [], custom: part ?? '' };
      });
    }
    const res = await fetch(`${loadState().base}/api/$events/result`, {
      signal: AbortSignal.timeout(5000),
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: loadState().cookie ?? '' },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: '$events/result', payload: { args: { clientId, eventId, outcome: { kind: 'result', value: { answers } } } } }),
    });
    const raw = await res.text().catch(() => '');
    let body;
    try { body = JSON.parse(raw); } catch { body = undefined; }
    if (!res.ok || body?.result?.ok !== true) {
      throw new Error(`回答未被接受（HTTP ${res.status}）：${(body?.result?.error?.message ?? raw).slice(0, 200)}`);
    }
    const index = pendingInputs.indexOf(item);
    if (currentGeneration !== generation) throw Error('会话已更换');
    if (index >= 0) pendingInputs.splice(index, 1);
    offered.delete(item.kind);
    lastReconcile = -Infinity;
    phase = pendingInputs.some((i) => i.kind === 'question') ? 'pending' : 'running';
  };

  // 审批结论就是宿主 answerer 的返回值：把字符串作为事件结果回投。
  async function answerApproval(item, decision) {
    if (decision !== 'allow' && decision !== 'reject') throw new Error('approve 需要 allow 或 reject');
    if (!item) throw new Error('当前没有待审批的请求');
    const currentGeneration = generation;
    const { eventId, clientId } = item;
    const value = decision === 'allow' ? 'allowed-once' : 'rejected';
    const res = await fetch(`${loadState().base}/api/$events/result`, {
      signal: AbortSignal.timeout(5000),
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: loadState().cookie ?? '' },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: '$events/result', payload: { args: { clientId, eventId, outcome: { kind: 'result', value } } } }),
    });
    const text = await res.text().catch(() => '');
    // 检查宿主 RPC 的响应状态。
    let body;
    try { body = JSON.parse(text); } catch { body = undefined; }
    if (!res.ok || body?.result?.ok !== true) {
      throw new Error(`审批未被接受（HTTP ${res.status}）：${(body?.result?.error?.message ?? text).slice(0, 200)}`);
    }
    const index = pendingInputs.indexOf(item);
    if (currentGeneration !== generation) throw Error('会话已更换');
    if (index >= 0) pendingInputs.splice(index, 1);
    offered.delete(item.kind);
    lastReconcile = -Infinity;
  }

  function nextItems() {
    const pending = pendingInputs.filter(item => !answering.has(item));
    if (pending.length) {
      const presented = new Set();
      return pending.map(item => {
        if (!presented.has(item.kind)) offered.set(item.kind, item.eventId);
        presented.add(item.kind);
        return {...publicItem(item), id: String(item.eventId), question};
      });
    }
    if (completed) return [{...completed, question}];
    if (phase === 'running' && !sendingPrompt && !answering.size && performance.now() - lastReconcile >= 10_000) {
      void reconcile(1000).catch(() => {});
    }
    return [];
  }

  async function answer(kind, itemId, sendAnswer) {
    const item = pendingInputs.find(candidate => candidate.kind === kind &&
      (itemId === undefined ? candidate.eventId === offered.get(kind) : String(candidate.eventId) === itemId));
    if (!item) throw Error('待办已失效或尚未呈现');
    if (answering.has(item)) throw Error('正在投递这项决策');
    answering.add(item);
    try { await sendAnswer(item); } finally { answering.delete(item); }
  }

  let creating = false;
  const handle = async (method: string, path: string, payload = {}) => {
    const send = (code, body) => ({code, body});
    const read = callback => callback(payload);
    const finish = async (defer, timeoutSeconds) => send(200, defer
      ? {status: 'accepted'}
      : await waitSettled(Math.max(5, Number(timeoutSeconds ?? 180)) * 1000));

    if (method === 'POST' && path === '/ack') {
      return read(({itemId}) => {
        if (!completed || itemId !== completed.id) return send(409, {error: '完成待办已失效'});
        completed = undefined;
        return send(200, {status: 'accepted'});
      });
    }

    if (method === 'GET' && path === '/state') return send(200, { sessionId: sessionId ?? null, cwd, phase, pending: pendingInputs.map(publicItem) });

    if (method === 'POST' && path === '/approve') {
      return read(async ({ decision, timeoutSeconds, defer, itemId }) => {
        try {
          if (decision !== 'allow' && decision !== 'reject') return send(400, { error: 'approve 需要 allow 或 reject' });
          await answer('approval', itemId, item => answerApproval(item, decision));
          return await finish(defer, timeoutSeconds);
        } catch (error) { return send(409, { error: String(error?.message ?? error) }); }
      });
    }

    if (method === 'POST' && path === '/new-session') {
      return read(async ({ cwd: requestedCwd }) => {
        if (creating) return send(409, {error: '正在创建会话'});
        creating = true;
        try {
          const directory = requestedCwd === undefined ? cwd : resolveWorkspace(requestedCwd);

          const created = await rpc(loadState(), 'session/create', { cwd: directory, agentPreset: 'dari' }, AbortSignal.timeout(5000));
          cwd = directory;
          sessionId = created.sessionId;          // 放弃旧会话
          generation += 1;                        // 旧一轮的等待一并作废
          offered.clear();
          pendingInputs.length = 0; phase = 'idle'; seqAtTurnStart = -1; lastReply = '';
          completed = undefined; question = null;
          recovering = false; lastReconcile = -Infinity;
          return send(200, { sessionId, cwd });
        } catch (error) { return send(409, { error: String(error?.message ?? error) }); }
        finally { creating = false; }
      });
    }

    if (method === 'POST' && path === '/ask') {
      return read(async ({ text, timeoutSeconds, defer, itemId, questionId }) => {
        try {
          if (!sessionId) throw new Error('还没有会话；先 new-session');
          const previousGeneration = generation;
          if (phase === 'running' && !pendingInputs.length && !sendingPrompt) await reconcile(1000);
          if (previousGeneration !== generation) throw Error('会话或轮次已更换');
          if (phase !== 'idle' || sendingPrompt || pendingInputs.length) {
            const blocked = pendingInputs.length
              ? pendingInputs.map(i => i.kind === 'approval' ? `等待审批 ${i.toolName}` : '等待澄清').join(' / ')
              : '考生作答中';
            throw new Error(`当前不能发问（${blocked}）`);
          }
          if (!text?.trim()) throw new Error('ask 需要文本');
          if (itemId !== undefined && itemId !== completed?.id) throw Error('完成待办已失效');
          const currentGeneration = ++generation;
          const target = sessionId;
          sendingPrompt = true;
          try {
            const view = await rpc(loadState(), 'session/state', { sessionId: target }, AbortSignal.timeout(5000));
            if (currentGeneration !== generation) throw Error('会话已更换');
            if (view.running || view.queue?.length || view.pendingInput.length) {
              phase = 'running';
              throw Error('当前会话仍有活动，请用 wait 查看');
            }
            completed = undefined;
            question = questionId ?? text.match(/^任务 ([A-Z0-9]+-\d+)：/)?.[1] ?? null;
            seqAtTurnStart = view.cursor;
            phase = 'running';
            lastReply = '';
            lastReconcile = -Infinity;
            await rpc(loadState(), 'session/prompt', { requestId: randomUUID(), sessionId: target, mode: 'queue', content: [{ type: 'text', text }], clientTimeZone: 'Asia/Shanghai' }, AbortSignal.timeout(5000));
            if (currentGeneration !== generation) throw Error('会话已更换');
          } finally {
            sendingPrompt = false;
          }
          return await finish(defer, timeoutSeconds);
        } catch (error) { return send(409, { error: String(error?.message ?? error) }); }
      });
    }

    if (method === 'POST' && path === '/submit') {
      return read(async ({ text, select, answers, timeoutSeconds, defer, itemId }) => {
        try {
          if (!pendingInputs.some((i) => i.kind === 'question')) {
            const blocked = pendingInputs.some((i) => i.kind === 'approval') ? '等待审批' : phase === 'running' ? '考生作答中' : '等待发问';
            throw new Error(`当前没有待澄清的问题（${blocked}）`);
          }
          await answer('question', itemId, item => answerPending(item, text ?? '', select, answers));
          return await finish(defer, timeoutSeconds);
        } catch (error) { return send(409, { error: String(error?.message ?? error) }); }
      });
    }

    if (method === 'POST' && path === '/wait') {
      return read(async ({ timeoutSeconds }) => {
        try { return send(200, await waitSettled(Math.max(5, Number(timeoutSeconds ?? 180)) * 1000)); }
        catch (error) { return send(500, { error: String(error?.message ?? error) }); }
      });
    }

    return send(404, { error: 'not found' });
  };
  return {handle, nextItems, created: () => Boolean(sessionId), id: () => sessionId, close() { stopping = true; ws?.close(); }};
}

export function resolveWorkspace(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim()) throw Error('--cwd 需要工作区路径');
  return resolve(cwd);
}

export function sessionName(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name)) {
    throw Error('会话名须为 1–64 个字母、数字、下划线或连字符，且以字母或数字开头');
  }
  return name;
}

export function createExamRuntime({defaultCwd, loadState}: {
  defaultCwd?: string;
  loadState: () => {base: string; cookie?: string};
}) {
  let closed = false;
  const sessions = new Map<string, ReturnType<typeof sessionHandler>>();
  const followed = new Set<string>();

  function getSession(name: string, create = false, initialState?: {cwd?: string; sessionId?: string; phase?: string; seqAtTurnStart?: number}) {
    sessionName(name);
    let session = sessions.get(name);
    if (!create && !session?.created()) throw Error('会话不存在：' + name);
    if (!session) {
      session = sessionHandler(initialState ?? {}, initialState?.cwd ?? defaultCwd, loadState);
      sessions.set(name, session);
    }
    return session;
  }

  async function dispatch(method, request, name, payload: {sessionId?: string; defer?: boolean} = {}, signal?: AbortSignal) {
    const url = new URL(request, 'http://localhost');
    const send = body => ({code: 200, body});
    try {
      if (method === 'POST' && ['/follow', '/unfollow'].includes(url.pathname)) {
        sessionName(name);
        const enabled = url.pathname === '/follow';
        if (enabled) getSession(name);
        if (enabled) followed.add(name);
        else followed.delete(name);
        return send({status: 'accepted'});
      }
      if (method === 'POST' && url.pathname === '/attach') {
        sessionName(name);
        const {sessionId} = payload;
        if (typeof sessionId !== 'string' || !sessionId.trim()) throw Error('需要 DSH 会话 ID');
        const timeout = AbortSignal.timeout(5000);
        const view = await rpc(loadState(), 'session/state', {sessionId}, signal ? AbortSignal.any([signal, timeout]) : timeout);
        if (closed) throw Error('考官连接已关闭');
        if (sessions.has(name)) throw Error('会话名已存在：' + name);
        if ([...sessions.values()].some(session => session.id() === sessionId)) throw Error('该 DSH 会话已接入');
        const cwd = view.cwd ?? view.header?.cwd;
        const phase = view.running || view.queue?.length || view.pendingInput?.length ? 'running' : 'idle';
        getSession(name, true, {sessionId, cwd, phase, seqAtTurnStart: phase === 'running' ? view.cursor : -1});
        return send({name, sessionId, cwd, phase});
      }
      if (method === 'GET' && url.pathname === '/sessions') {
        const entries = await Promise.all([...sessions].filter(([, session]) => session.created()).map(async ([name, session]) => {
          const {body} = await session.handle('GET', '/state', {});
          return {name, sessionId: body.sessionId, cwd: body.cwd, phase: body.phase, followed: followed.has(name)};
        }));
        return send({sessions: entries});
      }
      if (method === 'GET' && url.pathname === '/next') {
        const timeout = Number(url.searchParams.get('timeout') ?? 180);
        if (!Number.isFinite(timeout) || timeout < 0) throw Error('等待时长必须为非负秒数');
        const deadline = performance.now() + timeout * 1000;
        const seen = new Set();
        let debounceLimit;
        let quietUntil;
        while (!closed && !signal?.aborted) {
          const items = [...followed].flatMap(session =>
            getSession(session).nextItems().map(item => ({...item, session})));
          const now = performance.now();
          if (items.length) {
            debounceLimit ??= now + 1200;
            for (const item of items) {
              const key = JSON.stringify([item.session, item.kind, item.id]);
              if (!seen.has(key)) {
                seen.add(key);
                quietUntil = now + 400;
              }
            }
            const returnAt = Math.min(quietUntil, debounceLimit);
            if (now >= returnAt) return send({status: 'item', item: items[0], items});
            await sleep(Math.min(100, returnAt - now));
          } else {
            if (!followed.size || now >= deadline) return send({status: 'idle'});
            debounceLimit = undefined;
            seen.clear();
            await sleep(Math.min(100, deadline - now));
          }
        }
        return send({status: 'idle'});
      }
      if (typeof name !== 'string') throw Error('需要具名会话');
      const session = getSession(name, method === 'POST' && request === '/new-session');
      const reply = await session.handle(method, url.pathname, payload);
      if (method === 'POST' && payload.defer === true && reply.body.status === 'accepted') {
        followed.add(name);
      }
      return reply;
    } catch (error) {
      return {code: 400, body: {error: error.message}};
    }
  }

  return {
    dispatch,
    close() {
      closed = true;
      for (const session of sessions.values()) session.close();
    },
  };
}
