/**
 * 画风 → 本地模型管线（style recipe）。
 *
 * 本机现在有 5 条真实可跑的管线（由本地生成桥接端按 resolve_style 解析）：
 *   - refa2d_flat：animagine-xl-3.1 纯动漫 SDXL 底模，真 2D 平涂（2D 画风默认走这条）
 *   - h3refcg   ：sd3d-anime + h3ref_v1 LoRA，3D CG 半写实国风
 *   - refb3d    ：realvisxl-v4 底模，半写实/摄影感
 *   - refa2d    ：sd3d-anime + refa2d LoRA，旧 2D 国风漫画插画（三渲二底，平涂不彻底）
 *   - refc_dark2d：sd3d-anime + refc2d LoRA，2D 暗黑国风漫画
 * 以前插件只把中文画风描述塞进提示词，桥接端拿不到任何触发词，34 种画风全部落到默认 3D CG 管线，
 * 于是“选了什么风格，出来都一样”。这里把 34 种画风收敛到这几条管线，并补齐该管线真正能听懂的
 * 英文触发词、风格修饰与反向词，让“选风格”真的改变画面。
 */

import { styleSplit } from "./world-split.js";

import { mainstreamSpec } from "./mainstream.js";

const RECIPES = {
  refa2d_flat: {
    key: "refa2d_flat",
    label: "国漫彩漫·条漫（柔和赛璐璐）",
    // 对齐用户参考图：柔和渐变阴影 + 细描线 + 发丝高光带 + 亮部 bloom，不是硬边平涂
    trigger: "chinese webtoon comic panel, soft cel shading with smooth gradient transitions, delicate fine dark lineart, glossy highlight bands on hair, soft bloom on bright areas",
    negative: "3d render, cgi, octane render, unreal engine, blender render, photograph, realistic skin, subsurface scattering, plastic skin, glossy plastic, waxy skin, doll face, over-smoothed, airbrushed blur, volumetric haze, toy figure, hard thick black outline, flat two tone blocking, screentone dots, crosshatching, neon rim light, cyan pink rim glow, color fringing, oversaturated magenta, rainbow gradient, blush lines, heavy red cheeks, face flush, kawaii expression",
  },
  h3refcg: {
    key: "h3refcg",
    label: "3D CG 半写实国风",
    trigger: "h3refcg, 3d cg render, physically based shading",
    negative: "flat 2d anime, cel shading only, screentone, lineart sketch, watercolor, low poly",
  },
  refb3d: {
    key: "refb3d",
    label: "半写实摄影/古风漫剧",
    trigger: "refb3d, cinematic photograph, 35mm film still",
    negative: "anime, cartoon, cel shading, 3d render, plastic doll skin, toy, illustration, painting",
  },
  refa2d: {
    key: "refa2d",
    label: "2D 漫画插画（中性底，画风由预设决定）",
    // 以前这里写死 "chinese 2d comic illustration, clean bold lineart, flat cel shading"，
    // 且排在提示词最前，任何 2D 预设都会被压成"中式粗线平涂"——选日漫也出不来日漫。
    // 改成只表达媒介的中性触发词，具体绘柄交给各预设自己的 baseEn。
    trigger: "refa2d, 2d illustration, full color",
    negative: "3d render, cgi, octane render, blender render, photograph, realistic skin, plastic, volumetric haze",
  },
  refc_dark2d: {
    key: "refc_dark2d",
    label: "2D 暗黑国风漫画",
    trigger: "refc_dark2d, dark chinese comic, heavy ink shadows, high contrast chiaroscuro",
    negative: "pastel, bright soft colors, 3d render, cgi, photograph, flat cute anime, chibi",
  },
  u_anime_cel: {
    key: "u_anime_cel",
    family: "2d",
    label: "自选1·2D赛璐璐动漫",
    trigger: "2D anime manga illustration, cel shading",
    negative: "3d render, cgi, octane render, blender render, photograph, realistic skin, painterly, thick paint, blurry, lowres, text, watermark",
  },
  u_xpl_v2: {
    key: "u_xpl_v2",
    family: "2d",
    label: "自选2·2D漫画xpl_v2",
    trigger: "xpl_anime",
    negative: "3d render, cgi, octane render, blender render, photograph, realistic skin, pubic hair, censored, mosaic, child, loli, blurry, lowres, text, watermark",
  },
  u_anime_painterly: {
    key: "u_anime_painterly",
    family: "2d",
    label: "自选3·2D厚涂动漫",
    trigger: "2D anime illustration, painterly",
    negative: "3d render, cgi, octane render, blender render, photograph, realistic skin, cel shading hard flat, blurry, lowres, text, watermark",
  },
  u_cn_guofeng: {
    key: "u_cn_guofeng",
    family: "2d",
    label: "自选5·国风仙侠2D",
    trigger: "Chinese guofeng xianxia illustration",
    negative: "3d render, cgi, octane render, blender render, photograph, realistic skin, western cartoon, western face, blurry, lowres, text, watermark",
  },
  u_3d_guoman: {
    key: "u_3d_guoman",
    family: "3d",
    label: "自选6·3D CG国漫",
    trigger: "3D CG Chinese animation, comic manhua style",
    negative: "flat 2d anime, cel shading only, screentone, lineart sketch, watercolor, low poly, blurry, lowres, text, watermark",
  },
};

