/**
 * 端到端冒烟测试：不依赖真实 DSH 模型 / ComfyUI。
 * 用 mock DSH llm/attachments 服务与 mock 图片接口验证：
 * 项目/设置、小说→剧本/人物/场景/台词语气/提示词流水线、漫画流水线、
 * 活动流与 diff、图片生成任务、remote 服务状态与冲突保护、DSH 模型路由。
 * 运行：node test/smoke.mjs
 */
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import zlib from "node:zlib";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "novel-studio-"));
process.env.DSH_HOME = path.join(tmp, ".dsh");
await fs.mkdir(path.join(process.env.DSH_HOME, "sessions", "mem-workspace", "sess-mem-test"), { recursive: true });
await fs.writeFile(
  path.join(process.env.DSH_HOME, "sessions", "mem-workspace", "sess-mem-test", "session.v4.jsonl.zstd"),
  zlib.zstdCompressSync(Buffer.from([
    { type: "session", version: 4, id: "sess-mem-test", createdAt: 1, isSeeded: false },
    { type: "session/title", seq: 1, data: { title: "论文记忆测试会话" } },
    { type: "user/message", seq: 2, data: { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "记住：主角名字叫林夏，故事发生在雨夜天台。" }] } },
    { type: "assistant/message", seq: 3, data: { message: { role: "assistant", content: [{ type: "text", text: "已记住林夏与雨夜天台。" }] } } },
    { type: "goal/change", seq: 4, data: { goal: { objective: "验证历史会话记忆注入", phase: "complete" } } },
  ].map((event) => JSON.stringify(event)).join("\n"), "utf8")),
);

const { StudioStore, DEFAULT_SETTINGS } = await import("../lib/store.js");
const { startAi, aiBusy, runtime } = await import("../lib/ai.js");
const { buildTools } = await import("../lib/tools.js");
const { composeTarget, startGeneration } = await import("../lib/generation.js");
const { default: NovelStudioRemote } = await import("../remote.js");

const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function scriptJSON() {
  return {
    logline: "雨夜，林夏在天台等一个人。",
    synopsis: "短篇梗概：林夏在雨夜天台等待旧友。",
    scriptText: "场景：雨夜天台\n动作：雨水落下，林夏回头。\n林夏：你终于来了。",
    characters: [{
      name: "林夏", role: "主角", age: "24", gender: "女",
      appearance: "黑色齐肩短发，浅灰风衣，身形清瘦，左耳银色耳钉",
      voice: "清冷、压低声音",
    }],
    scenes: [{
      name: "雨夜天台", location: "旧公寓天台", timeOfDay: "深夜", weather: "小雨", mood: "压抑而克制",
      description: "生锈的水塔、积水反光的混凝土地面、远处霓虹与冷色路灯",
    }],
    shots: [{
      scene: "雨夜天台", title: "等一个人", shotSize: "中景", camera: "平视缓慢推近",
      action: "林夏站在雨中回头，风衣下摆被风吹起", characters: ["林夏"], durationSec: 5,
      visualPrompt: "雨夜天台，林夏回头，冷色霓虹，电影感写实",
      videoPrompt: "雨水持续落下，林夏缓慢回头，镜头轻推，衣摆微动",
      dialogue: [{ speaker: "林夏", text: "你终于来了。", tone: "压低声音", volume: "轻声", pace: "缓慢", subtext: "她既期待又害怕", action: "手指攥紧" }],
    }],
  };
}

