/**
 * 创作任务：小说 → 剧本/角色/场景/台词语气/画面提示词。
 * 所有文字与视觉识别都调用 DSH 会话自身的模型（ctx.llm）；本地接口只负责图片/视频生成。
 * 所有内容修改都写入项目文件，活动日志中的 detail 实时追加模型流式输出。
 */
import { DEFAULT_SETTINGS, DEFAULT_LLM_PROMPT, newId, newCharacter, newScene, newDialogue, newShot, newBubble, newComicPage, newComicPanel } from "./store.js";
import { compileVisual, normalizeSpec } from "./prompt-compiler.js";
import { DOMESTIC_AESTHETIC_RULE } from "./aesthetic.js";
import { runtime } from "./runtime.js";
import { loadSessionMemory } from "./session-memory.js";
import { adultPromptFor } from "./adult-mode.js";

/* DSH Host 上下文：由 index.js / remote.js 注入。只有取得它之后，文字任务和画风识别才能运行。 */
let dshContext = null;

/** 绑定 DSH Host 上下文（含 llm / attachments / agents 服务）。 */
export function configureDsh(ctx) {
  if (ctx && typeof ctx.get === "function") dshContext = ctx;
}

function dshService(name) {
  if (!dshContext) return null;
  try { return dshContext.get(name) ?? null; } catch { return null; }
}

export function dshModelInfo(sessionId) {
  try {
    const agent = sessionId && dshService("agents")?.get?.(sessionId);
    const selection = agent?.model?.current?.() || dshService("agentDefaultModel")?.currentSelection?.();
    if (!selection?.provider || !selection?.model) return null;
    return { provider: selection.provider, model: selection.model, reasoningEffort: selection.reasoningEffort || null };
  } catch { return null; }
}

/** 项目里是否存在可创作的内容（小说原文或任一已创作阶段结果）。 */
export function hasCreationContent(content) {
  const c = content && typeof content === "object" ? content : {};
  const script = c.script && typeof c.script === "object" ? c.script : {};
  return Boolean(
    String(c.sourceNovel ?? "").trim()
    || String(c.synopsis ?? "").trim()
    || String(c.notes ?? "").trim()
    || String(script.logline ?? "").trim()
    || String(script.synopsis ?? "").trim()
    || String(script.scriptText ?? "").trim()
    || (Array.isArray(c.characters) && c.characters.length)
    || (Array.isArray(c.scenes) && c.scenes.length)
    || (Array.isArray(c.shots) && c.shots.length)
    || (Array.isArray(c.comic?.pages) && c.comic.pages.length)
  );
}

function assertAiStartable(project, sessionId) {
  if (!hasCreationContent(project?.content)) {
    throw new AiError("项目里还没有小说原文或创作内容。请先在「项目」页填写并保存小说原文，再启动 AI 创作。", "NO_CONTENT");
  }
  if (!dshModelInfo(sessionId)) {
    throw new AiError("当前 DSH 会话还没有选择模型。请在 DSH 会话顶部选择一个可用模型后再启动 AI 创作。", "LLM_NOT_CONFIGURED");
  }
}

export const AI_ACTIONS = {
  script: { title: "AI 改编剧本与分镜", progress: 0.2 },
  characters: { title: "AI 设计人物设定", progress: 0.2 },
  scenes: { title: "AI 设计场景设定", progress: 0.2 },
  dialogues: { title: "AI 编写台词与语气", progress: 0.2 },
  comic: { title: "AI 改编漫画分镜", progress: 0.2 },
  bubbles: { title: "AI 补气泡台词", progress: 0.1 },
  prompts: { title: "AI 编写画面/视频提示词", progress: 0.2 },
  custom: { title: "AI 自由指令", progress: 0.2 },
};

