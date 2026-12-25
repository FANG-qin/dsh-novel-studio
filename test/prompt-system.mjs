/**
 * 提示词系统 / 画风管线 / 一致性 / 气泡 的独立验收测试。
 * 只跑纯函数，不依赖 DSH 会话与本地模型，可在 CI 里秒过。
 */
import assert from "node:assert/strict";
import { resolveStyleRecipe, styleBaseEn, styleExtraNegative, recipeKeys } from "../lib/style-recipes.js";
import { styleSplit } from "../lib/style-world-split.js";
import { compileVisual, normalizeSpec } from "../lib/prompt-compiler.js";
import { mergeSequence, mergeComicPages, panelsMissingBubbles } from "../lib/ai.js";
import { composeTarget } from "../lib/generation.js";

const STYLE_IDS = [
  "style-eastern-xianxia", "style-traditional-guofeng-3d", "style-hardcore-wasteland-3d", "style-aaa-game-realism",
  "style-unreal-engine-military", "style-arnold-dark-fantasy", "style-mobile-oriental-dark", "style-cel-shaded-next-gen",
  "style-guofeng-cartoon-3d", "style-otome-3d", "style-plush", "style-voxel-pixel-3d", "style-3d-game-realistic",
  "style-3d-game-anime", "style-claymation", "style-low-poly", "style-lego-brick", "style-shanghai-ink-animation",
  "style-xianxia-guoman-2d", "style-otome-2d", "style-cel-anime-eva", "style-retro-anime", "style-demon-slayer",
  "style-jujutsu-kaisen", "style-bleach", "style-makoto-shinkai", "style-korean-webtoon-idol", "style-korean-webtoon-realism",
  "style-modern-illustration", "style-2d-realism", "style-mosaic", "style-impasto-painterly", "style-hardcore-ink-2d",
  "style-neo-chinese-ink-2d",
];

// 1) 34 种画风全部落到真实存在的管线，且每种都有手写基本提示词
{
  const keys = recipeKeys();
  const bases = new Map();
  for (const id of STYLE_IDS) {
    const recipe = resolveStyleRecipe({ presetId: id, name: id });
    assert.ok(keys.includes(recipe.key), `${id} 未映射到已知管线：${recipe.key}`);
    assert.ok(recipe.trigger, `${id} 缺少英文触发词`);
    const base = styleBaseEn({ presetId: id });
    assert.ok(base && base.length > 60, `${id} 基本提示词为空或过短`);
    bases.set(id, base);
  }
  // 基本提示词必须“一种风格一张脸”，不能退化成同一段通用文案
  assert.ok(new Set(bases.values()).size === STYLE_IDS.length, "存在重复的画风基本提示词");
  // 骨相特殊的风格要有额外负向词
  assert.ok(styleExtraNegative({ presetId: "style-voxel-pixel-3d" }).includes("smooth"));
  assert.equal(styleExtraNegative({ presetId: "style-guofeng-cartoon-3d" }), "");
}

