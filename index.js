/**
 * dsh-novel-studio — 小说片场：DSH 负责编剧、人物/场景设定、台词、分镜与提示词；本地接口只生成图片/视频。
 * Host 半只注册工具；面板服务在 remote.js（dsh-novel-studio/remote 行）。
 */
import { buildTools } from "./lib/tools.js";
import { configureDsh } from "./lib/ai.js";

export const name = "novel-studio";
export const inject = ["tools", "workingDirectory"];

export function apply(ctx) {
  configureDsh(ctx);
  const definitions = buildTools({ ctx });
  for (const definition of definitions) {
    if (typeof ctx.tools?.register !== "function") continue;
    ctx.effect(() => ctx.tools.register(definition), `dsh-novel-studio.tool(${definition.name})`);
  }
}
