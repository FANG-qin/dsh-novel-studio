/**
 * 提示词编译层：AI 只写“画面规格（spec）短卡”，这里把它编译成完整、精确、自包含的提示词。
 *
 * 解决两个互相矛盾的诉求：
 *   - 提示词太繁琐：不再要求模型输出 300-500 字长散文 ×2（中英各一份）。
 *   - 短了怕不精准：精确性交给代码——固定字段顺序、固定一致性锚点、固定风格触发词、
 *     固定负面词、固定长度上限，模型只负责“这一刻画什么”，不负责“怎么排版”。
 *
 * 字段约定：每个 spec 字段写成 "中文｜English"；竖线前显示给人看，竖线后给 SDXL。
 */

import { resolveStyleRecipe, styleBaseEn, styleWorldEn } from "./style-recipes.js";

export const SPEC_KEYS = ["subject", "action", "expression", "camera", "light", "palette", "props", "mood"];

export const SPEC_LABELS = {
  subject: "主体与姿态",
  action: "动作",
  expression: "表情",
  camera: "机位与景别",
  light: "光线",
  palette: "色彩",
  props: "道具与陈设",
  mood: "氛围",
};

const MAX_CHARS_ZH = 80;
const MAX_WORDS_EN = 26;

/** "中文｜English" → { zh, en }；也接受 {zh,en} 对象或纯字符串。 */
export function splitPair(value) {
  if (!value) return { zh: "", en: "" };
  if (typeof value === "object" && !Array.isArray(value)) {
    return { zh: String(value.zh ?? value.cn ?? "").trim(), en: String(value.en ?? "").trim() };
  }
  const raw = String(value).trim();
  if (!raw) return { zh: "", en: "" };
  const m = raw.split(/\s*[｜|]\s*/);
  if (m.length >= 2) {
    const head = m[0].trim();
    const tail = m.slice(1).join(" | ").trim();
    const isZh = (s) => /[\u4e00-\u9fa5]/.test(s);
    // 两侧各自按语种认，不要求「中文必须在前面」。
    // 以前只认 head 是中文这一种写法，于是 spec.camera 写成 "medium shot…｜中景…"
    // （英文在前）时整串被判成中文、en 为空 —— 景别/机位/机位前置整段进不了提示词，
    // 模型只能按先验给一张大脸特写。这是 9 格与 50 格都变成特写的真根因。
    if (isZh(head) && !isZh(tail)) return { zh: head, en: tail };
    if (!isZh(head) && isZh(tail)) return { zh: tail, en: head };
    if (isZh(head) && isZh(tail)) return { zh: head, en: "" };
    return { zh: "", en: `${head} | ${tail}` };
  }
  // 没有分隔符时按语种判断：含汉字视为中文，否则视为英文。
  if (/[\u4e00-\u9fa5]/.test(raw)) return { zh: raw, en: "" };
  return { zh: "", en: raw };
}

function stripNonLatin(s) {
  return String(s ?? "").replace(/[^\u4e00-\u9fa5]/g, "");
}

function clipZh(text, max = MAX_CHARS_ZH) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = Math.max(cut.lastIndexOf("，"), cut.lastIndexOf("；"), cut.lastIndexOf("、"), cut.lastIndexOf(","));
  return `${(at > max * 0.5 ? cut.slice(0, at) : cut).trim()}…`;
}

function clipWords(text, max = MAX_WORDS_EN) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const words = s.split(" ");
  if (words.length <= max) return s;
  const cut = words.slice(0, max).join(" ");
  const at = Math.max(cut.lastIndexOf(","), cut.lastIndexOf(";"));
  return (at > cut.length * 0.5 ? cut.slice(0, at) : cut).replace(/[,;]$/, "").trim();
}

/** 归一化 spec：所有字段都变成 { zh, en }，未知字段忽略。 */
export function normalizeSpec(raw) {
  if (!raw || typeof raw !== "object") return null;
  const out = {};
  let has = false;
  for (const key of SPEC_KEYS) {
    const pair = splitPair(raw[key]);
    if (!pair.zh && !pair.en) continue;
    out[key] = pair;
    has = true;
  }
  if (!has) return null;
  return out;
}

function hasSpec(spec) {
  return !!spec && SPEC_KEYS.some((k) => spec[k]?.zh || spec[k]?.en);
}

