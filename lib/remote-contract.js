/**
 * Typert remote 契约：小说片场面板。
 * client.js 有镜像，方法名和参数必须同步。
 */

const scalar = (validate) => ({
  parse(value) { validate(value); return value; },
  safeParse(value) { try { validate(value); return { success: true, data: value }; } catch (error) { return { success: false, error }; } },
});

const sessionIdSchema = scalar((v) => {
  if (typeof v !== "string" || v.length === 0) throw new Error("sessionId must be a non-empty string");
});
const jsonObjectSchema = scalar((v) => {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("options must be a JSON object");
});
const resultSchema = scalar((v) => {
  if (v === null || typeof v !== "object") throw new Error("result must be a JSON object");
});

const codec = (typeSymbol, schema) => ({ mode: "strict", typeSymbol, create: () => schema });
const param = (name, schema) => ({ name, wire: name, source: "json", codec: codec(name, schema) });

const invocation = (method, params = []) => ({
  id: `dsh-novel-studio#novelStudio/${method}`,
  namespace: "novelStudio",
  service: "novelStudio",
  method,
  invocation: { kind: "direct" },
  parameters: [param("sessionId", sessionIdSchema), ...params],
  result: codec("NovelStudioResult", resultSchema),
});

export const METHODS = [
  "getState", "listProjects", "createProject", "openProject", "saveProject", "deleteProject",
  "deleteActivity", "deleteJob",
  "saveSettings", "startAi", "cancelAi", "pauseAi", "resumeAi", "setAdultMode",
  "startGeneration", "cancelGeneration", "pauseGeneration", "resumeGeneration",
  "composePrompt", "exportProject", "asset", "saveComposite", "deleteArtifact",
  "listStyles", "getStyle", "startStyleAnalysis", "cancelStyleAnalysis", "applyStyle", "deleteStyle",
];

export const DESCRIPTORS = METHODS.map((method) => invocation(method, [param("options", jsonObjectSchema)]));

export const namespace = "novelStudio";
export const packageName = "dsh-novel-studio";
