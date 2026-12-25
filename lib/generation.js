/**
 * 本地图片/视频生成：ComfyUI（HTTP + WebSocket 进度）、SD WebUI、OpenAI 兼容图片接口。
 * 任务后台运行，进度与结果写入项目 jobs / artifacts / activity，面板轮询即可实时观察。
 */
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { DEFAULT_SETTINGS, newId, nowIso, mimeFor } from "./store.js";
import { runtime } from "./runtime.js";
import { styleLockText, styleNegativeText } from "./styles.js";
import { compileVisual, styleBlockEn, characterAnchorEn, sceneAnchorEn, isModernWorld, visualEn, normalizeSpec, MANHUA_FACE_EN } from "./prompt-compiler.js";
import { composeKrea2Dsl, krea2Size, krea2ImageWorkflow, krea2VideoWorkflow, krea2MotionPrompt, isKrea2Engine } from "./krea2.js";
import { CRASH_GUARD_NEGATIVE, LAYOUT_NEGATIVE, styleExtraNegative, styleLoraWeight } from "./style-recipes.js";

/** 项目级一致性种子：同一项目默认使用同一随机种子，脸型和构图不会每次重掷。 */
function projectSeed(project) {
  const content = project?.content ?? {};
  const explicit = Number(content?.consistency?.seed);
  if (Number.isFinite(explicit) && explicit > 0) return Math.floor(explicit);
  const base = String(project?.id || content?.title || "novel-studio");
  let h = 2166136261;
  for (let i = 0; i < base.length; i++) { h ^= base.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (Math.abs(h) % 2000000000) + 1;
}

/** 单人肖像参考：比整张三视图更适合 IP-Adapter-Face 锁脸。 */
function ruleForPortrait() {
  // 这张图唯一的用途是当 IP-Adapter-Face 的参考，所以背景必须干净：
  // 实测带云、带道具、带全身的参考图，会被 IP-Adapter 一起搬进画格里（连插画边框都搬）。
  return "close-up head and shoulders portrait of one single character, front view, neutral expression, looking straight at viewer, flat plain solid mid-grey background, no scenery, no props, no platform, no full body, soft even studio light, sharp facial detail, single continuous frame";
}

export class GenError extends Error {
  constructor(message, code = "GEN_ERROR") {
    super(message);
    this.code = code;
  }
}

export function findComicPanel(project, panelId) {
  for (const page of project.content.comic?.pages ?? []) {
    const panel = (page.panels ?? []).find((p) => p.id === panelId);
    if (panel) return { page, panel };
  }
  return null;
}

/** 选“本画面的主角色”：优先主角，其次列表中第一位。参考图只喂一个人，选错等于喂错脸。 */
export function pickPrimaryCharacter(content, charIds) {
  const list = (charIds ?? []).map((id) => content.characters?.find((c) => c.id === id)).filter(Boolean);
  if (!list.length) return null;
  return list.find((c) => /主角|主人公|lead|protagonist/i.test(c.role || "")) || list[0];
}

function charDesc(c) {
  if (!c) return "";
  return c.appearanceText ? `${c.name}：${c.appearanceText}` : `${c.name}：外貌与服装以角色三视图为准`;
}

function sceneDesc(s) {
  if (!s) return "";
  return [s.name, s.location, s.timeOfDay, s.weather, s.mood, s.description || s.prompt].filter(Boolean).join("，");
}

/** 人物一致性锁：固定外貌与服装，所有生成目标都必须原样携带。 */
export function characterLockText(characters) {
  const list = (characters ?? []).filter(Boolean);
  if (!list.length) return "";
  const lines = list.map((c) => `- ${c.name}：${c.appearanceText || "外貌、发型、身材、服装与配饰必须与角色三视图完全一致"}`);
  return `【人物一致性锁定｜同一角色在所有镜头/画格中必须是同一张脸、同一发型、同一身材、同一套服装与配饰，禁止换脸、换装、换体型】\n${lines.join("\n")}`;
}

/** 场景一致性锁：固定空间结构、陈设、光线与色调，所有生成目标都必须原样携带。 */
export function sceneLockText(scene) {
  if (!scene) return "";
  const desc = scene.description || scene.prompt || [scene.location, scene.timeOfDay, scene.weather, scene.mood].filter(Boolean).join("，");
  if (!desc) return "";
  return `【场景一致性锁定｜同一场景在所有镜头/画格中必须保持同一空间结构、朝向、材质、陈设、道具位置、光源方向与色调，禁止重新设计场景】\n- ${scene.name || "场景"}：${[scene.location ? `地点：${scene.location}` : "", scene.timeOfDay ? `时间光线：${scene.timeOfDay}` : "", desc].filter(Boolean).join("；")}`;
}

export function consistencyNegativeText() {
  return "角色外貌变化, 换脸, 发型变化, 体型变化, 服装变化, 配饰变化, 人物不一致, 场景变化, 陈设变化, 背景不一致, inconsistent character, changing face, costume change, hairstyle change, body change, inconsistent background, changing scene, altered room layout";
}

function mergeNegative(...values) {
  const seen = new Set();
  const tokens = [];
  for (const value of values) {
    for (const part of String(value ?? "").split(/[,，\n]+/)) {
      const token = part.trim();
      if (!token) continue;
      const key = token.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tokens.push(token);
    }
  }
  // 注意：这里不能对合并结果做总量截断，否则会把作者自己写的负向词挤掉。
  return tokens.join(", ");
}

/**
 * 自动负向词块瘦身：先取前 n 条，再把“必须保留”的关键词（哪怕排在后面）补回来。
 * 这样既能控制负向词总量，又不会把“画风漂移/中西化五官/人物不一致”这类关键约束截掉。
 */
function takeTokens(text, n, mustKeep = []) {
  const parts = String(text ?? "").split(/[,，\n]+/).map((s) => s.trim()).filter(Boolean);
  const head = parts.slice(0, n);
  const headKeys = new Set(head.map((s) => s.toLowerCase()));
  for (const key of mustKeep) {
    const hit = parts.find((s) => s.toLowerCase() === key.toLowerCase());
    if (hit && !headKeys.has(key.toLowerCase())) { head.push(hit); headKeys.add(key.toLowerCase()); }
  }
  return head.join(", ");
}

/**
 * 扩散模型的负向词只喂英文。
 * SDXL / RealVis 的文本编码器是英文 CLIP，中文词会被编码成与语义无关的向量，等于往采样里灌噪声：
 * 24B 对照里同一提示词、同一种子，负向词里塞了 10 个中文词，画面立刻长出伪汉字牌与电路状纹理；
 * 24A 换成纯英文负向词，画面立刻干净。所以这里把中文负向词剔掉（中文版仍留在提示词面板里给人看）。
 */
function stripNonEnglish(text) {
  return String(text ?? "")
    .split(/[,，\n]+/)
    .map((s) => s.trim())
    .filter((s) => s && !/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/.test(s))
    .join(", ");
}

/** 根据目标返回必须保留的画风/人物/场景锁，供“作者覆盖提示词”时前置。 */
export function lockBlocksForTarget(project, { targetType, targetId }) {
  const c = project.content;
  let chars = [];
  let scene = null;
  if (targetType === "shotImage" || targetType === "shotVideo") {
    const shot = c.shots.find((s) => s.id === targetId);
    if (!shot) throw new GenError("镜头不存在", "TARGET_NOT_FOUND");
    chars = (shot.characters ?? []).map((id) => c.characters.find((x) => x.id === id)).filter(Boolean);
    scene = c.scenes.find((s) => s.id === shot.sceneId) ?? null;
  } else if (targetType === "comicPanel") {
    const found = findComicPanel(project, targetId);
    if (!found) throw new GenError("漫画画格不存在", "TARGET_NOT_FOUND");
    chars = (found.panel.characters ?? []).map((id) => c.characters.find((x) => x.id === id)).filter(Boolean);
    scene = c.scenes.find((s) => s.id === found.panel.sceneId) ?? null;
  } else if (targetType === "characterSheet") {
    const ch = c.characters.find((x) => x.id === targetId);
    if (!ch) throw new GenError("角色不存在", "TARGET_NOT_FOUND");
    chars = [ch];
  } else if (targetType === "sceneRef") {
    scene = c.scenes.find((x) => x.id === targetId) ?? null;
    if (!scene) throw new GenError("场景不存在", "TARGET_NOT_FOUND");
  }
  return [styleLockText(c), characterLockText(chars), sceneLockText(scene)].filter(Boolean).join("\n");
}

export function composeShotPrompt(project, shot, kind = "image") {
  const style = project.content.style ?? {};
  const chars = (shot.characters ?? []).map((id) => project.content.characters.find((c) => c.id === id)).filter(Boolean);
  const scene = project.content.scenes.find((s) => s.id === shot.sceneId);
  const parts = [];
  parts.push(styleLockText(project.content));
  parts.push(characterLockText(chars));
  parts.push(sceneLockText(scene));
  parts.push(`【镜头调度】景别：${shot.shotSize || "中景"}；机位与运动：${shot.camera || "平视固定机位"}；构图保持稳定`);
  parts.push(`【本镜动作与表情】${shot.action || "按剧情保持自然连续动作"}`);
  if (shot.dialogue?.length) {
    const lines = shot.dialogue.filter((d) => d.text).map((d) => {
      const name = project.content.characters.find((c) => c.id === d.speaker)?.name || d.speaker || "旁白";
      return `${name}（语气：${d.tone || "自然"}；音量：${d.volume || "正常"}；语速/停顿：${d.pace || "正常"}；潜台词：${d.subtext || "—"}；表情动作：${d.action || "配合剧情"}）：“${d.text}”`;
    });
    if (lines.length) parts.push(`【本镜台词与语气（表演参考）】${lines.join("；")}`);
  }
  if (shot.visualPrompt) parts.push(`【本镜补充画面描述（不得改写上面的画风、人物与场景锁定）】\n${shot.visualPrompt}`);
  if (kind === "video" && shot.videoPrompt) parts.push(`【本镜连续运动描述（不得改动画风、人物与场景锁定）】\n${shot.videoPrompt}`);
  if (kind === "video") {
    parts.push("【动态与一致性要求】同一角色全程同一张脸、同一发型、同一服装与配饰；同一场景陈设与光线不跳变；动作连贯自然，镜头运动平稳，不出现文字与水印");
  } else {
    parts.push("【一致性要求】同一角色同一张脸、同一发型、同一服装与配饰；同一场景结构与陈设不变；画面清晰，不出现文字与水印");
  }
  return parts.filter(Boolean).join("\n");
}

/**
 * 英文提示词版本：只送 CLIP 文本编码器。
 * composeShotPrompt 是中英混合块（含【】标签），给 CLIP 喂中文标签会浪费 token 预算
 * 且中文 token 被切碎后产生无关噪声。本条只组装英文部分：风格前缀 + 人物/场景锚点 + 镜头动作。
 */
export function composeShotPromptEn(project, shot, kind = "image") {
  const style = project.content.style ?? {};
  const chars = (shot.characters ?? []).map((id) => project.content.characters.find((c) => c.id === id)).filter(Boolean);
  const scene = project.content.scenes.find((s) => s.id === shot.sceneId);
  const parts = [];
  // 风格英文前缀（画风触发词 + 基础提示词 + 脸锚 + 世界词）
  const block = styleBlockEn(style, { characters: chars, scene });
  parts.push(block.text);
  // 人物英文锚点（专属 lookEn，保脸保服装）
  for (const ch of chars) {
    const anchor = characterAnchorEn(ch);
    if (anchor) parts.push(anchor);
  }
  // 场景英文锚点（专属 cueEn，保空间与陈设）
  if (scene) {
    const sc = sceneAnchorEn(scene);
    if (sc) parts.push(sc);
  }
  // 镜头英语描述（景别 + 机位 + 动作，取 spec 或 shot 字段）
  const camText = [shot.shotSize, shot.camera].filter(Boolean).join(", ");
  if (camText) parts.push(camText);
  if (shot.action) parts.push(shot.action);
  if (shot.visualPromptEn) parts.push(shot.visualPromptEn);
  else if (shot.visualPrompt) parts.push(shot.visualPrompt); // 中文版当降级，至少 token 不会为 0
  if (kind === "video" && shot.videoPrompt) parts.push(shot.videoPrompt);
  // 质量锚：要求正确语言与完整单帧
  parts.push("no text, no watermark, no speech bubbles, no subtitles, consistent character, same face, same hairstyle, same outfit, high quality, sharp details");
  return parts.filter(Boolean).join(", ");
}

function targetRuleText(targetType, kind) {
  if (targetType === "characterSheet") return "【输出规范】角色设定三视图：同一角色的正面、侧面、背面全身像并排展示，三个视角身高、头身比、发型、服装与配饰完全一致，正常人体比例，居中，完整全身，纯色背景，影棚柔和均匀光照，细节清晰。";
  if (targetType === "sceneRef") return "【输出规范】场景参考图：环境空镜，无人物，完整呈现空间结构、陈设、材质、光线与色调，广角或完整构图，细节清晰。";
  if (targetType === "comicPanel") return "【输出规范】漫画分镜画格：构图清晰，人物、服装与场景一致，不要任何文字、对白气泡、对话框、旁白框、水印、签名。";
  if (targetType === "shotVideo") return "【输出规范】连续视频镜头：保持首帧人物、服装、场景与画风一致，动作连贯自然，镜头运动平稳，不出现文字、字幕与水印。";
  return "【输出规范】单幅电影感画面：构图完整，人物与场景一致，细节清晰，不出现文字与水印。";
}

/**
 * 判断这一格是不是“物件特写”：镜头写着特写/微距/局部，且主体不是脸/眼/表情。
 * 这类画格不该喂 IP-Adapter-Face——人脸参考会把构图强行拉回到一张脸上（连续漫画第 3 格实测）。
 */
const DETAIL_CAMERA_RE = /(特写|大特写|微距|局部放大|close ?up|closeup|macro|detail shot|insert shot)/i;
const FACE_SUBJECT_RE = /(脸|面部|五官|眼睛|眼神|瞳孔|表情|肖像|face|faces|eye|eyes|expression|portrait)/i;

function isDetailShot(node) {
  const spec = node?.spec ?? {};
  const camText = [spec.camera?.zh, spec.camera?.en, node?.camera, node?.shotSize].filter(Boolean).join(" ");
  if (!DETAIL_CAMERA_RE.test(camText)) return false;
  const subjectText = [spec.subject?.zh, spec.subject?.en, node?.action, node?.visualPrompt].filter(Boolean).join(" ");
  return !FACE_SUBJECT_RE.test(subjectText);
}

export function composeTarget(project, settings, { kind, targetType, targetId, prompt: overridePrompt = "", negativePrompt: overrideNegative = "" }) {
  const c = project.content;
  const image = { ...DEFAULT_SETTINGS.image, ...(settings?.image ?? {}) };
  const video = { ...DEFAULT_SETTINGS.video, ...(settings?.video ?? {}) };
  const style = c.style ?? {};
  let title = "";
  // 本目标里有几名角色：0=空镜，1=单人，2+=多人。负向词“防复制”只对单人目标生效。
  let castCount = 0;
  let prompt = "";
  let negativePrompt = "";
  let width = Number(style.width) || image.width;
  let height = Number(style.height) || image.height;
  let frames = video.frames;
  let fps = video.fps;
  let refAsset = null;
  let sceneAsset = null;
  let initAsset = null;
  let poseAsset = null;
  let faceAsset = null;
  let charSheetAsset = null;
  // 视频缺首帧：不在这里抛，交给执行阶段，任务记录里才有可读的失败原因。
  let missingShotImage = false;

  if (targetType === "shotImage" || targetType === "shotVideo") {
    const shot = c.shots.find((s) => s.id === targetId);
    if (!shot) throw new GenError("镜头不存在", "TARGET_NOT_FOUND");
    title = `${targetType === "shotVideo" ? "镜头视频" : "镜头图片"}：${shot.title}`;
    if (targetType === "shotVideo") {
      // 始终带上风格、场景、人物固定设定、台词与动态要求；
      // AI/作者写的 videoPrompt 作为镜头描述嵌入其中，而不是覆盖这些一致性约束。
      prompt = composeShotPrompt(project, shot, "video");
      negativePrompt = [shot.negativePrompt, video.negativePrompt, "subtitle, captions, text, watermark"].filter(Boolean).join(", ");
      width = video.width; height = video.height;
      const shotImage = project.artifacts?.[`shot:${shot.id}:image`]?.asset;
      // i2v 的首帧只能是这个镜头自己的图。以前这里是 shotImage || 角色脸 || 场景图，
      // 一旦镜头图没出（或刚被删），视频就会从一张角色肖像开始，人物和场景全对不上，
      // 而且 end_image 回锚也锚到那张错图上——头尾两个帧一起错，看不出源头。
      // 这里不直接抛：入队阶段先把「缺首帧」记下来，让真正的失败落在执行阶段（任务记录里能看到原因）。
      if (shotImage) refAsset = shotImage;
      else missingShotImage = true;
    } else {
      prompt = composeShotPrompt(project, shot, "image");
      negativePrompt = [shot.negativePrompt, image.negativePrompt].filter(Boolean).join(", ");
      const primary = pickPrimaryCharacter(c, shot.characters);
      faceAsset = (primary && project.artifacts?.[`char:${primary.id}:face`]?.asset) || null;
      charSheetAsset = (primary && project.artifacts?.[`char:${primary.id}:threeview`]?.asset) || null;
      refAsset = faceAsset || charSheetAsset || null;
      // 场景参考图三种用法（按“有没有人物”分，实测结论：空镜不能给有人物的画格当底稿）：
      // 1) 空镜/建场镜头（无人物参考）：场景图当 img2img 底稿，锁空间与陈设；
      // 2) 有人物的画格：只走 IP-Adapter 锁人，空间靠场景 cue 文字 + 同一种子，不喂场景图
      //    （试过 0.45 与 0.72 两档底稿，人物都会被空镜挤成柱子边的一条，构图由底稿决定）；
      // 3) 设置里打开 dualRef（显存充裕）：人物 IP + 场景 Depth 同时加载，8GB 实测会打满显存。
      const sceneRefAsset = project.artifacts?.[`scene:${shot.sceneId}:ref`]?.asset || null;
      if (sceneRefAsset && image.dualRef && refAsset) sceneAsset = sceneRefAsset;
      else if (sceneRefAsset && !refAsset) initAsset = sceneRefAsset;
      width = Number(style.width) || image.width; height = Number(style.height) || image.height;
    }
  } else if (targetType === "characterSheet") {
    const ch = c.characters.find((x) => x.id === targetId);
    if (!ch) throw new GenError("角色不存在", "TARGET_NOT_FOUND");
    title = `角色三视图：${ch.name}`;
    prompt = [
      styleLockText(c),
      characterLockText([ch]),
      targetRuleText(targetType, kind),
      ch.threeViewPrompt ? `【补充三视图描述（不得改写上面的固定外貌、身材、服装与配饰）】\n${ch.threeViewPrompt}` : "",
      "三视图三个角度必须呈现同一张脸、同一发型、同一身高体型、同一套服装与配饰，无文字无水印",
    ].filter(Boolean).join("\n");
    negativePrompt = [image.negativePrompt, "different face between views, different outfit between views, extra limbs, extra fingers, watermark, text"].filter(Boolean).join(", ");
    width = 1024; height = 1024;
  } else if (targetType === "sceneRef") {
    const sc = c.scenes.find((x) => x.id === targetId);
    if (!sc) throw new GenError("场景不存在", "TARGET_NOT_FOUND");
    title = `场景参考图：${sc.name}`;
    prompt = [
      styleLockText(c),
      sceneLockText(sc),
      targetRuleText(targetType, kind),
      sc.prompt && sc.prompt !== (sc.description || "") ? `【补充场景画面描述（不得改写上面的空间结构与陈设）】\n${sc.prompt}` : "",
      "场景中没有任何人物，物件的摆放位置、材质、光源方向与色调在后续镜头中保持不变，无文字无水印",
    ].filter(Boolean).join("\n");
    negativePrompt = [image.negativePrompt, "people, person, character, text, watermark"].filter(Boolean).join(", ");
    refAsset = project.artifacts?.[`scene:${sc.id}:ref`]?.asset || null;
    sceneAsset = refAsset;
  } else if (targetType === "comicPanel") {
    const found = findComicPanel(project, targetId);
    if (!found) throw new GenError("漫画画格不存在", "TARGET_NOT_FOUND");
    const { page, panel } = found;
    title = `漫画格：第${page.pageNo}页 ${panel.title || ""}`.trim();
    const chars = (panel.characters ?? []).map((id) => c.characters.find((x) => x.id === id)).filter(Boolean);
    castCount = chars.length;
    const scene = c.scenes.find((x) => x.id === panel.sceneId);
    prompt = [
      styleLockText(c),
      characterLockText(chars),
      sceneLockText(scene),
      // 空镜格（这一格没有角色）必须明说“没有人”，否则模型会自己塞一个路人气进来
      ...(chars.length ? [] : ["【空镜格】这一格没有任何人物：只有空间、陈设、材质与光线，画面里没有人影、没有人脸、没有人腿"]),
      `【画格调度】景别：${panel.shotSize || "中景"}；机位：${panel.camera || "平视"}；构图保持稳定`,
      `【本格动作与表情】${chars.length ? (panel.action || "按剧情保持自然连续动作，眉/眼/嘴表情清晰") : "无人物动作，只呈现环境（雨、灯烟、纸张）"}`,
      panel.visualPrompt ? `【本格补充画面描述（不得改写上面的画风、人物与场景锁定）】\n${panel.visualPrompt}` : "",
      "不要任何文字、对白气泡、对话框、旁白框、水印、签名",
    ].filter(Boolean).join("\n");
    negativePrompt = [panel.negativePrompt, image.negativePrompt, "text, speech bubble, caption, lettering, watermark"].filter(Boolean).join(", ");
    width = 1024; height = 1024;
    const primary = pickPrimaryCharacter(c, panel.characters);
    faceAsset = (primary && project.artifacts?.[`char:${primary.id}:face`]?.asset) || null;
    // 特写/微距镜头不能喂脸参考：IP-Adapter-Face 会把人脸拉回画面中心，
    // 实测“拍手里那张黄纸”的特写被拉成一张半身像（连续漫画第 3 格）。
    // 只有当画面主体确实是脸/眼/肖像时才继续喂。
    if (faceAsset && isDetailShot(panel)) faceAsset = null;
    charSheetAsset = (primary && project.artifacts?.[`char:${primary.id}:threeview`]?.asset) || null;
    // 物件特写同样不该退回三视图（三视图里也有脸，一样会把构图拉回半身像）
    if (isDetailShot(panel)) charSheetAsset = null;
    refAsset = faceAsset || charSheetAsset || null;
    // Krea 2 没有 IP-Adapter，只能在桥接侧用「图生图 + 低 denoise」锁人。
    // prev 模式取同页上一格已出的图：实测 denoise 0.45 时构图与姿态会被整格继承，
    // 所以它只适合「同机位、同景别」的连续对白格，不适合换动作的格。
    // ref 模式（角色正脸）实测会把中景整格拉成大脸特写，已废弃，不再接受该值。
    if (String(image.krea2Init || "").trim().toLowerCase() === "prev") {
      const idx = (page.panels ?? []).findIndex((x) => x.id === panel.id);
      if (idx > 0) {
        const prevAsset = project.artifacts?.[`panel:${page.panels[idx - 1].id}:image`]?.asset;
        if (prevAsset) refAsset = prevAsset;
      }
    }
    // 与镜头图同一策略：有人物就不喂空镜底稿，没人物才拿场景图当底稿。
    const sceneRefAsset = project.artifacts?.[`scene:${panel.sceneId}:ref`]?.asset || null;
    if (sceneRefAsset && image.dualRef && refAsset) sceneAsset = sceneRefAsset;
    else if (sceneRefAsset && !refAsset) initAsset = sceneRefAsset;
  } else if (targetType === "characterFace") {
    const ch = c.characters.find((x) => x.id === targetId);
    if (!ch) throw new GenError("角色不存在", "TARGET_NOT_FOUND");
    title = `角色肖像参考：${ch.name}`;
    prompt = [
      styleLockText(c),
      characterLockText([ch]),
      "【输出规范】单人正面半身肖像：头肩构图，正面平视，表情中性，纯色背景，影棚柔和均匀光，五官细节清晰",
      "同一张脸、同一发型、同一套服装与配饰，不要文字与水印",
    ].filter(Boolean).join("\n");
    negativePrompt = [image.negativePrompt, "multiple people, group, full body, cropped face, distorted face, cloud, platform, scenery, background objects, props, text, watermark"].filter(Boolean).join(", ");
    width = 832; height = 1216;
    refAsset = project.artifacts?.[`char:${ch.id}:threeview`]?.asset || null;
  } else {
    throw new GenError(`不支持的 targetType：${targetType}`, "BAD_TARGET");
  }

  /* ---- 英文提示词：统一交给编译器，保证“风格触发词 + 固定卡 + spec”一定到达本地模型 ---- */
  const styleBlock = styleBlockEn(style);
  let compileCtx = { characters: [], scene: null, spec: null, node: null, shotSize: "", camera: "" };
  let enRule = "";
  if (targetType === "shotImage" || targetType === "shotVideo") {
    const shot = c.shots.find((s) => s.id === targetId);
    compileCtx = {
      characters: (shot.characters ?? []).map((id) => c.characters.find((x) => x.id === id)).filter(Boolean),
      scene: c.scenes.find((s) => s.id === shot.sceneId) || null,
      spec: shot.spec, node: shot, shotSize: shot.shotSize, camera: shot.camera,
    };
  } else if (targetType === "characterSheet") {
    const ch = c.characters.find((x) => x.id === targetId);
    compileCtx = { characters: [ch].filter(Boolean) };
    enRule = "character reference sheet, same character in three full-body views: front, side, back, standing straight, centered, plain background, studio soft light, consistent proportions and outfit";
  } else if (targetType === "characterFace") {
    const ch = c.characters.find((x) => x.id === targetId);
    compileCtx = { characters: [ch].filter(Boolean) };
    enRule = ruleForPortrait();
  } else if (targetType === "sceneRef") {
    const sc = c.scenes.find((x) => x.id === targetId);
    compileCtx = { scene: sc || null };
    enRule = "empty environment establishing shot, no people, full space structure and props visible, wide composition";
  } else if (targetType === "comicPanel") {
    const found = findComicPanel(project, targetId);
    const panel = found?.panel;
    compileCtx = {
      characters: (panel.characters ?? []).map((id) => c.characters.find((x) => x.id === id)).filter(Boolean),
      scene: c.scenes.find((s) => s.id === panel.sceneId) || null,
      spec: panel.spec, node: panel, shotSize: panel.shotSize, camera: panel.camera,
    };
  }
  castCount = (compileCtx.characters ?? []).filter(Boolean).length;
  let compiledEn = "";
  try {
    compiledEn = compileVisual({ ...compileCtx, style, kind: "image" }).en;
  } catch { compiledEn = ""; }
  // 单人目标补一句 solo 正向词，配合负向词的“防复制”组，双重压住“一张图里长出一对双胞胎”。
  if (compiledEn && castCount === 1) compiledEn = `${compiledEn}, solo, one person only`;
  // 画格禁止自带文字/气泡：这件事用正向短语比堆负向词有效（负向词只写 speech bubble 时，
  // 实测仍会画出带伪英文的气泡，35 号对照）。气泡由插件画布自己排版。
  if (compiledEn && targetType === "comicPanel") compiledEn = `${compiledEn}, clean artwork with no text, no speech bubble, no lettering, no caption`;
  // 空镜格：正向词补一句“空场景”，负向词补人物组，双重压住“模型自己塞个路人”。
  if (compiledEn && targetType === "comicPanel" && castCount === 0) compiledEn = `${compiledEn}, empty scene, no people, nobody in frame`;
  if (targetType === "comicPanel" && castCount === 0) negativePrompt = [negativePrompt, "people, person, figure, character, girl, crowd, silhouette"].filter(Boolean).join(", ");
  if (compiledEn || enRule) {
    const en = [compiledEn, enRule].filter(Boolean).join(", ");
    prompt = [prompt, "【SDXL ENGLISH PROMPT】", en].filter(Boolean).join("\n");
  }

  // ---- Krea 2 专用干净英文 ----
  // 上面这个 finalPrompt 是「中文块 + 【SDXL ENGLISH PROMPT】 + 英文」的混合体，只适合 SDXL。
  // 直接塞进 Krea 2 的 p 行，模型会把【】标签和中文说明一起当画面内容 ——
  // 实测会画出汉字招牌、带括号的伪文字块，而且中文描述会稀释真正的画面要求。
  // 所以 Krea 2 单独生成一段纯英文自然语言：画风交给 @ 行，coreEn 只负责「这一刻画什么」。
  let coreEn = "";
  try {
    const family = String(styleBlock?.recipe?.family || "");
    const chars = (compileCtx.characters ?? []).filter(Boolean);
    // 脸锚只在两种情况用：①这一格真的有人；②这格的人还没有英文外貌卡。
    //   空镜格加脸锚 = 直接命令模型塞一张脸进去（第 4 格贴地拍门缝，出了一张占满画面的大脸）。
    //   有外貌卡还加脸锚 = 模型要同时满足「一张国漫脸」和「一个具体角色」，会分裂成两张脸
    //   （第 7 格只写男配角，结果画面里并排站着沈砚的巨脸和陆昭）。
    const needFace = chars.length > 0 && chars.every((c) => !String(c.lookEn || c.appearanceTextEn || "").trim());
    const face = family === "2d" && needFace ? MANHUA_FACE_EN : "";
    // spec 在节点里存的是 "中文｜English" 原始串，visualEn 只认 {zh,en}。
    // 不先归一化，动作/表情/镜头/光线/道具会整段取不到值 —— 画面只剩人物卡和场景，
    // 出来就是一张「人站在那儿」的图（2026-12-23 案例实测）。
    const specNorm = normalizeSpec(compileCtx.spec) || (compileCtx.node?.spec ? normalizeSpec(compileCtx.node.spec) : null);
    const body = visualEn({ ...compileCtx, spec: specNorm, kind: "image" });
    coreEn = [face, body].filter(Boolean).join(", ");
    // 单人格会被 Krea 2 套上「前景人物 + 景深里再站一个人」的漫画语法，
    // 同一个角色在同一格出现两次（第 5 格前景沈砚 + 门口沈砚，看起来像双胞胎）。
    // 压不掉第二个人的存在，但能用浅景深把他糊掉：正向写景深，比写 no second person 有效。
    if (chars.length === 1) coreEn += ", solo, one person only, shallow depth of field, background softly blurred and out of focus, sharp focus on the foreground subject";
    if (targetType === "comicPanel" && chars.length === 0) coreEn += ", empty room, still life detail, environment plate";
    coreEn += ", clean artwork, no text, no speech bubble, no lettering, no caption";
  } catch { coreEn = ""; }
  // 作者覆盖描述只在含拉丁字母时才补进 coreEn：纯中文塞进英文 DSL 会被 Krea 当乱码画进画面。
  const overrideEn = stripNonEnglish(String(overridePrompt ?? ""));
  if (overrideEn) coreEn = [coreEn, overrideEn].filter(Boolean).join(", ");

  // ---- 视频运动提示词（i2v 专用）----
  // 首帧图已经决定了人物与服装，prompt 只负责「这 10 秒怎么动」。
  // 必须带上「出去再回来」「锁服装」「手心是空的」，否则尾帧会凭空长出道具、
  // 04 的黑高领会被换成长大衣（2026-12-23 七条漫剧实测）。
  let motionEn = "";
  if (targetType === "shotVideo") {
    const videoShot = c.shots.find((s) => s.id === targetId);
    const extra = String(videoShot?.videoPrompt || "").trim();
    motionEn = extra ? `${krea2MotionPrompt()}. ${extra}` : krea2MotionPrompt();
  }

  const extraPrompt = String(overridePrompt ?? "").trim();
  const finalPrompt = extraPrompt
    ? [
        lockBlocksForTarget(project, { targetType, targetId }),
        targetRuleText(targetType, kind),
        "【作者补充/覆盖的画面描述（不得改变上面的画风、人物与场景锁定）】",
        extraPrompt,
        compiledEn ? "【SDXL ENGLISH PROMPT】" : "",
        compiledEn,
        enRule,
      ].filter(Boolean).join("\n")
    : prompt;
  // 负向词顺序＝优先级顺序。SDXL 的文本编码器只吃 77 token，超出会被直接截断，
  // 所以「崩坏防护 / 人物不一致 / 版式」这些关键约束必须排在前面，画风配方里的通用词排最后。
  // 现代题材再补一条硬拦：古装词汇会让衬衫/裤子被画成汉服交领（御姐短篇首轮 6 格全部漂成汉服/和服）。
  const modernWorld = isModernWorld(finalPrompt);
  const finalNegative = stripNonEnglish(mergeNegative(
    // 单人画格被复制成“双胞胎”：SDXL 在只有一个人的画格里很容易把人物复制成两个人，
    // 只要画格里只有一名角色就补这组词（多名角色的画格不能加，否则会把配角抹掉）。
    // 放在最前面是因为它必须活过 77 token 截断。
    (castCount === 1 ? "multiple people, two girls, twins, duplicated person, cloned face" : ""),
    (String(styleBlock.recipe.key).startsWith("u_") && styleBlock.recipe.family === "2d"
      ? CRASH_GUARD_NEGATIVE.replace("flat shading, ", "")
      : CRASH_GUARD_NEGATIVE),
    (modernWorld ? "hanfu, wide sleeves, gold embroidery, cross-collar robe, ancient costume, cloud sea backdrop, xianxia aura, wuxia costume, palace robe" : ""),
    takeTokens(consistencyNegativeText(), 2, ["inconsistent character", "changing face"]),
    takeTokens(styleNegativeText(c), 2, ["style drift"]),
    takeTokens(LAYOUT_NEGATIVE, 4),
    negativePrompt,
    overrideNegative,
    // 通用词只作兜底，给很少的额度：几十条自动负向词在 cfg≈5 下会把画面撕成高对比色块、糊掉质感（实测 20 号崩坏）。
    takeTokens(styleExtraNegative(style), 2),
    takeTokens(styleBlock.recipe.negative, 2),
  ));
  // 参考通道诊断：桥接端实际会走哪条链，写进任务详情，出问题能一眼看出是脸没喂上还是场景深度压太狠。
  // 规则要跟桥接端一致：场景参考图任务只做 Depth（参考图本身被当空场景）；有脸走 IP-Face；
  // 只有三视图走 IP-Plus（三视图不适合当人脸权重）；镜头视频只有 ref_image，走 IP-Plus。
  const channels = [];
  // Krea 2 没有 IP-Adapter / ControlNet：refAsset 在图生图模式下只是「当 init 的那张图」，
  // 标签再写 ip-face / ip-plus，任务详情里就会同时出现「ip-plus」和「img2img:prev」，自相矛盾。
  const userSdxlRecipe = new Set(["u_anime_cel", "u_xpl_v2", "u_anime_painterly", "u_cn_guofeng", "u_3d_guoman"]);
  const krea2 = isKrea2Engine(image) && !userSdxlRecipe.has(styleBlock.recipe.key);
  const initModeLabel = String(image.krea2Init || "off").trim().toLowerCase();
  if (targetType === "sceneRef") channels.push(krea2 ? "img2img-scene" : "cn-depth");
  else if (krea2 && refAsset) channels.push(initModeLabel && initModeLabel !== "off" ? `img2img-${initModeLabel}` : "img2img");
  else if (faceAsset) channels.push("ip-face");
  else if (charSheetAsset) channels.push("ip-threeview");
  else if (refAsset) channels.push("ip-plus");
  if (initAsset) channels.push("init-scene");
  if (targetType !== "sceneRef" && sceneAsset && !krea2) channels.push("cn-depth");
  const refChannel = channels.join("+") || "text-only";
  return {
    title, prompt: finalPrompt, coreEn, motionEn, negativePrompt: finalNegative, width, height, frames, fps,
    refAsset, sceneAsset, initAsset, poseAsset, faceAsset, kind, refChannel, missingShotImage,
    engine: krea2 ? "krea2" : "sdxl",
    // 本地模型管线与参考强度：风格选对了才会真的换风格，参考强度过高会压掉动作。
    model: styleBlock.recipe.key,
    // LoRA 权重：三视图/肖像吃满（那正是 LoRA 训练目标），叙事镜头与画格降到半权，
    // 否则会被 LoRA 的内容偏置拉成“三视图 / 整页漫画 / 战斗海报”。
    loraWeight: styleLoraWeight(styleBlock.recipe.key, targetType),
    // IP-Adapter 强度：0.35–0.42。实测 0.45 以上会把参考图的“纹理与轮廓”一起搬进画面，
    // 表现为贴纸描边、脸过曝白块、衣物条纹——即“画风崩坏”；锁身份并不需要那么高。
    ipScale: targetType === "characterFace" ? 0.42 : faceAsset ? 0.38 : (charSheetAsset || targetType === "characterSheet") ? 0.40 : 0.42,
    // ControlNet 只在有场景参考图时才有控制图（桥接端拿它做 Depth）。给 0.35：锁住空间布局，
    // 不压人物站位与动作；没有场景参考时该值不会被用到。
    controlScale: sceneAsset ? 0.35 : 0.5,
    // 场景底稿重绘幅度：0.45 保留空间与陈设，又允许人物动作与机位微调；过低会像贴图。
    initDenoise: initAsset ? 0.45 : null,
    seed: projectSeed(project),
  };
}

/* ---------------- 后端调用 ---------------- */

function base(url) { return String(url || "").trim().replace(/\/+$/, ""); }

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new GenError(`HTTP ${res.status}（${url}）：${text.slice(0, 500)}`, "GEN_HTTP");
  }
  const text = await res.text();
  try { return JSON.parse(text); } catch { throw new GenError(`接口返回不是 JSON（${url}）：${text.slice(0, 300)}`, "GEN_BAD_RESPONSE"); }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(isTimeoutAbort(signal) ? new GenError("等待出图超时", "COMFY_TIMEOUT") : new GenError("任务已取消", "GEN_CANCELLED"));
    if (signal?.aborted) return fail();
    const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); fail(); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function withTimeout(signal, ms) {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** 判断中止是否由超时（而非用户取消/暂停）触发：withTimeout 用 AbortSignal.timeout，reason 是 TimeoutError。 */
function isTimeoutAbort(signal) {
  const r = signal?.reason;
  if (!r) return false;
  if (r?.name === "TimeoutError") return true;
  return /timeout/i.test(String(r));
}

async function uploadComfyImage(baseUrl, filePath, signal) {
  const buf = await fs.readFile(filePath);
  const form = new FormData();
  const ext = path.extname(filePath).slice(1).toLowerCase() || "png";
  form.append("image", new Blob([buf], { type: mimeFor(filePath) }), `novel_ref_${Date.now()}.${ext}`);
  form.append("overwrite", "true");
  const res = await fetch(`${baseUrl}/upload/image`, { method: "POST", body: form, signal });
  if (!res.ok) throw new GenError(`ComfyUI 上传参考图失败 HTTP ${res.status}`, "COMFY_UPLOAD");
  const data = await res.json();
  if (!data?.name) throw new GenError("ComfyUI 上传参考图未返回文件名", "COMFY_UPLOAD");
  return data.name;
}

function fillWorkflow(node, values) {
  if (Array.isArray(node)) return node.map((x) => fillWorkflow(x, values));
  if (node && typeof node === "object") {
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = fillWorkflow(v, values);
    return out;
  }
  if (typeof node === "string") {
    let out = node;
    for (const [k, v] of Object.entries(values)) {
      if (out === `{{${k}}}`) return v;
      out = out.replaceAll(`{{${k}}}`, String(v ?? ""));
    }
    return out;
  }
  return node;
}

/**
 * 内置 txt2img 工作流（ComfyUI 默认，无自定义工作流文件时启用）。
 * 支持可选 IP-Adapter：传入 refImage（已上传至 ComfyUI 的文件名）时自动插入 IP-Adapter 节点，
 * 用 IP-Adapter Plus (SDXL) 锁人物身份；未传则退化为纯 txt2img。
 * 所需模型文件（需预置于 ComfyUI models/ 目录）：
 *   - ipadapter/ip-adapter-plus_sdxl_vit-h.safetensors
 *   - clip_vision/CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors
 *   - clip_vision/SD1.5/model.safetensors（SD1.5 备用）
 */
function builtinTxt2Img({ prompt, negative, width, height, steps, cfg, seed, checkpoint, refImage = "", faceImage = "", ipWeight = 0.38 }) {
  // 基础 6 节点 txt2img
  const nodes = {
    "3": { class_type: "KSampler", inputs: { seed, steps, cfg, sampler_name: "euler", scheduler: "normal", denoise: 1, model: ["4", 0], positive: ["6", 0], negative: ["7", 0], latent_image: ["5", 0] } },
    "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: checkpoint } },
    "5": { class_type: "EmptyLatentImage", inputs: { width, height, batch_size: 1 } },
    "6": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["4", 1] } },
    "7": { class_type: "CLIPTextEncode", inputs: { text: negative, clip: ["4", 1] } },
    "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["4", 2] } },
    "9": { class_type: "SaveImage", inputs: { filename_prefix: "novel-studio", images: ["8", 0] } },
  };

  const ref = faceImage || refImage;
  if (!ref) return nodes;

  // 插入 IP-Adapter 节点（10=LoadImage, 11=IPAdapterModelLoader, 12=CLIPVisionLoader, 13=IPAdapter）
  // IPAdapter 把 model 的 latent 替换为经过参考图条件化后的版本，再送入 KSampler
  nodes["10"] = { class_type: "LoadImage", inputs: { image: ref } };
  nodes["11"] = { class_type: "IPAdapterModelLoader", inputs: { ipadapter_file: "ip-adapter-plus_sdxl_vit-h.safetensors" } };
  nodes["12"] = { class_type: "CLIPVisionLoader", inputs: { clip_name: "CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors" } };
  nodes["13"] = { class_type: "IPAdapter", inputs: { model: ["4", 0], ipadapter_model: ["11", 0], clip_vision: ["12", 0], image: ["10", 0], weight: ipWeight, noise: 0, weight_type: "linear" } };
  // KSampler 的 model 输入从 CheckpointLoader 改为 IPAdapter 输出
  nodes["3"].inputs.model = ["13", 0];

  return nodes;
}

