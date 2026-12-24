const DATA_URL = 'https://supercharge.info/service/supercharge/allSites';
const CACHE = 'charger-data-v1', KEY = 'sites-2.json', DAY = 864e5;
const EXPORT_LIMIT = 500;
const $ = id => document.getElementById(id);
const pref = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private browsing */ } },
};
let units = pref.get('units') || (/^en-(GB|US)/.test(navigator.language) ? 'mi' : 'km');
let data = null, loading = null, here = null, trip = null, shown = 10, request = 0;

const ROUTER = 'https://routing.openstreetmap.de/routed-car';
const REACH_KM = 12;       // how far from the route to look, in a straight line
const MAX_DETOUR = 15;     // most extra minutes a stop may add
const MAX_CHECKED = 60;    // sites sent to the route service at once
const ASK_WITHIN = 50;     // look up the extra time for other sites up to this many km away
const DEST_LIFE = DAY / 2; // forget a destination after half a day

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(Boolean));
  return e;
}
// On a phone the results sit in a bar at the bottom that opens and closes. On a wide screen they always show.
function showSheet(open) {
  $('sheet').classList.toggle('open', open);
  $('peek').setAttribute('aria-expanded', open);
  if (open) $('details').scrollTop = 0;
}
function peek(name, meta = '', dist = '') {
  $('peekName').textContent = name; $('peekMeta').replaceChildren(...[meta].flat().filter(Boolean).flatMap((x, i) => i ? [' · ', x] : [x])); 
  const [number, unit] = dist.split(' ');
  $('peekDist').replaceChildren(...(dist ? [number, el('small', { textContent: unit })] : []));
}
const say = text => { $('status').textContent = text; };

async function readSaved() {
  try {
    const r = await (await caches.open(CACHE)).match(KEY);
    return r ? await r.json() : null;
  } catch { return null; }
}

async function download() {
  const r = await fetch(DATA_URL);
  if (!r.ok) throw new Error(`Site list answered ${r.status}`);
  const sites = Core.trim(await r.json());
  if (!sites.some(s => s.open)) throw new Error('Site list came back empty');
  const fresh = { at: Date.now(), sites };
  try {
    const cache = await caches.open(CACHE);
    await cache.put(KEY, new Response(JSON.stringify(fresh)));
    await cache.delete('sites.json'); // the first version's copy
  } catch { /* still usable now */ }
  return fresh;
}

// Uses the saved list when it is under a day old, and falls back to it when offline.
function load(force = false) {
  if (loading) return loading;
  loading = (async () => {
    data = data || await readSaved();
    if (force || !data || Date.now() - data.at > DAY) {
      try { data = await download(); }
      catch (e) { if (!data || force) throw e; }
    }
    showAge();
    loadPrices(data);
    return data;
  })().finally(() => { loading = null; });
  return loading;
}

// Prices are an extra: the app works without them, and they fill in when they arrive.
function loadPrices(from) {
  Prices.load(from.sites).then(() => { if (data === from) render(); }, () => {});
}