function answerFor(user) {
  if (user.includes("判定唯一标准风格")) {
    return {
      styleId: "style-korean-webtoon-realism",
      styleName: "韩漫硬派格斗",
      confidence: 0.88,
      alternatives: [{ styleId: "style-eastern-xianxia", styleName: "写实东方仙侠", confidence: 0.41, reason: "同为东方取向，但媒材更偏写实" }],
      evidence: ["都市雨夜的暗色场景", "冷色霓虹与发光能量氛围", "高对比电影光影与雨夜反光"],
      description: "都市雨夜的暗黑异能氛围，冷蓝紫与电光青高对比，神秘能量光效。",
      palette: ["#1b2a3a", "#f2a65a", "#7a8fa6"],
      lighting: "冷色环境光配暖色霓虹轮廓光，明暗对比克制",
      texture: "真实皮肤与布料材质，细胶片颗粒，湿润地面反光",
      linework: "无",
      composition: "低机位中景，人物居中偏右，背景霓虹虚化",
      camera: "浅景深，缓慢推近",
      animation: "不适用",
      modifiersZh: "雨夜湿地反光，冷蓝阴影，暖色霓虹轮廓光，细腻胶片颗粒，克制的明暗对比",
      modifiersEn: "rainy night reflections, cold blue shadows, warm neon rim light, fine film grain",
      negativePrompt: "cartoon, anime, flat shading, watermark, text",
      recommendedAspect: "16:9",
      warnings: [],
    };
  }
  if (user.includes("任务：把小说改编为可拍摄的短片剧本与分镜")) return scriptJSON();
  if (user.includes("任务：根据小说和已有剧本，设计/补全可视觉化的人物设定")) {
    return { characters: [{ name: "林夏", role: "主角", age: "24", gender: "女", appearanceMode: "sheet", appearanceText: "黑色齐肩短发，浅灰风衣，身形清瘦，左耳银色耳钉", threeViewPrompt: "角色三视图，正面侧面背面全身，纯白背景", voice: { timbre: "清冷", tone: "克制", speed: "偏慢", accent: "无" }, notes: "外冷内热" }] };
  }
  if (user.includes("任务：根据小说、剧本与人物，设计/补全统一的场景设定")) {
    return { scenes: [{ name: "雨夜天台", location: "旧公寓天台", timeOfDay: "深夜", weather: "小雨", mood: "压抑而克制", refMode: "ref", description: "生锈的水塔、积水反光的混凝土地面、远处霓虹与冷色路灯", prompt: "场景设定参考图，雨夜旧公寓天台，空镜，冷色霓虹，广角写实" }] };
  }
  if (user.includes("任务：为每个已有镜头编写或润色台词")) {
    const id = /- \[(shot_[^\]]+)\]/.exec(user)?.[1];
    return { shots: [{ id, title: "等一个人", dialogue: [{ speaker: "林夏", text: "你终于来了。", tone: "压低声音", volume: "轻声", pace: "缓慢", subtext: "她既期待又害怕", action: "手指攥紧" }] }] };
  }
  if (user.includes("任务：把小说（及已有剧本）改编为可直接生产的漫画分镜")) {
    return {
      characters: [{ name: "林夏", role: "主角", appearance: "黑色齐肩短发，浅灰风衣，左耳银色耳钉" }],
      scenes: [{ name: "雨夜天台", description: "雨夜天台，积水反光，冷色霓虹" }],
      comic: { pages: [1, 2, 3, 4].map((pageNo) => ({
        pageNo, title: pageNo === 1 ? "雨夜重逢" : `雨夜第${pageNo}页`, layout: "1x2",
        panels: [1, 2].map((panelNo) => ({
          title: panelNo === 1 ? "回头" : `第${pageNo}页第${panelNo}格`,
          scene: "雨夜天台", shotSize: "中景", camera: "平视", action: "林夏在雨中回头",
          characters: ["林夏"], visualPrompt: "漫画分镜，雨夜天台，林夏回头，冷色霓虹，无文字",
          bubbles: [{ type: "speech", speaker: "林夏", text: "你终于来了。", tone: "压低声音", volume: "轻声", pace: "缓慢", subtext: "怕听到答案" }],
        })),
      })) },
    };
  }
  if (user.includes("任务：为每个镜头、每个角色、每个场景、每个漫画画格和整部作品编写")) {
    const shotId = /- \[(shot_[^\]]+)\]/.exec(user)?.[1];
    const pageId = /"pageId":\s*"(page_[^"]+)"/.exec(user)?.[1];
    const panelId = /"id":\s*"(panel_[^"]+)"/.exec(user)?.[1];
    return {
      style: { name: "雨夜电影感", prompt: "电影感写实，雨夜冷色霓虹，浅景深，人物一致", negativePrompt: "lowres, watermark", aspect: "16:9", width: 1024, height: 576 },
      characters: [], scenes: [],
      shots: shotId ? [{ id: shotId, title: "等一个人", visualPrompt: "雨夜天台，林夏浅灰风衣回头，冷色霓虹，电影感写实", negativePrompt: "text, watermark", videoPrompt: "雨水持续，林夏回头，镜头轻推，人物一致，画面稳定" }] : [],
      pages: pageId ? [{ pageId, panels: panelId ? [{ id: panelId, visualPrompt: "漫画格：雨夜天台，林夏回头，无文字无气泡", negativePrompt: "text, bubble" }] : [] }] : [],
    };
  }
  if (user.includes("按作者的自由指令修改/补充作品")) return { notes: "自定义修改已应用" };
  return { notes: "未识别的请求，保留原内容" };
}

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const bodyText = Buffer.concat(chunks).toString("utf8");
  if (req.url === "/v1/images/generations") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [{ b64_json: PNG_B64 }] }));
    return;
  }
  if (req.url === "/v1/chat/completions") {
    const body = JSON.parse(bodyText || "{}");
    const user = [...(body.messages ?? [])].reverse().find((m) => m.role === "user")?.content ?? "";
    const userText = Array.isArray(user) ? user.map((part) => part?.text ?? "").filter(Boolean).join("\n") : String(user);
    const text = JSON.stringify(answerFor(userText));
    if (body.stream === false) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: text } }] }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    for (let i = 0; i < text.length; i += 60) {
      const delta = text.slice(i, i + 60);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n`);
      await sleep(2);
    }
    res.write("data: [DONE]\n\n");
    res.end();
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end("{}");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/v1`;

const workspace = path.join(tmp, "workspace");
await fs.mkdir(workspace, { recursive: true });
const store = new StudioStore(workspace);
await store.ensure();
const settings = await store.writeSettings({
  ...DEFAULT_SETTINGS,
  llm: { ...DEFAULT_SETTINGS.llm, baseUrl, model: "mock-llm", stream: true },
});
assert.equal(settings.llm.baseUrl, baseUrl);

const agent = { sessionId: "sess-test", session: { id: "sess-test" } };
const llmCalls = [];
const imageSaves = [];
const modelSelection = { provider: "mock-provider", model: "mock-llm", reasoningEffort: "medium" };
agent.model = { current: () => modelSelection };
const mockAttachments = {
  async saveImage({ data, mediaType }) {
    imageSaves.push({ bytes: data?.byteLength ?? 0, mediaType });
    return { attachmentId: `att_${imageSaves.length}`, mediaType, bytes: data?.byteLength ?? 0, width: 1, height: 1 };
  },
};
const mockLlm = {
  async *stream(request) {
    llmCalls.push(request);
    const user = [...(request.messages ?? [])].reverse().find((m) => m.role === "user");
    const userText = Array.isArray(user?.content)
      ? user.content.filter((p) => p?.type === "text").map((p) => p.text).join("\n")
      : String(user?.content ?? "");
    const source = `${request.system ?? ""}\n${userText}`;
    const text = JSON.stringify(answerFor(source));
    for (let i = 0; i < text.length; i += 60) {
      yield { type: "text-delta", index: 0, text: text.slice(i, i + 60) };
      await sleep(2);
    }
    yield { type: "finish", reason: { kind: "stop" } };
  },
};
const ctx = {
  provide() {},
  agents: { get: (id) => (id === "sess-test" ? agent : null) },
  workingDirectory: { ensure: async () => workspace },
  typert: { register() {} },
  get(name) {
    if (name === "llm") return mockLlm;
    if (name === "attachments") return mockAttachments;
    if (name === "agents") return this.agents;
    if (name === "agentDefaultModel") return { currentSelection: () => modelSelection };
    if (name === "workingDirectory") return this.workingDirectory;
    if (name === "typert") return this.typert;
    return null;
  },
};
const remote = new NovelStudioRemote(ctx);
const tools = buildTools({ ctx: { workingDirectory: ctx.workingDirectory, tools: { register() {} } } });
const tool = (name) => tools.find((t) => t.name === name);
const exec = { agent };

async function waitIdle(projectId, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (!aiBusy(projectId)) return;
    await sleep(40);
  }
  throw new Error("等待 AI 流程结束超时");
}

