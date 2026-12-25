/**
 * Krea 2 BBOX 出图内核（替换 SDXL diffusers 管线）
 *
 * 为什么换：本机两条 SDXL 底模（sd3d-anime 三渲二油腻脸、realvisxl 摄影真人）都不合
 * 国产漫画的要求，而 12 条主流预设最终全落在同一个底模上，「选风格不出对应画风」。
 * Krea 2 Turbo BBOX 是漫画页微调模型，画风由提示词的 @ 行决定 —— 实测同场景同 seed
 * 只改 @ 行，可以出干净彩漫 / 黑白网点 / 港漫重墨三套完全不同的画面。
 *
 * 本文件的职责：
 *   1. 12 条预设 → 一句手写的 @ 行画法档（不信任库里的长文案）；
 *   2. 把 SDXL 词堆清洗成 Krea 2 能听懂的自然语言（去 LoRA 触发词、去权重括号）；
 *   3. 组装 Krea 2 的 DSL（首行整页一句话 / @ 画法 / ~ 场景 / p 画格）；
 *   4. 尺寸吸附到真机验证过的档位（768×1024、896×896 求全身站姿必崩）。
 */

/**
 * 12 条主流预设的 @ 行画法档。key 是 MAINSTREAM_PRESETS 的 id。
 *
 * 三条改写铁律（2026-12-23 真机单变量对照结论，勿再回退）：
 *   1. 只写画法/媒材/调色，不写服饰。写 hanfu 会套汉元素腰带、写 tailored coat 会套大衣，
 *      服饰必须交给 p 行，否则「选风格」会连带改掉人物造型。
 *   2. 颜色词只写 grade/grading，不写 accent。写 "blood red accent"、"teal and warm amber"
 *      会被直接渲成彩色轮廓光，在大腿和脚背留下红/青斑块（02、07 实测）。
 *   3. 每条都补 no lettering。热血少年档会自己画黄色拟声字块，黑白档会自绘假文字。
 */
export const KREA2_AT = {
  // ---- 漫剧 ----
  "style-traditional-guofeng-3d":
    "Chinese 3d donghua render, sculpted handsome faces, volumetric haze, dramatic rim light, celadon gold and deep crimson grade, painted background in the same 3d style; 3D animation keyframe, no lettering",
  "style-3d-game-realistic":
    "stylized 3d urban drama render, soft cool rim light, glass reflections, muted teal and warm amber grade, painted background in the same 3d style; 3D game cinematic still, no lettering",
  "style-xianxia-guoman-2d":
    "clean confident ink line art, two tone cel shading with crisp shadow edge, soft glow highlights, painted background in the same flat cel style; Chinese 2d donghua illustration, no lettering",
  "style-cel-anime-eva":
    "bold uniform outline, flat two tone cel shadow, hand painted cel texture, limited retro TV palette, lens flare; traditional Japanese cel anime keyframe, no lettering",
  "style-korean-webtoon-idol":
    "thin delicate line art, soft airbrushed skin, glossy hair with specular highlights, pastel gradient background, gentle bloom; Korean webtoon color illustration, no lettering",
  "style-eastern-xianxia":
    "cinematic photograph, 35mm lens, natural skin texture with visible pores, soft practical light, shallow depth of field, film grain; live action film still, no lettering",
  "style-mobile-oriental-dark":
    "heavy ink shadows, high contrast chiaroscuro, cold desaturated palette, fog and one hard spotlight, painted background in the same ink style; dark oriental comic illustration, no lettering",
  // ---- 漫画 ----
  "style-manga-bw":
    "high contrast pure black ink line art, screentone dot shading, solid black fills, no color at all, hatching on fabric; monochrome manga panel, no lettering",
  "style-korean-webtoon-realism":
    "semi realistic Korean webtoon art, crisp thin outlines, gradient shading with soft edges, muted cinematic palette, background drawn in the same webtoon style; vertical webtoon panel, no lettering",
  "style-guoman-shonen":
    "dynamic Chinese shonen comic art, bold energetic line art, clean flat color blocks with no gradient, strong diagonal composition, glossy highlights on hair, painted background in the same flat style; action comic panel, no lettering",
  "style-hardcore-ink-2d":
    "heavy brush ink outlines, hard edged shadow blocks, restrained two color palette of deep red and black, dramatic rim light, rough paper texture; Hong Kong manhua ink illustration, no lettering",
  "style-impasto-painterly":
    "thick impasto brush strokes, visible paint ridges, painterly color blending, soft lost edges, rich muted palette; painterly illustration, no lettering",
};

