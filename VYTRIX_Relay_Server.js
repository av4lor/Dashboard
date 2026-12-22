const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const DASHBOARD_FILE = path.join(__dirname, "VYTRIX_Dashboard.html");
const LOGO_FILE = path.join(__dirname, "VYTRIX_Logo.webp");
const DATA_FILE = process.env.RELAY_DATA_FILE || path.join(__dirname, "relay_data.json");
const lastSyncAt = new Map();
const natroGraphs = new Map(); // key -> { png: Buffer, at: number } (latest Natro StatMonitor report image)
const MAX_GRAPH_BYTES = 4 * 1024 * 1024;

function readRawBody(req, limit) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limit) { tooLarge = true; chunks.length = 0; return; }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(tooLarge ? TOO_LARGE : Buffer.concat(chunks)));
    req.on("error", () => resolve(Buffer.alloc(0)));
  });
}
const report = require("./report");
const REPORT_SECRET = crypto.randomBytes(16);
const reportId = (key) => crypto.createHmac("sha256", REPORT_SECRET).update(key).digest("hex").slice(0, 24);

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
    balloonPollen: 0,
    balloonBlessing: 0,
    ticketCost: 0,
    amulets: [],
    hive: [],
    blender: null,
    guidingStar: [],
    planters: [],
    nectars: {},
    itemsDelta: {},
    inventory: {},
    bondBuffs: { moonAmulet: 0, giftedPuppy: false },
    history: { honeyPerSec: [], backpack: [] },
    theme: { am: "#ffbe46", am2: "#9b5cff", bg0: "#0b0912", pn: "#151024", tx: "#f4f1ff" },
    logs: [],
  };
}

let userStates = {};
try {
  if (fs.existsSync(DATA_FILE)) {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    if (raw && typeof raw === "object") userStates = raw;
  }
} catch {
  userStates = {};
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = DATA_FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(userStates));
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) { console.log("save failed: " + e.message); }
  }, 1500);
}

const thumbCache = new Map();
const streams = new Map();
const STATIC_LOGOS = new Set(["VYTRIX_Logo.png", "VYTRIX_Logo.webp", "mist-v4_Logo.png"]);
const ASSET_DIR = path.join(__dirname, "assets");
let natroIndex = null;

function normName(value) {
  return String(value).toLowerCase().replace(/\.(png|webp|jpg)$/, "").replace(/[^a-z0-9]/g, "");
}

function buildNatroIndex() {
  const index = new Map();
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(png|webp)$/i.test(entry.name)) index.set(normName(entry.name), full);
    }
  };
  walk(ASSET_DIR);
  return index;
}

function natroFile(name) {
  if (!natroIndex) natroIndex = buildNatroIndex();
  let key = normName(name);
  for (const suffix of ["nectar", "field", "patch", "forest"]) {
    if (!natroIndex.has(key) && key.endsWith(suffix)) key = key.slice(0, -suffix.length);
  }
  return natroIndex.get(key) || null;
}

function notifyStreams(key) {
  const set = streams.get(key);
  if (!set) return;
  for (const res of set) {
    try { res.write("event: update\ndata: {}\n\n"); } catch {}
  }
}

function sendJson(res, code, data) {
  res.writeHead(code, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, x-api-key",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(JSON.stringify(data));
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TOO_LARGE = Symbol("too-large");
function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { tooLarge = true; chunks.length = 0; return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) return resolve(TOO_LARGE);
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch { resolve({}); }
    });
    req.on("error", () => resolve({}));
  });
}

function newKey() {
  return "vytx_" + crypto.randomBytes(3).toString("hex");
}

function isValidKeyFormat(k) {
  return typeof k === "string" && /^vytx_[a-f0-9]{6}$/.test(k.trim());
}

function getKeyFromReq(req, fullUrl, body) {
  return (
    req.headers["x-api-key"] ||
    (fullUrl && fullUrl.searchParams.get("key")) ||
    (body && body.key) ||
    ""
  ).trim();
}

