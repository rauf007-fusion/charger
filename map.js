// The map: numbered pins match the list, small dots are every other site in the catalogue.
// Blue is open to any car, red is for Tesla cars only.
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OPEN = '#0a4a9c', TESLA_ONLY = '#cc2200';
const MapView = {
  map: null, dots: null, pins: null, dotsFor: 0, fittedFor: null, markers: new Map(),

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
    this.map = map;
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
  fit(points, maxZoom = 14) {
    this.map.invalidateSize();
    this.map.fitBounds(L.latLngBounds(points), { paddingTopLeft: [30, this.top() + 48], paddingBottomRight: [30, 60], maxZoom, animate: false });
  },

  popup(s) {
    return el('div', { className: 'pop' },
      el('strong', { textContent: s.name }),
      here && el('p', { textContent: Core.distance(s.km ?? Core.km(here.lat, here.lon, s.lat, s.lon), units) + (trip && !onTrip(s) ? ' in a straight line' : '') + (onTrip(s) ? `. ${adds(s)}` : '') }),
      !s.open && el('p', { className: 'only', textContent: 'Tesla cars only' }),
      el('p', { textContent: summary(s) }),
      notes(s) && el('p', { textContent: notes(s) }),
      s.open && actions(s));
  },
  popupOptions() { return { maxWidth: 250, minWidth: 210, autoPanPaddingTopLeft: [10, this.top() + 10], autoPanPaddingBottomRight: [10, 30] }; },

  dotSize() { const z = this.map.getZoom(); return z < 5 ? 2.5 : z < 7 ? 3.5 : 5; },

  // Every site as a dot, open ones on top. Only redrawn when the site list changes.
  drawDots() {
    if (data.at === this.dotsFor) return;
    this.dotsFor = data.at;
    this.dots.clearLayers();
    this.dotNow = this.dotSize();
    for (const s of [...data.sites].sort((a, b) => a.open - b.open)) {
      L.circleMarker([s.lat, s.lon], { renderer: this.canvas, radius: this.dotNow, weight: 1, color: '#fff', fillColor: s.open ? OPEN : TESLA_ONLY, fillOpacity: 1 })
        .bindPopup(() => this.popup(s), this.popupOptions()).addTo(this.dots);
    }
  },

  overview(sites) {
    if (!this.ready()) return;
    // Leave out the few most remote sites so one far-off island doesn't shrink the country.
    const cut = list => { const v = list.sort((a, b) => a - b), n = Math.floor(v.length * 0.01); return [v[n], v[v.length - 1 - n]]; };
    const [s, n] = cut(sites.map(p => p.lat)), [w, e] = cut(sites.map(p => p.lon));
    // Let the country run under the card here, so it isn't squeezed into the gap below.
    this.map.invalidateSize();
    this.map.fitBounds([[s, w], [n, e]], { paddingTopLeft: [8, 8], paddingBottomRight: [8, 30], animate: false });
    this.drawDots();
  },

  focus(s) {
    const marker = this.markers.get(s.id);
    if (!marker) return;
    this.map.closePopup();
    this.map.panTo(marker.getLatLng(), { animate: false });
    if (matchMedia('(min-width:900px)').matches) marker.openPopup();
  },

  // listed: the sites shown on the page, in order.
  show(listed) {
    if (!this.ready()) return;
    this.pins.clearLayers();
    this.markers.clear();
    const line = trip ? trip.line.map(([x, y]) => [y, x]) : [];
    if (trip) {
      L.polyline(line, { color: '#fff', weight: 9, opacity: 0.9, interactive: false }).addTo(this.pins);
      L.polyline(line, { color: '#e0218a', weight: 5, interactive: false }).addTo(this.pins);
    }
    const icon = (className, text, size, anchor) => L.divIcon({ className, html: el('span', { textContent: text }), iconSize: size, iconAnchor: anchor, popupAnchor: [0, -anchor[1] + 4] });
    listed.forEach((s, i) => {
      const [w, h] = i ? [32, 39] : [42, 51];
      const marker = L.marker([s.lat, s.lon], {
        icon: icon(`pin${i ? '' : ' first'}${s.open ? '' : ' closed'}`, `${i + 1}`, [w, h], [w / 2, h]),
        title: `${i + 1}. ${s.name}`, zIndexOffset: 1000 - i * 10,
      }).bindPopup(() => this.popup(s), this.popupOptions()).addTo(this.pins);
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
