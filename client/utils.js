/* ================= 小工具 ================= */
const React = require("react");
const { useState, useEffect } = React;

let seq = 0;
const uid = (p) => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const emptyProjectDraft = () => ({ title: "", format: "video", styleId: "", styleName: "", stylePrompt: "", novelText: "" });
const hasCreationContent = (c) => {
  if (!c || typeof c !== "object") return false;
  const script = c.script && typeof c.script === "object" ? c.script : {};
  return Boolean(
    String(c.sourceNovel ?? "").trim()
    || String(c.synopsis ?? "").trim()
    || String(c.notes ?? "").trim()
    || String(script.logline ?? "").trim()
    || String(script.synopsis ?? "").trim()
    || String(script.scriptText ?? "").trim()
    || (Array.isArray(c.characters) && c.characters.length)
    || (Array.isArray(c.scenes) && c.scenes.length)
    || (Array.isArray(c.shots) && c.shots.length)
    || (Array.isArray(c.comic?.pages) && c.comic.pages.length)
  );
};
const newCharacter = () => ({ id: uid("char"), name: "新角色", role: "配角", age: "", gender: "", appearanceMode: "text", appearanceText: "", threeViewPrompt: "", threeViewAsset: null, voice: { timbre: "", tone: "", speed: "", accent: "" }, notes: "" });
const newScene = () => ({ id: uid("scene"), name: "新场景", location: "", timeOfDay: "", weather: "", mood: "", refMode: "text", description: "", prompt: "", refAsset: null });
const newShot = () => ({ id: uid("shot"), sceneId: null, title: "新镜头", shotSize: "中景", camera: "固定机位", action: "", characters: [], durationSec: 5, visualPrompt: "", negativePrompt: "", videoPrompt: "", dialogue: [], innerMonologue: "", state: "", expression: "", spec: null, promptLocked: false });
const newBubble = () => ({ id: uid("bub"), type: "speech", speaker: "", text: "", tone: "", volume: "", pace: "", subtext: "", place: "auto" });
const newPanel = () => ({ id: uid("panel"), title: "", sceneId: null, characters: [], shotSize: "中景", camera: "固定机位", action: "", visualPrompt: "", negativePrompt: "", bubbles: [], innerMonologue: "", state: "", expression: "", spec: null, promptLocked: false });
const LAYOUTS = [{ id: "2x2", label: "2×2（4格）" }, { id: "3x2", label: "3×2（6格）" }, { id: "2x3", label: "2×3（6格）" }, { id: "1x2", label: "1×2（上下2格）" }, { id: "2x1", label: "2×1（左右2格）" }, { id: "1x3", label: "1×3（竖3格）" }, { id: "3x1", label: "3×1（横3格）" }, { id: "1x1", label: "1×1（单格）" }];
const layoutCells = (layout) => { const m = /^(\d+)\s*x\s*(\d+)$/i.exec(String(layout || "2x2")); return Math.max(1, Math.min(4, Number(m?.[1]) || 2)) * Math.max(1, Math.min(4, Number(m?.[2]) || 2)); };
const newPage = (pageNo) => ({ id: uid("page"), pageNo, title: "", layout: "2x2", panels: [newPanel(), newPanel(), newPanel(), newPanel()] });
const trunc = (t, n) => { const s = String(t ?? ""); return s.length > n ? `${s.slice(0, Math.floor(n * 0.4))}\n…\n${s.slice(-Math.floor(n * 0.55))}` : s; };
const valueText = (v) => { if (v === undefined) return "（空）"; if (typeof v === "string") return trunc(v, 1200) || "（空）"; try { return trunc(JSON.stringify(v, null, 2), 1400); } catch { return trunc(String(v), 1200); } };
const settle = (x) => { if (x && typeof x.then === "function") x.catch(() => {}); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function unwrap(r) {
  let p = r;
  for (let i = 0; i < 4; i++) {
    if (!p || typeof p !== "object" || Array.isArray(p)) break;
    if (p.ok === false) break;
    if ("value" in p) { p = p.value; continue; }
    if ("data" in p) { p = p.data; continue; }
    break;
  }
  if (p && typeof p === "object" && p.ok === false) {
    const error = new Error(p.message ?? p.error?.message ?? "插件调用失败，请刷新后重试。");
    error.code = p.code ?? p.error?.code;
    throw error;
  }
  return p;
}
const download = (filename, mime, text) => {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
};
const clipText = (t, n) => { const s = String(t ?? "").trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };
const useLiveSessionId = (sessionId, getSession) => {
  const [current, setCurrent] = useState(() => sessionId || (typeof getSession === "function" ? getSession() : "") || "");
  useEffect(() => {
    if (sessionId) { setCurrent(sessionId); return undefined; }
    if (typeof getSession !== "function") return undefined;
    const sync = () => setCurrent(getSession() || "");
    sync();
    const timer = window.setInterval(sync, 1200);
    return () => window.clearInterval(timer);
  }, [sessionId, getSession]);
  return current;
};

module.exports = { uid, emptyProjectDraft, hasCreationContent, newCharacter, newScene, newShot, newBubble, newPanel, LAYOUTS, layoutCells, newPage, trunc, valueText, settle, sleep, unwrap, download, clipText, useLiveSessionId };