function collectOutputFiles(outputs) {
  const files = [];
  const visit = (value) => {
    if (Array.isArray(value)) { for (const v of value) visit(v); return; }
    if (value && typeof value === "object") {
      if (typeof value.filename === "string" && value.filename) files.push(value);
      else for (const v of Object.values(value)) visit(v);
    }
  };
  visit(outputs);
  return files;
}

async function runComfy({ baseUrl, workflow, promptIdState, job, signal, timeoutMs, onProgress }) {
  const b = base(baseUrl);
  if (!b) throw new GenError("ComfyUI 地址为空", "GEN_CONFIG");
  let promptRes;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      promptRes = await fetchJson(`${b}/prompt`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: workflow, client_id: job.clientId }), signal: withTimeout(signal, 60000),
      });
      break;
    } catch (error) {
      if (error?.name === "AbortError" && signal?.aborted) throw new GenError("任务已取消", "GEN_CANCELLED");
      if (error instanceof GenError) throw error;
      if (attempt >= 3) {
        throw new GenError(`连接 ComfyUI 失败（${b}）：${error?.cause?.message || error?.message}（已自动重试 3 次）`, "COMFY_NETWORK");
      }
      onProgress(0.02);
      try { await sleep(attempt === 1 ? 2500 : 6000, signal); }
      catch { throw new GenError("任务已取消", "GEN_CANCELLED"); }
    }
  }
  if (!promptRes.prompt_id) throw new GenError(`ComfyUI 未返回 prompt_id：${JSON.stringify(promptRes).slice(0, 300)}`, "COMFY_BAD_RESPONSE");
  if (promptIdState) promptIdState.promptId = promptRes.prompt_id;
  onProgress(0.06);
  let ws = null;
  try {
    if (typeof WebSocket === "function") {
      const wsUrl = `${b.replace(/^http/i, "ws")}/ws?clientId=${encodeURIComponent(job.clientId)}`;
      ws = new WebSocket(wsUrl);
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === "progress" && msg.data?.prompt_id === promptRes.prompt_id && msg.data.max > 0) {
            onProgress(Math.min(0.88, 0.06 + 0.82 * (Number(msg.data.value) / Number(msg.data.max))));
          } else if (msg.type === "execution_start" && msg.data?.prompt_id === promptRes.prompt_id) {
            onProgress(0.08);
          }
        } catch { /* 忽略二进制/预览帧 */ }
      };
      ws.onerror = () => {};
    }
  } catch { /* WS 不可用时仍轮询 /history */ }
  const deadline = Date.now() + Math.max(30000, Number(timeoutMs) || 900000);
  try {
    while (true) {
      const aborted = new GenError("任务已取消", "GEN_CANCELLED");
      if (signal?.aborted) throw isTimeoutAbort(signal) ? new GenError("等待 ComfyUI 出图超时", "COMFY_TIMEOUT") : aborted;
      if (Date.now() > deadline) throw new GenError("等待 ComfyUI 出图超时", "COMFY_TIMEOUT");
      let data;
      try {
        data = await fetchJson(`${b}/history/${promptRes.prompt_id}`, { signal: withTimeout(signal, 30000) });
      } catch (error) {
        if (error?.name === "AbortError" && signal?.aborted) throw isTimeoutAbort(signal) ? new GenError("等待 ComfyUI 出图超时", "COMFY_TIMEOUT") : aborted;
        data = null;
      }
      const entry = data?.[promptRes.prompt_id];
      if (entry) {
        const status = entry.status ?? {};
        if (status.status_str === "error") {
          throw new GenError(`ComfyUI 执行失败：${(status.messages ?? []).map((m) => JSON.stringify(m)).join("；").slice(0, 600) || "未知错误"}`, "COMFY_EXEC_ERROR");
        }
        const files = collectOutputFiles(entry.outputs);
        if (files.length) {
          onProgress(0.92);
          // 优先视频，其次动图，最后图片
          const preferred = files.find((f) => /\.(mp4|webm|mov)$/i.test(f.filename)) || files.find((f) => /\.(gif|webp)$/i.test(f.filename)) || files[0];
          const url = `${b}/view?filename=${encodeURIComponent(preferred.filename)}&subfolder=${encodeURIComponent(preferred.subfolder || "")}&type=${encodeURIComponent(preferred.type || "output")}`;
          // 桥接 /view 偶尔在文件落盘完成前就返回 4xx/5xx，重试几次能显著降低"生成成功但下载失败"。
          let buffer = null;
          let lastHttp = 0;
          for (let dlAttempt = 1; dlAttempt <= 3 && buffer === null; dlAttempt++) {
            const res = await fetch(url, { signal: withTimeout(signal, 120000) });
            if (res.ok) { buffer = Buffer.from(await res.arrayBuffer()); break; }
            lastHttp = res.status;
            if (dlAttempt >= 3) throw new GenError(`下载生成结果失败 HTTP ${res.status}`, "DOWNLOAD_ERROR");
            await sleep(dlAttempt === 1 ? 1500 : 3000, signal);
          }
          if (!buffer) throw new GenError(`下载生成结果失败 HTTP ${lastHttp}`, "DOWNLOAD_ERROR");
          return { buffer, filename: preferred.filename, allFiles: files };
        }
        if (status.completed === true && !files.length) {
          // 某些节点执行完成但无输出文件：短暂等待后判定失败
          if (!entry._waited) { entry._waited = Date.now(); }
          if (Date.now() - entry._waited > 4000) throw new GenError("ComfyUI 执行完成但没有找到输出图片/视频（请检查工作流是否有 SaveImage/VHS_VideoCombine 等输出节点）", "COMFY_NO_OUTPUT");
        }
      } else {
        // 如果既不在历史也不在队列，可能仍排队中，继续等
        onProgress(Math.max(0.06, 0.06 + Math.min(0.05, (Date.now() - (deadline - timeoutMs)) / 600000)));
      }
      await sleep(1200, signal);
    }
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
  }
}

