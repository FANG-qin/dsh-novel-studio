window.__ModuleLoader__.load({
  id: "dsh-novel-studio",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;
    /* ===== 子模块：从 client/ 按需加载 ===== */
    const { C, SHADOW, S } = require("./client/styles");
    const { uid, emptyProjectDraft, hasCreationContent, newCharacter, newScene, newShot, newBubble, newPanel, LAYOUTS, layoutCells, newPage, trunc, valueText, settle, sleep, unwrap, download, clipText, useLiveSessionId } = require("./client/utils");
    const { Btn, Field, Select, Check, AssetImg, handleDrag, LiveBox, DiffList } = require("./client/components");
    const { SpecEditor, DialogueEditor, BubbleEditor, CharacterChecks } = require("./client/editors");
    const { ComicPagePreview, loadImage, wrapText } = require("./client/comic-preview");

    /* ================= remote 契约（与 lib/remote-contract.js 同步） ================= */
    const scalar = (v) => ({ parse: (x) => { v(x); return x; }, safeParse: (x) => { try { v(x); return { success: true, data: x }; } catch (e) { return { success: false, error: e }; } } });
    const sid = scalar((v) => { if (typeof v !== "string" || !v) throw new Error("bad sessionId"); });
    const obj = scalar((v) => { if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("bad options"); });
    const res = scalar((v) => { if (!v || typeof v !== "object") throw new Error("bad result"); });
    const codec = (t, s2) => ({ mode: "strict", typeSymbol: t, create: () => s2 });
    const param = (n, s2) => ({ name: n, wire: n, source: "json", codec: codec(n, s2) });
    const invoke = (m, ps) => ({ id: `dsh-novel-studio#novelStudio/${m}`, namespace: "novelStudio", service: "novelStudio", method: m, invocation: { kind: "direct" }, parameters: [param("sessionId", sid), ...ps], result: codec("NovelStudioResult", res) });
    const METHODS = ["getState", "listProjects", "createProject", "openProject", "saveProject", "deleteProject", "deleteActivity", "deleteJob", "saveSettings", "startAi", "cancelAi", "pauseAi", "resumeAi", "setAdultMode", "startGeneration", "cancelGeneration", "pauseGeneration", "resumeGeneration", "composePrompt", "exportProject", "asset", "saveComposite", "deleteArtifact", "listStyles", "getStyle", "startStyleAnalysis", "cancelStyleAnalysis", "applyStyle", "deleteStyle"];
    const REMOTE = { package: "dsh-novel-studio", descriptors: METHODS.map((m) => invoke(m, [param("options", obj)])) };
    const TAB_ID = "dsh-novel-studio";
    const TAB_KIND = "dsh-novel-studio";
    const PANEL_ID = "dsh-novel-studio";

    /* ================= 风格库 / 参考画风识别 ================= */
    const readFileDataUrl = (file) => new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => reject(new Error(`读取文件失败：${file?.name || ""}`));
      fr.readAsDataURL(file);
    });

    async function readImageDataUrl(file) {
      const raw = await readFileDataUrl(file);
      const img = await new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error("图片无法解码，请换 JPG/PNG/WEBP")); im.src = raw; });
      const maxSide = 1600;
      const w = img.naturalWidth || img.width || 1, hh = img.naturalHeight || img.height || 1;
      const scale = Math.min(1, maxSide / Math.max(w, hh));
      if (scale === 1 && raw.length <= 5_000_000) return raw;
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(hh * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.88);
    }

    async function extractVideoFrames(file, count = 6) {
      const url = URL.createObjectURL(file);
      const video = document.createElement("video");
      video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = url;
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("读取视频信息超时；可改用 MP4/WebM，或直接上传视频截图")), 15000);
          video.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
          video.onerror = () => { clearTimeout(timer); reject(new Error("浏览器无法解码这个视频；请改为 MP4/WebM，或上传几张视频截图")); };
        });
        const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
        const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
        const scale = Math.min(1, 1280 / Math.max(vw, vh));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(vw * scale)); canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext("2d");
        const fractions = (count <= 4 ? [0.12, 0.4, 0.68, 0.9] : [0.06, 0.2, 0.36, 0.52, 0.68, 0.84]).slice(0, count);
        const frames = [];
        for (const f of fractions) {
          const target = Math.max(0, Math.min(Math.max(0, duration - 0.05), duration * f));
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("定位视频帧超时")), 12000);
            const done = () => { clearTimeout(timer); resolve(); };
            video.addEventListener("seeked", done, { once: true });
            video.currentTime = target;
          });
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          frames.push(canvas.toDataURL("image/jpeg", 0.82));
        }
        return frames;
      } finally {
        URL.revokeObjectURL(url);
        try { video.removeAttribute("src"); video.load(); } catch { /* ignore */ }
      }
    }

    function normalizeStyleLibrary(data) {
      let p = data;
      for (let i = 0; i < 6; i++) {
        if (Array.isArray(p)) break;
        if (!p || typeof p !== "object") break;
        if (Array.isArray(p.library) || Array.isArray(p.custom) || Array.isArray(p.styles) || Array.isArray(p.customStyles)) break;
        if (p.styles && typeof p.styles === "object" && !Array.isArray(p.styles) && (Array.isArray(p.styles.library) || Array.isArray(p.styles.custom))) { p = p.styles; continue; }
        if (p.data != null) { p = p.data; continue; }
        if (p.value != null) { p = p.value; continue; }
        if (p.result != null) { p = p.result; continue; }
        if (p.payload != null) { p = p.payload; continue; }
        break;
      }
      let library = [];
      let custom = [];
      if (Array.isArray(p)) {
        const styles = p.filter((s) => s && typeof s === "object");
        custom = styles.filter((s) => s.source === "analyzed" || s.kind === "analyzed");
        library = styles.filter((s) => s.source !== "analyzed" && s.kind !== "analyzed");
      } else if (p && typeof p === "object") {
        library = Array.isArray(p.library) ? p.library : Array.isArray(p.styles) ? p.styles : Array.isArray(p.builtin) ? p.builtin : [];
        custom = Array.isArray(p.custom) ? p.custom : Array.isArray(p.customStyles) ? p.customStyles : Array.isArray(p.mine) ? p.mine : [];
      }
      return { library: library.filter((s) => s && typeof s === "object"), custom: custom.filter((s) => s && typeof s === "object"), counts: { library: library.length, custom: custom.length } };
    }

    function StyleStudio({ sessionId, remote, project, expectedRevision, dirty, task, onClose, onApplied, pickMode = false, onPick = null, styleList = null }) {
      const [mode, setMode] = useState("library");
      const initialList = normalizeStyleLibrary(styleList);
      const [list, setList] = useState((initialList.library.length || initialList.custom.length) ? initialList : null);
      const [query, setQuery] = useState("");
      const [major, setMajor] = useState("");
      const [dimension, setDimension] = useState("school");
      const [selectedId, setSelectedId] = useState("");
      const [detail, setDetail] = useState(null);
      const [sourceType, setSourceType] = useState("image");
      const [imageFile, setImageFile] = useState(null);
      const [videoFile, setVideoFile] = useState(null);
      const [link, setLink] = useState("");
      const [note, setNote] = useState("");
      const [error, setError] = useState("");
      const [busy, setBusy] = useState(false);
      const [refreshing, setRefreshing] = useState(false);
      const [analyzing, setAnalyzing] = useState(false);
      const lastTask = useRef("");
      const styleListRef = useRef(styleList);
      // 画风库默认只列主流（漫剧 7 + 漫画 5）；打开“显示全部”才列出旧版风格。
      const [showAllLegacy, setShowAllLegacy] = useState(false);
      const includeAllRef = useRef(false);

      const call = useCallback(async (method, options = {}) => {
        let r;
        try { r = await remote[method](sessionId, options || {}); }
        catch (e) { const err = new Error(e?.message || String(e)); err.code = e?.code; throw err; }
        return unwrap(r);
      }, [remote, sessionId]);

      const loadList = useCallback(async () => {
        let fetched = null;
        let error = null;
        try { fetched = normalizeStyleLibrary(await call("listStyles", { includeAll: includeAllRef.current })); } catch (e) { error = e; }
        const fallback = normalizeStyleLibrary(styleListRef.current);
        const fallbackHasData = !!(fallback.library.length || fallback.custom.length);
        if (!fetched || (!fetched.library.length && !fetched.custom.length && fallbackHasData)) {
          if (fallbackHasData) { setList(fallback); setError(""); return; }
          if (error) throw error;
        }
        setList(fetched);
      }, [call]);

      const refreshList = async () => {
        setRefreshing(true); setError("");
        try {
          const fetched = normalizeStyleLibrary(await call("listStyles", { includeAll: includeAllRef.current }));
          setList(fetched);
        } catch (e) {
          setError(`刷新画风库失败：${e?.message || String(e)}`);
        } finally {
          setRefreshing(false);
        }
      };

      const toggleLegacy = async () => {
        const next = !showAllLegacy;
        setShowAllLegacy(next);
        includeAllRef.current = next;
        setMajor(""); setRefreshing(true); setError("");
        try {
          setList(normalizeStyleLibrary(await call("listStyles", { includeAll: next })));
        } catch (e) {
          setError(`切换画风范围失败：${e?.message || String(e)}`);
        } finally {
          setRefreshing(false);
        }
      };

      useEffect(() => { loadList().catch((e) => setError(e?.message || String(e))); }, [loadList]);
      useEffect(() => {
        styleListRef.current = styleList;
        const fromState = normalizeStyleLibrary(styleList);
        if (!fromState.library.length && !fromState.custom.length) return;
        setList((prev) => {
          const cur = normalizeStyleLibrary(prev);
          return (cur.library.length || cur.custom.length) ? prev : fromState;
        });
      }, [styleList]);
      useEffect(() => {
        if (!task || task.status === "running") return;
        if (lastTask.current === `${task.id}:${task.status}`) return;
        lastTask.current = `${task.id}:${task.status}`;
        setAnalyzing(false);
        if (task.status === "done") loadList().catch(() => {});
      }, [task, loadList]);

      const selectStyle = async (id) => {
        setSelectedId(id); setDetail(null);
        try { const r = await call("getStyle", { styleId: id }); setDetail(r.style); }
        catch (e) { setError(e?.message || String(e)); }
      };

      const apply = async (styleId) => {
        if (pickMode) {
          if (!onPick) { setError("当前没有可用的新建项目上下文。"); return; }
          setBusy(true); setError("");
          try {
            let style = detail && detail.id === styleId ? detail : null;
            if (!style) style = (await call("getStyle", { styleId })).style;
            setBusy(false);
            await onPick(style);
            onClose();
            return;
          } catch (e) { setError(e?.message || String(e)); setBusy(false); return; }
        }
        if (!project?.id) { setError("请先创建项目，再套用画风。"); return; }
        if (dirty && !window.confirm("当前有未保存的修改。套用画风会丢弃这些本地修改（以服务器上的版本为准），继续吗？")) return;
        setBusy(true); setError("");
        try {
          await call("applyStyle", { projectId: project.id, styleId, expectedRevision });
          setBusy(false);
          if (onApplied) await onApplied();
          onClose();
          return;
        } catch (e) { setError(e?.message || String(e)); }
        setBusy(false);
      };

      const removeStyle = async (styleId) => {
        if (!window.confirm("删除这个识别得到的自定义风格？内置画风库不受影响。")) return;
        setBusy(true); setError("");
        try { await call("deleteStyle", { styleId }); if (selectedId === styleId) { setSelectedId(""); setDetail(null); } await loadList(); }
        catch (e) { setError(e?.message || String(e)); }
        setBusy(false);
      };

      const startAnalysis = async () => {
        setError(""); setBusy(true);
        try {
          const opts = { projectId: project?.id, sourceType, note: note.trim() };
          let sourceName = "";
          if (sourceType === "link") {
            if (!/^https?:\/\//i.test(link.trim())) throw new Error("请填写以 http:// 或 https:// 开头的参考链接。");
            opts.link = link.trim(); sourceName = link.trim();
          } else if (sourceType === "image") {
            if (!imageFile) throw new Error("请先选择一张参考图片。");
            opts.frames = [await readImageDataUrl(imageFile)]; sourceName = imageFile.name;
          } else {
            if (!videoFile) throw new Error("请先选择一个视频文件。");
            opts.frames = await extractVideoFrames(videoFile, 6); sourceName = videoFile.name;
            if (!opts.frames.length) throw new Error("没有抽到视频帧。");
          }
          opts.sourceName = sourceName;
          setAnalyzing(true);
          await call("startStyleAnalysis", opts);
          setBusy(false);
          return;
        } catch (e) { setAnalyzing(false); setError(e?.message || String(e)); }
        setBusy(false);
      };

      const cancelAnalysis = async () => {
        try { await call("cancelStyleAnalysis", { taskId: task?.id }); } catch (e) { setError(e?.message || String(e)); }
      };

      const library = list?.library || [];
      const custom = list?.custom || [];
      const allStyles = [...library, ...custom];
      const dimensions = [
        { key: "track", label: "用途" },
        { key: "major", label: "A · 画风大类" },
        { key: "school", label: "B · 画风流派" },
        { key: "fine", label: "C · 细分画风" },
      ];
      const dimValue = (s) => dimension === "track" ? (s.track || "通用") : dimension === "major" ? (s.major || "未分类") : dimension === "school" ? (s.school || "其他") : (s.fine || s.mid || "其他");
      const schoolOrder = list?.taxonomy?.schoolOrder || [
        "东方仙侠写实", "国风3D", "游戏实时CG", "三渲二与卡通3D", "3D乙女美型", "玩偶·定格与积木",
        "水墨国风2D", "国漫2D", "日系动画", "韩漫", "插画与厚涂", "拼贴与风格化",
      ];
      const dimCounts = new Map();
      for (const s of allStyles) {
        const v = dimValue(s);
        if (v) dimCounts.set(v, (dimCounts.get(v) || 0) + 1);
      }
      let dimValues;
      if (dimension === "track") {
        dimValues = ["漫剧", "漫画", "通用"].filter((m) => dimCounts.has(m));
      } else if (dimension === "major") {
        dimValues = ["写实", "动漫"].filter((m) => dimCounts.has(m));
      } else if (dimension === "school") {
        dimValues = [...new Set([...schoolOrder.filter((m) => dimCounts.has(m)), ...dimCounts.keys()])];
      } else {
        dimValues = [...dimCounts.keys()].sort((a, b) => (dimCounts.get(b) - dimCounts.get(a)) || a.localeCompare(b, "zh-Hans-CN"));
      }
      for (const v of dimCounts.keys()) if (!dimValues.includes(v)) dimValues.push(v);
      const q = query.trim().toLowerCase();
      const qMatch = (s) => !q || [s.name, s.track, s.major, s.school, s.fine, s.mid, s.category, s.description, Array.isArray(s.keywords) ? s.keywords.join(" ") : s.keywords, Array.isArray(s.tags) ? s.tags.join(" ") : s.tags, Array.isArray(s.palette) ? s.palette.join(" ") : s.palette].filter(Boolean).join(" ").toLowerCase().includes(q);
      const match = (s) => ((major === "__mine" ? s.source === "analyzed" : (!major || dimValue(s) === major)) && qMatch(s));
      const lib = major === "__mine" ? [] : library.filter(match);
      const mine = custom.filter(match);
      const filterActive = !!(q || major);
      const taskRunning = task?.status === "running";
      const showTask = !!(task && (analyzing || taskRunning || task.status === "done" || task.status === "error" || task.status === "cancelled"));
      const detailSummary = detail ? allStyles.find((s) => s.id === detail.id) : null;

      const card = (s, source) => h("div", { key: s.id, style: S.styleCard(selectedId === s.id), onClick: () => selectStyle(s.id) },
        s.preview
          ? h("img", { src: s.preview, alt: `${s.name} 画风预览`, loading: "lazy", style: S.styleThumb })
          : null,
        h("div", { style: S.rowBetween },
          h("span", { style: { fontWeight: 700, fontSize: 12 } }, s.name),
          h("div", { style: { display: "flex", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" } },
            s.track ? h("span", { style: S.chip(s.track === "漫画" ? "warn" : "ok") }, s.track) : null,
            source === "custom" && s.favorite ? h("span", { style: S.chip("warn") }, "常用") : (source === "custom" ? h("span", { style: S.chip("warn") }, "自定义") : null),
          ),
        ),
        h("div", { style: S.hint }, [s.major, s.school, s.fine].filter(Boolean).join(" · ")),
        h("div", { style: { ...S.hint, marginTop: 3 } }, trunc(s.description || "", 70)),
      );

      return h("div", { style: S.overlay, onClick: (e) => { if (e.target === e.currentTarget && !busy) onClose(); } },
        h("div", { style: S.modal },
          h("div", { style: S.rowBetween },
            h("div", { style: S.kicker }, "风格库与参考画风识别"),
            h(Btn, { small: true, onClick: onClose, disabled: busy }, "关闭"),
          ),
          h("div", { style: S.p }, pickMode
            ? "先选一个画风用于新建项目；也可以切到「识别参考画风」上传参考图、视频或链接。这里只判断画风，不会复制其中的人物与场景设定。"
            : "所有镜头图、视频、三视图、场景参考与漫画格都会自动加上所选画风的锁定前缀；同一项目全程只使用一种画风。参考图/视频/链接只用于判断画风，不会复制其中的人物与场景设定。"),
          h("div", { style: S.segmented },
            h("button", { type: "button", style: S.segBtn(mode === "library"), onClick: () => setMode("library") }, `风格库（${library.length + custom.length}）`),
            h("button", { type: "button", style: S.segBtn(mode === "analyze"), onClick: () => setMode("analyze") }, "识别参考画风"),
          ),
          error ? h("div", { style: S.errBox }, error) : null,
          pickMode ? h("div", { style: S.warnBox }, "正在为新建项目选择画风。选中后会带入新建表单，创建项目时一并锁定。") : null,
          !pickMode && project ? (project.content?.style?.presetId
            ? h("div", { style: S.okBox }, `当前项目已锁定画风：${project.content.style.name || project.content.style.presetId}`)
            : h("div", { style: S.warnBox }, "当前项目还没有应用风格库画风。建议先选择或识别一个画风，再生成分镜与提示词。")) : null,

          mode === "library" ? h("div", null,
            h("div", { style: S.fieldLabel, marginBottom: 4 }, `画风类型（内置 ${library.length} 种 + 自定义 ${custom.length} 种）`),
            h("div", { style: S.hint, marginBottom: 6 }, "默认只列现在 AI 漫剧与 AI 漫画的主流风格；每个风格都绑定了本地真实管线与手写英文基本提示词，所以“选了它就能出那种画面”。「用途」是漫剧/漫画的生产定位，「A/B/C」是画风分类，都不是视频/漫画创作类型。"),
            h("div", { style: { ...S.hint, marginBottom: 6 } }, "内置库不预置预览图；需要显示图片时，可把图片放到 lib/style-previews/<风格id>.jpg（详情里有风格 id），重新打开画风库即可刷新。"),
            h("div", { style: S.segmented },
              dimensions.map((d) => h("button", { key: d.key, type: "button", style: S.segBtn(dimension === d.key), onClick: () => { setDimension(d.key); setMajor(""); } }, d.label)),
            ),
            h("div", { style: { ...S.hint, marginBottom: 4 } }, `当前：${dimensions.find((d) => d.key === dimension)?.label || ""}`),
            h("div", { style: S.catChips },
              h("button", { type: "button", style: S.catChip(!major), onClick: () => setMajor("") }, `全部（${library.length + custom.length}）`),
              dimValues.map((m) => h("button", { key: m, type: "button", style: S.catChip(major === m), onClick: () => setMajor(m) }, `${m}（${dimCounts.get(m) || 0}）`)),
              h("button", { type: "button", style: S.catChip(major === "__mine"), onClick: () => setMajor("__mine") }, `常用 / 我的风格（${custom.length}）`),
            ),
            h("div", { style: S.row, marginBottom: 6 },
              h("input", { style: { ...S.input, flex: "1 1 220px" }, placeholder: "搜索风格名 / 大类 / 流派 / 细分 / 关键词 / 描述", value: query, onChange: (e) => setQuery(e.target.value) }),
              h(Btn, { small: true, onClick: refreshList, disabled: refreshing || busy }, refreshing ? "刷新中…" : "刷新画风库"),
              h(Btn, { small: true, onClick: toggleLegacy, disabled: refreshing || busy }, showAllLegacy ? "只看主流" : "显示全部旧版"),
              (query || major) ? h(Btn, { small: true, onClick: () => { setQuery(""); setMajor(""); } }, "清空筛选") : null,
            ),
            list ? null : h("div", { style: S.p }, "正在加载风格库…"),
            mine.length ? h("div", null,
              h("div", { style: S.h }, `常用 / 我的风格（${mine.length}）`),
              h("div", { style: S.styleGrid }, mine.map((s) => h("div", { key: s.id, style: { position: "relative" } },
                card(s, "custom"),
                h("button", { type: "button", title: "删除自定义风格", onClick: (e) => { e.stopPropagation(); removeStyle(s.id); }, style: { position: "absolute", top: 4, right: 4, border: 0, background: "rgba(255,253,248,.85)", color: C.danger, borderRadius: 5, fontSize: 10, padding: "1px 4px", cursor: "pointer" } }, "删"),
              ))),
              h("div", { style: { height: 8 } }),
            ) : null,
            major === "__mine" && !mine.length ? h("div", { style: S.p }, q ? "没有匹配的风格。" : "还没有上传或识别风格。切到「识别参考画风」上传参考图、视频或链接即可创建。") : null,
            major !== "__mine" ? h("div", { style: S.h }, `内置 ${library.length} 风格库（${filterActive ? `${lib.length} 个匹配` : `${lib.length} 种`}）`) : null,
            major !== "__mine" && lib.length ? h("div", { style: S.styleGrid }, lib.map((s) => card(s, "library"))) : null,
            major !== "__mine" && !lib.length && list ? h("div", { style: S.p }, "没有匹配的内置风格。") : null,
            detail ? h("div", { style: { ...S.card, marginTop: 8 } },
              detailSummary?.preview ? h("img", { src: detailSummary.preview, alt: `${detail.name} 画风预览`, style: { ...S.img, maxHeight: 260 } }) : null,
              h("div", { style: S.rowBetween },
                h("div", { style: S.h }, `${detail.name}${detail.category ? ` · ${detail.category}` : ""}`),
                h("div", { style: S.row },
                  detail.source === "analyzed" ? h("span", { style: S.chip("warn") }, "AI 识别") : h("span", { style: S.chip() }, "内置"),
                  h(Btn, { kind: "primary", onClick: () => apply(detail.id), disabled: busy || (pickMode ? !onPick : !project) }, pickMode ? "用这个画风新建" : "一键套用到当前项目"),
                ),
              ),
              detail.category ? h("div", { style: S.hint }, `分类：${detail.category}`) : null,
              h("div", { style: S.hint }, `A 画风大类：${detail.major || "-"}　B 画风流派：${detail.school || detailSummary?.school || "-"}　C 细分画风：${detail.fine || detailSummary?.fine || detail.mid || "-"}`),
              h("div", { style: S.hint }, `风格 ID：${detail.id}`),
              detail.description ? h("div", { style: S.p }, detail.description) : null,
              h("div", { style: S.fieldLabel }, "中文画风提示词（将锁定到每次生成）"),
              h("pre", { style: S.pre }, detail.prompt || "（无）"),
              detail.promptEn ? h("div", null, h("div", { style: { ...S.fieldLabel, marginTop: 6 } }, "英文画风提示词"), h("pre", { style: S.pre }, detail.promptEn)) : null,
              detail.evidence?.length ? h("div", { style: { ...S.hint, marginTop: 6 } }, `识别依据：${detail.evidence.join("；")}`) : null,
            ) : null,
          ) : null,

          mode === "analyze" ? h("div", null,
            h("div", { style: S.segmented },
              ...["image", "video", "link"].map((t) => h("button", { key: t, type: "button", style: S.segBtn(sourceType === t), onClick: () => setSourceType(t) }, t === "image" ? "图片" : t === "video" ? "视频" : "链接")),
            ),
            sourceType === "image" ? h("div", { style: S.card },
              h("div", { style: S.h }, "上传参考图片"),
              h("div", { style: S.p }, "JPG / PNG / WEBP，单张；客户端会自动压缩到最长边 1600px 再交给 DSH 当前会话模型。"),
              h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", style: S.input, onChange: (e) => { setImageFile(e.target.files?.[0] || null); setError(""); } }),
              imageFile ? h("div", { style: S.hint, marginTop: 4 }, `已选择：${imageFile.name}（${Math.round(imageFile.size / 1024)} KB）`) : null,
            ) : null,
            sourceType === "video" ? h("div", { style: S.card },
              h("div", { style: S.h }, "上传参考视频"),
              h("div", { style: S.p }, "浏览器会在本地抽取 6 帧（头、中、尾等时间点），只把帧图片发给 DSH 当前会话模型；不会上传整个视频。支持 MP4 / WebM；解码失败时请改传几张视频截图。"),
              h("input", { type: "file", accept: "video/mp4,video/webm,video/quicktime", style: S.input, onChange: (e) => { setVideoFile(e.target.files?.[0] || null); setError(""); } }),
              videoFile ? h("div", { style: S.hint, marginTop: 4 }, `已选择：${videoFile.name}（${Math.round(videoFile.size / 1048576)} MB）`) : null,
            ) : null,
            sourceType === "link" ? h("div", { style: S.card },
              h("div", { style: S.h }, "输入参考链接"),
              h("div", { style: S.p }, "后端会用 ffmpeg 尝试抓取链接中的图片或视频帧（B 站等需要登录/反爬的站点可能失败），再交给 DSH 当前会话模型分析。"),
              h("input", { style: S.input, placeholder: "https://…", value: link, onChange: (e) => setLink(e.target.value) }),
            ) : null,
            h("div", { style: S.card },
              h(Field, { label: "补充说明（可选）", value: note, multiline: true, rows: 2, onChange: setNote, placeholder: "例如：主要看它的色彩和水墨线条，不要学它的角色设计" }),
              h("div", { style: S.footer },
                h(Btn, { kind: "primary", onClick: startAnalysis, disabled: busy || taskRunning }, taskRunning ? "正在识别…" : "开始识别画风"),
                taskRunning ? h(Btn, { kind: "danger", onClick: cancelAnalysis }, "取消识别") : null,
              ),
              h("div", { style: S.hint, marginTop: 4 }, "识别结果必须命中内置画风库中的标准名；无法归类时会给出最接近的 2–3 个候选。识别由 DSH 当前会话模型完成，模型需支持图片输入（多模态）；可在 DSH 模型选择器里切换。"),
            ),
            showTask ? h("div", { style: S.card },
              h("div", { style: S.rowBetween },
                h("div", { style: S.h }, `识别过程${task.status === "running" ? "（实时）" : ""}`),
                h("div", { style: S.row },
                  h("span", { style: S.chip(task.status === "done" ? "ok" : task.status === "error" ? "danger" : task.status === "cancelled" ? "warn" : "warn") }, task.status === "running" ? "进行中" : task.status === "done" ? "完成" : task.status === "error" ? "失败" : "已取消"),
                  task.status === "done" && task.styleId ? h(Btn, { kind: "primary", onClick: () => apply(task.styleId), disabled: busy || (pickMode ? !onPick : !project) }, pickMode ? "用这个画风新建" : "套用这个画风") : null,
                ),
              ),
              task.coverage ? h("div", { style: S.hint }, `分析范围：${task.coverage} · 帧数：${task.frameCount || 0} · 来源：${task.sourceName || ""}`) : null,
              task.styleName ? h("div", { style: S.okBox, marginTop: 6 }, `分类：${task.libraryId && task.libraryId !== task.styleId ? `内置 ${task.libraryId} · ` : ""}${task.styleName} · 置信度 ${Math.round((task.style?.confidence ?? 0) * 100)}%`) : null,
              task.warnings?.length ? h("div", { style: S.warnBox }, task.warnings.join("；")) : null,
              task.error ? h("div", { style: S.errBox }, task.error) : null,
              h("pre", { style: S.pre }, trunc(task.detail || "", 7000) || "等待 DSH 模型输出…"),
              task.reasoning ? h("details", { style: { marginTop: 6 } }, h("summary", { style: S.fieldLabel }, "思考过程（推理模型）"), h("pre", { style: S.pre }, trunc(task.reasoning, 5000))) : null,
              task.style ? h("div", { style: { marginTop: 8 } },
                h("div", { style: { ...S.fieldLabel, marginBottom: 4 } }, "识别结果："),
                h("pre", { style: S.pre }, `名称：${task.style.name}\n分类：${task.style.major || ""} / ${task.style.mid || ""}\n置信度：${task.style.confidence}\n标签：${(task.style.tags || []).join("、")}\n配色：${(task.style.palette || []).join("、")}\n\n中文提示词：\n${task.style.prompt || ""}\n\n英文提示词：\n${task.style.promptEn || ""}\n\n负面词：\n${task.style.negativePrompt || ""}\n\n识别依据：\n${(task.style.evidence || []).join("；")}`),
                task.style.analysisText ? h("div", { style: { marginTop: 6 } }, h("div", { style: S.fieldLabel }, "视觉分析说明"), h("div", { style: S.p }, task.style.analysisText)) : null,
              ) : null,
            ) : null,
          ) : null,
        ),
      );
    }

    /* ================= 漫画阅读器 ================= */
    function ComicReader({ pages, pageIndex, onPageIndex, characters, artifactUrls, artifacts, title, onClose }) {
      const canvasRef = useRef(null);
      const rootRef = useRef(null);
      const [drawing, setDrawing] = useState(false);
      const [fullscreen, setFullscreen] = useState(false);
      const total = (pages || []).length;
      const safeIndex = Math.max(0, Math.min(total - 1, Number(pageIndex) || 0));
      const page = (pages || [])[safeIndex] || null;
      const charsMap = {};
      (characters || []).forEach((c) => { charsMap[c.id] = c.name; });
      const pageKey = JSON.stringify(page || null);
      const urlsKey = Object.keys(artifactUrls || {}).sort().map((k) => `${k}:${artifactUrls[k]?.length || 0}`).join("|");
      const artKey = Object.keys(artifacts || {}).sort().map((k) => `${k}:${artifacts[k]?.asset || ""}`).join("|");

      useEffect(() => {
        let cancelled = false;
        const draw = async () => {
          const canvas = canvasRef.current;
          if (!canvas || !page) return;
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
            if (name && artifactUrls?.[name]) { try { images[p.id] = await loadImage(artifactUrls[name]); } catch { /* ignore */ } }
          }));
          if (cancelled) { setDrawing(false); return; }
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

      const go = (delta) => {
        const next = Math.max(0, Math.min(total - 1, safeIndex + delta));
        if (next !== safeIndex) onPageIndex(next);
      };

      useEffect(() => {
        const onKey = (e) => {
          if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); go(-1); }
          else if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") { e.preventDefault(); go(1); }
          else if (e.key === "Escape") {
            if (document.fullscreenElement) return;
            e.preventDefault();
            onClose();
          }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
      }, [safeIndex, total, onPageIndex]);

      useEffect(() => {
        const onFs = () => setFullscreen(!!document.fullscreenElement);
        document.addEventListener("fullscreenchange", onFs);
        return () => document.removeEventListener("fullscreenchange", onFs);
      }, []);

      const toggleFullscreen = async () => {
        try {
          if (!document.fullscreenElement) await rootRef.current?.requestFullscreen?.();
          else await document.exitFullscreen?.();
        } catch { /* ignore */ }
      };

      const bar = (extra) => ({ ...extra, border: `1px solid ${C.line}`, background: C.card, color: C.ink, borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer", fontFamily: C.sans });

      return h("div", { ref: rootRef, style: { position: "fixed", inset: 0, zIndex: 200, background: "rgba(12,10,14,.96)", display: "flex", flexDirection: "column", color: "#fff", fontFamily: C.sans } },
        h("div", { style: { display: "flex", alignItems: "center", gap: 8, padding: "10px 14px", borderBottom: "1px solid rgba(255,255,255,.12)", flexWrap: "wrap" } },
          h("div", { style: { fontWeight: 700, fontSize: 14 } }, `漫画阅读${title ? ` · ${title}` : ""}`),
          h("span", { style: { opacity: 0.75, fontSize: 12 } }, `第 ${safeIndex + 1} / ${total} 页`),
          h("div", { style: { flex: 1 } }),
          h("select", {
            value: safeIndex, onChange: (e) => onPageIndex(Number(e.target.value)),
            style: { ...bar({}), padding: "5px 8px", maxWidth: 220 },
          }, (pages || []).map((p, i) => h("option", { key: p.id || i, value: i }, `第 ${p.pageNo || i + 1} 页${p.title ? ` · ${p.title}` : ""}`))),
          h("button", { type: "button", style: bar({}), onClick: () => go(-1), disabled: safeIndex <= 0 }, "‹ 上一页"),
          h("button", { type: "button", style: bar({}), onClick: () => go(1), disabled: safeIndex >= total - 1 }, "下一页 ›"),
          h("button", { type: "button", style: bar({}), onClick: toggleFullscreen }, fullscreen ? "退出全屏" : "全屏"),
          h("button", { type: "button", style: bar({}), onClick: async () => { if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch { /* ignore */ } } onClose(); } }, "关闭"),
        ),
        h("div", {
          style: { flex: 1, minHeight: 0, overflow: "auto", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, position: "relative" },
        },
          safeIndex > 0 ? h("button", { type: "button", "aria-label": "上一页", onClick: () => go(-1), style: { position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", width: 42, height: 64, borderRadius: 10, border: "1px solid rgba(255,255,255,.3)", background: "rgba(0,0,0,.45)", color: "#fff", fontSize: 24, cursor: "pointer", zIndex: 2 } }, "‹") : null,
          safeIndex < total - 1 ? h("button", { type: "button", "aria-label": "下一页", onClick: () => go(1), style: { position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", width: 42, height: 64, borderRadius: 10, border: "1px solid rgba(255,255,255,.3)", background: "rgba(0,0,0,.45)", color: "#fff", fontSize: 24, cursor: "pointer", zIndex: 2 } }, "›") : null,
          h("canvas", { ref: canvasRef, style: { maxWidth: "100%", maxHeight: "100%", width: "auto", height: "auto", display: "block", background: "#fff", borderRadius: 4, boxShadow: "0 12px 40px rgba(0,0,0,.55)" } }),
        ),
        !page ? h("div", { style: { padding: 30, textAlign: "center" } }, "还没有漫画页。") : null,
        h("div", { style: { textAlign: "center", padding: "8px 14px", fontSize: 11, opacity: 0.65, borderTop: "1px solid rgba(255,255,255,.1)" } }, "← / → 或 PageUp / PageDown 翻页 · Esc 关闭 · 支持全屏阅读"),
      );
    }

    /* ================= 主面板 ================= */
    function Panel({ sessionId, remote, pageMode, onClose }) {
      const [state, setState] = useState(null);
      const [phase, setPhase] = useState("loading");
      const [error, setError] = useState(null);
      const [conflict, setConflict] = useState(false);
      const [toast, setToast] = useState(null);
      const [tab, setTab] = useState(() => (pageMode ? "timeline" : "project"));
      const [content, setContent] = useState(null);
      const [dirty, setDirty] = useState(false);
      const [localBusy, setLocalBusy] = useState(false);
      const [batch, setBatch] = useState(null);
      const [instr, setInstr] = useState("");
      const [newProj, setNewProj] = useState(emptyProjectDraft());
      const [confirmDelete, setConfirmDelete] = useState(false);
      const [settingsDraft, setSettingsDraft] = useState(null);
      const [settingsDirty, setSettingsDirty] = useState(false);
      const [assetUrls, setAssetUrls] = useState({});
      const [assetErrors, setAssetErrors] = useState({});
      const [selectedActivityId, setSelectedActivityId] = useState(null);
      const [composeTargetKey, setComposeTargetKey] = useState("");
      const [composed, setComposed] = useState(null);
      const [openPanelKey, setOpenPanelKey] = useState("");
      const [styleOpen, setStyleOpen] = useState(false);
      const [stylePick, setStylePick] = useState(false);
      const [selectedNodeKey, setSelectedNodeKey] = useState("");
      const [home, setHome] = useState(true);
      const [createType, setCreateType] = useState("");
      const [panelRetry, setPanelRetry] = useState({});
      const [readerOpen, setReaderOpen] = useState(false);
      const [readerPage, setReaderPage] = useState(0);

      const stateRef = useRef(null);
      const contentRef = useRef(null);
      const revRef = useRef(null);
      const dirtyRef = useRef(false);
      const settingsDraftRef = useRef(null);
      const settingsDirtyRef = useRef(false);
      const busyRef = useRef(false);
      const inFlightRef = useRef(false);
      const queuedLoadRef = useRef(null);
      const assetUrlsRef = useRef({});
      const assetLoadingRef = useRef(new Set());
      const currentProjectIdRef = useRef(null);
      const aliveRef = useRef(true);
      const pollRef = useRef(null);
      const batchRef = useRef({ active: false, stop: false, jobId: "" });
      const panelRetryRef = useRef({});
      const retryTimersRef = useRef({});

      const call = useCallback(async (method, options = {}) => {
        let r;
        try { r = await remote[method](sessionId, options || {}); }
        catch (e) { const err = new Error(e?.message || String(e)); err.code = e?.code; throw err; }
        return unwrap(r);
      }, [remote, sessionId]);

      const load = useCallback(async (forceContent, silent) => {
        if (!remote) return;
        if (inFlightRef.current) {
          if (!silent || forceContent) queuedLoadRef.current = { forceContent: !!forceContent, silent: !!silent };
          return;
        }
        if (pollRef.current) pollRef.current = true;
        inFlightRef.current = true;
        try {
          const r = await call("getState", {});
          if (!aliveRef.current) return;
          const prevId = stateRef.current?.project?.id ?? null;
          const pChanged = (r.project?.id ?? null) !== prevId;
          let next = r;
          if (r.project && dirtyRef.current && contentRef.current && !forceContent && !pChanged) {
            next = { ...r, project: { ...r.project, content: contentRef.current, contentRevision: revRef.current } };
          }
          stateRef.current = next;
          setState(next);
          if (r.project && (!dirtyRef.current || forceContent || pChanged)) {
            contentRef.current = r.project.content;
            revRef.current = r.project.contentRevision;
            setContent(r.project.content);
            dirtyRef.current = false; setDirty(false);
          }
          if ((r.project?.id ?? null) !== currentProjectIdRef.current) {
            currentProjectIdRef.current = r.project?.id ?? null;
            assetUrlsRef.current = {}; setAssetUrls({});
            assetLoadingRef.current = new Set(); setAssetErrors({});
            setComposed(null); setComposeTargetKey(""); setSelectedActivityId(null); setSelectedNodeKey("");
            setError(null); setConflict(false); setConfirmDelete(false); setOpenPanelKey("");
            setReaderOpen(false); setReaderPage(0);
            Object.values(retryTimersRef.current).forEach((t) => clearTimeout(t)); retryTimersRef.current = {};
            panelRetryRef.current = {}; setPanelRetry({});
          }
          if (!settingsDirtyRef.current || forceContent) {
            settingsDraftRef.current = r.settings;
            setSettingsDraft(r.settings);
            settingsDirtyRef.current = false; setSettingsDirty(false);
          }
          setPhase("ready");
          if (!silent) setError(null);
        } catch (e) {
          if (!aliveRef.current) return;
          if (!silent || !stateRef.current) { setError(e?.message || String(e)); setPhase((p) => (p === "ready" ? "ready" : "error")); }
        } finally {
          inFlightRef.current = false;
          const queued = queuedLoadRef.current;
          if (queued) {
            queuedLoadRef.current = null;
            setTimeout(() => { load(queued.forceContent, queued.silent); }, 0);
          }
        }
      }, [call, remote]);

      useEffect(() => {
        aliveRef.current = true;
        if (!remote) { setPhase("error"); setError("面板服务尚未就绪，请等待插件加载完成或刷新页面。"); return () => { aliveRef.current = false; }; }
        load(true, false);
        return () => { aliveRef.current = false; };
      }, [load, remote]);
      useEffect(() => { panelRetryRef.current = panelRetry; }, [panelRetry]);
      useEffect(() => () => { Object.values(retryTimersRef.current).forEach((t) => clearTimeout(t)); retryTimersRef.current = {}; }, []);

      const busy = !!(state?.busy?.ai || state?.busy?.generation || state?.busy?.style);
      useEffect(() => { busyRef.current = busy; }, [busy]);

      useEffect(() => {
        if (phase !== "ready" || !remote) return undefined;
        const timer = setInterval(() => {
          if (typeof document !== "undefined" && document.hidden) return;
          if (inFlightRef.current) return;
          load(false, true);
        }, busy ? 1100 : 2600);
        return () => clearInterval(timer);
      }, [phase, load, remote, busy]);

      useEffect(() => {
        if (!toast) return undefined;
        const t = setTimeout(() => { if (aliveRef.current) setToast(null); }, 3600);
        return () => clearTimeout(t);
      }, [toast]);

      const setErrorNow = (e) => {
        const msg = e?.message || String(e);
        setError(msg);
        if (e?.code === "REVISION_CONFLICT" || /REVISION_CONFLICT|内容已被其他操作更新/.test(msg)) setConflict(true);
      };

      const editContent = (mutator) => {
        if (!contentRef.current) return;
        const next = structuredClone(contentRef.current);
        mutator(next);
        contentRef.current = next;
        setContent(next);
        dirtyRef.current = true; setDirty(true);
      };

      const editSettings = (mutator) => {
        if (!settingsDraftRef.current) return;
        const next = structuredClone(settingsDraftRef.current);
        mutator(next);
        settingsDraftRef.current = next;
        setSettingsDraft(next);
        settingsDirtyRef.current = true; setSettingsDirty(true);
      };

      const runAction = async (fn, message, reloadAfter = false) => {
        if (localBusy) return undefined;
        setLocalBusy(true);
        setError(null); setConflict(false);
        try {
          const out = await fn();
          if (message) setToast(message);
          if (reloadAfter) await load(true, true);
          return out;
        } catch (e) {
          setErrorNow(e);
          return undefined;
        } finally {
          if (aliveRef.current) setLocalBusy(false);
        }
      };

      const refresh = useCallback(async (force) => {
        if (force && dirtyRef.current && !window.confirm("有未保存的修改，刷新会丢弃它们，继续吗？")) return;
        await load(!!force, false);
        if (aliveRef.current) setToast("已刷新");
      }, [load]);

      useEffect(() => {
        if (tab !== "process") return undefined;
        const p = state?.project?.activity ?? [];
        if (selectedActivityId && p.some((a) => a.id === selectedActivityId)) return undefined;
        const running = [...p].reverse().find((a) => a.status === "running");
        setSelectedActivityId(running?.id ?? p[p.length - 1]?.id ?? null);
        return undefined;
      }, [tab, state?.project?.activity, state?.project?.id, selectedActivityId]);

      /* ---- 保存/项目 ---- */
      const saveContent = async () => {
        if (!dirtyRef.current || !contentRef.current || !stateRef.current?.project) return;
        await runAction(async () => {
          const saved = await call("saveProject", { projectId: stateRef.current.project.id, content: contentRef.current, expectedRevision: revRef.current });
          if (saved?.content) {
            contentRef.current = saved.content; setContent(saved.content);
            revRef.current = saved.contentRevision;
          }
          dirtyRef.current = false; setDirty(false);
          setState((prev) => (prev && prev.project ? { ...prev, project: { ...prev.project, content: contentRef.current, contentRevision: revRef.current } } : prev));
        }, "修改已保存", false);
      };

      const switchProject = async (id) => {
        if (!id) return;
        if (id === stateRef.current?.project?.id) {
          setHome(false); setCreateType(""); setStylePick(false);
          return;
        }
        if (dirtyRef.current && !window.confirm("当前项目有未保存修改，切换后会丢弃，继续吗？")) return;
        await runAction(async () => {
          await call("openProject", { projectId: id });
          dirtyRef.current = false; setDirty(false);
          setHome(false); setCreateType(""); setStylePick(false);
          await load(true, true);
        }, "已切换项目");
      };

      const createProject = async () => {
        const type = createType === "comic" ? "comic" : "video";
        if (dirtyRef.current && !window.confirm("当前项目有未保存修改，新建后会自动切换到新项目，继续吗？")) return;
        const draft = newProj;
        if (!draft.novelText.trim()) {
          setErrorNow(new Error("请先填写小说原文，不能创建空项目。"));
          return;
        }
        await runAction(async () => {
          const options = { title: draft.title.trim() || "未命名小说", format: type, novelText: draft.novelText };
          if (draft.styleId) options.styleId = draft.styleId;
          await call("createProject", options);
          dirtyRef.current = false; setDirty(false);
          setNewProj(emptyProjectDraft());
          setCreateType(""); setHome(false); setStylePick(false);
          await load(true, true);
          setTab("timeline");
        }, type === "comic" ? "漫画项目已创建。下一步可以做漫画全流程，或分阶段生成。" : "视频项目已创建。下一步可以做视频全流程，或分阶段生成。");
      };

      const beginCreate = (type) => {
        setNewProj({ ...emptyProjectDraft(), format: type === "comic" ? "comic" : "video" });
        setCreateType(type === "comic" ? "comic" : "video");
        setHome(false); setStylePick(false); setStyleOpen(false);
      };
      const goHome = () => {
        setCreateType(""); setStylePick(false); setHome(true);
      };

      const deleteProject = async () => {
        if (!stateRef.current?.project) return;
        if (!confirmDelete) { setConfirmDelete(true); return; }
        await runAction(async () => {
          await call("deleteProject", { projectId: stateRef.current.project.id });
          dirtyRef.current = false; setDirty(false); setConfirmDelete(false);
          setCreateType(""); setHome(true);
          await load(true, true);
        }, "项目已删除");
      };

      const deleteProjectFromHome = async (p) => {
        if (!p || localBusy) return;
        if (!window.confirm(`确定删除「${p.title || "未命名"}」？项目内容与生成素材会一起删除，无法恢复。`)) return;
        await runAction(async () => {
          await call("deleteProject", { projectId: p.id });
          if (stateRef.current?.project?.id === p.id) {
            dirtyRef.current = false; setDirty(false);
            contentRef.current = null; setContent(null);
            setCreateType(""); setHome(true);
          }
          await load(true, true);
        }, "项目已删除");
      };

      const deleteActivityRecord = async (activityId) => {
        if (!activityId || localBusy) return;
        if (!window.confirm("删除这条 AI 过程记录？只删除记录，不改动剧本、分镜、人物、场景与已生成产物。")) return;
        await runAction(async () => {
          await call("deleteActivity", { projectId: stateRef.current.project.id, activityId });
          if (selectedActivityId === activityId) setSelectedActivityId(null);
          await load(true, true);
        }, "活动记录已删除");
      };

      const deleteJobRecord = async (jobId) => {
        if (!jobId || localBusy) return;
        if (!window.confirm("删除这条生成任务记录？只删除任务记录，已生成的产物文件仍保留在「产物列表」里。")) return;
        await runAction(async () => {
          await call("deleteJob", { projectId: stateRef.current.project.id, jobId });
          await load(true, true);
        }, "生成任务记录已删除");
      };

      const exportNow = async (kind) => {
        if (!stateRef.current?.project) return;
        await runAction(async () => {
          const r = await call("exportProject", { projectId: stateRef.current.project.id, kind });
          download(r.filename, r.mime, r.content);
          setToast(`已导出 ${r.filename}`);
        }, null);
      };

      /* ---- AI / 生成 ---- */
      const startAiAction = async (action) => {
        if (!stateRef.current?.project || !apBusy(false)) return;
        if (batchRef.current.active) {
          setErrorNow(new Error("漫画批量生成中，请等待完成或先停止批处理，再启动 AI。"));
          return;
        }
        if (dirtyRef.current) {
          setErrorNow(new Error("有未保存的修改。请先点击顶部「保存修改」（或刷新丢弃），再启动 AI，避免与 AI 写入发生版本冲突。"));
          return;
        }
        if (!hasCreationContent(contentRef.current)) {
          setErrorNow(new Error("项目里还没有小说原文或创作内容。请先在「项目」页填写并保存小说原文，再启动 AI 创作。"));
          return;
        }
        if (!stateRef.current?.dshModel) {
          setErrorNow(new Error("当前 DSH 会话还没有选择模型。请在 DSH 会话顶部选择一个可用模型，再启动 AI 创作。"));
          return;
        }
        const p = contentRef.current?.format === "comic" ? "comic" : "video";
        if ((action === "comic" && p !== "comic") || (action === "dialogues" && p === "comic") || (action === "bubbles" && p !== "comic")) {
          setErrorNow(new Error(
            action === "comic" ? "当前项目是视频短剧形态，请到「项目」页新建漫画形态项目。"
              : action === "bubbles" ? "只有漫画形态项目需要补气泡。"
                : "漫画形态项目用「漫画」页生成画格与气泡；台词请在漫画气泡里写。",
          ));
          return;
        }
        await runAction(async () => {
          const r = await call("startAi", { projectId: stateRef.current.project.id, action, instruction: instr });
          setSelectedActivityId(null);
          if (!pageMode) setTab("process");
          void r;
        }, "AI 已开始，过程会实时显示在本面板");
      };
      const apBusy = (checking) => {
        if (checking) return !!stateRef.current?.busy?.ai;
        return !localBusy && !stateRef.current?.busy?.ai;
      };
      const cancelAiNow = async () => {
        await runAction(async () => { await call("cancelAi", { projectId: stateRef.current.project.id }); }, "已请求取消 AI 任务");
      };
      const pauseAiNow = async () => {
        await runAction(async () => { await call("pauseAi", { projectId: stateRef.current.project.id }); }, "已暂停 AI 任务，点击顶部「继续」可接着生成");
      };
      const resumeAiNow = async () => {
        await runAction(async () => { const r = await call("resumeAi", { projectId: stateRef.current.project.id }); setSelectedActivityId(r?.activityId || null); }, "已继续 AI 任务");
      };
      const setAdultModeNow = async (patch) => {
        const tierName = { L1: "温和", L2: "中等", L3: "详细", L4: "露骨" }[patch.tier] || "";
        const msg = patch.enabled === false ? "已关闭成人向创作模式" : patch.enabled === true ? "已开启成人向创作模式" : (tierName ? `场景强度已切换为 ${tierName}` : "已更新成人向模式设置");
        await runAction(async () => { await call("setAdultMode", patch); }, msg);
      };
      const startGen = async (kind, targetType, targetId, extra = {}) => {
        if (!stateRef.current?.project || localBusy) return;
        if (batchRef.current.active) {
          setErrorNow(new Error("漫画批量生成中，请等待完成或先停止批处理，再单独生成。"));
          return;
        }
        if (dirtyRef.current) {
          setErrorNow(new Error("有未保存的修改。请先保存（或刷新丢弃）再提交生成，确保生成使用最新设定与提示词。"));
          return;
        }
        const opts = { projectId: stateRef.current.project.id, kind, targetType, targetId };
        if (extra.prompt) opts.prompt = extra.prompt;
        if (extra.negativePrompt) opts.negativePrompt = extra.negativePrompt;
        if (extra.seed !== undefined && extra.seed !== null) opts.seed = extra.seed;
        await runAction(async () => { await call("startGeneration", opts); }, "生成任务已提交，可在「过程」查看实时进度");
      };
      const cancelJob = async (jobId) => {
        await runAction(async () => { await call("cancelGeneration", { projectId: stateRef.current.project.id, jobId }); }, "已请求取消生成任务");
      };
      const pauseJob = async (jobId) => {
        await runAction(async () => { await call("pauseGeneration", { projectId: stateRef.current.project.id, jobId }); }, "已暂停生成任务，点击顶部「继续」可重新提交");
      };
      const resumeJob = async (jobId) => {
        await runAction(async () => { await call("resumeGeneration", { projectId: stateRef.current.project.id, jobId }); }, "已继续生成任务");
      };
      const clearPanelRetry = (panelId) => {
        const t = retryTimersRef.current[panelId];
        if (t) { clearTimeout(t); delete retryTimersRef.current[panelId]; }
        setPanelRetry((prev) => {
          if (!(panelId in prev)) return prev;
          const next = { ...prev }; delete next[panelId]; panelRetryRef.current = next; return next;
        });
      };
      const findPanelInContent = (panelId) => {
        for (const pg of contentRef.current?.comic?.pages || []) {
          const pn = (pg.panels || []).find((p) => p.id === panelId);
          if (pn) return pn;
        }
        return null;
      };
      const scheduleAutoRetry = (panelId) => {
        if (retryTimersRef.current[panelId]) clearTimeout(retryTimersRef.current[panelId]);
        retryTimersRef.current[panelId] = setTimeout(async () => {
          delete retryTimersRef.current[panelId];
          if (!aliveRef.current) return;
          const project = stateRef.current?.project;
          if (!project) { clearPanelRetry(panelId); return; }
          if (project.artifacts?.[`panel:${panelId}:image`]) { clearPanelRetry(panelId); return; }
          const entry = panelRetryRef.current[panelId];
          if (!entry) return;
          const pn = findPanelInContent(panelId);
          if (!pn) { clearPanelRetry(panelId); return; }
          if (String(pn.visualPrompt || "") !== entry.prompt || String(pn.action || "") !== entry.action) return;
          if (dirtyRef.current || batchRef.current.active || stateRef.current?.busy?.ai || stateRef.current?.busy?.generation) {
            scheduleAutoRetry(panelId);
            return;
          }
          if ((entry.attempts || 0) >= 3) return;
          const nextEntry = { ...entry, attempts: (entry.attempts || 0) + 1 };
          panelRetryRef.current = { ...panelRetryRef.current, [panelId]: nextEntry };
          setPanelRetry((prev) => ({ ...prev, [panelId]: nextEntry }));
          const seed = Math.floor(Math.random() * 2147483646) + 1;
          await startGen("image", "comicPanel", panelId, { seed });
          if (aliveRef.current && !retryTimersRef.current[panelId]) {
            retryTimersRef.current[panelId] = setTimeout(() => {
              delete retryTimersRef.current[panelId];
              if (!aliveRef.current) return;
              const curProject = stateRef.current?.project;
              if (!curProject) return;
              if (curProject.artifacts?.[`panel:${panelId}:image`]) { clearPanelRetry(panelId); return; }
              const curEntry = panelRetryRef.current[panelId];
              if (!curEntry) return;
              const curPanel = findPanelInContent(panelId);
              if (!curPanel) return;
              if (String(curPanel.visualPrompt || "") !== curEntry.prompt || String(curPanel.action || "") !== curEntry.action) return;
              if ((curEntry.attempts || 0) < 3) scheduleAutoRetry(panelId);
            }, 20000);
          }
        }, 4500);
      };
      const regeneratePanel = async (panelId) => {
        if (!stateRef.current?.project || localBusy) return;
        if (dirtyRef.current) {
          await saveContent();
          if (dirtyRef.current) return;
        }
        clearPanelRetry(panelId);
        await startGen("image", "comicPanel", panelId);
      };
      const deletePanelImage = async (panelId) => {
        const project = stateRef.current?.project;
        if (!project || localBusy) return;
        const key = `panel:${panelId}:image`;
        if (!stateRef.current?.project?.artifacts?.[key]) return;
        const pn = findPanelInContent(panelId);
        if (!pn) return;
        if (typeof window !== "undefined" && !window.confirm("删除这张画格图片？删后可修改提示词再生成。")) return;
        const snapshot = { prompt: String(pn.visualPrompt || ""), action: String(pn.action || ""), attempts: 0 };
        await runAction(async () => { await call("deleteArtifact", { projectId: project.id, key }); }, "画格图片已删除");
        if (!aliveRef.current) return;
        const next = { ...panelRetryRef.current, [panelId]: snapshot };
        panelRetryRef.current = next;
        setPanelRetry(next);
        scheduleAutoRetry(panelId);
      };
      const runBatch = async (targetIds, label) => {
        if (!stateRef.current?.project || localBusy || batchRef.current.active) return;
        if (dirtyRef.current) {
          setErrorNow(new Error("有未保存的修改。请先保存后再批量生成画格。"));
          return;
        }
        if (stateRef.current?.busy?.ai) {
          setErrorNow(new Error("AI 正在编辑内容，请等它结束再批量生成画格。"));
          return;
        }
        const ids = [...new Set(targetIds || [])];
        if (!ids.length) {
          setErrorNow(new Error("没有待生成的画格。已有图的画格可单独点「重新生成」。"));
          return;
        }
        const pid = stateRef.current.project.id;
        batchRef.current = { active: true, stop: false, jobId: "" };
        setError(null); setConflict(false);
        setBatch({ active: true, label, total: ids.length, done: 0 });
        let failed = false;
        try {
          for (let i = 0; i < ids.length; i++) {
            if (!aliveRef.current || batchRef.current.stop || stateRef.current?.project?.id !== pid) break;
            setBatch({ active: true, label, total: ids.length, done: i });
            const r = await call("startGeneration", { projectId: pid, kind: "image", targetType: "comicPanel", targetId: ids[i] });
            const jobId = r?.jobId;
            if (!jobId) throw new Error("生成任务未返回 jobId");
            batchRef.current.jobId = jobId;
            let ok = false;
            for (let n = 0; n < 1200; n++) {
              await sleep(1200);
              if (!aliveRef.current || batchRef.current.stop) {
                if (aliveRef.current) {
                  try { await call("cancelGeneration", { projectId: pid, jobId }); } catch { /* the loop will settle */ }
                }
                break;
              }
              let s;
              try { s = await call("getState", {}); }
              catch (e) { setErrorNow(e); failed = true; break; }
              const job = (s.project?.jobs || []).find((j) => j.id === jobId);
              if (!job) continue;
              if (job.status === "done") { ok = true; break; }
              if (job.status === "error" || job.status === "interrupted" || job.status === "canceled" || job.status === "cancelled") {
                setErrorNow(new Error(job.error || job.message || `「${label}」第 ${i + 1} 张画格生成失败`));
                failed = true; break;
              }
            }
            if (!ok) { failed = true; break; }
            batchRef.current.jobId = "";
            setBatch({ active: true, label, total: ids.length, done: i + 1 });
            await load(false, true);
          }
          if (!failed && !batchRef.current.stop) setToast(`已完成${label}：${ids.length} 张画格`);
        } catch (e) {
          setErrorNow(e);
        } finally {
          batchRef.current = { active: false, stop: false, jobId: "" };
          if (aliveRef.current) {
            setBatch(null);
            await load(false, true);
          }
        }
      };
      const stopBatch = async () => {
        if (!batchRef.current.active) return;
        batchRef.current.stop = true;
        setBatch((b) => (b ? { ...b, label: "正在停止批处理" } : b));
        const jobId = batchRef.current.jobId;
        if (jobId && stateRef.current?.project) {
          try { await call("cancelGeneration", { projectId: stateRef.current.project.id, jobId }); } catch { /* handled by polling */ }
        }
      };
      const composeNow = async () => {
        if (!composeTargetKey || !stateRef.current?.project || dirtyRef.current) {
          if (dirtyRef.current) setErrorNow(new Error("有未保存的修改。请先保存后再预览提示词。"));
          return;
        }
        const t = parseTargetKey(composeTargetKey);
        if (!t) return;
        await runAction(async () => {
          const r = await call("composePrompt", { projectId: stateRef.current.project.id, kind: t.kind, targetType: t.targetType, targetId: t.targetId });
          setComposed({ ...r, ...t });
        }, null);
      };
      const saveSettingsNow = async () => {
        if (!settingsDraftRef.current) return;
        await runAction(async () => {
          const saved = await call("saveSettings", { settings: settingsDraftRef.current });
          settingsDraftRef.current = saved.settings; setSettingsDraft(saved.settings);
          settingsDirtyRef.current = false; setSettingsDirty(false);
        }, "设置已保存");
      };
      const saveComposite = async (pageId, dataUrl) => {
        const r = await call("saveComposite", { projectId: stateRef.current.project.id, pageId, dataUrl });
        void r;
        await load(false, true);
        setToast("漫画页合成图已保存");
      };

      /* ---- 资源自动加载 ---- */
      const project = state?.project ?? null;
      const artifacts = project?.artifacts ?? {};
      const artifactKeys = Object.keys(artifacts).sort().map((k) => `${k}:${artifacts[k]?.asset || ""}`).join("|");
      useEffect(() => {
        if (!project || !remote) return undefined;
        const list = Object.values(artifacts).map((a) => a?.asset).filter(Boolean);
        const uniq = [...new Set(list)];
        let cancelled = false;
        (async () => {
          for (const asset of uniq) {
            if (cancelled) return;
            if (assetUrlsRef.current[asset] || assetLoadingRef.current.has(asset)) continue;
            assetLoadingRef.current.add(asset);
            try {
              const r = await unwrap(await remote.asset(sessionId, { projectId: project.id, asset }));
              if (cancelled) return;
              assetUrlsRef.current = { ...assetUrlsRef.current, [asset]: r.dataUrl };
              setAssetUrls((prev) => ({ ...prev, [asset]: r.dataUrl }));
              setAssetErrors((prev) => { if (!(asset in prev)) return prev; const next = { ...prev }; delete next[asset]; return next; });
            } catch (e) {
              if (!cancelled) setAssetErrors((prev) => ({ ...prev, [asset]: e?.message || String(e) }));
            } finally {
              assetLoadingRef.current.delete(asset);
            }
          }
        })();
        return () => { cancelled = true; };
      }, [project?.id, artifactKeys, remote, sessionId]);

      useEffect(() => {
        const cur = panelRetryRef.current;
        let changed = false;
        const next = { ...cur };
        for (const id of Object.keys(next)) {
          if (stateRef.current?.project?.artifacts?.[`panel:${id}:image`]) {
            delete next[id]; changed = true;
            const t = retryTimersRef.current[id];
            if (t) { clearTimeout(t); delete retryTimersRef.current[id]; }
          }
        }
        if (changed) { panelRetryRef.current = next; setPanelRetry(next); }
      }, [artifactKeys]);

      /* ---- 派生状态 ---- */
      const activities = project?.activity ?? [];
      const jobs = project?.jobs ?? [];
      const runningAi = [...activities].reverse().find((a) => a.status === "running") || null;
      const runningJob = [...jobs].reverse().find((j) => j.status === "running") || null;
      const aiRunning = !!state?.busy?.ai;
      const pausedAi = aiRunning ? null : ([...activities].reverse().find((a) => a.status === "paused" && a.kind === "ai") || null);
      const pausedJob = [...jobs].reverse().find((j) => j.status === "paused") || null;
      const adult = state?.adult || null;
      const batchActive = !!batch?.active;
      const projectId = project?.id || null;
      const chars = content?.characters ?? [];
      const scenes = content?.scenes ?? [];
      const shots = content?.shots ?? [];
      const pages = content?.comic?.pages ?? [];
      const charName = (id) => chars.find((c) => c.id === id)?.name || (id || "旁白");
      const jobFor = (targetId, kind) => [...jobs].reverse().find((j) => j.targetId === targetId && (!kind || j.kind === kind));
      const generating = (targetId) => jobs.some((j) => j.status === "running" && j.targetId === targetId);
      const aiBaseDisabled = aiRunning || localBusy || !content || batchActive;
      const aiBlockReason = !content
        ? "还没有打开项目。"
        : !hasCreationContent(content)
          ? "项目里还没有小说原文或创作内容：请先在「项目」页填写并保存小说原文，再启动 AI 创作。"
          : !state?.dshModel
            ? "当前 DSH 会话还没有选择模型：请在 DSH 会话顶部选择可用模型后再启动 AI 创作。"
            : "";
      const aiDisabled = aiBaseDisabled || !!aiBlockReason;

      useEffect(() => {
        if (!project || !state?.projects) return;
        if (state.projects.some((p) => p.id === project.id)) return;
        // 项目列表尚未刷新时不做处理；下一次轮询会带上。
      }, [project, state?.projects]);

      /* ================= 渲染：顶部 ================= */
      const format = content?.format || "video";
      const nextGenerate = (() => {
        if (!content) return null;
        if (format === "comic") {
          const flat = pages.flatMap((pg) => (pg.panels || []).map((pn) => ({ pg, pn })));
          if (!flat.length) return null;
          const chosen = flat.find((x) => `panel:${x.pn.id}` === selectedNodeKey)
            || flat.find((x) => !artifacts[`panel:${x.pn.id}:image`]?.asset)
            || flat[0];
          return { kind: "image", targetType: "comicPanel", targetId: chosen.pn.id, label: artifacts[`panel:${chosen.pn.id}:image`]?.asset ? "重新生成画格" : "生成画格底图" };
        }
        if (!shots.length) return null;
        const chosen = shots.find((st) => `shot:${st.id}` === selectedNodeKey) || null;
        if (chosen) {
          if (!artifacts[`shot:${chosen.id}:image`]?.asset) return { kind: "image", targetType: "shotImage", targetId: chosen.id, label: "生成镜头图" };
          if (!artifacts[`shot:${chosen.id}:video`]?.asset) return { kind: "video", targetType: "shotVideo", targetId: chosen.id, label: "生成视频" };
          return { kind: "image", targetType: "shotImage", targetId: chosen.id, label: "重新生成镜头图" };
        }
        const noImage = shots.find((st) => !artifacts[`shot:${st.id}:image`]?.asset);
        if (noImage) return { kind: "image", targetType: "shotImage", targetId: noImage.id, label: "生成下一张镜头图" };
        const noVideo = shots.find((st) => !artifacts[`shot:${st.id}:video`]?.asset);
        if (noVideo) return { kind: "video", targetType: "shotVideo", targetId: noVideo.id, label: "生成下一段视频" };
        return { kind: "image", targetType: "shotImage", targetId: shots[0].id, label: "重新生成镜头图" };
      })();
      const generateDisabledReason = !nextGenerate
        ? "还没有可生成的镜头或画格，先完成分镜"
        : dirty ? "有未保存修改，请先保存"
          : batchActive ? `正在批量生成画格 ${batch.done}/${batch.total}，可先停止批处理`
            : state?.busy?.generation ? "已有生成任务在运行"
              : aiBaseDisabled ? "AI 或面板正忙"
                : "";
      const creating = !!createType;
      const showingHome = !creating && (home || !project);
      const workspaceReady = !showingHome && !creating && !!project;
      const rootStyle = pageMode ? S.pageRoot : S.root;
      const tabs = [
        ["timeline", "总览"], ["project", "项目"], ["script", "剧本"], ["characters", "人物"], ["scenes", "场景"],
        format === "comic" ? ["comic", "漫画"] : ["shots", "分镜"],
        ["dialogues", format === "comic" ? "气泡台词" : "台词"],
        ["prompts", "提示词"], ["process", "过程" + (state?.busy?.ai || state?.busy?.generation ? " ●" : "")], ["settings", "设置"],
      ];
      const scriptText = typeof content?.script === "string" ? content.script : "";
      const dialogueCount = format === "comic"
        ? pages.reduce((n, pg) => n + (pg.panels || []).reduce((m, pn) => m + (pn.bubbles || []).length, 0), 0)
        : shots.reduce((n, st) => n + (st.dialogue || []).length, 0);
      const promptCount = format === "comic"
        ? pages.reduce((n, pg) => n + (pg.panels || []).filter((pn) => String(pn.visualPrompt || "").trim()).length, 0)
        : shots.filter((st) => String(st.visualPrompt || st.videoPrompt || "").trim()).length;
      const artifactCount = Object.keys(artifacts).length;
      const flowSteps = [
        ["project", "项目", content ? "小说 / 画风" : "", content ? 2 : 0],
        ["script", "剧本", scriptText.trim() ? "已生成" : "", scriptText.trim() ? 2 : 0],
        ["characters", "人物", chars.length ? `${chars.length} 人` : "", chars.length ? 2 : 0],
        ["scenes", "场景", scenes.length ? `${scenes.length} 场` : "", scenes.length ? 2 : 0],
        format === "comic"
          ? ["comic", "漫画", pages.length ? `${pages.length} 页` : "", pages.length ? 2 : 0]
          : ["shots", "分镜", shots.length ? `${shots.length} 镜` : "", shots.length ? 2 : 0],
        ["dialogues", format === "comic" ? "气泡台词" : "台词", dialogueCount ? `${dialogueCount} 句` : "", dialogueCount ? 2 : 0],
        ["prompts", "提示词", promptCount ? `${promptCount} 条` : "", promptCount ? 2 : 0],
        ["process", "过程", artifactCount ? `${artifactCount} 素材` : "", artifactCount ? 2 : 0],
      ].map(([id, label, sub, status]) => {
        const running = (runningAi && runningAi.action === id) || (id === "process" && (runningJob || (runningAi && runningAi.action === "pipeline")));
        return [id, label, sub, running ? 1 : status];
      });
      const activePauseKind = aiRunning ? "ai" : (runningJob ? "job" : null);
      const pausedAny = (!aiRunning && pausedAi) || (!runningJob && pausedJob);
      const pauseLabel = batchActive ? "停止批处理" : activePauseKind ? "暂停" : pausedAny ? "继续" : "暂停";
      const pauseTitle = batchActive ? "停止当前批量生成" : aiRunning ? "暂停当前 AI 任务" : runningJob ? "暂停当前生成任务" : pausedAny ? "继续已暂停的任务" : "当前没有可暂停的任务";
      const pauseCurrent = async () => {
        if (batchActive) { await stopBatch(); return; }
        if (aiRunning) { await pauseAiNow(); return; }
        if (runningJob) { await pauseJob(runningJob.id); return; }
        if (pausedAi) { await resumeAiNow(); return; }
        if (pausedJob) { await resumeJob(pausedJob.id); return; }
      };
      const flowBar = h("div", { style: S.flowWrap },
        h("div", { style: S.rowBetween },
          h("div", { style: { ...S.h, margin: 0 } }, format === "comic" ? "漫画创作流程" : "视频创作流程"),
          h("div", { style: S.row },
            batchActive ? h("span", { style: S.chip("warn") }, `${batch.label} ${batch.done}/${batch.total}`) : null,
            pausedAi ? h("span", { style: S.chip("warn") }, "AI 已暂停") : null,
            pausedJob && !runningJob ? h("span", { style: S.chip("warn") }, "生成已暂停") : null,
            h(Btn, {
              small: true, kind: "primary",
              onClick: () => nextGenerate && startGen(nextGenerate.kind, nextGenerate.targetType, nextGenerate.targetId),
              disabled: !!generateDisabledReason,
              title: generateDisabledReason || `${nextGenerate.label}（优先当前选中目标，否则取第一个待生成目标）`,
            }, batchActive ? `批量生成中 ${batch.done}/${batch.total}` : (nextGenerate?.label || "生成")),
            h(Btn, { small: true, kind: activePauseKind ? "primary" : undefined, onClick: pauseCurrent, disabled: localBusy || (!activePauseKind && !pausedAny && !batchActive), title: pauseTitle }, pauseLabel),
            h(Btn, { small: true, kind: "danger", onClick: deleteProject, disabled: localBusy || !project, title: "删除当前项目及生成素材（需要再点一次确认）" }, confirmDelete ? "确认删除" : "删除"),
            confirmDelete ? h(Btn, { small: true, onClick: () => setConfirmDelete(false) }, "取消") : null,
            h(Btn, { small: true, onClick: () => startAiAction("pipeline"), disabled: aiDisabled || !project, title: format === "comic" ? "按顺序生成剧本、人物、场景、漫画页画格与提示词" : "按顺序生成剧本、人物、场景、分镜、台词语气与提示词" }, "AI 全流程"),
          ),
        ),
        h("div", { style: S.flowScroll }, flowSteps.map(([id, label, sub, status], i) => h(React.Fragment, { key: id },
          i > 0 ? h("div", { style: S.flowLine(flowSteps[i - 1][3] === 2) }) : null,
          h("button", { type: "button", style: S.flowStep(tab === id), onClick: () => setTab(id), title: `切换到「${label}」` },
            h("span", { style: S.flowDot(tab === id, status) }, status === 2 ? "✓" : String(i + 1)),
            h("span", { style: S.flowLabel(tab === id) }, label),
            h("span", { style: S.flowSub }, sub || " "),
          ),
        ))),
      );

      const modeLabel = creating ? (createType === "comic" ? "新建漫画" : "新建视频") : showingHome ? "创作大厅" : (format === "comic" ? "漫画创作" : "视频创作");
      const modeChip = showingHome ? S.chip() : creating ? S.chip(createType === "comic" ? "warn" : "ok") : S.chip(format === "comic" ? "warn" : "ok");
      const header = h("div", { style: S.head },
        h("span", { style: S.kicker }, "小说片场"),
        h("span", { style: modeChip }, modeLabel),
        !creating && state?.projects?.length ? h("select", {
          style: { ...S.titleInput, flex: "0 1 150px" }, value: projectId || "",
          onChange: (e) => { switchProject(e.target.value); },
        }, state.projects.map((p) => h("option", { key: p.id, value: p.id }, `${p.title || "未命名"}${p.format === "comic" ? "（漫画）" : "（视频）"}`))) : null,
        workspaceReady && content ? h("span", { style: S.chip(conflict ? "danger" : dirty ? "warn" : "ok") }, conflict ? "版本冲突" : dirty ? "未保存" : "已同步") : null,
        workspaceReady && dirty ? h(Btn, { kind: "primary", onClick: saveContent, disabled: localBusy || !remote }, "保存修改") : null,
        h("div", { style: { flex: 1 } }),
        workspaceReady && format === "comic" && pages.length ? h(Btn, { kind: "primary", onClick: () => { setReaderPage(0); setReaderOpen(true); } }, "阅读漫画") : null,
        workspaceReady ? h(Btn, { small: true, kind: tab === "settings" ? "primary" : undefined, onClick: () => setTab("settings") }, "设置") : null,
        !showingHome ? h(Btn, { onClick: goHome }, "创作大厅") : null,
        (workspaceReady || creating) ? h(Btn, { onClick: () => { setStylePick(creating); setStyleOpen(true); }, disabled: !remote }, "画风库") : null,
        h(Btn, { onClick: () => refresh(true), disabled: localBusy }, "刷新"),
        onClose ? h(Btn, { onClick: onClose }, "返回对话") : null,
      );

      if (phase === "loading" && !state) return h("div", { style: rootStyle }, header, h("div", { style: S.p }, "正在读取工作区…"));
      if (phase === "error" && !state) return h("div", { style: rootStyle }, header, h("div", { style: S.errBox }, error || "加载失败"), h(Btn, { onClick: () => load(true, false) }, "重试"));

      const tabBar = h("div", { style: S.tabs }, tabs.map(([id, label]) => h("button", { key: id, type: "button", style: S.tab(tab === id), onClick: () => setTab(id) }, label)));

      const banners = [];
      if (error) banners.push(h("div", { key: "err", style: S.errBox },
        h("div", null, error),
        conflict ? h("div", { style: { marginTop: 6 } }, h(Btn, { kind: "danger", small: true, onClick: () => { setError(null); setConflict(false); load(true, true); } }, "重新载入（丢弃本地未保存修改）")) : null,
      ));
      if (dirty && project) banners.push(h("div", { key: "dirty", style: S.warnBox }, "当前有未保存的修改。AI 和生成任务使用已保存内容；保存时若与 AI 修改冲突，会提示重新载入。"));
      if (workspaceReady && aiBlockReason) banners.push(h("div", { key: "ai-block", style: S.warnBox }, aiBlockReason));
      if (format === "comic" && tab === "comic" && !content) banners.push(h("div", { key: "no-c", style: S.p }, "还没有内容。"));

      const live = (runningAi || runningJob) ? h(LiveBox, { activity: runningAi, job: runningAi ? null : runningJob, onOpen: () => setTab("process") }) : null;

      /* ================= 渲染：创作大厅 / 新建项目 ================= */
      const renderHome = () => {
        const projects = state?.projects || [];
        const videoProjects = projects.filter((p) => p.format !== "comic");
        const comicProjects = projects.filter((p) => p.format === "comic");
        const entry = (type, name, desc, bullets) => {
          const list = type === "comic" ? comicProjects : videoProjects;
          const accent = type === "comic" ? C.accent2 : C.accent;
          return h("div", { style: S.entryCard(accent) },
            h("div", { style: S.rowBetween },
              h("div", { style: S.entryTitle }, name),
              h("span", { style: S.chip(type === "comic" ? "warn" : "ok") }, type === "comic" ? "独立漫画流程" : "独立视频流程"),
            ),
            h("div", { style: S.p }, desc),
            h("ul", { style: S.entryBullets }, bullets.map((t, i) => h("li", { key: i }, t))),
            h("div", { style: S.footer },
              h(Btn, { kind: "primary", onClick: () => beginCreate(type) }, type === "comic" ? "＋ 新建漫画作品" : "＋ 新建视频作品"),
              list.length ? h(Btn, { onClick: () => switchProject(list[0].id) }, "继续最近作品") : null,
            ),
            h("div", { style: S.fieldLabel }, `我的${type === "comic" ? "漫画" : "视频"}作品（${list.length}）`),
            list.length === 0
              ? h("div", { style: S.hint }, "还没有作品。点击上方按钮开始。")
              : h("div", { style: S.entryList }, list.slice(0, 8).map((p) => h("div", {
                key: p.id, style: { display: "flex", alignItems: "stretch", gap: 5 },
              },
                h("button", {
                  type: "button",
                  style: { ...S.homeProject, flex: 1, minWidth: 0 },
                  onClick: () => switchProject(p.id),
                },
                  h("span", { style: { fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, p.title || "未命名"),
                  h("span", { style: S.hint }, String(p.updatedAt || "").slice(0, 10)),
                ),
                h(Btn, {
                  small: true, kind: "danger", title: "删除这个作品及它的生成素材",
                  disabled: localBusy || !remote,
                  onClick: () => { deleteProjectFromHome(p); },
                }, "删除"),
              ))),
          );
        };
        return h("div", { style: S.homeWrap },
          h("div", { style: S.homeHero },
            h("div", { style: S.h }, "选择创作类型"),
            h("div", { style: S.p }, "视频创作与漫画创作分开进入、分开建项目。视频走分镜与镜头 / 视频生成；漫画走漫画分页、气泡台词与整页合成。"),
            h("div", { style: S.hint }, `当前工作区：${state?.workspace || "—"}`),
          ),
          h("div", { style: S.homeGrid },
            entry("video", "视频创作", "把小说改成短剧：剧本定稿后拆分镜，逐镜生成图片与视频。", [
              "分镜 → 台词与语气 → 镜头图 / 视频提示词",
              "人物三视图或文字设定；场景参考图或文字设定",
              "镜头图、首尾帧、视频与字幕导出",
            ]),
            entry("comic", "漫画创作", "把小说改成漫画：剧本定稿后分页分格，逐格生成画格并合成整页。", [
              "漫画分页 → 气泡台词与语气 → 画格底图",
              "内心独白、状态与表情用旁支注释呈现",
              "画格生成、整页合成与 PNG 导出",
            ]),
          ),
          h("div", { style: S.card },
            h("div", { style: S.rowBetween },
              h("div", { style: { ...S.h, margin: 0 } }, "画风库"),
              h(Btn, { onClick: () => { setStylePick(false); setStyleOpen(true); }, disabled: !remote }, "浏览画风库"),
            ),
            h("div", { style: S.p }, "画风库打开后默认列出 AI 漫剧 7 种 + AI 漫画 5 种主流风格，可按「用途 / 画风大类 / 流派 / 细分」筛选并搜索；需要旧版风格时点「显示全部旧版」。新建项目时也可以提前选好画风。"),
          ),
        );
      };

      const renderCreate = () => {
        const type = createType === "comic" ? "comic" : "video";
        const comic = type === "comic";
        const selectedStyle = newProj.styleId ? (newProj.styleName || newProj.styleId) : "";
        const novelMissing = !newProj.novelText.trim();
        return h("div", { style: S.homeWrap },
          h("div", { style: S.card },
            h("div", { style: S.rowBetween },
              h("div", null,
                h("div", { style: S.kicker }, comic ? "新建漫画作品" : "新建视频作品"),
                h("div", { style: S.p }, comic
                  ? "独立漫画流程：小说 → 剧本 → 人物 / 场景 → 漫画分页 → 气泡台词 → 画格提示词 → 画格图 / 合成整页。"
                  : "独立视频流程：小说 → 剧本 → 人物 / 场景 → 视频分镜 → 台词与语气 → 镜头 / 视频提示词 → 镜头图 / 视频。"),
              ),
              h(Btn, { onClick: goHome }, "返回创作大厅"),
            ),
          ),
          h("div", { style: S.card },
            h(Field, { label: "标题", value: newProj.title, onChange: (v) => setNewProj((p) => ({ ...p, title: v })), placeholder: "未命名小说" }),
            h("div", { style: S.field },
              h("div", { style: S.fieldLabel }, "画风"),
              h("div", { style: { ...S.row, marginTop: 3 } },
                selectedStyle ? h("span", { style: S.chip("ok") }, `已选：${selectedStyle}`) : h("span", { style: S.hint }, "尚未选择（创建后也可以在项目页从画风库选择）"),
                h(Btn, { onClick: () => { setStylePick(true); setStyleOpen(true); }, disabled: !remote }, selectedStyle ? "更换画风" : "打开画风库选择"),
                selectedStyle ? h(Btn, { onClick: () => setNewProj((p) => ({ ...p, styleId: "", styleName: "", stylePrompt: "" })) }, "清除") : null,
              ),
              h("div", { style: S.hint, marginTop: 3 }, "默认可选 AI 漫剧 7 种、AI 漫画 5 种主流风格（含黑白网点漫画、国漫热血少年彩漫），或上传参考图 / 视频 / 链接识别「我的风格」。选中后会随项目创建一起锁定，并绑定对应的本地管线与手写英文基本提示词。"),
            ),
            h(Field, { label: "小说原文（必填）", value: newProj.novelText, multiline: true, rows: 9, onChange: (v) => setNewProj((p) => ({ ...p, novelText: v })), placeholder: "粘贴小说原文（必填）；没有内容不能创建项目，后续可在项目页继续补充。" }),
            novelMissing ? h("div", { style: S.warnBox }, "请先填写小说原文（不能只有空白），再创建项目。") : null,
            h("div", { style: S.footer },
              h(Btn, { kind: "primary", onClick: createProject, disabled: localBusy || !remote || novelMissing }, comic ? "创建漫画项目" : "创建视频项目"),
              h(Btn, { onClick: goHome }, "取消"),
            ),
            h("div", { style: S.hint, marginTop: 5 }, "小说原文只保存在当前工作区的 .dsh-novel-studio 目录。剧本、人物、场景、分镜与提示词全部交给 DSH 当前会话模型处理；本插件只连接本地图片/视频生成服务。"),
          ),
        );
      };

      /* ================= 渲染：项目 ================= */
      const renderProject = () => {
        const style = content?.style || {};
        const stats = project ? `${content?.sourceNovel?.length || 0} 字原文 · ${chars.length} 人物 · ${scenes.length} 场景 · ${format === "comic" ? `${pages.length} 页` : `${shots.length} 镜头`}` : "";
        return h("div", null,
          project ? h("div", { style: S.card },
            h("div", { style: S.cardTitle }, "当前项目", h("span", { style: S.chip(format === "comic" ? "warn" : "ok") }, format === "comic" ? "漫画" : "视频短剧")),
            h("div", { style: S.row },
              h(Btn, { kind: "primary", onClick: () => { setStylePick(false); setStyleOpen(true); }, disabled: !remote }, "画风库 / 识别参考画风"),
              style.presetId ? h("span", { style: S.chip("ok") }, `已锁定：${style.name || style.presetId}`) : h("span", { style: S.chip("warn") }, "尚未锁定风格库画风"),
            ),
            style.locked ? h("div", { style: S.hint }, "当前画风已锁定，AI 只能补充画风细节，不能替换或改写画风。需要换画风请在画风库重新套用（会重新锁定）。") : null,
            h("div", { style: S.p }, `工作区：${state.workspace || "—"}`),
            h("div", { style: S.p }, stats),
            h("div", { style: { ...S.row, marginTop: 8, flexWrap: "wrap" } },
              h("span", { style: S.fieldLabel }, "成人向创作模式"),
              adult?.enabled
                ? h("span", { style: S.chip("warn") }, `已开启 · ${adult.tier} ${adult.tierLabel || ""}`)
                : h("span", { style: S.chip() }, adult?.blocked ? "未验证/需在成人面板确认" : "未开启"),
              h(Btn, {
                small: true, kind: adult?.enabled ? "danger" : "primary",
                onClick: () => setAdultModeNow({ enabled: !adult?.enabled }), disabled: localBusy || !adult || adult.blocked,
                title: adult?.blocked ? "成人向插件的使用确认无效或政策版本已变化，请先在 DSH 成人面板重新确认" : "只作用于当前会话的 AI 文字创作；所有成人内容中的角色均为 18 岁及以上成年人",
              }, adult?.enabled ? "关闭" : "开启"),
              adult?.enabled ? h("select", {
                style: { ...S.titleInput, flex: "0 0 120px" }, value: adult.tier || "L1",
                onChange: (e) => setAdultModeNow({ tier: e.target.value }), disabled: localBusy,
              }, ["L1", "L2", "L3", "L4"].map((t) => h("option", { key: t, value: t }, `${t} ${({ L1: "温和", L2: "中等", L3: "详细", L4: "露骨" })[t]}`))) : null,
            ),
            h("div", { style: S.hint, marginTop: 2 }, "成人向模式仅对当前会话的 AI 文字创作生效（关闭时默认不注入）；所有角色须为 18 岁及以上成年人。"),
            h("div", { style: S.footer },
              h(Btn, { onClick: () => exportNow("json") }, "导出 JSON"),
              h(Btn, { onClick: () => exportNow("md") }, "导出剧本 MD"),
              h(Btn, { onClick: () => exportNow("prompts") }, "导出提示词"),
              format !== "comic" ? h(Btn, { onClick: () => exportNow("srt") }, "导出字幕 SRT") : null,
            ),
          ) : null,
          project ? h("div", { style: S.card },
            h("div", { style: S.h }, "画风与画幅"),
            h("div", { style: S.grid2 },
              h(Field, { label: "画风名称", value: style.name || "", onChange: (v) => editContent((c) => { c.style = { ...c.style, name: v }; }) }),
              h(Field, { label: "画幅", value: style.aspect || "1:1", onChange: (v) => editContent((c) => { c.style = { ...c.style, aspect: v }; }), placeholder: "1:1 / 9:16 / 16:9" }),
            ),
            h(Field, { label: "画风提示词", value: style.prompt || "", multiline: true, rows: 2, onChange: (v) => editContent((c) => { c.style = { ...c.style, prompt: v }; }), placeholder: "统一画风、渲染质感、光影与镜头语言" }),
            h("div", { style: S.grid3 },
              h(Field, { label: "宽", type: "number", value: style.width || 1024, onChange: (v) => editContent((c) => { c.style = { ...c.style, width: Number(v) || 1024 }; }) }),
              h(Field, { label: "高", type: "number", value: style.height || 1024, onChange: (v) => editContent((c) => { c.style = { ...c.style, height: Number(v) || 1024 }; }) }),
            ),
            h(Field, { label: "画风负面词（可空）", value: style.negativePrompt || "", multiline: true, rows: 2, onChange: (v) => editContent((c) => { c.style = { ...c.style, negativePrompt: v }; }) }),
            h(Field, { label: "小说原文", value: content.sourceNovel || "", multiline: true, rows: 6, onChange: (v) => editContent((c) => { c.sourceNovel = v; }), placeholder: "把小说原文粘贴到这里，可分段追加；AI 剧本会根据它改编。" }),
            h(Field, { label: "备注 / 改编要求", value: content.notes || "", multiline: true, rows: 2, onChange: (v) => editContent((c) => { c.notes = v; }), placeholder: "例如：保留第一人称心理描写；不要改动结局；每集 1 分钟" }),
            h(Field, { label: "本次 AI 补充要求（可选）", value: instr, multiline: true, rows: 2, onChange: setInstr, placeholder: "作用于下一次 AI 创作，例如：本集节奏加快；强化女主视角…" }),
          ) : null,
          project ? h("div", { style: S.card },
            h("div", { style: S.h }, "新建其他作品"),
            h("div", { style: S.p }, "视频与漫画分开创建、分开走各自的流程。回到创作大厅后，选择「视频创作」或「漫画创作」即可新建对应类型的项目。"),
            h("div", { style: S.footer },
              h(Btn, { kind: "primary", onClick: goHome }, "返回创作大厅"),
            ),
          ) : null,
        );
      };

      /* ================= 渲染：剧本 ================= */
      const renderScript = () => {
        if (!content) return h("div", { style: S.card }, h("div", { style: S.p }, "先到「项目」页创建项目。"));
        const script = content.script || {};
        return h("div", null,
          h("div", { style: S.card },
            h("div", { style: S.h }, "故事与剧本"),
            h(Field, { label: "故事梗概", value: content.synopsis || "", multiline: true, rows: 3, onChange: (v) => editContent((c) => { c.synopsis = v; }) }),
            h(Field, { label: "一句话故事（logline）", value: script.logline || "", onChange: (v) => editContent((c) => { c.script = { ...c.script, logline: v }; }) }),
            h(Field, { label: "剧本式故事梗概", value: script.synopsis || "", multiline: true, rows: 3, onChange: (v) => editContent((c) => { c.script = { ...c.script, synopsis: v }; }) }),
            h(Field, { label: "完整剧本正文", value: script.scriptText || "", multiline: true, rows: 12, onChange: (v) => editContent((c) => { c.script = { ...c.script, scriptText: v }; }), style: { fontFamily: C.mono, fontSize: 11.5, lineHeight: 1.55 } }),
          ),
        );
      };

      /* ================= 渲染：人物 ================= */
      const renderCharacters = () => {
        if (!content) return h("div", { style: S.card }, h("div", { style: S.p }, "先创建项目。"));
        return h("div", null,
          h("div", { style: S.card },
            h("div", { style: S.rowBetween }, h("div", { style: S.h }, `人物设定（${chars.length}）`),
              h("div", { style: S.row },
                h(Btn, { onClick: () => editContent((c) => { (c.characters = c.characters || []).push(newCharacter()); }) }, "＋ 人物"),
                h(Btn, { onClick: () => startAiAction("characters"), disabled: aiDisabled }, "AI 提炼人物"),
              )),
            h("div", { style: S.p }, "外观可以由文字设定，也可以生成「三视图」参考图来锁定；生成镜头 / 画格时会优先引用三视图。"),
          ),
          chars.length === 0 ? h("div", { style: S.card }, h("div", { style: S.p }, "还没有人物。可以用 AI 从小说里提炼，或手动添加。")) : null,
          chars.map((ch, ci) => {
            const asset = artifacts[`char:${ch.id}:threeview`]?.asset;
            const faceAsset = artifacts[`char:${ch.id}:face`]?.asset;
            const voice = ch.voice || {};
            return h("div", { key: ch.id, style: S.charCard },
              h("div", { style: S.rowBetween },
                h("span", { style: S.h }, `人物 ${ci + 1} · ${ch.name || "未命名"}`),
                h(Btn, { kind: "danger", small: true, onClick: () => editContent((c) => { c.characters = c.characters.filter((x) => x.id !== ch.id); }) }, "删除人物"),
              ),
              h("div", { style: S.grid2 },
                h(Field, { label: "姓名", value: ch.name || "", onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.name = v; }) }),
                h(Field, { label: "定位", value: ch.role || "", onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.role = v; }), placeholder: "主角 / 配角 / 反派" }),
              ),
              h("div", { style: S.grid3 },
                h(Field, { label: "年龄", value: ch.age || "", onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.age = v; }) }),
                h(Field, { label: "性别", value: ch.gender || "", onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.gender = v; }) }),
              ),
              h("div", { style: S.hint }, "外观确定方式"),
              h("div", { style: { ...S.segmented, marginTop: 3 } },
                h("button", { type: "button", style: S.segBtn((ch.appearanceMode || "text") === "text"), onClick: () => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.appearanceMode = "text"; }) }, "文字描写"),
                h("button", { type: "button", style: S.segBtn(ch.appearanceMode === "sheet"), onClick: () => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.appearanceMode = "sheet"; }) }, "三视图参考"),
              ),
              h(Field, { label: "固定外貌 / 服装描写", value: ch.appearanceText || "", multiline: true, rows: 3, onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.appearanceText = v; }), placeholder: "年龄感、脸型、发型发色、体型、服装、配饰、标志性特征…每镜复用" }),
              h(Field, { label: "三视图提示词", value: ch.threeViewPrompt || "", multiline: true, rows: 2, onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.threeViewPrompt = v; }), placeholder: "可空；空则自动使用外貌描写 + 画风组装三视图提示词" }),
              h("div", { style: S.row },
                h(Btn, { onClick: () => startGen("image", "characterFace", ch.id), disabled: localBusy || generating(ch.id) || dirty, title: "生成一张正面半身肖像，专门用来锁脸" }, faceAsset ? "重生成肖像参考" : "生成肖像参考"),
                h(Btn, { kind: "primary", onClick: () => startGen("image", "characterSheet", ch.id), disabled: localBusy || generating(ch.id) || dirty }, generating(ch.id) ? "三视图生成中…" : "生成三视图"),
                h(Btn, { onClick: () => { setTab("prompts"); setComposeTargetKey(`image:characterSheet:${ch.id}`); setComposed(null); } }, "预览/确认提示词"),
                faceAsset ? h("span", { style: S.chip("ok") }, "已锁定肖像") : ch.appearanceMode === "sheet" ? h("span", { style: S.chip("ok") }, "镜头将优先引用三视图") : h("span", { style: S.chip() }, "镜头将引用文字描写"),
              ),
              faceAsset ? h("div", { style: { display: "flex", gap: 8, alignItems: "flex-start", marginTop: 6 } },
                h("div", { style: { width: 118, flex: "0 0 auto" } }, h(AssetImg, { asset: faceAsset, assetUrls, assetErrors, height: 150 })),
                h("div", { style: { ...S.hint, lineHeight: 1.6 } }, "肖像参考只用于喂人脸特征（IP-Adapter 的 face 通道），比整张三视图更不容易跑脸。镜头 / 画格会优先用它。"),
              ) : null,
              asset ? h(AssetImg, { asset, assetUrls, assetErrors, height: 340 }) : null,
              h("div", { style: S.h }, "声音与语气"),
              h("div", { style: S.grid3 },
                h(Field, { label: "音色", value: voice.timbre || "", onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.voice = { ...(x.voice || {}), timbre: v }; }), placeholder: "温润/沙哑" }),
                h(Field, { label: "默认语气", value: voice.tone || "", onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.voice = { ...(x.voice || {}), tone: v }; }), placeholder: "克制/淡漠" }),
                h(Field, { label: "说话节奏", value: voice.speed || "", onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.voice = { ...(x.voice || {}), speed: v }; }), placeholder: "慢/正常/快" }),
              ),
              h(Field, { label: "口音 / 说话习惯", value: voice.accent || "", onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.voice = { ...(x.voice || {}), accent: v }; }) }),
              h(Field, { label: "人物备注", value: ch.notes || "", multiline: true, rows: 2, onChange: (v) => editContent((c) => { const x = c.characters?.find((z) => z.id === ch.id); if (x) x.notes = v; }) }),
            );
          }),
        );
      };

      /* ================= 渲染：场景 ================= */
      const renderScenes = () => {
        if (!content) return h("div", { style: S.card }, h("div", { style: S.p }, "先创建项目。"));
        return h("div", null,
          h("div", { style: S.card },
            h("div", { style: S.rowBetween }, h("div", { style: S.h }, `场景设定（${scenes.length}）`),
              h("div", { style: S.row },
                h(Btn, { onClick: () => editContent((c) => { (c.scenes = c.scenes || []).push(newScene()); }) }, "＋ 场景"),
                h(Btn, { onClick: () => startAiAction("scenes"), disabled: aiDisabled }, "AI 提炼场景"),
              )),
            h("div", { style: S.p }, "场景可以用文字描述，也可以生成一张无人物参考图锁定；生成镜头 / 画格时会引用场景参考图。"),
          ),
          scenes.length === 0 ? h("div", { style: S.card }, h("div", { style: S.p }, "还没有场景。")) : null,
          scenes.map((sc, si) => {
            const asset = artifacts[`scene:${sc.id}:ref`]?.asset;
            return h("div", { key: sc.id, style: S.charCard },
              h("div", { style: S.rowBetween },
                h("span", { style: S.h }, `场景 ${si + 1} · ${sc.name || "未命名"}`),
                h(Btn, { kind: "danger", small: true, onClick: () => editContent((c) => { c.scenes = c.scenes.filter((x) => x.id !== sc.id); }) }, "删除场景"),
              ),
              h(Field, { label: "场景名称", value: sc.name || "", onChange: (v) => editContent((c) => { const x = c.scenes?.find((z) => z.id === sc.id); if (x) x.name = v; }) }),
              h("div", { style: S.grid2 },
                h(Field, { label: "地点", value: sc.location || "", onChange: (v) => editContent((c) => { const x = c.scenes?.find((z) => z.id === sc.id); if (x) x.location = v; }), placeholder: "老宅 / 天台 / 雨夜街口" }),
                h(Field, { label: "时间", value: sc.timeOfDay || "", onChange: (v) => editContent((c) => { const x = c.scenes?.find((z) => z.id === sc.id); if (x) x.timeOfDay = v; }), placeholder: "黄昏 / 深夜 / 清晨" }),
              ),
              h("div", { style: S.grid2 },
                h(Field, { label: "天气", value: sc.weather || "", onChange: (v) => editContent((c) => { const x = c.scenes?.find((z) => z.id === sc.id); if (x) x.weather = v; }), placeholder: "雨 / 雾 / 晴" }),
                h(Field, { label: "氛围", value: sc.mood || "", onChange: (v) => editContent((c) => { const x = c.scenes?.find((z) => z.id === sc.id); if (x) x.mood = v; }), placeholder: "压抑 / 温柔 / 荒诞" }),
              ),
              h("div", { style: S.hint }, "背景确定方式"),
              h("div", { style: { ...S.segmented, marginTop: 3 } },
                h("button", { type: "button", style: S.segBtn((sc.refMode || "text") === "text"), onClick: () => editContent((c) => { const x = c.scenes?.find((z) => z.id === sc.id); if (x) x.refMode = "text"; }) }, "文字描写"),
                h("button", { type: "button", style: S.segBtn(sc.refMode === "ref"), onClick: () => editContent((c) => { const x = c.scenes?.find((z) => z.id === sc.id); if (x) x.refMode = "ref"; }) }, "背景参考图"),
              ),
              h(Field, { label: "场景文字描写", value: sc.description || "", multiline: true, rows: 3, onChange: (v) => editContent((c) => { const x = c.scenes?.find((z) => z.id === sc.id); if (x) x.description = v; }), placeholder: "建筑结构、陈设、光线来源、色调、空间关系、关键道具…" }),
              h(Field, { label: "场景提示词（可空）", value: sc.prompt || "", multiline: true, rows: 2, onChange: (v) => editContent((c) => { const x = c.scenes?.find((z) => z.id === sc.id); if (x) x.prompt = v; }), placeholder: "空则使用场景描写 + 画风自动组装" }),
              h("div", { style: S.row },
                h(Btn, { kind: "primary", onClick: () => startGen("image", "sceneRef", sc.id), disabled: localBusy || generating(sc.id) || dirty }, generating(sc.id) ? "参考图生成中…" : "生成场景参考图"),
                h(Btn, { onClick: () => { setTab("prompts"); setComposeTargetKey(`image:sceneRef:${sc.id}`); setComposed(null); } }, "预览/确认提示词"),
                sc.refMode === "ref" ? h("span", { style: S.chip("ok") }, "镜头将优先引用参考图") : h("span", { style: S.chip() }, "镜头将引用文字描写"),
              ),
              asset ? h(AssetImg, { asset, assetUrls, assetErrors, height: 280 }) : null,
            );
          }),
        );
      };

      /* ================= 渲染：台词 ================= */
      const renderDialogues = () => {
        if (!content) return h("div", { style: S.card }, h("div", { style: S.p }, "先创建项目。"));
        if (format === "comic") {
          return h("div", null,
            h("div", { style: S.card },
              h("div", { style: S.h }, "漫画面板台词与气泡"),
              h("div", { style: S.p }, "这是漫画形态的台词 / 语气描写入口：每个气泡都有说话人、类型、文字，以及语气、音量、语速、潜台词字段。也可以直接在「漫画」页每个画格下编辑。"),
            ),
            pages.length === 0 ? h("div", { style: S.card }, h("div", { style: S.p }, "还没有漫画页。可以先在「剧本」页跑 AI 漫画分镜，或到「漫画」页手动加页。")) : null,
            pages.map((pg) => h("div", { key: pg.id, style: S.card },
              h("div", { style: S.h }, `第 ${pg.pageNo} 页${pg.title ? ` · ${pg.title}` : ""}`),
              (pg.panels || []).map((pn, pi) => h("div", { key: pn.id, style: S.itemCard },
                h("div", { style: S.rowBetween }, h("span", { style: S.fieldLabel }, `画格 ${pi + 1}`), h("span", { style: S.hint }, pn.action || pn.title || "")),
                h(BubbleEditor, { bubbles: pn.bubbles || [], characters: chars, onChange: (list) => editContent((c) => { const p = c.comic?.pages?.find((x) => x.id === pg.id)?.panels?.find((x) => x.id === pn.id); if (p) p.bubbles = list; }) }),
              )),
            )),
          );
        }
        return h("div", null,
          h("div", { style: S.card },
            h("div", { style: S.rowBetween }, h("div", { style: S.h }, "全部台词与语气"),
              h(Btn, { onClick: () => startAiAction("dialogues"), disabled: aiDisabled }, "AI 补台词语气")),
            h("div", { style: S.p }, "这里集中管理每个镜头的台词：台词原文、语气、音量、语速、潜台词、表演动作。这里修改后，镜头生成时也会把台词与语气作为表演参考写入提示词。"),
          ),
          shots.length === 0 ? h("div", { style: S.card }, h("div", { style: S.p }, "还没有镜头。先到「剧本」页让 AI 写剧本 / 提示词，或到「分镜」页手动添加镜头。")) : null,
          shots.map((st, si) => h("div", { key: st.id, style: S.card },
            h("div", { style: S.cardTitle }, `镜头 ${si + 1} · ${st.title || ""}`, h("span", { style: S.chip() }, `${st.durationSec || 5}s`)),
            h(DialogueEditor, { dialogue: st.dialogue || [], characters: chars, onChange: (list) => editContent((c) => { const x = c.shots?.find((z) => z.id === st.id); if (x) x.dialogue = list; }) }),
          )),
        );
      };

      /* ================= 渲染：分镜（视频） ================= */
      const renderShots = () => {
        if (!content) return h("div", { style: S.card }, h("div", { style: S.p }, "先创建项目。"));
        const sceneOptions = [{ value: "", label: "（未指定场景）" }, ...scenes.map((s) => ({ value: s.id, label: s.name }))];
        return h("div", null,
          h("div", { style: S.card },
            h("div", { style: S.rowBetween }, h("div", { style: S.h }, `视频分镜（${shots.length}）`),
              h("div", { style: S.row },
                h(Btn, { onClick: () => editContent((c) => { (c.shots = c.shots || []).push(newShot()); }) }, "＋ 镜头"),
                h(Btn, { onClick: () => startAiAction("prompts"), disabled: aiDisabled }, "AI 写提示词"),
              )),
            h("div", { style: S.p }, "每个镜头先生成图片确认构图与人物一致性，再以镜头图为首帧参考生成视频。图片、视频与提示词都保存在项目里。"),
          ),
          shots.length === 0 ? h("div", { style: S.card }, h("div", { style: S.p }, "还没有镜头。可以先在「剧本」页跑全流程，或手动添加。")) : null,
          shots.map((st, si) => {
            const imgAsset = artifacts[`shot:${st.id}:image`]?.asset;
            const vidAsset = artifacts[`shot:${st.id}:video`]?.asset;
            const running = generating(st.id);
            const j = jobFor(st.id);
            const updateShot = (mutator) => editContent((c) => { const x = c.shots?.find((z) => z.id === st.id); if (x) mutator(x); });
            return h("div", { key: st.id, style: S.charCard },
              h("div", { style: S.rowBetween },
                h("span", { style: S.h }, `镜头 ${si + 1} · ${st.title || "未命名"}`),
                h("div", { style: S.row },
                  j && j.status === "error" ? h("span", { style: S.chip("danger") }, "生成失败") : null,
                  running ? h("span", { style: S.chip("warn") }, `生成中 ${Math.round((j?.progress || 0) * 100)}%`) : null,
                  h(Btn, { kind: "danger", small: true, onClick: () => editContent((c) => { c.shots = c.shots.filter((x) => x.id !== st.id); }) }, "删除"),
                ),
              ),
              h(Field, { label: "镜头标题", value: st.title || "", onChange: (v) => updateShot((x) => { x.title = v; }) }),
              h("div", { style: S.grid2 },
                h(Select, { label: "场景", value: st.sceneId || "", options: sceneOptions, onChange: (v) => updateShot((x) => { x.sceneId = v || null; }) }),
                h(Field, { label: "时长（秒）", type: "number", value: st.durationSec || 5, onChange: (v) => updateShot((x) => { x.durationSec = Number(v) || 5; }) }),
              ),
              h("div", { style: S.field }, h("div", { style: S.fieldLabel }, "出场人物"),
                h(CharacterChecks, { characters: chars, selected: st.characters || [], onChange: (list) => updateShot((x) => { x.characters = list; }) })),
              h("div", { style: S.grid2 },
                h(Field, { label: "景别", value: st.shotSize || "", onChange: (v) => updateShot((x) => { x.shotSize = v; }), placeholder: "特写/中景/全景" }),
                h(Field, { label: "机位 / 运镜", value: st.camera || "", onChange: (v) => updateShot((x) => { x.camera = v; }), placeholder: "固定/推/摇/跟" }),
              ),
              h(Field, { label: "画面动作与表演", value: st.action || "", multiline: true, rows: 2, onChange: (v) => updateShot((x) => { x.action = v; }), placeholder: "谁在画面里做什么、表情与走位、镜头怎么动" }),
              h(Field, { label: "画面提示词（图片）", value: st.visualPrompt || "", multiline: true, rows: 2, onChange: (v) => updateShot((x) => { x.visualPrompt = v; }), placeholder: "可空；空则自动按 画风 + 场景 + 人物 + 动作 组装" }),
              h(SpecEditor, {
                spec: st.spec, locked: !!st.promptLocked,
                onSpec: (v) => updateShot((x) => { x.spec = v; }),
                onLock: (v) => updateShot((x) => { x.promptLocked = !!v; }),
              }),
              h(Field, { label: "视频提示词", value: st.videoPrompt || "", multiline: true, rows: 2, onChange: (v) => updateShot((x) => { x.videoPrompt = v; }), placeholder: "可空；空则自动组装并加入角色与画面稳定约束" }),
              h(Field, { label: "负面词（本镜头）", value: st.negativePrompt || "", multiline: true, rows: 1, onChange: (v) => updateShot((x) => { x.negativePrompt = v; }) }),
              h("div", { style: S.row },
                h(Btn, { kind: "primary", onClick: () => startGen("image", "shotImage", st.id), disabled: localBusy || running || dirty }, "生成镜头图"),
                h(Btn, { kind: "primary", onClick: () => startGen("video", "shotVideo", st.id), disabled: localBusy || running || dirty || !imgAsset }, !imgAsset ? "先有镜头图再生成视频" : "生成视频"),
                h(Btn, { onClick: () => { setTab("prompts"); setComposeTargetKey(`video:shotVideo:${st.id}`); setComposed(null); } }, "预览视频提示词"),
                h(Btn, { onClick: () => { setTab("prompts"); setComposeTargetKey(`image:shotImage:${st.id}`); setComposed(null); } }, "预览图片提示词"),
              ),
              imgAsset ? h("div", null, h("div", { style: S.hint, marginTop: 6 }, "镜头图"), h(AssetImg, { asset: imgAsset, assetUrls, assetErrors, height: 280 })) : null,
              vidAsset ? h("div", null, h("div", { style: S.hint, marginTop: 6 }, "镜头视频"), h("video", { src: assetUrls[vidAsset] || "", controls: true, style: { ...S.img, maxHeight: 280, background: "#000" } })) : null,
              h(DialogueEditor, { dialogue: st.dialogue || [], characters: chars, onChange: (list) => updateShot((x) => { x.dialogue = list; }) }),
            );
          }),
        );
      };

      /* ================= 渲染：漫画 ================= */
      const renderComic = () => {
        if (!content) return h("div", { style: S.card }, h("div", { style: S.p }, "先创建项目。"));
        const sceneOptions = [{ value: "", label: "（未指定场景）" }, ...scenes.map((s) => ({ value: s.id, label: s.name }))];
        const allPanels = pages.flatMap((pg) => pg.panels || []);
        const pendingAll = allPanels.filter((pn) => !artifacts[`panel:${pn.id}:image`]?.asset);
        const batchAllDisabled = localBusy || dirty || batchActive || !pendingAll.length || !!state?.busy?.generation || !!state?.busy?.ai;
        const addPage = () => editContent((c) => {
          c.comic = c.comic || { pages: [] };
          const n = (c.comic.pages || []).length + 1;
          c.comic.pages = [...(c.comic.pages || []), newPage(n)];
        });
        return h("div", null,
          h("div", { style: S.card },
            h("div", { style: S.rowBetween },
              h("div", { style: S.h }, "漫画窗口 · 实时排版"),
              h("div", { style: S.row },
                pages.length ? h(Btn, { onClick: () => { setReaderPage(0); setReaderOpen(true); } }, "阅读漫画") : null,
                h(Btn, {
                  kind: "primary", disabled: batchAllDisabled,
                  title: dirty ? "有未保存修改，请先保存" : (!pendingAll.length ? "所有画格都已有图；需要重做可点每格下的「重新生成」" : ""),
                  onClick: () => runBatch(pendingAll.map((pn) => pn.id), "全部待生成画格"),
                }, batchActive ? `批量生成中 ${batch.done}/${batch.total}` : `生成全部待生成画格（${pendingAll.length}）`),
              ),
            ),
            h("div", { style: S.p }, "按页面与画格顺序串行生成；每完成一张就立即显示在下方对应页的排版里，每个画格下面也有独立的「生成」按钮。已有图的画格默认跳过，可单独点「重新生成」。"),
          ),
          h("div", { style: S.card },
            h("div", { style: S.rowBetween }, h("div", { style: S.h }, `漫画分页（${pages.length}）`),
              h("div", { style: S.row },
                h(Btn, { onClick: addPage }, "＋ 新页"),
                h(Btn, { onClick: () => startAiAction("comic"), disabled: aiDisabled }, "AI 漫画分镜"),
                (() => {
                  const missing = allPanels.filter((pn) => !(pn.bubbles || []).some((b) => String(b.text || "").trim())).length;
                  return h(Btn, { onClick: () => startAiAction("bubbles"), disabled: aiDisabled || !allPanels.length, title: "只给还没写气泡的画格补台词" }, missing ? `AI 补气泡（${missing} 格）` : "AI 补气泡");
                })(),
                h(Btn, { onClick: () => startAiAction("prompts"), disabled: aiDisabled }, "AI 写提示词"),
              )),
            h("div", { style: S.p }, "流程：AI 生成分页与画格 → 逐格生成无文字底图 → 在画格下写气泡与台词语气 → 页面底部合成并保存整页 PNG。画格底图默认不生成文字，文字在合成阶段由浏览器画布叠加。"),
          ),
          pages.length === 0 ? h("div", { style: S.card }, h("div", { style: S.p }, "还没有漫画页。可以跑 AI 全流程或漫画分镜，也可以点「＋ 新页」手动开始。")) : null,
          pages.map((pg, pgi) => {
            const updatePage = (mutator) => editContent((c) => { const x = c.comic?.pages?.find((z) => z.id === pg.id); if (x) mutator(x); });
            const lm = /^(\d+)\s*x\s*(\d+)$/i.exec(String(pg.layout || "2x2"));
            const cols = Math.max(1, Math.min(4, Number(lm?.[1]) || 2));
            const rows = Math.max(1, Math.min(4, Number(lm?.[2]) || 2));
            const cellRatio = `${(900 - 52 - 12 * (cols - 1)) / cols} / ${(1260 - 52 - 48 - 12 * (rows - 1)) / rows}`;
            const pgPanels = pg.panels || [];
            const pagePending = pgPanels.filter((pn) => !artifacts[`panel:${pn.id}:image`]?.asset);
            const pageBatchDisabled = localBusy || dirty || batchActive || !pagePending.length || !!state?.busy?.generation || !!state?.busy?.ai;
            const renderPanelCell = (pn, i) => {
              if (!pn) return h("div", { key: `empty-${i}`, style: { aspectRatio: cellRatio, border: `1px dashed ${C.line}`, borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center", color: C.faint, fontSize: 11, background: C.softer } }, "空位");
              const imgAsset = artifacts[`panel:${pn.id}:image`]?.asset;
              const url = imgAsset ? assetUrls[imgAsset] : "";
              const assetErr = imgAsset ? assetErrors[imgAsset] : "";
              const running = generating(pn.id);
              const j = jobFor(pn.id);
              const pnError = j && j.status === "error";
              const retryInfo = panelRetry[pn.id];
              const bubbleList = (pn.bubbles || []).filter((b) => b.text);
              const bubbles = bubbleList.slice(0, 3);
              const bubbleMore = Math.max(0, bubbleList.length - bubbles.length);
              return h("div", { key: pn.id, style: { display: "flex", flexDirection: "column", gap: 4, minWidth: 0 } },
                h("div", { style: { position: "relative", aspectRatio: cellRatio, border: "2px solid #17171b", borderRadius: 6, overflow: "hidden", background: "#ececef", display: "flex", alignItems: "center", justifyContent: "center" } },
                  url ? h("img", { src: url, alt: `画格 ${i + 1}`, style: { width: "100%", height: "100%", objectFit: "cover", display: "block" } })
                    : imgAsset ? h("div", { style: { color: C.muted, fontSize: 11, textAlign: "center", padding: 6 } }, assetErr ? `加载失败：${assetErr}` : "图片加载中…")
                      : h("div", { style: { color: C.muted, fontSize: 11, textAlign: "center", padding: 8, lineHeight: 1.45 } },
                        h("div", { style: { fontWeight: 700, color: C.ink } }, `画格 ${i + 1} · 待生成`),
                        h("div", null, trunc(pn.action || pn.title || "（还没有画面描述）", 50)),
                      ),
                  bubbles.map((b, bi) => h("div", {
                    key: b.id || bi,
                    style: {
                      position: "absolute", top: 6 + bi * 34, [b.speaker ? "left" : "right"]: 6, maxWidth: "72%",
                      padding: "2px 6px", borderRadius: b.type === "narration" || b.type === "sfx" ? 4 : 999,
                      background: b.type === "narration" ? "rgba(255,243,196,.95)" : "rgba(255,255,255,.92)",
                      border: `1px solid ${C.ink}`, color: C.ink, fontSize: 10, lineHeight: 1.3,
                      boxShadow: "0 1px 3px rgba(0,0,0,.2)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
                    },
                  }, `${b.type === "narration" ? "旁白" : b.type === "sfx" ? "音效" : charName(b.speaker)}${b.tone ? `（${b.tone}）` : ""}：${b.text}`)),
                  bubbleMore > 0 ? h("div", { style: { position: "absolute", right: 6, bottom: 6, padding: "1px 5px", borderRadius: 999, background: "rgba(23,23,27,.7)", color: "#fff", fontSize: 9.5 } }, `还有 ${bubbleMore} 条`)
                    : !bubbleList.length ? h("div", { style: { position: "absolute", left: 6, bottom: 6, padding: "1px 6px", borderRadius: 999, background: "rgba(188,63,43,.9)", color: "#fff", fontSize: 9.5 } }, "缺气泡")
                      : null,
                  running ? h("div", { style: { position: "absolute", inset: 0, background: "rgba(17,17,20,.45)", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 700, fontSize: 12 } }, `生成中 ${Math.round((j?.progress || 0) * 100)}%`) : null,
                ),
                h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4, minWidth: 0 } },
                  h("span", { style: { ...S.hint, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 } }, `格${i + 1}${pn.title ? ` · ${pn.title}` : ""}`),
                  h("div", { style: S.row },
                    pnError ? h("span", { style: S.chip("danger") }, "失败") : null,
                    h(Btn, {
                      small: true, kind: imgAsset ? undefined : "primary",
                      disabled: localBusy || running || batchActive,
                      title: batchActive ? "批量生成中，请先停止批处理或等待完成" : "如已修改提示词会先自动保存，再重新生成",
                      onClick: () => regeneratePanel(pn.id),
                    }, running ? "生成中…" : (imgAsset ? "重新生成" : "生成")),
                    imgAsset ? h(Btn, {
                      small: true, kind: "danger",
                      disabled: localBusy || batchActive,
                      title: "删除这张画格图片（删除后可修改提示词重新生成）",
                      onClick: (e) => { e.stopPropagation(); deletePanelImage(pn.id); },
                    }, "删图") : null,
                  ),
                ),
                !imgAsset && retryInfo ? h("div", { style: { ...S.itemCard, padding: 5, marginBottom: 0 } },
                  h("textarea", {
                    style: { ...S.input, fontSize: 11, padding: "4px 6px", minHeight: 42 },
                    value: pn.visualPrompt || "",
                    placeholder: "可修改画格提示词后再生成",
                    onChange: (e) => {
                      const v = e.target.value;
                      updatePage((x) => { const p = x.panels?.find((z) => z.id === pn.id); if (p) p.visualPrompt = v; });
                      const t = retryTimersRef.current[pn.id];
                      if (t) { clearTimeout(t); delete retryTimersRef.current[pn.id]; }
                      setPanelRetry((prev) => prev[pn.id] ? { ...prev, [pn.id]: { ...prev[pn.id], edited: true } } : prev);
                    },
                  }),
                  h("div", { style: { ...S.hint, marginTop: 3 } }, retryInfo.edited ? "提示词已修改，点「保存并重新生成」" : (retryInfo.attempts >= 3 ? "自动重试已达 3 次，可修改提示词后再生成" : "不改提示词将在几秒后自动换种子重试")),
                  h(Btn, { small: true, kind: "primary", disabled: localBusy || running || batchActive, onClick: () => regeneratePanel(pn.id) }, "保存并重新生成"),
                ) : null,
              );
            };
            return h("div", { key: pg.id, style: S.charCard },
              h("div", { style: S.rowBetween },
                h("span", { style: S.h }, `第 ${pg.pageNo || pgi + 1} 页`),
                h(Btn, { kind: "danger", small: true, onClick: () => editContent((c) => { c.comic.pages = c.comic.pages.filter((z) => z.id !== pg.id); }) }, "删除页"),
              ),
              h("div", { style: { marginTop: 8, marginBottom: 8, padding: 10, background: "#fff", border: "2px solid #17171b", borderRadius: 8 } },
                h("div", { style: S.rowBetween },
                  h("div", { style: { fontWeight: 700, fontSize: 12 } }, `第 ${pg.pageNo || pgi + 1} 页 · 实时漫画排版`),
                  h(Btn, {
                    small: true, disabled: pageBatchDisabled,
                    title: dirty ? "请先保存修改" : (!pagePending.length ? "本页画格都已有图" : ""),
                    onClick: () => runBatch(pagePending.map((pn) => pn.id), `第 ${pg.pageNo || pgi + 1} 页画格`),
                  }, pagePending.length ? `生成本页待生成画格（${pagePending.length}）` : "本页画格均已生成"),
                ),
                h("div", { style: { display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: 8, marginTop: 8 } },
                  Array.from({ length: cols * rows }).map((_, i) => renderPanelCell(pgPanels[i], i)),
                ),
                pgPanels.length < cols * rows ? h("div", { style: { ...S.hint, marginTop: 6 } }, `当前布局有 ${cols * rows} 个格位，已有 ${pgPanels.length} 个画格；空位可用下方「＋ 画格」补齐。`) : null,
              ),
              h("div", { style: S.grid2 },
                h(Field, { label: "页标题", value: pg.title || "", onChange: (v) => updatePage((x) => { x.title = v; }) }),
                h(Select, { label: "页布局（列×行）", value: pg.layout || "2x2", options: LAYOUTS.map((l) => ({ value: l.id, label: l.label })), onChange: (v) => updatePage((x) => { x.layout = v; }) }),
              ),
              pg.panels?.length < layoutCells(pg.layout) ? h("div", { style: S.hint }, `当前布局有 ${layoutCells(pg.layout)} 个格位，但只定义了 ${pg.panels?.length || 0} 个画格。`) : null,
              (pg.panels || []).map((pn, pi) => {
                const imgAsset = artifacts[`panel:${pn.id}:image`]?.asset;
                const running = generating(pn.id);
                const j = jobFor(pn.id);
                const updatePanel = (mutator) => updatePage((x) => { const p = x.panels?.find((z) => z.id === pn.id); if (p) mutator(p); });
                const pKey = `${pg.id}:${pn.id}`;
                const open = openPanelKey === pKey;
                return h("div", { key: pn.id, style: { ...S.itemCard, marginTop: 8 } },
                  h("div", { style: { ...S.rowBetween, cursor: "pointer" }, onClick: () => setOpenPanelKey(open ? "" : pKey) },
                    h("span", { style: { fontWeight: 700, fontSize: 12 } }, `${open ? "▾" : "▸"} 画格 ${pi + 1}${pn.title ? ` · ${pn.title}` : ""}`),
                    h("div", { style: S.row },
                      running ? h("span", { style: S.chip("warn") }, `生成中 ${Math.round((j?.progress || 0) * 100)}%`) : null,
                      j && j.status === "error" ? h("span", { style: S.chip("danger") }, "失败") : null,
                      h(Btn, { small: true, kind: "danger", onClick: (e) => { e.stopPropagation(); updatePage((x) => { x.panels = x.panels.filter((z) => z.id !== pn.id); }); } }, "删格"),
                    ),
                  ),
                  !open && imgAsset ? h("div", { style: { marginTop: 5 } }, h(AssetImg, { asset: imgAsset, assetUrls, assetErrors, height: 150 })) : null,
                  open ? h("div", { style: { marginTop: 6 } },
                    h("div", { style: S.grid2 },
                      h(Field, { label: "画格标题 / 一句话", value: pn.title || "", onChange: (v) => updatePanel((x) => { x.title = v; }) }),
                      h(Select, { label: "场景", value: pn.sceneId || "", options: sceneOptions, onChange: (v) => updatePanel((x) => { x.sceneId = v || null; }) }),
                    ),
                    h("div", { style: S.field }, h("div", { style: S.fieldLabel }, "出场人物"),
                      h(CharacterChecks, { characters: chars, selected: pn.characters || [], onChange: (list) => updatePanel((x) => { x.characters = list; }) })),
                    h("div", { style: S.grid2 },
                      h(Field, { label: "景别", value: pn.shotSize || "", onChange: (v) => updatePanel((x) => { x.shotSize = v; }) }),
                      h(Field, { label: "机位 / 角度", value: pn.camera || "", onChange: (v) => updatePanel((x) => { x.camera = v; }) }),
                    ),
                    h(Field, { label: "画面动作与表演", value: pn.action || "", multiline: true, rows: 2, onChange: (v) => updatePanel((x) => { x.action = v; }) }),
                    h(Field, { label: "画格画面提示词", value: pn.visualPrompt || "", multiline: true, rows: 2, onChange: (v) => updatePanel((x) => { x.visualPrompt = v; }), placeholder: "可空；空则按 画风 + 场景 + 人物 + 画格动作组装（不含文字气泡）" }),
              h(SpecEditor, {
                spec: pn.spec, locked: !!pn.promptLocked,
                onSpec: (v) => updatePanel((x) => { x.spec = v; }),
                onLock: (v) => updatePanel((x) => { x.promptLocked = !!v; }),
              }),
                    h(Field, { label: "画格负面词", value: pn.negativePrompt || "", multiline: true, rows: 1, onChange: (v) => updatePanel((x) => { x.negativePrompt = v; }) }),
                    h("div", { style: S.row },
                      h(Btn, { kind: "primary", onClick: () => regeneratePanel(pn.id), disabled: localBusy || running || batchActive }, "生成画格底图"),
                      h(Btn, { onClick: () => { setTab("prompts"); setComposeTargetKey(`image:comicPanel:${pn.id}`); setComposed(null); } }, "预览/确认提示词"),
                      imgAsset ? h(Btn, { small: true, kind: "danger", onClick: () => deletePanelImage(pn.id), disabled: localBusy || batchActive }, "删除图片") : null,
                    ),
                    imgAsset ? h(AssetImg, { asset: imgAsset, assetUrls, assetErrors, height: 360 }) : null,
                    h(BubbleEditor, { bubbles: pn.bubbles || [], characters: chars, onChange: (list) => updatePanel((x) => { x.bubbles = list; }) }),
                  ) : null,
                );
              }),
              h(Btn, { small: true, onClick: () => updatePage((x) => { x.panels = [...(x.panels || []), newPanel()]; }) }, "＋ 画格"),
              h("div", { style: { marginTop: 10 } },
                h(ComicPagePreview, {
                  page: pg, characters: chars, artifactUrls: assetUrls, artifacts,
                  onSave: async (pageId, dataUrl) => { await saveComposite(pageId, dataUrl); },
                  onError: (m) => setErrorNow(new Error(m)), busy: localBusy || dirty,
                }),
              ),
              artifacts[`page:${pg.id}:composite`]?.asset ? h("div", null, h("div", { style: S.hint, marginTop: 6 }, "已保存的合成图"), h(AssetImg, { asset: artifacts[`page:${pg.id}:composite`].asset, assetUrls, assetErrors, height: 400 })) : null,
            );
          }),
        );
      };

      /* ================= 渲染：提示词 ================= */
      const sceneSelectOptions = () => [{ value: "", label: "（未指定场景）" }, ...scenes.map((s) => ({ value: s.id, label: s.name }))];
      const branchRows = (node) => {
        const rows = [
          ["内心独白", node.innerMonologue],
          ["状态", node.state],
          ["表情", node.expression],
        ].filter(([, v]) => !!String(v ?? "").trim());
        if (!rows.length) return null;
        return h("div", { style: S.branchTree }, rows.map(([label, value], i) => h("div", { key: label, style: S.branchRow },
          h("span", { style: S.branchStem }, i === rows.length - 1 ? "└─" : "├─"),
          h("span", { style: S.branchLabel }, label),
          h("span", { style: S.branchText }, value),
        )));
      };

      /* ================= 渲染：总览时间轴（线性流程 + 旁支注释） ================= */
      const renderTimeline = () => {
        if (!content) {
          return h("div", { style: S.card },
            h("div", { style: S.h }, "时间轴还没有内容"),
            h("div", { style: S.p }, "先回到创作大厅，分别新建视频短剧或漫画项目，时间轴会在这里展开。" ),
            h(Btn, { kind: "primary", onClick: goHome }, "返回创作大厅"),
          );
        }

        const videoCard = (st) => {
          const imgAsset = artifacts[`shot:${st.id}:image`]?.asset;
          const vidAsset = artifacts[`shot:${st.id}:video`]?.asset;
          const dlg = st.dialogue || [];
          const selected = selectedNodeKey === `shot:${st.id}`;
          const idx = shots.indexOf(st);
          const scene = scenes.find((x) => x.id === st.sceneId);
          return h("div", {
            key: st.id, role: "button", tabIndex: 0,
            style: S.shotCard(selected),
            onClick: () => setSelectedNodeKey(`shot:${st.id}`),
            onKeyDown: (e) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedNodeKey(`shot:${st.id}`); } },
          },
            imgAsset
              ? h("img", { src: assetUrls[imgAsset] || "", alt: "", style: S.thumb })
              : h("div", { style: S.thumbBox },
                h("span", { style: { fontWeight: 700 } }, `镜头 ${idx + 1}`),
                h("span", { style: { opacity: 0.72 } }, scene ? scene.name : "未指定场景"),
              ),
            h("div", { style: S.shotMeta },
              h("span", { style: S.shotTitle }, `#${String(idx + 1).padStart(2, "0")} ${st.title || "未命名镜头"}`),
              h("span", { style: S.chip() }, `${st.durationSec || 5}s`),
            ),
            h("div", { style: S.hint }, [st.shotSize, st.camera].filter(Boolean).join(" · ") || "景别 / 机位未填"),
            h("div", { style: S.shotText }, st.action || "（还没有动作描述）"),
            dlg.slice(0, 2).map((d, i) => h("div", { key: d.id || i, style: S.bubbleLine },
              `💬 ${charName(d.speaker)}${d.tone ? `（${d.tone}）` : ""}：${clipText(d.text, 34) || "……"}`,
            )),
            dlg.length > 2 ? h("div", { style: S.hint }, `还有 ${dlg.length - 2} 条台词`) : null,
            branchRows(st),
            generating(st.id) ? h("div", { style: { ...S.hint, marginTop: 4, color: C.warn } }, "生成中…") : null,
            imgAsset || vidAsset ? h("div", { style: { ...S.hint, marginTop: 4 } }, [imgAsset && "已出图", vidAsset && "已出视频"].filter(Boolean).join(" · ")) : null,
            h("div", { style: { ...S.row, marginTop: 6 } },
              h(Btn, { small: true, kind: "primary", disabled: localBusy || generating(st.id) || dirty, title: dirty ? "请先保存修改" : "", onClick: (e) => { e.stopPropagation(); startGen("image", "shotImage", st.id); } }, imgAsset ? "重生成图" : "生成镜头图"),
              imgAsset ? h(Btn, { small: true, kind: "primary", disabled: localBusy || generating(st.id) || dirty, title: dirty ? "请先保存修改" : "", onClick: (e) => { e.stopPropagation(); startGen("video", "shotVideo", st.id); } }, vidAsset ? "重生成视频" : "生成视频") : null,
            ),
          );
        };

        const comicCard = (pg, pn) => {
          const imgAsset = artifacts[`panel:${pn.id}:image`]?.asset;
          const selected = selectedNodeKey === `panel:${pn.id}`;
          const bubbles = pn.bubbles || [];
          const pageNo = pg.pageNo || pages.indexOf(pg) + 1;
          const idx = (pg.panels || []).indexOf(pn);
          const scene = scenes.find((x) => x.id === pn.sceneId);
          return h("div", {
            key: pn.id, role: "button", tabIndex: 0,
            style: S.shotCard(selected),
            onClick: () => setSelectedNodeKey(`panel:${pn.id}`),
            onKeyDown: (e) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedNodeKey(`panel:${pn.id}`); } },
          },
            imgAsset
              ? h("img", { src: assetUrls[imgAsset] || "", alt: "", style: S.thumb })
              : h("div", { style: S.thumbBox },
                h("span", { style: { fontWeight: 700 } }, `第${pageNo}页 · 格${idx + 1}`),
                h("span", { style: { opacity: 0.72 } }, scene ? scene.name : "未指定场景"),
              ),
            h("div", { style: S.shotMeta },
              h("span", { style: S.shotTitle }, `格${idx + 1} · ${pn.title || "未命名画格"}`),
              h("span", { style: S.chip() }, pn.shotSize || "画格"),
            ),
            h("div", { style: S.shotText }, pn.action || "（还没有动作描述）"),
            bubbles.slice(0, 3).map((b, i) => h("div", { key: b.id || i, style: S.bubbleLine },
              `💬 ${b.type === "narration" ? "旁白" : b.type === "sfx" ? "音效" : charName(b.speaker)}${b.tone ? `（${b.tone}）` : ""}：${clipText(b.text, 30) || "……"}`,
            )),
            bubbles.length > 3 ? h("div", { style: S.hint }, `还有 ${bubbles.length - 3} 个气泡`) : null,
            bubbles.length ? null : h("span", { style: S.chip("warn") }, "缺气泡"),
            branchRows(pn),
            generating(pn.id) ? h("div", { style: { ...S.hint, marginTop: 4, color: C.warn } }, "生成中…") : null,
            h("div", { style: { ...S.row, marginTop: 6 } },
              h(Btn, { small: true, kind: "primary", disabled: localBusy || generating(pn.id) || batchActive, title: "修改提示词会先自动保存再生成", onClick: (e) => { e.stopPropagation(); regeneratePanel(pn.id); } }, imgAsset ? "重新生成底图" : "生成画格底图"),
              imgAsset ? h(Btn, { small: true, kind: "danger", disabled: localBusy || batchActive, onClick: (e) => { e.stopPropagation(); deletePanelImage(pn.id); } }, "删图") : null,
            ),
          );
        };

        const renderShotInspector = (st) => {
          const idx = shots.indexOf(st);
          const same = shots.filter((x) => (x.sceneId || null) === (st.sceneId || null));
          const pos = same.findIndex((x) => x.id === st.id);
          const imgAsset = artifacts[`shot:${st.id}:image`]?.asset;
          const vidAsset = artifacts[`shot:${st.id}:video`]?.asset;
          const j = jobFor(st.id);
          const updateShot = (mutator) => editContent((c) => { const x = c.shots?.find((z) => z.id === st.id); if (x) mutator(x); });
          const move = (dir) => {
            const other = same[pos + dir];
            if (!other) return;
            editContent((c) => {
              const arr = c.shots || [];
              const a = arr.findIndex((x) => x.id === st.id);
              const b = arr.findIndex((x) => x.id === other.id);
              if (a < 0 || b < 0) return;
              const tmp = arr[a]; arr[a] = arr[b]; arr[b] = tmp;
            });
          };
          const addAfter = () => {
            const n = newShot(); n.sceneId = st.sceneId || null;
            editContent((c) => {
              c.shots = c.shots || [];
              const at = c.shots.findIndex((x) => x.id === st.id);
              c.shots.splice(at >= 0 ? at + 1 : c.shots.length, 0, n);
            });
            setSelectedNodeKey(`shot:${n.id}`);
          };
          const remove = () => { editContent((c) => { c.shots = (c.shots || []).filter((x) => x.id !== st.id); }); setSelectedNodeKey(""); };
          return h("div", { style: S.timelineSide },
            h("div", { style: S.rowBetween },
              h("div", { style: S.h }, `镜头 ${idx + 1} · 自由调配`),
              h("div", { style: S.row },
                h(Btn, { small: true, disabled: pos <= 0, onClick: () => move(-1), title: "在同一场景内前移" }, "↑"),
                h(Btn, { small: true, disabled: pos < 0 || pos >= same.length - 1, onClick: () => move(1), title: "在同一场景内后移" }, "↓"),
                h(Btn, { small: true, kind: "danger", onClick: remove }, "删除"),
              ),
            ),
            h(Field, { label: "镜头标题", value: st.title || "", onChange: (v) => updateShot((x) => { x.title = v; }) }),
            h(Select, { label: "所属场景", value: st.sceneId || "", options: sceneSelectOptions(), onChange: (v) => updateShot((x) => { x.sceneId = v || null; }) }),
            h("div", { style: S.field }, h("div", { style: S.fieldLabel }, "出场人物"), h(CharacterChecks, { characters: chars, selected: st.characters || [], onChange: (list) => updateShot((x) => { x.characters = list; }) })),
            h("div", { style: S.grid2 },
              h(Field, { label: "时长（秒）", type: "number", value: st.durationSec || 5, onChange: (v) => updateShot((x) => { x.durationSec = Number(v) || 5; }) }),
              h(Field, { label: "景别", value: st.shotSize || "", onChange: (v) => updateShot((x) => { x.shotSize = v; }), placeholder: "特写 / 中景 / 全景" }),
            ),
            h(Field, { label: "机位 / 运镜", value: st.camera || "", onChange: (v) => updateShot((x) => { x.camera = v; }), placeholder: "固定 / 推 / 摇 / 跟" }),
            h(Field, { label: "画面动作与表演", value: st.action || "", multiline: true, rows: 3, onChange: (v) => updateShot((x) => { x.action = v; }), placeholder: "谁在画面里做什么、表情与走位、镜头怎么动" }),
            h("div", { style: { ...S.h, marginTop: 8 } }, "旁支注释"),
            h("div", { style: S.hint }, "内心独白、状态与表情作为附加注释挂在镜头旁支，不打断主线镜头顺序，也会进入 AI 剧本理解上下文。"),
            h(Field, { label: "旁支 · 内心独白", value: st.innerMonologue || "", multiline: true, rows: 2, onChange: (v) => updateShot((x) => { x.innerMonologue = v; }), placeholder: "没有直接说出口、但此刻在心里的话" }),
            h("div", { style: S.grid2 },
              h(Field, { label: "旁支 · 状态", value: st.state || "", onChange: (v) => updateShot((x) => { x.state = v; }), placeholder: "疲惫 / 戒备 / 兴奋" }),
              h(Field, { label: "旁支 · 表情", value: st.expression || "", onChange: (v) => updateShot((x) => { x.expression = v; }), placeholder: "眼神、嘴角、微表情" }),
            ),
            h("div", { style: { marginTop: 4 } },
              h(DialogueEditor, { dialogue: st.dialogue || [], characters: chars, onChange: (list) => updateShot((x) => { x.dialogue = list; }) }),
            ),
            h("div", { style: { ...S.footer, marginTop: 8 } },
              h(Btn, { kind: "primary", onClick: () => startGen("image", "shotImage", st.id), disabled: localBusy || generating(st.id) || dirty }, "生成镜头图"),
              h(Btn, { kind: "primary", onClick: () => startGen("video", "shotVideo", st.id), disabled: localBusy || generating(st.id) || dirty || !imgAsset }, imgAsset ? "生成视频" : "先有镜头图"),
              h(Btn, { onClick: () => { setTab("prompts"); setComposeTargetKey(`video:shotVideo:${st.id}`); setComposed(null); } }, "预览提示词"),
              h(Btn, { small: true, onClick: addAfter }, "＋ 后续镜头"),
            ),
            imgAsset ? h(AssetImg, { asset: imgAsset, assetUrls, assetErrors, height: 220 }) : null,
            vidAsset ? h("video", { src: assetUrls[vidAsset] || "", controls: true, style: { ...S.img, maxHeight: 220, background: "#000" } }) : null,
          );
        };

        const renderPanelInspector = (pg, pn) => {
          const pgi = pages.indexOf(pg);
          const pi = (pg.panels || []).indexOf(pn);
          const imgAsset = artifacts[`panel:${pn.id}:image`]?.asset;
          const j = jobFor(pn.id);
          const updatePanel = (mutator) => editContent((c) => {
            const targetPage = c.comic?.pages?.find((x) => x.id === pg.id);
            const targetPanel = targetPage?.panels?.find((x) => x.id === pn.id);
            if (targetPanel) mutator(targetPanel);
          });
          const remove = () => {
            editContent((c) => { const targetPage = c.comic?.pages?.find((x) => x.id === pg.id); if (targetPage) targetPage.panels = (targetPage.panels || []).filter((x) => x.id !== pn.id); });
            setSelectedNodeKey("");
          };
          const addPanelToPage = () => {
            const n = newPanel();
            editContent((c) => { const targetPage = c.comic?.pages?.find((x) => x.id === pg.id); if (targetPage) (targetPage.panels = targetPage.panels || []).push(n); });
            setSelectedNodeKey(`panel:${n.id}`);
          };
          return h("div", { style: S.timelineSide },
            h("div", { style: S.rowBetween },
              h("div", { style: S.h }, `第${pg.pageNo || pgi + 1}页 · 格${pi + 1} · 自由调配`),
              h("div", { style: S.row },
                h(Btn, { small: true, onClick: () => setTab("comic") }, "在漫画页展开"),
                h(Btn, { small: true, kind: "danger", onClick: remove }, "删除"),
              ),
            ),
            h(Field, { label: "画格标题 / 一句话", value: pn.title || "", onChange: (v) => updatePanel((x) => { x.title = v; }) }),
            h(Select, { label: "所属场景", value: pn.sceneId || "", options: sceneSelectOptions(), onChange: (v) => updatePanel((x) => { x.sceneId = v || null; }) }),
            h("div", { style: S.field }, h("div", { style: S.fieldLabel }, "出场人物"), h(CharacterChecks, { characters: chars, selected: pn.characters || [], onChange: (list) => updatePanel((x) => { x.characters = list; }) })),
            h("div", { style: S.grid2 },
              h(Field, { label: "景别", value: pn.shotSize || "", onChange: (v) => updatePanel((x) => { x.shotSize = v; }) }),
              h(Field, { label: "机位 / 角度", value: pn.camera || "", onChange: (v) => updatePanel((x) => { x.camera = v; }) }),
            ),
            h(Field, { label: "画面动作与表演", value: pn.action || "", multiline: true, rows: 3, onChange: (v) => updatePanel((x) => { x.action = v; }) }),
            h("div", { style: { ...S.h, marginTop: 8 } }, "旁支注释"),
            h("div", { style: S.hint }, "内心独白、状态、表情与气泡台词一起挂在画格旁支；主线只保留分页和画格顺序。" ),
            h(Field, { label: "旁支 · 内心独白", value: pn.innerMonologue || "", multiline: true, rows: 2, onChange: (v) => updatePanel((x) => { x.innerMonologue = v; }) }),
            h("div", { style: S.grid2 },
              h(Field, { label: "旁支 · 状态", value: pn.state || "", onChange: (v) => updatePanel((x) => { x.state = v; }) }),
              h(Field, { label: "旁支 · 表情", value: pn.expression || "", onChange: (v) => updatePanel((x) => { x.expression = v; }) }),
            ),
            h("div", { style: { marginTop: 4 } },
              h(BubbleEditor, { bubbles: pn.bubbles || [], characters: chars, onChange: (list) => updatePanel((x) => { x.bubbles = list; }) }),
            ),
            h("div", { style: { ...S.footer, marginTop: 8 } },
              h(Btn, { kind: "primary", onClick: () => regeneratePanel(pn.id), disabled: localBusy || generating(pn.id) || batchActive }, "生成画格底图"),
              h(Btn, { onClick: () => { setTab("prompts"); setComposeTargetKey(`image:comicPanel:${pn.id}`); setComposed(null); } }, "预览提示词"),
              h(Btn, { small: true, onClick: addPanelToPage }, "＋ 后续画格"),
              imgAsset ? h(Btn, { small: true, kind: "danger", onClick: () => deletePanelImage(pn.id), disabled: localBusy || batchActive }, "删除图片") : null,
            ),
            imgAsset ? h(AssetImg, { asset: imgAsset, assetUrls, assetErrors, height: 240 }) : null,
          );
        };

        if (format === "comic") {
          const selectedPanelRef = pages.flatMap((pg) => (pg.panels || []).map((pn) => ({ pg, pn }))).find((x) => `panel:${x.pn.id}` === selectedNodeKey) || null;
          const addPageNow = () => editContent((c) => {
            c.comic = c.comic || { pages: [] };
            c.comic.pages = [...(c.comic.pages || []), newPage((c.comic.pages || []).length + 1)];
          });
          return h("div", { style: S.timelineWrap },
            h("div", { style: S.timelineMain },
              h("div", { style: S.card },
                h("div", { style: S.rowBetween },
                  h("div", { style: S.h }, `漫画时间轴 · ${pages.length} 页`),
                  h("div", { style: S.row },
                    h(Btn, { small: true, onClick: addPageNow }, "＋ 新页"),
                  ),
                ),
                h("div", { style: S.p }, "横向轨道就是分页与分格顺序；点击画格在右侧自由调整场景、动作、旁支注释和气泡台词。气泡本身也是漫画画风的文字层。" ),
              ),
              pages.length === 0 ? h("div", { style: S.card },
                h("div", { style: S.p }, "还没有漫画页。点击右上角「＋ 新页」开始，或在「剧本」页让 AI 全流程生成。" ),
              ) : null,
              pages.map((pg, pgi) => {
                const items = pg.panels || [];
                return h("div", { key: pg.id, style: S.lane },
                  h("div", { style: S.laneHead },
                    h("span", { style: { width: 8, height: 8, borderRadius: "50%", background: C.accent2, flex: "0 0 auto" } }),
                    h("span", { style: S.h }, `第 ${pg.pageNo || pgi + 1} 页`),
                    h("span", { style: S.hint }, [pg.title, pg.layout || "2x2", `${items.length} 格`].filter(Boolean).join(" · ")),
                    h("span", { style: { flex: 1 } }),
                    h(Btn, {
                      small: true, onClick: () => {
                        const n = newPanel();
                        editContent((c) => { const targetPage = c.comic?.pages?.find((x) => x.id === pg.id); if (targetPage) (targetPage.panels = targetPage.panels || []).push(n); });
                        setSelectedNodeKey(`panel:${n.id}`);
                      },
                    }, "＋ 画格"),
                  ),
                  items.length === 0
                    ? h("div", { style: { ...S.hint, padding: "10px 2px" } }, "这一页还没有画格，点右上角「＋ 画格」添加。")
                    : h("div", { style: S.laneTrack }, items.map((pn, i) => h(React.Fragment, { key: pn.id },
                      i > 0 ? h("div", { key: `c-${pn.id}`, style: S.connector(!!artifacts[`panel:${pn.id}:image`]) }) : null,
                      comicCard(pg, pn),
                    ))),
                );
              }),
            ),
            selectedPanelRef
              ? renderPanelInspector(selectedPanelRef.pg, selectedPanelRef.pn)
              : h("div", { style: S.timelineSide },
                h("div", { style: S.h }, "画格旁支编辑"),
                h("div", { style: S.p }, "点击左侧任意画格，在这里调整场景、动作、内心独白、状态、表情和气泡台词。所有修改先进入未保存修改，记得点顶部「保存修改」。" ),
              ),
          );
        }

        const selectedShot = shots.find((x) => `shot:${x.id}` === selectedNodeKey) || null;
        const groups = scenes.map((sc) => ({
          key: sc.id, title: sc.name || "未命名场景",
          sub: [sc.location, sc.timeOfDay, sc.weather].filter(Boolean).join(" · "),
          scene: sc, items: shots.filter((st) => st.sceneId === sc.id),
        }));
        const loose = shots.filter((st) => !st.sceneId || !scenes.some((sc) => sc.id === st.sceneId));
        if (loose.length || scenes.length === 0) groups.push({ key: "__loose__", title: "未指定场景", sub: "可在右侧把镜头分配到场景", scene: null, items: loose });
        return h("div", { style: S.timelineWrap },
          h("div", { style: S.timelineMain },
            h("div", { style: S.card },
              h("div", { style: S.rowBetween },
                h("div", { style: S.h }, `镜头时间轴 · ${shots.length} 镜头`),
                h("div", { style: S.row },
                  h(Btn, {
                    small: true, onClick: () => {
                      const n = newShot();
                      editContent((c) => { c.shots = c.shots || []; c.shots.push(n); });
                      setSelectedNodeKey(`shot:${n.id}`);
                    },
                  }, "＋ 镜头"),
                ),
              ),
              h("div", { style: S.p }, "场次轨道从上到下、镜头卡从左到右就是线性分镜顺序；内心独白、状态和表情是挂在镜头下方的旁支注释。点击镜头卡在右侧自由调配，修改后记得保存。" ),
            ),
            shots.length === 0 && scenes.length === 0 ? h("div", { style: S.card },
              h("div", { style: S.p }, "还没有分镜。可以先在「剧本」页让 AI 全流程创作，或点右上角「＋ 镜头」手动开始。" ),
            ) : null,
            groups.map((lane) => h("div", { key: lane.key, style: S.lane },
              h("div", { style: S.laneHead },
                h("span", { style: { width: 8, height: 8, borderRadius: "50%", background: lane.scene ? C.accent : C.faint, flex: "0 0 auto" } }),
                h("span", { style: S.h }, lane.title),
                lane.sub ? h("span", { style: S.hint }, lane.sub) : null,
                h("span", { style: S.hint }, `${lane.items.length} 镜`),
                h("span", { style: { flex: 1 } }),
                lane.scene
                  ? h(Btn, {
                    small: true, onClick: () => {
                      const n = newShot(); n.sceneId = lane.scene.id;
                      editContent((c) => { c.shots = c.shots || []; c.shots.push(n); });
                      setSelectedNodeKey(`shot:${n.id}`);
                    },
                  }, "＋ 镜头")
                  : h(Btn, {
                    small: true, onClick: () => {
                      const n = newShot();
                      editContent((c) => { c.shots = c.shots || []; c.shots.push(n); });
                      setSelectedNodeKey(`shot:${n.id}`);
                    },
                  }, "＋ 镜头"),
              ),
              lane.items.length === 0
                ? h("div", { style: { ...S.hint, padding: "10px 2px" } }, lane.scene ? "这一场还没有镜头，点右上角「＋ 镜头」把第一个镜头放进轨道。" : "还没有未分场镜头。")
                : h("div", { style: S.laneTrack }, lane.items.map((st, i) => h(React.Fragment, { key: st.id },
                  i > 0 ? h("div", { key: `c-${st.id}`, style: S.connector(!!artifacts[`shot:${st.id}:image`]) }) : null,
                  videoCard(st),
                ))),
            )),
          ),
          selectedShot
            ? renderShotInspector(selectedShot)
            : h("div", { style: S.timelineSide },
              h("div", { style: S.h }, "镜头旁支编辑"),
              h("div", { style: S.p }, "点击左侧任意镜头卡，在这里调整场景、时长、景别、动作和旁支注释；用 ↑ ↓ 在当前场景内调整镜头先后顺序。" ),
            ),
        );
      };

      /* ================= 渲染：提示词 ================= */
      const targetOptions = () => {
        const out = [];
        chars.forEach((c) => out.push({ value: `image:characterFace:${c.id}`, label: `人物肖像参考 · ${c.name}` }));
        chars.forEach((c) => out.push({ value: `image:characterSheet:${c.id}`, label: `人物三视图 · ${c.name}` }));
        scenes.forEach((s) => out.push({ value: `image:sceneRef:${s.id}`, label: `场景参考图 · ${s.name}` }));
        if (format === "comic") {
          pages.forEach((pg) => (pg.panels || []).forEach((pn, pi) => out.push({ value: `image:comicPanel:${pn.id}`, label: `漫画 第${pg.pageNo}页 格${pi + 1}${pn.title ? ` · ${pn.title}` : ""}` })));
        } else {
          shots.forEach((st, i) => {
            out.push({ value: `image:shotImage:${st.id}`, label: `镜头${i + 1} 图片 · ${st.title || ""}` });
            out.push({ value: `video:shotVideo:${st.id}`, label: `镜头${i + 1} 视频 · ${st.title || ""}` });
          });
        }
        return out;
      };
      const parseTargetKey = (key) => { const [kind, targetType, ...rest] = String(key || "").split(":"); const targetId = rest.join(":"); if (!kind || !targetType || !targetId) return null; return { kind, targetType, targetId }; };
      const renderPrompts = () => {
        if (!content) return h("div", { style: S.card }, h("div", { style: S.p }, "先创建项目。"));
        const opts = targetOptions();
        return h("div", null,
          h("div", { style: S.card },
            h("div", { style: S.h }, "提示词预览与确认"),
            h("div", { style: S.p }, "生成前先在这里确认自动组装的提示词。可以直接生成，也可以用修改后的提示词生成；画风、人物、场景、动作与台词都会参与组装。"),
            h(Select, { label: "生成目标", value: composeTargetKey, options: [{ value: "", label: "（选择目标）" }, ...opts], onChange: (v) => { setComposeTargetKey(v); setComposed(null); } }),
            h("div", { style: S.footer },
              h(Btn, { onClick: () => { setComposed(null); composeNow(); }, disabled: localBusy || !composeTargetKey || dirty }, "组装提示词"),
              composed ? h(Btn, { kind: "primary", onClick: () => startGen(composed.kind, composed.targetType, composed.targetId, { prompt: composed.prompt, negativePrompt: composed.negativePrompt }), disabled: localBusy || dirty || composed.kind === "video" && composed.targetType === "shotVideo" && !artifacts[`shot:${composed.targetId}:image`] }, "按此提示词生成") : null,
              composed?.kind === "video" ? h("span", { style: S.hint }, "视频生成要求该镜头已有镜头图（将作为首帧参考）。") : null,
            ),
            composed ? h("div", { style: { marginTop: 8 } },
              h("div", { style: S.hint }, `${composed.title || ""} · ${composed.width || "?"}×${composed.height || "?"}${composed.frames ? ` · ${composed.frames}帧/${composed.fps || "?"}fps` : ""}`),
              h("div", { style: { ...S.fieldLabel, marginTop: 5 } }, "正向提示词"), h("pre", { style: S.pre }, composed.prompt || "（空）"),
              h("div", { style: { ...S.fieldLabel, marginTop: 6 } }, "负面提示词"), h("pre", { style: { ...S.pre, maxHeight: 120 } }, composed.negativePrompt || "（空）"),
            ) : null,
          ),
          h("div", { style: S.card },
            h("div", { style: S.h }, "内容中已保存的提示词"),
            h("div", { style: S.p }, "这些是 AI 写入项目内容的提示词字段，可在各分镜 / 人物 / 场景卡片里直接修改。"),
            chars.map((c) => h("div", { key: c.id, style: S.itemCard }, h("div", { style: S.fieldLabel }, `人物 · ${c.name}`), h("pre", { style: { ...S.pre, maxHeight: 120 } }, c.threeViewPrompt || c.appearanceText || "（未填写）"))),
            scenes.map((s) => h("div", { key: s.id, style: S.itemCard }, h("div", { style: S.fieldLabel }, `场景 · ${s.name}`), h("pre", { style: { ...S.pre, maxHeight: 120 } }, s.prompt || s.description || "（未填写）"))),
            format === "comic"
              ? pages.map((pg) => (pg.panels || []).map((pn, pi) => h("div", { key: pn.id, style: S.itemCard }, h("div", { style: S.fieldLabel }, `第${pg.pageNo}页 格${pi + 1}`), h("pre", { style: { ...S.pre, maxHeight: 120 } }, pn.visualPrompt || "（未填写）"))))
              : shots.map((st, si) => h("div", { key: st.id, style: S.itemCard }, h("div", { style: S.fieldLabel }, `镜头${si + 1} · ${st.title || ""}（图片）`), h("pre", { style: { ...S.pre, maxHeight: 110 } }, st.visualPrompt || "（未填写）"), h("div", { style: { ...S.fieldLabel, marginTop: 5 } }, "视频提示词"), h("pre", { style: { ...S.pre, maxHeight: 110 } }, st.videoPrompt || "（未填写）"))),
          ),
        );
      };

      /* ================= 渲染：过程 ================= */
      const renderProcess = () => {
        if (!project) return h("div", { style: S.card }, h("div", { style: S.p }, "先创建项目。"));
        const selected = activities.find((a) => a.id === selectedActivityId) || runningAi || activities[activities.length - 1] || null;
        const detail = selected?.detail || "";
        return h("div", null,
          h("div", { style: S.card },
            h("div", { style: S.rowBetween }, h("div", { style: S.h }, "AI 与生成过程"),
),
            h("div", { style: S.p }, "流式输出约每 1 秒刷新一次；阶段完成后显示本次修改的 before → after。运行中的任务也可以从面板任何页顶部的深色条看到最新输出。"),
            runningAi ? h("div", { style: S.okBox }, `AI 正在运行：${runningAi.title}`) : null,
            runningJob ? h("div", { style: S.warnBox }, `生成中：${runningJob.title}（${Math.round((runningJob.progress || 0) * 100)}%）`) : null,
            activities.length === 0 ? h("div", { style: S.p }, "还没有活动记录。") : null,
            [...activities].reverse().map((a) => h("div", { key: a.id, style: S.activity(a.id === selected?.id), onClick: () => setSelectedActivityId(a.id) },
              h("div", { style: S.rowBetween },
                h("span", { style: { fontWeight: 600, fontSize: 11.5 } }, a.title || a.action || "活动"),
                h("div", { style: S.row },
                  a.status === "running" ? h("span", { style: S.chip("warn") }, `进行中 ${Math.round((a.progress || 0) * 100)}%`) : a.status === "paused" ? h("span", { style: S.chip("warn") }, "已暂停") : a.status === "done" ? h("span", { style: S.chip("ok") }, "完成") : a.status === "error" ? h("span", { style: S.chip("danger") }, "错误") : h("span", { style: S.chip() }, a.status || "—"),
                ),
              ),
              h("div", { style: { ...S.hint, marginTop: 3 } }, [a.action, a.time ? new Date(a.time).toLocaleTimeString() : "", a.summary || ""].filter(Boolean).join(" · ")),
              a.error ? h("div", { style: { color: C.danger, fontSize: 11.5, marginTop: 3 } }, a.error) : null,
            )),
          ),
          selected ? h("div", { style: S.card },
            h("div", { style: S.rowBetween }, h("div", { style: S.h }, `过程详情 · ${selected.title || selected.action || ""}`),
              selected.id === selectedActivityId ? null : h(Btn, { small: true, onClick: () => setSelectedActivityId(selected.id) }, "选中此条")),
            h("pre", { style: S.pre }, detail || "（无内容）"),
            selected.summary ? h("div", { style: S.hint, marginTop: 6 }, selected.summary) : null,
            h(DiffList, { diff: selected.diff || [] }),
          ) : null,
          h("div", { style: S.card },
            h("div", { style: S.h }, "生成任务"),
            jobs.length === 0 ? h("div", { style: S.p }, "还没有生成任务。") : null,
            [...jobs].reverse().map((j) => h("div", { key: j.id, style: S.itemCard },
              h("div", { style: S.rowBetween },
                h("span", { style: { fontWeight: 600, fontSize: 11.5 } }, j.title || `${j.kind} · ${j.targetType}`),
                h("div", { style: S.row },
                  j.status === "running" ? h("span", { style: S.chip("warn") }, `生成中 ${Math.round((j.progress || 0) * 100)}%`) : j.status === "paused" ? h("span", { style: S.chip("warn") }, "已暂停") : j.status === "done" ? h("span", { style: S.chip("ok") }, "完成") : j.status === "error" ? h("span", { style: S.chip("danger") }, "失败") : h("span", { style: S.chip() }, j.status || "—"),
                ),
              ),
              j.error ? h("div", { style: { color: C.danger, fontSize: 11.5, marginTop: 3 } }, j.error) : null,
              j.prompt ? h("pre", { style: { ...S.pre, maxHeight: 110, marginTop: 5 } }, j.prompt) : null,
              j.resultAsset ? h("div", { style: S.hint, marginTop: 4 }, `产物：${j.resultAsset}`) : null,
            )),
          ),
          h("div", { style: S.card },
            h("div", { style: S.h }, "产物列表"),
            Object.entries(artifacts).length === 0 ? h("div", { style: S.p }, "还没有生成产物。") : Object.entries(artifacts).map(([key, a]) => h("div", { key, style: { ...S.itemCard, display: "flex", justifyContent: "space-between", alignItems: "center" } },
              h("span", { style: { fontSize: 11.5 } }, key),
              h("div", { style: S.row }, a.asset ? h("span", { style: S.chip() }, a.asset) : null, a.assetAttached ? null : null),
            )),
          ),
        );
      };

      /* ================= 渲染：设置 ================= */
      const renderSettings = () => {
        if (!settingsDraft) return h("div", { style: S.card }, h("div", { style: S.p }, "正在读取设置…"));
        const s = settingsDraft;
        const seedField = (section, label) => h(Field, {
          label, type: "number", value: s[section]?.seed ?? "",
          onChange: (v) => editSettings((d) => { sec2(d, section).seed = v === "" ? null : Number(v); }),
        });
        const sec2 = (d, name) => (d[name] = d[name] || {});
        const numSet = (section, key) => (v) => editSettings((d) => { sec2(d, section)[key] = Number(v) || 0; });
        const strSet = (section, key) => (v) => editSettings((d) => { sec2(d, section)[key] = v; });
        return h("div", null,
          h("div", { style: S.card },
            h("div", { style: S.h }, "画风识别（DSH 视觉）"),
            h("div", { style: S.p }, "用于「画风库 → 识别参考画风」和人物/场景分析：参考帧交给 DSH 当前会话模型识别，不再连接单独的本地视觉接口。若当前模型不支持图片输入，识别会明确报错；请在 DSH 模型选择器里切换到支持视觉的模型。"),
            h("div", { style: S.grid2 },
              h(Field, { label: "温度", type: "number", step: "0.1", value: s.vision?.temperature ?? 0.1, onChange: numSet("vision", "temperature") }),
              h(Field, { label: "maxTokens", type: "number", value: s.vision?.maxTokens ?? 6000, onChange: numSet("vision", "maxTokens") }),
            ),
            h(Field, { label: "ffmpeg 路径（链接抓帧用，可空）", value: s.vision?.ffmpegPath || "", onChange: strSet("vision", "ffmpegPath"), placeholder: "如 D:\\hf-stack\\bin\\ffmpeg.exe；留空自动查找" }),
          ),
          h("div", { style: S.card },
            h("div", { style: S.h }, "DSH 编剧 / 分镜模型"),
            h("div", { style: S.p }, `文字创作、剧本、人物设定、分镜、台词语气与全部生图/生视频提示词由 DeepSeek Harness 负责，不经过本地图片/视频模型接口。当前 DSH 会话模型：${state?.dshModel ? [state.dshModel.provider, state.dshModel.model].filter(Boolean).join(" / ") : "跟随会话（由 DSH 运行时决定）"}。切换模型请在 DSH 界面操作，这里的温度/长度/系统提示词会继续生效。`),
            h("div", { style: S.grid2 },
              h(Field, { label: "历史会话记忆 ID（留空关闭）", value: s.llm?.memorySessionId || "", onChange: strSet("llm", "memorySessionId"), placeholder: "session-..." }),
              h(Field, { label: "记忆最大字数", type: "number", value: s.llm?.memoryMaxChars ?? 16000, onChange: numSet("llm", "memoryMaxChars") }),
            ),
            h("div", { style: S.p }, "填写一个 DSH 会话 ID 后，会把该会话的标题、目标、用户历史发言和最近助手回答作为只读记忆，注入本插件的每次 AI 请求；留空则关闭记忆读取。若会话不存在或读取失败会自动跳过，不影响创作；当前用户要求始终优先于历史记忆。"),
            h("div", { style: S.grid3 },
              h(Field, { label: "温度", type: "number", step: "0.1", value: s.llm?.temperature ?? 0.7, onChange: numSet("llm", "temperature") }),
              h(Field, { label: "maxTokens", type: "number", value: s.llm?.maxTokens ?? 16384, onChange: numSet("llm", "maxTokens") }),
              h(Field, { label: "上下文最大字数", type: "number", value: s.llm?.maxContextChars ?? 12000, onChange: numSet("llm", "maxContextChars") }),
            ),
            h(Field, { label: "编剧系统提示词", value: s.llm?.systemPrompt || "", multiline: true, rows: 6, onChange: strSet("llm", "systemPrompt") }),
          ),
          h("div", { style: S.card },
            h("div", { style: S.h }, "图片生成后端"),
            h(Select, { label: "后端类型", value: s.image?.backend || "comfyui", options: [{ value: "comfyui", label: "ComfyUI（本地，支持工作流 / 进度）" }, { value: "webui", label: "SD WebUI（/sdapi/v1/txt2img）" }, { value: "openai", label: "OpenAI 兼容图片接口（/v1/images/generations）" }], onChange: strSet("image", "backend") }),
            h(Field, { label: "地址", value: s.image?.baseUrl || "", onChange: strSet("image", "baseUrl"), placeholder: "http://127.0.0.1:8188" }),
            h("div", { style: S.grid2 },
              h(Field, { label: "API Key（可空）", type: "password", value: s.image?.apiKey || "", onChange: strSet("image", "apiKey"), placeholder: "已保存时显示 ********" }),
              h(Field, { label: "模型 / checkpoint", value: s.image?.checkpoint || s.image?.model || "", onChange: (v) => editSettings((d) => { sec2(d, "image").checkpoint = v; sec2(d, "image").model = v; }), placeholder: "由工作流或接口决定" }),
            ),
            h(Field, { label: "ComfyUI 工作流文件（可空）", value: s.image?.workflowFile || "", onChange: strSet("image", "workflowFile"), placeholder: "如 D:\\workflows\\txt2img_api.json；留空使用内置默认 workflow" }),
            h("div", { style: S.grid3 },
              h(Field, { label: "宽", type: "number", value: s.image?.width ?? 1024, onChange: numSet("image", "width") }),
              h(Field, { label: "高", type: "number", value: s.image?.height ?? 1024, onChange: numSet("image", "height") }),
              h(Field, { label: "默认画幅", value: s.image?.aspect || "1:1", onChange: strSet("image", "aspect") }),
            ),
            h("div", { style: S.grid3 },
              h(Field, { label: "步数", type: "number", value: s.image?.steps ?? 24, onChange: numSet("image", "steps") }),
              h(Field, { label: "CFG", type: "number", step: "0.1", value: s.image?.cfg ?? 7, onChange: numSet("image", "cfg") }),
              seedField("image", "种子（空=随机）"),
            ),
            h("div", { style: S.grid2 },
              h(Field, { label: "denoise（参考图重绘幅度）", type: "number", step: "0.05", value: s.image?.denoise ?? 0.55, onChange: numSet("image", "denoise") }),
              h(Field, { label: "超时（毫秒）", type: "number", value: s.image?.timeoutMs ?? 900000, onChange: numSet("image", "timeoutMs") }),
            ),
            h(Field, { label: "默认负面词", value: s.image?.negativePrompt || "", multiline: true, rows: 2, onChange: strSet("image", "negativePrompt") }),
            h("div", { style: { marginTop: 6 } },
              h(Check, { checked: !!s.image?.dualRef, onChange: (v) => editSettings((d) => { sec2(d, "image").dualRef = v; }) },
                "双参考：人物用 IP-Adapter 锁脸，同时用场景图做 ControlNet-Depth 锁空间",
              ),
              h("div", { style: S.hint }, "默认关闭：8GB 显存下有角色参考时只加载 IP-Adapter，避免两个组件同时常驻导致显存抖动或 OOM。显存充裕再打开；打开后每次生成详情会显示「参考通道：ip-face+cn-depth」。"),
            ),
          ),
          format !== "comic" ? h("div", { style: S.card },
            h("div", { style: S.h }, "视频生成"),
            h("div", { style: S.p }, "视频目前走 ComfyUI 工作流（AnimateDiff / SVD / Wan 等），必须填写你本机实际可用的 API 工作流 JSON 文件。占位符（小写）支持 {{prompt}}、{{negative_prompt}}、{{seed}}、{{width}}、{{height}}、{{frames}}、{{fps}}、{{steps}}、{{cfg}}、{{ref_image}}、{{start_image}}、{{denoise}}。"),
            h(Field, { label: "ComfyUI 地址（视频）", value: s.video?.baseUrl || "", onChange: strSet("video", "baseUrl"), placeholder: "http://127.0.0.1:8188" }),
            h(Field, { label: "视频工作流文件（必填）", value: s.video?.workflowFile || "", onChange: strSet("video", "workflowFile"), placeholder: "如 D:\\workflows\\i2v_api.json（API 格式 JSON）" }),
            h("div", { style: S.grid3 },
              h(Field, { label: "宽", type: "number", value: s.video?.width ?? 832, onChange: numSet("video", "width") }),
              h(Field, { label: "高", type: "number", value: s.video?.height ?? 480, onChange: numSet("video", "height") }),
              h(Field, { label: "FPS", type: "number", value: s.video?.fps ?? 16, onChange: numSet("video", "fps") }),
            ),
            h("div", { style: S.grid3 },
              h(Field, { label: "帧数", type: "number", value: s.video?.frames ?? 81, onChange: numSet("video", "frames") }),
              h(Field, { label: "步数", type: "number", value: s.video?.steps ?? 8, onChange: numSet("video", "steps") }),
              h(Field, { label: "CFG", type: "number", step: "0.1", value: s.video?.cfg ?? 1.5, onChange: numSet("video", "cfg") }),
            ),
            h("div", { style: S.grid2 },
              seedField("video", "种子（空=随机）"),
              h(Field, { label: "超时（毫秒）", type: "number", value: s.video?.timeoutMs ?? 1800000, onChange: numSet("video", "timeoutMs") }),
            ),
            h(Field, { label: "默认视频负面词", value: s.video?.negativePrompt || "", multiline: true, rows: 2, onChange: strSet("video", "negativePrompt") }),
          ) : h("div", { style: S.hint }, "视频生成设置只在视频项目中显示；当前是漫画项目，图片后端设置对画格生成同样生效。"),
          h("div", { style: S.footer },
            h(Btn, { kind: "primary", onClick: saveSettingsNow, disabled: localBusy || !settingsDirty }, settingsDirty ? "保存设置" : "设置已保存"),
            h(Btn, { onClick: () => { settingsDraftRef.current = stateRef.current?.settings; setSettingsDraft(stateRef.current?.settings); settingsDirtyRef.current = false; setSettingsDirty(false); }, disabled: localBusy || !settingsDirty }, "撤销未保存修改"),
          ),
        );
      };

      /* ================= 组装 ================= */
      const body = showingHome ? renderHome()
        : creating ? renderCreate()
        : tab === "timeline" ? renderTimeline()
        : tab === "project" ? renderProject()
          : tab === "script" ? renderScript()
            : tab === "characters" ? renderCharacters()
              : tab === "scenes" ? renderScenes()
                : tab === "dialogues" ? renderDialogues()
                  : tab === "shots" ? renderShots()
                    : tab === "comic" ? renderComic()
                      : tab === "prompts" ? renderPrompts()
                        : tab === "process" ? renderProcess()
                          : renderSettings();

      return h("div", { style: rootStyle },
        header,
        workspaceReady ? flowBar : null,
        banners,
        live,
        body,
        readerOpen && format === "comic" && pages.length ? h(ComicReader, {
          pages, characters: chars, artifactUrls: assetUrls, artifacts,
          title: project?.title || "", pageIndex: readerPage,
          onPageIndex: setReaderPage, onClose: () => setReaderOpen(false),
        }) : null,
        styleOpen ? h(StyleStudio, {
          sessionId, remote, project,
          expectedRevision: state?.project?.contentRevision,
          dirty, task: state?.styleTask,
          styleList: state?.styleLibrary,
          onClose: () => setStyleOpen(false),
          onApplied: async () => { await load(true, true); },
          pickMode: stylePick,
          onPick: (style) => {
            setNewProj((p) => ({ ...p, styleId: style.id, styleName: style.name || style.id, stylePrompt: style.prompt || "" }));
            setStylePick(false);
            setStyleOpen(false);
            setToast(`已选择画风「${style.name || style.id}」`);
          },
        }) : null,
        toast ? h("div", { style: S.toast }, toast) : null,
      );
    }

    /* ================= 主窗口工作台 ================= */
    function currentSessionId(ctx) {
      const sessions = ctx.get?.("sessions");
      const list = sessions?.list?.getSnapshot?.() || sessions?.getSnapshot?.();
      const rows = Object.values(list?.byId || {});
      const main = rows.find((row) => (row?.retainedBy?.mainView ?? 0) > 0);
      if (main?.id) return main.id;
      const retained = rows.find((row) => Object.values(row?.retainedBy || {}).some((count) => count > 0));
      return retained?.id || rows[0]?.id || "";
    }

    function PanelIcon() {
      return h("svg", { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
        h("rect", { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }),
        h("path", { d: "M8 4v16" }),
        h("path", { d: "M11 9h6M11 13h4" }),
      );
    }

    function StudioPage({ getSession, onBack, variant, host, onPlaced, remote }) {
      const sessionId = useLiveSessionId(null, getSession);
      if (!sessionId) {
        return h("div", { style: S.pageRoot },
          h("div", { style: S.card },
            h("div", { style: S.h }, "小说片场"),
            h("div", { style: S.p }, "当前没有可用的会话。请先回到对话页并打开一个会话，再点左侧的「小说片场」。" ),
            onBack ? h(Btn, { onClick: onBack }, "返回对话") : null,
          ),
        );
      }
      return h(Panel, { key: sessionId, sessionId, remote, pageMode: true, onClose: onBack });
    }

    return {
      inject: ["slots", "remote"],
      async apply(ctx) {
        let remote = null;
        try {
          const dispose = await ctx.remote.$mount(REMOTE);
          remote = ctx.get("remote.novelStudio") ?? null;
          if (typeof dispose === "function") ctx.effect(() => () => { try { dispose(); } catch { /* gone */ } });
          if (!remote) console.error("[novel-studio] remote.novelStudio 未注册");
        } catch (e) {
          console.error("[novel-studio] remote mount 失败", e);
        }
        const back = () => { try { ctx.get?.("layout")?.selectPanel?.(null); } catch (e) { console.error("[novel-studio] close panel", e); } };
        if (ctx.slots?.inject) {
          ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
            name: "sidebar.panellist", id: TAB_ID, order: 41, label: () => "小说片场",
          }, PanelIcon));
          ctx.slots.inject("main", () => ctx.slots.register({
            name: "main",
            key: TAB_ID,
            inject: () => ({
              variant: "page",
              getSession: () => currentSessionId(ctx),
              onBack: back,
            }),
          }, (props) => h(StudioPage, { ...props, remote: ctx.get("remote.novelStudio") || remote })));
        }
      },
    };
  },
});
