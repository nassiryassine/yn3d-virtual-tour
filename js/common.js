// Shared by the public pages: data loading, header, contact links, tours and films.
const YN = {
  esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  async get(path) {
    const r = await fetch('/api/public' + path);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || 'Request failed'); e.status = r.status; throw e; }
    return d;
  },
  isImage: m => ['cover', 'gallery', 'image'].includes(m.image_type),
  // Splits a project's media rows into the groups the pages show.
  sort(media, own = []) {
    const of = t => media.filter(m => m.image_type === t);
    return {
      images: media.filter(YN.isImage),
      films: of('video').filter(v => YN.film(v.image_url)),
      tours: own.map(t => ({ name: t.name, cover: t.cover, src: 'visit?t=' + encodeURIComponent(t.slug) })).concat(of('externalTour').map((t, i) => {
        let meta = {};
        try { meta = JSON.parse(t.github_path) || {}; } catch {}
        return { name: meta.name || 'Tour ' + (i + 1), cover: meta.coverImage || '', src: YN.tourSrc(t.image_url) };
      }).filter(t => t.src)),
      scenes: of('tour360'),
      audio: of('projectAudio')[0] || null
    };
  },
  tourSrc(url) {
    try {
      const u = new URL(url), id = u.pathname.split('/').filter(Boolean).pop();
      if (u.protocol !== 'https:' || u.hostname !== 'tour.panoee.net' || !/^[\w-]+$/.test(id || '')) return '';
      return 'https://tour.panoee.net/iframe/' + id + '?embedFullscreen=1&embedVr=1&embedGyro=1';
    } catch { return ''; }
  },
  film(url) {
    url = String(url || '');
    let m;
    if ((m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/)))
      return { src: 'https://www.youtube-nocookie.com/embed/' + m[1] + '?autoplay=1&rel=0&playsinline=1', poster: 'https://i.ytimg.com/vi/' + m[1] + '/maxresdefault.jpg' };
    if ((m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/))) return { src: 'https://player.vimeo.com/video/' + m[1] + '?autoplay=1' };
    if ((m = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/))) return { src: 'https://drive.google.com/file/d/' + m[1] + '/preview' };
    if (/^https:.*\.(mp4|webm)(\?.*)?$/i.test(url)) return { src: url, file: true };
    return null;
  },
  counts(g) {
    const n = (k, one, many) => k ? k + ' ' + (k === 1 ? one : many) : '';
    return [n(g.images.length, 'image', 'images'), n(g.films.length, 'film', 'films'),
      n(g.tours.length + (g.scenes.length ? 1 : 0), 'virtual tour', 'virtual tours')].filter(Boolean).join(', ');
  },
  // Settings are often typed in capitals; buttons read better in sentence case.
  label: t => '<span class="cap' + (t && t === t.toUpperCase() ? ' lower' : '') + '">' + YN.esc(t) + '</span>',
  // A picture that only loads the tour or film when the visitor asks for it.
  stage(box, { cover, title, action, src, file, film }) {
    box.className = 'stage' + (film ? ' film' : '');
    box.innerHTML = (cover ? '<img src="' + YN.esc(cover) + '" alt="" loading="lazy">' : '') +
      '<button class="go" type="button"><strong dir="auto">' + YN.esc(title) + '</strong><span class="btn hot">' + YN.esc(action) + '</span></button>';
    box.querySelector('.go').onclick = () => {
      box.classList.add('live');
      const p = document.createElement(file ? 'video' : 'iframe');
      if (file) { p.controls = p.autoplay = p.playsInline = true; }
      else {
        p.title = title; p.allowFullscreen = true;
        p.allow = 'autoplay; fullscreen; gyroscope; accelerometer; magnetometer; xr-spatial-tracking; encrypted-media; picture-in-picture';
        p.referrerPolicy = 'strict-origin-when-cross-origin';
      }
      p.src = src;
      box.replaceChildren(p);
      document.dispatchEvent(new Event('yn:media'));
      p.focus();
    };
  },
  chrome(s, message) {
    if (s.logo_url) document.querySelectorAll('.logo').forEach(l => { l.innerHTML = '<img alt="YN 3D" src="' + YN.esc(s.logo_url) + '">'; });
    document.querySelectorAll('[data-wa]').forEach(a => {
      a.hidden = !s.whatsapp_number;
      a.href = 'https://wa.me/' + s.whatsapp_number + (message ? '?text=' + encodeURIComponent(message) : '');
    });
  }
};
(() => {
  const top = document.querySelector('.top'), burger = top.querySelector('.burger');
  const paint = () => { const on = scrollY > 40; top.classList.toggle('solid', on); top.classList.toggle('over', !on && !document.body.classList.contains('plain')); };
  YN.paint = paint;
  addEventListener('scroll', paint, { passive: true }); paint();
  const set = open => { top.classList.toggle('open', open); burger.setAttribute('aria-expanded', open); burger.textContent = open ? 'Close' : 'Menu'; };
  burger.onclick = () => set(!top.classList.contains('open'));
  top.querySelector('nav').onclick = e => { if (e.target.closest('a')) set(false); };
})();