export class AiError extends Error {
  constructor(message, code = "AI_ERROR", extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

function clip(text, max) {
  const s = String(text ?? "");
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n…（原文过长，已截断，原文共 ${s.length} 字）`;
}

function listNames(items, field = "name") {
  return (items ?? []).map((x) => x?.[field]).filter(Boolean).join("、");
}

function projectContext(project, settings, budget) {
  const c = project.content;
  const parts = [];
  parts.push(`【作品】${c.title || "未命名"}`);
  if (c.style?.name || c.style?.prompt) parts.push(`【视觉风格】${[c.style?.name, c.style?.prompt].filter(Boolean).join("：")}`);
  if (c.synopsis) parts.push(`【已有梗概】${clip(c.synopsis, 2000)}`);
  if (c.script?.logline) parts.push(`【一句话故事】${c.script.logline}`);
  if (c.script?.synopsis) parts.push(`【已有剧本梗概】${clip(c.script.synopsis, 3000)}`);
  if (c.script?.scriptText) parts.push(`【已有剧本正文（节选）】${clip(c.script.scriptText, 5000)}`);
  if (c.characters?.length) {
    parts.push(`【已有人物】\n${c.characters.map((x) => `- ${x.name}（${x.role}，${x.age || "年龄未定"}，${x.gender || "性别未定"}）：${clip(x.appearanceText, 1400)}${x.voice ? `；声音：${JSON.stringify(x.voice)}` : ""}`).join("\n")}`);
  }
  if (c.scenes?.length) {
    parts.push(`【已有场景】\n${c.scenes.map((x) => `- ${x.name}：${clip(x.description, 1000)}`).join("\n")}`);
  }
  if (c.shots?.length) {
    parts.push(`【已有镜头】\n${c.shots.map((s, i) => `- [${s.id}] ${i + 1}. ${s.title}｜${s.shotSize}/${s.camera}｜${clip(s.action, 500)}${s.dialogue?.length ? `｜台词：${clip(s.dialogue.map((d) => `${d.tone || ""}/${d.pace || ""}/${d.text || ""}/${d.action || ""}`).join("；"), 600)}` : ""}${(s.innerMonologue || s.state || s.expression) ? `｜旁支：独白=${clip(s.innerMonologue || "", 120)}；状态=${clip(s.state || "", 80)}；表情=${clip(s.expression || "", 80)}` : ""}`).join("\n")}`);
  }
  if (c.comic?.pages?.length) {
    parts.push(`【已有漫画页】\n${c.comic.pages.map((p) => `- 第${p.pageNo}页「${p.title || "未命名"}」${p.layout}，${p.panels?.length ?? 0} 格`).join("\n")}`);
  }
  if (c.notes) parts.push(`【作者备注】${clip(c.notes, 2000)}`);
  parts.push(`【小说原文】\n${clip(c.sourceNovel, budget)}`);
  return parts.join("\n\n");
}

const DETAIL_RULES = `【画面规格（spec）硬规则 · 所有阶段通用】
- 你只写短卡，不写长提示词。最终提示词由程序按固定模板编译：字段写对，提示词就精准；写散文只会变慢变糊。
- 卡片字段一律写成“中文｜English”：中文 ≤ 40 字，英文 ≤ 18 个单词；只写看得见的形状、颜色、材质、位置、比例、朝向、光线方向与软硬。
- 禁止抽象评价词（漂亮、唯美、精致、华丽、氛围感强、电影感、高级感、气势）；一律换成形成它的可见特征。
- 人物卡只写一次 lookZh / lookEn：脸型眉眼鼻唇、发型发色、身形比例、由内到外每层服装、鞋袜、配饰、疤痕痣等标志。lookZh 120-220 字，lookEn 60-110 词。之后全片逐字复用，不改脸、不换发型、不换服装。
- 场景卡只写一次 cueZh / cueEn：结构与朝向、墙体门窗地面材质、陈设与道具位置、光源方向、主辅色、空气感。之后全片复用，不重新设计。
- 每个镜头/画格给 spec 八个字段：subject、action、expression、camera、light、palette、props、mood。确实没有的可以留空，但禁止“同上/如前/同前”。
- 动作必须能在一个连续画面里完成；表情写到眉、眼、嘴、视线落点。
- 台词五项：tone、volume、pace、subtext，加说话时的表情与动作；漫画台词 ≤ 24 个汉字。
- 画面里不要文字、不要气泡、不要水印；气泡在排版阶段由程序叠加。
- 同一人物、场景、已锁定画风的固定卡不得改写，只能追加本次动作与镜头。
- 审美：人物是中国/东亚形象，场景是国内生活与建筑；画风只决定媒材。`;

const TASK_TEXT = {
  script: `任务：把小说改编为可拍摄的短片剧本与分镜，并给出主要人物和场景的初始设定。
输出严格 JSON（不要 Markdown 围栏、不要解释）：
{
  "logline": "一句话故事",
  "synopsis": "150-300 字故事梗概",
  "scriptText": "剧本正文：场景标题 + 动作 + 角色名: 台词，只保留关键对白",
  "characters": [{"name":"","role":"主角/配角/反派","age":"","gender":"","lookZh":"固定外貌卡","lookEn":"英文版","voice":{"timbre":"","tone":"","speed":"","accent":""},"notes":""}],
  "scenes": [{"name":"","location":"","timeOfDay":"","weather":"","mood":"","cueZh":"固定场景卡","cueEn":"英文版"}],
  "shots": [{
    "scene":"场景名（必须来自上面 scenes 的 name）",
    "title":"镜头标题",
    "shotSize":"远景/全景/中景/近景/特写",
    "camera":"机位高度、角度与运动",
    "spec":{"subject":"中文｜English","action":"","expression":"","camera":"","light":"","palette":"","props":"","mood":""},
    "characters":["角色名"],
    "durationSec":5,
    "innerMonologue":"此刻内心独白（1-2 句）",
    "state":"身体或情绪状态",
    "expression":"可见表情（眉/眼/嘴/视线）",
    "dialogue":[{"speaker":"角色名","text":"台词","tone":"","volume":"","pace":"","subtext":"","action":""}]
  }]
}
要求：shots 8-14 个；每镜只完成一个连续动作；spec 八个字段尽量填满（宁可短，不可空泛）；无台词写 []。`,

  characters: `任务：根据小说和已有剧本，设计/补全可视觉化的人物设定。
输出严格 JSON（不要 Markdown 围栏、不要解释）：
{
  "characters": [{
    "name":"角色名",
    "role":"主角/配角/反派",
    "age":"年龄或年龄段",
    "gender":"",
    "appearanceMode":"text 或 sheet",
    "lookZh":"固定外貌卡：脸型/眉/眼/鼻/唇/肤色/发型发色/身高体型/每层服装/鞋袜/配饰/标志特征/默认表情与站姿，120-220 字",
    "lookEn":"与 lookZh 完全对应的英文卡，60-110 词",
    "voice": {"timbre":"","tone":"","speed":"","accent":""},
    "notes":"动机、关系与随剧情变化的说明（如有）"
  }]
}
要求：主要人物 2-6 个；同名角色保持已有 lookZh/lookEn 不变，只补缺失项；不得用概括词替代可见细节。`,

  scenes: `任务：根据小说、剧本与人物，设计/补全统一的场景设定。
输出严格 JSON（不要 Markdown 围栏、不要解释）：
{
  "scenes": [{
    "name":"场景名",
    "location":"具体地点与空间名称",
    "timeOfDay":"时间与光线方向/色温/软硬",
    "weather":"天气或空气感",
    "mood":"情绪基调及其视觉成因",
    "refMode":"text 或 ref",
    "cueZh":"固定场景卡：结构朝向/前中后景/材质/陈设位置/光源/主辅色/空气感，不超过 150 字",
    "cueEn":"与 cueZh 完全对应的英文卡，45-90 词"
  }]
}
要求：同名场景保持已有 cueZh/cueEn 一致，只补缺失项；不得只写地点名或氛围词。`,

  dialogues: `任务：为每个已有镜头编写或润色台词，逐句标注语气、音量、语速、潜台词和说话时的表情动作。
输出严格 JSON（不要 Markdown 围栏、不要解释）：
{
  "shots": [{
    "id":"镜头 id（优先使用已有镜头的 id）",
    "dialogue": [{"speaker":"角色名","text":"台词（≤ 30 字）","tone":"","volume":"耳语/轻声/正常/提高/喊叫","pace":"语速与停顿、重音位置","subtext":"潜台词","action":"说话时的眉眼、视线、手势与姿态"}],
    "innerMonologue":"","state":"","expression":""
  }]
}
要求：只输出需要修改的镜头；镜头没有台词时输出 "dialogue": []；已有非空的旁支注释不要改动。`,

  comic: `任务：把小说（及已有剧本）改编为可直接生产的漫画分镜。每页 2-6 格，按阅读顺序分格；每格给画面规格与气泡台词。画面里不要文字或气泡（气泡由排版叠加）。
输出严格 JSON（不要 Markdown 围栏、不要解释）：
{
  "characters": [{"name":"","role":"","age":"","gender":"","lookZh":"固定外貌卡 120-220 字","lookEn":"英文卡 60-110 词"}],
  "scenes": [{"name":"","location":"","timeOfDay":"","weather":"","mood":"","cueZh":"固定场景卡","cueEn":"英文卡"}],
  "comic": {
    "pages": [{
      "pageNo": 1,
      "title": "本页标题",
      "layout": "2x2 或 2x3 或 3x2 或 1x3",
      "panels": [{
        "title": "画格标题",
        "scene": "场景名",
        "shotSize": "远景/全景/中景/近景/特写",
        "camera": "机位、角度与镜头感",
        "spec": {"subject":"中文｜English","action":"","expression":"","camera":"","light":"","palette":"","props":"","mood":""},
        "characters": ["角色名"],
        "innerMonologue": "此刻内心独白",
        "state": "",
        "expression": "",
        "lines": [{"type":"speech|thought|narration|sfx","speaker":"角色名","text":"台词 ≤ 24 字","tone":"","volume":"","pace":"","subtext":""}]
      }]
    }]
  }
}
硬性要求：4-10 页、每页 2-6 格、总计 ≥ 8 格，覆盖开端/发展/转折/结尾；layout 与 panels 数量一致；每格 1-3 条 lines（确实无对白才留空）；speech 的 speaker 必须是该格出场人物。`,

  bubbles: `任务：为漫画每个画格补齐气泡台词。
只输出缺失/需要补充的画格，严格 JSON：
{
  "panels": [{
    "id": "画格 id",
    "pageNo": 1,
    "lines": [{"type":"speech|thought|narration|sfx","speaker":"出场角色名（narration/sfx 可空）","text":"台词 ≤ 24 汉字","tone":"语气","volume":"","pace":"","subtext":""}]
  }]
}
要求：id 必须原样复制已有画格 id；每格 1-3 条，按阅读顺序；speech 必须点名该格出场人物；不重复画面里已经画出来的动作；确实无对白的画格可返回空 lines，不要编造。`,

  prompts: `任务：为每个镜头、每个角色、每个场景、每个漫画画格补齐“固定卡 + 画面规格 spec”。长提示词由程序编译，你只交卡片和规格。
输出严格 JSON（不要 Markdown 围栏、不要解释）：
{
  "style": {"negativePrompt":"需要追加的负面词（可空）"},
  "characters": [{"id":"角色 id","name":"","lookZh":"若已有则原样复制","lookEn":"若已有则原样复制"}],
  "scenes": [{"id":"场景 id","name":"","cueZh":"若已有则原样复制","cueEn":"若已有则原样复制"}],
  "shots": [{"id":"镜头 id","spec":{"subject":"中文｜English","action":"","expression":"","camera":"","light":"","palette":"","props":"","mood":""},"negativePrompt":""}],
  "pages": [{"pageId":"漫画页 id","panels":[{"id":"画格 id","spec":{"subject":"中文｜English","action":"","expression":"","camera":"","light":"","palette":"","props":"","mood":""},"negativePrompt":""}]}]
}
要求：shots 覆盖全部已有镜头、pages 覆盖全部已有画格；没有对应 id 时用 title 匹配；已有锁定画风不要改写名称与风格提示词；只补空，不覆盖非空固定卡。`,

  custom: `任务：按作者的自由指令修改/补充作品。
直接返回一个 JSON 对象；可修改字段：script、characters、scenes、shots、comic、style、synopsis、notes。
修改视觉字段时仍遵守 spec 短卡规则：人物用 lookZh/lookEn，场景用 cueZh/cueEn，镜头/画格用 spec 八字段；不要写长篇提示词。不要输出 Markdown。`,
};

const NEW_OBJECT_SCHEMA = {
  script: `{"script":{"logline":"","synopsis":"","scriptText":""},"characters":[{"name":"","lookZh":"","lookEn":"","voice":{}}],"scenes":[{"name":"","cueZh":"","cueEn":""}],"shots":[{"scene":"","title":"","shotSize":"","camera":"","spec":{},"characters":[],"durationSec":5,"dialogue":[]}],"notes":"说明"}`,
  characters: `{"characters":[{"name":"","role":"","age":"","gender":"","appearanceMode":"text|sheet","lookZh":"","lookEn":"","voice":{"timbre":"","tone":"","speed":"","accent":""},"notes":""}]}`,
  scenes: `{"scenes":[{"name":"","location":"","timeOfDay":"","weather":"","mood":"","refMode":"text|ref","cueZh":"","cueEn":""}]}`,
  dialogues: `{"shots":[{"id":"","dialogue":[{"speaker":"","text":"","tone":"","volume":"","pace":"","subtext":"","action":""}],"innerMonologue":"","state":"","expression":""}]}`,
  comic: `{"characters":[],"scenes":[],"comic":{"pages":[{"pageNo":1,"title":"","layout":"2x2","panels":[{"title":"","scene":"","shotSize":"","camera":"","spec":{},"characters":[],"lines":[{"type":"speech","speaker":"","text":""}]}]}]}}`,
  bubbles: `{"panels":[{"id":"","pageNo":1,"lines":[{"type":"speech","speaker":"","text":"","tone":""}]}]}`,
  prompts: `{"style":{"negativePrompt":""},"characters":[{"id":"","name":"","lookZh":"","lookEn":""}],"scenes":[{"id":"","name":"","cueZh":"","cueEn":""}],"shots":[{"id":"","spec":{},"negativePrompt":""}],"pages":[{"pageId":"","panels":[{"id":"","spec":{},"negativePrompt":""}]}]}`,
  custom: `{"notes":"说明","script":{},"characters":[],"scenes":[],"shots":[],"style":{}}`,
};

export function buildAiMessages(project, action, settings, instruction = "") {
  const llm = { ...DEFAULT_SETTINGS.llm, ...(settings?.llm ?? {}) };
  const budget = Math.max(2000, Number(llm.maxContextChars) || 12000);
  // 漫画形态下“台词”就是气泡台词：共用一条补气泡任务，避免两套写作口径。
  const effectiveAction = action === "dialogues" && project?.content?.format === "comic" ? "bubbles" : action;
  const task = AI_ACTIONS[effectiveAction] ? TASK_TEXT[effectiveAction] : TASK_TEXT.custom;
  const parts = [];
  if (action === "custom") {
    parts.push("作者自由指令：", instruction || "（未提供指令，请在不改动已有结构的前提下补充一段作者备注 notes）");
    parts.push("\n当前作品数据（JSON）：\n" + JSON.stringify(project.content, null, 1).slice(0, budget * 2));
    parts.push("\n请返回 JSON，顶层可用字段：notes、script、characters、scenes、shots、style。");
    parts.push(`\nJSON 形状示例：${NEW_OBJECT_SCHEMA.custom}`);
  } else if (action === "prompts") {
    parts.push(projectContext(project, settings, budget));
    if (project.content.comic?.pages?.length) {
      parts.push(`\n【漫画页与画格明细（供填写 pages 规格）】\n${clip(JSON.stringify(project.content.comic.pages.map((p) => ({ pageId: p.id, pageNo: p.pageNo, title: p.title, panels: (p.panels ?? []).map((x) => ({ id: x.id, title: x.title, sceneId: x.sceneId, characters: x.characters, shotSize: x.shotSize, camera: x.camera, action: x.action, spec: x.spec })) })), null, 1), Math.max(3000, budget))}`);
    }
    parts.push("\n" + task);
    parts.push("\n请严格基于以上固定人物卡、场景卡和镜头/画格 id 填写；id 必须复用原 id。");
  } else if (effectiveAction === "bubbles") {
    parts.push(projectContext(project, settings, budget));
    const detail = (project.content.comic?.pages ?? []).map((p) => ({
      pageNo: p.pageNo,
      panels: (p.panels ?? []).map((x) => ({
        id: x.id, title: x.title,
        characters: (x.characters ?? []).map((cid) => project.content.characters.find((c) => c.id === cid)?.name || cid),
        action: clip(x.action || "", 120),
        expression: x.expression || "",
        already: (x.bubbles ?? []).map((b) => b.text),
      })),
    }));
    parts.push(`\n【画格明细（id 必须原样复制）】\n${clip(JSON.stringify(detail, null, 1), Math.max(4000, budget))}`);
    parts.push("\n" + task);
  } else {
    parts.push(projectContext(project, settings, budget));
    if (instruction?.trim()) parts.push(`\n【作者额外要求】${instruction.trim()}`);
    parts.push("\n" + task);
  }
  parts.push("\n只输出一个 JSON 对象，不要输出任何额外文字。");
  // 细节规则永远强制附加：即使老版本设置里保存过旧系统提示词，也保证“详细再详细”生效。
  const system = `${llm.systemPrompt?.trim() ? llm.systemPrompt : DEFAULT_LLM_PROMPT}\n\n${DETAIL_RULES}\n\n${DOMESTIC_AESTHETIC_RULE}`;
  return [
    { role: "system", content: system },
    { role: "user", content: parts.join("\n") },
  ];
}

export function normalizeBase(base, suffix = "/chat/completions") {
  let url = String(base || "").trim().replace(/\/+$/, "");
  if (!url) throw new AiError("LLM 接口地址为空，请先在「设置」中填写本地 OpenAI 兼容地址。", "LLM_NOT_CONFIGURED");
  if (url.endsWith("/chat/completions")) return url;
  if (url.endsWith("/v1")) return `${url}/chat/completions`;
  if (/\/v\d+(?:beta\d*)?$/.test(url)) return `${url}/chat/completions`;
  return `${url}${suffix}`;
}

function extractContent(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((p) => (typeof p === "string" ? p : p?.text ?? p?.content ?? "")).join("");
  }
  return "";
}

/**
 * 调 DSH 当前会话模型。onDelta({content, reasoning}) 实时回调。
 * 图像以 data URL 传入时，会先保存为 DSH 附件再作为 image block 发送。
 */
function abortError(signal) {
  return signal?.reason === "paused"
    ? new AiError("AI 任务已暂停", "AI_PAUSED")
    : new AiError("AI 任务已取消", "AI_CANCELLED");
}

export async function callLlm(settings, messages, { signal, onDelta = () => {}, sessionId = null } = {}) {
  const ctx = dshContext;
  if (!ctx) throw new AiError("DSH 模型服务尚未接入，请重新加载小说片场插件。", "LLM_NOT_CONFIGURED");
  const llm = typeof ctx.get === "function" ? ctx.get("llm") : null;
  if (!llm || typeof llm.stream !== "function") throw new AiError("当前 DSH 运行环境没有可用的 LLM 服务。", "LLM_NOT_CONFIGURED");
  const info = dshModelInfo(sessionId);
  if (!info) throw new AiError("当前 DSH 会话还没有选择模型。请在 DSH 会话顶部选择一个可用模型后重试。", "LLM_NOT_CONFIGURED");
  const attachments = dshService("attachments");

  const toContent = async (content) => {
    if (typeof content === "string") return [{ type: "text", text: content }];
    if (!Array.isArray(content)) return [{ type: "text", text: String(content ?? "") }];
    const blocks = [];
    for (const part of content) {
      if (typeof part === "string") { blocks.push({ type: "text", text: part }); continue; }
      if (!part || typeof part !== "object") continue;
      if (part.type === "text") { blocks.push({ type: "text", text: String(part.text ?? "") }); continue; }
      const url = part.type === "image_url" ? (part.image_url?.url || "") : part.type === "image" ? (part.url || "") : "";
      if (url) {
        const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(url);
        if (!match) throw new AiError("DSH 图像输入只支持 data URL（图片字节内嵌）。", "LLM_BAD_REQUEST");
        if (!attachments || typeof attachments.saveImage !== "function") throw new AiError("当前 DSH 运行环境没有附件服务，无法发送参考图。", "LLM_NOT_CONFIGURED");
        let mediaType = match[1].toLowerCase();
        if (mediaType === "image/jpg") mediaType = "image/jpeg";
        if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mediaType)) throw new AiError(`不支持的参考图格式：${mediaType}`, "LLM_BAD_REQUEST");
        const bytes = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
        const ref = await attachments.saveImage({ data: new Uint8Array(bytes), mediaType });
        blocks.push({ type: "image", attachment: ref });
        continue;
      }
      if (part.type === "image" && part.attachment) { blocks.push(part); continue; }
      if (typeof part.text === "string") blocks.push({ type: "text", text: part.text });
    }
    return blocks.length ? blocks : [{ type: "text", text: "" }];
  };

  const systemParts = [];
  const dshMessages = [];
  for (const message of messages ?? []) {
    if (!message || typeof message !== "object") continue;
    if (message.role === "system") {
      const text = extractContent(message.content);
      if (text) systemParts.push(text);
      continue;
    }
    if (message.role !== "user") throw new AiError(`DSH 一次性调用不支持 ${message.role} 角色消息；请把上下文合并进用户提示词。`, "LLM_BAD_REQUEST");
    dshMessages.push({ role: "user", content: await toContent(message.content) });
  }
  if (!dshMessages.length) throw new AiError("没有可发送给 DSH 模型的提示词。", "LLM_BAD_REQUEST");

  const llmSettings = { ...DEFAULT_SETTINGS.llm, ...(settings?.llm ?? {}) };
  if (llmSettings.memorySessionId) {
    try {
      const memory = await loadSessionMemory({
        sessionId: llmSettings.memorySessionId,
        maxChars: llmSettings.memoryMaxChars,
      });
      if (memory?.text) systemParts.push(memory.text);
    } catch { /* 历史会话记忆读取失败时静默降级，不阻塞创作 */ }
  }
  const request = {
    provider: info.provider,
    model: info.model,
    ...(info.reasoningEffort ? { reasoningEffort: info.reasoningEffort } : {}),
    messages: dshMessages,
    ...(systemParts.length ? { system: systemParts.join("\n\n") } : {}),
    ...(Number.isFinite(Number(llmSettings.temperature)) ? { temperature: Number(llmSettings.temperature) } : {}),
    ...(Number.isFinite(Number(llmSettings.maxTokens)) ? { maxTokens: Number(llmSettings.maxTokens) } : {}),
    ...(signal ? { signal } : {}),
    ...(sessionId ? { sessionId } : {}),
  };
  const timeout = AbortSignal.timeout(15 * 60 * 1000);
  request.signal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let content = "";
  let reasoning = "";
  try {
    for await (const chunk of llm.stream(request)) {
      if (!chunk || typeof chunk !== "object") continue;
      if (chunk.type === "text-delta" && chunk.text) {
        content += chunk.text;
        onDelta({ content: chunk.text, reasoning: "" });
      } else if (chunk.type === "reasoning-delta" && chunk.text) {
        reasoning += chunk.text;
        onDelta({ content: "", reasoning: chunk.text });
      } else if (chunk.type === "finish") {
        const reason = chunk.reason ?? {};
        if (reason.kind === "aborted") {
          if (signal?.aborted) throw abortError(signal);
          throw new AiError(`DSH 模型调用被中止：${reason.failure?.message || "未知原因"}`, "LLM_STREAM_ERROR");
        }
        if (reason.kind === "error") throw new AiError(`DSH 模型调用失败：${reason.failure?.message || "未知错误"}`, "LLM_STREAM_ERROR");
      }
    }
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (signal?.aborted) throw abortError(signal);
    if (error?.name === "TimeoutError") throw new AiError("DSH 模型请求超时（15 分钟）", "LLM_TIMEOUT");
    throw new AiError(`DSH 模型调用失败：${error?.message || error}`, "LLM_NETWORK");
  }
  if (!content) {
    if (reasoning) throw new AiError("DSH 模型只输出了思考内容，没有正式回答。请换用非思考模型或降低思考强度后重试。", "LLM_EMPTY");
    throw new AiError("DSH 模型没有返回正文内容。", "LLM_EMPTY");
  }
  return { content, reasoning };
}

/** 可自动重试的错误：模型接口 5xx/网络抖动/无正文输出/JSON 解析失败/分镜不完整。 */
function isRetryableAiError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  if (["AI_PAUSED", "AI_CANCELLED", "LLM_NOT_CONFIGURED", "LLM_BAD_REQUEST", "NO_CONTENT", "AI_BUSY"].includes(code)) return false;
  if (["LLM_EMPTY", "LLM_STREAM_ERROR", "LLM_NETWORK", "AI_JSON_ERROR", "AI_COMIC_INCOMPLETE"].includes(code)) return true;
  return /502|503|504|500|网络|超时|timeout|network|fetch failed|temporar/i.test(String(error.message || error));
}

function delayWithSignal(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError(signal)); return; }
    const onAbort = () => { clearTimeout(timer); reject(abortError(signal)); };
    const timer = setTimeout(() => { signal?.removeEventListener?.("abort", onAbort); resolve(); }, ms);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

/** 从模型输出里提取 JSON 对象，容忍 Markdown 围栏与前后废话。 */
export function extractJsonObject(text) {
  let s = String(text ?? "").replace(/^\uFEFF/, "").trim();
  // 优先取 ```json 围栏，避免误取输出中先出现的其它语言代码块。
  const fence = s.match(/```json\s*([\s\S]*?)```/i) || s.match(/```\s*([\s\S]*?)```/);
  if (fence) s = fence[1].trim();
  const attempt = (t) => {
    try {
      const v = JSON.parse(t);
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
      return null;
    } catch { return null; }
  };
  let r = attempt(s);
  if (r) return r;
  // 去掉尾随逗号再试
  r = attempt(s.replace(/,\s*([}\]])/g, "$1"));
  if (r) return r;
  // 按平衡括号提取第一个完整 JSON 对象：多个相邻对象 / 尾随散文中含 } 时，
  // 首尾 lastIndexOf("}") 会把合法 JSON 拼成非法片段；平衡扫描取到第一个配对即停。
  const balanced = firstBalancedJsonObject(s);
  if (balanced) {
    const sub = balanced;
    r = attempt(sub) || attempt(sub.replace(/,\s*([}\]])/g, "$1"));
    if (r) return r;
  }
  const arrStart = s.indexOf("[");
  const arrEnd = s.lastIndexOf("]");
  if (arrStart !== -1 && arrEnd > arrStart) {
    try {
      const arr = JSON.parse(s.slice(arrStart, arrEnd + 1));
      if (Array.isArray(arr)) return { items: arr };
    } catch { /* ignore */ }
  }
  return null;
}

