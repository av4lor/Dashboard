/*
 * Graph layout, colours and icons adapted from Natro Macro StatMonitor
 * (https://github.com/NatroTeam/NatroMacro), Copyright (c) Natro Team, GPL-3.0.
 * See assets/NATRO_LICENSE.md.
 */
const path = require("path");
const fs = require("fs");
const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");

const ASSETS = path.join(__dirname, "assets");
GlobalFonts.registerFromPath(path.join(ASSETS, "DejaVuSans-Bold.ttf"), "Report");
const font = (s) => `${s}px Report`;
const cache = new Map();

async function icon(folder, name) {
  if (!name) return null;
  const dir = path.join(ASSETS, folder);
  const want = String(name).toLowerCase().replace(/[^a-z]/g, "");
  const key = folder + want;
  if (cache.has(key)) return cache.get(key);
  const files = fs.readdirSync(dir);
  const norm = (f) => f.replace(/\.png$/i, "").toLowerCase().replace(/[^a-z]/g, "");
  const file = files.find((f) => norm(f) === want) || files.find((f) => want.startsWith(norm(f)));
  const img = file ? await loadImage(path.join(dir, file)) : null;
  cache.set(key, img);
  return img;
}
const fieldIcon = (f) => icon("fields", String(f || "").replace(/ (Field|Patch|Forest)$/i, ""));

function short(n) {
  n = Number(n) || 0;
  const units = ["", "K", "M", "B", "T", "Qd"];
  let i = 0;
  while (Math.abs(n) >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  return (i ? n.toFixed(2) : Math.round(n)) + units[i];
}
const commas = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");
function clock(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  return [sec / 3600, (sec % 3600) / 60, sec % 60].map((v) => String(Math.floor(v)).padStart(2, "0")).join(":");
}

function box(g, x, y, w, h, r, fill, stroke) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = 3; g.stroke(); }
}
function text(g, t, x, y, size, color = "#fff", align = "left") {
  g.font = font(size);
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = "middle";
  g.fillText(String(t), x, y);
}

function pill(g, x, y, w, label, value, ratio, valueColor) {
  box(g, x, y, w, 46, 10, "#e8e5d3");
  text(g, label, x + 12, y + 24, 20, "#222");
  const lw = g.measureText(label).width + 24;
  box(g, x + lw, y + 5, w - lw - 5, 36, 8, "#6f6d62");
  if (ratio > 0) box(g, x + lw, y + 5, Math.max(8, (w - lw - 5) * Math.min(1, ratio)), 36, 8, "#8d8a6b");
  text(g, value, x + lw + 8, y + 24, 20, valueColor);
}

async function card(st) {
  const planters = (st.planters || []).slice(0, 3);
  const c = createCanvas(900, 330);
  const g = c.getContext("2d");
  box(g, 0, 0, 900, 330, 14, "#2b2d31");
  text(g, "Nectars:", 22, 28, 24);
  text(g, "Planters:", 320, 28, 24);
  text(g, "Balloon:", 640, 28, 24);
  const names = ["Comforting", "Refreshing", "Satisfying", "Motivating", "Invigorating"];
  for (let i = 0; i < names.length; i++) {
    const y = 68 + i * 38;
    const img = await icon("nectars", names[i]);
    if (img) g.drawImage(img, 22, y - 17, 34, 34);
    const n = (st.nectars || {})[names[i]];
    text(g, st.nectarsAvailable ? clock(n ? n.seconds : 0) : "N/A", 66, y, 23, "#dbdee1");
  }
  for (let i = 0; i < 3; i++) {
    const y = 74 + i * 48;
    const p = planters[i];
    if (!p) { text(g, "None", 320, y, 23, "#949ba4"); continue; }
    const imgs = [await fieldIcon(p.field), await icon("nectars", p.nectar), await icon("planters", p.name)];
    imgs.forEach((img, j) => img && g.drawImage(img, 320 + j * 44, y - 20, 40, 40));
    text(g, Math.round(Number(p.pct) || 0) + "%", 460, y, 24, "#dbdee1");
  }
  text(g, "Pollen: " + short(st.balloonPollen), 640, 68, 23, "#dbdee1");
  text(g, "Blessing: " + (st.balloonBlessingSec != null ? clock(st.balloonBlessingSec) : "N/A"), 640, 106, 23, "#dbdee1");
  pill(g, 22, 262, 430, "Honey", commas(st.currentHoney), 0, "#ffe27a");
  pill(g, 466, 262, 412, "Pollen", commas(st.pollen) + "/" + commas(st.capacity), st.capacity ? st.pollen / st.capacity : 0, "#fff");
  return c.encode("png");
}

