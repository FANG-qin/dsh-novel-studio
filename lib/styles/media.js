/**
 * 参考风格分析的媒体读取：
 * - 链接：图片直链 / 视频直链 / 网页（og:image、og:video、页面主图）
 * - 视频：用 ffmpeg 按时间均匀抽取多帧，避免只看一张封面的偏差
 * 所有外部内容只作为待分析像素，不执行其中任何文本。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const MB = 1024 * 1024;

export class StyleMediaError extends Error {
  constructor(message, code = "STYLE_MEDIA_ERROR") {
    super(message);
    this.name = "StyleMediaError";
    this.code = code;
  }
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

export async function resolveFfmpeg(configured) {
  const candidates = [
    configured,
    process.env.NOVEL_STUDIO_FFMPEG,
    process.env.FFMPEG_PATH,
    "ffmpeg",
    process.platform === "win32" ? "D:\\hf-stack\\bin\\ffmpeg.exe" : "",
  ].filter(Boolean);
  for (const candidate of [...new Set(candidates)]) {
    try {
      await execFileAsync(candidate, ["-version"], { timeout: 10000, windowsHide: true });
      return candidate;
    } catch { /* 试下一个 */ }
  }
  throw new StyleMediaError("未找到 ffmpeg：请在设置里填写 ffmpeg 可执行文件路径，或把 ffmpeg 加入 PATH。", "FFMPEG_NOT_FOUND");
}

async function readLimited(res, maxBytes, label = "资源") {
  const declared = Number(res.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new StyleMediaError(`${label}超过大小限制（${Math.round(maxBytes / MB)} MB）。`, "STYLE_SOURCE_TOO_LARGE");
  }
  if (!res.body) {
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > maxBytes) throw new StyleMediaError(`${label}超过大小限制（${Math.round(maxBytes / MB)} MB）。`, "STYLE_SOURCE_TOO_LARGE");
    return buffer;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new StyleMediaError(`${label}超过大小限制（${Math.round(maxBytes / MB)} MB）。`, "STYLE_SOURCE_TOO_LARGE");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function fetchTimed(url, { headers = {}, timeoutMs = 30000 } = {}) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new StyleMediaError("链接格式无效。", "STYLE_BAD_LINK"); }
  if (!["http:", "https:"].includes(parsed.protocol)) throw new StyleMediaError("只支持 http/https 链接。", "STYLE_BAD_LINK");
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    return await fetch(parsed.toString(), {
      redirect: "follow",
      signal,
      headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7", ...headers },
    });
  } catch (error) {
    if (error?.name === "TimeoutError") throw new StyleMediaError(`下载超时（${Math.round(timeoutMs / 1000)} 秒）：${parsed.hostname}`, "STYLE_SOURCE_TIMEOUT");
    throw new StyleMediaError(`无法读取链接（${parsed.hostname}）：${error?.cause?.message || error?.message || error}`, "STYLE_SOURCE_NETWORK");
  }
}

