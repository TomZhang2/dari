import {mkdir, readFile, realpath} from 'node:fs/promises';
import {isAbsolute, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createExamRuntime, sessionName, waitForItems} from './runtime.ts';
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
  const address = new URL(target);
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

function connectionSchema(kind: string, key: string) {
  return {
    type: 'object',
    properties: {kind: {const: kind}, [key]: key === 'port' ? {type: 'integer', minimum: 1, maximum: 65535} : {type: 'string'}, workspace_dir: {type: 'string'}},
    required: ['kind', key],
    additionalProperties: false,
  };
}

function sessionSchema(field: string, required: boolean) {
  return {
    type: 'object',
    minProperties: 1,
    additionalProperties: {
      type: 'object',
      properties: {connection: {type: 'string'}, [field]: {type: 'string'}},
      required: required ? ['connection', field] : ['connection'],
      additionalProperties: false,
    },
  };
}

function sessionWorkspace(root: string, path: string) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.split(/[\\/]/).includes('..')) {
    throw Error('ws_rpath 须为 workspace_dir 下的相对路径');
  }
  return resolve(root, path);
}

function isLocal(base: string) {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname);
}

async function prepareLocalWorkspace(root: string, cwd: string) {
  await mkdir(root, {recursive: true});
  const actualRoot = await realpath(root);
  let directory = actualRoot;
  for (const part of relative(root, cwd).split('/').filter(Boolean)) {
    const next = join(directory, part);
    await mkdir(next, {recursive: true});
    directory = await realpath(next);
    const offset = relative(actualRoot, directory);
    if (isAbsolute(offset) || offset === '..' || offset.startsWith('../')) {
      throw Error('ws_rpath 指向 workspace_dir 以外');
    }
  }

}

