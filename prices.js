// Peak and off-peak prices. Tesla publishes no price feed, so these come from a volunteer's public list of what
// the Tesla app shows: https://github.com/Niek/tesla-superchargers. It covers European sites open to any car.
const Prices = {
  URL: 'https://raw.githubusercontent.com/Niek/tesla-superchargers/main/superchargers-with-pricing.json',
  SAVED: 'prices-1.json',
  OLD: 30,          // days after which the prices are shown as possibly out of date
  NEAR: 0.3,        // km between the two lists' pins for them to be the same site
  list: null, byId: new Map(),

  // Keep the priced-by-kWh sites, with one row for each stretch of the day that has its own prices.
  trim(raw) {
    return Object.values(raw).flatMap(x => {
      const { user, member } = x.prices || {}, { latitude: lat, longitude: lon } = x.location || {};
      if (!user || !member || user.metric !== 'kwh' || member.metric !== 'kwh' || user.currency !== member.currency || !Number.isFinite(lat) || !Number.isFinite(lon)) return [];
      const bands = Prices.bands(user, member);
      return bands ? [{ lat, lon, country: x.countryCode, currency: user.currency, bands, on: x.updatedAt }] : [];
    });
  },
  mins: t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; },
  bands(user, member) {
    const slots = p => p.tou?.length
      ? p.tou.map(t => ({ from: Prices.mins(t.start), to: Prices.mins(t.end) || 1440, rate: t.rates[0] }))
      : [{ from: 0, to: 1440, rate: p.rates[0] }];
    const u = slots(user), m = slots(member), at = (list, t) => list.find(s => s.from <= t && t < s.to)?.rate;
    const starts = [...new Set([0, ...u.map(s => s.from), ...m.map(s => s.from)])].sort((a, b) => a - b);
    const rows = [];
    for (const [i, from] of starts.entries()) {
      const row = { from, to: starts[i + 1] ?? 1440, any: at(u, from), member: at(m, from) }, last = rows.at(-1);
      if (!(row.any > 0) || !(row.member > 0)) return null; // a gap in the day: don't guess
      if (last && last.any === row.any && last.member === row.member) last.to = row.to; else rows.push(row);
    }
    // Join late evening to early morning when the price is the same.
    const [first] = rows, last = rows.at(-1);
    if (rows.length > 1 && first.any === last.any && first.member === last.member) { last.to = first.to; rows.shift(); }
    return rows;
  },

  // Pair each open site with the priced site at the same spot, only when each is the other's closest.
  match(sites, list) {
    const closest = (p, others) => {
      let best = null, km = Prices.NEAR;
      for (const o of others) {
        if (Math.abs(o.lat - p.lat) > 0.003) continue;
        const d = Core.km(p.lat, p.lon, o.lat, o.lon);
        if (d < km) { km = d; best = o; }
      }
      return best;
    };
    const open = sites.filter(s => s.open), pairs = new Map();
    for (const s of open) {
      const p = closest(s, list);
      if (p && closest(p, open) === s) pairs.set(s.id, p);
    }
    return pairs;
  },

  async load(sites) {
    let cache = null, saved = null;
    try { cache = await caches.open(CACHE); saved = await (await cache.match(Prices.SAVED))?.json(); } catch { /* private browsing */ }
    if (!saved || Date.now() - saved.at > DAY) {
      try {
        const r = await fetch(Prices.URL);
        if (!r.ok) throw new Error(`Price list answered ${r.status}`);
        const list = Prices.trim(await r.json());
        if (!list.length) throw new Error('Price list came back empty');
        saved = { at: Date.now(), list };
        await cache?.put(Prices.SAVED, new Response(JSON.stringify(saved)));
      } catch (e) { if (!saved) throw e; }
    }
    Prices.list = saved.list;
    Prices.byId = Prices.match(sites, saved.list);
  },

  // The site's own clock, which can differ from the phone's.
  zone(p) {
    if (p.country === 'ES' && p.lat < 30) return 'Atlantic/Canary';
    return { GB: 'Europe/London', IE: 'Europe/Dublin', PT: 'Europe/Lisbon', FI: 'Europe/Helsinki', EE: 'Europe/Tallinn', LV: 'Europe/Riga', LT: 'Europe/Vilnius', RO: 'Europe/Bucharest', BG: 'Europe/Sofia', GR: 'Europe/Athens', TR: 'Europe/Istanbul' }[p.country] || 'Europe/Berlin';
  },
  now(p, when = new Date()) {
    const t = Prices.mins(when.toLocaleTimeString('en-GB', { timeZone: Prices.zone(p), hour: '2-digit', minute: '2-digit' }));
    return p.bands.find(b => b.from < b.to ? b.from <= t && t < b.to : t >= b.from || t < b.to);
  },
  // "Peak" is the dearest time of day and "Off-peak" the cheapest, going by the any-car price.
  tag(p, b) {
    const rates = p.bands.map(x => x.any), top = Math.max(...rates), low = Math.min(...rates);
    return top === low ? '' : b.any === top ? 'Peak' : b.any === low ? 'Off-peak' : '';
  },
  money(rate, currency) {
    return currency === 'GBP' && rate < 1 ? `${Math.round(rate * 100)}p`
      : new Intl.NumberFormat(navigator.language, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(rate);
  },
  hours(b) {
    const t = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    return b.to - b.from === 1440 ? 'All day' : `${t(b.from)}–${t(b.to)}`;
  },
  date: p => new Date(p.on).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }),
  isOld: p => !(Date.now() - new Date(p.on) < Prices.OLD * DAY),

  short(s) {
    const p = Prices.byId.get(s.id);
    return p ? `${Prices.money(Prices.now(p).any, p.currency)}/kWh now` : '';
  },
  block(s) {
    if (!s.open || !Prices.list) return null;
    const p = Prices.byId.get(s.id);
    if (!p) return el('p', { className: 'price', textContent: 'No price found for this site. The Tesla app shows it.' });
    const now = Prices.now(p), cell = (tag, text, scope) => el(tag, scope ? { textContent: text, scope } : { textContent: text });
    return el('div', { className: 'price' },
      el('table', {},
        el('caption', { textContent: 'Price per kWh' }),
        el('thead', {}, el('tr', {}, cell('th', 'Time', 'col'), cell('th', 'Any car', 'col'), cell('th', 'Tesla or member', 'col'))),
        el('tbody', {}, ...p.bands.map(b => {
          const tags = [Prices.tag(p, b), b === now && 'now'].filter(Boolean).join(', ');
          return el('tr', { className: b === now ? 'now' : '' },
            el('th', { scope: 'row' }, Prices.hours(b), tags && el('small', { textContent: tags[0].toUpperCase() + tags.slice(1) })),
            cell('td', Prices.money(b.any, p.currency)), cell('td', Prices.money(b.member, p.currency)));
        }))),
      el('p', { textContent: `Prices seen on ${Prices.date(p)}${Prices.isOld(p) ? ' and may be out of date' : ''}. Check the Tesla app before you plug in.` }));
  },
};
