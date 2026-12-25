/**
 * 视觉风格库、参考风格分析与“一键套用 + 全流程风格锁定”。
 *
 * 精确性策略：
 * 1) 分类必须命中内置画风库的 id，不允许模型自由发明风格名；
 * 2) 应用风格时，生成提示词以字节固定的库内中文/英文标准提示词为基底，
 *    参考媒体只补充可观察特征（色彩/光影/材质/线条/构图），不能改写风格本质；
 * 3) 所有生成目标（镜头图/视频/三视图/场景参考/漫画格）由 generation.js 统一加风格锁。
 */
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { DEFAULT_SETTINGS, SETTINGS_DIR, atomicWrite, nowIso } from "../store.js";
import { callLlm, extractJsonObject } from "../ai.js";
import { runtime } from "../runtime.js";
import { resolveFfmpeg, extractLinkFrames, isImageDataUrl, StyleMediaError } from "./media.js";
import { DOMESTIC_AESTHETIC_RULE, DOMESTIC_AESTHETIC_NEGATIVE, aestheticLockText } from "./aesthetic.js";
import { mainstreamSpec, isRetiredStyle, libraryEntriesMissingFrom } from "./mainstream.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LIBRARY_FILE = path.join(__dirname, "..", "style-library.json");
const STYLE_FILE = path.join(SETTINGS_DIR, "styles.json");
const PREVIEW_DIR = path.join(__dirname, "..", "style-previews");

export class StyleAnalysisError extends Error {
  constructor(message, code = "STYLE_ERROR") {
    super(message);
    this.name = "StyleAnalysisError";
    this.code = code;
  }
}

let libraryPromise = null;
let writeQueue = Promise.resolve();

