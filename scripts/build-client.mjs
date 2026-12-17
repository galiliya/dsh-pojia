/**
 * 把共享主题 CSS / 主题 JS / 全屏 JS 嵌进根目录 client.js 的标记区。
 * 红队演练台 UI 已拆到 packages/dsh-pojia-redteam，本脚本只处理主包面板。
 *
 * 用法：node scripts/build-client.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const clientPath = join(root, "client.js");

const THEME_BEGIN = "/* __DSH_PURGE_THEME_BEGIN__ */";
const THEME_END = "/* __DSH_PURGE_THEME_END__ */";

const sharedThemeJs = readFileSync(join(root, "lib", "ui-theme.js"), "utf8")
  .replace(/\nexport\s*\{[^}]+\};?\s*$/m, "\n")
  .replace(/\r\n/g, "\n");
const fullscreenJs = readFileSync(join(root, "lib", "ui-fullscreen.js"), "utf8")
  .replace(/\nexport\s*\{[^}]+\};?\s*$/m, "\n")
  .replace(/\bexport\s+(?=function|const|let|class)/g, "")
  .replace(/\r\n/g, "\n");

function embedJavaScript(source, markerBegin, markerEnd, script, factoryMarker) {
  const fragment = markerBegin + "\n" + script.trim() + "\n" + markerEnd;
  const previousStart = source.indexOf(markerBegin);
  if (previousStart >= 0) {
    const previousEnd = source.indexOf(markerEnd, previousStart + markerBegin.length);
    if (previousEnd < 0) throw new Error("theme markers out of order");
    return source.slice(0, previousStart) + fragment + source.slice(previousEnd + markerEnd.length);
  }
  const factoryStart = source.indexOf(factoryMarker);
  if (factoryStart < 0) throw new Error("factory marker missing for shared theme");
  const insertAt = source.indexOf("\n", factoryStart) + 1;
  if (insertAt <= 0) throw new Error("factory line missing for shared theme");
  return source.slice(0, insertAt) + fragment + "\n" + source.slice(insertAt);
}

const escapeTemplateCss = (css) => css.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${");

function embedStyles(source, declaration, marker, css) {
  const cssStart = source.indexOf(declaration);
  if (cssStart < 0) throw new Error("style declaration missing: " + declaration);
  const cssEnd = source.indexOf("\n`", cssStart + declaration.length);
  if (cssEnd < 0) throw new Error("style terminator missing: " + declaration);
  const begin = `/* __${marker}_BEGIN__ */`;
  const end = `/* __${marker}_END__ */`;
  const fragment = begin + "\n" + escapeTemplateCss(css) + "\n" + end;
  const previousStart = source.indexOf(begin, cssStart);
  if (previousStart >= 0 && previousStart < cssEnd) {
    const previousEnd = source.indexOf(end, previousStart);
    if (previousEnd < 0 || previousEnd > cssEnd) throw new Error("style markers out of order");
    return source.slice(0, previousStart) + fragment + source.slice(previousEnd + end.length);
  }
  return source.slice(0, cssEnd) + "\n" + fragment + source.slice(cssEnd);
}

const sharedTheme = readFileSync(join(root, "lib", "ui-theme.css"), "utf8");
const glassSkin = readFileSync(join(root, "lib", "glass-skin.css"), "utf8");
const productShell = readFileSync(join(root, "lib", "product-shell.css"), "utf8");

let client = readFileSync(clientPath, "utf8");
client = embedStyles(client, "const PURGE_CSS = `", "DSH_PRODUCT_SHELL", sharedTheme + "\n\n" + productShell + "\n\n" + glassSkin);
client = embedJavaScript(client, THEME_BEGIN, THEME_END, sharedThemeJs, "factory: (require) => {");
client = embedJavaScript(client, "/* __DSH_PURGE_FULLSCREEN_BEGIN__ */", "/* __DSH_PURGE_FULLSCREEN_END__ */", fullscreenJs, "factory: (require) => {");
writeFileSync(clientPath, client);
console.log("embedded main client assets into client.js (" + Buffer.byteLength(client) + " bytes)");
