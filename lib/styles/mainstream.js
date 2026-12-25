/**
 * 主流风格清单（漫剧 / 漫画）
 *
 * 用途：把“34 种内置画风”收敛成现在 AI 漫剧、AI 漫画真正在用的十来种主力风格。
 * 每一档都必须同时具备四样东西，缺一样就会出现“选了风格却不出对应画面”：
 *   1. 本地真实管线（见 style-recipes.js 的 4 条）；
 *   2. 该风格手写的英文基本提示词（媒材 / 线稿 / 上色 / 材质 / 光线 / 色板 / 构图）；
 *   3. 该风格专属的负向词（防止被通用管线拉回“漂亮但不对”）；
 *   4. 明确定位（漫剧=动态短剧画面，漫画=画格叙事画面）。
 *
 * 本清单按国内 AI 漫剧、AI 漫画的实际生产惯例整理：
 *   漫剧主力：国漫 3D 玄幻、国漫 3D 都市、国漫 2D 古风、日系赛璐璐、韩漫彩漫、写实漫剧、国风暗黑悬疑；
 *   漫画主力：日漫黑白网点、韩漫条漫、国漫热血少年、港漫硬派墨水、厚涂插画漫。
 */

/** 已下线（用户明确不要的玩偶/体素/积木一类）。仍可按 id 读取，避免旧项目打不开，但不再出现在画风库里。 */
export const RETIRED_STYLE_IDS = ["style-plush", "style-voxel-pixel-3d", "style-lego-brick"];

const S = (o) => ({ suffix: "", description: "", keywords: [], ...o });

