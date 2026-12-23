// The map: numbered pins match the list, small dots are every other site in the catalogue.
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const MapView = {
  map: null, dots: null, pins: null, dotsFor: '', fittedFor: null,

  create() {
    const map = L.map('map', { zoomControl: false, dragging: !matchMedia('(pointer: coarse)').matches, scrollWheelZoom: false, worldCopyJump: true });
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    L.tileLayer(TILES, { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>' }).addTo(map);
    map.attributionControl.setPrefix('');
    this.canvas = L.canvas({ tolerance: 8 });
    this.dots = L.layerGroup().addTo(map);
    this.pins = L.featureGroup().addTo(map);
    this.map = map;
    $('mapBig').addEventListener('click', () => this.full ? history.back() : this.expand());
    addEventListener('popstate', () => { if (this.full) this.collapse(); });
    addEventListener('keydown', e => { if (e.key === 'Escape' && this.full) history.back(); });
    new ResizeObserver(() => map.invalidateSize()).observe($('map'));
  },

  // Full screen lets one finger move the map. Inline, one finger scrolls the page instead.
  expand() {
    this.full = true;
    history.pushState({ map: true }, '');
    $('mapSection').classList.add('full');
    document.body.classList.add('locked');
    $('mapBig').textContent = 'Close map';
    this.map.dragging.enable(); this.map.scrollWheelZoom.enable();
  },
  collapse() {
    this.full = false;
    $('mapSection').classList.remove('full');
    document.body.classList.remove('locked');
    $('mapBig').textContent = 'Full-screen map';
    if (matchMedia('(pointer: coarse)').matches) this.map.dragging.disable();
    this.map.scrollWheelZoom.disable();
  },

  popup(s) {
    const near = s.km ?? Core.km(here.lat, here.lon, s.lat, s.lon);
    return el('div', { className: 'pop' },
      el('strong', { textContent: s.name }),
      el('p', { textContent: `${Core.distance(near, units)}${trip && s.extra === undefined ? ' in a straight line' : ''}` }),
      trip && s.extra !== undefined && el('p', { textContent: adds(s) }),
      !s.open && el('p', { className: 'only', textContent: 'Tesla cars only' }),
      el('p', { textContent: [s.brand, facts(s)].filter(Boolean).join(', ') }),
      notes(s) && el('p', { textContent: notes(s) }),
      s.open && el('div', { className: 'links' },
        link('Google Maps', trip && s.extra !== undefined ? stopThenOn(s) : directions(s)),
        link('Waze', waze(s)),
        s.tesla && link('Check on Tesla', teslaPage(s))));
  },

  // Every site as a dot. Only redrawn when the list or the Tesla-only choice changes.
  drawDots() {
    const key = `${data.at} ${$('showTesla').checked}`;
    if (key === this.dotsFor) return;
    this.dotsFor = key;
    this.dots.clearLayers();
    for (const s of data.sites) {
      if (!s.open && !$('showTesla').checked) continue;
      L.circleMarker([s.lat, s.lon], { renderer: this.canvas, radius: 5, weight: 1.5, color: '#fff', fillColor: s.open ? '#0a4a9c' : '#8a8f96', fillOpacity: 1 })
        .bindPopup(() => this.popup(s), { maxWidth: 260 }).addTo(this.dots);
    }
  },

  // listed: the sites shown on the page, in order.
  show(listed) {
    if (!window.L) { $('mapSection').hidden = true; return; }
    if (!this.map) this.create();
    this.pins.clearLayers();
    if (trip) L.polyline(trip.line.map(([x, y]) => [y, x]), { color: '#d6127e', weight: 5, opacity: 0.8, interactive: false }).addTo(this.pins);
    const icon = (className, text, size, anchor) => L.divIcon({ className, html: el('span', { textContent: text }), iconSize: size, iconAnchor: anchor, popupAnchor: [0, -anchor[1] + 4] });
    listed.forEach((s, i) => L.marker([s.lat, s.lon], {
      icon: icon(`pin${i ? '' : ' first'}${s.open ? '' : ' closed'}`, `${i + 1}`, [32, 40], [16, 40]),
      title: `${i + 1}. ${s.name}`, zIndexOffset: 1000 - i * 10,
    }).bindPopup(() => this.popup(s), { maxWidth: 260 }).addTo(this.pins));
    const mark = (p, className, text, title) => L.marker([p.lat, p.lon], { icon: icon(className, text, [22, 22], [11, 11]), title, zIndexOffset: -1000, interactive: false }).addTo(this.pins);
    mark(here, 'me', '', 'Start');
    if (trip) mark(trip.dest, 'end', '', trip.dest.name);

    const view = trip || here;
    if (view !== this.fittedFor) {
      this.fittedFor = view;
      const points = trip ? [...trip.line.map(([x, y]) => [y, x]), ...listed.map(p => [p.lat, p.lon])] : [here, ...listed.slice(0, 4)].map(p => [p.lat, p.lon]);
      this.map.invalidateSize();
      this.map.fitBounds(L.latLngBounds(points), { padding: [36, 44], maxZoom: 14, animate: false });
    }
    this.drawDots();
  },
};