/** 从 start 处第一个 "{" 起，做带字符串转义感知的平衡扫描，返回首个完整 JSON 对象子串，取不到返回 null。 */
function firstBalancedJsonObject(s) {
  const start = s.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") { depth--; if (depth === 0) return s.slice(start, i + 1); }
  }
  return null;
}

/* ---------------- 应用 AI 结果到项目内容 ---------------- */

function normName(n) { return String(n ?? "").trim().replace(/\s+/g, ""); }

function ensureCharacter(project, name, patch = {}) {
  const n = normName(name);
  if (!n) return null;
  let c = project.content.characters.find((x) => normName(x.name) === n);
  if (!c) {
    c = newCharacter({ name: String(name).trim(), role: patch.role || "配角" });
    project.content.characters.push(c);
  }
  const applyText = (key, v) => { if (typeof v === "string" && v.trim()) c[key] = v.trim(); };
  const applyCore = (key, v) => {
    if (typeof v !== "string" || !v.trim()) return;
    if (patch.__forceCore || !c[key]?.trim()) c[key] = v.trim();
  };
  applyText("role", patch.role);
  applyText("age", patch.age);
  applyText("gender", patch.gender);
  // 固定外貌卡：只写一次，之后只补空、不改写，这是跨镜头一致性的主锚点。
  applyCore("lookZh", patch.lookZh);
  applyCore("lookEn", patch.lookEn);
  if (typeof patch.appearance === "string" && patch.appearance.trim() && !c.appearanceText) c.appearanceText = patch.appearance.trim();
  applyCore("appearanceText", patch.appearanceText);
  applyText("appearanceTextEn", patch.appearanceTextEn);
  if (!String(c.appearanceText || "").trim() && c.lookZh) c.appearanceText = c.lookZh;
  if (!String(c.appearanceTextEn || "").trim() && c.lookEn) c.appearanceTextEn = c.lookEn;
  applyCore("threeViewPrompt", patch.threeViewPrompt);
  applyText("threeViewPromptEn", patch.threeViewPromptEn);
  applyText("negativePrompt", patch.negativePrompt);
  applyText("notes", patch.notes);
  const mode = patch.appearanceMode === "threeview" ? "sheet" : patch.appearanceMode === "image" ? "ref" : patch.appearanceMode;
  if (["text", "sheet"].includes(mode)) c.appearanceMode = mode;
  if (patch.voice && typeof patch.voice === "object") {
    c.voice = { ...(c.voice ?? {}), ...Object.fromEntries(Object.entries(patch.voice).filter(([, v]) => typeof v === "string" && v.trim())) };
  } else if (typeof patch.voice === "string" && patch.voice.trim()) {
    c.voice = { ...(c.voice ?? {}), tone: patch.voice.trim() };
  }
  if (patch.threeViewAsset) c.threeViewAsset = patch.threeViewAsset;
  return c;
}