async function runSdWebui({ baseUrl, prompt, negative, width, height, steps, cfg, seed, refPath, denoise, signal, onProgress }) {
  const b = base(baseUrl);
  if (!b) throw new GenError("SD WebUI 地址为空", "GEN_CONFIG");
  const body = {
    prompt, negative_prompt: negative, width, height, steps, cfg_scale: cfg, seed,
    batch_size: 1, n_iter: 1, save_images: false,
  };
  let endpoint = "/sdapi/v1/txt2img";
  if (refPath) {
    endpoint = "/sdapi/v1/img2img";
    const buf = await fs.readFile(refPath);
    body.init_images = [`data:${mimeFor(refPath)};base64,${buf.toString("base64")}`];
    body.denoising_strength = denoise;
  }
  onProgress(0.08);
  const poll = setInterval(async () => {
    try {
      const p = await fetchJson(`${b}/sdapi/v1/progress?skip_current_image=true`);
      const v = Number(p?.progress);
      if (Number.isFinite(v)) onProgress(Math.min(0.9, 0.08 + v * 0.82));
    } catch { /* ignore */ }
  }, 1500);
  try {
    let data;
    try {
      data = await fetchJson(`${b}${endpoint}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: withTimeout(signal, 15 * 60 * 1000),
      });
    } catch (error) {
      if (error?.name === "AbortError" && signal?.aborted) throw isTimeoutAbort(signal) ? new GenError("等待 SD WebUI 出图超时", "WEBUI_TIMEOUT") : new GenError("任务已取消", "GEN_CANCELLED");
      if (error instanceof GenError) throw error;
      throw new GenError(`连接 SD WebUI 失败（${b}）：${error?.cause?.message || error?.message}`, "WEBUI_NETWORK");
    }
    const img = data?.images?.[0];
    if (!img) throw new GenError("SD WebUI 没有返回图片", "WEBUI_EMPTY");
    const buffer = Buffer.from(img.replace(/^data:image\/\w+;base64,/, ""), "base64");
    onProgress(0.94);
    return { buffer, filename: "webui.png" };
  } finally {
    clearInterval(poll);
  }
}

async function runOpenAiImage({ baseUrl, apiKey, model, prompt, width, height, signal, onProgress }) {
  const b = base(baseUrl);
  if (!b) throw new GenError("图片接口地址为空", "GEN_CONFIG");
  if (!model) throw new GenError("图片模型名为空，请到设置中填写", "GEN_CONFIG");
  onProgress(0.1);
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  let data;
  try {
    data = await fetchJson(`${b}/images/generations`, {
      method: "POST", headers, body: JSON.stringify({ model, prompt, size: `${width}x${height}`, n: 1, response_format: "b64_json" }),
      signal: withTimeout(signal, 15 * 60 * 1000),
    });
  } catch (error) {
    if (error?.name === "AbortError" && signal?.aborted) throw isTimeoutAbort(signal) ? new GenError("图片接口请求超时", "OPENAI_TIMEOUT") : new GenError("任务已取消", "GEN_CANCELLED");
    if (error instanceof GenError) throw error;
    throw new GenError(`连接图片接口失败（${b}）：${error?.cause?.message || error?.message}`, "OPENAI_NETWORK");
  }
  const item = data?.data?.[0];
  if (!item) throw new GenError("图片接口没有返回 data", "OPENAI_EMPTY");
  onProgress(0.92);
  if (item.b64_json) return { buffer: Buffer.from(item.b64_json, "base64"), filename: "openai.png" };
  if (item.url) {
    const res = await fetch(item.url, { signal: withTimeout(signal, 120000) });
    if (!res.ok) throw new GenError(`下载图片失败 HTTP ${res.status}`, "DOWNLOAD_ERROR");
    return { buffer: Buffer.from(await res.arrayBuffer()), filename: "openai.png" };
  }
  throw new GenError("图片接口返回既无 b64_json 也无 url", "OPENAI_EMPTY");
}

/* ---------------- 任务生命周期 ---------------- */

async function executeJob(store, projectId, job, options, controller, entry) {
  const { kind, targetType, targetId } = job;
  let settings, project, composed;
  try {
    settings = await store.readSettings();
    project = await store.loadProject(projectId);
    composed = composeTarget(project, settings, {
      kind, targetType, targetId,
      prompt: options.prompt ?? "",
      negativePrompt: options.negativePrompt ?? "",
    });
  } catch (error) {
    // 准备阶段（读设置 / 读项目 / 编译目标）失败也要落盘成 error，否则任务记录永久停在 running。
    await store.updateJob(projectId, job.id, { status: "error", error: error?.message || String(error), progress: null, message: error?.message || String(error) }).catch(() => {});
    if (job.activityId) await store.updateActivity(projectId, job.activityId, { status: "error", error: error?.message || String(error), progress: null, detail: `生成失败：${error?.message || error}` }).catch(() => {});
    if (runtime.jobs.get(job.id) === entry) runtime.jobs.delete(job.id);
    return;
  }
  const prompt = composed.prompt;
  // CLIP 文本编码器只吃英文：composeTarget 里的 coreEn 已经是纯英文版本（画风触发词 + 人物/场景锚点 + spec），
  // 给 CLIP 喂中文块（含【】标签）会浪费 77-token 预算且引入噪声。中文块仍在 prompt 里供 UI 展示。
  const clipPrompt = composed.coreEn || composed.prompt;
  const negativePrompt = composed.negativePrompt || "";
  // 真正发给出图内核的提示词：Krea 2 走 DSL，视频走运动模板。任务记录与活动日志都必须显示它，
  // 否则用户在「查看提示词」里看到的还是 SDXL 那套中英混合块，与实际发送内容对不上。
  let actualPrompt = "";
  // 参考图通道诊断（img2img 锁人物）：写进任务详情，出问题能看出图喂没喂上、denoise 多少。
  let initInfo = "";
  const image = { ...DEFAULT_SETTINGS.image, ...(settings.image ?? {}) };
  const video = { ...DEFAULT_SETTINGS.video, ...(settings.video ?? {}) };
  const timeoutMs = kind === "video" ? (video.timeoutMs || 1800000) : (image.timeoutMs || 900000);
  const jobSeed = job.seed;
  const jobSeedValid = jobSeed !== null && jobSeed !== undefined && String(jobSeed).trim() !== "" && Number.isFinite(Number(jobSeed));
  const configuredSeed = jobSeedValid ? jobSeed : (kind === "video" ? (video.seed ?? image.seed) : image.seed);
  const hasSeed = configuredSeed !== null && configuredSeed !== undefined && String(configuredSeed).trim() !== "" && Number.isFinite(Number(configuredSeed));
  // 没显式指定种子时用项目级固定种子：同一角色跨镜头/画格的脸与构图更稳，且结果可复现。
  const seed = hasSeed ? Number(configuredSeed) : (composed.seed || Math.floor(Math.random() * 2147483646) + 1);
  const jobAbort = withTimeout(controller.signal, timeoutMs);
  let lastWrite = 0;
  let pending = Promise.resolve();
  const report = (patch, force = false) => {
    const t = Date.now();
    if (!force && t - lastWrite < 500) return;
    lastWrite = t;
    job.progress = patch.progress ?? job.progress;
    pending = pending
      .then(async () => {
        await store.updateJob(projectId, job.id, patch);
        if (job.activityId) await store.updateActivity(projectId, job.activityId, {
          ...(patch.progress !== undefined ? { progress: patch.progress } : {}),
          ...(patch.message ? { detail: patch.message } : {}),
        });
      })
      .catch(() => {});
  };
  const onProgress = (fraction, message) => {
    const f = Math.max(0, Math.min(0.99, Number(fraction) || 0));
    report({ progress: f, ...(message ? { message } : {}) });
  };

  const activityId = job.activityId;
  let backend = image.backend;
  let out;
  try {
    report({ message: `提示词已就绪，提交到 ${backend}…`, prompt, clipPrompt, negativePrompt, progress: 0.02, backend, seed }, true);
    if (kind === "video") {
      backend = "comfyui";
      const wfFile = String(video.workflowFile || "").trim();
      if (!wfFile) throw new GenError("视频生成需要 ComfyUI 视频工作流 JSON：请在「设置 → 视频」填写工作流文件路径（支持 {{prompt}}/{{width}}/{{height}}/{{frames}}/{{fps}}/{{seed}}/{{ref_image}} 占位符）。", "GEN_CONFIG");
      if (composed.missingShotImage) throw new GenError("这个镜头还没有首帧图：先在同一个镜头上生成图片，再来生成视频（i2v 只有拿镜头图当首帧才对得上人物和场景）。", "GEN_CONFIG");
      const file = path.isAbsolute(wfFile) ? wfFile : path.resolve(store.workspace, wfFile);
      let workflow;
      try { workflow = JSON.parse(await fs.readFile(file, "utf8")); } catch (e) { throw new GenError(`读取视频工作流失败：${file}：${e?.message}`, "GEN_CONFIG"); }
      let refName = "";
      if (composed.refAsset) {
        const p = store.assetPath(projectId, composed.refAsset);
        refName = await uploadComfyImage(base(video.baseUrl || image.baseUrl), p, withTimeout(controller.signal, 120000));
      }
      // i2v 的 prompt 用运动模板（composed.motionEn），不用 SDXL 那个中英混合块：
      // 首帧图已经定住人物与服装，prompt 只该说「这 10 秒怎么动」。
      // end_image 回锚首帧：不锚时 7 条漫剧全部凭空长出道具、有人被换掉外套。
      const videoPrompt = composed.motionEn || prompt;
      actualPrompt = videoPrompt;
      const filled = fillWorkflow(workflow, {
        prompt: videoPrompt, negative_prompt: negativePrompt, width: composed.width || video.width, height: composed.height || video.height,
        frames: composed.frames || video.frames, fps: composed.fps || video.fps, seconds: Math.max(1, Math.round((composed.frames || video.frames) / Math.max(1, (composed.fps || video.fps)))),
        seed, steps: video.steps, cfg: video.cfg, checkpoint: image.checkpoint || "",
        model: composed.model || image.model || "", ref_image: refName, start_image: refName, end_image: refName, denoise: 1,
      });
      report({ message: "ComfyUI 视频任务已提交，等待执行…", progress: 0.05 }, true);
      out = await runComfy({ baseUrl: video.baseUrl || image.baseUrl, workflow: filled, promptIdState: entry, job, signal: jobAbort, timeoutMs, onProgress: (f) => onProgress(f, f < 0.9 ? `ComfyUI 运行中 ${Math.round(f * 100)}%` : "视频生成完成，下载中…") });
    } else if (backend === "comfyui" && (composed.engine ? composed.engine === "krea2" : isKrea2Engine(image))) {
      // Krea 2 BBOX 内核：画风只由 @ 行决定，所以提示词按 DSL 组装、尺寸吸附到真机稳定档位。
      // cfg 固定 1（Turbo 蒸馏模型，cfg=1 时负向基本无效，负向词交给 Krea 管不了的部分由 @ 行兜住）。
      const size = krea2Size(composed.width, composed.height, { page: composed.page === true || image.krea2Page === true });
      const styleObj = project?.content?.style || null;
      // 用 coreEn（纯英文自然语言），不要用 prompt —— 后者是 SDXL 的中英混合块，
      // 中文与【】标签会被 Krea 2 当作画面内容画出来。
      const dsl = composeKrea2Dsl({ style: styleObj, presetId: String(styleObj?.presetId || job?.styleId || ""), core: composed.coreEn || prompt });
      actualPrompt = dsl;
      // 参考图通道：Krea 2 BBOX 没有 IP-Adapter / ControlNet 接口，锁人只能靠
      // 「图生图 + 低 denoise」——把一张已定好的图当 latent 起点，只重绘一部分。
      // image.krea2Init 取值：off（默认，纯文生图）/ prev（同页上一格，同机位连续格）/ scene（场景底稿）。
      // denoise 0.45 是实测值：0.45–0.55 构图几乎被 init 整格继承，0.70 会崩出第二张脸。
      let initName = "";
      let initDenoise = 0;
      const initMode = String(image.krea2Init || "off").trim().toLowerCase();
      if (initMode !== "off") {
        // prev 已在 composeTarget 折算进 refAsset；scene 才用场景底稿（同机位多格场景）。
        const pickInit = initMode === "scene" ? (composed.initAsset || composed.refAsset) : composed.refAsset;
        if (pickInit) {
          try {
            initName = await uploadComfyImage(base(image.baseUrl), store.assetPath(projectId, pickInit), withTimeout(controller.signal, 120000));
            initDenoise = Math.min(0.9, Math.max(0.25, Number(image.krea2Denoise) || 0.55));
            initInfo = `img2img:${initMode}@${initDenoise}`;
          } catch (e) {
            initName = "";
            report({ message: `参考图上传失败，退回纯文生图：${e?.message || e}`, progress: 0.06 }, true);
          }
        }
      }
      const krea2Body = krea2ImageWorkflow({
        prompt: dsl, width: size.width, height: size.height, seed,
        steps: Number(image.krea2Steps) || 8, cfg: 1, model: String(image.krea2Model || ""),
        initImage: initName, denoise: initDenoise,
      });
      report({ message: "Krea 2 出图任务已提交…", progress: 0.05, engine: "krea2" }, true);
      out = await runComfy({
        baseUrl: image.baseUrl, workflow: krea2Body, promptIdState: entry, job, signal: jobAbort, timeoutMs,
        onProgress: (f) => onProgress(f, f < 0.9 ? `Krea 2 运行中 ${Math.round(f * 100)}%` : "图片生成完成，下载中…"),
      });
    } else if (backend === "comfyui") {
      const wfFile = String(image.workflowFile || "").trim();
      let workflow;
      if (wfFile) {
        const file = path.isAbsolute(wfFile) ? wfFile : path.resolve(store.workspace, wfFile);
        try { workflow = JSON.parse(await fs.readFile(file, "utf8")); } catch (e) { throw new GenError(`读取图片工作流失败：${file}：${e?.message}`, "GEN_CONFIG"); }
      } else {
        if (!image.checkpoint) throw new GenError("ComfyUI 图片生成需要填写 checkpoint（模型文件名）或图片工作流文件。", "GEN_CONFIG");
        // 内置工作流支持可选 IP-Adapter：先上传参考图，再注入工作流节点
        let refName = "";
        let faceName = "";
        try {
          if (composed.faceAsset) {
            const p = store.assetPath(projectId, composed.faceAsset);
            faceName = await uploadComfyImage(base(image.baseUrl), p, withTimeout(controller.signal, 120000));
          }
          if (!faceName && composed.refAsset) {
            const p = store.assetPath(projectId, composed.refAsset);
            refName = await uploadComfyImage(base(image.baseUrl), p, withTimeout(controller.signal, 120000));
          }
        } catch (e) {
          report({ message: `参考图上传失败，退化为纯 txt2img：${e?.message || e}`, progress: 0.04 }, true);
        }
        workflow = builtinTxt2Img({
          prompt: clipPrompt, negative: negativePrompt, width: composed.width, height: composed.height,
          steps: Number(image.steps) || 24, cfg: Number(image.cfg) || 7, seed, checkpoint: image.checkpoint,
          refImage: refName, faceImage: faceName, ipWeight: composed.ipScale ?? 0.38,
        });
      }
      let refName = "";
      if (composed.refAsset && wfFile) {
        const p = store.assetPath(projectId, composed.refAsset);
        refName = await uploadComfyImage(base(image.baseUrl), p, withTimeout(controller.signal, 120000));
      }
      let sceneName = "";
      if (composed.sceneAsset && wfFile) {
        const p = store.assetPath(projectId, composed.sceneAsset);
        sceneName = await uploadComfyImage(base(image.baseUrl), p, withTimeout(controller.signal, 120000));
      }
      // 单人肖像参考单独走 face_image：桥接端会切到 IP-Adapter-Face，锁脸比整张三视图准得多。
      let faceName = "";
      if (composed.faceAsset && wfFile) {
        const p = store.assetPath(projectId, composed.faceAsset);
        faceName = await uploadComfyImage(base(image.baseUrl), p, withTimeout(controller.signal, 120000));
      }
      // 场景底稿：当 img2img 初始图，和 IP-Adapter 一起用（只加载一个重组件）。
      let initName = "";
      if (composed.initAsset && wfFile) {
        const p = store.assetPath(projectId, composed.initAsset);
        initName = await uploadComfyImage(base(image.baseUrl), p, withTimeout(controller.signal, 120000));
      }
      const filled = fillWorkflow(workflow, {
        prompt: clipPrompt, negative_prompt: negativePrompt, width: composed.width, height: composed.height,
        seed, steps: image.steps, cfg: image.cfg, denoise: composed.initDenoise ?? image.denoise,
        checkpoint: image.checkpoint || "",
        // 画风管线：桥接端按 model 与触发词决定底模/LoRA，不再全部落到默认 3D 管线。
        model: composed.model || image.model || "",
        ref_image: refName, input_image: refName, start_image: refName, frames: 1, fps: 1,
        scene_image: sceneName, pose_image: "", face_image: faceName, init_image: initName,
        ip_scale: composed.ipScale ?? 0.5, control_scale: composed.controlScale ?? 0.5,
        lora_weight: composed.loraWeight ?? "",
      });
      report({ message: "ComfyUI 图片任务已提交，等待执行…", progress: 0.05 }, true);
      out = await runComfy({ baseUrl: image.baseUrl, workflow: filled, promptIdState: entry, job, signal: jobAbort, timeoutMs, onProgress: (f) => onProgress(f, f < 0.9 ? `ComfyUI 运行中 ${Math.round(f * 100)}%` : "图片生成完成，下载中…") });
    } else if (backend === "webui") {
      const refPath = composed.refAsset ? store.assetPath(projectId, composed.refAsset) : null;
      out = await runSdWebui({
        baseUrl: image.baseUrl, prompt: clipPrompt, negative: negativePrompt, width: composed.width, height: composed.height,
        steps: Number(image.steps) || 24, cfg: Number(image.cfg) || 7, seed, refPath, denoise: Number(image.denoise) || 0.55,
        signal: jobAbort, onProgress: (f) => onProgress(f, f < 0.9 ? "SD WebUI 运行中…" : "图片生成完成，下载中…"),
      });
    } else if (backend === "openai") {
      out = await runOpenAiImage({
        baseUrl: image.baseUrl, apiKey: image.apiKey, model: image.model, prompt, width: composed.width, height: composed.height,
        signal: jobAbort, onProgress: (f) => onProgress(f, "OpenAI 兼容图片接口生成中…"),
      });
    } else {
      throw new GenError(`不支持的图片后端：${backend}`, "GEN_CONFIG");
    }

    let ext = path.extname(out.filename || "").toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".webm", ".mov"].includes(ext)) ext = kind === "video" ? ".mp4" : ".png";
    if (kind === "video" && [".gif", ".webp"].includes(ext)) { /* 保留动图扩展 */ }
    const asset = await store.saveAsset(projectId, out.buffer, ext, kind === "video" ? "video" : "image");
    const artifact = {
      asset, mime: mimeFor(asset), kind, jobId: job.id, createdAt: nowIso(), filename: out.filename,
      // 把这次生成真正用的参数留下来：换风格、脸变、构图被锁死时能直接对照。
      meta: {
        styleId: project?.content?.style?.presetId || "", model: composed.model || "",
        seed, ipScale: composed.ipScale ?? null, controlScale: composed.controlScale ?? null,
        refChannel: composed.refChannel || "",
      },
    };
    await store.setArtifact(projectId, job.artifactKey, artifact);
    await pending;
    await store.updateJob(projectId, job.id, { status: "done", progress: 1, message: "完成", prompt: actualPrompt || job.prompt, resultAsset: asset, resultMime: artifact.mime, completedAt: nowIso() });
    if (activityId) await store.updateActivity(projectId, activityId, {
      status: "done", progress: 1,
      detail: `生成完成：${asset}\n参考通道：${composed.refChannel || "text-only"}${initInfo ? "｜" + initInfo : ""}｜管线：${composed.model || "-"}｜种子：${seed}｜IP：${composed.ipScale ?? "-"}｜ControlNet：${composed.controlScale ?? "-"}\n\n提示词：\n${actualPrompt || prompt}`,
      resultAsset: asset, resultMime: artifact.mime, completedAt: nowIso(),
    });
  } catch (error) {
    await pending.catch(() => {});
    const paused = controller.signal.reason === "paused";
    const cancelled = !paused && (error?.code === "GEN_CANCELLED" || error?.code === "AI_CANCELLED" || controller.signal.aborted || error?.name === "AbortError");
    const timeout = error?.name === "TimeoutError";
    const message = paused ? "已暂停" : cancelled ? "已取消" : timeout ? `生成超时（${Math.round(timeoutMs / 1000)} 秒）` : (error?.message || String(error));
    const status = paused ? "paused" : cancelled ? "interrupted" : "error";
    await store.updateJob(projectId, job.id, { status, error: message, progress: null, message });
    if (activityId) await store.updateActivity(projectId, activityId, paused
      ? { status: "paused", error: null, progress: null, pausedAt: nowIso(), detail: `生成已暂停：点击「继续」可重新提交当前任务。\n\n提示词：\n${prompt}` }
      : { status, error: message, progress: null, detail: `生成失败：${message}\n\n提示词：\n${actualPrompt || prompt}` });
  } finally {
    if (runtime.jobs.get(job.id) === entry) runtime.jobs.delete(job.id);
    // 8GB 显存笔记本：单人任务结束后立刻通知桥接卸载模型，别让底模/视频模型挂着占显存。
    const base = entry.baseUrl || settingsBase(await store.readSettings().catch(() => null), kind);
    if (!runtime.jobs.size && base) {
      await fetch(`${base}/free`, { method: "POST", signal: AbortSignal.timeout(8000) })
        .then((r) => r.json())
        .then((r) => console.log(`[gpu] released after job ${job.id} -> ${r?.used_mb ?? "?"}MiB`))
        .catch(() => {});
    }
  }
}

export function startGeneration(store, projectId, options = {}) {
  const { kind = "image", targetType, targetId, prompt = "", negativePrompt = "", seed } = options;
  if (!["image", "video"].includes(kind)) throw new GenError("kind 必须是 image 或 video", "BAD_ARGS");
  if (!targetType || !targetId) throw new GenError("缺少 targetType 或 targetId", "BAD_ARGS");
  if (kind === "video" && !["shotVideo"].includes(targetType)) throw new GenError("目前仅支持为视频镜头生成视频（targetType=shotVideo）", "BAD_ARGS");
  if (kind === "image" && targetType === "shotVideo") throw new GenError("shotVideo 需要 kind=video", "BAD_ARGS");
  if (!["shotImage", "shotVideo", "characterSheet", "characterFace", "sceneRef", "comicPanel"].includes(targetType)) throw new GenError(`不支持的 targetType：${targetType}`, "BAD_TARGET");
  const jobId = newId("job");
  const artifactKey = targetType === "shotImage" ? `shot:${targetId}:image`
    : targetType === "shotVideo" ? `shot:${targetId}:video`
      : targetType === "characterSheet" ? `char:${targetId}:threeview`
        : targetType === "characterFace" ? `char:${targetId}:face`
          : targetType === "sceneRef" ? `scene:${targetId}:ref`
            : targetType === "comicPanel" ? `panel:${targetId}:image`
              : `misc:${targetId}`;
  const controller = new AbortController();
  const entry = { projectId, abort: controller, kind, baseUrl: "", jobId, promptId: null };
  // 先占位，避免面板轮询在“活动已写入、job 尚未写入”的窗口把任务误判为插件重启遗留。
  runtime.jobs.set(jobId, entry);
  // 异步部分：创建活动 + 任务，然后立即返回 jobId；面板轮询看到进度。
  const promise = (async () => {
    const project = await store.loadProject(projectId);
    const activity = await store.addActivity(projectId, {
      kind: "generation", action: `${kind}:${targetType}`, title: "", detail: "准备生成…", status: "running", progress: 0.01, targetType, targetId, jobId,
    });
    const job = {
      id: jobId, kind, targetType, targetId, artifactKey, prompt: String(prompt || ""), negativePrompt: String(negativePrompt || ""),
      status: "running", progress: 0.01, message: "准备生成…", activityId: activity.id,
      clientId: crypto.randomUUID(), createdAt: nowIso(), updatedAt: nowIso(),
    };
    if (seed !== undefined && seed !== null && String(seed).trim() !== "" && Number.isFinite(Number(seed))) job.seed = Number(seed);
    // 目标标题在真正开始时再补全，避免这里再解析一次
    try {
      const settings = await store.readSettings();
      const composed = composeTarget(project, settings, { kind, targetType, targetId, prompt, negativePrompt });
      job.title = composed.title;
      job.prompt = composed.prompt;
      job.clipPrompt = composed.coreEn || composed.prompt;
      job.negativePrompt = composed.negativePrompt || "";
      await store.addJob(projectId, job);
      await store.updateActivity(projectId, activity.id, { title: composed.title, detail: "已入队，准备生成…" });
    } catch (error) {
      if (runtime.jobs.get(jobId) === entry) runtime.jobs.delete(jobId);
      await store.updateActivity(projectId, activity.id, { status: "error", error: error?.message || String(error), detail: `生成失败：${error?.message || error}` });
      return null;
    }
    entry.baseUrl = settingsBase(await store.readSettings(), kind);
    // 不 await 执行；进度由轮询读取。
    executeJob(store, projectId, await store.loadProject(projectId).then((p) => p.jobs.find((j) => j.id === jobId)), options, controller, entry).catch(() => null);
    return jobId;
  })();
  return { jobId, promise };
}

function settingsBase(settings, kind) {
  const image = { ...DEFAULT_SETTINGS.image, ...(settings?.image ?? {}) };
  const video = { ...DEFAULT_SETTINGS.video, ...(settings?.video ?? {}) };
  return kind === "video" ? (video.baseUrl || image.baseUrl) : image.baseUrl;
}

export async function cancelGenerationJob(projectId, jobId) {
  const entry = runtime.jobs.get(jobId);
  if (!entry) return false;
  try { entry.abort.abort(); } catch { /* ignore */ }
  await interruptEntry(entry);
  return true;
}

async function interruptEntry(entry) {
  try {
    if (entry.kind === "video" || entry.baseUrl) {
      const b = base(entry.baseUrl);
      if (entry.promptId) {
        // 必须把 promptId 一起发过去：桥接按它精确标记中断。
        // 不发就别指望 Krea 2 / H3 停——它们的 job 不在桥接的 RUNNING 表里，以前的 /interrupt 对它们完全无效。
        await fetch(`${b}/interrupt`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt_id: entry.promptId }), signal: AbortSignal.timeout(5000),
        }).catch(() => {});
        await fetch(`${b}/queue`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ delete: [entry.promptId] }), signal: AbortSignal.timeout(5000),
        }).catch(() => {});
      }
    }
  } catch { /* 取消/暂停提示是尽力而为 */ }
}

/** 暂停一个运行中的生成任务（释放本地轮询并尽量中断后端）；任务记录保留为 paused，可继续。 */
export async function pauseGenerationJob(projectId, jobId) {
  const entry = runtime.jobs.get(jobId);
  if (!entry) return false;
  try { entry.abort.abort("paused"); } catch { /* ignore */ }
  await interruptEntry(entry);
  return true;
}

/** 继续最近一个被暂停的生成任务（重新提交；若设置了固定种子则沿用同一随机种子）。 */
export async function resumeGeneration(store, projectId, jobId = null) {
  const project = await store.loadProject(projectId);
  const jobs = project.jobs ?? [];
  const target = jobId ? jobs.find((j) => j.id === jobId) : [...jobs].reverse().find((j) => j.status === "paused");
  if (!target) throw new GenError("没有可继续的已暂停生成任务。", "GEN_NOT_PAUSED");
  if (target.status !== "paused") throw new GenError("该任务当前不是暂停状态，无法继续。", "GEN_NOT_PAUSED");
  if (runtime.jobs.has(target.id)) throw new GenError("该任务仍在运行中。", "GEN_BUSY");
  const controller = new AbortController();
  const entry = { projectId, abort: controller, kind: target.kind, baseUrl: "", jobId: target.id, promptId: null };
  runtime.jobs.set(target.id, entry);
  const now = nowIso();
  await store.updateJob(projectId, target.id, { status: "running", progress: 0.01, message: "已继续，准备生成…", error: null, updatedAt: now });
  if (target.activityId) await store.updateActivity(projectId, target.activityId, { status: "running", progress: 0.01, error: null, pausedAt: undefined, detail: "已继续，准备生成…" });
  entry.baseUrl = settingsBase(await store.readSettings(), target.kind);
  const fresh = await store.loadProject(projectId);
  const job = fresh.jobs?.find((j) => j.id === target.id);
  if (!job) { runtime.jobs.delete(target.id); throw new GenError("任务记录已不存在。", "BAD_ARGS"); }
  // job.prompt 已经是上一次编译出的「最终提示词」，不能再当 override 喂回 composeTarget：
  // 那样「画风锁定 / 作者补充 / 英文编译段」会整块重复嵌进新提示词，英文部分翻倍，
  // 越过 Krea 2 的 338 词安全线后人物会被整段挤掉（表现是"继续之后格子里的人没了"）。
  // 继续时按项目当前设定重编，只沿用 job.seed 与目标。
  executeJob(store, projectId, job, { prompt: "", negativePrompt: "" }, controller, entry).catch(() => null);
  return target.id;
}
