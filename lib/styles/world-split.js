/**
 * 画风「世界词」分离表。
 *
 * 实测崩坏链条（2026-12-22 御姐短篇真机）：
 *   国漫2D 预设的 baseEn 里写着 "xianxia, layered hanfu ..., painted cloud sea and mountain backdrop, soft glow highlights"，
 *   于是「现代写字楼里穿黑衬衫的女总裁」被画成红底金绣汉服、云海背景、描边光晕 —— 选的风格永远出不来对应画面。
 * 结论：一条预设必须拆成两半：
 *   styleEn —— 只描述画法（线、色、阴影、质感、构图），与内容无关，任何题材都能用；
 *   worldEn —— 只描述世界（朝代、服饰体系、背景母题），遇到现代题材必须整段丢掉。
 * 编译层按题材判定是否追加 worldEn（见 prompt-compiler.js 的 MODERN_WORLD_CUE）。
 */
export const STYLE_WORLD_SPLIT = {
  "style-traditional-guofeng-3d": {
    styleEn: "Chinese 3d donghua render, sculpted handsome faces, clean cel-shaded 3d shading with crisp specular, layered cloth with brocade and leather detail, volumetric atmosphere, cinematic widescreen framing",
    worldEn: "xianxia wuxia world, hanfu robes, jade ornaments, stone terraces and sword-light",
  },
  "style-3d-game-realistic": {
    styleEn: "stylized 3d Chinese game render, natural skin with subtle pores, tailored fabric detail, practical glass reflections, soft key light, shallow depth of field",
    worldEn: "modern city night, teal and warm amber urban grade",
  },
  "style-xianxia-guoman-2d": {
    styleEn: "Chinese 2d donghua illustration, soft cel shading with smooth gradient transitions, airbrushed shadow edges, delicate fine dark lineart, glossy highlight bands on hair, soft bloom on bright areas, muted low saturation palette",
    worldEn: "xianxia world, hanfu robes, painted mountain backdrop, drifting mist",
  },
  "style-cel-anime-eva": {
    styleEn: "traditional Japanese cel anime, clean uniform outline, two-tone shadow with a soft gradient edge, hand-painted cel texture, limited retro TV palette, gentle bloom on highlights",
    worldEn: "",
  },
  "style-korean-webtoon-idol": {
    styleEn: "Korean webtoon color art, soft airbrushed skin, glossy hair with specular highlights, slim stylish fashion, gentle gradient shading, vertical drama framing",
    worldEn: "pastel gradient background with bokeh, gentle glow",
  },
  "style-eastern-xianxia": {
    styleEn: "photoreal cinematic still, natural skin texture with pores and fine hair, real fabric weave, practical location lighting, shallow 85mm depth, film grain",
    worldEn: "Chinese drama cast, muted jade and dusk amber grade",
  },
  "style-mobile-oriental-dark": {
    styleEn: "mobile game cinematic render, lacquer black and tarnished gold material, high contrast chiaroscuro, ink black shadows, thriller framing",
    worldEn: "oriental dark mystery, rain-soaked stone, single cold moonlight with heavy fog, cinnabar accent",
  },
  "style-manga-bw": {
    styleEn: "black and white Japanese manga panel, crisp ink lineart, screentone dot shading, cross hatching for shadow, high contrast pure black fills, monochrome only, no color",
    worldEn: "",
  },
  "style-korean-webtoon-realism": {
    styleEn: "Korean webtoon dramatic panel, semi-realistic anatomy, soft cel shading with gradient shadow edges, delicate lineart, glossy hair highlights, muted cool palette, vertical scrolling composition",
    worldEn: "motion smear and impact lines, gritty urban background",
  },
  "style-guoman-shonen": {
    styleEn: "Chinese shonen manhua panel, energetic lineart with tapering strokes, vivid saturated color, strong foreshortening, clear character silhouette, dynamic diagonal composition",
    worldEn: "radial speed lines, glowing aura effects",
  },
  "style-cn-color-webtoon": {
    styleEn: "soft anime illustration in full color, thin soft dark brown lineart instead of thick hard black outline, airbrush gradient shading with smooth painterly blending, no flat cel shading blocks, pale translucent skin with warm reddish shadow and glossy skin highlight, glossy fabric highlight and folds on skin-tight clothing, slender mature eyes with heavy upper lashes and gradient iris with sparkle highlights, glossy parted lips, soft blush, adult curvy proportions, bright clean pastel palette, transparent luminous rendering",
    worldEn: "",
  },
  "style-jp-color-manga": {
    styleEn: "japanese anime illustration in full color, thin clean line with soft contour, colorful gradient shading instead of flat blocks, mature anime face with slender narrow eyes, hair in clustered strands, warm and cool color contrast, cinematic lighting",
    worldEn: "",
  },
  "style-jp-watercolor-manga": {
    styleEn: "japanese watercolor anime illustration in full color, soft thin line, translucent watercolor wash, visible paper texture, mature anime face, airy pastel color palette, soft edges",
    worldEn: "",
  },
  "style-jp-painterly-illust": {
    styleEn: "japanese anime illustration in full color, mature anime woman face with narrow slit eyes and refined features, adult proportions, no chibi and no moe, painted gradient shading with no flat color blocks, hair drawn in clean clumps, luminous skin, soft rim light, vivid cinematic color palette",
    worldEn: "",
  },
  "style-hardcore-ink-2d": {
    styleEn: "Hong Kong martial arts comic, heavy black brush inking, dry brush texture, extreme contrast chiaroscuro, minimal color accents, dramatic low angle",
    worldEn: "ink splatter, motion streaks, muscular anatomy",
  },
  "style-impasto-painterly": {
    styleEn: "impasto digital painting comic art, thick visible brush strokes, palette-knife ridges, sculpted light and shadow, rich oil color, oil-on-canvas grain",
    worldEn: "painterly edges, dramatic single-light portrait setup",
  },
};

export function styleSplit(idOrStyle) {
  const id = typeof idOrStyle === "string" ? idOrStyle : idOrStyle?.presetId || "";
  return STYLE_WORLD_SPLIT[String(id).trim()] || null;
}