function ensureScene(project, name, patch = {}) {
  const n = normName(name);
  if (!n) return null;
  let s = project.content.scenes.find((x) => normName(x.name) === n);
  if (!s) {
    s = newScene({ name: String(name).trim() });
    project.content.scenes.push(s);
  }
  for (const key of ["location", "timeOfDay", "weather", "mood", "description"]) {
    if (typeof patch[key] === "string" && patch[key].trim() && (patch.__forceCore || !s[key]?.trim())) s[key] = patch[key].trim();
  }
  if (typeof patch.cueZh === "string" && patch.cueZh.trim() && (patch.__forceCore || !String(s.cueZh || "").trim())) s.cueZh = patch.cueZh.trim();
  if (typeof patch.cueEn === "string" && patch.cueEn.trim() && (patch.__forceCore || !String(s.cueEn || "").trim())) s.cueEn = patch.cueEn.trim();
  if (!String(s.description || "").trim() && s.cueZh) s.description = s.cueZh;
  if (typeof patch.descriptionEn === "string" && patch.descriptionEn.trim() && (patch.__forceCore || !s.descriptionEn?.trim())) s.descriptionEn = patch.descriptionEn.trim();
  if (typeof patch.prompt === "string" && patch.prompt.trim()) s.prompt = patch.prompt.trim();
  if (typeof patch.promptEn === "string" && patch.promptEn.trim()) s.promptEn = patch.promptEn.trim();
  if (typeof patch.negativePrompt === "string" && patch.negativePrompt.trim()) s.negativePrompt = patch.negativePrompt.trim();
  const refMode = patch.refMode === "image" ? "ref" : patch.refMode;
  if (["text", "ref"].includes(refMode)) s.refMode = refMode;
  if (patch.refAsset) s.refAsset = patch.refAsset;
  return s;
}

function mapDialogue(project, rawDialogue) {
  if (!Array.isArray(rawDialogue)) return [];
  return rawDialogue.filter((d) => d && typeof d === "object").map((d) => {
    const speakerName = String(d.speaker ?? d.name ?? "").trim();
    const c = speakerName ? ensureCharacter(project, speakerName) : null;
    return newDialogue({
      speaker: c?.id ?? speakerName,
      text: String(d.text ?? "").trim(),
      tone: String(d.tone ?? "").trim(),
      volume: String(d.volume ?? "").trim(),
      pace: String(d.pace ?? "").trim(),
      subtext: String(d.subtext ?? "").trim(),
      action: String(d.action ?? "").trim(),
    });
  }).filter((d) => d.text || d.tone || d.speaker);
}

function normalizeShot(project, raw, index = 0) {
  const sceneName = raw.scene ?? raw.sceneName ?? "";
  let sceneId = project.content.scenes.find((s) => s.id === raw.sceneId)?.id ?? null;
  if (!sceneId && sceneName) sceneId = ensureScene(project, sceneName)?.id ?? null;
  const charIds = [];
  for (const item of Array.isArray(raw.characters) ? raw.characters : (typeof raw.characters === "string" ? raw.characters.split(/[、,，]/) : [])) {
    const name = typeof item === "string" ? item.trim() : item?.name;
    if (!name) continue;
    const c = ensureCharacter(project, name, typeof item === "object" ? item : {});
    if (c && !charIds.includes(c.id)) charIds.push(c.id);
  }
  const dur = Number(raw.durationSec);
  const shot = newShot({
    sceneId,
    title: String(raw.title ?? `镜头 ${index + 1}`).trim(),
    shotSize: String(raw.shotSize ?? raw.size ?? "中景").trim(),
    camera: String(raw.camera ?? raw.cameraMove ?? "固定机位").trim(),
    action: String(raw.action ?? raw.description ?? "").trim(),
    spec: normalizeSpec(raw.spec),
    characters: charIds,
    durationSec: Number.isFinite(dur) && dur > 0 ? Math.min(60, Math.max(1, dur)) : 5,
    visualPrompt: String(raw.visualPrompt ?? raw.imagePrompt ?? "").trim(),
    visualPromptEn: String(raw.visualPromptEn ?? raw.imagePromptEn ?? "").trim(),
    negativePrompt: String(raw.negativePrompt ?? "").trim(),
    videoPrompt: String(raw.videoPrompt ?? "").trim(),
    dialogue: mapDialogue(project, raw.dialogue ?? raw.dialogues ?? []),
    innerMonologue: String(raw.innerMonologue ?? raw.monologue ?? "").trim(),
    state: String(raw.state ?? raw.emotion ?? "").trim(),
    expression: String(raw.expression ?? "").trim(),
  });
  // 有 spec 就以编译结果覆盖显示提示词；只有 AI 直接给了旧式长提示词且没有 spec 时才沿用。
  if (shot.spec && !shot.visualPrompt) compileNodeVisual(project.content, shot);
  return shot;
}

function summarize(v) {
  if (v === undefined) return "";
  if (typeof v === "string") return v.length > 1600 ? `${v.slice(0, 1600)}…` : v;
  try { return JSON.stringify(v, null, 1).slice(0, 1800); } catch { return String(v); }
}

/**
 * 稳定合并：按位置把新内容写回旧节点，保留旧节点 id。
 * 目的是让重跑“剧本/漫画”阶段不会造成 id 漂移——id 一旦变化，已生成的图片/视频会全部失去关联，
 * 这是旧版工作流最致命的结构性问题。
 */
export function mergeSequence(existing, incoming, fields) {
  const old = Array.isArray(existing) ? existing : [];
  const next = Array.isArray(incoming) ? incoming : [];
  if (!next.length) return old;
  const out = [];
  const count = Math.max(old.length, next.length);
  for (let i = 0; i < count; i++) {
    const a = old[i];
    const b = next[i];
    if (!b) { out.push(a); continue; }
    if (!a) { out.push(b); continue; }
    for (const f of fields) {
      if (!(f in b)) continue;
      if (b[f] === undefined) continue;
      a[f] = b[f];
    }
    out.push(a);
  }
  return out;
}