const clean = (v, max = 0) => {
  const s = typeof v === "string" ? v.trim() : "";
  return max > 0 ? s.slice(0, max) : s;
};
const cleanList = (v, maxItems, maxLen) => [...new Set((Array.isArray(v) ? v : []).map((x) => clean(x, maxLen)).filter(Boolean))].slice(0, maxItems);
const norm = (s) => String(s || "").toLowerCase().replace(/[\s\-_'’·:：/()（）]+/g, "");
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

const SCHOOL_ORDER = [
  "东方仙侠写实", "国风3D", "游戏实时CG", "三渲二与卡通3D", "3D乙女美型", "玩偶·定格与积木",
  "水墨国风2D", "国漫2D", "日系动画", "韩漫", "插画与厚涂", "拼贴与风格化",
];

// 动漫大类下的细分画风（C 级），比源库的 mid 更细，用于在画风库里直接区分具体风格。
const FINE_BY_ID = {
  "style-eastern-xianxia": "东方仙侠写实",
  "style-traditional-guofeng-3d": "国风武侠3D",
  "style-hardcore-wasteland-3d": "硬核废土3D",
  "style-aaa-game-realism": "写实游戏CG",
  "style-unreal-engine-military": "硬核战场3D",
  "style-arnold-dark-fantasy": "暗黑奇幻CG",
  "style-mobile-oriental-dark": "东方暗黑手游3D",
  "style-cel-shaded-next-gen": "三渲二开放世界",
  "style-guofeng-cartoon-3d": "国风卡通3D",
  "style-otome-3d": "3D乙女美型",
  "style-plush": "毛绒玩偶3D",
  "style-voxel-pixel-3d": "体素像素3D",
  "style-3d-game-realistic": "拟真游戏实机3D",
  "style-3d-game-anime": "二次元游戏实机3D",
  "style-claymation": "黏土定格动画",
  "style-low-poly": "低多边形3D",
  "style-lego-brick": "积木玩具3D",
  "style-shanghai-ink-animation": "水墨传统动画",
  "style-xianxia-guoman-2d": "古风仙侠2D",
  "style-otome-2d": "2D乙女",
  "style-hardcore-ink-2d": "硬核水墨动作2D",
  "style-neo-chinese-ink-2d": "新中式国漫2D",
  "style-cel-anime-eva": "传统赛璐璐手绘",
  "style-retro-anime": "复古日漫",
  "style-demon-slayer": "热血和风战斗日漫",
  "style-jujutsu-kaisen": "暗黑异能战斗日漫",
  "style-bleach": "潮酷灵体战斗日漫",
  "style-makoto-shinkai": "唯美天空都市动画",
  "style-korean-webtoon-idol": "韩漫唯美偶像",
  "style-korean-webtoon-realism": "韩漫硬派格斗",
  "style-modern-illustration": "商业叙事插画",
  "style-2d-realism": "二维写实绘画",
  "style-mosaic": "马赛克拼贴",
  "style-impasto-painterly": "厚涂插画",
};

const SCHOOL_BY_ID = {
  "style-eastern-xianxia": "东方仙侠写实",
  "style-traditional-guofeng-3d": "国风3D",
  "style-hardcore-wasteland-3d": "国风3D",
  "style-aaa-game-realism": "游戏实时CG",
  "style-unreal-engine-military": "游戏实时CG",
  "style-arnold-dark-fantasy": "游戏实时CG",
  "style-mobile-oriental-dark": "游戏实时CG",
  "style-3d-game-realistic": "游戏实时CG",
  "style-cel-shaded-next-gen": "三渲二与卡通3D",
  "style-guofeng-cartoon-3d": "三渲二与卡通3D",
  "style-3d-game-anime": "三渲二与卡通3D",
  "style-otome-3d": "3D乙女美型",
  "style-plush": "玩偶·定格与积木",
  "style-voxel-pixel-3d": "玩偶·定格与积木",
  "style-claymation": "玩偶·定格与积木",
  "style-low-poly": "玩偶·定格与积木",
  "style-lego-brick": "玩偶·定格与积木",
  "style-shanghai-ink-animation": "水墨国风2D",
  "style-hardcore-ink-2d": "水墨国风2D",
  "style-xianxia-guoman-2d": "国漫2D",
  "style-otome-2d": "国漫2D",
  "style-neo-chinese-ink-2d": "国漫2D",
  "style-cel-anime-eva": "日系动画",
  "style-retro-anime": "日系动画",
  "style-demon-slayer": "日系动画",
  "style-jujutsu-kaisen": "日系动画",
  "style-bleach": "日系动画",
  "style-makoto-shinkai": "日系动画",
  "style-korean-webtoon-idol": "韩漫",
  "style-korean-webtoon-realism": "韩漫",
  "style-modern-illustration": "插画与厚涂",
  "style-2d-realism": "插画与厚涂",
  "style-impasto-painterly": "插画与厚涂",
  "style-mosaic": "拼贴与风格化",
};

function fineLabel(mid) {
  return clean(mid).replace(/[（(]\s*可大量填充\s*[）)]/g, "").trim() || "其他";
}

/**
 * 画风分类，全部是“画风”维度，不是视频/漫画这种创作类型：
 * A = major（画风大类），B = school（画风流派），C = fine（细分画风/题材）。
 * 内置库的 id 稳定；自定义识别风格沿用命中库条的 major/mid，因此同样可分类。
 */
export function classifyStyle(entry) {
  const id = clean(entry?.id);
  const libId = clean(entry?.libraryId) || id;
  const sourceMajor = clean(entry?.major);
  const mid = clean(entry?.mid);
  // 对用户只暴露两个画风大类：“写实”与“动漫”。兼容旧数据/自定义风格的源分类。
  const major = (sourceMajor === "仿真人" || sourceMajor === "写实") ? "写实"
    : (["3D风格", "2D风格", "动漫", "艺术家风格"].includes(sourceMajor) || sourceMajor ? "动漫" : "");
  const fine = FINE_BY_ID[id] || FINE_BY_ID[libId] || fineLabel(mid);
  let school = SCHOOL_BY_ID[id] || SCHOOL_BY_ID[libId] || "";
  const is3D = sourceMajor === "3D风格" || /3D|三渲二/.test(mid);
  const is2D = sourceMajor === "2D风格" || /2D/.test(mid);
  const isRealistic = sourceMajor === "仿真人" || sourceMajor === "写实" || id === "style-eastern-xianxia";

  if (school) {
    // 内置库逐一映射到 12 个流派，避免仅靠 mid 文本判断时漏掉定格/积木/拼贴等非 2D/3D 词条。
  } else if (isRealistic) {
    school = "东方仙侠写实";
  } else if (is3D && !is2D) {
    if (mid === "3D游戏CG") school = "游戏实时CG";
    else if (mid === "3D风格化" || mid === "玩具积木" || mid === "定格动画") school = "玩偶·定格与积木";
    else school = "三渲二与卡通3D";
  } else if (is2D) {
    if (mid.includes("水墨")) school = "水墨国风2D";
    else if (mid.includes("日漫")) school = "日系动画";
    else if (mid.includes("韩漫")) school = "韩漫";
    else if (mid.includes("国漫")) school = "国漫2D";
    else if (mid.includes("拼贴") || mid.includes("马赛克")) school = "拼贴与风格化";
    else school = "插画与厚涂";
  } else {
    if (mid.includes("定格") || mid.includes("积木") || mid.includes("3D")) school = "玩偶·定格与积木";
    else if (mid.includes("拼贴") || mid.includes("马赛克")) school = "拼贴与风格化";
    else school = "插画与厚涂";
  }
  if (!school) school = "其他";
  return { major, school, fine };
}

async function previewDataUrl(id) {
  try {
    const buf = await fs.readFile(path.join(PREVIEW_DIR, `${id}.jpg`));
    return `data:image/jpeg;base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

async function readJsonSafe(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
}

export async function loadLibrary() {
  if (!libraryPromise) {
    libraryPromise = (async () => {
      const data = JSON.parse(await fs.readFile(LIBRARY_FILE, "utf8"));
      if (!Array.isArray(data?.styles) || !data.styles.length) throw new StyleAnalysisError("内置风格库文件为空（lib/style-library.json）。", "STYLE_LIBRARY_MISSING");
      // 主流清单里新增的预设（黑白日漫、国漫热血少年）在原库中没有，这里补进内存库，
      // 保证 getStyleById 能解析、旧项目已锁定的 presetId 也不会因为“找不到”而报错。
      const merged = [...data.styles, ...libraryEntriesMissingFrom(data.styles.map((s) => s.id))];
      return merged;
    })().catch((error) => {
      libraryPromise = null;
      throw error instanceof StyleAnalysisError ? error : new StyleAnalysisError(`读取内置风格库失败：${error?.message || error}`, "STYLE_LIBRARY_MISSING");
    });
  }
  return libraryPromise;
}

function libraryToPreset(entry) {
  return {
    id: entry.id, kind: "library", name: entry.name,
    major: entry.major, mid: entry.mid, keywords: entry.keywords, description: entry.description,
    prompt: entry.prompt, promptEn: entry.promptEn, suffix: entry.suffix || "", negativePrompt: "",
    tags: [], palette: [], confidence: null, recommendedAspect: "", evidence: [],
  };
}

async function readCustomStyles() {
  const data = await readJsonSafe(STYLE_FILE, { version: 1, styles: [] });
  const list = Array.isArray(data.styles) ? data.styles.filter((s) => s && typeof s.id === "string" && s.kind === "analyzed") : [];
  return list.sort((a, b) => {
    const fa = a.favorite ? 0 : 1;
    const fb = b.favorite ? 0 : 1;
    if (fa !== fb) return fa - fb;
    const oa = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : 999;
    const ob = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : 999;
    return oa - ob;
  });
}

function queueWrite(fn) {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.then(() => {}, () => {});
  return next;
}

async function writeCustomStyles(styles) {
  await fs.mkdir(SETTINGS_DIR, { recursive: true });
  await atomicWrite(STYLE_FILE, JSON.stringify({ version: 1, styles, updatedAt: nowIso() }, null, 2));
}

/** 只返回卡片摘要，避免每次 getState 轮询都传输全部完整提示词；预览图只在打开画风库时附带。 */
export async function listStyleSummaries({ withPreviews = false, includeAll = false } = {}) {
  const [library, custom] = await Promise.all([loadLibrary(), readCustomStyles()]);
  // 画风库默认只列主流（漫剧 7 + 漫画 5），旧版那些定位重复、出不了对应画面的风格收进“显示全部”。
  // 已下线（玩偶/体素/积木）任何情况下都不再列出，但仍可按 id 读取。
  const visible = library.filter((s) => {
    if (isRetiredStyle(s.id)) return false;
    if (includeAll) return true;
    return !!mainstreamSpec(s.id);
  });
  const libItems = await Promise.all(visible.map(async (s) => {
    const cls = classifyStyle(s);
    const ms = mainstreamSpec(s.id);
    const item = {
      id: s.id, source: "library", name: ms?.name || s.name, major: s.major, mid: s.mid,
      school: cls.school, fine: cls.fine,
      keywords: s.keywords, description: ms?.description || s.description,
      track: ms?.track || "通用", recipe: ms?.recipe || "",
    };
    if (withPreviews) {
      const preview = await previewDataUrl(s.id);
      if (preview) item.preview = preview;
    }
    return item;
  }));
  return {
    library: libItems,
    custom: await Promise.all(custom.slice(0, 80).map(async (s) => {
      const cls = classifyStyle(s);
      const item = {
        id: s.id, source: "analyzed", name: s.name, major: s.major, mid: s.mid,
        school: cls.school, fine: cls.fine,
        favorite: !!s.favorite, sortOrder: s.sortOrder ?? null,
        description: s.description, tags: s.tags || [], palette: s.palette || [],
        confidence: s.confidence ?? null, recommendedAspect: s.recommendedAspect || "",
        evidence: s.evidence || [], sourceInfo: s.sourceInfo || null, createdAt: s.createdAt || "",
      };
      if (withPreviews) {
        const preview = await previewDataUrl(s.id);
        if (preview) item.preview = preview;
      }
      return item;
    })),
    counts: { library: libItems.length, custom: custom.length, libraryTotal: library.length },
    taxonomy: { schoolOrder: SCHOOL_ORDER, trackOrder: ["漫剧", "漫画", "通用"] },
  };
}

export async function getStyleById(id) {
  const key = clean(id, 120);
  if (!key) return null;
  const library = await loadLibrary();
  const lib = library.find((s) => s.id === key);
  if (lib) {
    const preset = libraryToPreset(lib);
    const cls = classifyStyle(lib);
    const ms = mainstreamSpec(lib.id);
    // 主流风格以清单里的新名字/新描述为准，避免详情页还显示旧版的定位文案
    if (ms) {
      preset.name = ms.name;
      preset.description = ms.description;
      preset.prompt = ms.prompt;
      preset.promptEn = ms.promptEn;
      preset.track = ms.track;
      preset.recipe = ms.recipe;
    }
    return { ...preset, school: cls.school, fine: cls.fine };
  }
  const custom = await readCustomStyles();
  const found = custom.find((s) => s.id === key);
  if (!found) return null;
  const cls = classifyStyle(found);
  return { ...found, school: cls.school, fine: cls.fine };
}

export async function deleteCustomStyle(id) {
  const key = clean(id, 120);
  if (!key) throw new StyleAnalysisError("缺少风格 id。", "BAD_ARGS");
  const library = await loadLibrary();
  if (library.some((s) => s.id === key)) throw new StyleAnalysisError("内置风格库是只读的，不能删除。", "STYLE_BUILTIN_READONLY");
  return queueWrite(async () => {
    const custom = await readCustomStyles();
    const next = custom.filter((s) => s.id !== key);
    if (next.length === custom.length) throw new StyleAnalysisError("风格不存在或已删除。", "STYLE_NOT_FOUND");
    await writeCustomStyles(next);
    return { removed: key, count: next.length };
  });
}

async function saveCustomStyle(preset) {
  return queueWrite(async () => {
    const custom = await readCustomStyles();
    custom.unshift(preset);
    await writeCustomStyles(custom.slice(0, 120));
    return preset;
  });
}

/** 覆盖到项目 content.style 的字段；不改变项目现有宽高/画幅。 */
export function styleProjectPatch(style) {
  return {
    presetId: style.id || "",
    presetSource: style.kind === "analyzed" ? "analyzed" : "library",
    name: style.name || "统一风格",
    prompt: style.prompt || "",
    promptEn: style.promptEn || "",
    suffix: style.suffix || "",
    negativePrompt: style.negativePrompt || "",
    category: [style.major, style.mid].filter(Boolean).join(" / "),
    tags: Array.isArray(style.tags) ? style.tags : [],
    palette: Array.isArray(style.palette) ? style.palette : [],
    locked: true,
    appliedAt: nowIso(),
  };
}

/** 所有生成目标共享的风格锁定前缀。 */
export function styleLockText(content) {
  const s = content?.style || {};
  const name = clean(s.name, 80);
  const zh = clean(s.prompt, 4000);
  const en = [clean(s.promptEn, 4000), clean(s.suffix, 2000)].filter(Boolean).join(", ");
  if (!name && !zh && !en) return aestheticLockText();
  const head = `【画风锁定】全片所有镜头、画格与视频段必须保持同一画风「${name || "统一风格"}」：同一媒材与制作方式、同一上色/材质语言、同一线条与光影逻辑；角色身份与服装一致，场景不换风，禁止中途漂移或混入其他画风。`;
  return [aestheticLockText(), head, zh, en ? `STYLE LOCK — keep identical in every shot, panel and frame: ${en}` : ""].filter(Boolean).join("\n");
}

export function styleNegativeText(content) {
  const s = content?.style || {};
  const own = clean(s.negativePrompt, 2000);
  return [DOMESTIC_AESTHETIC_NEGATIVE, own, "style drift, mixed art styles, inconsistent rendering, inconsistent lineart, 画风漂移, 画风混杂"].filter(Boolean).join(", ");
}

/* ============================ 视觉模型分析 ============================ */

export function resolveVisionSettings(settings) {
  const llm = { ...DEFAULT_SETTINGS.llm, ...(settings?.llm ?? {}) };
  const v = { ...DEFAULT_SETTINGS.vision, ...(settings?.vision ?? {}) };
  return {
    ...settings,
    llm: {
      ...llm,
      baseUrl: clean(v.baseUrl) || llm.baseUrl,
      apiKey: clean(v.apiKey) || llm.apiKey,
      model: clean(v.model) || llm.model,
      temperature: Number.isFinite(Number(v.temperature)) ? Number(v.temperature) : 0.1,
      maxTokens: Number.isFinite(Number(v.maxTokens)) ? Number(v.maxTokens) : 3000,
      stream: v.stream !== false && llm.stream !== false,
    },
  };
}

const SOURCE_LABELS = {
  image: "图片（用户上传的参考图）",
  video: "视频抽帧（客户端从视频中按时间均匀抽取）",
  link: "链接（服务端解析的图片/视频）",
};

const COVERAGE_LABELS = {
  "direct-image": "图片直链（1 帧）",
  "direct-gif": "GIF 动图（抽帧）",
  "video-frames": "视频直链/视频文件（均匀多帧）",
  "page-image": "网页封面/主图（非完整视频）",
};

function catalogLines(library) {
  return library.map((s) => `${s.id} | ${s.name} | ${s.major}/${s.mid} | ${s.keywords} | ${clean(s.description, 120).replace(/\s+/g, " ")}`).join("\n");
}

function styleSystemPrompt(library) {
  return `你是严格的影视/漫画视觉风格鉴定师。你的唯一任务：从下面的标准风格库中选出与参考画面最匹配的“唯一一个”风格，并给出可复核的画面证据。

【判定原则】
1. 必须且只能选择候选库中的一个风格 id；不得发明 id、不得改写标准名、不得输出库外风格。
2. 先看媒材与制作方式（CG 写实 / 2D 手绘 / 3D 渲染 / 定格 / 拼贴等），再看线条、上色与材质、光影、色彩、构图、镜头语言；不要被题材、角色身份、服饰、文字、水印或整体色调单独带偏（例如“古风人物”不等于“国风水墨”，“暗色调”不等于“暗黑哥特”）。
3. 多帧参考时，以贯穿多帧的整体制作语言为准，忽略单帧景别、动作、明暗差异；如多帧画风不一致，选择占主导的一种并降低 confidence、在 warnings 说明。
4. 证据必须是你真在画面里看到的事实，不编造；要观察得足够细：至少写清轮廓/线条、上色或渲染方式、笔触与材质、光源方向与软硬、明暗对比、主辅色与饱和度、景深、构图重心、镜头语言、画面细节与整体气质。confidence 取 0–1；信息不足、封面/截图、混合风格时要低置信并说明。
5. 所有描述都要“详细再详细”，禁止用“好看、精致、高级、氛围感强”这类空泛词敷衍；每个判断后面都要跟上可见的画面依据，宁长勿短，不得用“同上、略”省略关键细节。
6. 只输出一个 JSON 对象，不要 Markdown 代码围栏，不要任何额外解释。
7. 必须遵守下方【国内审美强制规则】：参考图若是西方面孔或欧美场景，只提取其媒材、线条、上色、光影、材质、色彩、构图与镜头语言；description、modifiersZh、modifiersEn 中的人物与场景描述要改成国内审美版本，不得把金发碧眼、深眼窝高鼻梁、欧美街景、好莱坞式造型当成固定风格特征，negativePrompt 必须加入国内审美负面词。

【候选风格库】格式：id | 标准名 | 大类/中类 | 关键词 | 说明
${catalogLines(library)}

【JSON 输出格式】
{
  "styleId": "候选库中的唯一 id",
  "styleName": "对应标准名",
  "confidence": 0.0,
  "alternatives": [{"styleId": "候选库中的另一个 id", "styleName": "标准名", "confidence": 0.0, "reason": "为何也是候选"}],
  "evidence": ["具体画面证据 1", "具体画面证据 2", "具体画面证据 3（至少 6 条，每条 40–120 字，尽量写全可见细节）"],
  "description": "对参考画面画风的中文综合描述（220–450 字，覆盖媒材、轮廓、色彩、光影、材质、构图、镜头与气质）",
  "palette": ["#RRGGBB", "#RRGGBB"],
  "lighting": "可观察的光源方向、软硬、光比、色温、明暗层次与氛围（尽量 80–200 字）",
  "texture": "材质、笔触、颗粒、画布/胶片/渲染质感（尽量 80–200 字）",
  "linework": "线条粗细、边缘硬软、笔触形状与密度特征（无则写 无/不适用；如有尽量 80–200 字）",
  "composition": "构图类型、视觉重心、前后景关系、留白与视觉引导（尽量 80–200 字）",
  "camera": "镜头焦段感、景别、机位角度与透视特征（若为视频/多帧；尽量 60–180 字）",
  "animation": "运动、镜头节奏与帧间变化特征（仅视频多帧，否则写 不适用）",
  "modifiersZh": "只补充参考画面的独有特征，便于在标准风格上细化：色彩、光影、材质、线条、构图；不得改变或替换标准风格本质；250–500 字",
  "modifiersEn": "English reference-specific visual modifiers, refine only and never replace the core style; 80-160 words, concrete and specific",
  "negativePrompt": "应排除的风格漂移与干扰元素（中英混合，含风格混杂、水印、文字、劣化与不想要的质感，尽量 80–200 字）",
  "recommendedAspect": "建议画幅，如 16:9 / 9:16 / 1:1 / 3:4；无法判断则空字符串",
  "warnings": ["分析局限（如有）"]
}

${DOMESTIC_AESTHETIC_RULE}`;
}

function frameText(source) {
  const coverage = source.coverage ? COVERAGE_LABELS[source.coverage] || source.coverage : "";
  const kind = SOURCE_LABELS[source.sourceType] || source.sourceType;
  const lines = [`来源类型：${kind}`];
  if (source.sourceName) lines.push(`来源名称：${clean(source.sourceName, 160)}`);
  if (coverage) lines.push(`媒体形式：${coverage}`);
  if (source.warnings?.length) lines.push(`读取局限：${source.warnings.join("；")}`);
  lines.push(`参考帧数量：${source.frameCount || 0}。${source.sourceType === "video" ? "这些帧按视频时间顺序均匀抽取，请先比较整体制作语言，再看单帧。" : "按上传/读取顺序给出。"}`);
  if (source.note) lines.push(`作者补充说明：${clean(source.note, 500)}`);
  lines.push("请严格按系统要求判定唯一标准风格并输出 JSON。");
  return lines.join("\n");
}

export function buildStyleMessages(frames, source, library) {
  return [
    { role: "system", content: styleSystemPrompt(library) },
    {
      role: "user",
      content: [
        { type: "text", text: frameText({ ...source, frameCount: frames.length }) },
        ...frames.map((url) => ({ type: "image_url", image_url: { url } })),
      ],
    },
  ];
}

function findLibraryEntry(raw, library) {
  const id = clean(raw?.styleId, 120);
  const name = clean(raw?.styleName, 160);
  let lib = id ? library.find((s) => s.id === id) : null;
  if (!lib && name) lib = library.find((s) => norm(s.name) === norm(name));
  if (!lib && id) lib = library.find((s) => norm(s.name) === norm(id));
  return lib;
}

export function normalizeAnalysis(raw, library, source) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new StyleAnalysisError("模型返回的不是 JSON 对象。", "STYLE_INVALID");
  const lib = findLibraryEntry(raw, library);
  if (!lib) {
    throw new StyleAnalysisError(`模型选择的风格不在内置风格库（${library.length} 种）内（styleId="${clean(raw.styleId, 80) || "空"}"，styleName="${clean(raw.styleName, 80) || "空"}"）。`, "STYLE_INVALID");
  }
  const confidenceRaw = Number(raw.confidence);
  const confidence = Number.isFinite(confidenceRaw) ? Math.round(clamp(confidenceRaw, 0, 1) * 100) / 100 : 0.5;
  const alternatives = [];
  for (const a of Array.isArray(raw.alternatives) ? raw.alternatives : []) {
    const alt = a && typeof a === "object" ? findLibraryEntry(a, library) : null;
    if (!alt || alt.id === lib.id || alternatives.some((x) => x.id === alt.id)) continue;
    alternatives.push({
      styleId: alt.id, styleName: alt.name,
      confidence: Number.isFinite(Number(a.confidence)) ? Math.round(clamp(Number(a.confidence), 0, 1) * 100) / 100 : null,
      reason: clean(a.reason, 400),
    });
    if (alternatives.length >= 2) break;
  }
  const warnings = cleanList(raw.warnings, 6, 300);
  if (!Array.isArray(raw.evidence) || raw.evidence.length === 0) warnings.push("模型没有给出画面证据，建议人工复核或重新分析。");
  if (!Number.isFinite(confidenceRaw)) warnings.push("模型没有给出可用的置信度，已按 0.5 处理。");
  const palette = cleanList(raw.palette, 5, 9).filter((x) => /^#[0-9a-fA-F]{6}$/.test(x)).map((x) => x.toLowerCase());
  const analysis = {
    styleId: lib.id, styleName: lib.name, confidence,
    alternatives,
    evidence: cleanList(raw.evidence, 10, 400),
    description: clean(raw.description, 900),
    palette,
    lighting: clean(raw.lighting, 500),
    texture: clean(raw.texture, 500),
    linework: clean(raw.linework, 500),
    composition: clean(raw.composition, 500),
    camera: clean(raw.camera, 500),
    animation: clean(raw.animation, 500),
    modifiersZh: clean(raw.modifiersZh, 1200),
    modifiersEn: clean(raw.modifiersEn, 1800),
    negativePrompt: clean(raw.negativePrompt, 700),
    recommendedAspect: /^\d{1,2}:\d{1,2}$/.test(clean(raw.recommendedAspect)) ? clean(raw.recommendedAspect) : "",
    warnings,
  };
  const preset = buildPreset(analysis, lib, source);
  return { analysis, preset, library: lib };
}

function buildPreset(analysis, lib, source) {
  const traits = [];
  if (analysis.lighting) traits.push(`光影：${analysis.lighting}`);
  if (analysis.texture) traits.push(`材质/质感：${analysis.texture}`);
  if (analysis.linework && !/^(无|不适用)$/.test(analysis.linework)) traits.push(`线条：${analysis.linework}`);
  if (analysis.composition) traits.push(`构图：${analysis.composition}`);
  if (analysis.palette.length) traits.push(`色彩：${analysis.palette.join(" ")}`);
  const extras = [analysis.modifiersZh, traits.join("；")].filter(Boolean).join("\n");
  const prompt = extras
    ? `${lib.prompt}\n【参考画面补充特征（仅做细化，不得覆盖以上标准风格）】\n${extras}`
    : lib.prompt;
  const promptEn = analysis.modifiersEn
    ? `${lib.promptEn}\nReference-specific visual traits (refine only, never override the core style): ${analysis.modifiersEn}`
    : lib.promptEn;
  const id = `custom_${crypto.randomUUID().slice(0, 8)}`;
  const now = nowIso();
  return {
    id, kind: "analyzed", name: lib.name, libraryId: lib.id,
    major: lib.major, mid: lib.mid, keywords: lib.keywords,
    description: analysis.description || lib.description,
    prompt, promptEn, suffix: lib.suffix || "", negativePrompt: analysis.negativePrompt,
    tags: [lib.mid, lib.major].filter(Boolean), palette: analysis.palette,
    lighting: analysis.lighting, texture: analysis.texture, linework: analysis.linework,
    composition: analysis.composition, camera: analysis.camera, animation: analysis.animation,
    confidence: analysis.confidence, alternatives: analysis.alternatives, evidence: analysis.evidence,
    recommendedAspect: analysis.recommendedAspect,
    warnings: analysis.warnings,
    sourceInfo: {
      type: source.sourceType, coverage: source.coverage || "", name: source.sourceName || "",
      frameCount: source.frameCount || 0, note: source.note || "",
      parserWarnings: source.warnings || [], analyzedAt: now,
    },
    createdAt: now, updatedAt: now,
  };
}

function publicTask(task) {
  return {
    id: task.id, projectId: task.projectId || null, sourceType: task.sourceType,
    sourceName: task.sourceName || "", status: task.status,
    detail: task.detail || "", reasoning: task.reasoning || "",
    coverage: task.coverage || "", warnings: task.warnings || [],
    frameCount: task.frameCount || 0, styleId: task.styleId || null,
    libraryId: task.libraryId || task.style?.libraryId || null, style: task.style || null,
    error: task.error || "", startedAt: task.startedAt, finishedAt: task.finishedAt || "",
    activityId: task.activityId || null,
  };
}

export function getStyleTaskForSession(sessionId, taskId = "") {
  const tasks = [...runtime.styleTasks.values()].filter((t) => t.sessionId === sessionId);
  const task = taskId ? tasks.find((t) => t.id === taskId) : tasks.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt))).pop();
  return task ? publicTask(task) : null;
}

function pruneStyleTasks() {
  const tasks = [...runtime.styleTasks.values()].sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  for (const task of tasks) {
    if (task.status === "running") continue;
    if (Date.parse(task.finishedAt || task.startedAt) < cutoff) runtime.styleTasks.delete(task.id);
  }
  while (runtime.styleTasks.size > 30) {
    const oldest = [...runtime.styleTasks.values()].filter((t) => t.status !== "running").sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)))[0];
    if (!oldest) break;
    runtime.styleTasks.delete(oldest.id);
  }
}

/** 启动后台风格分析，立即返回 taskId；客户端通过 getState().styleTask 轮询流式过程。 */
export async function startStyleAnalysis(store, sessionId, options = {}) {
  const sourceTypeRaw = clean(options.sourceType, 20).toLowerCase();
  const sourceType = sourceTypeRaw === "images" ? "image" : sourceTypeRaw;
  if (!["image", "video", "link"].includes(sourceType)) throw new StyleAnalysisError("来源类型必须是 image / video / link。", "STYLE_BAD_SOURCE");
  let frames = [];
  let link = "";
  if (sourceType === "link") {
    link = clean(options.link, 2000);
    if (!link) throw new StyleAnalysisError("请填写参考链接。", "STYLE_BAD_LINK");
  } else {
    const rawFrames = Array.isArray(options.frames) ? options.frames : [];
    const maxFrames = sourceType === "video" ? 8 : 4;
    frames = rawFrames.slice(0, maxFrames);
    if (!frames.length) throw new StyleAnalysisError(sourceType === "video" ? "请先选择视频（客户端会抽取多帧）或上传视频截图。" : "请先选择参考图片。", "STYLE_NO_FRAMES");
    for (const frame of frames) {
      if (!isImageDataUrl(frame)) throw new StyleAnalysisError("参考帧格式无效（必须是 PNG/JPEG/WEBP 的 base64 dataURL，且单帧不超过约 6MB）。", "STYLE_BAD_FRAME");
    }
  }
  let projectId = options.projectId ? String(options.projectId) : (runtime.activeProjects.get(sessionId) || null);
  let project = null;
  if (projectId) {
    try { project = await store.loadProject(projectId); } catch { project = null; projectId = null; }
  }
  const taskId = `sty_${crypto.randomUUID().slice(0, 8)}`;
  const sourceName = clean(options.sourceName, 160) || (sourceType === "link" ? link : sourceType === "video" ? "上传的视频截帧" : "上传的参考图片");
  const task = {
    id: taskId, sessionId, projectId: projectId || null, sourceType, sourceName,
    link, rawFrames: frames, note: clean(options.note, 500),
    status: "running", detail: "", reasoning: "", coverage: "", warnings: [],
    frameCount: frames.length, styleId: null, style: null, error: "",
    startedAt: nowIso(), finishedAt: "", activityId: null,
    abort: new AbortController(), aborted: false,
  };
  pruneStyleTasks();
  runtime.styleTasks.set(taskId, task);
  if (task.projectId) {
    try {
      const act = await store.addActivity(task.projectId, {
        kind: "system", action: "style_analysis", title: `参考风格分析 · ${sourceName}`,
        status: "running", detail: "", summary: "视觉模型正在对照内置画风库分类…",
      });
      task.activityId = act.id;
    } catch { projectId = task.projectId = null; }
  }
  // 注意：addActivity 的 await 之后才同步登记完状态，但任务已放入 runtime.styleTasks，取消仍可找到。
  void runStyleAnalysis(store, task).catch((error) => {
    task.status = "error"; task.error = error?.message || String(error); task.finishedAt = nowIso();
    if (task.projectId && task.activityId) store.updateActivity(task.projectId, task.activityId, { status: "error", error: task.error }).catch(() => {});
  });
  return { taskId };
}

export async function cancelStyleAnalysis(sessionId, options = {}) {
  const tasks = [...runtime.styleTasks.values()].filter((t) => t.sessionId === sessionId && t.status === "running");
  const task = options.taskId ? tasks.find((t) => t.id === options.taskId) : tasks.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt))).pop();
  if (!task) return { cancelled: false };
  task.aborted = true;
  try { task.abort?.abort(); } catch { /* ignore */ }
  return { cancelled: true, taskId: task.id };
}

async function runStyleAnalysis(store, task) {
  const settings = await store.readSettings();
  const vision = resolveVisionSettings(settings);
  let activityFlushAt = 0;
  const sink = {
    push(content, reasoning) {
      if (content) task.detail = `${task.detail}${content}`.slice(-48000);
      if (reasoning) task.reasoning = `${task.reasoning}${reasoning}`.slice(-24000);
      const now = Date.now();
      if (task.projectId && task.activityId && now - activityFlushAt > 1200) {
        activityFlushAt = now;
        store.updateActivity(task.projectId, task.activityId, { detail: task.detail.slice(-14000) }).catch(() => {});
      }
    },
    marker(text) {
      task.detail = `${task.detail}${text}`.slice(-48000);
    },
    async flush() {
      if (task.projectId && task.activityId) {
        await store.updateActivity(task.projectId, task.activityId, { detail: task.detail.slice(-18000) }).catch(() => {});
      }
    },
  };
  try {
    let frames = task.rawFrames;
    let coverage = task.sourceType === "video" ? "video-frames" : "direct-image";
    let parserWarnings = [];
    let sourceName = task.sourceName;
    if (task.sourceType === "link") {
      const ffmpeg = await resolveFfmpeg(vision.vision?.ffmpegPath).catch((error) => {
        // 只有链接解析可能需要 ffmpeg；直接给清晰错误。
        throw new StyleAnalysisError(error?.message || "未找到 ffmpeg。", error?.code || "FFMPEG_NOT_FOUND");
      });
      const resolved = await extractLinkFrames(task.link, { ffmpeg });
      frames = resolved.frames;
      coverage = resolved.coverage;
      parserWarnings = resolved.warnings || [];
      sourceName = resolved.sourceName || sourceName;
    }
    task.rawFrames = [];
    task.frameCount = frames.length;
    task.coverage = coverage;
    task.warnings = parserWarnings;
    if (!frames.length) throw new StyleAnalysisError("没有可用于分析的参考帧。", "STYLE_NO_FRAMES");
    // 参考分析只认主流清单里的 12 种：候选列表与名字都用清单口径，
    // 避免模型把一个参考画面硬塞进旧版那些本机出不了对应效果的风格里。
    const library = (await loadLibrary())
      .map((s) => (mainstreamSpec(s.id) ? { ...s, name: mainstreamSpec(s.id).name, description: mainstreamSpec(s.id).description } : null))
      .filter(Boolean);
    const source = { sourceType: task.sourceType, sourceName, coverage, frameCount: frames.length, warnings: parserWarnings, note: task.note };
    const messages = buildStyleMessages(frames, source, library);
    const signal = task.abort.signal;
    const call = (msgs, streamSink) => callLlm(vision, msgs, {
      signal, sessionId: task.sessionId,
      onDelta: ({ content, reasoning }) => streamSink.push(content, reasoning),
    });
    let raw;
    let normalized;
    try {
      raw = await call(messages, sink);
      let parsed;
      try { parsed = extractJsonObject(raw.content); } catch (error) { throw new StyleAnalysisError(`模型输出不是合法 JSON：${error?.message || error}`, "STYLE_INVALID"); }
      normalized = normalizeAnalysis(parsed, library, source);
    } catch (firstError) {
      if (task.aborted || firstError?.code === "AI_CANCELLED" || task.abort.signal.aborted) throw firstError;
      // 仅对“输出格式/风格 id 不合规”做一次修复请求；网络错误不重试。
      if (!["STYLE_INVALID"].includes(firstError?.code)) throw firstError;
      sink.marker(`\n\n【输出校验未通过：${firstError.message}；请模型修正为库内风格 id】\n`);
      const ids = library.map((s) => s.id).join(", ");
      const repair = `你上一条输出无法使用：${firstError.message}\n上一条输出原文如下：\n${String(raw.content || "").slice(0, 12000)}\n\n请重新输出一个合法 JSON 对象。styleId 必须严格等于以下 id 之一（大小写一致）：${ids}\nstyleName 必须与库中标准名完全一致。不要输出任何额外文字或 Markdown 围栏。`;
      const raw2 = await call([...messages, { role: "user", content: repair }], sink);
      let parsed2;
      try { parsed2 = extractJsonObject(raw2.content); } catch (error) { throw new StyleAnalysisError(`视觉模型修正后仍不是合法 JSON：${error?.message || error}`, "STYLE_INVALID"); }
      try { normalized = normalizeAnalysis(parsed2, library, source); } catch (error) { throw new StyleAnalysisError(error?.message || String(error), error?.code || "STYLE_INVALID"); }
    }
    const preset = normalized.preset;
    task.style = preset;
    task.styleId = preset.id;
    task.styleName = preset.name;
    task.libraryId = preset.libraryId;
    await saveCustomStyle(preset);
    task.status = "done";
    task.finishedAt = nowIso();
    await sink.flush();
    if (task.projectId && task.activityId) {
      await store.updateActivity(task.projectId, task.activityId, {
        status: "done", detail: `${task.detail}\n\n【已保存为自定义风格】${preset.id} · ${preset.name} · 置信度 ${preset.confidence}\n应用后，所有镜头/画格/视频都会自动带风格锁定。`,
        summary: `分类：${preset.name}（置信度 ${preset.confidence}）· 已保存到我的风格`,
        styleId: preset.id, confidence: preset.confidence,
      }).catch(() => {});
    }
  } catch (error) {
    const cancelled = task.aborted || task.abort?.signal?.aborted || error?.code === "AI_CANCELLED";
    task.status = cancelled ? "cancelled" : "error";
    task.error = cancelled ? "风格分析已取消。" : (error?.message || String(error));
    task.finishedAt = nowIso();
    await sink.flush().catch(() => {});
    if (task.projectId && task.activityId) {
      await store.updateActivity(task.projectId, task.activityId, {
        status: cancelled ? "cancelled" : "error", error: task.error,
        detail: `${task.detail}\n\n【未完成】${task.error}`,
        summary: cancelled ? "已取消" : "分析失败",
      }).catch(() => {});
    }
  }
}

export { StyleMediaError };