export const MAINSTREAM_PRESETS = [
  /* ---------------- 漫剧 ---------------- */
  S({
    id: "style-traditional-guofeng-3d",
    name: "国漫3D·玄幻仙侠",
    track: "漫剧",
    major: "动漫",
    mid: "国漫3D风格",
    recipe: "h3refcg",
    keywords: ["国漫3D", "玄幻", "仙侠", "漫剧", "donghua 3d"],
    description: "国产 3D 动画剧集的主流质感：雕刻感五官、层次分明的古装、体积雾与轮廓光。",
    prompt: "国产三维动画剧集质感，玄幻仙侠世界观，雕刻感立体五官与飘逸古装，布料分层、玉饰与护腕细节清晰，石阶山门与剑光特效，体积雾与强轮廓光，青玉、鎏金与深红配色，电影级十六比九构图。",
    promptEn: "Chinese 3d donghua render, xianxia wuxia world, sculpted handsome faces, layered hanfu with brocade and leather bracers, ornate jade ornaments, stone terraces and sword-light, dramatic rim light with volumetric mist, celadon gold and deep crimson palette, cinematic 16:9 framing",
    baseEn: "Chinese 3d donghua render, xianxia wuxia world, sculpted handsome faces, layered hanfu with brocade and leather bracers, ornate jade ornaments, stone terraces and sword-light, dramatic rim light with volumetric mist, celadon gold and deep crimson palette, cinematic 16:9 framing",
    negative: "flat 2d anime, western cartoon, modern streetwear, plastic toy look, chibi, text, watermark",
  }),
  S({
    id: "style-3d-game-realistic",
    name: "国漫3D·都市现代",
    track: "漫剧",
    major: "动漫",
    mid: "3D游戏CG",
    recipe: "h3refcg",
    keywords: ["国漫3D", "都市", "现代", "漫剧", "urban 3d"],
    description: "都市题材漫剧主力：玻璃幕墙与霓虹反光、通勤正装与针织质感，皮肤有细节但不脏。",
    prompt: "国漫三维都市题材剧集质感，现代城市夜景，玻璃幕墙与霓虹反光，正装与针织面料质感清晰，皮肤带自然细微纹理，柔和主光加霓虹轮廓光，青蓝与暖琥珀对比色，浅景深电影感构图。",
    promptEn: "stylized 3d Chinese urban drama render, modern city night, glass and neon reflections, tailored coats and knitwear, natural skin with subtle pores, soft key light with practical neon rim, teal and warm amber palette, shallow depth of field",
    baseEn: "stylized 3d Chinese urban drama render, modern city night, glass and neon reflections, tailored coats and knitwear, natural skin with subtle pores, soft key light with practical neon rim, teal and warm amber palette, shallow depth of field",
    negative: "flat 2d anime, cel shading only, western comic, historical costume, plastic doll skin, text, watermark",
  }),
  S({
    id: "style-xianxia-guoman-2d",
    name: "国漫2D·古风仙侠",
    track: "漫剧",
    major: "动漫",
    mid: "国漫2D风格",
    recipe: "refa2d_flat",
    keywords: ["国漫2D", "古风", "仙侠", "漫剧", "guoman 2d"],
    description: "二维国风漫剧主力：干净有力的线稿、赛璐璐双层阴影、云海与山峦的写意背景。",
    prompt: "国风二维漫剧，仙侠题材，干净有力的线稿，古装层叠与纹样细节，赛璐璐双层阴影与清晰阴影边，手绘云海山峦背景，柔光高光与飘逸衣袂，唯美仙气。",
    promptEn: "Chinese 2d donghua, xianxia, clean confident ink lineart, layered hanfu with pattern detail, two-tone cel shading with crisp shadow edge, painted cloud sea and mountain backdrop, soft glow highlights, wuxia silhouettes",
    baseEn: "Chinese 2d donghua, xianxia, clean confident ink lineart, layered hanfu with pattern detail, two-tone cel shading with crisp shadow edge, painted cloud sea and mountain backdrop, soft glow highlights, wuxia silhouettes",
    negative: "3d render, cgi, photograph, realistic skin, painterly blur, text, watermark",
  }),
  S({
    id: "style-cel-anime-eva",
    name: "日系赛璐璐动画",
    track: "漫剧",
    major: "动漫",
    mid: "日漫2D风格（可大量填充）",
    recipe: "refa2d_flat",
    keywords: ["日系", "赛璐璐", "动画", "漫剧", "cel anime"],
    description: "日式电视动画质感：统一描边、平涂双色阴影、手绘赛璐璐的轻微颜料纹理。",
    prompt: "日式电视赛璐璐动画质感，统一粗细的描边，平涂双色阴影，手绘赛璐璐的轻微颜料与纸张纹理，复古电视动画配色，戏剧性逆光与镜头光晕，动画关键帧构图。",
    promptEn: "traditional Japanese cel anime, bold uniform outline, flat two-tone shadow, hand-painted cel texture, limited retro TV palette, dramatic backlight and lens flare, anime key-frame composition",
    baseEn: "traditional Japanese cel anime, bold uniform outline, flat two-tone shadow, hand-painted cel texture, limited retro TV palette, dramatic backlight and lens flare, anime key-frame composition",
    negative: "3d render, photorealistic, soft airbrush gradient, painterly, western cartoon, text, watermark",
  }),
  S({
    id: "style-cn-color-webtoon",
    name: "彩漫条漫·喷枪渐变",
    track: "漫画",
    major: "动漫",
    mid: "韩漫2D风格",
    recipe: "refa2d",
    keywords: ["彩漫", "条漫", "全彩", "国漫彩漫", "喷枪渐变", "软描线", "webtoon color"],
    description: "彩漫条漫绘柄：细而柔和的深棕描线、喷枪渐变上色与顺滑过渡（非硬边平涂）、半透明粉白肌肤配暖红阴影与水光高光、紧身布料高光、细长成熟眼配浓密上睫毛与渐变虹膜星点高光，成人丰满比例，明亮干净配色。",
    prompt: "彩色条漫绘柄，细而柔和的深棕描线（不要粗黑硬边），喷枪渐变上色、顺滑过渡，没有硬边平涂块面；半透明粉白肌肤、暖红阴影、皮肤水光高光，紧身布料上有高光与褶皱；细长成熟的眼形、浓密上睫毛、渐变虹膜带星点高光，水润微张红唇，淡腮红；成人丰满比例，明亮干净的粉彩配色，画面通透。",
    promptEn: "soft anime illustration in full color, thin soft dark brown lineart instead of thick hard black outline, airbrush gradient shading with smooth painterly blending, no flat cel shading blocks, pale translucent skin with warm reddish shadow and glossy skin highlight, glossy fabric highlight and folds on skin-tight clothing, slender mature eyes with heavy upper lashes and gradient iris with sparkle highlights, glossy parted lips, soft blush, adult curvy proportions, bright clean pastel palette, transparent luminous rendering",
    baseEn: "soft anime illustration in full color, thin soft dark brown lineart instead of thick hard black outline, airbrush gradient shading with smooth painterly blending, no flat cel shading blocks, pale translucent skin with warm reddish shadow and glossy skin highlight, glossy fabric highlight and folds on skin-tight clothing, slender mature eyes with heavy upper lashes and gradient iris with sparkle highlights, glossy parted lips, soft blush, adult curvy proportions, bright clean pastel palette, transparent luminous rendering",
    negative: "black and white, monochrome, greyscale, flat cel shading, thick black outline, muddy color, gritty texture, 3d render, photorealistic, turtleneck, text, watermark",
  }),
  S({
    id: "style-jp-color-manga",
    name: "日漫彩漫·描线渐变",
    track: "漫画",
    major: "动漫",
    mid: "日漫2D风格（可大量填充）",
    recipe: "refa2d",
    keywords: ["日漫", "彩漫", "描线", "渐变上色", "color manga"],
    description: "日式彩漫绘柄：细而干净的柔和描线、彩色渐变上色，成熟日漫五官（细长眼、不幼态），头发成束分缕，全彩不是黑白。",
    prompt: "日式彩色漫画绘柄，细而干净的柔和描线，全彩渐变上色，成熟日漫五官（细长眼、成熟脸、不是幼态大眼），头发成束分缕，冷暖色对比，电影化光影。",
    promptEn: "japanese anime illustration in full color, thin clean line with soft contour, colorful gradient shading instead of flat blocks, mature anime face with slender narrow eyes, hair in clustered strands, warm and cool color contrast, cinematic lighting",
    baseEn: "japanese anime illustration in full color, thin clean line with soft contour, colorful gradient shading instead of flat blocks, mature anime face with slender narrow eyes, hair in clustered strands, warm and cool color contrast, cinematic lighting",
    negative: "black and white, monochrome, greyscale, screentone only, flat cel animation, 3d render, photorealistic, photograph, western comic, text, watermark",
  }),
  S({
    id: "style-jp-watercolor-manga",
    name: "日漫淡彩·水彩",
    track: "漫画",
    major: "动漫",
    mid: "日漫2D风格（可大量填充）",
    recipe: "refa2d",
    keywords: ["日漫", "水彩", "淡彩", "轻小说", "watercolor manga"],
    description: "日式水彩淡彩：细柔墨线加水彩晕染、纸纹可见，日漫五官，全彩空气感配色。",
    prompt: "日式水彩淡彩动画插画，细而柔的线，透明水彩晕染，纸纹可见，日漫五官，空气感全彩配色，边缘柔和。",
    promptEn: "japanese watercolor anime illustration in full color, soft thin pencil line, translucent watercolor wash with bleeding pigment edges, visible cold press paper texture, mature anime face with slender eyes, airy pastel color palette, delicate soft edges, gentle bloom where colors meet",
    baseEn: "japanese watercolor anime illustration in full color, soft thin pencil line, translucent watercolor wash with bleeding pigment edges, visible cold press paper texture, mature anime face with slender eyes, airy pastel color palette, delicate soft edges, gentle bloom where colors meet",
    negative: "black and white, monochrome, greyscale, heavy black lineart, flat cel animation, 3d render, photorealistic, thick oil impasto, text, watermark",
  }),
  S({
    id: "style-jp-painterly-illust",
    name: "日系厚涂插画",
    track: "漫画",
    major: "动漫",
    mid: "日漫2D风格（可大量填充）",
    recipe: "refa2d",
    keywords: ["日系", "厚涂", "插画", "轻小说", "彩插", "painterly anime"],
    description: "日系动漫全彩绘柄：无描边，渐变与笔触塑造体积，画成熟女性而不是幼态脸，皮肤通透，全彩氛围。",
    prompt: "日系动漫全彩绘柄，不要描边，用渐变与笔触塑造体积而不是平涂色块，画成熟女性面部（细长窄眼、五官精致），头发成束，皮肤通透，轮廓光，全彩电影配色。",
    promptEn: "japanese anime illustration in full color, mature anime woman face with narrow slit eyes and refined features, adult proportions, no chibi and no moe, painted gradient shading with no flat color blocks, hair drawn in clean clumps, luminous skin, soft rim light, vivid cinematic color palette",
    baseEn: "japanese anime illustration in full color, mature anime woman face with narrow slit eyes and refined features, adult proportions, no chibi and no moe, painted gradient shading with no flat color blocks, hair drawn in clean clumps, luminous skin, soft rim light, vivid cinematic color palette",
    negative: "black and white, monochrome, greyscale, thick black lineart, flat cel animation, 3d render, photorealistic, photograph, plastic skin, text, watermark",
  }),
  S({
    id: "style-korean-webtoon-idol",
    name: "韩漫彩漫·都市偶像",
    track: "漫剧",
    major: "动漫",
    mid: "韩漫2D风格",
    recipe: "refa2d_flat",
    keywords: ["韩漫", "条漫", "偶像", "漫剧", "webtoon"],
    description: "韩式彩漫质感：喷枪般的柔光皮肤、发丝高光、粉紫与薄荷渐变，竖屏剧感。",
    prompt: "韩式网络漫画彩漫质感，柔和喷枪皮肤与发丝高光，纤细线条与偶像系比例，时尚日常造型，粉紫、薄荷与暖白渐变背景，轻柔光晕，竖屏剧集构图。",
    promptEn: "Korean webtoon color art, soft airbrushed skin, glossy hair with specular highlights, slim stylish fashion, pastel gradient background with bokeh, gentle glow, vertical drama framing",
    baseEn: "Korean webtoon color art, soft airbrushed skin, glossy hair with specular highlights, slim stylish fashion, pastel gradient background with bokeh, gentle glow, vertical drama framing",
    negative: "3d render, rough sketch, hard black ink blocking, gritty grime, western comic, text, watermark",
  }),
  S({
    id: "style-eastern-xianxia",
    name: "写实漫剧·真人质感",
    track: "漫剧",
    major: "写实",
    mid: "奇幻/神话/魔幻现实",
    recipe: "refb3d",
    keywords: ["写实", "真人", "漫剧", "photoreal drama"],
    description: "真人短剧质感：真实皮肤毛孔与发丝、真实面料纹理、实景光位与电影颗粒。",
    prompt: "真人电影级剧照质感，中国演员面孔，真实皮肤纹理与细发丝，面料织纹与褶皱真实，实景光位与自然反弹光，八十五毫米浅景深，低饱和青玉与暮金调色，轻微胶片颗粒。",
    promptEn: "photoreal cinematic still, Chinese drama cast, natural skin texture with pores and fine hair, real fabric weave, practical location lighting, shallow 85mm depth, muted jade and dusk amber grade, film grain",
    baseEn: "photoreal cinematic still, Chinese drama cast, natural skin texture with pores and fine hair, real fabric weave, practical location lighting, shallow 85mm depth, muted jade and dusk amber grade, film grain",
    negative: "anime, cartoon, cel shading, 3d render, plastic skin, illustration, painting, text, watermark",
  }),
  S({
    id: "style-mobile-oriental-dark",
    name: "国风暗黑·悬疑",
    track: "漫剧",
    major: "动漫",
    mid: "3D游戏CG",
    recipe: "h3refcg",
    keywords: ["暗黑", "悬疑", "国风", "漫剧", "oriental dark"],
    description: "国风暗黑悬疑漫剧：黑漆与旧金、雨夜石阶、单冷月光与浓雾，压暗的高对比。",
    prompt: "国风暗黑悬疑剧集质感，黑漆与斑驳旧金，雨夜石阶与湿润反光，单一冷月光配浓雾，墨黑阴影与朱砂点缀，高对比惊悚氛围，压暗的电影级构图。",
    promptEn: "mobile game cinematic, oriental dark mystery, lacquer black and tarnished gold, rain-soaked stone, single cold moonlight with heavy fog, ink black shadows and cinnabar accent, high contrast thriller mood",
    baseEn: "mobile game cinematic, oriental dark mystery, lacquer black and tarnished gold, rain-soaked stone, single cold moonlight with heavy fog, ink black shadows and cinnabar accent, high contrast thriller mood",
    negative: "bright pastel, cute cartoon, flat daylight, comedy tone, plastic toy look, text, watermark",
  }),

  /* ---------------- 漫画 ---------------- */
  S({
    id: "style-manga-bw",
    name: "日漫黑白网点漫画",
    track: "漫画",
    major: "动漫",
    mid: "日漫2D风格（可大量填充）",
    recipe: "refa2d_flat",
    keywords: ["黑白", "网点", "漫画", "manga", "screentone"],
    description: "黑白日漫主力：纯净墨线、网点阴影、交叉排线，纯黑块与速度线，全画面单色。",
    prompt: "日式黑白漫画画格，纯净墨线描边，网点纸阴影与交叉排线，纯黑色块压实暗部，速度线与集中线做动势，全画面单色，无任何彩色。",
    promptEn: "black and white Japanese manga panel, crisp ink lineart, screentone dot shading, cross hatching for shadow, high contrast pure black fills, dynamic speed lines, monochrome only, no color",
    baseEn: "black and white Japanese manga panel, crisp ink lineart, screentone dot shading, cross hatching for shadow, high contrast pure black fills, dynamic speed lines, monochrome only, no color",
    negative: "full color, colored palette, painting, 3d render, photograph, soft airbrush gradient, text, watermark",
  }),
  S({
    id: "style-korean-webtoon-realism",
    name: "韩漫条漫·硬派都市",
    track: "漫画",
    major: "动漫",
    mid: "韩漫2D风格",
    recipe: "refa2d_flat",
    keywords: ["韩漫", "条漫", "硬派", "格斗", "webtoon action"],
    description: "韩式条漫的动作分支：半写实人体、硬边墨色阴影、速度拖影与冷峻都市背景。",
    prompt: "韩式条漫动作画格，半写实人体结构，硬边墨色阴影，速度拖影与冲击线，冷峻都市背景，冷钢与低饱和配色，适合纵向滚动的竖构图。",
    promptEn: "Korean webtoon action panel, semi-realistic anatomy, hard ink shading with sharp shadows, motion smear and impact lines, gritty urban background, cold steel and desaturated palette, vertical scrolling composition",
    baseEn: "Korean webtoon action panel, semi-realistic anatomy, hard ink shading with sharp shadows, motion smear and impact lines, gritty urban background, cold steel and desaturated palette, vertical scrolling composition",
    negative: "soft airbrush, pastel gradient, cute idol face, 3d render, watercolor, text, watermark",
  }),
  S({
    id: "style-guoman-shonen",
    name: "国漫热血少年彩漫",
    track: "漫画",
    major: "动漫",
    mid: "国漫2D风格",
    recipe: "refa2d_flat",
    keywords: ["国漫", "热血", "少年", "彩漫", "shonen manhua"],
    description: "国漫少年热血分支：提按变化的线稿、高饱和色、集中线、强透视与气场特效。",
    prompt: "国漫少年热血彩漫画格，提按变化的带锋线稿，高饱和明快配色，放射状集中线与速度线，强透视缩短，气场与能量特效发光，剪影清晰，斜向动态构图。",
    promptEn: "Chinese shonen manhua panel, energetic lineart with tapering strokes, vivid saturated color, radial speed lines, strong foreshortening, glowing aura effects, clear character silhouette, dynamic diagonal staging",
    baseEn: "Chinese shonen manhua panel, energetic lineart with tapering strokes, vivid saturated color, radial speed lines, strong foreshortening, glowing aura effects, clear character silhouette, dynamic diagonal staging",
    negative: "3d render, muted desaturated palette, static symmetrical framing, soft airbrush, photograph, text, watermark",
  }),
  S({
    id: "style-hardcore-ink-2d",
    name: "港漫硬派墨水",
    track: "漫画",
    major: "动漫",
    mid: "国漫2D风格",
    recipe: "refc_dark2d",
    keywords: ["港漫", "硬派", "墨水", "格斗", "hong kong comic"],
    description: "港式武打漫画：浓重黑墨、枯笔纹理、极限明暗、墨点飞溅与低角度硬构图。",
    prompt: "港式武打漫画画格，浓重黑墨压形，枯笔飞白纹理，极限明暗对比，墨点与动作拖痕飞溅，少量彩色点缀，肌肉结构结实，低角度仰拍硬构图。",
    promptEn: "Hong Kong martial arts comic, heavy black brush inking, dry brush texture, extreme contrast chiaroscuro, ink splatter and motion streaks, minimal color accents, muscular anatomy, dramatic low angle",
    baseEn: "Hong Kong martial arts comic, heavy black brush inking, dry brush texture, extreme contrast chiaroscuro, ink splatter and motion streaks, minimal color accents, muscular anatomy, dramatic low angle",
    negative: "pastel, soft gradient, cute anime, 3d render, bright daylight, watercolor wash, text, watermark",
  }),
  S({
    id: "style-impasto-painterly",
    name: "厚涂插画漫",
    track: "漫画",
    major: "动漫",
    mid: "数字绘画",
    recipe: "refa2d_flat",
    keywords: ["厚涂", "插画", "漫画", "impasto", "painterly"],
    description: "厚涂叙事插画：可见笔触堆叠、雕塑感明暗、油画级色彩与画布纹理。",
    prompt: "厚涂叙事插画漫，可见的堆叠笔触，雕塑感的明暗塑形，浓郁油画色彩，画布纹理与颗粒，边缘处理有绘画性，单光源戏剧性人物布光。",
    promptEn: "impasto digital painting comic art, thick visible brush strokes, sculpted light and shadow, rich oil color, canvas texture, painterly edges, dramatic single-light portrait staging",
    baseEn: "impasto digital painting comic art, thick visible brush strokes, palette-knife ridges, sculpted light and shadow, rich oil color, oil-on-canvas grain, painterly edges, dramatic single-light portrait staging",
    negative: "flat cel shading, clean vector lineart, 3d render, photograph, screentone, text, watermark",
  }),
];