/** 没有命中预设时的兜底画法：保持中性，不往任何一种画风上带。 */
export const KREA2_AT_DEFAULT =
  "clean line art, flat colors, restrained palette, one practical light source; comic illustration";

/** 预设 → @ 行。允许传 presetId 或 {presetId} 对象。 */
export function krea2At(styleOrId) {
  const id = typeof styleOrId === "string" ? styleOrId : String(styleOrId?.presetId || "");
  return KREA2_AT[id] || KREA2_AT_DEFAULT;
}

/**
 * 按项目里存的画风对象取 @ 行。
 * 现实情况：老项目的 presetId 可能是空、或者是 custom_xxx 这种自定义 id，不能指望它命中表；
 * 所以再加一层「按中文风格名 + 关键词」的映射，保证「界面上选了什么风格」真的落到对应画法。
 */
const NAME_RULES = [
  [/(黑白|网点|manga|screentone)/i, "style-manga-bw"],
  [/(港漫|墨水|硬派墨|ink manhua)/i, "style-hardcore-ink-2d"],
  [/(厚涂|impasto|painterly)/i, "style-impasto-painterly"],
  [/(暗黑|悬疑|灵异|noir|dark)/i, "style-mobile-oriental-dark"],
  [/(韩漫|韩式|webtoon)/i, "style-korean-webtoon-realism"],
  [/(写实|真人|摄影|剧情片|实拍|photoreal)/i, "style-eastern-xianxia"],
  [/(日系|日漫|赛璐璐|cel ?anime|cel shading)/i, "style-cel-anime-eva"],
  [/(热血|少年|shonen)/i, "style-guoman-shonen"],
  [/(古风|仙侠|国风2d|国漫2d)/i, "style-xianxia-guoman-2d"],
];

export function krea2AtForStyle(style) {
  const id = String(style?.presetId || "").trim();
  if (KREA2_AT[id]) return KREA2_AT[id];
  // custom_h3refcg_3d 这类自定义 id 里也带着管线信息，先按名字判，再看 id。
  // 3D 必须最先判：3D 项目的描述里常带「三维动画/半写实」，会让日系、写实两条规则误命中。
  const text = [style?.name, style?.category, style?.description, style?.prompt, id].filter(Boolean).join(" ").toLowerCase();
  if (/(3d|cg|三维|三渲二|游戏|donghua render)/.test(text)) {
    return /(都市|现代|城市|urban)/.test(text) ? KREA2_AT["style-3d-game-realistic"] : KREA2_AT["style-traditional-guofeng-3d"];
  }
  for (const [re, key] of NAME_RULES) if (re.test(text)) return KREA2_AT[key];
  return KREA2_AT_DEFAULT;
}

/** SDXL 词堆里的东西，Krea 2 看不懂或者会被画出来，必须清洗。 */
const SDXL_TRIGGER_WORDS = /\b(refa2d_flat|refa2d|refb3d|refc_dark2d|h3refcg|novelstyle)\b[,;]?\s*/gi;

/**
 * 台词语法 t[x0,y0,x1,y1]"..." —— Krea 2 完全不可控：
 *   中文直接错字（「你不该来这里」→「你不浃果里」，「她拿到了」→「她翯的了」）；
 *   英文拼写对，但会渲成压满整格的巨型白字条，不是漫画气泡。
 * 所以一律剥掉，气泡与台词由插件 PIL 侧排版。
 */
