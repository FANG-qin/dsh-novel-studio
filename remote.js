/**
 * 小说片场：Host 侧面板服务 + remote 方法。
 * 所有工作区读写都经 StudioStore，与会话工作区绑定；AI/生成任务在后台执行，
 * 面板通过 getState 轮询即可实时看到流式过程、diff 与产物。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { DESCRIPTORS } from "./lib/remote-contract.js";
import { StudioStore, DEFAULT_SETTINGS, mergeSettings } from "./lib/store.js";
import {
  startAi, cancelAi, pauseAi as pauseAiTask, resumeAi as resumeAiTask, aiBusy, configureDsh, dshModelInfo,
} from "./lib/ai.js";
import {
  composeTarget, startGeneration, cancelGenerationJob, pauseGenerationJob, resumeGeneration, findComicPanel,
} from "./lib/generation.js";
import { adultModeFor, setSessionAdultMode } from "./lib/adult-mode.js";
import { runtime, aiAliveActivityIds, jobsAliveIds } from "./lib/runtime.js";
import {
  listStyleSummaries, getStyleById, styleProjectPatch, deleteCustomStyle,
  getStyleTaskForSession, startStyleAnalysis as startStyleTask, cancelStyleAnalysis as cancelStyleTask,
} from "./lib/styles.js";

const fail = (message, code = "NOVEL_STUDIO_ERROR") => {
  const error = new Error(message);
  error.code = code;
  throw error;
};
const ok = (data) => ({ ok: true, ...data });

function safeName(title) {
  return String(title || "未命名小说").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "未命名小说";
}

function maskSettings(settings) {
  const out = structuredClone(settings);
  for (const section of ["llm", "image", "video", "vision"]) {
    const key = out?.[section]?.apiKey;
    if (key) out[section].apiKey = "********";
  }
  return out;
}

function srtTime(ms) {
  const t = Math.max(0, Math.round(ms));
  const h = String(Math.floor(t / 3600000)).padStart(2, "0");
  const m = String(Math.floor((t % 3600000) / 60000)).padStart(2, "0");
  const s = String(Math.floor((t % 60000) / 1000)).padStart(2, "0");
  const msPart = String(t % 1000).padStart(3, "0");
  return `${h}:${m}:${s},${msPart}`;
}

function buildSrt(project) {
  const lines = [];
  let offsetMs = 0;
  let index = 1;
  for (const shot of project.content.shots ?? []) {
    const dur = Math.max(1, Number(shot.durationSec) || 5) * 1000;
    const dlg = (shot.dialogue ?? []).filter((d) => d.text);
    if (dlg.length) {
      const each = dur / dlg.length;
      dlg.forEach((d, i) => {
        const speaker = project.content.characters.find((c) => c.id === d.speaker)?.name || d.speaker || "旁白";
        lines.push(`${index++}\n${srtTime(offsetMs + i * each)} --> ${srtTime(offsetMs + (i + 1) * each - 40)}\n${speaker}：${d.text}\n`);
      });
    }
    offsetMs += dur;
  }
  return lines.join("\n");
}

function buildMarkdown(project) {
  const c = project.content;
  const L = [];
  L.push(`# ${c.title || "未命名小说"}${c.format === "comic" ? "（漫画）" : "（视频短剧）"}`);
  if (c.style?.name || c.style?.prompt) L.push(`\n**画风**：${c.style.name || ""}${c.style.prompt ? ` — ${c.style.prompt}` : ""}`);
  if (c.synopsis) L.push(`\n## 故事梗概\n${c.synopsis}`);
  if (c.script?.logline) L.push(`\n**一句话故事**：${c.script.logline}`);
  if (c.script?.scriptText) L.push(`\n## 剧本正文\n${c.script.scriptText}`);
  if (c.characters?.length) {
    L.push(`\n## 人物设定`);
    for (const ch of c.characters) {
      L.push(`\n### ${ch.name}（${ch.role || "角色"}）\n- 外观：${ch.appearanceText || "（见三视图）"}\n- 三视图提示词：${ch.threeViewPrompt || "—"}\n- 声音：${[ch.voice?.timbre, ch.voice?.tone, ch.voice?.speed, ch.voice?.accent].filter(Boolean).join(" / ") || "—"}`);
    }
  }
  if (c.scenes?.length) {
    L.push(`\n## 场景设定`);
    for (const sc of c.scenes) L.push(`\n### ${sc.name}\n- ${[sc.location, sc.timeOfDay, sc.weather, sc.mood].filter(Boolean).join(" / ") || "—"}\n- 描述：${sc.description || sc.prompt || "—"}`);
  }
  if (c.format === "comic") {
    L.push(`\n## 漫画分页与画格`);
    for (const page of c.comic?.pages ?? []) {
      L.push(`\n### 第 ${page.pageNo} 页 ${page.title || ""}（布局 ${page.layout}）`);
      (page.panels ?? []).forEach((panel, i) => {
        const chars = (panel.characters ?? []).map((id) => c.characters.find((x) => x.id === id)?.name || id).join("、") || "无";
        L.push(`\n**画格 ${i + 1}${panel.title ? `：${panel.title}` : ""}**\n- 景别/机位：${panel.shotSize || ""} / ${panel.camera || ""}\n- 动作：${panel.action || ""}\n- 人物：${chars}\n- 画面提示词：${panel.visualPrompt || "（未生成）"}\n- 负面词：${panel.negativePrompt || "—"}`);
        if (panel.bubbles?.length) {
          L.push(`- 气泡：`);
          for (const b of panel.bubbles) {
            const speaker = c.characters.find((x) => x.id === b.speaker)?.name || b.speaker;
            const label = b.type === "thought" ? "心理" : b.type === "narration" ? "旁白" : b.type === "sfx" ? "音效" : "对白";
            L.push(`  - 【${label}${speaker ? ` · ${speaker}` : ""}】${b.text}`);
          }
        }
      });
    }
  } else {
    L.push(`\n## 分镜脚本`);
    (c.shots ?? []).forEach((shot, i) => {
      const scene = c.scenes.find((s) => s.id === shot.sceneId)?.name || "";
      const chars = (shot.characters ?? []).map((id) => c.characters.find((x) => x.id === id)?.name || id).join("、") || "无";
      L.push(`\n### 镜头 ${i + 1}：${shot.title || ""}（${shot.durationSec || 5}s）\n- 场景：${scene || "—"}｜景别/机位：${shot.shotSize || ""} / ${shot.camera || ""}\n- 人物：${chars}\n- 画面动作：${shot.action || ""}\n- 画面提示词：${shot.visualPrompt || "（未生成）"}\n- 视频提示词：${shot.videoPrompt || "—"}\n- 负面词：${shot.negativePrompt || "—"}`);
      if (shot.dialogue?.length) {
        L.push(`- 台词：`);
        for (const d of shot.dialogue) {
          const speaker = c.characters.find((x) => x.id === d.speaker)?.name || d.speaker || "旁白";
          L.push(`  - **${speaker}**（语气：${d.tone || "自然"}｜音量：${d.volume || "中"}｜语速：${d.pace || "正常"}｜潜台词：${d.subtext || "—"}｜动作：${d.action || "—"}）：“${d.text}”`);
        }
      }
    });
  }
  return L.join("\n");
}

function buildPromptsText(project) {
  const c = project.content;
  const L = [`# ${c.title || "未命名小说"} 提示词清单`, `\n## 全局画风\n${c.style?.prompt || ""}${c.style?.negativePrompt ? `\n负面词：${c.style.negativePrompt}` : ""}`];
  for (const ch of c.characters ?? []) L.push(`\n## 人物三视图：${ch.name}\n${ch.threeViewPrompt || ch.appearanceText || "（未生成）"}`);
  for (const sc of c.scenes ?? []) L.push(`\n## 场景参考图：${sc.name}\n${sc.prompt || sc.description || "（未生成）"}`);
  if (c.format === "comic") {
    for (const page of c.comic?.pages ?? []) {
      for (const [i, panel] of (page.panels ?? []).entries()) {
        L.push(`\n## 漫画 P${page.pageNo}-${i + 1}${panel.title ? ` ${panel.title}` : ""}\n${panel.visualPrompt || "（未生成）"}\n负面词：${panel.negativePrompt || ""}`);
      }
    }
  } else {
    for (const [i, shot] of (c.shots ?? []).entries()) {
      L.push(`\n## 镜头 ${i + 1}：${shot.title || ""}\n[图片] ${shot.visualPrompt || "（未生成）"}\n负面词：${shot.negativePrompt || ""}\n[视频] ${shot.videoPrompt || "（未生成）"}`);
    }
  }
  return L.join("\n");
}

export default class NovelStudioRemote {
  static inject = ["agents", "workingDirectory", "typert", "llm", "attachments"];

  constructor(ctx) {
    this.ctx = ctx;
    configureDsh(ctx);
    this.storeCache = new Map();
    this.recoverChecked = new Set();
    this.hostStartedAt = Date.now();
    if (typeof ctx.provide === "function") ctx.provide("novelStudio", this);
    else if (typeof ctx.set === "function") ctx.set("novelStudio", this);
    this.typertRemote = { service: this, serviceKey: "novelStudio", namespace: "novelStudio" };
    ctx.typert.register({
      package: "dsh-novel-studio", face: "host", schemas: [],
      model: { services: [], events: [], objects: [] }, invocations: DESCRIPTORS,
    });
  }

  agent(sessionId) {
    const agent = this.ctx.agents.get(sessionId);
    if (!agent) fail("会话尚未加载或已关闭，请重新打开会话后重试。", "SESSION_NOT_FOUND");
    return agent;
  }

  async storeFor(sessionId) {
    const agent = this.agent(sessionId);
    const dir = await this.ctx.workingDirectory.ensure(agent);
    if (!dir) fail("拿不到当前工作区目录。", "NO_WORKSPACE");
    const key = path.resolve(dir);
    let store = this.storeCache.get(key);
    if (!store) {
      store = new StudioStore(dir);
      this.storeCache.set(key, store);
    }
    await store.ensure();
    return store;
  }

  async resolveProject(sessionId, store, projectId) {
    const explicit = typeof projectId === "string" && projectId ? projectId : "";
    const id = explicit || runtime.activeProjects.get(sessionId) || "";
    return id || null;
  }

  async recoverIfIdle(store, projectId) {
    const recoverKey = `${projectId}`;
    if (this.recoverChecked.has(recoverKey)) return;
    if (aiBusy(projectId) || runtime.aiPipelines.has(projectId)) return;
    if ([...runtime.jobs.values()].some((j) => j.projectId === projectId)) return;
    const project = await store.loadProject(projectId);
    if ((project.jobs ?? []).some((j) => j.status === "running" && runtime.jobs.has(j.id))) return;
    // 外部进程（例如 test\case-50.mjs）直连同一项目时，它的运行中任务不在本宿主 runtime 里。
    // 只要记录是在本宿主启动之后才创建且仍在 running，就视为外部活任务，不判中断。
    const recentRunning = [
      ...(project.jobs ?? []).filter((j) => j.status === "running").map((j) => Date.parse(j.createdAt || j.updatedAt || 0) || 0),
      ...(project.activity ?? []).filter((a) => a.status === "running").map((a) => Date.parse(a.time || a.updatedAt || 0) || 0),
    ].some((t) => t >= this.hostStartedAt - 30000);
    if (recentRunning) return;
    this.recoverChecked.add(recoverKey);
    await store.recoverInterrupted(projectId, { aiAlive: aiAliveActivityIds(), jobsAlive: jobsAliveIds() }).catch(() => {});
  }

  async getState(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projects = await store.listProjects();
    let projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (projectId) {
      try { await store.loadProject(projectId); }
      catch {
        if (runtime.activeProjects.get(sessionId) === projectId) runtime.activeProjects.delete(sessionId);
        projectId = null;
      }
    }
    if (projectId) {
      runtime.activeProjects.set(sessionId, projectId);
      await this.recoverIfIdle(store, projectId);
    }
    const project = projectId ? await store.getProject(projectId, { eventLimit: 120, jobLimit: 40 }) : null;
    const settings = await store.readSettings();
    const styleLibrary = await listStyleSummaries();
    const busy = {
      ai: projectId ? aiBusy(projectId) : false,
      generation: project ? (project.jobs ?? []).some((j) => j.status === "running") : false,
      style: [...runtime.styleTasks.values()].some((t) => t.sessionId === sessionId && t.status === "running"),
    };
    return ok({
      code: "OK", workspace: store.workspace, projects, project, settings: maskSettings(settings),
      activeProjectId: projectId, busy, styleTask: getStyleTaskForSession(sessionId, options.styleTaskId),
      dshModel: dshModelInfo(sessionId), styleLibrary, adult: await adultModeFor(sessionId),
    });
  }

  async listStyles(sessionId, options = {}) {
    const data = await listStyleSummaries({ withPreviews: true, includeAll: !!options.includeAll });
    return ok({ code: "OK", ...data });
  }

  async getStyle(sessionId, options = {}) {
    const style = await getStyleById(String(options.styleId || ""));
    if (!style) fail("画风不存在。", "STYLE_NOT_FOUND");
    return ok({ code: "OK", style });
  }

  async listProjects(sessionId) {
    const store = await this.storeFor(sessionId);
    return ok({ code: "OK", projects: await store.listProjects(), activeProjectId: runtime.activeProjects.get(sessionId) ?? null });
  }

  async createProject(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    if (!String(options.novelText ?? "").trim()) {
      fail("请先填写小说原文，不能创建空项目。", "EMPTY_NOVEL");
    }
    let stylePatch = options.stylePatch && typeof options.stylePatch === "object" && !Array.isArray(options.stylePatch) ? options.stylePatch : null;
    if (options.styleId) {
      const preset = await getStyleById(options.styleId);
      if (!preset) fail("画风不存在。", "STYLE_NOT_FOUND");
      stylePatch = styleProjectPatch(preset);
    }
    const project = await store.createProject({
      title: options.title, novelText: options.novelText, format: options.format,
      styleName: options.styleName, stylePrompt: options.stylePrompt, stylePatch,
    });
    runtime.activeProjects.set(sessionId, project.id);
    return ok({ code: "OK", projectId: project.id, project, projects: await store.listProjects() });
  }

  async openProject(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = String(options.projectId || "");
    if (!projectId) fail("缺少 projectId", "BAD_ARGS");
    await store.loadProject(projectId);
    runtime.activeProjects.set(sessionId, projectId);
    await this.recoverIfIdle(store, projectId);
    return ok({
      code: "OK", projectId, activeProjectId: projectId,
      project: await store.getProject(projectId, { eventLimit: 120, jobLimit: 40 }),
      projects: await store.listProjects(),
    });
  }

  async saveProject(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = String(options.projectId || "");
    if (!projectId) fail("缺少 projectId", "BAD_ARGS");
    if (!options.content || typeof options.content !== "object" || Array.isArray(options.content)) fail("content 必须是对象", "BAD_ARGS");
    try {
      const saved = await store.saveContent(projectId, options.content, Number.isFinite(options.expectedRevision) ? options.expectedRevision : undefined);
      return ok({ code: "OK", project: saved, contentRevision: saved.contentRevision, content: saved.content });
    } catch (error) {
      if (error?.code === "REVISION_CONFLICT") {
        fail(error.message, "REVISION_CONFLICT");
      }
      throw error;
    }
  }

  async deleteProject(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = String(options.projectId || "");
    if (!projectId) fail("缺少 projectId", "BAD_ARGS");
    cancelAi(projectId);
    for (const [jobId, entry] of [...runtime.jobs.entries()]) {
      if (entry.projectId === projectId) {
        await cancelGenerationJob(projectId, jobId).catch(() => {});
        entry.abort.abort();
      }
    }
    await store.deleteProject(projectId);
    if (runtime.activeProjects.get(sessionId) === projectId) runtime.activeProjects.delete(sessionId);
    return ok({ code: "OK", projects: await store.listProjects(), activeProjectId: null });
  }

  async deleteActivity(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    const activityId = String(options.activityId || "");
    if (!activityId) fail("缺少 activityId", "BAD_ARGS");
    const project = await store.loadProject(projectId);
    const act = (project.activity ?? []).find((a) => a.id === activityId);
    if (!act) fail("活动记录不存在。", "ACTIVITY_NOT_FOUND");
    const live = [...runtime.aiPipelines.values()].some((r) => r.projectId === projectId && r.activityId === activityId);
    if (act.status === "running" || live) fail(act.status === "paused"
      ? "该 AI 任务处于暂停状态，请先取消或继续完成后再删除记录。"
      : "AI 任务正在运行，请先取消当前 AI 再删除记录。", "TASK_RUNNING");
    const res = await store.removeActivity(projectId, activityId);
    return ok({ code: "OK", projectId, activityId, removed: res.removed });
  }

  async deleteJob(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    const jobId = String(options.jobId || "");
    if (!jobId) fail("缺少 jobId", "BAD_ARGS");
    const project = await store.loadProject(projectId);
    const job = (project.jobs ?? []).find((j) => j.id === jobId);
    if (!job) fail("生成任务不存在。", "JOB_NOT_FOUND");
    if (job.status === "running" || runtime.jobs.has(jobId)) fail(job.status === "paused"
      ? "该生成任务处于暂停状态，请先取消或继续完成后再删除记录。"
      : "生成任务正在运行，请先取消再删除记录。", "TASK_RUNNING");
    const res = await store.removeJob(projectId, jobId);
    return ok({ code: "OK", projectId, jobId, removed: res.removed });
  }

  async saveSettings(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const incoming = options.settings && typeof options.settings === "object" ? options.settings : options;
    const patch = {};
    for (const section of ["llm", "image", "video", "vision"]) {
      if (incoming[section] && typeof incoming[section] === "object" && !Array.isArray(incoming[section])) {
        patch[section] = { ...incoming[section] };
        if (patch[section].apiKey === "********") delete patch[section].apiKey;
      }
    }
    if (typeof incoming.systemPrompt === "string") patch.llm = { ...(patch.llm ?? {}), systemPrompt: incoming.systemPrompt };
    const merged = await store.writeSettings({ ...(await store.readSettings()), ...patch });
    return ok({ code: "OK", settings: maskSettings(merged) });
  }

  async startAi(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("还没有项目，请先创建项目。", "NO_PROJECT");
    await store.loadProject(projectId);
    runtime.activeProjects.set(sessionId, projectId);
    const action = String(options.action || "pipeline");
    const allowed = ["pipeline", "script", "characters", "scenes", "dialogues", "comic", "bubbles", "prompts", "custom"];
    if (!allowed.includes(action)) fail(`未知 AI 动作：${action}`, "BAD_ARGS");
    try {
      const started = await startAi(store, projectId, action, String(options.instruction || ""), { sessionId });
      return ok({ code: "OK", projectId, activityId: started.activityId });
    } catch (error) {
      fail(error?.message || String(error), error?.code || "AI_ERROR");
    }
  }

  async cancelAi(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    return ok({ code: "OK", projectId, cancelled: cancelAi(projectId) });
  }

  async pauseAi(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    return ok({ code: "OK", projectId, paused: pauseAiTask(projectId) });
  }

  async resumeAi(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    try {
      const started = await resumeAiTask(store, projectId, { sessionId });
      return ok({ code: "OK", projectId, activityId: started.activityId });
    } catch (error) {
      fail(error?.message || String(error), error?.code || "AI_ERROR");
    }
  }

  async setAdultMode(sessionId, options = {}) {
    try {
      const mode = await setSessionAdultMode(sessionId, {
        enabled: options.enabled === undefined ? undefined : options.enabled === true,
        tier: options.tier === undefined ? undefined : options.tier,
      });
      return ok({ code: "OK", adult: { ...mode, tierLabel: await adultModeFor(sessionId).then((m) => m.tierLabel), policyVersion: "1.1.0" } });
    } catch (error) {
      fail(error?.message || String(error), error?.code || "ADULT_ERROR");
    }
  }

  async startStyleAnalysis(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    try {
      const started = await startStyleTask(store, sessionId, { ...options });
      return ok({ code: "OK", ...started });
    } catch (error) {
      fail(error?.message || String(error), error?.code || "STYLE_ERROR");
    }
  }

  async cancelStyleAnalysis(sessionId, options = {}) {
    const cancelled = await cancelStyleTask(sessionId, options);
    return ok({ code: "OK", ...cancelled });
  }

  async applyStyle(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("还没有项目，请先创建项目。", "NO_PROJECT");
    const styleId = String(options.styleId || "");
    if (!styleId) fail("缺少 styleId", "BAD_ARGS");
    const preset = await getStyleById(styleId);
    if (!preset) fail("画风不存在或已删除。", "STYLE_NOT_FOUND");
    const project = await store.loadProject(projectId);
    const content = structuredClone(project.content);
    content.style = { ...(content.style ?? {}), ...styleProjectPatch(preset) };
    try {
      const saved = await store.saveContent(projectId, content, Number.isFinite(options.expectedRevision) ? options.expectedRevision : undefined);
      return ok({ code: "OK", projectId, styleId, project: saved });
    } catch (error) {
      if (error?.code === "REVISION_CONFLICT") fail(error.message, "REVISION_CONFLICT");
      throw error;
    }
  }

  async deleteStyle(sessionId, options = {}) {
    const styleId = String(options.styleId || options.id || "");
    const result = await deleteCustomStyle(styleId);
    return ok({ code: "OK", ...result });
  }

  async startGeneration(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("还没有项目，请先创建项目。", "NO_PROJECT");
    runtime.activeProjects.set(sessionId, projectId);
    let result;
    try {
      result = startGeneration(store, projectId, {
        kind: options.kind || "image", targetType: options.targetType, targetId: options.targetId,
        prompt: options.prompt, negativePrompt: options.negativePrompt, seed: options.seed,
      });
    } catch (error) {
      fail(error?.message || String(error), error?.code || "GEN_ERROR");
    }
    const jobId = await result.promise;
    if (!jobId) fail("创建生成任务失败。", "GEN_ERROR");
    return ok({ code: "OK", projectId, jobId });
  }

  async cancelGeneration(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    const jobId = String(options.jobId || "");
    if (!jobId) fail("缺少 jobId", "BAD_ARGS");
    const cancelled = await cancelGenerationJob(projectId, jobId);
    return ok({ code: "OK", projectId, jobId, cancelled });
  }

  async pauseGeneration(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    const jobId = String(options.jobId || "");
    if (!jobId) fail("缺少 jobId", "BAD_ARGS");
    const paused = await pauseGenerationJob(projectId, jobId);
    return ok({ code: "OK", projectId, jobId, paused });
  }

  async resumeGeneration(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    const jobId = options.jobId ? String(options.jobId) : null;
    try {
      const id = await resumeGeneration(store, projectId, jobId);
      return ok({ code: "OK", projectId, jobId: id });
    } catch (error) {
      fail(error?.message || String(error), error?.code || "GEN_ERROR");
    }
  }

  async composePrompt(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    const project = await store.loadProject(projectId);
    const settings = await store.readSettings();
    try {
      const composed = composeTarget(project, settings, {
        kind: options.kind || "image", targetType: options.targetType, targetId: options.targetId,
        prompt: options.prompt, negativePrompt: options.negativePrompt,
      });
      return ok({ code: "OK", ...composed });
    } catch (error) {
      fail(error?.message || String(error), error?.code || "COMPOSE_ERROR");
    }
  }

  async exportProject(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    const project = await store.loadProject(projectId);
    const kind = String(options.kind || "md");
    const base = safeName(project.content.title);
    if (kind === "md") return ok({ code: "OK", filename: `${base}.md`, mime: "text/markdown;charset=utf-8", content: buildMarkdown(project) });
    if (kind === "srt") return ok({ code: "OK", filename: `${base}.srt`, mime: "application/x-subrip;charset=utf-8", content: buildSrt(project) });
    if (kind === "prompts") return ok({ code: "OK", filename: `${base}-prompts.txt`, mime: "text/plain;charset=utf-8", content: buildPromptsText(project) });
    return ok({ code: "OK", filename: `${base}.json`, mime: "application/json;charset=utf-8", content: JSON.stringify(project, null, 2) });
  }

  async asset(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = String(options.projectId || "");
    const asset = String(options.asset || "");
    if (!projectId || !asset) fail("缺少 projectId 或 asset", "BAD_ARGS");
    let file;
    try {
      const buffer = await fs.readFile(store.assetPath(projectId, asset));
      file = { buffer, mime: (await store.readAsset(projectId, asset)).mime };
    } catch {
      fail(`资产不存在：${asset}`, "ASSET_NOT_FOUND");
    }
    if (file.buffer.length > 55 * 1024 * 1024) fail("资产超过 55MB，无法在面板内预览；请从工作区资产目录查看。", "ASSET_TOO_LARGE");
    return ok({
      code: "OK", asset, mime: file.mime, bytes: file.buffer.length,
      dataUrl: `data:${file.mime};base64,${file.buffer.toString("base64")}`,
    });
  }

  async saveComposite(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = String(options.projectId || "");
    const pageId = String(options.pageId || "");
    const dataUrl = String(options.dataUrl || "");
    if (!projectId || !pageId) fail("缺少 projectId 或 pageId", "BAD_ARGS");
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl);
    if (!match) fail("dataUrl 必须是图片 base64（data:image/png;base64,...）", "BAD_ARGS");
    const project = await store.loadProject(projectId);
    const page = (project.content.comic?.pages ?? []).find((p) => p.id === pageId);
    if (!page) fail("漫画页不存在", "TARGET_NOT_FOUND");
    const ext = match[1] === "image/jpeg" ? ".jpg" : match[1] === "image/webp" ? ".webp" : ".png";
    const asset = await store.saveAsset(projectId, Buffer.from(match[2], "base64"), ext, "page");
    const artifact = { asset, mime: match[1], kind: "image", createdAt: new Date().toISOString() };
    await store.setArtifact(projectId, `page:${pageId}:composite`, artifact);
    return ok({ code: "OK", pageId, artifact });
  }

  async deleteArtifact(sessionId, options = {}) {
    const store = await this.storeFor(sessionId);
    const projectId = await this.resolveProject(sessionId, store, options.projectId);
    if (!projectId) fail("没有打开的项目。", "NO_PROJECT");
    const key = String(options.key || "");
    if (!key) fail("缺少 artifact key", "BAD_ARGS");
    const result = await store.removeArtifact(projectId, key);
    if (!result.removed) fail("没有找到对应的生成图片。", "TARGET_NOT_FOUND");
    return ok({ code: "OK", projectId, key, ...result });
  }
}
