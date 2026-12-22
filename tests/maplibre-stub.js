// Stand-in for MapLibre GL so the online-map code path can be tested without internet.
(() => {
  const instances = [];
  class LngLatBounds {
    constructor() { this.pts = []; }
    extend(p) { this.pts.push(p); return this; }
  }
  class Map {
    constructor(opts) {
      this.opts = opts;
      this.handlers = {};
      this.sources = {};
      this.layers = [];
      this.calls = { easeTo: 0, fitBounds: 0, panTo: 0, setStyle: 0 };
      this.zoom = opts.zoom;
      instances.push(this);
      setTimeout(() => this.fire('style.load'), 30);
    }
    on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); return this; }
    fire(ev, data) { (this.handlers[ev] || []).forEach(fn => fn(data || {})); }
    isStyleLoaded() { return true; }
    addSource(id, def) { this.sources[id] = { data: def.data, setData: (d) => { this.sources[id].data = d; } }; }
    getSource(id) { return this.sources[id]; }
    addLayer(l) { this.layers.push(l.id); }
    getLayer(id) { return this.layers.includes(id) ? { id } : undefined; }
    removeLayer(id) { this.layers = this.layers.filter(x => x !== id); }
    removeSource(id) { delete this.sources[id]; }
    easeTo() { this.calls.easeTo++; }
    fitBounds() { this.calls.fitBounds++; }
    panTo() { this.calls.panTo++; }
    getZoom() { return this.zoom; }
    getBounds() { return { contains: () => true }; }
    resize() {}
    setStyle(url) { this.calls.setStyle++; this.opts.style = url; this.sources = {}; this.layers = []; setTimeout(() => this.fire('style.load'), 30); }
  }
  window.maplibregl = { Map, LngLatBounds, __instances: instances };
})();
