"use strict";
/*
 * VYTRIX session graph card.
 * Layout and colours are modelled on Natro Macro's StatMonitor
 * (https://github.com/NatroTeam/NatroMacro, GPL-3.0, see assets/NATRO_LICENSE.md).
 * Every value, graph point and buff timeline is drawn from the live VYTRIX
 * telemetry posted to /api/sync. Nothing here is generated or simulated:
 * when a series has no samples the panel shows an explicit "no data" state.
 */
const path = require("path");
const fs = require("fs");

let createCanvas, loadImage, GlobalFonts;
try {
  ({ createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas"));
} catch (e) {
  createCanvas = null;
}

const ASSETS = path.join(__dirname, "assets");
const NATRO_DIR = path.join(ASSETS, "natro");
const FONT_DIR = path.join(ASSETS, "fonts");

let boldFont = "sans-serif";
let regFont = "sans-serif";
let condFont = "sans-serif";
function registerFont(file, family) {
  const full = path.join(FONT_DIR, file);
  if (!fs.existsSync(full)) return false;
  try {
    GlobalFonts.registerFromPath(full, family);
    return true;
  } catch {
    return false;
  }
}
if (createCanvas) {
  if (registerFont("DejaVuSans-Bold.ttf", "VytrixBold")) boldFont = "VytrixBold";
  if (registerFont("DejaVuSans.ttf", "VytrixReg")) regFont = "VytrixReg";
  if (registerFont("DejaVuSansCondensed-Bold.ttf", "VytrixCond")) condFont = "VytrixCond";
}

// ---------- formatting ----------
function fmtShort(n) {
  n = Number(n) || 0;
  const units = ["", "K", "M", "B", "T", "Qa", "Qi"];
  let i = 0;
  let v = Math.abs(n);
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  const s = i ? v.toFixed(v >= 100 ? 1 : 2).replace(/\.0+$/, "") : String(Math.round(v));
  return (n < 0 ? "-" : "") + s + units[i];
}
function fmtInt(n) { return Math.round(Number(n) || 0).toLocaleString("en-US"); }
function fmtClock(sec) {
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  return [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), sec % 60]
    .map((v) => String(v).padStart(2, "0")).join(":");
}
function fmtDur(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}
function fmtTime(t) {
  const d = new Date(t);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

// ---------- asset lookup ----------
let iconIndex = null;
let iconIndexAt = 0;
function refreshIconIndex(force) {
  const now = Date.now();
  if (!force && iconIndex && now - iconIndexAt < 30000) return iconIndex;
  const map = new Map();
  try {
    for (const f of fs.readdirSync(NATRO_DIR)) {
      if (!f.toLowerCase().endsWith(".png")) continue;
      const base = f.slice(0, -4);
      const low = base.toLowerCase();
      if (!map.has(low)) map.set(low, base);
      if (low.startsWith("pbm") && !map.has(low.slice(3))) map.set(low.slice(3), base);
    }
  } catch {}
  iconIndex = map;
  iconIndexAt = now;
  return map;
}
function findNatro(keys) {
  const idx = refreshIconIndex(false);
  for (const k of keys) {
    if (!k) continue;
    const low = String(k).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!low) continue;
    const hit = idx.get(low) || idx.get("pbm" + low);
    if (hit) return path.join(NATRO_DIR, hit + ".png");
  }
  return null;
}
const imgCache = new Map();
async function loadCached(file) {
  if (!file) return null;
  if (imgCache.has(file)) return imgCache.get(file);
  let img = null;
  try { img = await loadImage(file); } catch { img = null; }
  imgCache.set(file, img);
  return img;
}
const FIELD_SLUG = (name) => String(name || "").replace(/ (Field|Patch|Forest)$/i, "").toLowerCase().replace(/[^a-z]/g, "");
async function fieldIcon(field) {
  const slug = FIELD_SLUG(field);
  const local = findNatro([`field_${slug}`, `pbm${slug}`]);
  return local ? await loadCached(local) : null;
}
async function planterIcon(name) {
  const key = String(name || "").replace(/[^a-z0-9]/gi, "");
  return await loadCached(findNatro([`pbm${key}planter`, `${key}planter`, `pbm${key}`]));
}
async function nectarIcon(name) {
  const key = String(name || "").replace(/[^a-z0-9]/gi, "");
  return await loadCached(findNatro([`pbm${key}`, `${key}vial`]));
}
const BUFF_KEYS = {
  "baby love": "babylove", babylove: "babylove", "bear morph": "bear", bear: "bear",
  boost: "boost", "red boost": "boost", "blue boost": "boost", "white boost": "boost",
  haste: "haste", "red haste": "haste", "blue haste": "haste", focus: "focus", inspire: "inspire",
  "bomb combo": "bombcombo", bombcombo: "bombcombo", "balloon aura": "balloonaura", balloonaura: "balloonaura",
  melody: "melody", popstar: "popstar", "pop star": "popstar", guiding: "guiding", "guiding star": "guiding",
  blessing: "blessing", clock: "clock", bloat: "bloat", mondo: "mondo", "tide blessing": "tideblessing",
  tideblessing: "tideblessing", "reindeer fetch": "reindeerfetch", reindeerfetch: "reindeerfetch",
  jbshare: "jbshare", "jb share": "jbshare", "honey mark": "honeymark", honeymark: "honeymark",
  "pollen mark": "pollenmark", pollenmark: "pollenmark", "festive mark": "festivemark", festivemark: "festivemark",
  precision: "precision", "target practice": "precision",
};
function buffKey(name) {
  const low = String(name || "").toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
  return BUFF_KEYS[low] || low.replace(/\s+/g, "");
}
async function buffIcon(name) {
  const k = buffKey(name);
  return await loadCached(findNatro([`pbm${k}`, `pbm${k.replace(/\s+/g, "")}`]));
}

// ---------- drawing primitives ----------
const C = {
  bg: "#121212", panel: "#201e20", panelEdge: "#282628", stat: "#2c2a2c", statEdge: "#353335",
  graphBg: "rgba(20,20,20,0.5)", grid: "rgba(192,192,240,0.22)", gridStrong: "rgba(192,192,240,0.36)",
  text: "#ffffff", sub: "#cfcfcf", dim: "#949ba4", gold: "#ffbe46", green: "#a6ff7c",
  amber: "#feca40", grey: "#859aad", blue: "#56a4e4", red: "#ff5d6c",
};
const STATE_COLORS = { gathering: C.green, converting: C.amber, other: C.grey };
const STATE_LABELS = { gathering: "Gather", converting: "Convert", other: "Other" };

function box(g, x, y, w, h, r, fill, stroke, lw) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw || 2; g.stroke(); }
}
function text(g, t, x, y, size, color, align, weight) {
  g.font = `${weight === "reg" ? "400" : "700"} ${size}px ${weight === "reg" ? regFont : boldFont}`;
  g.fillStyle = color || C.text;
  g.textAlign = align || "left";
  g.textBaseline = "middle";
  g.fillText(String(t), x, y);
}
function fitText(g, t, maxW, size, weight) {
  g.font = `${weight === "reg" ? "400" : "700"} ${size}px ${weight === "reg" ? regFont : boldFont}`;
  let s = String(t);
  if (g.measureText(s).width <= maxW) return s;
  while (s.length > 1 && g.measureText(s + "…").width > maxW) s = s.slice(0, -1);
  return s + "…";
}
function panel(g, x, y, w, h, title, stat) {
  box(g, x, y, w, h, 14, stat ? C.stat : C.panel, stat ? C.statEdge : C.panelEdge, 2);
  if (title) text(g, title, x + w / 2, y + 28, 19, C.text, "center");
}
function drawIcon(g, img, x, y, size) {
  if (!img) {
    box(g, x, y, size, size, 6, "rgba(255,255,255,0.06)", "rgba(255,255,255,0.12)", 1);
    return;
  }
  try { g.drawImage(img, x, y, size, size); } catch {}
}