const STATE_COLORS = { gathering: "#a6ff7c", converting: "#feca40", other: "#859aad" };

function graph(g, x, y, w, h, points, from, to, lo, hi, label, opts) {
  box(g, x, y, w, h, 4, "rgba(20,20,20,0.5)");
  g.strokeStyle = "rgba(192,192,240,0.25)";
  g.lineWidth = 2;
  for (let i = 0; i <= 6; i++) {
    const gx = x + (w * i) / 6;
    g.beginPath(); g.moveTo(gx, y); g.lineTo(gx, y + h); g.stroke();
    const t = new Date(from + ((to - from) * i) / 6);
    text(g, t.toISOString().slice(11, 16), gx, y + h + 20, 18, "#fff", "center");
  }
  for (let i = 0; i <= 4; i++) {
    const gy = y + (h * i) / 4;
    g.beginPath(); g.moveTo(x, gy); g.lineTo(x + w, gy); g.stroke();
    text(g, label(hi - ((hi - lo) * i) / 4), x - 12, gy, 18, "#fff", "right");
  }
  const px = (p) => x + (w * (p.t - from)) / (to - from);
  const py = (p) => y + h - (h * (p.v - lo)) / (hi - lo || 1);
  // Natro's backpack graph colors by vertical position in the chart (a fixed top-to-bottom
  // gradient), not by gather/convert state: red at the top (near-full), orange at 20% down,
  // green from 80% down to the bottom (near-empty). Matches StatMonitor.ahk's
  // Gdip_SetLinearGrBrushPresetBlend(pBrush, [0.0, 0.2, 0.8], [red, orange, green]) exactly.
  let vGradStroke = null, vGradFill = null;
  if (opts && opts.verticalGradient) {
    vGradStroke = g.createLinearGradient(0, y, 0, y + h);
    vGradStroke.addColorStop(0, "#ff0000"); vGradStroke.addColorStop(0.2, "#ff8000"); vGradStroke.addColorStop(0.8, "#41ff80");
    vGradFill = g.createLinearGradient(0, y, 0, y + h);
    vGradFill.addColorStop(0, "#ff000080"); vGradFill.addColorStop(0.2, "#ff800080"); vGradFill.addColorStop(0.8, "#41ff8080");
  }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (b.t - a.t > 10 * 60000 && to - from <= 3600000) continue;
    const color = vGradStroke ? null : (STATE_COLORS[b.s] || STATE_COLORS.other);
    g.beginPath();
    g.moveTo(px(a), y + h); g.lineTo(px(a), py(a)); g.lineTo(px(b), py(b)); g.lineTo(px(b), y + h);
    g.fillStyle = vGradFill || (color + "66"); g.fill();
    g.beginPath(); g.moveTo(px(a), py(a)); g.lineTo(px(b), py(b));
    g.strokeStyle = vGradStroke || color; g.lineWidth = 3; g.stroke();
  }
  if (points.length < 2) text(g, "Collecting samples...", x + w / 2, y + h / 2, 22, "#949ba4", "center");
}

function panel(g, x, y, w, h, title) {
  box(g, x, y, w, h, 12, "#201e20", "#282628");
  text(g, title, x + w / 2, y + 32, 28, "#fff", "center");
}