/** 34 种内置画风 → 管线。显式表，避免关键词误判。 */
const STYLE_RECIPE = {
  "style-eastern-xianxia": "refb3d",

  "style-traditional-guofeng-3d": "h3refcg",
  "style-hardcore-wasteland-3d": "h3refcg",
  "style-aaa-game-realism": "h3refcg",
  "style-unreal-engine-military": "h3refcg",
  "style-arnold-dark-fantasy": "h3refcg",
  "style-mobile-oriental-dark": "h3refcg",
  "style-cel-shaded-next-gen": "h3refcg",
  "style-guofeng-cartoon-3d": "h3refcg",
  "style-otome-3d": "h3refcg",
  "style-plush": "h3refcg",
  "style-voxel-pixel-3d": "h3refcg",
  "style-3d-game-realistic": "h3refcg",
  "style-3d-game-anime": "h3refcg",
  "style-claymation": "h3refcg",
  "style-low-poly": "h3refcg",
  "style-lego-brick": "h3refcg",

  "style-shanghai-ink-animation": "refa2d_flat",
  "style-xianxia-guoman-2d": "refa2d_flat",
  "style-otome-2d": "refa2d_flat",
  "style-cel-anime-eva": "refa2d_flat",
  "style-retro-anime": "refa2d_flat",
  "style-demon-slayer": "refa2d_flat",
  "style-makoto-shinkai": "refa2d_flat",
  "style-korean-webtoon-idol": "refa2d_flat",
  "style-modern-illustration": "refa2d_flat",
  "style-2d-realism": "refa2d_flat",
  "style-impasto-painterly": "refa2d_flat",
  "style-mosaic": "refa2d_flat",
  "style-guoman-shonen": "refa2d_flat",
  "style-manga-bw": "refa2d_flat",
  "style-korean-webtoon-realism": "refa2d_flat",

  "style-hardcore-ink-2d": "refc_dark2d",
  "style-neo-chinese-ink-2d": "refc_dark2d",
  "style-jujutsu-kaisen": "refc_dark2d",
  "style-bleach": "refc_dark2d",

  "custom_uc_anime_cel": "u_anime_cel",
  "custom_uc_xpl_v2": "u_xpl_v2",
  "custom_uc_anime_painterly": "u_anime_painterly",
  "custom_uc_cn_guofeng": "u_cn_guofeng",
  "custom_uc_3d_guoman": "u_3d_guoman",
};

const DARK_WORDS = ["暗黑", "硬核", "灵体", "黑帮", "异能", "dark", "noir", "gothic"];const TWO_D_WORDS = ["水墨", "2d", "2D", "漫画", "日漫", "韩漫", "插画", "厚涂", "手绘", "赛璐璐", "拼贴", "马赛克", "写实绘画", "动画"];
const THREE_D_WORDS = ["3d", "3D", "cg", "CG", "游戏", "玩偶", "黏土", "积木", "体素", "低多边形", "三渲二", "定格"];
const PHOTO_WORDS = ["写实", "照片", "实拍", "摄影", "电影感写实"];