function showAge() {
  $('age').textContent = data ? `Site list last updated ${new Date(data.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : '';
}

const directions = s => `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}&travelmode=driving`;
const waze = s => `https://waze.com/ul?ll=${s.lat}%2C${s.lon}&navigate=yes`;
const apple = s => `https://maps.apple.com/?daddr=${s.lat},${s.lon}&dirflg=d`;
const teslaPage = s => `https://www.tesla.com/findus?location=${encodeURIComponent(s.tesla)}`;
const isApple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
const link = (text, href, className = 'btn') => el('a', { textContent: text, href, className, target: '_blank', rel: 'noopener' });
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}
const stopThenOn = s => `https://www.google.com/maps/dir/?api=1&destination=${trip.dest.lat},${trip.dest.lon}&waypoints=${s.lat},${s.lon}&travelmode=driving`;
const onTrip = s => trip && s.extra !== undefined;
const adds = s => s.extra ? `Adds ${Core.time(s.extra * 60)}` : 'On your route';
const addsText = s => el('span', { className: `adds-${s.id}`, textContent: adds(s) });
const notes = s => [s.note, s.hours && `Hours: ${s.hours}`].filter(Boolean).join('. ');
const checkMark = s => {
  const ok = Checked.state(s) === 'same';
  return el('p', { className: `checked ${ok ? 'ok' : 'warn'}` }, icon(ok ? 'tick' : 'alert'), el('span', { textContent: Checked.text(s) }));
};
const unchecked = s => Checked.state(s) !== 'same' && el('strong', { className: 'warn', textContent: ' · Not matched to Tesla' });
const summary = s => [s.stalls && `${s.stalls} stalls`, s.kw && `${s.kw} kW`, Core.plug(s.plugs)].filter(Boolean).join(' · ');
const actions = s => el('div', { className: 'actions' },
  onTrip(s) ? link('Google Maps with this stop', stopThenOn(s), 'btn main') : link('Directions in Google Maps', directions(s), 'btn main'),
  link('Waze', waze(s)),
  isApple && link('Apple Maps', apple(s)),
  s.tesla && link('Tesla page', teslaPage(s)));

function renderSign(s) {
  peek(s.name, [Checked.state(s) !== 'same' && 'Not matched to Tesla', trip && addsText(s), Prices.short(s), s.stalls && `${s.stalls} stalls`, s.kw && `${s.kw} kW`], Core.distance(s.km, units));
  const [number, unit] = Core.distance(s.km, units).split(' ');
  const fact = (name, text) => text && el('li', {}, icon(name), text);
  $('nearest').replaceChildren(...[
    el('p', { className: 'lead', textContent: trip ? `Next on the way to ${trip.dest.name}` : 'Nearest open to any car' }),
    el('div', { className: 'head' },
      el('h2', { textContent: s.name }),
      el('p', { className: 'dist' }, number, el('small', { textContent: unit }))),
    el('p', { className: 'addr', textContent: [s.address, s.brand && `${s.brand} site`].filter(Boolean).join('. ') }),
    el('ul', { className: 'facts' },
      fact('stall', s.stalls && `${s.stalls} stalls`), fact('bolt', s.kw && `${s.kw} kW`), fact('plug', Core.plug(s.plugs)), trip && fact('clock', addsText(s))),
    Prices.block(s),
    checkMark(s),
    trip && el('div', { className: `way way-${s.id}` }),
    notes(s) && el('p', { className: 'note', textContent: notes(s) }),
    actions(s),
  ].filter(Boolean));
}

function renderRow(s, i) {
  const row = el('details', { name: 'site' },
    el('summary', {},
      el('span', { className: 'num' }, el('b', { textContent: i + 2 })),
      el('h3', { textContent: s.name }),
      el('span', { className: 'd', textContent: Core.distance(s.km, units) }),
      s.open
        ? el('p', { className: 'meta' }, trip && el('strong', {}, addsText(s), ' · '), Prices.short(s) && el('strong', {}, Prices.short(s), ' · '), summary(s), unchecked(s))
        : el('p', { className: 'meta only', textContent: 'Tesla cars only' })),
    el('div', { className: 'detail' },
      el('p', { textContent: [s.address, s.brand && `${s.brand} site`].filter(Boolean).join('. ') }),
      Prices.block(s),
      checkMark(s),
      trip && s.open && el('div', { className: `way way-${s.id}` }),
      notes(s) && el('p', { className: 'note', textContent: notes(s) }),
      s.open && actions(s)));
  row.addEventListener('toggle', () => { if (row.open) { MapView.focus(s); showWay(s); } });
  return el('li', { className: s.open ? '' : 'closed' }, row);
}

