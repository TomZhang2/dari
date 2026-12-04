export type QuestionType = '问数' | '报表' | '渐进';
export type PlannedQuestion = {
  task_index: number;
  task_id: string;
  question_number: number;
  question_count: number;
  question_type?: QuestionType;
  text: string;
};

export type Dispatch = {
  question: PlannedQuestion;
  after: number;
  requestId?: string;
  answers?: {id: string; custom: string}[];
};

type ToolCount = {calls: number; failures: number};

type Event = {seq: number; time: number; type: string; data: any};
const stages = ['学习', '创作', '回看'] as const;
const resultId = (event: Event) => event.data.message?.toolCallId ?? event.data.toolCallId;
const resultText = (event: Event) =>
  (event.data.message?.content ?? []).filter(part => part.type === 'text').map(part => part.text).join('');

function matchesAnswers(event: Event, expected: Dispatch['answers']) {
  try {
    const {answers} = JSON.parse(resultText(event));
    return Array.isArray(answers) && answers.length === expected.length &&
      expected.every(item => answers.some(answer => answer.id === item.id && answer.custom === item.custom));
  } catch {
    return false;
  }
}

export function measureQuestions(events: Event[], dispatches: Dispatch[]) {
  const results = new Map(events.filter(event => event.type === 'tool/result').map(event => [resultId(event), event]));
  const questions = [];
  let previousStart = -1;
  let previousWindow;
  for (const dispatch of dispatches) {
    const {question, after, requestId, answers} = dispatch;
    const start = events.findIndex((event, index) => index > previousStart && event.seq > after &&
      (requestId
        ? event.type === 'user/message' && event.data.source?.rpcId === requestId
        : event.type === 'tool/result' && matchesAnswers(event, answers)));
    if (start < 0) throw Error('轨迹缺少派发记录：' + question.task_id + '/' + question.question_number);
    previousStart = start;
    const delivery = events[start];
    const turnStart = requestId ? events.slice(0, start).findLast(event =>
      event.seq > after && event.type === 'turn/start') : delivery;
    if (!turnStart) throw Error('轨迹缺少作答开始记录：' + question.task_id);
    if (answers) {
      const call = events.find(event => event.type === 'tool/call' &&
        event.data.name === 'ask_user_question' && event.data.callId === resultId(delivery));
      if (!call || !previousWindow) throw Error('轨迹缺少推进下一问的澄清调用：' + question.task_id);
      previousWindow.end = call;
      previousWindow.includeEnd = true;
    }
    const end = events.slice(start + 1).find(event => event.type === 'turn/end');
    previousWindow = {question, start: turnStart, end, includeEnd: false};
    questions.push(previousWindow);
  }

  return questions.flatMap(({question, start, end, includeEnd}) => {
    if (question.task_id === '_OPENING') return [];
    if (!end) throw Error('轨迹缺少作答结束记录：' + question.task_id + '/' + question.question_number);
    if (!includeEnd && end.data.reason?.kind !== 'completed') {
      throw Error('作答未正常完成：' + question.task_id + '/' + question.question_number);
    }
    const calls = events.filter(event => event.type === 'tool/call' &&
      event.seq >= start.seq && (includeEnd ? event.seq <= end.seq : event.seq < end.seq));
    const draft = calls.find(event => {
      if (!['write', 'edit'].includes(event.data.name)) return false;
      try {
        const args = typeof event.data.arguments === 'string' ? JSON.parse(event.data.arguments) : event.data.arguments;
        return [args?.file_path, args?.path].some(path => typeof path === 'string' && path.endsWith('.dari'));
      } catch {
        return false;
      }
    });
    const submitted = calls.flatMap(event => {
      const result = results.get(event.data.callId);
      return event.data.name === 'dari_submit' && result && result.seq <= end.seq &&
        !result.data.message?.isError && /^Succeed\b/.test(resultText(result)) ? [result] : [];
    });
    const firstSubmit = submitted.sort((a, b) => a.seq - b.seq)[0];
    const writing = draft && (!firstSubmit || draft.seq < firstSubmit.seq) ? draft : firstSubmit ?? end;
    const reading = firstSubmit ?? end;
    const waits = calls.flatMap(event => {
      const result = results.get(event.data.callId);
      return event.data.name === 'ask_user_question' && result ? [[event.time, result.time]] : [];
    }).sort((a, b) => a[0] - b[0]);
    const phases = stages.map((stage, index) => {
      const from = [start, writing, reading][index];
      const to = [writing, reading, end][index];
      let cursor = from.time;
      let waiting = 0;
      for (const [begin, finish] of waits) {
        const left = Math.max(cursor, begin);
        const right = Math.min(to.time, finish);
        if (right > left) {
          waiting += right - left;
          cursor = right;
        }
      }
      const tools = new Map<string, ToolCount>();
      for (const call of calls) {
        const phase = firstSubmit && call.seq >= reading.seq ? 2 : draft && call.seq >= writing.seq ? 1 : 0;
        if (phase !== index) continue;
        const name = call.data.name;
        const count = tools.get(name) ?? {calls: 0, failures: 0};
        const result = results.get(call.data.callId);
        count.calls += 1;
        if (result && (result.data.message?.isError ||
          (name === 'dari_check' && /^(?:Error: )?CheckFailed\b/.test(resultText(result))))) {
          count.failures += 1;
        }
        tools.set(name, count);
      }
      return {stage, ms: Math.max(0, to.time - from.time - waiting), tools: Object.fromEntries(tools)};
    });
    return [{
      task_id: question.task_id, task_index: question.task_index,
      question_number: question.question_number, question_type: question.question_type,
      total_ms: phases.reduce((sum, phase) => sum + phase.ms, 0), phases,
    }];
  });
}

type Row = ReturnType<typeof measureQuestions>[number] & {session: string};
export function renderReport(rows: Row[]) {
  const seconds = (ms: number) => (ms / 1000).toFixed(1);
  const cell = (value: string) => value.replace(/\|/g, '&#124;').replace(/[\r\n]+/g, ' ');
  const summary = [undefined, '问数', '报表', '渐进'].map(kind => {
    const group = kind ? rows.filter(row => row.question_type === kind) : rows;
    const totals = stages.map((_, index) => group.reduce((sum, row) => sum + row.phases[index].ms, 0));
    return '| ' + [kind ?? '合计', group.length, ...totals.map(seconds),
      seconds(totals.reduce((sum, ms) => sum + ms, 0))].join(' | ') + ' |';
  });
  return [
    '# 考官报告', '', '时间单位为秒，扣除派发后的调度等待和作答期间的澄清等待。学习、创作、回看三列同时显示各阶段的工具调用次数。首问仅显示题号。', '',
    '## 汇总', '', '| 题型 | 已完成问数 | 学习 | 创作 | 回看 | 总计 |',
    '| --- | ---: | ---: | ---: | ---: | ---: |', ...summary, '',
    '## 逐问记录', '',
    '| 队列位置 | 题号 | 题型 | 非等待用时 | 学习 | 创作 | 回看 |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: |',
    ...rows.map(row => {
      const question = row.question_number ? row.task_id + ':' + row.question_number : row.task_id;
      const phases = row.phases.map(phase => {
        const calls = Object.values(phase.tools).reduce((sum, tool) => sum + tool.calls, 0);
        return `${seconds(phase.ms)}s (${calls} 次调用)`;
      });
      return '| ' + [cell(row.session) + ':' + row.task_index, cell(question),
        row.question_type ?? '未标注', `${seconds(row.total_ms)}s`, ...phases].join(' | ') + ' |';
    }), '',
  ].join('\n');
}