export function mergeComicPages(existingPages, incomingPages) {
  const old = Array.isArray(existingPages) ? existingPages : [];
  const next = Array.isArray(incomingPages) ? incomingPages : [];
  if (!next.length) return old;
  const out = [];
  const count = Math.max(old.length, next.length);
  for (let i = 0; i < count; i++) {
    const a = old[i];
    const b = next[i];
    if (!b) { out.push(a); continue; }
    if (!a) { out.push(b); continue; }
    a.pageNo = b.pageNo || a.pageNo;
    a.title = b.title || a.title;
    a.layout = b.layout || a.layout;
    a.panels = mergeSequence(a.panels, b.panels, ["title", "sceneId", "characters", "shotSize", "camera", "action", "spec", "negativePrompt", "bubbles", "innerMonologue", "state", "expression"]);
    out.push(a);
  }
  return out;
}

/** 按当前画风与固定卡，把节点的 spec 编译成可读、可生成的双语提示词。手锁的节点不动。 */
export function compileNodeVisual(content, node, kind = "image") {
  if (!node || node.promptLocked) return;
  const style = content.style || {};
  const characters = (node.characters || []).map((id) => content.characters?.find((c) => c.id === id)).filter(Boolean);
  const scene = content.scenes?.find((s) => s.id === node.sceneId) || null;
  const { zh, en } = compileVisual({ style, characters, scene, spec: node.spec, node, shotSize: node.shotSize, camera: node.camera, kind });
  node.visualPrompt = kind === "comicPanel" || node.bubbles ? panelPromptText(zh) : zh;
  node.visualPromptEn = en;
}

/** 需要补气泡的画格（给“补气泡”阶段与界面提示用）。 */
export function panelsMissingBubbles(content) {
  const pages = content?.comic?.pages || [];
  return pages.flatMap((pg) => (pg.panels || []).filter((pn) => !(pn.bubbles || []).some((b) => String(b.text || "").trim())));
}

function makeDiff(before, after, fields) {
  const diff = [];
  for (const [path, label] of fields) {
    const b = summarize(path.split(".").reduce((o, k) => o?.[k], before));
    const a = summarize(path.split(".").reduce((o, k) => o?.[k], after));
    if (b !== a) diff.push({ path, label, before: b, after: a });
  }
  return diff;
}

const FIELD_LABELS = {
  script: "剧本", characters: "人物", scenes: "场景", shots: "镜头", comic: "漫画", style: "风格", synopsis: "梗概", notes: "备注",
};

function normalizeBubbleType(t) {
  const s = String(t || "").trim().toLowerCase();
  if (["speech", "thought", "narration", "sfx"].includes(s)) return s;
  if (["inner", "monologue", "inner_monologue", "心理", "独白"].includes(s)) return "thought";
  if (["caption", "narrator", "旁白", "说明"].includes(s)) return "narration";
  if (["sound", "effect", "音效", "拟声"].includes(s)) return "sfx";
  return "speech";
}

function normalizeBubbles(project, list) {
  if (!Array.isArray(list)) return [];
  return list.filter((b) => b && typeof b === "object").map((b) => {
    const type = normalizeBubbleType(b.type);
    const name = String(b.speaker ?? "").trim();
    let speaker = "";
    if (name && type !== "narration" && type !== "sfx") {
      const c = ensureCharacter(project, name);
      speaker = c?.id ?? name;
    } else if (name && type === "sfx") {
      speaker = name;
    }
    return newBubble({
      type, speaker, text: String(b.text ?? "").trim(),
      tone: String(b.tone ?? "").trim(), volume: String(b.volume ?? "").trim(),
      pace: String(b.pace ?? "").trim(), subtext: String(b.subtext ?? "").trim(),
      place: ["auto", "left", "right", "top", "bottom"].includes(b.place) ? b.place : "auto",
    });
  }).filter((b) => b.text);
}

/** 画格提示词统一带“漫画格”抬头，避免和镜头提示词混用。 */
function panelPromptText(text) {
  if (!text) return "";
  return text.startsWith("漫画格") ? text : `漫画格：${text}`;
}

function normalizeComicPanel(project, raw, index = 0) {
  const sceneName = raw.scene ?? raw.sceneName ?? "";
  let sceneId = project.content.scenes.find((s) => s.id === raw.sceneId)?.id ?? null;
  if (!sceneId && sceneName) sceneId = ensureScene(project, sceneName)?.id ?? null;
  const charIds = [];
  for (const item of Array.isArray(raw.characters) ? raw.characters : []) {
    const name = typeof item === "string" ? item.trim() : item?.name;
    if (!name) continue;
    const c = ensureCharacter(project, name, typeof item === "object" ? item : {});
    if (c && !charIds.includes(c.id)) charIds.push(c.id);
  }
  const panel = newComicPanel({
    title: String(raw.title ?? `第 ${index + 1} 格`).trim(),
    sceneId,
    characters: charIds,
    shotSize: String(raw.shotSize ?? "中景").trim(),
    camera: String(raw.camera ?? "平视").trim(),
    action: String(raw.action ?? "").trim(),
    spec: normalizeSpec(raw.spec),
    visualPrompt: panelPromptText(String(raw.visualPrompt ?? raw.imagePrompt ?? "").trim()),
    visualPromptEn: String(raw.visualPromptEn ?? raw.imagePromptEn ?? "").trim(),
    negativePrompt: String(raw.negativePrompt ?? "").trim(),
    bubbles: normalizeBubbles(project, raw.bubbles ?? raw.lines ?? raw.dialogue ?? []),
    innerMonologue: String(raw.innerMonologue ?? raw.monologue ?? "").trim(),
    state: String(raw.state ?? raw.emotion ?? "").trim(),
    expression: String(raw.expression ?? "").trim(),
  });
  if (panel.spec && !panel.visualPrompt) compileNodeVisual(project.content, panel);
  return panel;
}

function normalizeComicPage(project, raw, index = 0) {
  const panels = Array.isArray(raw.panels) ? raw.panels.filter((p) => p && typeof p === "object").map((p, i) => normalizeComicPanel(project, p, i)) : [];
  const no = Number(raw.pageNo);
  return newComicPage({
    pageNo: Number.isFinite(no) && no > 0 ? no : index + 1,
    title: String(raw.title ?? `第 ${index + 1} 页`).trim(),
    layout: ["2x2", "2x3", "3x2", "1x3", "1x2", "2x1", "3x1", "1x1"].includes(raw.layout) ? raw.layout : (panels.length <= 4 ? "2x2" : "2x3"),
    panels,
  });
}

function unwrapResult(action, result) {
  if (action === "script" && result.script && typeof result.script === "object" && !Array.isArray(result.script)) {
    return { ...result, ...result.script, script: undefined };
  }
  return result;
}

