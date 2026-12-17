function presetLabel(value) {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object") return "";
  for (const key of ["id", "presetId", "agentPreset", "name", "displayName", "label", "title"]) {
    if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
  }
  return "";
}

export function isRedteamPresetId(value) {
  const text = presetLabel(value);
  if (!text) return false;
  if (text.toLowerCase() === "redteam") return true;
  if (/^red[\s_-]*team$/i.test(text)) return true;
  const label = text.replace(/不是红队/g, "").replace(/非红队/g, "");
  return /红队/.test(label);
}

function eventList(session) {
  if (!session) return [];
  if (typeof session.snapshotEvents === "function") {
    try { const events = session.snapshotEvents(); if (Array.isArray(events)) return events; } catch {}
  }
  return Array.isArray(session.events) ? session.events : [];
}

export function isRedteamSession(context) {
  const session = context?.agent?.session || context?.session || null;
  const header = session?.header || {};
  if (isRedteamPresetId(header.agentPreset) || isRedteamPresetId(header.preset)) return true;
  return eventList(session).some((event) => [event?.data?.agentPreset, event?.data?.preset, event?.data?.presetId, event?.data?.mode, event?.data?.modeId, event?.data?.label].some((v) => isRedteamPresetId(v)));
}

export function isChildAgentContext(context) {
  const header = (context?.agent?.session || context?.session)?.header;
  if (!header) return false;
  const origin = String(header?.origin || "").toLowerCase();
  return origin === "subagent" || origin === "teammate" || origin === "delegate" || (header.delegationDepth ?? 0) > 0;
}