// ---------- telemetry normalisation ----------
function sampleInterval(samples) {
  if (samples.length < 2) return 5;
  const diffs = [];
  for (let i = 1; i < samples.length; i++) {
    const d = (samples[i].t - samples[i - 1].t) / 1000;
    if (d > 0 && d < 600) diffs.push(d);
  }
  if (!diffs.length) return 5;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}
function buildSeries(st) {
  const now = Date.now();
  const out = {
    now, windowMs: 3600e3, honeyRates: [], backpack: [], states: [], buffTimeline: [], buffSource: "none",
    samples: [], hasSamples: false,
  };
  const rawSamples = Array.isArray(st.samples)
    ? st.samples.filter((p) => p && Number.isFinite(Number(p.t)) && Number.isFinite(Number(p.honey)))
      .map((p) => ({ t: Number(p.t), honey: Number(p.honey), bp: clamp(Number(p.bp) || 0, 0, 100), s: String(p.s || "other") }))
    : [];

  if (rawSamples.length >= 2) {
    out.hasSamples = true;
    out.samples = rawSamples;
    const first = rawSamples[0].t, last = rawSamples[rawSamples.length - 1].t;
    // Show the last hour when there is at least an hour of history, otherwise
    // fill the panel with the data that actually exists (never repeat or fake it).
    const span = Math.max(60e3, Math.min(3600e3, Math.max(last - first, sampleInterval(rawSamples) * 1000 * 6)));
    out.from = Math.min(now - 600e3, last) - 0; // anchor right edge to latest sample
    out.to = last;
    out.windowMs = span;
    out.from = last - span;
    for (let i = 1; i < rawSamples.length; i++) {
      const a = rawSamples[i - 1], b = rawSamples[i];
      const dt = (b.t - a.t) / 1000;
      if (dt <= 0) continue;
      const rate = Math.max(0, (b.honey - a.honey) / dt);
      out.honeyRates.push({ t: b.t, v: rate, s: b.s });
    }
    // Smooth spiky conversion jumps so the axis stays readable (capped, not invented).
    out.backpack = rawSamples.map((p) => ({ t: p.t, v: p.bp, s: p.s }));
    out.states = rawSamples.map((p) => ({ t: p.t, s: p.s }));
  } else {
    const hist = st.history || {};
    const hps = (hist.honeyPerSec || []).map(Number).filter(Number.isFinite);
    const bp = (hist.backpack || []).map(Number).filter(Number.isFinite);
    const n = Math.max(hps.length, bp.length);
    if (n >= 2) {
      const step = 5000;
      const end = Number(st.updatedAt) || now;
      const start = end - step * (n - 1);
      out.from = start;
      out.to = end;
      out.windowMs = Math.max(step * (n - 1), step * 6);
      if (hps.length >= 2) out.honeyRates = hps.map((v, i) => ({ t: start + i * step, v: Math.max(0, v), s: null }));
      if (bp.length >= 2) out.backpack = bp.map((v, i) => ({ t: start + i * step, v: clamp(v, 0, 100), s: null }));
    } else {
      out.from = now - 3600e3;
      out.to = now;
    }
  }
  // Buff uptime arrays from history.buffs. They are sampled on the same clock
  // as the honey/backpack history (UI.dashHist on the script side).
  const buffs = (st.history && st.history.buffs && typeof st.history.buffs === "object") ? st.history.buffs : {};
  const buffNames = Object.keys(buffs).filter((k) => Array.isArray(buffs[k]) && buffs[k].length > 0);
  if (buffNames.length) {
    out.buffSource = "history";
    // Buff samples are stored newest-last. Align them to the report window using
    // the same timestamps as the live samples when their lengths match, otherwise
    // place them on a uniform clock ending at the latest update.
    for (const name of buffNames) {
      const arr = buffs[name].map(Number).map((v) => (Number.isFinite(v) ? Math.max(0, v) : 0));
      let stamps;
      if (out.samples.length === arr.length) stamps = out.samples.map((p) => p.t);
      else {
        const end = out.to || now;
        const stepMs = out.samples.length >= 2 ? sampleInterval(out.samples) * 1000 : 10000;
        stamps = arr.map((_, i) => end - (arr.length - 1 - i) * stepMs);
      }
      const active = arr.reduce((a, v) => a + (v > 0 ? 1 : 0), 0);
      if (active === 0) continue;
      out.buffTimeline.push({ name, values: arr, stamps, uptime: active / arr.length });
    }
    out.buffTimeline.sort((a, b) => b.uptime - a.uptime);
  }
  return out;
}