function showWayText(s) {
  const known = trip.asked?.get(s.id);
  for (const e of document.querySelectorAll(`.way-${s.id}`)) e.replaceChildren(...(known ? wayParts(known) : []));
}
function wayParts({ way, path }) {
  const see = path.length > 1 && el('button', { type: 'button', className: 'btn see', textContent: 'See the detour on the map' });
  if (see) see.addEventListener('click', () => MapView.zoomDetour(path));
  return [way && el('p', { textContent: way }), see].filter(Boolean);
}
// Draws the way to a listed site and says which junction to use.
async function showWay(s) {
  if (!trip || !s.open) return;
  const t = trip;
  try {
    const { path } = await viaStop(s, t);
    if (trip !== t) return;
    showWayText(s);
    MapView.drawDetour(path);
  } catch { /* the list still has everything else */ }
}

function renderTraffic() {
  $('traffic').hidden = !trip;
  $('eta').textContent = trip ? `${Core.time(trip.seconds)}${trip.live ? ` in traffic now${trip.delay >= 60 ? `, with ${Core.time(trip.delay)} of delays` : ''}` : ', not counting traffic'}` : '';
  if (!trip) return;
  $('trafficNote').textContent = trip.live
    ? `Live traffic from TomTom at ${new Date(trip.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Search again for the latest.`
    : trip.note || "These times don't include traffic. Google Maps and Waze show live times when you tap directions.";
  $('addTraffic').hidden = !!Traffic.key;
  const kind = { JAM: 'Slow traffic', ROAD_WORK: 'Roadworks', ROAD_CLOSURE: 'Road closed' };
  const jams = trip.jams || [];
  $('jams').replaceChildren(...jams.map(j => el('li', {},
    el('strong', { textContent: [j.road, j.what || kind[j.type] || 'Delay'].filter(Boolean).join(': ') }),
    el('p', { textContent: [j.delay >= 60 && `${Core.time(j.delay)} delay`, `${Core.about(j.km, units).toLowerCase()} from your start`].filter(Boolean).join(', ') }),
    j.from && el('p', { textContent: j.to && j.to !== j.from ? `${j.from} to ${j.to}` : j.from }))));
  $('jams').hidden = !jams.length;
  $('clear').hidden = !trip.live || !!jams.length;
}

function render() {
  if (!here || !data) return;
  const all = trip ? trip.sites : Core.nearest(data.sites, here.lat, here.lon);
  // Eurotunnel terminal sites are only for people crossing, so list them but never lead with one.
  const first = all.find(s => s.open && !/^only for use/i.test(s.note));
  $('nearest').hidden = $('maps').hidden = !first;
  $('more').hidden = !first && !trip;
  $('clearDest').hidden = !trip;
  const rest = all.filter(s => s !== first && (s.open || $('showTesla').checked));
  const listed = first ? rest.slice(0, shown) : [];
  if (first) renderSign(first); else peek('Nothing open on this route', 'Tap to see your options');
  $('list').replaceChildren(...listed.map(renderRow));
  $('showMore').hidden = !first || rest.length <= shown;
  $('moreTitle').textContent = !first ? 'Nothing open on this route' : trip ? (listed.length ? 'Further along' : 'Nothing else on the way') : 'Next nearest';
  $('units').hidden = !first;
  $('units').textContent = units === 'mi' ? 'Show km' : 'Show miles';
  renderTraffic();
  MapView.show(first ? [first, ...listed] : []);
  if (trip && first) {
    const t = trip;
    if (MapView.detourFor !== t) { MapView.detourFor = t; MapView.drawDetour([]); showWay(first); } else showWayText(first);
    liveTimes(t, listed);
    if (t.jams?.length && !t.explained) {
      t.explained = true;
      Traffic.explain(t.jams).then(() => { if (trip === t) renderTraffic(); }, () => {});
    }
  }
}