// 0) 没有已打开项目时不应自动进入第一个项目
const initial = await remote.getState("sess-test", {});
assert.equal(initial.code, "OK");
assert.equal(initial.project, null);
assert.equal(initial.activeProjectId, null);
const noProjectStatus = await tool("novel_studio_status").execute({}, exec);
assert.equal(noProjectStatus.ok, false);
assert.equal(noProjectStatus.code, "NO_PROJECT");

// 0b) 空小说原文不能创建项目；空内容不能启动 AI
const emptyCreate = await tool("novel_studio_projects").execute({ action: "create", title: "空项目", novelText: "   \n " }, exec);
assert.equal(emptyCreate.ok, false);
assert.equal(emptyCreate.code, "EMPTY_NOVEL");
await assert.rejects(() => remote.createProject("sess-test", { title: "空项目", novelText: "" }), (e) => e.code === "EMPTY_NOVEL");

// 1) actions 输出 envelope 形状
let created = await tool("novel_studio_projects").execute({ action: "create", title: "雨夜测试", novelText: "雨夜里，林夏在天台等一个人。", format: "video", styleName: "电影感写实" }, exec);
assert.equal(created.ok, true);
assert.ok(created.projectId);
const projectId = created.projectId;

// 2) 修改设置（工具路径）
const setRes = await tool("novel_studio_settings").execute({
  action: "set",
  settings: { llm: { baseUrl, model: "mock-llm", memorySessionId: "sess-mem-test", memoryMaxChars: 6000 } },
}, exec);
assert.equal(setRes.ok, true);
assert.equal(setRes.settings.llm.apiKey, "");
assert.equal(setRes.settings.llm.memorySessionId, "sess-mem-test");
const setVisionRes = await tool("novel_studio_settings").execute({ action: "set", settings: { vision: { model: "mock-vision", apiKey: "sk-vision" } } }, exec);
assert.equal(setVisionRes.ok, true);
assert.equal(setVisionRes.settings.vision.model, "mock-vision");
assert.equal(setVisionRes.settings.vision.apiKey, "********");
assert.equal((await store.readSettings()).vision.apiKey, "sk-vision");