/* ---------------- 一致性锚点 ---------------- */

/** 人物英文锚点：优先一次性生成的 lookEn，其次英文外貌，最后中文外貌（会退化但仍有约束）。 */
export function characterAnchorEn(ch) {
  if (!ch) return "";
  const rawName = String(ch.name || "").trim();
  // 角色名是中文（"沈砚"），带进英文提示词会被画成汉字。只有拉丁名才当前缀。
  const name = rawName && !/[\u4e00-\u9fa5]/.test(rawName) ? `${rawName}: ` : "";
  // 60 词而不是 45：45 词只够写「体型 + 上衣 + 下装 + 外套」，脸和发型会被整段截掉，
  // 出来的人脸是模型的默认美女，跟角色卡对不上（50 格测试第 1 格实测：白比基尼对了，脸变陌生）。
  // 单角色时总词数 266，仍在 Krea 2 的 338 词安全线内。
  let body = clipWords(ch.lookEn || ch.appearanceTextEn || "", 60);
  // 发色防护：黑发角色在 sd3d-anime 底模上极易被环境光染成绿/紫（御姐短篇首轮 6 格全部偏绿）。
  // 正向再钉一次“纯黑、无色调”，配合负向词的 green/teal/purple hair 才压得住。
  if (/(black|dark brown|raven)[^,;]*hair/i.test(body) && !/no (?:green|color)/i.test(body)) {
    body = `${body} (pure black hair, no green or purple tint:1.15)`;
  }
  if (body) return `${name}${body}`;
  const zh = clipZh(ch.appearanceText || "", 60);
  if (zh) return `${name}: ${zh} (keep exactly this face, hairstyle and outfit in every frame)`;
  return "";
}

export function characterAnchorZh(ch) {
  if (!ch) return "";
  const body = clipZh(ch.lookZh || ch.appearanceText || "", 110);
  return body ? `${ch.name || "角色"}：${body}` : "";
}

export function sceneAnchorEn(scene) {
  if (!scene) return "";
  return clipWords(scene.cueEn || scene.descriptionEn || scene.promptEn || "", 45);
}

export function sceneAnchorZh(scene) {
  if (!scene) return "";
  const body = clipZh(scene.cueZh || scene.description || scene.prompt || "", 90);
  if (!body) return "";
  const place = [scene.location, scene.timeOfDay, scene.weather].filter(Boolean).join("，");
  return `${scene.name || "场景"}${place ? `（${place}）` : ""}：${body}`;
}

/**
 * 题材判定：出现这些词就说明画面属于现代世界，画风预设里的「汉服/云海/仙侠」世界词必须整段丢掉。
 * 实测依据：国漫2D 的 baseEn 带 xianxia + hanfu + cloud sea，现代写字楼场景被画成红底金绣汉服（御姐短篇 C 组）。
 */
const MODERN_WORLD_CUE =
  /(办公|写字楼|办公室|公司|商务|会议|电梯|地铁|汽车|轿车|摩托|校服|学校|教室|宿舍|医院|病房|手术|实验|实验室|公寓|酒店|宾馆|餐厅|食堂|超市|商场|街头|街道|都市|城市|现代|当代|键盘|电脑|屏幕|手机|西装|衬衫|领带|牛仔|卫衣|工装|制服|教室|office|elevator|lift|subway|apartment|hotel|hospital|clinic|lab|laboratory|school|classroom|dorm|city|urban|modern|street|skyline|suit|shirt|tie|jeans|hoodie|university|campus|desk|laptop|keyboard|phone)/i;

/** 供生成层复用：这段文本是不是现代题材。 */
export function isModernWorld(text) {
  return MODERN_WORLD_CUE.test(String(text || ""));
}

/** 画风世界词是否该出现：显式关闭 / 现代题材 / 风格自带 world=modern 时都不出现。 */
function shouldUseWorld(style, ctx) {
  const world = String(style?.world || "").trim().toLowerCase();
  if (world === "off" || world === "modern") return false;
  if (world === "on" || world === "own") return true;
  const text = [
    ctx?.scene?.cueEn, ctx?.scene?.cueZh, ctx?.scene?.description, ctx?.scene?.name,
    ctx?.spec?.subject?.en, ctx?.spec?.subject?.zh, ctx?.spec?.action?.en,
    ctx?.characters?.map((c) => `${c?.lookEn || ""} ${c?.appearanceText || ""}`).join(" "),
  ].filter(Boolean).join(" ");
  return !MODERN_WORLD_CUE.test(text);
}