export function applyAiResult(project, action, rawResult) {
  const before = structuredClone(project.content);
  const data = unwrapResult(action, rawResult ?? {});
  const content = project.content;
  content.characters ??= [];
  content.scenes ??= [];
  content.shots ??= [];
  content.script ??= { logline: "", synopsis: "", scriptText: "" };
  content.style ??= {};
  content.comic ??= { pages: [] };
  content.comic.pages ??= [];
  if (["video", "comic"].includes(data.format)) content.format = data.format;

  if (typeof data.title === "string" && data.title.trim()) content.title = data.title.trim();

  if (action === "script") {
    for (const key of ["logline", "synopsis", "scriptText"]) {
      if (typeof data[key] === "string" && data[key].trim()) content.script[key] = data[key].trim();
    }
    if (typeof data.synopsis === "string" && data.synopsis.trim() && data.synopsis !== content.script.synopsis) content.synopsis = data.synopsis.trim();
    for (const c of Array.isArray(data.characters) ? data.characters : []) ensureCharacter(project, c?.name, c ?? {});
    for (const s of Array.isArray(data.scenes) ? data.scenes : []) ensureScene(project, s?.name, s ?? {});
    if (Array.isArray(data.shots) && data.shots.length) {
      const incoming = data.shots.filter((s) => s && typeof s === "object").map((s, i) => normalizeShot(project, s, i));
      content.shots = mergeSequence(content.shots, incoming, [
        "title", "sceneId", "shotSize", "camera", "action", "spec", "characters", "durationSec",
        "dialogue", "innerMonologue", "state", "expression", "negativePrompt",
      ]);
      for (const shot of content.shots) if (shot.spec) compileNodeVisual(content, shot);
    }
  } else if (action === "characters") {
    for (const c of Array.isArray(data.characters) ? data.characters : []) ensureCharacter(project, c?.name, c ?? {});
  } else if (action === "scenes") {
    for (const s of Array.isArray(data.scenes) ? data.scenes : []) ensureScene(project, s?.name, s ?? {});
  } else if (action === "comic") {
    for (const c of Array.isArray(data.characters) ? data.characters : []) ensureCharacter(project, c?.name, c ?? {});
    for (const s of Array.isArray(data.scenes) ? data.scenes : []) ensureScene(project, s?.name, s ?? {});
    const rawPages = Array.isArray(data.comic?.pages) ? data.comic.pages : (Array.isArray(data.pages) ? data.pages : []);
    if (rawPages.length) {
      const incoming = rawPages.filter((p) => p && typeof p === "object").map((p, i) => normalizeComicPage(project, p, i));
      // 保留旧页/旧格的 id，已生成画格图不会因为重跑分镜而失联。
      content.comic.pages = mergeComicPages(content.comic.pages, incoming);
      for (const pg of content.comic.pages) for (const pn of pg.panels || []) if (pn.spec) compileNodeVisual(content, pn);
    }
  } else if (action === "bubbles") {
    const entries = Array.isArray(data.panels) ? data.panels : [];
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const pages = content.comic.pages || [];
      let panel = null;
      if (entry.id) for (const pg of pages) { panel = panel || (pg.panels || []).find((p) => p.id === entry.id); }
      if (!panel && Number.isFinite(Number(entry.pageNo))) {
        const pg = pages.find((p) => Number(p.pageNo) === Number(entry.pageNo));
        if (pg && Number.isFinite(Number(entry.index))) panel = pg.panels[Number(entry.index)];
      }
      if (!panel) continue;
      const incoming = normalizeBubbles(project, entry.lines ?? entry.bubbles ?? []);
      if (incoming.length) panel.bubbles = incoming;
    }
  } else if (action === "dialogues") {
    const entries = Array.isArray(data.shots) ? data.shots : (Array.isArray(data.dialogue) ? [data] : []);
    for (const entry of entries) {
      let shot = entry.id ? content.shots.find((s) => s.id === entry.id) : null;
      if (!shot && entry.title) shot = content.shots.find((s) => normName(s.title) === normName(entry.title));
      if (!shot && entries.length === 1 && content.shots.length === 1) shot = content.shots[0];
      if (!shot) continue;
      shot.dialogue = mapDialogue(project, entry.dialogue ?? []);
      for (const k of ["innerMonologue", "state", "expression"]) {
        if (typeof entry[k] === "string" && entry[k].trim() && !String(shot[k] ?? "").trim()) shot[k] = entry[k].trim();
      }
    }
  } else if (action === "prompts") {
    if (data.style && typeof data.style === "object") {
      // 画风一旦确立（尤其来自风格库/识别结果）就锁定，AI 只能补空，不能擅自改写。
      const emptyStyle = !content.style.name && !content.style.prompt && !content.style.presetId;
      if (emptyStyle) {
        for (const k of ["name", "prompt", "negativePrompt", "aspect"]) if (typeof data.style[k] === "string" && data.style[k].trim()) content.style[k] = data.style[k].trim();
        for (const k of ["width", "height"]) if (Number.isFinite(Number(data.style[k]))) content.style[k] = Number(data.style[k]);
      }
    }
    for (const c of Array.isArray(data.characters) ? data.characters : []) {
      if (!c || typeof c !== "object") continue;
      let target = content.characters.find((x) => c.id && x.id === c.id) || content.characters.find((x) => normName(x.name) === normName(c.name));
      if (!target) continue;
      if (typeof c.name === "string" && c.name.trim()) target.name = c.name.trim();
      if (typeof c.lookZh === "string" && c.lookZh.trim() && !target.lookZh?.trim()) target.lookZh = c.lookZh.trim();
      if (typeof c.lookEn === "string" && c.lookEn.trim() && !target.lookEn?.trim()) target.lookEn = c.lookEn.trim();
      if (!target.appearanceText?.trim() && target.lookZh) target.appearanceText = target.lookZh;
      if (!target.appearanceTextEn?.trim() && target.lookEn) target.appearanceTextEn = target.lookEn;
      if (typeof c.appearanceText === "string" && c.appearanceText.trim() && !target.appearanceText?.trim()) target.appearanceText = c.appearanceText.trim();
      if (typeof c.threeViewPrompt === "string" && c.threeViewPrompt.trim()) target.threeViewPrompt = c.threeViewPrompt.trim();
      if (typeof c.appearanceTextEn === "string" && c.appearanceTextEn.trim() && !target.appearanceTextEn?.trim()) target.appearanceTextEn = c.appearanceTextEn.trim();
      if (typeof c.threeViewPromptEn === "string" && c.threeViewPromptEn.trim()) target.threeViewPromptEn = c.threeViewPromptEn.trim();
    }
    for (const s of Array.isArray(data.scenes) ? data.scenes : []) {
      if (!s || typeof s !== "object") continue;
      let target = content.scenes.find((x) => s.id && x.id === s.id) || content.scenes.find((x) => normName(x.name) === normName(s.name));
      if (!target) continue;
      if (typeof s.name === "string" && s.name.trim()) target.name = s.name.trim();
      if (typeof s.cueZh === "string" && s.cueZh.trim() && !target.cueZh?.trim()) target.cueZh = s.cueZh.trim();
      if (typeof s.cueEn === "string" && s.cueEn.trim() && !target.cueEn?.trim()) target.cueEn = s.cueEn.trim();
      if (!target.description?.trim() && target.cueZh) target.description = target.cueZh;
      if (typeof s.description === "string" && s.description.trim() && !target.description?.trim()) target.description = s.description.trim();
      if (typeof s.prompt === "string" && s.prompt.trim()) target.prompt = s.prompt.trim();
      if (typeof s.descriptionEn === "string" && s.descriptionEn.trim() && !target.descriptionEn?.trim()) target.descriptionEn = s.descriptionEn.trim();
      if (typeof s.promptEn === "string" && s.promptEn.trim()) target.promptEn = s.promptEn.trim();
    }
    for (const entry of Array.isArray(data.shots) ? data.shots : []) {
      if (!entry || typeof entry !== "object") continue;
      const shot = content.shots.find((s) => entry.id && s.id === entry.id) || content.shots.find((s) => normName(s.title) === normName(entry.title));
      if (!shot) continue;
      if (entry.spec) { const spec = normalizeSpec(entry.spec); if (spec) shot.spec = spec; }
      for (const k of ["visualPrompt", "visualPromptEn", "negativePrompt", "videoPrompt", "videoPromptEn"]) if (typeof entry[k] === "string" && entry[k].trim()) shot[k] = entry[k].trim();
      if (shot.spec) compileNodeVisual(content, shot);
    }
    for (const pageEntry of Array.isArray(data.pages) ? data.pages : []) {
      if (!pageEntry || typeof pageEntry !== "object") continue;
      const page = content.comic.pages.find((p) => pageEntry.pageId && p.id === pageEntry.pageId)
        || content.comic.pages.find((p) => Number.isFinite(Number(pageEntry.pageNo)) && p.pageNo === Number(pageEntry.pageNo));
      if (!page) continue;
      for (const panelEntry of Array.isArray(pageEntry.panels) ? pageEntry.panels : []) {
        if (!panelEntry || typeof panelEntry !== "object") continue;
        const panel = page.panels.find((p) => panelEntry.id && p.id === panelEntry.id)
          || page.panels.find((p) => normName(p.title) === normName(panelEntry.title));
        if (!panel) continue;
        if (panelEntry.spec) { const spec = normalizeSpec(panelEntry.spec); if (spec) panel.spec = spec; }
        for (const k of ["visualPrompt", "visualPromptEn", "negativePrompt"]) if (typeof panelEntry[k] === "string" && panelEntry[k].trim()) panel[k] = panelEntry[k].trim();
        if (panel.spec) compileNodeVisual(content, panel);
      }
    }
  } else if (action === "custom") {
    if (typeof data.notes === "string" && data.notes.trim()) content.notes = content.notes ? `${content.notes}\n${data.notes.trim()}` : data.notes.trim();
    if (data.script && typeof data.script === "object") {
      for (const key of ["logline", "synopsis", "scriptText"]) if (typeof data.script[key] === "string" && data.script[key].trim()) content.script[key] = data.script[key].trim();
    }
    if (typeof data.synopsis === "string" && data.synopsis.trim()) content.synopsis = data.synopsis.trim();
    if (data.style && typeof data.style === "object" && !content.style.locked && !content.style.presetId) Object.assign(content.style, data.style);
    for (const c of Array.isArray(data.characters) ? data.characters : []) ensureCharacter(project, c?.name, { ...c, __forceCore: true });
    for (const s of Array.isArray(data.scenes) ? data.scenes : []) ensureScene(project, s?.name, { ...s, __forceCore: true });
    const customPages = Array.isArray(data.comic?.pages) ? data.comic.pages : (Array.isArray(data.pages) ? data.pages : []);
    // 复用 mergeComicPages 保留旧页/旧格 id，避免 custom 阶段重跑让已生成画格图因 id 漂移而失联。
    if (customPages.length) content.comic.pages = mergeComicPages(content.comic.pages, customPages.map((p, i) => normalizeComicPage(project, p, i)));
    if (Array.isArray(data.shots)) {
      const allHaveIds = data.shots.every((s) => s?.id && content.shots.some((x) => x.id === s.id));
      if (allHaveIds && data.shots.length) {
        for (const entry of data.shots) {
          const shot = content.shots.find((x) => x.id === entry.id);
          Object.assign(shot, { ...entry, id: shot.id, characters: shot.characters, dialogue: entry.dialogue ? mapDialogue(project, entry.dialogue) : shot.dialogue });
        }
      } else if (data.shots.length) {
        content.shots = data.shots.map((s, i) => normalizeShot(project, s, i));
      }
    }
  }

  const fields = Object.keys(FIELD_LABELS).map((k) => [k, FIELD_LABELS[k]]);
  if (action === "script") {
    fields.push(["script.logline", "一句话故事"], ["script.synopsis", "故事梗概"], ["script.scriptText", "剧本正文"]);
  }
  if (action === "prompts") fields.push(["style.prompt", "全局风格"]);
  const diff = makeDiff(before, content, fields);
  return diff;
}

/* ---------------- 执行与活动日志 ---------------- */

function setActivityAnchors(store, projectId, activityId) { /* placeholder for symmetry */ }

