import {fileURLToPath} from 'node:url';
import {createExamRuntime, resolveWorkspace, sessionName} from './runtime.ts';
import {runDecisions} from './decisions.ts';
import {questionTools} from './questions.ts';

export const inject = ['tools', 'systemPrompt'];

const output = {
  schema: {type: 'object', additionalProperties: true},
  render: (_args, value) => [{type: 'text', text: JSON.stringify(value, null, 2)}],
};
const decision = {
  type: 'object',
  properties: {
    kind: {enum: ['follow', 'unfollow', 'ask', 'submit', 'approve', 'ack']},
    item: {type: 'string'},
    question: {type: 'string'},
    step: {type: 'integer', minimum: 1},
    opening: {type: 'boolean'},
    text: {type: 'string'},
    decision: {enum: ['allow', 'reject']},
    select: {type: 'string'},
    answers: {type: 'object', additionalProperties: {type: 'string'}},
  },
  required: ['kind'],
  additionalProperties: false,
};

async function connect(target, signal) {
  const address = new URL(/^\d+$/.test(target) ? 'http://127.0.0.1:' + target : target);
  if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) {
    throw Error('请提供 DSH 的 HTTP 地址或本机端口');
  }
  const timeout = AbortSignal.timeout(5000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let cookie;
  if (address.searchParams.has('token')) {
    const response = await fetch(address, {redirect: 'manual', signal: requestSignal});
    const cookies = response.headers.getSetCookie();
    if (!cookies.length) throw Error('DSH 登录链接未返回认证 Cookie');
    cookie = cookies.map(value => value.split(';', 1)[0]).join('; ');
    await response.body?.cancel();
  }
  const base = address.origin;
  const response = await fetch(base, {redirect: 'manual', signal: requestSignal, headers: cookie ? {cookie} : {}});
  await response.body?.cancel();
  if (!response.ok) throw Error('DSH 连接验证失败（HTTP ' + response.status + '），需要认证时请提供登录链接');
  return {base, cookie};
}

