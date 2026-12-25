/* ================= 画面规格编辑器 / 台词编辑器 / 气泡编辑器 ================= */
const React = require("react");
const h = React.createElement;
const { C, S } = require("./styles");
const { Btn, Field, Select, Check } = require("./components");
const { uid, newBubble } = require("./utils");

/* ================= 画面规格（spec）编辑器 ================= */
const SPEC_FIELDS = [
  ["subject", "主体", "画面里是谁/什么（具体到人、物）"],
  ["action", "动作", "正在发生什么动作"],
  ["expression", "表情", "脸部与眼神的状态"],
  ["camera", "机位", "景别 + 角度（中景/俯拍/过肩…）"],
  ["light", "光线", "光源方向与质感"],
  ["palette", "色彩", "主色 + 辅助色，别写抽象词"],
  ["props", "道具陈设", "画面里必须出现的东西"],
  ["mood", "情绪", "这一格要让观众感到什么"],
];

function SpecEditor({ spec, locked, onSpec, onLock }) {
  const s = spec || {};
  const empty = SPEC_FIELDS.every(([k]) => !String(s[k] || "").trim());
  return h("div", { style: { marginTop: 6 } },
    h("div", { style: S.rowBetween },
      h("span", { style: S.fieldLabel }, "画面规格（8 项短卡，生成前由插件编译成双语提示词）"),
      h(Btn, {
        small: true,
        onClick: () => onLock(!locked),
        title: "锁住后 AI 全流程不会覆盖你手写的提示词",
      }, locked ? "已锁定提示词" : "锁定提示词"),
    ),
    empty ? h("div", { style: { ...S.hint, marginTop: 2 } }, "这格还没有画面规格；AI 写提示词或「AI 全流程」会按短卡填进来。") : null,
    h("div", { style: { ...S.grid2, marginTop: 4 } },
      SPEC_FIELDS.map(([k, label, ph]) => h(Field, {
        key: k, label, value: s[k] || "", placeholder: ph,
        onChange: (v) => onSpec({ ...s, [k]: v }),
      })),
    ),
    h("div", { style: { ...S.hint, marginTop: 2 } }, "改完到「提示词」页点「组装提示词」即可看到编译后的中文/英文版本。"),
  );
}