// ---------- graphs ----------
function niceMax(v) {
  if (!(v > 0)) return 1000;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}
function timeTicks(from, to) {
  const ticks = [];
  const n = 6;
  for (let i = 0; i <= n; i++) ticks.push(from + ((to - from) * i) / n);
  return ticks;
}
function drawTimeAxis(g, b, from, to) {
  const ticks = timeTicks(from, to);
  for (let i = 0; i < ticks.length; i++) {
    const x = b.x + (b.w * i) / (ticks.length - 1);
    text(g, fmtTime(ticks[i]), x, b.y + b.h + 20, 14, C.text, "center");
  }
}
function drawGrid(g, b, from, to) {
  g.save();
  g.strokeStyle = C.grid;
  g.lineWidth = 1;
  for (let i = 0; i <= 12; i++) {
    const x = b.x + (b.w * i) / 12;
    g.beginPath(); g.moveTo(x, b.y); g.lineTo(x, b.y + b.h); g.stroke();
  }
  for (let i = 0; i <= 4; i++) {
    const y = b.y + (b.h * i) / 4;
    g.beginPath(); g.moveTo(b.x, y); g.lineTo(b.x + b.w, y); g.stroke();
  }
  g.restore();
}
function drawYLabels(g, b, top, fmt) {
  for (let i = 0; i <= 4; i++) {
    const y = b.y + (b.h * i) / 4;
    text(g, fmt(top * (1 - i / 4)), b.x - 12, y, 14, C.text, "right");
  }
}
function drawHoneyGraph(g, b, series) {
  const { from, to, honeyRates } = series;
  box(g, b.x - 4, b.y - 4, b.w + 8, b.h + 8, 4, C.graphBg);
  drawGrid(g, b, from, to);
  const maxRate = honeyRates.reduce((m, p) => Math.max(m, p.v), 0);
  const top = niceMax(Math.max(1000, maxRate * 1.08));
  drawYLabels(g, b, top, fmtShort);
  drawTimeAxis(g, b, from, to);
  const pts = honeyRates.filter((p) => p.t >= from - 1000 && p.t <= to + 1000);
  if (pts.length < 2) {
    text(g, "COLLECTING SAMPLES…", b.x + b.w / 2, b.y + b.h / 2, 18, C.dim, "center");
    return { top, latest: null };
  }
  const px = (t) => b.x + clamp((t - from) / (to - from), 0, 1) * b.w;
  const py = (v) => b.y + b.h - clamp(v / top, 0, 1) * b.h;
  // Filled area segments, coloured by state as in Natro's StatMonitor.
  let segStart = 0;
  for (let i = 1; i <= pts.length; i++) {
    const state = pts[segStart].s;
    const end = i === pts.length || (pts[i].s && state && pts[i].s !== state);
    if (!end) continue;
    const seg = pts.slice(segStart, i);
    if (seg.length >= 2) {
      const color = STATE_COLORS[state] || C.gold;
      const grad = g.createLinearGradient(0, b.y, 0, b.y + b.h);
      grad.addColorStop(0, color + "88");
      grad.addColorStop(1, color + "10");
      g.beginPath();
      g.moveTo(px(seg[0].t), b.y + b.h);
      for (const p of seg) g.lineTo(px(p.t), py(p.v));
      g.lineTo(px(seg[seg.length - 1].t), b.y + b.h);
      g.closePath();
      g.fillStyle = grad;
      g.fill();
      g.beginPath();
      g.moveTo(px(seg[0].t), py(seg[0].v));
      for (let k = 1; k < seg.length; k++) g.lineTo(px(seg[k].t), py(seg[k].v));
      g.strokeStyle = color;
      g.lineWidth = 2.5;
      g.lineJoin = "round";
      g.stroke();
    }
    segStart = i;
  }
  const last = pts[pts.length - 1];
  g.beginPath(); g.arc(px(last.t), py(last.v), 5, 0, Math.PI * 2);
  g.fillStyle = STATE_COLORS[last.s] || C.gold; g.fill();
  return { top, latest: last.v };
}
function drawBackpackGraph(g, b, series) {
  const { from, to, backpack } = series;
  box(g, b.x - 4, b.y - 4, b.w + 8, b.h + 8, 4, C.graphBg);
  drawGrid(g, b, from, to);
  drawYLabels(g, b, 100, (v) => Math.round(v) + "%");
  drawTimeAxis(g, b, from, to);
  const pts = backpack.filter((p) => p.t >= from - 1000 && p.t <= to + 1000);
  if (pts.length < 2) {
    text(g, "COLLECTING SAMPLES…", b.x + b.w / 2, b.y + b.h / 2, 17, C.dim, "center");
    return null;
  }
  const px = (t) => b.x + clamp((t - from) / (to - from), 0, 1) * b.w;
  const py = (v) => b.y + b.h - clamp(v / 100, 0, 1) * b.h;
  // Natro's vertical gradient: red near full, orange around 20% down, green near empty.
  const stroke = g.createLinearGradient(0, b.y, 0, b.y + b.h);
  stroke.addColorStop(0, "#ff2d2d");
  stroke.addColorStop(0.2, "#ff8a00");
  stroke.addColorStop(0.8, "#3dff7a");
  stroke.addColorStop(1, "#2ee06a");
  const fill = g.createLinearGradient(0, b.y, 0, b.y + b.h);
  fill.addColorStop(0, "rgba(255,45,45,0.55)");
  fill.addColorStop(0.2, "rgba(255,138,0,0.50)");
  fill.addColorStop(0.8, "rgba(61,255,122,0.45)");
  fill.addColorStop(1, "rgba(46,224,106,0.35)");
  g.beginPath();
  g.moveTo(px(pts[0].t), b.y + b.h);
  for (const p of pts) g.lineTo(px(p.t), py(p.v));
  g.lineTo(px(pts[pts.length - 1].t), b.y + b.h);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.beginPath();
  g.moveTo(px(pts[0].t), py(pts[0].v));
  for (let i = 1; i < pts.length; i++) g.lineTo(px(pts[i].t), py(pts[i].v));
  g.strokeStyle = stroke;
  g.lineWidth = 2.5;
  g.lineJoin = "round";
  g.stroke();
  const last = pts[pts.length - 1];
  g.beginPath(); g.arc(px(last.t), py(last.v), 5, 0, Math.PI * 2);
  g.fillStyle = "#ffffff"; g.fill();
  return last.v;
}

