/**
 * 进程内运行态：跨 Host 插件实例共享（index.js 与 remote.js 可能是两份模块）。
 * 使用 globalThis + Symbol.for 保证工具启动的任务能被面板看到/取消。
 */
const KEY = Symbol.for("dsh-novel-studio.runtime");

const state = globalThis[KEY] ?? {};
// 兼容旧版本插件留下的 runtime 对象：补齐后来新增的 Map 字段，避免热更新后访问 undefined.values()。
for (const [key, value] of [
  ["aiTasks", new Map()],
  ["jobs", new Map()],
  ["activeProjects", new Map()],
  ["aiPipelines", new Map()],
  ["styleTasks", new Map()],
]) {
  if (!(state[key] instanceof Map)) state[key] = value;
}
globalThis[KEY] = state;

export const runtime = state;

export function aiAliveActivityIds() {
  return new Set([...runtime.aiTasks.values()].map((t) => t.activityId).filter(Boolean));
}

export function jobsAliveIds() {
  return new Set(runtime.jobs.keys());
}