const BY_ID = new Map(MAINSTREAM_PRESETS.map((p) => [p.id, p]));

/** 按 id 或 style 对象取主流规格；不是主流风格返回 null。 */
export function mainstreamSpec(idOrStyle) {
  if (!idOrStyle) return null;
  const id = typeof idOrStyle === "string" ? idOrStyle : idOrStyle.presetId || "";
  return BY_ID.get(String(id).trim()) || null;
}

export function isRetiredStyle(id) {
  return RETIRED_STYLE_IDS.includes(String(id || "").trim());
}

export function mainstreamIds() {
  return MAINSTREAM_PRESETS.map((p) => p.id);
}

/** 主流清单的“漫剧/漫画”分组，供界面与文档使用。 */
export function mainstreamByTrack() {
  return {
    漫剧: MAINSTREAM_PRESETS.filter((p) => p.track === "漫剧").map((p) => ({ id: p.id, name: p.name, recipe: p.recipe })),
    漫画: MAINSTREAM_PRESETS.filter((p) => p.track === "漫画").map((p) => ({ id: p.id, name: p.name, recipe: p.recipe })),
  };
}

/** 库里没有的新预设（黑白日漫、国漫热血少年），供 styles.js 合并进内置库。 */
export function libraryEntriesMissingFrom(libraryIds = []) {
  return MAINSTREAM_PRESETS.filter((p) => !libraryIds.includes(p.id)).map((p) => ({
    id: p.id, name: p.name, major: p.major, mid: p.mid,
    keywords: Array.isArray(p.keywords) ? p.keywords.join(", ") : p.keywords,
    description: p.description, prompt: p.prompt, promptEn: p.promptEn, suffix: p.suffix || "",
  }));
}