// Before the first search: the whole country on the map, and how many sites are open.
function renderOverview() {
  if (here || !data) return;
  const nearby = data.sites.filter(s => Core.sameCountry(s.country, home)), local = nearby.filter(s => s.open);
  const list = local.length ? local : data.sites.filter(s => s.open);
  const teslaOnly = (local.length ? nearby : data.sites).length - list.length;
  const where = local.length ? `in ${Core.placeName(local[0].country)}` : 'worldwide';
  peek(`${list.length.toLocaleString()} sites open to any car ${where}`, teslaOnly ? `${teslaOnly.toLocaleString()} more are for Teslas only` : '');
  $('nearest').replaceChildren(
    el('p', { className: 'big', textContent: list.length.toLocaleString() }),
    el('h2', { textContent: `Tesla charging sites open to any car ${where}` }),
    el('p', { className: 'addr', textContent: `${teslaOnly ? `The ones in red (${teslaOnly.toLocaleString()}) are for Tesla cars only. ` : ''}Find the nearest one you can use, or add where you're heading to see what's on the way.` }));
  MapView.overview(list);
}

// Live traffic is off until the person adds their own TomTom key.
function renderKey(message = '') {
  const on = !!Traffic.key;
  $('liveState').textContent = on ? 'On' : 'Off';
  $('keyForm').hidden = $('keySteps').hidden = on;
  $('keyOn').hidden = !on;
  $('keySaid').textContent = message;
  MapView.drawTraffic();
}
$('keyForm').addEventListener('submit', async e => {
  e.preventDefault();
  const key = $('key').value.trim(), button = $('keyForm').querySelector('button');
  if (!key) return;
  button.disabled = true; $('keySaid').textContent = 'Checking the key…';
  try {
    await Traffic.check(key);
    Traffic.key = key; $('key').value = '';
    renderKey('Live traffic is on.');
    if (trip) find(async () => here, 'Checking the traffic…');
  } catch (err) { $('keySaid').textContent = `${err.message} Check you copied the whole key, then try again.`; }
  button.disabled = false;
});
$('keyOff').addEventListener('click', () => { Traffic.key = ''; renderKey('Live traffic is off, and the key is gone from this device.'); if (trip) find(async () => here, 'Working out your route…'); });
$('addTraffic').addEventListener('click', () => { $('live').open = true; $('live').scrollIntoView(); });
$('flow').checked = pref.get('flow') !== 'off';
$('flow').addEventListener('change', () => { pref.set('flow', $('flow').checked ? 'on' : 'off'); MapView.drawTraffic(); });

const compact = on => {
  $('card').classList.toggle('compact', on);
  $('edit').hidden = !on;
};

// Runs one search at a time: a newer search makes an older one's answer be ignored.
async function find(getPlace, waiting) {
  const mine = ++request;
  say(waiting);
  const list = load();
  list.catch(() => {});
  try {
    const place = await getPlace();
    if (mine !== request) return;
    say('Loading the charger list…');
    try { await list; } catch { throw new Error("Couldn't load the charger list. Check your signal and try again."); }
    if (mine !== request) return;
    const to = $('dest').value.trim();
    let route = null, problem = '';
    if (to) {
      say('Working out your route…');
      try { route = await planTrip(place, to); }
      catch (e) { problem = `${e.message} These are the nearest in any direction.`; }
      if (mine !== request) return;
    }
    here = place; trip = route; shown = 10;
    saveDest(); renderChoices();
    compact(!problem);
    say(problem || (trip ? tripLabel() : place.label));
    render();
  } catch (e) {
    if (mine === request) { say(e.message); compact(false); }
  }
}

const position = () => new Promise((ok, fail) => {
  if (!navigator.geolocation) return fail(new Error("This browser can't share your location. Type where you are under From."));
  navigator.geolocation.getCurrentPosition(
    p => ok({ lat: p.coords.latitude, lon: p.coords.longitude, label: 'Near you', live: true, at: Date.now() }),
    e => fail(new Error(e.code === 1
      ? "Location is turned off for this app. Allow it in your phone's settings, or type where you are under From."
      : "Couldn't find your location. Try again, or type where you are under From.")),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
});

// The phone's time zone says which country it is in, without needing its location.
function homeCountry() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    for (let i = 0; i < 676; i++) {
      const place = new Intl.Locale(`und-${String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26)}`);
      if ((place.getTimeZones?.() || place.timeZones || []).includes(zone)) return place.region.toLowerCase();
    }
    return new Intl.Locale(navigator.language).region?.toLowerCase() || '';
  } catch { return ''; }
}
const home = homeCountry();

