// Pure functions: no page or network access, so they can be tested on their own.
const Core = {
  // Statuses where drivers can charge today. EXPANDING sites stay open while stalls are added.
  usable: s => s.status === 'OPEN' || s.status === 'EXPANDING',

  // Keep only the fields the app shows, so the saved copy is small.
  trim(sites) {
    return sites.filter(s => Core.usable(s) && Number.isFinite(s.gps?.latitude) && Number.isFinite(s.gps?.longitude)).map(s => {
      const a = s.address || {};
      return {
        id: s.id, tesla: s.locationId || '', ...Core.splitName(s.name || ''),
        open: s.otherEVs === true, stalls: s.stallCount || 0, kw: s.powerKilowatt || 0,
        lat: s.gps.latitude, lon: s.gps.longitude,
        address: [a.street, a.city, a.zip].filter(Boolean).join(', '),
        plugs: Object.keys(s.plugs || {}),
        note: /network branded/.test(s.accessNotes) ? '' : s.accessNotes || '', hours: s.hours || '',
      };
    });
  },

  // "[EV OTM] Chorley, UK - Matrix" -> brand "EV On The Move", name "Chorley - Matrix"
  splitName(raw) {
    const m = raw.match(/^\[([^\]]+)\]\s*(.*)$/);
    const brand = m ? (m[1] === 'EV OTM' ? 'EV On The Move' : m[1]) : '';
    return { brand, name: (m ? m[2] : raw).replace(/, UK\b/, '').replace(/\s*\(SC\)/, '') };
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

  distance(km, units) {
    const n = units === 'mi' ? km / 1.609344 : km;
    return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units === 'mi' ? 'miles' : 'km'}`;
  },

  plug(plugs) {
    const has = p => plugs.includes(p);
    if (has('ccs2')) return 'CCS plug';
    if (has('ccs1')) return 'NACS and CCS plugs';
    if (has('nacs') || has('tpc')) return 'NACS plug (CCS cars need an adapter)';
    if (has('gbt')) return 'GB/T plug';
    return '';
  },

  kml(sites) {
    const x = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    const marks = sites.map(s => {
      const about = [s.address, s.brand, s.stalls && `${s.stalls} stalls`, s.kw && `up to ${s.kw} kW`, Core.plug(s.plugs), s.note, s.hours].filter(Boolean).join('\n');
      return `<Placemark><name>${x(s.name)}</name><description>${x(about)}</description><Point><coordinates>${s.lon},${s.lat}</coordinates></Point></Placemark>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Tesla chargers open to any car</name>\n${marks.join('\n')}\n</Document></kml>\n`;
  },
};
if (typeof module !== 'undefined') module.exports = Core;