const BUFF_COLORS = {
  boost: "#f0d34a", haste: "#f0f0f0", focus: "#22ff06", inspire: "#f4ef14", babylove: "#ff7ac8",
  bear: "#b26f3e", bombcombo: "#a0a0a0", balloonaura: "#3350c3", melody: "#f0f0f0", popstar: "#0096ff",
  guiding: "#ffef8e", blessing: "#ffd166", clock: "#ffb347", bloat: "#7dd3fc", mondo: "#34d399",
  tideblessing: "#22d3ee", reindeerfetch: "#cc2c2c", jbshare: "#f9ccff", honeymark: "#ffd119",
  pollenmark: "#ffe994", festivemark: "#c84335", precision: "#8f4eb4",
};
async function drawBuffPanel(g, x, y, w, h, series) {
  panel(g, x, y, w, h, "BUFF UPTIME");
  const list = series.buffTimeline.slice(0, 7);
  if (!list.length) {
    text(g, "NO BUFF TELEMETRY YET", x + w / 2, y + h / 2 - 12, 17, C.sub, "center");
    text(g, "Timelines appear here after the script records active buffs", x + w / 2, y + h / 2 + 14, 13, C.dim, "center", "reg");
    return;
  }
  const barX = x + 236, barW = w - 236 - 26, barH = 22;
  const from = Math.min(...list.map((b) => b.stamps[0]), series.from);
  const to = Math.max(...list.map((b) => b.stamps[b.stamps.length - 1]), series.to);
  const span = Math.max(60000, to - from);
  // vertical time grid across every row
  g.save();
  g.strokeStyle = C.grid;
  g.lineWidth = 1;
  for (let i = 0; i <= 6; i++) {
    const gx = barX + (barW * i) / 6;
    g.beginPath(); g.moveTo(gx, y + 62); g.lineTo(gx, y + h - 46); g.stroke();
    text(g, fmtTime(from + (span * i) / 6), gx, y + h - 30, 13, C.text, "center");
  }
  g.restore();
  const rowGap = Math.min(54, (h - 116) / Math.max(1, list.length));
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    const rowY = y + 66 + i * rowGap;
    const img = await buffIcon(b.name);
    drawIcon(g, img, x + 18, rowY + (barH - 30) / 2, 30);
    text(g, fitText(g, b.name.toUpperCase(), 140, 13), x + 56, rowY + barH / 2 - 7, 13, C.text);
    text(g, Math.round(b.uptime * 100) + "%", x + 56, rowY + barH / 2 + 9, 12, C.sub, "left", "reg");
    box(g, barX, rowY, barW, barH, 4, "rgba(0,0,0,0.35)");
    const color = BUFF_COLORS[buffKey(b.name)] || "#ffef8e";
    // Draw each contiguous active run as a solid bar.
    let runStart = -1;
    for (let k = 0; k <= b.values.length; k++) {
      const active = k < b.values.length && b.values[k] > 0;
      if (active && runStart < 0) runStart = k;
      if (!active && runStart >= 0) {
        const t0 = b.stamps[runStart], t1 = k < b.stamps.length ? b.stamps[k] : to;
        const x0 = barX + clamp((t0 - from) / span, 0, 1) * barW;
        const x1 = barX + clamp((t1 - from) / span, 0, 1) * barW;
        if (x1 - x0 > 1) box(g, x0, rowY + 2, Math.max(2, x1 - x0), barH - 4, 3, color);
        runStart = -1;
      }
    }
  }
}

