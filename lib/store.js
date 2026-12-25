import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

export const SETTINGS_DIR = path.join(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"), "novel-studio");
export const SETTINGS_FILE = path.join(SETTINGS_DIR, "settings.json");

export const DEFAULT_LLM_PROMPT = `你是资深影视编剧、漫画分镜导演与提示词工程师。任务是把小说改编成可拍的短剧或可画的漫画，并把每个镜头的画面写成“可编译的画面规格（spec）”。最终提示词由程序按规格编译，所以你要写的是短、准、可执行的卡片，不是长篇散文。
规则：
1. 卡片字段一律写成“中文｜English”，竖线前中文、竖线后英文；中文不超过 40 字，英文不超过 18 个单词。只写看得见的东西：主体、动作、朝向、表情、机位、景别、光线方向与软硬、主辅色、道具、氛围。
2. 禁止“漂亮、唯美、精致、氛围感强、电影感、高级感”等空泛词；用形状、颜色、材质、位置、比例、光线方向替代表达。
3. 人物外貌卡只写一次（lookZh / lookEn）：脸型眉眼鼻唇、发型发色、身形比例、由内到外的每层服装、鞋袜、配饰、疤痕痣等标志特征。lookZh 120-220 字，lookEn 60-110 词。全片后续一律原样复用，不得改脸、换发型、换服装。
4. 场景卡只写一次（cueZh / cueEn）：空间结构与朝向、墙体门窗地面材质、陈设与道具位置、光源方向与软硬、主色辅色、空气感。全片复用，不得重新设计场景。
5. 每个镜头/画格给 spec：subject、action、expression、camera、light、palette、props、mood；每个字段同样“中文｜English”。不要写“同上/如前”，也不要引用别处。
6. 台词逐句标 speaker、text、tone、volume、pace、subtext；漫画台词短（≤24 个汉字），除确实无对白的画格，每格都要给气泡台词。
7. 只输出合法 JSON：不要 Markdown 围栏、不要解释、不要输出长篇提示词正文。
8. 审美：人物是中国/东亚形象，场景是国内生活与建筑；画风只决定媒材与制作语言，不改变人物与场景的本地审美。`;

export const DEFAULT_SETTINGS = {
  llm: {
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKey: "",
    model: "qwen2.5:14b",
    temperature: 0.7,
    maxTokens: 16384,
    maxContextChars: 12000,
    stream: true,
    systemPrompt: DEFAULT_LLM_PROMPT,
    promptVersion: 3,
    memorySessionId: "",
    memoryMaxChars: 16000,
    memoryVersion: 2,
  },
  image: {
    backend: "comfyui",
    baseUrl: "http://127.0.0.1:8188",
    apiKey: "",
    model: "",
    checkpoint: "",
    workflowFile: "",
    negativePrompt: "lowres, bad anatomy, bad hands, extra fingers, extra limbs, watermark, text, blurry",
    width: 1024,
    height: 1024,
    aspect: "1:1",
    steps: 24,
    cfg: 7,
    denoise: 0.55,
    seed: null,
    timeoutMs: 900000,
    // 双参考（IP-Adapter 锁脸 + ControlNet-Depth 锁场景）同时开。8GB 显存默认关：
    // 有角色脸时只走 IP，避免两个组件同时常驻显存；显存充裕可打开，人物与空间都锁。
    dualRef: false,
  },
  vision: {
    // 风格识别用的视觉模型；baseUrl/model 留空时沿用 llm 的配置（该模型需支持图像输入，如 qwen2.5vl / llava / minicpm-v / gemma3）。
    baseUrl: "",
    apiKey: "",
    model: "",
    temperature: 0.1,
    maxTokens: 6000,
    stream: true,
    ffmpegPath: "",
  },
  video: {
    baseUrl: "http://127.0.0.1:8188",
    workflowFile: "",
    // 10 秒的唯一解：桥接端 frames 硬顶 121，121 帧 @ 12fps = 10.08s。24fps 只能到 5 秒。
    // 352×640 竖版在 8GB 上实测 81–99 秒/条，显存不爆。
    width: 352,
    height: 640,
    fps: 12,
    frames: 121,
    steps: 2,
    cfg: 1,
    seed: null,
    negativePrompt: "lowres, bad anatomy, bad hands, extra limbs, watermark, text, jitter, flicker",
    timeoutMs: 1800000,
  },
};

export function newId(prefix) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function emptyContent(title = "未命名小说") {
  return {
    title,
    format: "video",
    sourceNovel: "",
    style: {
      // 新项目默认落在「国漫彩漫」。之前的默认是「剧情片写实」，一开新项目就是真人照片质感，
      // 与「要国产漫画画风、不要真人写实」的长期要求正面冲突，所以换掉。
      presetId: "style-guoman-shonen",
      presetSource: "mainstream",
      name: "国漫彩漫·剧情",
      prompt: "国产彩漫风格：清晰的墨线描边、干净的两色平涂阴影、饱和但不刺眼的配色、背景同样以平涂绘制，人物为中国/东亚成年面孔，五官细致、眼睛清亮、发丝带高光，整体像当下的国产漫画条漫成品",
      promptEn: "",
      suffix: "",
      negativePrompt: "",
      category: "漫画",
      tags: [],
      palette: [],
      locked: false,
      appliedAt: "",
      width: 1024,
      height: 1024,
      aspect: "1:1",
    },
    synopsis: "",
    script: { logline: "", synopsis: "", scriptText: "" },
    characters: [],
    scenes: [],
    shots: [],
    comic: { pages: [] },
    notes: "",
    // 全片一致性种子：同一项目所有图片默认使用同一随机种子，保证同一角色跨镜头/画格稳定。
    consistency: { seed: null, useFaceRef: true, version: 1 },
  };
}

export function newBubble(partial = {}) {
  return {
    id: newId("bub"), type: "speech", speaker: "", text: "", tone: "", volume: "", pace: "", subtext: "",
    place: "auto", ...partial,
  };
}

export function newComicPanel(partial = {}) {
  return {
    id: newId("panel"),
    title: "",
    sceneId: null,
    characters: [],
    shotSize: "中景",
    camera: "固定机位",
    action: "",
    spec: null,
    promptLocked: false,
    visualPrompt: "",
    visualPromptEn: "",
    negativePrompt: "",
    bubbles: [],
    innerMonologue: "",
    state: "",
    expression: "",
    ...partial,
  };
}

export function newComicPage(partial = {}) {
  return {
    id: newId("page"),
    pageNo: 1,
    title: "",
    layout: "2x2",
    panels: [],
    ...partial,
  };
}

export function newCharacter(partial = {}) {
  return {
    id: newId("char"),
    name: "未命名角色",
    role: "配角",
    age: "",
    gender: "",
    appearanceMode: "text",
    appearanceText: "",
    appearanceTextEn: "",
    threeViewPrompt: "",
    threeViewPromptEn: "",
    threeViewAsset: null,
    // 一次性生成的固定外貌卡：全片逐字复用，是跨镜头人物一致性的主锚点。
    lookZh: "",
    lookEn: "",
    voice: { timbre: "", tone: "", speed: "", accent: "" },
    notes: "",
    ...partial,
  };
}

export function newScene(partial = {}) {
  return {
    id: newId("scene"),
    name: "未命名场景",
    location: "",
    timeOfDay: "",
    weather: "",
    mood: "",
    refMode: "text",
    description: "",
    descriptionEn: "",
    prompt: "",
    promptEn: "",
    refAsset: null,
    // 场景固定卡：全片逐字复用，避免背景每次重画。
    cueZh: "",
    cueEn: "",
    ...partial,
  };
}

export function newDialogue(partial = {}) {
  return {
    id: newId("dlg"),
    speaker: "",
    text: "",
    tone: "",
    volume: "",
    pace: "",
    subtext: "",
    action: "",
    ...partial,
  };
}

export function newShot(partial = {}) {
  return {
    id: newId("shot"),
    sceneId: null,
    title: "新镜头",
    shotSize: "中景",
    camera: "固定机位",
    action: "",
    characters: [],
    durationSec: 5,
    spec: null,
    promptLocked: false,
    visualPrompt: "",
    visualPromptEn: "",
    negativePrompt: "",
    videoPrompt: "",
    videoPromptEn: "",
    dialogue: [],
    innerMonologue: "",
    state: "",
    expression: "",
    ...partial,
  };
}

async function readJson(file, fallback) {
  let text;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    // 文件损坏（原子写中断残留的半截 JSON 等）：把坏文件挪走备份，返回 fallback，避免整个项目/设置打不开。
    const backup = `${file}.corrupt-${Date.now().toString(36)}`;
    await fs.rename(file, backup).catch(() => {});
    return fallback;
  }
}

