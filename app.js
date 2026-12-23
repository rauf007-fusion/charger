const DATA_URL = 'https://supercharge.info/service/supercharge/allSites';
const CACHE = 'charger-data-v1', KEY = 'sites.json', DAY = 864e5;
const EXPORT_LIMIT = 500;
const $ = id => document.getElementById(id);
const pref = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private browsing */ } },
};
let units = pref.get('units') || (/^en-(GB|US)/.test(navigator.language) ? 'mi' : 'km');
let data = null, loading = null, here = null, shown = 10, request = 0;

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

function render() {
  if (!here || !data) return;
  const all = Core.nearest(data.sites, here.lat, here.lon);
  // Eurotunnel terminal sites are only for people crossing, so list them but never lead with one.
  const first = all.find(s => s.open && !/^only for use/i.test(s.note));
  $('nearest').hidden = $('more').hidden = $('maps').hidden = !first;
  if (!first) return;

  $('nearest').replaceChildren(
    el('p', { className: 'dist', textContent: Core.distance(first.km, units) }),
    el('h2', { textContent: first.name }),
    el('p', { textContent: first.address }),
    first.brand && el('p', { textContent: `${first.brand} site` }),
    el('p', { className: 'facts', textContent: facts(first) }),
    notes(first) && el('p', { className: 'note', textContent: notes(first) }),
    el('div', { className: 'actions' },
      link('Directions in Google Maps', directions(first), 'btn main'),
      link('Waze', waze(first), 'btn'),
      isApple && link('Apple Maps', apple(first), 'btn'),
      first.tesla && link('Check on Tesla', teslaPage(first), 'btn')),
  );

  const rest = all.filter(s => s !== first && (s.open || $('showTesla').checked));
  $('list').replaceChildren(...rest.slice(0, shown).map(s => el('li', { className: s.open ? '' : 'closed' },
    el('h3', { textContent: s.name }),
    el('span', { className: 'd', textContent: Core.distance(s.km, units) }),
    !s.open && el('p', { className: 'only', textContent: 'Tesla cars only' }),
    el('p', { textContent: [s.brand, facts(s)].filter(Boolean).join(', ') }),
    notes(s) && el('p', { className: 'note', textContent: notes(s) }),
    s.open && el('div', { className: 'links' },
      link('Google Maps', directions(s)),
      link('Waze', waze(s)),
      s.tesla && link('Check on Tesla', teslaPage(s))),
  )));
  $('showMore').hidden = rest.length <= shown;
  $('units').textContent = units === 'mi' ? 'Show km' : 'Show miles';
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
    here = place; shown = 10;
    say(place.label);
    render();
  } catch (e) {
    if (mine === request) say(e.message);
  }
}

const position = () => new Promise((ok, fail) => {
  if (!navigator.geolocation) return fail(new Error("This browser can't share your location. Type a postcode or town instead."));
  navigator.geolocation.getCurrentPosition(
    p => ok({ lat: p.coords.latitude, lon: p.coords.longitude, label: 'Showing chargers near you' }),
    e => fail(new Error(e.code === 1
      ? "Location is turned off for this app. Allow it in your phone's settings, or type a postcode or town."
      : "Couldn't find your location. Try again, or type a postcode or town.")),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
});

async function lookup(text) {
  let r;
  try { r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(text)}`); }
  catch { throw new Error("Couldn't look up that place. Check your signal and try again."); }
  if (!r.ok) throw new Error('The place search is busy. Try again in a minute.');
  const [hit] = await r.json();
  if (!hit) throw new Error(`Couldn't find "${text}". Try a full postcode or add the country.`);
  return { lat: +hit.lat, lon: +hit.lon, label: `Showing chargers near ${hit.display_name}` };
}

const locate = () => find(position, 'Finding your location…');
$('locate').addEventListener('click', locate);
$('search').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('place').value.trim();
  if (text) { $('place').blur(); find(() => lookup(text), 'Looking up that place…'); }
});
$('units').addEventListener('click', () => { units = units === 'mi' ? 'km' : 'mi'; pref.set('units', units); render(); });
$('showTesla').addEventListener('change', () => { shown = 10; render(); });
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
