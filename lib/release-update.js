// 面向终端用户的更新通道：查 GitHub Release → 下载安装包 → 暂存 → 下次启动应用。
//
// 和 lib/update.js 的区别：
//   update.js  走 git（checkout / pull），只有开发者本地仓库能用，且已被 SEALED 封掉；
//   本模块     走 GitHub Releases 的 installer.zip，面向装了一键包的用户。
//
// 为什么"暂存 + 下次启动应用"而不是立刻覆盖：
//   正在运行的 Node 进程已经把插件模块读进内存，但 Windows 上仍可能持有文件句柄；
//   而且覆盖到一半失败会留下半个插件。所以下载解压到 pending 目录，重启时在插件
//   apply 的早期（还没加载业务模块）做整目录替换，失败可以整体回退。
//
// 网络：Node 的 fetch 不读系统代理，国内用户多半挂着 Clash。这里自己实现
// 「读环境变量/注册表拿代理 → CONNECT 隧道 → TLS」，零依赖。

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { execFileSync } from "node:child_process";
import { extractZipArchive } from "./zip-extract.js";

const REPO = "galiliya/dsh-pojia";
const API_LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const ALLOWED_HOSTS = new Set([
  "api.github.com",
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "codeload.github.com",
]);
const MAX_BYTES = 80 * 1024 * 1024;
const DIR = "dsh-purge-safe";
const PENDING = "pending-update";

// ---------- 代理 ----------

/** 环境变量优先，其次 Windows 注册表里的系统代理。返回 "127.0.0.1:7897" 形式或空。 */
export function detectProxy(env = process.env) {
  const raw = String(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || "").trim();
  if (raw) {
    try {
      const u = new URL(raw.includes("://") ? raw : "http://" + raw);
      return u.host || "";
    } catch {
      /* 落到底下 */
    }
  }
  if (process.platform === "win32") {
    try {
      const out = execFileSync(
        "reg",
        ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings", "/v", "ProxyServer"],
        { encoding: "utf8", windowsHide: true, timeout: 4000, stdio: ["ignore", "pipe", "ignore"] },
      );
      const m = out.match(/ProxyServer\s+REG_SZ\s+(\S+)/);
      if (m) {
        const val = m[1].trim();
        if (val.includes("=")) return ""; // 分协议写法，太复杂就不猜
        return val;
      }
    } catch {
      /* 读不到就当没有 */
    }
  }
  return "";
}

function connectTunnel(proxyHostPort, targetHost, targetPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    const [host, portRaw] = String(proxyHostPort).split(":");
    const port = Number(portRaw) || 7890;
    const req = http.request({
      host,
      port,
      method: "CONNECT",
      path: `${targetHost}:${targetPort}`,
      timeout: timeoutMs,
      headers: { host: `${targetHost}:${targetPort}` },
    });
    req.on("connect", (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`proxy CONNECT ${res.statusCode}`));
        return;
      }
      resolve(socket);
    });
    req.on("timeout", () => {
      req.destroy(new Error("proxy timeout"));
    });
    req.on("error", reject);
    req.end();
  });
}

/** 走（可选）代理发一个 HTTPS GET，返回 Buffer。支持 3xx 跳转（限白名单主机）。 */
async function httpsGetBuffer(url, { proxy = "", timeoutMs = 20000, maxBytes = MAX_BYTES, redirects = 4 } = {}) {
  const u = new URL(url);
  if (!ALLOWED_HOSTS.has(u.hostname)) throw new Error(`拒绝访问非白名单主机: ${u.hostname}`);

  const doOnce = (targetUrl) =>
    new Promise((resolve, reject) => {
      const tu = new URL(targetUrl);
      const onResponse = (res) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume();
          resolve({ redirect: new URL(res.headers.location, targetUrl).href });
          return;
        }
        if (code !== 200) {
          res.resume();
          reject(new Error(`HTTP ${code}`));
          return;
        }
        const chunks = [];
        let size = 0;
        res.on("data", (c) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy(new Error("响应过大"));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => resolve({ buffer: Buffer.concat(chunks) }));
        res.on("error", reject);
      };

      if (!proxy) {
        https
          .get(targetUrl, { timeout: timeoutMs, headers: { "user-agent": "dsh-pojia-updater", accept: "*/*" } }, onResponse)
          .on("error", reject)
          .on("timeout", function () { this.destroy(new Error("timeout")); });
        return;
      }
      connectTunnel(proxy, tu.hostname, tu.port || 443, timeoutMs)
        .then((socket) => {
          const req = https.request({
            host: tu.hostname,
            port: tu.port || 443,
            path: tu.pathname + tu.search,
            method: "GET",
            timeout: timeoutMs,
            headers: { host: tu.hostname, "user-agent": "dsh-pojia-updater", accept: "*/*" },
            createConnection: () => tls.connect({ socket, servername: tu.hostname }),
          }, onResponse);
          req.on("error", reject);
          req.on("timeout", () => req.destroy(new Error("timeout")));
          req.end();
        })
        .catch(reject);
    });

  let current = url;
  for (let i = 0; i <= redirects; i += 1) {
    const out = await doOnce(current);
    if (out.buffer) return out.buffer;
    current = out.redirect;
  }
  throw new Error("跳转次数过多");
}