function textOf(style) {
  return [
    style?.presetId, style?.name, style?.category, style?.prompt, style?.promptEn,
    Array.isArray(style?.tags) ? style.tags.join(" ") : style?.tags,
  ].filter(Boolean).map(String).join(" ").toLowerCase();
}

/**
 * 解析项目画风应使用的本地管线。
 * @returns {{key:string,label:string,trigger:string,negative:string,family:string}}
 */
export function resolveStyleRecipe(style) {
  const id = String(style?.presetId || "").trim();
  // 主流清单优先：这十来种是漫剧/漫画真正在用的，管线由清单写死，不参与关键词猜测。
  const ms = mainstreamSpec(id);
  let key = ms?.recipe || STYLE_RECIPE[id] || "";
  const text = textOf(style);
  if (!key) {
    const isDark = DARK_WORDS.some((w) => text.includes(w.toLowerCase()));
    const is2d = TWO_D_WORDS.some((w) => text.includes(w.toLowerCase()));
    const is3d = THREE_D_WORDS.some((w) => text.includes(w.toLowerCase()));
    const isPhoto = PHOTO_WORDS.some((w) => text.includes(w.toLowerCase()));
    if (is3d) key = "h3refcg";
    else if (is2d && isDark) key = "refc_dark2d";
    else if (is2d) key = "refa2d";
    else if (isPhoto) key = "refb3d";
    else key = "h3refcg";
  }
  const recipe = RECIPES[key] || RECIPES.h3refcg;
  return {
    ...recipe,
    family: recipe.family || (key === "refb3d" ? "photo" : key === "h3refcg" ? "3d" : "2d"),
  };
}

export function styleRecipeLabel(style) {
  return resolveStyleRecipe(style).label;
}

export function recipeKeys() {
  return Object.keys(RECIPES);
}

/**
 * 各管线的 LoRA 权重。三条 LoRA 都是“内容偏置”模型（实测：h3ref 会画三视图+相机，
 * refa2d 会画整页漫画+伪文字气泡，refc 会画港漫格斗海报），权重 1.0 时提示词说不动。
 * 所以：三视图/肖像这类“正是它训练目标”的目标用满权重，叙事镜头/画格降到半权。
 */
export const LORA_WEIGHT = { refa2d_flat: 0, h3refcg: 0.4, refa2d: 0.4, refc_dark2d: 0.45, refb3d: 0, u_anime_cel: 0, u_xpl_v2: 0.8, u_anime_painterly: 0, u_cn_guofeng: 0, u_3d_guoman: 0 };

/** 用纯动漫底模的管线：LoRA 一盖上去就会把平涂拉回三渲二，所以这些管线一律不挂 LoRA。 */
const NO_LORA_KEYS = new Set(["refa2d_flat", "refb3d", "u_anime_cel", "u_anime_painterly", "u_cn_guofeng", "u_3d_guoman"]);

/**
 * 版式负向词：漫画 LoRA 和“漫画”这个词本身都会把单格画成整页分栏/双联/拼贴，
 * 而插件是靠画布自己排版的，一张图必须是一整格单幅画面。所有图片任务统一带上。
 */
export const LAYOUT_NEGATIVE = "split screen, two panels, multiple panels, panel borders, page layout, manga page, comic page spread, diptych, collage, multiple frames, gutter, side-by-side comparison";

/**
 * 崩坏防护负向词（必须常驻，且优先级最高）。
 * 实测（纸人巷 20 号对照）：脸烧白、头部描边光晕、人物像贴纸、结构错位，这四类崩坏
 * 就是靠这组词压住的；一旦被别的负向词挤掉，同一张图立刻出现电路/符箓状伪纹理。
 * 只写英文：SDXL 的文本编码器对中文负向词会编码成噪声（24B 实测出现伪汉字牌与电路纹）。
 */
