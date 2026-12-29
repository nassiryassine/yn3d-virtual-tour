// 360° tour viewer, used by the public tour page and by the tour editor.
const Tour360 = (() => {
  const LIB = 'https://cdn.jsdelivr.net/npm/marzipano@0.10.2/dist/marzipano.js';
  let lib;
  const load = () => lib ||= new Promise((ok, no) => {
    if (window.Marzipano) return ok();
    const s = document.createElement('script'); s.src = LIB; s.onload = ok;
    s.onerror = () => { lib = null; no(new Error('viewer')); }; document.head.append(s);
  });
  const svg = d => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>';
  const ICON = {
    go: svg('M5 15l7-7 7 7'), text: svg('M12 11v6M12 7v.5'), image: svg('M4 6h16v12H4zM4 16l5-5 4 4 3-3 4 4'), video: svg('M9 6l9 6-9 6z'),
    audio: svg('M5 10v4h3l5 4V6l-5 4zM16.500 9a4 4 0 010 6'), link: svg('M8 16L17 7M10 7h7v7'),
    plus: svg('M12 6v12M6 12h12'), minus: svg('M6 12h12'), play: svg('M9 6l9 6-9 6z'), pause: svg('M9 6v12M15 6v12'), plan: svg('M4 5h16v14H4zM10 5v6M4 14h6M14 19v-7h6'), gyro: svg('M8 5h8v14H8zM4 9c-1.300 2-1.300 4 0 6M20 9c1.300 2 1.300 4 0 6'), full: svg('M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4'), strip: svg('M4 7h5v10H4zM10.500 7h5v10h-5zM17 7h3v10h-3z')
  };
  // Arrow styles. Shapes marked solid are filled instead of drawn as lines.
  const SHAPES = {
    chevron: 'M5 15l7-7 7 7', double: 'M5 12l7-7 7 7M5 19l7-7 7 7', arrow: 'M12 20V5M5 12l7-7 7 7', bold: 'M12 3l8 9h-5v9H9v-9H4z', triangle: 'M12 4l9 16H3z', nav: 'M12 3l8 18-8-5-8 5z',
    steps: 'M7.500 7c1.700 0 2.500 2 2.300 4.300L9.300 14H6l-.7-2.700C4.800 9 5.800 7 7.500 7zM6.200 16h3v1.800a1.500 1.500 0 01-3 0zM16.500 3c1.700 0 2.700 2 2.200 4.300L18 10h-3.300l-.5-2.700C14 5 14.800 3 16.500 3zM14.800 12h3v1.800a1.500 1.500 0 01-3 0z',
    door: 'M6 21V3h12v18M3 21h18M14.500 12v.5', stairs: 'M3 20h5v-5h5v-5h5V5h3', pin: 'M12 21s7-6.500 7-12a7 7 0 10-14 0c0 5.500 7 12 7 12zM12 11.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5z', dot: 'M12 6a6 6 0 100 12 6 6 0 000-12z'
  };
  const SOLID = ['bold', 'triangle', 'nav', 'steps', 'dot'];
  const LOOK = { shape: 'chevron', ground: 'fill', color: '#e8501e', size: 1, turn: 0, flat: false, pulse: false, name: true };
  const light = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 > 165; };
  const art = look => {
    const k = { ...LOOK, ...look }, i = document.createElement('i');
    i.className = 't-art ' + k.ground + (SOLID.includes(k.shape) ? ' solid' : '') + (k.flat ? ' flat' : '') + (k.pulse ? ' pulse' : '');
    i.style.setProperty('--c', k.color); i.style.setProperty('--ink', k.ground === 'fill' ? (light(k.color) ? '#15191a' : '#fff') : k.color);
    i.innerHTML = svg(SHAPES[k.shape] || SHAPES.chevron); i.firstChild.style.rotate = k.turn + 'deg'; return i;
  };
  const node = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html) n.innerHTML = html; return n; };
  const button = (cls, icon, label) => { const b = node('button', cls, icon); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label; return b; };
  const film = url => {
    let m;
    if ((m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/))) return 'https://www.youtube-nocookie.com/embed/' + m[1] + '?rel=0&playsinline=1';
    if ((m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/))) return 'https://player.vimeo.com/video/' + m[1];
    if ((m = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/))) return 'https://drive.google.com/file/d/' + m[1] + '/preview';
    return '';
  };

  class Viewer {
    // on: { scene, place, select, move } are only used by the editor.
    constructor(root, data, { editing = false, logo = '', home = '', on = {} } = {}) {
      Object.assign(this, { root, data, editing, logo, home, on, scenes: new Map(), current: null, placing: false, spinning: false });
      root.classList.add('t360'); root.dir = 'ltr';
      root.innerHTML = '<div class="t-pane"></div><div class="t-top"><a class="t-logo"></a><p class="t-name" dir="auto"></p></div><div class="t-plan" hidden></div><p class="t-note" role="status" hidden></p><div class="t-foot"><div class="t-strip"></div><div class="t-tools"></div></div>';
      this.$ = s => root.querySelector(s);
      this.pane = this.$('.t-pane');
      const M = window.Marzipano;
      this.viewer = new M.Viewer(this.pane, { controls: { mouseViewMode: 'drag' } });
      const gl = document.createElement('canvas').getContext('webgl');
      this.maxTexture = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 4096;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      this.spin = M.autorotate({ yawSpeed: 0.05, targetPitch: 0 });
      this.sizes = new ResizeObserver(() => this.viewer.updateSize()); this.sizes.observe(this.pane);
      this.tools(); this.placeEvents(); this.refresh();
      this.pane.addEventListener('pointerdown', () => { if (this.spinning) this.setSpin(false); });
    }
    destroy() { this.setGyro(false); this.sizes.disconnect(); this.viewer.destroy(); this.root.innerHTML = ''; }

    scene(id) { return this.data.scenes.find(s => s.id === id); }
    refresh() { this.brand(); this.strip(); this.plan(); this.$('.t-tools [data-t=plan]').hidden = !this.data.floors.length; }
    brand() {
      const a = this.$('.t-logo'), src = this.data.logo || this.logo;
      a.hidden = this.data.hideLogo; a.replaceChildren();
      if (src) { const i = node('img'); i.src = src; i.alt = 'Logo'; a.append(i); } else a.innerHTML = 'YN<i>.</i>';
      if (this.home && !this.editing) { a.href = this.home; a.target = '_top'; }
    }
    note(text) { const n = this.$('.t-note'); n.textContent = text; n.hidden = !text; }

    /* ----- scenes ----- */
    build(s) {
      const M = window.Marzipano, levels = [];
      if (s.small && s.width === 8192) levels.push({ width: 4096, url: s.small });
      if (s.width <= this.maxTexture || !levels.length) levels.push({ width: s.width, url: s.image });
      const source = new M.ImageUrlSource(tile => ({ url: levels[tile.z].url }));
      const portrait = this.pane.clientHeight > this.pane.clientWidth;
      const view = new M.RectilinearView({ ...s.view, fov: portrait ? Math.max(s.view.fov, 1.55) : s.view.fov }, M.RectilinearView.limit.traditional(s.width, 110 * Math.PI / 180, 125 * Math.PI / 180));
      const scene = this.viewer.createScene({ source, geometry: new M.EquirectGeometry(levels.map(l => ({ width: l.width }))), view, pinFirstLevel: true });
      view.addEventListener('change', () => { if (this.current === s.id) this.heading(); });
      const entry = { scene, view, source, spots: new Map() };
      this.scenes.set(s.id, entry); this.spots(s.id);
      return entry;
    }
    show(id, from) {
      const s = this.scene(id); if (!s) return;
      const e = this.scenes.get(id) || this.build(s);
      // Coming through an arrow, keep walking the same way: face away from the arrow that leads back.
      const back = from && s.spots.find(h => h.kind === 'go' && h.to === from);
      if (!this.editing || !from) e.view.setParameters(back ? { yaw: back.yaw + Math.PI, pitch: 0 } : { yaw: s.view.yaw, pitch: s.view.pitch });
      this.current = id; this.note(this.loaded(e) ? '' : 'Loading…');
      // Marzipano keeps retrying a failed image, so the message clears itself once the image arrives.
      const stage = this.viewer.stage();
      const stop = () => { stage.removeEventListener('renderComplete', ready); e.source.removeEventListener('networkError', failed); };
      const ready = () => { if (this.current !== id) stop(); else if (this.loaded(e)) { this.note(''); stop(); } };
      const failed = () => { if (this.current === id && !this.loaded(e)) this.note('This view could not be loaded. Check the connection and try again.'); };
      stage.addEventListener('renderComplete', ready); e.source.addEventListener('networkError', failed);
      e.scene.switchTo({ transitionDuration: matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 700 });
      this.$('.t-name').textContent = s.name;
      this.root.querySelectorAll('.t-strip button').forEach(b => { const on = b.dataset.id === id; b.setAttribute('aria-current', on); if (on) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
      const floor = this.data.floors.findIndex(f => f.pins.some(p => p.scene === id));
      if (floor >= 0) this.floor = floor;
      this.plan(); this.on.scene?.(id); if (this.spinning) this.viewer.startMovement(this.spin);
      if (this.idle && !this.gyro) this.viewer.setIdleMovement(6000, this.spin);
    }
    loaded(e) { const st = e.scene.layer().textureStore(), g = e.scene.layer().geometry(); return g.levelTiles(g.levelList[0]).some(t => st.query(t).hasTexture); }
    remove(id) { const e = this.scenes.get(id); if (e) { this.viewer.destroyScene(e.scene); this.scenes.delete(id); } if (this.current === id) this.current = null; }
    look() { const v = this.scenes.get(this.current)?.view; return v ? { yaw: v.yaw(), pitch: v.pitch(), fov: v.fov() } : null; }
    face(yaw, pitch) { const e = this.scenes.get(this.current); e?.scene.lookTo({ yaw, pitch }, { transitionDuration: 400 }); }

    /* ----- arrows and points ----- */
    spots(id) {
      const e = this.scenes.get(id), s = this.scene(id); if (!e || !s) return;
      const box = e.scene.hotspotContainer();
      e.spots.forEach(x => box.destroyHotspot(x)); e.spots.clear();
      for (const h of s.spots) {
        const target = h.kind === 'go' && this.scene(h.to), label = h.title || (target ? target.name : '');
        const b = button('t-spot ' + (h.kind === 'go' ? 'go' : 'info') + (this.editing && h.kind === 'go' && !target ? ' lost' : ''), h.kind === 'go' ? '' : ICON[h.kind], label || 'Point');
        if (h.kind === 'go') { const k = { ...LOOK, ...h.look }; b.append(art(k)); b.style.setProperty('--s', k.size); b.classList.toggle('noname', !k.name); }
        b.dataset.id = h.id; b.removeAttribute('title');
        if (label) { const l = node('span'); l.dir = 'auto'; l.textContent = label; b.append(l); }
        const spot = box.createHotspot(b, { yaw: h.yaw, pitch: h.pitch });
        e.spots.set(h.id, spot); this.spotEvents(b, h, spot, e);
      }
      this.mark();
    }
    mark(id = this.selected) { this.selected = id; this.root.querySelectorAll('.t-spot').forEach(b => b.classList.toggle('on', this.editing && b.dataset.id === id)); }
    at(ev, view) { const r = this.pane.getBoundingClientRect(); return view.screenToCoordinates({ x: ev.clientX - r.left, y: ev.clientY - r.top }); }
    spotEvents(b, h, spot, e) {
      let moved = false, down = null;
      ['touchstart', 'mousedown'].forEach(t => b.addEventListener(t, ev => ev.stopPropagation(), { passive: true }));
      b.onpointerdown = ev => { ev.stopPropagation(); moved = false; if (this.editing) { down = [ev.clientX, ev.clientY]; b.setPointerCapture(ev.pointerId); } };
      b.onpointermove = ev => {
        if (!down || (!moved && Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) < 5)) return;
        moved = true; const c = this.at(ev, e.view); if (c) { h.yaw = c.yaw; h.pitch = c.pitch; spot.setPosition(c); }
      };
      b.onpointerup = b.onpointercancel = () => { if (down && moved) this.on.move?.(h); down = null; };
      b.onclick = ev => {
        ev.stopPropagation(); if (moved) { moved = false; return; }
        if (this.editing) return this.on.select?.(h);
        if (h.kind === 'go') return this.show(h.to, this.current);
        if (h.kind === 'link') { if (h.url) window.open(h.url, '_blank', 'noopener'); return; }
        this.open(h);
      };
    }
    placeEvents() {
      let down = null;
      this.pane.addEventListener('pointerdown', ev => { down = [ev.clientX, ev.clientY]; }, true);
      this.pane.addEventListener('click', ev => {
        if (!this.placing || !this.current || !down || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 6) return;
        const c = this.at(ev, this.scenes.get(this.current).view); if (!c) return;
        const kind = this.placing; this.place(false); this.on.place?.(kind, c);
      });
    }
    place(kind) { this.placing = kind; this.root.classList.toggle('placing', !!kind); }
    open(h) {
      this.$('.t-card')?.remove();
      const d = node('dialog', 't-card'), x = button('t-x', '', 'Close'); x.textContent = 'Close';
      if (h.title) { const t = node('h2'); t.dir = 'auto'; t.textContent = h.title; d.append(t); }
      if (h.url && h.kind === 'image') { const i = node('img'); i.src = h.url; i.alt = h.title; d.append(i); }
      if (h.url && h.kind === 'audio') { const a = node('audio'); a.controls = a.autoplay = true; a.src = h.url; d.append(a); }
      if (h.url && h.kind === 'video') {
        const src = film(h.url), v = node(src ? 'iframe' : 'video'); v.src = src || h.url;
        if (src) { v.title = h.title || 'Video'; v.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture'; v.allowFullscreen = true; v.referrerPolicy = 'strict-origin-when-cross-origin'; } else v.controls = true;
        d.append(v);
      }
      if (h.text) { const p = node('p'); p.dir = 'auto'; p.textContent = h.text; d.append(p); }
      d.append(x); this.root.append(d);
      x.onclick = () => d.close(); d.onclick = ev => { if (ev.target === d) d.close(); }; d.onclose = () => d.remove(); d.showModal();
    }

    /* ----- thumbnails, plan, controls ----- */
    strip() {
      const s = this.$('.t-strip'); s.hidden = !this.data.strip || this.data.scenes.length < 2;
      s.replaceChildren(...this.data.scenes.map(x => {
        const b = node('button'); b.type = 'button'; b.dataset.id = x.id; b.setAttribute('aria-current', x.id === this.current);
        const i = node('img'); i.src = x.thumb || x.small || x.image; i.alt = ''; i.loading = 'lazy';
        const l = node('span'); l.dir = 'auto'; l.textContent = x.name; b.append(i, l); b.onclick = () => this.show(x.id); return b;
      }));
    }
    plan() {
      const box = this.$('.t-plan'), floors = this.data.floors; box.replaceChildren();
      if (!floors.length) { box.hidden = true; return; }
      const f = floors[this.floor = Math.min(this.floor || 0, floors.length - 1)];
      if (floors.length > 1) {
        const sel = node('select'); sel.setAttribute('aria-label', 'Floor');
        floors.forEach((x, i) => sel.append(new Option(x.name || 'Floor ' + (i + 1), i, false, i === this.floor)));
        sel.onchange = () => { this.floor = Number(sel.value); this.plan(); }; box.append(sel);
      }
      const map = node('div', 't-map'), i = node('img'); i.src = f.image; i.alt = f.name || 'Floor plan'; map.append(i);
      for (const p of f.pins) {
        const s = this.scene(p.scene); if (!s) continue;
        const b = button('t-pin', '<i></i>', s.name || 'View'); b.style.left = p.x * 100 + '%'; b.style.top = p.y * 100 + '%'; b.dataset.id = p.scene;
        b.classList.toggle('on', p.scene === this.current); b.onclick = () => this.show(p.scene); map.append(b);
      }
      box.append(map); this.heading();
    }
    heading() {
      const pin = this.data.floors[this.floor || 0]?.pins.find(p => p.scene === this.current), look = this.look();
      this.root.querySelectorAll('.t-pin.on i').forEach(i => { i.hidden = !pin || pin.turn === null || !look; if (!i.hidden) i.style.rotate = pin.turn + look.yaw + 'rad'; });
      this.on.look?.(look);
    }
    togglePlan(open = this.$('.t-plan').hidden) { this.$('.t-plan').hidden = !open || !this.data.floors.length; this.$('[data-t=plan]').setAttribute('aria-pressed', open); }
    zoom(by) { const v = this.scenes.get(this.current)?.view; if (v) this.scenes.get(this.current).scene.lookTo({ fov: v.fov() * by }, { transitionDuration: 250 }); }
    setSpin(on) {
      if (on) this.setGyro(false);
      this.spinning = on; on ? this.viewer.startMovement(this.spin) : this.viewer.stopMovement();
      const b = this.$('[data-t=spin]'); b.innerHTML = on ? ICON.pause : ICON.play; b.title = on ? 'Stop turning' : 'Turn slowly'; b.setAttribute('aria-label', b.title);
    }
    tools() {
      const t = this.$('.t-tools'), add = (k, icon, label, fn) => { const b = button('', icon, label); b.dataset.t = k; b.onclick = fn; t.append(b); return b; };
      add('strip', ICON.strip, 'Show or hide the views', () => this.root.classList.toggle('nostrip'));
      add('plan', ICON.plan, 'Floor plan', () => this.togglePlan());
      add('spin', ICON.play, 'Turn slowly', () => this.setSpin(!this.spinning));
      add('gyro', ICON.gyro, 'Look around by moving your phone', () => this.gyro ? this.setGyro(false) : this.askGyro()).hidden = true;
      add('in', ICON.plus, 'Zoom in', () => this.zoom(0.8)); add('out', ICON.minus, 'Zoom out', () => this.zoom(1.25));
      const full = add('full', ICON.full, 'Full screen', () => document.fullscreenElement ? document.exitFullscreen() : this.root.requestFullscreen());
      full.hidden = !document.fullscreenEnabled || this.editing;
    }

    /* ----- looking around by moving the phone ----- */
    // The first reading is matched to the current view, then the view follows the phone. Dragging still works on top.
    onTurn(ev) {
      if (ev.alpha === null || ev.beta === null || ev.gamma === null) return;
      const view = this.scenes.get(this.current)?.view; if (!view) return;
      const rad = Math.PI / 180, a = ev.alpha * rad, b = ev.beta * rad, g = ev.gamma * rad;
      // Where the back of the phone points: east, north and up.
      const x = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g), y = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g), z = -Math.cos(b) * Math.cos(g);
      const t = this.turn, now = { yaw: Math.hypot(x, y) < 0.15 && t ? t.now.yaw : Math.atan2(x, y), pitch: -Math.asin(Math.max(-1, Math.min(1, z))) };
      if (t && t.view === view) {
        const step = Math.atan2(Math.sin(now.yaw - t.now.yaw), Math.cos(now.yaw - t.now.yaw));
        t.shift += view.pitch() - t.pitch;
        view.setParameters({ yaw: view.yaw() + step, pitch: now.pitch + t.shift });
        t.now = now; t.pitch = view.pitch();
      } else this.turn = { view, now, shift: view.pitch() - now.pitch, pitch: view.pitch() };
    }
    async askGyro() {
      this.$('.t-ask')?.remove();
      const E = window.DeviceOrientationEvent;
      try { if (E.requestPermission && await E.requestPermission() !== 'granted') throw 0; }
      catch { return this.brief('Your phone did not allow motion. Reload the page and choose Allow, or drag to look around.'); }
      this.setGyro(true);
    }
    setGyro(on) {
      if (!!on === !!this.gyro) return;
      this.gyro = on; this.turn = null;
      if (on) {
        if (this.spinning) this.setSpin(false);
        this.viewer.stopMovement(); this.viewer.setIdleMovement(Infinity);
        this.follow = ev => this.onTurn(ev); addEventListener('deviceorientation', this.follow);
        clearTimeout(this.wait); this.wait = setTimeout(() => { if (this.gyro && !this.turn) { this.setGyro(false); this.brief('This device has no motion sensor. Drag to look around.'); } }, 2500);
      } else { clearTimeout(this.wait); removeEventListener('deviceorientation', this.follow); if (this.idle) this.viewer.setIdleMovement(6000, this.spin); }
      const b = this.$('[data-t=gyro]'); b.setAttribute('aria-pressed', !!on);
    }
    brief(text) { this.$('.t-say')?.remove(); const p = node('p', 't-say'); p.setAttribute('role', 'status'); p.textContent = text; this.root.append(p); setTimeout(() => p.remove(), 5000); }
    async offerGyro(calm) {
      const E = window.DeviceOrientationEvent;
      if (this.editing || !E || !isSecureContext || !matchMedia('(pointer:coarse)').matches) return;
      const tool = this.$('[data-t=gyro]'), auto = this.data.gyro !== false && !calm;
      // Some phones send readings straight away; others, such as iPhones, only after a tap and a permission.
      let heard = false;
      const hear = ev => { if (ev.alpha !== null) heard = true; };
      addEventListener('deviceorientation', hear); await new Promise(ok => setTimeout(ok, 900)); removeEventListener('deviceorientation', hear);
      if (!tool.isConnected || (!heard && !E.requestPermission)) return;
      tool.hidden = false;
      if (!auto || this.gyro) return;
      if (heard) { this.setGyro(true); return this.brief('Move your phone to look around'); }
      const box = node('div', 't-ask'), yes = button('', ICON.gyro, 'Look around by moving your phone'), no = button('', '', 'Not now');
      const l = node('b'); l.textContent = 'Tap to look around by moving your phone'; yes.append(l); no.textContent = 'Not now';
      yes.onclick = () => this.askGyro(); no.onclick = () => box.remove(); box.append(yes, no); this.root.append(box);
    }
    start() {
      const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
      this.idle = !this.editing && this.data.rotate && !calm;
      if (this.data.floors.length && innerWidth > 900) this.togglePlan(true);
      if (this.data.scenes[0]) this.show(this.data.scenes[0].id);
      this.offerGyro(calm);
    }
  }
  return { shapes: Object.keys(SHAPES), look: LOOK, art, open: async (root, data, opts) => { await load(); return new Viewer(root, data, opts); } };
})();