// 3) 视频全流程 AI：script → characters → scenes → dialogues → prompts
const aiRes = await tool("novel_studio_ai").execute({ action: "pipeline", instruction: "保持冷峻克制的基调" }, exec);
assert.equal(aiRes.ok, true, JSON.stringify(aiRes));
const pipelineAnchor = aiRes.activityId;
await waitIdle(projectId);
let project = await store.loadProject(projectId);
assert.equal(project.content.script.logline, "雨夜，林夏在天台等一个人。");
assert.equal(project.content.characters.length, 1);
assert.equal(project.content.characters[0].appearanceMode, "sheet");
assert.equal(project.content.scenes.length, 1);
assert.equal(project.content.shots.length, 1);
const shot = project.content.shots[0];
assert.equal(shot.dialogue.length, 1);
assert.equal(shot.dialogue[0].tone, "压低声音");
assert.equal(shot.dialogue[0].subtext, "她既期待又害怕");
assert.ok(shot.visualPrompt.includes("雨夜天台"));
assert.ok(shot.videoPrompt.includes("雨水持续"));
assert.equal(project.content.style.name, "电影感写实");
const scriptAct = project.activity.find((a) => a.action === "script");
assert.ok(scriptAct && scriptAct.status === "done");
assert.ok((scriptAct.diff ?? []).length > 0, "活动应记录改动 diff");
assert.ok(String(scriptAct.detail).includes("林夏"), "活动应保留模型流式输出");

// 4) 状态工具
const status = await tool("novel_studio_status").execute({ projectId }, exec);
assert.equal(status.ok, true);
assert.equal(status.busy.ai, false);
assert.ok(status.artifacts.length === 0);

// 5) 提示词组装：含风格、人物固定外貌、场景、台词语气
const composed = await tool("novel_studio_generate").execute({ kind: "image", targetType: "shotImage", targetId: shot.id, composeOnly: true }, exec);
assert.equal(composed.ok, true);
const composedText = composed.composed.prompt;
assert.ok(
  composedText.includes("【画风锁定】")
  && composedText.includes("【人物一致性锁定")
  && composedText.includes("【场景一致性锁定")
  && composedText.includes("【本镜台词与语气（表演参考）】"),
  `composed prompt: ${composedText}`,
);
assert.ok(composedText.includes("压低声音"));

// 6) 并发冲突保护：旧 revision 保存被拒
let conflict = null;
try { await store.saveContent(projectId, project.content, project.contentRevision - 1); } catch (e) { conflict = e; }
assert.equal(conflict?.code, "REVISION_CONFLICT");