/* ---------------- 风格段 ---------------- */

/**
 * 画出真实的风格前缀。必须同时命中桥接端的触发词，否则 34 种画风都会落到默认管线。
 * 画法词（styleEn）永远出现；世界词（worldEn）只在题材与它同世代时出现。
 */
/**
 * 国漫脸锚（只给 2D 管线用）。
 * 依据用户给的国产条漫参考图（2026-12-22）：不是硬边平涂的欧美/日式赛璐璐，而是
 * 「细描线 + 柔和渐变阴影 + 水润大眼 + 腮红 + 发丝高光带 + 亮部轻微 bloom」的彩漫画风。
 * 底模默认先验是圆脸萌系，这几句把它拉回参考图那种成熟柔美的成年脸。
 */
export const MANHUA_FACE_EN =
  "adult Chinese face, delicate clean features, large clear eyes with sharp eyeliner and glossy highlights, small refined nose line, small lips with soft red tint, soft blush on cheeks, hair with bright highlight bands and fine flyaway strands, elegant adult proportions";

export function styleBlockEn(style, ctx = {}) {
  const recipe = resolveStyleRecipe(style);
  // 基本提示词：按风格本身手写，不再直接信任库里的长文案或 AI 的自由发挥。
  const base = clipWords(styleBaseEn(style) || "", 62);
  const world = shouldUseWorld(style, ctx) ? clipWords(styleWorldEn(style), 30) : "";
  const suffix = clipWords(style?.suffix || "", 20);
  const face = recipe.family === "2d" ? MANHUA_FACE_EN : "";
  return {
    recipe,
    trigger: recipe.trigger,
    text: [recipe.trigger, base, face, world, suffix].filter(Boolean).join(", "),
  };
}

/* ---------------- 姿态段 ---------------- */

/**
 * 姿态词库：SDXL 对“蹲/跪/背对”这类身体姿态几乎不看形容词，只看明确的关节描述。
 * 实测 17 号写“蹲在门口”，出图是站着 —— 靠的是“站”这个默认先验。
 * 这里把中文动作里的姿态词识别出来，换成带权重的关节短语，并压掉默认站姿。
 */
const POSE_LIBRARY = [
  [/(蹲|蹲下|crouch|squat)/i, "(crouching low, knees fully bent, hips close to the ground, compact body silhouette:1.45)"],
  [/(跪|单膝|kneel)/i, "(kneeling, one knee down on the ground:1.4)"],
  [/(盘坐|坐|坐在|sit|seated)/i, "(seated, hips on the ground, knees bent outward:1.35)"],
  [/(躺|卧|躺下|lie |lying)/i, "(lying down, body horizontal:1.4)"],
  [/(背对|背影|背向|behind|back view)/i, "(seen from behind, back to camera, face not visible:1.4)"],
  [/(跑|奔跑|run)/i, "(running mid-stride, one leg lifted, body leaning forward:1.35)"],
  [/(回身|回头|转身|look back|turning back)/i, "(turning back over the shoulder, torso twisted:1.3)"],
  [/(举|抬手|举起|raise|raising)/i, "(arm raised at shoulder height:1.2)"],
  [/(低头|垂下头|head down)/i, "(head lowered, chin toward chest:1.2)"],
];

export function posePhrase(spec) {
  const text = [spec?.subject?.zh, spec?.subject?.en, spec?.action?.zh, spec?.action?.en]
    .filter(Boolean).join(" ");
  for (const [re, phrase] of POSE_LIBRARY) if (re.test(text)) return phrase;
  return "";
}


/* ---------------- 编译 ---------------- */

/** 只保留前 n 个条目：道具词最容易抢框景（实测反复收在“门框+灯笼+正面”），所以压到 2 项并放到末位。 */
function firstItems(text, n = 2) {
  const s = String(text ?? "").trim();
  if (!s) return "";
  const items = s.split(/\s*[,;、]\s*/).filter(Boolean);
  return items.slice(0, n).join(", ");
}