export function apply(ctx) {
  ctx.systemPrompt.section({
    name: 'exam-tools',
    order: 100,
    interpolate: false,
    text: [
      '用 exam_connect 连接考生 DSH，target 填用户提供的登录 URL，可用 default_workspace_path 指定默认考生工作区。',
      '用 exam_new_sessions 批量建立具名会话，或用 exam_attach_sessions 根据 DSH 会话 ID 接入已有会话。exam_list_sessions 查看连接中的会话。',
      '用 exam_decide 的 items 提交决策，键是具名会话名，值是带 kind 的对象。ask 可用 opening: true 发定稿开场白，用 question 发题，用 step 发定稿追问，用 text 发自由消息。',
      '省略 items 可等待下一批待办。每项回执的 session 是会话名，id 是待办 ID。submit、approve 和 ack 的 item 填该 ID。submit 可用 answers 按具体问题 ID 填写答案，approve 的 decision 填 allow 或 reject。',
      '同一批决策并行投递。同一会话有多个澄清待办时，可用数组分别回答。完成待办可用 ack 确认，或在下一次 ask 中带上该待办 ID。',
      '成功发题或回应后自动关注会话。用 unfollow 取消关注，用 follow 接收已有会话的后续待办。',
    ].join('\n'),
  });
  const questions = questionTools(fileURLToPath(new URL('../../../../../exam/', import.meta.url)));
  const connections = new Map();
  const attempts = new Map();
  const examinerSession = exec => {
    const id = exec?.agent?.session?.id;
    if (!id) throw Error('无法识别考官会话');
    return id;
  };
  ctx.effect(() => () => {
    for (const {runtime} of connections.values()) runtime.close();
    connections.clear();
    attempts.clear();
  });
  async function request(method, path, session, payload, exec) {
    exec?.signal?.throwIfAborted();
    const connection = connections.get(examinerSession(exec));
    if (!connection) throw Error('请先用 exam_connect 连接目标 DSH');
    const {code, body} = await connection.runtime.dispatch(method, path, session, payload, exec?.signal);
    if (code >= 400 || body.error) throw Error(body.error ?? 'HTTP ' + code);
    return body;
  }

  const tools = [{
    name: 'exam_connect',
    timeoutMs: 10_000,
    description: '为当前考官会话连接目标 DSH。target 可以是本机端口、HTTP 地址或带 token 的 DSH 登录链接。default_workspace_path 可指定默认考生工作区。',
    parameters: {
      type: 'object',
      properties: {target: {type: 'string'}, default_workspace_path: {type: 'string'}},
      required: ['target'],
      additionalProperties: false,
    },
    output,
    async execute({target, default_workspace_path}, exec) {
      const id = examinerSession(exec);
      const defaultCwd = default_workspace_path === undefined ? undefined : resolveWorkspace(default_workspace_path);
      const attempt = Symbol();
      attempts.set(id, attempt);
      try {
        const credentials = await connect(target, exec?.signal);
        if (attempts.get(id) !== attempt) throw Error('连接请求已被替换');
        const previous = connections.get(id);
        const runtime = createExamRuntime({defaultCwd, loadState: () => credentials});
        connections.set(id, {runtime, defaultCwd});
        previous?.runtime.close();
        return {base: credentials.base, default_workspace_path: defaultCwd};
      } finally {
        if (attempts.get(id) === attempt) attempts.delete(id);
      }
    },
  }, {
    name: 'exam_list_sessions',
    description: '列出当前考官会话管理的具名考生会话及其关注状态。',
    parameters: {type: 'object', properties: {}, additionalProperties: false},
    output,
    execute(_args, exec) {
      return request('GET', '/sessions', undefined, undefined, exec);
    },
  }, {
    name: 'exam_decide',
    timeoutMs: 185_000,
    description: '提交决策并等待受关注会话的待办。items 以具名会话名为键。同一会话的多条澄清可用数组，每条指定各自的 item ID。省略 items 表示等待。',
    parameters: {
      type: 'object',
      properties: {
        items: {type: 'object', additionalProperties: {anyOf: [decision, {type: 'array', items: decision, minItems: 1}]}},
        timeout: {type: 'number', minimum: 0, maximum: 180},
      },
      additionalProperties: false,
    },
    output,
    execute({items = {}, timeout = 180}, exec) {
      if (!Number.isFinite(timeout) || timeout < 0 || timeout > 180) throw Error('timeout 须在 0 至 180 秒之间');
      const decisions = Object.entries(items).flatMap(([session, value]) =>
        (Array.isArray(value) ? value : [value]).map(({kind, ...fields}) => ({...fields, session, action: kind})));
      return runDecisions({
        decisions, timeout, questions,
        request: (method, path, session, payload) => request(method, path, session, payload, exec),
      });
    },
  }, {
    name: 'exam_attach_sessions',
    timeoutMs: 15_000,
    description: '按具名会话名和 DSH 会话 ID 接入既有考生会话。',
    parameters: {
      type: 'object',
      properties: {sessions: {type: 'object', minProperties: 1, additionalProperties: {type: 'string'}}},
      required: ['sessions'],
      additionalProperties: false,
    },
    output,
    async execute({sessions}, exec) {
      const entries = Object.entries(sessions);
      entries.forEach(([name]) => sessionName(name));
      const outcomes = await Promise.allSettled(entries.map(([name, sessionId]) =>
        request('POST', '/attach', name, {sessionId}, exec)));
      return {sessions: outcomes.map((outcome, index) => outcome.status === 'fulfilled'
        ? outcome.value
        : {name: entries[index][0], error: outcome.reason.message})};
    },
  }, {
    name: 'exam_new_sessions',
    timeoutMs: 15_000,
    description: '在指定工作区并行创建多个具名考生会话。创建后可用 exam_decide 投递开场白或题目。',
    parameters: {
      type: 'object',
      properties: {
        cwd: {type: 'string'},
        names: {type: 'array', minItems: 1, uniqueItems: true, items: {type: 'string'}},
      },
      required: ['names'],
      additionalProperties: false,
    },
    output,
    async execute({cwd, names}, exec) {
      const connection = connections.get(examinerSession(exec));
      if (!connection) throw Error('请先用 exam_connect 连接目标 DSH');
      const directory = resolveWorkspace(cwd ?? connection.defaultCwd);
      if (!Array.isArray(names) || !names.length || new Set(names).size !== names.length) throw Error('names 须包含互异的会话名');
      names.forEach(sessionName);
      const outcomes = await Promise.allSettled(names.map(name =>
        request('POST', '/new-session', name, {cwd: directory}, exec)));
      return {sessions: outcomes.map((outcome, index) => outcome.status === 'fulfilled'
        ? {name: names[index], ...outcome.value}
        : {name: names[index], error: outcome.reason.message})};
    },
  }];
  for (const tool of tools) {
    const dispose = ctx.tools.register(tool);
    if (typeof dispose === 'function') ctx.effect(() => dispose);
  }
}