/* ================= 台词编辑器 ================= */
function DialogueEditor({ dialogue, characters, onChange }) {
  const list = dialogue || [];
  const update = (i, patch) => onChange(list.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const add = () => onChange([...list, { id: uid("dlg"), speaker: characters?.[0]?.id || "", text: "", tone: "", volume: "", pace: "", subtext: "", action: "" }]);
  return h("div", { style: { marginTop: 6 } },
    h("div", { style: S.rowBetween }, h("span", { style: S.fieldLabel }, "台词与语气（专门描写框）"), h(Btn, { small: true, onClick: add }, "＋ 台词")),
    list.length === 0 ? h("div", { style: S.hint }, "还没有台词。") : null,
    list.map((d, i) => h("div", { key: d.id || i, style: S.itemCard },
      h("div", { style: { ...S.row, alignItems: "flex-end" } },
        h(Select, { label: "说话人", value: d.speaker || "", options: [{ value: "", label: "旁白 / 画外音" }, ...(characters || []).map((c) => ({ value: c.id, label: c.name }))], onChange: (v) => update(i, { speaker: v }), style: { minWidth: 110 } }),
        h("div", { style: { flex: 1 } }),
        h(Btn, { kind: "danger", small: true, onClick: () => onChange(list.filter((_, j) => j !== i)) }, "删除"),
      ),
      h(Field, { label: "台词原文", value: d.text || "", multiline: true, rows: 2, onChange: (v) => update(i, { text: v }), placeholder: "这一句具体说了什么" }),
      h("div", { style: S.grid3 },
        h(Field, { label: "语气", value: d.tone || "", onChange: (v) => update(i, { tone: v }), placeholder: "克制/冷笑/哽咽" }),
        h(Field, { label: "音量", value: d.volume || "", onChange: (v) => update(i, { volume: v }), placeholder: "轻声/中/高声" }),
        h(Field, { label: "语速", value: d.pace || "", onChange: (v) => update(i, { pace: v }), placeholder: "慢/正常/急促" }),
      ),
      h(Field, { label: "潜台词 / 情绪动机", value: d.subtext || "", onChange: (v) => update(i, { subtext: v }), placeholder: "嘴上这样说，心里真正想表达什么" }),
      h(Field, { label: "表演动作 / 表情", value: d.action || "", onChange: (v) => update(i, { action: v }), placeholder: "眼神、手势、停顿、气息" }),
    )),
  );
}

/* ================= 气泡编辑器 ================= */
function BubbleEditor({ bubbles, characters, onChange }) {
  const list = bubbles || [];
  const update = (i, patch) => onChange(list.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const add = () => onChange([...list, newBubble()]);
  const types = [{ value: "speech", label: "对白" }, { value: "thought", label: "心理" }, { value: "narration", label: "旁白" }, { value: "sfx", label: "音效" }];
  return h("div", { style: { marginTop: 6 } },
    h("div", { style: S.rowBetween }, h("span", { style: S.fieldLabel }, "气泡 / 台词语气（专门描写框）"), h(Btn, { small: true, onClick: add }, "＋ 气泡")),
    list.length === 0 ? h("div", { style: S.hint }, "还没有气泡；画格图片本身不生成文字，气泡由合成时叠加。") : null,
    list.map((b, i) => h("div", { key: b.id || i, style: S.itemCard },
      h("div", { style: { ...S.row, alignItems: "flex-end" } },
        h(Select, { label: "类型", value: b.type || "speech", options: types, onChange: (v) => update(i, { type: v }), style: { minWidth: 80 } }),
        h(Select, { label: "说话人", value: b.speaker || "", options: [{ value: "", label: "无 / 旁白" }, ...(characters || []).map((c) => ({ value: c.id, label: c.name }))], onChange: (v) => update(i, { speaker: v }), style: { minWidth: 100 } }),
        h(Select, {
          label: "落位", value: b.place || "auto",
          options: [{ value: "auto", label: "自动" }, { value: "left", label: "左上" }, { value: "right", label: "右上" }, { value: "bottom", label: "底部" }],
          onChange: (v) => update(i, { place: v }), style: { minWidth: 82 },
        }),
        h("div", { style: { flex: 1 } }),
        h(Btn, { kind: "danger", small: true, onClick: () => onChange(list.filter((_, j) => j !== i)) }, "删除"),
      ),
      h(Field, { label: "文字", value: b.text || "", multiline: true, rows: 2, onChange: (v) => update(i, { text: v }), placeholder: "气泡里的台词 / 旁白 / 音效" }),
      h("div", { style: S.grid3 },
        h(Field, { label: "语气", value: b.tone || "", onChange: (v) => update(i, { tone: v }), placeholder: "语气（可空）" }),
        h(Field, { label: "音量", value: b.volume || "", onChange: (v) => update(i, { volume: v }), placeholder: "音量（可空）" }),
        h(Field, { label: "语速", value: b.pace || "", onChange: (v) => update(i, { pace: v }), placeholder: "语速（可空）" }),
      ),
      h(Field, { label: "潜台词 / 情绪", value: b.subtext || "", onChange: (v) => update(i, { subtext: v }), placeholder: "情绪与潜台词" }),
    )),
  );
}

/* ================= 人物勾选 ================= */
function CharacterChecks({ characters, selected, onChange }) {
  return h("div", { style: S.checks },
    (characters || []).length === 0 ? h("span", { style: S.hint }, "还没有人物") : (characters || []).map((c) => h(Check, {
      key: c.id, checked: (selected || []).includes(c.id),
      onChange: (on) => { const next = new Set(selected || []); if (on) next.add(c.id); else next.delete(c.id); onChange([...next]); },
    }, c.name)));
}

module.exports = { SpecEditor, DialogueEditor, BubbleEditor, CharacterChecks };