// 1b) 主流清单：漫剧 7 + 漫画 5，各自绑定真实管线、手写基本提示词与专属负向词
{
  const { MAINSTREAM_PRESETS, mainstreamSpec, isRetiredStyle } = await import("../lib/style-mainstream.js");
  // 清单可以持续扩充，只要求不低于基线的 12 条（漫剧 7 + 漫画 5），且每档字段齐全
  assert.ok(MAINSTREAM_PRESETS.length >= 12, `主流清单应至少 12 条，实际 ${MAINSTREAM_PRESETS.length}`);
  assert.ok(MAINSTREAM_PRESETS.filter((p) => p.track === "漫剧").length >= 7, "漫剧应至少 7 条");
  assert.ok(MAINSTREAM_PRESETS.filter((p) => p.track === "漫画").length >= 5, "漫画应至少 5 条");
  for (const p of MAINSTREAM_PRESETS) {
    assert.ok(["漫剧", "漫画"].includes(p.track), `${p.id} track 非法：${p.track}`);
    assert.ok(p.name && p.name.length <= 12, `${p.id} 名字缺失或过长`);
  }
  const keys = recipeKeys();
  const bases = new Set();
  const names = new Set();
  for (const p of MAINSTREAM_PRESETS) {
    const recipe = resolveStyleRecipe({ presetId: p.id, name: p.name });
    assert.equal(recipe.key, p.recipe, `${p.id} 管线与清单不一致`);
    assert.ok(keys.includes(recipe.key), `${p.id} 管线不存在`);
    assert.ok(recipe.trigger && recipe.negative, `${p.id} 触发词或同族负向词缺失`);
    assert.ok(p.baseEn.split(/\s+/).length >= 25, `${p.id} 基本提示词过短`);
    assert.ok(p.negative && p.negative.length > 20, `${p.id} 缺少专属负向词`);
    // 画风拆成「画法词 styleEn + 世界词 worldEn」后，基本提示词只出画法词（画法词才是任何题材都成立的风格）
    const split = styleSplit(p.id);
    assert.ok(split && split.styleEn, `${p.id} 缺少只描述画法的 styleEn`);
    assert.ok(!/(hanfu|wuxia|xianxia|cloud sea|palace robe|ancient costume)/i.test(split.styleEn), `${p.id} 画法词里仍混着世界内容`);
    assert.equal(styleBaseEn({ presetId: p.id }), split.styleEn, `${p.id} 未优先使用主流基本提示词`);
    assert.equal(styleExtraNegative({ presetId: p.id }), p.negative, `${p.id} 未优先使用主流负向词`);
    bases.add(p.baseEn); names.add(p.name);
    assert.ok(mainstreamSpec(p.id) && mainstreamSpec({ presetId: p.id }), `${p.id} 无法命中主流规格`);
  }
  assert.equal(bases.size, MAINSTREAM_PRESETS.length, "主流基本提示词存在重复");
  assert.equal(names.size, MAINSTREAM_PRESETS.length, "主流风格名存在重复");
  // 黑白漫画必须把彩色类词写进负向词，否则会被彩漫拉走
  assert.ok(mainstreamSpec("style-manga-bw").negative.includes("full color"), "黑白漫画缺少去彩色负向词");
  // 已下线的玩偶/体素/积木不再出现在画风库，但仍能按 id 解析，旧项目不会炸
  for (const id of ["style-plush", "style-voxel-pixel-3d", "style-lego-brick"]) {
    assert.ok(isRetiredStyle(id), `${id} 应标记为已下线`);
    assert.ok(resolveStyleRecipe({ presetId: id }).trigger, `${id} 下线后仍须可解析`);
  }
  // 列表默认只出主流，显式 includeAll 才放出旧版
  const styleLib = await import("../lib/styles.js");
  const main = await styleLib.listStyleSummaries();
  const { MAINSTREAM_PRESETS: presetsForCount } = await import("../lib/style-mainstream.js");
  assert.equal(main.library.length, presetsForCount.length, `默认画风库应只列主流 ${presetsForCount.length} 条，实际 ${main.library.length}`);
  assert.ok(main.library.every((s) => s.track === "漫剧" || s.track === "漫画"), "默认列表缺少用途字段");
  const all = await styleLib.listStyleSummaries({ includeAll: true });
  assert.ok(all.library.length > presetsForCount.length, "includeAll 应放出旧版风格");
  assert.ok(!all.library.some((s) => isRetiredStyle(s.id)), "已下线风格不应再出现在任何列表");
  // 世界词门控：同一个「国漫2D」预设，现代题材不许出现汉服/云海，古风题材才许出现
  const modern = compileVisual({ style: { presetId: "style-xianxia-guoman-2d" }, characters: [], scene: { cueEn: "office lobby at 2am, elevator doors, polished floor" } });
  assert.ok(!/(hanfu|cloud sea|xianxia world)/i.test(modern.en), "现代题材仍被追加了仙侠世界词");
  const period = compileVisual({ style: { presetId: "style-xianxia-guoman-2d" }, characters: [], scene: { cueEn: "stone terrace above the sea of clouds, ancient mountain sect" } });
  assert.ok(/hanfu/.test(period.en), "古风题材丢失了世界词（汉服应保留）");
  // 黑发角色必须补发色防护，否则会被环境光染绿/紫
  const hair = compileVisual({ style: { presetId: "style-korean-webtoon-realism" }, characters: [{ name: "苏黎", lookEn: "long black hair, black shirt" }], scene: { cueEn: "office lobby" } });
  assert.ok(/no green or purple tint/i.test(hair.en), "黑发角色缺少发色防护");
  // 有布光/调色时固定补「单一光源、不要彩色轮廓光」
  const lit = compileVisual({ style: { presetId: "style-korean-webtoon-realism" }, characters: [], scene: { cueEn: "office lobby" }, spec: { light: { en: "cold white emergency light" }, palette: { en: "deep green, blood red" } } });
  assert.ok(/no colored rim light/i.test(lit.en), "布光段缺少彩色轮廓光防护");
  // 新增的两个预设必须能被 getStyleById 解析（否则锁定后生成会打不开）
  for (const id of ["style-manga-bw", "style-guoman-shonen"]) {
    const st = await styleLib.getStyleById(id);
    assert.ok(st && st.promptEn && st.prompt, `${id} 未进入内置库`);
  }
}

