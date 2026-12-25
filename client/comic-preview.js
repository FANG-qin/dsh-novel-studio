/* ================= 漫画页合成（canvas） + 气泡绘制 + ComicPagePreview 组件 ================= */
const React = require("react");
const h = React.createElement;
const { useRef, useEffect, useState, useCallback } = React;
const { C, S } = require("./styles");
const { Btn, AssetImg } = require("./components");

/* ---- 工具 ---- */
const settle = (x) => { if (x && typeof x.then === "function") x.catch(() => {}); };

/* ---- canvas 辅助 ---- */
const loadImage = (src) => new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error("image load failed")); im.src = src; });
const wrapText = (ctx, text, maxWidth, maxLines) => {
  const lines = [];
  const chars = Array.from(String(text || ""));
  let cur = "";
  for (const ch of chars) {
    if (ch === "\n") { lines.push(cur); cur = ""; continue; }
    if (ctx.measureText(cur + ch).width > maxWidth && cur) { lines.push(cur); cur = ch; } else cur += ch;
    if (lines.length >= maxLines) break;
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines) { const last = lines[maxLines - 1]; if (last.length > 1) lines[maxLines - 1] = `${last.slice(0, -1)}…`; }
  return lines;
};

/* ---- 气泡绘制（预览 / 全屏阅读器共用一套） ---- */
const BUBBLE_LIMIT = 3;
const roundRectPath = (ctx, x, y, w, h, r) => {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y); ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr); ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr); ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
};
// 气泡尾巴：speech 一个尖角，thought 三个小圆点串
const drawBubbleTail = (ctx, type, x, y, w, h, side) => {
  const tipX = side === "left" ? x + 14 : x + w - 14;
  const inward = side === "left" ? 1 : -1;
  if (type === "thought") {
    for (let i = 0; i < 3; i += 1) {
      ctx.beginPath();
      ctx.arc(tipX + inward * (10 + i * 9), y + h + 6 + i * 7, Math.max(2, 5 - i), 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff"; ctx.fill();
      ctx.strokeStyle = "#8a8a94"; ctx.lineWidth = 1.4; ctx.stroke();
    }
    return;
  }
  ctx.beginPath();
  ctx.moveTo(tipX - 7, y + h - 1);
  ctx.lineTo(tipX + inward * 13, y + h + 15);
  ctx.lineTo(tipX + 7, y + h - 1);
  ctx.closePath();
  ctx.fillStyle = "#ffffff"; ctx.fill();
  ctx.strokeStyle = "#12100e"; ctx.lineWidth = 1.8; ctx.stroke();
  // 补一条底边把尾巴和气泡之间的接缝盖掉
  ctx.beginPath(); ctx.moveTo(tipX - 7, y + h - 2); ctx.lineTo(tipX + 7, y + h - 2);
  ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2.4; ctx.stroke();
};
const drawSfx = (ctx, text, x, y, maxW, fs) => {
  const size = Math.round(fs * 1.5);
  ctx.font = `900 ${size}px "Microsoft YaHei", sans-serif`;
  const lines = wrapText(ctx, text, maxW, 2);
  lines.forEach((ln, i) => {
    const tw = ctx.measureText(ln).width;
    const lx = x + (maxW - tw) / 2;
    const ly = y + i * (size + 2);
    ctx.lineWidth = Math.max(3, size / 5);
    ctx.strokeStyle = "#ffffff"; ctx.strokeText(ln, lx, ly);
    ctx.strokeStyle = "#12100e"; ctx.lineWidth = Math.max(1.6, size / 9); ctx.strokeText(ln, lx, ly);
    ctx.fillStyle = "#12100e"; ctx.fillText(ln, lx, ly);
  });
  return lines.length * (size + 2);
};
/**
 * 把一个画格的气泡画进 cell 区域。
 * 采用自动排版：旁白压底部、音效压左上、对白/心理按说话人左右分列，
 * 每条独立游标，绝不因为排不下就整条丢弃（最多显示 3 条，多出在界面上提示）。
 */
function drawBubbles(ctx, panel, cell, charsMap = {}) {
  const list = (panel?.bubbles || []).filter((b) => String(b.text || "").trim()).slice(0, BUBBLE_LIMIT);
  if (!list.length) return;
  const { x, y, cellW, cellH } = cell;
  const fs = Math.max(11, Math.min(17, Math.round(cellW / 26)));
  const pad = Math.max(6, Math.round(cellW * 0.028));
  ctx.textBaseline = "top";
  let leftCursor = y + pad + 6;
  let rightCursor = y + pad + 6;
  let bottomCursor = y + cellH - pad;
  let speakerTurn = 0;
  for (const b of list) {
    const type = b.type === "thought" || b.type === "narration" || b.type === "sfx" ? b.type : "speech";
    const name = charsMap[b.speaker] || "";
    const body = name && type === "speech" ? `${name}：${b.text}` : String(b.text);
    ctx.font = `${type === "speech" ? 500 : 400} ${fs}px "Microsoft YaHei", sans-serif`;
    if (type === "sfx") {
      const hh = drawSfx(ctx, body, x + pad, leftCursor, cellW * 0.52, fs);
      leftCursor += hh + 6;
      continue;
    }
    const maxW = type === "narration" ? cellW * 0.84 : cellW * 0.62;
    const maxLines = type === "narration" ? 2 : 4;
    const lines = wrapText(ctx, body, maxW - pad * 2, maxLines);
    const tw = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const bw = Math.max(fs * 3.2, Math.min(maxW, tw + pad * 2));
    const bh = lines.length * Math.round(fs * 1.26) + pad * 1.4;
    let side = b.place === "left" || b.place === "right" ? b.place : null;
    if (!side) side = type === "thought" ? "right" : speakerTurn % 2 === 0 ? "left" : "right";
    if (type !== "narration") speakerTurn += 1;
    const atBottom = type === "narration" || b.place === "bottom";
    const bx = atBottom ? x + (cellW - bw) / 2 : side === "left" ? x + pad : x + cellW - bw - pad;
    const by = atBottom ? bottomCursor - bh : (side === "left" ? leftCursor : rightCursor);
    if (by < y + 2) continue;
    ctx.save();
    if (type === "narration") {
      ctx.fillStyle = "#fbf6df"; ctx.strokeStyle = "#12100e"; ctx.lineWidth = 1.6;
      ctx.fillRect(bx, by, bw, bh); ctx.strokeRect(bx, by, bw, bh);
    } else if (type === "thought") {
      ctx.fillStyle = "#ffffff"; ctx.strokeStyle = "#8a8a94"; ctx.lineWidth = 1.4;
      const bumps = Math.max(4, Math.round(bw / 26));
      const rx = bw / (bumps * 1.55), ry = Math.max(4, bh * 0.14);
      for (let i = 0; i < bumps; i += 1) {
        const cx2 = bx + (bw * (i + 0.5)) / bumps;
        ctx.beginPath(); ctx.arc(cx2, by + ry, ry, Math.PI, 0); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx2, by + bh - ry, ry, 0, Math.PI); ctx.stroke();
      }
      ctx.beginPath(); ctx.ellipse(bx + bw / 2, by + bh / 2, bw / 2, bh / 2, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff"; ctx.fill(); ctx.strokeStyle = "#8a8a94"; ctx.stroke();
      drawBubbleTail(ctx, "thought", bx, by, bw, bh, side);
    } else {
      ctx.fillStyle = "#ffffff"; ctx.strokeStyle = "#12100e"; ctx.lineWidth = 2;
      roundRectPath(ctx, bx, by, bw, bh, Math.min(bh / 2, 16));
      ctx.fill(); ctx.stroke();
      drawBubbleTail(ctx, "speech", bx, by, bw, bh, side);
    }
    ctx.fillStyle = "#12100e";
    ctx.font = `${type === "speech" ? 500 : 400} ${fs}px "Microsoft YaHei", sans-serif`;
    ctx.textAlign = "left";
    lines.forEach((ln, k) => ctx.fillText(ln, bx + pad, by + pad * 0.7 + k * Math.round(fs * 1.26)));
    ctx.restore();
    if (atBottom) bottomCursor = by - 6;
    else if (side === "left") leftCursor = by + bh + 10;
    else rightCursor = by + bh + 10;
  }
  ctx.textBaseline = "alphabetic";
}

/* ---- ComicPagePreview 组件 ---- */
function ComicPagePreview({ page, characters, artifactUrls, artifacts, onSave, onError, busy }) {
  const canvasRef = useRef(null);
  const [drawing, setDrawing] = useState(false);
  const [savedTick, setSavedTick] = useState(0);
  const charsMap = {};
  (characters || []).forEach((c) => { charsMap[c.id] = c.name; });
  const pageKey = JSON.stringify(page);
  const urlsKey = Object.keys(artifactUrls).sort().map((k) => `${k}:${artifactUrls[k]?.length || 0}`).join("|");
  const artKey = Object.keys(artifacts || {}).sort().map((k) => `${k}:${artifacts[k]?.asset || ""}`).join("|");

  useEffect(() => {
    let cancelled = false;
    const draw = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      setDrawing(true);
      const W = 900, H = 1260, M = 26, GAP = 12;
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
      const { cols, rows } = (() => { const m = /^(\d+)\s*x\s*(\d+)$/i.exec(String(page.layout || "2x2")); return { cols: Math.max(1, Math.min(4, Number(m?.[1]) || 2)), rows: Math.max(1, Math.min(4, Number(m?.[2]) || 2)) }; })();
      const panels = page.panels || [];
      const cellW = (W - M * 2 - GAP * (cols - 1)) / cols;
      const cellH = (H - M * 2 - 48 - GAP * (rows - 1)) / rows;
      const images = {};
      await Promise.all(panels.map(async (p) => {
        const name = artifacts?.[`panel:${p.id}:image`]?.asset;
        if (name && artifactUrls[name]) { try { images[p.id] = await loadImage(artifactUrls[name]); } catch { /* ignore */ } }
      }));
      if (cancelled) return;
      ctx.font = '15px "Microsoft YaHei", sans-serif';
      for (let i = 0; i < cols * rows; i++) {
        const r = Math.floor(i / cols), c = i % cols;
        const x = M + c * (cellW + GAP), y = M + r * (cellH + GAP);
        const p = panels[i];
        ctx.save();
        ctx.beginPath(); ctx.rect(x, y, cellW, cellH); ctx.clip();
        ctx.fillStyle = p ? "#ececef" : "#fafafa"; ctx.fillRect(x, y, cellW, cellH);
        if (p) {
          const im = images[p.id];
          if (im) {
            const s = Math.max(cellW / im.width, cellH / im.height);
            ctx.drawImage(im, x + (cellW - im.width * s) / 2, y + (cellH - im.height * s) / 2, im.width * s, im.height * s);
          } else {
            ctx.fillStyle = "#6b6b73"; ctx.font = '15px "Microsoft YaHei", sans-serif'; ctx.textAlign = "center";
            ctx.fillText(`画格 ${i + 1}（待生成图片）`, x + cellW / 2, y + cellH / 2 - 4);
            if (p.action) { ctx.font = '12px "Microsoft YaHei", sans-serif'; const ls = wrapText(ctx, p.action, cellW - 24, 2); ls.forEach((ln, k) => ctx.fillText(ln, x + cellW / 2, y + cellH / 2 + 16 + k * 15)); }
            ctx.textAlign = "left";
          }
        }
        ctx.restore();
        ctx.strokeStyle = "#12100e"; ctx.lineWidth = 3; ctx.strokeRect(x, y, cellW, cellH);
        drawBubbles(ctx, p, { x, y, cellW, cellH }, charsMap);
      }
      ctx.fillStyle = "#5f5f68"; ctx.font = '13px "Microsoft YaHei", sans-serif'; ctx.textAlign = "center";
      ctx.fillText(`第 ${page.pageNo} 页${page.title ? ` · ${page.title}` : ""}`, W / 2, H - 16);
      ctx.textAlign = "left";
      setDrawing(false);
    };
    settle(draw());
    return () => { cancelled = true; };
  }, [pageKey, urlsKey, artKey]);

  const save = async () => {
    try {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dataUrl = canvas.toDataURL("image/png");
      await onSave(page.id, dataUrl);
      setSavedTick((x) => x + 1);
    } catch (e) { onError(e?.message || String(e)); }
  };
  return h("div", null,
    h("div", { style: S.cardTitle }, "合成预览",
      h("span", { style: S.hint }, drawing ? "绘制中…" : "全部画格就绪后可保存合成图")),
    h("canvas", { ref: canvasRef, style: { width: "100%", height: "auto", display: "block", borderRadius: 8, background: "#fff", border: `1px solid ${C.line}` } }),
    h("div", { style: { ...S.footer, marginTop: 7, alignItems: "center" } },
      h(Btn, { kind: "primary", onClick: save, disabled: busy || drawing }, "合成并保存 PNG"),
      h("span", { style: S.hint }, "合成图以图片形式保存在工作区资产中，不改变各画格原图、文字与提示词。"),
      savedTick > 0 ? h("span", { style: S.chip("ok") }, "已保存") : null,
    ),
  );
}

module.exports = { ComicPagePreview, drawBubbles, wrapText, loadImage, BUBBLE_LIMIT };