const SPEECH_BOX_RE = /\bt\[[^\]]*\]\s*[“"「][^”"」]*[”"」]?/g;

/**
 * 把 SDXL 风格的提示词清洗成 Krea 2 可用的自然语言：
 *   - 去掉 LoRA 触发词（Krea 2 没有这些 LoRA，留着只是噪音）
 *   - 拆掉权重括号 "(crouching low:1.45)" → "crouching low"（Krea 2 不解析权重，会把数字画进画面）
 *   - 去掉 "camera:" 这类标签冒号（Krea 2 会把 camera 画成一台相机）
 *   - 去掉台词语法 t[]
 *   - 合并空白、去重逗号
 */
export function stripSdxlArtifacts(text) {
  let s = String(text || "");
  s = s.replace(SPEECH_BOX_RE, "");
  s = s.replace(SDXL_TRIGGER_WORDS, "");
  s = s.replace(/\(([^:()]+):[0-9.]+\)/g, "$1");
  s = s.replace(/\b(camera|shot|lighting|color palette|mood|props|setting|camera angle)\s*:\s*/gi, "");
  s = s.replace(/\s*\(([^()]*)\)\s*/g, " $1 ");
  s = s.replace(/\s+/g, " ").replace(/\s*,\s*,+/g, ",").replace(/^\s*,\s*/, "");
  return s.trim();
}

/**
 * 一页最多几格：9 格是实测甜点（1296×1824，模型自己按坐标排好并且会画出白分格线）；
 * 12 格时格线消失、角色身份开始互换（boss 被 secretary 顶替）。所以硬限 9。
 */
export const KREA2_MAX_PANELS = 9;

/** 一页最多几个不同角色 id：5 个稳（跨格身份一致），6 个起开始换脸串人。 */
export const KREA2_MAX_CHARACTERS = 5;

/** 多格页的格线必须明写。不写三格会粘成一整张（B 组），写了就精确出现（B2 组）。放首行最有效。 */
const PANEL_BORDER_PHRASE = "with clear white gutters and thin black panel borders";

/**
 * 组装 Krea 2 DSL。
 * Krea 2 BBOX 的语法（0–1000 网格，x 在前）：
 *   第 1 行：整页/整幅一句话
 *   @ 行：画法与媒材（画风开关就在这里）
 *   ~ 行：场景
 *   p[x0,y0,x1,y1] 描述：一个画格
 * 坐标写反（y 在前）不会报错，只会静默画错位置。
 *
 * @param {object} opt
 * @param {string} opt.presetId  预设 id，用来取 @ 行
 * @param {string} opt.core      画面主体描述（自然语言，英文最佳；会被清洗）
 * @param {string} [opt.scene]   场景描述
 * @param {string} [opt.head]    首行一句话，不传则自动生成
 * @param {Array<{box:[number,number,number,number], desc:string}>} [opt.panels] 多格；不传就是单格满幅
 */
export function composeKrea2Dsl({ presetId = "", style = null, core = "", scene = "", head = "", panels = null } = {}) {
  const at = style ? krea2AtForStyle(style) : krea2At(presetId);
  const coreClean = stripSdxlArtifacts(core);
  const panelList = Array.isArray(panels) ? panels.filter(Boolean).slice(0, KREA2_MAX_PANELS) : [];
  const lines = [];
  if (head) {
    lines.push(stripSdxlArtifacts(head));
  } else if (panelList.length > 1) {
    // 多格页：首行必须同时给出「几格 + 格线」，否则格线不出现、人物跨格。
    lines.push(`A comic page of ${panelList.length} panels ${PANEL_BORDER_PHRASE}, one continuous scene.`);
  } else {
    // 单格：Krea 2 BBOX 是漫画微调模型，对 p[...] 有强先验 —— 默认就会在左/右侧塞一个
    // 过肩前景人物（纯环境描述也压不住，2026-12-23 两组首行对照都出了人物）。
    // 唯一有效的缓解是把它当「环境概念稿」：人物会退到画面角落，主体还给走廊。
    const envOnly = /environment plate|still life|empty room|环境概念/i.test(coreClean);
    lines.push(envOnly
      ? `A single comic panel, environment concept art of an interior, no lettering.`
      : `A single comic panel, one continuous scene, no lettering.`);
  }
  lines.push(`@${at}`);
  const sceneClean = stripSdxlArtifacts(scene);
  if (sceneClean) lines.push(`~${sceneClean}`);
  if (panelList.length) {
    for (const panel of panelList) {
      const box = Array.isArray(panel?.box) && panel.box.length === 4
        ? panel.box.map((n) => Math.max(0, Math.min(1000, Math.round(Number(n) || 0))))
        : [0, 0, 1000, 1000];
      const desc = stripSdxlArtifacts(panel?.desc);
      lines.push(`p[${box.join(",")}] ${desc || coreClean}`);
    }
  } else {
    lines.push(`p[0,0,1000,1000] ${coreClean || "a character in a room, calm expression"}`);
  }
  return lines.join("\n");
}

/**
 * 尺寸吸附：真机上只有这几档稳定。
 *   1152×640   横版半身/近景（漫剧 16:9 画面）
 *   1024×1024  方图（单格、头像）
 *   640×1152   竖版半身
 *   1296×1824  竖页三格（整页漫画）
 * 明确崩过的：768×1024、896×896 求全身站姿（俯视角、腿并一条、手消失）。
 */
export function krea2Size(width, height, { page = false } = {}) {
  if (page) return { width: 1296, height: 1824 };
  const w = Number(width) || 1024;
  const h = Number(height) || 1024;
  const ratio = w / h;
  if (ratio >= 1.45) return { width: 1152, height: 640 };
  if (ratio <= 0.69) return { width: 640, height: 1152 };
  return { width: 1024, height: 1024 };
}

/**
 * 图片 job 工作流。桥接（8188）识别 NovelStudioLocalImage 节点，
 * 看到 engine=krea2 就按这些输入去 8190 提交真正的 Krea 2 工作流。
 */
export function krea2ImageWorkflow({ prompt, width, height, seed, steps = 8, cfg = 1, model = "", initImage = "", denoise = 0 }) {
  const inputs = {
    engine: "krea2",
    prompt: String(prompt || ""),
    width: Number(width) || 1024,
    height: Number(height) || 1024,
    seed: Number(seed) || 0,
    steps: Number(steps) || 8,
    cfg: Number(cfg) || 1,
    model: String(model || ""),
  };
  // 参考图通道：initImage 由桥接复制进 8190 的 input 目录做 VAEEncode，
  // denoise 越低越像原图。Krea2_BBox 没有 IP-Adapter，这是本机唯一能锁人物的路径。
  if (initImage) {
    inputs.init_image = String(initImage);
    inputs.denoise = Number(denoise) > 0 ? Math.min(0.90, Math.max(0.25, Number(denoise))) : 0.55;
  }
  return { "1": { class_type: "NovelStudioLocalImage", inputs } };
}

/**
 * 视频 job 工作流（转发给桥接的 NovelStudioLocalVideo → 8190 的 H3 i2v）。
 *
 * 10 秒的唯一解：桥接里 frames 硬顶 121，所以 121 帧 @ 12fps = 10.08s。
 * 24fps 最多只能做到 5 秒，想更长必须分段接龙。
 *
 * endImage 必须回锚到首帧：不锚时 7 条漫剧全部「凭空长出手提包」，
 * 04 的黑高领+黑裤被换成长大衣（2026-12-23 实测）。回锚后首尾几乎完全重合。
 */
export function krea2VideoWorkflow({ prompt, width, height, seed, frames = 121, fps = 12, steps = 2, refImage = "", endImage = "" }) {
  return {
    "1": {
      class_type: "NovelStudioLocalVideo",
      inputs: {
        prompt: String(prompt || ""),
        width: Number(width) || 352,
        height: Number(height) || 640,
        seed: Number(seed) || 0,
        frames: Number(frames) || 121,
        fps: Number(fps) || 12,
        steps: Number(steps) || 2,
        ref_image: String(refImage || ""),
        start_image: String(refImage || ""),
        end_image: String(endImage || refImage || ""),
      },
    },
  };
}

/**
 * 视频提示词模板：三件事必须同时写，少一件就漂 ——
 *   1) 动作明确「出去再回来」（不回位，尾帧锚会硬拽回原位造成画面跳变）
 *   2) 锁定首帧同款服装/发型/配饰，手心是空的（不写就会凭空长出包）
 *   3) 帧尾回到起始姿态
 */
export function krea2MotionPrompt(subjectHint = "") {
  const base = "she slowly turns her head toward the light source, then turns back to face the camera, " +
    "takes one small step forward and settles back into her original stance, " +
    "hair and fabric drifting gently in a draft, one subtle blink, " +
    "keeps exactly the same outfit, hairstyle and accessories as the first frame, nothing new appears, " +
    "hands stay empty and keep their position, arms do not swing, no scene change, " +
    "small slow camera drift, stable framing, ends in the same pose she started in";
  const hint = String(subjectHint || "").trim();
  return hint ? `${hint}, ${base}` : base;
}

/** 引擎判定：设置里 image.engine 缺省即 krea2（本次要求以 Krea 2 为内核）。 */
export function isKrea2Engine(image) {
  const engine = String(image?.engine || "krea2").trim().toLowerCase();
  return engine === "krea2" || engine === "krea 2";
}
