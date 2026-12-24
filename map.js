// The map: numbered pins match the list, small dots are every other site in the catalogue.
// Blue is open to any car, red is for Tesla cars only.
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OPEN = '#0a4a9c', TESLA_ONLY = '#cc2200';
const MapView = {
  map: null, dots: null, pins: null, detour: null, detourFor: null, flow: null, dotsFor: 0, fittedFor: null, markers: new Map(),

  ready() {
    if (!window.L) return false;
    if (this.map) return true;
    const map = L.map('map', { zoomControl: false, scrollWheelZoom: true, worldCopyJump: true }).setView([30, 0], 2);
    const key = L.control({ position: 'bottomleft' });
    key.onAdd = () => el('ul', { className: 'key', ariaLabel: 'Map key' }, el('li', { textContent: 'Any car' }), el('li', { className: 'tesla', textContent: 'Tesla only' }));
    key.addTo(map);
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    L.tileLayer(TILES, { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>' }).addTo(map);
    map.attributionControl.setPrefix('');
    this.canvas = L.canvas({ tolerance: 8 });
    this.dots = L.layerGroup().addTo(map);
    this.pins = L.featureGroup().addTo(map);
    this.detour = L.featureGroup().addTo(map);
    map.createPane('traffic').style.zIndex = 250; // above the map's own tiles, below everything else
    this.map = map;
    map.on('click', () => showSheet(false));
    map.on('zoomend', () => {
      const size = this.dotSize();
      if (size !== this.dotNow) { this.dotNow = size; this.dots.eachLayer(d => d.setRadius(size)); }
    });
    new ResizeObserver(() => map.invalidateSize()).observe($('map'));
    return true;
  },

  // Room taken by the journey card, which sits on top of the map on a phone.
  top() {
    const card = $('card').getBoundingClientRect(), map = $('map').getBoundingClientRect();
    return card.left < map.right && card.right > map.left ? Math.max(0, card.bottom - map.top) : 0;
  },
  // Room taken by the results at the bottom on a phone: the closed bar, or the whole panel when it's open.
  bottom(closed = false) {
    if (matchMedia('(min-width:900px)').matches) return 0;
    return closed || !$('sheet').classList.contains('open') ? parseFloat(getComputedStyle($('sheet')).minHeight) : $('sheet').offsetHeight;
  },
  fit(points, maxZoom = 14) {
    this.map.invalidateSize();
    this.map.fitBounds(L.latLngBounds(points), { paddingTopLeft: [30, this.top() + 48], paddingBottomRight: [30, this.bottom(true) + 64], maxZoom, animate: false });
  },

  popup(site, layer) {
    const s = trip?.sites.find(x => x.id === site.id) || site; // a dot under a pin shows the pin's details
    const away = here && (!trip || onTrip(s) ? Core.distance : Core.about)(s.km ?? Core.km(here.lat, here.lon, s.lat, s.lon), units);
    return el('div', { className: 'pop' },
      el('strong', { textContent: s.name }),
      ...(trip ? this.offRoute(s, layer) : []),
      here && !(trip && !onTrip(s) && Core.offRoute(s, trip.line).tip === 'start') && el('p', { textContent: trip ? `${away} from your start` : away }),
      !s.open && el('p', { className: 'only', textContent: 'Tesla cars only' }),
      el('p', { textContent: summary(s) }),
      Prices.block(s),
      checkMark(s),
      notes(s) && el('p', { textContent: notes(s) }),
      s.open && actions(s));
  },
  // How far the site is off the route, the time it adds and the way there and back.
  offRoute(s, layer) {
    const { off, tip } = Core.offRoute(s, trip.line), t = trip;
    const from = { start: 'from your start', end: `from ${t.dest.name}` }[tip] || 'off your route';
    const line = (textContent, className = '') => el('p', { textContent, className });
    const distance = line(`${Core.about(off, units)} ${from}`, 'off');
    if (!s.open || (!onTrip(s) && off > ASK_WITHIN)) return [distance];
    const known = t.asked?.get(s.id);
    if (known) {
      this.drawDetour(known.path);
      return [distance, line(known.extra ? `Adds about ${Core.time(known.extra * 60)}${t.live ? ' in traffic now' : ''}` : 'Adds no extra time'),
        ...wayParts(known)];
    }
    const time = line(this.failed === s.id ? (onTrip(s) ? adds(s) : 'Extra time not available just now') : `${onTrip(s) ? `${adds(s)}. ` : ''}Checking the way there…`);
    if (this.failed === s.id) { this.failed = null; return [distance, time]; }
    const ask = again => setTimeout(async () => {
      const open = () => trip === t && layer.isPopupOpen();
      if (!open()) return;
      try { await viaStop(s, t); }
      catch { if (again) return ask(false); this.failed = s.id; }
      if (open()) layer.getPopup().update();
    }, again ? 250 : 2000);
    ask(true); // the free route service is sometimes too busy, so try twice
    return [distance, time];
  },
  // The way off the route, to the site and back on.
  drawDetour(path) {
    if (!this.ready()) return;
    this.detour.clearLayers();
    if (path.length < 2) return;
    const line = path.map(([x, y]) => [y, x]);
    L.polyline(line, { color: '#10202f', weight: 9, interactive: false }).addTo(this.detour);
    L.polyline(line, { color: '#ffd400', weight: 5, interactive: false }).addTo(this.detour);
  },
  zoomDetour(path) {
    this.map.closePopup();
    showSheet(false);
    this.drawDetour(path);
    this.fit(path.map(([x, y]) => [y, x]), 16);
  },
  // Colours slow roads, for people who have turned live traffic on.
  drawTraffic() {
    if (!this.ready()) return;
    this.flow?.remove();
    this.flow = Traffic.key && $('flow').checked ? Traffic.tiles().addTo(this.map) : null;
  },
  // The room left for a card is worked out as it opens, because the journey card changes size.
  bindPopup(layer, s) {
    return layer.bindPopup(() => {
      showSheet(false);
      const top = this.top() + 10, bottom = this.bottom() + 28, size = this.map.getSize(), width = Math.min(290, size.x - 54);
      Object.assign(layer.getPopup().options, {
        minWidth: width, maxWidth: width, maxHeight: Math.max(150, size.y - top - bottom - 22),
        autoPanPaddingTopLeft: [10, top], autoPanPaddingBottomRight: [10, bottom],
      });
      return this.popup(s, layer);
    });
  },

  dotSize() { const z = this.map.getZoom(); return z < 5 ? 2.5 : z < 7 ? 3.5 : 5; },

  // Every site as a dot, open ones on top. Only redrawn when the site list changes.
  drawDots() {
    if (data.at === this.dotsFor) return;
    this.dotsFor = data.at;
    this.dots.clearLayers();
    this.dotNow = this.dotSize();
    for (const s of [...data.sites].sort((a, b) => a.open - b.open)) {
      this.bindPopup(L.circleMarker([s.lat, s.lon], { renderer: this.canvas, radius: this.dotNow, weight: 1, color: '#fff', fillColor: s.open ? OPEN : TESLA_ONLY, fillOpacity: 1 }), s)
        .addTo(this.dots);
    }
  },

  overview(sites) {
    if (!this.ready()) return;
    // Leave out the few most remote sites so one far-off island doesn't shrink the country.
    const cut = list => { const v = list.sort((a, b) => a - b), n = Math.floor(v.length * 0.01); return [v[n], v[v.length - 1 - n]]; };
    const [s, n] = cut(sites.map(p => p.lat)), [w, e] = cut(sites.map(p => p.lon));
    // On a short screen let the country run under the card, so it isn't squeezed into the gap below.
    this.map.invalidateSize();
    const bottom = this.bottom(true) + 24, top = Math.max(8, Math.min(this.top() + 8, this.map.getSize().y - bottom - 360));
    this.map.fitBounds([[s, w], [n, e]], { paddingTopLeft: [8, top], paddingBottomRight: [8, bottom], animate: false });
    this.drawDots();
  },

  focus(s) {
    const marker = this.markers.get(s.id);
    if (!marker) return;
    this.map.closePopup();
    // Centre it in the part of the map that isn't covered.
    const middle = this.map.project(marker.getLatLng()).add([0, (this.bottom() - this.top()) / 2]);
    this.map.panTo(this.map.unproject(middle), { animate: false });
    if (matchMedia('(min-width:900px)').matches) marker.openPopup();
  },

  // listed: the sites shown on the page, in order.
  show(listed) {
    if (!this.ready()) return;
    this.pins.clearLayers();
    this.markers.clear();
    if (!trip) this.detour.clearLayers();
    const line = trip ? trip.line.map(([x, y]) => [y, x]) : [];
    if (trip) {
      L.polyline(line, { color: '#fff', weight: 9, opacity: 0.9, interactive: false }).addTo(this.pins);
      L.polyline(line, { color: '#e0218a', weight: 5, interactive: false }).addTo(this.pins);
      for (const j of trip.jams || []) L.polyline(j.path.map(([x, y]) => [y, x]), { color: j.type === 'ROAD_CLOSURE' ? '#10202f' : '#ff7a00', weight: 5, interactive: false }).addTo(this.pins);
    }
    const icon = (className, text, size, anchor) => L.divIcon({ className, html: el('span', { textContent: text }), iconSize: size, iconAnchor: anchor, popupAnchor: [0, -anchor[1] + 4] });
    listed.forEach((s, i) => {
      const [w, h] = i ? [32, 39] : [42, 51];
      const marker = this.bindPopup(L.marker([s.lat, s.lon], {
        icon: icon(`pin${i ? '' : ' first'}${s.open ? '' : ' closed'}`, `${i + 1}`, [w, h], [w / 2, h]),
        title: `${i + 1}. ${s.name}`, zIndexOffset: 1000 - i * 10,
      }), s).addTo(this.pins);
      this.markers.set(s.id, marker);
    });
    const mark = (p, className, title) => L.marker([p.lat, p.lon], { icon: icon(className, '', [22, 22], [11, 11]), title, zIndexOffset: -1000, interactive: false }).addTo(this.pins);
    mark(here, 'me', 'Start');
    if (trip) mark(trip.dest, 'end', trip.dest.name);

    const view = trip || here;
    if (view !== this.fittedFor) {
      this.fittedFor = view;
      this.fit([...line, [here.lat, here.lon], ...listed.slice(0, trip ? undefined : 4).map(p => [p.lat, p.lon])]);
    }
    this.drawDots();
  },
};