// ---------- 版本 ----------

export function compareVersions(a, b) {
  const pa = String(a || "").replace(/^v/, "").split(/[.\-+]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  const pb = String(b || "").replace(/^v/, "").split(/[.\-+]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return x > y ? 1 : -1;
    return String(x) > String(y) ? 1 : -1;
  }
  return 0;
}

// ---------- 检查 / 暂存 / 应用 ----------

function pendingDir(dshHome) {
  return path.join(String(dshHome || ""), DIR, PENDING);
}

export function pendingMetaPath(dshHome) {
  return path.join(pendingDir(dshHome), "pending.json");
}

export function readPending(dshHome) {
  try {
    const raw = fs.readFileSync(pendingMetaPath(dshHome), "utf8");
    const j = JSON.parse(raw);
    return j && typeof j === "object" ? j : null;
  } catch {
    return null;
  }
}

/** 查 GitHub 最新 release。返回 {ok, localVersion, remoteVersion, hasUpdate, asset, notes, error}。 */
export async function checkRelease({ dshHome = "", localVersion = "", proxy, timeoutMs = 20000 } = {}) {  const local = String(localVersion || readLocalVersion());
  const useProxy = proxy === undefined ? detectProxy() : proxy;
  try {
    const buf = await httpsGetBuffer(API_LATEST, { proxy: useProxy, timeoutMs });
    const json = JSON.parse(buf.toString("utf8"));
    const remote = String(json.tag_name || "").replace(/^v/, "");
    const assets = Array.isArray(json.assets) ? json.assets : [];
    const asset = assets.find((a) => /-installer\.zip$/i.test(String(a.name || "")))
      || assets.find((a) => /\.zip$/i.test(String(a.name || "")))
      || null;
    return {
      ok: true,
      localVersion: local,
      remoteVersion: remote,
      hasUpdate: compareVersions(remote, local) > 0,
      publishedAt: String(json.published_at || ""),
      notes: String(json.body || "").slice(0, 4000),
      asset: asset ? { name: asset.name, size: asset.size, url: asset.browser_download_url } : null,
      proxy: useProxy,
      pending: readPending(dshHome),
    };
  } catch (e) {
    return {
      ok: false,
      localVersion: local,
      remoteVersion: "",
      hasUpdate: false,
      proxy: useProxy,
      error: String(e && e.message ? e.message : e),
      pending: readPending(dshHome),
    };
  }
}

function readLocalVersion() {
  try {
    const here = new URL("../package.json", import.meta.url);
    return String(JSON.parse(fs.readFileSync(here, "utf8")).version || "");
  } catch {
    return "";
  }
}

// ---------- 自动检查（推送通知用） ----------

const CACHE_FILE = "update-cache.json";
const AUTO_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 小时内不重复查，别把 API 当心跳

export function cachePath(dshHome) {
  return path.join(String(dshHome || ""), DIR, CACHE_FILE);
}

/** 读上次检查结果（面板挂载时用这个，不联网）。 */
export function readCache(dshHome) {
  try {
    const raw = fs.readFileSync(cachePath(dshHome), "utf8");
    const j = JSON.parse(raw);
    return j && typeof j === "object" ? j : null;
  } catch {
    return null;
  }
}

function writeCache(dshHome, data) {
  try {
    const fp = cachePath(dshHome);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(data, null, 2) + "\n", "utf8");
  } catch {
    /* 缓存写失败不影响功能 */
  }
}

export function shouldAutoCheck(dshHome, { intervalMs = AUTO_INTERVAL_MS, now = Date.now() } = {}) {
  const c = readCache(dshHome);
  if (!c || !c.checkedAt) return true;
  return now - Number(c.checkedAt) > intervalMs;
}

/**
 * 启动时的后台检查：节流 + 写缓存，失败静默（返回缓存里的旧结论）。
 * 不抛异常——它跑在启动路径上，绝不能挡宿主。
 */
export async function autoCheckOnce(dshHome, { force = false, intervalMs = AUTO_INTERVAL_MS, timeoutMs = 12000 } = {}) {
  const cached = readCache(dshHome);
  if (!force && !shouldAutoCheck(dshHome, { intervalMs })) return { ...(cached || {}), cached: true };
  try {
    const out = await checkRelease({ dshHome, timeoutMs });
    const payload = {
      ...out,
      checkedAt: Date.now(),
      // 缓存里只留面板要用的字段，别把 notes 全文塞进去
      notes: String(out.notes || "").slice(0, 800),
    };
    if (out.ok) writeCache(dshHome, payload);
    return payload;
  } catch {
    return { ...(cached || {}), cached: true, error: "auto-check failed" };
  }
}

