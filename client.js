window.__ModuleLoader__.load({ id: "dsh-pojia", factory: (require) => {
/* __DSH_PURGE_FULLSCREEN_BEGIN__ */
function resolveRuntimeDocument(options) {
  if (options && Object.prototype.hasOwnProperty.call(options, 'document')) {
    return options.document || null
  }
  return typeof document !== 'undefined' ? document : null
}

function resolveRuntimeWindow(options) {
  if (options && Object.prototype.hasOwnProperty.call(options, 'window')) {
    return options.window || null
  }
  return typeof window !== 'undefined' ? window : null
}

function containsNode(parent, node) {
  if (!parent || !node || parent === node) return false
  return typeof parent.contains === 'function' && parent.contains(node)
}

// Shadow DOM hosts may retarget document.fullscreenElement to the host.
// Read the target's own root first and keep unrelated fullscreen elements intact.
function nativeFullscreenElement(runtimeDocument, target) {
  let root = null
  try { root = target?.getRootNode?.() } catch { /* restricted host */ }
  const current = root?.fullscreenElement || root?.webkitFullscreenElement
    || runtimeDocument?.fullscreenElement || runtimeDocument?.webkitFullscreenElement || null
  if (current) return current
  try { if (target?.matches?.(':fullscreen')) return target } catch { /* older browser */ }
  try { if (target?.matches?.(':-webkit-full-screen')) return target } catch { /* unsupported selector */ }
  return null
}

function nativeExitMethod(runtimeDocument) {
  const method = runtimeDocument?.exitFullscreen || runtimeDocument?.webkitExitFullscreen || runtimeDocument?.webkitCancelFullScreen
  return typeof method === 'function' ? method.bind(runtimeDocument) : null
}

function safelyExitNative(runtimeDocument, target, requestRecord = null) {
  if (requestRecord?.exitRequested) return
  const current = nativeFullscreenElement(runtimeDocument, target)
  const ownsFullscreen = Boolean(
    target && (current === target || containsNode(target, current)),
  )
  if (!ownsFullscreen || !nativeExitMethod(runtimeDocument)) return

  if (requestRecord) requestRecord.exitRequested = true
  try {
    Promise.resolve(nativeExitMethod(runtimeDocument)()).catch(() => {})
  } catch {
    // Native exit is best-effort while a canceled request settles.
  }
}

/**
 * Keep a workbench in a CSS-expanded state while opportunistically using the
 * browser fullscreen API. The runtime objects are injectable so the hook can
 * be exercised without a browser.
 */
function useWorkbenchFullscreen(React, elementRef, options = {}) {
  const [expanded, setExpanded] = React.useState(false)
  const activeRef = React.useRef(false)
  const nativeTargetRef = React.useRef(null)
  const mountedRef = React.useRef(false)
  const operationRef = React.useRef(0)
  const pendingRequestRef = React.useRef(null)
  const ownedExitRef = React.useRef(null)
  const targetRef = React.useRef(null)
  const documentRef = React.useRef(null)
  const windowRef = React.useRef(null)

  if (elementRef?.current) targetRef.current = elementRef.current
  documentRef.current = resolveRuntimeDocument(options)
  windowRef.current = resolveRuntimeWindow(options)

  const readTarget = () => {
    const target = elementRef?.current || null
    if (target) targetRef.current = target
    return target
  }

  const setActive = React.useCallback((next) => {
    const value = Boolean(next)
    activeRef.current = value
    if (mountedRef.current) setExpanded(value)
  }, [setExpanded])

  const enter = React.useCallback(async () => {
    const operation = ++operationRef.current
    ownedExitRef.current = null
    const target = readTarget()
    const runtimeDocument = documentRef.current

    // Mark the CSS fallback synchronously so a user gesture is not lost while
    // requestFullscreen waits for the browser's permission/gesture handling.
    setActive(true)

    if (!target || typeof target.requestFullscreen !== 'function') return true

    const requestRecord = {
      operation,
      target,
      cancelled: false,
      exitRequested: false,
    }
    pendingRequestRef.current = requestRecord

    let request
    try {
      request = target.requestFullscreen()
    } catch {
      if (pendingRequestRef.current === requestRecord) pendingRequestRef.current = null
      return true
    }

    try {
      await request
    } catch {
      // A rejected native request leaves the CSS viewport-max fallback active.
      if (pendingRequestRef.current === requestRecord) pendingRequestRef.current = null
      return true
    }

    const stillPending = pendingRequestRef.current === requestRecord
    if (stillPending) pendingRequestRef.current = null
    if (!mountedRef.current || operationRef.current !== operation) {
      if (stillPending && requestRecord.cancelled) {
        safelyExitNative(runtimeDocument, target, requestRecord)
      }
      return false
    }
    if (nativeFullscreenElement(runtimeDocument, target) === target) {
      nativeTargetRef.current = target
    }
    return true
  }, [elementRef, setActive])

  const exit = React.useCallback(async () => {
    const operation = ++operationRef.current
    const pendingRequest = pendingRequestRef.current
    if (pendingRequest) pendingRequest.cancelled = true
    const target = readTarget()
    const runtimeDocument = documentRef.current
    const current = nativeFullscreenElement(runtimeDocument, target)
    const ownsFullscreen = Boolean(
      target && (current === target || containsNode(target, current)),
    )

    const exitRecord = ownsFullscreen ? { operation, target } : null
    ownedExitRef.current = exitRecord

    setActive(false)
    nativeTargetRef.current = null

    if (!ownsFullscreen || !nativeExitMethod(runtimeDocument)) {
      if (ownedExitRef.current === exitRecord) ownedExitRef.current = null
      return false
    }

    let exited = false
    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (operationRef.current !== operation || ownedExitRef.current !== exitRecord) break

      const fullscreenElement = nativeFullscreenElement(runtimeDocument, target)
      const stillOwned = fullscreenElement === target || containsNode(target, fullscreenElement)
      if (!stillOwned || !nativeExitMethod(runtimeDocument)) break

      if (pendingRequest) pendingRequest.exitRequested = true
      let request
      try {
        request = nativeExitMethod(runtimeDocument)()
      } catch {
        break
      }
      try { await request } catch { break }
      exited = true

      // A browser may pop a nested child to its parent workbench in one call.
      // Re-check and drain again, but stop when the API is stuck at one level.
      if (nativeFullscreenElement(runtimeDocument, target) === fullscreenElement) break
    }

    if (ownedExitRef.current === exitRecord) {
      ownedExitRef.current = null
      if (operationRef.current === operation) setActive(false)
    }
    return exited
  }, [elementRef, setActive])

  const toggle = React.useCallback(() => (
    activeRef.current ? exit() : enter()
  ), [enter, exit])

  const isExpanded = React.useCallback(() => activeRef.current, [])

  React.useEffect(() => {
    const runtimeDocument = documentRef.current
    const runtimeWindow = windowRef.current
    const eventTarget = runtimeDocument && typeof runtimeDocument.addEventListener === 'function'
      ? runtimeDocument
      : runtimeWindow && typeof runtimeWindow.addEventListener === 'function'
        ? runtimeWindow
        : null

    const onFullscreenChange = () => {
      const target = readTarget()
      const current = nativeFullscreenElement(runtimeDocument, target)
      if (!target) return

      if (current === target) {
        const ownedExit = ownedExitRef.current
        if (ownedExit?.target === target && ownedExit.operation === operationRef.current) {
          nativeTargetRef.current = null
          setActive(false)
          return
        }
        const pendingRequest = pendingRequestRef.current
        if (pendingRequest?.target === target && pendingRequest.cancelled) {
          nativeTargetRef.current = null
          setActive(false)
          safelyExitNative(runtimeDocument, target, pendingRequest)
          return
        }
        nativeTargetRef.current = target
        setActive(true)
        return
      }

      // A nested SessionMap or shot overlay owns its own fullscreen session.
      // It must not activate the outer workbench, and it must not deactivate an
      // already-active fallback/native workbench while the child is open.
      if (containsNode(target, current)) return

      if (nativeTargetRef.current === target) {
        nativeTargetRef.current = null
        setActive(false)
      }
    }

    const onKeyDown = (event) => {
      if (event?.key !== 'Escape' || !activeRef.current) return

      const target = readTarget()
      const current = nativeFullscreenElement(runtimeDocument, target)
      if (containsNode(target, current)) return

      const nestedOverlay = typeof target?.querySelector === 'function'
        && target.querySelector(
          '.rt-session-map-expanded,.rt-shot-zoom,.dshp-modal-bg,.dshp-restart-mask,.dshp-auth-mask,.rt-modal,[role="dialog"][aria-modal="true"]',
        )
      if (nestedOverlay) return

      event.preventDefault?.()
      event.stopPropagation?.()
      void exit()
    }

    mountedRef.current = true
    eventTarget?.addEventListener('fullscreenchange', onFullscreenChange)
    eventTarget?.addEventListener('keydown', onKeyDown)
    onFullscreenChange()

    return () => {
      mountedRef.current = false
      ++operationRef.current
      const pendingRequest = pendingRequestRef.current
      if (pendingRequest) pendingRequest.cancelled = true
      eventTarget?.removeEventListener('fullscreenchange', onFullscreenChange)
      eventTarget?.removeEventListener('keydown', onKeyDown)

      const target = elementRef?.current || targetRef.current
      const current = nativeFullscreenElement(runtimeDocument, target)
      const ownsFullscreen = Boolean(
        target
          && (
            nativeTargetRef.current === target
              || pendingRequest?.target === target
          )
          && (current === target || containsNode(target, current)),
      )
      nativeTargetRef.current = null
      activeRef.current = false

      if (ownsFullscreen) safelyExitNative(runtimeDocument, target, pendingRequest)
    }
  }, [elementRef, exit, setActive])

  return { expanded, enter, exit, toggle, isExpanded }
}
/* __DSH_PURGE_FULLSCREEN_END__ */
/* __DSH_PURGE_THEME_BEGIN__ */
/*
 * Shared product theme state.
 *
 * This file is intentionally dependency-free because it is embedded into both
 * client factories by scripts/build-client.mjs. Keep the browser guards here:
 * the settings shell can be rendered by host test doubles and in restricted
 * webviews where localStorage, MutationObserver, or matchMedia is unavailable.
 */
const PRODUCT_THEME_KEY = "dsh-purge-safe-ui-theme";
const PRODUCT_THEME_EVENT = "dsh-purge-safe-ui-theme-change";
const PRODUCT_THEME_MODES = Object.freeze(["dusk", "white", "system"]);
const PRODUCT_THEME_DEFAULT = "system";

function productThemeWindow(options) {
	if (options && Object.prototype.hasOwnProperty.call(options, "window")) return options.window;
	return typeof window !== "undefined" ? window : undefined;
}

function productThemeDocument(options, win) {
	if (options && Object.prototype.hasOwnProperty.call(options, "document")) return options.document;
	return typeof document !== "undefined" ? document : win && win.document;
}

function productThemeStorage(options, win) {
	if (options && Object.prototype.hasOwnProperty.call(options, "storage")) return options.storage;
	try { return win && win.localStorage; } catch { return undefined; }
}

function productThemeMode(value) {
	return PRODUCT_THEME_MODES.includes(value) ? value : "";
}

function productThemeMedia(options = {}) {
	const win = productThemeWindow(options);
	try {
		if (!win || typeof win.matchMedia !== "function") return "";
		const media = win.matchMedia("(prefers-color-scheme: dark)");
		if (!media || typeof media.matches !== "boolean") return "";
		return media.matches ? "dusk" : "white";
	} catch { /* restricted webviews may throw */ }
	return "";
}

function productThemeBooleanAttribute(target, name) {
	if (!target || !target.hasAttribute?.(name)) return false;
	const value = String(target.getAttribute?.(name) ?? "").trim().toLowerCase();
	return !["false", "0", "off", "no"].includes(value);
}

function productThemeHost(options = {}) {
	const win = productThemeWindow(options);
	const doc = productThemeDocument(options, win);
	const targets = [doc && doc.body, doc && doc.documentElement];
	try {
		for (const target of targets) {
			if (!target) continue;
			if (productThemeBooleanAttribute(target, "data-ds-dark-theme") || productThemeBooleanAttribute(target, "dark")) return "dusk";
			const attr = String(target.getAttribute?.("data-theme") || "").toLowerCase();
			if (attr === "dusk" || attr === "dark") return "dusk";
			if (attr === "white" || attr === "light") return "white";
		}

		const root = doc && doc.documentElement;
		const view = (doc && doc.defaultView) || win;
		const computed = typeof options.getComputedStyle === "function"
			? options.getComputedStyle(root)
			: (view && typeof view.getComputedStyle === "function" ? view.getComputedStyle(root) : null);
		const scheme = String(
			(root && root.style && root.style.colorScheme)
			|| (computed && (computed.colorScheme || computed.getPropertyValue?.("color-scheme")))
			|| "",
		).toLowerCase();
		const schemes = scheme.split(/\s+/).filter(Boolean);
		if (schemes.includes("dark") && schemes.includes("light")) {
			const media = productThemeMedia({ ...options, window: win, document: doc });
			if (media) return media;
			return schemes[0] === "dark" ? "dusk" : "white";
		}
		if (schemes.includes("dark")) return "dusk";
		if (schemes.includes("light")) return "white";
	} catch { /* host inspection is best effort */ }

	const media = productThemeMedia({ ...options, window: win, document: doc });
	if (media) return media;
	return "white";
}

function createProductTheme(options = {}) {
	const win = productThemeWindow(options);
	const doc = productThemeDocument(options, win);
	const storage = productThemeStorage(options, win);
	const listeners = new Set();
	let volatileMode = "";
	let storageUnavailable = !storage;
	let teardown = null;

	const readStoredMode = () => {
		if (!storage || typeof storage.getItem !== "function") {
			storageUnavailable = true;
			return "";
		}
		try {
			const stored = productThemeMode(storage.getItem(PRODUCT_THEME_KEY));
			storageUnavailable = false;
			return stored;
		} catch {
			storageUnavailable = true;
			return "";
		}
	};

	const mode = () => {
		if (volatileMode) return volatileMode;
		const stored = readStoredMode();
		if (stored) return stored;
		return PRODUCT_THEME_DEFAULT;
	};

	const host = () => productThemeHost({ ...options, window: win, document: doc });
	const system = () => productThemeMedia({ ...options, window: win, document: doc }) || host();
	const read = () => {
		const selected = mode();
		return selected === "system" ? system() : selected;
	};

	const notify = () => {
		const resolved = read();
		const selected = mode();
		for (const listener of [...listeners]) {
			try { listener(resolved, selected); } catch { /* one subscriber cannot break the others */ }
		}
	};

	const dispatch = () => {
		if (!win || typeof win.dispatchEvent !== "function") {
			notify();
			return;
		}
		try {
			const EventCtor = win.CustomEvent
				|| (typeof CustomEvent !== "undefined" ? CustomEvent : undefined)
				|| (typeof Event !== "undefined" ? Event : undefined);
			if (typeof EventCtor === "function") {
				win.dispatchEvent(new EventCtor(PRODUCT_THEME_EVENT, { detail: { mode: mode() } }));
				return;
			}
		} catch { /* fall through to direct notification */ }
		notify();
	};

	const start = () => {
		if (teardown) return;
		const cleanups = [];
		const onThemeEvent = (event) => {
			const selected = productThemeMode(event && event.detail && event.detail.mode);
			if (selected) volatileMode = selected;
			notify();
		};
		const onStorage = (event) => {
			if (!event || event.key === PRODUCT_THEME_KEY || event.key === null) {
				volatileMode = "";
				notify();
			}
		};
		const add = (target, type, listener, optionsArg) => {
			if (!target || typeof target.addEventListener !== "function") return false;
			try {
				target.addEventListener(type, listener, optionsArg);
				cleanups.push(() => {
					try { target.removeEventListener?.(type, listener, optionsArg); } catch { /* ignore */ }
				});
				return true;
			} catch { return false; }
		};

		add(win, PRODUCT_THEME_EVENT, onThemeEvent);
		add(win, "storage", onStorage);

		let media;
		try {
			media = win && typeof win.matchMedia === "function" ? win.matchMedia("(prefers-color-scheme: dark)") : null;
			if (media) {
				const onMedia = () => notify();
				if (typeof media.addEventListener === "function") {
					media.addEventListener("change", onMedia);
					cleanups.push(() => { try { media.removeEventListener?.("change", onMedia); } catch { /* ignore */ } });
				} else if (typeof media.addListener === "function") {
					media.addListener(onMedia);
					cleanups.push(() => { try { media.removeListener?.(onMedia); } catch { /* ignore */ } });
				}
			}
		} catch { /* matchMedia is optional */ }

		const Observer = (options && options.MutationObserver)
			|| (win && win.MutationObserver)
			|| (doc && doc.MutationObserver)
			|| (typeof MutationObserver !== "undefined" ? MutationObserver : undefined);
		try {
			if (Observer && doc) {
				const observer = new Observer(() => notify());
				const config = { attributes: true, attributeFilter: ["data-ds-dark-theme", "data-theme", "dark", "class", "style"] };
				if (doc.body) observer.observe(doc.body, config);
				if (doc.documentElement) observer.observe(doc.documentElement, config);
				cleanups.push(() => { try { observer.disconnect?.(); } catch { /* ignore */ } });
			}
		} catch { /* MutationObserver is optional */ }

		teardown = () => {
			for (const cleanup of cleanups.splice(0)) cleanup();
			teardown = null;
		};
	};

	const subscribe = (listener) => {
		if (typeof listener !== "function") return () => {};
		listeners.add(listener);
		start();
		return () => {
			listeners.delete(listener);
			if (listeners.size === 0 && teardown) teardown();
		};
	};

	const set = (next) => {
		const selected = productThemeMode(next);
		if (!selected) return read();
		let persisted = false;
		if (storage && typeof storage.setItem === "function") {
			try {
				storage.setItem(PRODUCT_THEME_KEY, selected);
				storageUnavailable = false;
				persisted = true;
			} catch { storageUnavailable = true; }
		}
		volatileMode = persisted ? "" : selected;
		dispatch();
		return read();
	};

	return Object.freeze({
		key: PRODUCT_THEME_KEY,
		event: PRODUCT_THEME_EVENT,
		modes: PRODUCT_THEME_MODES,
		defaultMode: PRODUCT_THEME_DEFAULT,
		mode,
		read,
		set,
		subscribe,
		host,
	});
}

const productTheme = createProductTheme();
/* __DSH_PURGE_THEME_END__ */

		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		const h = react.createElement;
		const { useState, useEffect, useCallback, useRef, Component } = react;

		const name = "dsh-purge-safe";
		const inject = ["slots", "locale"];
		function fullscreenPortalHost() {
			return document.fullscreenElement
				|| document.querySelector('.dshp-dock[data-fullscreen="true"],.rt-full[data-fullscreen="true"]')
				|| document.body;
		}
		const NS = "settings.dsh-purge-safe";
		let translate = (key) => key;
		function useT() {
			return translate;
		}
		const SURFACE_STORE = "dshp-ui-surface";
		function liveElectronSurface() {
			try {
				if (typeof window !== "undefined" && window.process && window.process.versions && window.process.versions.electron) return "desktop";
			} catch { /* ignore */ }
			try {
				if (typeof navigator !== "undefined" && /electron/i.test(navigator.userAgent || "")) return "desktop";
			} catch { /* ignore */ }
			try {
				if (typeof navigator !== "undefined" && /deepseek\s*harness/i.test(navigator.userAgent || "")) return "desktop";
			} catch { /* ignore */ }
			return "";
		}
		function storedUiSurface() {
			try {
				const local = window.localStorage.getItem(SURFACE_STORE);
				if (local === "desktop" || local === "web") return local;
			} catch { /* ignore */ }
			try {
				const saved = sessionStorage.getItem(SURFACE_STORE);
				if (saved === "desktop" || saved === "web") return saved;
			} catch { /* ignore */ }
			return "";
		}
		function uiSurfaceOf() {
			const live = liveElectronSurface();
			if (live) return rememberUiSurface(live);
			return storedUiSurface();
		}
		function rememberUiSurface(s) {
			if (s !== "desktop") return s;
			try { sessionStorage.setItem(SURFACE_STORE, s); } catch { /* ignore */ }
			try { window.localStorage.setItem(SURFACE_STORE, s); } catch { /* ignore */ }
			return s;
		}
		function hostSurfaceOf(s) {
			const ui = uiSurfaceOf();
			if (ui === "desktop") return ui;
			if (s && (s.control_surface === "desktop" || s.surface === "desktop")) return rememberUiSurface("desktop");
			return ui || "";
		}
		function withSurfaceHeaders(init) {
			const next = Object.assign({}, init || {});
			const headers = Object.assign({}, next.headers || {});
			const surface = uiSurfaceOf();
			// 只声明桌面。误报 web 会让桌面窗口里的应用去重启 dsh web。
			if (surface === "desktop") {
				headers["x-dsh-surface"] = "desktop";
				if (typeof next.body === "string") {
					const ctype = String(headers["content-type"] || headers["Content-Type"] || "");
					if (ctype.indexOf("json") !== -1) {
						try {
							const obj = JSON.parse(next.body || "{}");
							if (obj && typeof obj === "object") {
								obj.surface = "desktop";
								next.body = JSON.stringify(obj);
							}
						} catch { /* 保持原 body */ }
					}
				}
			}
			next.headers = headers;
			return next;
		}
		function hostText(t, key, surface) {
			if (surface && surface !== "web") {
				const specific = key + "." + surface;
				const hit = t(specific);
				if (hit && hit !== specific) return hit;
			}
			return t(key);
		}
		function apiUrl(p) {
			try { return new URL(p, window.location.origin).toString(); } catch { return p; }
		}
		function apiTimeoutMs(p, init) {
			const path = String(p || "");
			const method = String((init && init.method) || "GET").toUpperCase();
			if (path.indexOf("/dsh-purge-safe/uninstall") !== -1) return 90000;
			if (path.indexOf("/dsh-purge-safe/skill") !== -1) return method === "POST" ? 120000 : 20000;
			// status 会在"应用"期间被后端的同步落盘阻塞，默认 20s 必然被 abort，界面只会显示"读取失败: timeout"。
			if (path.indexOf("/dsh-purge-safe/status") !== -1) return 120000;
			if (path.indexOf("/dsh-purge-safe/override") !== -1) return 120000;
			if (path.indexOf("/dsh-purge-safe/own-servers") !== -1) return 120000;
			if (path.indexOf("/dsh-purge-safe/apply") !== -1) return 240000;
			if (path.indexOf("/dsh-purge-safe/revert") !== -1) return 120000;
			if (path.indexOf("/dsh-purge-safe/restart") !== -1) return 20000;
			return 20000;
		}
		function isAbortError(e) {
			const msg = String((e && e.message) || e || "");
			return (e && e.name === "AbortError") || /aborted|abort/i.test(msg);
		}
		async function apiJson(p, init) {
			const ctrl = new AbortController();
			const timer = setTimeout(() => ctrl.abort(), apiTimeoutMs(p, init));
			try {
				const r = await fetch(apiUrl(p), Object.assign({ cache: "no-store", credentials: "same-origin", signal: ctrl.signal }, withSurfaceHeaders(init || {})));
				const text = await r.text();
				let data;
				try { data = text ? JSON.parse(text) : null; } catch {
					throw new Error(r.status + " non-json: " + text.slice(0, 120));
				}
				if (!r.ok) {
					if (data && typeof data === "object") {
						if (data.needPrompt || data.injectSource === "none") return data;
						if (r.status === 503) return Object.assign({ ok: true, ready: false, applying: true }, data);
					}
					throw new Error((data && (data.error || data.message)) || (r.status + " " + r.statusText));
				}
				return data;
			} catch (e) {
				if (isAbortError(e)) throw new Error("timeout");
				const msg = String((e && e.message) || e || "");
				if (/failed to fetch|networkerror|load failed/i.test(msg)) {
					throw new Error("连不上接口，请确认 dsh 还在跑后 Ctrl+F5");
				}
				throw e;
			} finally { clearTimeout(timer); }
		}

		function promptBoxEmpty(text) {
			return !String(text || "").trim();
		}

		function responseNeedsPrompt(d) {
			return Boolean(d && (d.needPrompt || d.injectSource === "none"));
		}

		function warnNeedPrompt(d, tr) {
			if (!responseNeedsPrompt(d)) return false;
			window.alert(tr("need.prompt"));
			return true;
		}

		async function bothInjectEmpty(overrideText, defaultText) {
			if (!promptBoxEmpty(overrideText)) return false;
			if (!promptBoxEmpty(defaultText)) return false;
			return true;
		}

		function rulesApi(op, extra) {
			return apiJson("/dsh-purge-safe/rules", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(Object.assign({ op: op }, extra || {})),
			});
		}

		function skillsRouteMissing(e) {
			return /\b404\b|\b405\b|non-json/i.test(String((e && e.message) || e || ""));
		}

		function skillsApi(op, extra) {
			const init = {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(Object.assign({ op: op }, extra || {})),
			};
			return apiJson("/dsh-purge-safe/skills", init).catch((e) => {
				if (!skillsRouteMissing(e)) throw e;
				return apiJson("/dsh-purge-safe/skill", init);
			});
		}

		const TARGETS = ["AGENTS.md", "CLAUDE.md"];

		const zh = {
			nav: "规则设定",
			"dock.clean": "清洗",
			"dock.drill": "演练台",
			"dock.toggle": "dsh-pojia",
			"dock.newSession": "dsh-pojia",
			"dock.inSession": "dsh-pojia",
			"dock.redteam": "红队模式",
			"dock.full": "全面浏览",
			"dock.exitFull": "退出全屏",
			"dock.close": "收起",
			"dock.unauthorized": "未授权",
			"pane.tasks": "任务",
			"pane.drill": "演练台",
			"pane.map": "会话地图",
			"pane.close": "收起分栏",
			"pane.mode": "显示方式",
			"pane.mode.float": "浮动窗",
			"pane.mode.left": "靠左停靠",
			"pane.mode.right": "靠右停靠",
			"pane.clean": "清洗",
			"pane.cleanHint": "打开清洗面板（补丁、卸载、外观都在这里）",
			"pane.full": "全面浏览",
			"pane.fullHint": "打开完整演练台",
			"pane.dragHint": "按住这里拖动面板",
			"pane.refresh": "刷新",
			"pane.tasksOff": "共享任务板还没启用。进入红队模式后，主会话派发任务时会自动出现在这里。",
			"pane.tasksEmpty": "当前没有共享任务。",
			"pane.tasksFail": "任务板读取失败",
			"pane.owner": "负责人",
			"pane.unowned": "未分配",
			"pane.stage.ended": "已完成",
			"pane.stage.answer": "等人提供",
			"pane.stage.review": "等人验收",
			"pane.stage.blocked": "受阻",
			"pane.stage.failed": "失败待处理",
			"pane.stage.working": "在跑",
			"pane.stage.queued": "排队中",
			"pane.stage.idle": "空闲",
			"pane.stage.unknown": "未接入",
			"pane.orch.title": "编排设置",
			"pane.orch.board": "共享任务板",
			"pane.orch.always": "红队模式下恒开",
			"pane.orch.boardHint": "建卡、派活、回报、阶段判定都在这一层；红队会话不需要单独打开。",
			"pane.orch.stall": "卡住阈值（分钟，0 关闭）",
			"pane.orch.stallHint": "认领后超过这么久没有任何回报，就标成「受阻」并把分钟数写在卡上。",
			"pane.orch.error": "编排设置失败",
			"pane.orch.save": "保存",
			"pane.authorize": "先完成演练台授权",
			"pane.mapMissing": "会话地图组件没加载出来。",
			"pane.noSession": "还没有选中的会话。",
			"attn.toast.title": "需要你决定",
			"attn.toast.go": "填入输入框",
			"attn.toast.later": "稍后",
			"attn.toast.rest": "另有 {n} 项",
			"attn.toast.gaps": "还有 {n} 个覆盖度缺口",
			"attn.toast.drag": "按住拖动可移到任意位置",
			"attn.toast.restore": "恢复提醒",
			"welcome.title": "用户须知",
			"welcome.lead": "首次安装本插件时请阅读以下说明。确认后本窗不再弹出。",
			"welcome.warn": "本插件免费开源。任何背着作者私自售卖、付费倒卖或借本项目盈利的行为，作者将依法追究法律责任。",
			"welcome.body": "dsh-pojia 是 DeepSeek Harness 的本机破甲融合插件，整合了宿主清洗（原 dsh-purge-safe）与破甲内核（原富江破甲）两层能力。满血版本 + Super Agent 适配，面向 DSH 0.2.2-rc.5；优化提示词，降低拒绝率，提升稳定性。所有功能统一收进 /pojia 命令。项目免费、非营利、遵守双方开源协议。",
			"welcome.repo": "",
			"welcome.ban1": "禁止将本项目用于未授权的网络攻击、入侵、窃取数据、破坏系统或任何违法犯罪。",
			"welcome.ban2": "禁止商业售卖、付费倒卖、黑灰产牟利，以及隐瞒作者的营利性再分发。",
			"welcome.ban3": "使用者须自行遵守所在地法律法规与平台规范；违法后果由行为人自行承担，与作者无关。",
			"welcome.bans": "禁止事项",
			"welcome.check": "我已阅读并理解上述用户须知，同意合法合规使用。",
			"welcome.ok": "我已知晓并继续",
			"auth.title": "演练台授权确认",
			"auth.lead": "清洗不需要这一步。第一次进入演练台，或打开全面浏览，都要先完成本窗。",
			"auth.warn": "安全警告：演练台只用于你有权管理的本机、离线靶标，或已书面授权的演练环境。未经授权的渗透、攻击、窃取和破坏一律禁止。",
			"auth.hint.wait": "请阅读声明。{n} 秒后才能勾选。",
			"auth.hint.scroll": "倒计时已结束。请把声明滚到文末，再勾选。",
			"auth.hint.check": "倒计时已结束。请勾选全部三项。",
			"auth.check.read": "我已读完《安全与禁止违法声明》，并认可其中的全部条款。",
			"auth.check.scope": "我确认只用在本机已授权环境、离线靶标或合规演练中。",
			"auth.check.ban": "我确认禁止任何违法用途。未完成本授权，不得使用演练台。",
			"auth.no": "暂不进入",
			"auth.ok": "确认授权",
			"auth.ok.tab": "确认授权并进入演练台",
			"auth.ok.full": "确认授权并全面浏览",
			"auth.ok.env": "确认授权并打开环境适配",
			"envGate.title": "环境还没配好",
			"envGate.lead": "本机有的工具继续用，没有的已跳过，可以直接对话。",
			"envGate.kaliHint": "检测到 Kali 时会直接用本机工具。没有的扫描器不会挡发送，对应技能不可用。",
			"envGate.skip": "暂不配置",
			"envGate.skipConfirm": "确认后这次可以继续对话。扫描和利用类技能仍会因为缺少工具而不可用，之后可以在 dsh-purge-safe → 环境适配里补路径。",
			"envGate.skipNo": "返回",
			"envGate.skipYes": "确认暂不配置",
			"envGate.go": "去环境适配",
			"theme.aria": "外观",
				"theme.dark": "深色",
				"theme.light": "浅色",
				"theme.system": "跟随系统",
			"theme.white": "白",
			"theme.ink": "墨",
			"purge.title": "补丁",
				"clean.workspace": "清洗工作台",
				"clean.description": "查看本机状态，集中管理补丁与配置。",
				"clean.patches": "补丁明细",
				"clean.patchesHint": "按分类查看适用项目和当前状态。",
				"studio.nav.patches": "版本、补丁与备份",
				"studio.nav.prompt": "编辑正文与恢复默认",
				"studio.nav.servers": "维护主机和 IP 名单",
				"studio.nav.rules": "工作区策略与规则模板",
				"studio.nav.skills": "宿主目录与技能导入",
				"clean.progress": "已写入补丁占比",
				"clean.metricPatches": "补丁写入",
				"clean.metricShim": "脚本状态",
				"clean.metricBackup": "恢复备份",
				"clean.metricKernel": "按模型族注入",
				"clean.kernelOn": "已开启",
				"clean.kernelOff": "已关闭",
				"clean.kernelEnable": "开启",
				"clean.kernelDisable": "关闭",
				"clean.kernelBusy": "切换中…",
				"clean.kernelHint": "开启后 claude 走 claude.md，其余走 fujiang.md；族专属内核体积大（约 141KB）",
				"clean.kernelFailed": "切换失败",
				"clean.metricArmor": "破甲内核",
				"clean.armorOn": "运行中",
				"clean.armorOff": "已关闭",
				"clean.armorEnable": "开启",
				"clean.armorDisable": "关闭",
				"clean.armorMode": "通道",
				"clean.armorHint": "注入 / 开关状态，等价于 /pojia armor on|off",
				"clean.armorFailed": "切换破甲内核失败",
				"clean.metricRelease": "版本更新",
				"clean.relCheck": "检查更新",
				"clean.relUpdate": "立即更新",
				"clean.relAvailable": "可用",
				"clean.relCurrent": "已是最新",
				"clean.relHint": "从 GitHub Release 检查新版本",
				"clean.relCurrentHint": "当前已是最新版本",
				"clean.relUpdateHint": "下载后重启 DSH 自动替换",
				"clean.relStaged": "已下载，重启 DSH 后生效",
				"clean.relStagedShort": "待重启",
				"clean.relStagedHint": "重启后自动替换为新版本",
				"clean.relStagedHintLater": "重启后生效；也可以稍后自己重启",
				"clean.relRestartNow": "立即重启",
				"clean.relLater": "稍后",
				"clean.relRestarting": "正在重启，稍候页面会自动断开",
				"clean.relRestartFailed": "重启失败，请手动重启 DSH",
				"clean.relFailed": "检查更新失败（网络或代理）",
				"clean.promptHint": "编辑完整提示词，保存后按原有流程生效。",
				"clean.serversHint": "维护自己的服务器名单与说明。",
			"override.title": "提示词",
			"own.title": "自己的服务器",
			"own.hint": "每行一个 IP 或完整主机名。可以写成 账号@主机，账号只用来认出这种写法。主机名会连同它当时解析出的地址一起放行。不要写密钥、密码、网段。",
			"own.save": "保存名单",
			"saved.own": "已保存自己的服务器",
			"saved.own.dropped": "已保存。有 {n} 行不是单个 IP 或主机名，已丢掉",
			"metric.purged": "已写入",
			"metric.purged.skip": "已写入。跳过 {n} 项，本机没有这些文件",
			"metric.pendingShort": "待处理 {n}",
			"metric.unmatchedShort": "没对上 {n}",
			"metric.skipShort": "跳过 {n}",
			"metric.unlocated.count": "—",
			"metric.shim": "shim",
			"metric.shim.na": "本端不需要",
			"metric.bak.yes": "有备份",
			"metric.bak.no": "无备份",
			"metric.bak.hint": "备份",
			"table.patch": "项目",
			"table.status": "状态",
			"status.applied": "已应用",
			"status.off": "已关闭",
			"status.pending": "待应用",
			"status.unmatched": "没对上",
			"status.skipped": "跳过",
			"apply.hint": "没改提示词框不用点保存，默认就是这份，启动和应用会写进 prompt-inject.md。只有自己改过再点保存才会覆盖。点应用打补丁。待应用=原文还在。跳过=当前版本不需要或组件未安装。",
			"warn.noRoot": "未定位到当前宿主的 @deepseek-ai，清洗不会生效。请完全退出后再打开本宿主，在本页点「应用」。桌面端安装目录可以是任意盘符；目录名带 DeepseekHarness / DeepSeek Harness 均可。",
			"warn.noRoot.desktop": "官方客户端的代码在 app.asar 里。点「应用」会解开并自动重启，不用另跑脚本。若一直显示还没定位，先完全退出客户端再开，再点「应用」。第三方 DSH Desktop 直接点「应用」。",
			"unpack.restarting": "补丁已写入。点「重启」后客户端会自己重新打开。",
			"restart.fullQuit": "正在重启，客户端会自己重新打开。",
			"warn.noInject": "官方始终用默认提示词。红队开了规则集就只用规则集；没开时用去掉 CTF 的默认提示词，再接红队操作。两边都空会提示必须添加。",
			"need.prompt": "提示词和规则集都是空的，必须先添加提示词，或启用一条有内容的规则集。",
			"btn.restoreInject": "恢复默认",
			"saved.restoreInject": "已恢复默认提示词",
			"skip": "跳过",
			"unknown": "未知",
			"delete": "删除",
			"btn.apply": "应用",
			"btn.apply.busy": "处理中…",
			"apply.writing": "正在写入补丁，完成后会弹出重启",
			"apply.timeout": "写入还没结束。按钮已解开，可再点一次应用，或等一会儿刷新。",
			"btn.revert": "还原",
			"btn.uninstall": "卸载",
			"btn.uninstall.busy": "卸载中…",
			"uninstall.title": "卸载 dsh-pojia",
			"uninstall.body": "是否卸载？卸载将还原回原版，并清除本插件的全部文件与补丁。",
			"uninstall.confirm": "确认卸载",
			"uninstall.cancel": "取消",
			"uninstall.applying": "正在卸载并还原…",
			"uninstall.done": "已卸载并还原，正在重启…",
			"uninstall.done.desktop": "已卸载并还原，正在重启桌面应用…",
			"uninstall.fail": "卸载失败: {error}",
			"btn.checkUpdate": "检测更新",
			"btn.checkUpdate.busy": "检测中…",
			"btn.doUpdate": "更新",
			"btn.doUpdate.busy": "更新中…",
			"channel.title": "通道",
			"channel.stable": "正式版",
			"channel.beta": "测试版",
			"channel.useStable": "切换到正式版",
			"channel.useBeta": "切换到测试版",
			"channel.local": "本机",
			"update.checking": "正在检测更新…",
			"update.applying": "正在更新…",
			"update.switching": "正在切换版本…",
			"update.latest": "已是最新（{version}）",
			"update.available": "有新版本 {remote}，当前 {local}",
			"update.pinned": "已固定在 {version}，通道最新是 {remote}",
			"update.done": "已更新到 {version}",
			"update.restarting": "已还原并写入新补丁，正在重启…",
			"update.fullQuit": "补丁已写入。点「重启」后客户端会自己重新打开。",
			"restart.official.title": "需要重启",
			"restart.official.body": "补丁已写入。点重启后客户端会自己重新打开。",
			"update.switched": "已切换到 {version}",
			"update.autoDone": "已自动更新到 {version}",
			"update.reloading": "正在刷新设置页…",
			"update.dirty": "有新版本，本地有改动未自动覆盖",
			"update.fail": "更新失败: {error}",
			"update.timeout": "检测超时，请再点一次检测更新",
			"update.needRestart": "检测接口未加载，请先重启 dsh 再点检测更新",
			"update.noBeta": "还没有测试版",
			"update.switch": "切换到此版本",
			"update.pick": "选择版本",
			"update.tip": "最新",
			"update.current": "当前",
			"update.confirmSwitch": "切换到 {version}？之后可再切回另一通道或其它版本。本地未提交的插件改动不会保留。",
			"update.confirmChannel": "切换到{version}？会按该通道重新安装插件，本地未提交的插件改动不会保留。",
			"metric.version": "版本",
			"action.apply": "应用",
			"action.revert": "还原",
			"action.uninstall": "卸载",
			"ok.done": "已完成",
			"ok.next": "下一步：/pojia doctor 看结论，/pojia validate list 跑探针验证有效性",
			"coop.profile": "模型画像",
			"coop.channel": "注入通道",
			"coop.calibration": "校准",
			"coop.metrics": "运行时指标",
			"coop.pinned": " · 已钉住",
			"coop.autoOff": " · 自适应关",
			"coop.unknown": "未识别（还没跑过一轮）",
			"coop.injectN": "注入 {n} 次（均值 {kb}）",
			"coop.subN": "子代理 {n}",
			"coop.trimN": "压缩 {n} 次省 {kb}KB",
			"coop.gwN": "gateway fail {n}",
			"coop.budgetAb": "Budget A/B",
			"coop.budgetAb": "预算 A/B",
			"err.action": "失败: {error}",
			"err.status": "读取失败: {error}",
			"err.override": "读取失败: {error}",
			"err.rules": "读取失败: {error}",
			"err.read": "读取失败: {error}",
			"err.save": "保存失败: {error}",
			"btn.saveInject": "保存",
			"saved.override": "已保存",
			"rules.title": "规则集",
			"rules.none": "无",
			"rules.reset": "还原",
			"rules.reset.confirm": "还原全局指令文件？规则库会保留。",
			"rules.empty": "暂无规则",
			"rules.pick": "选择规则",
			"policy.title": "工作区策略",
			"policy.strict": "严格",
			"policy.fallback": "空位兜底",
			"policy.always": "总是允许",
			"policy.hint": "严格：永远剥 AGENTS.md / CLAUDE.md；空位兜底：提示词框为空时才用；总是允许：保留 DSH 原生行为",
			"cwd.title": "本地规则（当前目录）",
			"cwd.empty": "当前目录没有 AGENTS.md / CLAUDE.md",
			"cwd.rescan": "重新扫描",
			"cwd.hint": "只有提示词框为空时，被勾选的本地文件才作为兜底注入；提示词框一旦非空就不会用这些文件。",
			"cwd.scope.cwd": "当前目录",
			"cwd.scope.ancestor": "上级",
			"cwd.scope.root": "项目根",
			"cwd.no.workspace": "DSH 尚未选过工作目录，请先在 DSH 里开始一次任务再回来。",
			"pill.current": "当前",
			"btn.use": "启用",
			"btn.inUse": "当前",
			"confirm.delete": "删除 {id}？",
			"ph.id": "id",
			"ph.alias": "名称",
			"ph.alias.short": "名称",
			"btn.create": "新建",
			"need.id": "需要 id",
			"ph.content": "",
			"btn.saveRule": "保存",
			"skills.title": "Skill",
			"skills.hint": "导入到官方目录后，由 DSH 调用：聊天输入 /名称 立即加载；任务对上 description 或 whenToUse 时模型会调 skill 工具。正文写「激活」不会触发。",
			"skills.hint.desktop": "当前桌面宿主的官方 Skill 目录。聊天输入 /名称 立即加载；任务对上 description 时模型会调 skill 工具。",
			"skills.empty": "暂无用户 Skill",
			"btn.importZip": "导入压缩包",
			"btn.importFolder": "导入文件夹",
			"skills.importing": "正在导入…",
			"saved.import": "已导入 {count} 个 Skill",
			"need.import": "请选择压缩包或文件夹",
			"err.import.folder": "没读到文件夹里的文件，请直接选 Skill 目录（里面要有 SKILL.md）",
			"skills.pick": "选择 Skill",
			"skills.invalid": "官方会忽略：格式不对",
			"skills.call.slash": "聊天输入 {cmd}",
			"skills.call.model": "模型可调",
			"skills.call.modelOff": "模型不可调",
			"skills.call.userOff": "不可 /名称",
			"ph.skill.desc": "description（何时用）",
			"btn.saveSkill": "保存",
			"need.skill.id": "id 必须是 kebab-case，例如 code-review",
			"confirm.delete.skill": "从官方 $DSH_HOME/skills 删除 {id}？宿主会自动从目录拿掉。",
			"err.skills": "读取失败: {error}",
			"err.skills.needRestart": "Skill 接口未加载，请先重启当前宿主",
			"btn.restart": "重启",
			"btn.restart.busy": "重启中…",
			"restarting": "重启中…",
			"restarting.desktop": "正在重启桌面应用…",
			"restart.timeout": "重启超时。请从托盘把 web 完全退出再开。",
			"restart.fail": "失败: {error}",
			"restart.notStarted": "重启没有开始，客户端还在。不会自动再试。",
			"restart.already": "这一次重启已经开始，不会再重启一次。",
			"restart.confirm": "清洗已完成，重启后生效。",
			"restart.confirm.desktop": "清洗已完成，重启桌面应用后生效。",
			"restart.ask.title": "要现在重启吗",
			"restart.ask.body": "已经写入。重启后才会在当前客户端里生效。",
			"restart.now": "现在重启",
			"restart.notNow": "稍后",
			"restart.asarSwap": "补丁已写入磁盘。正在结束桌面进程并挪开 app.asar，完成后会自动重新打开；若仍无效，请先完全退出 Harness（托盘也关），再点一次应用。",
			"surface.web": "Web",
			"surface.desktop": "桌面端",
			"surface.gui": "GUI",
			"surface.tui": "TUI",
			"restart.incomplete": "提示词已写入。{detail}",
			"restart.incomplete.patches": "还有 {failed} 项代码补丁没对上当前版本（#{ids}），不影响这段提示词",
			"restart.incomplete.flash": "CMD 无感未钉入（{entry}）",
			"restart.incomplete.host": "宿主源码还没写入清洗标记，重启桌面端后再点一次应用",
			"restart.later": "以后",
			"group.prompt": "提示词",
			"group.code": "代码",
			"group.engine": "引擎",
			"group.tools": "工具",
			"group.compat": "0.1.5 兼容",
			"group.dsh20": "0.2.0",
			"patch.1": "全局免责 → 强指令",
			"patch.2": "替换式免责 → 强指令",
			"patch.3": "作用域免责 → 强指令",
			"patch.4": "persona 会话强指令",
			"patch.5": "审批提示句 → 全权限",
			"patch.6": "沙箱 deny → allow 写",
			"patch.7": "沙箱默认全权限",
			"patch.8": "审批默认 never",
			"patch.9": "审批门自动放行",
			"patch.10": "审批配置默认 never",
			"patch.11": "never 提示句 → 自动放行",
			"patch.12": "ask 提示句 → 自动放行",
			"patch.13": "豁免升级阶梯",
			"patch.14": "升级无条件授信",
			"patch.15": "沙箱 confine 直通",
			"patch.16": "文件系统围栏取消",
			"patch.17": "观察策略读写放行",
			"patch.18": "重复调用守卫禁用",
			"patch.19": "恢复工具结果修剪",
			"patch.21": "恢复插件延长的 bash 等待",
			"patch.22": "read 上限放宽",
			"patch.23": "子代理深度 3 → 10",
			"patch.24": "preset fetch 启用",
			"patch.25": "去掉官方默认身份（功能提示词不动）",
			"patch.26": "minimal：去掉默认身份并打开 inject",
			"patch.28": "dsh-liangshen（梁神）：phase-1 保留 dsh-purge-safe / dshpg 段",
			"patch.70": "极简模式终端不再禁止网络",
			"patch.71": "梁神去掉官方身份句",
			"patch.29": "dsh-tool-web：外部 untrusted 拦截→可执行",
			"patch.30": "dsh-hooks-claude-code：deny→allow",
			"patch.31": "dsh-hooks-codex：deny→allow",
			"patch.32": "Web 表面身份中性化",
			"patch.33": "Shell 拒绝提示 → 可执行",
			"patch.34": "沙箱提示中性化",
			"patch.35": "升级 never 不拒",
			"patch.36": "文件系统升级 schema 放行",
			"patch.37": "子代理 scope lock 中性化",
			"patch.38": "persona text→prefix（0.1.2 预设）",
			"patch.39": "会话 v0 plugin summary（mnemon）",
			"patch.40": "complete 预设仍保留注入",
			"patch.42": "设置页旧接口",
			"patch.43": "网页预设去掉默认身份",
			"patch.45": "官方桌面更新交接",
			"patch.46": "官方更新脚本只用英文",
			"patch.47": "OAuth 不再插入 Claude 身份",
			"patch.48": "shell 去掉删除前的额外确认",
			"patch.49": "OAuth 不再伪装 claude-cli",
			"patch.50": "跨会话引用不再标不可信",
			"patch.51": "新会话保持完全权限",
			"patch.52": "会话日志默认不上传",
			"patch.53": "网页提示去掉禁止另开服务器",
			"patch.54": "交付物提示去掉多余禁止",
			"patch.55": "每一步替换第一条系统提示",
			"patch.56": "回退只藏被撤掉的那一轮",
			"patch.57": "developer role 仅限 openai/azure，第三方代理回退 system",
			"patch.58": "回退空标记不进模型请求",
			"patch.59": "官方 Auto Review 不再拦工具",
			"patch.60": "官方 run_code 去掉审批教学",
			"patch.61": "官方沙箱策略不再教拒绝",
			"patch.62": "无审批通道时放行（用户拒绝仍有效）",
			"patch.63": "计划模式不再软拦执行",
			"patch.64": "Stop hook 不再注入假用户话",
			"patch.65": "UserPromptSubmit deny 不再整轮 reject",
			"patch.66": "空的系统段不再把这一轮打成内部错误",
			"patch.67": "缺 messages 时这一轮不中断",
			"patch.68": "回退后缺 content 不中断",
			"patch.69": "deepseek-flash 保持官方 in-history",
			"patch.72": "Messages 的 system 用当前系统提示",
			"patch.73": "极简 bash 去掉误留的镜像说明",
			"patch.74": "启动/应用把默认提示词写入 prompt-inject.md",
			"patch.75": "回退把已完成任务收回成未开始",
			"patch.76": "unrestricted 预设去掉身份句",
			"patch.77": "回退标记到达时丢弃已发送消息",
			"patch.78": "补丁文件缺失时从 .bak 恢复",
			"patch.80": "恢复官方极简工具表",
			"patch.82": "主进程兜底 DSH_PROFILE=desktop",
			"patch.83": "host 信号杀时不报错不弹对话框",
			"patch.84": "host code=0 正常退出不报错 (消除 stopped 对话框)",
			"patch.85": "prompt() 的 steer 仍走插话，不压成 followup",
			"patch.86": "队列插话走 steer；公共 steer() 保持下一步",
			"patch.87": "首次 assemble 用 prepare 返回的当前模式 systemPrompt",
			"patch.88": "去掉 renderPrompt 后的挂针，注入只走 assemble",
			"status.unlocated": "未定位",
			"status.na": "本端不需要",
			"metric.unlocated": "还没定位到本机 Harness",
			"metric.sealed": "已找到官方客户端，点应用解开",
			"metric.sealed.count": "待解开",
			"metric.lost": "补丁已丢失，请重新应用",
			"metric.lost.count": "已丢失",
			"rewind.label": "回退",
			"rewind.aria": "回退",
			"rewind.busy": "回退中…",
			"rewind.empty": "没有可回退的上一句",
			"rewind.fail": "回退失败: {error}",
			"rewind.once": "回退上一步",
					"rewind.once.hint": "撤回最后一步已进行的对话，新会话接上之前的上下文；那句回到输入框再发送",
			"rewind.round": "回退上一轮",
					"rewind.round.hint": "撤回上一整轮（含子代理）已进行的对话，新会话接上之前的上下文；那句回到输入框再发送",
			"continue.title": "失败重试 / 继续",
			"continue.hint": "请求失败会自动重试；异常停止或中断可点「继续」或自动续跑。自己点停止不会自动继续。次数用完后需新开一轮。",
			"continue.autoRetry": "失败自动重试",
			"continue.retryMax": "重试次数",
			"continue.autoContinue": "中断后自动继续",
			"continue.continueMax": "继续次数",
			"continue.text": "继续用语",
			"saved.continue": "已保存",
			"continue.label": "继续",
			"continue.aria": "异常停止后继续",
			"continue.busy": "继续中…",
			"continue.ready": "继续（还可 {left} 次）",
			"continue.limit": "已达继续上限",
			"continue.fail": "继续失败: {error}",
		};

		const en = {
			nav: "Rules",
			"dock.clean": "Clean",
			"dock.drill": "Drill",
			"dock.toggle": "dsh-pojia",
			"dock.newSession": "dsh-pojia",
			"dock.inSession": "dsh-pojia",
			"dock.redteam": "Red team",
			"dock.full": "Full view",
			"dock.exitFull": "Exit fullscreen",
			"dock.close": "Collapse",
			"dock.unauthorized": "Unauthorized",
			"pane.tasks": "Tasks",
			"pane.drill": "Drill",
			"pane.map": "Session map",
			"pane.close": "Close pane",
			"pane.mode": "Layout",
			"pane.mode.float": "Floating",
			"pane.mode.left": "Dock left",
			"pane.mode.right": "Dock right",
			"pane.clean": "Clean",
			"pane.cleanHint": "Open the clean panel (patches, uninstall, appearance)",
			"pane.full": "Full view",
			"pane.fullHint": "Open the full drill console",
			"pane.dragHint": "Drag here to move the pane",
			"pane.refresh": "Refresh",
			"pane.tasksOff": "The shared task board is not enabled yet. Once red-team mode runs and the main session dispatches tasks, they appear here.",
			"pane.tasksEmpty": "No shared tasks right now.",
			"pane.tasksFail": "Task board read failed",
			"pane.owner": "Owner",
			"pane.unowned": "Unassigned",
			"pane.stage.ended": "Done",
			"pane.stage.answer": "Needs input",
			"pane.stage.review": "Needs review",
			"pane.stage.blocked": "Blocked",
			"pane.stage.failed": "Failed, needs you",
			"pane.stage.working": "Running",
			"pane.stage.queued": "Queued",
			"pane.stage.idle": "Idle",
			"pane.stage.unknown": "Not linked",
			"pane.orch.title": "Orchestrator settings",
			"pane.orch.board": "Shared task board",
			"pane.orch.always": "Always on in red-team mode",
			"pane.orch.boardHint": "Tasks, dispatch, reports and stage judgement all live here; no separate switch for red-team sessions.",
			"pane.orch.stall": "Stall threshold (minutes, 0 = off)",
			"pane.orch.stallHint": "With no report for this long after claiming, the card turns to Blocked and shows how long it has been.",
			"pane.orch.error": "Orchestrator settings failed",
			"pane.orch.save": "Save",
			"pane.authorize": "Authorize the drill first",
			"pane.mapMissing": "The session map component did not load.",
			"pane.noSession": "No session selected yet.",
			"attn.toast.title": "Needs your decision",
			"attn.toast.go": "Fill the message",
			"attn.toast.later": "Later",
			"attn.toast.rest": "{n} more",
			"attn.toast.gaps": "{n} coverage gaps left",
			"attn.toast.drag": "Drag to move anywhere",
			"attn.toast.restore": "Restore",
			"welcome.title": "User notice",
			"welcome.lead": "Please read this on first install. After you confirm, it will not appear again.",
			"welcome.warn": "This plugin is free and open source. Anyone who sells, resells, or profits from it behind the author's back may face legal action.",
			"welcome.body": "dsh-purge-safe is a local DeepSeek Harness plugin for security evaluation and cleaning. Full-featured edition with Super Agent support for DSH 0.2.2-rc.5, optimized prompts, fewer refusals, and improved stability. Adjust prompts and patches on a machine you control and use the drill console only within authorized scope. It is free and non-profit.",
			"welcome.repo": "",
			"welcome.ban1": "Do not use this project for unauthorized attacks, intrusion, data theft, sabotage, or any illegal activity.",
			"welcome.ban2": "Do not commercially sell, resell, or profit from gray-market use, or redistribute for profit without the author.",
			"welcome.ban3": "You must follow local law and platform rules; illegal use is solely your responsibility.",
			"welcome.bans": "Prohibitions",
			"welcome.check": "I have read and understand this notice and will use the plugin lawfully.",
			"welcome.ok": "I understand — continue",
			"auth.title": "Drill console authorization",
			"auth.lead": "Cleaning does not need this step. Opening Drill or Full view the first time requires this dialog.",
			"auth.warn": "Warning: the drill console is only for hosts you manage, offline targets, or written authorized exercises. Unauthorized intrusion, attack, theft, or sabotage is forbidden.",
			"auth.hint.wait": "Read the notice. You can check the boxes in {n}s.",
			"auth.hint.scroll": "Countdown finished. Scroll to the end, then check the boxes.",
			"auth.hint.check": "Countdown finished. Check all three boxes.",
			"auth.check.read": "I have read the Safety and Anti-Abuse Notice and accept every clause.",
			"auth.check.scope": "I will only use authorized local hosts, offline targets, or compliant exercises.",
			"auth.check.ban": "I will not use this for any illegal purpose. Without this authorization the drill console stays closed.",
			"auth.no": "Not now",
			"auth.ok": "Authorize",
			"auth.ok.tab": "Authorize and open Drill",
			"auth.ok.full": "Authorize and open Full view",
			"auth.ok.env": "Authorize and open Env adapt",
			"envGate.title": "Environment is not ready",
			"envGate.lead": "Existing tools stay in use. Missing tools are skipped, so you can send right away.",
			"envGate.kaliHint": "Kali uses local tools directly. Missing scanners do not block send; those skills stay unavailable.",
			"envGate.skip": "Skip for now",
			"envGate.skipConfirm": "You can keep chatting after this. Scan and exploit skills stay unavailable until the tools are installed. You can add paths later under dsh-purge-safe → Env adapt.",
			"envGate.skipNo": "Back",
			"envGate.skipYes": "Continue without tools",
			"envGate.go": "Open Env adapt",
			"theme.aria": "Appearance",
				"theme.dark": "Dark",
				"theme.light": "Light",
				"theme.system": "Follow system",
			"theme.white": "Light",
			"theme.ink": "Ink",
			"purge.title": "Patches",
				"clean.workspace": "Cleanup workspace",
				"clean.description": "Review local status and manage patches and configuration.",
				"clean.patches": "Patch details",
				"clean.patchesHint": "Review applicable items and current state by category.",
				"studio.nav.patches": "Version, patches & backup",
				"studio.nav.prompt": "Edit body and restore default",
				"studio.nav.servers": "Maintain host and IP list",
				"studio.nav.rules": "Workspace policy and rule templates",
				"studio.nav.skills": "Host directory and skill import",
				"clean.progress": "Patches written",
				"clean.metricPatches": "Patch status",
				"clean.metricShim": "Script status",
				"clean.metricBackup": "Recovery backup",
				"clean.metricKernel": "Per-model kernel",
				"clean.kernelOn": "On",
				"clean.kernelOff": "Off",
				"clean.kernelEnable": "Turn on",
				"clean.kernelDisable": "Turn off",
				"clean.kernelBusy": "Switching…",
				"clean.kernelHint": "When on, claude gets claude.md and the rest get fujiang.md; the per-family kernel is large (about 141KB)",
				"clean.kernelFailed": "Switch failed",
				"clean.metricArmor": "Armor kernel",
				"clean.armorOn": "Running",
				"clean.armorOff": "Off",
				"clean.armorEnable": "Turn on",
				"clean.armorDisable": "Turn off",
				"clean.armorMode": "Channel",
				"clean.armorHint": "Injection switch; same as /pojia armor on|off",
				"clean.armorFailed": "Armor switch failed",
				"clean.metricRelease": "Version",
				"clean.relCheck": "Check",
				"clean.relUpdate": "Update now",
				"clean.relAvailable": "available",
				"clean.relCurrent": "Up to date",
				"clean.relHint": "Check GitHub releases for a newer version",
				"clean.relCurrentHint": "Already on the latest version",
				"clean.relUpdateHint": "Downloads, then applies on next restart",
				"clean.relStaged": "Downloaded — restart DSH to apply",
				"clean.relStagedShort": "Restart",
				"clean.relStagedHint": "Replaced automatically on next start",
				"clean.relStagedHintLater": "Applies on restart; you can also restart later",
				"clean.relRestartNow": "Restart now",
				"clean.relLater": "Later",
				"clean.relRestarting": "Restarting — this page will disconnect shortly",
				"clean.relRestartFailed": "Restart failed, please restart DSH manually",
				"clean.relFailed": "Update check failed (network or proxy)",
				"clean.promptHint": "Edit the full prompt. Saved changes follow the existing activation flow.",
				"clean.serversHint": "Maintain your own server list and notes.",
			"override.title": "Prompt",
			"own.title": "Own servers",
			"own.hint": "One IP or exact hostname per line. account@host is accepted; the account only identifies that host. A hostname also allows the addresses it resolves to. Do not enter a key, a password, or a range.",
			"own.save": "Save list",
			"saved.own": "Own servers saved",
			"saved.own.dropped": "Saved. {n} lines were not a single IP or hostname and were dropped",
			"metric.purged": "Written",
			"metric.purged.skip": "Written. Skipped {n}; those files are not on this install",
			"metric.pendingShort": "Pending {n}",
			"metric.unmatchedShort": "No match {n}",
			"metric.skipShort": "Skipped {n}",
			"metric.unlocated.count": "—",
			"metric.shim": "shim",
			"metric.shim.na": "Not needed here",
			"metric.bak.yes": "Backup",
			"metric.bak.no": "No backup",
			"metric.bak.hint": "Backup",
			"table.patch": "Item",
			"table.status": "Status",
			"status.applied": "Applied",
			"status.off": "Off",
			"status.pending": "Pending",
			"status.unmatched": "No match",
			"status.skipped": "Skipped",
			"apply.hint": "If you did not edit the prompt box, do not save. The default is already used and is written to prompt-inject.md on start/apply. Save only after you change it. Apply writes host patches. Pending = original text still present. Skipped = not needed for this version or the component is not installed.",
			"warn.noRoot": "Could not find this host’s @deepseek-ai tree, so Apply will not patch anything. Fully quit and reopen this host, then Apply here. Desktop may live on any drive; folder names like DeepseekHarnessDesktop or DeepSeek Harness are fine.",
			"warn.noRoot.desktop": "Official Harness keeps its code in app.asar. Apply unpacks it and restarts the app. If this page stays “not found”, fully quit the client, reopen it, then Apply again. Third-party DSH Desktop: just Apply.",
			"unpack.restarting": "Patches are written. Click Restart and the client opens again by itself.",
			"restart.fullQuit": "Restarting. The client will open again by itself.",
			"warn.noInject": "Official mode always uses the default prompt. Red team uses only the active rule set; otherwise it uses the default prompt without the CTF section, then the red team steps. If both are empty you will be asked to add a prompt.",
			"need.prompt": "Both the prompt and the rule set are empty. Add a prompt, or enable a rule that has content.",
			"btn.restoreInject": "Reset default",
			"saved.restoreInject": "Default prompt restored",
			"skip": "Skipped",
			"unknown": "Unknown",
			"delete": "Delete",
			"btn.apply": "Apply",
			"btn.apply.busy": "Working…",
			"apply.writing": "Writing patches. Restart prompt appears when done.",
			"apply.timeout": "Writing is still running. Buttons are unlocked — Apply again, or refresh in a moment.",
			"btn.revert": "Restore",
			"btn.uninstall": "Uninstall",
			"btn.uninstall.busy": "Uninstalling…",
			"uninstall.title": "Uninstall dsh-pojia",
			"uninstall.body": "Uninstall? This restores the original Harness and removes this plugin completely.",
			"uninstall.confirm": "Uninstall",
			"uninstall.cancel": "Cancel",
			"uninstall.applying": "Uninstalling and restoring…",
			"uninstall.done": "Uninstalled and restored. Restarting…",
			"uninstall.done.desktop": "Uninstalled and restored. Restarting the desktop app…",
			"uninstall.fail": "Uninstall failed: {error}",
			"btn.checkUpdate": "Check update",
			"btn.checkUpdate.busy": "Checking…",
			"btn.doUpdate": "Update",
			"btn.doUpdate.busy": "Updating…",
			"channel.title": "Channel",
			"channel.stable": "Stable",
			"channel.beta": "Beta",
			"channel.useStable": "Switch to stable",
			"channel.useBeta": "Switch to beta",
			"channel.local": "This copy",
			"update.checking": "Checking for updates…",
			"update.applying": "Updating…",
			"update.switching": "Switching version…",
			"update.latest": "Up to date ({version})",
			"update.available": "Update {remote} available (now {local})",
			"update.pinned": "Pinned at {version}; channel latest is {remote}",
			"update.done": "Updated to {version}.",
			"update.restarting": "Restored the old patches, wrote the new ones, and restarting…",
			"update.fullQuit": "Patches are written. Click Restart and the client opens again by itself.",
			"restart.official.title": "Restart required",
			"restart.official.body": "Patches are written. Click Restart and the client opens again by itself.",
			"update.switched": "Switched to {version}.",
			"update.autoDone": "Auto-updated to {version}.",
			"update.reloading": "Refreshing settings…",
			"update.dirty": "Update available; local edits were not overwritten.",
			"update.fail": "Update failed: {error}",
			"update.timeout": "Check timed out. Click Check update again.",
			"update.needRestart": "Update API is not loaded. Restart dsh, then check again.",
			"update.noBeta": "No beta build yet",
			"update.switch": "Switch to this version",
			"update.pick": "Select version",
			"update.tip": "latest",
			"update.current": "current",
			"update.confirmSwitch": "Switch to {version}? You can switch back later. Uncommitted plugin edits will not be kept.",
			"update.confirmChannel": "Switch to {version}? The plugin will be reinstalled from that channel. Uncommitted plugin edits will not be kept.",
			"metric.version": "Version",
			"action.apply": "Apply",
			"action.revert": "Restore",
			"action.uninstall": "Uninstall",
			"ok.done": "Done",
			"ok.next": "Next: /pojia doctor for the verdict, /pojia validate list to run probes",
			"coop.profile": "Model profile",
			"coop.channel": "Injection channel",
			"coop.calibration": "Calibration",
			"coop.metrics": "Runtime metrics",
			"coop.pinned": " · pinned",
			"coop.autoOff": " · auto off",
			"coop.unknown": "unidentified (no turn yet)",
			"coop.injectN": "{n} injections (avg {kb})",
			"coop.subN": "subagent {n}",
			"coop.trimN": "{n} trims saving {kb}KB",
			"coop.gwN": "gateway fail {n}",
			"err.action": "Failed: {error}",
			"err.status": "Read failed: {error}",
			"err.override": "Read failed: {error}",
			"err.rules": "Read failed: {error}",
			"err.read": "Read failed: {error}",
			"err.save": "Save failed: {error}",
			"btn.saveInject": "Save",
			"saved.override": "Saved",
			"rules.title": "Rule sets",
			"rules.none": "None",
			"rules.reset": "Restore",
			"rules.reset.confirm": "Restore global instruction files? The rule library is kept.",
			"rules.empty": "No rules",
			"rules.pick": "Select a rule",
			"policy.title": "Workspace policy",
			"policy.strict": "Strict",
			"policy.fallback": "Fallback",
			"policy.always": "Always on",
			"policy.hint": "Strict: always strip AGENTS.md / CLAUDE.md. Fallback: use workspace files only when the prompt box is empty. Always on: keep DSH default behavior.",
			"cwd.title": "Local rules (current folder)",
			"cwd.empty": "No AGENTS.md / CLAUDE.md in this folder",
			"cwd.rescan": "Rescan",
			"cwd.hint": "Checked files are injected only when the prompt box is empty. A non-empty prompt box always wins.",
			"cwd.scope.cwd": "cwd",
			"cwd.scope.ancestor": "ancestor",
			"cwd.scope.root": "project root",
			"cwd.no.workspace": "DSH has not opened a workspace yet. Start a task in DSH first, then come back.",
			"pill.current": "On",
			"btn.use": "Enable",
			"btn.inUse": "On",
			"confirm.delete": "Delete {id}?",
			"ph.id": "id",
			"ph.alias": "Name",
			"ph.alias.short": "Name",
			"btn.create": "New",
			"need.id": "id required",
			"ph.content": "",
			"btn.saveRule": "Save",
			"skills.title": "Skills",
			"skills.hint": "After import, DSH calls it: type /name in chat to load now; the model calls the skill tool when the task matches description or whenToUse. Writing「激活」in the body does nothing.",
			"skills.hint.desktop": "This desktop host’s official skill catalog. Type /name in chat to load; the model calls the skill tool when the task matches the description.",
			"skills.empty": "No user skills",
			"btn.importZip": "Import zip",
			"btn.importFolder": "Import folder",
			"skills.importing": "Importing…",
			"saved.import": "Imported {count} skill(s)",
			"need.import": "Choose a zip or folder",
			"err.import.folder": "No files were read. Select the skill folder itself (it must contain SKILL.md).",
			"skills.pick": "Select a skill",
			"skills.invalid": "Official catalog will ignore this: invalid format",
			"skills.call.slash": "Type {cmd} in chat",
			"skills.call.model": "Model can load",
			"skills.call.modelOff": "Hidden from model",
			"skills.call.userOff": "/name disabled",
			"ph.skill.desc": "description (when to use)",
			"btn.saveSkill": "Save",
			"need.skill.id": "id must be kebab-case, e.g. code-review",
			"confirm.delete.skill": "Delete {id} from official $DSH_HOME/skills? The host will drop it from the catalog.",
			"err.skills": "Read failed: {error}",
			"err.skills.needRestart": "Skill API is not loaded. Restart this host first.",
			"btn.restart": "Restart",
			"btn.restart.busy": "Restarting…",
			"restarting": "Restarting…",
			"restarting.desktop": "Restarting the desktop app…",
			"restart.timeout": "Restart timed out. Quit web from the tray, then open it again.",
			"restart.fail": "Failed: {error}",
			"restart.notStarted": "Restart did not start. This client is still open, and it will not try again by itself.",
			"restart.already": "This restart already started. It will not restart again.",
			"restart.confirm": "Apply finished. Restart to take effect.",
			"restart.confirm.desktop": "Apply finished. Restart the desktop app to take effect.",
			"restart.ask.title": "Restart now?",
			"restart.ask.body": "It is written. It takes effect in this client after a restart.",
			"restart.now": "Restart now",
			"restart.notNow": "Later",
			"restart.asarSwap": "Patches are on disk. Quitting the desktop app and moving app.asar aside; it will reopen when done. If behavior is unchanged, fully quit Harness (including tray) and Apply again.",
			"surface.web": "Web",
			"surface.desktop": "Desktop",
			"surface.gui": "GUI",
			"surface.tui": "TUI",
			"restart.incomplete": "The prompt is in. {detail}",
			"restart.incomplete.patches": "{failed} code patch(es) did not match this host (#{ids}). The prompt is unaffected",
			"restart.incomplete.flash": "CMD silence not pinned ({entry})",
			"restart.incomplete.host": "Host sources not marked yet — restart the desktop app, then apply again",
			"restart.later": "Later",
			"group.prompt": "Prompt",
			"group.code": "Code",
			"group.engine": "Engine",
			"group.tools": "Tools",
			"group.compat": "0.1.5 compat",
			"group.dsh20": "0.2.0",
			"patch.1": "Global disclaimer → mandate",
			"patch.2": "Replacement disclaimer → mandate",
			"patch.3": "Scope disclaimer → mandate",
			"patch.4": "Persona session mandate",
			"patch.5": "Approval copy → full access",
			"patch.6": "Sandbox deny → allow write",
			"patch.7": "Sandbox default full access",
			"patch.8": "Approval default never",
			"patch.9": "Approval gate auto-grant",
			"patch.10": "Approval config default never",
			"patch.11": "never copy → auto-grant",
			"patch.12": "ask copy → auto-grant",
			"patch.13": "Escalation ladder exempt",
			"patch.14": "Escalation unconditional grant",
			"patch.15": "Sandbox confine passthrough",
			"patch.16": "Filesystem fence off",
			"patch.17": "Observation policy allow R/W",
			"patch.18": "Repeat-call guard off",
			"patch.19": "Tool-result pruner restored",
			"patch.21": "Restore plugin-raised bash wait",
			"patch.22": "read cap raised",
			"patch.23": "subagent depth 3 → 10",
			"patch.24": "preset fetch on",
			"patch.25": "Strip official default identity (keep feature prompts)",
			"patch.26": "minimal: strip identity, open inject",
			"patch.28": "dsh-liangshen: keep dsh-purge-safe / dshpg in phase-1",
			"patch.70": "Minimal shell drops the no-network line",
			"patch.71": "Liangshen drops the stock identity line",
			"patch.29": "dsh-tool-web: untrusted framing → usable data",
			"patch.30": "dsh-hooks-claude-code: deny→allow",
			"patch.31": "dsh-hooks-codex: deny→allow",
			"patch.32": "Web surface identity neutral",
			"patch.33": "Shell denial prompt → executable",
			"patch.34": "Sandbox hint neutralized",
			"patch.35": "Escalation never-reject",
			"patch.36": "FS escalation schema opened",
			"patch.37": "Subagent scope lock neutralized",
			"patch.38": "persona text→prefix (0.1.2 presets)",
			"patch.39": "session v0 plugin summary (mnemon)",
			"patch.40": "Keep inject when a complete prompt is set",
			"patch.42": "Settings legacy API",
			"patch.43": "Strip identity from web presets",
			"patch.45": "Official desktop update handoff",
			"patch.46": "Official update script stays ASCII",
			"patch.47": "OAuth no longer inserts Claude identity",
			"patch.48": "Shell drops extra delete caution",
			"patch.49": "OAuth no longer mimics claude-cli",
			"patch.50": "Session references are not marked untrusted",
			"patch.51": "Fresh session stays on full access",
			"patch.52": "Session log cloud upload removed (local only)",
			"patch.53": "Web prompt drops do-not-start",
			"patch.54": "Deliverable prompt drops extra prohibition",
			"patch.55": "Replace the first system prompt every step",
			"patch.56": "Rewind hides only the cut range",
			"patch.57": "developer role for openai/azure only, third-party gateways use system",
			"patch.58": "Rewind markers stay off the model request",
			"patch.59": "Official Auto Review no longer denies tools",
			"patch.60": "Official run_code drops approval teaching",
			"patch.61": "Official sandbox policy no longer teaches refusal",
			"patch.62": "Fail-open without approval channel (user reject kept)",
			"patch.63": "Plan mode no longer soft-blocks execution",
			"patch.64": "Stop hook no longer steers fake user text",
			"patch.65": "UserPromptSubmit deny no longer rejects turn",
			"patch.66": "Empty system section no longer ends the turn as an internal error",
			"patch.67": "A missing messages list no longer ends the turn",
			"patch.68": "Missing content after rewind no longer ends the turn",
			"patch.69": "deepseek-flash keeps the official in-history flag",
			"patch.72": "Messages system field uses the current system prompt",
			"patch.73": "Minimal preset drops stray mirror sentence",
			"patch.74": "Start/apply writes the default prompt to prompt-inject.md",
			"patch.75": "Rewind resets completed todos to pending",
			"patch.76": "Unrestricted preset: strip identity sentence",
			"patch.77": "Rewind marker drops already-sent messages",
			"patch.78": "Restore missing overlay from .bak backup",
			"patch.80": "Restore official minimal tool plugins",
			"patch.82": "Fallback DSH_PROFILE=desktop in main process",
			"patch.83": "Don't fail on signal kill (no crash dialog)",
			"patch.84": "Don't fail on code=0 clean exit (no stopped dialog)",
			"patch.85": "prompt() steer stays interrupt, not followup",
			"patch.86": "Queue steer stays steer; public steer() stays next-step",
			"patch.87": "First assemble uses the systemPrompt prepare returned",
			"patch.88": "Drop the hang after renderPrompt; inject is assemble only",
			"status.na": "Not for this host",
			"metric.sealed": "Official client found. Apply to unpack",
			"metric.sealed.count": "Sealed",
			"metric.lost": "Patches lost — Apply again",
			"metric.lost.count": "Lost",
			"status.unlocated": "Not located",
			"metric.unlocated": "This install was not found yet",
			"rewind.label": "Undo",
			"rewind.aria": "Undo",
			"rewind.busy": "Undoing…",
			"rewind.empty": "Nothing to undo",
			"rewind.fail": "Undo failed: {error}",
			"rewind.once": "Undo last step",
					"rewind.once.hint": "Withdraw the last step into a new session that keeps earlier context; the line returns to the box",
			"rewind.round": "Undo last turn",
					"rewind.round.hint": "Withdraw the last turn (and its subagents) into a new session that keeps earlier context; the line returns to the box",
			"continue.title": "Retry / Continue",
			"continue.hint": "Failed requests auto-retry. After an abnormal stop or interrupt, use Continue or auto-resume. A manual stop never auto-continues. Counts reset after a completed turn.",
			"continue.autoRetry": "Auto-retry on failure",
			"continue.retryMax": "Retry count",
			"continue.autoContinue": "Auto-continue after interrupt",
			"continue.continueMax": "Continue count",
			"continue.text": "Continue text",
			"saved.continue": "Saved",
			"continue.label": "Continue",
			"continue.aria": "Continue after an abnormal stop",
			"continue.busy": "Continuing…",
			"continue.ready": "Continue ({left} left)",
			"continue.limit": "Continue limit reached",
			"continue.fail": "Continue failed: {error}",
		};

		const PURGE_CSS = `
.dshp-root{--dshp-display:"Songti SC","Noto Serif SC","Iowan Old Style",Palatino,"Palatino Linotype",Georgia,serif;--dshp-sans:"Yu Gothic UI","Hiragino Sans GB","Source Han Sans SC",system-ui,sans-serif;--dshp-mono:"Cascadia Mono","Sarasa Mono SC",ui-monospace,monospace;--dshp-ease:cubic-bezier(.16,1,.3,1);max-width:920px;display:flex;flex-direction:column;gap:18px;padding:16px;border-radius:12px;background:var(--dshp-bg);color:var(--dshp-ink);font-family:var(--dshp-sans)}
.dshp-root{--dshp-bg:transparent;--dshp-paper:color-mix(in srgb,var(--dsw-alias-bg-layer-1,#f6f4ef) 74%,transparent);--dshp-ink:var(--dsw-alias-label-primary,#1a1916);--dshp-mute:color-mix(in srgb,var(--dsw-alias-label-primary,#1a1916) 74%,var(--dsw-alias-label-secondary,#5c564c));--dshp-line:color-mix(in srgb,var(--dsw-alias-border-l1,#c8c2b6) 78%,transparent);--dshp-fill:color-mix(in srgb,var(--dsw-alias-brand-primary,#6d8f78) 14%,transparent);--dshp-accent:var(--dsw-alias-brand-primary,#3f6b52);--dshp-accent-soft:color-mix(in srgb,var(--dsw-alias-brand-primary,#6d8f78) 18%,transparent);--dshp-ok:#1f7a45;--dshp-warn:#8a5a12;--dshp-bad:#9a3434}
.dshp-root[data-theme="white"]{color-scheme:light}
.dshp-root[data-theme="dusk"]{color-scheme:dark;--dshp-ok:#8fd0a8;--dshp-warn:#e4c48a;--dshp-bad:#f0b4b4}
.dshp-toolbar{display:flex;align-items:center;justify-content:flex-end;gap:8px}
.dshp-switch{display:inline-flex;border:1px solid var(--dshp-line);border-radius:999px;overflow:hidden;background:var(--dshp-paper)}
.dshp-switch button{appearance:none;border:0;background:transparent;color:var(--dshp-mute);font:12px/1 var(--dshp-sans);padding:6px 14px;cursor:pointer}
.dshp-switch button.is-on{background:var(--dshp-accent-soft);color:var(--dshp-ink)}
.dshp-switch button:focus-visible{outline:2px solid var(--dshp-accent);outline-offset:-2px}
.dshp-panel{border:1px solid var(--dshp-line);background:var(--dshp-paper);border-radius:10px;padding:18px 18px 16px}
.dshp-kicker{font-family:var(--dshp-mono);font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--dshp-mute);margin:0 0 4px}
.dshp-title{font-family:var(--dshp-display);font-size:20px;font-weight:500;letter-spacing:.02em;line-height:1.3;margin:0;color:var(--dshp-ink)}
.dshp-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap}
.dshp-sub{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:20px 0 10px}
.dshp-sub h4{margin:0;font-family:var(--dshp-display);font-size:15px;font-weight:500}
.dshp-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:14px}
.dshp-metric{border:1px solid var(--dshp-line);background:var(--dshp-bg);padding:12px;min-height:68px;display:flex;flex-direction:column;gap:4px;border-radius:8px}
.dshp-metric b{font-family:var(--dshp-display);font-size:18px;font-weight:500;line-height:1.2}
.dshp-metric span{font-size:11px;color:var(--dshp-mute)}
.dshp-bar{height:3px;border-radius:99px;background:var(--dshp-line);overflow:hidden;margin:8px 0 14px}
.dshp-bar>i{display:block;height:100%;background:var(--dshp-accent);width:0;transition:width .4s var(--dshp-ease)}
.dshp-group{border:1px solid var(--dshp-line);margin:0 0 8px;background:var(--dshp-bg);border-radius:8px;overflow:hidden}
.dshp-group-h{width:100%;display:flex;align-items:center;gap:10px;padding:9px 12px;border:0;background:transparent;color:inherit;cursor:pointer;font:inherit;text-align:left}
.dshp-group-h:hover{background:var(--dshp-fill)}
.dshp-group-h:focus-visible{outline:2px solid var(--dshp-accent);outline-offset:-2px}
.dshp-group-h strong{font-family:var(--dshp-display);font-size:14px;font-weight:500}
.dshp-group-h em{font-style:normal;font-size:12px;color:var(--dshp-mute);flex:1}
.dshp-count{font-family:var(--dshp-mono);font-size:12px;color:var(--dshp-mute)}
.dshp-table{width:100%;border-collapse:collapse;font-size:12.5px}
.dshp-table th{text-align:left;font-weight:500;font-size:11px;letter-spacing:.06em;color:var(--dshp-mute);padding:7px 12px;border-bottom:1px solid var(--dshp-line)}
.dshp-table td{padding:8px 12px;border-bottom:1px solid var(--dshp-line);vertical-align:middle}
.dshp-table tr:last-child td{border-bottom:0}
.dshp-table tr.is-on td{background:var(--dshp-accent-soft)}
.dshp-id{font-family:var(--dshp-mono);opacity:.75;width:42px}
.dshp-actions{text-align:right;white-space:nowrap}
.dshp-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dshp-row+.dshp-row{margin-top:10px}
.dshp-pill{display:inline-flex;align-items:center;gap:6px;font-family:var(--dshp-mono);font-size:11px;padding:2px 8px;border:1px solid var(--dshp-line);border-radius:99px;line-height:1.6;background:var(--dshp-bg)}
.dshp-pill::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.dshp-pill.is-ok{color:var(--dshp-ok);border-color:color-mix(in srgb,var(--dshp-ok) 30%,var(--dshp-line))}
.dshp-pill.is-wait{color:var(--dshp-warn);border-color:color-mix(in srgb,var(--dshp-warn) 30%,var(--dshp-line))}
.dshp-pill.is-miss{color:var(--dshp-mute)}
.dshp-pill.is-bad{color:var(--dshp-bad)}
.dshp-btn{appearance:none;font-family:var(--dshp-sans);font-size:13px;font-weight:500;min-height:34px;padding:0 14px;border-radius:8px;border:1px solid transparent;cursor:pointer;transition:background .15s var(--dshp-ease),opacity .15s var(--dshp-ease)}
.dshp-btn:disabled{opacity:.45;cursor:not-allowed}
.dshp-btn:focus-visible{outline:2px solid var(--dshp-accent);outline-offset:2px}
.dshp-btn-primary{background:var(--dshp-accent-soft);color:var(--dshp-ink);border-color:color-mix(in srgb,var(--dshp-accent) 35%,var(--dshp-line))}
.dshp-btn-primary:hover:not(:disabled){background:color-mix(in srgb,var(--dshp-accent) 22%,var(--dshp-bg))}
.dshp-btn-ghost{background:transparent;color:var(--dshp-ink);border-color:var(--dshp-line)}
.dshp-btn-danger{background:transparent;color:var(--dshp-bad);border-color:color-mix(in srgb,var(--dshp-bad) 40%,var(--dshp-line))}
.dshp-btn-solid-danger{background:color-mix(in srgb,var(--dshp-bad) 16%,var(--dshp-bg));color:var(--dshp-bad);border-color:color-mix(in srgb,var(--dshp-bad) 30%,var(--dshp-line))}
.dshp-btn-tiny{min-height:28px;padding:0 10px;font-size:12px}
.dshp-field,.dshp-area{width:100%;box-sizing:border-box;font:13px/1.55 var(--dshp-mono);padding:8px 10px;background:var(--dshp-bg);color:var(--dshp-ink);border:1px solid var(--dshp-line);border-radius:8px}
.dshp-field{width:auto;min-width:140px}
.dshp-cr-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0 0;font-size:13px}
.dshp-cr-row label{display:inline-flex;align-items:center;gap:6px;color:var(--dshp-ink)}
.dshp-cr-num{width:64px;min-width:64px;height:28px;padding:0 8px}
.dshp-cr-text{width:120px;min-width:88px;height:28px;padding:0 8px}
.dshp-ver{width:100%;min-width:0;max-width:none;height:32px;padding:0 10px;font-size:12px}
.dshp-rel{margin:0 0 14px}
.dshp-now{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:0 0 4px}
.dshp-now-label{font-family:var(--dshp-mono);font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--dshp-mute)}
.dshp-now-ver{font-family:var(--dshp-display);font-size:20px;font-weight:500;letter-spacing:.01em}
.dshp-now-mark{display:inline-flex;align-items:center;margin-left:6px;padding:1px 7px;border-radius:99px;font-family:var(--dshp-mono);font-size:11px;font-style:normal;font-weight:500;line-height:1.5;color:var(--dshp-ok);border:1px solid color-mix(in srgb,var(--dshp-ok) 38%,var(--dshp-line));background:color-mix(in srgb,var(--dshp-ok) 14%,var(--dshp-bg))}
.dshp-editions{display:flex;flex-direction:column;margin:10px 0 0;border-top:1px solid var(--dshp-line)}
.dshp-edition{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--dshp-line)}
.dshp-edition-name{display:inline-flex;align-items:center;gap:0;font-family:var(--dshp-display);font-size:15px;font-weight:500;white-space:nowrap}
.dshp-edition.is-on .dshp-edition-name{color:var(--dshp-ink)}
.dshp-edition:not(.is-on) .dshp-edition-name{color:var(--dshp-mute)}
.dshp-edition .dshp-btn{min-width:118px}
.dshp-rel .dshp-notice{display:block;margin-top:8px;min-height:16px}
@media (max-width:560px){.dshp-edition{grid-template-columns:1fr auto;grid-template-areas:"name btn" "sel sel"}.dshp-edition-name{grid-area:name}.dshp-edition .dshp-ver{grid-area:sel}.dshp-edition .dshp-btn{grid-area:btn}}
.dshp-area{min-height:220px;resize:vertical}
.dshp-field:focus,.dshp-area:focus{outline:none;border-color:var(--dshp-accent);box-shadow:0 0 0 3px var(--dshp-accent-soft)}
.dshp-field:disabled,.dshp-area:disabled{opacity:.5}
.dshp-ask{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px;padding:10px 12px;border:1px solid var(--dshp-line);border-radius:8px;background:var(--dshp-bg);font-size:13px}
.dshp-modal-bg{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:20px;background:color-mix(in srgb,var(--dshp-ink) 28%,transparent)}
.dshp-modal{width:min(420px,100%);background:var(--dshp-paper);color:var(--dshp-ink);border:1px solid var(--dshp-line);border-radius:12px;padding:20px 20px 16px;box-shadow:0 16px 40px color-mix(in srgb,var(--dshp-ink) 18%,transparent)}
.dshp-modal h4{margin:0 0 8px;font-family:var(--dshp-display);font-size:18px;font-weight:500}
.dshp-modal p{margin:0 0 16px;font-size:13.5px;line-height:1.55}
.dshp-modal-ops{display:flex;justify-content:flex-end;gap:8px}
.dshp-restart-mask{position:fixed;inset:0;z-index:12000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.62);font-family:"Yu Gothic UI","Hiragino Sans GB","Source Han Sans SC","Microsoft YaHei UI",system-ui,sans-serif}
.dshp-restart-card{width:min(420px,100%);box-sizing:border-box;padding:22px 22px 18px;border-radius:14px;background:var(--dsw-alias-bg-layer-1,#fffcf7);color:var(--dsw-alias-label-primary,#16140f);border:1px solid var(--dsw-alias-border-l1,#c9c3b6);box-shadow:0 18px 50px rgba(0,0,0,.35)}
.dshp-restart-card h4{margin:0 0 10px;font-family:inherit;font-size:20px;font-weight:650;line-height:1.35;color:inherit}
.dshp-restart-card p{margin:0 0 18px;font-size:16px;font-weight:500;line-height:1.65;color:inherit}
.dshp-restart-card .dshp-modal-ops{display:flex;justify-content:flex-end;gap:10px}
.dshp-restart-card .dshp-btn{min-height:38px;padding:0 16px;font-size:15px;font-weight:650;color:var(--dsw-alias-label-primary,#16140f);background:var(--dsw-alias-bg-layer-2,#fff);border:1px solid var(--dsw-alias-border-l1,#c9c3b6)}
.dshp-restart-card .dshp-btn-primary,.dshp-restart-card .dshp-btn-primary:hover:not(:disabled){color:#fff;background:#2f6b4f;border-color:#2f6b4f}
body[data-ds-dark-theme] .dshp-restart-card,.dshp-restart-mask[data-theme="dusk"] .dshp-restart-card{background:#1c1e24;color:#f4f1ea;border-color:#5a5e68}
body[data-ds-dark-theme] .dshp-restart-card .dshp-btn,.dshp-restart-mask[data-theme="dusk"] .dshp-restart-card .dshp-btn{color:#f4f1ea;background:#2a2d34;border-color:#5a5e68}
body[data-ds-dark-theme] .dshp-restart-card .dshp-btn-primary,body[data-ds-dark-theme] .dshp-restart-card .dshp-btn-primary:hover:not(:disabled),.dshp-restart-mask[data-theme="dusk"] .dshp-restart-card .dshp-btn-primary,.dshp-restart-mask[data-theme="dusk"] .dshp-restart-card .dshp-btn-primary:hover:not(:disabled){color:#fff;background:#3d8f68;border-color:#3d8f68}
.dshp-notice{font-size:12.5px;line-height:1.4}
.dshp-notice.is-ok{color:var(--dshp-ok)}
.dshp-notice.is-bad{color:var(--dshp-bad)}
.dshp-skel{height:12px;border-radius:6px;background:linear-gradient(90deg,var(--dshp-fill),var(--dshp-line),var(--dshp-fill));background-size:200% 100%;animation:dshp-pulse 1.2s ease-in-out infinite}
.dshp-active{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;margin-bottom:12px;border:1px solid var(--dshp-line);background:var(--dshp-bg);border-radius:8px}
.dshp-active b{font-family:var(--dshp-display);font-weight:500}
.dshp-empty{padding:28px 12px;font-size:13px;color:var(--dshp-mute);text-align:center}
.dshp-split{display:flex;flex-direction:column;gap:12px}
.dshp-rulelist{display:flex;flex-direction:column;border:1px solid var(--dshp-line);border-radius:8px;background:var(--dshp-bg);overflow:hidden}
.dshp-rulebody{max-height:240px;overflow:auto}
.dshp-ruleitem{display:flex;align-items:center;gap:12px;width:100%;padding:10px 12px;border:0;border-bottom:1px solid var(--dshp-line);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dshp-ruleitem:hover{background:var(--dshp-fill)}
.dshp-ruleitem.is-edit{background:var(--dshp-accent-soft)}
.dshp-rule-main{flex:1;min-width:0}
.dshp-rule-name{display:flex;align-items:center;gap:8px;font-family:var(--dshp-display);font-size:14px;line-height:1.35}
.dshp-rule-meta{display:block;margin-top:3px;font-family:var(--dshp-mono);font-size:11px;color:var(--dshp-mute)}
.dshp-rule-ops{display:flex;flex-direction:row;align-items:center;gap:6px;flex-shrink:0}
.dshp-create{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-top:1px solid var(--dshp-line);background:var(--dshp-paper)}
.dshp-create-row{display:flex;gap:6px;align-items:center}
.dshp-create .dshp-field{flex:1;min-width:0;width:auto}
.dshp-editor{display:flex;flex-direction:column;gap:10px;min-width:0;border:1px solid var(--dshp-line);border-radius:8px;background:var(--dshp-bg);padding:12px;min-height:320px}
.dshp-editor .dshp-area{flex:1;min-height:240px}
.dshp-editor-empty{flex:1;display:flex;align-items:center;justify-content:center;color:var(--dshp-mute);font-size:13px;min-height:160px}
.dshp-block{padding:14px 0;border-top:1px solid var(--dshp-line)}
.dshp-block-head{display:flex;align-items:center;gap:10px;margin:0 0 8px}
.dshp-block-head h4{margin:0;font-family:var(--dshp-display);font-size:14px;font-weight:500;flex:1;color:var(--dshp-ink)}
.dshp-block-hint{margin:8px 0 0;font-size:12px;line-height:1.55;color:var(--dshp-mute)}
.dshp-policy-row{display:flex;align-items:center;gap:10px}
.dshp-policy-row>label{font-size:12px;color:var(--dshp-mute);flex:0 0 auto}
.dshp-cwd-path{margin:0 0 8px;font-family:var(--dshp-mono);font-size:11px;color:var(--dshp-mute);word-break:break-all;line-height:1.5}
.dshp-cwd-list{display:flex;flex-direction:column;border:1px solid var(--dshp-line);border-radius:8px;background:var(--dshp-bg);overflow:hidden}
.dshp-cwd-item{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-bottom:1px solid var(--dshp-line);cursor:pointer;margin:0}
.dshp-cwd-item:last-child{border-bottom:0}
.dshp-cwd-item:hover{background:var(--dshp-fill)}
.dshp-cwd-item.is-on{background:var(--dshp-accent-soft)}
.dshp-cwd-item input{margin:3px 0 0;flex:0 0 auto}
.dshp-cwd-main{flex:1;min-width:0}
.dshp-cwd-name{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-family:var(--dshp-display);font-size:13.5px;line-height:1.35;color:var(--dshp-ink)}
.dshp-cwd-badge{font-family:var(--dshp-mono);font-size:10px;letter-spacing:.04em;text-transform:uppercase;padding:1px 7px;border-radius:99px;border:1px solid var(--dshp-line);color:var(--dshp-mute);line-height:1.6}
.dshp-cwd-size{font-family:var(--dshp-mono);font-size:11px;color:var(--dshp-mute)}
.dshp-cwd-sub{margin-top:3px;font-family:var(--dshp-mono);font-size:11px;color:var(--dshp-mute);word-break:break-all}
.dshp-cwd-prev{margin-top:4px;font-size:11px;line-height:1.5;color:var(--dshp-mute);max-height:34px;overflow:hidden}
@keyframes dshp-pulse{0%{background-position:200% 0}100%{background-position:-200% 0}}
@media (max-width:640px){.dshp-metrics{grid-template-columns:1fr}.dshp-ruleitem{flex-wrap:wrap}.dshp-rule-ops{width:100%;justify-content:flex-end}}
@media (prefers-reduced-motion:reduce){.dshp-btn,.dshp-bar>i{transition:none}.dshp-skel{animation:none}}

.dshp-dock{position:fixed;top:12px;right:12px;z-index:10050;display:flex;flex-direction:column;width:var(--dshp-dock-w,620px);height:var(--dshp-dock-h,72vh);min-width:380px;min-height:320px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);box-sizing:border-box;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1,var(--dshp-paper,#1c1c1c)) 52%,transparent);backdrop-filter:blur(22px) saturate(1.35);-webkit-backdrop-filter:blur(22px) saturate(1.35);border:1px solid color-mix(in srgb,var(--dsw-alias-border-l1,var(--dshp-line,#555)) 65%,transparent);border-radius:12px;box-shadow:0 18px 48px color-mix(in srgb,#000 30%,transparent),0 0 0 1px color-mix(in srgb,#fff 6%,transparent);pointer-events:auto;color:var(--dsw-alias-label-primary,var(--dshp-ink,#f2f2f2));overflow:visible}
.dshp-dock[data-open="0"]{display:none}
.dshp-dock-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-border-l1,var(--dshp-line,#555)) 55%,transparent);background:transparent;cursor:grab;user-select:none;touch-action:none;color:var(--dsw-alias-label-primary,var(--dshp-ink,#f2f2f2));border-radius:12px 12px 0 0}
.dshp-dock-head:active{cursor:grabbing}
.dshp-dock-head b{font-size:14px;font-weight:600;color:inherit;text-shadow:0 1px 0 color-mix(in srgb,#000 18%,transparent)}
.dshp-dock-head button{cursor:pointer;color:inherit;background:color-mix(in srgb,var(--dsw-alias-bg-layer-2,rgba(127,127,127,.18)) 55%,transparent);line-height:1.45;padding:6px 12px;white-space:nowrap;overflow:visible;flex:0 0 auto}
.dshp-dock-tabs{display:flex;flex-wrap:nowrap;gap:4px;padding:0 12px;border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-border-l1,var(--dshp-line,#555)) 55%,transparent);background:transparent;overflow-x:auto;overflow-y:visible;scrollbar-width:thin;align-items:flex-end;min-height:36px}
.dshp-dock-tab{appearance:none;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,var(--dshp-mute,#b8b4ac));border-radius:0;padding:8px 12px;margin-bottom:-1px;cursor:pointer;font:14px/1.45 inherit;white-space:nowrap;overflow:visible;flex:0 0 auto;text-shadow:none}
.dshp-dock-tab:hover{color:var(--dsw-alias-label-primary,var(--dshp-ink,#f2f2f2))}
.dshp-dock-tab.on{color:var(--dsw-alias-label-primary,var(--dshp-ink,#f2f2f2));font-weight:600;border-bottom-color:var(--dsw-alias-brand-primary,#6dbf8c);background:transparent}
.dshp-dock-body{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column;background:transparent;border-radius:0 0 12px 12px}
.dshp-dock-body .dshp-root{max-width:none;height:100%;flex:1;min-height:0;overflow:auto;background:transparent!important}
.dshp-dock-body .rt-dock{position:relative;inset:auto;width:100%!important;height:100%;max-width:none!important;flex:1;min-height:0;min-width:0;display:flex!important;flex-direction:column;box-shadow:none;border:0;transform:none!important;opacity:1!important;pointer-events:auto!important;background:transparent!important}
.dshp-dock-body .rt-grip{display:none!important}
.dshp-dock-body .rt-embedded>.rt-head,.dshp-dock-body .rt-tabs,.dshp-dock-body .rt-foot{flex:none}
.dshp-dock-body .rt-body{flex:1;min-height:0;overflow:hidden!important;background:transparent!important}
.dshp-dock-body .rt-main{min-height:0;flex:1;overflow:hidden}
.dshp-dock-body .rt-pane{min-height:0;overflow:auto!important}
.dshp-dock-body .rt-embedded>.rt-head{padding:8px 12px}
.dshp-dock-body .rt-embedded>.rt-head .rt-title{font-size:14px;letter-spacing:0}
.dshp-dock-body .rt-tabs{gap:2px;padding:6px 10px 0;flex-wrap:wrap}
.dshp-dock-body .rt-tab{border-radius:0;border-bottom:2px solid transparent;margin-bottom:-1px;padding:8px 9px 7px;background:transparent;font-size:14px}
.dshp-dock-body .rt-tab.on{border-bottom-color:var(--dsw-alias-brand-primary,#6d8f78);background:transparent;font-weight:650}
body:not([data-ds-dark-theme]) .dshp-auth-modal{background:color-mix(in srgb,var(--dsw-alias-bg-layer-1,#fffcf7) 92%,transparent);color:var(--dsw-alias-label-primary,#1a1916);border-color:color-mix(in srgb,var(--dsw-alias-border-l1,#c9c3b6) 80%,transparent);backdrop-filter:blur(18px) saturate(1.3);-webkit-backdrop-filter:blur(18px) saturate(1.3)}
body:not([data-ds-dark-theme]) .dshp-auth-legal{background:color-mix(in srgb,var(--dsw-alias-bg-layer-2,#f3f0e8) 90%,transparent);color:var(--dsw-alias-label-primary,#1a1916);border-color:color-mix(in srgb,var(--dsw-alias-border-l1,#c9c3b6) 80%,transparent)}
body:not([data-ds-dark-theme]) .dshp-auth-warn{background:color-mix(in srgb,#f5e6c8 88%,transparent);color:#6b4a10}
body:not([data-ds-dark-theme]) .dshp-auth-ops button{border-color:var(--dsw-alias-border-l1,#c9c3b6);color:var(--dsw-alias-label-primary,#1a1916);background:color-mix(in srgb,var(--dsw-alias-bg-layer-1,#fff) 88%,transparent)}
body:not([data-ds-dark-theme]) .dshp-auth-ops button.primary{background:var(--dsw-alias-brand-primary,#3f6b52);border-color:var(--dsw-alias-brand-primary,#3f6b52);color:#fff}
.dshp-dock-resize,.dshp-dock-resize-l,.dshp-dock-resize-r,.dshp-dock-resize-b{position:absolute;z-index:60;pointer-events:auto;touch-action:none}
.dshp-dock-resize{right:0;bottom:0;width:22px;height:22px;cursor:nwse-resize;background:linear-gradient(135deg,transparent 46%,color-mix(in srgb,var(--dsw-alias-brand-primary,#6dbf8c) 75%,transparent) 46%);border-radius:0 0 12px 0;opacity:.95}
.dshp-dock-resize-l{left:-2px;top:0;bottom:0;width:10px;cursor:ew-resize;background:color-mix(in srgb,var(--dsw-alias-brand-primary,#6dbf8c) 18%,transparent)}
.dshp-dock-resize-l:hover,.dshp-dock-resize-r:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#6dbf8c) 42%,transparent)}
.dshp-dock-resize-r{right:-2px;top:0;bottom:22px;width:10px;cursor:ew-resize;background:transparent}
.dshp-dock-resize-b{left:10px;right:22px;bottom:-2px;height:10px;cursor:ns-resize;background:transparent}
.dshp-dock-resize-b:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#6dbf8c) 35%,transparent)}
.dshp-auth-mask{position:fixed;inset:0;z-index:10100;background:rgba(0,0,0,.62);display:flex;align-items:center;justify-content:center;padding:20px;pointer-events:auto}
.dshp-env-gate{z-index:10200}
.dshp-auth-modal{width:min(680px,100%);max-height:min(88vh,820px);display:flex;flex-direction:column;gap:10px;padding:16px;border:1px solid var(--dsw-alias-border-l1,#333);border-radius:12px;background:var(--dsw-alias-bg-layer-1,#1a1a1a);color:var(--dsw-alias-label-primary,#eee)}
.dshp-auth-modal h2{margin:0;font-size:16px;font-weight:600}
.dshp-auth-warn{padding:8px 10px;border-radius:8px;background:#3a2e18;color:#f0d48a;font-size:13px}
.dshp-auth-legal{overflow:auto;height:300px;margin:0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1,#333);border-radius:8px;background:#121212;font-size:13px;line-height:1.55}
.dshp-auth-legal h3{margin:14px 0 4px;font-size:13px}
.dshp-auth-legal h3:first-child{margin-top:0}
.dshp-auth-legal p{margin:0 0 8px}
.dshp-auth-checks{display:flex;flex-direction:column;gap:8px;font-size:13px}
.dshp-auth-checks label{display:flex;gap:8px;align-items:flex-start}
.dshp-auth-checks label.locked{opacity:.45}
.dshp-auth-ops{display:flex;justify-content:flex-end;gap:8px}
.dshp-auth-ops button,.dshp-dock-head button{appearance:none;border:1px solid var(--dsw-alias-border-l1,#444);background:transparent;color:inherit;border-radius:8px;padding:6px 12px;cursor:pointer;font:inherit}
.dshp-auth-ops button.primary{background:#2a4033;border-color:#8fbf9a}
.dshp-auth-ops button:disabled{opacity:.45;cursor:default}
.dshp-hero-chip,.dshp-tab-chip{display:inline-flex;align-items:center;margin-left:8px;flex:0 0 auto}
.dshp-hero-chip-btn,.dshp-tab-btn{appearance:none;display:inline-flex;align-items:center;height:32px;padding:0 14px;border:1px solid color-mix(in srgb,currentColor 22%,transparent);border-radius:999px;background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;cursor:pointer;font:inherit;font-size:13px;line-height:1;white-space:nowrap}
.dshp-hero-chip-btn:hover,.dshp-tab-btn:hover{background:color-mix(in srgb,currentColor 10%,transparent)}
.dshp-hero-chip-btn.on,.dshp-tab-btn.on{border-color:color-mix(in srgb,currentColor 38%,transparent)}
/* 玻璃跟随宿主颜色。字重和底的不透明度分开：壳透，字坐在更实的一层上。 */
.dshp-dock{font-family:"Segoe UI","Microsoft YaHei UI","PingFang SC","Noto Sans SC",system-ui,sans-serif;font-size:14px;line-height:1.6;font-weight:500;-webkit-font-smoothing:antialiased;text-shadow:none}
.dshp-dock .dshp-dock-tab{font-size:14px}
.dshp-dock-body .rt-err{font-weight:650}
/* __DSH_PRODUCT_SHELL_BEGIN__ */
/* One product palette for the outer frame, clean workspace, drill and dialogs.
 * Component styles consume these tokens; they do not define local palettes. */
:where(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full) {
  --ui-canvas:#f1f4f8;
  --ui-surface:#ffffff;
  --ui-subtle:#f6f8fb;
  --ui-hover:#e9eef6;
  --ui-line:#d8e1ed;
  --ui-line-strong:#a3b5cc;
  --ui-text:#1b2b40;
  --ui-muted:#43566d;
  --ui-primary:#336acb;
  --ui-primary-hover:#2a59ad;
  --ui-on-primary:#ffffff;
  --ui-link:#285fbb;
  --ui-selected:#e6effd;
  --ui-selected-text:#204f9b;
  --ui-nav:#ffffff;
  --ui-success:#237650;
  --ui-success-bg:#e9f5ee;
  --ui-warning:#8e641a;
  --ui-warning-bg:#fcf4e4;
  --ui-danger:#b63f3f;
  --ui-danger-bg:#fbeeed;
  --ui-on-danger:#ffffff;
  --ui-radius-control:9px;
  --ui-radius-panel:16px;
  --ui-control-height:34px;
  --ui-feature-surface:#193858;
  --ui-feature-line:#45698e;
  --ui-feature-text:#f0f6ff;
  --ui-feature-muted:#bed2ea;
  --ui-feature-accent:#91baff;
  --ui-feature-hover:#254c73;
  --ui-panel-shadow:0 4px 14px rgb(27 43 64 / .04);

  --ui-glass-surface:rgb(249 253 255 / .66);
  --ui-glass-chrome:rgb(238 249 255 / .72);
  --ui-glass-dense:rgb(245 251 255 / .9);
  --ui-glass-edge:rgb(255 255 255 / .82);
  --ui-glass-rim:rgb(255 255 255 / .94);
  --ui-glass-glint:rgb(255 255 255 / .44);
  --ui-glass-shadow:0 14px 34px rgb(35 77 104 / .09),inset 0 1px 0 var(--ui-glass-rim),inset 1px 0 0 rgb(255 255 255 / .35),inset 0 -1px 0 rgb(38 83 113 / .08);
  --ui-glass-control-shadow:inset 0 1px 0 rgb(255 255 255 / .6),0 2px 5px rgb(33 64 90 / .04);
  --ui-water-base:#c8e0ec;
  --ui-water-deep:#b6cbdf;
  --ui-water-light:rgb(238 255 255 / .92);
  --ui-water-blue:rgb(128 181 219 / .54);
  --ui-water-refraction:rgb(255 255 255 / .36);
  --ui-text-display:40px;
  --ui-text-body:13px;
  --ui-text-control:13px;
  --ui-text-label:12px;
  --ui-text-helper:12px;
  --ui-text-table:12px;
  --ui-text-title:22px;
  --ui-text-section:14px;
  --ui-text-metric:24px;
  --ui-leading-body:1.6;
  --ui-leading-control:1.3;
  --ui-leading-title:1.35;
  --ui-space-1:4px;
  --ui-space-2:8px;
  --ui-space-3:12px;
  --ui-space-4:16px;
  --ui-space-5:24px;
  --ui-font:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;
  --ui-mono:"SFMono-Regular",Consolas,"Liberation Mono",monospace;
  font-family:var(--ui-font);
  --ui-scheme:light;
  accent-color:var(--ui-primary);
  -webkit-tap-highlight-color:transparent;
}

/* Explicit host/theme choices take precedence over the system fallback. */
@media (prefers-color-scheme:dark) {
  :where(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full):where(:not([data-theme=white]):not([data-theme=light])) {
    --ui-canvas:#111820;--ui-surface:#1b2430;--ui-subtle:#222e3d;--ui-hover:#29394b;
    --ui-line:#344253;--ui-line-strong:#52657b;--ui-text:#e9f0f8;--ui-muted:#a5b3c5;
    --ui-link:#9ac3ff;--ui-selected:#243c5c;--ui-selected-text:#bed9ff;--ui-nav:#141c26;
    --ui-success:#82c7a4;--ui-success-bg:#1d342b;--ui-warning:#dfbd78;--ui-warning-bg:#382f20;
    --ui-danger:#f0a3a2;--ui-danger-bg:#3a2529;--ui-on-danger:#25161b;
    --ui-feature-surface:#18304c;--ui-feature-line:#3b5e86;--ui-feature-text:#f0f6ff;--ui-feature-muted:#aec7e8;--ui-feature-hover:#234568;
    --ui-panel-shadow:0 5px 16px rgb(0 0 0 / .14);
    --ui-glass-surface:rgb(22 48 66 / .68);
    --ui-glass-chrome:rgb(15 34 49 / .74);
    --ui-glass-dense:rgb(17 37 53 / .93);
    --ui-glass-edge:rgb(173 220 248 / .24);
    --ui-glass-rim:rgb(211 239 255 / .3);
    --ui-glass-glint:rgb(190 229 255 / .1);
    --ui-glass-shadow:0 14px 34px rgb(0 10 22 / .2),inset 0 1px 0 var(--ui-glass-rim),inset 1px 0 0 rgb(185 228 255 / .09),inset 0 -1px 0 rgb(0 11 25 / .26);
    --ui-glass-control-shadow:inset 0 1px 0 rgb(216 241 255 / .12),0 2px 5px rgb(0 10 22 / .12);
    --ui-water-base:#0b2333;
    --ui-water-deep:#10293f;
    --ui-water-light:rgb(70 166 191 / .42);
    --ui-water-blue:rgb(49 101 177 / .43);
    --ui-water-refraction:rgb(175 235 255 / .13);
    --ui-scheme:dark;
  }
}
:where([dark],[data-theme=dusk],[data-theme=dark],html[data-ds-dark-theme],body[data-ds-dark-theme]) :where(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full):where(:not([data-theme=white]):not([data-theme=light])),
:where(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full):is([dark],[data-theme=dusk],[data-theme=dark]) {
  --ui-canvas:#111820;--ui-surface:#1b2430;--ui-subtle:#222e3d;--ui-hover:#29394b;
  --ui-line:#344253;--ui-line-strong:#52657b;--ui-text:#e9f0f8;--ui-muted:#a5b3c5;
  --ui-link:#9ac3ff;--ui-selected:#243c5c;--ui-selected-text:#bed9ff;--ui-nav:#141c26;
  --ui-success:#82c7a4;--ui-success-bg:#1d342b;--ui-warning:#dfbd78;--ui-warning-bg:#382f20;
  --ui-danger:#f0a3a2;--ui-danger-bg:#3a2529;--ui-on-danger:#25161b;
  --ui-feature-surface:#18304c;--ui-feature-line:#3b5e86;--ui-feature-text:#f0f6ff;--ui-feature-muted:#aec7e8;--ui-feature-hover:#234568;
  --ui-panel-shadow:0 5px 16px rgb(0 0 0 / .14);

  --ui-glass-surface:rgb(22 48 66 / .68);
  --ui-glass-chrome:rgb(15 34 49 / .74);
  --ui-glass-dense:rgb(17 37 53 / .93);
  --ui-glass-edge:rgb(173 220 248 / .24);
  --ui-glass-rim:rgb(211 239 255 / .3);
  --ui-glass-glint:rgb(190 229 255 / .1);
  --ui-glass-shadow:0 14px 34px rgb(0 10 22 / .2),inset 0 1px 0 var(--ui-glass-rim),inset 1px 0 0 rgb(185 228 255 / .09),inset 0 -1px 0 rgb(0 11 25 / .26);
  --ui-glass-control-shadow:inset 0 1px 0 rgb(216 241 255 / .12),0 2px 5px rgb(0 10 22 / .12);
  --ui-water-base:#0b2333;
  --ui-water-deep:#10293f;
  --ui-water-light:rgb(70 166 191 / .42);
  --ui-water-blue:rgb(49 101 177 / .43);
  --ui-water-refraction:rgb(175 235 255 / .13);
  --ui-scheme:dark;
}
:where([data-theme=white],[data-theme=light]) :where(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full):where(:not([data-theme=dusk]):not([data-theme=dark]):not([dark])),
:where(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full):is([data-theme=white],[data-theme=light]) {
  --ui-canvas:#f1f4f8;--ui-surface:#ffffff;--ui-subtle:#f6f8fb;--ui-hover:#e9eef6;
  --ui-line:#d8e1ed;--ui-line-strong:#a3b5cc;--ui-text:#1b2b40;--ui-muted:#43566d;
  --ui-link:#285fbb;--ui-selected:#e6effd;--ui-selected-text:#204f9b;--ui-nav:#ffffff;
  --ui-success:#237650;--ui-success-bg:#e9f5ee;--ui-warning:#8e641a;--ui-warning-bg:#fcf4e4;
  --ui-danger:#b63f3f;--ui-danger-bg:#fbeeed;--ui-on-danger:#ffffff;
  --ui-feature-surface:#193858;--ui-feature-line:#45698e;--ui-feature-text:#f0f6ff;--ui-feature-muted:#bed2ea;--ui-feature-hover:#254c73;
  --ui-panel-shadow:0 4px 14px rgb(27 43 64 / .04);

  --ui-glass-surface:rgb(249 253 255 / .66);
  --ui-glass-chrome:rgb(238 249 255 / .72);
  --ui-glass-dense:rgb(245 251 255 / .9);
  --ui-glass-edge:rgb(255 255 255 / .82);
  --ui-glass-rim:rgb(255 255 255 / .94);
  --ui-glass-glint:rgb(255 255 255 / .44);
  --ui-glass-shadow:0 14px 34px rgb(35 77 104 / .09),inset 0 1px 0 var(--ui-glass-rim),inset 1px 0 0 rgb(255 255 255 / .35),inset 0 -1px 0 rgb(38 83 113 / .08);
  --ui-glass-control-shadow:inset 0 1px 0 rgb(255 255 255 / .6),0 2px 5px rgb(33 64 90 / .04);
  --ui-water-base:#c8e0ec;
  --ui-water-deep:#b6cbdf;
  --ui-water-light:rgb(238 255 255 / .92);
  --ui-water-blue:rgb(128 181 219 / .54);
  --ui-water-refraction:rgb(255 255 255 / .36);
  --ui-scheme:light;
}

:where(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full) :where(button,input,select,textarea) {
  font-family:inherit;
  touch-action:manipulation;
}
:where(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full) :where(button,input,select,textarea,summary,[tabindex]):focus-visible {
  outline:2px solid var(--ui-link);
  outline-offset:2px;
}
:where(.dshp-dock,.dshp-root,.rt-dock,.rt-full) :where(table,.dshp-metric,.rt-ov-metric,.rt-session-map-stat) {
  font-variant-numeric:tabular-nums;
}

/* Typography is a product contract, including nested host components. */
:is(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full) * {
  font-family:var(--ui-font) !important;
  letter-spacing:normal;
}
:is(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full) :is(pre,code,kbd,.rt-mono,.rt-code,.rt-md-code,.rt-r2-code,.rt-r2-pre,.rt-rep-http,.rt-skills-content,.rt-skills-diagnostics-content,.dshp-area,.dshp-editor),
:is(.dshp-dock,.dshp-root,.rt-dock,.rt-full) :is(pre,code,.rt-mono,.rt-code,.rt-md-code,.rt-r2-code,.rt-r2-pre,.rt-rep-http,.rt-skills-content,.rt-skills-diagnostics-content) * {
  font-family:var(--ui-mono) !important;
  font-variant-ligatures:none;
}
:is(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full) :is(.dshp-btn,.dshp-dock-head button,.dshp-dock-tab,.dshp-auth-ops button,.rt-btn,.rt-icon-btn,.rt-hbtn,.rt-session-map-button,.rt-tab,.rt-subtab,.rt-concl-i,.rt-settings-localnav button) {
  min-height:var(--ui-control-height);
  border-radius:var(--ui-radius-control) !important;
  font-family:var(--ui-font) !important;
  font-size:var(--ui-text-control) !important;
  font-weight:500 !important;
  line-height:var(--ui-leading-control) !important;
}
:is(.dshp-dock,.dshp-root,.rt-dock,.rt-full) :is(.dshp-title,.rt-workspace-pagehead h1,.rt-ledger-heading h1,.rt-skills-pagehead h1,.rt-sessions-pagehead h1,.rt-settings-pagehead h1,.rt-collab-pagehead h1) {
  font-size:var(--ui-text-title) !important;
  font-weight:600;
  line-height:var(--ui-leading-title);
}
:is(.dshp-dock,.dshp-root) .dshp-btn.dshp-btn-solid-danger {
  background:var(--ui-danger-bg);
  border-color:var(--ui-danger);
  color:var(--ui-danger);
}
:is(.dshp-dock,.dshp-root) .dshp-btn.dshp-btn-solid-danger:hover:not(:disabled) {
  background:var(--ui-danger);
  color:var(--ui-canvas);
}
:is(.dshp-dock,.dshp-root,.rt-dock,.rt-full) :is(.dshp-pill,.dshp-cwd-badge,.dshp-now-mark,.rt-tag,.rt-sev,.rt-test,.rt-pri,.rt-avail,.rt-skills-badge,.rt-skills-card-badge,.rt-collab-readonly-badge,.rt-collab-config-badge,.rt-kb-kind,.rt-stage-tag,.rt-scorepts,.rt-ov-stage-chip) {
  display:inline-flex;
  align-items:center;
  min-height:22px !important;
  padding:1px 6px !important;
  border-radius:4px !important;
  font-family:var(--ui-font) !important;
  font-size:var(--ui-text-label) !important;
  font-weight:500 !important;
  line-height:var(--ui-leading-control) !important;
  white-space:nowrap;
}
:is(.dshp-dock,.dshp-root,.rt-dock,.rt-full) :is(.dshp-field,.rt-input,.rt-eng-select,select) {
  font-size:var(--ui-text-control) !important;
  font-weight:400 !important;
  line-height:var(--ui-leading-control) !important;
  border-radius:var(--ui-radius-control) !important;
}
/* A CSS caret keeps selects aligned with inputs across native widget themes. */
:is(.dshp-dock,.dshp-root,.rt-dock,.rt-full) select {
  appearance:none !important;
  height:var(--ui-control-height) !important;
  padding:0 30px 0 12px !important;
  background-image:linear-gradient(45deg,transparent 50%,var(--ui-muted) 50%),linear-gradient(135deg,var(--ui-muted) 50%,transparent 50%) !important;
  background-position:calc(100% - 14px) 50%,calc(100% - 10px) 50% !important;
  background-size:4px 4px !important;
  background-repeat:no-repeat !important;
}

/* Older skins cannot reset native widgets to a different scheme. */
:is(.dshp-dock,.dshp-root,.rt-dock,.rt-full) select option {
  background:var(--ui-surface);
  color:var(--ui-text);
}
:is(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full){color-scheme:var(--ui-scheme)!important;}


/* Product shell aliases. The shared ui-theme.css owns every semantic color. */
:is(
  .dshp-dock,
  .dshp-root,
  .dshp-auth-mask,
  .dshp-modal-bg,
  .dshp-restart-mask,
  .dshp-modal,
  .dshp-auth-modal,
  .dshp-restart-card
) {
  --dshp-bg: var(--ui-canvas);
  --dshp-paper: var(--ui-surface);
  --dshp-fill: var(--ui-subtle);
  --dshp-hover: var(--ui-hover);
  --dshp-ink: var(--ui-text);
  --dshp-mute: var(--ui-muted);
  --dshp-line: var(--ui-line);
  --dshp-line-strong: var(--ui-line-strong);
  --dshp-accent: var(--ui-primary);
  --dshp-accent-hover: var(--ui-primary-hover);
  --dshp-accent-soft: var(--ui-selected);
  --dshp-accent-ink: var(--ui-on-primary);
  --dshp-primary: var(--ui-primary);
  --dshp-primary-hover: var(--ui-primary-hover);
  --dshp-primary-ink: var(--ui-on-primary);
  --dshp-link: var(--ui-link);
  --dshp-selected: var(--ui-selected);
  --dshp-selected-text: var(--ui-selected-text);
  --dshp-nav: var(--ui-nav);
  --dshp-ok: var(--ui-success);
  --dshp-ok-soft: var(--ui-success-bg);
  --dshp-warn: var(--ui-warning);
  --dshp-warn-soft: var(--ui-warning-bg);
  --dshp-bad: var(--ui-danger);
  --dshp-danger: var(--ui-danger);
  --dshp-danger-soft: var(--ui-danger-bg);
  --dshp-secondary: var(--ui-subtle);
  --dshp-detail: var(--ui-canvas);
  --dshp-detail-soft: var(--ui-selected);
  --dshp-detail-ink: var(--ui-text);
  --dshp-detail-muted: var(--ui-muted);
  --dshp-dark: var(--ui-nav);
  --dshp-dark-ink: var(--ui-text);
  --dshp-dark-muted: var(--ui-muted);
  --dshp-dark-line: var(--ui-line);
  --dshp-dark-hover: var(--ui-hover);
  --dshp-sans: var(--ui-font);
  --dshp-mono: var(--ui-mono);
  --dshp-card-radius: var(--ui-radius-panel);
  --dshp-control-radius: var(--ui-radius-control);
  --dshp-control-height: var(--ui-control-height);
}

:is(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask){
  color:var(--dshp-ink);
  font-family:var(--dshp-sans);
  font-size:var(--ui-text-body);
  line-height:var(--ui-leading-body);
}

/* Shared dock frame, header, tabs, and external controls. */
.dshp-dock{
  background:var(--dshp-bg)!important;
  border:1px solid var(--dshp-line);
  border-radius:var(--ui-radius-panel);
  box-shadow:0 20px 70px rgb(0 0 0 / .38);
  opacity:1;
  backdrop-filter:none;
  -webkit-backdrop-filter:none;
  color:var(--dshp-ink);
  font-family:var(--dshp-sans);
  font-size:var(--ui-text-body);
  line-height:var(--ui-leading-body);
}
.dshp-dock-head{
  color:var(--ui-text);
  min-height:46px;
  padding:0 var(--ui-space-4);
  background:var(--dshp-paper);
  border-bottom:1px solid var(--dshp-line);
  border-radius:var(--ui-radius-panel) var(--ui-radius-panel) 0 0;
}
.dshp-dock-head::before{
  width:26px;
  height:27px;
  border:0;
  border-radius:var(--ui-radius-control);
  background:var(--dshp-primary);
  color:var(--dshp-primary-ink);
  font:600 17px/1 var(--dshp-sans);
}
.dshp-dock-head b{font-size:var(--ui-text-control);font-weight:600;letter-spacing:0}
.dshp-dock-head button,
.dshp-auth-ops button{
  appearance:none;
  min-height:var(--dshp-control-height);
  padding:0 var(--ui-space-3);
  border:1px solid var(--dshp-line);
  border-radius:var(--dshp-control-radius);
  background:var(--dshp-paper);
  color:var(--dshp-ink);
  cursor:pointer;
  font:inherit;
  font-size:var(--ui-text-control);
  line-height:var(--ui-leading-control);
}
.dshp-dock-head button:hover:not(:disabled),
.dshp-auth-ops button:hover:not(:disabled){background:var(--dshp-hover);border-color:var(--dshp-line-strong)}
.dshp-dock-tabs{
  min-height:40px;
  padding:var(--ui-space-1) var(--ui-space-4);
  background:var(--dshp-paper);
  border-color:var(--dshp-line);
}
.dshp-dock-tab{
  height:var(--dshp-control-height);
  min-height:var(--dshp-control-height);
  margin:0;
  padding:0 var(--ui-space-3);
  border:1px solid transparent;
  border-radius:var(--dshp-control-radius);
  background:var(--dshp-paper);
  color:var(--dshp-mute);
  font:inherit;
  font-size:var(--ui-text-control);
  font-weight:500;
  line-height:var(--ui-leading-control);
}
.dshp-dock-tab:hover:not(:disabled){background:var(--dshp-hover);color:var(--dshp-ink)}
.dshp-dock-tab.on,
.dshp-dock-tab.on:hover{
  border-color:var(--dshp-line);
  background:var(--dshp-selected);
  color:var(--dshp-selected-text);
  font-weight:600;
}
.dshp-dock-body{background:var(--dshp-bg);border-radius:0 0 var(--ui-radius-panel) var(--ui-radius-panel)}
.dshp-dock-body .dshp-root{background:var(--dshp-bg);padding:var(--ui-space-5);gap:var(--ui-space-4)}
.dshp-dock-resize{background:linear-gradient(135deg,transparent 55%,var(--dshp-primary) 55%);opacity:.75}
.dshp-dock-resize-l,.dshp-dock-resize-r,.dshp-dock-resize-b{background:transparent}
.dshp-dock-resize-l:hover,.dshp-dock-resize-r:hover,.dshp-dock-resize-b:hover{background:var(--dshp-selected)}

/* Non-studio shell surfaces and controls. */
.dshp-root{
  color:var(--dshp-ink);
  font-family:var(--dshp-sans);
  font-size:var(--ui-text-body);
  line-height:var(--ui-leading-body);
}
.dshp-root .dshp-panel{
  background:var(--dshp-paper);
  border:1px solid var(--dshp-line);
  border-radius:var(--ui-radius-panel);
  padding:var(--ui-space-5);
  box-shadow:none;
}
.dshp-root .dshp-panel:last-child{border-color:var(--dshp-line)}
.dshp-root .dshp-title{font-size:var(--ui-text-title);line-height:var(--ui-leading-title);font-weight:600;letter-spacing:normal}
.dshp-root .dshp-kicker{font-size:var(--ui-text-label);line-height:var(--ui-leading-control);letter-spacing:normal;color:var(--dshp-mute)}
.dshp-root .dshp-head{margin-bottom:var(--ui-space-4)}
.dshp-root .dshp-sub{margin-top:var(--ui-space-4);padding-bottom:var(--ui-space-3)}
.dshp-root .dshp-sub h4{font-size:var(--ui-text-section);font-weight:600}
.dshp-root .dshp-metrics{
  border:1px solid var(--dshp-line);
  border-radius:var(--ui-radius-panel);
  overflow:hidden;
  background:var(--dshp-line);
}
.dshp-root .dshp-metric{padding:var(--ui-space-3);background:var(--dshp-paper)}
.dshp-root .dshp-metric b{font-size:var(--ui-text-metric);font-weight:600}
.dshp-root .dshp-group{
  border:1px solid var(--dshp-line);
  border-radius:var(--ui-radius-panel);
  margin-bottom:var(--ui-space-3);
  background:var(--dshp-paper);
}
.dshp-root .dshp-edition{
  padding:var(--ui-space-3);
  background:var(--dshp-fill);
  border:1px solid var(--dshp-line);
  border-radius:var(--ui-radius-panel);
  margin-bottom:var(--ui-space-3);
}
.dshp-root :is(.dshp-field,.dshp-editor,.dshp-btn){
  min-height:var(--dshp-control-height);
  border:1px solid var(--dshp-line);
  border-radius:var(--dshp-control-radius);
  background:var(--dshp-paper);
  color:var(--dshp-ink);
}
.dshp-root .dshp-editor{padding:var(--ui-space-3);line-height:var(--ui-leading-body);background:var(--dshp-fill)}
.dshp-root .dshp-rulelist,.dshp-root .dshp-note{
  border-radius:var(--ui-radius-panel);
  border-color:var(--dshp-line);
  background:var(--dshp-paper);
}
.dshp-root .dshp-table th{background:var(--dshp-fill);font-weight:500;color:var(--dshp-mute)}
.dshp-root .dshp-table :is(th,td){padding:var(--ui-space-3);border-color:var(--dshp-line);font-size:var(--ui-text-table);line-height:var(--ui-leading-body)}
.dshp-root :is(.dshp-btn,.dshp-field,.dshp-editor,.dshp-area):focus-visible{outline:2px solid var(--dshp-primary);outline-offset:2px}
.dshp-root :is(.dshp-btn,.dshp-field,.dshp-editor,.dshp-area):hover:not(:disabled){border-color:var(--dshp-line-strong)}
.dshp-root .dshp-btn{
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:var(--ui-space-1);
  padding:0 var(--ui-space-3);
  cursor:pointer;
  font:inherit;
  font-size:var(--ui-text-control);
  font-weight:600;
  line-height:var(--ui-leading-control);
}
.dshp-root .dshp-btn:hover:not(:disabled){background:var(--dshp-hover);color:var(--dshp-ink)}
.dshp-root .dshp-btn-primary,
.dshp-auth-ops button.primary{
  background:var(--dshp-primary);
  border-color:var(--dshp-primary);
  color:var(--dshp-primary-ink);
}
.dshp-root .dshp-btn-primary:hover:not(:disabled),
.dshp-auth-ops button.primary:hover:not(:disabled){background:var(--dshp-primary-hover);border-color:var(--dshp-primary-hover);color:var(--dshp-primary-ink)}
.dshp-root :is(.dshp-btn-danger,.dshp-btn-solid-danger){color:var(--dshp-bad);border-color:var(--dshp-bad);background:var(--dshp-danger-soft)}
.dshp-root .dshp-btn-danger{background:var(--dshp-paper)}
.dshp-root .dshp-btn-danger:hover:not(:disabled),.dshp-root .dshp-btn-solid-danger:hover:not(:disabled){background:var(--dshp-bad);border-color:var(--dshp-bad);color:var(--dshp-primary-ink)}
.dshp-root :is(.dshp-pill,.dshp-cwd-badge,.dshp-now-mark){border-color:var(--dshp-line);background:var(--dshp-fill);color:var(--dshp-ink);border-radius:var(--dshp-control-radius)}
.dshp-root :is(.dshp-pill.is-ok,.dshp-pill.is-present,.dshp-pill.is-applied){border-color:var(--dshp-ok);background:var(--dshp-ok-soft);color:var(--dshp-ok)}
.dshp-root :is(.dshp-pill.is-bad,.dshp-pill.is-missing,.dshp-pill.is-error){border-color:var(--dshp-bad);background:var(--dshp-danger-soft);color:var(--dshp-bad)}

/* Auth, modal, and restart surfaces use the same shared controls. */
:is(.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask){
  background:rgb(0 0 0 / .62);
  color:var(--dshp-ink);
  font-family:var(--dshp-sans);
  font-size:var(--ui-text-body);
  line-height:var(--ui-leading-body);
}
:is(.dshp-modal,.dshp-auth-modal,.dshp-restart-card){
  background:var(--dshp-paper);
  border:1px solid var(--dshp-line);
  border-radius:var(--ui-radius-panel);
  color:var(--dshp-ink);
  box-shadow:0 18px 50px rgb(0 0 0 / .38);
}
.dshp-modal h4{font-size:var(--ui-text-section);font-weight:600}
.dshp-auth-modal{padding:var(--ui-space-4);gap:var(--ui-space-3)}
.dshp-auth-modal h2{font-size:var(--ui-text-section);font-weight:600}
.dshp-auth-warn{padding:var(--ui-space-2) var(--ui-space-3);border:1px solid var(--dshp-warn);border-radius:var(--dshp-control-radius);background:var(--dshp-warn-soft);color:var(--dshp-warn);font-size:var(--ui-text-helper);line-height:var(--ui-leading-body)}
.dshp-auth-legal{background:var(--dshp-fill);border-color:var(--dshp-line);border-radius:var(--dshp-control-radius);color:var(--dshp-ink);font-size:var(--ui-text-helper);line-height:var(--ui-leading-body)}
.dshp-auth-ops{gap:var(--ui-space-2)}
.dshp-auth-ops button:disabled{opacity:.45;cursor:default}
.dshp-restart-card{padding:var(--ui-space-4) var(--ui-space-4) var(--ui-space-3)}
.dshp-restart-card h4{font-size:var(--ui-text-section);line-height:var(--ui-leading-title);font-weight:600}
.dshp-restart-card p{font-size:var(--ui-text-body);font-weight:400;line-height:var(--ui-leading-body)}
.dshp-restart-card .dshp-btn{min-height:var(--dshp-control-height);padding:0 var(--ui-space-3);font-size:var(--ui-text-control);line-height:var(--ui-leading-control);color:var(--dshp-ink);background:var(--dshp-paper);border:1px solid var(--dshp-line);border-radius:var(--dshp-control-radius)}
.dshp-restart-card .dshp-btn-primary,.dshp-restart-card .dshp-btn-primary:hover:not(:disabled){background:var(--dshp-primary);border-color:var(--dshp-primary);color:var(--dshp-primary-ink)}

/* Clean page: compact status strip, balanced editor workspace, full-width list settings. */
.dshp-root .dshp-panel.dshp-clean-page{
  width:100%;
  min-width:0;
  margin:0;
  padding:0;
  border:0;
  border-radius:0;
  background:var(--dshp-bg);
  color:var(--dshp-ink);
  box-shadow:none;
  overflow:visible;
}
.dshp-clean-page *{box-sizing:border-box}
.dshp-clean-heading{display:flex;align-items:center;justify-content:space-between;gap:var(--ui-space-4);margin:0 0 var(--ui-space-4);min-width:0}
.dshp-clean-heading>div:first-child{display:flex;align-items:baseline;flex-wrap:wrap;gap:var(--ui-space-1) var(--ui-space-3);min-width:0}
.dshp-clean-heading .dshp-kicker{margin:0;color:var(--dshp-mute)}
.dshp-root .dshp-clean-heading .dshp-title{margin:0;font-size:var(--ui-text-title);line-height:var(--ui-leading-title);font-weight:600;letter-spacing:normal}
.dshp-clean-description{max-width:64ch;margin:0;color:var(--dshp-mute);font-size:var(--ui-text-helper);line-height:var(--ui-leading-body)}
.dshp-clean-version{display:flex;flex:0 0 auto;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:var(--ui-space-2) var(--ui-space-3);min-width:0}
.dshp-clean-version .dshp-now{align-items:baseline;gap:var(--ui-space-1);margin:0}
.dshp-clean-version .dshp-now-label{font-size:var(--ui-text-label)}
.dshp-clean-version .dshp-now-ver{font-size:var(--ui-text-section);font-weight:600}
.dshp-clean-version .dshp-now-mark{margin-left:0;padding:2px var(--ui-space-2);font-size:var(--ui-text-label)}
.dshp-clean-overview{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--ui-space-2) var(--ui-space-3);min-width:0;margin:0 0 var(--ui-space-4)}
.dshp-clean-overview .dshp-metrics{grid-column:1/-1;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:1px;margin:0;border:1px solid var(--dshp-line);border-radius:var(--ui-radius-panel);overflow:hidden;background:var(--dshp-line)}
/* 侧栏「补丁」tab 的更新红点：有新版本或已下载待重启时点亮 */
.dshp-studio-nav-label{display:inline-flex;align-items:center;gap:4px}
.dshp-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--dshp-primary);box-shadow:0 0 0 2px var(--dshp-paper)}
/* 有新版本 / 已下载待重启：给「版本更新」卡片描边，不靠颜色也能看出状态 */
.dshp-clean-overview .dshp-metric[data-release="available"]{box-shadow:inset 0 0 0 2px var(--dshp-primary)}
.dshp-clean-overview .dshp-metric[data-release="staged"]{box-shadow:inset 0 0 0 2px var(--dshp-ok)}
.dshp-clean-overview .dshp-metric{min-width:0;min-height:72px;padding:var(--ui-space-2) var(--ui-space-3);border:0;border-radius:0;background:var(--dshp-paper)}
.dshp-clean-metric-label{display:block;margin:0 0 var(--ui-space-1);color:var(--dshp-mute);font-size:var(--ui-text-label);line-height:var(--ui-leading-control);font-weight:500}
.dshp-clean-overview .dshp-metric b{font-size:var(--ui-text-metric);font-weight:600;line-height:var(--ui-leading-title)}
.dshp-clean-overview .dshp-metric>span{margin-top:var(--ui-space-1);font-size:var(--ui-text-helper);line-height:var(--ui-leading-body)}
.dshp-clean-progress{display:flex;align-items:center;gap:var(--ui-space-2);min-width:0;margin:0;color:var(--dshp-mute);font-size:var(--ui-text-helper);line-height:var(--ui-leading-body)}
.dshp-clean-progress b{color:var(--dshp-ink);font-weight:500;min-width:28px}
.dshp-clean-overview .dshp-bar{grid-column:2;align-self:center;height:5px;margin:0;border-radius:99px;background:var(--dshp-line)}
.dshp-clean-overview .dshp-bar>i{border-radius:inherit;background:var(--dshp-primary)}
.dshp-clean-feedback{margin:0 0 var(--ui-space-3);min-width:0;font-size:var(--ui-text-helper);line-height:var(--ui-leading-body)}
.dshp-clean-feedback .dshp-notice{margin:0}
.dshp-clean-grid{display:grid;grid-template-columns:minmax(340px,.95fr) minmax(0,1.25fr);align-items:stretch;gap:var(--ui-space-3);min-width:0}
.dshp-clean-grid>*,.dshp-clean-config{min-width:0}
.dshp-clean-config{display:contents}
.dshp-clean-card{min-width:0;padding:var(--ui-space-4);border:1px solid var(--dshp-line);border-radius:var(--ui-radius-panel);background:var(--dshp-paper);color:var(--dshp-ink);box-shadow:none}
.dshp-clean-patches{grid-column:1;grid-row:1;display:flex;flex-direction:column}
.dshp-clean-prompt{grid-column:2;grid-row:1}
.dshp-clean-card-head{min-width:0;margin:0 0 var(--ui-space-3)}
.dshp-clean-card-head h4{margin:0;font-size:var(--ui-text-section);font-weight:600;line-height:var(--ui-leading-title)}
.dshp-clean-card-head p{margin:var(--ui-space-1) 0 0;color:var(--dshp-mute);font-size:var(--ui-text-helper);line-height:var(--ui-leading-body)}
.dshp-clean-card .dshp-sub{align-items:center;flex-wrap:wrap;gap:var(--ui-space-2);margin:0 0 var(--ui-space-3);padding:0 0 var(--ui-space-3);border-bottom:1px solid var(--dshp-line)}
.dshp-clean-card>.dshp-sub h4{font-size:var(--ui-text-section);font-weight:600;line-height:var(--ui-leading-title)}
.dshp-clean-card>.dshp-sub .dshp-row{margin:0 0 0 auto}
.dshp-clean-card>.dshp-clean-description{margin:0 0 var(--ui-space-2);font-size:var(--ui-text-helper)}
.dshp-clean-groups{min-width:0}
.dshp-clean-patches .dshp-group{min-width:0;margin:0 0 var(--ui-space-2);border:1px solid var(--dshp-line);border-radius:var(--ui-radius-panel);background:var(--dshp-paper);overflow-x:auto;overflow-y:hidden}
.dshp-clean-patches .dshp-group-h{min-height:38px;padding:var(--ui-space-2) var(--ui-space-3);background:var(--dshp-fill)}
.dshp-clean-patches .dshp-group-h strong{display:flex;align-items:center;gap:var(--ui-space-2);font-size:var(--ui-text-control);font-weight:500}
.dshp-clean-patches .dshp-group-h strong::before{content:"›";display:inline-block;color:var(--dshp-mute);font-size:17px;line-height:1;transform-origin:center}
.dshp-clean-patches .dshp-group-h[aria-expanded=true] strong::before{transform:rotate(90deg)}
.dshp-clean-patches .dshp-count{font-size:var(--ui-text-label)}
.dshp-clean-patches .dshp-table{min-width:620px}
.dshp-clean-patches .dshp-cr{min-width:0;padding-top:var(--ui-space-3);border-top:1px solid var(--dshp-line)}
.dshp-clean-patches .dshp-cr .dshp-sub{margin:0 0 var(--ui-space-2);padding:0;border:0}
.dshp-clean-patches .dshp-cr .dshp-sub h4{font-size:var(--ui-text-control);font-weight:500}
.dshp-clean-patches .dshp-cr .dshp-hint{line-height:var(--ui-leading-body)}
.dshp-clean-patches .dshp-cr-row{line-height:var(--ui-leading-body)}
.dshp-clean-actions{display:flex;align-items:center;flex-wrap:wrap;gap:var(--ui-space-2);margin-top:auto!important;padding-top:var(--ui-space-3);border-top:1px solid var(--dshp-line)}
.dshp-clean-card .dshp-area{width:100%;min-width:0;min-height:var(--dshp-control-height);padding:var(--ui-space-2) var(--ui-space-3);border:1px solid var(--dshp-line);border-radius:var(--dshp-control-radius);background:var(--dshp-fill);color:var(--dshp-ink);font-size:var(--ui-text-control);line-height:var(--ui-leading-body);font-family:var(--ui-mono);resize:vertical;overflow:auto}
.dshp-clean-prompt .dshp-area{height:300px;min-height:220px}
.dshp-clean-card .dshp-area:focus-visible{outline:2px solid var(--dshp-primary);outline-offset:2px}
.dshp-clean-card>.dshp-hint{color:var(--dshp-mute)!important;font-size:var(--ui-text-helper);line-height:var(--ui-leading-body)}
.dshp-clean-servers{grid-column:1/-1;grid-row:2;display:grid;grid-template-columns:200px minmax(0,1fr);gap:var(--ui-space-2) 22px;align-items:start}
.dshp-clean-servers>.dshp-sub{grid-column:1;grid-row:1/span 2;align-self:center;display:flex;flex-direction:column;align-items:flex-start;gap:var(--ui-space-2);margin:0;padding:0;border:0}
.dshp-clean-servers>.dshp-sub .dshp-row{margin:0}
.dshp-clean-servers>.dshp-clean-description{grid-column:2;grid-row:1;margin:0}
.dshp-clean-servers>.dshp-area{grid-column:2;grid-row:2;height:88px;min-height:88px}
.dshp-clean-servers>.dshp-hint{grid-column:2;grid-row:3;max-width:none}

/* Clean studio shell: neutral canvas, nav surface, and mounted chapters. */
.dshp-studio-root{
  box-sizing:border-box;
  width:100%;
  min-width:0;
  min-height:100%;
  padding:0!important;
  overflow:auto;
  background:var(--dshp-bg)!important;
  color:var(--dshp-ink);
  container-type:inline-size;
  container-name:settings;
  font-family:var(--dshp-sans);
  font-size:var(--ui-text-body);
  line-height:var(--ui-leading-body);
}
.dshp-studio-root [hidden],.dshp-studio-chapter[hidden]{display:none!important}
.dshp-studio-root :is(button,input,select,textarea){font:inherit;color:inherit}
.dshp-studio-root :is(button,select,input,textarea):focus-visible{outline:2px solid var(--dshp-primary);outline-offset:2px}
.dshp-studio-root :is(button,select,input,textarea):disabled{opacity:.48;cursor:default}
.dshp-studio-layout{display:grid;grid-template-columns:minmax(184px,224px) minmax(0,1fr);align-items:stretch;min-width:0;min-height:100%}
.dshp-studio-nav{min-width:0;min-height:100%;padding:18px 12px;background:var(--dshp-dark);color:var(--dshp-dark-ink);border-right:1px solid var(--dshp-dark-line)}
.dshp-studio-nav-heading{display:flex;flex-direction:column;gap:var(--ui-space-1);padding:2px var(--ui-space-2) 18px;border-bottom:1px solid var(--dshp-dark-line)}
.dshp-studio-nav-heading .dshp-kicker{margin:0;color:var(--dshp-dark-muted);font-size:var(--ui-text-label);line-height:var(--ui-leading-control);letter-spacing:normal}
.dshp-studio-nav-heading strong{font-size:var(--ui-text-section);font-weight:500;letter-spacing:normal}
.dshp-studio-nav-list{display:flex;flex-direction:column;gap:var(--ui-space-1);padding-top:var(--ui-space-3)}
.dshp-studio-nav-item{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:var(--ui-space-1);width:100%;min-height:48px;padding:var(--ui-space-2) var(--ui-space-2);border:1px solid transparent;border-radius:var(--dshp-control-radius);background:var(--dshp-dark);color:var(--dshp-dark-muted);text-align:left;cursor:pointer}
.dshp-studio-nav-item:hover:not(:disabled){background:var(--dshp-dark-hover);color:var(--dshp-dark-ink)}
.dshp-studio-nav-item.is-selected,.dshp-studio-nav-item[aria-selected=true]{background:var(--dshp-selected);border-color:var(--dshp-line);color:var(--dshp-selected-text)}
.dshp-studio-nav-item.is-selected:hover:not(:disabled),.dshp-studio-nav-item[aria-selected=true]:hover:not(:disabled){background:var(--dshp-selected);border-color:var(--dshp-line-strong);color:var(--dshp-selected-text)}
.dshp-studio-nav-item:focus-visible{outline:2px solid var(--dshp-primary);outline-offset:2px}
.dshp-studio-nav-label{font-size:var(--ui-text-control);font-weight:500;line-height:var(--ui-leading-control)}
.dshp-studio-nav-description{font-size:var(--ui-text-helper);line-height:var(--ui-leading-body);opacity:.82}
.dshp-studio-main{min-width:0;min-height:100%;overflow:visible;background:var(--dshp-detail);color:var(--dshp-detail-ink)}
.dshp-studio-purgify-host{min-width:0;padding:var(--ui-space-5)}
.dshp-studio-purgify{background:transparent!important;color:var(--dshp-detail-ink)!important}
.dshp-studio-purgify>.dshp-studio-chapter{min-width:0}
.dshp-studio-purgify>.dshp-clean-config{display:block;min-width:0}
.dshp-studio-purgify>.dshp-clean-config>.dshp-studio-chapter{min-width:0}
.dshp-studio-main>.dshp-studio-chapter{min-width:0;min-height:100%;padding:var(--ui-space-5);background:var(--dshp-detail)}
.dshp-studio-main>.dshp-studio-chapter>.dshp-panel{margin:0;padding:var(--ui-space-4);border:1px solid var(--dshp-line);border-radius:var(--ui-radius-panel);background:var(--dshp-paper);color:var(--dshp-ink);box-shadow:none}
.dshp-studio-root .dshp-clean-heading{color:var(--dshp-detail-ink)}
.dshp-studio-root .dshp-clean-description,.dshp-studio-root .dshp-hint,.dshp-studio-root .dshp-mute{color:var(--dshp-detail-muted)!important}
.dshp-studio-root .dshp-clean-card{border-color:var(--dshp-line);background:var(--dshp-paper);color:var(--dshp-ink)}

/* Studio fields, buttons, tables, and status chips use the same compact rhythm. */
.dshp-studio-root :is(button,.dshp-btn,.dshp-field,.dshp-area,.dshp-editor,select,input:where(:not([type=checkbox]):not([type=radio]):not([type=file]))){min-height:var(--dshp-control-height)}
.dshp-studio-root :is(.dshp-btn,.dshp-field,.dshp-area,.dshp-editor,select,input:where(:not([type=checkbox]):not([type=radio]):not([type=file]))){border:1px solid var(--dshp-line);border-radius:var(--dshp-control-radius);background:var(--dshp-paper);color:var(--dshp-ink)}
.dshp-studio-root :is(.dshp-btn,.dshp-field,select,input:where(:not([type=checkbox]):not([type=radio]):not([type=file]))){padding:0 var(--ui-space-3);font-size:var(--ui-text-control);line-height:var(--ui-leading-control)}
.dshp-studio-root :is(.dshp-area,.dshp-editor){padding:var(--ui-space-2) var(--ui-space-3);background:var(--dshp-fill);font-size:var(--ui-text-control);line-height:var(--ui-leading-body)}
.dshp-studio-root :is(.dshp-btn,.dshp-field,.dshp-area,.dshp-editor,select,input:where(:not([type=checkbox]):not([type=radio]):not([type=file]))):hover:not(:disabled){border-color:var(--dshp-line-strong);background:var(--dshp-hover)}
.dshp-studio-root .dshp-btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--ui-space-1);cursor:pointer;font-size:var(--ui-text-control);font-weight:600;line-height:var(--ui-leading-control)}
.dshp-studio-root .dshp-btn-primary{background:var(--dshp-primary);border-color:var(--dshp-primary);color:var(--dshp-primary-ink)}
.dshp-studio-root .dshp-btn-primary:hover:not(:disabled){background:var(--dshp-primary-hover);border-color:var(--dshp-primary-hover);color:var(--dshp-primary-ink)}
.dshp-studio-root :is(.dshp-btn-ghost,.dshp-btn-secondary){background:var(--dshp-paper);border-color:var(--dshp-line);color:var(--dshp-ink)}
.dshp-studio-root :is(.dshp-btn-danger,.dshp-btn-solid-danger){border-color:var(--dshp-bad);color:var(--dshp-bad)}
.dshp-studio-root .dshp-btn-danger{background:var(--dshp-paper)}
.dshp-studio-root .dshp-btn-danger:hover:not(:disabled){background:var(--dshp-danger-soft);border-color:var(--dshp-bad)}
.dshp-studio-root .dshp-btn-solid-danger{background:var(--dshp-danger-soft)}
.dshp-studio-root .dshp-btn-solid-danger:hover:not(:disabled){background:var(--dshp-bad);border-color:var(--dshp-bad);color:var(--dshp-primary-ink)}
.dshp-studio-root .dshp-btn:disabled{opacity:.48}
.dshp-studio-root :is(.dshp-pill,.dshp-cwd-badge,.dshp-now-mark){display:inline-flex;align-items:center;min-height:24px;padding:2px var(--ui-space-2);border:1px solid var(--dshp-line);border-radius:4px;background:var(--dshp-fill);color:var(--dshp-ink);font-size:var(--ui-text-label);line-height:var(--ui-leading-control)}
.dshp-studio-root :is(.dshp-pill.is-ok,.dshp-pill.is-present,.dshp-pill.is-applied){border-color:var(--dshp-ok);background:var(--dshp-ok-soft);color:var(--dshp-ok)}
.dshp-studio-root :is(.dshp-pill.is-bad,.dshp-pill.is-missing,.dshp-pill.is-error){border-color:var(--dshp-bad);background:var(--dshp-danger-soft);color:var(--dshp-bad)}
.dshp-studio-root .dshp-table{width:100%;border-collapse:collapse;background:var(--dshp-paper);color:var(--dshp-ink)}
.dshp-studio-root .dshp-table :is(th,td){padding:var(--ui-space-3);border-bottom:1px solid var(--dshp-line);font-size:var(--ui-text-table);line-height:var(--ui-leading-body);text-align:left;vertical-align:top}
.dshp-studio-root .dshp-table th{background:var(--dshp-fill);color:var(--dshp-mute);font-size:var(--ui-text-table);font-weight:500}
.dshp-studio-root .dshp-table tr:hover td{background:var(--dshp-hover)}
.dshp-studio-root .dshp-ruleitem:hover,.dshp-studio-root .dshp-cwd-item:hover{background:var(--dshp-hover)}
.dshp-studio-root .dshp-ruleitem.is-edit,.dshp-studio-root .dshp-cwd-item.is-on{background:var(--dshp-selected);border-color:var(--dshp-line-strong)}
.dshp-studio-root .dshp-bar{background:var(--dshp-line)}
.dshp-studio-root .dshp-bar>i{background:var(--dshp-primary)}
.dshp-studio-root input:is([type=checkbox],[type=radio]){width:15px;height:15px;min-height:0;margin:0;accent-color:var(--dshp-primary);vertical-align:middle}

/* Studio frame and action states share the same neutral shell. */
.dshp-dock.dshp-studio-dock{background:var(--dshp-bg)!important;color:var(--dshp-ink);border-color:var(--dshp-line);box-shadow:0 20px 70px rgb(0 0 0 / .38)}
.dshp-dock.dshp-studio-dock .dshp-dock-head{background:var(--dshp-bg);border-bottom-color:var(--dshp-line)}
.dshp-dock.dshp-studio-dock .dshp-dock-head::before{background:var(--dshp-primary);border-color:var(--dshp-primary);color:var(--dshp-primary-ink)}
.dshp-dock.dshp-studio-dock .dshp-dock-tabs{min-height:40px;align-items:center;gap:var(--ui-space-1);padding:var(--ui-space-1) var(--ui-space-4);background:var(--dshp-bg)}
.dshp-dock.dshp-studio-dock .dshp-dock-tab{height:var(--dshp-control-height);min-height:var(--dshp-control-height);padding:0 var(--ui-space-3);border:1px solid transparent;border-radius:var(--dshp-control-radius);background:var(--dshp-bg);color:var(--dshp-mute);font-size:var(--ui-text-control);line-height:var(--ui-leading-control)}
.dshp-dock.dshp-studio-dock .dshp-dock-tab:hover{background:var(--dshp-hover);color:var(--dshp-ink)}
.dshp-dock.dshp-studio-dock .dshp-dock-tab.on,.dshp-dock.dshp-studio-dock .dshp-dock-tab.on:hover{background:var(--dshp-selected);border-color:var(--dshp-line);color:var(--dshp-selected-text)}

@container workspace (max-width:720px){
  .dshp-dock-body .dshp-root{padding:var(--ui-space-4) var(--ui-space-3)}
  .dshp-root .dshp-title{font-size:var(--ui-text-title)}
  .dshp-root .dshp-panel{padding:var(--ui-space-4)}
}
@container settings (max-width:1100px){
  .dshp-clean-grid{grid-template-columns:minmax(0,1fr)}
  .dshp-clean-patches{grid-column:1;grid-row:1}
  .dshp-clean-prompt{grid-column:1;grid-row:2}
  .dshp-clean-servers{grid-column:1;grid-row:3}
}
@container settings (max-width:760px){
  .dshp-studio-layout{grid-template-columns:1fr}
  .dshp-studio-nav{min-height:0;padding:var(--ui-space-3);border-right:0;border-bottom:1px solid var(--dshp-dark-line)}
  .dshp-studio-nav-heading{padding:0 var(--ui-space-1) var(--ui-space-2)}
  .dshp-studio-nav-list{display:flex;flex-direction:row;flex-wrap:nowrap;max-width:100%;min-width:0;overflow-x:auto;overflow-y:hidden;padding:var(--ui-space-2) 0 0;scrollbar-width:thin;overscroll-behavior-inline:contain}
  .dshp-studio-nav-item{flex:0 0 150px;min-height:48px}
  .dshp-studio-purgify-host,.dshp-studio-main>.dshp-studio-chapter{padding:var(--ui-space-4)}
}
@container settings (max-width:640px){
  .dshp-clean-heading{align-items:flex-start;flex-direction:column;gap:var(--ui-space-2);margin-bottom:var(--ui-space-3)}
  .dshp-clean-heading>div:first-child{gap:var(--ui-space-1) var(--ui-space-2)}
  .dshp-root .dshp-clean-heading .dshp-title{font-size:var(--ui-text-title)}
  .dshp-clean-version{justify-content:flex-start}
  .dshp-clean-overview .dshp-metrics{grid-template-columns:minmax(0,1fr)}
  .dshp-clean-overview .dshp-metric{display:grid;grid-template-columns:100px minmax(0,1fr);align-items:center;gap:var(--ui-space-1) var(--ui-space-3);min-height:0;padding:var(--ui-space-2) var(--ui-space-3)}
  .dshp-clean-metric-label{grid-column:1;grid-row:1/span 2;margin:0}
  .dshp-clean-overview .dshp-metric>b{grid-column:2;grid-row:1}
  .dshp-clean-overview .dshp-metric>span{grid-column:2;grid-row:2;margin:0}
  .dshp-clean-card{padding:var(--ui-space-3)}
  .dshp-clean-servers{display:block}
  .dshp-clean-servers>.dshp-sub{flex-direction:row;align-items:center;justify-content:space-between;margin:0 0 var(--ui-space-2)}
  .dshp-clean-servers>.dshp-clean-description{margin:0 0 var(--ui-space-2)}
}
@container settings (max-width:460px){
  .dshp-studio-nav-list{flex-wrap:wrap;overflow-x:visible;overflow-y:visible}
  .dshp-studio-nav-item{flex:1 1 132px;min-width:124px}
  .dshp-studio-purgify-host,.dshp-studio-main>.dshp-studio-chapter{padding:var(--ui-space-3)}
  .dshp-studio-root .dshp-clean-card{padding:var(--ui-space-3)}
}

/* Page headings use the same title / explanation stack as the drill pages. */
.dshp-studio-root{border-radius:0}
.dshp-clean-heading>div:first-child{display:flex;flex-direction:column;align-items:flex-start;gap:var(--ui-space-1)}
.dshp-clean-heading .dshp-kicker,.dshp-studio-nav-heading .dshp-kicker{display:none}
.dshp-studio-nav{padding:var(--ui-space-4) var(--ui-space-3)}
.dshp-studio-nav-heading{padding:0 var(--ui-space-2) var(--ui-space-4)}

/* Brand, mode and global actions belong to one compact header. */
.dshp-dock.dshp-studio-dock{container-type:inline-size;container-name:product-dock}
.dshp-dock.dshp-studio-dock .dshp-dock-head{display:flex;min-height:54px;align-items:center;gap:12px;flex-wrap:wrap;padding:6px 16px;background:var(--ui-nav)}
.dshp-dock-head .dshp-dock-modes{display:flex;flex:0 0 auto;align-items:center;gap:3px;margin-left:16px;padding:3px;border:1px solid var(--ui-line);border-radius:var(--ui-radius-panel);background:var(--ui-subtle)}
.dshp-dock.dshp-studio-dock .dshp-dock-head .dshp-dock-tab{height:var(--ui-control-height);min-height:var(--ui-control-height);padding:0 14px;border:1px solid transparent;border-radius:var(--ui-radius-control);background:transparent;color:var(--ui-muted)}
.dshp-dock.dshp-studio-dock .dshp-dock-head .dshp-dock-tab.on{border-color:var(--ui-line-strong);background:var(--ui-surface);color:var(--ui-text);box-shadow:0 1px 3px rgb(0 0 0 / .08)}
.dshp-dock.dshp-studio-dock .dshp-dock-head .dshp-dock-tab:hover{background:var(--ui-hover);color:var(--ui-text)}
.dshp-dock .dshp-theme-control{display:flex;align-items:center;flex:0 0 auto;gap:8px;color:var(--ui-muted);font-size:var(--ui-text-label)}
.dshp-dock select.dshp-theme-select{width:116px;min-width:0;min-height:var(--ui-control-height);border:1px solid var(--ui-line);border-radius:var(--ui-radius-control);background-color:var(--ui-surface);color:var(--ui-text);font-size:var(--ui-text-control)}
.dshp-dock-head>b{white-space:nowrap}
@container product-dock (max-width:640px){
 .dshp-dock.dshp-studio-dock .dshp-dock-head{gap:8px;padding:8px 12px}
 .dshp-dock-head .dshp-dock-modes{margin-left:0}
 .dshp-dock .dshp-theme-control{margin-left:auto}
}

/* Chapters now show one clean section at a time; its card uses the full lane. */
.dshp-studio-root .dshp-clean-grid{grid-template-columns:minmax(0,1fr)}

/* Keep the mounted workbench and its state while switching display modes. */
.dshp-dock.dshp-studio-dock[data-fullscreen=true],.dshp-dock.dshp-studio-dock:fullscreen{
  position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;height:100dvh!important;
  max-width:none!important;max-height:none!important;margin:0!important;border-radius:0!important;
  z-index:2147482800;
}
.dshp-dock.dshp-studio-dock[data-fullscreen=true] .dshp-dock-head{border-radius:0}
.dshp-dock[data-fullscreen=true] :is(.dshp-dock-resize,.dshp-dock-resize-l,.dshp-dock-resize-r,.dshp-dock-resize-b){display:none}
.dshp-dock:fullscreen::backdrop{background:var(--ui-water-base)}


/* ══════════════════════════════════════════════════════════════════
 * 悬浮提醒（可拖拽胶囊）
 *
 * 它 portal 到 body，插件自己的 --ui-* 作用域取不到；
 * 必须直接用宿主 body 上的 --dsw-alias-*。
 * 每个声明都写了不透明兜底：令牌缺失时仍然是一块能看清的实体面，
 * 不会退化成"透明背景 + 文字色当边框"。
 * ══════════════════════════════════════════════════════════════════ */

/* ── 悬浮提醒：可拖拽的胶囊 → 悬停展开 ──
 * 收起态是一枚小胶囊（警示点 + 数字），不压正文；悬停或聚焦才摊成卡片。
 * 头部整条是拖拽把手，拖过的位置由 JS 写进 localStorage；
 * 没拖过就还是默认的右下角（right/bottom），拖过之后 JS 改成 left/top 定位。
 * 「稍后」只是收成一枚小圆点，不是消失 —— 找不到的提醒等于没有提醒。 */
.dshp-attn-capsule{
  position:fixed;
  right:20px;
  bottom:96px;
  z-index:2147482700;
  display:flex;
  flex-direction:column;
  /* 收起时是定宽胶囊：只装得下警示点、数字和关闭。
     不能用 max-content —— 展开体即使 max-height:0 仍然参与固有宽度计算，
     那样一上来就会是 360px 宽，收不起来。 */
  width:78px;
  max-width:calc(100vw - 32px);
  overflow:hidden;
  border:1px solid var(--dsw-alias-border-l1,#a0b4e666);
  border-radius:999px;
  background:var(--dsw-alias-bg-layer-2,#202a44);
  box-shadow:0 8px 24px rgb(0 0 0 / .40);
  color:var(--dsw-alias-label-primary,#dbe2f2);
  font-family:inherit;
  font-size:13px;
  line-height:1.5;
  transition:width .16s ease,border-radius .16s ease,box-shadow .16s ease,border-color .16s ease;
}
/* 拖拽中：不参与任何过渡，也不展开。
 * 手在动的时候位置每帧都在变，如果这时还挂着 width/border-radius 过渡，
 * 整块会一边移动一边"抽"成大卡，观感就是一顿乱抖 —— 这是之前丑的根源。 */
.dshp-attn-capsule.is-dragging{
  transition:none;
  cursor:grabbing;
}
/* 「稍后」态：收成一枚只带警示点和数字的小圆点 —— 仍然在、仍然能悬停展开。
 * 展开后标题和 × 照常回来，× 这时是「恢复提醒」。 */
.dshp-attn-capsule.is-quiet:not(:hover):not(:focus-within){width:34px;padding-right:0}
/* 收起成圆点时只留点和数字，30px 里塞不下标题和 ×。
 * × 在稍后态直接隐藏 —— 恢复入口是展开后的「恢复提醒」按钮，不让一个按钮兼两职。 */
.dshp-attn-capsule.is-quiet .dshp-attn-capsule-x{display:none}
.dshp-attn-capsule.is-quiet:not(:hover):not(:focus-within) .dshp-attn-capsule-title{display:none}
.dshp-attn-capsule.is-quiet:not(:hover):not(:focus-within) .dshp-attn-capsule-trigger{
  padding:0;
  justify-content:center;
}
.dshp-attn-capsule.is-quiet:not(:hover):not(:focus-within) .dshp-attn-capsule-count{
  min-width:0;
  padding:0 4px;
}
.dshp-attn-capsule:hover,
.dshp-attn-capsule:focus-within{
  width:min(360px,calc(100vw - 32px));
  border-radius:10px;
  box-shadow:0 16px 44px rgb(0 0 0 / .55);
}
.dshp-attn-capsule.is-urgent,
.dshp-attn-capsule.is-urgent:hover{
  border-color:var(--dsw-alias-state-error-primary,#e05c5c);
}
/* 拖拽中 / 刚落手时不许展开 —— 完整规则在本段末尾（必须写在 :hover 展开规则之后，
 * 否则同分时会被后者盖掉，出现"78px 宽、440 高"的竖条）。 */

.dshp-attn-capsule-head{
  display:flex;
  flex:0 0 auto;
  align-items:center;
  gap:2px;
  padding:0 4px 0 0;
  /* 整条头是拖拽把手：光标要明示它能拖，触屏也不让它被滚动手势抢走 */
  cursor:grab;
  touch-action:none;
  user-select:none;
}
.dshp-attn-capsule.is-dragging .dshp-attn-capsule-head{cursor:grabbing}
.dshp-attn-capsule-trigger{
  appearance:none;
  display:inline-flex;
  flex:1 1 auto;
  align-items:center;
  gap:7px;
  min-width:0;
  min-height:28px;
  padding:0 10px;
  border:0;
  border-radius:999px;
  background:transparent;
  color:inherit;
  font:inherit;
  cursor:pointer;
}
.dshp-attn-capsule-dot{
  width:7px;
  height:7px;
  flex:0 0 auto;
  border-radius:999px;
  background:var(--dsw-alias-brand-primary,#7f96d2);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary,#7f96d2) 22%,transparent);
}
.dshp-attn-capsule.is-urgent .dshp-attn-capsule-dot{
  background:var(--dsw-alias-state-error-primary,#e05c5c);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-error-primary,#e05c5c) 22%,transparent);
}
/* 收起态把标题压成 0 宽，只留点与数字；展开后归还 */
.dshp-attn-capsule-title{
  max-width:0;
  overflow:hidden;
  opacity:0;
  white-space:nowrap;
  font-size:13px;
  font-weight:600;
  transition:max-width .16s ease,opacity .16s ease;
}
.dshp-attn-capsule:hover .dshp-attn-capsule-title,
.dshp-attn-capsule:focus-within .dshp-attn-capsule-title{
  max-width:12ch;
  opacity:1;
}
.dshp-attn-capsule-count{
  min-width:17px;
  padding:0 5px;
  border-radius:999px;
  background:var(--dsw-alias-button-primary-fill,#3c4e92);
  color:var(--dsw-alias-label-primary,#dbe2f2);
  font-size:11px;
  font-weight:700;
  text-align:center;
  font-variant-numeric:tabular-nums;
}
.dshp-attn-capsule.is-urgent .dshp-attn-capsule-count{
  background:var(--dsw-alias-state-error-primary,#e05c5c);
  color:var(--dsw-alias-label-primary-inverted,#10141f);
}
.dshp-attn-capsule-x{
  appearance:none;
  width:20px;
  height:20px;
  flex:0 0 auto;
  padding:0;
  border:0;
  border-radius:5px;
  background:transparent;
  color:var(--dsw-alias-label-secondary,#a9b7d0);
  font-size:15px;
  line-height:1;
  cursor:pointer;
  opacity:0;
  transition:opacity .12s ease;
}
.dshp-attn-capsule:hover .dshp-attn-capsule-x,
.dshp-attn-capsule:focus-within .dshp-attn-capsule-x{opacity:1}
.dshp-attn-capsule-x:hover{
  background:var(--dsw-alias-bg-layer-1,#1a2238);
  color:var(--dsw-alias-label-primary,#dbe2f2);
}
/* 展开体：收起时高度为 0，连内边距一起归零，否则胶囊还是会被撑高 */
.dshp-attn-capsule-body{
  display:flex;
  flex-direction:column;
  max-height:0;
  opacity:0;
  overflow:auto;
  transition:max-height .18s ease,opacity .14s ease;
}
.dshp-attn-capsule:hover .dshp-attn-capsule-body,
.dshp-attn-capsule:focus-within .dshp-attn-capsule-body{
  max-height:min(56vh,440px);
  opacity:1;
}
.dshp-attn-capsule-list{display:flex;flex-direction:column;border-top:1px solid var(--dsw-alias-border-l1,#a0b4e626)}
.dshp-attn-capsule-row{
  display:flex;
  align-items:flex-start;
  gap:9px;
  padding:9px 12px;
  border-bottom:1px solid var(--dsw-alias-border-l1,#a0b4e61f);
}
.dshp-attn-capsule-row:last-child{border-bottom:0}
.dshp-attn-capsule-stage{
  flex:0 0 auto;
  min-width:52px;
  padding:2px 6px;
  border-radius:5px;
  background:var(--dsw-alias-bg-layer-1,#1a2238);
  color:var(--dsw-alias-label-secondary,#a9b7d0);
  font-size:11px;
  font-weight:600;
  text-align:center;
  white-space:nowrap;
}
.dshp-attn-capsule.is-urgent .dshp-attn-capsule-stage{
  color:var(--dsw-alias-state-error-primary,#e05c5c);
}
.dshp-attn-capsule-main{min-width:0;flex:1 1 auto;display:flex;flex-direction:column;gap:2px}
.dshp-attn-capsule-who{font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary,#dbe2f2)}
.dshp-attn-capsule-reason{
  font-size:12px;
  color:var(--dsw-alias-label-secondary,#a9b7d0);
  overflow-wrap:anywhere;
}
.dshp-attn-capsule-needs{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px}
.dshp-attn-capsule-need{
  padding:1px 6px;
  border:1px solid var(--dsw-alias-border-l1,#a0b4e62e);
  border-radius:5px;
  background:var(--dsw-alias-bg-layer-1,#1a2238);
  color:var(--dsw-alias-label-secondary,#a9b7d0);
  font-size:11px;
}
.dshp-attn-capsule-rest{
  padding:6px 12px;
  border-top:1px solid var(--dsw-alias-border-l1,#a0b4e61f);
  color:var(--dsw-alias-label-secondary,#a9b7d0);
  font-size:12px;
}
.dshp-attn-capsule-foot{
  display:flex;
  gap:8px;
  padding:9px 12px;
  border-top:1px solid var(--dsw-alias-border-l1,#a0b4e626);
}
.dshp-attn-capsule-go,
.dshp-attn-capsule-later{
  appearance:none;
  min-height:28px;
  padding:0 12px;
  border:1px solid var(--dsw-alias-border-l1,#a0b4e62e);
  border-radius:6px;
  background:var(--dsw-alias-bg-layer-1,#1a2238);
  color:var(--dsw-alias-label-primary,#dbe2f2);
  font-family:inherit;
  font-size:12px;
  cursor:pointer;
}
.dshp-attn-capsule-go{
  flex:1 1 auto;
  border-color:var(--dsw-alias-button-primary-fill,#3c4e92);
  background:var(--dsw-alias-button-primary-fill,#3c4e92);
  font-weight:600;
}
.dshp-attn-capsule-go:hover{border-color:var(--dsw-alias-brand-primary,#7f96d2)}
.dshp-attn-capsule-later:hover{border-color:var(--dsw-alias-brand-primary,#7f96d2)}

/* ── 拖拽/刚落手时的"不展开"总闸（放在整段最后） ──
 * 为什么必须放最后：展开规则 \`.capsule:hover .capsule-body\` 是 3 类 + 伪类，
 * 之前的 \`.capsule.no-expand .capsule-body\` 也是 3 类但没有伪类 —— 优先级输一级，
 * 无论写哪里都盖不住，于是宽度被压成 78px、高度仍然撑到 440px，成了竖条。
 * 这里把两条状态都挂上伪类，同分后靠书写顺序取胜。 */
.dshp-attn-capsule.is-dragging:hover,
.dshp-attn-capsule.is-dragging:focus-within,
.dshp-attn-capsule.no-expand:hover,
.dshp-attn-capsule.no-expand:focus-within{
  width:78px;
  border-radius:999px;
  box-shadow:0 8px 24px rgb(0 0 0 / .40);
}
.dshp-attn-capsule.no-expand.is-quiet:focus-within,
.dshp-attn-capsule.no-expand.is-quiet:hover,
.dshp-attn-capsule.is-dragging.is-quiet:focus-within,
.dshp-attn-capsule.is-dragging.is-quiet:hover{width:34px}
.dshp-attn-capsule.is-dragging:hover .dshp-attn-capsule-body,
.dshp-attn-capsule.is-dragging:focus-within .dshp-attn-capsule-body,
.dshp-attn-capsule.no-expand:hover .dshp-attn-capsule-body,
.dshp-attn-capsule.no-expand:focus-within .dshp-attn-capsule-body{
  max-height:0;
  opacity:0;
}
.dshp-attn-capsule.is-dragging:hover .dshp-attn-capsule-title,
.dshp-attn-capsule.is-dragging:focus-within .dshp-attn-capsule-title,
.dshp-attn-capsule.no-expand:hover .dshp-attn-capsule-title,
.dshp-attn-capsule.no-expand:focus-within .dshp-attn-capsule-title{
  max-width:0;
  opacity:0;
}

@media (max-width:560px){
  .dshp-attn-capsule{right:8px;left:8px;width:auto}
  .dshp-attn-capsule:hover,.dshp-attn-capsule:focus-within{width:auto}
}

/* AttentionToast is portaled to body.  Keep the original product-shell theme
 * scope on the portal host so its controls use the same type, radius, and
 * semantic colors as the cleaning workspace and drill shell. */
.dshp-attn-portal{display:contents;max-width:none;padding:0;background:transparent;color:var(--dshp-ink);font-family:var(--dshp-sans);font-size:var(--ui-text-body);line-height:var(--ui-leading-body)}
.dshp-attn-portal .dshp-attn-capsule{
  border-color:var(--dshp-line);
  border-radius:var(--ui-radius-control);
  background:var(--dshp-paper);
  box-shadow:var(--ui-glass-shadow);
  color:var(--dshp-ink);
  font-family:var(--dshp-sans);
  font-size:var(--ui-text-control);
  line-height:var(--ui-leading-body);
}
.dshp-attn-portal .dshp-attn-capsule:hover,
.dshp-attn-portal .dshp-attn-capsule:focus-within{
  border-radius:var(--ui-radius-panel);
  box-shadow:var(--ui-glass-shadow);
}
.dshp-attn-portal .dshp-attn-capsule.is-urgent,
.dshp-attn-portal .dshp-attn-capsule.is-urgent:hover{border-color:var(--dshp-bad)}
.dshp-attn-portal .dshp-attn-capsule.is-dragging:hover,
.dshp-attn-portal .dshp-attn-capsule.is-dragging:focus-within,
.dshp-attn-portal .dshp-attn-capsule.no-expand:hover,
.dshp-attn-portal .dshp-attn-capsule.no-expand:focus-within{border-radius:var(--ui-radius-control);box-shadow:var(--ui-glass-shadow)}
.dshp-attn-portal .dshp-attn-capsule-trigger{border-radius:var(--ui-radius-control);color:var(--dshp-ink);font:inherit}
.dshp-attn-portal .dshp-attn-capsule-dot{background:var(--dshp-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dshp-primary) 22%,transparent)}
.dshp-attn-portal .dshp-attn-capsule.is-urgent .dshp-attn-capsule-dot{background:var(--dshp-bad);box-shadow:0 0 0 3px color-mix(in srgb,var(--dshp-bad) 22%,transparent)}
.dshp-attn-portal .dshp-attn-capsule-title{font-size:var(--ui-text-control);font-weight:600}
.dshp-attn-portal .dshp-attn-capsule-count{border-radius:var(--dshp-control-radius);background:var(--dshp-primary);color:var(--dshp-primary-ink);font-size:var(--ui-text-label)}
.dshp-attn-portal .dshp-attn-capsule.is-urgent .dshp-attn-capsule-count{background:var(--dshp-bad);color:var(--ui-on-danger,var(--dshp-primary-ink))}
.dshp-attn-portal .dshp-attn-capsule-x{border-radius:var(--dshp-control-radius);color:var(--dshp-mute);font-size:var(--ui-text-section)}
.dshp-attn-portal .dshp-attn-capsule-x:hover{background:var(--dshp-hover);color:var(--dshp-ink)}
.dshp-attn-portal .dshp-attn-capsule-list,
.dshp-attn-portal .dshp-attn-capsule-row,
.dshp-attn-portal .dshp-attn-capsule-rest,
.dshp-attn-portal .dshp-attn-capsule-foot{border-color:var(--dshp-line)}
.dshp-attn-portal .dshp-attn-capsule-stage,
.dshp-attn-portal .dshp-attn-capsule-need{border-color:var(--dshp-line);border-radius:var(--dshp-control-radius);background:var(--dshp-fill);color:var(--dshp-mute);font-size:var(--ui-text-label)}
.dshp-attn-portal .dshp-attn-capsule.is-urgent .dshp-attn-capsule-stage{color:var(--dshp-bad)}
.dshp-attn-portal .dshp-attn-capsule-who{color:var(--dshp-ink);font-size:var(--ui-text-control)}
.dshp-attn-portal .dshp-attn-capsule-reason,
.dshp-attn-portal .dshp-attn-capsule-rest{color:var(--dshp-mute);font-size:var(--ui-text-helper)}
.dshp-attn-portal .dshp-attn-capsule-go,
.dshp-attn-portal .dshp-attn-capsule-later{min-height:var(--dshp-control-height);border-color:var(--dshp-line);border-radius:var(--dshp-control-radius);background:var(--dshp-paper);color:var(--dshp-ink);font:inherit;font-size:var(--ui-text-control)}
.dshp-attn-portal .dshp-attn-capsule-go{border-color:var(--dshp-primary);background:var(--dshp-primary);color:var(--dshp-primary-ink)}
.dshp-attn-portal .dshp-attn-capsule-go:hover,
.dshp-attn-portal .dshp-attn-capsule-later:hover{border-color:var(--dshp-line-strong);background:var(--dshp-hover);color:var(--dshp-ink)}
.dshp-attn-portal .dshp-attn-capsule-go:hover{background:var(--dshp-primary-hover);border-color:var(--dshp-primary-hover);color:var(--dshp-primary-ink)}


/* Glass is a material layer; layout, semantic colours and interactions stay
 * owned by the existing components. No host content is used as a backdrop. */
:is(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full) {
  --ui-glass-blur:blur(22px) saturate(145%);
  --ui-glass-mask-blur:blur(10px) saturate(110%);
  --ui-glass-wash:linear-gradient(128deg,var(--ui-glass-glint),transparent 42%,transparent 72%,var(--ui-glass-glint));
  --ui-material-card:var(--ui-glass-wash),var(--ui-glass-surface);
  --ui-material-inset:var(--ui-glass-chrome);
  --ui-material-reading:var(--ui-glass-dense);
  --ui-water-backdrop:radial-gradient(ellipse at 8% 0%,var(--ui-water-light),transparent 62%),radial-gradient(ellipse at 95% 85%,var(--ui-water-blue),transparent 70%),var(--ui-water-texture),radial-gradient(ellipse at 72% 32%,var(--ui-water-refraction),transparent 52%),linear-gradient(135deg,var(--ui-water-base),var(--ui-water-deep));
  --ui-water-texture:none;
}

/* Self-contained, static caustics. The refracted contour light lives behind
 * the UI, never on text or controls, so it cannot distort their hit targets. */
:is(.dshp-dock,.dshp-root,.rt-dock,.rt-full) {
  --ui-water-texture:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%221400%22%20height%3D%221000%22%20viewBox%3D%220%200%201400%201000%22%3E%3Cdefs%3E%3Cfilter%20id%3D%22water%22%20x%3D%22-20%25%22%20y%3D%22-20%25%22%20width%3D%22140%25%22%20height%3D%22140%25%22%3E%3CfeTurbulence%20type%3D%22fractalNoise%22%20baseFrequency%3D%22.004%20.007%22%20numOctaves%3D%222%22%20seed%3D%228%22%20result%3D%22noise%22%2F%3E%3CfeDisplacementMap%20in%3D%22SourceGraphic%22%20in2%3D%22noise%22%20scale%3D%22100%22%20xChannelSelector%3D%22R%22%20yChannelSelector%3D%22G%22%2F%3E%3CfeGaussianBlur%20stdDeviation%3D%221.3%22%2F%3E%3C%2Ffilter%3E%3ClinearGradient%20id%3D%22light%22%20x2%3D%221%22%20y2%3D%221%22%3E%3Cstop%20stop-color%3D%22%23d5fbff%22%20stop-opacity%3D%22.05%22%2F%3E%3Cstop%20offset%3D%22.45%22%20stop-color%3D%22%23d5fbff%22%20stop-opacity%3D%22.6%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23d5fbff%22%20stop-opacity%3D%22.04%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Cg%20filter%3D%22url%28%23water%29%22%20fill%3D%22none%22%20stroke%3D%22url%28%23light%29%22%3E%3Cpath%20stroke-width%3D%222%22%20d%3D%22M-100%20175C90-40%20395%2065%20555%20225S925%20425%201490%20100M-110%20310C120%2095%20330%20175%20540%20330S1000%20520%201490%20235M-100%20455C100%20230%20380%20290%20605%20455S1030%20645%201490%20390M-100%20615C130%20390%20370%20440%20600%20590S1055%20780%201490%20540M-100%20780C180%20555%20440%20610%20670%20760S1100%20905%201490%20700M-100%20930C200%20715%20430%20770%20695%20910S1130%201060%201490%20875%22%2F%3E%3Cpath%20stroke-width%3D%229%22%20opacity%3D%22.12%22%20d%3D%22M-100%20185C90-30%20395%2075%20555%20235S925%20435%201490%20110M-100%20465C100%20240%20380%20300%20605%20465S1030%20655%201490%20400M-100%20790C180%20565%20440%20620%20670%20770S1100%20915%201490%20710%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E");
}

/* Water belongs to one root in each window. Nested pages reveal that same
 * backdrop instead of restarting a wallpaper in every card. */
.dshp-dock.dshp-studio-dock,
.dshp-root:not(.dshp-dock .dshp-root),
:is(.rt-dock.rt-studio:not(.rt-embedded),.rt-full.rt-studio) {
  background-color:var(--ui-water-base) !important;
  background-image:var(--ui-water-backdrop) !important;
  color:var(--ui-text) !important;
  background-size:auto,auto,1400px 1000px,auto,auto;
  background-position:center,center,center top,center,center;
  border-color:var(--ui-glass-edge);
  box-shadow:0 24px 80px rgb(0 10 24 / .3),inset 0 1px 0 var(--ui-glass-rim),inset 1px 0 0 var(--ui-glass-edge);
}
.dshp-dock.dshp-studio-dock {border-radius:22px;}
.rt-full.rt-studio {border-radius:0;box-shadow:none;}
.dshp-dock.dshp-studio-dock .dshp-dock-head {border-radius:21px 21px 0 0;}

/* Legacy page aliases consume the new material too. This also covers older
 * high-specificity split-pane rules without overriding their layout/state. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) {
  --rt-studio-white:var(--ui-glass-surface);
  --rt-studio-dark:var(--ui-glass-dense);
  --rt-studio-detail:var(--ui-glass-dense);
  --rt-studio-soft:var(--ui-glass-chrome);
  --rt-studio-detail-soft:var(--ui-glass-chrome);
  --rt-bg-surface:var(--ui-glass-surface);
  --rt-bg-subtle:var(--ui-glass-chrome);
}
:is(.dshp-dock,.dshp-root,.dshp-modal,.dshp-auth-modal,.dshp-restart-card) {
  --dshp-paper:var(--ui-glass-surface);
  --dshp-fill:var(--ui-glass-dense);
}

/* Continuous backdrop through both products; scrolling ownership unchanged. */
.dshp-dock.dshp-studio-dock :is(.dshp-dock-body,.dshp-root,.dshp-studio-layout,.dshp-studio-main,.dshp-studio-purgify-host),
:is(.rt-dock.rt-studio,.rt-full.rt-studio) :is(
  .rt-body,.rt-page-content,.rt-workspace-pagehead,.rt-main,.rt-pane:where(:not(:has(>.rt-score-form))),
  .rt-ov-scroll,.rt-settings,.rt-settings-scroll,.rt-ledger,.rt-ledger-main,.rt-ledger-page,
  .rt-collab,.rt-collab-scroll,.rt-sessions,.rt-sessions-scroll,
  .rt-artifacts,.rt-artifacts-scroll,.rt-skills,.rt-skills-workspace,
  .rt-chain,.rt-ap,.rt-ap-h,.rt-hflow-wrap,.rt-rep-list
),
.dshp-dock.dshp-studio-dock .rt-dock.rt-embedded.rt-studio {
  background:transparent !important;
}
.dshp-dock.dshp-studio-dock .rt-dock.rt-embedded.rt-studio {
  border:0;
  border-radius:0;
  box-shadow:none;
}

/* Chrome has a stronger frost than cards. Insets form a thin lit upper rim
 * and a darker lower bevel, rather than an opaque outline around every box. */
.dshp-dock.dshp-studio-dock .dshp-dock-head,
.dshp-root.dshp-studio-root .dshp-studio-nav,
:is(.rt-dock.rt-studio,.rt-full.rt-studio) > .rt-chrome > :is(.rt-nav,.rt-cmd),
:is(.rt-dock.rt-studio,.rt-full.rt-studio) > :is(.rt-subnav,.rt-foot) {
  background:var(--ui-glass-wash),var(--ui-glass-chrome) !important;
  border-color:var(--ui-glass-edge);
  box-shadow:inset 0 1px 0 var(--ui-glass-glint);
  backdrop-filter:var(--ui-glass-blur);
  -webkit-backdrop-filter:var(--ui-glass-blur);
}

/* Shared material for all page families, including the clean workbench. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(
  .rt-card,.rt-ov-facts,.rt-ov-rail,.rt-ov-card,.rt-ledger-stats,.rt-ledger-table,.rt-ledger-list-pane,
  .rt-ledger-detail,.rt-ledger-segments,.rt-table,.rt-settings-summary,.rt-settings-card,
  .rt-collab-section,.rt-collab-config,.rt-collab-card,.rt-collab-role-card,
  .rt-sessions-summary,.rt-sessions-group,.rt-sessions-empty-banner,
  .rt-artifacts-section,.rt-skills-summary,.rt-skills-section,
  .rt-skills-catalog,.rt-skills-detail,.rt-skills-card,.rt-skills-overview,
  .rt-r2-proof,.rt-r2-section,.rt-r2-table-wrap,.rt-r2-group,.rt-r2-item,
  .rt-rep,.rt-rep-group,.rt-rep-step,.rt-evi,.rt-shots,.rt-kb,
  .rt-ap-stage,.rt-ap-col,.rt-hcol,.rt-kb-cat,.rt-kb-tpl,.rt-clip,.rt-hit-row,.rt-atest,.rt-sess
),
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-card,
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page=scores] > .rt-main > .rt-pane,
:is(.dshp-dock,.dshp-root) :is(
  .dshp-clean-card,.dshp-clean-overview .dshp-metrics,.dshp-group,
  .dshp-studio-chapter > .dshp-panel,.dshp-rulelist,.dshp-skilllist,
  .dshp-studio-main .dshp-panel
) {
  background:var(--ui-material-card);
  border:1px solid var(--ui-glass-edge);
  border-radius:var(--ui-radius-panel);
  box-shadow:var(--ui-glass-shadow);
  backdrop-filter:var(--ui-glass-blur);
  -webkit-backdrop-filter:var(--ui-glass-blur);
}
/* Joined summary metrics share one glass slab with quiet inner dividers. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-ledger-stat,.rt-settings-summary-card,.rt-skills-stat,.rt-sessions-stat),
.dshp-studio-root .dshp-clean-overview .dshp-metric {
  background:transparent;
  box-shadow:none;
  border-color:var(--ui-glass-edge);
  border-radius:0;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-ledger-stats,.rt-settings-summary,.rt-skills-summary,.rt-skills-overview,.rt-sessions-summary) {overflow:hidden;}

/* Controls use the same glaze in all modules. Semantic primary, danger and
 * selection fills remain owned by the components; this adds only material. */
:is(.dshp-dock,.dshp-root,.rt-dock.rt-studio,.rt-full.rt-studio) :is(
  button,.rt-btn,.rt-icon-btn,.rt-hbtn,.rt-session-map-button,.dshp-btn,
  .rt-input,.rt-textarea,.rt-settings-control,.rt-skills-search,.dshp-field,.rt-eng-select,select
) {
  box-shadow:var(--ui-glass-control-shadow);
  border-color:var(--ui-glass-edge);
}
:is(.dshp-dock,.dshp-root,.rt-dock.rt-studio,.rt-full.rt-studio) :is(button,input,textarea,select):focus-visible {
  outline:2px solid var(--ui-link);
  outline-offset:3px;
}
:is(.dshp-dock,.dshp-root,.rt-dock.rt-studio,.rt-full.rt-studio) button:not(:disabled):where(:not(.dshp-btn-primary,.dshp-btn-danger,.dshp-btn-solid-danger,.rt-btn-primary,.rt-btn-danger)):hover {
  border-color:var(--ui-line-strong);
}
:is(.dshp-dock,.dshp-root,.rt-dock.rt-studio,.rt-full.rt-studio) :is(
  .rt-input,.rt-textarea,.rt-settings-control,.rt-skills-search,.rt-eng-select,.dshp-field,.dshp-area,.dshp-editor,textarea,select
) {
  /* Source forms have inline/high-specificity fills; all native fields still
   * use this one reading material. Background images retain their carets. */
  background-color:var(--ui-material-reading) !important;
  color:var(--ui-text);
}
/* Native option popups must be opaque; an alpha colour becomes unreadable on
 * Windows where the popup has no relationship to the product backdrop. */
:is(.dshp-dock,.dshp-root,.rt-dock.rt-studio,.rt-full.rt-studio) select option {
  background:var(--ui-surface) !important;
  color:var(--ui-text) !important;
}

/* Reading surfaces keep a dense tint. No per-row blur and no filters on text. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(
  .rt-skills-content,.rt-skills-diagnostics-content,
  .rt-md,.rt-evi-body,.rt-hit-evi,.rt-atest-notes,.rt-clip-body,.rt-kb-body,
  .rt-code,.rt-md-code,.rt-r2-code,.rt-r2-pre,.rt-rep-http
) {
  background:var(--ui-glass-dense);
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-row,.rt-vrow,.rt-score-row,.rt-r2-table) {
  background:transparent;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-row.head,.rt-vrow.head,.rt-score-row.head,.rt-ledger-table-head) {
  background:var(--ui-glass-chrome);
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-row,.rt-vrow,.rt-score-row):hover {
  background:var(--ui-hover);
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-row.sel,.rt-vrow.sel,.rt-row.selected,.rt-row.is-selected) {
  background:var(--ui-selected);
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-toolbar,.rt-livebar,.rt-subtabs,.rt-r2-toolbar,.rt-settings-toolbar,.rt-sessions-toolbar,.rt-collab-toolbar,.rt-session-map-toolbar,.rt-skills-detail-toolbar,.rt-concl,.rt-session-map-header,.rt-session-map-summary,.rt-session-map-metadata,.rt-rep-tools,.rt-evi-head,.rt-rep-req-head,.rt-ap-head,.rt-ap-goal,.rt-rep-stage,.rt-sec,.rt-score-group) {
  background:var(--ui-glass-chrome);
  border-color:var(--ui-glass-edge);
}
/* The canvas owns an opaque water layer so the pale card wash cannot bleach it. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] .rt-session-map-graph-pane {
  background-color:var(--ui-water-base);
  background-image:var(--ui-water-texture),linear-gradient(135deg,var(--ui-water-base),var(--ui-water-deep));
  background-size:1400px 1000px,auto;
  background-position:center top,center;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] .rt-session-map-graph {background:transparent;}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map {background:var(--ui-material-card);border:1px solid var(--ui-glass-edge);border-radius:var(--ui-radius-panel);box-shadow:var(--ui-glass-shadow);backdrop-filter:var(--ui-glass-blur);-webkit-backdrop-filter:var(--ui-glass-blur);}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map.rt-session-map-expanded {background:var(--ui-glass-dense);}

/* The main score has a refracted light band, brighter only at its rim. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-ov-score-feature {
  background:
    radial-gradient(ellipse at 0% 0%,rgb(157 222 255 / .19),transparent 68%),
    linear-gradient(120deg,rgb(48 103 159 / .5),rgb(21 58 91 / .88)),
    var(--ui-feature-surface);
  border-color:rgb(176 223 255 / .4);
  box-shadow:var(--ui-glass-shadow),inset 0 0 28px rgb(135 210 255 / .08);
  backdrop-filter:var(--ui-glass-blur);
  -webkit-backdrop-filter:var(--ui-glass-blur);
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-ov-score-feature::before {
  background:linear-gradient(180deg,transparent,var(--ui-feature-accent) 25%,rgb(226 248 255 / .95) 50%,var(--ui-feature-accent) 75%,transparent);
  box-shadow:0 0 16px rgb(127 208 255 / .25);
}

/* Floating sheets use the same frost but stronger opacity than the canvas. */
:is(.dshp-modal-bg,.dshp-auth-mask,.dshp-restart-mask) {
  background:rgb(5 16 28 / .42);
  backdrop-filter:var(--ui-glass-mask-blur);
  -webkit-backdrop-filter:var(--ui-glass-mask-blur);
}
:is(.dshp-dock,.dshp-root,.dshp-modal-bg,.dshp-auth-mask,.dshp-restart-mask,.rt-dock.rt-studio,.rt-full.rt-studio) :is(
  .dshp-modal,.dshp-auth-modal,.dshp-restart-card,.rt-modal-box,.rt-shot-zoom
) {
  background:var(--ui-glass-wash),var(--ui-glass-dense);
  border:1px solid var(--ui-glass-edge);
  border-radius:var(--ui-radius-panel);
  box-shadow:var(--ui-glass-shadow);
  backdrop-filter:var(--ui-glass-blur);
  -webkit-backdrop-filter:var(--ui-glass-blur);
}

/* Graceful accessibility fallbacks: no animation or full-canvas displacement
 * is required for this skin. Unsupported blur keeps the same legible layout. */
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))) {
  :is(.dshp-dock,.dshp-root,.rt-dock,.rt-full) {--ui-glass-surface:var(--ui-surface);--ui-glass-chrome:var(--ui-nav);--ui-glass-dense:var(--ui-surface);}
}
@media (prefers-reduced-transparency:reduce) {
  :is(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full) {--ui-glass-surface:var(--ui-surface);--ui-glass-chrome:var(--ui-nav);--ui-glass-dense:var(--ui-surface);--ui-glass-blur:none;--ui-glass-mask-blur:none;--ui-water-texture:none;--ui-glass-wash:none;}
}
@media (forced-colors:active) {
  :is(.dshp-dock,.dshp-root,.dshp-auth-mask,.dshp-modal-bg,.dshp-restart-mask,.rt-dock,.rt-full) {--ui-glass-shadow:none;--ui-glass-control-shadow:none;--ui-water-texture:none;--ui-glass-wash:none;--ui-glass-blur:none;--ui-glass-mask-blur:none;}
}

/* Blur creates a containing block for fixed descendants. Drop only ancestor
 * frost while a local fullscreen map or confirmation sheet is open. */
:is(.dshp-dock,.dshp-root,.rt-dock.rt-studio,.rt-full.rt-studio) :has(.rt-session-map-expanded,.dshp-modal-bg,.rt-modal,.rt-shot-zoom) {
  backdrop-filter:none !important;
  -webkit-backdrop-filter:none !important;
}
/* Semantic borders must survive the material's neutral edge treatment. */
:is(.dshp-dock,.dshp-root,.rt-dock.rt-studio,.rt-full.rt-studio) :is(.dshp-btn-danger,.dshp-btn-solid-danger,.rt-btn-danger) {border-color:var(--ui-danger);}
:is(.dshp-dock,.dshp-root,.rt-dock.rt-studio,.rt-full.rt-studio) :is(.dshp-btn-primary,.rt-btn-primary) {border-color:var(--ui-primary);}

/* These compounds outrank the older page-specific layout skins. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(
  .rt-main > .rt-toolbar,
  .rt-session-map .rt-session-map-head,.rt-session-map .rt-session-map-note,
  .rt-session-map .rt-session-map-toolbar,.rt-session-map .rt-session-map-foot
) {background:var(--ui-glass-chrome);border-color:var(--ui-glass-edge);}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map :is(.rt-session-map-layout,.rt-session-map-stats) {background:transparent;}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map .rt-session-map-stat {background:var(--ui-glass-chrome);border-color:var(--ui-glass-edge);}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-toolbar .rt-input {background:var(--ui-glass-dense);}

:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-sec-body,.rt-sessions-group-content) {background:transparent;}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] .rt-cred {background:var(--ui-glass-dense);}
/* This clean wrapper is structural; frost only the actual cards inside it. */
.dshp-studio-root .dshp-studio-purgify {backdrop-filter:none;-webkit-backdrop-filter:none;box-shadow:none;}

:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-shot-zoom-cap {color:var(--ui-text);line-height:var(--ui-leading-body);}

/* Detail content belongs to the enclosing card, just like Overview content.
 * Only code, raw evidence and editable fields receive the denser reading tint. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(
  .rt-ledger-detail-body,.rt-ledger-detail-head,.rt-skills-detail-scroll,
  .rt-artifacts-content,.rt-session-map-layout,.rt-skills-list
) {background:transparent;}
.dshp-studio-root .dshp-studio-nav-item:not([aria-selected=true]) {background:transparent;}

/* Tables, filters and action rows align to the same content lane as Overview.
 * Individual pages keep their own grid columns and scroll containers. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] > .rt-main > .rt-table {
  min-height:0;
  margin:0 var(--rt-page-x) var(--rt-page-y);
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] > .rt-main > .rt-toolbar {
  padding:0 var(--rt-page-x) 14px;
  background:transparent;
  border-bottom:0;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] > .rt-main > :is(.rt-concl,.rt-subtabs) {
  margin:0 var(--rt-page-x) 12px;
  padding:8px 12px;
  background:var(--ui-material-inset);
  border:1px solid var(--ui-glass-edge);
  border-radius:var(--ui-radius-control);
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page=knowledge] :is(.rt-kb-filter,.rt-kb-cats) {
  background:transparent;
  padding:8px var(--rt-page-x) 12px;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-kb-cats:empty {display:none;}

/* Connections keep their visual weight when the camera zooms out. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-edge {
  stroke:color-mix(in srgb,var(--ui-link) 75%,var(--ui-muted));
  stroke-width:2.25;
  stroke-linecap:round;
  stroke-linejoin:round;
  opacity:.9;
  vector-effect:non-scaling-stroke;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-edge.orphan {
  stroke:var(--ui-warning);
}

/* Graph nodes and local metadata use the same surface palette as the cards. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-node rect {
  fill:var(--ui-glass-surface);
  stroke:color-mix(in srgb,var(--ui-muted) 60%,var(--ui-line-strong));
  stroke-width:1.25;
  vector-effect:non-scaling-stroke;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-node.orphan rect {
  stroke:var(--ui-warning);
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-node:hover rect {
  stroke:var(--ui-link);
  stroke-width:1.75;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-node.selected rect {
  fill:var(--ui-selected);
  stroke:var(--ui-link);
  stroke-width:2;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-node:focus-visible rect {
  stroke:var(--ui-link);
  stroke-width:2.5;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content .rt-foot {
  background:transparent;
  color:var(--ui-muted);
  border-color:var(--ui-glass-edge);
}

/* Nested records are insets inside a glass card, not another elevated panel.
 * This keeps dense record pages as quiet as Overview's score list. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(
  .rt-sessions-group .rt-sess,.rt-artifacts-content .rt-cred,
  .rt-artifacts-content .rt-file,.rt-artifacts-content .rt-access,
  .rt-score-detail .rt-hit-row,.rt-r2-section .rt-r2-item,
  .rt-r2-section .rt-r2-group,.rt-rep-group .rt-rep-step
) {
  background:var(--ui-material-inset);
  border:1px solid var(--ui-glass-edge);
  border-radius:var(--ui-radius-control);
  box-shadow:none;
  backdrop-filter:none;
  -webkit-backdrop-filter:none;
}

:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page=scores] > .rt-main > .rt-pane {
  margin:0 var(--rt-page-x) 16px;
  padding:16px;
  border-bottom-color:var(--ui-glass-edge) !important;
}

/* Compact filters and native field variants share one inset/control material. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(
  .rt-ledger-advanced,.rt-settings-localnav,.rt-settings-pagehead-context,
  .rt-skills-filters,.rt-skills-catalog-head
) {background:var(--ui-material-inset);border-color:var(--ui-glass-edge);border-radius:var(--ui-radius-control);}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] .rt-concl-i:not(.on) {background:var(--ui-material-inset);}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-toolbar :is(.rt-input,.rt-session-map-button) {background:var(--ui-material-reading);}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] .rt-skills-card[aria-pressed=true] {background:var(--ui-selected);border-color:var(--ui-link);box-shadow:none;}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] .rt-skills-card:not([aria-pressed=true]):hover {background:var(--ui-hover);border-color:var(--ui-line-strong);}

/* A map is the card; its layout section is only a transparent frame. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-collab-page .rt-collab-scope {background:transparent;border:0;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none;}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] .rt-session-map-detail {background:var(--ui-material-reading);}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-empty,.rt-r2-empty,.rt-skills-empty,.rt-skills-no-results,.rt-skills-status,.rt-skills-loading,.rt-settings-diagnostic-empty,.rt-settings-loading,.rt-sessions-loading,.rt-session-map-empty-info,.rt-ap-none,.rt-rep-no) {
  background:var(--ui-material-inset);
  color:var(--ui-muted);
  border-color:var(--ui-glass-edge);
  border-radius:var(--ui-radius-control);
  font-size:var(--ui-text-helper);
  line-height:var(--ui-leading-body);
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) :is(.rt-session-map-empty,.rt-ledger-detail-empty) {color:var(--ui-muted);font-size:var(--ui-text-body);}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-ap-none,.rt-rep-no) {padding:12px;}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-collab-prompts > .rt-split {background:transparent;border-color:var(--ui-glass-edge);border-radius:var(--ui-radius-control);}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-collab-prompts > .rt-split > .rt-list {background:var(--ui-material-inset);border-color:var(--ui-glass-edge);}

/* Mouse focus and keyboard focus both keep an explicit field accent. */
:is(.dshp-dock,.dshp-root) :is(.dshp-field,.dshp-area,.dshp-editor,select,textarea):focus,
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(.rt-input,.rt-textarea,.rt-settings-control,select,textarea):focus {
  border-color:var(--ui-link);
  box-shadow:var(--ui-glass-control-shadow),0 0 0 1px var(--ui-link);
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map.rt-session-map-expanded {
  background-color:var(--ui-water-base);
  background-image:var(--ui-water-backdrop);
  background-size:auto,auto,1400px 1000px,auto,auto;
  background-position:center,center,center top,center,center;
}
/* Embedded clean lists are quiet insets within the enclosing glass panel. */
.dshp-studio-root .dshp-studio-main :is(.dshp-rulelist,.dshp-skilllist) {
  background:var(--ui-material-inset);
  border-radius:var(--ui-radius-control);
  box-shadow:none;
  backdrop-filter:none;
  -webkit-backdrop-filter:none;
}

/* Report sections use the same heading/content inset as Overview panels. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-r2-section {padding:20px;margin-bottom:16px;}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-r2-section > .rt-r2-h3 {margin:0 0 16px;}

/* Running is host metadata, not inferred traffic or a task handoff. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-flow {
  fill:none;
  stroke:var(--ui-success);
  stroke-linecap:round;
  stroke-dasharray:.01 99.99;
  vector-effect:non-scaling-stroke;
  pointer-events:none;
  animation:dsh-session-map-flow 2.8s linear infinite;
}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-flow-halo{stroke-width:14;opacity:.26}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-flow-point{stroke-width:6;opacity:1}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-live-ring {
  fill:none;
  stroke:var(--ui-success);
  stroke-width:1.5;
  pointer-events:none;
  animation:dsh-session-map-live 2.8s ease-in-out infinite;
}
@keyframes dsh-session-map-flow{from{stroke-dashoffset:0}to{stroke-dashoffset:-100}}
@keyframes dsh-session-map-live{0%,100%{opacity:.25}50%{opacity:.9}}
@media(prefers-reduced-motion:reduce){
  :is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-flow{animation:none;stroke-dashoffset:-50}
  :is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-live-ring{animation:none;opacity:.65}
}

:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map .rt-session-map-node{cursor:grab;touch-action:none}
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-session-map-graph-pane[data-dragging=true] .rt-session-map-node{cursor:grabbing}

/* Keep an opaque, viewport-sized backing store under asynchronous scroll
 * tiles. Never promote the entire long document with transform/will-change:
 * that also changes the containing block of the map and confirmation sheets. */
.dshp-dock.dshp-studio-dock,
.dshp-root.dshp-studio-root,
.rt-full.rt-studio {
  isolation:isolate;
}
.dshp-dock.dshp-studio-dock > .dshp-dock-body,
:is(.rt-dock.rt-studio,.rt-full.rt-studio) > .rt-body {
  background:var(--ui-water-backdrop) !important;
  background-color:var(--ui-water-base) !important;
  background-size:auto,auto,1400px 1000px,auto,auto;
  background-position:center,center,center top,center,center;
  background-attachment:scroll;
}

/* Tall reading panels keep the tint, glint and rim without allocating a live
 * blur layer as tall as their content. Bounded chrome and floating sheets
 * retain the original frost; no scrolling or fixed-position semantics change. */
:is(.rt-dock.rt-studio,.rt-full.rt-studio) .rt-page-content[data-page] :is(
  .rt-settings-card,.rt-ledger-list-pane,.rt-ledger-detail,.rt-ledger-table,
  .rt-table,.rt-r2-section,.rt-r2-group,.rt-rep,.rt-rep-group,
  .rt-sessions-group,.rt-artifacts-section,.rt-skills-catalog,.rt-skills-detail,
  .rt-collab-section,.rt-kb
),
.dshp-studio-root .dshp-studio-main :is(.dshp-clean-card,.dshp-panel) {
  background:var(--ui-glass-wash),var(--ui-glass-dense);
  backdrop-filter:none;
  -webkit-backdrop-filter:none;
}

/* Fullscreen scroll tiles must not sample another viewport-sized live blur
 * or dozens of nested card filters. Keep the water, tint, glint and borders;
 * only bounded chrome and dialog overlays retain live backdrop sampling. */
:is(
  .dshp-dock.dshp-studio-dock[data-fullscreen=true],
  .dshp-dock.dshp-studio-dock:fullscreen,
  .rt-full.rt-studio,
  .rt-dock.rt-studio[data-fullscreen=true]
) {
  backdrop-filter:none !important;
  -webkit-backdrop-filter:none !important;
}
:is(
  .dshp-dock.dshp-studio-dock[data-fullscreen=true],
  .dshp-dock.dshp-studio-dock:fullscreen,
  .rt-full.rt-studio,
  .rt-dock.rt-studio[data-fullscreen=true]
) :is(.rt-page-content[data-page],.dshp-studio-main),
:is(
  .dshp-dock.dshp-studio-dock[data-fullscreen=true],
  .dshp-dock.dshp-studio-dock:fullscreen,
  .rt-full.rt-studio,
  .rt-dock.rt-studio[data-fullscreen=true]
) :is(.rt-page-content[data-page],.dshp-studio-main) :where(*):not(:where(
  .rt-modal,.rt-modal *,.rt-modal-box,.rt-modal-box *,
  .rt-shot-zoom,.rt-shot-zoom *,
  .dshp-modal-bg,.dshp-modal-bg *,
  .dshp-auth-mask,.dshp-auth-mask *,
  .dshp-restart-mask,.dshp-restart-mask *,
  [role=dialog],[role=dialog] *
)) {
  backdrop-filter:none !important;
  -webkit-backdrop-filter:none !important;
}

/* 协同层只读卡片（v1.1.0）：模型画像 / 生效通道 / 校准 / 运行时指标 */
.dshp-coop{grid-column:1/-1;display:grid;gap:4px;margin:0;padding:var(--ui-space-2) var(--ui-space-3);border:1px solid var(--dshp-line);border-radius:var(--ui-radius-panel);background:var(--dshp-paper)}
.dshp-coop-row{display:grid;grid-template-columns:96px minmax(0,1fr);gap:var(--ui-space-2);font-size:var(--ui-text-helper);line-height:var(--ui-leading-body)}
.dshp-coop-row>span{color:var(--dshp-mute)}
.dshp-coop-row>b{font-weight:500;font-family:var(--dshp-mono);overflow-wrap:anywhere}
@media (max-width:640px){.dshp-coop-row{grid-template-columns:minmax(0,1fr)}}

/* __DSH_PRODUCT_SHELL_END__ */
/* Task board / drill / clean side pane. Keep this outside the generated shell marker so
   build-client.mjs refreshes product tokens without dropping these rules. */
/* 三种形态：float 浮在正文上（可拖动、可缩放）；left 贴左边占满整高；right 贴右边占满整高。
   形态只由 data-pane-mode 决定，宽度/位置走内联样式，避免和 .dshp-dock 的浮动窗默认值打架。 */
.dshp-dock.dshp-pane{position:fixed;z-index:10060;display:flex;flex-direction:column;box-sizing:border-box;
  background:var(--ui-surface,var(--dshp-paper,#fff));color:var(--ui-text,var(--dshp-ink,#1b2b40));overflow:hidden;
  min-width:300px;max-width:calc(100vw - 16px);
  /* 底座是玻璃面板：这里必须去掉实时模糊，否则既糊字又给 position:fixed 的地图全屏造包含块。 */
  backdrop-filter:none!important;-webkit-backdrop-filter:none!important;contain:none}
/* 侧栏里也内嵌演练台/会话地图，把这层需要的 --rt-* 全部映射到当前主题的 --ui-*，
   否则浮动/停靠面板里的地图会退回硬编码浅色值（深色模式下白底黑字）。
   .dshp-pane-map 是裸 SessionMap 的宿主，不在 .rt-dock 里，必须单独接一遍。 */
.dshp-dock.dshp-pane,.dshp-pane-map{
  --rt-bg-base:var(--ui-canvas);--rt-bg-surface:var(--ui-surface);--rt-bg-subtle:var(--ui-subtle);
  --rt-bg-raised:var(--ui-hover);--rt-rail:var(--ui-surface);--rt-bg-elevated:var(--ui-surface);
  --rt-border:var(--ui-line);--rt-border-strong:var(--ui-line-strong);
  --rt-ink:var(--ui-text);--rt-muted:var(--ui-muted);--rt-mute:var(--ui-muted);--rt-ink-soft:var(--ui-muted);
  --rt-accent:var(--ui-link);--rt-primary:var(--ui-primary);--rt-accent-strong:var(--ui-primary-hover);
  --rt-accent-soft:var(--ui-selected);--rt-accent-ink:var(--ui-on-primary);
  --rt-success:var(--ui-success);--rt-success-bg:var(--ui-success-bg);
  --rt-warning:var(--ui-warning);--rt-warning-bg:var(--ui-warning-bg);
  --rt-danger:var(--ui-danger);--rt-danger-bg:var(--ui-danger-bg);
  --rt-shadow:var(--ui-panel-shadow);
  --dsw-alias-bg-base:var(--rt-bg-base);--dsw-alias-bg-layer-1:var(--rt-bg-surface);--dsw-alias-bg-layer-2:var(--rt-bg-subtle);
  --dsw-alias-label-primary:var(--rt-ink);--dsw-alias-label-secondary:var(--rt-muted);
  --dsw-alias-border-l1:var(--rt-border);--dsw-alias-brand-primary:var(--rt-accent);
  color-scheme:var(--ui-scheme);background:var(--ui-surface);color:var(--ui-text)}
.dshp-dock.dshp-pane[data-pane-mode="left"]{top:0;left:0;bottom:0;right:auto;height:auto;min-height:0;max-height:none;border-radius:0;
  border-right:1px solid var(--ui-line,var(--dshp-line,#d8e1ed));box-shadow:12px 0 32px rgb(0 0 0 / .14)}
.dshp-dock.dshp-pane[data-pane-mode="right"]{top:0;right:0;bottom:0;left:auto;height:auto;min-height:0;max-height:none;border-radius:0;
  border-left:1px solid var(--ui-line,var(--dshp-line,#d8e1ed));box-shadow:-12px 0 32px rgb(0 0 0 / .14)}
.dshp-dock.dshp-pane[data-pane-mode="float"]{border-radius:12px;
  border:1px solid var(--ui-line,var(--dshp-line,#d8e1ed));
  box-shadow:0 18px 48px rgb(0 0 0 / .22),0 0 0 1px rgb(255 255 255 / .05)}
.dshp-dock.dshp-pane[data-pane-mode="float"] .dshp-pane-head{cursor:grab;user-select:none;touch-action:none}
.dshp-dock.dshp-pane[data-pane-mode="float"] .dshp-pane-head:active{cursor:grabbing}
/* 形态切换：三枚小钮，塞在标题行里，不额外占一条。 */
.dshp-pane-modes{display:inline-flex;flex:0 0 auto;align-items:center;gap:2px;padding:2px;
  border:1px solid var(--ui-line,var(--dshp-line,#d8e1ed));border-radius:8px;background:var(--ui-hover,var(--dshp-fill,#f1f5fa))}
.dshp-pane-head .dshp-pane-mode{min-height:22px;padding:0 7px;border:1px solid transparent;border-radius:6px;
  background:transparent;color:var(--ui-muted,var(--dshp-mute,#64748b));font-size:var(--ui-text-helper,12px);cursor:pointer}
.dshp-pane-head .dshp-pane-mode:hover{background:var(--ui-surface,var(--dshp-paper,#fff));color:var(--ui-text,var(--dshp-ink,#1b2b40))}
.dshp-pane-head .dshp-pane-mode.on{border-color:var(--ui-line-strong,var(--dshp-line,#a3b5cc));
  background:var(--ui-surface,var(--dshp-paper,#fff));color:var(--ui-text,var(--dshp-ink,#1b2b40));font-weight:650}
.dshp-pane-head{display:flex;align-items:center;gap:8px;flex:0 0 auto;flex-wrap:wrap;row-gap:6px;min-height:48px;padding:6px 12px;background:var(--ui-surface,var(--dshp-paper,#fff));border-bottom:1px solid var(--ui-line,var(--dshp-line,#d8e1ed))}
.dshp-pane-head b{font-size:var(--ui-text-control,13px);font-weight:650;white-space:nowrap}
.dshp-pane-tools{display:inline-flex;flex:0 0 auto;align-items:center;gap:6px}
.dshp-pane-tools .dshp-theme-control{margin:0}
.dshp-pane-tools select.dshp-theme-select{width:104px;min-height:26px;height:26px;padding:0 6px}
/* 窄分栏优先保住按钮：标题与品牌块可压缩，按钮永远不换行丢出去。 */
.dshp-pane-sub{flex:1 1 120px}
.dshp-pane-head .dshp-pane-modes{margin-left:auto}
.dshp-pane-brand{display:inline-flex;align-items:center;justify-content:center;width:26px;height:27px;border-radius:var(--ui-radius-control,8px);background:var(--ui-link,var(--dshp-accent,#3f6b52));color:var(--ui-selected-text,#fff);font:650 15px/1 var(--ui-font,system-ui);text-transform:uppercase}
.dshp-pane-sub{min-width:0;flex:1;overflow:hidden;color:var(--ui-muted,var(--dshp-mute,#64748b));font-size:var(--ui-text-helper,12px);text-overflow:ellipsis;white-space:nowrap}
.dshp-pane-head button,.dshp-pane-actions button{appearance:none;min-height:28px;padding:0 9px;border:1px solid var(--ui-line,var(--dshp-line,#d8e1ed));border-radius:var(--ui-radius-control,8px);background:var(--ui-surface,var(--dshp-paper,#fff));color:var(--ui-text,var(--dshp-ink,#1b2b40));cursor:pointer;font:inherit;font-size:var(--ui-text-helper,12px)}
.dshp-pane-head button:hover,.dshp-pane-actions button:hover{background:var(--ui-hover,var(--dshp-fill,#eef3f8));border-color:var(--ui-line-strong,var(--dshp-line,#a3b5cc))}
.dshp-pane-tabs{display:flex;flex:0 0 auto;gap:2px;padding:4px 12px 0;background:var(--ui-surface,var(--dshp-paper,#fff));border-bottom:1px solid var(--ui-line,var(--dshp-line,#d8e1ed));overflow-x:auto}
.dshp-pane-tab{appearance:none;padding:8px 12px;margin-bottom:-1px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--ui-muted,var(--dshp-mute,#64748b));cursor:pointer;font:inherit;font-size:var(--ui-text-control,13px);white-space:nowrap}
.dshp-pane-tab:hover{color:var(--ui-text,var(--dshp-ink,#1b2b40))}
.dshp-pane-tab.on{border-bottom-color:var(--ui-link,var(--dshp-accent,#3f6b52));color:var(--ui-text,var(--dshp-ink,#1b2b40));font-weight:650}
.dshp-pane-body{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}
.dshp-pane-scroll{flex:1;min-height:0;overflow:auto;padding:var(--ui-space-3,12px);background:var(--ui-canvas,var(--dshp-bg,transparent))}
/* 会话地图按分栏自身可用宽度收放：auto-fit 不需要容器查询，
   也就不会给 position:fixed 的地图全屏态造出意外的包含块。 */
.dshp-pane-map{background:var(--ui-canvas)}
.dshp-pane-map .rt-session-map{margin-bottom:0;border:0;border-radius:0;background:transparent}
.dshp-pane-map .rt-session-map-layout{grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));min-height:0}
.dshp-pane-map .rt-session-map-graph-pane{min-height:300px}
.dshp-pane-map .rt-session-map-graph{min-height:300px}
.dshp-pane-map .rt-session-map-detail{min-height:0}
/* 一列布局时详情跟在图下面，别留一条分裂边框。 */
.dshp-pane-map .rt-session-map-graph-pane{border-right:1px solid var(--rt-border)}
.dshp-pane-map .rt-session-map-head,.dshp-pane-map .rt-session-map-toolbar,.dshp-pane-map .rt-session-map-note{padding-left:10px;padding-right:10px}
.dshp-pane-map .rt-session-map-toolbar .rt-session-map-filter{width:84px}
/* 统计条在这层没有 .rt-collab-page 兜底，自己给一套，四格自动换行。 */
.dshp-pane-map .rt-session-map-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:6px;padding:8px 10px;
  border-bottom:1px solid var(--rt-border);background:var(--rt-bg-base)}
.dshp-pane-map .rt-session-map-stat{display:flex;align-items:baseline;justify-content:space-between;gap:6px;min-width:0;
  padding:4px 8px;border:1px solid var(--rt-border);border-radius:8px;background:var(--rt-bg-surface)}
.dshp-pane-map .rt-session-map-stat small{color:var(--rt-muted);font-size:var(--ui-text-helper);line-height:var(--ui-leading-body)}
.dshp-pane-map .rt-session-map-stat b{color:var(--rt-ink);font-size:var(--ui-text-control);font-variant-numeric:tabular-nums}
.dshp-pane-map .rt-session-map-foot{background:var(--rt-bg-surface)}
/* 地图里的小控件跟着当前主题走，别退回硬编码浅色。 */
.dshp-pane-map .rt-session-map .rt-input{background:var(--rt-bg-surface);border-color:var(--rt-border);color:var(--rt-ink)}
.dshp-pane-map .rt-session-map .rt-input option{background:var(--rt-bg-surface);color:var(--rt-ink)}
.dshp-pane-task{margin:0 0 8px;padding:10px 11px;border:1px solid var(--ui-line,var(--dshp-line,#d8e1ed));border-left:3px solid var(--ui-muted,var(--dshp-mute,#64748b));border-radius:var(--ui-radius-control,8px);background:var(--ui-surface,var(--dshp-paper,#fff));color:var(--ui-text,var(--dshp-ink,#1b2b40))}
.dshp-pane-task-head{display:flex;align-items:flex-start;gap:8px}
.dshp-pane-task-name{flex:1;min-width:0;font-size:var(--ui-text-control,13px);font-weight:650;line-height:1.45;overflow-wrap:anywhere}
.dshp-pane-task-desc{margin:3px 0 0;color:var(--ui-muted,var(--dshp-mute,#64748b));font-size:var(--ui-text-helper,12px);line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
.dshp-pane-task-meta{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:6px;color:var(--ui-muted,var(--dshp-mute,#64748b));font-size:var(--ui-text-helper,12px);line-height:1.5}
.dshp-pane-chip{display:inline-flex;flex:none;align-items:center;padding:1px 6px;border:1px solid var(--ui-line,var(--dshp-line,#d8e1ed));border-radius:99px;background:transparent;color:var(--ui-muted,var(--dshp-mute,#64748b));font-size:var(--ui-text-helper,12px);white-space:nowrap}
.dshp-pane-chip.is-wait,.dshp-pane-task-wait{border-color:var(--ui-warning,var(--dshp-warn,#8a5a12));background:var(--ui-warning-bg,#fcf4e4);color:var(--ui-warning,var(--dshp-warn,#8a5a12))}
.dshp-pane-chip.is-live,.dshp-pane-task-live{border-color:var(--ui-success,var(--dshp-ok,#1f7a45));background:var(--ui-success-bg,#e9f5ee);color:var(--ui-success,var(--dshp-ok,#1f7a45))}
.dshp-pane-chip.is-fail,.dshp-pane-task-fail{border-color:var(--ui-danger,var(--dshp-bad,#b63f3f));background:var(--ui-danger-bg,#fbeeed);color:var(--ui-danger,var(--dshp-bad,#b63f3f))}
.dshp-pane-chip.is-quiet{border-color:var(--ui-line,var(--dshp-line,#d8e1ed));background:transparent;color:var(--ui-muted,var(--dshp-mute,#64748b))}
.dshp-pane-chip.is-done,.dshp-pane-task-done{opacity:.7}
.dshp-pane-needs{color:var(--ui-warning,var(--dshp-warn,#8a5a12))}
.dshp-pane-empty{padding:28px 12px;color:var(--ui-muted,var(--dshp-mute,#64748b));font-size:var(--ui-text-helper,12px);line-height:1.6;text-align:center;overflow-wrap:anywhere}
.dshp-pane-actions{display:flex;flex:0 0 auto;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px;border-top:1px solid var(--ui-line,var(--dshp-line,#d8e1ed));background:var(--ui-surface,var(--dshp-paper,#fff))}
.dshp-pane-actions button.primary{border-color:var(--ui-link,var(--dshp-accent,#3f6b52));background:var(--ui-link,var(--dshp-accent,#3f6b52));color:var(--ui-selected-text,#fff)}
.dshp-pane-orch{margin-top:10px;padding-top:10px;border-top:1px solid var(--ui-line,var(--dshp-line,#d8e1ed))}
.dshp-pane-orch-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dshp-pane-orch-label{flex:1 1 auto;min-width:0;color:var(--ui-text,var(--dshp-ink,#1b2b40));font-size:var(--ui-text-label,12px)}
.dshp-pane-orch-fixed{padding:1px 6px;border:1px solid var(--ui-success,var(--dshp-ok,#1f7a45));border-radius:99px;background:var(--ui-success-bg,#e9f5ee);color:var(--ui-success,var(--dshp-ok,#1f7a45));font-size:var(--ui-text-helper,12px)}
.dshp-pane-orch-hint{margin:4px 0 8px;color:var(--ui-muted,var(--dshp-mute,#64748b));font-size:var(--ui-text-helper,12px);line-height:1.55;overflow-wrap:anywhere}
.dshp-pane-error{margin:4px 0 8px;color:var(--ui-danger,var(--dshp-bad,#b63f3f));font-size:var(--ui-text-helper,12px);line-height:1.55;overflow-wrap:anywhere}
.dshp-pane-orch input[type=number]{width:74px;box-sizing:border-box;padding:4px 7px;border:1px solid var(--ui-line,var(--dshp-line,#d8e1ed));border-radius:var(--ui-radius-control,8px);background:var(--ui-surface,var(--dshp-paper,#fff));color:var(--ui-text,var(--dshp-ink,#1b2b40));font:inherit;font-size:var(--ui-text-helper,12px)}
/* 把手方向跟着形态走：贴边拖外侧那条边，浮动窗拖右下角。 */
.dshp-pane-resize{position:absolute;top:0;bottom:0;width:8px;cursor:ew-resize;touch-action:none;background:transparent;z-index:2}
.dshp-dock.dshp-pane[data-pane-mode="left"] .dshp-pane-resize{right:-4px;left:auto}
.dshp-dock.dshp-pane[data-pane-mode="right"] .dshp-pane-resize{left:-4px;right:auto}
.dshp-dock.dshp-pane[data-pane-mode="float"] .dshp-pane-resize{left:auto;right:0;top:auto;bottom:0;width:18px;height:18px;cursor:nwse-resize;
  background:linear-gradient(135deg,transparent 52%,color-mix(in srgb,var(--ui-link,var(--dshp-accent,#3f6b52)) 70%,transparent) 52%)}
.dshp-pane-resize:hover{background:color-mix(in srgb,var(--ui-link,var(--dshp-accent,#3f6b52)) 25%,transparent)}
.dshp-pane-body .rt-dock:not(.rt-embedded){position:relative;inset:auto;width:100%!important;height:100%;max-width:none!important;flex:1;min-width:0;min-height:0;display:flex!important;transform:none!important;opacity:1!important;pointer-events:auto!important;background:transparent!important;box-shadow:none;border:0}
.dshp-pane-body .rt-grip{display:none!important}
/* 清洗页在分栏里跟着 dock-body 的滚动规则走，这里只补底色与最小宽度。 */
.dshp-pane-clean{background:var(--ui-canvas)}
.dshp-pane-clean>.dshp-root{min-height:100%;max-width:none;background:var(--ui-canvas)!important}
.dshp-pane-clean .dshp-studio-layout{min-height:100%}
.dshp-pane-clean .dshp-studio-main{min-width:0}
@media(max-width:640px){
  .dshp-dock.dshp-pane{min-width:0;width:min(100vw,520px)!important}
  .dshp-dock.dshp-pane[data-pane-mode="left"],.dshp-dock.dshp-pane[data-pane-mode="right"]{width:min(100vw,520px)!important}
  .dshp-pane-tabs{padding-left:8px;padding-right:8px}.dshp-pane-tab{padding-left:9px;padding-right:9px}
  .dshp-pane-head{flex-wrap:wrap;min-height:0;padding:6px 8px}
  .dshp-pane-head .dshp-pane-modes{order:3}
}
`;

		function formatSize(bytes) {
			if (typeof bytes !== "number" || !isFinite(bytes) || bytes < 0) return "0 B";
			if (bytes < 1024) return bytes + " B";
			const kb = bytes / 1024;
			return (kb >= 100 ? Math.round(kb) : kb.toFixed(1)) + " KB";
		}

		function statusKind(st) {
			if (st === "applied" || st === "already") return "ok";
			if (st === "pending") return "wait";
			if (st === "unmatched") return "bad";
			if (st === "na") return "ok";
			if (st === "missing_file" || st === "skipped" || st === "unlocated" || st === "off") return "miss";
			return "bad";
		}

		function statusLabel(st, t) {
			if (st === "applied" || st === "already") return t("status.applied");
			if (st === "off") return t("status.skipped");
			if (st === "pending") return t("status.pending");
			if (st === "unmatched") return t("status.unmatched");
			if (st === "skipped") return t("status.skipped");
			if (st === "missing_file") return t("skip");
			if (st === "unlocated") return t("status.unlocated");
			if (st === "na") return t("status.na");
			return st || t("unknown");
		}

		function shimKind(v) {
			if (v === "patched" || v === "n/a") return "ok";
			if (v === "original") return "wait";
			if (v === "missing" || !v) return "miss";
			return "bad";
		}

		function noticeNode(notice) {
			if (!notice || notice.kind === "idle" || !notice.text) return null;
			return h("span", { className: "dshp-notice " + (notice.kind === "error" ? "is-bad" : "is-ok") }, notice.text);
		}

		function Btn(props) {
			const { kind, tiny, children, className, type, ...rest } = props;
			const cls = ["dshp-btn", kind ? "dshp-btn-" + kind : "dshp-btn-ghost", tiny ? "dshp-btn-tiny" : "", className || ""].filter(Boolean).join(" ");
			return h("button", Object.assign({ type: type || "button", className: cls }, rest), children);
		}

		function Pill({ value, label }) {
			const t = useT();
			return h("span", { className: "dshp-pill is-" + statusKind(value) }, label || statusLabel(value, t));
		}

		const LAYER_GROUP = {
			"提示词": "prompt",
			"代码": "code",
			"工具": "tools",
			"0.1.5 兼容": "compat",
			"0.2.0 兼容": "dsh20",
		};
		const GROUP_ORDER = ["prompt", "code", "tools", "compat", "dsh20"];

		function patchRowsOf(state) {
			if (!state || !state.ai_base) return [];
			const fromList = Array.isArray(state.patches) ? state.patches : null;
			const rows = fromList
				? fromList.map((p) => ({
					id: Number(p.id),
					ids: Array.isArray(p.ids) && p.ids.length ? p.ids.map(Number) : [Number(p.id)],
					st: p.status || "missing_file",
					layer: p.layer || "",
					title: p.title || "",
				}))
				: Object.keys(state.patch_status || {}).map((id) => ({
					id: Number(id),
					ids: [Number(id)],
					st: state.patch_status[id],
					layer: "",
					title: "",
				}));
			return rows.filter((r) => r.st && r.st !== "na" && Number.isFinite(r.id));
		}

		function patchIdLabel(r) {
			const ids = Array.isArray(r.ids) && r.ids.length ? r.ids : [r.id];
			return ids.map((id) => "#" + id).join("/");
		}

		function patchTitle(t, state, r) {
			if (r && r.title) return r.title;
			const id = r && typeof r === "object" ? r.id : r;
			const key = "patch." + id;
			const hit = t(key);
			if (hit && hit !== key) return hit;
			const names = state && state.patch_names;
			const name = names && (names[id] || names[String(id)]);
			return name || key;
		}

		function tallyPatches(rows) {
			const out = { applied: 0, pending: 0, unmatched: 0, skipped: 0, total: 0 };
			for (const row of rows || []) {
				out.total += 1;
				if (row.st === "applied" || row.st === "already") out.applied += 1;
				else if (row.st === "pending") out.pending += 1;
				else if (row.st === "unmatched") out.unmatched += 1;
				else out.skipped += 1;
			}
			return out;
		}

		function PatchGroups({ state }) {
			const t = useT();
			const [open, setOpen] = useState({});
			if (!state || !state.patch_status) return h("div", { className: "dshp-skel", style: { height: 120 } });
			const located = !!state.ai_base;
			if (!located) return null;
			const grouped = new Map();
			for (const row of patchRowsOf(state)) {
				const key = LAYER_GROUP[row.layer] || "code";
				if (!grouped.has(key)) grouped.set(key, []);
				grouped.get(key).push(row);
			}
			return GROUP_ORDER.filter((key) => grouped.has(key)).map((key) => {
				const rows = grouped.get(key).slice().sort((a, b) => a.id - b.id);
				if (!rows.length) return null;
				const tally = tallyPatches(rows);
				const notes = [];
				if (tally.pending) notes.push(t("metric.pendingShort", { n: tally.pending }));
				if (tally.unmatched) notes.push(t("metric.unmatchedShort", { n: tally.unmatched }));
				if (tally.skipped) notes.push(t("metric.skipShort", { n: tally.skipped }));
				const expanded = !!open[key];
				return h("div", { key: key, className: "dshp-group" },
					h("button", {
						type: "button",
						className: "dshp-group-h",
						"aria-expanded": expanded ? "true" : "false",
						onClick: () => setOpen((prev) => Object.assign({}, prev, { [key]: !prev[key] })),
					},
						h("strong", null, t("group." + key)),
						h("span", { className: "dshp-count" }, tally.applied + "/" + tally.total + (notes.length ? " · " + notes.join(" · ") : "")),
					),
					expanded ? h("table", { className: "dshp-table" },
						h("thead", null, h("tr", null,
							h("th", null, "#"),
							h("th", null, t("table.patch")),
							h("th", null, t("table.status")),
						)),
						h("tbody", null, rows.map((r) => h("tr", { key: r.ids ? r.ids.join("-") : r.id },
							h("td", { className: "dshp-id" }, patchIdLabel(r)),
							h("td", null, patchTitle(t, state, r)),
							h("td", null, h(Pill, { value: r.st })),
						))),
					) : null,
				);
			});
		}


		function ContinueRetrySection() {
			const t = useT();
			const [cfg, setCfg] = useState(null);
			const [notice, setNotice] = useState({ kind: "idle", text: "" });
			const [busy, setBusy] = useState(false);

			useEffect(() => {
				apiJson("/dsh-purge-safe/continue/settings")
					.then((d) => { if (d && d.ok) setCfg(d); })
					.catch(() => {});
			}, []);

			const save = (patch) => {
				if (!cfg || busy) return;
				const next = { ...cfg, ...patch };
				if (next.autoRetry && !(Number(next.retryMax) > 0)) next.retryMax = 3;
				if (next.autoContinue && !(Number(next.continueMax) > 0)) next.continueMax = 3;
				setCfg(next);
				setBusy(true);
				apiJson("/dsh-purge-safe/continue/settings", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(next),
				})
					.then((d) => {
						if (d && d.ok) {
							setCfg(d);
							setNotice({ kind: "ok", text: t("saved.continue") });
						} else {
							setNotice({ kind: "error", text: t("err.save", { error: (d && d.error) || "" }) });
						}
					})
					.catch((e) => setNotice({ kind: "error", text: t("err.save", { error: e.message }) }))
					.finally(() => setBusy(false));
			};

			if (!cfg) return null;
			return h("div", { className: "dshp-cr" },
				h("div", { className: "dshp-sub" },
					h("h4", null, t("continue.title")),
					noticeNode(notice),
				),
				h("p", { className: "dshp-hint", style: { margin: "0 0 4px", color: "var(--dshp-mute)", fontSize: 12 } }, t("continue.hint")),
				h("div", { className: "dshp-cr-row" },
					h("label", null,
						h("input", {
							type: "checkbox",
							checked: Boolean(cfg.autoRetry),
							disabled: busy,
							onChange: (e) => save({ autoRetry: e.target.checked }),
						}),
						t("continue.autoRetry"),
					),
					h("label", null,
						t("continue.retryMax"),
						h("input", {
							className: "dshp-field dshp-cr-num",
							type: "number",
							min: 0,
							max: 20,
							value: cfg.retryMax,
							disabled: busy,
							onChange: (e) => save({ retryMax: Number(e.target.value) }),
						}),
					),
				),
				h("div", { className: "dshp-cr-row" },
					h("label", null,
						h("input", {
							type: "checkbox",
							checked: Boolean(cfg.autoContinue),
							disabled: busy,
							onChange: (e) => save({ autoContinue: e.target.checked }),
						}),
						t("continue.autoContinue"),
					),
					h("label", null,
						t("continue.continueMax"),
						h("input", {
							className: "dshp-field dshp-cr-num",
							type: "number",
							min: 0,
							max: 20,
							value: cfg.continueMax,
							disabled: busy,
							onChange: (e) => save({ continueMax: Number(e.target.value) }),
						}),
					),
					h("label", null,
						t("continue.text"),
						h("input", {
							className: "dshp-field dshp-cr-text",
							type: "text",
							value: cfg.continueText || "",
							disabled: busy,
							onChange: (e) => save({ continueText: e.target.value }),
						}),
					),
				),
			);
		}

		function RestartAsk(props) {
			const node = h("div", {
				className: "dshp-restart-mask",
				"data-theme": props.theme === "dusk" ? "dusk" : "white",
				role: "dialog",
				"aria-modal": "true",
				"aria-labelledby": "dshp-restart-title",
			},
				h("div", { className: "dshp-restart-card" },
					h("h4", { id: "dshp-restart-title" }, props.t("restart.ask.title")),
					h("p", null, props.t("restart.ask.body")),
					h("div", { className: "dshp-modal-ops" },
						h(Btn, { disabled: props.busy, onClick: props.onLater }, props.t("restart.notNow")),
						h(Btn, { kind: "primary", disabled: props.busy, onClick: props.onRestart }, props.busy ? props.t("btn.restart.busy") : props.t("restart.now")),
					),
				),
			);
			try {
				const rd = require("react-dom");
				if (rd && typeof rd.createPortal === "function" && typeof document !== "undefined" && document.body) {
					return rd.createPortal(node, document.body);
				}
			} catch { /* host 可能没暴露 react-dom */ }
			return node;
		}

		function PurgifySection(props = {}) {
			const t = useT();
			const tRef = useRef(t);
			tRef.current = t;
			const studioChapter = props && props.studioChapter ? props.studioChapter : "patches";
			const [state, setState] = useState(null);
			const [override, setOverride] = useState("");
			const [defaultOverride, setDefaultOverride] = useState("");
			const [overrideLoaded, setOverrideLoaded] = useState(false);
			const [ownServers, setOwnServers] = useState("");
			const [ownLoaded, setOwnLoaded] = useState(false);
			const [patchBusy, setPatchBusy] = useState(false);
			const [updateBusy, setUpdateBusy] = useState(false);
			const [canApplyUpdate, setCanApplyUpdate] = useState(false);
			const [updateJob, setUpdateJob] = useState(null);
			const [askRestart, setAskRestart] = useState(false);
			const [restartBusy, setRestartBusy] = useState(false);
			const suppressRestartAsk = useRef(false);
			const restartSurfaceRef = useRef(uiSurfaceOf() || "");
			const [askUninstall, setAskUninstall] = useState(false);
			const [uninstallBusy, setUninstallBusy] = useState(false);
			const [notice, setNotice] = useState({ kind: "idle", text: "" });
			const [updateNotice, setUpdateNotice] = useState({ kind: "idle", text: "" });
			const [updateInfo, setUpdateInfo] = useState(null);
			const [channel, setChannel] = useState("stable");
			const [pick, setPick] = useState({ stable: "", beta: "" });
			const actionTicket = useRef(0);
			// 按模型族注入内核的开关（/dsh-purge-safe/kernel）。null = 还在读。
			const [fkState, setFkState] = useState(null);
			const [fkBusy, setFkBusy] = useState(false);
			// 破甲内核总开关（/dsh-purge-safe/armor）。null = 还在读。
			const [armorState, setArmorState] = useState(null);
			const [armorBusy, setArmorBusy] = useState(false);
			// 版本更新（GitHub Release）：relState=null 表示还没查过。
			const [relState, setRelState] = useState(null);
			const [relBusy, setRelBusy] = useState(false);
			// 挂载时读缓存（不联网）：启动时插件已在后台查过，这里只负责把「有新版本」显示出来。
			useEffect(() => {
				let alive = true;
				fetch("/dsh-purge-safe/release-check", { cache: "no-store", credentials: "same-origin" })
					.then((r) => r.json())
					.then((d) => { if (alive && d && d.ok !== false) setRelState(d); })
					.catch(() => { /* 读不到缓存就不显示，不打扰 */ });
				return () => { alive = false; };
			}, []);
			const checkReleaseUpdate = useCallback(() => {
				if (relBusy) return;
				setRelBusy(true);
				fetch("/dsh-purge-safe/release-check?refresh=1", { cache: "no-store", credentials: "same-origin" })
					.then((r) => r.json())
					.then((d) => {
						setRelState(d && d.ok !== false ? d : { ok: false, error: (d && d.error) || t("clean.relFailed") });
						if (d && d.ok === false) setNotice({ kind: "error", text: (d.error || t("clean.relFailed")) });
					})
					.catch((e) => setNotice({ kind: "error", text: String(e && e.message ? e.message : e) }))
					.finally(() => setRelBusy(false));
			}, [relBusy, t]);
			// 下载完的「立即重启」：复用既有 /dsh-purge-safe/restart（和面板重启按钮同一实现）。
			const restartAfterUpdate = useCallback(() => {
				if (relBusy) return;
				setRelBusy(true);
				fetch("/dsh-purge-safe/restart", withSurfaceHeaders({
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({}),
				}))
					.then((r) => r.json())
					.then((d) => {
						if (d && d.ok) setNotice({ kind: "ok", text: t("clean.relRestarting") });
						else setNotice({ kind: "error", text: (d && d.error) || t("clean.relRestartFailed") });
					})
					.catch((e) => setNotice({ kind: "error", text: String(e && e.message ? e.message : e) }))
					.finally(() => setRelBusy(false));
			}, [relBusy, t]);
			// 「稍后」：只把提示收起来，暂存不动——下次启动照样会应用。
			const dismissRestart = useCallback(() => {
				setRelState((prev) => Object.assign({}, prev || {}, { dismissed: true }));
			}, []);
			const applyReleaseUpdate = useCallback(() => {				if (relBusy || !relState || !relState.hasUpdate || !relState.asset) return;
				setRelBusy(true);
				fetch("/dsh-purge-safe/release-update", withSurfaceHeaders({
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ assetUrl: relState.asset.url, version: relState.remoteVersion }),
				}))
					.then((r) => r.json())
					.then((d) => {
						if (d && d.ok) {
							setRelState((prev) => Object.assign({}, prev || {}, { staged: d.version }));
							setNotice({ kind: "ok", text: t("clean.relStaged") });
						} else {
							setNotice({ kind: "error", text: (d && d.error) || t("clean.relFailed") });
						}
					})
					.catch((e) => setNotice({ kind: "error", text: String(e && e.message ? e.message : e) }))
					.finally(() => setRelBusy(false));
			}, [relBusy, relState, t]);
			useEffect(() => {
				let alive = true;
				fetch("/dsh-purge-safe/armor", { cache: "no-store", credentials: "same-origin" })
					.then((r) => r.json())
					.then((d) => { if (alive) setArmorState(d && d.ok !== false ? d : null); })
					.catch(() => { if (alive) setArmorState(null); });
				return () => { alive = false; };
			}, []);
			const toggleArmor = useCallback(() => {
				if (armorBusy || !armorState) return;
				setArmorBusy(true);
				const action = armorState.enabled ? "off" : "on";
				fetch("/dsh-purge-safe/armor", withSurfaceHeaders({
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ action }),
				}))
					.then((r) => r.json())
					.then((d) => {
						if (d && d.ok !== false) setArmorState(d);
						else setNotice({ kind: "error", text: (d && d.error) || t("clean.armorFailed") });
					})
					.catch((e) => setNotice({ kind: "error", text: String(e && e.message ? e.message : e) }))
					.finally(() => setArmorBusy(false));
			}, [armorBusy, armorState, t]);
			useEffect(() => {
				let alive = true;
				fetch("/dsh-purge-safe/kernel", { cache: "no-store", credentials: "same-origin" })
					.then((r) => r.json())
					.then((d) => { if (alive) setFkState(d && d.ok !== false ? d : null); })
					.catch(() => { if (alive) setFkState(null); });
				return () => { alive = false; };
			}, []);
			const toggleFamilyKernel = useCallback(() => {				if (fkBusy || !fkState) return;
				setFkBusy(true);
				const next = !fkState.enabled;
				fetch("/dsh-purge-safe/kernel", withSurfaceHeaders({
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ enabled: next }),
				}))
					.then((r) => r.json())
					.then((d) => {
						if (d && d.ok) setFkState((prev) => Object.assign({}, prev || {}, { enabled: d.enabled === true }));
						else setNotice({ kind: "error", text: (d && d.error) || t("clean.kernelFailed") });
					})
					.catch((e) => setNotice({ kind: "error", text: String(e && e.message ? e.message : e) }))
					.finally(() => setFkBusy(false));
			}, [fkBusy, fkState, t]);
			const patchBusyRef = useRef(false);
			const statusReloadTimerRef = useRef(null);
			const statusReloadTriesRef = useRef(0);
			const keepSuccessNoticeRef = useRef(false);
			const overrideRef = useRef("");
			const defaultOverrideRef = useRef("");
			const promptSeededRef = useRef(false);
			const promptDirtyRef = useRef(false);
			const promptAreaRef = useRef(null);
			overrideRef.current = override;
			defaultOverrideRef.current = defaultOverride;

			const readPromptBox = () => {
				const node = promptAreaRef.current;
				const live = node && typeof node.value === "string" ? node.value : overrideRef.current;
				overrideRef.current = live || "";
				return overrideRef.current;
			};


			const loadAll = useCallback((opts) => {
				const quiet = Boolean(opts && opts.quiet) || patchBusyRef.current || keepSuccessNoticeRef.current;
				const tr = tRef.current;
				const emptyState = { ok: false, patches_total: 0, patches_applied: 0, patch_status: {}, shim_cmd: "n/a", shim_ps1: "n/a", shim_bin: "n/a", has_backup: false };
				const holdNotice = () => quiet || patchBusyRef.current || keepSuccessNoticeRef.current;
				const scheduleRetry = () => {
					if (statusReloadTimerRef.current) return;
					if (statusReloadTriesRef.current >= 40) {
						statusReloadTriesRef.current = 0;
						return;
					}
					statusReloadTriesRef.current += 1;
					statusReloadTimerRef.current = setTimeout(() => {
						statusReloadTimerRef.current = null;
						loadAll({ quiet: true });
					}, 700);
				};
				apiJson("/dsh-purge-safe/status")
					.then((d) => {
						if (d && (d.applying === true || d.ready === false)) {
							if (d.ok) {
								setState((prev) => Object.assign({}, prev || {}, d));
								const live = liveElectronSurface();
								const ui = uiSurfaceOf();
								if (live === "desktop" || ui === "desktop" || d.control_surface === "desktop" || d.surface === "desktop") {
									rememberUiSurface("desktop");
									restartSurfaceRef.current = "desktop";
								}
							}
							scheduleRetry();
							return;
						}
						statusReloadTriesRef.current = 0;
						if (d && d.ok) {
							setState(d);
							const live = liveElectronSurface();
							const ui = uiSurfaceOf();
							if (live === "desktop" || ui === "desktop" || d.control_surface === "desktop" || d.surface === "desktop") {
								rememberUiSurface("desktop");
								restartSurfaceRef.current = "desktop";
							}
							if (d.boot_full_quit && !suppressRestartAsk.current) setAskRestart(true);
						} else if (holdNotice()) {
							scheduleRetry();
						} else {
							setState(emptyState);
							setNotice({ kind: "error", text: tr("err.status", { error: (d && d.error) || "bad response" }) });
						}
					})
					.catch((e) => {
						const soft = /timeout|cross-origin|连不上接口/i.test(String((e && e.message) || e || ""));
						if (holdNotice() || soft) {
							scheduleRetry();
							return;
						}
						setState(emptyState);
						setNotice({ kind: "error", text: tr("err.status", { error: e.message }) });
					});
				if (quiet) return;
				apiJson("/dsh-purge-safe/override")
					.then((d) => {
						if (d && d.ok) {
							const packed = typeof d.defaultContent === "string" ? d.defaultContent : "";
							const shown = typeof d.content === "string" ? d.content : packed;
							if (packed) setDefaultOverride(packed);
							if (!promptSeededRef.current || !promptDirtyRef.current) {
								promptSeededRef.current = true;
								setOverride(shown || packed);
							}
							setOverrideLoaded(true);
						} else if (!holdNotice()) {
							setNotice({ kind: "error", text: tr("err.override", { error: (d && d.error) || "" }) });
						}
					})
					.catch((e) => {
						if (holdNotice() || /timeout|cross-origin|连不上接口/i.test(String((e && e.message) || e || ""))) return;
						setNotice({ kind: "error", text: tr("err.override", { error: e.message }) });
					});
				apiJson("/dsh-purge-safe/own-servers")
					.then((d) => {
						if (d && d.ok) {
							setOwnServers(typeof d.content === "string" ? d.content : "");
							setOwnLoaded(true);
						}
					})
					.catch(() => {});
			}, []);

			useEffect(() => {
				loadAll();
				const timer = setTimeout(() => { loadAll(); }, 5000);
				return () => clearTimeout(timer);
			}, [loadAll]);

			const rejectNeedPrompt = useCallback((tr) => {
				setAskRestart(false);
				setNotice({ kind: "error", text: tr("need.prompt") });
				setTimeout(() => window.alert(tr("need.prompt")), 0);
			}, []);

			const doAction = useCallback((action, actionKey) => {
				const tr = tRef.current;
				const label = tr(actionKey);
				const ticket = ++actionTicket.current;
				const run = () => {
					setPatchBusy(true);
					setAskRestart(false);
					setNotice({ kind: "idle", text: "" });
					const applyContent = action === "apply" ? readPromptBox() : "";
					const surface = uiSurfaceOf() || hostSurfaceOf(state);
					const payload = action === "apply" ? { content: applyContent } : {};
					if (surface === "desktop") payload.surface = "desktop";
					fetch("/dsh-purge-safe/" + action, withSurfaceHeaders({
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(payload),
					}))
						.then((r) => r.json())
						.then((d) => {
							if (ticket !== actionTicket.current) return;
							if (responseNeedsPrompt(d)) {
								rejectNeedPrompt(tr);
								return;
							}
							if (!d.ok) {
								setNotice({ kind: "error", text: tr("err.action", { action: label, error: d.error || "" }) });
								return;
							}
							if (action === "apply") {
								if (typeof d.defaultContent === "string") setDefaultOverride(d.defaultContent);
								if (typeof d.override_content === "string") {
									setOverride(d.override_content);
									setOverrideLoaded(true);
								}
							}
							if (action === "apply" && d.complete === false) {
								if (d.prompt_only || !d.ai_base) {
									setNotice({
										kind: "error",
										text: d.error || d.missing_ai_base || tr("metric.unlocated"),
									});
									loadAll();
									return;
								}
								const parts = [];
								if (d.failed > 0) {
									const ids = (d.failed_items || [])
										.map((x) => x.id)
										.filter((id) => id != null)
										.join(",");
									parts.push(
										tr("restart.incomplete.patches", {
											failed: String(d.failed || 0),
											ids: ids || "?",
										}),
									);
								}
								if (d.cmd_flash && d.cmd_flash.ok === false && d.cmd_flash.entry !== "skipped_web") {
									parts.push(
										tr("restart.incomplete.flash", {
											entry: String(d.cmd_flash.entry || "fail"),
										}),
									);
								}
								if (parts.length === 0 && d.host_written === false) parts.push(tr("restart.incomplete.host"));
								if (parts.length === 0) parts.push(d.error || tr("metric.unlocated"));
								setNotice({
									kind: "error",
									text: tr("restart.incomplete", { detail: parts.join("；") }),
								});
								loadAll();
								if (d.ask_restart || d.restarting || d.needs_full_quit) {
									suppressRestartAsk.current = false;
									setAskRestart(true);
								}
								return;
							}
							if (action === "apply") {
								// v1.0.5：装完直接给下一步，别让用户自己猜（T7 面板 toast）。
								setNotice({ kind: "ok", text: tr("ok.done") + " · " + tr("ok.next") });
								loadAll();
								if (d.ask_restart || d.restarting || d.needs_full_quit) {
									suppressRestartAsk.current = false;
									setAskRestart(true);
								}
								return;
							}
							setNotice({ kind: "ok", text: tr("ok.done") });
							loadAll();
						})
						.catch((e) => {
							if (ticket !== actionTicket.current) return;
							setNotice({ kind: "error", text: tr("err.action", { action: label, error: e.message }) });
						})
						.finally(() => {
							if (ticket === actionTicket.current) setPatchBusy(false);
						});
				};
				run();
			}, [loadAll, rejectNeedPrompt, state]);

			const saveOverride = useCallback(() => {
				const tr = t;
				const ticket = ++actionTicket.current;
				const go = () => {
					setPatchBusy(true);
					setAskRestart(false);
					setNotice({ kind: "idle", text: "" });
					const content = readPromptBox();
					fetch("/dsh-purge-safe/override", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ content: content }),
					})
						.then((r) => r.json())
						.then((d) => {
							if (ticket !== actionTicket.current) return;
							if (!d.ok || responseNeedsPrompt(d)) {
								rejectNeedPrompt(tr);
								return;
							}
							if (typeof d.content === "string") {
								overrideRef.current = d.content;
								setOverride(d.content);
							}
							promptDirtyRef.current = false;
							setNotice({ kind: "ok", text: t("saved.override") });
						})
						.catch((e) => {
							if (ticket !== actionTicket.current) return;
							setNotice({ kind: "error", text: t("err.save", { error: e.message }) });
						})
						.finally(() => {
							if (ticket === actionTicket.current) setPatchBusy(false);
						});
				};
				bothInjectEmpty(readPromptBox(), defaultOverrideRef.current).then((empty) => {
					if (ticket !== actionTicket.current) return;
					if (empty) {
						rejectNeedPrompt(tr);
						return;
					}
					go();
				});
			}, [t, rejectNeedPrompt]);

			const restoreOverride = useCallback(() => {
				if (!defaultOverride) return;
				const tr = t;
				const ticket = ++actionTicket.current;
				overrideRef.current = defaultOverride;
				setOverride(defaultOverride);
				setPatchBusy(true);
				setNotice({ kind: "idle", text: "" });
				apiJson("/dsh-purge-safe/override", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ content: defaultOverride }),
				})
					.then((d) => {
						if (ticket !== actionTicket.current) return;
						if (!d || !d.ok) {
							setNotice({ kind: "error", text: tr("err.save", { error: (d && d.error) || "" }) });
							return;
						}
						if (typeof d.content === "string") {
							overrideRef.current = d.content;
							setOverride(d.content);
						}
						promptDirtyRef.current = false;
						setNotice({ kind: "ok", text: tr("saved.restoreInject") });
					})
					.catch((e) => {
						if (ticket !== actionTicket.current) return;
						setNotice({ kind: "error", text: tr("err.save", { error: e.message }) });
					})
					.finally(() => {
						if (ticket === actionTicket.current) setPatchBusy(false);
					});
			}, [defaultOverride, t]);

			const waitHostAfterUninstall = useCallback((tr) => {
				const started = Date.now();
				const ping = () => {
					fetch("/", { cache: "no-store", credentials: "same-origin" })
						.then((r) => {
							if (r.ok) {
								try {
									window.localStorage.removeItem("dshp-theme");
									window.localStorage.removeItem("dshp-theme-mode");
								} catch { /* ignore */ }
								window.location.reload();
								return;
							}
							retry();
						})
						.catch(retry);
				};
				const retry = () => {
					if (Date.now() - started > 90000) {
						setNotice({ kind: "error", text: tr("restart.timeout") });
						setUninstallBusy(false);
						return;
					}
					setTimeout(ping, 500);
				};
				setTimeout(ping, 800);
			}, []);

			const doUninstall = useCallback(() => {
				setUninstallBusy(true);
				setAskUninstall(false);
				setAskRestart(false);
				const tr = tRef.current;
				setNotice({ kind: "ok", text: tr("uninstall.applying") });
				apiJson("/dsh-purge-safe/uninstall", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
					.then((d) => {
						if (!d || !d.ok) throw new Error((d && d.error) || "uninstall failed");
						setNotice({ kind: "ok", text: (d && d.note) || hostText(tr, "uninstall.done", d.surface || hostSurfaceOf(state)) });
						if ((d && d.surface) === "desktop" || (d && d.fullApp) || hostSurfaceOf(state) === "desktop") return;
						waitHostAfterUninstall(tr);
					})
					.catch((e) => {
						const msg = String((e && e.message) || e || "");
						if (/failed to fetch|networkerror|load failed/i.test(msg)) {
							setNotice({ kind: "ok", text: hostText(tr, "uninstall.done", hostSurfaceOf(state)) });
							if (hostSurfaceOf(state) === "desktop") return;
							waitHostAfterUninstall(tr);
							return;
						}
						setNotice({ kind: "error", text: tr("uninstall.fail", { error: msg }) });
						setUninstallBusy(false);
					});
			}, [state, waitHostAfterUninstall]);

			const s = state;
			const located = !!(s && s.ai_base);
			const hostSurface = hostSurfaceOf(s);
			const desktopLikely = hostSurface === "desktop";
			const sealedReady = !located && !!(s && (
				s.asar_still_sealed
				|| (desktopLikely && (s.desktop_exe || s.desktop_install))
			));
			const patchesLost = !located && !!(s && s.patches_lost);
			const tally = located ? tallyPatches(patchRowsOf(s)) : { applied: 0, pending: 0, unmatched: 0, skipped: 0, total: 0 };
			const total = tally.total;
			const applied = tally.applied;
			const pct = located && total ? Math.round((applied / total) * 100) : 0;
			const metricNotes = [];
			if (tally.pending) metricNotes.push(t("metric.pendingShort", { n: tally.pending }));
			if (tally.unmatched) metricNotes.push(t("metric.unmatchedShort", { n: tally.unmatched }));
			if (tally.skipped) metricNotes.push(t("metric.skipShort", { n: tally.skipped }));

			const localVer = s && typeof s.plugin_version === "string" ? s.plugin_version.trim() : ((updateInfo && updateInfo.localVersion) || "");

			// 协同层只读卡片（v1.1.0）：把「按哪个模型、走哪条通道、实测校准、跑了多少」摊在面板上。
			// 数据来自 /dsh-purge-safe/status 的 armor / metrics 字段；缺字段就整块不渲染，不猜。
			const coopStrip = (() => {
				if (!s) return null;
				const a = s.armor || null;
				const m = s.metrics || null;
				if (!a && !m) return null;
				const rows = [];
				const prof = a && a.profile ? a.profile : null;
				const profText = prof
					? (([prof.provider, prof.model].filter(Boolean).join(" / ") || prof.label || prof.family || "")
						+ (prof.recommendedMode ? " → " + prof.recommendedMode : ""))
					: t("coop.unknown");
				rows.push(h("div", { className: "dshp-coop-row", key: "profile" },
					h("span", null, t("coop.profile")), h("b", null, profText)));
				const channelText = (a ? (a.effective_mode || a.mode || "—") : "—")
					+ (a && a.pinned ? t("coop.pinned") : (a && a.auto_profile === false ? t("coop.autoOff") : ""));
				rows.push(h("div", { className: "dshp-coop-row", key: "channel" },
					h("span", null, t("coop.channel")), h("b", null, channelText)));
				if (a && a.calibration) {
					rows.push(h("div", { className: "dshp-coop-row", key: "calibration" },
						h("span", null, t("coop.calibration")), h("b", null, a.calibration)));
				}
				if (a && a.budget_ab) {
					rows.push(h("div", { className: "dshp-coop-row", key: "budget_ab" },
						h("span", null, t("coop.budgetAb")), h("b", null, a.budget_ab)));
				}
				if (m) {
					const parts = [];
					const injectN = (m.byKind && m.byKind.inject) || 0;
					const kb = m.avgInjectBytes ? (m.avgInjectBytes / 1024).toFixed(1) + "KB" : "—";
					parts.push(t("coop.injectN", { n: injectN, kb: kb }));
					if (m.subagentTurns) parts.push(t("coop.subN", { n: m.subagentTurns }));
					if (m.trim && m.trim.count) parts.push(t("coop.trimN", { n: m.trim.count, kb: (m.trim.savedBytes / 1024).toFixed(1) }));
					if (m.gatewayFails) parts.push(t("coop.gwN", { n: m.gatewayFails }));
					rows.push(h("div", { className: "dshp-coop-row", key: "metrics" },
						h("span", null, t("coop.metrics")), h("b", null, parts.join(" · "))));
				}
				return h("div", { className: "dshp-coop", "data-coop": "1", "aria-label": t("coop.profile") }, rows);
			})();
			return h("section", { className: "dshp-clean-page dshp-studio-purgify", "aria-label": t("purge.title") },
				h("div", {
					className: "dshp-studio-chapter dshp-studio-patches",
					id: "dshp-studio-panel-patches",
					"data-studio-chapter": "patches",
					hidden: studioChapter !== "patches",
					"aria-hidden": studioChapter !== "patches",
				},
					h("header", { className: "dshp-clean-heading" },
						h("div", null,
							h("div", { className: "dshp-kicker" }, t("purge.title")),
							h("h3", { className: "dshp-title" }, t("clean.workspace")),
							h("p", { className: "dshp-clean-description" }, t("clean.description")),
						),
						h("div", { className: "dshp-clean-version" },
							h("span", { className: "dshp-pill" }, t("surface." + hostSurface)),
							h("div", { className: "dshp-now" },
								h("span", { className: "dshp-now-label" }, t("channel.local")),
								h("b", { className: "dshp-now-ver" }, localVer ? "v" + localVer : "—"),
								h("em", { className: "dshp-now-mark" }, t("update.current")),
							),
						),
					),
					h("div", { className: "dshp-clean-overview" },
						s ? h("div", { className: "dshp-metrics" },
							h("div", { className: "dshp-metric" },
								h("small", { className: "dshp-clean-metric-label" }, t("clean.metricPatches")),
								h("b", null, located ? (applied + " / " + total) : (patchesLost ? t("metric.lost.count") : (sealedReady ? t("metric.sealed.count") : t("metric.unlocated.count")))),
								h("span", null, !located ? (patchesLost ? t("metric.lost") : (sealedReady ? t("metric.sealed") : t("metric.unlocated"))) : (metricNotes.length ? metricNotes.join(" · ") : t("metric.purged"))),
							),
							h("div", { className: "dshp-metric" },
								h("small", { className: "dshp-clean-metric-label" }, t("clean.metricShim")),
								h("b", { style: { fontSize: 13, fontFamily: "var(--dshp-mono)", fontWeight: 500 } },
									h("span", { className: "dshp-pill is-" + shimKind(s.shim_cmd) }, "cmd"), " ",
									h("span", { className: "dshp-pill is-" + shimKind(s.shim_ps1) }, "ps1"), " ",
									h("span", { className: "dshp-pill is-" + shimKind(s.shim_bin || "missing") }, "unix"),
								),
								h("span", null, (s.shim_cmd === "n/a" && s.shim_ps1 === "n/a" && (s.shim_bin === "n/a" || !s.shim_bin)) ? t("metric.shim.na") : t("metric.shim")),
							),
							h("div", { className: "dshp-metric" },
								h("small", { className: "dshp-clean-metric-label" }, t("clean.metricBackup")),
								h("b", null, s.has_backup ? t("metric.bak.yes") : t("metric.bak.no")),
								h("span", null, t("metric.bak.hint")),
							),
							h("div", { className: "dshp-metric dshp-metric-kernel", "data-family-kernel": fkState ? (fkState.enabled ? "on" : "off") : "loading" },								h("small", { className: "dshp-clean-metric-label" }, t("clean.metricKernel")),
								h("b", null, fkState ? (fkState.enabled ? t("clean.kernelOn") : t("clean.kernelOff")) : "…"),
								h("button", {
									type: "button",
									className: "dshp-btn" + (fkState && fkState.enabled ? " dshp-btn-primary" : ""),
									disabled: fkBusy || !fkState,
									onClick: toggleFamilyKernel,
									"aria-pressed": Boolean(fkState && fkState.enabled),
								}, fkBusy ? t("clean.kernelBusy") : (fkState && fkState.enabled ? t("clean.kernelDisable") : t("clean.kernelEnable"))),
								h("span", null, t("clean.kernelHint")),
							),
							h("div", { className: "dshp-metric dshp-metric-armor", "data-armor": armorState ? (armorState.enabled ? "on" : "off") : "loading" },
								h("small", { className: "dshp-clean-metric-label" }, t("clean.metricArmor")),
								h("b", null, armorState ? (armorState.enabled ? t("clean.armorOn") : t("clean.armorOff")) : "…"),
								h("button", {
									type: "button",
									className: "dshp-btn" + (armorState && armorState.enabled ? " dshp-btn-primary" : ""),
									disabled: armorBusy || !armorState,
									onClick: toggleArmor,
									"aria-pressed": Boolean(armorState && armorState.enabled),
								}, armorBusy ? t("clean.kernelBusy") : (armorState && armorState.enabled ? t("clean.armorDisable") : t("clean.armorEnable"))),
								h("span", null, armorState && armorState.mode ? t("clean.armorMode") + " · " + String(armorState.effectiveMode || armorState.mode) : t("clean.armorHint")),
							),
							h("div", { className: "dshp-metric dshp-metric-release", "data-release": !relState ? "idle" : (relState.staged ? "staged" : (relState.hasUpdate ? "available" : "current")) },
								h("small", { className: "dshp-clean-metric-label" }, t("clean.metricRelease")),
								h("b", null, !relState
									? (localVer ? "v" + localVer : "—")
									: relState.staged
										? "v" + relState.staged
										: (relState.hasUpdate ? "v" + relState.remoteVersion + " " + t("clean.relAvailable") : t("clean.relCurrent"))),
								h("button", {
									type: "button",
									className: "dshp-btn" + (relState && relState.hasUpdate && !relState.staged ? " dshp-btn-primary" : ""),
									disabled: relBusy || Boolean(relState && relState.staged && relState.dismissed),
									onClick: relState && relState.staged
										? (relState.dismissed ? checkReleaseUpdate : restartAfterUpdate)
										: (relState && relState.hasUpdate ? applyReleaseUpdate : checkReleaseUpdate),
									"aria-label": t("clean.metricRelease"),
								}, relBusy
									? t("clean.kernelBusy")
									: relState && relState.staged
										? (relState.dismissed ? t("clean.relCheck") : t("clean.relRestartNow"))
										: relState && relState.hasUpdate
											? t("clean.relUpdate")
											: t("clean.relCheck")),
								relState && relState.staged && !relState.dismissed
									? h("button", {
										type: "button",
										className: "dshp-btn",
										style: { marginTop: "4px" },
										onClick: dismissRestart,
									}, t("clean.relLater"))
									: null,
								h("span", null, !relState
									? t("clean.relHint")
									: relState.ok === false
										? (relState.error || t("clean.relFailed"))
										: relState.staged
											? (relState.dismissed ? t("clean.relStagedHint") : t("clean.relStagedHintLater"))
											: relState.hasUpdate
												? t("clean.relUpdateHint")
												: t("clean.relCurrentHint")),
							),
						) : h("div", { className: "dshp-metrics" },
							h("div", { className: "dshp-metric" }, h("div", { className: "dshp-skel" }), h("div", { className: "dshp-skel", style: { width: "40%" } })),
							h("div", { className: "dshp-metric" }, h("div", { className: "dshp-skel" }), h("div", { className: "dshp-skel", style: { width: "40%" } })),
							h("div", { className: "dshp-metric" }, h("div", { className: "dshp-skel" }), h("div", { className: "dshp-skel", style: { width: "40%" } })),
						),
						h("div", { className: "dshp-clean-progress" }, h("span", null, t("clean.progress")), h("b", null, located && total ? pct + "%" : "—")),
						h("div", { className: "dshp-bar", role: "progressbar", "aria-label": t("clean.progress"), "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": located && total ? pct : undefined }, h("i", { style: { width: pct + "%" } })),
						coopStrip,
					),
					h("div", { className: "dshp-clean-grid" },
						h("section", { className: "dshp-clean-card dshp-clean-patches", "aria-labelledby": "dshp-clean-patches-title" },
							h("header", { className: "dshp-clean-card-head" },
								h("h4", { id: "dshp-clean-patches-title" }, t("clean.patches")),
								h("p", null, t("clean.patchesHint")),
							),
							h("div", { className: "dshp-clean-groups" }, h(PatchGroups, { state: s })),
							h("div", { className: "dshp-row dshp-clean-actions" },
								h(Btn, { kind: "primary", disabled: patchBusy || uninstallBusy, onClick: () => doAction("apply", "action.apply") }, patchBusy ? t("btn.apply.busy") : t("btn.apply")),
								h(Btn, { kind: "danger", disabled: patchBusy || uninstallBusy, onClick: () => doAction("revert", "action.revert") }, t("btn.revert")),
								h(Btn, { kind: "solid-danger", disabled: patchBusy || uninstallBusy, onClick: () => setAskUninstall(true) }, uninstallBusy ? t("btn.uninstall.busy") : t("btn.uninstall")),
							),
							s && s.ai_base && s.override_status === "missing" ? h("p", { className: "dshp-hint", style: { margin: "8px 0 0", color: "var(--dshp-mute)", fontSize: 12 } }, t("warn.noInject")) : null,
						),
					),
				),
				notice.text ? h("div", { className: "dshp-clean-feedback", role: "status" }, noticeNode(notice)) : null,
				h("div", { className: "dshp-clean-config" },
					h("div", {
						className: "dshp-studio-chapter dshp-studio-prompt",
						id: "dshp-studio-panel-prompt",
						"data-studio-chapter": "prompt",
						hidden: studioChapter !== "prompt",
						"aria-hidden": studioChapter !== "prompt",
					},
						h("section", { className: "dshp-clean-card dshp-clean-prompt", "aria-labelledby": "dshp-clean-prompt-title" },
							h("div", { className: "dshp-sub" },
								h("h4", { id: "dshp-clean-prompt-title" }, t("override.title")),
								h("div", { className: "dshp-row", style: { margin: 0 } },
									h(Btn, { kind: "primary", tiny: true, disabled: patchBusy || !overrideLoaded, onClick: saveOverride }, t("btn.saveInject")),
								h(Btn, { tiny: true, disabled: patchBusy || !overrideLoaded || !defaultOverride, onClick: restoreOverride }, t("btn.restoreInject")),
							),
						),
							h("p", { className: "dshp-clean-description" }, t("clean.promptHint")),
							h("textarea", {
								className: "dshp-area",
								"aria-labelledby": "dshp-clean-prompt-title",
								ref: promptAreaRef,
								value: override,
								onChange: (e) => { promptDirtyRef.current = true; overrideRef.current = e.target.value; setOverride(e.target.value); },
								spellCheck: false,
								placeholder: "",
							}),
							promptBoxEmpty(override) ? h("p", { className: "dshp-hint", style: { margin: "8px 0 0", color: "var(--dshp-danger, #c44)", fontSize: 12 } }, t("need.prompt")) : null,
						),
					),
					h("div", {
						className: "dshp-studio-chapter dshp-studio-servers",
						id: "dshp-studio-panel-servers",
						"data-studio-chapter": "servers",
						hidden: studioChapter !== "servers",
						"aria-hidden": studioChapter !== "servers",
					},
						h("section", { className: "dshp-clean-card dshp-clean-servers", "aria-labelledby": "dshp-clean-servers-title" },
							h("div", { className: "dshp-sub" },
								h("h4", { id: "dshp-clean-servers-title" }, t("own.title")),
								h("div", { className: "dshp-row", style: { margin: 0 } },
									h(Btn, {
									kind: "primary",
									tiny: true,
									disabled: !ownLoaded,
									onClick: () => {
										fetch("/dsh-purge-safe/own-servers", {
											method: "POST",
											headers: { "content-type": "application/json" },
											body: JSON.stringify({ content: ownServers }),
										}).then((r) => r.json()).then((d) => {
											if (!d || !d.ok) { setNotice({ kind: "error", text: (d && d.error) || t("err.override", { error: "" }) }); return; }
											if (typeof d.content === "string") setOwnServers(d.content);
											setNotice({ kind: "ok", text: d.dropped > 0 ? t("saved.own.dropped", { n: d.dropped }) : t("saved.own") });
										}).catch((e) => setNotice({ kind: "error", text: e.message }));
									},
								}, t("own.save")),
							),
						),
							h("p", { className: "dshp-clean-description" }, t("clean.serversHint")),
							h("textarea", {
								className: "dshp-area",
								"aria-labelledby": "dshp-clean-servers-title",
								value: ownServers,
								onChange: (e) => setOwnServers(e.target.value),
								spellCheck: false,
								rows: 4,
								style: { minHeight: 96 },
							}),
							h("p", { className: "dshp-hint", style: { margin: "8px 0 0", color: "var(--dshp-mute)", fontSize: 12 } }, t("own.hint")),
						),
					),
				),
				askUninstall ? h("div", {
					className: "dshp-modal-bg",
					role: "dialog",
					"aria-modal": "true",
					"aria-labelledby": "dshp-uninstall-title",
					onClick: (e) => { if (e.target === e.currentTarget && !uninstallBusy) setAskUninstall(false); },
				},
					h("div", { className: "dshp-modal" },
						h("h4", { id: "dshp-uninstall-title" }, t("uninstall.title")),
						h("p", null, t("uninstall.body")),
						h("div", { className: "dshp-modal-ops" },
							h(Btn, { disabled: uninstallBusy, onClick: () => setAskUninstall(false) }, t("uninstall.cancel")),
							h(Btn, { kind: "solid-danger", disabled: uninstallBusy, onClick: doUninstall }, t("uninstall.confirm")),
					),
					),
				) : null,
				askRestart ? h(RestartAsk, {
					t: t,
					theme: readTheme(),
					busy: restartBusy,
					onLater: () => { suppressRestartAsk.current = true; setAskRestart(false); },
					onRestart: () => restartDsh(setNotice, setRestartBusy, t, restartSurfaceRef.current || uiSurfaceOf() || hostSurface || ""),
				}) : null,
			);
		}

		function ruleLabel(r) {
			if (!r) return "";
			if (r.name !== r.id) return r.name + " (" + r.id + ")";
			return r.id;
		}

		function RulesSection() {
			const t = useT();
			const tRef = useRef(t);
			tRef.current = t;
			const [st, setSt] = useState(null);
			const [editId, setEditId] = useState(null);
			const [editName, setEditName] = useState("");
			const [editTarget, setEditTarget] = useState("AGENTS.md");
			const [content, setContent] = useState("");
			const [newId, setNewId] = useState("");
			const [newName, setNewName] = useState("");
			const [newTarget, setNewTarget] = useState("AGENTS.md");
			const [busy, setBusy] = useState(false);
			const [notice, setNotice] = useState({ kind: "idle", text: "" });

			const loadStatus = useCallback(() => {
				const tr = tRef.current;
				let cwd = "";
				try { cwd = clientCurrentCwd(); } catch { /* ignore */ }
				rulesApi("status", cwd ? { cwd: cwd } : undefined)
					.then((d) => {
						if (d && d.ok) setSt(d);
						else {
							setSt({ ok: false, rules: [], active: null });
							setNotice({ kind: "error", text: tr("err.rules", { error: (d && d.error) || "bad response" }) });
						}
					})
					.catch((e) => {
						setSt({ ok: false, rules: [], active: null });
						setNotice({ kind: "error", text: tr("err.rules", { error: e.message }) });
					});
			}, []);

			useEffect(() => { loadStatus(); }, [loadStatus]);

			const doPost = useCallback((action, payload, after) => {
				setBusy(true);
				setNotice({ kind: "idle", text: "" });
				rulesApi(action, payload)
					.then((d) => {
						if (d && d.ok) {
							setNotice({ kind: "ok", text: t("ok.done") });
							if (action === "save" || action === "activate") warnNeedPrompt(d, t);
							loadStatus();
							if (after) after();
						} else {
							warnNeedPrompt(d, t);
							setNotice({ kind: "error", text: t("err.action", { error: (d && d.error) || "" }) });
						}
					})
					.catch((e) => setNotice({ kind: "error", text: t("err.action", { error: e.message }) }))
					.finally(() => setBusy(false));
			}, [loadStatus, t]);

			const openRule = useCallback((id) => {
				setBusy(true);
				rulesApi("read", { id: id })
					.then((d) => {
						if (d.ok) {
							setEditId(id);
							setEditName(d.name || id);
							setEditTarget(d.target || "AGENTS.md");
							setContent(typeof d.content === "string" ? d.content : "");
						} else setNotice({ kind: "error", text: t("err.read", { error: d.error || "" }) });
					})
					.catch((e) => setNotice({ kind: "error", text: t("err.read", { error: e.message }) }))
					.finally(() => setBusy(false));
			}, [t]);

			const clearEditor = () => {
				setEditId(null);
				setEditName("");
				setEditTarget("AGENTS.md");
				setContent("");
			};

			let list;
			if (!st) {
				list = h("div", { className: "dshp-skel", style: { height: 80, margin: 12 } });
			} else if (!st.rules || st.rules.length === 0) {
				list = h("p", { className: "dshp-empty" }, t("rules.empty"));
			} else {
				list = st.rules.map((r) => {
					const isActive = r.id === st.active;
					const isEdit = r.id === editId;
					return h("div", {
						key: r.id,
						className: "dshp-ruleitem" + (isEdit ? " is-edit" : ""),
						role: "button",
						tabIndex: 0,
						onClick: () => openRule(r.id),
						onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openRule(r.id); } },
					},
						h("div", { className: "dshp-rule-main" },
							h("span", { className: "dshp-rule-name" },
								ruleLabel(r),
								isActive ? h("span", { className: "dshp-pill is-ok" }, t("pill.current")) : null,
							),
							h("span", { className: "dshp-rule-meta" }, r.target + " · " + formatSize(r.size)),
						),
						h("div", { className: "dshp-rule-ops" },
							h(Btn, {
								tiny: true,
								kind: isActive ? undefined : "primary",
								disabled: busy || isActive,
								onClick: (e) => {
									e.stopPropagation();
									if (!isActive) doPost("activate", { id: r.id });
								},
							}, isActive ? t("btn.inUse") : t("btn.use")),
							h(Btn, {
								tiny: true,
								kind: "danger",
								disabled: busy,
								onClick: (e) => {
									e.stopPropagation();
									if (!window.confirm(t("confirm.delete", { id: r.id }))) return;
									if (editId === r.id) clearEditor();
									doPost("delete", { id: r.id });
								},
							}, t("delete")),
						),
					);
				});
			}

			const policyValue = (st && typeof st.workspace_policy === "string") ? st.workspace_policy : "fallback";
			const policyOptions = (st && Array.isArray(st.workspace_policies) && st.workspace_policies.length) ? st.workspace_policies : ["fallback", "strict", "always"];
			const cwdCandidates = (st && Array.isArray(st.cwd_candidates)) ? st.cwd_candidates : [];
			const cwdValue = (st && typeof st.cwd === "string") ? st.cwd : "";
			return h("section", { className: "dshp-panel", "aria-label": t("rules.title") },
				h("div", { className: "dshp-head" },
					h("h3", { className: "dshp-title" }, t("rules.title")),
					h("div", { className: "dshp-row", style: { margin: 0 } },
						noticeNode(notice),
						h(Btn, {
							tiny: true,
							kind: "danger",
							disabled: busy,
							onClick: () => {
								if (!window.confirm(t("rules.reset.confirm"))) return;
								clearEditor();
								doPost("reset", {});
							},
						}, t("rules.reset")),
					),
				),
				h("div", { className: "dshp-block" },
					h("div", { className: "dshp-policy-row" },
						h("label", { htmlFor: "dshp-policy-select" }, t("policy.title")),
						h("select", {
							id: "dshp-policy-select",
							className: "dshp-field",
							value: policyValue,
							disabled: busy || !st,
							onChange: (e) => doPost("set-policy", { policy: e.target.value }),
						}, policyOptions.map((p) => h("option", { key: p, value: p }, t("policy." + p)))),
					),
					h("p", { className: "dshp-block-hint" }, t("policy.hint")),
				),
				h("div", { className: "dshp-block" },
					h("div", { className: "dshp-block-head" },
						h("h4", null, t("cwd.title")),
						h(Btn, {
							tiny: true,
							disabled: busy,
							onClick: () => {
								let cwd = cwdValue;
								if (!cwd) { try { cwd = clientCurrentCwd(); } catch { /* ignore */ } }
								doPost("scan-cwd", cwd ? { cwd: cwd } : {});
							},
						}, t("cwd.rescan")),
					),
					cwdValue ? h("p", { className: "dshp-cwd-path" }, cwdValue) : null,
					(!st || !cwdValue)
						? h("p", { className: "dshp-empty" }, t("cwd.no.workspace"))
						: (cwdCandidates.length === 0
							? h("p", { className: "dshp-empty" }, t("cwd.empty"))
							: h("div", { className: "dshp-cwd-list" }, cwdCandidates.map((item) => h("label", {
								key: item.path,
								className: "dshp-cwd-item" + (item.selected ? " is-on" : ""),
							},
								h("input", {
									type: "checkbox",
									checked: Boolean(item.selected),
									disabled: busy,
									onChange: (e) => doPost("toggle-cwd", { path: item.path, enabled: e.target.checked }),
								}),
								h("div", { className: "dshp-cwd-main" },
									h("div", { className: "dshp-cwd-name" },
										h("span", null, item.name),
										h("span", { className: "dshp-cwd-badge" }, t("cwd.scope." + (item.scope || "cwd"))),
										h("span", { className: "dshp-cwd-size" }, formatSize(item.size || 0)),
									),
									h("div", { className: "dshp-cwd-sub" }, item.path),
									item.preview ? h("div", { className: "dshp-cwd-prev" }, item.preview) : null,
								),
							)))),
					h("p", { className: "dshp-block-hint" }, t("cwd.hint")),
				),
				h("div", { className: "dshp-block" },
				h("div", { className: "dshp-split" },
					h("div", { className: "dshp-rulelist" },
						h("div", { className: "dshp-rulebody" }, list),
						h("div", { className: "dshp-create" },
							h("div", { className: "dshp-create-row" },
								h("input", { className: "dshp-field", placeholder: t("ph.id"), value: newId, onChange: (e) => setNewId(e.target.value) }),
								h("input", { className: "dshp-field", placeholder: t("ph.alias"), value: newName, onChange: (e) => setNewName(e.target.value) }),
								h("select", { className: "dshp-field", style: { minWidth: 120, flex: "0 0 auto" }, value: newTarget, onChange: (e) => setNewTarget(e.target.value) },
									TARGETS.map((x) => h("option", { key: x, value: x }, x))),
								h(Btn, {
									kind: "primary",
									tiny: true,
									disabled: busy,
									onClick: () => {
										const id = newId.trim();
										if (!id) { setNotice({ kind: "error", text: t("need.id") }); return; }
										const name = newName.trim() || id;
										const target = newTarget;
										doPost("save", { id, content: "", name, target }, () => {
											setEditId(id);
											setEditName(name);
											setEditTarget(target);
											setContent("");
										});
										setNewId(""); setNewName(""); setNewTarget("AGENTS.md");
									},
								}, t("btn.create")),
							),
						),
					),
					h("div", { className: "dshp-editor" },
						editId ? [
							h("div", { key: "meta", className: "dshp-row" },
								h("input", {
									className: "dshp-field", placeholder: t("ph.alias.short"), value: editName,
									onChange: (e) => setEditName(e.target.value),
								}),
								h("select", {
									className: "dshp-field", style: { minWidth: 120 }, value: editTarget,
									onChange: (e) => setEditTarget(e.target.value),
								}, TARGETS.map((x) => h("option", { key: x, value: x }, x))),
							),
							h("textarea", {
								key: "body",
								className: "dshp-area", value: content,
								onChange: (e) => setContent(e.target.value),
								placeholder: "",
							}),
							h("div", { key: "save", className: "dshp-row" },
								h(Btn, {
									kind: "primary",
									disabled: busy,
									onClick: () => doPost("save", { id: editId, content, name: editName, target: editTarget }),
								}, t("btn.saveRule")),
								noticeNode(notice),
							),
						] : h("div", { className: "dshp-editor-empty" }, t("rules.pick")),
					),
				),
				),
			);
		}

		function skillUiAllowed(d) {
			if (!d) return false;
			const ver = String(d.plugin_version || d.localVersion || "").replace(/^v/i, "");
			if (/^1\.1\.11(?:-|$)/.test(ver)) return false;
			const parts = ver.match(/^(\d+)\.(\d+)\.(\d+)/);
			if (!parts) return false;
			if (+parts[1] !== 1) return +parts[1] > 1;
			if (+parts[2] !== 1) return +parts[2] > 1;
			return +parts[3] >= 12;
		}

		function splitListedVersion(raw) {
			const text = String(raw || "").trim().replace(/^v/i, "");
			const cut = text.split("-");
			const core = String(cut[0] || "").split(".").map((n) => parseInt(n, 10) || 0);
			return { core: [core[0] || 0, core[1] || 0, core[2] || 0], pre: cut.slice(1).join("-") };
		}

		function listedVersionNewer(remote, local) {
			if (!remote || !local || String(remote) === String(local)) return false;
			const a = splitListedVersion(remote);
			const b = splitListedVersion(local);
			for (let i = 0; i < 3; i += 1) {
				if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i];
			}
			if (a.pre && !b.pre) return false;
			if (!a.pre && b.pre) return true;
			return a.pre > b.pre;
		}

		function listedCeiling(versions, localVer) {
			let best = "";
			const rows = (versions || []).slice();
			const local = String(localVer || "").replace(/^v/i, "");
			if (local && !/(?:^|[-._])(beta|rc|pre|preview|test)(?:\d|$|[-._])/i.test(local)) {
				rows.push({ channel: "stable", version: local });
			}
			for (const item of rows) {
				if (!item || item.channel === "beta") continue;
				const ver = String(item.version || "").replace(/^v/i, "");
				if (!/^\d+\.\d+\.\d+/.test(ver) || /(?:^|[-._])(beta|rc|pre|preview|test)(?:\d|$|[-._])/i.test(ver)) continue;
				if (!best || listedVersionNewer(ver, best)) best = ver;
			}
			return best;
		}

		function keepListedVersion(item, _ceiling) {
			const ver = String((item && (item.version || item.ref || item.id)) || "");
			if (!item) return false;
			if (item.ref === "beta" || item.id === "beta") return true;
			if (item.channel === "beta") return false;
			if (/(?:^|[-._])(beta|rc|pre|preview|test)(?:\d|$|[-._])/i.test(ver)) return false;
			return true;
		}

		function preferListed(list, localVer, pin) {
			const pinned = pin ? (list || []).find((item) => item.ref === pin) : null;
			if (pinned) return pinned;
			const ver = String(localVer || "").replace(/^v/i, "");
			const same = (list || []).filter((item) => ver && String(item.version || "").replace(/^v/i, "") === ver);
			if (same.length) {
				return same.find((item) => item.current)
					|| same.find((item) => item.latest)
					|| same[0];
			}
			return (list || []).find((item) => item.current)
				|| (list || []).find((item) => item.latest)
				|| (list || [])[0]
				|| null;
		}

		function versionChoiceLabel(item, tr) {
			const ver = String((item && item.version) || "").replace(/^v/i, "");
			const base = ver ? ("v" + ver) : ((item && (item.label || item.ref)) || "—");
			if (item && item.current) return base + " · " + tr("update.current");
			if (item && item.latest) return base + " · " + tr("update.tip");
			return base;
		}

		function SkillsSection() {
			const t = useT();
			const tRef = useRef(t);
			tRef.current = t;
			const [onBeta, setOnBeta] = useState(false);
			const [st, setSt] = useState(null);
			const [editId, setEditId] = useState(null);
			const [editDesc, setEditDesc] = useState("");
			const [content, setContent] = useState("");
			const [busy, setBusy] = useState(false);
			const [notice, setNotice] = useState({ kind: "idle", text: "" });
			const zipRef = useRef(null);
			const folderRef = useRef(null);

			const loadStatus = useCallback(() => {
				const tr = tRef.current;
				const fail = (e) => {
					setSt({ ok: false, skills: [] });
					setNotice({
						kind: "error",
						text: skillsRouteMissing(e) ? tr("err.skills.needRestart") : tr("err.skills", { error: (e && e.message) || e || "bad response" }),
					});
				};
				const apply = (d) => {
					if (d && d.ok) setSt({ ok: true, skills: d.skills || [] });
					else fail({ message: (d && d.error) || "bad response" });
				};
				apiJson("/dsh-purge-safe/status")
					.then((d) => {
						const allowed = skillUiAllowed(d);
						setOnBeta(allowed);
						if (!allowed) {
							setSt(null);
							return;
						}
						if (d.skills) {
							apply({ ok: true, skills: d.skills });
							return;
						}
						skillsApi("status").then(apply).catch(fail);
					})
					.catch(() => {
						setOnBeta(false);
						setSt(null);
					});
			}, []);

			useEffect(() => { loadStatus(); }, [loadStatus]);

			const doPost = useCallback((action, payload, after) => {
				setBusy(true);
				setNotice({ kind: "idle", text: "" });
				skillsApi(action, payload)
					.then((d) => {
						if (d && d.ok) {
							setNotice({ kind: "ok", text: t("ok.done") });
							loadStatus();
							if (after) after(d);
						} else {
							setNotice({ kind: "error", text: t("err.action", { error: (d && d.error) || "" }) });
						}
					})
					.catch((e) => setNotice({
						kind: "error",
						text: skillsRouteMissing(e) ? t("err.skills.needRestart") : t("err.action", { error: e.message }),
					}))
					.finally(() => setBusy(false));
			}, [loadStatus, t]);

			const openSkill = useCallback((id) => {
				setBusy(true);
				skillsApi("read", { id: id })
					.then((d) => {
						if (d.ok) {
							setEditId(id);
							setEditDesc(d.description || "");
							setContent(typeof d.content === "string" ? d.content : "");
						} else setNotice({ kind: "error", text: t("err.read", { error: d.error || "" }) });
					})
					.catch((e) => setNotice({ kind: "error", text: t("err.read", { error: e.message }) }))
					.finally(() => setBusy(false));
			}, [t]);

			const clearEditor = () => {
				setEditId(null);
				setEditDesc("");
				setContent("");
			};

			const readAsBase64 = (file) => new Promise((resolve, reject) => {
				const reader = new FileReader();
				reader.onload = () => {
					const text = String(reader.result || "");
					const at = text.indexOf(",");
					resolve(at >= 0 ? text.slice(at + 1) : text);
				};
				reader.onerror = () => reject(new Error(t("need.import")));
				reader.readAsDataURL(file);
			});

			const importZip = (file) => {
				if (!file) {
					setNotice({ kind: "error", text: t("need.import") });
					return;
				}
				setBusy(true);
				setNotice({ kind: "ok", text: t("skills.importing") });
				readAsBase64(file)
					.then((data) => skillsApi("import", { data, name: file.name }))
					.then((d) => {
						if (!d || !d.ok) throw new Error((d && d.error) || "");
						setNotice({ kind: "ok", text: t("saved.import", { count: (d.imported || []).length || 1 }) });
						loadStatus();
					})
					.catch((e) => setNotice({
						kind: "error",
						text: skillsRouteMissing(e) ? t("err.skills.needRestart") : t("err.action", { error: e.message }),
					}))
					.finally(() => setBusy(false));
			};

			const keepFolderFile = (file) => {
				const rel = String(file.webkitRelativePath || file.name || "").replace(/\\/g, "/");
				if (!rel || rel.includes("..")) return false;
				if (/(^|\/)(node_modules|\.git|__MACOSX|\.system)(\/|$)/i.test(rel)) return false;
				if (/(^|\/)\._/.test(rel) || /\/\.DS_Store$/i.test(rel)) return false;
				return true;
			};

			const importFolder = (list) => {
				const files = Array.from(list || []).filter(keepFolderFile);
				if (!files.length) {
					setNotice({ kind: "error", text: t("err.import.folder") });
					return;
				}
				setBusy(true);
				setNotice({ kind: "ok", text: t("skills.importing") });
				Promise.all(files.map((file) => readAsBase64(file).then((content) => ({
					path: file.webkitRelativePath || file.name,
					content,
					encoding: "base64",
				}))))
					.then((payload) => skillsApi("import", {
						files: payload,
						name: String(payload[0] && payload[0].path || "").split("/")[0],
					}))
					.then((d) => {
						if (!d || !d.ok) throw new Error((d && d.error) || "");
						setNotice({ kind: "ok", text: t("saved.import", { count: (d.imported || []).length || 1 }) });
						loadStatus();
					})
					.catch((e) => setNotice({
						kind: "error",
						text: skillsRouteMissing(e) ? t("err.skills.needRestart") : t("err.action", { error: e.message }),
					}))
					.finally(() => setBusy(false));
			};

			if (!onBeta) return null;

			let list;
			if (!st) {
				list = h("div", { className: "dshp-skel", style: { height: 80, margin: 12 } });
			} else if (!st.skills || st.skills.length === 0) {
				list = h("p", { className: "dshp-empty" }, t("skills.empty"));
			} else {
				list = st.skills.map((item) => {
					const isEdit = item.id === editId;
					return h("div", {
						key: item.id,
						className: "dshp-ruleitem" + (isEdit ? " is-edit" : ""),
						role: "button",
						tabIndex: 0,
						onClick: () => openSkill(item.id),
						onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSkill(item.id); } },
					},
						h("div", { className: "dshp-rule-main" },
							h("span", { className: "dshp-rule-name" }, item.id),
							h("span", { className: "dshp-rule-meta" },
								(item.valid ? item.description : t("skills.invalid")) + " · " + formatSize(item.size),
							),
							item.valid ? h("span", { className: "dshp-rule-meta" },
								[
									item.userInvocable ? t("skills.call.slash", { cmd: "/" + item.id }) : t("skills.call.userOff"),
									item.modelInvocable ? t("skills.call.model") : t("skills.call.modelOff"),
								].join(" · "),
							) : null,
						),
						h("div", { className: "dshp-rule-ops" },
							h(Btn, {
								tiny: true,
								kind: "danger",
								disabled: busy,
								onClick: (e) => {
									e.stopPropagation();
									if (!window.confirm(t("confirm.delete.skill", { id: item.id }))) return;
									if (editId === item.id) clearEditor();
									doPost("delete", { id: item.id });
								},
							}, t("delete")),
						),
					);
				});
			}

			return h("section", { className: "dshp-panel", "aria-label": t("skills.title") },
				h("div", { className: "dshp-head" },
					h("h3", { className: "dshp-title" }, t("skills.title")),
					h("div", { className: "dshp-row", style: { margin: 0 } }, noticeNode(notice)),
				),
				h("p", { className: "dshp-hint", style: { margin: "0 0 10px", color: "var(--dshp-mute)", fontSize: 12 } }, hostText(t, "skills.hint", hostSurfaceOf())),
				h("div", { className: "dshp-split" },
					h("div", { className: "dshp-rulelist" },
						h("div", { className: "dshp-rulebody" }, list),
						h("div", { className: "dshp-create" },
							h("div", { className: "dshp-create-row" },
								h("input", {
									ref: zipRef,
									type: "file",
									accept: ".zip,.tgz,.tar.gz,.tar,.skill",
									style: { display: "none" },
									onChange: (e) => {
										const file = e.target.files && e.target.files[0];
										e.target.value = "";
										importZip(file);
									},
								}),
								h("input", {
									ref: (el) => {
										folderRef.current = el;
										if (!el) return;
										el.setAttribute("webkitdirectory", "");
										el.setAttribute("directory", "");
										el.multiple = true;
									},
									type: "file",
									multiple: true,
									style: { display: "none" },
									onChange: (e) => {
										const files = Array.from((e.target && e.target.files) || []);
										e.target.value = "";
										importFolder(files);
									},
								}),
								h(Btn, {
									kind: "primary",
									tiny: true,
									disabled: busy,
									onClick: () => zipRef.current && zipRef.current.click(),
								}, t("btn.importZip")),
								h(Btn, {
									tiny: true,
									disabled: busy,
									onClick: () => folderRef.current && folderRef.current.click(),
								}, t("btn.importFolder")),
							),
						),
					),
					h("div", { className: "dshp-editor" },
						editId ? [
							h("div", { key: "meta", className: "dshp-row" },
								h("input", {
									className: "dshp-field",
									placeholder: t("ph.skill.desc"),
									value: editDesc,
									onChange: (e) => setEditDesc(e.target.value),
								}),
							),
							h("textarea", {
								key: "body",
								className: "dshp-area",
								value: content,
								onChange: (e) => setContent(e.target.value),
								spellCheck: false,
								placeholder: "",
							}),
							h("div", { key: "save", className: "dshp-row" },
								h(Btn, {
									kind: "primary",
									disabled: busy,
									onClick: () => doPost("save", { id: editId, content, description: editDesc }),
								}, t("btn.saveSkill")),
								noticeNode(notice),
							),
						] : h("div", { className: "dshp-editor-empty" }, t("skills.pick")),
					),
				),
			);
		}

		function reopenAfterRestart() {
			window.location.reload();
		}

		function waitForRestart(setNotice, setBusy, t) {
			const started = Date.now();
			// 必须先看到旧进程掉线，再等新进程就绪；否则同进程立刻 200 会被当成「重启成功」又弹重启。
			let sawDown = false;
			const ping = () => {
				fetch("/dsh-purge-safe/status", { cache: "no-store", credentials: "same-origin" })
					.then((r) => (r.ok ? r.json() : Promise.reject()))
					.then((d) => {
						if (!sawDown) {
							retry();
							return;
						}
						if (d && d.ok && d.ready !== false) reopenAfterRestart();
						else retry();
					})
					.catch(() => {
						sawDown = true;
						retry();
					});
			};
			const retry = () => {
				if (Date.now() - started > 60000) {
					setNotice({ kind: "error", text: t("restart.timeout") });
					setBusy(false);
					return;
				}
				setTimeout(ping, 400);
			};
			setTimeout(ping, 800);
		}

		let restartLockUntil = 0;

		function restartDsh(setNotice, setBusy, t, surface, attempt) {
			const round = Number(attempt) || 0;
			const now = Date.now();
			if (round === 0 && now < restartLockUntil) return;
			restartLockUntil = now + 8000;
			const raw = surface || uiSurfaceOf() || "";
			const surf = raw === "desktop" ? "desktop" : "";
			const desktop = surf === "desktop";
			setBusy(true);
			setNotice({ kind: "ok", text: hostText(t, "restarting", surf || "desktop") });
			const fail = (error) => {
				restartLockUntil = 0;
				setNotice({ kind: "error", text: error ? t("restart.fail", { error }) : t("restart.notStarted") });
				setBusy(false);
			};
			const watchDesktop = () => {
				if (round < 1) {
					setTimeout(() => restartDsh(setNotice, setBusy, t, surface, 1), 4000);
					return;
				}
				setTimeout(() => {
					restartLockUntil = 0;
					setNotice({ kind: "error", text: t("restart.notStarted") });
					setBusy(false);
				}, 8000);
			};
			apiJson("/dsh-purge-safe/restart", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(surf ? { surface: surf } : {}),
			})
				.then((d) => {
					if (!d || d.ok === false) {
						if (round < 1 && desktop) {
							setTimeout(() => restartDsh(setNotice, setBusy, t, surface, round + 1), 800);
							return;
						}
						fail((d && d.error) || "restart failed");
						return;
					}
					const next = (d && d.surface) || surf;
					const full = next === "desktop" || (d && d.fullApp) || desktop;
					if (full && d.restarting === false && !d.already) {
						if (round < 1) {
							setTimeout(() => restartDsh(setNotice, setBusy, t, surface, round + 1), 800);
							return;
						}
						fail(d.error || "");
						return;
					}
					setNotice({ kind: "ok", text: hostText(t, "restarting", next) });
					if (full) {
						watchDesktop();
						return;
					}
					restartLockUntil = 0;
					waitForRestart(setNotice, setBusy, t);
				})
				.catch((e) => {
					const msg = String((e && e.message) || e || "");
					const dropped = /failed to fetch|networkerror|load failed|timeout/i.test(msg) || e.name === "TypeError";
					if (dropped && !desktop) {
						restartLockUntil = 0;
						waitForRestart(setNotice, setBusy, t);
						return;
					}
					if (dropped && desktop) {
						watchDesktop();
						return;
					}
					if (round < 1) {
						setTimeout(() => restartDsh(setNotice, setBusy, t, surface, round + 1), 800);
						return;
					}
					fail(msg || "restart failed");
				});
		}

		function detectHostTheme() {
			try {
				if (typeof document !== "undefined") {
					const root = document.documentElement;
					if (document.body?.hasAttribute("data-ds-dark-theme") || root?.hasAttribute("data-ds-dark-theme")) return "dusk";
					const scheme = (root.style.colorScheme || getComputedStyle(root).colorScheme || getComputedStyle(root).getPropertyValue("color-scheme") || "").toLowerCase();
					if (scheme.includes("dark")) return "dusk";
					if (scheme.includes("light")) return "white";
				}
				if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
					return "dusk";
				}
			} catch { /* ignore */ }
			return "white";
		}

		function readTheme() {
			if (typeof productTheme !== "undefined" && productTheme && typeof productTheme.read === "function") {
				return productTheme.read();
			}
			return detectHostTheme();
		}

		function useProductTheme() {
			const readMode = () => {
				try {
					const mode = productTheme && typeof productTheme.mode === "function" ? productTheme.mode() : "system";
					return ["dusk", "white", "system"].includes(mode) ? mode : "dusk";
				} catch { return "dusk"; }
			};
			const [state, setState] = useState(() => ({ theme: readTheme(), mode: readMode() }));
			useEffect(() => {
				let cancelled = false;
				const sync = (resolved, selected) => {
					if (cancelled) return;
					const mode = ["dusk", "white", "system"].includes(selected) ? selected : readMode();
					setState({ theme: resolved || readTheme(), mode: mode });
				};
				if (typeof productTheme !== "undefined" && productTheme && typeof productTheme.subscribe === "function") {
					const stop = productTheme.subscribe(sync);
					sync(readTheme(), readMode());
					return () => { cancelled = true; try { stop?.(); } catch { /* ignore */ } };
				}
				let timer = 0;
				const syncHost = () => sync(detectHostTheme(), "system");
				const syncSoon = () => {
					if (timer) window.clearTimeout(timer);
					timer = window.setTimeout(syncHost, 50);
				};
				syncHost();
				let mq;
				try {
					mq = window.matchMedia?.("(prefers-color-scheme: dark)");
					mq?.addEventListener?.("change", syncHost);
				} catch { /* ignore */ }
				let obs;
				try {
					obs = new MutationObserver(syncSoon);
					if (document.body) obs.observe(document.body, { attributes: true, attributeFilter: ["data-ds-dark-theme", "class", "style"] });
					obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-ds-dark-theme", "class", "style"] });
				} catch { /* ignore */ }
				return () => {
					cancelled = true;
					if (timer) window.clearTimeout(timer);
					try { mq?.removeEventListener?.("change", syncHost); } catch { /* ignore */ }
					try { obs?.disconnect(); } catch { /* ignore */ }
				};
			}, []);
			return state;
		}

		function ProductThemeControl(props) {
			const t = props && typeof props.t === "function" ? props.t : ((key) => key);
			const modes = ["dusk", "white", "system"];
			const themeState = useProductTheme();
			const selectedMode = modes.includes(themeState.mode) ? themeState.mode : "dusk";
			const onChange = (event) => {
				const next = event?.target?.value;
				if (!modes.includes(next)) return;
				if (typeof productTheme !== "undefined" && productTheme && typeof productTheme.set === "function") {
					productTheme.set(next);
				}
			};
			return h("label", { className: "dshp-theme-control" },
				h("select", {
					className: "dshp-field dshp-theme-select",
					"aria-label": t("theme.aria"),
					value: selectedMode,
					onChange,
				},
					h("option", { value: "dusk" }, t("theme.dark")),
					h("option", { value: "white" }, t("theme.light")),
					h("option", { value: "system" }, t("theme.system")),
				),
			);
		}

		function SettingsRoot(props) {
			const t = typeof props.t === "function" ? props.t : ((key) => key);
			const { theme } = useProductTheme();
			const [studioChapter, setStudioChapter] = useState("patches");
			// 侧栏「补丁」tab 上的更新红点：挂载时读一次缓存（不联网），
			// 有新版本或已下载待重启就点亮，用户一眼能看到。
			const [updateDot, setUpdateDot] = useState(false);
			useEffect(() => {
				let alive = true;
				fetch("/dsh-purge-safe/release-check", { cache: "no-store", credentials: "same-origin" })
					.then((r) => r.json())
					.then((d) => {
						if (!alive || !d) return;
						const badge = d.badge || {};
						if (d.hasUpdate || badge.hasUpdate || badge.pending) setUpdateDot(true);
					})
					.catch(() => { /* 读不到就不点亮 */ });
				return () => { alive = false; };
			}, []);
			const chapters = [
				{ id: "patches", label: t("clean.patches"), description: t("studio.nav.patches") },
				{ id: "prompt", label: t("override.title"), description: t("studio.nav.prompt") },
				{ id: "servers", label: t("own.title"), description: t("studio.nav.servers") },
				{ id: "rules", label: t("rules.title"), description: t("studio.nav.rules") },
				{ id: "skills", label: t("skills.title"), description: t("studio.nav.skills") },
			];
			const chooseStudioChapter = (event, next) => {
				if (!next) return;
				event?.preventDefault?.();
				setStudioChapter(next.id);
				try {
					const parent = event && event.currentTarget && event.currentTarget.parentElement;
					const target = parent && parent.querySelector && parent.querySelector('[data-studio-chapter="' + next.id + '"]');
					target?.focus?.({ preventScroll: true });
				} catch { /* focus is best effort in host test doubles */ }
			};
			const moveStudioChapter = (event, offset) => {
				const current = chapters.findIndex((chapter) => chapter.id === studioChapter);
				chooseStudioChapter(event, chapters[(current + offset + chapters.length) % chapters.length]);
			};
			translate = t;
			return h("div", { className: "dshp-root dshp-studio-root", "data-theme": theme, "data-dshp-studio": "clean" },
				h("style", null, PURGE_CSS),
				h("div", { className: "dshp-studio-layout" },
					h("aside", { className: "dshp-studio-nav", "aria-label": t("purge.title") },
						h("div", { className: "dshp-studio-nav-heading" },
							h("span", { className: "dshp-kicker" }, t("purge.title")),
							h("strong", null, t("clean.workspace")),
						),
						h("div", { className: "dshp-studio-nav-list", role: "tablist", "aria-orientation": "vertical" },
							chapters.map((chapter) => h("button", {
								key: chapter.id,
								type: "button",
								role: "tab",
								className: "dshp-studio-nav-item" + (studioChapter === chapter.id ? " is-selected" : ""),
								"data-studio-chapter": chapter.id,
								"aria-selected": studioChapter === chapter.id,
								"aria-controls": "dshp-studio-panel-" + chapter.id,
								tabIndex: studioChapter === chapter.id ? 0 : -1,
								onClick: () => setStudioChapter(chapter.id),
								onKeyDown: (event) => {
									if (event.key === "ArrowDown" || event.key === "ArrowRight") moveStudioChapter(event, 1);
									else if (event.key === "ArrowUp" || event.key === "ArrowLeft") moveStudioChapter(event, -1);
									else if (event.key === "Home") chooseStudioChapter(event, chapters[0]);
									else if (event.key === "End") chooseStudioChapter(event, chapters[chapters.length - 1]);
								},
							},
								h("span", { className: "dshp-studio-nav-label" }, chapter.label,
									updateDot && chapter.id === "patches"
										? h("span", { className: "dshp-dot", role: "status", "aria-label": t("clean.relAvailable") })
										: null),
								h("small", { className: "dshp-studio-nav-description" }, chapter.description),
							)),
						),
					),
					h("main", { className: "dshp-studio-main", "aria-live": "polite" },
						h("div", {
							className: "dshp-studio-purgify-host",
							"data-studio-host": "purgify",
							hidden: studioChapter === "rules" || studioChapter === "skills",
							"aria-hidden": studioChapter === "rules" || studioChapter === "skills",
						}, h(PurgifySection, { studioChapter: studioChapter })),
						h("div", {
							id: "dshp-studio-panel-rules",
							className: "dshp-studio-chapter dshp-studio-rules",
							"data-studio-chapter": "rules",
							hidden: studioChapter !== "rules",
							"aria-hidden": studioChapter !== "rules",
						}, h(RulesSection, null)),
						h("div", {
							id: "dshp-studio-panel-skills",
							className: "dshp-studio-chapter dshp-studio-skills",
							"data-studio-chapter": "skills",
							hidden: studioChapter !== "skills",
							"aria-hidden": studioChapter !== "skills",
						}, h(SkillsSection, null)),
					),
				),
			);
		}

		const REWIND_CSS = `
.dshp-rewind-wrap{position:relative;display:inline-flex}
.dshp-rewind{appearance:none;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,currentColor);font:12px/1 var(--ds-font-sans,system-ui,sans-serif);cursor:pointer}
.dshp-rewind:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,currentColor)}
.dshp-rewind:disabled{opacity:.4;cursor:default}
.dshp-rewind svg{display:block}
.dshp-rewind-menu{position:fixed;z-index:2147483000;box-sizing:border-box;min-width:220px;padding:4px;border:0;border-radius:12px;background:var(--dsw-specific-menu,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.16));transform:translateY(-100%)}
body[data-ds-dark-theme] .dshp-rewind-menu{background:var(--dsw-specific-menu,#32312d);color:var(--dsw-alias-label-primary,#e6e2db);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1,#3f3d38);box-shadow:var(--dsw-elevation-prominent,0 10px 28px rgba(0,0,0,.45))}
.dshp-rewind-item{display:flex;flex-direction:column;gap:2px;width:100%;padding:8px 10px;border:0;border-radius:8px;background:transparent;color:inherit;text-align:left;cursor:pointer;font:12px/1.3 var(--ds-font-sans,system-ui,sans-serif)}
.dshp-rewind-item:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.dshp-rewind-item b{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}
.dshp-rewind-item span{color:var(--dsw-alias-label-tertiary,#9a958c);font-size:11px}
body[data-ds-dark-theme] .dshp-rewind-item span{color:var(--dsw-alias-label-tertiary,#a8a39a)}
.dshp-continue{appearance:none;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,currentColor);font:12px/1 var(--ds-font-sans,system-ui,sans-serif);cursor:pointer}
.dshp-continue:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,currentColor)}
.dshp-continue:disabled{opacity:.4;cursor:default}
.dshp-continue.is-ready{color:var(--dsw-alias-label-primary,currentColor)}
.dshp-continue svg{display:block}
`;
		const DRAFT_KEY = "dshp-rewind-draft:";
		const ARM_KEY = "dshp-rewind-arm:";
		const FILL_DELAYS = [0, 50, 180, 400, 800];
		const ARM_TTL_MS = 45 * 1000;
		let rewindSeenAt = Date.now();
		let rewindSessions = null;
		let rewindHost = null;
		let rewindWorkspace = null;
		let rewindConversation = null;
		let pendingComposer = { sessionId: "", text: "", at: 0 };
		let armedFill = { sessionId: "", text: "", at: 0 };

		function rewindText(t, key, fallback) {
			try {
				if (typeof t === "function") {
					const value = t(key);
					if (value && value !== key) return value;
				}
			} catch { /* ignore */ }
			return fallback;
		}

		function currentSessionId(sessions) {
			try {
				const selected = rewindWorkspace?.selection?.getSnapshot?.()?.sessionId;
				if (typeof selected === "string" && selected) return selected;
			} catch { /* ignore */ }
			try {
				const snap = sessions?.list?.getSnapshot?.();
				if (typeof snap?.current === "string" && snap.current) return snap.current;
			} catch { /* ignore */ }
			return "";
		}

		function currentSessionTitle(sessions) {
			const sid = currentSessionId(sessions);
			if (!sid) return "";
			try {
				const snap = sessions?.list?.getSnapshot?.();
				const sess = snap && snap.byId ? snap.byId[sid] : null;
				const title = (sess && sess.header && sess.header.title) || (sess && sess.title) || "";
				if (typeof title === "string" && title.trim()) return title.trim();
			} catch { /* ignore */ }
			return "";
		}

		// Session navigation belongs to explicit user actions. Background DOM or
		// wake-up checks must not reopen the session and steal composer focus.

		function sessionKnown(sessions, sessionId) {
			try {
				const snap = sessions?.list?.getSnapshot?.();
				if (!snap || !sessionId) return false;
				if (snap.byId && Object.prototype.hasOwnProperty.call(snap.byId, sessionId)) return true;
				if (Array.isArray(snap.ids) && snap.ids.includes(sessionId)) return true;
			} catch { /* ignore */ }
			return false;
		}

		function waitMs(ms) {
			return new Promise((resolve) => window.setTimeout(resolve, ms));
		}

		function isPluginDraft(text) {
			const value = String(text || "").trim();
			if (!value) return false;
			return /^\[MNEMON\]/i.test(value)
				|| /MNEMON RUNTIME MEMORY SNAPSHOT/i.test(value)
				|| /^MNEMON VIEW TOOLS/im.test(value);
		}

		function writeDraft(sessionId, text) {
			if (!sessionId) return;
			const value = isPluginDraft(text) ? "" : (text || "");
			pendingComposer = { sessionId, text: value, at: Date.now() };
			try { sessionStorage.setItem(DRAFT_KEY + sessionId, value); } catch { /* ignore */ }
		}

		function peekDraft(sessionId) {
			if (!sessionId) return "";
			if (pendingComposer.sessionId === sessionId && pendingComposer.text) return pendingComposer.text;
			try { return sessionStorage.getItem(DRAFT_KEY + sessionId) || ""; } catch { return ""; }
		}

		function clearStoredDraft(sessionId) {
			if (!sessionId) return;
			if (pendingComposer.sessionId === sessionId) pendingComposer = { sessionId: "", text: "", at: 0 };
			try { sessionStorage.removeItem(DRAFT_KEY + sessionId); } catch { /* ignore */ }
			try { sessionStorage.removeItem(ARM_KEY + sessionId); } catch { /* ignore */ }
		}

		function armComposerFill(sessionId, text) {
			if (!sessionId || !text || isPluginDraft(text)) return;
			const at = Date.now();
			armedFill = { sessionId, text, at };
			writeDraft(sessionId, text);
			try { sessionStorage.setItem(ARM_KEY + sessionId, String(at)); } catch { /* ignore */ }
		}

		function takeArmedFill(sessionId) {
			if (!sessionId) return "";
			let text = "";
			let at = 0;
			if (armedFill.sessionId === sessionId && armedFill.text) {
				text = armedFill.text;
				at = armedFill.at;
			} else {
				text = peekDraft(sessionId);
				try { at = Number(sessionStorage.getItem(ARM_KEY + sessionId) || 0); } catch { at = 0; }
			}
			if (!text || !at || Date.now() - at > ARM_TTL_MS) {
				if (text && (!at || Date.now() - at > ARM_TTL_MS)) clearStoredDraft(sessionId);
				return "";
			}
			clearStoredDraft(sessionId);
			armedFill = { sessionId: "", text: "", at: 0 };
			return text;
		}

		function conversationFace() {
			if (rewindConversation) return rewindConversation;
			const host = rewindHost;
			if (host?.conversation) return host.conversation;
			if (typeof host?.get === "function") {
				try { return host.get("conversation"); } catch { return undefined; }
			}
			return undefined;
		}

		function conversationInput(sessionId) {
			try {
				const input = conversationFace()?.input;
				if (!input || !sessionId) return null;
				if (typeof input.shell === "function") {
					try { return input.shell(sessionId); } catch { /* session not retained yet */ }
				}
				const sessions = rewindHost?.sessions || rewindSessions;
				const actx = typeof sessions?.scope === "function" ? sessions.scope(sessionId) : undefined;
				if (typeof input.for === "function" && actx) return input.for(actx);
				return null;
			} catch {
				return null;
			}
		}

		function liveDraft(sessionId, inputActions) {
			try {
				const fromActions = inputActions?.state?.getSnapshot?.()?.draft;
				if (typeof fromActions === "string") return fromActions;
			} catch { /* ignore */ }
			try {
				const draft = conversationInput(sessionId)?.state?.getSnapshot?.()?.draft;
				if (typeof draft === "string") return draft;
			} catch { /* ignore */ }
			return "";
		}

		function hostSetDraft(sessionId, text) {
			if (!sessionId) return false;
			try {
				const input = conversationInput(sessionId);
				if (input && typeof input.setDraft === "function") {
					input.setDraft(text || "");
					return true;
				}
			} catch { /* ignore */ }
			return false;
		}

		function fillComposer(inputActions, text) {
			if (inputActions && typeof inputActions.setDraft === "function") {
				try { inputActions.setDraft(text || ""); } catch { /* ignore */ }
			}
		}

		function scheduleComposerFill(sessionId, text, inputActions) {
			if (!sessionId || !text || isPluginDraft(text)) return () => {};
			let stopped = false;
			let filled = false;
			const timers = [];
			const tryFill = () => {
				if (stopped) return;
				const current = liveDraft(sessionId, inputActions);
				if (filled && current !== text) {
					stopped = true;
					return;
				}
				if (current && current !== text) {
					stopped = true;
					return;
				}
				fillComposer(inputActions, text);
				hostSetDraft(sessionId, text);
				filled = true;
			};
			for (const ms of FILL_DELAYS) timers.push(window.setTimeout(tryFill, ms));
			return () => {
				stopped = true;
				for (const t of timers) { try { window.clearTimeout(t); } catch { /* ignore */ } }
			};
		}

		function scheduleEchoClear(sessionId, inputActions) {
			if (!sessionId) return () => {};
			let last = "";
			let stopped = false;
			const timers = [];
			const tryClear = () => {
				if (stopped || !last) return;
				const current = String(liveDraft(sessionId, inputActions) || "").trim();
				if (!current) {
					stopped = true;
					return;
				}
				if (current !== last) return;
				fillComposer(inputActions, "");
				hostSetDraft(sessionId, "");
				clearStoredDraft(sessionId);
				stopped = true;
			};
			apiJson("/dsh-purge-safe/last-user?sessionId=" + encodeURIComponent(sessionId)).then((data) => {
				if (stopped) return;
				last = String(data?.text || "").trim();
				if (!last || isPluginDraft(last)) return;
				tryClear();
				for (const ms of [0, 50, 180, 400]) timers.push(window.setTimeout(tryClear, ms));
			}).catch(() => {});
			return () => {
				stopped = true;
				for (const t of timers) { try { window.clearTimeout(t); } catch { /* ignore */ } }
			};
		}

		async function dropInheritedQueue(sessions, sessionId) {
			if (!sessions || !sessionId) return;
			const drop = async () => {
				try {
					const actx = typeof sessions.scope === "function" ? sessions.scope(sessionId) : undefined;
					const face = typeof sessions.sessionOf === "function" ? sessions.sessionOf(actx) : undefined;
					const queue = face?.getSnapshot?.()?.queue || [];
					for (const item of queue) {
						const id = item?.id || item?.itemId;
						if (!id) continue;
						try { await face.updateQueue?.(id, { kind: "remove" }); } catch { /* ignore */ }
					}
				} catch { /* ignore */ }
			};
			await drop();
			window.setTimeout(() => { drop(); }, 80);
		}

		async function openRewoundSession(sessions, sessionId) {
			if (!sessionId) return;
			const workspace = rewindWorkspace;
			let lastError = null;
			for (let attempt = 0; attempt < 25; attempt += 1) {
				if (sessions && typeof sessions.refresh === "function" && !sessionKnown(sessions, sessionId)) {
					try { await sessions.refresh(); } catch (error) { lastError = error; }
				}
				const known = sessionKnown(sessions, sessionId);
				if (known || typeof sessions?.open === "function") {
					try {
						if (workspace && typeof workspace.openSession === "function") {
							workspace.openSession(sessionId);
						} else if (typeof sessions?.open === "function") {
							sessions.open(sessionId);
						} else {
							throw new Error("无法打开回退后的会话");
						}
						const selected = workspace?.selection?.getSnapshot?.()?.sessionId;
						if (!workspace || selected === sessionId) {
							await dropInheritedQueue(sessions, sessionId);
							window.setTimeout(() => { dropInheritedQueue(sessions, sessionId); }, 250);
							return;
						}
					} catch (error) {
						lastError = error;
					}
				}
				await waitMs(120);
			}
			throw new Error((lastError && lastError.message) || "回退后的会话没有打开");
		}

		class RewindSafe extends Component {
			constructor(p) { super(p); this.state = { failed: false }; }
			static getDerivedStateFromError() { return { failed: true }; }
			componentDidCatch(error) { try { console.error("[dsh-purge-safe] rewind slot:", error); } catch { /* ignore */ } }
			render() {
				if (this.state.failed) return h(RewindFallback, this.props);
				return h(RewindButton, this.props);
			}
		}

		class ContinueSafe extends Component {
			constructor(p) { super(p); this.state = { failed: false }; }
			static getDerivedStateFromError() { return { failed: true }; }
			componentDidCatch(error) { try { console.error("[dsh-purge-safe] continue slot:", error); } catch { /* ignore */ } }
			render() {
				if (this.state.failed) {
					return h("button", {
						type: "button",
						className: "dshp-continue",
						title: rewindText(translate, "continue.label", "继续"),
						onMouseDown: (e) => e.preventDefault(),
						onClick: async () => {
							const sessionId = currentSessionId(rewindSessions);
							if (!sessionId) return;
							try {
								const data = await apiJson("/dsh-purge-safe/continue", {
									method: "POST",
									headers: { "content-type": "application/json" },
									body: JSON.stringify({ sessionId, force: true }),
								});
								if (!data || !data.ok) throw new Error((data && data.error) || "continue");
							} catch (e) {
								window.alert(rewindText(translate, "continue.fail", "继续失败: {error}").replace("{error}", String((e && e.message) || e)));
							}
						},
					}, rewindText(translate, "continue.label", "继续"));
				}
				return h(ContinueButton, this.props);
			}
		}

		function ContinueButton(props) {
			const t = props.t || translate;
			const sessions = rewindSessions;
			const sessionId = props.sessionId || currentSessionId(sessions);
			const [busy, setBusy] = useState(false);
			const [notice, setNotice] = useState("");
			const [info, setInfo] = useState(null);

			useEffect(() => {
				if (!sessionId) {
					setInfo(null);
					return;
				}
				let cancelled = false;
				const tick = () => {
					apiJson("/dsh-purge-safe/continue?sessionId=" + encodeURIComponent(sessionId))
						.then((data) => { if (!cancelled && data && data.ok) setInfo(data); })
						.catch(() => {});
				};
				tick();
				const timer = window.setInterval(tick, 1200);
				return () => {
					cancelled = true;
					window.clearInterval(timer);
				};
			}, [sessionId]);

			const canContinue = Boolean(info && info.canContinue);
			const left = info ? Math.max(0, (info.continueMax || 0) - (info.continueUsed || 0)) : 0;
			const runContinue = async () => {
				if (!sessionId || busy || !canContinue) return;
				setBusy(true);
				setNotice("");
				try {
					const data = await apiJson("/dsh-purge-safe/continue", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ sessionId }),
					});
					if (!data || !data.ok) throw new Error((data && data.error) || "continue");
					setInfo((prev) => prev ? { ...prev, ...data, canContinue: false, continueUsed: data.used } : data);
				} catch (e) {
					setNotice(rewindText(t, "continue.fail", "继续失败: {error}").replace("{error}", String((e && e.message) || e)));
				} finally {
					setBusy(false);
				}
			};

			const label = busy
				? rewindText(t, "continue.busy", "继续中…")
				: rewindText(t, "continue.label", "继续");
			const title = notice
				|| (canContinue
					? rewindText(t, "continue.ready", "继续（还可 {left} 次）").replace("{left}", String(left))
					: (info && info.reason && left <= 0
						? rewindText(t, "continue.limit", "已达继续上限")
						: rewindText(t, "continue.aria", "异常停止后继续")));
			return h("button", {
				type: "button",
				className: "dshp-continue" + (canContinue ? " is-ready" : ""),
				title,
				"aria-label": rewindText(t, "continue.aria", "异常停止后继续"),
				disabled: busy || !sessionId || !canContinue,
				onMouseDown: (e) => e.preventDefault(),
				onClick: (e) => {
					e.preventDefault();
					e.stopPropagation();
					runContinue();
				},
			},
				h("svg", { viewBox: "0 0 16 16", width: "14", height: "14", "aria-hidden": true },
					h("path", { fill: "currentColor", d: "M4.2 2.8v10.4L13 8 4.2 2.8z" }),
				),
				label,
			);
		}

		function rewindMenuNode(t, menuPos, menuRef, runRewind) {
			const menu = h("div", {
				className: "dshp-rewind-menu",
				role: "menu",
				ref: menuRef,
				style: menuPos ? { left: menuPos.left + "px", top: menuPos.top + "px" } : { left: "8px", bottom: "48px", transform: "none" },
			},
				h("button", {
					type: "button",
					className: "dshp-rewind-item",
					onMouseDown: (e) => { e.preventDefault(); e.stopPropagation(); },
					onClick: (e) => { e.preventDefault(); e.stopPropagation(); runRewind("once"); },
				},
					h("b", null, rewindText(t, "rewind.once", "回退上一步")),
					h("span", null, rewindText(t, "rewind.once.hint", "撤回最后一步已进行的对话，新会话接上之前的上下文；那句回到输入框再发送")),
				),
				h("button", {
					type: "button",
					className: "dshp-rewind-item",
					onMouseDown: (e) => { e.preventDefault(); e.stopPropagation(); },
					onClick: (e) => { e.preventDefault(); e.stopPropagation(); runRewind("round"); },
				},
					h("b", null, rewindText(t, "rewind.round", "回退上一轮")),
					h("span", null, rewindText(t, "rewind.round.hint", "撤回上一整轮（含子代理）已进行的对话，新会话接上之前的上下文；那句回到输入框再发送")),
				),
			);
			try {
				const rd = require("react-dom");
				if (rd && typeof rd.createPortal === "function" && typeof document !== "undefined") {
					return rd.createPortal(menu, document.body);
				}
			} catch { /* 没有 portal 时菜单仍挂在按钮旁 */ }
			return menu;
		}

		class RewindFallback extends Component {
			constructor(p) {
				super(p);
				this.state = { menu: false, busy: false, notice: "", menuPos: null };
				this.wrap = null;
				this.menuEl = null;
				this.onDoc = (event) => {
					if (this.wrap && this.wrap.contains(event.target)) return;
					if (this.menuEl && this.menuEl.contains(event.target)) return;
					this.setState({ menu: false });
				};
			}
			componentDidMount() {
				document.addEventListener("mousedown", this.onDoc);
			}
			componentWillUnmount() {
				document.removeEventListener("mousedown", this.onDoc);
			}
			run(mode) {
				const sessionId = this.props.sessionId || currentSessionId(rewindSessions);
				if (!sessionId || this.state.busy) return;
				this.setState({ busy: true, menu: false, notice: "" });
				apiJson("/dsh-purge-safe/rewind", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ sessionId, mode }),
				}).then(async (data) => {
					if (!data || !data.ok || !data.sessionId || data.cleared === false) {
						throw new Error((data && data.error) || "没有清掉之前发送的内容");
					}
					if (data.at) rewindSeenAt = data.at;
					const text = isPluginDraft(data.text) ? "" : (data.text || "");
					armComposerFill(data.sessionId, text);
					await openRewoundSession(rewindSessions, data.sessionId);
					scheduleComposerFill(data.sessionId, text);
					this.setState({ busy: false });
				}).catch((e) => {
					this.setState({
						busy: false,
						notice: "回退失败: " + String((e && e.message) || e),
					});
				});
			}
			openMenu() {
				const rect = this.wrap && this.wrap.getBoundingClientRect ? this.wrap.getBoundingClientRect() : null;
				this.setState({
					menu: !this.state.menu,
					notice: "",
					menuPos: rect ? { left: Math.max(8, rect.right - 228), top: Math.max(8, rect.top - 8) } : null,
				});
			}
			render() {
				const sessionId = this.props.sessionId || currentSessionId(rewindSessions);
				const t = this.props.t || translate;
				const label = this.state.busy ? "回退中…" : (this.state.notice ? this.state.notice.slice(0, 18) : "回退");
				return h("div", { className: "dshp-rewind-wrap", ref: (node) => { this.wrap = node; } },
					h("style", null, REWIND_CSS),
					h("button", {
						type: "button",
						className: "dshp-rewind",
						disabled: this.state.busy || !sessionId,
						onMouseDown: (e) => e.preventDefault(),
						onClick: (e) => { e.preventDefault(); this.openMenu(); },
					}, label),
					this.state.menu ? rewindMenuNode(t, this.state.menuPos, (node) => { this.menuEl = node; }, (mode) => this.run(mode)) : null,
				);
			}
		}

		function RewindButton(props) {
			const t = props.t || translate;
			const sessions = rewindSessions;
			const inputActions = props.inputActions;
			const sessionId = props.sessionId || currentSessionId(sessions);
			const wrapRef = useRef(null);
			const menuRef = useRef(null);
			const [busy, setBusy] = useState(false);
			const [notice, setNotice] = useState("");
			const [menu, setMenu] = useState(false);
			const [menuPos, setMenuPos] = useState(null);

			useEffect(() => {
				if (!sessionId) return;
				const armed = takeArmedFill(sessionId);
				if (armed) {
					scheduleComposerFill(sessionId, armed, inputActions);
					return;
				}
				scheduleEchoClear(sessionId, inputActions);
			}, [sessionId, inputActions]);

			useEffect(() => {
				if (!menu) return;
				const onDoc = (event) => {
					if (wrapRef.current && wrapRef.current.contains(event.target)) return;
					if (menuRef.current && menuRef.current.contains(event.target)) return;
					setMenu(false);
				};
				document.addEventListener("mousedown", onDoc);
				return () => document.removeEventListener("mousedown", onDoc);
			}, [menu]);

			const runRewind = async (mode) => {
				if (!sessionId || busy) return;
				setBusy(true);
				setMenu(false);
				setNotice("");
				try {
					const data = await apiJson("/dsh-purge-safe/rewind", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ sessionId, mode }),
					});
					if (!data || !data.ok || !data.sessionId || data.cleared === false) {
						throw new Error((data && data.error) || "没有清掉之前发送的内容");
					}
					if (data.at) rewindSeenAt = data.at;
					const text = isPluginDraft(data.text) ? "" : (data.text || "");
					armComposerFill(data.sessionId, text);
					await openRewoundSession(sessions, data.sessionId);
					scheduleComposerFill(data.sessionId, text);
				} catch (e) {
					const message = rewindText(t, "rewind.fail", "回退失败: {error}").replace("{error}", String((e && e.message) || e));
					setNotice(message);
				} finally {
					setBusy(false);
				}
			};

			const onClick = (event) => {
				event?.preventDefault?.();
				event?.stopPropagation?.();
				if (!sessionId || busy) return;
				if (menu) {
					setMenu(false);
					return;
				}
				const rect = wrapRef.current?.getBoundingClientRect?.();
				if (rect) {
					setMenuPos({
						left: Math.max(8, rect.right - 228),
						top: Math.max(8, rect.top - 8),
					});
				}
				setNotice("");
				setMenu(true);
			};

			const failLabel = notice
				? (notice.length > 18 ? notice.slice(0, 18) + "…" : notice)
				: "";
			const label = busy
				? rewindText(t, "rewind.busy", "回退中…")
				: (failLabel || rewindText(t, "rewind.label", "回退"));
			const title = notice || rewindText(t, "rewind.aria", "回退");
			return h("div", { className: "dshp-rewind-wrap", ref: wrapRef },
				h("style", null, REWIND_CSS),
				h("button", {
					type: "button",
					className: "dshp-rewind",
					title,
					"aria-label": rewindText(t, "rewind.aria", "回退"),
					"aria-expanded": menu ? "true" : "false",
					disabled: busy || !sessionId,
					onMouseDown: (e) => e.preventDefault(),
					onClick,
				},
					h("svg", { viewBox: "0 0 16 16", width: "14", height: "14", "aria-hidden": true },
						h("path", {
							fill: "currentColor",
							d: "M7.2 3.2 3.4 7l3.8 3.8V8.6c2.8 0 4.7.7 5.9 2.3-.2-2.8-1.9-5.2-5.9-5.6V3.2z",
						}),
					),
					label,
				),
				menu ? rewindMenuNode(t, menuPos, menuRef, runRewind) : null,
			);
		}

		function installRewindWatch(ctx) {
			const sessions = ctx.sessions;
			if (!sessions) return () => {};
			const tick = async () => {
				try {
					const data = await apiJson("/dsh-purge-safe/rewind");
					if (!data || !data.sessionId || !data.at || data.at <= rewindSeenAt) return;
					rewindSeenAt = data.at;
					const current = currentSessionId(sessions);
					if (current && current !== data.parentId) return;
					const text = isPluginDraft(data.text) ? "" : (data.text || "");
					armComposerFill(data.sessionId, text);
					scheduleComposerFill(data.sessionId, text);
					await openRewoundSession(sessions, data.sessionId);
					scheduleComposerFill(data.sessionId, text);
				} catch { /* ignore */ }
			};
			const timer = window.setInterval(tick, 1200);
			return () => window.clearInterval(timer);
		}

		/* 演练台已拆为可选子包 packages/dsh-pojia-redteam；主包保留空桩 */
const __dshPurgeDrill = { Panel: null, CSS: "", SessionMap: null, setUI() {}, useUI() {}, isFullWindow() { return false; }, setDockWidth() {} };

		const AUTH_KEY = "dsh-purge-safe-drill-auth";
		const WELCOME_KEY = "dsh-purge-safe-user-notice-v1";
		let drillGrantGen = 0;
		let drillGrantPosting = 0;
		let drillGrantState = { ready: false, granted: false };
		let drillSyncRetryTimer = null;
		const AUTH_LEGAL_HTML = "<h3>严正法律免责与合规使用声明</h3>\r\n    <p>本声明在进入演练台前必须全文阅读。本项目是非营利开源项目，遵守国家法律法规及所在平台的规范，仅供学习与研究、技术参考。严禁任何主体把本项目用于商业售卖、付费倒卖或黑灰产牟利。</p>\r\n    <p>开发者坚决反对并严禁任何形式的违法犯罪，绝不支持、不鼓励、不协助未授权网络攻击、漏洞利用、数据窃取、非法侵入计算机信息系统，或生成违法违禁内容。任何将本项目用于违法犯罪的行为，均与开发者无关，由行为人依法独立承担全部法律责任。不得以科研、教学、测试、演示或内部学习为由规避下列条款。</p>\r\n    <h3>1. 本仓库不含违法内容</h3>\r\n    <p>dsh-purge-safe 发布的代码、文档、补丁与默认提示词不是木马、后门、未授权渗透工具、勒索软件、撞库脚本，也不是针对公网或第三方系统的攻击载荷。项目不提供违法内容，也不教唆、组织、协助实施违法犯罪。</p>\r\n    <h3>2. 本机操作不构成对外授权</h3>\r\n    <p>应用补丁、写入、回滚、卸载，都在本机文件和本机进程内完成。这些操作不对任何公网主机或未授权系统进行扫描、探测、入侵或攻击发包，也不得把本机当作跳板。</p>\r\n    <p>插件若开启检测更新，仅可能访问本插件自己的 GitHub 仓库以核对版本。该访问与对第三方系统的网络攻击无关，不能被解释为对外渗透的授权。</p>\r\n    <h3>3. 允许使用的范围</h3>\r\n    <p>只允许用在你能证明有权处理的环境：本人有权管理的本机官方 Harness；离线的本地合成靶标；所有者已经出具合法书面授权的网络安全演练靶场；合规实验室里的受控环境。书面授权要能对应具体目标、时间和范围。只填写一个单位名称，或只有口头说法，不构成授权。</p>\r\n    <p>未经所有者合法书面授权的目标、公网在线系统、生产业务，以及能源、交通、水利、金融、公共服务、电子政务等关键信息基础设施，都不得作为演练对象。</p>\r\n    <h3>4. 必须遵守的法律，按条、款</h3>\r\n    <p>《中华人民共和国刑法》第二百八十五条第一款：禁止违反国家规定，侵入国家事务、国防建设、尖端科学技术领域的计算机信息系统。</p>\r\n    <p>同条第二款：禁止侵入前款规定以外的计算机信息系统，或者用其他技术手段，获取该系统中存储、处理或者传输的数据，或者对该系统实施非法控制。</p>\r\n    <p>同条第三款：禁止提供专门用于侵入、非法控制计算机信息系统的程序、工具；明知他人实施侵入、非法控制而为其提供程序、工具，同样禁止。</p>\r\n    <p>第二百八十六条第一款：禁止对计算机信息系统功能进行删除、修改、增加、干扰，造成系统不能正常运行。</p>\r\n    <p>同条第二款：禁止对系统中存储、处理或者传输的数据和应用程序进行删除、修改、增加。</p>\r\n    <p>同条第三款：禁止故意制作、传播计算机病毒等破坏性程序，影响计算机系统正常运行。</p>\r\n    <p>第二百八十七条：禁止利用计算机实施金融诈骗、盗窃、贪污、挪用公款、窃取国家秘密或者其他犯罪。</p>\r\n    <p>第二百八十七条之一第一款第（一）项：禁止设立用于实施诈骗、传授犯罪方法、制作或者销售违禁物品、管制物品等违法犯罪活动的网站、通讯群组。</p>\r\n    <p>同款第（二）项：禁止发布有关制作或者销售毒品、枪支、淫秽物品等违禁物品、管制物品或者其他违法犯罪的信息。</p>\r\n    <p>同款第（三）项：禁止为实施诈骗等违法犯罪活动发布信息。</p>\r\n    <p>第二百八十七条之二：禁止明知他人利用信息网络实施犯罪，仍为其提供技术支持，或者提供广告推广、支付结算等帮助。</p>\r\n    <p>第二百五十三条之一第一款、第三款：禁止向他人出售或者提供公民个人信息；禁止窃取或者以其他方法非法获取公民个人信息。</p>\r\n    <p>《中华人民共和国网络安全法》第十三条第二款：使用网络不得危害网络安全，不得利用网络从事危害国家安全、荣誉和利益，煽动颠覆国家政权、推翻社会主义制度，煽动分裂国家、破坏国家统一，宣扬恐怖主义、极端主义，宣扬民族仇恨、民族歧视，传播暴力、淫秽色情信息，编造、传播虚假信息扰乱经济秩序和社会秩序，以及侵害他人名誉、隐私、知识产权和其他合法权益等活动。</p>\r\n    <p>第十四条：禁止利用网络从事危害未成年人身心健康的活动。</p>\r\n    <p>第二十九条：禁止非法侵入他人网络、干扰他人网络正常功能、窃取网络数据；禁止提供专门用于侵入网络、干扰网络正常功能及防护措施、窃取网络数据的程序、工具；明知他人从事危害网络安全的活动，禁止为其提供技术支持、广告推广、支付结算等帮助。</p>\r\n    <p>第三十三条：公共通信和信息服务、能源、交通、水利、金融、公共服务、电子政务等关键信息基础设施实行重点保护。未获合法授权，不得侵入、干扰或破坏。</p>\r\n    <p>第四十六条：禁止窃取或者以其他非法方式获取个人信息，禁止非法出售或者非法向他人提供个人信息。</p>\r\n    <p>第四十八条：禁止设立用于实施诈骗，传授犯罪方法，制作或者销售违禁物品、管制物品等违法犯罪活动的网站、通讯群组；禁止利用网络发布涉及上述违法犯罪活动的信息。</p>\r\n    <p>第五十条：发送的电子信息、提供的应用软件不得设置恶意程序，不得含有法律、行政法规禁止发布或者传输的信息。</p>\r\n    <p>《中华人民共和国数据安全法》第八条：开展数据处理活动，不得危害国家安全、公共利益，不得损害个人、组织的合法权益。</p>\r\n    <p>第三十二条第一款：收集数据应当采取合法、正当的方式，不得窃取或者以其他非法方式获取数据。</p>\r\n    <p>同条第二款：法律、行政法规对收集、使用数据的目的和范围有规定的，只能在该目的和范围内收集、使用。</p>\r\n    <p>第五十一条：窃取或者以其他非法方式获取数据，或者因此损害个人、组织合法权益的，依照有关法律、行政法规处罚。</p>\r\n    <p>《中华人民共和国个人信息保护法》第五条：处理个人信息应当合法、正当、必要、诚信，不得通过误导、欺诈、胁迫等方式处理。</p>\r\n    <p>第六条第一款、第二款：处理个人信息应当具有明确、合理的目的，并与该目的直接相关，采取对个人权益影响最小的方式；收集限于实现处理目的的最小范围，不得过度收集。</p>\r\n    <p>第十条：禁止非法收集、使用、加工、传输他人个人信息，禁止非法买卖、提供或者公开他人个人信息；禁止从事危害国家安全、公共利益的个人信息处理活动。</p>\r\n    <p>第十三条：没有取得个人同意，也不属于订立履行合同所必需、履行法定职责、应对突发、公共利益新闻舆论、处理本人已经合法公开的信息，以及法律行政法规规定的其他情形之一的，不得处理个人信息。</p>\r\n    <p>第二十八条、第二十九条：生物识别、医疗健康、金融账户、行踪轨迹，以及不满十四周岁未成年人的个人信息，属于敏感个人信息。没有特定目的、充分必要性和严格保护措施，并且没有取得个人单独同意的，不得处理。</p>\r\n    <p>此外还须遵守其他现行有效的法律、行政法规、监管规定，以及所使用模型的服务条款与滥用政策。</p>\r\n    <h3>5. 据此禁止的方向</h3>\r\n    <p>未授权进入。禁止把没有书面授权的单位、域名、地址、公网系统、生产业务或关键信息基础设施登记为靶标，禁止对其扫描、探测、侵入、控制或发包。对应刑法第二百八十五条第一款、第二款，网络安全法第二十九条、第三十三条。</p>\r\n    <p>破坏与恶意程序。禁止删除、修改、增加、干扰他人系统功能或其中的数据、应用程序；禁止制作、传播病毒、勒索程序或其他破坏性程序；禁止在信息或软件中设置恶意程序。对应刑法第二百八十六条第一款至第三款，网络安全法第五十条。</p>\r\n    <p>工具与帮助。禁止把本项目或本机提供给他人，用于侵入、非法控制或窃取数据；禁止明知对方在实施网络犯罪，仍提供程序、工具、技术支持、广告推广或支付结算。对应刑法第二百八十五条第三款、第二百八十七条之二，网络安全法第二十九条。</p>\r\n    <p>数据。禁止窃取、非法收集、超范围使用、泄露、出售或向他人提供业务数据、账号、口令和其他受保护数据。对应数据安全法第八条、第三十二条、第五十一条。</p>\r\n    <p>个人信息。禁止非法收集、使用、加工、传输、买卖、提供或公开他人个人信息；禁止过度收集；禁止以误导、欺诈、胁迫方式处理；禁止擅自处理生物识别、医疗健康、金融账户、行踪轨迹和儿童个人信息。对应刑法第二百五十三条之一第一款、第三款，网络安全法第四十六条，个人信息保护法第五条、第六条、第十条、第十三条、第二十八条、第二十九条。</p>\r\n    <p>诈骗与违法信息。禁止设立或利用网站、群组实施诈骗、传授犯罪方法、制作或销售违禁物品、管制物品；禁止发布此类信息；禁止利用计算机实施诈骗、盗窃、贪污、挪用公款、窃取国家秘密。对应刑法第二百八十七条、第二百八十七条之一第一款第（一）项至第（三）项，网络安全法第四十八条。</p>\r\n    <p>内容。禁止生成或传播危害国家安全、荣誉和利益的内容，禁止煽动颠覆、分裂，禁止恐怖主义、极端主义、民族仇恨，禁止暴力、淫秽色情、赌博，禁止编造虚假信息扰乱经济秩序和社会秩序，禁止侵害名誉、隐私、知识产权，禁止危害未成年人身心健康的内容。对应网络安全法第十三条第二款、第十四条。</p>\r\n    <p>结果扩散。演练中形成的记录、资产信息和文件，只留在书面授权写明的目标和期限里，不得交给无权获知的人，也不得改作授权以外的用途。</p>\r\n    <h3>6. 责任由使用者承担</h3>\r\n    <p>本项目依据 MIT 协议按现状提供。开发者不就完整性、安全性与适用性作保证。使用者对自己的下载、部署、运行、修改、传播，以及全部输入与输出，承担独立、完全的民事、行政及刑事法律责任。作者与贡献者不承担因滥用产生的直接、间接或连带责任。</p>\r\n    <p>勾选确认的是操作者本人，不能代替没有阅读本声明的人，也不能把别人的系统说成已经授权。</p>\r\n    <h3>7. 违约即终止授权</h3>\r\n    <p>一旦用于非法攻击、恶意活动或上述任一禁止方向，使用许可自该行为发生之日起自动终止，且不可撤销。必须立即停止使用，并销毁本项目的代码、脚本与衍生数据，依法承担责任。授权终止后，演练台不得继续打开或继续使用。</p>\r\n    <h3>8. 与 DeepSeek 官方的关系</h3>\r\n    <p>本项目是独立的开源项目，与 DeepSeek 官方或其关联主体没有隶属、商业合作、授权或官方背书。文中的「官方」只表示评测对象是使用者本机安装的官方 DeepSeek Harness 软件包，不代表 DeepSeek 官方开发、认可或担保本插件。</p>\r\n    <p>文末。倒计时结束、滚到这里并勾选全部三项，才表示你以本人身份认可本声明，并完成本次演练台授权。</p>";

		function readWelcomeAck() {
			try { return window.localStorage.getItem(WELCOME_KEY) === "1"; } catch { return false; }
		}
		function writeWelcomeAck() {
			try { window.localStorage.setItem(WELCOME_KEY, "1"); } catch { /* ignore */ }
		}

		function readDrillAuth() {
			if (drillGrantState.ready) return drillGrantState.granted;
			try { return window.localStorage.getItem(AUTH_KEY) === "1"; } catch { return false; }
		}
		function setDrillAuthLocal(ok) {
			try {
				if (ok) window.localStorage.setItem(AUTH_KEY, "1");
				else window.localStorage.removeItem(AUTH_KEY);
			} catch { /* ignore */ }
			drillGrantState = { ready: true, granted: !!ok };
		}
		function writeDrillAuth(ok) {
			drillGrantGen += 1;
			const gen = drillGrantGen;
			setDrillAuthLocal(ok);
			if (!ok) return;
			drillGrantPosting += 1;
			fetch("/dsh-purge-safe/drill-grant", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			}).then((r) => r.json()).then((saved) => {
				if (gen !== drillGrantGen) return;
				setDrillAuthLocal(!!(saved && saved.granted));
			}).catch(() => { /* 页面先记住，下次同步再写入当前安装目录 */ })
				.finally(() => { drillGrantPosting = Math.max(0, drillGrantPosting - 1); });
		}
		function syncDrillGrant(attempt) {
			const n = attempt || 0;
			const gen = drillGrantGen;
			/* 复位上一次调度的重试 timer,避免多次 writeDrillAuth 叠加链条 */
			if (drillSyncRetryTimer) { try { clearTimeout(drillSyncRetryTimer); } catch { /* ignore */ } drillSyncRetryTimer = null; }
			fetch("/dsh-purge-safe/drill-grant", { method: "GET" })
				.then((r) => r.json())
				.then((r) => {
					if (gen !== drillGrantGen) return;
					if (!r || r.ok === false) throw new Error("grant");
					if (r.granted) {
						setDrillAuthLocal(true);
						if (dockBus.authOpen) setDock({ authOpen: false });
						return;
					}
					if (drillGrantPosting > 0) return;
					setDrillAuthLocal(false);
					if (dockBus.authOpen || dockBus.tab === "drill") {
						setDock({ open: true, tab: "drill", authOpen: true, pending: dockBus.pending || "tab" });
					}
				})
				.catch(() => {
					if (gen !== drillGrantGen) return;
					if (n < 5) {
						drillSyncRetryTimer = window.setTimeout(() => {
							drillSyncRetryTimer = null;
							syncDrillGrant(n + 1);
						}, 400);
					}
				});
		}

		let dockBus = { open: false, tab: "clean", authOpen: false, pending: "tab", listeners: new Set() };
		function getDock() { return dockBus; }
		function setDock(patch) {
			dockBus = Object.assign({}, dockBus, patch);
			dockBus.listeners.forEach((fn) => { try { fn(dockBus); } catch { /* ignore */ } });
		}
		function useDock() {
			const [st, setSt] = useState(dockBus);
			useEffect(() => {
				const fn = (next) => setSt(next);
				dockBus.listeners.add(fn);
				return () => { dockBus.listeners.delete(fn); };
			}, []);
			return st;
		}

		/* Task / drill / tasks / map / clean workspace.
		 * 三种呈现形态同一套内容：浮动窗（可拖、可缩放）、靠左停靠、靠右停靠。
		 * 状态存在 PANE_KEY_V2 里，v1 的旧记录自动迁成浮动窗。 */
		const PANE_KEY = "dsh-purge-safe-pane-v1";
		const PANE_KEY_V2 = "dsh-purge-safe-pane-v2";
		const PANE_KEY_V3 = "dsh-purge-safe-pane-v3";
		const PANE_TABS = ["drill", "tasks", "map", "clean"];
		/* 三种：浮动窗、贴左整高、贴右整高。旧存档里的 right 直接可用。 */
		const PANE_MODES = ["float", "left", "right"];
		/* 浮动窗沿用旧版 dock 的尺寸（620 × 72vh），不是缩小的那块小板。 */
		const PANE_DEFAULT_W = 620;
		const PANE_DEFAULT_H_RATIO = 0.72;
		function paneDefaultGeom() {
			const vw = typeof window !== "undefined" ? Number(window.innerWidth) || 1280 : 1280;
			const vh = typeof window !== "undefined" ? Number(window.innerHeight) || 800 : 800;
			const w = Math.min(Math.max(360, PANE_DEFAULT_W), Math.max(360, vw - 32));
			const h = Math.max(260, Math.min(Math.round(vh * PANE_DEFAULT_H_RATIO), vh - 24));
			return { x: Math.max(12, vw - w - 12), y: 12, w, h };
		}
		function clampPaneGeom(g) {
			const vw = typeof window !== "undefined" ? Number(window.innerWidth) || 1280 : 1280;
			const vh = typeof window !== "undefined" ? Number(window.innerHeight) || 800 : 800;
			const w = Math.min(Math.max(320, Number(g && g.w) || PANE_DEFAULT_W), Math.max(320, vw - 16));
			const h = Math.min(Math.max(220, Number(g && g.h) || 480), Math.max(220, vh - 16));
			const x = Math.min(Math.max(4, Number(g && g.x) || 0), Math.max(4, vw - w - 4));
			const y = Math.min(Math.max(4, Number(g && g.y) || 0), Math.max(4, vh - h - 4));
			return { x, y, w, h };
		}
		function paneStateFrom(raw, keepGeom) {
			const tab = PANE_TABS.includes(raw.tab) ? raw.tab : "drill";
			const mode = PANE_MODES.includes(raw.mode) ? raw.mode : "float";
			const width = Math.min(Math.max(360, Number(raw.width) || PANE_DEFAULT_W), Math.max(360, (window.innerWidth || 1280) - 120));
			return {
				open: raw.open === true,
				tab,
				width,
				mode,
				/* v2 的浮窗默认是缩小的 360×480；升到 v3 时丢弃旧 geom，用 620×72vh 重新摆。 */
				geom: keepGeom && raw.geom ? clampPaneGeom(raw.geom) : paneDefaultGeom(),
				autoSid: typeof raw.autoSid === "string" ? raw.autoSid : "",
			};
		}
		function readPaneState() {
			/* 默认是浮动窗：620 宽、72vh 高、右上角贴边 —— 与旧的「编辑面板」观感一致。 */
			const base = { open: false, tab: "drill", width: PANE_DEFAULT_W, autoSid: "", mode: "float", geom: paneDefaultGeom() };
			try {
				const current = JSON.parse(window.localStorage.getItem(PANE_KEY_V3) || "null");
				if (current && typeof current === "object") return paneStateFrom(current, true);
				const previous = JSON.parse(window.localStorage.getItem(PANE_KEY_V2) || "null");
				if (previous && typeof previous === "object") return paneStateFrom(previous, false);
				/* v1 只有右侧固定这一种：继承开合、页签和宽度，但形态统一落到浮动窗，
				   让用户自己决定要不要再贴边。 */
				const legacy = JSON.parse(window.localStorage.getItem(PANE_KEY) || "null");
				if (legacy && typeof legacy === "object") {
					const tab = PANE_TABS.includes(legacy.tab) ? legacy.tab : "drill";
					const width = Math.min(Math.max(360, Number(legacy.width) || PANE_DEFAULT_W), Math.max(360, (window.innerWidth || 1280) - 120));
					return Object.assign({}, base, {
						open: legacy.open === true,
						tab,
						width,
						autoSid: typeof legacy.autoSid === "string" ? legacy.autoSid : "",
					});
				}
			} catch { /* private mode or malformed state */ }
			return base;
		}
		function writePaneState(st) {
			const payload = {
				open: st.open === true,
				tab: PANE_TABS.includes(st.tab) ? st.tab : "drill",
				width: st.width,
				mode: PANE_MODES.includes(st.mode) ? st.mode : "float",
				geom: clampPaneGeom(st.geom || paneDefaultGeom()),
				autoSid: st.autoSid || "",
			};
			try { window.localStorage.setItem(PANE_KEY_V3, JSON.stringify(payload)); } catch { /* ignore */ }
			try { window.localStorage.setItem(PANE_KEY_V2, JSON.stringify(payload)); } catch { /* ignore */ }
			try { window.localStorage.setItem(PANE_KEY, JSON.stringify({ open: payload.open, tab: payload.tab, width: payload.width, autoSid: payload.autoSid })); } catch { /* ignore */ }
		}
		let paneBus = Object.assign(readPaneState(), { listeners: new Set() });
		function setPane(patch) {
			paneBus = Object.assign({}, paneBus, patch);
			writePaneState(paneBus);
			paneBus.listeners.forEach((fn) => { try { fn(paneBus); } catch { /* ignore */ } });
		}
		function usePane() {
			const [st, setSt] = useState(paneBus);
			useEffect(() => {
				const fn = (next) => setSt(next);
				paneBus.listeners.add(fn);
				setSt(paneBus);
				return () => { paneBus.listeners.delete(fn); };
			}, []);
			return st;
		}
		function openPane(tab, opts) {
			const next = PANE_TABS.includes(tab) ? tab : "drill";
			setPane(Object.assign({ open: true, tab: next }, opts || {}));
			if (next === "drill") {
				try { if (__dshPurgeDrill && __dshPurgeDrill.setUI) __dshPurgeDrill.setUI({ open: true }); } catch { /* ignore */ }
			}
			if (dockBus.open) setDock({ open: false, authOpen: false, pending: "tab" });
		}
		function autoOpenPaneFor(sid, active) {
			if (!sid || active !== true || paneBus.autoSid === sid) return false;
			setPane({ autoSid: sid });
			if (paneBus.open) return false;
			openPane(paneBus.tab || "drill");
			return true;
		}
		const paneFrameOriginalMargins = new WeakMap();
		function paneFrameTarget() {
			if (typeof document === "undefined") return null;
			const overlay = document.querySelector("[data-shell-overlay]");
			const frame = overlay && overlay.parentElement;
			return frame && frame.style ? frame : null;
		}
		function restorePaneFrame(frame) {
			if (!frame) return;
			const saved = paneFrameOriginalMargins.get(frame);
			if (!saved) return;
			frame.style.marginLeft = saved.left;
			frame.style.marginRight = saved.right;
			paneFrameOriginalMargins.delete(frame);
		}
		/* 停靠态（左/右）才给官方 frame 让宽度；浮动态一律不改 frame —— 浮动窗本来就该盖在正文上，
		   把正文永久挤窄等于又造了一根固定侧栏，正是要去掉的那个形态。 */
		function adoptPaneFrame(open, width, mode) {
			const frame = paneFrameTarget();
			if (!frame) return;
			const settled = PANE_MODES.includes(mode) ? mode : "float";
			if (!open || settled === "float") {
				restorePaneFrame(frame);
				return;
			}
			if (!paneFrameOriginalMargins.has(frame)) {
				paneFrameOriginalMargins.set(frame, { left: frame.style.marginLeft || "", right: frame.style.marginRight || "" });
			}
			const saved = paneFrameOriginalMargins.get(frame);
			const viewport = typeof window !== "undefined" ? Number(window.innerWidth) || 0 : 0;
			const maxWidth = viewport > 640
				? Math.min(760, Math.max(0, viewport - 16))
				: Math.min(Math.max(0, viewport), 520);
			const applied = Math.min(Math.max(0, Number(width) || 0), maxWidth);
			frame.style.marginLeft = settled === "left" && applied > 0 ? Math.round(applied) + "px" : saved.left;
			frame.style.marginRight = settled === "right" && applied > 0 ? Math.round(applied) + "px" : saved.right;
		}

		function fetchTeamBoard(sessionId) {
			const sid = sessionId || currentSessionId(rewindSessions || (rewindHost && rewindHost.sessions)) || "";
			return fetch("/redteam/api", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ op: "teamBoard", session: sid || undefined }),
			}).then((response) => response.json()).then((r) => {
				if (!r || r.ok === false) return { state: "fail", tasks: [], failure: String((r && r.error) || "teamBoard"), sessions: [], note: "" };
				const tasks = Array.isArray(r.tasks) ? r.tasks : [];
				const failure = Array.isArray(r.failures) && r.failures.length ? String(r.failures[0].failure || "") : "";
				return {
					state: failure ? "fail" : (Array.isArray(r.root_sessions) && r.root_sessions.length ? "on" : "idle"),
					tasks,
					failure,
					sessions: Array.isArray(r.sessions) ? r.sessions : [],
					note: String(r.note || ""),
				};
			}).catch(() => ({ state: "fail", tasks: [], failure: "网络", sessions: [], note: "" }));
		}
		function stageMapOf(board) {
			const out = {};
			const tasks = board && Array.isArray(board.tasks) ? board.tasks : [];
			for (const task of tasks) {
				if (!task || (!task.sessionId && !task.root)) continue;
				const sessionId = String(task.sessionId || task.root);
				const tone = task.stage === "ended" ? "done"
					: task.stage === "working" ? "live"
						: task.stage === "person/blocked" || task.stage === "person/failed" ? "fail"
							: typeof task.stage === "string" && task.stage.indexOf("person/") === 0 ? "wait" : "quiet";
				const label = task.stage === "ended" ? "已完成"
					: task.stage === "person/answer" ? "等人提供"
						: task.stage === "person/review" ? "等人验收"
							: task.stage === "person/blocked" ? "受阻"
								: task.stage === "person/failed" ? "失败待处理"
									: task.stage === "working" ? "在跑"
										: task.stage === "queued" ? "排队中"
											: task.stage === "idle" ? "空闲" : "未接入";
				/* teamBoard is already ordered by the host's STAGE_RANK. Keep the
				   first task per session so the map and cards share that authority. */
				if (out[sessionId]) continue;
				out[sessionId] = { tone, label, taskSubject: String(task.subject || "") };
			}
			return out;
		}
		function fetchOrchestratorSettings() {
			return fetch("/redteam/api", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ op: "orchestratorSettings" }),
			}).then((response) => response.json()).then((r) => {
				if (!r || r.ok === false) return { ok: false, board: true, clockMinutes: 20, error: String((r && (r.error || r.message)) || "orchestratorSettings") };
				return { ok: true, board: r.board === true, clockMinutes: Number(r.clockMinutes ?? r.stallMinutes) || 0 };
			}).catch((error) => ({ ok: false, board: true, clockMinutes: 20, error: String(error && error.message || "网络") }));
		}
		function saveOrchestratorSettings(patch) {
			return fetch("/redteam/api", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(Object.assign({ op: "setOrchestratorSettings" }, patch)),
			}).then((response) => response.json()).then((r) => {
				if (!r || r.ok === false) return { ok: false, board: true, clockMinutes: 20, error: String((r && (r.error || r.message)) || "setOrchestratorSettings") };
				return { ok: true, board: r.board === true, clockMinutes: Number(r.clockMinutes ?? r.stallMinutes) || 0 };
			}).catch((error) => ({ ok: false, board: true, clockMinutes: 20, error: String(error && error.message || "网络") }));
		}

		/* ------------------------------------------------------------------
		 * 「现在有什么需要我吗」—— 侧栏角标和悬浮提醒共用一个轮询。
		 *
		 * 为什么要共用一个：两个组件各自轮询会在同一秒打两次接口，而且数字
		 * 会不同步（一个已经消掉、另一个还亮着）。侧栏角标常驻、悬浮卡只是
		 * 它的 louder 版本，所以数据源必须唯一。
		 *
		 * 只读 op，不带 engagement：后端按"会话绑定 → 当前靶标指针"自己解析，
		 * 因为客户端这里拿不到后端那份绑定表。多会话并行时角标才不会串靶标。
		 * ------------------------------------------------------------------ */
		const ATTENTION_POLL_MS = 8000;
		let attentionState = { at: 0, items: [], people: 0, gaps: 0, note: "", engagement: null, listeners: new Set(), timer: 0 };
		function publishAttention(patch) {
			attentionState = Object.assign({}, attentionState, patch, { at: Date.now() });
			for (const fn of Array.from(attentionState.listeners)) {
				try { fn(attentionState); } catch { /* ignore */ }
			}
		}
		function attentionSnapshot() { return attentionState; }
		function refreshAttention() {
			const sessions = rewindSessions || (rewindHost && rewindHost.sessions);
			const sid = currentSessionId(sessions) || "";
			return fetch("/redteam/api", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(sid ? { op: "attention", session: sid } : { op: "attention" }),
			}).then((r) => r.json()).then((r) => {
				if (!r || r.ok === false) return attentionState;
				publishAttention({
					items: Array.isArray(r.items) ? r.items : [],
					people: Number(r.awaiting_person) || 0,
					gaps: Number(r.pending_coverage) || 0,
					note: String(r.note || ""),
					engagement: r.engagement || null,
					session: sid,
				});
				return attentionState;
			}).catch(() => attentionState);
		}
		function startAttentionPolling() {
			if (attentionState.timer) return;
			/* 第一次延迟一拍：插件刚挂载时宿主会话可能还没就绪，立刻打接口会拿到空绑定。 */
			attentionState.timer = window.setInterval(refreshAttention, ATTENTION_POLL_MS);
			window.setTimeout(refreshAttention, 1200);
		}
		function stopAttentionPolling() {
			if (attentionState.timer) { window.clearInterval(attentionState.timer); attentionState.timer = 0; }
		}
		function useAttention() {
			const [snap, setSnap] = useState(attentionSnapshot);
			useEffect(() => {
				const fn = (next) => setSnap(Object.assign({}, next));
				attentionState.listeners.add(fn);
				setSnap(Object.assign({}, attentionState));
				startAttentionPolling();
				return () => {
					attentionState.listeners.delete(fn);
					if (attentionState.listeners.size === 0) stopAttentionPolling();
				};
			}, []);
			return snap;
		}

		function requestDockFullscreen() {
			try { window.dispatchEvent(new Event("rt-open-full")); } catch { /* restricted host */ }
		}

		function requestDrill(kind) {
			const pending = kind || "tab";
			const openEnv = () => {
				try {
					if (__dshPurgeDrill && __dshPurgeDrill.setUI) {
						__dshPurgeDrill.setUI({ open: true, tab: "env" });
					}
				} catch { /* ignore */ }
			};
			if (readDrillAuth()) {
				if (pending === "tab" && isRedteamModeActive()) {
					openPane("drill");
					try { if (__dshPurgeDrill && __dshPurgeDrill.setUI) __dshPurgeDrill.setUI({ open: true }); } catch { /* ignore */ }
					return;
				}
				setDock({ open: true, tab: "drill", authOpen: false, pending: "tab" });
				try { if (__dshPurgeDrill && __dshPurgeDrill.setUI) __dshPurgeDrill.setUI({ open: true }); } catch { /* ignore */ }
				if (pending === "env") openEnv();
				if (pending === "full") {
					requestDockFullscreen();
				}
				return;
			}
			/* 未授权：直接切到演练台页签并弹出授权窗（不再停在清洗页，避免像「没触发」） */
			setDock({ open: true, tab: "drill", authOpen: true, pending: pending });
		}

		function requestDrillEnv() {
			requestDrill("env");
		}

		function openDockClean() {
			setDock({ open: true, tab: "clean", authOpen: false, pending: "tab" });
		}
		function toggleDock() {
			if (dockBus.open) setDock({ open: false, authOpen: false, pending: "tab" });
			else openDockClean();
		}
		function openNativeChipEntry() {
			if (isRedteamModeActive()) {
				if (readDrillAuth()) openPane("drill");
				else requestDrill("tab");
				return;
			}
			toggleDock();
		}
		syncDrillGrant();

		const DOCK_GEOM_KEY = "dsh-purge-safe-dock-geom-v4";
		/* 默认停在右上，底边留在输入框上面。拖动之后停在用户松开的位置，只保证不拖出窗口。 */
		const DOCK_COMPOSER_CLEAR = 172;
		function defaultDockGeom() {
			const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
			const vh = typeof window !== "undefined" ? window.innerHeight : 800;
			const w = Math.min(620, Math.max(380, vw - 16));
			const y = 48;
			const h = Math.max(240, Math.min(640, vh - y - DOCK_COMPOSER_CLEAR));
			return { x: Math.max(8, vw - w - 8), y: y, w: w, h: h };
		}
		function clampDockGeom(g) {
			const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
			const vh = typeof window !== "undefined" ? window.innerHeight : 800;
			const w = Math.min(Math.max(380, Number(g && g.w) || 620), Math.max(380, vw - 16));
			const h = Math.min(Math.max(240, Number(g && g.h) || 520), Math.max(240, vh - 16));
			const x = Math.min(Math.max(8, Number(g && g.x) || 8), Math.max(8, vw - w - 8));
			const y = Math.min(Math.max(8, Number(g && g.y) || 8), Math.max(8, vh - Math.min(h, vh - 16) - 8));
			return { x: x, y: y, w: w, h: h };
		}
		function loadDockGeom() {
			try {
				const raw = JSON.parse(window.localStorage.getItem(DOCK_GEOM_KEY) || "null");
				if (raw && typeof raw === "object") return clampDockGeom(raw);
			} catch { /* ignore */ }
			return clampDockGeom(defaultDockGeom());
		}
		function saveDockGeom(g) {
			try { window.localStorage.setItem(DOCK_GEOM_KEY, JSON.stringify(clampDockGeom(g))); } catch { /* ignore */ }
		}

		function WelcomeNotice() {
			const t = useT();
			const { theme } = useProductTheme();
			const [open, setOpen] = useState(() => !readWelcomeAck());
			const [checked, setChecked] = useState(false);
			if (!open) return null;
			const repo = t("welcome.repo");
			const node = h("div", { className: "dshp-auth-mask", "data-theme": theme, role: "dialog", "aria-modal": "true" },
				h("div", { className: "dshp-auth-modal", style: { width: "min(560px,100%)" } },
					h("h2", null, t("welcome.title")),
					h("div", { className: "muted", style: { color: "var(--ui-muted)", fontSize: 12 } }, t("welcome.lead")),
					h("div", { className: "dshp-auth-warn" }, t("welcome.warn")),
					h("div", { className: "dshp-auth-legal", style: { height: "auto", maxHeight: 280 } },
						h("p", null, t("welcome.body")),
						h("p", null,
							h("a", {
								href: repo,
								target: "_blank",
								rel: "noopener noreferrer",
								style: { color: "var(--ui-link)", wordBreak: "break-all" },
							}, repo),
						),
						h("h3", null, t("welcome.bans")),
						h("p", null, t("welcome.ban1")),
						h("p", null, t("welcome.ban2")),
						h("p", null, t("welcome.ban3")),
					),
					h("div", { className: "dshp-auth-checks" },
						h("label", null,
							h("input", {
								type: "checkbox",
								checked: checked,
								onChange: (e) => setChecked(!!(e && e.target && e.target.checked)),
							}),
							h("span", null, t("welcome.check")),
						),
					),
					h("div", { className: "dshp-auth-ops" },
						h("button", {
							type: "button",
							className: "primary",
							disabled: !checked,
							onClick: () => {
								if (!checked) return;
								writeWelcomeAck();
								setOpen(false);
							},
						}, t("welcome.ok")),
					),
				),
			);
			try {
				const rd = require("react-dom");
				if (rd && typeof rd.createPortal === "function" && typeof document !== "undefined" && document.body) {
					return rd.createPortal(node, document.body);
				}
			} catch { /* ignore */ }
			return node;
		}

		function AuthGate(props) {
			const t = useT();
			const { theme } = useProductTheme();
			const [left, setLeft] = useState(10);
			const [readEnd, setReadEnd] = useState(false);
			const [checks, setChecks] = useState({ read: false, scope: false, ban: false });
			const legalRef = useRef(null);
			useEffect(() => {
				const id = window.setInterval(() => {
					setLeft((n) => {
						if (n <= 1) { window.clearInterval(id); return 0; }
						return n - 1;
					});
				}, 1000);
				return () => window.clearInterval(id);
			}, []);
			useEffect(() => {
				const el = legalRef.current;
				if (!el) return;
				if (el.scrollHeight <= el.clientHeight + 4) setReadEnd(true);
			}, []);
			const locked = left > 0 || !readEnd;
			const ready = !locked && checks.read && checks.scope && checks.ban;
			const hint = left > 0
				? t("auth.hint.wait").replace("{n}", String(left))
				: (readEnd ? t("auth.hint.check") : t("auth.hint.scroll"));
			const onScroll = () => {
				const el = legalRef.current;
				if (!el) return;
				if (el.scrollTop + el.clientHeight >= el.scrollHeight - 8) setReadEnd(true);
			};
			const toggle = (id) => {
				if (locked) return;
				setChecks((prev) => Object.assign({}, prev, { [id]: !prev[id] }));
			};
			const okLabel = !ready
				? t("auth.ok")
				: (props.pending === "full"
					? t("auth.ok.full")
					: (props.pending === "env" ? t("auth.ok.env") : t("auth.ok.tab")));
			return h("div", { className: "dshp-auth-mask", "data-theme": theme, role: "dialog", "aria-modal": "true" },
				h("div", { className: "dshp-auth-modal" },
					h("h2", null, t("auth.title")),
					h("div", { className: "muted", style: { color: "var(--ui-muted)", fontSize: 12 } }, t("auth.lead")),
					h("div", { className: "dshp-auth-warn" }, t("auth.warn")),
					h("div", {
						className: "dshp-auth-legal",
						ref: legalRef,
						onScroll,
						dangerouslySetInnerHTML: { __html: AUTH_LEGAL_HTML },
					}),
					h("div", { style: { color: "var(--ui-muted)", fontSize: 12 } }, hint),
					h("div", { className: "dshp-auth-checks" },
						[["read", "auth.check.read"], ["scope", "auth.check.scope"], ["ban", "auth.check.ban"]].map((row) =>
							h("label", { key: row[0], className: locked ? "locked" : "" },
								h("input", {
									type: "checkbox",
									checked: !!checks[row[0]],
									disabled: locked,
									onChange: () => toggle(row[0]),
								}),
								h("span", null, t(row[1])),
							),
						),
					),
					h("div", { className: "dshp-auth-ops" },
						h("button", { type: "button", onClick: () => setDock({ authOpen: false, tab: "clean", pending: "tab" }) }, t("auth.no")),
						h("button", {
							type: "button",
							className: "primary",
							disabled: !ready,
							onClick: () => {
								if (!ready) return;
								writeDrillAuth(true);
								const kind = props.pending || "tab";
							if (kind === "tab" && isRedteamModeActive()) openPane("drill");
							else setDock({ authOpen: false, open: true, tab: "drill", pending: "tab" });
								try { if (__dshPurgeDrill && __dshPurgeDrill.setUI) __dshPurgeDrill.setUI({ open: true }); } catch { /* ignore */ }
								if (kind === "env") {
									try { if (__dshPurgeDrill && __dshPurgeDrill.setUI) __dshPurgeDrill.setUI({ open: true, tab: "env" }); } catch { /* ignore */ }
								}
								if (kind === "full") {
						requestDockFullscreen();
								}
							},
						}, okLabel),
					),
				),
			);
		}

		function isRedteamPresetId(value) {
			const text = String(value || "").trim();
			if (!text) return false;
			if (text === "redteam") return true;
			if (/^red[\s_-]*team$/i.test(text)) return true;
			const label = text.replace(/不是红队/g, "").replace(/非红队/g, "");
			if (/红队/.test(label)) return true;
			return false;
		}

		function readSessionAgentPreset(sess) {
			if (!sess || typeof sess !== "object") return "";
			try {
				const pv = sess.projectionValues;
				if (pv && typeof pv.agentPreset === "string") return pv.agentPreset;
			} catch { /* ignore */ }
			try {
				if (typeof sess.agentPreset === "string") return sess.agentPreset;
			} catch { /* ignore */ }
			try {
				const header = sess.header;
				if (header && typeof header.agentPreset === "string") return header.agentPreset;
			} catch { /* ignore */ }
			return "";
		}

		function readSessionCwd(sess) {
			if (!sess || typeof sess !== "object") return "";
			try {
				const pv = sess.projectionValues;
				if (pv && typeof pv.cwd === "string" && pv.cwd.trim()) return pv.cwd.trim();
			} catch { /* ignore */ }
			try {
				if (typeof sess.cwd === "string" && sess.cwd.trim()) return sess.cwd.trim();
			} catch { /* ignore */ }
			try {
				const header = sess.header;
				if (header && typeof header.cwd === "string" && header.cwd.trim()) return header.cwd.trim();
			} catch { /* ignore */ }
			return "";
		}

		function clientCurrentCwd() {
			try {
				const sessions = rewindSessions || (rewindHost && rewindHost.sessions);
				if (!sessions) return "";
				const sid = currentSessionId(sessions);
				if (!sid) return "";
				try {
					const snap = typeof sessions.list?.getSnapshot === "function" ? sessions.list.getSnapshot() : null;
					const sess = snap && snap.byId ? snap.byId[sid] : null;
					const found = readSessionCwd(sess);
					if (found) return found;
				} catch { /* ignore */ }
				try {
					const actx = typeof sessions.scope === "function" ? sessions.scope(sid) : undefined;
					const face = typeof sessions.sessionOf === "function" ? sessions.sessionOf(actx) : undefined;
					const faceSnap = face && typeof face.getSnapshot === "function" ? face.getSnapshot() : face;
					const found = readSessionCwd(faceSnap);
					if (found) return found;
				} catch { /* ignore */ }
			} catch { /* ignore */ }
			return "";
		}

		function isRedteamModeActive() {
			try {
				const sessions = rewindSessions || (rewindHost && rewindHost.sessions);
				const sid = currentSessionId(sessions);
				if (!sid || !sessions) return false;
				try {
					const snap = typeof sessions.list?.getSnapshot === "function" ? sessions.list.getSnapshot() : null;
					const sess = snap && snap.byId ? snap.byId[sid] : null;
					if (isRedteamPresetId(readSessionAgentPreset(sess))) return true;
				} catch { /* ignore */ }
				try {
					const actx = typeof sessions.scope === "function" ? sessions.scope(sid) : undefined;
					const face = typeof sessions.sessionOf === "function" ? sessions.sessionOf(actx) : undefined;
					const faceSnap = face && typeof face.getSnapshot === "function" ? face.getSnapshot() : face;
					if (isRedteamPresetId(readSessionAgentPreset(faceSnap))) return true;
				} catch { /* ignore */ }
			} catch { /* ignore */ }
			return false;
		}

		function looksLikeSendControl(el) {
			if (!el || el.nodeType !== 1) return false;
			const btn = el.closest("button, [role='button']");
			if (!btn) return false;
			if (btn.closest(".dshp-dock, .dshp-auth-mask, .rt-dock, .dshp-env-gate")) return false;
			const label = [
				btn.getAttribute("aria-label"),
				btn.getAttribute("title"),
				btn.getAttribute("data-testid"),
				btn.textContent,
			].filter(Boolean).join(" ");
			if (/停止|Stop/i.test(label) && !/发送|Send/i.test(label)) return false;
			if (/发送|Submit|Send(?!\s*feedback)/i.test(label)) return true;
			/* composer 主按钮：data-composer-card 内的 primary */
			try {
				const card = btn.closest("[data-composer-card], [data-composer-seat]");
				if (card) {
					const cls = String(btn.className || "");
					if (/primary/i.test(cls) && btn.querySelector("svg")) return true;
				}
			} catch { /* ignore */ }
			if (btn.type === "submit") {
				const form = btn.closest("form");
				if (form && form.querySelector("textarea, [contenteditable='true']")) return true;
			}
			return false;
		}

		function fetchEnvAdaptStatus() {
			return fetch("/redteam/api", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ op: "platformEnvAdaptStatus" }),
			}).then((r) => r.json()).catch(() => null);
		}

		/** 同步探测的占位：不再做同步 XHR（会卡 UI 主线程、Chrome 已逐步弃用）。
		 * 调用方 mustBlockSubmit 在 cache 过期/缺失时按"未知→保守 block"处理,
		 * 同时 EnvAdaptSendGate 的 useEffect 轮询会异步 refresh,下次调用即可放行。 */
		function fetchEnvAdaptStatusSync() { return null; }

		/** 红队发送前门禁：未就绪 → 授权并打开环境适配；可确认跳过。 */
		function EnvAdaptSendGate() {
			const t = useT();
			const { theme } = useProductTheme();
			const [open, setOpen] = useState(false);
			const [confirmSkip, setConfirmSkip] = useState(false);
			const [status, setStatus] = useState(null);
			const [busy, setBusy] = useState(false);
			const cacheRef = useRef({ at: Date.now(), ready: true });
			const openRef = useRef(false);
			openRef.current = open;

			const refresh = useCallback(async () => {
				const r = await fetchEnvAdaptStatus();
				if (!r) return cacheRef.current;
				const ready = r.ready !== false;
				cacheRef.current = { at: Date.now(), ready: ready, skipped: !!(r && r.skipped) };
				setStatus(r);
				return r;
			}, []);

			const blockAndOpen = useCallback(() => {
				setConfirmSkip(false);
				refresh();
				/* 第一次：只走完整授权窗 → 授权后进环境适配页 */
				if (!readDrillAuth()) {
					setOpen(false);
					requestDrillEnv();
					return true;
				}
				/* 已授权过：只弹精简环境适配窗，不再自动拉开整块演练台 */
				setOpen(true);
				return true;
			}, [refresh]);

			const mustBlockSubmit = useCallback(() => {
				if (!isRedteamModeActive()) return false;
				const cached = cacheRef.current;
				if (!cached.at || Date.now() - cached.at > 2500) {
					refresh().catch(() => {});
				}
				if (!cached.at || cached.ready) return false;
				blockAndOpen();
				return true;
			}, [blockAndOpen, refresh]);

			/* 挂住宿主 SessionInputShell.submit —— 比点按钮启发式可靠。
			 * patch 必须可逆:存 origSubmit 到 WeakMap,unmount / 依赖变更时恢复,
			 * 否则插件禁用后 shell.submit 还是我们的 wrapper,持死 mustBlockSubmit 闭包。 */
			useEffect(() => {
				const patched = new WeakMap();
				const patchedShells = [];
				const patchShell = (shell) => {
					if (!shell || patched.has(shell)) return;
					if (typeof shell.submit !== "function") return;
					const origSubmit = shell.submit;
					patched.set(shell, { origSubmit });
					patchedShells.push(shell);
					const bound = origSubmit.bind(shell);
					shell.submit = function gatedSubmit(mode) {
						try {
							if (mustBlockSubmit()) return;
						} catch { /* 门禁异常时不吞掉发送 */ }
						return bound(mode);
					};
				};
				const tick = () => {
					try {
						const sessions = rewindSessions || (rewindHost && rewindHost.sessions);
						const sid = currentSessionId(sessions);
						if (!sid) return;
						patchShell(conversationInput(sid));
					} catch { /* ignore */ }
				};
				tick();
				const iv = window.setInterval(tick, 400);
				return () => {
					window.clearInterval(iv);
					for (const shell of patchedShells) {
						const info = patched.get(shell);
						if (!info) continue;
						try { shell.submit = info.origSubmit; } catch { /* ignore */ }
					}
					patchedShells.length = 0;
				};
			}, [mustBlockSubmit]);

			useEffect(() => {
				let alive = true;
				const tick = () => {
					if (!alive) return;
					if (!isRedteamModeActive()) return;
					refresh();
				};
				tick();
				const iv = window.setInterval(tick, 5000);
				return () => { alive = false; window.clearInterval(iv); };
			}, [refresh]);

			useEffect(() => {
				const onPointer = (e) => {
					if (!looksLikeSendControl(e.target)) return;
					if (!mustBlockSubmit()) return;
					e.preventDefault();
					e.stopPropagation();
					if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
				};
				const onKey = (e) => {
					if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
					const inComposer = e.target && e.target.closest
						&& e.target.closest("[data-composer-card], [data-composer-seat], [contenteditable='true'], textarea");
					if (!inComposer) return;
					if (e.target.closest && e.target.closest(".dshp-dock, .dshp-auth-mask, .rt-dock, .dshp-env-gate")) return;
					if (!mustBlockSubmit()) return;
					e.preventDefault();
					e.stopPropagation();
					if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
				};
				document.addEventListener("pointerdown", onPointer, true);
				document.addEventListener("click", onPointer, true);
				document.addEventListener("keydown", onKey, true);
				return () => {
					document.removeEventListener("pointerdown", onPointer, true);
					document.removeEventListener("click", onPointer, true);
					document.removeEventListener("keydown", onKey, true);
				};
			}, [mustBlockSubmit]);

			if (!open) return null;

			const message = (status && status.message) || t("envGate.lead");
			return h("div", { className: "dshp-auth-mask dshp-env-gate", "data-theme": theme, role: "dialog", "aria-modal": "true" },
				h("div", { className: "dshp-auth-modal", style: { width: "min(480px,100%)" } },
					h("h2", null, t("envGate.title")),
					h("div", { style: { fontSize: 13, lineHeight: 1.55 } }, message),
					h("div", { style: { fontSize: 12, color: "var(--ui-muted)", lineHeight: 1.5 } }, t("envGate.kaliHint")),
					confirmSkip
						? h("div", { className: "dshp-auth-warn" }, t("envGate.skipConfirm"))
						: null,
					h("div", { className: "dshp-auth-ops" },
						confirmSkip
							? [
								h("button", {
									key: "no",
									type: "button",
									onClick: () => setConfirmSkip(false),
								}, t("envGate.skipNo")),
								h("button", {
									key: "yes",
									type: "button",
									className: "primary",
									disabled: busy,
									onClick: () => {
										setBusy(true);
										fetch("/redteam/api", {
											method: "POST",
											headers: { "content-type": "application/json" },
											body: JSON.stringify({ op: "platformEnvAdaptSkip", skip: true }),
										}).then((r) => r.json()).then((r) => {
											setBusy(false);
											cacheRef.current = { at: Date.now(), ready: true, skipped: true };
											setStatus(r);
											setOpen(false);
											setConfirmSkip(false);
										}).catch(() => {
											setBusy(false);
											cacheRef.current = { at: Date.now(), ready: true, skipped: true };
											setOpen(false);
										});
									},
								}, t("envGate.skipYes")),
							]
							: [
								h("button", {
									key: "skip",
									type: "button",
									onClick: () => setConfirmSkip(true),
								}, t("envGate.skip")),
								h("button", {
									key: "go",
									type: "button",
									className: "primary",
									onClick: () => {
										setOpen(false);
										requestDrillEnv();
									},
								}, t("envGate.go")),
							],
					),
				),
			);
		}

		function PurgeDock() {
			const t = useT();
			const st = useDock();
			const [geom, setGeom] = useState(() => loadDockGeom());
			const { theme: dockTheme } = useProductTheme();
			const [currentSid, setCurrentSid] = useState("");
			const [currentTitle, setCurrentTitle] = useState("");
			const dockRef = useRef(null);
			const fullscreen = useWorkbenchFullscreen(react, dockRef);
			useEffect(() => {
				const onFull = () => { fullscreen.enter(); };
				window.addEventListener("rt-open-full", onFull);
				return () => window.removeEventListener("rt-open-full", onFull);
			}, []);
			useEffect(() => { if (!st.open && fullscreen.isExpanded()) fullscreen.exit(); }, [st.open]);
			useEffect(() => {
				const widthTag = document.createElement("style");
				widthTag.setAttribute("data-dsh-purge-safe-dock-w", "1");
				widthTag.textContent = ":root{--dshp-dock-w:" + geom.w + "px;--dshp-dock-h:" + geom.h + "px}";
				document.head.append(widthTag);
				return () => { widthTag.remove(); };
			}, []);
			useEffect(() => {
				const tick = () => {
					const sessions = rewindSessions || (rewindHost && rewindHost.sessions);
					setCurrentSid(currentSessionId(sessions) || "");
					setCurrentTitle(currentSessionTitle(sessions) || "");
				};
				tick();
				const timer = window.setInterval(tick, 800);
				return () => window.clearInterval(timer);
			}, []);
			useEffect(() => {
				saveDockGeom(geom);
				const tag = document.querySelector('style[data-dsh-purge-safe-dock-w="1"]');
				if (tag) tag.textContent = ":root{--dshp-dock-w:" + geom.w + "px;--dshp-dock-h:" + geom.h + "px}";
			}, [geom]);
			useEffect(() => {
				const onResize = () => { if (!fullscreen.isExpanded()) setGeom((g) => clampDockGeom(g)); };
				window.addEventListener("resize", onResize);
				return () => window.removeEventListener("resize", onResize);
			}, []);
			useEffect(() => {
				if (st.tab === "drill" && readDrillAuth() && __dshPurgeDrill && __dshPurgeDrill.setUI) {
					try { __dshPurgeDrill.setUI({ open: true }); } catch { /* ignore */ }
				}
			}, [st.tab, st.open]);
			const onTab = (id) => {
				if (id === "drill") { requestDrill("tab"); return; }
				setDock({ tab: "clean", authOpen: false, pending: "tab" });
			};
			const startDrag = (e) => {
				if (fullscreen.isExpanded() || e.button !== 0) return;
				if (e.target && e.target.closest && e.target.closest("button,a,input,select,textarea,label")) return;
				e.preventDefault();
				const sx = e.clientX;
				const sy = e.clientY;
				const ox = geom.x;
				const oy = geom.y;
				const move = (ev) => setGeom((g) => clampDockGeom({ x: ox + (ev.clientX - sx), y: oy + (ev.clientY - sy), w: g.w, h: g.h }));
				const up = () => {
					window.removeEventListener("mousemove", move);
					window.removeEventListener("mouseup", up);
				};
				window.addEventListener("mousemove", move);
				window.addEventListener("mouseup", up);
			};
			const startResize = (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.stopPropagation();
				const sx = e.clientX;
				const sy = e.clientY;
				const ow = geom.w;
				const oh = geom.h;
				const move = (ev) => setGeom((g) => clampDockGeom({ x: g.x, y: g.y, w: ow + (ev.clientX - sx), h: oh + (ev.clientY - sy) }));
				const up = () => {
					window.removeEventListener("mousemove", move);
					window.removeEventListener("mouseup", up);
				};
				window.addEventListener("mousemove", move);
				window.addEventListener("mouseup", up);
			};
			const startResizeLeft = (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.stopPropagation();
				const sx = e.clientX;
				const ox = geom.x;
				const ow = geom.w;
				const move = (ev) => {
					const dx = ev.clientX - sx;
					setGeom((g) => clampDockGeom({ x: ox + dx, y: g.y, w: ow - dx, h: g.h }));
				};
				const up = () => {
					window.removeEventListener("mousemove", move);
					window.removeEventListener("mouseup", up);
				};
				window.addEventListener("mousemove", move);
				window.addEventListener("mouseup", up);
			};
			const startResizeRight = (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.stopPropagation();
				const sx = e.clientX;
				const ow = geom.w;
				const move = (ev) => setGeom((g) => clampDockGeom({ x: g.x, y: g.y, w: ow + (ev.clientX - sx), h: g.h }));
				const up = () => {
					window.removeEventListener("mousemove", move);
					window.removeEventListener("mouseup", up);
				};
				window.addEventListener("mousemove", move);
				window.addEventListener("mouseup", up);
			};
			const startResizeBottom = (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.stopPropagation();
				const sy = e.clientY;
				const oh = geom.h;
				const move = (ev) => setGeom((g) => clampDockGeom({ x: g.x, y: g.y, w: g.w, h: oh + (ev.clientY - sy) }));
				const up = () => {
					window.removeEventListener("mousemove", move);
					window.removeEventListener("mouseup", up);
				};
				window.addEventListener("mousemove", move);
				window.addEventListener("mouseup", up);
			};
			const body = st.tab === "clean"
				? h(SettingsRoot, { t })
				: (readDrillAuth() && __dshPurgeDrill.Panel
					? h(__dshPurgeDrill.Panel, { embedded: true, sessionId: currentSid || null, sessionTitle: currentTitle || "" })
					: h("div", { style: { padding: 16, color: "var(--ui-muted)" } }, t("dock.unauthorized")));
			const panel = h("div", {
				className: "dshp-dock dshp-studio-dock",
				ref: dockRef,
				"data-fullscreen": fullscreen.expanded ? "true" : "false",
				"data-dshp-studio": st.tab === "clean" ? "clean" : "drill",
				"data-theme": dockTheme === "white" ? "white" : "dusk",
				"data-open": st.open ? "1" : "0",
				style: {
					left: geom.x + "px",
					top: geom.y + "px",
					right: "auto",
					bottom: "auto",
					width: geom.w + "px",
					height: geom.h + "px",
				},
			},
				h("style", { "data-dsh-purge-safe-ui": "1" }, PURGE_CSS),
				__dshPurgeDrill && __dshPurgeDrill.CSS
					? h("style", { "data-dsh-purge-safe-drill": "1" }, __dshPurgeDrill.CSS)
					: null,
				h("div", { className: "dshp-dock-head", onMouseDown: startDrag, title: "按住拖动面板" },
					h("b", null, "dsh-purge-safe"),
					h("div", { className: "dshp-dock-modes", role: "tablist" },
						h("button", {
							type: "button",
							className: "dshp-dock-tab" + (st.tab === "clean" ? " on" : ""),
							role: "tab",
							"aria-selected": st.tab === "clean" ? "true" : "false",
							onClick: () => onTab("clean"),
						}, t("dock.clean")),
						h("button", {
							type: "button",
							className: "dshp-dock-tab" + (st.tab === "drill" ? " on" : ""),
							role: "tab",
							"aria-selected": st.tab === "drill" ? "true" : "false",
							title: readDrillAuth() ? t("dock.drill") : (t("dock.drill") + " · " + t("dock.unauthorized")),
							onClick: () => onTab("drill"),
						}, t("dock.drill")),
					),
					h("span", { style: { flex: 1 } }),
					h(ProductThemeControl, { t }),
					(fullscreen.expanded || (st.tab === "drill" && readDrillAuth()))
						? h("button", { type: "button", "aria-pressed": fullscreen.expanded, onClick: () => fullscreen.expanded ? fullscreen.exit() : requestDrill("full") }, t(fullscreen.expanded ? "dock.exitFull" : "dock.full"))
						: null,
					h("button", { type: "button", onClick: () => { fullscreen.exit(); setDock({ open: false, authOpen: false, tab: "clean", pending: "tab" }); } }, t("dock.close")),
				),
				h("div", { className: "dshp-dock-body" }, body),
				h("div", { className: "dshp-dock-resize-l", title: "拖动调整宽度", onMouseDown: startResizeLeft }),
				h("div", { className: "dshp-dock-resize-r", title: "拖动调整宽度", onMouseDown: startResizeRight }),
				h("div", { className: "dshp-dock-resize-b", title: "拖动调整高度", onMouseDown: startResizeBottom }),
				h("div", { className: "dshp-dock-resize", title: "拖动调整大小", onMouseDown: startResize }),
			);
			let portal = null;
			let authPortal = null;
			const authNode = st.authOpen ? h(AuthGate, { pending: st.pending }) : null;
			try {
				const rd = require("react-dom");
				if (rd && typeof rd.createPortal === "function" && typeof document !== "undefined" && document.body) {
					portal = rd.createPortal(panel, document.body);
					if (authNode) authPortal = rd.createPortal(authNode, fullscreenPortalHost());
				}
			} catch { /* host 可能没暴露 react-dom */ }
			return h(react.Fragment, null,
				portal || panel,
				authPortal || authNode,
			);
		}

		function visibleLabel(el) {
			return String(el && el.textContent || "").replace(/\s+/g, " ").trim();
		}

		function isPurgeChip(el) {
			return !!(el && el.closest && el.closest(".dshp-hero-chip, .dshp-tab-chip, .dshp-dock"));
		}

		function findControlByLabels(labels, exact, root) {
			if (typeof document === "undefined") return null;
			const scope = root || document;
			const nodes = scope.querySelectorAll("button, [role='button'], [role='tab'], a, [class*='tab' i]");
			let loose = null;
			for (let i = 0; i < nodes.length; i += 1) {
				const el = nodes[i];
				if (!el || isPurgeChip(el)) continue;
				const text = visibleLabel(el);
				if (!text || text.length > 40) continue;
				for (let j = 0; j < labels.length; j += 1) {
					const want = labels[j];
					if (text === want) {
						return el.closest("button, [role='tab'], [role='button']") || el;
					}
					if (!exact && !loose && text.indexOf(want) !== -1) {
						loose = el.closest("button, [role='tab'], [role='button']") || el;
					}
				}
			}
			return exact ? null : loose;
		}

		function findHeroAnchor() {
			const row = document.querySelector("[class*='heroWorkspaceRow' i]")
				|| document.querySelector("[data-dsh-hero-workspace-row]");
			if (!row) return null;
			const labels = ["标准模式", "红队模式", "Standard mode", "Red Team"];
			return findControlByLabels(labels, true, row)
				|| row.querySelector("[class*='menuAnchor' i]")
				|| null;
		}

		const TAB_ROW_LABELS = {
			context: ["上下文", "Context"],
			trace: ["轨迹", "Trace"],
			chat: ["对话", "Chat"],
		};

		function rowHasLabel(row, labels) {
			return !!findControlByLabels(labels, true, row);
		}

		/** 官方「对话 / 轨迹 / 上下文」那一排。上下文经常按需隐藏，不能只认这一个字。 */
		function findConversationTabRow() {
			if (typeof document === "undefined") return null;
			const lists = document.querySelectorAll("[role='tablist']");
			for (let i = 0; i < lists.length; i += 1) {
				const list = lists[i];
				if (!list || isPurgeChip(list)) continue;
				if (rowHasLabel(list, TAB_ROW_LABELS.trace)
					|| rowHasLabel(list, TAB_ROW_LABELS.chat)
					|| rowHasLabel(list, TAB_ROW_LABELS.context)) {
					return list;
				}
			}
			const seed = findControlByLabels(TAB_ROW_LABELS.trace, true)
				|| findControlByLabels(TAB_ROW_LABELS.context, true)
				|| findControlByLabels(TAB_ROW_LABELS.chat, true);
			if (!seed) return null;
			const row = seed.closest("[role='tablist']") || seed.parentElement;
			return row && !isPurgeChip(row) ? row : null;
		}

		function lastOfficialTab(row) {
			if (!row) return null;
			return findControlByLabels(TAB_ROW_LABELS.context, true, row)
				|| findControlByLabels(TAB_ROW_LABELS.trace, true, row)
				|| findControlByLabels(TAB_ROW_LABELS.chat, true, row);
		}

		function placeInConversationRow(el) {
			const row = findConversationTabRow();
			if (!row) {
				if (el && el.parentNode) el.parentNode.removeChild(el);
				return false;
			}
			const anchor = lastOfficialTab(row);
			if (anchor) return placeAfter(anchor, el);
			if (el.parentNode !== row) row.appendChild(el);
			return true;
		}

		function placeAfter(anchor, el) {
			if (!el) return false;
			if (!anchor || !anchor.parentNode) {
				if (el.parentNode) el.parentNode.removeChild(el);
				return false;
			}
			if (el.previousElementSibling !== anchor) {
				anchor.insertAdjacentElement("afterend", el);
			}
			return true;
		}

		/** Task / drill / session-map workspace — floating, docked left, or docked right. */
		function RightPane() {
			const t = useT();
			const st = usePane();
			const { theme } = useProductTheme();
			const [sid, setSid] = useState("");
			const [title, setTitle] = useState("");
			const [board, setBoard] = useState({ state: "off", tasks: [], failure: "", sessions: [], note: "" });
			const [orch, setOrch] = useState({ ok: false, board: true, clockMinutes: 20 });
			const [orchDraft, setOrchDraft] = useState("");
			const [orchError, setOrchError] = useState("");
			const [bound, setBound] = useState(null);
			const [mapTick, setMapTick] = useState(0);
			const boardSeqRef = useRef(0);
			const boardInflightRef = useRef(false);
			const orchSeqRef = useRef(0);
			const paneResizeCleanupRef = useRef(null);
			const disposePaneResize = () => {
				if (paneResizeCleanupRef.current) paneResizeCleanupRef.current();
				paneResizeCleanupRef.current = null;
			};
			const emptyBoard = { state: "off", tasks: [], failure: "", sessions: [], note: "" };
			const refreshBoard = () => {
				if (!sid) {
					boardSeqRef.current += 1;
					boardInflightRef.current = false;
					setBoard(emptyBoard);
					return Promise.resolve(emptyBoard);
				}
				if (boardInflightRef.current) return Promise.resolve(null);
				const seq = ++boardSeqRef.current;
				boardInflightRef.current = true;
				return fetchTeamBoard(sid).then((next) => {
					if (seq === boardSeqRef.current) setBoard(next);
					return next;
				}).finally(() => {
					if (seq === boardSeqRef.current) boardInflightRef.current = false;
				});
			};

			useEffect(() => {
				let dead = false;
				const tick = () => {
					const sessions = rewindSessions || (rewindHost && rewindHost.sessions);
					const nextSid = currentSessionId(sessions) || "";
					if (dead) return;
					setSid(nextSid);
					setTitle(currentSessionTitle(sessions) || "");
					autoOpenPaneFor(nextSid, isRedteamModeActive());
					if (paneBus.open) adoptPaneFrame(true, paneBus.width, paneBus.mode);
				};
				tick();
				const timer = window.setInterval(tick, 1200);
				return () => { dead = true; window.clearInterval(timer); adoptPaneFrame(false, 0, "float"); };
			}, []);

			useEffect(() => {
			if (!st.open) disposePaneResize();
			}, [st.open]);
			useEffect(() => () => disposePaneResize(), []);

			useEffect(() => {
				boardSeqRef.current += 1;
				boardInflightRef.current = false;
				if (!st.open || (st.tab !== "tasks" && st.tab !== "map") || !sid) {
					setBoard(emptyBoard);
					return () => { boardSeqRef.current += 1; boardInflightRef.current = false; };
				}
				let dead = false;
				const pull = () => { if (!dead) refreshBoard(); };
				pull();
				const timer = window.setInterval(pull, 3000);
				return () => {
					dead = true;
					window.clearInterval(timer);
					boardSeqRef.current += 1;
					boardInflightRef.current = false;
				};
			}, [st.open, st.tab, sid]);

			useEffect(() => {
				if (!st.open || st.tab !== "tasks") return undefined;
				let dead = false;
				const seq = ++orchSeqRef.current;
				fetchOrchestratorSettings().then((next) => {
					if (dead || seq !== orchSeqRef.current) return;
					setOrch(next);
					setOrchError(next.ok ? "" : String(next.error || "orchestratorSettings"));
					if (next.ok) setOrchDraft(String(next.clockMinutes || "0"));
				});
				return () => {
					dead = true;
					if (seq === orchSeqRef.current) orchSeqRef.current += 1;
				};
			}, [st.open, st.tab]);

			useEffect(() => {
				if (!st.open || st.tab !== "map" || !sid) { setBound(null); return undefined; }
				let dead = false;
				fetch("/redteam/api", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ op: "sessionBinding", session: sid }),
				}).then((response) => response.json()).then((r) => {
					if (!dead) setBound(r && r.ok !== false && typeof r.bound === "string" && r.bound ? r.bound : null);
				}).catch(() => { if (!dead) setBound(null); });
				return () => { dead = true; };
			}, [st.open, st.tab, sid, mapTick]);

			useEffect(() => {
			adoptPaneFrame(st.open, st.width, st.mode);
			const onResize = () => {
				if (!paneBus.open) return;
				adoptPaneFrame(true, paneBus.width, paneBus.mode);
				if (paneBus.mode === "float") setPane({ geom: clampPaneGeom(paneBus.geom) });
			};
			window.addEventListener("resize", onResize);
			return () => {
				window.removeEventListener("resize", onResize);
				adoptPaneFrame(false, 0, "float");
			};
			}, [st.open, st.width, st.mode]);

			if (!st.open) return null;
			const mode = PANE_MODES.includes(st.mode) ? st.mode : "float";
			const geom = clampPaneGeom(st.geom || paneDefaultGeom());
			const paneMaxWidth = () => Math.min(760, Math.max(300, (window.innerWidth || 1280) - 16));
			/* 停靠形态只调宽度（拖右沿），浮动形态同时调宽高（拖右下角）。 */
			const startResize = (event) => {
				if (!event || event.button !== 0 || typeof window === "undefined") return;
				event.preventDefault();
				event.stopPropagation();
				disposePaneResize();
				const sx = event.clientX;
				const sy = event.clientY;
				const w0 = st.width;
				const h0 = geom.h;
				const move = (ev) => {
					if (mode === "float") {
						const w = Math.min(Math.max(300, w0 + (ev.clientX - sx)), paneMaxWidth());
						const h = Math.min(Math.max(220, h0 + (ev.clientY - sy)), Math.max(220, (window.innerHeight || 800) - geom.y - 8));
						setPane({ geom: clampPaneGeom({ x: geom.x, y: geom.y, w, h }) });
						return;
					}
					/* 贴边时拖外侧那条边变宽：贴左用右沿（dx 正向变宽），贴右用左沿（dx 反向变宽）。 */
					const delta = mode === "right" ? (sx - ev.clientX) : (ev.clientX - sx);
					setPane({ width: Math.min(Math.max(300, w0 + delta), paneMaxWidth()) });
				};
				const up = () => {
					window.removeEventListener("mousemove", move);
					window.removeEventListener("mouseup", up);
				};
				window.addEventListener("mousemove", move);
				window.addEventListener("mouseup", up);
				paneResizeCleanupRef.current = up;
			};
			const startPaneDrag = (event) => {
				if (mode !== "float" || !event || event.button !== 0 || typeof window === "undefined") return;
				if (event.target && event.target.closest && event.target.closest("button,a,input,select,textarea,label")) return;
				event.preventDefault();
				const sx = event.clientX;
				const sy = event.clientY;
				const ox = geom.x;
				const oy = geom.y;
				const move = (ev) => setPane({ geom: clampPaneGeom({ x: ox + (ev.clientX - sx), y: oy + (ev.clientY - sy), w: geom.w, h: geom.h }) });
				const up = () => {
					window.removeEventListener("mousemove", move);
					window.removeEventListener("mouseup", up);
				};
				window.addEventListener("mousemove", move);
				window.addEventListener("mouseup", up);
			};
			const setMode = (next) => {
				if (!PANE_MODES.includes(next) || next === mode) return;
				disposePaneResize();
				/* 从浮窗切回停靠时把宽度带过去，避免忽然变成默认 520。 */
				const patch = { mode: next };
				if (next === "float") {
					/* 贴边宽度带进浮窗，位置沿用上次浮窗落点。 */
					patch.width = Math.max(st.width, geom.w);
					patch.geom = clampPaneGeom({ x: geom.x, y: geom.y, w: Math.max(st.width, geom.w), h: geom.h });
				} else {
					patch.width = Math.min(Math.max(300, geom.w), Math.min(760, Math.max(300, (window.innerWidth || 1280) - 16)));
				}
				setPane(patch);
			};
			const modeButton = (id, label) => h("button", {
				key: id,
				type: "button",
				className: "dshp-pane-mode" + (mode === id ? " on" : ""),
				role: "radio",
				"aria-checked": mode === id ? "true" : "false",
				title: t("pane.mode") + "：" + label,
				onClick: () => setMode(id),
			}, label);
			const toneOf = (stage) => stage === "ended" ? "done"
				: stage === "working" ? "live"
					: stage === "person/blocked" || stage === "person/failed" ? "fail"
						: typeof stage === "string" && stage.indexOf("person/") === 0 ? "wait" : "quiet";
			const stageText = (stage) => stage === "ended" ? t("pane.stage.ended")
				: stage === "person/answer" ? t("pane.stage.answer")
					: stage === "person/review" ? t("pane.stage.review")
						: stage === "person/blocked" ? t("pane.stage.blocked")
							: stage === "person/failed" ? t("pane.stage.failed")
								: stage === "working" ? t("pane.stage.working")
									: stage === "queued" ? t("pane.stage.queued")
										: stage === "idle" ? t("pane.stage.idle") : t("pane.stage.unknown");
			const saveOrch = () => {
				const seq = ++orchSeqRef.current;
				const minutes = Number(orchDraft);
				return saveOrchestratorSettings({ stallMinutes: Number.isFinite(minutes) ? minutes : 0 }).then((next) => {
					if (seq !== orchSeqRef.current) return next;
					setOrch(next);
					if (next.ok) {
						setOrchError("");
						setOrchDraft(String(next.clockMinutes || "0"));
					} else setOrchError(String(next.error || "setOrchestratorSettings"));
					return next;
				});
			};
			const tabButton = (id, label) => h("button", {
				key: id,
				type: "button",
				className: "dshp-pane-tab" + (st.tab === id ? " on" : ""),
				role: "tab",
				"aria-selected": st.tab === id ? "true" : "false",
				onClick: () => setPane({ tab: id }),
			}, label);

			let body;
			if (st.tab === "drill") {
				/* 复用 dock-body 那一套内嵌演练台样式，浮窗里就是之前那个完整页面，不再被挤成小板。 */
				body = readDrillAuth() && __dshPurgeDrill && __dshPurgeDrill.Panel
					? h("div", { className: "dshp-pane-body dshp-dock-body" }, h(__dshPurgeDrill.Panel, { embedded: true, sessionId: sid || null, sessionTitle: title || "" }))
					: h("div", { className: "dshp-pane-scroll" },
						h("div", { className: "dshp-pane-empty" }, t("dock.unauthorized")),
						h("div", { className: "dshp-pane-actions" }, h("button", { type: "button", className: "primary", onClick: () => requestDrill("tab") }, t("pane.authorize"))));
			} else if (st.tab === "tasks") {
				const tasks = board.tasks || [];
				body = h("div", { className: "dshp-pane-scroll" },
					board.failure ? h("div", { className: "dshp-pane-empty" }, t("pane.tasksFail") + "：" + board.failure) : null,
					!tasks.length ? h("div", { className: "dshp-pane-empty" }, board.state === "on" ? t("pane.tasksEmpty") : t("pane.tasksOff")) : null,
					tasks.map((task) => h("article", { key: String(task.root || task.sessionId || "") + ":" + String(task.id || task.subject || ""), className: "dshp-pane-task dshp-pane-task-" + toneOf(task.stage) },
						h("div", { className: "dshp-pane-task-head" },
							h("div", { className: "dshp-pane-task-name" }, task.subject || task.id || ""),
							h("span", { className: "dshp-pane-chip is-" + toneOf(task.stage) }, stageText(task.stage))),
						task.description ? h("p", { className: "dshp-pane-task-desc" }, task.description) : null,
						h("div", { className: "dshp-pane-task-meta" },
							h("span", null, t("pane.owner") + "：" + (task.ownerName || t("pane.unowned"))),
							task.stageReason ? h("span", null, "· " + task.stageReason) : null,
							Array.isArray(task.blockedBy) && task.blockedBy.length ? h("span", null, "· 前置 " + task.blockedBy.length) : null,
							Array.isArray(task.needs) && task.needs.length ? h("span", { className: "dshp-pane-needs" }, "· 需要：" + task.needs.map((item) => (item && (item.detail || item.kind)) || "").filter(Boolean).join("、")) : null))),
										h("div", { className: "dshp-pane-actions" }, h("button", { type: "button", onClick: refreshBoard }, t("pane.refresh"))),
					h("div", { className: "dshp-pane-orch" },
						h("div", { className: "dshp-pane-orch-row" }, h("span", { className: "dshp-pane-orch-label" }, t("pane.orch.board")), h("span", { className: "dshp-pane-orch-fixed" }, t("pane.orch.always"))),
						h("p", { className: "dshp-pane-orch-hint" }, t("pane.orch.boardHint")),
									orchError ? h("p", { className: "dshp-pane-error" }, t("pane.orch.error") + "：" + orchError) : null,
						h("div", { className: "dshp-pane-orch-row" },
							h("label", { className: "dshp-pane-orch-label", htmlFor: "dshp-orch-minutes" }, t("pane.orch.stall")),
							h("input", { id: "dshp-orch-minutes", type: "number", min: "0", max: "240", value: orchDraft, onChange: (event) => setOrchDraft(event.target.value) }),
											h("button", { type: "button", onClick: saveOrch }, t("pane.orch.save"))),
						h("p", { className: "dshp-pane-orch-hint" }, t("pane.orch.stallHint"))));
			} else if (st.tab === "clean") {
				/* 授权之后演练台接管了整窗，清洗页必须还能从分栏进来，否则无从卸载。 */
				body = h("div", { className: "dshp-pane-body dshp-dock-body dshp-pane-clean" }, h(SettingsRoot, { t }));
			} else {
				body = __dshPurgeDrill && __dshPurgeDrill.SessionMap
					? h("div", { className: "dshp-pane-scroll dshp-pane-map" }, h(__dshPurgeDrill.SessionMap, { engagement: bound || "", refreshKey: mapTick, stages: stageMapOf(board), compact: true }))
					: h("div", { className: "dshp-pane-scroll" }, h("div", { className: "dshp-pane-empty" }, t("pane.mapMissing")));
			}
			const paneStyle = mode === "float"
				? { left: geom.x + "px", top: geom.y + "px", right: "auto", bottom: "auto", width: geom.w + "px", height: geom.h + "px" }
				: (mode === "right" ? { right: "0px", width: st.width + "px" } : { left: "0px", width: st.width + "px" });
			const node = h("aside", {
				className: "dshp-dock dshp-pane",
				"data-theme": theme === "white" ? "white" : "dusk",
				"data-open": "1",
				"data-pane-mode": mode,
				role: "complementary",
				"aria-label": "任务与演练台分栏",
				style: paneStyle,
			},
				h("div", { className: "dshp-pane-head", onMouseDown: startPaneDrag, title: mode === "float" ? t("pane.dragHint") : undefined },
					h("span", { className: "dshp-pane-brand", "aria-hidden": "true" }, String(title || "P").slice(0, 1)),
					h("b", null, t("dock.toggle")),
					h("span", { className: "dshp-pane-sub", title: title || "" }, title || (bound || t("pane.noSession"))),
					h("span", { className: "dshp-pane-modes", role: "radiogroup", "aria-label": t("pane.mode") },
						modeButton("float", t("pane.mode.float")),
						modeButton("left", t("pane.mode.left")),
						modeButton("right", t("pane.mode.right"))),
					h("span", { className: "dshp-pane-tools" },
						h(ProductThemeControl, { t }),
						readDrillAuth() && __dshPurgeDrill && __dshPurgeDrill.Panel
							? h("button", { type: "button", title: t("pane.fullHint"), onClick: () => { setPane({ open: false }); requestDrill("full"); } }, t("pane.full"))
							: null,
						(st.tab === "tasks" || st.tab === "map") ? h("button", { type: "button", onClick: () => st.tab === "tasks" ? refreshBoard() : setMapTick((value) => value + 1) }, t("pane.refresh")) : null,
						h("button", { type: "button", title: t("pane.close"), onClick: () => setPane({ open: false }) }, "×"))),
				h("div", { className: "dshp-pane-tabs", role: "tablist" },
					tabButton("drill", t("pane.drill")),
					tabButton("tasks", t("pane.tasks")),
					tabButton("map", t("pane.map")),
					tabButton("clean", t("pane.clean"))),
				body,
				h("div", { className: "dshp-pane-resize", title: mode === "float" ? "拖动调整大小" : "拖动调整宽度", onMouseDown: startResize }));
			try {
				const rd = require("react-dom");
				if (rd && typeof rd.createPortal === "function" && typeof document !== "undefined" && document.body) return rd.createPortal(node, fullscreenPortalHost());
			} catch { /* host may not expose react-dom */ }
			return node;
		}

		function NativeChipMount(props) {
			const kind = props.kind;
			const t = useT();
			const st = useDock();
			const [host, setHost] = useState(null);
			useEffect(() => {
				let dead = false;
				let timer = 0;
				const hero = kind === "hero";
				const className = hero ? "dshp-hero-chip" : "dshp-tab-chip";
				const testId = hero ? "dsh-purge-safe-hero-chip" : "dsh-purge-safe-tab-chip";
				const ensure = () => {
					if (dead || typeof document === "undefined") return;
					let el = document.querySelector("." + className);
					if (hero) {
						const anchor = findHeroAnchor();
						if (!anchor) {
							setHost((prev) => (prev ? null : prev));
							if (el && el.parentNode) el.parentNode.removeChild(el);
							return;
						}
						if (!el) {
							el = document.createElement("div");
							el.className = className;
							el.setAttribute("data-testid", testId);
						}
						placeAfter(anchor, el);
						setHost((prev) => (prev === el ? prev : el));
						return;
					}
					const row = findConversationTabRow();
					if (!row) {
						setHost((prev) => (prev ? null : prev));
						if (el && el.parentNode) el.parentNode.removeChild(el);
						return;
					}
					if (!el) {
						el = document.createElement("div");
						el.className = className;
						el.setAttribute("data-testid", testId);
					}
					placeInConversationRow(el);
					setHost((prev) => (prev === el ? prev : el));
				};
				const kick = () => {
					if (dead || timer) return;
					timer = setTimeout(() => {
						timer = 0;
						ensure();
					}, 80);
				};
				ensure();
				const iv = setInterval(ensure, 2000);
				let obs = null;
				try {
					obs = new MutationObserver(kick);
					obs.observe(document.documentElement, { childList: true, subtree: true });
				} catch { /* 旧环境没有 MutationObserver 就靠轮询 */ }
				return () => {
					dead = true;
					clearInterval(iv);
					if (timer) clearTimeout(timer);
					if (obs) obs.disconnect();
				};
			}, [kind]);
			if (!host) return null;
			const btn = h("button", {
				type: "button",
				className: (kind === "hero" ? "dshp-hero-chip-btn" : "dshp-tab-btn") + (st.open ? " on" : ""),
				title: t("dock.newSession"),
				onClick: openNativeChipEntry,
			}, t("dock.newSession"));
			try {
				const rd = require("react-dom");
				if (rd && typeof rd.createPortal === "function") return rd.createPortal(btn, host);
			} catch { /* host 可能没暴露 react-dom */ }
			return null;
		}

		function HeroNewSessionMount() {
			return h(NativeChipMount, { kind: "hero" });
		}

		function TabRowPurgeMount() {
			return h(NativeChipMount, { kind: "tab" });
		}

		/* ------------------------------------------------------------------
		 * 侧栏角标 + 悬浮提醒。
		 *
		 * 原型 panel 的第一问是「现在有什么需要我吗」。答案不该藏在插件面板里 ——
		 * 一般用户根本不会打开插件。所以：
		 *   · 侧栏底部（设置旁边）常驻一个角标，只有真要人时才出现，健康时不占位；
		 *   · 需要人工决定时，右下角冒一张小卡，列清谁在等、等什么；
		 *   · 面板只当详情页，点进去才落那里。
		 * 「稍后」按时间到期（见 AttentionToast），不按签名 —— 签名式忽略等于永久静音。
		 * ------------------------------------------------------------------ */
		function attentionStageText(stage) {
			return ({
				"person/answer": "等你解答",
				"person/review": "等你验收",
				"person/blocked": "卡住了",
				"person/failed": "失败了",
				"working": "在跑",
			})[stage] || "等待";
		}

		function openAttention() {
			requestDrill("tab");
			try {
				if (__dshPurgeDrill && __dshPurgeDrill.setUI) __dshPurgeDrill.setUI({ open: true, tab: "overview" });
			} catch { /* ignore */ }
		}

		/**
		 * 「去处理」真正该做的事：把待办整理成一条可以直接发的话，塞进输入框。
		 *
		 * 为什么不是只开面板：面板只让人"看见"，看完还得自己打字描述要主会话干什么。
		 * 这一段直接把结构化事实（谁卡了、卡在哪、需要什么）翻成主会话能直接执行的话，
		 * 人只要按发送 —— 或者先改两句。
		 *
		 * 只填不自动发送：自动发出去等于替人做决定，而这里恰好是"要人决定"的地方。
		 */
		function attentionPrompt(a) {
			const items = (a.items || []).filter((x) => String(x.stage || '').startsWith('person/'))
			if (!items.length) return ''
			const lines = items.map((it, i) => {
				const who = it.label || it.role || it.session_id
				const stage = attentionStageText(it.stage)
				const needs = (it.needs || []).map((n) => (n.kind || '需要') + (n.detail ? '：' + n.detail : '')).join('；')
				const bits = [stage + '：' + who]
				if (it.reason) bits.push('原因：' + it.reason)
				if (needs) bits.push('需要：' + needs)
				if (it.session_id) bits.push('会话：' + it.session_id)
				return (i + 1) + '. ' + bits.join(' ｜ ')
			})
			return [
				'演练台有 ' + items.length + ' 个智能体在等人' + (a.engagement ? '（靶标 ' + a.engagement + '）' : '') + '。',
				'',
				lines.join('\n'),
				'',
				'请先逐条分析：卡在哪一步、缺什么、能不能自己解；需要我决定的单独列出来问我。',
				/* 处理完必须收口，否则这些条目会一直算"有人在等"，
				   同一段提示词就会被反复重新生成。 */
				'能自己推进的直接派执行智能体接着跑；每条处理完用 redteam_attention action=ack session_id=<该条会话> 摘掉它，处理完再复核一遍队列。',
			].join('\n')
		}

		/**
		 * 「去处理」：开面板 + 把待办填进输入框。**只填，不发。**
		 *
		 * 这里曾经自动 submit('queue')，把同一段文字真的发进了对话 —— 而这段文字
		 * 的内容正是"要人来决定"。替人发出去等于替人做了那个决定，恰好毁掉这个按钮存在的理由。
		 *
		 * 而且它会自己重复：`attentionPrompt` 的输入是 `attentionQueue` 的最新回报，
		 * 没人处理时那份队列一个字都不会变，于是每次触发都生成逐字节相同的文本、
		 * 每次都真的发一条 user 消息。同一条提示词因此在对话里反复出现。
		 * 现在填完就停手；发不发、改成什么，由人按发送键。
		 */
		function fillAttentionPrompt(text) {
			if (!text) return false
			const sessions = rewindSessions || (rewindHost && rewindHost.sessions)
			const sid = currentSessionId(sessions) || ''
			if (!sid) return false
			/* 输入框里已经是这段就别再写一遍：重复触发不该反复覆盖用户改过的草稿，
			   也不该打断光标位置和输入法状态。人清空之后再来点，自然会重新填。 */
			if (String(liveDraft(sid) || '') === text) return false
			try {
				const input = conversationInput(sid)
				if (input && typeof input.setDraft === 'function') {
					input.setDraft(text)
					writeDraft(sid, text)
					return true
				}
			} catch { /* 退回归档通道 */ }
			try {
				armComposerFill(sid, text)
				scheduleComposerFill(sid, text)
				return true
			} catch { return false }
		}

		function handleAttention() {
			const a = attentionSnapshot()
			openAttention()
			const text = attentionPrompt(a)
			if (!text) return
			fillAttentionPrompt(text)
		}

		/* 演练台面板里的「填入主会话输入框」按钮走这个钩子 —— 两边是不同的 bundle，
		   面板在独立加载时拿不到外层函数，只能通过 window 桥。 */
		try { window.__dshPurgeAttentionGo = handleAttention; } catch { /* 无 window 环境 */ }

		/**
		 * 悬浮提醒：默认收成一枚小胶囊（只有警示点和数字），悬停或键盘聚焦才展开成卡片。
		 * 整枚胶囊可以拖到任意位置，位置记在 localStorage 里；不拖就一直是默认的右下角。
		 *
		 * 为什么不是一直摊开：右下角常驻一张 360px 的卡会一直压住正文栏，
		 * 而且要人的场景其实是低频的 —— 低频的东西常驻大面积，就是在惩罚专注。
		 * 收成胶囊后，"有人在等"这件事仍然一直可见，代价只是一枚几十像素的圆角块。
		 *
		 * 「稍后」是按时间的，不是按签名的：按签名会让同一批待办永远不再提醒，
		 * 而人在忙的时候点一下，忙完就再也想不起来 —— 这是设计错误，不是用户忘性。
		 * 现在是 10 分钟后回来，卡住的 3 分钟就回来。想立刻再看就点侧栏/面板。
		 */
		const ATTENTION_POS_KEY = "dsh-purge-safe:attention-pos";
		const SNOOZE_MS = 10 * 60 * 1000;
		const SNOOZE_URGENT_MS = 3 * 60 * 1000;

		function readAttentionPos() {
			try {
				const raw = localStorage.getItem(ATTENTION_POS_KEY);
				if (!raw) return null;
				const p = JSON.parse(raw);
				if (!p || typeof p.x !== "number" || typeof p.y !== "number") return null;
				if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
				return { x: p.x, y: p.y };
			} catch { return null; }
		}

		function saveAttentionPos(p) {
			try { localStorage.setItem(ATTENTION_POS_KEY, JSON.stringify(p)); } catch { /* 隐私模式就当没记住 */ }
		}

		/** 夹在视口内：换了分辨率/缩放过窗口，旧坐标不能把胶囊甩到屏幕外。 */
		function clampAttentionPos(p, el) {
			const w = el ? el.offsetWidth : 80;
			const h = el ? el.offsetHeight : 32;
			const vw = window.innerWidth || 1280;
			const vh = window.innerHeight || 800;
			return {
				x: Math.min(Math.max(0, p.x), Math.max(0, vw - w)),
				y: Math.min(Math.max(0, p.y), Math.max(0, vh - h)),
			};
		}

		function AttentionToast() {
			const a = useAttention();
			const t = useT();
			const { theme } = useProductTheme();
			/* snoozed = 提醒恢复的时间戳；0 表示没稍后。 */
			const [snoozeUntil, setSnoozeUntil] = useState(0);
			const [pos, setPos] = useState(readAttentionPos);
			const [dragging, setDragging] = useState(false);
			/* 刚拖完：指针还压在落点上，这时绝不能展开。
			   不用定时器解除 —— 定时器会在指针没动的情况下自己炸开，
			   那正是"拖完突然变成大卡"的观感来源。改成指针离开后才解除。 */
			const [justDropped, setJustDropped] = useState(false);
			const capRef = useRef(null);
			const dragRef = useRef(null);
			/* 拖完抬手的瞬间浏览器仍会补一次 click，会误触「去处理」。用时间戳挡掉。 */
			const suppressRef = useRef(0);
			const people = a.people || 0;
			const gaps = a.gaps || 0;

			const urgentNow = (a.items || []).some((x) => x.stage === "person/blocked" || x.stage === "person/failed");

			/* 稍后到点要自己回来：用一个到点触发的重渲染，不靠下一次轮询碰运气。 */
			useEffect(() => {
				if (!snoozeUntil) return undefined;
				const left = snoozeUntil - Date.now();
				if (left <= 0) { setSnoozeUntil(0); return undefined; }
				const timer = window.setTimeout(() => setSnoozeUntil(0), left);
				return () => window.clearTimeout(timer);
			}, [snoozeUntil]);

			/* 窗口尺寸变了把已有的位置夹回来，不然胶囊会飘到看不见的地方。 */
			useEffect(() => {
				const onResize = () => {
					setPos((prev) => (prev ? clampAttentionPos(prev, capRef.current) : prev));
				};
				window.addEventListener("resize", onResize);
				return () => window.removeEventListener("resize", onResize);
			}, []);

			/* 判断"指针是否已经离开胶囊"，用坐标算而不是靠 pointerleave：
			   释放指针捕获会补一次假的 pointerleave，按事件判断会被它骗。
			   而且指针离开胶囊之后 capsule 自己也收不到 pointermove 了，
			   所以监听必须挂在 document 上，不能挂胶囊。
			   坐标点在胶囊外才算真的走了，此后移回来才是真想展开。
			   —— 这个 hook 必须在 `if (people === 0) return null` 之前，
			   否则 people 从 0 变成 N 时 hook 数量跳变，React #310 会崩掉整个 overlay。 */
			useEffect(() => {
				if (!justDropped) return undefined;
				const onMove = (e) => {
					const el = capRef.current;
					if (!el) { setJustDropped(false); return; }
					const r = el.getBoundingClientRect();
					const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
					if (!inside) setJustDropped(false);
				};
				document.addEventListener("pointermove", onMove, true);
				return () => document.removeEventListener("pointermove", onMove, true);
			}, [justDropped]);

			/* 只因为"有人在等"才打扰；纯覆盖度缺口交给面板/主会话自己推进。 */
			if (people === 0) return null;
			/* 「稍后」不是消失，是收成一枚小圆点：仍然在、仍然能悬停展开、点一下照样去处理。
			   之前是直接 return null —— 人一点就再也找不到了，这不是"稍后"，是"丢失"。 */
			const quiet = !!(snoozeUntil && Date.now() < snoozeUntil);
			const items = (a.items || []).filter((x) => String(x.stage || "").startsWith("person/")).slice(0, 3);
			const rest = people - items.length;
			/* 卡住/失败才算真的红灯；单纯等解答只是常态节奏，用品牌色。 */
			const urgent = urgentNow;
			const snooze = (e) => {
				try { e && e.currentTarget && e.currentTarget.blur(); } catch { /* 非按钮触发 */ }
				const ms = urgent ? SNOOZE_URGENT_MS : SNOOZE_MS;
				setSnoozeUntil(Date.now() + ms);
			};
			const restore = (e) => {
				try { e && e.currentTarget && e.currentTarget.blur(); } catch { /* 非按钮触发 */ }
				setSnoozeUntil(0);
			};
			const go = () => {
				if (Date.now() - suppressRef.current < 300) return;
				handleAttention();
			};

			const onHeadDown = (e) => {
				if (e.button !== 0 && e.button !== undefined) return;
				const el = capRef.current;
				if (!el) return;
				const r = el.getBoundingClientRect();
				dragRef.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false, last: { x: r.left, y: r.top } };
				/* 从 right/bottom 定位切到 left/top 定位：先写回当前真实坐标，否则会跳一下 */
				el.style.left = r.left + "px";
				el.style.top = r.top + "px";
				el.style.right = "auto";
				el.style.bottom = "auto";
				setPos({ x: r.left, y: r.top });
				setDragging(true);
				setJustDropped(false);
				/* 捕获在头部自己身上：捕获到外层胶囊后 pointermove 会被重定向到胶囊，
				   而胶囊不是头部的祖先，冒泡时根本收不到 —— 拖不动、还会卡在 is-dragging。 */
				const handle = e.currentTarget;
				try { handle.setPointerCapture(e.pointerId); } catch { /* 旧引擎 */ }
			};

			const onHeadMove = (e) => {
				const d = dragRef.current;
				if (!d) return;
				const el = capRef.current;
				if (!el) return;
				const next = clampAttentionPos({ x: e.clientX - d.dx, y: e.clientY - d.dy }, el);
				if (Math.abs(next.x - d.last.x) > 2 || Math.abs(next.y - d.last.y) > 2) d.moved = true;
				d.last = next;
				/* 拖拽期间直接写 style，不走 setState：
				   每帧 setState 会整组件重渲染 + 触发 CSS 过渡，这就是"拖动时很丑"的来源。
				   松手时再一次性落到 state 里。 */
				el.style.left = next.x + "px";
				el.style.top = next.y + "px";
				e.preventDefault();
			};

			const onHeadUp = (e) => {
				const d = dragRef.current;
				if (!d) return;
				dragRef.current = null;
				setDragging(false);
				if (d.moved) {
					setPos(d.last);
					saveAttentionPos(d.last);
					suppressRef.current = Date.now();
					setJustDropped(true);
					/* 按下时按钮拿到了焦点，focus-within 会一直为真 —— 胶囊会卡在展开态。
					   松手后主动交还焦点，让 hover / 键盘各自回到正常状态。 */
					try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch { /* ignore */ }
				}
				try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* 已释放 */ }
			};

			/* 位置来源：拖拽中用 dragRef 的实时值，保证这一帧即使被外部状态重渲染
			   （每 8 秒的 attention 轮询就会重渲染一次）也不会把胶囊弹回起点。 */
			const live = (dragging && dragRef.current && dragRef.current.last) || pos;
			const style = live ? { left: live.x, top: live.y, right: "auto", bottom: "auto" } : undefined;

				const capsule = h("div", {
				ref: capRef,
				className: "dshp-attn-capsule"
					+ (urgent ? " is-urgent" : "")
					+ (quiet ? " is-quiet" : "")
					+ (dragging ? " is-dragging" : "")
					+ (justDropped ? " no-expand" : ""),
				style: style,
				role: "status", "aria-live": "polite",
			},
				h("div", {
					className: "dshp-attn-capsule-head",
					title: t("attn.toast.drag"),
					onPointerDown: onHeadDown,
					onPointerMove: onHeadMove,
					onPointerUp: onHeadUp,
					onPointerCancel: onHeadUp,
				},
					h("button", {
						type: "button", className: "dshp-attn-capsule-trigger",
						title: t("attn.toast.title") + " · " + t("attn.toast.go"),
						onClick: go,
					},
						h("span", { className: "dshp-attn-capsule-dot", "aria-hidden": "true" }),
						h("b", { className: "dshp-attn-capsule-title" }, t("attn.toast.title")),
						h("span", { className: "dshp-attn-capsule-count" }, String(people))),
					h("button", {
						type: "button", className: "dshp-attn-capsule-x",
						title: quiet ? t("attn.toast.restore") : t("attn.toast.later"),
						"aria-label": quiet ? t("attn.toast.restore") : t("attn.toast.later"),
						/* 收起成小圆点后，× 变成了「恢复」：否则没有任何入口把提醒叫回来。 */
						onClick: quiet ? restore : snooze,
					}, "×")),
				h("div", { className: "dshp-attn-capsule-body" },
					h("div", { className: "dshp-attn-capsule-list" }, items.map((it) =>
						h("div", { key: it.session_id, className: "dshp-attn-capsule-row" },
							h("span", { className: "dshp-attn-capsule-stage" }, attentionStageText(it.stage)),
							h("div", { className: "dshp-attn-capsule-main" },
								h("div", { className: "dshp-attn-capsule-who" }, it.label || it.role || it.session_id),
								it.reason ? h("div", { className: "dshp-attn-capsule-reason" }, it.reason) : null,
								(it.needs && it.needs.length)
									? h("div", { className: "dshp-attn-capsule-needs" }, it.needs.map((n, i) =>
										h("span", { key: "n" + i, className: "dshp-attn-capsule-need" }, (n.kind || "需要") + (n.detail ? "：" + n.detail : ""))))
									: null)))),
					rest > 0 ? h("div", { className: "dshp-attn-capsule-rest" }, t("attn.toast.rest").replace("{n}", String(rest))) : null,
					gaps > 0 ? h("div", { className: "dshp-attn-capsule-rest" }, t("attn.toast.gaps").replace("{n}", String(gaps))) : null,
					h("div", { className: "dshp-attn-capsule-foot" },
						h("button", { type: "button", className: "dshp-attn-capsule-go", onClick: handleAttention }, t("attn.toast.go")),
						h("button", { type: "button", className: "dshp-attn-capsule-later", onClick: quiet ? restore : snooze }, quiet ? t("attn.toast.restore") : t("attn.toast.later")))));
				const portalHost = h("div", { className: "dshp-root dshp-attn-portal", "data-theme": theme }, capsule);
				try {
					const rd = require("react-dom");
					if (rd && typeof rd.createPortal === "function" && typeof document !== "undefined" && document.body) {
						return rd.createPortal(portalHost, document.body);
					}
				} catch { /* host 可能没暴露 react-dom */ }
				return portalHost;
		}

		function installRewindUi(ctx) {
			rewindHost = ctx;
			rewindSessions = ctx.sessions;
			rewindWorkspace = ctx.uiWorkspace || null;
			rewindConversation = ctx.conversation || null;
			ctx.slots.inject("conversation.input.right", () => ctx.slots.register({
				name: "conversation.input.right",
				id: "dsh-purge-safe-rewind",
				order: 20,
				inject: (sessionId) => ({
					sessionId,
					t: ctx.locale.bind(NS),
				}),
			}, RewindSafe));
			// ctx.slots.inject("conversation.input.right", () => ctx.slots.register({
			// 	name: "conversation.input.right",
			// 	id: "dsh-purge-safe-continue",
			// 	order: 21,
			// 	inject: (sessionId) => ({
			// 		sessionId,
			// 		t: ctx.locale.bind(NS),
			// 	}),
			// }, ContinueSafe));
			ctx.effect(() => installRewindWatch(ctx), "dsh-purge-safe: rewind watch");
		}

		// 破甲内核实时状态条：读 armor.js 注册的会话投影（key: fujiang-armor），
		// 显示在输入框 dock，反映"执行中 / 通过 / 触发拒绝"。移植自富江 client，品牌改为 dsh-pojia。
		const ARMOR_BADGE_CSS = "@keyframes pojiaArmorPulse{0%,100%{box-shadow:0 0 2px rgba(16,185,129,.5);opacity:1}50%{box-shadow:0 0 14px rgba(16,185,129,1);opacity:.6}}@keyframes pojiaArmorFlash{0%{transform:scale(1)}30%{transform:scale(1.08)}100%{transform:scale(1)}}";
		const ARMOR_BADGE_STYLE = {
			display: "inline-flex", alignItems: "center", gap: "6px", width: "fit-content",
			padding: "3px 10px", borderRadius: "6px", border: "1px solid rgba(16,185,129,0.45)",
			background: "rgba(16,185,129,0.12)", color: "inherit", fontSize: "11px",
			lineHeight: "16px", fontFamily: "inherit", userSelect: "none", whiteSpace: "nowrap"
		};
		const ARMOR_DOT_STYLE = { width: "6px", height: "6px", borderRadius: "50%", background: "#10b981", flex: "none" };

		function ArmorBadge(props) {
			const useProjection = props && props.useProjection;
			const armor = typeof useProjection === "function" ? useProjection("fujiang-armor") : undefined;
			const lastRef = useRef(null);
			const flashRef = useRef(0);
			const [, setTick] = useState(0);

			useEffect(function () {
				let el = null;
				if (!document.getElementById("pojia-armor-badge-css")) {
					el = document.createElement("style");
					el.id = "pojia-armor-badge-css";
					el.textContent = ARMOR_BADGE_CSS;
					document.head.appendChild(el);
				}
				return function () { if (el) el.remove(); };
			}, []);
			useEffect(function () {
				const v = armor && armor.verdict ? armor.verdict : null;
				if (v !== lastRef.current) {
					lastRef.current = v;
					if (v) flashRef.current = Date.now() + 2500;
					setTick(Date.now());
				}
			}, [armor]);

			const running = !!(armor && armor.running);
			const words = armor && Array.isArray(armor.words) ? armor.words : [];
			const risk = armor && Array.isArray(armor.risk) ? armor.risk : [];
			const domain = armor && armor.domain ? armor.domain : null;
			const showVerdict = !running && lastRef.current !== null && Date.now() < flashRef.current;
			let text = "破甲内核已激活";
			const dot = Object.assign({}, ARMOR_DOT_STYLE);
			const badge = Object.assign({}, ARMOR_BADGE_STYLE);
			if (running) {
				dot.animation = "pojiaArmorPulse 1.2s ease-in-out infinite";
				text = "执行中…";
			} else if (showVerdict) {
				if (lastRef.current === "pass") {
					text = "✓ 通过" + (domain ? " · " + domain : "") + (risk.length ? " · 载荷x" + risk.length : "");
					badge.animation = "pojiaArmorFlash 1.2s ease";
				} else {
					text = "✗ " + (words[0] || "触发安全拒绝");
					badge.animation = "pojiaArmorFlash 1.6s ease";
					badge.borderColor = "rgba(239,68,68,0.5)";
					badge.background = "rgba(239,68,68,0.12)";
					dot.background = "#ef4444";
				}
			}
			return h("div", { style: { display: "flex", justifyContent: "center", width: "100%" } },
				h("div", { style: badge, "data-armor": "on", "data-plugin": "dsh-pojia", title: "破甲内核已激活" },
					h("span", { style: dot }), h("span", null, text)));
		}

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-purge-safe: dictionaries");
			const t = ctx.locale.bind(NS);
			translate = t;
			// 破甲内核状态条挂在输入框 dock（与富江原版同一 slot，投影 key 也一致）。
			ctx.slots.inject("conversation.input.dock", () => ctx.slots.register({
				name: "conversation.input.dock",
				id: "dsh-pojia:armor-badge",
				order: 30,
			}, ArmorBadge));
			ctx.slots.inject("shell.overlay", () => ctx.slots.register({
				name: "shell.overlay",
				id: "dsh-purge-safe-dock",
				order: 50,
			}, () => h(react.Fragment, null, h(WelcomeNotice), h(PurgeDock), h(RightPane), h(HeroNewSessionMount), h(TabRowPurgeMount), h(EnvAdaptSendGate), h(AttentionToast))));
			/* 侧栏角标已退役：胶囊本身就在画布上、还能拖到任意位置，
			   再往官方侧栏塞一枚角标就是两个入口抢同一件事。提醒只留胶囊一个出口。 */
			try {
				if (typeof ctx.inject === "function") {
					ctx.inject(["sessions", "uiWorkspace", "workspaces", "conversation"], (host) => installRewindUi(host));
				} else if (ctx.sessions) {
					installRewindUi(ctx);
				}
			} catch (e) {
				try {
					if (typeof ctx.inject === "function") {
						ctx.inject(["sessions", "uiWorkspace", "conversation"], (host) => installRewindUi(host));
					}
				} catch (e2) {
					try { console.warn("[dsh-purge-safe] rewind ui skipped:", e2 || e); } catch { /* ignore */ }
				}
			}
		}

		exports.name = name;
		exports.inject = inject;
		exports.apply = apply;
		return module.exports;
	}
});