// 2) 编译器：风格触发词 + 基本提示词 + spec 全部进入英文段，且长度可控
{
  const style = { presetId: "style-xianxia-guoman-2d", name: "古风仙侠2D", promptEn: "这是一段不该被直接信任的超长中文式英文文案" };
  const characters = [{ id: "c1", name: "林夏", lookEn: "young Chinese woman, oval face, long black hair, grey trench coat" }];
  const scene = { id: "s1", name: "天台", cueEn: "rooftop at rainy night, wet concrete, neon signs" };
  const spec = normalizeSpec({
    subject: "林夏｜Lin Xia standing alone",
    action: "回头｜turning her head",
    expression: "压着情绪｜suppressed emotion",
    camera: "中景 平视｜medium shot, eye level",
    light: "冷色霓虹侧光｜cold neon side light",
    palette: "冷蓝与灰｜cold blue and grey",
    props: "积水与铁栏｜puddles, metal railing",
    mood: "等待｜waiting",
  });
  const { en, zh, recipe } = compileVisual({ style, characters, scene, spec });
  assert.equal(recipe.key, "refa2d_flat");
  assert.ok(en.includes(recipe.trigger), "英文段缺少管线触发词");
  assert.ok(en.includes("Chinese 2d donghua"), "英文段没有使用手写的基本提示词");
  assert.ok(en.includes("Lin Xia standing alone") && en.includes("cold neon side light"), "spec 未进入英文段");
  assert.ok(en.includes("no speech bubbles"), "漫画提示词必须明确排除气泡文字");
  const words = en.split(/\s+/).length;
  assert.ok(words <= 400, `英文段过长：${words} 词`);
  assert.ok(zh.length <= 420, `中文段过长：${zh.length} 字`);
  // 机位必须排在人物锚点之前：实测 SDXL 优先满足句首名词，道具/人物在前会把构图钉死
  // 注意不能写 "camera:" 标签——SDXL 会把 camera 这个词直接画成一台实物相机
  assert.ok(!en.includes("camera:"), "英文段不能出现 camera: 标签，否则会画出实物相机");
  const camIdx = en.indexOf("medium shot");
  const anchorIdx = en.indexOf("young Chinese woman");
  assert.ok(camIdx >= 0 && anchorIdx > camIdx, "机位应排在人物锚点之前");
  // 道具最多 2 项，且不能出现在机位之前
  const many = normalizeSpec({
    subject: "A Tang at the alley mouth",
    camera: "close-up, high angle",
    props: "brush, cinnabar dish, door planks, lantern, paper figure",
  });
  const p = compileVisual({ style, characters, scene, spec: many });
  assert.ok(p.en.indexOf("props:") > p.en.indexOf("camera:"), "道具段不能早于机位");
  const propSeg = (p.en.split("props: ")[1] || "").split(/mood:|single coherent frame/)[0];
  const propItems = propSeg.split(",").map((s) => s.trim()).filter(Boolean).length;
  assert.ok(propItems <= 2, `道具项数应压到 2 项，实际 ${propItems}：${propSeg}`);
  // 姿态词：中文动作里的“蹲/跪/背对”必须换成带权重的关节短语，贴在人物锚点后面，
  // 否则出图永远是“站着”（实测 17 号写“蹲在门口”，画出来是站着）。
  const crouch = compileVisual({
    style, characters, scene,
    spec: normalizeSpec({
      subject: "阿棠蹲在门口｜A Tang at the doorway",
      action: "抬头看向巷子深处｜looking into the alley",
      camera: "中近景 平视｜medium close shot, eye level",
    }),
  });
  assert.ok(crouch.en.includes("crouching low"), "蹲姿没有被编译成关节短语");
  assert.ok(crouch.en.includes(":1.45"), "姿态短语应带权重");
  const crouchIdx = crouch.en.indexOf("crouching low");
  const subjIdx = crouch.en.indexOf("A Tang at the doorway");
  assert.ok(crouchIdx > crouch.en.indexOf("young Chinese woman") && crouchIdx < subjIdx, "姿态应紧跟人物锚点、早于主体描述");
  assert.ok(crouch.zh.includes("蹲"), "中文段也要说明姿态");
}