async function executeStage(store, projectId, action, instruction, activityId, { signal, label, sessionId = null } = {}) {
  const settings = await store.readSettings();
  const project = await store.loadProject(projectId);
  const title = label || AI_ACTIONS[action]?.title || AI_ACTIONS.custom.title;
  const messages = buildAiMessages(project, action, settings, instruction);
  // 成人向写作模式：当前会话在 dsh-novel-adult 中已启用且确认有效时，把同一份提示词段并入系统提示。
  try {
    const adult = await adultPromptFor(sessionId);
    if (adult.text && messages[0]?.role === "system") messages[0].content = `${messages[0].content}\n\n${adult.text}`;
  } catch { /* 状态文件不可读时静默降级，不阻塞创作 */ }
  let content = "";
  let reasoning = "";
  let lastFlush = 0;
  let pending = Promise.resolve();
  const update = (patch) => {
    pending = pending.then(() => store.updateActivity(projectId, activityId, patch)).catch(() => {});
    return pending;
  };
  const flush = (force = false) => {
    const t = Date.now();
    if (!force && t - lastFlush < 260) return;
    lastFlush = t;
    const shown = content || (reasoning ? `【模型思考中】\n${reasoning}` : "");
    const tail = shown.length > 24000 ? shown.slice(-24000) : shown;
    update({ detail: tail, progress: Math.min(0.9, 0.1 + content.length / 8000), detailChars: content.length });
  };
  const MAX_ATTEMPTS = 4;
  await update({ title, detail: "已连接 DSH 会话模型，等待首个 token…", progress: 0.05, startedAt: new Date().toISOString(), error: null });
  let result;
  let parsed = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    content = ""; reasoning = ""; lastFlush = 0;
    await update({ title, status: "running", error: null, progress: 0.05, detail: attempt === 1 ? "已连接 DSH 会话模型，等待首个 token…" : `第 ${attempt}/${MAX_ATTEMPTS} 次自动尝试：等待模型输出…` });
    try {
      result = await callLlm(settings, messages, {
        signal,
        sessionId,
        onDelta: ({ content: c, reasoning: r }) => { content += c; reasoning += r; flush(); },
      });
      content = result.content;
      if (!content.includes("{")) content = content.trim();
      parsed = extractJsonObject(content);
      if (!parsed) {
        // 一次格式修复：让 DSH 会话模型把输出修成严格 JSON。
        await update({ detail: `${content.slice(-16000)}\n\n[格式修复] 本次输出不是合法 JSON，正在请求模型修正…`, progress: 0.92 });
        const fixed = await callLlm(settings, [
          { role: "system", content: "你是 JSON 格式修复器。只输出修正后的合法 JSON 对象，不要输出 Markdown 围栏或解释。" },
          { role: "user", content: `把下面的内容修正为严格 JSON（保留所有信息，去掉注释与多余文字）：\n\n${content.slice(0, 30000)}` },
        ], { signal, sessionId });
        parsed = extractJsonObject(fixed.content);
        if (parsed) content = fixed.content;
      }
      if (!parsed) throw new AiError("模型输出无法解析为 JSON（已尝试自动修复）。", "AI_JSON_ERROR");
      // 漫画阶段输出完整性校验：模型偶尔只返回 1-2 页，直接写入会把已有漫画覆盖成残页。
      // 先在本轮内请求模型补齐一次；仍不合格则抛可重试错误，交给外层自动重试重新生成。
      if (action === "comic") {
        const rawPagesOf = (obj) => Array.isArray(obj?.comic?.pages) ? obj.comic.pages
          : (Array.isArray(obj?.pages) ? obj.pages : []);
        const comicProblemOf = (obj) => {
          const rawPages = rawPagesOf(obj);
          const panels = rawPages.reduce((n, p) => n + (Array.isArray(p?.panels) ? p.panels.length : 0), 0);
          if (rawPages.length < 4 || panels < 8) {
            return `只返回了 ${rawPages.length} 页 ${panels} 格，未达到“4-10 页、每页 2-6 格、至少 8 格”的硬性要求。`;
          }
          if (rawPages.length > 10) {
            return `返回了 ${rawPages.length} 页，超过 10 页上限，请控制在 4-10 页。`;
          }
          if (rawPages.some((p) => !Array.isArray(p?.panels) || p.panels.length < 2)) {
            return "存在只有 0-1 格的页面，每页必须至少 2 格。";
          }
          if (rawPages.some((p) => Array.isArray(p?.panels) && p.panels.length > 6)) {
            return "存在超过 6 格的页面，每页最多 6 格。";
          }
          return "";
        };
        let comicProblemText = comicProblemOf(parsed);
        if (comicProblemText) {
          await update({ detail: `${content.slice(-12000)}\n\n[分镜补全] ${comicProblemText} 正在请求模型补齐完整分镜…`, progress: 0.94 });
          try {
            const retry = await callLlm(settings, [
              { role: "system", content: "你是资深漫画分镜编剧。只输出严格 JSON 对象，不要 Markdown 围栏或解释。" },
              { role: "user", content: `你上一次输出的漫画分镜不合格：${comicProblemText}\n请基于以下上一次输出补全，保留已有信息，输出 4-10 页、每页 2-6 格、总计至少 8 格，覆盖完整剧情；每格保留 spec 与 lines 字段。只输出完整 JSON：\n\n${content.slice(0, 24000)}` },
            ], { signal, sessionId });
            const retryParsed = extractJsonObject(retry.content);
            if (retryParsed) {
              parsed = retryParsed;
              content = retry.content;
              comicProblemText = comicProblemOf(parsed);
            }
          } catch (error) {
            if (error?.code === "AI_PAUSED" || error?.code === "AI_CANCELLED") throw error;
          }
          if (comicProblemText) {
            throw new AiError(`漫画分镜生成不完整：${comicProblemText}`, "AI_COMIC_INCOMPLETE");
          }
        }
        // 气泡兜底：模型经常漏掉 lines。这里按“页 + 格序”再补一次，只补缺的格，
        // 输出体积极小，成功率高；保证漫画一定有对白，而不是靠用户手动补。
        const pagesNow = rawPagesOf(parsed);
        const flat = pagesNow.flatMap((p, pi) => (Array.isArray(p?.panels) ? p.panels : []).map((pn, pj) => ({ pi, pj, pn, pageNo: Number(p?.pageNo) || pi + 1 })));
        const missingPanels = flat.filter(({ pn }) => !((pn.lines ?? pn.bubbles ?? []).some((b) => String(b?.text ?? "").trim())));
        if (flat.length && missingPanels.length >= Math.max(1, Math.ceil(flat.length * 0.3))) {
          await update({ detail: `${content.slice(-8000)}\n\n[气泡兜底] 有 ${missingPanels.length}/${flat.length} 格缺少台词，正在补齐气泡…`, progress: 0.96 });
          try {
            const compact = missingPanels.map(({ pageNo, pn, pj }) => ({
              pageNo, index: pj,
              title: pn?.title || "",
              characters: pn?.characters || [],
              action: clip(pn?.action || "", 80),
              expression: pn?.expression || "",
            }));
            const bubbleRetry = await callLlm(settings, [
              { role: "system", content: "你是漫画编剧。只输出严格 JSON 对象，不要 Markdown 围栏或解释。" },
              { role: "user", content: `下面这些漫画画格缺少台词气泡。请按阅读顺序为每格补 1-3 条台词，台词 ≤ 24 个汉字，speech 必须点名该格出场人物；确实无对白的格返回空 lines。\n只输出：{"panels":[{"pageNo":1,"index":0,"lines":[{"type":"speech","speaker":"","text":"","tone":""}]}]}\n\n画格：\n${JSON.stringify(compact, null, 1)}` },
            ], { signal, sessionId });
            const bubbleParsed = extractJsonObject(bubbleRetry.content);
            for (const row of Array.isArray(bubbleParsed?.panels) ? bubbleParsed.panels : []) {
              const page = pagesNow.find((p, pi) => (Number(p?.pageNo) || pi + 1) === Number(row.pageNo));
              const panelsOfPage = Array.isArray(page?.panels) ? page.panels : [];
              const panel = panelsOfPage[Number(row.index)];
              if (!panel) continue;
              const lines = Array.isArray(row.lines) ? row.lines : [];
              if (!lines.length) continue;
              if (!Array.isArray(panel.lines) || !panel.lines.some((b) => String(b?.text ?? "").trim())) panel.lines = lines;
            }
          } catch (error) {
            if (error?.code === "AI_PAUSED" || error?.code === "AI_CANCELLED") throw error;
            // 气泡补全失败不阻塞分镜落库，用户仍可在界面点「AI 补气泡」。
          }
        }
      }
      break;
    } catch (error) {
      if (error?.code === "AI_PAUSED") {
        await update({ status: "paused", detail: content || reasoning || "任务已暂停，点击「继续」可重新生成当前阶段。", error: null, progress: null, pausedAt: new Date().toISOString() });
        throw error;
      }
      if (error?.code === "AI_CANCELLED") {
        await update({ status: "interrupted", detail: content || reasoning || "任务已取消", error: "已取消", progress: null });
        throw error;
      }
      if (!isRetryableAiError(error) || attempt >= MAX_ATTEMPTS) {
        await update({ status: "error", error: error?.message || String(error), detail: content ? `${content}\n\n[错误] ${error?.message}` : `[错误] ${error?.message}`, progress: null });
        throw error;
      }
      const waitMs = attempt === 1 ? 3000 : attempt === 2 ? 8000 : 15000;
      await update({ status: "running", error: null, progress: 0.05, detail: `${content || reasoning || ""}\n\n[自动重试 ${attempt}/${MAX_ATTEMPTS}] 上次失败：${error?.message || error}\n${Math.round(waitMs / 1000)} 秒后重新请求模型…`.trim() });
      await delayWithSignal(waitMs, signal);
    }
  }
  if (!parsed) {
    const error = new AiError("模型输出无法解析为 JSON（已尝试自动修复与自动重试）。", "AI_JSON_ERROR");
    await update({ status: "error", error: error.message, detail: `${content.slice(0, 20000)}\n\n[错误] ${error.message}`, progress: null });
    throw error;
  }
  // 在提交事务里对「最新的」项目内容应用 AI 结果：用户可能在生成过程中编辑了
  // 别的内容（人物、场景等），不能拿任务开始时的旧快照覆盖掉这些人工修改。
  let diff = [];
  try {
    await store.updateProject(projectId, (p) => {
      diff = applyAiResult(p, action, parsed);
    }, { content: true });
  } catch (error) {
    // applyAiResult 若抛异常（如模型返回数组含 null 元素），必须把活动标记为 error，
    // 否则会残留永久 running 的僵尸活动，项目也可能只写了一半。
    await update({ status: "error", error: error?.message || String(error), detail: `[错误] ${error?.message || error}`, progress: null }).catch(() => {});
    throw error;
  }
  await update({
    status: "done", progress: 1, detail: content.length > 24000 ? `${content.slice(0, 6000)}\n…\n${content.slice(-18000)}` : content,
    diff, summary: diff.length ? `已更新：${diff.map((d) => d.label).join("、")}` : "模型返回成功，但没有检测到内容变化",
    parsedKeys: Object.keys(parsed), completedAt: new Date().toISOString(),
  });
  return { activityId, content, parsed, diff };
}