// The free place and route services allow one request a second.
const nextCall = {}, GAP = { 'api.tomtom.com': 250 }; // TomTom allows five a second
async function politeFetch(url) {
  const { host } = new URL(url), wait = (nextCall[host] || 0) - Date.now();
  nextCall[host] = Math.max(Date.now(), nextCall[host] || 0) + (GAP[host] || 1100);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  return fetch(url);
}

async function searchPlaces(text, country, near) {
  // near: prefer matches in the same part of the world.
  const box = near ? `&viewbox=${[near.lon - 6, near.lat + 6, near.lon + 6, near.lat - 6].map(Math.round)}` : '';
  const only = country ? `&countrycodes=${country}` : '';
  let r;
  try { r = await politeFetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=8&q=${encodeURIComponent(text)}${only}${box}`); }
  catch { throw new Error("Couldn't look up that place. Check your signal and try again."); }
  if (!r.ok) throw new Error('The place search is busy. Try again in a minute.');
  const seen = new Set();
  return (await r.json()).map(hit => {
    const parts = hit.display_name.split(', '), { country: land, country_code: code, postcode } = hit.address || {};
    const short = parts.filter(p => p !== land && (p !== postcode || p === parts[0])).slice(0, 3);
    if (code !== home && land) short.push(land);
    return { lat: +hit.lat, lon: +hit.lon, name: parts[0], full: short.join(', '), label: `Near ${short.join(', ')}` };
  }).filter(p => !seen.has(p.full) && seen.add(p.full));
}

// The last search for each box: what was typed, the matches, and the one in use.
const found = { start: null, dest: null };
async function lookup(text, role, near) {
  if (found[role]?.text === text) return found[role].chosen;
  let options = await searchPlaces(text, home, near), everywhere = !home;
  if (!options.length && home) { options = await searchPlaces(text, '', near); everywhere = true; }
  if (!options.length) throw new Error(`Couldn't find "${text}". Check the spelling or try a postcode.`);
  found[role] = { text, options, chosen: options[0], everywhere };
  return options[0];
}

function choose(role, place) {
  found[role].chosen = place;
  if (role === 'start') find(async () => place, 'Loading…');
  else find(async () => here, 'Working out your route…');
}

function renderChoices() {
  const groups = [['start', 'place', 'starting point'], ['dest', 'dest', 'destination']]
    .filter(([role, box]) => found[role] && found[role].text === $(box).value.trim() && !(role === 'start' && here?.live));
  $('choices').hidden = !groups.length;
  $('choices').replaceChildren(...groups.flatMap(([role, , title]) => {
    const f = found[role];
    const buttons = f.options.filter(p => p !== f.chosen).slice(0, 5).map(p => {
      const b = el('button', { type: 'button', textContent: p.full });
      b.addEventListener('click', () => choose(role, p));
      return b;
    });
    if (!f.everywhere) {
      const b = el('button', { type: 'button', className: 'all', textContent: `Search all countries for "${f.text}"` });
      b.addEventListener('click', async () => {
        b.disabled = true; b.textContent = 'Searching…';
        try {
          const more = await searchPlaces(f.text, '', null);
          f.options = [f.chosen, ...more.filter(p => p.full !== f.chosen.full)];
          f.everywhere = true;
          renderChoices();
        } catch (e) { b.disabled = false; b.textContent = e.message; }
      });
      buttons.push(b);
    }
    return [el('p', { textContent: buttons.length ? `Not the right ${title}?` : `No other matches for "${f.text}".` }), ...buttons];
  }));
}

async function router(path) {
  let body;
  try { body = await (await politeFetch(`${ROUTER}/${path}`)).json(); }
  catch { throw new Error("Couldn't reach the route service."); }
  if (body.code === 'NoRoute' || body.code === 'NoSegment') throw new Error("Couldn't find a road route there.");
  if (body.code !== 'Ok') throw new Error('The route service is busy.');
  return body;
}
const spot = p => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`;

async function planTrip(from, text) {
  const dest = await lookup(text, 'dest', from);
  let route = null, note = '';
  if (Traffic.key) {
    try { route = await Traffic.route([from, dest], true); }
    catch (e) { note = `${e.message} Times don't include traffic.`; }
  }
  route ??= await plainRoute([from, dest]);
  return { from, dest, note, ...route, ...await chargersOn(from, dest, route.line) };
}