// 3) 稳定合并：重跑 AI 不能换掉已有 id，否则 artifact 会全部失联
{
  const oldShots = [{ id: "shot-a", title: "旧标题", visualPrompt: "旧提示词" }];
  const nextShots = [{ title: "新标题", spec: { subject: "x" } }];
  const merged = mergeSequence(oldShots, nextShots, ["title", "spec"]);
  assert.equal(merged[0].id, "shot-a", "合并后镜头 id 被换掉");
  assert.equal(merged[0].title, "新标题");
  assert.equal(merged[0].visualPrompt, "旧提示词", "未声明合并的字段不应被覆盖");

  const oldPages = [{ id: "page-1", pageNo: 1, layout: "2x2", panels: [{ id: "pn-1", title: "旧" }] }];
  const nextPages = [{ pageNo: 1, layout: "2x2", panels: [{ title: "新", bubbles: [] }] }];
  const pages = mergeComicPages(oldPages, nextPages);
  assert.equal(pages[0].id, "page-1");
  assert.equal(pages[0].panels[0].id, "pn-1", "合并后画格 id 被换掉");
}

// 4) 缺气泡能被准确识别（“AI 补气泡”只补这些格）
{
  const content = {
    comic: { pages: [{ id: "p1", panels: [{ id: "a", bubbles: [{ text: "有台词" }] }, { id: "b", bubbles: [] }, { id: "c", bubbles: [{ text: "" }] }] }] },
  };
  const missing = panelsMissingBubbles(content).map((p) => p.id);
  assert.deepEqual(missing, ["b", "c"]);
}