/**
 * 英文画面段（供 SDXL 直用）。
 * 顺序：机位/景别 → 人物锚点 → 主体/动作/表情 → 场景 → 光线 → 色彩 → 道具（最多 2 项） → 氛围 → 一致性与质量。
 * 机位放最前是实测结论：SDXL 会优先满足句子里的名词，道具一旦出现在前面，
 * 画面就被“门框、灯笼”这类物件决定构图，怎么调形容词都换不了机位。
 */
export function visualEn({ characters = [], scene = null, spec = null, node = null, shotSize = "", camera = "", kind = "image" } = {}) {
  const parts = [];
  // shotSize / camera 这两个字段在项目里是中文（"中景""固定机位"），直接拼进英文段会把汉字
  // 塞给出图模型 —— SDXL 时代只是噪音，Krea 2 会把中文当画面内容画成招牌。含汉字的一律不取。
  const camExtra = [shotSize, camera]
    .filter(Boolean)
    .filter((s) => !/[\u4e00-\u9fa5]/.test(String(s)))
    .join(", ");
  const cam = [spec?.camera?.en, camExtra].filter(Boolean).join(", ");
  // 不要加 "camera:" 这种标签——SDXL 会把 camera 这个词画成一台实物相机（连续漫画第 3 格实测：
  // 提示词写着 "camera: extreme close up"，画面右上角真的多了一台相机）。直接给景别短语。
  if (cam) parts.push(clipWords(cam, 26));

  // 物件特写（镜头写特写/微距，但主体不是脸）：人物锚点必须降级成“手/袖口/围裙带”。
  // 否则“19 岁少女 + 鹅蛋脸 + 低马尾”这串锚点会继续呼唤一张脸，把特写拉回半身像（连续漫画第 3 格实测：
  // 画面左上角真的露出一块脸）。
  const detailShot = /(特写|大特写|微距|局部|close ?up|closeup|macro|insert shot|detail shot)/i.test(cam)
    && !/(脸|面部|五官|眼睛|眼神|表情|肖像|face|eye|eyes|expression|portrait)/i.test(`${spec?.subject?.zh ?? ""} ${spec?.subject?.en ?? ""} ${spec?.action?.en ?? ""}`);
  if (detailShot && characters.length) {
    const c0 = characters[0];
    // 不要在这里写死「少女 / 红绳 / 围裙」——那是上一个项目（纸人巷）的残留，
    // 会让所有项目的局部特写都长出一条红绳手链。只从当前角色的外貌卡里摘服装词。
    const cloth = String(c0?.lookEn ?? "").match(/[a-z][^,;]*(apron|sweater|jacket|shirt|sleeve|cardigan|coat|knit|scarf)[^,;]*/i)?.[0];
    parts.push(clipWords(`hands and forearms close up, no face visible${cloth ? `, ${cloth}` : ""}`, 18));
  } else {
    const anchors = characters.map(characterAnchorEn).filter(Boolean).slice(0, 3);
    if (anchors.length) parts.push(anchors.join("; "));
  }

  // 姿态紧跟人物锚点：身体姿态是“这个人此刻在做什么”，比道具和环境更该被优先满足。
  const pose = posePhrase(spec);
  if (pose) parts.push(pose);

  if (hasSpec(spec)) {
    for (const key of ["subject", "action", "expression"]) {
      const v = spec[key]?.en;
      if (v) parts.push(clipWords(v, 22));
    }
  } else {
    const fallback = clipWords(node?.visualPromptEn || node?.videoPromptEn || "", 60);
    // node.action 是作者写的中文动作描述，只能进中文段；含汉字时不要塞进英文提示词。
    if (fallback) parts.push(fallback);
    else if (node?.action && !/[\u4e00-\u9fa5]/.test(String(node.action))) parts.push(clipWords(node.action, 40));
  }

  const sceneEn = sceneAnchorEn(scene);
  if (sceneEn) parts.push(`setting: ${sceneEn}`);

  // 布光/调色防护：调色词（尤其“墨绿、血红”这类对比色）会被 SDXL 直接画成彩色轮廓光与分色打光，
  // 实测结果是头发变绿、裤腿渐红、人物边缘一圈洋红光。这里固定补一句“单一实用光源、不要彩色轮廓光”。
  if (spec?.light?.en) parts.push(`lighting: ${clipWords(spec.light.en, 22)}, one practical light source, no colored rim light, no split lighting`);
  if (spec?.palette?.en) parts.push(`color palette: ${clipWords(spec.palette.en, 16)}, muted grade, no neon accent`);
  if (spec?.props?.en) parts.push(`props: ${clipWords(firstItems(spec.props.en, 2), 18)}`);
  if (spec?.mood?.en) parts.push(`mood: ${clipWords(spec.mood.en, 12)}`);

  parts.push(
    kind === "video"
      ? "continuous natural motion, stable framing, no flicker, no morphing face"
      : characters.length
        // 有人时才说 consistent character identity；无人时会变成「给我一个角色」的指令，
        // 空镜格被硬塞进一个校服少年就是这么来的（第 4 格实测）。
        ? "single coherent frame, consistent character identity, cinematic composition, sharp focus, detailed"
        : "single coherent frame, architectural interior, still life detail, environment plate, cinematic composition, sharp focus, detailed",
  );
  parts.push("no text, no watermark, no speech bubbles, no lettering");
  return parts.filter(Boolean).join(", ");
}