export function apply(ctx) {
  ctx.systemPrompt.section({
    name: 'exam-tools',
    order: 100,
    interpolate: false,
    text: [
      '用 exam_connect 的对象键命名连接。kind 为 local-dsh-port 时填 port，工作区默认是部署目录下的 exam_ws。kind 为 dsh 时填 url，工作区默认是考官工作区下的 .exam-ws。',
      '用 exam_create_sessions 的对象键命名考生会话。每项填 connection，ws_rpath 默认是会话名。显式指定相同的相对路径可共用工作区。会话名在当前考官会话内唯一。',
      '用 exam_attach_sessions 接入已有会话，每项填 connection 和 session_id。exam_list_managed_sessions 查看管理中的会话。',
      '用 exam_decide 的 items 提交决策，键是具名会话名，值是带 kind 的对象。ask 可用 opening: true 发定稿开场白，用 question 发题，用 step 发定稿追问，用 text 发自由消息。',
      '省略 items 可等待下一批待办。每项回执的 session 是会话名，id 是待办 ID。submit、approve 和 ack 的 item 填该 ID。submit 可用 answers 按具体问题 ID 填写答案，approve 的 decision 填 allow 或 reject。',
      '同一批决策并行投递。同一会话有多个澄清待办时，可用数组分别回答。完成待办可用 ack 确认，或在下一次 ask 中带上该待办 ID。',
      '成功发题或回应后自动关注会话。用 unfollow 取消关注，用 follow 接收已有会话的后续待办。',
    ].join('\n'),
  });
  const repository = fileURLToPath(new URL('../../../../../', import.meta.url));
  const questions = questionTools(join(repository, 'exam'));
  type Connection = {runtime: ReturnType<typeof createExamRuntime>; base: string; workspaceDir: string};
  type Examiner = {connections: Map<string, Connection>; sessions: Map<string, string>};
  const examiners = new Map<string, Examiner>();

  function examiner(exec): Examiner {
    const id = exec?.agent?.session?.id;
    if (!id) throw Error('无法识别考官会话');
    let state = examiners.get(id);
    if (!state) {
      state = {connections: new Map(), sessions: new Map()};
      examiners.set(id, state);
    }
    return state;
  }

  ctx.effect(() => () => {
    for (const state of examiners.values()) {
      for (const {runtime} of state.connections.values()) runtime.close();
    }
    examiners.clear();
  });

  async function dispatch(connection: Connection, method: string, path: string, session, payload, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const {code, body} = await connection.runtime.dispatch(method, path, session, payload, signal);
    if (code >= 400 || body.error) throw Error(body.error ?? 'HTTP ' + code);
    return body;
  }

  async function manageSessions(entries, exec, attach: boolean) {
    const state = examiner(exec);
    const requests = Object.entries(entries).map(([name, value]) => {
      const spec = value as {connection: string; ws_rpath?: string; session_id?: string};
      sessionName(name);
      const connection = state.connections.get(spec.connection);
      if (!connection) throw Error('连接不存在：' + spec.connection);
      if (state.sessions.has(name)) throw Error('会话名已存在：' + name);
      const cwd = attach ? undefined : sessionWorkspace(connection.workspaceDir, spec.ws_rpath ?? name);
      return {name, spec, connection, cwd};
    });
    for (const {name, spec} of requests) state.sessions.set(name, spec.connection);
    const sessions = await Promise.all(requests.map(async ({name, spec, connection, cwd}) => {
      try {
        if (cwd && isLocal(connection.base)) await prepareLocalWorkspace(connection.workspaceDir, cwd);
        const result = await dispatch(connection, 'POST', attach ? '/attach' : '/new-session', name,
          attach ? {sessionId: spec.session_id} : {cwd}, exec?.signal);
        return {name, connection: spec.connection, ...result};
      } catch (error) {
        state.sessions.delete(name);
        return {name, connection: spec.connection, error: error.message};
      }
    }));
    return {sessions};
  }

  const tools = [{
    name: 'exam_connect',
    timeoutMs: 10_000,
    description: '建立具名 DSH 连接。本机部署可按端口连接，其他 DSH 可按登录 URL 连接。',
    parameters: {
      type: 'object',
      minProperties: 1,
      additionalProperties: {oneOf: [
        connectionSchema('dsh', 'url'),
        connectionSchema('local-dsh-port', 'port'),
      ]},
    },
    output,
    async execute(entries, exec) {
      const state = examiner(exec);
      const callerWorkspace = exec?.agent?.session?.header?.cwd;
      const requests = Object.entries(entries).map(([name, value]) => {
        sessionName(name);
        if (state.connections.has(name)) throw Error('连接名已存在：' + name);
        const spec = value as {kind: string; url?: string; port?: number; workspace_dir?: string};
        let deployment: string | undefined;
        if (spec.kind === 'local-dsh-port') {
          if (!Number.isInteger(spec.port) || spec.port < 1 || spec.port > 65535) throw Error('port 须为 1 至 65535 的整数');
          deployment = join(repository, '.deploy', String(spec.port));
        } else if (spec.kind !== 'dsh') {
          throw Error('未知连接类型：' + spec.kind);
        }
        const workspaceDir = spec.workspace_dir ?? (deployment ? join(deployment, 'exam_ws') : callerWorkspace && join(callerWorkspace, '.exam-ws'));
        if (typeof workspaceDir !== 'string' || !isAbsolute(workspaceDir)) throw Error('workspace_dir 需要绝对路径');
        return {name, spec, deployment, workspaceDir: resolve(workspaceDir)};
      });
      const connections = await Promise.all(requests.map(async ({name, spec, deployment, workspaceDir}) => {
        try {
          const signal = exec?.signal;
          const url = deployment
            ? (await readFile(join(deployment, 'dsh', 'token'), {encoding: 'utf8', signal})).trim()
            : spec.url;
          if (deployment) {
            const address = URL.parse(url);
            if (!address || !isLocal(address.origin) || Number(address.port) !== spec.port || !address.searchParams.get('token')) {
              throw Error('部署登录 URL 无效或与指定端口不匹配');
            }
          }
          const credentials = await connect(url, signal);
          signal?.throwIfAborted();
          if (state.connections.has(name)) throw Error('连接名已存在：' + name);
          const runtime = createExamRuntime({loadState: () => credentials});
          state.connections.set(name, {runtime, base: credentials.base, workspaceDir});
          return {name, base: credentials.base, workspace_dir: workspaceDir};
        } catch (error) {
          return {name, error: error.message};
        }
      }));
      return {connections};
    },
  }, {
    name: 'exam_list_managed_sessions',
    description: '列出当前考官管理的具名考生会话、所属连接及关注状态。',
    parameters: {type: 'object', properties: {}, additionalProperties: false},
    output,
    async execute(_args, exec) {
      const state = examiner(exec);
      const entries = await Promise.all([...state.connections].map(async ([name, connection]) => {
        const body = await dispatch(connection, 'GET', '/sessions', undefined, undefined, exec?.signal);
        return body.sessions.map(session => ({...session, connection: name}));
      }));
      return {sessions: entries.flat()};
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
      const state = examiner(exec);
      return runDecisions({
        decisions, timeout, questions,
        request(method, path, session, payload) {
          const connection = state.connections.get(state.sessions.get(session));
          if (!connection) throw Error('会话未接入：' + session);
          return dispatch(connection, method, path, session, payload, exec?.signal);
        },
        wait: timeout => waitForItems(timeout, () => {
          const pending = [...state.connections].map(([connection, {runtime}]) => {
            const {active, items} = runtime.pending();
            return {active, items: items.map(item => ({...item, connection}))};
          });
          return {active: pending.some(entry => entry.active), items: pending.flatMap(entry => entry.items)};
        }, exec?.signal),
      });
    },
  }, {
    name: 'exam_attach_sessions',
    timeoutMs: 15_000,
    description: '按具名会话名、连接名和 DSH 会话 ID 接入既有考生会话。',
    parameters: sessionSchema('session_id', true),
    output,
    execute: (entries, exec) => manageSessions(entries, exec, true),
  }, {
    name: 'exam_create_sessions',
    timeoutMs: 15_000,
    description: '并行创建具名会话。每项指定 connection，ws_rpath 默认是具名会话名。',
    parameters: sessionSchema('ws_rpath', false),
    output,
    execute: (entries, exec) => manageSessions(entries, exec, false),
  }];
  for (const tool of tools) {
    const dispose = ctx.tools.register(tool);
    if (typeof dispose === 'function') ctx.effect(() => dispose);
  }
}
