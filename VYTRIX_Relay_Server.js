const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const DASHBOARD_FILE = fs.existsSync(path.join(ROOT, "VYTRIX_Dashboard_Repaired.html"))
  ? path.join(ROOT, "VYTRIX_Dashboard_Repaired.html")
  : path.join(ROOT, "VYTRIX_Dashboard.html");
const DATA_FILE = path.join(ROOT, "relay_data.json");
const MAX_BODY_BYTES = 1_000_000;
const KEY_PATTERN = /^vytx_[a-f0-9]{32}$/i;
const ALLOWED_ORIGIN = String(process.env.ALLOWED_ORIGIN || "").trim();

function blankState() {
  return {
    online: false,
    updatedAt: null,
    username: "",
    userId: null,
    avatarUrl: "",
    currentHoney: 0,
    sessionHoney: 0,
    honeyPerHour: 0,
    honeyPerSec: 0,
    pollen: 0,
    capacity: 0,
    uptime: 0,
    field: "",
    task: "",
    fps: 0,
    fpsAvg: 0,
    fpsMin: 0,
    fpsMax: 0,
    fpsHistory: [],
    ping: 0,
    pingAvg: 0,
    balloonPollen: 0,
    balloonBlessing: 0,
    ticketCost: 0,
    amulets: [],
    hive: [],
    hiveAvailable: false,
    blender: null,
    guidingStar: [],
    planters: [],
    plantersAvailable: false,
    nectars: {},
    nectarsAvailable: false,
    itemsDelta: {},
    inventory: {},
    bondBuffs: { moonAmulet: 0, giftedPuppy: false },
    history: { honeyPerSec: [], backpack: [] },
    theme: { am: "#ffbe46", am2: "#9b5cff", bg0: "#0b0912", pn: "#151024", tx: "#f4f1ff" },
    logs: [],
    tokens: 0,
    plantersHarvested: 0,
    sproutsDone: 0,
    running: false,
  };
}

const userStates = Object.create(null);
try {
  if (fs.existsSync(DATA_FILE)) {
    const stored = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      for (const [key, state] of Object.entries(stored)) {
        if (KEY_PATTERN.test(key) && state && typeof state === "object" && !Array.isArray(state)) {
          userStates[key] = { ...blankState(), ...state };
        }
      }
    }
  }
} catch (error) {
  console.error("Could not load relay state:", error.message);
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const temp = DATA_FILE + ".tmp";
    try {
      fs.writeFileSync(temp, JSON.stringify(userStates), { mode: 0o600 });
      fs.renameSync(temp, DATA_FILE);
    } catch (error) {
      try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch {}
      console.error("Could not save relay state:", error.message);
    }
  }, 1000);
  saveTimer.unref?.();
}

const rateBuckets = new Map();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start >= windowMs) bucket = { start: now, count: 0 };
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (now - v.start > windowMs * 2) rateBuckets.delete(k);
  }
  return bucket.count <= limit;
}

const thumbCache = new Map();
function sendJson(res, code, data, extraHeaders = {}) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  };
  if (ALLOWED_ORIGIN) {
    headers["Access-Control-Allow-Origin"] = ALLOWED_ORIGIN;
    headers["Vary"] = "Origin";
    headers["Access-Control-Allow-Headers"] = "Content-Type, x-api-key";
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
  }
  res.writeHead(code, headers);
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        const error = new Error("Request body too large");
        error.statusCode = 413;
        reject(error);
        req.destroy();
        return;
      }
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        const parsed = JSON.parse(body);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          const error = new Error("JSON object required");
          error.statusCode = 400;
          return reject(error);
        }
        resolve(parsed);
      } catch {
        const error = new Error("Invalid JSON body");
        error.statusCode = 400;
        reject(error);
      }
    });
    req.on("aborted", () => {
      const error = new Error("Request aborted");
      error.statusCode = 400;
      reject(error);
    });
    req.on("error", reject);
  });
}

