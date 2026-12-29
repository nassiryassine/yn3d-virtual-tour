(async () => {
  const $ = id => document.getElementById(id), { esc } = YN;
  const text = (id, v) => { $(id).textContent = v || ''; $(id).hidden = !v; };

  const settings = YN.get('/site-settings').then(s => {
    YN.chrome(s);
    $('title').innerHTML = esc(s.hero_heading) + ' <em>' + esc(s.hero_highlight) + '</em>';
    text('lead', s.hero_description); text('who', s.hero_eyebrow);
    $('go-work').innerHTML = YN.label(s.hero_primary_button || 'See the projects');
    $('go-about').innerHTML = YN.label(s.hero_secondary_button || 'About');
    text('about-title', s.about_heading); text('about-text', s.about_description);
    text('tours-title', s.tour_heading); text('tours-text', s.tour_description);
    if (s.hero_video_url && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
      const v = $('film');
      v.oncanplay = () => { v.dataset.ready = 1; if (!document.querySelector('.hero img.on.picked')) show(-1); };
      v.src = s.hero_video_url;
    }
    return s;
  }).catch(() => ({}));

  // -1 is the resting picture: the hero film, or the first project until it is ready.
  const layers = $('layers');
  function show(i) {
    const film = $('film'), pics = [...layers.querySelectorAll('img')];
    const useFilm = i < 0 && film.dataset.ready;
    film.classList.toggle('on', !!useFilm);
    pics.forEach((p, k) => {
      p.classList.toggle('on', !useFilm && k === Math.max(i, 0));
      p.classList.toggle('picked', k === i);
    });
  }

  let projects;
  try { projects = (await YN.get('/projects')).projects; }
  catch { $('works').innerHTML = '<p class="soon">The projects could not be loaded. Refresh the page to try again.</p>'; return; }

  const details = await Promise.all(projects.map(p =>
    YN.get('/projects/' + encodeURIComponent(p.slug)).then(d => YN.sort(d.media, d.tours)).catch(() => YN.sort([]))));
  projects.forEach((p, i) => { p.g = details[i]; p.cover = p.cover_image || (p.g.images[0] || {}).image_url || ''; });
  const link = p => 'project.html?slug=' + encodeURIComponent(p.slug);

  const front = projects.filter(p => p.cover).slice(0, 5);
  front.forEach(p => { const i = new Image(); i.className = 'layer'; i.alt = ''; i.src = p.cover; layers.append(i); });
  $('index').innerHTML = front.map(p => '<li><a href="' + link(p) + '"><b dir="auto">' + esc(p.title) + '</b><span dir="auto">' + esc(p.location) + '</span></a></li>').join('');
  $('index').querySelectorAll('a').forEach((a, i) => {
    a.onmouseenter = a.onfocus = () => show(i);
    a.onmouseleave = a.onblur = () => show(-1);
  });
  show(-1);

  // Projects still waiting for pictures go last.
  const list = [...projects.filter(p => p.cover), ...projects.filter(p => !p.cover)];
  const draw = cat => {
    const shown = list.filter(p => !cat || p.category_name === cat);
    $('works').innerHTML = shown.map((p, i) => {
      const wide = i % 3 === 0, last = i === shown.length - 1 && i % 3 === 1;
      return '<a class="work ' + (wide || last ? '' : i % 3 === 1 ? 'a' : 'b') + '" href="' + link(p) + '">' +
        (p.cover ? '<div class="shot"><img src="' + esc(p.cover) + '" alt="' + esc(p.title) + '" loading="lazy"></div>' : '<div class="shot none">Images coming soon</div>') +
        '<div class="cap-row"><div><h3 dir="auto">' + esc(p.title) + '</h3><p dir="auto">' + esc(p.location) + '</p></div><p>' + YN.counts(p.g) + '</p></div></a>';
    }).join('') || '<p class="soon">Projects will appear here soon.</p>';
  };
  const cats = [...new Set(projects.map(p => p.category_name).filter(Boolean))];
  if (cats.length > 1) {
    $('filters').innerHTML = ['All', ...cats].map((c, i) => '<button type="button" aria-pressed="' + !i + '">' + esc(c) + '</button>').join('');
    $('filters').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      const all = [...$('filters').children];
      all.forEach(x => x.setAttribute('aria-pressed', x === b));
      draw(all.indexOf(b) ? b.textContent : '');
    };
  }
  draw('');

  const tours = list.flatMap(p => p.g.tours.map(t => ({ ...t, cover: t.cover || p.cover, project: p.title })));
  if (!tours.length) { $('tours').hidden = true; document.querySelectorAll('[href="#tours"]').forEach(a => a.hidden = true); return; }
  const s = await settings;
  $('pick').innerHTML = tours.map(t => '<li><button type="button"><b dir="auto">' + esc(t.name) + '</b><span dir="auto">' + esc(t.project) + '</span></button></li>').join('') +
    '<li><a href="tour.html"><b>Hospital corridors</b><span>Al Hayat National Hospital, opens on its own page</span></a></li>';
  const buttons = [...$('pick').querySelectorAll('button')];
  const pick = i => {
    buttons.forEach((b, k) => b.setAttribute('aria-current', k === i));
    const t = tours[i];
    YN.stage($('stage'), { cover: t.cover, title: t.project + ', ' + t.name, action: 'Start the tour', src: t.src });
  };
  buttons.forEach((b, i) => b.onclick = () => pick(i));
  pick(0);
})();
