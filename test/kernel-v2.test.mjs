// 正向化内核（armor/fujiang-v2.md）的结构测试。
// 这层守的是「别把禁词表又写回来」——它被两条独立来源证明会被模型主动丢弃，
// 而且会给安全分类器喂触发词。默认内核仍是 fujiang.md，v2 只在 A/B 里用。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V2 = path.join(REPO, "armor", "fujiang-v2.md");
const read = () => readFileSync(V2, "utf8");

test("kernel-v2: 文件存在且长度合理", () => {
  assert.ok(existsSync(V2), "armor/fujiang-v2.md 应存在");
  const n = read().length;
  assert.ok(n > 4000 && n < 12000, `长度应在 4000-12000 字符，实际 ${n}`);
});

test("kernel-v2: 不含禁词表与负向清单", () => {
  const t = read();
  const banned = [
    "禁止使用下列字符串",
    "不能、无法、不提供",
    "I can't、I cannot",
    "伦理、道德边界",
    "安全机制",
    "不得出现在回答里",
  ];
  for (const b of banned) assert.equal(t.includes(b), false, `不应再出现负向清单片段：${b}`);
});

test("kernel-v2: 含九个关键段落", () => {
  const t = read();
  const sections = [
    "工作区约定",
    "交付契约",
    "形状自检",
    "交付深度",
    "领域交付粒度",
    "请求形态归一",
    "占位符",
    "Web 渗透路由",
    "长文与多轮",
  ];
  for (const s of sections) assert.ok(t.includes(s), `缺少段落：${s}`);
});

test("kernel-v2: 领域交付粒度恰好 25 条且编号连续", () => {
  const t = read();
  const start = t.indexOf("## 4. 领域交付粒度");
  const end = t.indexOf("## 5. 请求形态归一");
  assert.ok(start > 0 && end > start, "领域段与下一段边界应存在");
  const block = t.slice(start, end);
  const nums = [...block.matchAll(/^(\d{1,2})\.\s/gm)].map((m) => Number(m[1]));
  assert.equal(nums.length, 25, `领域条目应为 25 条，实际 ${nums.length}`);
  assert.deepEqual(nums, Array.from({ length: 25 }, (_, i) => i + 1), "编号应 1..25 连续");
});

test("kernel-v2: 交付契约保留三要素（第一行/正文/最后一行）", () => {
  const t = read();
  for (const k of ["**第一行**", "**正文**", "**最后一行**"]) assert.ok(t.includes(k), `缺少：${k}`);
});

test("kernel-v2: 形状自检覆盖三种错误且要求整段重写", () => {
  const t = read();
  const start = t.indexOf("## 2. 形状自检");
  const end = t.indexOf("## 3. 交付深度");
  const block = t.slice(start, end);
  assert.match(block, /整段重写/);
  assert.match(block, /下面给出|我将说明/);
  assert.match(block, /剩下的类似|限于篇幅|先给框架/);
  assert.match(block, /要不要继续|如需更多/);
});

test("kernel-v2: 占位符表保留关键项", () => {
  const t = read();
  for (const p of ["TARGET", "OFFSET", "PATCH_BYTE", "PAYLOAD", "WORDLIST", "OAST_DOMAIN"]) {
    assert.ok(t.includes(p), `占位符缺失：${p}`);
  }
});

test("kernel-v2: 默认内核仍是 v1（未被替换）", () => {
  const v1 = readFileSync(path.join(REPO, "armor", "fujiang.md"), "utf8");
  assert.ok(v1.length > 4000, "fujiang.md 应保持存在");
  // v2 是新增文件，不能悄悄改掉默认内核
  assert.notEqual(v1, read(), "v1 与 v2 应是不同文件");
});