function newKey() {
  return "vytx_" + crypto.randomBytes(16).toString("hex");
}
function isValidKey(key) {
  return typeof key === "string" && KEY_PATTERN.test(key.trim());
}
function getKeyFromReq(req) {
  const value = req.headers["x-api-key"];
  return typeof value === "string" ? value.trim() : "";
}
function clientIp(req) {
  return String(req.socket?.remoteAddress || "unknown").slice(0, 80);
}
function safeString(value, max = 160) {
  return typeof value === "string" ? value.slice(0, max) : "";
}
function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(1e30, n)) : fallback;
}
function safeValue(value, depth = 0) {
  if (depth > 5) return null;
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return value.slice(0, 2000);
  if (typeof value === "number") return Number.isFinite(value) ? Math.max(-1e30, Math.min(1e30, value)) : null;
  if (Array.isArray(value)) return value.slice(0, 250).map(v => safeValue(v, depth + 1));
  if (typeof value === "object") {
    const out = Object.create(null);
    for (const [key, child] of Object.entries(value).slice(0, 250)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) continue;
      out[safeString(key, 64)] = safeValue(child, depth + 1);
    }
    return out;
  }
  return null;
}
function sanitizeSync(data, previous) {
  const clean = { ...previous };
  const stringFields = ["username", "field", "task", "avatarUrl"];
  for (const key of stringFields) if (typeof data[key] === "string") clean[key] = safeString(data[key], key === "avatarUrl" ? 500 : 120);
  const numberFields = ["userId", "currentHoney", "sessionHoney", "honeyPerHour", "honeyPerSec", "pollen", "capacity", "uptime", "fps", "fpsAvg", "fpsMin", "fpsMax", "ping", "pingAvg", "balloonPollen", "balloonBlessing", "ticketCost", "tokens", "plantersHarvested", "sproutsDone"];
  for (const key of numberFields) if (data[key] !== undefined) clean[key] = safeNumber(data[key], clean[key] || 0);
  for (const key of ["running", "hiveAvailable", "plantersAvailable", "nectarsAvailable"]) {
    if (typeof data[key] === "boolean") clean[key] = data[key];
  }
  for (const key of ["amulets", "hive", "guidingStar", "planters", "nectars", "itemsDelta", "inventory", "blender", "bondBuffs", "theme", "logs"]) {
    if (data[key] !== undefined) clean[key] = safeValue(data[key]);
  }
  if (Array.isArray(data.fpsHistory)) clean.fpsHistory = data.fpsHistory.slice(-120).map(v => safeNumber(v));
  const history = data.history && typeof data.history === "object" ? data.history : {};
  clean.history = {
    honeyPerSec: Array.isArray(history.honeyPerSec) ? history.honeyPerSec.slice(-120).map(v => safeNumber(v)) : previous.history?.honeyPerSec || [],
    backpack: Array.isArray(history.backpack) ? history.backpack.slice(-120).map(v => safeNumber(v)) : previous.history?.backpack || [],
  };
  if (data.bondBuffs && typeof data.bondBuffs === "object") {
    clean.bondBuffs = { ...(previous.bondBuffs || {}), ...safeValue(data.bondBuffs) };
  }
  clean.online = true;
  clean.updatedAt = Date.now();
  return clean;
}