// 5) 生成端：画格必须带风格管线 key、固定种子与风格负向词
{
  const project = {
    id: "proj_test",
    content: {
      format: "comic",
      style: { presetId: "style-xianxia-guoman-2d", name: "古风仙侠2D", prompt: "国风2D", promptEn: "", suffix: "", width: 1024, height: 1024 },
      characters: [{ id: "c1", name: "林夏", role: "主角", appearanceText: "黑长直，灰色风衣", lookEn: "young Chinese woman, long black hair, grey trench coat" }],
      scenes: [{ id: "s1", name: "天台", location: "天台", timeOfDay: "雨夜", weather: "雨", cueZh: "雨夜天台，积水反光", cueEn: "rooftop at rainy night, wet reflective floor" }],
      shots: [],
      comic: { pages: [{ id: "p1", pageNo: 1, layout: "2x2", panels: [{ id: "pn1", title: "回头", characters: ["c1"], sceneId: "s1", shotSize: "中景", camera: "平视", action: "", spec: null, bubbles: [] }] }] },
      consistency: { seed: null, useFaceRef: true, version: 1 },
    },
    artifacts: {},
  };
  const settings = { image: { width: 1024, height: 1024, negativePrompt: "lowres" }, video: {} };
  const a = composeTarget(project, settings, { kind: "image", targetType: "comicPanel", targetId: "pn1" });
  const b = composeTarget(project, settings, { kind: "image", targetType: "comicPanel", targetId: "pn1" });
  assert.equal(a.model, "refa2d_flat", "画格没有带画风管线 key");
  assert.ok(a.prompt.includes("Chinese 2d donghua"), "画格英文段缺触发词或基本提示词");
  assert.ok(a.prompt.includes("【SDXL ENGLISH PROMPT】"), "缺少英文段标记");
  assert.ok(a.negativePrompt.includes("lowres"), "用户负向词被丢掉");
  assert.ok(a.negativePrompt.includes("halo") && a.negativePrompt.includes("sticker"), "崩坏防护词没进负向词（脸烧白/描边光晕会复发）");
  assert.ok(!/[\u3400-\u9fff]/.test(a.negativePrompt), "负向词里混进了中文（英文 CLIP 会编码成噪声，长出电路/符箓纹理）");
  assert.ok(a.prompt.includes("solo, one person only"), "单人目标缺 solo 正向词，画格会复制成双胞胎");
  assert.equal(a.seed, b.seed, "固定种子不稳定，同一画格会换脸");
  assert.ok(Number.isFinite(a.seed) && a.seed > 0);
  // 人物与场景锚点一定要进英文段，否则跨格必漂移
  assert.ok(a.prompt.includes("young Chinese woman"), "人物锚点未进入英文段");
  assert.ok(a.prompt.includes("rooftop at rainy night"), "场景锚点未进入英文段");
}

// 6) 肖像参考单独成为一种生成目标
{
  const project = {
    id: "proj_face",
    content: {
      format: "comic", style: { presetId: "style-eastern-xianxia", name: "写实东方仙侠", prompt: "", promptEn: "", width: 1024, height: 1024 },
      characters: [{ id: "c1", name: "林夏", appearanceText: "黑长直，灰色风衣", lookEn: "young Chinese woman, long black hair" }],
      scenes: [], shots: [], comic: { pages: [] }, consistency: { seed: 7 },
    },
    artifacts: {},
  };
  const r = composeTarget(project, { image: {}, video: {} }, { kind: "image", targetType: "characterFace", targetId: "c1" });
  assert.equal(r.width, 832);
  assert.equal(r.height, 1216);
  assert.ok(r.prompt.includes("portrait"), "肖像目标缺少英文肖像规范");
  assert.equal(r.model, "refb3d", "写实仙侠应走半写实管线");
  assert.equal(r.seed, 7);
}

