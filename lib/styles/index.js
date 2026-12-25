/**
 * 视觉风格库统一入口 —— 所有风格相关模块的 barrel。
 * 外部代码从 `./styles/index.js` 导入即可拿到全部导出。
 */
export { StyleAnalysisError, classifyStyle, loadLibrary, listStyleSummaries, getStyleById,
  deleteCustomStyle, styleProjectPatch, styleLockText, styleNegativeText, resolveVisionSettings,
  buildStyleMessages, normalizeAnalysis, getStyleTaskForSession, startStyleAnalysis, cancelStyleAnalysis }
  from "./analysis.js";
export { DOMESTIC_AESTHETIC_RULE, DOMESTIC_AESTHETIC_EN, DOMESTIC_AESTHETIC_NEGATIVE, aestheticLockText }
  from "./aesthetic.js";
export { MAINSTREAM_PRESETS, RETIRED_STYLE_IDS, mainstreamSpec, isRetiredStyle, mainstreamIds,
  mainstreamByTrack, libraryEntriesMissingFrom }
  from "./mainstream.js";
export { StyleMediaError, resolveFfmpeg, extractVideoFrames, extractLinkFrames, isImageDataUrl }
  from "./media.js";
export { resolveStyleRecipe, styleRecipeLabel, recipeKeys, LORA_WEIGHT, LAYOUT_NEGATIVE,
  CRASH_GUARD_NEGATIVE, styleLoraWeight, styleBaseEn, styleWorldEn, styleExtraNegative }
  from "./recipes.js";
export { STYLE_WORLD_SPLIT, styleSplit }
  from "./world-split.js";