/** 面板/status 用的摘要：有没有更新、目标版本、上次检查时间。 */
export function updateBadge(dshHome, { localVersion = "" } = {}) {
  const c = readCache(dshHome);
  const local = String(localVersion || readLocalVersion());
  if (!c) return { known: false, hasUpdate: false, localVersion: local };
  const remote = String(c.remoteVersion || "");
  const hasUpdate = Boolean(remote) && compareVersions(remote, local) > 0;
  return {
    known: true,
    hasUpdate,
    localVersion: local,
    remoteVersion: remote,
    asset: c.asset || null,
    checkedAt: Number(c.checkedAt) || 0,
    pending: readPending(dshHome),
  };
}

/**
 * 下载并解压到 pending 目录，写 pending.json。
 * 不覆盖正在运行的插件——那是 applyPendingUpdate 的事（下次启动）。
 */
export async function stageUpdate({ dshHome, assetUrl, version, proxy, timeoutMs = 120000, onProgress } = {}) {
  if (!dshHome) throw new Error("缺少 dshHome");
  if (!assetUrl) throw new Error("缺少安装包地址");
  const ver = String(version || "").trim();
  if (!ver) throw new Error("缺少版本号");
  const useProxy = proxy === undefined ? detectProxy() : proxy;
  const dir = pendingDir(dshHome);
  fs.mkdirSync(dir, { recursive: true });
  const zipPath = path.join(dir, `dsh-pojia-${ver}.zip`);

  if (onProgress) onProgress({ phase: "download", version: ver });
  const buf = await httpsGetBuffer(assetUrl, { proxy: useProxy, timeoutMs, maxBytes: MAX_BYTES });
  fs.writeFileSync(zipPath, buf);

  if (onProgress) onProgress({ phase: "extract", version: ver });
  const unpack = path.join(dir, ver);
  fs.rmSync(unpack, { recursive: true, force: true });
  extractZipArchive(zipPath, unpack);

  // 一键包解压后是 dsh-pojia-<ver>-installer/ 一层目录，取里面的插件正文。
  let root = unpack;
  const inner = fs.readdirSync(unpack).filter((n) => {
    try { return fs.statSync(path.join(unpack, n)).isDirectory(); } catch { return false; }
  });
  if (inner.length === 1 && !fs.existsSync(path.join(unpack, "package.json"))) {
    root = path.join(unpack, inner[0]);
  }
  if (!fs.existsSync(path.join(root, "package.json"))) {
    throw new Error("解压结果里没有 package.json，安装包结构不对");
  }

  const meta = { version: ver, at: Date.now(), zip: zipPath, dir: root, proxy: useProxy };
  fs.writeFileSync(pendingMetaPath(dshHome), JSON.stringify(meta, null, 2) + "\n", "utf8");
  return { ok: true, ...meta };
}

const COPY_NAMES = ["lib", "bin", "docs", "armor", "presets", "skills", "scripts", "client.js", "cordis.patch.yml", "package.json", "README.md", "README.en.md", "README.zh-CN.md", "README.ja.md", "LICENSE", "NOTICE", "release-notes.md", "install.ps1", "install.sh", "uninstall.ps1", "uninstall.sh"];

/**
 * 把 pending 目录里的插件正文覆盖到当前插件根。只在插件启动早期调用。
 * 返回 {ok, from, to, copied, error}。
 */
export function applyPendingUpdate({ dshHome, pluginRoot } = {}) {
  const meta = readPending(dshHome);
  if (!meta) return { ok: false, reason: "no-pending" };
  if (!pluginRoot || !fs.existsSync(pluginRoot)) return { ok: false, reason: "no-plugin-root" };
  if (!meta.dir || !fs.existsSync(meta.dir)) return { ok: false, reason: "pending-dir-missing" };
  const local = readLocalVersion();
  if (compareVersions(meta.version, local) <= 0) {
    fs.rmSync(pendingDir(dshHome), { recursive: true, force: true });
    return { ok: false, reason: "not-newer", local, pending: meta.version };
  }
  const copied = [];
  const failed = [];
  for (const name of COPY_NAMES) {
    const src = path.join(meta.dir, name);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(pluginRoot, name);
    try {
      fs.cpSync(src, dst, { recursive: true, force: true });
      copied.push(name);
    } catch (e) {
      failed.push({ name, error: String(e && e.message ? e.message : e) });
    }
  }
  if (failed.length) return { ok: false, reason: "partial", copied, failed, from: meta.version, to: pluginRoot };
  fs.rmSync(pendingDir(dshHome), { recursive: true, force: true });
  return { ok: true, from: meta.version, to: pluginRoot, copied };
}
