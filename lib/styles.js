/**
 * 视觉风格库 —— 向后兼容 re-exporter。
 * 所有逻辑已移至 lib/styles/ 目录，此文件仅重导出以保持外部 import 路径不变。
 * 新代码应直接导入 lib/styles/ 下的子模块。
 */
export {
  StyleAnalysisError, classifyStyle, loadLibrary, listStyleSummaries, getStyleById,
  deleteCustomStyle, styleProjectPatch, styleLockText, styleNegativeText, resolveVisionSettings,
  buildStyleMessages, normalizeAnalysis, getStyleTaskForSession, startStyleAnalysis, cancelStyleAnalysis,
  DOMESTIC_AESTHETIC_RULE, DOMESTIC_AESTHETIC_EN, DOMESTIC_AESTHETIC_NEGATIVE, aestheticLockText,
  MAINSTREAM_PRESETS, RETIRED_STYLE_IDS, mainstreamSpec, isRetiredStyle, mainstreamIds,
  mainstreamByTrack, libraryEntriesMissingFrom,
  StyleMediaError, resolveFfmpeg, extractVideoFrames, extractLinkFrames, isImageDataUrl,
  resolveStyleRecipe, styleRecipeLabel, recipeKeys, LORA_WEIGHT, LAYOUT_NEGATIVE,
  CRASH_GUARD_NEGATIVE, styleLoraWeight, styleBaseEn, styleWorldEn, styleExtraNegative,
  STYLE_WORLD_SPLIT, styleSplit,
} from "./styles/index.js";