// 7) remote 服务：getState / saveContent / 设置掩码 / 保存合成图
const remoteState = await remote.getState("sess-test", {});
assert.equal(remoteState.code, "OK");
assert.equal(remoteState.project.id, projectId);
assert.equal(remoteState.busy.ai, false);
assert.ok(remoteState.styleLibrary?.library?.length >= 12, "画风库至少应有 12 档");
assert.ok(remoteState.styleLibrary?.library?.every((s) => s.track), "画风库缺少用途（漫剧/漫画）字段");
assert.equal(remoteState.styleLibrary?.custom?.length, 0);
assert.equal(remoteState.settings.llm.apiKey, "");
assert.equal(remoteState.settings.image.apiKey, "");
const saved = await remote.saveProject("sess-test", { projectId, expectedRevision: project.contentRevision, content: project.content });
assert.equal(saved.code, "OK");
assert.ok(saved.contentRevision > project.contentRevision);
project = await store.loadProject(projectId);

// 8) 图片生成：mock OpenAI 兼容图片接口（角色三视图）
await tool("novel_studio_settings").execute({ action: "set", settings: { image: { backend: "openai", baseUrl, model: "mock-image", apiKey: "sk-test" } } }, exec);
const charId = project.content.characters[0].id;
const genRes = await tool("novel_studio_generate").execute({ kind: "image", targetType: "characterSheet", targetId: charId }, exec);
assert.equal(genRes.ok, true, JSON.stringify(genRes));
const generationJobId = genRes.jobId;
let job;
for (let i = 0; i < 100; i++) {
  job = (await store.loadProject(projectId)).jobs.find((j) => j.id === generationJobId);
  if (job && ["done", "error", "interrupted"].includes(job.status)) break;
  await sleep(50);
}
assert.equal(job?.status, "done", `job: ${JSON.stringify(job)}`);
project = await store.loadProject(projectId);
assert.ok(project.artifacts[`char:${charId}:threeview`]?.asset);
const asset = await store.readAsset(projectId, project.artifacts[`char:${charId}:threeview`].asset);
assert.ok(asset.buffer.length > 0);

// 9) 视频生成缺少工作流时给出清晰配置错误
await tool("novel_studio_settings").execute({ action: "set", settings: { video: { workflowFile: "", baseUrl } } }, exec);
const vid = await tool("novel_studio_generate").execute({ kind: "video", targetType: "shotVideo", targetId: shot.id }, exec);
assert.equal(vid.ok, true, JSON.stringify(vid));
let vidJob;
for (let i = 0; i < 100; i++) {
  vidJob = (await store.loadProject(projectId)).jobs.find((j) => j.id === vid.jobId);
  if (vidJob && ["done", "error", "interrupted"].includes(vidJob.status)) break;
  await sleep(50);
}
assert.equal(vidJob?.status, "error");
assert.ok(String(vidJob.error).includes("工作流"), vidJob.error);

// 9b) 过程记录删除：只删 activity / job 记录，不改项目内容与已生成产物；不存在的 id 明确报错
{
  const before = await store.loadProject(projectId);
  const artifactKey = `char:${charId}:threeview`;
  const delAct = await remote.deleteActivity("sess-test", { projectId, activityId: scriptAct.id });
  assert.equal(delAct.code, "OK", JSON.stringify(delAct));
  assert.equal(delAct.removed, true);
  const afterAct = await store.loadProject(projectId);
  assert.equal(afterAct.activity.some((a) => a.id === scriptAct.id), false, "activity should be removed");
  assert.equal(afterAct.content.script.logline, before.content.script.logline, "project content must stay intact");
  assert.ok(afterAct.activity.length < before.activity.length);

  const delJob = await remote.deleteJob("sess-test", { projectId, jobId: generationJobId });
  assert.equal(delJob.code, "OK", JSON.stringify(delJob));
  const delErrJob = await remote.deleteJob("sess-test", { projectId, jobId: vid.jobId });
  assert.equal(delErrJob.code, "OK", JSON.stringify(delErrJob));
  const afterJobs = await store.loadProject(projectId);
  assert.equal(afterJobs.jobs.some((j) => j.id === generationJobId), false, "done job should be removed");
  assert.equal(afterJobs.jobs.some((j) => j.id === vid.jobId), false, "error job should be removed");
  assert.ok(afterJobs.artifacts[artifactKey]?.asset, "artifact must be kept after deleting job record");

  await assert.rejects(() => remote.deleteActivity("sess-test", { projectId, activityId: "act-nope" }), (e) => e.code === "ACTIVITY_NOT_FOUND");
  await assert.rejects(() => remote.deleteJob("sess-test", { projectId, jobId: "job-nope" }), (e) => e.code === "JOB_NOT_FOUND");
  await assert.rejects(() => remote.deleteActivity("sess-test", { projectId }), (e) => e.code === "BAD_ARGS");
}