function fetchJson(targetUrl) {
  return new Promise((resolve, reject) => {
    const req = https.get(targetUrl, { headers: { "User-Agent": "mist-v4-Dashboard/1.0" } }, (resp) => {
      let data = "";
      resp.on("data", (c) => { data += c; });
      resp.on("end", () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.setTimeout(7000, () => req.destroy(new Error("timeout")));
  });
}

async function resolveRobloxThumb(assetId, type = "asset") {
  const cacheKey = `${type}:${assetId}`;
  if (thumbCache.has(cacheKey)) return thumbCache.get(cacheKey);
  const apiUrl = type === "avatar"
    ? `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(assetId)}&size=150x150&format=Png&isCircular=true`
    : `https://thumbnails.roblox.com/v1/assets?assetIds=${encodeURIComponent(assetId)}&returnPolicy=PlaceHolder&size=150x150&format=Png&isCircular=false`;
  const payload = await fetchJson(apiUrl);
  const entry = payload && payload.data && payload.data[0];
  const imgUrl = entry && entry.imageUrl ? entry.imageUrl : null;
  if (imgUrl) thumbCache.set(cacheKey, imgUrl);
  return imgUrl;
}

function STATIC_LOGOS_ROUTE(pathname) {
  const m = pathname.match(/^\/([A-Za-z0-9_-]+\.(png|webp))$/);
  return !!m && STATIC_LOGOS.has(pathname.slice(1));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return sendJson(res, 200, { ok: true });

  const fullUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = fullUrl.pathname;

  if (pathname === "/" || pathname === "/index.html") {
    if (fs.existsSync(DASHBOARD_FILE)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return fs.createReadStream(DASHBOARD_FILE).pipe(res);
    }
    return sendJson(res, 404, { error: "Dashboard HTML not found" });
  }

  if (STATIC_LOGOS_ROUTE(pathname) && req.method === "GET") {
    const file = path.join(__dirname, pathname.slice(1));
    if (!fs.existsSync(file)) return sendJson(res, 404, { error: "Logo not found" });
    res.writeHead(200, { "Content-Type": file.endsWith(".webp") ? "image/webp" : "image/png", "Cache-Control": "public, max-age=86400" });
    return fs.createReadStream(file).pipe(res);
  }

  if (pathname.startsWith("/assets/natro/") && req.method === "GET") {
    let requested = "";
    try { requested = decodeURIComponent(pathname.slice("/assets/natro/".length)); } catch { requested = ""; }
    const file = natroFile(requested);
    if (!file) return sendJson(res, 404, { error: "Asset not found" });
    res.writeHead(200, { "Content-Type": file.endsWith(".webp") ? "image/webp" : "image/png", "Cache-Control": "public, max-age=86400" });
    return fs.createReadStream(file).pipe(res);
  }

  if (pathname === "/api/stream" && req.method === "GET") {
    const key = getKeyFromReq(req, fullUrl);
    if (!isValidKeyFormat(key)) return sendJson(res, 401, { error: "Invalid dashboard key" });
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    res.write("retry: 3000\n\n");
    if (!streams.has(key)) streams.set(key, new Set());
    streams.get(key).add(res);
    const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch {} }, 25000);
    req.on("close", () => {
      clearInterval(ping);
      const set = streams.get(key);
      if (set) { set.delete(res); if (!set.size) streams.delete(key); }
    });
    return;
  }

  if (pathname === "/api/rblx-thumb" && req.method === "GET") {
    const id = (fullUrl.searchParams.get("id") || "").replace(/[^0-9]/g, "");
    const type = fullUrl.searchParams.get("type") === "avatar" ? "avatar" : "asset";
    if (!id) return sendJson(res, 400, { error: "Missing numeric id" });
    try {
      const imgUrl = await resolveRobloxThumb(id, type);
      if (!imgUrl) return sendJson(res, 404, { error: "Thumbnail not found" });
      res.writeHead(302, {
        Location: imgUrl,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=86400",
      });
      return res.end();
    } catch {
      return sendJson(res, 502, { error: "Failed to fetch Roblox thumbnail" });
    }
  }

  if ((pathname === "/api/key/generate" || pathname === "/api/key") && req.method === "POST") {
    const key = newKey();
    userStates[key] = blankState();
    scheduleSave();
    return sendJson(res, 200, { apiKey: key });
  }

  
  if (pathname === "/api/auth/bind" && req.method === "POST") {
    const bindSecret = process.env.BIND_SECRET || "";
    if (bindSecret && req.headers["x-bind-secret"] !== bindSecret) {
      return sendJson(res, 403, { error: "Bind secret required" });
    }
    const payload = await readBody(req);
    if (payload === TOO_LARGE) return sendJson(res, 413, { error: "Payload too large" });
    const discordId = String(payload.discordId || "").trim();
    if (!discordId) return sendJson(res, 400, { error: "Missing discordId" });
    userStates.__authBindings = userStates.__authBindings || {};
    let key = userStates.__authBindings[discordId] || (isValidKeyFormat(payload.key) ? payload.key.trim() : newKey());
    if (!userStates[key]) userStates[key] = blankState();
    userStates[key].discordId = discordId;
    if (payload.username) userStates[key].discordUsername = String(payload.username).trim();
    userStates.__authBindings[discordId] = key;
    scheduleSave();
    return sendJson(res, 200, { ok: true, apiKey: key, discordId });
  }

  const reportMatch = pathname.match(/^\/report\/([a-f0-9]{24})\/(card|graphs)\.png$/);
  if (req.method === "GET" && (reportMatch || pathname === "/api/report.png")) {
    let key = getKeyFromReq(req, fullUrl);
    let kind = fullUrl.searchParams.get("type") === "card" ? "card" : "graphs";
    if (reportMatch) {
      key = Object.keys(userStates).find((k) => isValidKeyFormat(k) && reportId(k) === reportMatch[1]);
      kind = reportMatch[2];
    }
    if (!key || !isValidKeyFormat(key) || !userStates[key]) return sendJson(res, 404, { error: "No report" });
    try {
      const png = await report[kind](userStates[key]);
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
      return res.end(png);
    } catch (err) {
      console.error(err);
      return sendJson(res, 500, { error: "Report failed" });
    }
  }

  if (pathname === "/api/natro-graph" && req.method === "POST") {
    const key = (fullUrl.searchParams.get("key") || "").trim();
    if (!isValidKeyFormat(key) || !userStates[key]) {
      await readRawBody(req, 0);
      return sendJson(res, 401, { error: "Invalid dashboard key" });
    }
    const png = await readRawBody(req, MAX_GRAPH_BYTES);
    if (png === TOO_LARGE) return sendJson(res, 413, { error: "Graph image too large" });
    if (png.length < 8 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
      return sendJson(res, 400, { error: "Body must be a PNG image" });
    }
    natroGraphs.set(key, { png, at: Date.now() });
    return sendJson(res, 200, { ok: true, bytes: png.length });
  }

  if (pathname === "/api/natro-graph" && req.method === "GET") {
    const key = (fullUrl.searchParams.get("key") || "").trim();
    if (!isValidKeyFormat(key) || !userStates[key]) return sendJson(res, 401, { error: "Invalid dashboard key" });
    const entry = natroGraphs.get(key);
    if (!entry) return sendJson(res, 404, { error: "No Natro graph yet" });
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
    return res.end(entry.png);
  }

  if (pathname === "/api/state" && req.method === "GET") {
    const key = getKeyFromReq(req, fullUrl);
    if (!key || !userStates[key]) {
      return sendJson(res, 200, { ...blankState(), online: false, keyBound: false });
    }
    const st = userStates[key];
    const stale = !st.updatedAt || (Date.now() - st.updatedAt > 90000);
    const { samples, longSamples, ...pub } = st;
    return sendJson(res, 200, { ...pub, online: !stale, keyBound: true });
  }

  if (pathname === "/api/sync" && req.method === "POST") {
    const data = await readBody(req);
    if (data === TOO_LARGE) return sendJson(res, 413, { error: "Payload too large" });
    const key = getKeyFromReq(req, fullUrl, data);
    if (!key || !isValidKeyFormat(key) || !userStates[key]) {
      return sendJson(res, 401, { error: "Invalid dashboard key" });
    }
    const nowMs = Date.now();
    if (lastSyncAt.get(key) && nowMs - lastSyncAt.get(key) < 1000) {
      return sendJson(res, 429, { error: "Too many syncs" });
    }
    lastSyncAt.set(key, nowMs);
    const prev = userStates[key];
    const mergedHistory = {
      honeyPerSec: Array.isArray(data.history?.honeyPerSec)
        ? data.history.honeyPerSec.slice(-120)
        : prev.history.honeyPerSec,
      backpack: Array.isArray(data.history?.backpack)
        ? data.history.backpack.slice(-120)
        : prev.history.backpack,
    };
    if (typeof data.honeyPerSec === "number" && !Array.isArray(data.history?.honeyPerSec)) {
      mergedHistory.honeyPerSec = [...mergedHistory.honeyPerSec, data.honeyPerSec].slice(-120);
    }
    if (typeof data.pollen === "number" && typeof data.capacity === "number" && data.capacity > 0 && !Array.isArray(data.history?.backpack)) {
      const pct = Math.min(100, Math.round((data.pollen / data.capacity) * 100));
      mergedHistory.backpack = [...mergedHistory.backpack, pct].slice(-120);
    }
    const cleanData = { ...data };
    delete cleanData.key;
    if (Array.isArray(cleanData.hive)) {
      const seenHiveSlots = new Set();
      cleanData.hive = cleanData.hive.filter((bee, index) => {
        if (!bee || typeof bee !== "object") return false;
        const name = String(bee.bee || bee.name || bee.beeType || "").trim();
        if (!name || name.toLowerCase() === "empty") return false;
        const hasCoords = Number.isFinite(Number(bee.x)) && Number.isFinite(Number(bee.y));
        const slotKey = hasCoords ? `${Number(bee.x)}:${Number(bee.y)}` : `entry:${index}`;
        if (seenHiveSlots.has(slotKey)) return false;
        seenHiveSlots.add(slotKey);
        bee.level = Math.max(1, Math.min(24, Math.floor(Number(bee.level) || 1)));
        bee.gifted = bee.gifted === true || String(bee.gifted).toLowerCase() === "true";
        return true;
      });
    }
    delete cleanData.samples;
    delete cleanData.longSamples;
    const now = Date.now();
    const sample = {
      t: now,
      honey: Number(data.currentHoney) || 0,
      bp: data.capacity > 0 ? Math.min(100, (Number(data.pollen) / data.capacity) * 100) || 0 : 0,
      s: ["gathering", "converting"].includes(data.gatherState) ? data.gatherState : "other",
    };
    const samples = [...(prev.samples || []), sample].filter((p) => now - p.t <= 3600000).slice(-720);
    let longSamples = prev.longSamples || [];
    if (!longSamples.length || now - longSamples[longSamples.length - 1].t >= 4 * 60000) {
      longSamples = [...longSamples, sample].filter((p) => now - p.t <= 12 * 3600000);
    }
    userStates[key] = {
      ...prev,
      ...cleanData,
      samples,
      longSamples,
      history: mergedHistory,
      bondBuffs: data.bondBuffs ? { ...prev.bondBuffs, ...data.bondBuffs } : prev.bondBuffs,
      inventory: data.inventory ? { ...prev.inventory, ...data.inventory } : prev.inventory,
      online: true,
      updatedAt: Date.now(),
    };
    scheduleSave();
    notifyStreams(key);
    return sendJson(res, 200, { ok: true, updatedAt: userStates[key].updatedAt, reportId: reportId(key) });
  }

  return sendJson(res, 404, { error: "Not found" });
});

server.listen(PORT, () => {
  console.log(`mist-v4 Dashboard running on http://localhost:${PORT}`);
});