function statePercentages(series) {
  const counts = { gathering: 0, converting: 0, other: 0 };
  for (const p of series.samples) counts[p.s in counts ? p.s : "other"] += 1;
  const total = series.samples.length || 1;
  return {
    gathering: counts.gathering / total,
    converting: counts.converting / total,
    other: counts.other / total,
  };
}
function stateDurations(series) {
  const counts = { gathering: 0, converting: 0, other: 0 };
  for (const p of series.samples) counts[p.s in counts ? p.s : "other"] += 1;
  const step = sampleInterval(series.samples) || 10;
  return { _sec: { gathering: counts.gathering * step, converting: counts.converting * step, other: counts.other * step } };
}
function drawDonut(g, cx, cy, r, pct) {
  let a = -Math.PI / 2;
  for (const k of ["gathering", "converting", "other"]) {
    const sweep = Math.max(0, pct[k] || 0) * Math.PI * 2;
    if (sweep > 0.001) {
      g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, r, a, a + sweep); g.closePath();
      g.fillStyle = STATE_COLORS[k]; g.fill();
    }
    a += sweep;
  }
  g.beginPath(); g.arc(cx, cy, r * 0.58, 0, Math.PI * 2); g.fillStyle = C.panel; g.fill();
}
function miniArea(g, x, y, w, h, pts, color, valueFn) {
  box(g, x, y, w, h, 4, "rgba(0,0,0,0.28)");
  const vals = pts.map(valueFn).filter((v) => Number.isFinite(v));
  if (vals.length < 2) { text(g, "collecting samples…", x + w / 2, y + h / 2 + 4, 11, C.dim, "center", "reg"); return; }
  const min = Math.min(...vals), max = Math.max(...vals), span = Math.max(1e-9, max - min);
  const px = (i) => x + 8 + (i / (vals.length - 1)) * (w - 16);
  const py = (v) => y + h - 10 - ((v - min) / span) * (h - 28);
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  const grad = g.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, color + "cc"); grad.addColorStop(1, color + "18");
  g.beginPath(); g.moveTo(px(0), y + h);
  vals.forEach((v, i) => g.lineTo(px(i), py(v)));
  g.lineTo(px(vals.length - 1), y + h); g.closePath(); g.fillStyle = grad; g.fill();
  g.beginPath(); g.moveTo(px(0), py(vals[0]));
  for (let i = 1; i < vals.length; i++) g.lineTo(px(i), py(vals[i]));
  g.lineWidth = 2; g.strokeStyle = color; g.stroke();
  g.restore();
  text(g, fmtShort(max), x + 8, y + 16, 10, C.sub, "left", "reg");
  text(g, fmtShort(min), x + 8, y + h - 6, 10, C.sub, "left", "reg");
}
function stateStack(g, x, y, w, h, pct) {
  box(g, x, y, w, h, 4, "rgba(0,0,0,0.35)");
  let cx = x;
  for (const key of ["gathering", "converting", "other"]) {
    const sw = w * pct[key];
    if (sw > 0.5) box(g, cx, y, sw, h, 3, STATE_COLORS[key]);
    cx += sw;
  }
}