// 9c) 删除画格图片 artifact（漫画单图删除 + 自动重试）与远程方法白名单
{
  const { METHODS } = await import("../lib/remote-contract.js");
  assert.ok(METHODS.includes("deleteArtifact"), "remote contract must allow deleteArtifact");
  const delArt = await remote.deleteArtifact("sess-test", { projectId, key: `char:${charId}:threeview` });
  assert.equal(delArt.code, "OK", JSON.stringify(delArt));
  const afterArt = await store.loadProject(projectId);
  assert.equal(afterArt.artifacts[`char:${charId}:threeview`], undefined, "artifact should be removed");
  await assert.rejects(() => remote.deleteArtifact("sess-test", { projectId, key: "missing:key:x" }), (e) => e.code === "TARGET_NOT_FOUND");
}

// 10) 漫画全流程 AI：script → characters → scenes → comic → prompts
const comicRes = await remote.createProject("sess-test", { title: "雨夜漫画", novelText: "雨夜里，林夏在天台等一个人。", format: "comic", styleName: "日系赛璐璐" });
assert.equal(comicRes.code, "OK");
const comicId = comicRes.projectId;
const comicAi = await tool("novel_studio_ai").execute({ projectId: comicId, action: "pipeline" }, exec);
assert.equal(comicAi.ok, true, JSON.stringify(comicAi));
await waitIdle(comicId);
const comic = await store.loadProject(comicId);
  assert.equal(comic.content.comic.pages.length, 4);
const panel = comic.content.comic.pages[0].panels[0];
assert.equal(panel.bubbles.length, 1);
assert.equal(panel.bubbles[0].tone, "压低声音");
assert.equal(panel.bubbles[0].pace, "缓慢");
assert.ok(panel.visualPrompt.includes("漫画格"));
// 漫画页合成图
const composite = await remote.saveComposite("sess-test", { projectId: comicId, pageId: comic.content.comic.pages[0].id, dataUrl: `data:image/png;base64,${PNG_B64}` });
assert.equal(composite.code, "OK");
assert.ok(composite.artifact.asset);

// 11) 漫画模式下 dialogues 被拒绝
const badDialogues = await tool("novel_studio_ai").execute({ projectId: comicId, action: "dialogues" }, exec);
assert.equal(badDialogues.ok, false);
assert.equal(badDialogues.code, "FORMAT_MISMATCH");

// 12) 导出 Markdown / SRT
const md = await remote.exportProject("sess-test", { projectId, kind: "md" });
assert.equal(md.code, "OK");
assert.ok(md.filename.endsWith(".md") && md.content.includes("林夏"));
const srt = await remote.exportProject("sess-test", { projectId, kind: "srt" });
assert.equal(srt.code, "OK");
assert.ok(srt.content.includes("你终于来了"));

