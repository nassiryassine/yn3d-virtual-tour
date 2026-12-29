(async () => {
  const { esc } = YN, root = document.getElementById('project');
  const slug = new URLSearchParams(location.search).get('slug') || '';
  const settings = YN.get('/site-settings').catch(() => ({}));
  let data;
  try { data = await YN.get('/projects/' + encodeURIComponent(slug)); }
  catch (e) {
    document.body.classList.add('plain'); YN.paint(); YN.chrome(await settings);
    root.innerHTML = '<div class="note"><h1>' + (e.status === 404 ? 'This project is not available' : 'The project could not be loaded') + '</h1><p>' +
      (e.status === 404 ? 'It may have been moved or unpublished.' : 'Check your connection, then refresh the page.') + '</p><a class="btn" href="/#work">See all projects</a></div>';
    return;
  }
  const p = data.project, g = YN.sort(data.media, data.tours);
  const cover = p.cover_image || (g.images[0] || {}).image_url || '';
  document.title = p.title + ' | YN 3D';
  settings.then(s => YN.chrome(s, 'Hello, I saw your project "' + p.title + '" and would like to talk about mine.'));

  const nTours = g.tours.length + (g.scenes.length ? 1 : 0);
  const tab = (id, name, n) => n ? '<a href="#' + id + '">' + name + ' <small>' + n + '</small></a>' : '';
  const empty = !g.images.length && !g.films.length && !nTours;
  // The description is skipped when it only repeats the title.
  const about = p.description && p.description.trim() !== p.title.trim() ? p.description : '';
  root.innerHTML =
    '<section class="p-hero' + (cover ? '' : ' bare') + '">' + (cover ? '<img src="' + esc(cover) + '" alt="' + esc(p.title) + '">' : '') +
      '<div><h1 dir="auto">' + esc(p.title) + '</h1><p dir="auto">' + [p.location, p.category_name].filter(Boolean).map(esc).join(' · ') + '</p></div></section>' +
    (empty && !g.audio ? '' : '<nav class="bar" aria-label="In this project">' + tab('images', 'Images', g.images.length) + tab('films', 'Film', g.films.length) + tab('tours', 'Virtual tours', nTours) +
      (g.audio ? '<button type="button" id="music" aria-pressed="false">Play music</button>' : '') + '</nav>') +
    (about ? '<section class="intro"><p dir="auto">' + esc(about) + '</p></section>' : '') +
    (empty ? '<section class="sec"><p class="soon">Images and tours of this project are coming soon.</p></section>' : '') +
    (g.images.length ? '<section class="sec" id="images"><div class="grid' + (g.images.length === 1 ? ' one' : '') + '">' + g.images.map((m, i) =>
      '<button type="button" data-i="' + i + '" aria-label="Open image ' + (i + 1) + ' of ' + g.images.length + '"><img src="' + esc(m.image_url) + '" alt="' + esc(p.title) + ', image ' + (i + 1) + '" loading="lazy"></button>').join('') + '</div></section>' : '') +
    (g.films.length ? '<section class="sec' + (g.images.length ? ' tight' : '') + '" id="films"><div class="films">' + g.films.map(() => '<div class="stage film"></div>').join('') + '</div></section>' : '') +
    (nTours ? '<section class="sec tours" id="tours"><div class="head"><h2>Virtual tours</h2><p>Drag to look around, and use the points inside the tour to move.</p></div><div class="deck"><div class="stage" id="stage"></div><ul class="pick" id="pick"></ul></div></section>' : '') +
    '<section class="sec next" id="next"><a class="btn hot" data-wa target="_blank" rel="noopener" hidden>Ask about a project like this</a></section>';

  document.querySelectorAll('#films .stage').forEach((box, i) => {
    const f = YN.film(g.films[i].image_url);
    YN.stage(box, { ...f, film: true, cover: f.poster || cover, title: g.films.length > 1 ? 'Film ' + (i + 1) : 'Project film', action: 'Play' });
  });

  if (nTours) {
    const all = g.tours.map(t => ({ name: t.name, go: () => YN.stage(stage, { cover: t.cover || cover, title: t.name, action: 'Start the tour', src: t.src }) }));
    const stage = document.getElementById('stage'), pick = document.getElementById('pick');
    if (g.scenes.length) all.push(...g.scenes.map((s, i) => ({ name: '360° view ' + (i + 1), go: () => panorama(stage, s, i) })));
    pick.innerHTML = all.map(t => '<li><button type="button"><b dir="auto">' + esc(t.name) + '</b></button></li>').join('');
    const buttons = [...pick.querySelectorAll('button')];
    const choose = i => { buttons.forEach((b, k) => b.setAttribute('aria-current', k === i)); all[i].go(); };
    buttons.forEach((b, i) => b.onclick = () => choose(i));
    choose(0);
  }

  // Uploaded 2:1 panoramas are shown with Marzipano, loaded only when needed.
  function panorama(box, scene, i) {
    YN.stage(box, { cover, title: '360° view ' + (i + 1), action: 'Look around', src: '' });
    box.querySelector('.go').onclick = async () => {
      box.classList.add('live');
      box.innerHTML = '<div style="position:absolute;inset:0"></div><p style="position:absolute;inset:auto 0 24px;text-align:center">Loading the view…</p>';
      const [pane, note] = box.children;
      try {
        if (!window.Marzipano) await new Promise((ok, no) => {
          const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/marzipano@0.10.2/dist/marzipano.js';
          s.onload = ok; s.onerror = no; document.head.append(s);
        });
        const img = new Image(); img.crossOrigin = 'anonymous'; img.src = scene.image_url; await img.decode();
        const w = img.naturalWidth, M = window.Marzipano;
        const viewer = new M.Viewer(pane, { controls: { mouseViewMode: 'drag' } });
        viewer.createScene({
          source: M.ImageUrlSource.fromString(scene.image_url), geometry: new M.EquirectGeometry([{ width: w }]),
          view: new M.RectilinearView({ yaw: 0, pitch: 0, fov: Math.PI / 2 }, M.RectilinearView.limit.traditional(w, 120 * Math.PI / 180))
        }).switchTo();
        viewer.stage().addEventListener('renderComplete', stable => { if (stable) note.remove(); });
      } catch { note.textContent = 'This view could not be loaded. Refresh the page to try again.'; }
    };
  }

  // Image viewer
  if (g.images.length) {
    const d = document.createElement('dialog'); d.className = 'view'; d.setAttribute('aria-label', 'Image viewer');
    d.innerHTML = '<img alt=""><output></output><button class="x" type="button">Close</button><button class="n prev" type="button">Previous</button><button class="n nxt" type="button">Next</button>';
    document.body.append(d);
    const img = d.querySelector('img'), out = d.querySelector('output'), n = g.images.length;
    let at = 0, x0 = null;
    const show = i => { at = (i + n) % n; img.src = g.images[at].image_url; img.alt = p.title + ', image ' + (at + 1); out.textContent = (at + 1) + ' / ' + n; };
    document.querySelector('.grid').onclick = e => { const b = e.target.closest('[data-i]'); if (b) { show(+b.dataset.i); d.showModal(); } };
    d.querySelector('.x').onclick = () => d.close();
    d.querySelector('.prev').onclick = () => show(at - 1);
    d.querySelector('.nxt').onclick = () => show(at + 1);
    d.querySelectorAll('.n').forEach(b => b.hidden = n < 2);
    d.onkeydown = e => { if (e.key === 'ArrowLeft') show(at - 1); if (e.key === 'ArrowRight') show(at + 1); };
    d.onpointerdown = e => { x0 = e.clientX; };
    d.onpointerup = e => { if (x0 !== null && !e.target.closest('button') && Math.abs(e.clientX - x0) > 50) show(at + (e.clientX < x0 ? 1 : -1)); x0 = null; };
  }

  // Music starts only when the visitor asks, and stops when a film or tour opens.
  if (g.audio) {
    const b = document.getElementById('music'), a = new Audio(); a.preload = 'none'; a.loop = true; a.src = g.audio.image_url;
    const paint = () => { b.textContent = a.paused ? 'Play music' : 'Pause music'; b.setAttribute('aria-pressed', !a.paused); };
    a.onplay = a.onpause = paint;
    b.onclick = () => a.paused ? a.play().catch(() => { b.textContent = 'Music unavailable'; }) : a.pause();
    document.addEventListener('yn:media', () => a.pause());
  }

  YN.get('/projects').then(({ projects }) => {
    const i = projects.findIndex(x => x.slug === p.slug), nx = projects[(i + 1) % projects.length];
    if (nx && nx.slug !== p.slug) document.getElementById('next').insertAdjacentHTML('afterbegin',
      '<a class="big" href="project.html?slug=' + encodeURIComponent(nx.slug) + '"><small>Next project</small><span dir="auto">' + esc(nx.title) + '</span></a>');
  }).catch(() => {});
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
})();
