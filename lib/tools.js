/**
 * Agent 工具：项目/内容/设置读写、启动 AI 与生成任务、查询状态。
 * 都是异步任务式：启动后立即返回，用 novel_studio_status 观察过程，
 * 面板里也能实时看到同样的过程与 diff。
 */
import { StudioStore } from "./store.js";
import {
  startAi, cancelAi, aiBusy,
} from "./ai.js";
import {
  startGeneration, cancelGenerationJob, composeTarget,
} from "./generation.js";
import { runtime } from "./runtime.js";
import { getStyleById, styleProjectPatch } from "./styles.js";

const output = {
  schema: { type: "object", additionalProperties: true },
  render: (_args, value) => [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
};

const ok = (message, extra = {}) => ({ ok: true, code: "OK", message, ...extra });
const denied = (message, code = "BAD_ARGS", extra = {}) => ({ ok: false, code, message, ...extra });

function contextOf(exec) {
  const agent = exec?.agent ?? null;
  const raw = agent?.session?.id ?? agent?.sessionId ?? "";
  return { agent, sessionId: typeof raw === "string" ? raw : String(raw ?? "") };
}

function maskSettings(settings) {
  const out = structuredClone(settings);
  for (const section of ["llm", "image", "video", "vision"]) {
    if (out?.[section]?.apiKey) out[section].apiKey = "********";
  }
  return out;
}

function truncate(text, max = 28000) {
  const s = String(text ?? "");
  return s.length > max ? `${s.slice(0, 2000)}\n…（已截断，共 ${s.length} 字符）…\n${s.slice(-(max - 2100))}` : s;
}

function stripLarge(project, includeNovelText) {
  const content = structuredClone(project.content ?? {});
  if (!includeNovelText) delete content.sourceNovel;
  return content;
}

export function buildTools({ ctx }) {
  async function storeFor(agent) {
    const dir = await ctx.workingDirectory.ensure(agent);
    if (!dir) throw Object.assign(new Error("拿不到当前工作区目录"), { code: "NO_WORKSPACE" });
    const store = new StudioStore(dir);
    await store.ensure();
    return store;
  }

  async function resolveProject(store, sessionId, projectId) {
    const explicit = typeof projectId === "string" && projectId ? projectId : "";
    const id = explicit || runtime.activeProjects.get(sessionId) || "";
    return id || null;
  }

  async function withProject(exec, projectId, fn) {
    const { agent, sessionId } = contextOf(exec);
    if (!agent) return denied("必须在会话中调用（拿不到工作区）。", "NO_SESSION");
    const store = await storeFor(agent);
    const id = await resolveProject(store, sessionId, projectId);
    if (!id) return denied("当前会话还没有打开小说项目，请先用 novel_studio_projects(action=\"create\") 创建，或用 action=\"open\" 并传 projectId 打开一个项目。", "NO_PROJECT");
    const project = await store.loadProject(id);
    return { store, sessionId, projectId: id, project, result: await fn({ store, sessionId, projectId: id, project }) };
  }

  const tools = [];

  tools.push({
    name: "novel_studio_projects",
    description: "小说片场项目管理：列出项目(action=list)、从小说文本创建项目(action=create，支持 format=video|comic，可传 styleId 直接套用风格库画风)、切换当前会话项目(action=open)。创建工作区内的 .dsh-novel-studio 数据；不调用模型。",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "open"], description: "list / create / open" },
        projectId: { type: "string", description: "open 时必填" },
        title: { type: "string", description: "create 时的项目标题" },
        novelText: { type: "string", description: "create 时的小说原文（必填，不能为空；可后续分段追加）" },
        format: { type: "string", enum: ["video", "comic"], description: "成片形态：video=视频短剧（默认），comic=漫画" },
        styleId: { type: "string", description: "当前画风库中的标准风格 id。默认主流清单：漫剧 style-traditional-guofeng-3d（国漫3D玄幻）、style-3d-game-realistic（国漫3D都市）、style-xianxia-guoman-2d（国漫2D古风）、style-cel-anime-eva（日系赛璐璐）、style-korean-webtoon-idol（韩漫彩漫）、style-eastern-xianxia（写实漫剧）、style-mobile-oriental-dark（国风暗黑悬疑）；漫画 style-manga-bw（日漫黑白网点）、style-korean-webtoon-realism（韩漫条漫硬派）、style-guoman-shonen（国漫热血少年）、style-hardcore-ink-2d（港漫硬派墨水）、style-impasto-painterly（厚涂插画漫）。传入后自动锁定画风并加载对应管线与手写英文基本提示词" },
        styleName: { type: "string", description: "画风名称（自由填写时使用；标准名示例：写实东方仙侠 / 古风仙侠2D / 日系赛璐璐）" },
        stylePrompt: { type: "string", description: "画风提示词（自由填写时使用）" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    output,
    execute: async (args, exec) => {
      try {
        const { agent, sessionId } = contextOf(exec);
        if (!agent) return denied("必须在会话中调用（拿不到工作区）。", "NO_SESSION");
        const store = await storeFor(agent);
        if (args?.action === "list") {
          const projects = await store.listProjects();
          return ok(`共 ${projects.length} 个项目。`, { projects, activeProjectId: runtime.activeProjects.get(sessionId) ?? null });
        }
        if (args?.action === "create") {
          if (!String(args?.novelText ?? "").trim()) {
            return denied("novelText 不能为空：请提供小说原文后再创建项目。", "EMPTY_NOVEL");
          }
          let stylePatch = null;
          if (args.styleId) {
            const preset = await getStyleById(String(args.styleId));
            if (!preset) return denied(`风格库中不存在 styleId：${args.styleId}`, "STYLE_NOT_FOUND");
            stylePatch = styleProjectPatch(preset);
          }
          const project = await store.createProject({
            title: args.title, novelText: args.novelText, format: args.format,
            styleName: args.styleName, stylePrompt: args.stylePrompt, stylePatch,
          });
          runtime.activeProjects.set(sessionId, project.id);
          return ok(`已创建项目「${project.content.title}」（${project.id}），形态：${project.content.format === "comic" ? "漫画" : "视频短剧"}。下一步可用 novel_studio_ai(action="pipeline") 让 DSH 当前会话模型开始全流程，或分阶段调用。`, {
            projectId: project.id, project: { ...project, content: stripLarge(project, false) },
          });
        }
        if (args?.action === "open") {
          const project = await store.loadProject(String(args.projectId || ""));
          runtime.activeProjects.set(sessionId, project.id);
          return ok(`已切换到项目「${project.content.title}」（${project.id}）。`, {
            projectId: project.id, contentRevision: project.contentRevision,
            project: { id: project.id, title: project.content.title, format: project.content.format, contentRevision: project.contentRevision },
          });
        }
        return denied("action 必须是 list / create / open。");
      } catch (error) {
        return denied(`项目操作失败：${error?.message || error}`, error?.code || "PROJECT_ERROR");
      }
    },
  });

  tools.push({
    name: "novel_studio_get",
    description: "读取当前小说项目的设定与分镜内容（剧本、人物、场景、镜头、漫画页、提示词）。section 选择只取一部分；默认不含小说原文，需要原文时传 includeNovelText=true。",
    parameters: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "不传则用当前会话项目" },
        section: { type: "string", enum: ["all", "meta", "script", "characters", "scenes", "shots", "comic"], description: "读取范围，默认 all" },
        includeNovelText: { type: "boolean", description: "是否包含小说原文 sourceNovel（默认 false）" },
      },
      additionalProperties: false,
    },
    output,
    execute: async (args, exec) => {
      try {
        const wrapped = await withProject(exec, args?.projectId, async ({ project, projectId }) => {
          const c = stripLarge(project, args?.includeNovelText === true);
          const section = args?.section || "all";
          let data;
          if (section === "all") data = c;
          else if (section === "meta") data = { title: c.title, format: c.format, style: c.style, synopsis: c.synopsis, notes: c.notes, sourceNovel: c.sourceNovel };
          else if (section === "script") data = { script: c.script, synopsis: c.synopsis };
          else data = { [section]: c[section] };
          return { projectId, title: c.title, format: c.format, section, contentRevision: project.contentRevision, data };
        });
        if (wrapped?.result === undefined) return wrapped;
        return ok("已读取项目内容。", wrapped.result);
      } catch (error) {
        return denied(`读取失败：${error?.message || error}`, error?.code || "GET_ERROR");
      }
    },
  });

  tools.push({
    name: "novel_studio_ai",
    description: "启动 DSH 当前会话模型的 AI 创作（异步）：action=pipeline 跑全流程，或单阶段 script 剧本 / characters 人物 / scenes 场景 / dialogues 台词语气 / comic 漫画分镜 / bubbles 漫画补气泡 / prompts 提示词规格 / custom 自定义修改。只需给画面规格短卡（主体/动作/表情/机位/光线/色彩/道具/情绪），插件会编译成中英双语提示词；instruction 可写额外要求。启动后立即返回 activityId，用 novel_studio_status 观察流式过程；面板中同步可见。用户要求实时观察时优先用面板，但本工具启动的任务同样会出现在面板。",
    parameters: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        action: { type: "string", enum: ["pipeline", "script", "characters", "scenes", "dialogues", "comic", "bubbles", "prompts", "custom"], description: "AI 阶段" },
        instruction: { type: "string", description: "额外要求（可选）" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    output,
    execute: async (args, exec) => {
      try {
        const wrapped = await withProject(exec, args?.projectId, async ({ store, sessionId, projectId, project }) => {
          if (args?.action === "pipeline" && runtime.aiPipelines.has(projectId)) {
            return denied("该项目已有全流程任务在运行，请等待完成或先取消。", "AI_BUSY");
          }
          if (args?.action === "comic" && project.content.format !== "comic") {
            return denied("当前项目是视频短剧形态。请先用 novel_studio_projects 新建 format=comic 的项目，或在面板把项目切换为漫画模式。", "FORMAT_MISMATCH");
          }
          if (args?.action === "dialogues" && project.content.format === "comic") {
            return denied("漫画模式使用画格气泡，不使用视频台词阶段；请用 action=bubbles 或 prompts。", "FORMAT_MISMATCH");
          }
          if (args?.action === "bubbles" && project.content.format !== "comic") {
            return denied("只有漫画形态项目需要补气泡。", "FORMAT_MISMATCH");
          }
          const started = await startAi(store, projectId, args.action, String(args.instruction || ""), { sessionId });
          return { projectId, action: args.action, activityId: started.activityId };
        });
        if (wrapped?.result === undefined) return wrapped;
        if (wrapped.result?.ok === false) return wrapped.result;
        const r = wrapped.result;
        return ok(`已启动「${r.action}」AI 任务（活动 ${r.activityId}）。请用 novel_studio_status 观察流式过程与结果；不要重复启动同一任务。`, r);
      } catch (error) {
        return denied(`启动 AI 失败：${error?.message || error}`, error?.code || "AI_ERROR");
      }
    },
  });

  tools.push({
    name: "novel_studio_status",
    description: "查询小说项目的 AI / 生成任务状态与最近活动。默认返回最近活动摘要和任务列表；传 activityId 或 jobId 可查看单条完整过程（流式输出、diff、提示词、错误）。可传 cancel=true 取消当前 AI 任务。",
    parameters: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        activityId: { type: "string", description: "查看某条活动详情" },
        jobId: { type: "string", description: "查看某个生成任务详情" },
        cancel: { type: "boolean", description: "true=取消该项目的 AI 任务" },
      },
      additionalProperties: false,
    },
    output,
    execute: async (args, exec) => {
      try {
        const wrapped = await withProject(exec, args?.projectId, async ({ store, projectId, project }) => {
          if (args?.cancel === true) {
            return { projectId, cancelled: cancelAi(projectId), busy: aiBusy(projectId) };
          }
          const acts = project.activity ?? [];
          if (args?.activityId) {
            const act = acts.find((a) => a.id === args.activityId);
            if (!act) return { notFound: true, activityId: args.activityId };
            return { projectId, activity: { ...act, detail: truncate(act.detail, 40000) } };
          }
          const jobs = project.jobs ?? [];
          if (args?.jobId) {
            const job = jobs.find((j) => j.id === args.jobId);
            if (!job) return { notFound: true, jobId: args.jobId };
            return { projectId, job };
          }
          const summaries = acts.slice(-12).map((a) => ({
            id: a.id, time: a.time, kind: a.kind, action: a.action, title: a.title, status: a.status,
            progress: a.progress ?? null, error: a.error ?? null,
            detail: a.status === "running" ? truncate(a.detail, 5000) : truncate(a.detail, 600),
          }));
          return {
            projectId, busy: {
              ai: aiBusy(projectId),
              generation: jobs.some((j) => j.status === "running"),
              style: [...runtime.styleTasks.values()].some((t) => t.projectId === projectId && t.status === "running"),
            },
            activities: summaries,
            jobs: jobs.slice(-8).map((j) => ({ id: j.id, kind: j.kind, targetType: j.targetType, targetId: j.targetId, title: j.title, status: j.status, progress: j.progress, error: j.error || null, resultAsset: j.resultAsset || null })),
            artifacts: Object.entries(project.artifacts ?? {}).map(([key, v]) => ({ key, asset: v?.asset ?? "", kind: v?.kind ?? "", mime: v?.mime ?? "" })),
          };
        });
        if (wrapped?.result === undefined) return wrapped;
        return ok("已读取状态。", wrapped.result);
      } catch (error) {
        return denied(`读取状态失败：${error?.message || error}`, error?.code || "STATUS_ERROR");
      }
    },
  });

  tools.push({
    name: "novel_studio_generate",
    description: "用本地图片/视频模型生成素材（异步）：kind=image 支持 targetType=shotImage|characterFace|characterSheet|sceneRef|comicPanel，kind=video 支持 targetType=shotVideo。prompt 可选（覆盖自动组装提示词）；先调用 composePrompt 或面板预览确认提示词。目标里带了人物/场景时，插件会自动带上面部参考与场景参考。",
    parameters: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        kind: { type: "string", enum: ["image", "video"] },
        targetType: { type: "string", enum: ["shotImage", "shotVideo", "characterFace", "characterSheet", "sceneRef", "comicPanel"], description: "characterFace=单人肖像参考（专门锁脸）；characterSheet=三视图；sceneRef=空镜参考；comicPanel=画格底图" },
        targetId: { type: "string", description: "镜头/人物/场景/漫画画格 id" },
        prompt: { type: "string", description: "可选：覆盖自动组装的正向提示词" },
        negativePrompt: { type: "string", description: "可选：覆盖负面提示词" },
        composeOnly: { type: "boolean", description: "true=只返回自动组装的提示词，不启动生成" },
      },
      required: ["kind", "targetType", "targetId"],
      additionalProperties: false,
    },
    output,
    execute: async (args, exec) => {
      try {
        const wrapped = await withProject(exec, args?.projectId, async ({ store, projectId }) => {
          if (args?.composeOnly === true) {
            const settings = await store.readSettings();
            return {
              composed: composeTarget(await store.loadProject(projectId), settings, {
                kind: args.kind, targetType: args.targetType, targetId: args.targetId,
                prompt: args.prompt, negativePrompt: args.negativePrompt,
              }),
            };
          }
          const result = startGeneration(store, projectId, {
            kind: args.kind, targetType: args.targetType, targetId: args.targetId,
            prompt: args.prompt, negativePrompt: args.negativePrompt,
          });
          const jobId = await result.promise;
          if (!jobId) throw new Error("创建生成任务失败");
          return { jobId, targetType: args.targetType, targetId: args.targetId, kind: args.kind };
        });
        if (wrapped?.result === undefined) return wrapped;
        return ok(`已提交生成任务 ${wrapped.result.jobId}，请用 novel_studio_status(jobId=...) 观察进度；面板同步可见。`, wrapped.result);
      } catch (error) {
        return denied(`提交生成失败：${error?.message || error}`, error?.code || "GEN_ERROR");
      }
    },
  });

  tools.push({
    name: "novel_studio_settings",
    description: "读取或修改小说片场设置：文字创作与画风识别由 DSH 当前会话模型负责（llm/vision 的温度、maxTokens、编剧系统提示词、历史会话记忆 memorySessionId/memoryMaxChars 与 ffmpeg 路径仍可配置；记忆来源留空即关闭，读取失败不会阻塞 AI）；图片后端（comfyui/webui/openai）、ComfyUI/SD WebUI/OpenAI 兼容图片接口地址、工作流文件、默认尺寸与步数、视频工作流用于本地图片/视频生成。action=get 读取；action=set 传 settings 局部对象（apiKey 传 \"********\" 表示保持原值）。",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["get", "set"] },
        settings: { type: "object", description: "只包含要改的字段，如 {\"image\":{\"backend\":\"comfyui\",\"baseUrl\":\"http://127.0.0.1:8188\"},\"video\":{\"workflowFile\":\"D:\\\\workflows\\\\i2v.json\"}}" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    output,
    execute: async (args, exec) => {
      try {
        const { agent } = contextOf(exec);
        if (!agent) return denied("必须在会话中调用（拿不到工作区）。", "NO_SESSION");
        const store = await storeFor(agent);
        if (args?.action === "get") {
          return ok("已读取设置。", { settings: maskSettings(await store.readSettings()) });
        }
        if (args?.action === "set") {
          const incoming = args?.settings && typeof args.settings === "object" ? args.settings : {};
          const current = await store.readSettings();
          const patch = {};
          for (const section of ["llm", "image", "video", "vision"]) {
            if (incoming[section] && typeof incoming[section] === "object" && !Array.isArray(incoming[section])) {
              patch[section] = { ...incoming[section] };
              if (patch[section].apiKey === "********") delete patch[section].apiKey;
            }
          }
          const merged = await store.writeSettings({ ...current, ...patch });
          return ok("设置已保存。", { settings: maskSettings(merged) });
        }
        return denied("action 必须是 get 或 set。");
      } catch (error) {
        return denied(`设置操作失败：${error?.message || error}`, error?.code || "SETTINGS_ERROR");
      }
    },
  });

  return tools;
}

export { cancelGenerationJob };