export const CRASH_GUARD_NEGATIVE = "lowres, blurry, jpeg artifacts, bad anatomy, deformed face, extra fingers, extra limbs, halo, outline, glow outline behind subject, sticker, overexposed, blown out highlights, flat shading, plastic skin, glossy skin, waxy skin, doll face, over-smoothed, airbrushed, gibberish text, random glyphs, pseudo-kanji, printed letters, engraved ornament, kimono, yukata, obi sash, rim light, colored rim light, magenta rim light, neon glow, split lighting, hair color fringing, green hair, teal hair, purple hair, chromatic aberration, exaggerated thighs, cropped head, head out of frame, multiple views, character sheet, turnaround sheet, bare midriff, bare shoulders, speech balloon, thought bubble, text box, letterbox, picture frame, black bars, beige border, matted artwork, cute moe face, big round eyes, childlike proportions, noodle limbs";

export function styleLoraWeight(key, targetType) {
  if (NO_LORA_KEYS.has(key)) return 0;
  const w = LORA_WEIGHT[key] ?? 0.5;
  // 三视图要吃风格（人物设定表需要画风统一）；但单人脸部特写不能吃满权重——
  // 实测 refa2d 1.0 会把肖像画成“半身像踩在彩色云上”的插画，脸也不像本人，锁脸靠 IP-Adapter 就够了。
  if (targetType === "characterSheet") return 1.0;
  if (targetType === "characterFace") return 0.35;
  return w;
}

/**
 * 每种画风的“基本提示词”：不看库里原来的长文案，直接按风格本身的媒材、线稿、上色、
 * 材质、光线与色板重写。基本提示词可以长——它才是决定画面长什么样的那一段。
 */