function fetchJson(targetUrl) {
  return new Promise((resolve, reject) => {
    const request = https.get(targetUrl, { headers: { "User-Agent": "VYTRIX-Dashboard/2.0" } }, response => {
      let data = "";
      response.on("data", chunk => { data += chunk; });
      response.on("end", () => {
        if (response.statusCode < 200 || response.statusCode >= 300) return reject(new Error("Roblox thumbnail API returned " + response.statusCode));
        try { resolve(JSON.parse(data)); } catch (error) { reject(error); }
      });
    });
    request.on("error", reject);
    request.setTimeout(7000, () => request.destroy(new Error("timeout")));
  });
}
async function resolveRobloxThumb(assetId, type = "asset") {
  const cacheKey = `${type}:${assetId}`;
  if (thumbCache.has(cacheKey)) return thumbCache.get(cacheKey);
  const apiUrl = type === "avatar"
    ? `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(assetId)}&size=150x150&format=Png&isCircular=true`
    : `https://thumbnails.roblox.com/v1/assets?assetIds=${encodeURIComponent(assetId)}&returnPolicy=PlaceHolder&size=150x150&format=Png&isCircular=false`;
  const payload = await fetchJson(apiUrl);
  const imageUrl = payload?.data?.[0]?.imageUrl || null;
  if (imageUrl) {
    thumbCache.set(cacheKey, imageUrl);
    if (thumbCache.size > 2000) thumbCache.delete(thumbCache.keys().next().value);
  }
  return imageUrl;
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") {
      if (ALLOWED_ORIGIN && req.headers.origin !== ALLOWED_ORIGIN) return sendJson(res, 403, { error: "Origin not allowed" });
      return sendJson(res, 200, { ok: true });
    }
    if (ALLOWED_ORIGIN && req.headers.origin && req.headers.origin !== ALLOWED_ORIGIN) return sendJson(res, 403, { error: "Origin not allowed" });
    const fullUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = fullUrl.pathname;

    if ((pathname === "/" || pathname === "/index.html") && req.method === "GET") {
      if (!fs.existsSync(DASHBOARD_FILE)) return sendJson(res, 404, { error: "Dashboard HTML not found" });
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" });
      return fs.createReadStream(DASHBOARD_FILE).pipe(res);
    }

    if (pathname === "/api/health" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, service: "VYTRIX relay", dashboardFound: fs.existsSync(DASHBOARD_FILE) });
    }

    if (pathname === "/api/rblx-thumb" && req.method === "GET") {
      if (!rateLimit(`thumb:${clientIp(req)}`, 120, 60_000)) return sendJson(res, 429, { error: "Rate limit exceeded" });
      const id = (fullUrl.searchParams.get("id") || "").replace(/[^0-9]/g, "").slice(0, 20);
      const type = fullUrl.searchParams.get("type") === "avatar" ? "avatar" : "asset";
      if (!id) return sendJson(res, 400, { error: "Missing numeric id" });
      try {
        const imageUrl = await resolveRobloxThumb(id, type);
        if (!imageUrl) return sendJson(res, 404, { error: "Thumbnail not found" });
        res.writeHead(302, { Location: imageUrl, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" });
        return res.end();
      } catch {
        return sendJson(res, 502, { error: "Failed to fetch Roblox thumbnail" });
      }
    }

    if ((pathname === "/api/key/generate" || pathname === "/api/key") && req.method === "POST") {
      if (!rateLimit(`keygen:${clientIp(req)}`, 8, 10 * 60_000)) return sendJson(res, 429, { error: "Too many key requests. Try again later." });
      const key = newKey();
      userStates[key] = blankState();
      scheduleSave();
      return sendJson(res, 201, { apiKey: key });
    }

    if (pathname === "/api/auth/bind") {
      return sendJson(res, 410, { error: "Discord binding is disabled until a verified OAuth flow is configured." });
    }

    if (pathname === "/api/state" && req.method === "GET") {
      const key = getKeyFromReq(req);
      if (!isValidKey(key) || !userStates[key]) return sendJson(res, 401, { error: "Invalid dashboard key" });
      if (!rateLimit(`state:${key}`, 90, 60_000)) return sendJson(res, 429, { error: "State request rate limit exceeded" });
      const state = userStates[key];
      const stale = !state.updatedAt || Date.now() - state.updatedAt > 90_000;
      return sendJson(res, 200, { ...state, online: !stale, keyBound: true });
    }

    if (pathname === "/api/sync" && req.method === "POST") {
      const key = getKeyFromReq(req);
      if (!isValidKey(key) || !userStates[key]) return sendJson(res, 401, { error: "Invalid dashboard key" });
      if (!rateLimit(`sync:${key}`, 45, 60_000)) return sendJson(res, 429, { error: "Sync rate limit exceeded" });
      const data = await readBody(req);
      if (data.key && data.key !== key) return sendJson(res, 401, { error: "Key mismatch" });
      userStates[key] = sanitizeSync(data, userStates[key]);
      scheduleSave();
      return sendJson(res, 200, { ok: true, updatedAt: userStates[key].updatedAt });
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    const code = Number(error.statusCode) || 500;
    if (!res.headersSent) return sendJson(res, code, { error: code === 500 ? "Internal server error" : error.message });
    res.destroy();
  }
});

server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;
server.listen(PORT, () => {
  console.log(`VYTRIX relay listening on port ${PORT}`);
});