/** 中文画面段（界面展示、作者可读、视频提示词）。 */
export function visualZh({ characters = [], scene = null, spec = null, node = null, shotSize = "", camera = "", kind = "image" } = {}) {
  const parts = [];
  const cam = [spec?.camera?.zh, [shotSize, camera].filter(Boolean).join("，")].filter(Boolean).join("，");
  if (cam) parts.push(`镜头：${cam}`);

  const anchors = characters.map(characterAnchorZh).filter(Boolean);
  if (anchors.length) parts.push(`人物：${anchors.join("；")}`);
  const poseZh = { "(crouching": "蹲", "(kneeling": "跪", "(seated": "坐", "(lying": "躺", "(seen from behind": "背对镜头", "(running": "奔跑", "(turning back": "回身", "(arm raised": "抬手", "(head lowered": "低头" };
  const pose = posePhrase(spec);
  if (pose) {
    const label = Object.entries(poseZh).find(([k]) => pose.includes(k))?.[1];
    if (label) parts.push(`姿态：${label}（不是站立）`);
  }

  if (hasSpec(spec)) {
    const rows = [];
    for (const key of SPEC_KEYS) {
      if (key === "camera") continue;
      const v = spec[key]?.zh;
      if (!v) continue;
      if (key === "props") {
        const kept = firstItems(v.replace(/\s*[｜|].*$/, ""), 2);
        if (kept) rows.push(`${SPEC_LABELS[key]}：${clipZh(kept, 44)}`);
        continue;
      }
      rows.push(`${SPEC_LABELS[key]}：${clipZh(v, 44)}`);
    }
    if (rows.length) parts.push(rows.join("；"));
  } else {
    const fallback = clipZh(node?.visualPrompt || node?.videoPrompt || node?.action || "", 140);
    if (fallback) parts.push(fallback);
  }

  const sc = sceneAnchorZh(scene);
  if (sc) parts.push(`场景：${sc}`);

  parts.push(kind === "video" ? "动态：连续动作、表情渐变、镜头平稳，不闪跳不变脸" : "要求：单帧完整构图，同一角色同一张脸与同一套服装，画面清晰");
  parts.push("禁止：文字、水印、对白气泡、字幕");
  return parts.join("；");
}

/**
 * 统一编译入口。
 * @returns {{ en: string, zh: string, recipe: object, usedSpec: boolean }}
 */
export function compileVisual(options = {}) {
  const { style = {}, characters = [], scene = null, spec = null, node = null } = options;
  const normalized = normalizeSpec(spec) || (node?.spec ? normalizeSpec(node.spec) : null);
  const block = styleBlockEn(style, { characters, scene, spec: normalized, node });
  const en = [block.text, visualEn({ ...options, spec: normalized, node })].filter(Boolean).join(", ");
  const zh = visualZh({ ...options, spec: normalized, node });
  return { en, zh, recipe: block.recipe, usedSpec: hasSpec(normalized) };
}

/** 编译后写回节点的展示字段（visualPrompt / visualPromptEn）。 */
export function writeBackCompiled(node, { zh, en }) {
  if (!node) return;
  if (zh) node.visualPrompt = zh;
  if (en) node.visualPromptEn = en;
}
