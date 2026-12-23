const DATA_URL = 'https://supercharge.info/service/supercharge/allSites';
const CACHE = 'charger-data-v1', KEY = 'sites.json', DAY = 864e5;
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
const DEST_LIFE = DAY / 2; // forget a destination after half a day

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(Boolean));
  return e;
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
  try { await (await caches.open(CACHE)).put(KEY, new Response(JSON.stringify(fresh))); } catch { /* still usable now */ }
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
    return data;
  })().finally(() => { loading = null; });
  return loading;
}

function showAge() {
  $('age').textContent = data ? `Site list last updated ${new Date(data.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : '';
}

const directions = s => `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}&travelmode=driving`;
const waze = s => `https://waze.com/ul?ll=${s.lat}%2C${s.lon}&navigate=yes`;
const apple = s => `https://maps.apple.com/?daddr=${s.lat},${s.lon}&dirflg=d`;
const teslaPage = s => `https://www.tesla.com/findus?location=${encodeURIComponent(s.tesla)}`;
const isApple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
const link = (text, href, className = '') => el('a', { textContent: text, href, className, target: '_blank', rel: 'noopener' });
const facts = s => [s.stalls && `${s.stalls} stalls`, s.kw && `up to ${s.kw} kW`, Core.plug(s.plugs)].filter(Boolean).join(', ');
const notes = s => [s.note, s.hours && `Hours: ${s.hours}`].filter(Boolean).join('. ');

const stopThenOn = s => `https://www.google.com/maps/dir/?api=1&destination=${trip.dest.lat},${trip.dest.lon}&waypoints=${s.lat},${s.lon}&travelmode=driving`;
const adds = s => s.extra ? `Adds about ${s.extra} min to your journey` : 'Right on your route';

function render() {
  if (!here || !data) return;
  const all = trip ? trip.sites : Core.nearest(data.sites, here.lat, here.lon);
  // Eurotunnel terminal sites are only for people crossing, so list them but never lead with one.
  const first = all.find(s => s.open && !/^only for use/i.test(s.note));
  $('nearest').hidden = $('mapSection').hidden = $('more').hidden = $('maps').hidden = !first;
  $('clearDest').hidden = !trip;
  if (!first) return;

  $('nearest').replaceChildren(...[
    trip && el('p', { className: 'way', textContent: `Next on the way to ${trip.dest.name}` }),
    el('p', { className: 'dist', textContent: Core.distance(first.km, units) }),
    el('h2', { textContent: first.name }),
    el('p', { textContent: first.address }),
    trip && el('p', { className: 'facts', textContent: adds(first) }),
    first.brand && el('p', { textContent: `${first.brand} site` }),
    el('p', { className: 'facts', textContent: facts(first) }),
    notes(first) && el('p', { className: 'note', textContent: notes(first) }),
    el('div', { className: 'actions' },
      trip ? link('Google Maps with this stop', stopThenOn(first), 'btn main')
        : link('Directions in Google Maps', directions(first), 'btn main'),
      link('Waze', waze(first), 'btn'),
      isApple && link('Apple Maps', apple(first), 'btn'),
      first.tesla && link('Check on Tesla', teslaPage(first), 'btn')),
  ].filter(Boolean));

  const rest = all.filter(s => s !== first && (s.open || $('showTesla').checked));
  const listed = rest.slice(0, shown);
  $('list').replaceChildren(...listed.map((s, i) => el('li', { className: s.open ? '' : 'closed' },
    el('h3', { textContent: `${i + 2}. ${s.name}` }),
    el('span', { className: 'd', textContent: Core.distance(s.km, units) }),
    trip && el('p', { className: 'extra', textContent: adds(s) }),
    !s.open && el('p', { className: 'only', textContent: 'Tesla cars only' }),
    el('p', { textContent: [s.brand, facts(s)].filter(Boolean).join(', ') }),
    notes(s) && el('p', { className: 'note', textContent: notes(s) }),
    s.open && el('div', { className: 'links' },
      link('Google Maps', trip ? stopThenOn(s) : directions(s)),
      link('Waze', waze(s)),
      s.tesla && link('Check on Tesla', teslaPage(s))),
  )));
  $('showMore').hidden = rest.length <= shown;
  $('moreTitle').textContent = trip ? 'Further along' : 'Next nearest';
  $('units').textContent = units === 'mi' ? 'Show km' : 'Show miles';
  MapView.show([first, ...listed]);
}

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
    say(problem || (trip ? tripLabel() : place.label));
    render();
  } catch (e) {
    if (mine === request) say(e.message);
  }
}

const position = () => new Promise((ok, fail) => {
  if (!navigator.geolocation) return fail(new Error("This browser can't share your location. Type a postcode or town instead."));
  navigator.geolocation.getCurrentPosition(
    p => ok({ lat: p.coords.latitude, lon: p.coords.longitude, label: 'Showing chargers near you', live: true, at: Date.now() }),
    e => fail(new Error(e.code === 1
      ? "Location is turned off for this app. Allow it in your phone's settings, or type a postcode or town."
      : "Couldn't find your location. Try again, or type a postcode or town.")),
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

// Both map services allow one request a second.
const nextCall = {};
async function politeFetch(url) {
  const { host } = new URL(url), wait = (nextCall[host] || 0) - Date.now();
  nextCall[host] = Math.max(Date.now(), nextCall[host] || 0) + 1100;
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
    return { lat: +hit.lat, lon: +hit.lon, name: parts[0], full: short.join(', '), label: `Showing chargers near ${short.join(', ')}` };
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
  $('choiceList').replaceChildren(...groups.flatMap(([role, , title]) => {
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
    return [
      el('p', { textContent: `Using ${f.chosen.full} as your ${title}.${buttons.length ? '' : ' No other matches.'}` }),
      ...buttons,
    ];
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
  const { routes: [route] } = await router(`route/v1/driving/${spot(from)};${spot(dest)}?overview=full&geometries=geojson`);
  const line = route.geometry.coordinates;
  return { dest, line, ...await chargersOn(from, dest, line) };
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
  if (!trip.sites.some(s => s.open)) return `No open chargers within ${MAX_DETOUR} minutes of your route to ${trip.dest.name}. Clear the destination to see the nearest in any direction.`;
  return `Showing chargers ahead on the way to ${trip.dest.name}${trip.partial ? '. This is the first part of your route, so check again further along' : ''}`;
}

const locate = () => find(position, 'Finding your location…');
$('locate').addEventListener('click', locate);
$('search').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('place').value.trim();
  if (text) { $('place').blur(); find(() => lookup(text, 'start'), 'Looking up that place…'); }
});
$('units').addEventListener('click', () => { units = units === 'mi' ? 'km' : 'mi'; pref.set('units', units); render(); });
$('trip').addEventListener('submit', e => {
  e.preventDefault();
  $('dest').blur();
  if (here && !here.live) find(async () => here, 'Working out your route…'); else locate();
});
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
load().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