// 13) 参考图自动识别画风 → 一键套用 → 全流程锁定（mock 视觉模型）
const styleStart = await remote.startStyleAnalysis("sess-test", {
  projectId,
  sourceType: "image",
  sourceName: "雨夜参考图.png",
  frames: [`data:image/png;base64,${PNG_B64}`],
  note: "测试参考图",
});
assert.equal(styleStart.code, "OK", JSON.stringify(styleStart));
let styleTask = null;
for (let i = 0; i < 200; i++) {
  const state = await remote.getState("sess-test", { projectId });
  styleTask = state.styleTask;
  if (styleTask && ["done", "error", "cancelled"].includes(styleTask.status)) break;
  await sleep(50);
}
assert.equal(styleTask?.status, "done", `style task: ${JSON.stringify(styleTask)}`);
assert.equal(styleTask.libraryId, "style-korean-webtoon-realism");
assert.equal(styleTask.style?.libraryId, "style-korean-webtoon-realism");
assert.equal(styleTask.style?.kind, "analyzed");
assert.ok(styleTask.style?.id?.startsWith("custom_"));
assert.ok(styleTask.style?.evidence?.length >= 2);
assert.ok(styleTask.style?.prompt?.includes("参考画面补充特征"));
const styles = await remote.listStyles("sess-test");
assert.equal(styles.code, "OK");
assert.ok(styles.counts.library >= 12, "画风库至少 12 档");
assert.ok(styles.counts.custom >= 1);
assert.equal(styles.taxonomy?.schoolOrder?.length, 12);
assert.ok(styles.library.every((s) => s.major && s.school && s.fine), "every library style has A/B/C classification");
assert.deepEqual([...new Set(styles.library.map((s) => s.major))].sort(), ["写实", "动漫"].sort(), "only realistic and anime top categories");
assert.equal(styles.library.filter((s) => s.major === "写实").length, 1);
assert.equal(styles.library.filter((s) => s.major === "动漫").length, styles.library.length - 1);
const pickedStyle = styles.library.find((s) => s.id === "style-korean-webtoon-realism");
assert.equal(pickedStyle?.school, "韩漫");
assert.equal(pickedStyle?.fine, "韩漫硬派格斗");
assert.equal(pickedStyle?.preview, undefined, "no pre-generated styles are shipped; previews are optional and user-supplied");
const fresh = await store.loadProject(projectId);
const applied = await remote.applyStyle("sess-test", { projectId, styleId: styleTask.style.id, expectedRevision: fresh.contentRevision });
assert.equal(applied.code, "OK", JSON.stringify(applied));
const afterStyle = await store.loadProject(projectId);
assert.equal(afterStyle.content.style.presetSource, "analyzed");
assert.equal(afterStyle.content.style.locked, true);
assert.equal(afterStyle.content.style.name, "韩漫条漫·硬派都市");
assert.equal(afterStyle.content.style.negativePrompt, "cartoon, anime, flat shading, watermark, text");
const styledShot = afterStyle.content.shots[0];
const overridden = await remote.composePrompt("sess-test", {
  projectId, kind: "image", targetType: "shotImage", targetId: styledShot.id,
  prompt: "作者额外要求：暖色侧光", negativePrompt: "extra-bad",
});
assert.equal(overridden.code, "OK", JSON.stringify(overridden));
assert.ok(overridden.prompt.startsWith("【国内审美强制规则"), overridden.prompt.slice(0, 120));
assert.ok(overridden.prompt.includes("【画风锁定】"), overridden.prompt.slice(0, 300));
assert.ok(overridden.prompt.includes("STYLE LOCK"));
assert.ok(overridden.prompt.includes("【人物一致性锁定"));
assert.ok(overridden.prompt.includes("【场景一致性锁定"));
assert.ok(overridden.prompt.includes("作者额外要求：暖色侧光"));
assert.ok(overridden.negativePrompt.includes("style drift"));
assert.ok(overridden.negativePrompt.includes("inconsistent character"));
assert.ok(overridden.negativePrompt.includes("extra-bad"));
const sheetCompose = await remote.composePrompt("sess-test", {
  projectId, kind: "image", targetType: "characterSheet", targetId: afterStyle.content.characters[0].id,
});
assert.equal(sheetCompose.code, "OK", JSON.stringify(sheetCompose));
assert.ok(sheetCompose.prompt.startsWith("【国内审美强制规则"));
assert.ok(sheetCompose.prompt.includes("【画风锁定】"));
assert.ok(sheetCompose.prompt.includes("【人物一致性锁定"));
const videoCompose = await remote.composePrompt("sess-test", {
  projectId, kind: "video", targetType: "shotVideo", targetId: styledShot.id,
});
assert.equal(videoCompose.code, "OK", JSON.stringify(videoCompose));
assert.ok(videoCompose.prompt.includes("【画风锁定】"));
assert.ok(videoCompose.prompt.includes("【场景一致性锁定"));
assert.ok(videoCompose.prompt.includes("【动态与一致性要求】"));
const deletedStyle = await remote.deleteStyle("sess-test", { styleId: styleTask.style.id });
assert.equal(deletedStyle.code, "OK", JSON.stringify(deletedStyle));
const stylesAfterDelete = await remote.listStyles("sess-test");
assert.equal(stylesAfterDelete.counts.custom, 0);