// A route that takes no account of traffic, in the same form as Traffic.route gives.
async function plainRoute(points) {
  const { routes: [route], waypoints } = await router(`route/v1/driving/${points.map(spot).join(';')}?overview=full&geometries=geojson&steps=true`);
  const line = route.geometry.coordinates, [lon, lat] = waypoints[1].location;
  return {
    seconds: route.duration, line, stop: line.findIndex(p => p[0] === lon && p[1] === lat),
    steps: route.legs.flatMap(l => l.steps).map(s => ({ at: s.maneuver.location, road: (s.ref || '').split(';')[0], exit: s.exits || '' })),
  };
}

// The trip through one site: the time it adds and the way off the route and back. Kept, so each is asked for once.
async function viaStop(s, t) {
  t.asked ??= new Map();
  if (!t.asked.has(s.id)) {
    const points = [t.from, s, t.dest], via = await (t.live ? Traffic.route(points, true) : plainRoute(points));
    const extra = Math.max(0, Math.round((via.seconds - t.seconds) / 60));
    const d = via.stop > 0 ? Core.detour(via.line, t.line, via.stop) : { path: [], leaves: false };
    const j = d.leaves && Core.junction(via.steps, d.path[0]);
    let way = '';
    if (j) {
      const number = j.exit && (/^(United Kingdom|Ireland)$/.test(s.country) ? `J${j.exit}` : `exit ${j.exit}`);
      way = `Leave the ${j.road}${number ? ` at ${number}` : ''}`;
      if (d.joins) way += d.apart < 2.5 ? ', then get back on at the same junction' : `, then rejoin your route ${Core.about(d.apart, units).toLowerCase()} further on`;
    }
    t.asked.set(s.id, { extra, way, path: d.path });
    if (onTrip(s)) { s.extra = extra; showAdds(s); }
  }
  return t.asked.get(s.id);
}
const showAdds = s => { for (const e of document.querySelectorAll(`.adds-${s.id}`)) e.textContent = adds(s); };

// With live traffic on, replace the listed sites' extra minutes with ones that allow for it.
async function liveTimes(t, sites) {
  for (const s of sites) {
    if (!t.live || !s.open || s.timed || t.asked?.has(s.id)) continue;
    if (trip !== t) return;
    s.timed = true;
    try {
      const { seconds } = await Traffic.route([t.from, s, t.dest], false);
      s.extra = Math.max(0, Math.round((seconds - t.seconds) / 60));
      showAdds(s);
    } catch { s.timed = false; return; }
  }
}

async function chargersOn(from, dest, line) {
  const wanted = data.sites.filter(s => s.open || $('showTesla').checked);
  const close = Core.alongRoute(wanted, line, REACH_KM);
  const checked = close.slice(0, MAX_CHECKED);
  if (!checked.length) return { sites: [], partial: false };
  const table = await router(`table/v1/driving/${[from, ...checked, dest].map(spot).join(';')}?annotations=duration,distance`);
  return { sites: Core.detours(checked, table, MAX_DETOUR), partial: close.length > MAX_CHECKED };
}