async function graphs(st) {
  const c = createCanvas(1800, 1100);
  const g = c.getContext("2d");
  box(g, 0, 0, 1800, 1100, 24, "#121212");
  const now = Date.now();
  const samples = (st.samples || []).filter((p) => now - p.t <= 3600000);
  const long = (st.longSamples || []).filter((p) => now - p.t <= 12 * 3600000);
  const rate = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    const dt = (b.t - a.t) / 1000;
    if (dt > 0) rate.push({ t: b.t, s: b.s, v: Math.max(0, (b.honey - a.honey) / dt) });
  }
  const top = (list, min) => Math.max(min, ...list.map((p) => p.v)) * 1.05;

  panel(g, 30, 30, 1190, 410, "HONEY/SEC");
  graph(g, 170, 100, 1010, 290, rate, now - 3600000, now, 0, top(rate, 1000), short);
  panel(g, 30, 460, 1190, 260, "BACKPACK");
  graph(g, 170, 530, 1010, 140, samples.map((p) => ({ t: p.t, s: p.s, v: p.bp })), now - 3600000, now, 0, 100, (v) => Math.round(v) + "%", { verticalGradient: true });
  panel(g, 30, 740, 1190, 330, "HONEY (12 HOURS)");
  const vals = long.map((p) => ({ t: p.t, s: p.s, v: p.honey }));
  const lo = vals.length ? Math.min(...vals.map((p) => p.v)) : 0;
  graph(g, 170, 810, 1010, 210, vals, now - 12 * 3600000, now, lo, top(vals, lo + 1000), short);

  panel(g, 1240, 30, 530, 620, "LAST HOUR");
  const earned = samples.length > 1 ? samples[samples.length - 1].honey - samples[0].honey : 0;
  const share = (s) => samples.length ? Math.round((samples.filter((p) => p.s === s).length / samples.length) * 100) : 0;
  const rows = [["Honey Earned", short(earned)], ["Honey / Hour", short(st.honeyPerHour)], ["Current Honey", short(st.currentHoney)], ["Session Honey", short(st.sessionHoney)], ["Session Time", clock(st.uptime)]];
  rows.forEach(([k, v], i) => {
    text(g, k, 1500, 110 + i * 48, 24, "#cfcfcf", "right");
    text(g, v, 1520, 110 + i * 48, 24);
  });
  let angle = -Math.PI / 2;
  ["gathering", "converting", "other"].forEach((s, i) => {
    const part = share(s) / 100;
    g.beginPath(); g.moveTo(1370, 500); g.arc(1370, 500, 105, angle, angle + part * Math.PI * 2);
    g.fillStyle = STATE_COLORS[s]; g.fill();
    angle += part * Math.PI * 2;
    box(g, 1510, 440 + i * 50, 26, 26, 5, STATE_COLORS[s]);
    text(g, `${s[0].toUpperCase() + s.slice(1)} ${share(s)}%`, 1548, 454 + i * 50, 22);
  });

  panel(g, 1240, 670, 530, 400, "PLANTERS");
  const planters = (st.planters || []).slice(0, 3);
  for (let i = 0; i < 3; i++) {
    const y = 760 + i * 100;
    const p = planters[i];
    if (!p) { text(g, "None", 1505, y, 24, "#949ba4", "center"); continue; }
    const img = await icon("planters", p.name);
    if (img) g.drawImage(img, 1275, y - 36, 72, 72);
    const f = await fieldIcon(p.field);
    if (f) g.drawImage(f, 1360, y - 24, 48, 48);
    text(g, p.field || "Unknown", 1422, y - 14, 21);
    box(g, 1422, y + 8, 250, 16, 8, "#3a383a");
    box(g, 1422, y + 8, Math.max(8, 2.5 * Math.min(100, Number(p.pct) || 0)), 16, 8, "#a6ff7c");
    text(g, Math.round(Number(p.pct) || 0) + "%", 1686, y + 16, 21);
  }
  return c.encode("png");
}

module.exports = { card, graphs };