// 14) 从 87 风格库一键创建项目，画风锁定与标准提示词写入项目
const styledProjectRes = await tool("novel_studio_projects").execute({
  action: "create", title: "风格库测试", novelText: "雨夜，林夏在天台等一个人。",
  format: "video", styleId: "style-eastern-xianxia",
}, exec);
assert.equal(styledProjectRes.ok, true, JSON.stringify(styledProjectRes));
const styledProject = await store.loadProject(styledProjectRes.projectId);
assert.equal(styledProject.content.style.presetId, "style-eastern-xianxia");
assert.equal(styledProject.content.style.presetSource, "library");
assert.equal(styledProject.content.style.locked, true);
assert.equal(styledProject.content.style.name, "写实漫剧·真人质感");
assert.ok(styledProject.content.style.prompt.length > 20);
assert.equal(styledProject.content.style.category, "写实 / 奇幻/神话/魔幻现实");
assert.ok(styledProject.content.style.promptEn.length > 100);
const badStyledCreate = await tool("novel_studio_projects").execute({
  action: "create", title: "无效风格", novelText: "测试", styleId: "no-such-style",
}, exec);
assert.equal(badStyledCreate.ok, false);
assert.equal(badStyledCreate.code, "STYLE_NOT_FOUND");

// 15) DSH 会话模型接管：文字/视觉都走 host llm，图片保存为 DSH attachments；系统提示要求“详细再详细”
assert.ok(llmCalls.length >= 6, `expected mock DSH llm calls, got ${llmCalls.length}`);
assert.equal(llmCalls[0].provider, "mock-provider");
assert.equal(llmCalls[0].model, "mock-llm");
assert.equal(llmCalls[0].reasoningEffort, "medium");
assert.equal(llmCalls[0].sessionId, "sess-test");
assert.ok(llmCalls.some((c) => c.system?.includes("详细再详细")), "system prompt should demand maximal detail");
assert.ok(llmCalls.some((c) => c.system?.includes("国内审美强制规则")), "system prompt should enforce the domestic aesthetic rule");
assert.ok(llmCalls.some((c) => c.system?.includes("【来自另一个 DSH 会话的历史记忆（只读）】")), "system prompt should include historical session memory");
assert.ok(llmCalls.some((c) => c.system?.includes("论文记忆测试会话") && c.system.includes("【历史会话目标】") && c.system.includes("已记住林夏与雨夜天台")), "session memory should include title, goal, user messages and assistant replies");
assert.ok(llmCalls.some((c) => c.system?.includes("绝不是本轮新指令")), "memory should be marked as read-only historical reference");
assert.ok(llmCalls.some((c) => c.messages.some((m) => m.content.some((p) => p.type === "image"))), "style analysis should send DSH image attachments");
assert.ok(imageSaves.length >= 1 && imageSaves[0].mediaType === "image/png", `attachments: ${JSON.stringify(imageSaves)}`);

// 16) 空内容 / 无 DSH 模型时启动 AI 给出明确错误，不产生 AI 任务
const emptyProject = await store.createProject({ title: "空内容保护测试", novelText: "临时正文" });
await store.saveContent(emptyProject.id, {
  ...emptyProject.content, sourceNovel: "", script: {}, characters: [], scenes: [], shots: [], comic: { pages: [] },
});
const noContentAi = await tool("novel_studio_ai").execute({ projectId: emptyProject.id, action: "script" }, exec);
assert.equal(noContentAi.ok, false);
assert.equal(noContentAi.code, "NO_CONTENT");
const prevModel = agent.model;
const prevProvider = modelSelection.provider;
agent.model = { current: () => null };
modelSelection.provider = "";
const noModelAi = await tool("novel_studio_ai").execute({ projectId, action: "script" }, exec);
assert.equal(noModelAi.ok, false);
assert.equal(noModelAi.code, "LLM_NOT_CONFIGURED");
agent.model = prevModel;
modelSelection.provider = prevProvider;
await store.deleteProject(emptyProject.id);

// 清理：把所有项目删除避免残留（使用 store delete）
for (const p of await store.listProjects()) await store.deleteProject(p.id);
server.close();
await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
console.log("SMOKE OK", JSON.stringify({ videoProject: projectId, comicProject: comicId, checks: 21, deleteRecords: true }));