const STYLE_BASE_EN = {
  "style-eastern-xianxia": "photoreal cinematic still, ancient Chinese xianxia world, natural skin texture with visible pores, layered silk and linen with fine weave, stone and bronze surfaces, drifting mist, warm rim light against cool ambient, jade green and dusk amber palette, 85mm shallow depth of field",
  "style-traditional-guofeng-3d": "stylized 3d cg render, Chinese wuxia, sculpted stylized faces, layered hanfu with visible seams and brocade, leather bracers, wood and tile architecture, dramatic side key light, floating dust motes, muted celadon and rust palette",
  "style-hardcore-wasteland-3d": "gritty 3d cg, post-apocalyptic wasteland, weathered metal plating, torn canvas, rust and sand grain, harsh overhead sun, ash haze, desaturated ochre and gunmetal palette",
  "style-aaa-game-realism": "high-end game cinematic render, hyper-detailed PBR materials, subsurface skin, fabric micro-weave, wet specular highlights, physically accurate bounce light, teal and orange grade, anamorphic depth of field",
  "style-unreal-engine-military": "real-time engine render, modern battlefield, ballistic helmet, plate carrier, scratched gunmetal, smoke and sparks, hard directional sunlight through dust, cold steel palette",
  "style-arnold-dark-fantasy": "dark fantasy cg render, gothic stone, cracked armor, dim candle and moonlight, volumetric god rays through fog, deep umber and blood-red accents, high contrast chiaroscuro",
  "style-mobile-oriental-dark": "mobile game cg, oriental dark fantasy, ornate lacquer and tarnished gold, flowing black silk, heavy fog, single cold moon light, ink black and cinnabar palette, stylized rim lighting",
  "style-cel-shaded-next-gen": "cel-shaded 3d, anime open world, clean two-tone shading with crisp shadow edge, stylized hair strands, painted sky gradient, bright ambient bounce, saturated sky blue and grass green",
  "style-guofeng-cartoon-3d": "cartoon 3d, rounded friendly proportions, soft clay-like surfaces, simplified Chinese costume shapes, pastel palette, soft global illumination, gentle rim light",
  "style-otome-3d": "stylized 3d otome render, idealized handsome face, glossy hair highlights, tailored costume with fine trim, soft studio key with warm fill, clean pastel background, sparkle accents",
  "style-plush": "3d plush toy render, fluffy fiber fur with visible strands, embroidered features, felt and cotton textures, soft studio light, pastel candy palette, macro depth of field",
  "style-voxel-pixel-3d": "voxel art, blocky cubic volumes, limited eight-color palette, hard pixel edges, visible cube stepping, crisp directional light, no smooth gradients",
  "style-3d-game-realistic": "realistic game render, film-like lighting, detailed cloth and skin, environmental storytelling props, natural lens vignette, muted cinematic grade",
  "style-3d-game-anime": "anime game 3d render, stylized shader, crisp hair cards, bright saturated color, soft bloom, clean rim light, playful composition",
  "style-claymation": "stop-motion clay, handmade plasticine texture with fingerprints, slightly uneven sculpt, miniature set, warm tungsten key light, matte earthy palette",
  "style-low-poly": "low poly 3d, faceted flat-shaded planes, minimal geometry, strong color blocking, crisp triangle edges, simple gradient sky, ambient occlusion",
  "style-lego-brick": "lego brick model, glossy ABS plastic, visible studs and seams, miniature diorama, bright even studio light, primary color palette, macro lens",
  "style-shanghai-ink-animation": "traditional Chinese ink animation, wet brush washes, sumi gradients, paper grain, sparse line work, large negative space, monochrome ink with one vermilion accent",
  "style-xianxia-guoman-2d": "Chinese 2d comic, xianxia, clean confident lineart, layered hanfu with pattern detail, two-tone cel shading, painted cloud and mountain background, soft glow highlights",
  "style-otome-2d": "2d otome illustration, delicate lineart, glossy eyes with gradient iris, flowing hair strands, soft blush, floral screentone background, pastel pink and cream palette",
  "style-hardcore-ink-2d": "hardcore ink action comic, heavy black brush strokes, dry-brush texture, extreme contrast, ink splatter motion, minimal color, dynamic diagonal composition",
  "style-neo-chinese-ink-2d": "neo-Chinese 2d comic, refined ink lineart, muted mineral pigments, gold leaf accents, decorative lattice patterns, misty layered depth",
  "style-cel-anime-eva": "traditional cel anime, hand-painted cels, bold outline, flat two-tone shadow, slight paint texture, retro TV color, dramatic backlight",
  "style-retro-anime": "retro 80s anime, grainy film look, halftone shading, warm faded colors, dramatic speed lines, hand-inked outlines",
  "style-demon-slayer": "shonen battle anime, dynamic sword action, flowing effect lines, vivid gradient sky, sharp highlights, strong foreshortening, ukiyo-e wave motifs",
  "style-jujutsu-kaisen": "dark supernatural battle anime, rough sketchy linework, heavy black shadow, cursed-energy glow, distorted motion, desaturated palette with acid green accent",
  "style-bleach": "stylish spirit battle anime, ultra-clean lineart, high contrast black, sharp angular shapes, dramatic white flash, cool cyan accent",
  "style-makoto-shinkai": "Shinkai-style anime, hyper-detailed sky with sun rays and cloud layers, city rooftop, lens flare, saturated blue and warm orange, glossy reflective surfaces, quiet mood",
  "style-korean-webtoon-idol": "Korean webtoon, soft airbrushed shading, idealized idol face, glossy hair, pastel gradient background, subtle glow, vertical composition",
  "style-korean-webtoon-realism": "Korean webtoon action, semi-realistic anatomy, hard ink shading, motion smear, gritty urban background, cold steel palette",
  "style-modern-illustration": "modern editorial illustration, confident shapes, limited palette, textured brush edges, clear silhouette, subtle grain, poster-like composition",
  "style-2d-realism": "2d realistic painting, accurate anatomy and perspective, soft blended skin tones, detailed fabric folds, natural window light, muted realistic palette",
  "style-mosaic": "mosaic collage, square tile fragments, grout lines, mixed material pieces, bold color blocks, flat graphic composition",
  "style-impasto-painterly": "impasto digital painting, thick visible brush strokes, sculpted light and shadow, rich oil color, canvas texture, expressive edges",
};

