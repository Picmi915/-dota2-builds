// Щоденне оновлення даних. Запуск: node scripts/update-data.mjs
import { writeFile, mkdir } from "node:fs/promises";

const API = "https://api.opendota.com/api";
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

const heroes = [];
for (const h of stats) {
  let pop = {};
  try { pop = await get(`/heroes/${h.id}/itemPopularity`); } catch (e) { console.warn(e.message); }
  let pick = 0, win = 0;
  for (const r of [7, 8]) { pick += h[`${r}_pick`] || 0; win += h[`${r}_win`] || 0; }
  heroes.push({
    id: h.id,
    name: h.localized_name,
    img: clean(h.img),
    attr: h.primary_attr,
    roles: h.roles || [],
    winrate: pick ? Math.round((win / pick) * 1000) / 10 : null,
    items: {
      start: top(pop.start_game_items, 6),
      early: top(pop.early_game_items, 6),
      mid: top(pop.mid_game_items, 6),
      late: top(pop.late_game_items, 6),
    },
  });
  await sleep(1100); // ліміт API без ключа
}

heroes.sort((a, b) => a.name.localeCompare(b.name));
await mkdir("data", { recursive: true });
await writeFile("data/heroes.json", JSON.stringify({ updated: new Date().toISOString(), heroes, itemMap }));
console.log("Готово:", heroes.length, "героїв");
