/**
 * 从本机 WorkRally `asset-style-selector` 87 种风格库生成内置风格分类库。
 * 生成结果写入 lib/style-library.json；插件运行时只读该 JSON，不依赖 WorkRally。
 * 用法：node scripts/build-style-library.mjs [源库路径]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const source = process.argv[2]
  ? path.resolve(process.argv[2])
  : "D:/dsh/.dsh/profiles/desktop/node_modules/dsh-workrally/lib/skills/asset-style-selector/references/library";
const outFile = path.join(root, "lib", "style-library.json");

// 用户要求：对外只保留两大类：写实、动漫；写实只留 1 个（写实东方仙侠），
// 其余动漫按国内审美细分，移除明确的美式/欧美动画与漫画风格。
const KEEP_REALISTIC_IDS = new Set(["style-eastern-xianxia"]);
const DROP_MAJORS = new Set(["艺术家风格"]);
const DROP_IDS = new Set([
  "style-pixar",
  "style-disney-princess-3d",
  "style-arcane",
  "style-american-superhero-comic",
  "style-love-death-robots-comic",
  "style-moebius",
  "style-tim-burton-gothic",
  "style-american-2d-animation",
]);

const catalog = await fs.readFile(path.join(source, "catalog.md"), "utf8");
const entries = [];
let major = "";
let mid = "";
for (const raw of catalog.split(/\r?\n/)) {
  const line = raw.trim();
  if (line.startsWith("### ")) { major = line.replace(/^###\s+/, "").replace(/^【[^】]+】/, "").trim(); continue; }
  if (line.startsWith("#### ")) { mid = line.replace(/^####\s+/, "").trim(); continue; }
  const m = line.match(/^-\s+\*\*(.+?)\*\*\s*｜\s*原名：\[[^\]]*\]\(styles\/([^)]+)\.md\)(?:\s*·\s*(.+))?$/);
  if (!m) continue;
  entries.push({ name: m[1].trim(), file: m[2].trim(), keywords: (m[3] || "").trim(), major, mid });
}
const keptEntries = entries.filter((item) => {
  if (DROP_MAJORS.has(item.major) || DROP_IDS.has(item.file)) return false;
  if (item.major === "仿真人") return KEEP_REALISTIC_IDS.has(item.file);
  return true;
});
const excludedCount = entries.length - keptEntries.length;

async function block(md, heading) {
  const head = new RegExp(`(?:^|\\n)##\\s+${heading}[^\\n]*\\n`);
  const m = md.match(head);
  if (!m) return "";
  const rest = md.slice(m.index + m[0].length);
  const f = rest.match(/```[^\n]*\n([\s\S]*?)\n```/);
  return f ? f[1].trim() : "";
}

const styles = [];
for (const item of keptEntries) {
  const md = await fs.readFile(path.join(source, "styles", `${item.file}.md`), "utf8");
  const pos = md.match(/-\s*\*\*题材定位\*\*：([^\n]+)/)?.[1]?.trim() || "";
  const promptZh = await block(md, "中文提示词");
  let promptEn = await block(md, "结构化提示词");
  if (!promptEn) {
    // 少数条目（如多神话体系风格）没有单一结构化段落，用构成模块表拼出通用英文风格底。
    const rows = [...md.matchAll(/^\|\s*([^|]+?)\s*\|\s*([^|\n]+?)\s*\|$/gm)]
      .filter((m) => /Style|Medium|Lighting|Color|Composition|Artist|Scene|风格|媒材|打光|色彩|构图|参照|场景/.test(m[1]))
      .map((m) => m[2].trim());
    if (rows.length) promptEn = rows.join(", ");
  }
  const suffix = await block(md, "统一质感尾缀");
  if (!promptZh || !promptEn) throw new Error(`风格缺少提示词：${item.file}`);
  styles.push({
    id: item.file,
    name: item.name,
    major: item.major === "仿真人" ? "写实" : "动漫",
    mid: item.mid,
    keywords: item.keywords,
    description: pos.replace(/\*\*/g, "").replace(/\s+/g, " "),
    prompt: promptZh,
    promptEn,
    suffix,
  });
}

if (styles.length !== keptEntries.length || styles.length === 0) throw new Error(`目录条目 ${keptEntries.length} 与解析结果 ${styles.length} 不一致`);
if (new Set(styles.map((s) => s.id)).size !== styles.length) throw new Error("风格 id 重复");
if (new Set(styles.map((s) => s.name)).size !== styles.length) throw new Error("风格标准名重复");
await fs.writeFile(outFile, JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), styleCount: styles.length, styles }, null, 2), "utf8");
console.log(`output: ${outFile}`);
console.log(`styles: ${styles.length}; excluded: ${excludedCount}; categories: ${[...new Set(styles.map((s) => s.major))].join(" / ")}`);
