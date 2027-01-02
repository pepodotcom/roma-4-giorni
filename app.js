/* Roma in 4 giorni: mappa, ricerca per tema, e stima di "quanto si sta bene" per posto, giorno e ora.
   Meteo: reale (Open-Meteo). Traffico: reale con chiave TomTom, altrimenti modello. Folla: modello. */
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');
const store = {
  get(k, d) { try { const v = localStorage.getItem('roma4.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('roma4.' + k, JSON.stringify(v)); } catch { /* senza memoria si va avanti lo stesso */ } },
};

// La base (l'alloggio) non sta nel codice: si incolla nelle impostazioni e resta su questo dispositivo.
// Formato: Nome | indirizzo | lat | lon | check-in | check-out
function parseBase(s) {
  const f = String(s || '').split('|').map(x => x.trim());
  const lat = parseFloat(f[2]), lon = parseFloat(f[3]);
  if (!f[0] || !(lat > 41.7 && lat < 42.1 && lon > 12.2 && lon < 12.8)) return null;
  return { n: f[0], addr: f[1] || '', lat, lon, checkin: f[4] || '', checkout: f[5] || '', raw: f.join(' | ') };
}
let BASE = parseBase(store.get('base', ''));

const state = {
  day: 0, hour: 16, mode: 'score', topic: null, query: '', tokens: [], sel: null,
  wx: null, wxLive: false, key: store.get('key', ''), prefs: store.get('prefs', []),
  btKey: '', // BestTime disattivato: la folla resta la stima gratuita
  bt: store.get('bt', {}), btLive: {}, btBusy: '',
  live: {}, // traffico misurato per posto: { id: {v, at} }
  pos: null, sort: 'best',
  saved: store.get('saved', []), // la lista «Da fare», solo su questo dispositivo
  geo: null,                      // ricerca su tutta Roma: { q, busy, items, err }
  layers: store.get('layers', { metro: true, tram: false, bus: false, taxi: false }),
};

/* ---------- Tempo ---------- */
let nowMemo = null;
function nowSlot() { if (!nowMemo || Date.now() - nowMemo.at > 20e3) nowMemo = { at: Date.now(), v: nowSlotRaw() }; return nowMemo.v; }
function nowSlotRaw() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(new Date());
  const g = t => parts.find(p => p.type === t).value;
  let iso = `${g('year')}-${g('month')}-${g('day')}`, h = +g('hour') % 24;
  let d = DAYS.findIndex(x => x.iso === iso);
  if (h < 3) { // dopo mezzanotte conta ancora come la sera prima
    const prev = DAYS.findIndex(x => x.iso === iso) - 1;
    if (iso === '2027-01-04') { d = 3; h += 24; } else if (prev >= 0) { d = prev; h += 24; }
  }
  if (d < 0) return { d: iso < DAYS[0].iso ? 0 : 3, h: 16, inRange: false };
  return { d, h: clamp(h, 7, 26), inRange: true };
}
const isNow = () => { const n = nowSlot(); return n.inRange && n.d === state.day && n.h === state.hour; };
const fmtH = h => `${String(Math.floor(h) % 24).padStart(2, '0')}:${h % 1 ? '30' : '00'}`;
const fmtHM = x => `${Math.floor(x) % 24}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`;

/* ---------- Meteo ---------- */
function wxAt(d, h) {
  const base = new Date(DAYS[d].iso + 'T00:00:00Z');
  base.setUTCHours(h);
  const k = base.toISOString().slice(0, 13);
  const w = state.wx && state.wx[k];
  if (w) return w;
  const hh = h % 24; // senza rete: clima tipico di inizio gennaio
  return { t: hh >= 11 && hh <= 16 ? 11 : hh >= 8 && hh <= 19 ? 8 : 5, app: hh >= 11 && hh <= 16 ? 9 : 5, pp: 25, pr: 0, wind: 10, code: 3, est: true };
}
async function loadWx() {
  const cached = store.get('wx', null);
  if (cached) { state.wx = cached.data; state.wxLive = Date.now() - cached.at < 3 * 3600e3; }
  try {
    const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=41.8967&longitude=12.4822&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m&timezone=Europe%2FRome&start_date=2026-12-31&end_date=2027-01-04');
    if (!r.ok) throw new Error(r.status);
    const j = (await r.json()).hourly, data = {};
    j.time.forEach((t, i) => { data[t.slice(0, 13)] = { t: j.temperature_2m[i], app: j.apparent_temperature[i], pp: j.precipitation_probability[i] ?? 0, pr: j.precipitation[i] ?? 0, wind: j.wind_speed_10m[i], code: j.weather_code[i] }; });
    state.wx = data; state.wxLive = true; store.set('wx', { at: Date.now(), data });
  } catch { /* resta la copia salvata o il clima tipico */ }
  render();
}
function wxWord(c) {
  if (c == null) return '';
  if (c <= 1) return 'sereno'; if (c <= 3) return 'nuvoloso'; if (c <= 48) return 'nebbia';
  if (c <= 57) return 'pioviggine'; if (c <= 67) return 'pioggia'; if (c <= 77) return 'neve';
  if (c <= 82) return 'rovesci'; return 'temporale';
}

/* ---------- Orari ---------- */
function intervals(p, d) {
  let h = p.x && p.x[d] !== undefined ? p.x[d] : p.h;
  if (h === 0) return [];
  if (!h) return null; // sempre accessibile
  return Array.isArray(h[0]) ? h : [h];
}
function openAt(p, d, h) { const iv = intervals(p, d); return !iv || iv.some(([a, b]) => h >= a && h < b); }
function hoursText(p, d) {
  const iv = intervals(p, d);
  if (!iv) return 'Sempre accessibile';
  if (!iv.length) return 'Chiuso';
  return iv.map(([a, b]) => `${fmtHM(a)}-${fmtHM(b)}`).join(' e ');
}

/* ---------- Modelli di folla e traffico ---------- */
const CURVES = {
  sight: [[7, .15], [9, .5], [11, 1], [13, .85], [15, .95], [17, .6], [19, .3], [23, .15]],
  piazza: [[7, .1], [9, .35], [11, .85], [13, .9], [15, .8], [17, 1], [19, .9], [21, .7], [23, .45], [26, .2]],
  serata: [[7, .05], [10, .3], [13, .55], [16, .45], [19, .8], [21, 1], [23, .9], [26, .4]],
  cibo: [[7, .15], [11, .3], [13, 1], [14.5, .8], [16, .3], [19, .6], [20.5, 1], [22, .8], [24, .3], [26, .1]],
  shopping: [[7, .02], [10, .3], [12, .7], [14, .6], [17, 1], [19, .85], [20, .4], [22, .15], [26, .05]],
  vista: [[7, .1], [10, .4], [12, .65], [14, .6], [16.5, 1], [18, .6], [21, .3], [26, .1]],
  caffe: [[7, .4], [9, .9], [11, .8], [13, .5], [16, 1], [18, .8], [21, .6], [24, .3], [26, .1]],
};
const TRAFFIC = [
  [[7, .4], [8, .7], [10, .6], [13, .55], [16, .7], [17, .9], [21, .85], [22, .5], [24, .7], [26, .8]], // 31: prefestivo, serata e rientri dopo mezzanotte
  [[7, .08], [11, .12], [13, .35], [16, .55], [19, .55], [21, .35], [26, .15]],                          // 1: festivo
  [[7, .15], [10, .45], [12, .6], [15, .6], [17, .78], [19, .75], [21, .6], [23, .45], [26, .25]],        // 2: sabato
  [[7, .1], [10, .3], [12, .5], [15, .5], [17, .7], [20, .7], [22, .35], [26, .15]],                      // 3: domenica, rientri
];
function interp(pts, h) {
  if (h <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (h <= pts[i][0]) { const [a, va] = pts[i - 1], [b, vb] = pts[i]; return va + (vb - va) * (h - a) / (b - a); }
  return pts[pts.length - 1][1];
}
/* BestTime: affluenza misurata. I valori sono percentuali del picco settimanale del posto,
   quindi si moltiplicano per la notorietà (pop) per confrontare posti diversi. */
const BT_SKIP = new Set(['monti', 'trastevere', 'ghetto', 'giubbonari', 'corso', 'condotti', 'margutta', 'colarienzo', 'foriimp', 'sisto', 'tiberina']);
const BT_DAY = [3, 4, 5, 6]; // giovedì, venerdì, sabato, domenica (0 = lunedì)
const btOk = p => state.btKey && !BT_SKIP.has(p.id);
function btRaw(p, d, h) { const e = state.bt[p.id]; const row = e && e.days && e.days[BT_DAY[d]]; const v = row && row[((h % 24) - 6 + 24) % 24]; return typeof v === 'number' ? v : null; }
function btLiveAt(p, d, h) { const lv = state.btLive[p.id], n = nowSlot(); return lv && n.inRange && n.d === d && n.h === h && Date.now() - lv.at < 20 * 60e3 ? lv.v : null; }
function crowdSrc(p, d, h) { return btLiveAt(p, d, h) != null ? 'live' : btRaw(p, d, h) != null ? 'bt' : 'est'; }
async function btCall(path, params) {
  const r = await fetch(`https://besttime.app/api/v1/${path}?` + new URLSearchParams({ api_key_private: state.btKey, ...params }), { method: 'POST' });
  const j = await r.json(); if (j.status !== 'OK') throw new Error(j.message || 'risposta non valida'); return j;
}
async function btFetch(p, wantLive) {
  if (!btOk(p)) return;
  let e = state.bt[p.id];
  if (!e) {
    try {
      const j = await btCall('forecasts', { venue_name: p.n, venue_address: `${p.n}, Roma, Italia` });
      e = { vid: j.venue_info.venue_id, days: {} };
      j.analysis.forEach(x => { const di = x.day_info && x.day_info.day_int; if (BT_DAY.includes(di)) e.days[di] = x.day_raw; });
    } catch (err) {
      if (err instanceof TypeError) { state.btBusy = 'BestTime non raggiungibile da questo dispositivo.'; return; } // rete o blocco del browser: si riprova
      e = { fail: 1 }; // posto non trovato: non si richiede più, per non spendere crediti
    }
    state.bt[p.id] = e; store.set('bt', state.bt);
  }
  const lv = state.btLive[p.id];
  if (wantLive && e.vid && !(lv && Date.now() - lv.at < 15 * 60e3)) {
    try {
      const j = await btCall('forecasts/live', { venue_id: e.vid });
      if (j.analysis && j.analysis.venue_live_busyness_available) state.btLive[p.id] = { v: j.analysis.venue_live_busyness, at: Date.now() };
      else state.btLive[p.id] = { v: null, at: Date.now() };
    } catch { /* resta la previsione */ }
  }
}
async function btFetchList(list) {
  const live = isNow();
  for (let i = 0; i < list.length; i++) { state.btBusy = `Carico ${i + 1} di ${list.length}…`; renderContent(); await btFetch(list[i], live); if (/non raggiungibile/.test(state.btBusy)) break; }
  if (!/non raggiungibile/.test(state.btBusy)) state.btBusy = '';
  render();
}
function btCost(list) { const live = isNow(); return list.reduce((s, p) => s + (state.bt[p.id] ? 0 : 2) + (live && !(state.bt[p.id] && state.bt[p.id].fail) && !state.btLive[p.id] ? 1 : 0), 0); }

function crowdOf(p, d, h) {
  const w = wxAt(d, h);
  const lv = btLiveAt(p, d, h);
  if (lv != null) return clamp(p.pop * lv / 100, .03, 1);
  const raw = btRaw(p, d, h);
  let c = p.pop * (raw != null ? raw / 100 : interp(CURVES[p.kind], h));
  const street = p.kind === 'piazza' || p.kind === 'serata' || p.kind === 'cibo';
  if (d === 0) { if (p.kind === 'sight') c *= 1.1; if (street && h >= 19) c *= 1.3; if (p.kind === 'piazza' && h >= 22) c = Math.max(c, p.pop * .9); }
  if (d === 1) { if (h < 11) c *= .45; else if (p.kind !== 'shopping') c *= 1.2; }
  if (d === 2) c *= 1.15;
  if (d === 3) c *= 1.1;
  if (p.free && p.free.includes(d)) c *= 1.35;
  if (d === 0 && p.id === 'circo') c = h >= 18 ? 1 : h >= 15 ? Math.max(c, .7) : c;
  if (d === 0 && p.near === 'circo' && h >= 19) c = Math.max(c, .75);
  if (d === 1 && p.id === 'sanpietro' && h >= 9 && h < 13) c = 1;
  if (w.pp > 60 || w.pr > .3) c *= p.out > .6 ? .7 : p.out < .3 ? 1.15 : 1;
  return clamp(c, .03, 1);
}
function trafficOf(p, d, h, allowLive = true) {
  const lv = state.live[p.id];
  if (allowLive && lv && isNow() && Date.now() - lv.at < 10 * 60e3) return { v: lv.v, live: true };
  let t = interp(TRAFFIC[d], h) * (.45 + .55 * p.z);
  if (d === 0) {
    if ((p.id === 'caracalla' || p.id === 'circo' || p.id === 'aranci') && h >= 13 && h < 18) t = Math.max(t, .9);
    if ((p.id === 'circo' || p.near === 'circo') && h >= 18) t = Math.max(t, p.id === 'circo' ? 1 : .85);
  }
  return { v: clamp(t), live: false };
}

/* ---------- Punteggio ---------- */
function weights() {
  const w = { wx: .35, crowd: .45, traffic: .2 };
  state.prefs.forEach(k => { w[k] *= 1.9; });
  const s = w.wx + w.crowd + w.traffic;
  return { wx: w.wx / s, crowd: w.crowd / s, traffic: w.traffic / s };
}
function weatherComfort(p, w) {
  const temp = w.app >= 14 ? 1 : w.app >= 4 ? .55 + .45 * (w.app - 4) / 10 : clamp(.55 + (w.app - 4) * .035, .25, .55);
  const rain = Math.max(w.pp / 100, w.pr > .3 ? .8 : 0) * .7;
  const wind = clamp((w.wind - 25) / 25) * .2;
  const outdoor = clamp(temp * (1 - rain) - wind, .05, 1);
  return 1 - Math.max(p.out, .25) * (1 - outdoor);
}
function evalPlace(p, d, h) {
  const open = openAt(p, d, h), w = wxAt(d, h);
  const crowd = crowdOf(p, d, h), tr = trafficOf(p, d, h);
  const c = { wx: weatherComfort(p, w), crowd: 1 - Math.pow(crowd, 1.2) * .82, traffic: 1 - tr.v * .7 };
  const k = weights();
  const score = Math.round(100 * Math.exp(k.wx * Math.log(c.wx) + k.crowd * Math.log(c.crowd) + k.traffic * Math.log(c.traffic)));
  return { open, score, crowd, traffic: tr.v, trLive: tr.live, c, w };
}
const band = s => s >= 75 ? 'good' : s >= 60 ? 'ok' : s >= 45 ? 'warn' : 'bad';
const verdict = s => s >= 75 ? 'Ottimo momento' : s >= 60 ? 'Si sta bene' : s >= 45 ? 'Così così' : 'Meglio evitare';
const loadBand = v => v < .35 ? 'good' : v < .55 ? 'ok' : v < .75 ? 'warn' : 'bad';
const crowdWord = v => v < .25 ? 'quasi vuoto' : v < .45 ? 'tranquillo' : v < .65 ? 'vivace' : v < .85 ? 'affollato' : 'pienissimo';
const trafficWord = v => v < .25 ? 'scorrevole' : v < .5 ? 'regolare' : v < .75 ? 'rallentato' : 'bloccato';

function why(p, e) {
  const worst = Object.entries(e.c).sort((a, b) => a[1] - b[1])[0];
  if (worst[1] > .8) return 'Niente di storto: meteo, folla e strade sono dalla vostra.';
  if (worst[0] === 'crowd') return `Pesa soprattutto la folla: ${crowdWord(e.crowd)}.`;
  if (worst[0] === 'traffic') return `Pesa soprattutto arrivarci: traffico ${trafficWord(e.traffic)}.`;
  return `Pesa soprattutto il meteo: ${Math.round(e.w.app)}° percepiti, ${wxWord(e.w.code)}${e.w.pp >= 40 ? `, pioggia al ${Math.round(e.w.pp)}%` : ''}.`;
}
function bestSlots(p) {
  const all = [];
  DAYS.forEach((_, d) => { for (let h = 8; h <= 23; h++) if (openAt(p, d, h)) all.push({ d, h, s: evalPlace(p, d, h).score }); });
  all.sort((a, b) => b.s - a.s);
  const out = [];
  for (const s of all) { if (out.every(o => o.d !== s.d || Math.abs(o.h - s.h) >= 3)) out.push(s); if (out.length === 3) break; }
  return out;
}

/* ---------- Ricerca ---------- */
const STOP = new Set('a al alla alle allo ai in di il lo la le i gli un una per voglio vogliamo andare vorrei come si sta e da del della dei che vedere fare dove posso possiamo con ore h stare bene quanto oggi domani dopodomani mattina pranzo pomeriggio tramonto sera stasera cena notte mezzanotte giovedi venerdi sabato domenica adesso ora ristorante ristoranti trattoria trattorie mangiare pizzeria pizzerie'.split(' '));
function hay(p) { return norm([p.n, p.kw || '', ...p.t.map(t => TOPICS.find(x => x.id === t).label)].join(' ')); }
function parseQuery(q) {
  const s = norm(q), out = { tokens: [] };
  const today = nowSlot().d;
  if (/\bdopodomani\b/.test(s)) out.day = Math.min(3, today + 2);
  else if (/\bdomani\b/.test(s)) out.day = Math.min(3, today + 1);
  else if (/\boggi\b|\bstasera\b|\badesso\b/.test(s)) out.day = today;
  [['giovedi', 0], ['venerdi', 1], ['sabato', 2], ['domenica', 3]].forEach(([w, d]) => { if (s.includes(w)) out.day = d; });
  const m = s.match(/\b(?:alle|ore|h)\s*(\d{1,2})\b/);
  if (m) out.hour = +m[1] < 7 ? +m[1] + 24 : +m[1];
  else [['mezzanotte', 24], ['mattina', 10], ['pranzo', 13], ['pomeriggio', 16], ['tramonto', 16], ['aperitivo', 19], ['stasera', 20], ['sera', 20], ['cena', 20], ['notte', 23]].some(([w, h]) => s.includes(w) && ((out.hour = h), true));
  if (/\badesso\b/.test(s)) out.hour = nowSlot().h;
  if (/\b(cena|pranzo|ristorant[ei]|trattori[ae]|mangiare|pizzeri[ae])\b/.test(s)) out.topic = 'ristoranti';
  out.tokens = s.split(/[^a-z0-9]+/).filter(t => t.length > 1 && !STOP.has(t) && !/^\d+$/.test(t));
  return out;
}
const isSaved = p => state.saved.includes(p.id);
function matches(p) {
  if (state.topic === 'dafare') { if (!isSaved(p)) return false; }
  else {
    if (p.rec && !isSaved(p) && !state.topic && !state.tokens.length) return false; // i consigliati non affollano la mappa di base
    if (state.topic && !p.t.includes(state.topic)) return false;
  }
  if (!state.tokens.length) return true;
  const words = hay(p).split(/\s+/);
  return state.tokens.every(t => words.some(w => w.startsWith(t)));
}

/* ---------- Mappa ---------- */
const dark = matchMedia('(prefers-color-scheme: dark)');
// Una sola mappa a colori: al buio la scurisce un filtro, così il vetro ha sempre colore da lasciar passare.
const styleUrl = () => 'https://tiles.openfreemap.org/styles/liberty';
let map = null; const markers = {};
function initMap() {
  if (!window.maplibregl) { $('#map').innerHTML = '<p style="padding:120px 20px;color:var(--muted)">La mappa non si è caricata: serve la rete. L\u2019elenco funziona comunque.</p>'; return; }
  map = new maplibregl.Map({ container: 'map', style: styleUrl(), center: [12.4795, 41.8975], zoom: 13.4, minZoom: 11, maxBounds: [[12.36, 41.82], [12.6, 41.97]], attributionControl: false });
  const cr = document.createElement('div'); cr.className = 'credit';
  cr.innerHTML = 'Mappa © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://openfreemap.org">OpenFreeMap</a>';
  $('#map').appendChild(cr);
  PLACES.forEach(addMarker);
  placeBase();
  map.on('style.load', () => { syncTrafficLayer(); syncTransit(); });
  ['l-bus', 'l-tram', 'l-metro'].forEach(id => map.on('click', id, e => {
    const seen = new Set(), rows = e.features.map(f => f.properties).filter(p => !seen.has(p.k + p.ref) && seen.add(p.k + p.ref))
      .map(p => `<b>${p.k === 'metro' ? 'Metro' : p.k === 'tram' ? 'Tram' : 'Bus'} ${esc(p.ref)}</b><br>${esc(p.name)}`);
    new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(e.lngLat).setHTML(rows.slice(0, 5).join('<br>')).addTo(map);
  }));
  new ResizeObserver(() => map.resize()).observe($('#map'));
}
function addMarker(p) {
  if (!map || markers[p.id]) return;
  // MapLibre gestisce le classi del contenitore: lo stile va sull'elemento interno.
  const wrap = document.createElement('div'), el = document.createElement('div');
  wrap.className = 'mkw'; wrap.appendChild(el); el.className = 'mk'; wrap.setAttribute('role', 'button'); wrap.setAttribute('aria-label', p.n);
  wrap.addEventListener('click', ev => { ev.stopPropagation(); select(p.id); });
  markers[p.id] = { el, wrap, m: new maplibregl.Marker({ element: wrap }).setLngLat([p.lon, p.lat]).addTo(map) };
}

/* ---------- Da fare e posti aggiunti da voi ---------- */
function toggleSaved(id) { state.saved = state.saved.includes(id) ? state.saved.filter(x => x !== id) : [...state.saved, id]; store.set('saved', state.saved); render(); }
function removeCustom(id) {
  const i = PLACES.findIndex(p => p.id === id && p.custom); if (i < 0) return;
  PLACES.splice(i, 1); if (markers[id]) { markers[id].m.remove(); delete markers[id]; }
  state.saved = state.saved.filter(x => x !== id); store.set('saved', state.saved);
  store.set('custom', PLACES.filter(p => p.custom)); state.sel = null; render();
}
// Da OpenStreetMap a un posto dell'app: tipo, temi e quanto si sta all'aperto.
function fromOsm(f) {
  const p = f.properties, k = p.osm_key, v = p.osm_value, [lon, lat] = f.geometry.coordinates;
  let kind = 'sight', t = [], out = .5;
  if (k === 'tourism' && /museum|gallery/.test(v) || v === 'arts_centre' || v === 'theatre' || v === 'cinema') { t = ['arte', 'coperto']; out = .1; }
  else if (v === 'place_of_worship') { t = ['chiese', 'coperto']; out = .1; }
  else if (k === 'historic' || v === 'attraction' || v === 'archaeological_site') { t = ['antica']; out = .8; }
  else if (/restaurant|fast_food|food_court/.test(v)) { kind = 'cibo'; t = ['cibo', 'ristoranti']; out = 0; }
  else if (/cafe|ice_cream|bakery|pastry/.test(v)) { kind = 'caffe'; t = ['caffe']; out = .1; }
  else if (/bar|pub|nightclub/.test(v)) { kind = 'serata'; t = ['sera']; out = .2; }
  else if (k === 'leisure' || v === 'viewpoint' || k === 'natural') { kind = 'vista'; t = [v === 'viewpoint' ? 'viste' : 'passeggiate']; out = 1; }
  else if (k === 'shop') { kind = 'shopping'; t = ['shopping']; out = .2; }
  const addr = [p.street, p.housenumber].filter(Boolean).join(' ');
  return { id: 'c' + p.osm_type + p.osm_id, n: p.name, t, kind, lat: +lat.toFixed(5), lon: +lon.toFixed(5), pop: .4, out, z: .6, dur: 60, v: 1, custom: 1, kw: v || '',
    note: `${addr ? addr + '. ' : ''}Aggiunto da voi: orari non noti, quindi risulta sempre aperto. Folla e traffico sono stime generiche.` };
}
const GEO_SKIP = new Set(['highway', 'railway', 'public_transport', 'place', 'boundary', 'landuse', 'waterway']);
async function geoQuery(q) {
  const r = await fetch('https://photon.komoot.io/api/?limit=12&bbox=12.36,41.82,12.60,41.97&q=' + encodeURIComponent(q));
  if (!r.ok) throw new Error(r.status);
  const seen = new Set();
  return (await r.json()).features.filter(f => f.properties.name && !GEO_SKIP.has(f.properties.osm_key) && !seen.has(f.properties.name + f.properties.street) && seen.add(f.properties.name + f.properties.street)).slice(0, 6);
}
async function geoSearch() {
  const q = state.tokens.join(' '); if (!q) return;
  state.geo = { q, busy: true, items: [] }; renderContent();
  try {
    let items = await geoQuery(q);
    // Nessun risultato: riprova raddoppiando una consonante alla volta (maxi -> maxxi), l'errore più comune.
    if (!items.length) {
      const vars = [];
      state.tokens.forEach((t, ti) => { if (t.length >= 3 && t.length <= 8) [...t].forEach((c, ci) => { if (!/[aeiou]/.test(c) && t[ci + 1] !== c && t[ci - 1] !== c) vars.push(state.tokens.map((x, xi) => xi === ti ? t.slice(0, ci + 1) + c + t.slice(ci + 1) : x).join(' ')); }); });
      for (const v of vars.slice(0, 8)) { items = await geoQuery(v); if (items.length) break; }
    }
    if (state.geo && state.geo.q === q) state.geo = { q, items };
  } catch { state.geo = { q, items: [], err: 'Ricerca non riuscita: controlla la rete e riprova.' }; }
  renderContent();
}
// Aggiunge un posto vostro alla mappa e a Da fare; se c'è già un posto lì con lo stesso nome usa quello.
function addCustom(p) {
  const near = PLACES.find(x => meters(x.lat, x.lon, p.lat, p.lon) < 40 && norm(x.n).includes(norm(p.n).split(' ')[0]));
  const target = near || p;
  if (!near) { PLACES.push(p); store.set('custom', PLACES.filter(x => x.custom)); addMarker(p); }
  if (!state.saved.includes(target.id)) { state.saved.push(target.id); store.set('saved', state.saved); }
  state.geo = null; state.tokens = []; state.query = ''; $('#q').value = ''; select(target.id);
  toast(`${target.n}: aggiunto a Da fare`, 'Annulla', () => near ? toggleSaved(target.id) : removeCustom(target.id));
}
function addFromGeo(i) { const f = state.geo && state.geo.items[i]; if (f) addCustom(fromOsm(f)); }
const inRome = (lat, lon) => lat > 41.82 && lat < 41.97 && lon > 12.36 && lon < 12.6;
// Un punto qualsiasi: posizione, coordinate o tocco lungo sulla mappa. Il nome viene dalla via più vicina.
async function addPoint(lat, lon, name) {
  if (!inRome(lat, lon)) return toast('Questo punto è fuori dalla mappa di Roma.');
  let addr = '';
  try {
    const r = await fetch(`https://photon.komoot.io/reverse?limit=1&lat=${lat}&lon=${lon}`), f = r.ok && (await r.json()).features[0];
    if (f) { const q = f.properties; addr = [q.street || q.name, q.housenumber].filter(Boolean).join(' '); }
  } catch {}
  addCustom({ id: 'cP' + Math.round(lat * 1e5) + '_' + Math.round(lon * 1e5), n: name || (addr ? 'Punto in ' + addr : 'Punto salvato'), t: [], kind: 'sight', lat: +(+lat).toFixed(5), lon: +(+lon).toFixed(5), pop: .4, out: .6, z: .6, dur: 60, v: 1, custom: 1, kw: '',
    note: `${addr ? addr + '. ' : ''}Aggiunto da voi: orari non noti, quindi risulta sempre aperto. Folla e traffico sono stime generiche.` });
}
// Link di Google Maps o Apple Mappe: nome e coordinate si leggono dal link; quello breve va prima aperto.
const LINK_RE = /https?:\/\/\S*(goo\.gl|google\.[a-z.]+\/maps|maps\.google|maps\.apple|g\.co\/kgs)\S*/i;
function parseMapUrl(u) {
  let s = u; try { s = decodeURIComponent(u); } catch {}
  const c = s.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || s.match(/[?&](?:ll|sll|center|destination|daddr|q|query)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || s.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  const n = s.match(/\/maps\/place\/([^/@?]+)/) || s.match(/[?&](?:q|query)=([^&]*[a-zA-Z][^&]*)/);
  return { lat: c ? +c[1] : null, lon: c ? +c[2] : null, text: n ? n[1].replace(/\+/g, ' ').trim() : '' };
}
async function addFromLink(url) {
  toast('Leggo il link…');
  try {
    let info = parseMapUrl(url);
    if (info.lat == null && !info.text) { // link breve: serve aprirlo per sapere dove porta
      const r = await fetch('https://r.jina.ai/' + url.split('?')[0]); if (!r.ok) throw 0;
      const body = await r.text(), m = body.match(/https?:\/\/(?:www\.)?(?:maps\.)?google\.[a-z.]+\/?(?:maps)?[^\s"')\]]*/g) || [];
      for (const cand of m) { info = parseMapUrl(cand); if (info.lat != null || info.text) break; }
    }
    const [name, ...rest] = info.text.split(',').map(x => x.trim()).filter(Boolean);
    if (name) { // prima il posto vero su OpenStreetMap, così ha il tipo giusto
      const street = (rest[0] || '').replace(/\d+.*$/, '').trim();
      let items = await geoQuery([name, street].filter(Boolean).join(' ')); if (!items.length && street) items = await geoQuery(name);
      const hit = items.find(f => info.lat == null || meters(info.lat, info.lon, f.geometry.coordinates[1], f.geometry.coordinates[0]) < 300);
      if (hit) return addCustom(fromOsm(hit));
    }
    if (info.lat != null) return addPoint(info.lat, info.lon, name);
    if (rest.length) { // solo indirizzo: lo cerco com'è
      const r = await fetch('https://photon.komoot.io/api/?limit=1&bbox=12.36,41.82,12.60,41.97&q=' + encodeURIComponent(rest.slice(0, 2).join(' '))), f = r.ok && (await r.json()).features[0];
      if (f) return addPoint(f.geometry.coordinates[1], f.geometry.coordinates[0], name);
    }
    toast(name ? `Non trovo «${name}» a Roma: prova a cercarlo per nome.` : 'Non riesco a leggere questo link: prova a cercare il posto per nome.');
  } catch { toast('Non riesco ad aprire il link: controlla la rete o cerca il posto per nome.'); }
}
function saveHere() {
  if (!navigator.geolocation) return toast('Posizione non disponibile su questo dispositivo.');
  toast('Cerco la tua posizione…');
  navigator.geolocation.getCurrentPosition(pos => addPoint(pos.coords.latitude, pos.coords.longitude), () => toast('Posizione non disponibile: consenti l\u2019accesso alla posizione.'), { enableHighAccuracy: true, timeout: 10000 });
}

let baseMarker = null;
function placeBase() {
  if (!map) return;
  if (baseMarker) { baseMarker.remove(); baseMarker = null; }
  if (!BASE) return;
  const be = document.createElement('div'); be.className = 'basemk'; be.setAttribute('role', 'button'); be.setAttribute('aria-label', 'La base: ' + BASE.n);
  be.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 11l9-7 9 7v9h-6v-6H9v6H3z" fill="currentColor"/></svg>';
  const popup = new maplibregl.Popup({ offset: 22, maxWidth: '260px' }).setHTML(baseCard());
  be.addEventListener('click', ev => { ev.stopPropagation(); popup.isOpen() ? popup.remove() : popup.setLngLat([BASE.lon, BASE.lat]).addTo(map); });
  baseMarker = new maplibregl.Marker({ element: be }).setLngLat([BASE.lon, BASE.lat]).addTo(map);
}
function baseCard() {
  return `<b>${esc(BASE.n)}</b>${BASE.addr ? '<br>' + esc(BASE.addr) : ''}${BASE.checkin ? '<br>Check-in ' + esc(BASE.checkin) : ''}${BASE.checkout ? '<br>Check-out ' + esc(BASE.checkout) : ''}<br><a class="lk" href="https://maps.apple.com/?daddr=${BASE.lat},${BASE.lon}&dirflg=w" target="_blank" rel="noopener">Portami alla base</a>`;
}
function syncTrafficLayer() {
  if (!map || !map.isStyleLoaded()) return;
  const want = state.key && state.mode === 'traffic';
  if (map.getLayer('tt')) map.removeLayer('tt');
  if (map.getSource('tt')) map.removeSource('tt');
  if (!want) return;
  map.addSource('tt', { type: 'raster', tileSize: 256, tiles: [`https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?tileSize=256&key=${encodeURIComponent(state.key)}`], attribution: '© TomTom' });
  const firstSymbol = map.getStyle().layers.find(l => l.type === 'symbol');
  map.addLayer({ id: 'tt', type: 'raster', source: 'tt', paint: { 'raster-opacity': .85 } }, firstSymbol && firstSymbol.id);
}
function syncTransit() {
  if (!map || !map.isStyleLoaded() || typeof TRANSIT === 'undefined') return;
  if (!map.getSource('transit')) {
    const sym = map.getStyle().layers.find(l => l.type === 'symbol' && l.layout && l.layout['text-font']);
    const font = sym ? sym.layout['text-font'] : ['Noto Sans Regular'], before = sym && sym.id;
    const ink = '#1A2230', halo = '#FFFFFF';
    map.addSource('transit', { type: 'geojson', data: TRANSIT.lines });
    map.addSource('stations', { type: 'geojson', data: { type: 'FeatureCollection', features: TRANSIT.stations.map(s => ({ type: 'Feature', properties: { n: s.n, l: s.l }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })) } });
    map.addSource('taxi', { type: 'geojson', data: { type: 'FeatureCollection', features: TRANSIT.taxi.map(s => ({ type: 'Feature', properties: { n: s.n }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })) } });
    const line = (id, k, w, op) => map.addLayer({ id, type: 'line', source: 'transit', filter: ['==', ['get', 'k'], k], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 11, w * .5, 16, w * 1.6], 'line-opacity': op } }, before);
    line('l-bus', 'bus', 2, .7); line('l-tram', 'tram', 2.6, .85); line('l-metro', 'metro', 4.2, .95);
    const lbl = (id, k) => map.addLayer({ id, type: 'symbol', source: 'transit', filter: ['==', ['get', 'k'], k], minzoom: 13.5, layout: { 'symbol-placement': 'line', 'symbol-spacing': 260, 'text-field': ['get', 'ref'], 'text-font': font, 'text-size': 11 }, paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 2 } });
    lbl('t-bus', 'bus'); lbl('t-tram', 'tram');
    map.addLayer({ id: 's-metro', type: 'circle', source: 'stations', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 2.5, 15, 6], 'circle-color': halo, 'circle-stroke-width': 2.5, 'circle-stroke-color': ['match', ['get', 'l'], 'A', '#F58220', 'B', '#0072BC', 'C', '#00A651', ink] } });
    map.addLayer({ id: 't-metro', type: 'symbol', source: 'stations', minzoom: 12.5, layout: { 'text-field': ['concat', 'M ', ['get', 'n']], 'text-font': font, 'text-size': 11.5, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 2 } });
    map.addLayer({ id: 's-taxi', type: 'circle', source: 'taxi', paint: { 'circle-radius': 6, 'circle-color': '#F2C230', 'circle-stroke-width': 1.5, 'circle-stroke-color': '#1A2230' } });
    map.addLayer({ id: 't-taxi', type: 'symbol', source: 'taxi', minzoom: 14, layout: { 'text-field': 'TAXI', 'text-font': font, 'text-size': 10, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 2 } });
  }
  const vis = { 'l-bus': 'bus', 't-bus': 'bus', 'l-tram': 'tram', 't-tram': 'tram', 'l-metro': 'metro', 's-metro': 'metro', 't-metro': 'metro', 's-taxi': 'taxi', 't-taxi': 'taxi' };
  Object.entries(vis).forEach(([id, k]) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', state.layers[k] ? 'visible' : 'none'));
}
async function fetchLiveTraffic(p) {
  if (!state.key || !isNow()) return;
  const lv = state.live[p.id];
  if (lv && Date.now() - lv.at < 5 * 60e3) return;
  try {
    const r = await fetch(`https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/14/json?point=${p.lat},${p.lon}&unit=KMPH&key=${encodeURIComponent(state.key)}`);
    if (!r.ok) throw new Error(r.status);
    const f = (await r.json()).flowSegmentData;
    const v = f.roadClosure ? 1 : clamp(1 - f.currentSpeed / f.freeFlowSpeed);
    state.live[p.id] = { v: clamp(v * 1.4), at: Date.now() };
    render();
  } catch { /* chiave errata o rete assente: resta la stima */ }
}

/* ---------- Disegno ---------- */
function renderMarkers() {
  if (!map) return;
  const filtering = !!(state.topic || state.tokens.length);
  PLACES.forEach(p => {
    const e = evalPlace(p, state.day, state.hour), { el, wrap } = markers[p.id], hit = matches(p), sel = state.sel === p.id, fav = isSaved(p);
    // Con un filtro acceso gli altri posti spariscono; i salvati restano come stellina.
    if (!hit && !sel && (p.rec || filtering) && !fav) { wrap.style.display = 'none'; return; }
    wrap.style.display = '';
    let cls = 'mk', txt = '';
    if (!hit && !sel) cls += ' dot';
    else if (!e.open) cls += ' b-closed';
    else if (state.mode === 'score') { cls += ' b-' + band(e.score); txt = e.score; }
    else { const v = state.mode === 'crowd' ? e.crowd : e.traffic; cls += ' b-' + loadBand(v); txt = Math.round(v * 100); }
    if (sel) cls += ' sel';
    if (fav) cls += ' fav';
    el.className = cls; el.textContent = txt;
    if (sel) { const l = document.createElement('span'); l.className = 'lbl'; l.textContent = p.n; el.appendChild(l); }
    wrap.style.zIndex = sel ? 300 : hit ? (e.open ? 100 + e.score : 50) : 10;
  });
}
// Metri in linea d'aria; a piedi si conta il 30% in più a 78 m al minuto.
function meters(lat1, lon1, lat2, lon2) { return Math.hypot((lon1 - lon2) * 82900, (lat1 - lat2) * 111200); }
const toMin = m => Math.max(1, Math.round(m * 1.3 / 78));
function walkMin(p) { const o = state.pos || (BASE && [BASE.lat, BASE.lon]); if (!o) return null; return toMin(meters(o[0], o[1], p.lat, p.lon)); }
const walkFrom = () => state.pos ? 'da te' : 'dalla base';
function segDist(p, a, b) { // distanza in metri del punto dal segmento a-b (coordinate [lon, lat])
  const ax = (a[0] - p.lon) * 82900, ay = (a[1] - p.lat) * 111200, bx = (b[0] - p.lon) * 82900, by = (b[1] - p.lat) * 111200;
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? clamp(-(ax * dx + ay * dy) / L) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
const nearCache = {};
function nearTransit(p) {
  if (nearCache[p.id]) return nearCache[p.id];
  const T = window.TRANSIT || (typeof TRANSIT !== 'undefined' ? TRANSIT : null);
  if (!T) return (nearCache[p.id] = { st: null, lines: [] });
  const st = T.stations.map(s => ({ s, m: meters(p.lat, p.lon, s.lat, s.lon) })).sort((x, y) => x.m - y.m)[0];
  const lines = T.lines.features.filter(f => f.properties.k !== 'metro' && f.geometry.coordinates.some(l => l.some((pt, i) => i && segDist(p, l[i - 1], pt) < 300)))
    .map(f => f.properties).sort((x, y) => (x.k === 'tram' ? 0 : 1) - (y.k === 'tram' ? 0 : 1) || String(x.ref).localeCompare(String(y.ref), 'it', { numeric: true }));
  return (nearCache[p.id] = { st, lines });
}
const METRO_COL = { A: '#F58220', B: '#0072BC', C: '#00A651' };
function transitHtml(p) {
  const n = nearTransit(p); if (!n.st && !n.lines.length) return '';
  const st = n.st ? `<b>Metro:</b> ${esc(n.st.s.n)} ${[...n.st.s.l].map(l => `<span class="ln" style="background:${METRO_COL[l]}">${l}</span>`).join('')} a ${toMin(n.st.m)} min a piedi` : '';
  const ln = n.lines.length ? `<br><b>Passano vicino:</b> ${n.lines.map(l => `<span class="ln" style="background:${l.color}" title="${esc(l.name)}">${esc(l.ref)}</span>`).join('')}` : '';
  return `<p class="lines">${st}${ln}</p>`;
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function renderList() {
  const d = state.day, h = state.hour;
  const rows = PLACES.filter(matches).map(p => ({ p, e: evalPlace(p, d, h), wm: walkMin(p) }));
  const dafare = state.topic === 'dafare';
  if (dafare) rows.forEach(r => { r.slot = bestSlots(r.p)[0] || null; });
  const key = r => state.mode === 'score' ? r.e.score : state.mode === 'crowd' ? -r.e.crowd : -r.e.traffic;
  if (dafare) rows.sort((a, b) => (a.slot ? a.slot.d * 100 + a.slot.h : 999) - (b.slot ? b.slot.d * 100 + b.slot.h : 999));
  else if (state.sort === 'near' && rows.some(r => r.wm != null)) rows.sort((a, b) => a.wm - b.wm);
  else rows.sort((a, b) => key(b) - key(a));
  const open = dafare ? rows : rows.filter(r => r.e.open), closed = dafare ? [] : rows.filter(r => !r.e.open);
  const what = state.tokens.length ? `«${esc(state.tokens.join(' '))}»` : state.topic ? esc(TOPICS.find(t => t.id === state.topic).label.replace('★ ', '')) : 'tutto il centro';
  const canNear = rows.some(r => r.wm != null);
  let html = `<div class="listhead"><p class="answer"><b>${DAYS[d].short} · ${fmtH(h)}</b> · ${rows.length} ${rows.length === 1 ? 'posto' : 'posti'} · ${what}</p>${dafare || !canNear ? '' : `<div class="seg mini" id="sort"><button data-sort="best" aria-pressed="${state.sort !== 'near'}">Migliori</button><button data-sort="near" aria-pressed="${state.sort === 'near'}">Vicini</button></div>`}</div>`;
  const rowHtml = ({ p, e, wm, slot }) => {
    let b, txt;
    if (!e.open && !dafare) { b = 'closed'; txt = '–'; }
    else if (state.mode === 'score' || dafare) { b = e.open ? band(e.score) : 'closed'; txt = e.open ? e.score : '–'; }
    else { const v = state.mode === 'crowd' ? e.crowd : e.traffic; b = loadBand(v); txt = Math.round(v * 100); }
    const iv = intervals(p, d), cur = iv && iv.find(([a, z]) => h >= a && h < z), next = iv && iv.find(([a]) => a > h);
    const when = e.open ? (cur && cur[1] - h <= 2 ? `chiude alle ${fmtHM(cur[1])}` : null) : next ? `apre alle ${fmtHM(next[0])}` : 'chiuso oggi';
    const sub = [e.open ? crowdWord(e.crowd) : null, when, wm != null ? `${wm} min ${walkFrom()}` : null].filter(Boolean).join(' · ');
    const chip = slot ? `<button class="slot" data-d="${slot.d}" data-h="${slot.h}" aria-label="Vai al momento migliore">${DAYS[slot.d].short} ${fmtH(slot.h)}<b>${slot.s}%</b></button>` : '';
    return `<li><button class="row" data-id="${p.id}"><span class="pct b-${b}">${txt}</span><span class="rt"><span class="nm">${isSaved(p) && !dafare ? '★ ' : ''}${esc(p.n)}</span><span class="sub">${esc(sub)}</span></span></button>${chip}</li>`;
  };
  if (!rows.length) html += dafare && !state.tokens.length ? '<p class="empty">La lista è vuota. Apri un posto e tocca «Salva in Da fare», oppure cerca qui sopra un posto nuovo.</p>' : '<p class="empty">Nessun posto tra quelli già in mappa.</p>';
  if (dafare && rows.length) html += '<p class="hint">In ordine di tempo: accanto a ogni posto il suo momento migliore. Toccalo per andarci.</p>';
  html += '<ul class="list">' + open.map(rowHtml).join('') + '</ul>';
  if (closed.length) html += `<h3>Chiusi alle ${fmtH(h)}</h3><ul class="list">${closed.map(rowHtml).join('')}</ul>`;
  if (state.tokens.length) {
    const g = state.geo && state.geo.q === state.tokens.join(' ') ? state.geo : null;
    html += '<h3>In tutta Roma</h3>';
    if (!g) html += `<button class="ghost" id="geo-go">Cerca «${esc(state.tokens.join(' '))}» in tutta Roma</button>`;
    else if (g.busy) html += '<div class="skel"></div><div class="skel"></div>';
    else if (g.err) html += `<p class="empty">${esc(g.err)}</p>`;
    else if (!g.items.length) html += '<p class="empty">Nessun risultato. Prova con il nome esatto, per esempio «MAXXI».</p>';
    else html += '<ul class="list">' + g.items.map((f, i) => { const p = f.properties; return `<li><button class="row georow" data-i="${i}"><span class="pct plus">+</span><span class="rt"><span class="nm">${esc(p.name)}</span><span class="sub">${esc([[p.street, p.housenumber].filter(Boolean).join(' '), p.district].filter(Boolean).join(' · ') || 'Roma')} · aggiungi a mappa e Da fare</span></span></button></li>`; }).join('') + '</ul>';
  }
  if (!state.tokens.length) html += `<details class="adv"><summary>Da sapere per ${DAYS[d].long}</summary><ul>${ADVISORIES[d].map(a => `<li>${esc(a)}</li>`).join('')}</ul></details>`;
  $('#content').innerHTML = html;
}

function renderDetail(p) {
  const d = state.day, h = state.hour, e = evalPlace(p, d, h);
  const b = e.open ? band(e.score) : 'closed';
  const bar = (label, comfort, val, badge) => `<div class="bar"><span>${label} ${badge}</span><span class="track"><span class="fill b-${band(Math.round(comfort * 100))}" style="width:${Math.round(comfort * 100)}%"></span></span><span class="val">${val}</span></div>`;
  const live = '<span class="badge">live</span>', est = '<span class="badge est">stima</span>';
  const hrs = []; for (let x = 7; x <= 26; x++) hrs.push(x);
  const spark = hrs.map(x => { const ev = evalPlace(p, d, x); return ev.open ? `<button class="b-${band(ev.score)}${x === h ? ' cur' : ''}" data-h="${x}" style="height:${Math.max(8, ev.score)}%" aria-label="Ore ${fmtH(x)}: ${ev.score}%"></button>` : `<button class="off${x === h ? ' cur' : ''}" data-h="${x}" style="height:100%" aria-label="Ore ${fmtH(x)}: chiuso"></button>`; }).join('');
  const best = bestSlots(p).map(s => `<button data-d="${s.d}" data-h="${s.h}">${DAYS[s.d].short} · ${fmtH(s.h)} <b>${s.s}%</b></button>`).join('');
  const free = p.free && p.free.includes(d) ? '<span class="tag free">gratis oggi</span>' : '';
  const wm = walkMin(p);
  $('#content').innerHTML = `<div class="detail">
    <button class="back" id="back">‹ Elenco</button>
    <h2>${esc(p.n)}</h2>
    <div class="hero">
      <div class="big c-${b}">${e.open ? e.score + '<small>%</small>' : '<small>chiuso</small>'}</div>
      <div><div class="verdict">${e.open ? verdict(e.score) : 'Chiuso a quest\u2019ora'}</div>
      <div class="why">${DAYS[d].short}, ore ${fmtH(h)}. ${e.open ? esc(why(p, e)) : 'Qui sotto i momenti migliori in cui è aperto.'}</div></div>
    </div>
    <div class="actions">
      <button id="save-btn" class="${isSaved(p) ? 'on' : 'primary'}">${isSaved(p) ? '★ In Da fare' : '☆ Salva in Da fare'}</button>
      <a class="${isSaved(p) ? 'primary' : ''}" href="https://maps.apple.com/?daddr=${p.lat},${p.lon}&dirflg=w" target="_blank" rel="noopener">Portami lì</a>
    </div>
    <p class="status"><b>${DAYS[d].short}:</b> ${hoursText(p, d)}${p.v ? '<span class="tag">verifica</span>' : ''}${free}${p.pr ? `<span class="tag">${p.pr}</span>` : ''}${p.mine ? '<span class="tag free">scelto da voi</span>' : ''} · visita ~${p.dur} min${wm != null ? ` · ${wm} min a piedi ${walkFrom()}` : ''}</p>
    ${transitHtml(p)}
    <h3>Come cambia ${DAYS[d].long}</h3>
    <div class="spark">${spark}</div>
    <div class="sparkaxis"><span>07</span><span>12</span><span>17</span><span>22</span><span>02</span></div>
    <h3>I momenti migliori nei 4 giorni</h3>
    <div class="best">${best || '<span class="sub">Nessuna fascia aperta trovata.</span>'}</div>
    <h3>Perché questo numero</h3>
    <div class="bars">
      ${bar('Meteo', e.c.wx, `${Math.round(e.w.t)}° ${wxWord(e.w.code)}, pioggia ${Math.round(e.w.pp)}%`, e.w.est || !state.wxLive ? est : live)}
      ${bar('Folla', e.c.crowd, crowdWord(e.crowd), est)}
      ${bar('Arrivarci', e.c.traffic, `traffico ${trafficWord(e.traffic)}`, e.trLive ? live : est)}
    </div>
    <p class="note">${esc(p.note)}</p>
    <div class="actions">
      <button id="open-waze">Traffico live qui</button>
      ${BASE ? `<a href="https://maps.apple.com/?saddr=${p.lat},${p.lon}&daddr=${BASE.lat},${BASE.lon}&dirflg=w" target="_blank" rel="noopener">Da qui alla base</a>` : ''}
      ${p.custom ? '<button id="rm-custom">Togli dalla mappa</button>' : ''}
    </div>
  </div>`;
  fetchLiveTraffic(p);
}
function renderContent() { const p = PLACES.find(x => x.id === state.sel); p ? renderDetail(p) : renderList(); }
let lastTopic;
function renderChrome() {
  $('#days').innerHTML = DAYS.map((d, i) => `<button data-d="${i}" aria-pressed="${i === state.day}">${d.short}</button>`).join('');
  $('#hour').value = state.hour; $('#hour').style.setProperty('--p', (state.hour - 7) / 19 * 100 + '%'); $('#hourlabel').textContent = fmtH(state.hour);
  $('#btn-now').setAttribute('aria-pressed', isNow());
  const w = wxAt(state.day, state.hour);
  $('#wx').textContent = `${Math.round(w.t)}° ${wxWord(w.code)}${w.pp >= 30 ? ' · ' + Math.round(w.pp) + '%' : ''}`;
  document.querySelectorAll('#modes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === state.mode));
  document.querySelectorAll('#topics button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.t === state.topic); if (b.dataset.t === 'dafare') b.textContent = `★ Da fare${state.saved.length ? ' · ' + state.saved.length : ''}`; });
  if (lastTopic !== state.topic) { lastTopic = state.topic; const act = $('#topics button[aria-pressed="true"]'); if (act) act.scrollIntoView({ inline: 'center', block: 'nearest' }); }
  document.querySelectorAll('#layers button').forEach(b => b.setAttribute('aria-checked', !!state.layers[b.dataset.layer]));
  document.querySelectorAll('#prefs button').forEach(b => b.setAttribute('aria-pressed', state.prefs.includes(b.dataset.pref)));
  $('#lens').hidden = state.mode === 'score'; $('#lens-text').textContent = 'Sui segnaposto: ' + (state.mode === 'crowd' ? 'folla' : 'traffico');
  $('#src-wx').textContent = state.wxLive ? 'live' : 'stima'; $('#src-wx').className = 'badge' + (state.wxLive ? '' : ' est');
  $('#src-tr').textContent = state.key ? 'live con chiave' : 'stima'; $('#src-tr').className = 'badge' + (state.key ? '' : ' est');
}
function render() { renderChrome(); renderMarkers(); renderContent(); }

/* ---------- Azioni ---------- */
const wide = matchMedia('(min-width: 700px)');
// La mappa tiene il centro nella parte libera: fuori dal pannello, dal foglio e dalla barra del tempo.
function mapPadding() {
  if (wide.matches) return { top: 20, bottom: $('#timebar').offsetHeight + 36, left: Math.round($('#sheet').getBoundingClientRect().right) + 12, right: 70 };
  return { top: Math.round($('#top').getBoundingClientRect().bottom) + 8, bottom: Math.min($('#sheet').offsetHeight, Math.round(innerHeight * .55)), left: 0, right: 0 };
}
const SHEET = ['peek', 'half', 'full'];
function setSheet(s) {
  const sheet = $('#sheet'); if (sheet.dataset.state === s) return;
  sheet.dataset.state = s; document.body.dataset.sheet = s;
  setTimeout(() => map && map.easeTo({ padding: mapPadding(), duration: 250 }), 320);
}
function select(id) {
  state.sel = id; render();
  if (id) {
    if ($('#sheet').dataset.state === 'peek') setSheet('half');
    $('#content').scrollTop = 0;
    const p = PLACES.find(x => x.id === id);
    if (map) setTimeout(() => map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 14.5), padding: mapPadding() }), wide.matches ? 0 : 280);
  }
}
let geoTimer;
function applyQuery(q) {
  const link = q.match(LINK_RE), xy = !link && q.trim().match(/^(-?\d{1,2}[.,]\d{3,})\s*[,; ]\s*(-?\d{1,2}[.,]\d{3,})$/);
  if (link || xy) { $('#q').value = ''; $('#q').blur(); state.tokens = []; state.query = ''; return link ? addFromLink(link[0]) : addPoint(+xy[1].replace(',', '.'), +xy[2].replace(',', '.')); }
  const r = parseQuery(q); state.query = q; state.tokens = r.tokens;
  if (r.day != null) state.day = r.day;
  if (r.hour != null) state.hour = clamp(r.hour, 7, 26);
  if (r.topic) state.topic = r.topic; else if (r.tokens.length) state.topic = null; // la ricerca vale su tutto, non solo sul tema acceso
  const hits = PLACES.filter(matches);
  const exact = hits.find(p => norm(p.n) === r.tokens.join(' ')) || (hits.length === 1 && r.tokens.length ? hits[0] : null);
  state.sel = null; clearTimeout(geoTimer);
  if (exact) return select(exact.id);
  render();
  if (r.tokens.length && !hits.length) geoTimer = setTimeout(geoSearch, 600); // niente in mappa: cerca da solo in tutta Roma
}
function openWaze(lat, lon) {
  $('#waze-frame').src = `https://embed.waze.com/iframe?zoom=15&lat=${lat}&lon=${lon}&ct=livemap`;
  $('#waze').showModal();
}
let toastTimer;
function toast(text, action, fn) {
  const t = $('#toast'); t.innerHTML = `<span>${esc(text)}</span>${action ? `<button>${esc(action)}</button>` : ''}`; t.hidden = false;
  const b = t.querySelector('button'); if (b) b.onclick = () => { t.hidden = true; fn(); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
}
let meMarker = null, watching = false;
function locate() {
  if (!navigator.geolocation) return toast('Posizione non disponibile su questo dispositivo.');
  const ok = pos => {
    state.pos = [pos.coords.latitude, pos.coords.longitude];
    if (map) { if (!meMarker) { const el = document.createElement('div'); el.className = 'me'; meMarker = new maplibregl.Marker({ element: el }).setLngLat([state.pos[1], state.pos[0]]).addTo(map); } else meMarker.setLngLat([state.pos[1], state.pos[0]]); }
    renderContent();
  };
  navigator.geolocation.getCurrentPosition(pos => { ok(pos); if (map) map.easeTo({ center: [state.pos[1], state.pos[0]], zoom: Math.max(map.getZoom(), 15), padding: mapPadding() }); if (!watching) { watching = true; navigator.geolocation.watchPosition(ok, () => {}, { enableHighAccuracy: true }); } },
    () => toast(BASE ? 'Posizione non disponibile: le distanze restano dalla base.' : 'Posizione non disponibile: consenti l\u2019accesso alla posizione.'), { enableHighAccuracy: true, timeout: 10000 });
}

function infoHtml() {
  const tel = rows => `<div class="tel">${rows.map(([n, t]) => `<a href="tel:${t}"><b>${t.length > 3 ? t.slice(0, 2) + ' ' + t.slice(2) : t}</b>${esc(n)}</a>`).join('')}</div>`;
  const ul = rows => `<ul>${rows.map(r => `<li>${esc(r)}</li>`).join('')}</ul>`;
  return `<section><h3>La base</h3><div class="basecard">${BASE ? baseCard() : 'Non impostata. Incolla la riga della base nelle impostazioni: resta solo su questo dispositivo.'}</div></section>
  <section><h3>Taxi</h3>${tel(INFO.taxi)}${ul(INFO.taxiNotes)}</section>
  <section><h3>Emergenze e numeri utili</h3>${tel(INFO.sos)}<p>${esc(INFO.hospitals)}</p></section>
  <section><h3>Metro, bus e tram</h3>${ul(INFO.transit)}
  <p>Dal bottone dei livelli sulla mappa puoi accendere metro, tram, le linee bus principali e i posteggi taxi. Tocca una linea per sapere qual è.</p>
  <p>${INFO.links.map(([n, u]) => `<a class="lk" href="${u}" target="_blank" rel="noopener">${esc(n)}</a>`).join(' · ')}</p>
  <p class="fine">Linee, fermate e posteggi da OpenStreetMap. Numeri e prezzi raccolti il 31 dicembre 2026.</p></section>`;
}

// Duo aperto: la barra del tempo galleggia sulla mappa. Duo chiuso: è l'intestazione del foglio.
function placeTimebar() { const tb = $('#timebar'); if (wide.matches) $('#app').appendChild(tb); else $('#sheet').insertBefore(tb, $('#content')); }

function wire() {
  $('#topics').innerHTML = TOPICS.map(t => `<button data-t="${t.id}" aria-pressed="false">${t.label}</button>`).join('');
  $('#topics').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; state.topic = state.topic === b.dataset.t ? null : b.dataset.t; state.sel = null; if (state.tokens.length) { state.tokens = []; state.query = ''; $('#q').value = ''; } render(); });
  $('#days').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { state.day = +b.dataset.d; render(); } });
  $('#hour').addEventListener('input', e => { state.hour = +e.target.value; render(); });
  $('#btn-now').addEventListener('click', () => { const n = nowSlot(); if (!n.inRange) toast('Oggi è fuori dai quattro giorni del viaggio.'); state.day = n.d; state.hour = n.h; render(); });
  $('#modes').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; state.mode = b.dataset.mode; syncTrafficLayer(); render(); });
  $('#lens').addEventListener('click', () => { state.mode = 'score'; syncTrafficLayer(); render(); });
  $('#layers').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; state.layers[b.dataset.layer] = !state.layers[b.dataset.layer]; store.set('layers', state.layers); syncTransit(); renderChrome(); });
  $('#btn-map').addEventListener('click', e => { e.stopPropagation(); const m = $('#mapmenu'); m.hidden = !m.hidden; $('#btn-map').setAttribute('aria-expanded', !m.hidden); });
  $('#mapmenu').addEventListener('click', e => e.stopPropagation());
  document.addEventListener('click', () => { $('#mapmenu').hidden = true; $('#btn-map').setAttribute('aria-expanded', false); });
  $('#btn-loc').addEventListener('click', locate);
  $('#btn-savehere').addEventListener('click', () => { $('#mapmenu').hidden = true; saveHere(); });
  if (map) { // tocco lungo (o clic destro) sulla mappa: salva quel punto
    let press = null; const cancel = () => { clearTimeout(press); press = null; };
    map.on('touchstart', e => { cancel(); if (e.originalEvent.touches.length === 1) { const ll = e.lngLat; press = setTimeout(() => addPoint(ll.lat, ll.lng), 650); } });
    ['touchend', 'touchcancel', 'touchmove', 'movestart', 'zoomstart'].forEach(ev => map.on(ev, cancel));
    map.on('contextmenu', e => { e.preventDefault(); addPoint(e.lngLat.lat, e.lngLat.lng); });
  }
  $('#btn-info').addEventListener('click', () => { $('#info-body').innerHTML = infoHtml(); $('#info').showModal(); });
  let timer; $('#q').addEventListener('input', e => { clearTimeout(timer); timer = setTimeout(() => applyQuery(e.target.value), 250); });
  $('#q').addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(timer); applyQuery(e.target.value); e.target.blur(); } });
  $('#q').addEventListener('focus', () => { if (!wide.matches) setSheet('full'); });
  $('#content').addEventListener('click', e => {
    if (e.target.closest('#geo-go')) return geoSearch();
    const gr = e.target.closest('.georow'); if (gr) return addFromGeo(+gr.dataset.i);
    const sl = e.target.closest('.slot'); if (sl) { state.day = +sl.dataset.d; state.hour = +sl.dataset.h; return render(); }
    const so = e.target.closest('#sort button'); if (so) { state.sort = so.dataset.sort; return renderContent(); }
    if (e.target.closest('#save-btn')) return toggleSaved(state.sel);
    if (e.target.closest('#rm-custom')) return removeCustom(state.sel);
    const row = e.target.closest('.row'); if (row) return select(row.dataset.id);
    if (e.target.closest('#back')) { state.sel = null; return render(); }
    const s = e.target.closest('.spark button'); if (s) { state.hour = +s.dataset.h; return render(); }
    const bst = e.target.closest('.best button'); if (bst) { state.day = +bst.dataset.d; state.hour = +bst.dataset.h; return render(); }
    if (e.target.closest('#open-waze')) { const p = PLACES.find(x => x.id === state.sel); openWaze(p.lat, p.lon); }
  });
  $('#btn-settings').addEventListener('click', () => { $('#info').close(); $('#ttkey').value = state.key; $('#basecode').value = BASE ? BASE.raw : ''; $('#settings').showModal(); });
  $('#prefs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const k = b.dataset.pref; state.prefs = state.prefs.includes(k) ? state.prefs.filter(x => x !== k) : [...state.prefs, k]; store.set('prefs', state.prefs); render(); });
  $('#settings').addEventListener('close', () => { state.key = $('#ttkey').value.trim(); store.set('key', state.key); const raw = $('#basecode').value.trim(); if (!raw || parseBase(raw)) { BASE = parseBase(raw); store.set('base', BASE ? BASE.raw : ''); placeBase(); } state.live = {}; syncTrafficLayer(); render(); });
  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
  $('#waze-close').addEventListener('click', () => { $('#waze').close(); $('#waze-frame').src = 'about:blank'; });
  // Il foglio in basso ha tre altezze: un tocco sulla maniglia sale di una, trascinare sale o scende.
  const sheet = $('#sheet'), handle = $('#handle'); let y0 = null;
  const step = dir => setSheet(SHEET[clamp(SHEET.indexOf(sheet.dataset.state) + dir, 0, 2)]);
  handle.addEventListener('click', () => setSheet(sheet.dataset.state === 'full' ? 'peek' : SHEET[SHEET.indexOf(sheet.dataset.state) + 1]));
  handle.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; }, { passive: true });
  handle.addEventListener('touchend', e => { if (y0 == null) return; const dy = e.changedTouches[0].clientY - y0; y0 = null; if (Math.abs(dy) > 24) { e.preventDefault(); step(dy < 0 ? 1 : -1); } });
  placeTimebar();
  wide.addEventListener('change', () => { placeTimebar(); if (map) map.setPadding(mapPadding()); });
  if (map) { map.on('click', () => { if (state.sel) { state.sel = null; render(); } if (!wide.matches) setSheet('peek'); }); map.setPadding(mapPadding()); }
}

store.get('custom', []).forEach(p => { if (p && p.id && !PLACES.some(x => x.id === p.id)) PLACES.push(p); });
const start = nowSlot(); state.day = start.d; state.hour = start.h;
document.body.dataset.sheet = 'peek';
initMap(); wire(); render(); loadWx();
setInterval(loadWx, 30 * 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