/** 启动单个 AI 阶段（不等待完成）。 */
export async function startAiTask(store, projectId, action, instruction = "", { label, internal = false, sessionId = null, resumeActivityId = null } = {}) {
  if (!AI_ACTIONS[action]) throw new AiError(`未知 AI 动作：${action}`, "BAD_ACTION");
  const project = await store.loadProject(projectId);
  assertAiStartable(project, sessionId);
  if (runtime.aiTasks.has(projectId) && !internal) throw new AiError("该项目已有 AI 任务在运行，请等待完成或先取消。", "AI_BUSY");
  if (runtime.aiPipelines.has(projectId) && !internal) throw new AiError("该项目全流程 AI 任务正在运行，请等待完成或先取消。", "AI_BUSY");
  const title = label || AI_ACTIONS[action].title;
  // 补气泡阶段：没有缺气泡的画格就直接跳过，不浪费一次模型调用。
  if (action === "bubbles" && !resumeActivityId) {
    const missing = panelsMissingBubbles(project.content);
    if (!missing.length) {
      const act = await store.addActivity(projectId, {
        kind: "ai", action, title: "AI 补气泡台词", detail: "所有画格都已有台词气泡，本次跳过。",
        status: "done", progress: 1, completedAt: new Date().toISOString(), diff: [],
      });
      return { activityId: act.id, promise: Promise.resolve({ activityId: act.id, skipped: true, diff: [] }), getError: () => null };
    }
  }
  let act;
  if (resumeActivityId) {
    await store.updateActivity(projectId, resumeActivityId, {
      title, detail: "已继续：准备请求 DSH 会话模型…", status: "running", progress: 0.02, error: null, pausedAt: undefined,
    });
    act = { id: resumeActivityId };
  } else {
    act = await store.addActivity(projectId, {
      kind: "ai", action, title, detail: "准备请求 DSH 会话模型…", status: "running", progress: 0.02,
      instruction: instruction || "", sessionId,
    });
  }
  const controller = new AbortController();
  const entry = { activityId: act.id, abort: controller, promise: null, error: null };
  runtime.aiTasks.set(projectId, entry);
  entry.promise = executeStage(store, projectId, action, instruction, act.id, { signal: controller.signal, label: title, sessionId })
    .catch((error) => { entry.error = error; return null; })
    .finally(() => {
      if (runtime.aiTasks.get(projectId) === entry) runtime.aiTasks.delete(projectId);
    });
  return { activityId: act.id, promise: entry.promise, getError: () => entry.error };
}

const VIDEO_PIPELINE = ["script", "characters", "scenes", "dialogues", "prompts"];
const COMIC_PIPELINE = ["script", "characters", "scenes", "comic", "bubbles", "prompts"];

/** 全流程：视频模式依次跑 剧本→人物→场景→台词→提示词；漫画模式跑 剧本→人物→场景→漫画分镜→提示词。 */
export async function startPipeline(store, projectId, instruction = "", { sessionId = null, resumeActivityId = null, startIndex = 0 } = {}) {
  if (runtime.aiTasks.has(projectId) || runtime.aiPipelines.has(projectId)) {
    throw new AiError("该项目已有 AI 任务在运行，请等待完成或先取消。", "AI_BUSY");
  }
  const project = await store.loadProject(projectId);
  assertAiStartable(project, sessionId);
  const PIPELINE = project.content.format === "comic" ? COMIC_PIPELINE : VIDEO_PIPELINE;
  const anchorTitle = project.content.format === "comic" ? "AI 全流程开发（漫画）" : "AI 全流程开发（视频）";
  const first = Math.max(0, Math.min(PIPELINE.length, Number(startIndex) || 0));
  let anchor;
  if (resumeActivityId) {
    await store.updateActivity(projectId, resumeActivityId, {
      title: anchorTitle, detail: `已继续：从阶段 ${first + 1}/${PIPELINE.length} 开始`, status: "running",
      progress: first / PIPELINE.length, error: null, pausedAt: undefined,
    });
    anchor = { id: resumeActivityId };
  } else {
    anchor = await store.addActivity(projectId, {
      kind: "ai", action: "pipeline", title: anchorTitle,
      detail: `准备：将依次生成 ${PIPELINE.map((a) => AI_ACTIONS[a].title.replace(/^AI /, "")).join(" → ")}`,
      status: "running", progress: 0.01, instruction: instruction || "", sessionId, stageIndex: 0,
    });
  }
  const controller = new AbortController();
  const entry = { activityId: anchor.id, projectId, abort: controller, promise: null, stages: [] };
  runtime.aiPipelines.set(projectId, entry);
  entry.promise = (async () => {
    let completed = first;
    try {
      for (let i = first; i < PIPELINE.length; i++) {
        if (controller.signal.aborted) {
          if (controller.signal.reason === "paused") throw new AiError("AI 全流程已暂停", "AI_PAUSED");
          throw new AiError("AI 全流程已取消", "AI_CANCELLED");
        }
        const action = PIPELINE[i];
        await store.updateActivity(projectId, anchor.id, {
          detail: `阶段 ${i + 1}/${PIPELINE.length}：${AI_ACTIONS[action].title}`, progress: i / PIPELINE.length,
        });
        const stage = await startAiTask(store, projectId, action, instruction, { label: `${i + 1}/${PIPELINE.length} ${AI_ACTIONS[action].title}`, internal: true, sessionId });
        entry.stages.push(stage.activityId);
        // pipeline 运行期间 runtime.aiPipelines 有值，startAiTask 会因检查而拒绝——为内部阶段临时放行。
        await stage.promise;
        if (stage.getError()) throw stage.getError();
        if (controller.signal.aborted) {
          if (controller.signal.reason === "paused") throw new AiError("AI 全流程已暂停", "AI_PAUSED");
          throw new AiError("AI 全流程已取消", "AI_CANCELLED");
        }
        completed = i + 1;
        await store.updateActivity(projectId, anchor.id, { stageIndex: completed, progress: completed / PIPELINE.length });
      }
      await store.updateActivity(projectId, anchor.id, {
        status: "done", progress: 1, detail: `全流程完成：共 ${PIPELINE.length} 个阶段。各阶段修改详见上方 AI 活动。`, completedAt: new Date().toISOString(),
      });
    } catch (error) {
      if (error?.code === "AI_PAUSED") {
        await store.updateActivity(projectId, anchor.id, {
          status: "paused", error: null, progress: null, stageIndex: completed,
          detail: `AI 全流程已暂停（已完成 ${completed}/${PIPELINE.length} 个阶段，已保留），点击「继续」从下一阶段接着生成。`,
        });
      } else if (error?.code === "AI_CANCELLED") {
        await store.updateActivity(projectId, anchor.id, { status: "interrupted", error: "已取消", progress: null, detail: "AI 全流程已取消，之前阶段的修改已保留。" });
      } else {
        await store.updateActivity(projectId, anchor.id, { status: "error", error: error?.message || String(error), progress: null, detail: `全流程中断：${error?.message || error}` });
        throw error;
      }
    }
  })().catch(() => null).finally(() => {
    if (runtime.aiPipelines.get(projectId) === entry) runtime.aiPipelines.delete(projectId);
  });
  return { activityId: anchor.id, promise: entry.promise };
}

export async function startAi(store, projectId, action, instruction = "", { sessionId = null } = {}) {
  if (action === "pipeline") return startPipeline(store, projectId, instruction, { sessionId });
  return startAiTask(store, projectId, action, instruction, { sessionId });
}

export function cancelAi(projectId) {
  let cancelled = false;
  const pipe = runtime.aiPipelines.get(projectId);
  if (pipe) {
    cancelled = true;
    pipe.abort.abort();
    const task = runtime.aiTasks.get(projectId);
    if (task) task.abort.abort();
  }
  const task = runtime.aiTasks.get(projectId);
  if (task) {
    cancelled = true;
    task.abort.abort();
  }
  return cancelled;
}

/** 暂停当前 AI 任务（单阶段或全流程），保留进度记录，可随后继续。 */
export function pauseAi(projectId) {
  let paused = false;
  const pipe = runtime.aiPipelines.get(projectId);
  if (pipe) {
    paused = true;
    try { pipe.abort.abort("paused"); } catch { /* ignore */ }
  }
  const task = runtime.aiTasks.get(projectId);
  if (task) {
    paused = true;
    try { task.abort.abort("paused"); } catch { /* ignore */ }
  }
  return paused;
}

/** 继续最近一条被暂停的 AI 任务（单阶段或全流程从停下的阶段继续）。 */
export async function resumeAi(store, projectId, { sessionId = null } = {}) {
  const project = await store.loadProject(projectId);
  const list = [...(project.activity ?? [])].reverse();
  // 全流程暂停时，内部阶段活动与全流程锚点都会是 paused；优先恢复全流程锚点，否则恢复最近的单阶段。
  const paused = list.find((a) => a.status === "paused" && a.kind === "ai" && a.action === "pipeline")
    || list.find((a) => a.status === "paused" && a.kind === "ai");
  if (!paused) throw new AiError("没有可继续的已暂停 AI 任务。", "AI_NOT_PAUSED");
  const sid = sessionId ?? paused.sessionId ?? null;
  if (paused.action === "pipeline") {
    for (const a of list) {
      if (a.id !== paused.id && a.kind === "ai" && a.status === "paused") {
        await store.updateActivity(projectId, a.id, { status: "interrupted", error: "已由全流程继续取代", detail: "该阶段已暂停，随后由全流程「继续」重新生成。" });
      }
    }
    return startPipeline(store, projectId, paused.instruction || "", {
      sessionId: sid, resumeActivityId: paused.id, startIndex: Number(paused.stageIndex) || 0,
    });
  }
  return startAiTask(store, projectId, paused.action, paused.instruction || "", {
    sessionId: sid, resumeActivityId: paused.id, label: paused.title,
  });
}

export function aiBusy(projectId) {
  return runtime.aiTasks.has(projectId) || runtime.aiPipelines.has(projectId);
}
