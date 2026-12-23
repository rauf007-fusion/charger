// Live traffic from TomTom. The person's own key is kept only on this device, never in this public code,
// and TomTom's answers are not saved.
const Traffic = {
  API: 'https://api.tomtom.com',
  get key() { return pref.get('tomtom') || ''; },
  set key(k) { pref.set('tomtom', k); },

  async get(path, params, key = this.key) {
    const q = new URLSearchParams(params);
    q.append('key', key);
    let r;
    try { r = await politeFetch(`${this.API}${path}?${q}`); }
    catch { throw new Error("Couldn't reach TomTom."); }
    if (r.status === 401 || r.status === 403) throw new Error("TomTom didn't accept your key.");
    if (r.status === 429) throw new Error("You've used up TomTom's free allowance for now.");
    if (!r.ok) throw new Error("TomTom couldn't work out this route.");
    return r.json();
  },

  // The quickest route right now through these points. full: with its line, junctions and traffic, not just times.
  async route(points, full, key) {
    const stops = points.map(p => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`).join(':');
    const body = await this.get(`/routing/1/calculateRoute/${stops}/json`, {
      traffic: true, travelMode: 'car', routeType: 'fastest', sectionType: 'traffic', language: 'en-GB',
      ...(full ? { instructionsType: 'text' } : { routeRepresentation: 'summaryOnly' }),
    }, key);
    const route = body.routes[0], { travelTimeInSeconds: seconds, trafficDelayInSeconds: delay = 0 } = route.summary;
    if (!full) return { seconds, delay };
    const legs = route.legs.map(l => l.points.map(p => [p.longitude, p.latitude])), line = legs.flat();
    // A motorway's own number comes before its European one.
    const road = (list = []) => list.find(n => !/^E\s?\d/.test(n)) || list[0] || '';
    const steps = (route.guidance?.instructions || []).map(i => ({ at: line[i.pointIndex] || [i.point.longitude, i.point.latitude], index: i.pointIndex, road: road(i.roadNumbers), exit: i.exitNumber || '' }));
    const jams = (route.sections || []).filter(s => s.sectionType === 'TRAFFIC').map(s => ({
      id: s.eventId, type: s.simpleCategory, delay: s.delayInSeconds || 0,
      path: line.slice(s.startPointIndex, s.endPointIndex + 1), km: Core.length(line, 0, s.startPointIndex),
      road: steps.filter(x => x.index <= s.startPointIndex).pop()?.road || '',
    })).filter(j => j.delay >= 60 || j.type === 'ROAD_CLOSURE');
    return { live: true, at: Date.now(), seconds, delay, line, stop: legs[0].length - 1, steps, jams };
  },

  // What is behind each delay, in words. Five at a time is TomTom's limit.
  async explain(jams) {
    const ids = [...new Set(jams.map(j => j.id).filter(Boolean))], known = new Map();
    for (let i = 0; i < ids.length; i += 5) {
      const body = await this.get('/traffic/services/5/incidentDetails', {
        ids: ids.slice(i, i + 5).join(), language: 'en-GB', fields: '{incidents{properties{id,events{description},from,to,roadNumbers}}}',
      });
      for (const x of body.incidents || []) if (x) known.set(x.properties.id, x.properties);
    }
    for (const j of jams) {
      const x = known.get(j.id);
      if (x) Object.assign(j, { what: x.events?.[0]?.description || '', from: x.from || '', to: x.to || '', road: x.roadNumbers?.[0] || j.road });
    }
  },

  // A short fixed trip in London, to see whether a key works.
  check(key) { return this.route([{ lat: 51.5074, lon: -0.1278 }, { lat: 51.5154, lon: -0.1410 }], false, key); },

  tiles() {
    return L.tileLayer(`${this.API}/traffic/map/4/tile/flow/relative-delay/{z}/{x}/{y}.png?thickness=6&key=${encodeURIComponent(this.key)}`,
      { pane: 'traffic', minZoom: 8, maxZoom: 19, opacity: 0.85, attribution: 'Traffic © TomTom' });
  },
};
