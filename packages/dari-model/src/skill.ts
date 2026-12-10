// 自带技能：注册进 skills 服务（可选依赖）的 runtime 层，对所有工作区可见。
import { errorText } from './host.ts';
import type { LogFn, PluginContext, SkillsService } from './host.ts';

export const SKILL = {
  name: 'dari-work',
  description: 'Use when answering a business question from the data this workspace declares: discover capabilities, edit and run a DARI analysis draft, inspect readonly outputs and deliver an evidence-based answer or report.',
  source: 'runtime',
};

/**
 * 注册动作（幂等）。技能服务是**可选依赖**：加载时它可能还没起来，所以调用方在第一次工具调用
 * 时再补一次；已注册则空操作。
 */
export function createSkillRegistration(ctx: PluginContext, log: LogFn, content: string): () => boolean {
  let registered = false;
  return (): boolean => {
    if (registered) return true;
    let found: SkillsService | null = null;
    try {
      found = ctx.get?.('skills') ?? null;
    } catch {
      found = null;
    }
    const skills = found;
    if (skills === null || typeof skills.register !== 'function') return false;
    try {
      ctx.effect(() => skills.register({ ...SKILL, content }));
      registered = true;
      log(`[dari] skill "${SKILL.name}" registered (runtime) · ${Buffer.byteLength(content, 'utf8')} bytes`);
    } catch (cause) {
      log(`[dari] cannot register skill "${SKILL.name}": ${errorText(cause)}`);
      registered = true;
    }
    return registered;
  };
}
