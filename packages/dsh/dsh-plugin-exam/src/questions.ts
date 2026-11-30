import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {basename, join} from 'node:path';

export function questionTools(root, {allowFilePaths = false} = {}) {
  function sections(text) {
    const out = {};
    for (const part of text.split(/^## /m).slice(1)) {
      const nl = part.indexOf('\n');
      if (nl < 0) out[part.trim()] = '';
      else out[part.slice(0, nl).trim()] = part.slice(nl + 1).trim();
    }
    return out;
  }

  function frontmatter(text: string): Record<string, string> {
    const m = text.match(/^---\n([\s\S]*?)\n---\n/);
    if (!m) return {};
    const out = {};
    for (const line of m[1].split('\n')) {
      const i = line.indexOf(':');
      if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    return out;
  }

  const QUESTION_ROOT = join(root, 'questions');
  // 题号形如 T1-001（原有分析卷）、A1-01 / C1-042（扩展卷）。
  const QUESTION_ID = /^([A-Z]\d-\d{3})$/;

  function walkQuestions(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkQuestions(full));
      else if (entry.name.endsWith('.md') && entry.name.toUpperCase() !== 'README.MD') out.push(full);
    }
    return out;
  }

  function questionId(file) {
    return basename(file).match(/^([A-Z]\d-\d{3})/)?.[1];
  }

  function listQuestions(flags) {
    const rows = walkQuestions(QUESTION_ROOT).map((file) => {
      const text = readFileSync(file, 'utf8');
      const fm = frontmatter(text);
      const steps = (text.match(/^## 追问 \d+$/gm) ?? []).length;
      const rel = file.slice(QUESTION_ROOT.length + 1);
      if (fm.steps !== undefined && Number(fm.steps) !== steps) {
        console.error(`! ${rel}: frontmatter steps=${fm.steps}，实际 ${steps} 个追问段`);
      }
      return {
        id: questionId(file) ?? rel,
        title: fm.title ?? '',
        type: fm.type ?? '',
        difficulty: Number(fm.difficulty ?? 0),
        steps,
      };
    }).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    if (flags.json) return console.log(JSON.stringify(rows, null, 2));
    const pad = (value, width) => String(value) + ' '.repeat(Math.max(1, width - [...String(value)].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0)));
    console.log(pad('题号', 7) + pad('类型', 6) + pad('难度', 5) + pad('步数', 5) + '标题');
    for (const r of rows) console.log(pad(r.id, 7) + pad(r.type, 6) + pad(r.difficulty, 5) + pad(r.steps, 5) + r.title);
  }

  function questionFile(name) {
    const raw = String(name);
    if (allowFilePaths && existsSync(raw)) return raw;
    if (raw.split(/[\\/]/).includes("..")) throw Error("题目路径须位于题库内");
    const relative = join(QUESTION_ROOT, raw.endsWith('.md') ? raw : `${raw}.md`);
    if (existsSync(relative)) return relative;
    const id = raw.replace(/\.md$/, '');
    if (QUESTION_ID.test(id)) {
      const hit = walkQuestions(QUESTION_ROOT).find((file) => questionId(file) === id);
      if (hit) return hit;
    }
    throw new Error(`找不到题目：${name}（用题号如 T1-001 / A1-01，或 questions 下的相对路径）`);
  }

  function composeAsk(flags) {
    if (flags.opening) return readFileSync(join(root, '开场白.md'), 'utf8').trim();
    if (!flags.question) return undefined;
    const file = questionFile(String(flags.question));
    const sec = sections(readFileSync(file, 'utf8'));
    if (flags.step !== undefined) {
      const key = `追问 ${flags.step}`;
      if (sec[key] === undefined) throw new Error(`题目里没有「${key}」段，只有：${Object.keys(sec).join(' / ')}`);
      return sec[key];
    }
    if (sec['任务'] === undefined) throw new Error('题目里没有「## 任务」段');
    const id = questionId(file);
    if (!id) throw new Error('题目文件名须以题号开头，如 T1-001 / A1-01');
    const intro = sec['进入'] ? `\n\n${sec['进入']}` : '';
    return `任务 ${id}：${sec['任务']}${intro}`;
  }
  return {listQuestions, composeAsk, questionId, questionFile};
}