/** 某些风格的骨相必须靠负向词守住，否则会被通用管线拉回“漂亮但不对”的样子。 */
const STYLE_EXTRA_NEGATIVE = {
  "style-voxel-pixel-3d": "realistic anatomy, smooth gradient, painting, photograph, organic curves",
  "style-lego-brick": "realistic human, organic curves, painting, photograph, soft cloth",
  "style-plush": "human skin, realistic face, hard surface, photograph",
  "style-mosaic": "smooth gradient, photorealistic, 3d render, soft blending",
  "style-shanghai-ink-animation": "color photo, 3d render, saturated colors, heavy black fill",
  "style-cel-anime-eva": "3d render, photorealistic, soft airbrush, painterly",
  "style-2d-realism": "anime eyes, cel shading, 3d render, outlined cartoon",
  "style-makoto-shinkai": "3d render, dark horror tone, muted gray, sketch lineart",
};

/** 取该画风的基本提示词：优先「只描述画法」的 styleEn，其次主流清单，最后才用库里保存的英文长文。 */
export function styleBaseEn(style) {
  const split = styleSplit(style);
  if (split?.styleEn) return split.styleEn;
  const ms = mainstreamSpec(style);
  if (ms?.baseEn) return ms.baseEn;
  const id = String(style?.presetId || "").trim();
  if (STYLE_BASE_EN[id]) return STYLE_BASE_EN[id];
  const matched = styleLibraryIdByName(String(style?.name || "").trim());
  if (matched && STYLE_BASE_EN[matched]) return STYLE_BASE_EN[matched];
  return String(style?.promptEn || "").trim();
}

/** 该画风自带的「世界词」（朝代/服饰/背景母题）。现代题材由编译层整段丢弃。 */
export function styleWorldEn(style) {
  const split = styleSplit(style);
  return split?.worldEn || "";
}

export function styleExtraNegative(style) {
  const ms = mainstreamSpec(style);
  if (ms?.negative) return ms.negative;
  const id = String(style?.presetId || "").trim();
  return STYLE_EXTRA_NEGATIVE[id] || "";
}

/* 名称 → id 的小表，供没带 presetId 的历史画风回退匹配。 */
const NAME_TO_ID = {
  "写实东方仙侠": "style-eastern-xianxia",
  "国风武侠3D": "style-traditional-guofeng-3d",
  "硬核废土3D": "style-hardcore-wasteland-3d",
  "写实游戏CG": "style-aaa-game-realism",
  "硬核战场实时渲染": "style-unreal-engine-military",
  "暗黑奇幻游戏CG": "style-arnold-dark-fantasy",
  "东方暗黑手游": "style-mobile-oriental-dark",
  "三渲二开放世界": "style-cel-shaded-next-gen",
  "国风卡通3D": "style-guofeng-cartoon-3d",
  "3D乙女美型": "style-otome-3d",
  "毛绒玩偶3D": "style-plush",
  "体素像素3D": "style-voxel-pixel-3d",
  "拟真叙事游戏实机": "style-3d-game-realistic",
  "二次元游戏实机": "style-3d-game-anime",
  "黏土定格动画": "style-claymation",
  "低多边形": "style-low-poly",
  "积木玩具": "style-lego-brick",
  "水墨传统动画": "style-shanghai-ink-animation",
  "古风仙侠2D": "style-xianxia-guoman-2d",
  "2D乙女": "style-otome-2d",
  "硬核水墨动作2D": "style-hardcore-ink-2d",
  "新中式国漫2D": "style-neo-chinese-ink-2d",
  "传统赛璐璐手绘": "style-cel-anime-eva",
  "复古日漫": "style-retro-anime",
  "热血和风战斗日漫": "style-demon-slayer",
  "暗黑异能战斗日漫": "style-jujutsu-kaisen",
  "潮酷灵体战斗日漫": "style-bleach",
  "唯美天空都市动画": "style-makoto-shinkai",
  "韩漫唯美偶像": "style-korean-webtoon-idol",
  "韩漫硬派格斗": "style-korean-webtoon-realism",
  "商业叙事插画": "style-modern-illustration",
  "二维写实绘画": "style-2d-realism",
  "马赛克拼贴": "style-mosaic",
  "厚涂插画": "style-impasto-painterly",
};

function styleLibraryIdByName(name) {
  if (!name) return "";
  return NAME_TO_ID[name] || "";
}
