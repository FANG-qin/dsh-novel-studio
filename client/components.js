/* ================= 基础组件 ================= */
const React = require("react");
const h = React.createElement;
const { useRef, useEffect } = React;
const { C, S } = require("./styles");
const { trunc, valueText } = require("./utils");

function Btn({ children, onClick, kind, disabled, title, small, style }) {
  return h("button", {
    type: "button", title, disabled: !!disabled,
    style: { ...S.btn(kind), ...(small ? { padding: "3px 8px", fontSize: 11.5, minHeight: 24 } : {}), ...(disabled ? { opacity: 0.5, cursor: "default" } : {}), ...(style || {}) },
    onClick: disabled ? undefined : onClick,
  }, children);
}

function Field({ label, value, onChange, multiline, rows, placeholder, type, min, max, step, style, disabled }) {
  const props = { style: { ...S.input, ...(disabled ? { opacity: 0.6 } : {}), ...(style || {}) }, value: value ?? "", placeholder: placeholder || "", disabled: !!disabled, onChange: (e) => { if (onChange) onChange(e.target.value); } };
  const input = multiline
    ? h("textarea", { ...props, rows: rows || 2 })
    : h("input", { ...props, type: type || "text", min, max, step });
  return label ? h("div", { style: S.field }, h("div", { style: S.fieldLabel }, label), input) : input;
}

function Select({ label, value, onChange, options, style }) {
  const opts = options || [];
  return h("div", { style: S.field },
    label ? h("div", { style: S.fieldLabel }, label) : null,
    h("select", { style: { ...S.input, ...(style || {}) }, value: String(value ?? ""), onChange: (e) => onChange(e.target.value) },
      opts.map((o) => h("option", { key: String(o.value), value: String(o.value) }, o.label))),
  );
}

function Check({ checked, onChange, children }) {
  return h("label", { style: S.check }, h("input", { type: "checkbox", checked: !!checked, onChange: (e) => onChange(e.target.checked) }), children);
}

function AssetImg({ asset, assetUrls, assetErrors, height }) {
  if (!asset) return null;
  const err = assetErrors[asset];
  if (err) return h("div", { style: S.assetHint }, `预览加载失败：${err}`);
  const url = assetUrls[asset];
  if (!url) return h("div", { style: S.assetHint }, "图片资源加载中…");
  return h("img", { src: url, alt: "", style: { ...S.img, maxHeight: height || 260 } });
}

function handleDrag(e, value, setValue) {
  void e; void value; void setValue;
}

function LiveBox({ activity, job, onOpen }) {
  const preRef = useRef(null);
  const detail = activity?.detail || "";
  useEffect(() => { const el = preRef.current; if (el) el.scrollTop = el.scrollHeight; }, [detail]);
  if (!activity && !job) return null;
  const percent = activity ? activity.progress : job ? job.progress : null;
  return h("div", { style: S.live },
    h("div", { style: S.liveTitle },
      h("span", null, activity ? `AI 进行中：${activity.title}${activity.action ? ` · ${activity.action}` : ""}` : `生成中：${job.title} · ${job.status}`),
      h("div", { style: { display: "flex", gap: 5 } },
        h("button", { type: "button", onClick: onOpen, style: { border: "1px solid rgba(255,255,255,.25)", background: "transparent", color: "#f2f2f4", borderRadius: 6, fontSize: 11, padding: "2px 7px", cursor: "pointer" } }, "查看过程"),
      ),
    ),
    h("pre", { ref: preRef, style: S.livePre }, activity ? (trunc(detail, 3500) || "等待模型输出…") : (trunc(job.error || job.progressText || "任务运行中…", 800))),
    percent !== null && percent !== undefined ? h("div", { style: S.bar }, h("div", { style: S.barFill(percent) })) : null,
  );
}

function DiffList({ diff }) {
  if (!diff || !diff.length) return null;
  return h("div", { style: { marginTop: 8 } },
    h("div", { style: S.fieldLabel }, "本次修改（before → after）"),
    diff.map((d, i) => h("div", { key: `${d.path || d.label || "diff"}-${i}`, style: S.diffBox },
      h("div", { style: { fontWeight: 700, fontSize: 11.5, marginBottom: 2 } }, d.label || d.path || "修改"),
      h("div", { style: S.diffLine }, `- 旧：${valueText(d.before)}`),
      h("div", { style: S.diffLine }, `+ 新：${valueText(d.after)}`),
    )),
  );
}

module.exports = { Btn, Field, Select, Check, AssetImg, handleDrag, LiveBox, DiffList };