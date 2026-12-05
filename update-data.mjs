// Щоденне оновлення даних. Запуск: node scripts/update-data.mjs
// Без STRATZ_API_TOKEN працює лише OpenDota (загальні білди). З токеном додає білди по позиціях 1-5.
import { writeFile, mkdir } from "node:fs/promises";

const API = "https://api.opendota.com/api";
const TOKEN = process.env.STRATZ_API_TOKEN;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (s) => (s || "").split("?")[0];

async function get(path, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + path);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(2000 * (i + 1));
  }
  throw new Error("Не вдалося отримати " + path);
}

async function stratz(query) {
  const r = await fetch("https://api.stratz.com/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + TOKEN, "User-Agent": "STRATZ_API" },
    body: JSON.stringify({ query }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.errors) throw new Error("HTTP " + r.status + " " + JSON.stringify(j.errors || j).slice(0, 700));
  return j.data;
}

const [stats, items] = await Promise.all([get("/heroStats"), get("/constants/items")]);

const itemMap = {};
for (const k in items) {
  const it = items[k];
  if (it && it.id && it.dname) itemMap[it.id] = { n: it.dname, img: clean(it.img) };
}

function top(obj, n) {
  return Object.entries(obj || {})
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => ({ key, count, it: items[key] }))
    .filter((x) => x.it && x.it.dname)
    .slice(0, n)
    .map((x) => ({ id: x.it.id, n: x.it.dname, img: clean(x.it.img), c: x.count }));
}

const SKIP = new Set(["Tango", "Healing Salve", "Clarity", "Enchanted Mango", "Faerie Fire", "Observer Ward", "Sentry Ward", "Town Portal Scroll", "Smoke of Deceit", "Dust of Appearance", "Iron Branch", "Magic Stick", "Blood Grenade"]);

function phases(rows) {
  const by = { early: {}, mid: {}, late: {} };
  let games = 0;
  for (const r of rows || []) {
    const t = r.time > 100 ? r.time / 60 : r.time;
    const ph = t <= 10 ? "early" : t <= 25 ? "mid" : "late";
    by[ph][r.itemId] = (by[ph][r.itemId] || 0) + r.matchCount;
    games = Math.max(games, r.matchCount);
  }
  const out = { games };
  for (const ph in by) {
    out[ph] = Object.entries(by[ph])
      .sort((a, b) => b[1] - a[1])
      .map(([id, c]) => ({ id: +id, c, it: itemMap[id] }))
      .filter((x) => x.it && !SKIP.has(x.it.n))
      .slice(0, 6)
      .map((x) => ({ id: x.id, n: x.it.n, img: x.it.img, c: x.c }));
  }
  return out;
}

let useStratz = !!TOKEN, fails = 0;
if (!TOKEN) console.log("STRATZ_API_TOKEN не задано: позиції пропущено.");

const heroes = [];
for (const h of stats) {
  let pop = {};
  try { pop = await get(`/heroes/${h.id}/itemPopularity`); } catch (e) { console.warn(e.message); }
  let pick = 0, win = 0;
  for (const r of [7, 8]) { pick += h[`${r}_pick`] || 0; win += h[`${r}_win`] || 0; }
  let pos = null;
  if (useStratz) {
    try {
      const q = "{ heroStats { " + [1, 2, 3, 4, 5].map((p) =>
        `p${p}: itemFullPurchase(heroId: ${h.id}, bracketBasicIds: [DIVINE_IMMORTAL], positionIds: [POSITION_${p}]) { itemId time matchCount winCount }`
      ).join(" ") + " } }";
      const d = await stratz(q);
      pos = {};
      for (const p of [1, 2, 3, 4, 5]) {
        const ph = phases(d.heroStats["p" + p]);
        if (ph.games > 0) pos[p] = ph;
      }
    } catch (e) {
      console.warn("Stratz, герой " + h.name + ":", e.message);
      if (++fails >= 3) { useStratz = false; console.warn("Stratz вимкнено до кінця запуску."); }
    }
  }
  let mu = [];
  try { mu = await get(`/heroes/${h.id}/matchups`); await sleep(1100); } catch (e) { console.warn(e.message); }
  const rows = mu.filter((x) => x.games_played >= 50)
    .map((x) => ({ id: x.hero_id, g: x.games_played, wr: Math.round((x.wins / x.games_played) * 1000) / 10 }))
    .sort((a, b) => b.wr - a.wr);
  heroes.push({
    id: h.id,
    dv: { p: pick, w: win },
    pro: { p: h.pro_pick || 0, w: h.pro_win || 0, b: h.pro_ban || 0 },
    best: rows.slice(0, 5),
    worst: rows.slice(-5).reverse(),
    name: h.localized_name,
    img: clean(h.img),
    attr: h.primary_attr,
    roles: h.roles || [],
    winrate: pick ? Math.round((win / pick) * 1000) / 10 : null,
    pos: pos && Object.keys(pos).length ? pos : undefined,
    items: {
      start: top(pop.start_game_items, 6),
      early: top(pop.early_game_items, 6),
      mid: top(pop.mid_game_items, 6),
      late: top(pop.late_game_items, 6),
    },
  });
  await sleep(1100);
}

heroes.sort((a, b) => a.name.localeCompare(b.name));
await mkdir("data", { recursive: true });
await writeFile("data/heroes.json", JSON.stringify({ updated: new Date().toISOString(), heroes, itemMap }));
console.log("Готово:", heroes.length, "героїв; з позиціями:", heroes.filter((x) => x.pos).length);