export async function atomicWrite(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomUUID().slice(0, 6)}.tmp`;
  await fs.writeFile(tmp, data, "utf8");
  let lastErr;
  for (let i = 0; i < 4; i++) {
    try {
      await fs.rename(tmp, file);
      return;
    } catch (error) {
      lastErr = error;
      // Windows 上目标文件被短暂占用（杀毒扫描/索引/并发读）时 rename 可能 EPERM/EBUSY/EACCES，退避重试。
      if (!["EPERM", "EBUSY", "EACCES"].includes(error?.code)) break;
      await new Promise((resolve) => setTimeout(resolve, 50 * (i + 1)));
    }
  }
  // 重试后仍失败：保留 tmp（唯一完整副本），不原地覆盖，避免把目标文件写半截丢数据。
  throw Object.assign(new Error(`原子写入失败：${file}（${lastErr?.code || lastErr?.message}）`), { cause: lastErr });
}

export function mergeSettings(saved) {
  const base = structuredClone(DEFAULT_SETTINGS);
  if (!saved || typeof saved !== "object") return base;
  for (const key of Object.keys(base)) {
    if (saved[key] && typeof saved[key] === "object" && !Array.isArray(saved[key])) {
      base[key] = { ...base[key], ...saved[key] };
    }
  }
  // 旧版本设置迁移：升级过时的默认系统提示词/记忆默认值，但保留用户自定义配置。
  const savedLlm = saved && typeof saved.llm === "object" ? saved.llm : null;
  if (savedLlm) {
    const prompt = typeof savedLlm.systemPrompt === "string" ? savedLlm.systemPrompt : "";
    // v1/v2 旧默认提示词（“详细再详细”长篇版）；v3 起默认改为“画面规格 spec”短卡版。
    const isLegacyLongDefault =
      (prompt.includes("你的工作标准是“详细再详细”") || prompt.includes("详细再详细"))
      && prompt.length > 900;
    const savedPromptVersion = Number(savedLlm.promptVersion) || 0;
    if (!prompt.trim() || (savedPromptVersion < 3 && isLegacyLongDefault)) {
      base.llm.systemPrompt = DEFAULT_LLM_PROMPT;
      const savedMaxTokens = Number(savedLlm.maxTokens);
      if (!savedMaxTokens || savedMaxTokens <= 8192) base.llm.maxTokens = DEFAULT_SETTINGS.llm.maxTokens;
    }
    if (!(Number(savedLlm.memoryVersion) >= 2)) {
      if (!savedLlm.memorySessionId) base.llm.memorySessionId = DEFAULT_SETTINGS.llm.memorySessionId;
      if (!(Number(savedLlm.memoryMaxChars) > 0)) base.llm.memoryMaxChars = DEFAULT_SETTINGS.llm.memoryMaxChars;
    }
  }
  base.llm.promptVersion = 3;
  base.llm.memoryVersion = 2;
  return base;
}

const MIME = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".gif": "image/gif", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".json": "application/json",
};

export function mimeFor(file) {
  return MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
}

export class StudioStore {
  constructor(workspace) {
    this.workspace = workspace;
    this.root = path.join(workspace, ".dsh-novel-studio");
    this.projectsDir = path.join(this.root, "projects");
    this.assetsRoot = path.join(this.root, "assets");
    this.queues = new Map();
  }

  async ensure() {
    await fs.mkdir(this.projectsDir, { recursive: true });
    await fs.mkdir(this.assetsRoot, { recursive: true });
  }

  projectFile(id) {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw Object.assign(new Error(`非法项目 id：${id}`), { code: "BAD_ID" });
    return path.join(this.projectsDir, `${id}.json`);
  }

  assetsDir(projectId) {
    if (!/^[A-Za-z0-9_-]+$/.test(projectId)) throw Object.assign(new Error("非法项目 id"), { code: "BAD_ID" });
    return path.join(this.assetsRoot, projectId);
  }

  enqueue(id, fn) {
    const prev = this.queues.get(id) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.queues.set(id, next.then(() => {}, () => {}));
    return next;
  }

  async readSettings() {
    return mergeSettings(await readJson(SETTINGS_FILE, null));
  }

  async writeSettings(settings) {
    const merged = mergeSettings(settings);
    await atomicWrite(SETTINGS_FILE, JSON.stringify(merged, null, 2));
    return merged;
  }

  async createProject({ title, novelText, format = "video", styleName, stylePrompt, stylePatch } = {}) {
    await this.ensure();
    const sourceNovel = typeof novelText === "string" ? novelText.trim() : "";
    if (!sourceNovel) {
      throw Object.assign(new Error("请先填写小说原文，不能创建空项目。"), { code: "EMPTY_NOVEL" });
    }
    const id = newId("proj");
    const t = nowIso();
    const content = emptyContent(typeof title === "string" && title.trim() ? title.trim() : "未命名小说");
    content.sourceNovel = sourceNovel;
    content.format = format === "comic" ? "comic" : "video";
    if (typeof styleName === "string" && styleName.trim()) content.style.name = styleName.trim();
    if (typeof stylePrompt === "string" && stylePrompt.trim()) content.style.prompt = stylePrompt.trim();
    if (stylePatch && typeof stylePatch === "object" && !Array.isArray(stylePatch)) content.style = { ...content.style, ...stylePatch };
    const project = {
      id,
      workspace: this.workspace,
      createdAt: t,
      updatedAt: t,
      contentRevision: 0,
      content,
      artifacts: {},
      activity: [],
      jobs: [],
      prompts: [],
    };
    await atomicWrite(this.projectFile(id), JSON.stringify(project, null, 2));
    return this.publicProject(project);
  }

  publicProject(project, { eventLimit = 80, jobLimit = 40 } = {}) {
    return {
      ...project,
      activity: (project.activity ?? []).slice(-eventLimit),
      jobs: (project.jobs ?? []).slice(-jobLimit),
    };
  }

  async listProjects() {
    await this.ensure();
    let names = [];
    try {
      names = (await fs.readdir(this.projectsDir)).filter((n) => n.endsWith(".json"));
    } catch {
      return [];
    }
    const out = [];
    for (const name of names) {
      try {
        const p = JSON.parse(await fs.readFile(path.join(this.projectsDir, name), "utf8"));
        out.push({
          id: p.id, title: p.content?.title ?? "未命名", format: p.content?.format === "comic" ? "comic" : "video",
          updatedAt: p.updatedAt, contentRevision: p.contentRevision ?? 0, shotCount: p.content?.shots?.length ?? 0,
          characterCount: p.content?.characters?.length ?? 0, pageCount: p.content?.comic?.pages?.length ?? 0,
          sourceChars: (p.content?.sourceNovel ?? "").length,
        });
      } catch {
        /* 损坏文件跳过但保留 */
      }
    }
    out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return out;
  }

  async loadProject(id) {
    const project = await readJson(this.projectFile(id), null);
    if (!project) throw Object.assign(new Error(`项目不存在：${id}`), { code: "PROJECT_NOT_FOUND" });
    project.activity ??= [];
    project.jobs ??= [];
    project.prompts ??= [];
    project.artifacts ??= {};
    if (!project.content || typeof project.content !== "object" || Array.isArray(project.content)) {
      project.content = emptyContent();
    }
    project.content.comic ??= { pages: [] };
    project.content.comic.pages ??= [];
    return project;
  }

  async getProject(id, options) {
    return this.publicProject(await this.loadProject(id), options);
  }

  async updateProject(id, mutate, { content = false, expectedRevision } = {}) {
    return this.enqueue(id, async () => {
      const project = await this.loadProject(id);
      if (content && Number.isFinite(expectedRevision) && expectedRevision !== project.contentRevision) {
        throw Object.assign(
          new Error(`项目内容已被更新（本地 ${project.contentRevision}，提交 ${expectedRevision}），请刷新后再保存。`),
          { code: "REVISION_CONFLICT", currentRevision: project.contentRevision },
        );
      }
      const result = await mutate(project);
      if (content) project.contentRevision = (project.contentRevision ?? 0) + 1;
      project.updatedAt = nowIso();
      await atomicWrite(this.projectFile(id), JSON.stringify(project, null, 2));
      return result ?? project;
    });
  }

  async saveContent(id, content, expectedRevision) {
    if (!content || typeof content !== "object" || Array.isArray(content)) {
      throw Object.assign(new Error("content 必须是对象"), { code: "BAD_ARGS" });
    }
    const saved = await this.updateProject(id, (project) => {
      project.content = { ...emptyContent(), ...content };
      project.content.characters ??= [];
      project.content.scenes ??= [];
      project.content.shots ??= [];
      project.content.script ??= { logline: "", synopsis: "", scriptText: "" };
      project.content.style ??= emptyContent().style;
      project.content.consistency ??= emptyContent().consistency;
      project.content.comic ??= { pages: [] };
      project.content.comic.pages ??= [];
    }, { content: true, expectedRevision });
    return this.publicProject(saved);
  }

  async deleteProject(id) {
    // 等该项目在途写队列排空，避免删完后在途 updateProject 又把文件写回“复活”。
    await this.queues.get(id)?.catch(() => {});
    await fs.rm(this.projectFile(id), { force: true });
    await fs.rm(this.assetsDir(id), { recursive: true, force: true }).catch(() => {});
    this.queues.delete(id);
  }

  async addActivity(id, entry) {
    return this.updateProject(id, (project) => {
      const item = {
        id: newId("act"),
        time: nowIso(),
        kind: "system",
        action: "note",
        title: "",
        detail: "",
        status: "done",
        ...entry,
      };
      project.activity.push(item);
      if (project.activity.length > 300) project.activity = project.activity.slice(-300);
      return item;
    });
  }

  async updateActivity(id, activityId, patch) {
    return this.updateProject(id, (project) => {
      const item = project.activity.find((a) => a.id === activityId);
      if (!item) return null;
      Object.assign(item, patch, { updatedAt: nowIso() });
      return item;
    });
  }

  async addJob(id, job) {
    return this.updateProject(id, (project) => {
      project.jobs.push(job);
      if (project.jobs.length > 100) project.jobs = project.jobs.slice(-100);
      return job;
    });
  }

  /** 产物（图片/视频/合成页）独立于 contentRevision，生成完成不会与正在编辑的草稿冲突。 */
  async setArtifact(id, key, value) {
    let oldAsset = "";
    const nextAsset = typeof value?.asset === "string" ? value.asset : "";
    const result = await this.updateProject(id, (project) => {
      const prev = project.artifacts?.[key];
      if (prev && typeof prev.asset === "string" && prev.asset && prev.asset !== nextAsset) oldAsset = prev.asset;
      project.artifacts[key] = value;
      return value;
    });
    // 同一格重新生成会覆盖产物：旧资产文件不再被引用，当场删掉。
    // 不删的话每重跑一次就多留一张 1–2MB 的残图，9 格来回刷几轮就是几十 MB 垃圾。
    if (oldAsset) {
      const project = await this.loadProject(id).catch(() => null);
      // 逐条精确比对 asset 字段，避免子串匹配误判“仍被引用”导致残图泄漏或误删。
      const stillUsed = Object.values(project?.artifacts ?? {}).some(
        (a) => a && typeof a === "object" && a.asset === oldAsset,
      );
      if (!stillUsed) await fs.rm(path.join(this.assetsDir(id), path.basename(oldAsset)), { force: true }).catch(() => {});
    }
    return result;
  }

  /** 删除指定产物（画格图片等）；如果资产文件不再被任何产物引用，同时清理文件。 */
  async removeArtifact(id, key) {
    let removed = null;
    await this.updateProject(id, (project) => {
      const current = project.artifacts?.[key];
      if (!current) return;
      delete project.artifacts[key];
      removed = current;
    });
    if (!removed) return { removed: false };
    const asset = typeof removed.asset === "string" ? removed.asset : "";
    if (asset) {
      const project = await this.loadProject(id);
      const stillUsed = Object.values(project.artifacts ?? {}).some((a) => a && a.asset === asset);
      if (!stillUsed) {
        const file = this.assetPath(id, asset);
        if (path.dirname(file) === this.assetsDir(id)) await fs.rm(file, { force: true }).catch(() => {});
      }
    }
    return { removed: true, asset: asset || null };
  }

  async updateJob(id, jobId, patch) {
    return this.updateProject(id, (project) => {
      const job = project.jobs.find((j) => j.id === jobId);
      if (!job) return null;
      Object.assign(job, patch, { updatedAt: nowIso() });
      return job;
    });
  }

  /** 删除一条 AI 活动记录（只删过程记录，不改项目内容与产物）。 */
  async removeActivity(id, activityId) {
    return this.updateProject(id, (project) => {
      const before = project.activity.length;
      project.activity = project.activity.filter((a) => a.id !== activityId);
      return { removed: project.activity.length < before };
    });
  }

  /** 删除一条生成任务记录（只删记录，不删已生成的产物文件与 artifacts 索引）。 */
  async removeJob(id, jobId) {
    return this.updateProject(id, (project) => {
      const before = project.jobs.length;
      project.jobs = project.jobs.filter((j) => j.id !== jobId);
      return { removed: project.jobs.length < before };
    });
  }

  /* ---------------- 资产 ---------------- */

  async saveAsset(projectId, buffer, ext = ".png", prefix = "asset") {
    const dir = this.assetsDir(projectId);
    await fs.mkdir(dir, { recursive: true });
    const cleanExt = String(ext).startsWith(".") ? String(ext).toLowerCase() : `.${String(ext).toLowerCase()}`;
    const name = `${prefix}_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}${cleanExt}`;
    await fs.writeFile(path.join(dir, name), buffer);
    return name;
  }

  assetPath(projectId, asset) {
    const name = path.basename(String(asset ?? ""));
    if (!name || name === "." || name === "..") throw Object.assign(new Error("非法资产名"), { code: "BAD_ARGS" });
    return path.join(this.assetsDir(projectId), name);
  }

  async readAsset(projectId, asset) {
    const file = this.assetPath(projectId, asset);
    const buffer = await fs.readFile(file);
    return { buffer, mime: mimeFor(file), path: file };
  }

  /**
   * 进程重启后把遗留的 running 状态改成 interrupted。
   * runtime 由 remote 层注入，避免 store 依赖运行态模块。
   */
  async recoverInterrupted(id, { aiAlive, jobsAlive }) {
    const project = await this.loadProject(id);
    let changed = false;
    for (const act of project.activity) {
      if (act.status === "running" && !(aiAlive?.has(act.id) || aiAlive?.has(project.id))) {
        act.status = "interrupted";
        act.error = "插件重启或任务中断";
        changed = true;
      }
    }
    for (const job of project.jobs) {
      if (job.status === "running" && !jobsAlive?.has(job.id)) {
        job.status = "interrupted";
        job.error = "插件重启或任务中断";
        changed = true;
      }
    }
    if (changed) {
      await this.enqueue(id, async () => {
        const latest = await this.loadProject(id);
        let dirty = false;
        for (const act of latest.activity) {
          if (act.status === "running" && !(aiAlive?.has(act.id) || aiAlive?.has(latest.id))) {
            act.status = "interrupted"; act.error = act.error || "插件重启或任务中断"; dirty = true;
          }
        }
        for (const job of latest.jobs) {
          if (job.status === "running" && !jobsAlive?.has(job.id)) {
            job.status = "interrupted"; job.error = job.error || "插件重启或任务中断"; dirty = true;
          }
        }
        if (dirty) await atomicWrite(this.projectFile(id), JSON.stringify(latest, null, 2));
      });
    }
    return this.publicProject(await this.loadProject(id));
  }
}

export function existsSyncSafe(file) {
  try { return fsSync.existsSync(file); } catch { return false; }
}
