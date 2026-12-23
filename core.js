// Pure functions: no page or network access, so they can be tested on their own.
const Core = {
  // Statuses where drivers can charge today. EXPANDING sites stay open while stalls are added.
  usable: s => s.status === 'OPEN' || s.status === 'EXPANDING',

  // Mistakes in supercharge.info's records, found on 2026-12-23 by comparing every UK site with Tesla's
  // own list and OpenStreetMap. was = the wrong value; once supercharge.info changes it, the fix stops applying.
  fixes: {
    8177: { was: [51.410728, -0.307222], gps: [51.413032, -0.306322], address: 'Steadfast Road, Kingston upon Thames, KT2 5FF' },
    8703: { was: [52.687759, -2.01457], gps: [52.686684, -2.015635] },
    2649: { was: [51.43952, -0.96816], gps: [51.438594, -0.968795] },
    8673: { wasZip: 'CH44 2HE', address: 'Poplars Garden Centre, Harlington Road, Toddington' },
    7434: { wasZip: 'BS34 5QU', address: 'Eastgate Retail Park, Eastgate Road, Bristol, BS5 6XX' },
  },
  fix(site, s) {
    const f = Core.fixes[s.id];
    if (!f) return site;
    const same = f.was ? s.gps.latitude === f.was[0] && s.gps.longitude === f.was[1] : s.address?.zip === f.wasZip;
    if (!same) return site;
    if (f.gps) [site.lat, site.lon] = f.gps;
    if (f.address) site.address = f.address;
    return site;
  },

  // Keep only the fields the app shows, so the saved copy is small.
  trim(sites) {
    return sites.filter(s => Core.usable(s) && Number.isFinite(s.gps?.latitude) && Number.isFinite(s.gps?.longitude)).map(s => {
      const a = s.address || {};
      return Core.fix({
        id: s.id, tesla: s.locationId || '', ...Core.splitName(s.name || ''),
        open: s.otherEVs === true, stalls: s.stallCount || 0, kw: s.powerKilowatt || 0,
        lat: s.gps.latitude, lon: s.gps.longitude,
        country: a.country || '',
        address: [a.street, a.city, a.zip].filter(Boolean).join(', '),
        plugs: Object.keys(s.plugs || {}),
        note: /network branded/.test(s.accessNotes) ? '' : s.accessNotes || '', hours: s.hours || '',
      }, s);
    });
  },

  // "[EV OTM] Chorley, UK - Matrix" -> brand "EV On The Move", name "Chorley, Matrix"
  splitName(raw) {
    const m = raw.match(/^\[([^\]]+)\]\s*(.*)$/);
    const brand = m ? (m[1] === 'EV OTM' ? 'EV On The Move' : m[1]) : '';
    return { brand, name: (m ? m[2] : raw).replace(/, UK\b/, '').replace(/\s*\(SC\)/, '').replace(/ - /g, ', ') };
  },

  // supercharge.info's own country names, where they differ from the standard English ones.
  placeName: country => ({ USA: 'the United States', 'United Kingdom': 'the UK', Netherlands: 'the Netherlands' }[country] || country),
  sameCountry(country, code) {
    if (!code) return false;
    const other = { us: 'USA', tr: 'Turkey', cz: 'Czech Republic' }[code];
    return country === other || country === new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase());
  },

  km(aLat, aLon, bLat, bLon) {
    const r = Math.PI / 180;
    const h = Math.sin((bLat - aLat) * r / 2) ** 2 +
      Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin((bLon - aLon) * r / 2) ** 2;
    return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
  },

  nearest(sites, lat, lon) {
    return sites.map(s => ({ ...s, km: Core.km(lat, lon, s.lat, s.lon) })).sort((a, b) => a.km - b.km);
  },

  // How far a site is from the nearest point of the route in km (off), how far along the route that
  // point is (at), and whether it is the route's own start or end. line is [[lon, lat], ...].
  offRoute(site, line) {
    const deg = 111.195, kx = deg * Math.cos(site.lat * Math.PI / 180);
    let off = Infinity, at = 0, along = 0;
    for (let i = 1; i < line.length; i++) {
      const ax = (line[i - 1][0] - site.lon) * kx, ay = (line[i - 1][1] - site.lat) * deg;
      const dx = (line[i][0] - site.lon) * kx - ax, dy = (line[i][1] - site.lat) * deg - ay;
      const len2 = dx * dx + dy * dy, len = Math.sqrt(len2);
      const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < off) { off = d; at = along + t * len; }
      along += len;
    }
    return { off, at, tip: at <= 0.05 ? 'start' : at >= along - 0.05 ? 'end' : '' };
  },

  // Sites within `reach` km of the route, in the order you meet them.
  // A site whose closest point is the very start of the route is behind you, so it is left out
  // unless it is close enough to be where you are now.
  alongRoute(sites, line, reach) {
    const rad = Math.PI / 180, deg = 111.195;
    let n = -90, s = 90, e = -180, w = 180;
    for (const [x, y] of line) { n = Math.max(n, y); s = Math.min(s, y); e = Math.max(e, x); w = Math.min(w, x); }
    const padY = reach / deg, padX = padY / Math.max(0.1, Math.cos(Math.max(Math.abs(n), Math.abs(s)) * rad));
    const found = [];
    for (const site of sites) {
      if (site.lat > n + padY || site.lat < s - padY || site.lon > e + padX || site.lon < w - padX) continue;
      const { off, at, tip } = Core.offRoute(site, line);
      if (off <= reach && (tip !== 'start' || off < 0.5)) found.push({ ...site, at });
    }
    return found.sort((a, b) => a.at - b.at);
  },

  // Adds real driving distance and extra minutes from a routing table whose first row is the
  // start and last row is the destination, then keeps sites within the allowed detour.
  detours(sites, table, maxMinutes) {
    const end = sites.length + 1, direct = table.durations[0][end];
    return sites.map((s, i) => {
      const there = table.durations[0][i + 1], onward = table.durations[i + 1][end];
      if (there == null || onward == null || direct == null) return null;
      return { ...s, km: table.distances[0][i + 1] / 1000, extra: Math.max(0, Math.round((there + onward - direct) / 60)) };
    }).filter(s => s && s.extra <= maxMinutes).sort((a, b) => a.km - b.km);
  },

  distance(km, units) {
    const n = units === 'mi' ? km / 1.609344 : km;
    return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units === 'mi' ? 'miles' : 'km'}`;
  },

  // For rough distances: whole numbers only.
  about(km, units) {
    const n = Math.round(units === 'mi' ? km / 1.609344 : km), [one, many] = units === 'mi' ? ['mile', 'miles'] : ['km', 'km'];
    return n < 1 ? `Less than a ${units === 'mi' ? 'mile' : 'kilometre'}` : `About ${n} ${n === 1 ? one : many}`;
  },

  plug(plugs) {
    const has = p => plugs.includes(p);
    if (has('ccs2')) return 'CCS';
    if (has('ccs1')) return 'NACS or CCS';
    if (has('nacs') || has('tpc')) return 'NACS, CCS needs adapter';
    if (has('gbt')) return 'GB/T';
    return '';
  },

  kml(sites) {
    const x = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    const marks = sites.map(s => {
      const about = [s.address, s.brand, s.stalls && `${s.stalls} stalls`, s.kw && `up to ${s.kw} kW`, Core.plug(s.plugs) && `Plug: ${Core.plug(s.plugs)}`, s.note, s.hours].filter(Boolean).join('\n');
      return `<Placemark><name>${x(s.name)}</name><description>${x(about)}</description><Point><coordinates>${s.lon},${s.lat}</coordinates></Point></Placemark>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Tesla chargers open to any car</name>\n${marks.join('\n')}\n</Document></kml>\n`;
  },
};
if (typeof module !== 'undefined') module.exports = Core;