// 7) 参考通道与强度：两个防变化组件（IP-Adapter / ControlNet）必须被正确选择与分档
{
  const mk = (artifacts) => ({
    id: "proj_ref",
    content: {
      format: "comic",
      style: { presetId: "style-manga-bw", name: "日漫黑白网点漫画", prompt: "", promptEn: "", width: 1024, height: 1024 },
      characters: [{ id: "c1", name: "林夏", lookEn: "young Chinese woman, long black hair" }],
      scenes: [{ id: "s1", name: "天台", cueEn: "rooftop at night" }],
      shots: [],
      comic: { pages: [{ id: "p1", pageNo: 1, layout: "1x2", panels: [{ id: "pn1", title: "回头", characters: ["c1"], sceneId: "s1", bubbles: [] }] }] },
      consistency: { seed: null, useFaceRef: true, version: 1 },
    },
    artifacts,
  });
  const settings = { image: { width: 1024, height: 1024 }, video: {} };
  const dual = { image: { width: 1024, height: 1024, dualRef: true }, video: {} };
  // 默认（8GB 安全策略）：有人物就只走 IP-Adapter-Face，不喂空镜底稿（实测会把人挤成柱子边一条）
  const both = composeTarget(mk({
    "char:c1:face": { asset: "assets/face.png" },
    "scene:s1:ref": { asset: "assets/scene.png" },
  }), settings, { kind: "image", targetType: "comicPanel", targetId: "pn1" });
  assert.equal(both.refChannel, "img2img", `Krea 2 无 IP-Adapter，参考通道应标 img2img：${both.refChannel}`);
  assert.equal(both.ipScale, 0.38);
  assert.equal(both.controlScale, 0.5);
  assert.equal(both.initAsset, null, "有人的画格不该拿空镜当底稿");
  // 打开 dualRef（显存充裕）：脸走 IP-Face，场景走 ControlNet-Depth（0.35，只锁空间不锁姿态）
  const dualBoth = composeTarget(mk({
    "char:c1:face": { asset: "assets/face.png" },
    "scene:s1:ref": { asset: "assets/scene.png" },
  }), dual, { kind: "image", targetType: "comicPanel", targetId: "pn1" });
  assert.equal(dualBoth.refChannel, "img2img", `Krea 2 走图生图，不该出现 cn-depth：${dualBoth.refChannel}`);
  assert.equal(dualBoth.controlScale, 0.35, "场景 depth 强度应压到 0.35，否则会锁死人物站位");
  assert.equal(dualBoth.initAsset, null);
  // 只有场景参考（画格里没有人物）：场景图当 img2img 底稿，不加载 ControlNet
  const sceneOnly = composeTarget(mk({ "scene:s1:ref": { asset: "assets/scene.png" } }), settings, { kind: "image", targetType: "comicPanel", targetId: "pn1" });
  assert.equal(sceneOnly.refChannel, "init-scene");
  assert.equal(sceneOnly.initDenoise, 0.45);
  assert.equal(sceneOnly.initAsset, "assets/scene.png");
  // 只有三视图：退回三视图 IP-Adapter（0.40）
  const sheet = composeTarget(mk({ "char:c1:threeview": { asset: "assets/sheet.png" } }), settings, { kind: "image", targetType: "comicPanel", targetId: "pn1" });
  assert.equal(sheet.refChannel, "img2img");
  assert.equal(sheet.ipScale, 0.40);
  // 什么参考都没有：纯文生图，不乱开控制
  const none = composeTarget(mk({}), settings, { kind: "image", targetType: "comicPanel", targetId: "pn1" });
  assert.equal(none.refChannel, "text-only");
  // LoRA 权重：画格/镜头降到 0.4，三视图吃满（否则 LoRA 会把画面拉成整页漫画/左右分栏/三视图）
  assert.equal(none.loraWeight, 0, "纯平涂底模不挂 LoRA，权重应为 0");
  const faceTarget = composeTarget(mk({}), settings, { kind: "image", targetType: "characterFace", targetId: "c1" });
  assert.equal(faceTarget.loraWeight, 0, "纯平涂底模锁脸肖像也不挂 LoRA，靠 IP-Adapter 锁脸");
  const sheetTarget = composeTarget({
    ...mk({}), content: { ...mk({}).content, style: { presetId: "style-traditional-guofeng-3d", name: "国漫3D·玄幻仙侠", prompt: "", promptEn: "" } },
  }, settings, { kind: "image", targetType: "characterSheet", targetId: "c1" });
  assert.equal(sheetTarget.loraWeight, 1.0, "三视图应吃满 LoRA 权重");
  assert.equal(sheetTarget.model, "h3refcg");
}

console.log("PROMPT SYSTEM OK");