function tripLabel() {
  if (!trip.sites.some(s => s.open)) return `No open chargers within ${MAX_DETOUR} minutes of your route to ${trip.dest.name}.`;
  return `${here.live ? 'From here' : `${here.name}`} to ${trip.dest.name}${trip.partial ? '. This is the first part of your route, so check again further along' : ''}`;
}

const locate = () => { $('place').value = ''; find(position, 'Finding your location…'); };
$('locate').addEventListener('click', locate);
$('edit').addEventListener('click', () => { compact(false); showSheet(false); });
let swipeFrom = 0, swiped = false;
$('peek').addEventListener('pointerdown', e => { swipeFrom = e.clientY; swiped = false; });
$('peek').addEventListener('pointerup', e => {
  const moved = e.clientY - swipeFrom;
  if (Math.abs(moved) > 24) { swiped = true; showSheet(moved < 0); }
});
$('peek').addEventListener('click', () => { if (!swiped) showSheet(!$('sheet').classList.contains('open')); swiped = false; });
new ResizeObserver(() => document.documentElement.style.setProperty('--sheet', `${$('sheet').offsetHeight}px`)).observe($('sheet'));
$('journey').addEventListener('submit', e => {
  e.preventDefault();
  document.activeElement?.blur();
  const text = $('place').value.trim();
  if (text) find(() => lookup(text, 'start'), 'Looking up that place…'); else locate();
});
$('units').addEventListener('click', () => { units = units === 'mi' ? 'km' : 'mi'; pref.set('units', units); render(); });
$('clearDest').addEventListener('click', () => {
  request++; trip = null; shown = 10;
  $('dest').value = ''; saveDest(); renderChoices();
  say(here.label); render();
});
$('showTesla').addEventListener('change', async () => {
  shown = 10;
  if (!trip) return render();
  const mine = ++request, current = trip;
  say('Updating…');
  try {
    const found = await chargersOn(here, current.dest, current.line);
    if (mine !== request) return;
    trip = { ...current, ...found };
    say(tripLabel()); render();
  } catch (e) { if (mine === request) say(e.message); }
});

function saveDest() {
  const text = $('dest').value.trim();
  pref.set('dest', JSON.stringify({ text, at: Date.now(), place: found.dest?.text === text ? found.dest.chosen : null }));
}
try {
  const d = JSON.parse(pref.get('dest'));
  if (d && Date.now() - d.at < DEST_LIFE) {
    $('dest').value = d.text;
    if (d.place?.full) found.dest = { text: d.text, options: [d.place], chosen: d.place, everywhere: false };
  }
} catch { /* nothing saved */ }

// Coming back to the app mid-journey: update from where the car is now.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && here?.live && Date.now() - here.at > 120000) locate();
});
$('showMore').addEventListener('click', () => { shown += 10; render(); });
$('refresh').addEventListener('click', async () => {
  $('refresh').disabled = true;
  $('age').textContent = 'Refreshing…';
  try { await load(true); render(); } catch { $('age').textContent = "Couldn't refresh the site list. Try again when you have signal."; }
  $('refresh').disabled = false;
});

// Saves the open sites nearest the current search as a file Google My Maps can import.
$('export').addEventListener('click', () => {
  const open = Core.nearest(data.sites.filter(s => s.open), here.lat, here.lon).slice(0, EXPORT_LIMIT);
  const url = URL.createObjectURL(new Blob([Core.kml(open)], { type: 'application/vnd.google-earth.kml+xml' }));
  el('a', { href: url, download: 'open-tesla-chargers.kml' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  $('exported').textContent = `Saved the ${open.length} open sites nearest to your search.`;
});

// Start straight away for people who have already allowed location.
navigator.permissions?.query({ name: 'geolocation' }).then(p => { if (p.state === 'granted' && !request) locate(); }).catch(() => {});
renderKey();
load().then(renderOverview, () => { if (here) return; peek("Couldn't load the charger list", 'Check your signal, then search again.'); $('nearest').replaceChildren(el('p', { className: 'lead', textContent: "Couldn't load the charger list. Check your signal, then search again." })); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