async function graphs(st) {
  if (!createCanvas) throw new Error("@napi-rs/canvas is not available");
  st = st || {};
  const W = 1800, H = 1136;
  const c = createCanvas(W, H);
  const g = c.getContext("2d");
  g.fillStyle = C.bg;
  g.fillRect(0, 0, W, H);

  const series = buildSeries(st);
  const from = series.from, to = series.to;

  // ===== left column graphs =====
  const hx = 24, hw = 1190;
  panel(g, hx, 24, hw, 372, "HONEY/SEC");
  const honeyInfo = drawHoneyGraph(g, { x: 134, y: 86, w: 1050, h: 246 }, series);
  if (honeyInfo.latest != null) {
    text(g, fmtShort(honeyInfo.latest) + "/s", hx + hw - 26, 54, 17, C.gold, "right");
  } else if (Number(st.honeyPerSec) > 0) {
    text(g, fmtShort(st.honeyPerSec) + "/s", hx + hw - 26, 54, 17, C.gold, "right");
  }

  panel(g, hx, 408, hw, 264, "BACKPACK");
  const bpLatest = drawBackpackGraph(g, { x: 134, y: 466, w: 1050, h: 148 }, series);
  const liveBp = Number(st.capacity) > 0 ? clamp((Number(st.pollen) / Number(st.capacity)) * 100, 0, 100) : null;
  text(g, Math.round(bpLatest != null ? bpLatest : (liveBp != null ? liveBp : 0)) + "%", hx + hw - 26, 438, 17, C.green, "right");

  await drawBuffPanel(g, hx, 684, hw, 428, series);

  // ===== right column =====
  const rx = 1230, rw = 546;
  const pct = statePercentages(series);
  const stats = stateDurations(series);
  const keys = ["gathering", "converting", "other"];
  const drawStateLegend = (x, y, step) => {
    keys.forEach((k, i) => {
      const yy = y + i * step;
      box(g, x, yy - 10, 11, 11, 3, STATE_COLORS[k]);
      text(g, STATE_LABELS[k], x + 18, yy, 13, C.sub, "left", "reg");
      text(g, fmtClock(stats._sec[k]), x + 176, yy, 13, C.text, "left");
      text(g, Math.round(pct[k] * 100) + "%", x + 300, yy, 13, C.sub, "right", "reg");
    });
  };
  const drawMini = (x, y, w, h, pts, color) => miniArea(g, x, y, w, h, pts, color, (p) => Number(p.honey));

  // LAST HOUR
  panel(g, rx, 24, rw, 310, "LAST HOUR", true);
  const lastHourPts = series.samples.filter((p) => p.t >= to - 3600e3);
  let earnedHour = null;
  if (lastHourPts.length >= 2) {
    earnedHour = Math.max(0, lastHourPts[lastHourPts.length - 1].honey - lastHourPts[0].honey);
  }
  const hph = Number(st.honeyPerHour) || 0;
  const upSec = Number(st.uptime) || 0;
  let deltaTxt = "";
  if (upSec > 3600 && Number(st.sessionHoney) > 0) {
    const sessRate = Number(st.sessionHoney) / upSec * 3600;
    const deltaPct = sessRate > 0 ? Math.round((hph / sessRate - 1) * 100) : 0;
    if (deltaPct > 0 && deltaPct < 5000) deltaTxt = "  (+" + deltaPct + "%)";
  }
  text(g, "Honey Earned", rx + 30, 74, 15, C.sub, "left", "reg");
  text(g, earnedHour != null ? fmtShort(earnedHour) : "—", rx + rw - 30, 74, 17, C.text, "right");
  text(g, "Hourly Average", rx + 30, 98, 15, C.sub, "left", "reg");
  text(g, fmtShort(hph) + deltaTxt, rx + rw - 30, 98, 15, deltaTxt.includes("+") ? C.green : C.gold, "right");
  drawDonut(g, rx + 92, 168, 50, pct);
  drawStateLegend(rx + 190, 140, 24);
  drawMini(rx + 24, 228, rw - 48, 86, lastHourPts, C.green);
  text(g, fmtTime(from), rx + 32, 326, 10, C.dim, "left", "reg");
  text(g, fmtTime(to), rx + rw - 32, 326, 10, C.dim, "right", "reg");

  // SESSION
  panel(g, rx, 346, rw, 306, "SESSION", true);
  const sessionRows = [
    ["Current Honey", fmtShort(st.currentHoney || 0), C.text],
    ["Session Honey", fmtShort(st.sessionHoney || 0), C.gold],
    ["Session Time", fmtClock(upSec), C.text],
  ];
  sessionRows.forEach(([k, v, col], i) => {
    const y = 392 + i * 23;
    text(g, k, rx + 30, y, 14, C.sub, "left", "reg");
    text(g, v, rx + rw - 30, y, 15, col, "right");
  });
  drawDonut(g, rx + 92, 492, 46, pct);
  drawStateLegend(rx + 190, 466, 22);
  drawMini(rx + 24, 548, rw - 48, 88, series.samples.slice(-120), C.blue);
  text(g, fmtTime(from), rx + 32, 644, 10, C.dim, "left", "reg");
  text(g, fmtTime(to), rx + rw - 32, 644, 10, C.dim, "right", "reg");

  // BUFFS (top 5 by uptime) + nectar rings
  panel(g, rx, 664, rw, 160, "BUFFS", true);
  const topBuffs = series.buffTimeline.slice(0, 5);
  if (!topBuffs.length) {
    text(g, "No buff telemetry yet", rx + rw / 2, 752, 14, C.dim, "center", "reg");
  } else {
    const step = (rw - 36) / 5;
    for (let i = 0; i < topBuffs.length; i++) {
      const b = topBuffs[i];
      const cx = rx + 18 + step * i + step / 2;
      box(g, cx - 24, 712, 48, 46, 8, "#8a6a1f");
      drawIcon(g, await buffIcon(b.name), cx - 18, 716, 36);
      const maxStack = b.values.reduce((m, v) => Math.max(m, Number(v) || 0), 0);
      box(g, cx + 2, 740, 28, 16, 4, "rgba(0,0,0,0.62)");
      text(g, "x" + Math.round(maxStack), cx + 16, 752, 11, C.text, "center");
      text(g, fitText(g, b.name, step - 6, 10), cx, 772, 10, C.sub, "center", "reg");
    }
  }
  const nectars = st.nectars && typeof st.nectars === "object" ? st.nectars : {};
  const nectNames = ["Comforting", "Motivating", "Satisfying", "Refreshing", "Invigorating"];
  const nStep = (rw - 36) / 5;
  for (let i = 0; i < nectNames.length; i++) {
    const nm = nectNames[i];
    const raw = nectars[nm];
    const np = clamp(Math.round(raw && typeof raw === "object" ? Number(raw.pct) || 0 : Number(raw) || 0), 0, 100);
    const cx = rx + 18 + nStep * i + nStep / 2, cy = 804;
    g.beginPath(); g.arc(cx, cy, 16, 0, Math.PI * 2); g.lineWidth = 4; g.strokeStyle = "rgba(255,255,255,0.12)"; g.stroke();
    g.beginPath(); g.arc(cx, cy, 16, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * np) / 100); g.lineWidth = 4; g.strokeStyle = np >= 50 ? C.green : np > 0 ? C.gold : C.grey; g.stroke();
    drawIcon(g, await nectarIcon(nm), cx - 9, cy - 9, 18);
    text(g, nm.slice(0, 3).toUpperCase(), cx, 828, 8, C.dim, "center", "reg");
  }

  // PLANTERS
  panel(g, rx, 838, rw, 128, "PLANTERS", true);
  const planters = (Array.isArray(st.planters) ? st.planters : []).slice(0, 3);
  if (!planters.length) {
    text(g, "No active planters detected", rx + rw / 2, 914, 14, C.dim, "center", "reg");
  } else {
    const step = (rw - 36) / 3;
    for (let i = 0; i < planters.length; i++) {
      const p = planters[i];
      const cx = rx + 18 + step * i + step / 2;
      drawIcon(g, await planterIcon(p.name || p.planter), cx - 22, 890, 44);
      text(g, fitText(g, p.planter || p.name || p.field || "Planter", step - 14, 12), cx, 950, 12, C.text, "center");
      const pv = clamp(Math.round(Number(p.pct) || 0), 0, 100);
      box(g, cx - 4, 956, 8, 8, 4, pv >= 100 ? C.green : C.gold);
      text(g, pv >= 100 ? "Ready" : pv + "%", cx + 10, 958, 10, C.sub, "left", "reg");
    }
  }

  // STATS + footer
  panel(g, rx, 980, rw, 104, "STATS", true);
  const statRows = [
    ["Total Planters", fmtInt(st.plantersHarvested || 0)],
    ["Quests Done", fmtInt(st.questsDone || 0)],
    ["Tokens Collected", fmtInt(st.tokens || 0)],
    ["Sprouts Completed", fmtInt(st.sproutsDone || 0)],
    ["Disconnects", fmtInt(st.disconnects || 0)],
  ];
  statRows.slice(0, 4).forEach(([k, v], i) => {
    const y = 1026 + i * 15;
    text(g, k, rx + 150, y, 12, C.sub, "left", "reg");
    text(g, v, rx + rw - 150, y, 13, C.text, "right");
  });
  box(g, rx, 1096, rw, 28, 6, C.panel);
  text(g, `VYTRIX Session Monitor  ·  ${fmtTime(from)} – ${fmtTime(to)}  ·  ${new Date(to).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`, rx + rw / 2, 1115, 12, C.sub, "center", "reg");
  return c.toBuffer("image/png");
}

async function blank(message) {
  if (!createCanvas) throw new Error("@napi-rs/canvas is not available");
  const W = 900, H = 220;
  const c = createCanvas(W, H);
  const g = c.getContext("2d");
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
  box(g, 10, 10, W - 20, H - 20, 16, C.panel, C.panelEdge, 2);
  text(g, "VYTRIX SESSION MONITOR", W / 2, 76, 20, C.gold, "center");
  text(g, message || "Waiting for live telemetry from the script", W / 2, 122, 15, C.sub, "center", "reg");
  return c.toBuffer("image/png");
}

module.exports = { graphs, blank, fmtShort, fmtClock, buildSeries, buffKey };