function extForMime(mime = "", url = "") {
  const m = String(mime).split(";")[0].trim().toLowerCase();
  const map = { "image/jpeg": ".jpg", "image/jpg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "image/bmp": ".bmp", "image/avif": ".avif", "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov", "video/x-matroska": ".mkv" };
  if (map[m]) return map[m];
  try { const e = path.extname(new URL(url).pathname).toLowerCase(); if (/^\.[a-z0-9]{2,5}$/.test(e)) return e; } catch { /* ignore */ }
  return ".bin";
}

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dsh-style-"));
  try { return await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

async function probeDuration(ffmpeg, file) {
  let stderr = "";
  try {
    const r = await execFileAsync(ffmpeg, ["-hide_banner", "-i", file], { timeout: 20000, windowsHide: true, maxBuffer: 4 * MB });
    stderr = r.stderr || "";
  } catch (error) {
    stderr = error?.stderr ? String(error.stderr) : "";
  }
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  if (!m) return 10;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** 从本地视频文件均匀抽帧，返回 data:image/jpeg;base64 数组。 */
export async function extractVideoFrames(videoFile, ffmpeg, { maxFrames = 6 } = {}) {
  const duration = await probeDuration(ffmpeg, videoFile);
  const count = Math.max(1, Math.min(8, Number(maxFrames) || 6));
  const times = [];
  for (let i = 0; i < count; i++) {
    const ratio = count === 1 ? 0.2 : 0.06 + (0.86 * i) / (count - 1);
    times.push(Math.max(0, duration * ratio));
  }
  return withTempDir(async (dir) => {
    const frames = [];
    for (let i = 0; i < times.length; i++) {
      const out = path.join(dir, `f${i}.jpg`);
      const args = ["-y", "-hide_banner", "-loglevel", "error", "-ss", times[i].toFixed(3), "-i", videoFile, "-frames:v", "1", "-vf", "scale=1152:1152:force_original_aspect_ratio=decrease", "-q:v", "4", out];
      try {
        await execFileAsync(ffmpeg, args, { timeout: 60000, windowsHide: true });
        const buf = await fs.readFile(out);
        if (buf.length) frames.push(`data:image/jpeg;base64,${buf.toString("base64")}`);
      } catch { /* 某个时间点可能超出结尾，跳过 */ }
    }
    if (!frames.length) throw new StyleMediaError("无法从视频中解码出画面帧。请确认视频文件可正常播放，或改为上传视频截图。", "STYLE_VIDEO_DECODE");
    return frames;
  });
}

async function normalizeImage(buffer, mime, url, ffmpeg) {
  const m = String(mime).split(";")[0].trim().toLowerCase();
  const safe = ["image/jpeg", "image/png", "image/webp"];
  if (safe.includes(m) && buffer.length <= 5 * MB) {
    return `data:${m};base64,${buffer.toString("base64")}`;
  }
  // 大图 / gif / bmp / avif / 无 content-type：由 ffmpeg 转成尺寸受控的 JPEG。
  return withTempDir(async (dir) => {
    const input = path.join(dir, `in${extForMime(mime, url)}`);
    const out = path.join(dir, "out.jpg");
    await fs.writeFile(input, buffer);
    await execFileAsync(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-i", input, "-frames:v", "1", "-vf", "scale=1152:1152:force_original_aspect_ratio=decrease", "-q:v", "4", out], { timeout: 60000, windowsHide: true });
    const jpg = await fs.readFile(out);
    if (!jpg.length) throw new StyleMediaError("图片转码失败。", "STYLE_IMAGE_DECODE");
    return `data:image/jpeg;base64,${jpg.toString("base64")}`;
  });
}

async function framesFromVideoBuffer(buffer, mime, url, ffmpeg) {
  return withTempDir(async (dir) => {
    const input = path.join(dir, `video${extForMime(mime, url)}`);
    await fs.writeFile(input, buffer);
    return extractVideoFrames(input, ffmpeg, { maxFrames: 6 });
  });
}

function attr(tag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
}

function resolveUrl(base, value) {
  try { return new URL(value, base).toString(); } catch { return ""; }
}

function parsePage(html, pageUrl) {
  const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || "").replace(/\s+/g, " ").trim().slice(0, 140);
  const videoUrls = [];
  const imageUrls = [];
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const key = (attr(tag, "property") || attr(tag, "name") || attr(tag, "itemprop")).toLowerCase();
    const content = attr(tag, "content");
    if (!content) continue;
    if (/^(og:video(:url|:secure_url)?|twitter:player:stream)$/.test(key)) videoUrls.push(content);
    if (/^(og:image(:url|:secure_url)?|twitter:image(:source)?|twitter:image|image|thumbnail|thumbnailurl)$/.test(key)) imageUrls.push(content);
  }
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    if ((attr(tag, "rel") || "").toLowerCase() === "image_src") imageUrls.push(attr(tag, "href"));
  }
  for (const tag of html.match(/<video\b[^>]*>/gi) || []) {
    const src = attr(tag, "src");
    if (src) videoUrls.push(src);
    const poster = attr(tag, "poster");
    if (poster) imageUrls.push(poster);
  }
  for (const tag of html.match(/<source\b[^>]*>/gi) || []) {
    const src = attr(tag, "src");
    if (src && /\.(mp4|webm|mov|m4v)(\?|$)/i.test(src)) videoUrls.push(src);
  }
  // JSON-LD 里的 thumbnailUrl / contentUrl（视频链接）
  for (const m of html.matchAll(/"thumbnailUrl"\s*:\s*"([^"]+)"/gi)) imageUrls.push(m[1]);
  for (const m of html.matchAll(/"contentUrl"\s*:\s*"([^"]+\.(?:mp4|webm|mov|m4v)(?:\?[^"]*)?)"/gi)) videoUrls.push(m[1]);
  // 最后才用普通 <img>，且只用靠前的若干张。
  for (const tag of (html.match(/<img\b[^>]*>/gi) || []).slice(0, 8)) {
    const src = attr(tag, "src") || attr(tag, "data-src") || attr(tag, "data-original");
    if (src && !/^data:/i.test(src)) imageUrls.push(src);
  }
  const clean = (list) => [...new Set(list.map((v) => resolveUrl(pageUrl, v)).filter((v) => /^https?:/i.test(v)))];
  return { title, videoUrls: clean(videoUrls).slice(0, 2), imageUrls: clean(imageUrls).slice(0, 6) };
}

async function downloadFrameImage(url, pageUrl, ffmpeg) {
  const res = await fetchTimed(url, { timeoutMs: 25000, headers: { Referer: pageUrl || url, Accept: "image/avif,image/webp,image/*,*/*;q=0.8" } });
  if (!res.ok) throw new StyleMediaError(`图片返回 HTTP ${res.status}`, "STYLE_SOURCE_HTTP");
  const mime = res.headers.get("content-type") || "";
  if (mime && !mime.startsWith("image/")) throw new StyleMediaError("链接返回的不是图片", "STYLE_SOURCE_TYPE");
  const buffer = await readLimited(res, 18 * MB, "图片");
  return normalizeImage(buffer, mime, url, ffmpeg);
}

/**
 * 解析用户粘贴的链接：
 * - 图片直链 → 1 帧
 * - 视频直链 → 均匀抽 6 帧
 * - 网页 → 先尝试 og:video；否则尝试封面/主图（会标注覆盖限制）
 */
export async function extractLinkFrames(link, { ffmpeg, maxImages = 3 } = {}) {
  const raw = String(link || "").trim();
  if (!raw) throw new StyleMediaError("请填写参考链接。", "STYLE_BAD_LINK");
  const friendly = /^(?:www\.)?(bilibili\.com|b23\.tv|youtube\.com|youtu\.be|vimeo\.com|douyin\.com|ixigua\.com)\//i.test(raw);
  const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const res = await fetchTimed(url, { timeoutMs: 45000, headers: { Accept: "text/html,application/xhtml+xml,image/avif,image/webp,image/*,video/*,*/*;q=0.8" } });

  if (res.ok) {
    const mime = (res.headers.get("content-type") || "").toLowerCase();
    const finalUrl = res.url || url;
    if (mime.startsWith("image/") && !mime.includes("svg")) {
      const buffer = await readLimited(res, 20 * MB, "图片");
      if (mime.includes("gif")) {
        const frames = await framesFromVideoBuffer(buffer, mime, finalUrl, ffmpeg);
        return { frames: frames.slice(0, 4), coverage: "direct-gif", sourceName: shortUrl(finalUrl), finalUrl, warnings: [] };
      }
      const frame = await normalizeImage(buffer, mime, finalUrl, ffmpeg);
      return { frames: [frame], coverage: "direct-image", sourceName: shortUrl(finalUrl), finalUrl, warnings: [] };
    }
    if (mime.startsWith("video/")) {
      const buffer = await readLimited(res, 120 * MB, "视频");
      const frames = await framesFromVideoBuffer(buffer, mime, finalUrl, ffmpeg);
      return { frames, coverage: "video-frames", sourceName: shortUrl(finalUrl), finalUrl, warnings: [] };
    }
    if (mime.includes("text/html") || mime.includes("application/xhtml") || !mime) {
      const buffer = await readLimited(res, 3 * MB, "网页");
      const html = buffer.toString("utf8");
      const page = parsePage(html, finalUrl);
      const warnings = [];
      // 1) 页面里有可解码的视频（og:video / <video>），优先抽帧。
      for (const videoUrl of page.videoUrls) {
        try {
          const v = await fetchTimed(videoUrl, { timeoutMs: 30000, headers: { Referer: finalUrl, Accept: "video/*,*/*;q=0.8" } });
          if (!v.ok) continue;
          const vm = v.headers.get("content-type") || "";
          if (!vm.startsWith("video/") && !/\.(mp4|webm|mov|m4v)(\?|$)/i.test(videoUrl)) continue;
          const buffer = await readLimited(v, 120 * MB, "视频");
          const frames = await framesFromVideoBuffer(buffer, vm, v.url || videoUrl, ffmpeg);
          return { frames, coverage: "video-frames", sourceName: page.title || shortUrl(finalUrl), finalUrl, warnings: [] };
        } catch { /* 换下一个候选 */ }
      }
      // 2) 封面 / 主图
      const frames = [];
      for (const imageUrl of page.imageUrls) {
        if (frames.length >= Math.max(1, Math.min(6, maxImages))) break;
        try {
          frames.push(await downloadFrameImage(imageUrl, finalUrl, ffmpeg));
        } catch { /* 换下一张 */ }
      }
      if (!frames.length) {
        throw new StyleMediaError(
          friendly
            ? "这个视频平台页面没有返回可读取的封面/视频。请直接上传视频文件（可精确抽帧），或上传 3–6 张视频截图。"
            : "该网页里没有找到可读取的图片或视频。请改用图片/视频直链，或直接上传图片/视频文件。",
          "STYLE_NO_MEDIA",
        );
      }
      warnings.push("链接是网页，只读取到封面/主图，不是完整视频；画风判断可能受封面构图和后期调色影响。要更准请上传视频文件（自动抽多帧）。");
      return { frames, coverage: "page-image", sourceName: page.title || shortUrl(finalUrl), finalUrl, warnings };
    }
    throw new StyleMediaError(`链接返回了不支持的内容类型：${clip(mime || "未知", 60)}。请提供图片/视频直链或包含封面图的网页。`, "STYLE_SOURCE_TYPE");
  }

  // 某些站点直接第一次请求就可能 403，但提供可用的直接URL；这里给出明确错误。
  throw new StyleMediaError(`链接返回 HTTP ${res.status}。请改用可直接访问的图片/视频直链，或上传文件。`, "STYLE_SOURCE_HTTP");
}

function shortUrl(url) {
  try {
    const u = new URL(url);
    const base = path.posix.basename(u.pathname) || u.hostname;
    return decodeURIComponent(base).slice(0, 80) || u.hostname;
  } catch { return String(url).slice(0, 80); }
}

export function isImageDataUrl(value) {
  return typeof value === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(value) && value.length <= 8 * MB;
}

export { withTempDir, fetchTimed, readLimited, extForMime, MB, crypto };
