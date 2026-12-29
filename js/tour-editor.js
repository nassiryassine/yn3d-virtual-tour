// Tour pages of the admin panel. Uses the helpers from admin.js and the viewer from viewer.js.
const newId = () => Math.random().toString(36).slice(2, 10);
const tourAddress = slug => new URL('visit?t=' + slug, location.origin + '/').href;

// One render becomes an 8192 view for sharp screens, a 4096 view that opens fast, and a thumbnail.
async function panoramaFiles(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('تعذرت قراءة الصورة ' + file.name + '.'); }
  if (Math.abs(bmp.width / bmp.height - 2) > 0.04) throw new Error(file.name + ' ليست صورة 360° (العرض يجب أن يكون ضعف الارتفاع).');
  const base = file.name.replace(/\.\w+$/, '');
  const cut = async (w, h, q, tag, src = [0, 0, bmp.width, bmp.height]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, ...src, 0, 0, w, h);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
    if (!blob) throw new Error('الصورة كبيرة على هذا الجهاز. ارفعها من الحاسوب.');
    return new File([blob], base + tag + '.jpg', { type: 'image/jpeg' });
  };
  const width = bmp.width >= 8000 ? 8192 : bmp.width >= 4096 ? 4096 : bmp.width - bmp.width % 2;
  const w = bmp.width * 0.24, h = w * 0.63;
  const out = { width, thumb: await cut(480, 302, 0.8, '-thumb', [(bmp.width - w) / 2, (bmp.height - h) / 2, w, h]) };
  out.image = await cut(width, width / 2, 0.86, '-360');
  if (width === 8192) out.small = await cut(4096, 2048, 0.8, '-360-small');
  bmp.close();
  return out;
}

async function newTour(button, projectId = null) {
  const name = await ask({ title: 'جولة جديدة', field: 'اسم الجولة', yes: 'إنشاء', text: 'بعدها تضيف صور 360° وتربطها. لن يراها أحد حتى تنشرها.' });
  if (!name) return;
  const r = await run(button, 'جارٍ إنشاء الجولة…', 'تم إنشاء الجولة', () => api('/tours', 'POST', { name, project_id: projectId }));
  if (r) location.hash = '#tour/' + r.id;
}
const tourCard = t => '<a class="card" href="#tour/' + t.id + '">' + (t.cover ? '<img src="' + esc(t.cover) + '" alt="" loading="lazy">' : '<div class="none">بدون صور</div>') +
  '<div class="t"><b dir="auto">' + esc(t.name) + '</b><span class="state ' + (t.published ? 'live">منشورة' : '">مسودة') + (t.project_title ? ' · <bdi>' + esc(t.project_title) + '</bdi>' : '') + '</span></div></a>';

async function toursPage() {
  const { tours } = await api('/tours');
  return () => {
    page.innerHTML = '<div class="title"><h1>الجولات</h1><button class="btn hot" id="new">إضافة جولة</button></div><div class="list">' +
      (tours.map(tourCard).join('') || '<p>لا توجد جولات بعد. اضغط «إضافة جولة»، ثم ارفع صور 360° التي أخرجتها من D5 Render أو أي برنامج آخر.</p>') + '</div>';
    $('#new').onclick = e => newTour(e.target);
  };
}

const ARROW_NAMES = { chevron: 'سهم بسيط', double: 'سهم مزدوج', arrow: 'سهم كامل', bold: 'سهم عريض', triangle: 'مثلث', nav: 'مؤشر', steps: 'خطوات', door: 'باب', stairs: 'درج', pin: 'علامة مكان', dot: 'نقطة' };
const ARROW_COLORS = { '#e8501e': 'برتقالي', '#d62828': 'أحمر', '#e0457b': 'وردي', '#8e44ad': 'بنفسجي', '#3f51b5': 'نيلي', '#1e88e5': 'أزرق', '#00acc1': 'سماوي', '#00897b': 'فيروزي', '#43a047': 'أخضر', '#c0ca33': 'ليموني', '#fdd835': 'أصفر', '#c9a14a': 'ذهبي', '#8d6e63': 'بني', '#9aa5a8': 'رمادي', '#ffffff': 'أبيض', '#15191a': 'أسود' };
async function tourPage(id) {
  const [tour, { projects }, site] = await Promise.all([api('/tours/' + id), api('/projects'), api('/site-settings')]);
  const data = tour.data;
  return async () => {
    page.classList.add('wide');
    page.innerHTML = '<div class="title"><div><a class="hint" href="#tours">رجوع إلى الجولات</a><h1 dir="auto"></h1></div><div class="row"><span class="hint" id="saved" role="status"></span><button type="button" class="btn hot" id="publish"></button></div></div>' +
      '<div class="studio"><aside><div class="tabs" role="tablist"><button type="button" data-tab="scenes">المشاهد</button><button type="button" data-tab="plan">البلان</button><button type="button" data-tab="more">الإعدادات</button></div><div id="side"></div></aside>' +
      '<div class="work"><div class="bar" id="bar"><button type="button" class="btn" data-add="go">إضافة سهم</button><button type="button" class="btn" data-add="text">إضافة نقطة معلومات</button><button type="button" class="btn line" id="angle">حفظ زاوية البداية</button><button type="button" class="btn line" id="preview" aria-pressed="false">معاينة</button></div><p class="tip" id="tip" role="status"></p><div id="stage" class="stage360"></div></div></div>';
    $('h1', page).textContent = tour.name;
    const side = $('#side'), tip = $('#tip');
    let tab = 'scenes', chosen = null, viewer = null, floor = 0, timer = null, chain = Promise.resolve(), left = false, style = null;

    /* saving: every change is stored a moment later */
    const state = () => {
      const b = $('#publish'); if (!b) return;
      b.textContent = !tour.published ? 'نشر الجولة' : tour.changed ? 'نشر التعديلات' : 'منشورة';
      b.disabled = tour.published && !tour.changed;
    };
    const save = () => {
      clearTimeout(timer); timer = null;
      return chain = chain.then(async () => {
        try { await api('/tours/' + id, 'PUT', { name: tour.name, project_id: tour.project_id, data }); if (!timer) { dirty = false; if (!left) $('#saved').textContent = 'كل شيء محفوظ'; } return true; }
        catch (e) { if (!left) $('#saved').textContent = 'لم يُحفظ'; toast('لم يتم الحفظ: ' + e.message, 'bad'); return false; }
      });
    };
    const change = (content = true) => { dirty = true; if (content && tour.published) tour.changed = true; $('#saved').textContent = 'جارٍ الحفظ…'; clearTimeout(timer); timer = setTimeout(save, 700); state(); };
    leavePage = async () => { if (dirty) await save(); left = true; viewer?.destroy(); page.classList.remove('wide'); };

    $('#publish').onclick = async e => {
      if (dirty && !await save()) return;
      const lost = data.scenes.flatMap(s => s.spots.filter(h => h.kind === 'go' && !data.scenes.some(x => x.id === h.to)));
      if (lost.length && !await ask({ title: 'يوجد ' + (lost.length === 1 ? 'سهم' : lost.length + ' أسهم') + ' بدون وجهة', text: 'لن تظهر للزائر حتى تختار إلى أين تنقله.', yes: 'نشر على أي حال' })) return;
      if (await run(e.target, 'جارٍ النشر…', 'تم نشر الجولة', () => api('/tours/' + id + '/publish', 'PUT', { published: true }))) { tour.published = true; tour.changed = false; }
      state(); if (tab === 'more' && !chosen) draw();
    };

    const here = () => data.scenes.find(s => s.id === viewer?.current);
    const nameOf = s => s.name || 'مشهد ' + (data.scenes.indexOf(s) + 1);
    const say = text => { tip.textContent = text; };
    const hint = () => say(!data.scenes.length ? 'ابدأ برفع صور 360° من قائمة المشاهد.' : 'اسحب الصورة للنظر حولك. اسحب السهم أو النقطة لتغيير مكانها، واضغط عليها لتعديلها.');
    const buttons = () => { const s = here(), p = viewer && !viewer.editing; $$('#bar button').forEach(b => { b.disabled = !s || (p && b.id !== 'preview'); }); };

    async function mount(startAt) {
      const editing = $('#preview').getAttribute('aria-pressed') !== 'true';
      viewer?.destroy(); viewer = null; const box = $('#stage');
      box.hidden = !data.scenes.length;
      if (data.scenes.length) {
        try {
          const v = await Tour360.open(box, data, { editing, logo: site.logo_url, on: {
            scene: () => { if (chosen && !here()?.spots.includes(chosen)) chosen = null; draw(); buttons(); },
            select: h => { chosen = h; viewer.mark(h.id); draw(); },
            move: () => change(),
            place: (kind, c) => {
              const h = { id: newId(), kind, yaw: c.yaw, pitch: c.pitch, title: '', ...(kind === 'go' ? { to: '', look: { ...(style || data.scenes.flatMap(x => x.spots).findLast(x => x.look)?.look || Tour360.look), turn: 0 } } : { text: '', url: '' }) };
              here().spots.push(h); chosen = h; viewer.spots(viewer.current); viewer.mark(h.id); change(); hint(); draw();
            }
          } });
          if (left) return v.destroy();
          viewer = v; viewer.show(data.scenes.some(s => s.id === startAt) ? startAt : data.scenes[0].id);
          if (!editing && data.floors.length) viewer.togglePlan(true);
        } catch { say('تعذر تحميل عارض 360°. تحقق من الاتصال ثم أعد فتح الصفحة.'); return; }
      }
      buttons(); hint();
    }

    /* toolbar */
    $$('[data-add]').forEach(b => b.onclick = () => { const on = viewer.placing === b.dataset.add; viewer.place(on ? false : b.dataset.add); on ? hint() : say(b.dataset.add === 'go' ? 'اضغط الآن على المكان الذي تريد فيه السهم، مثلاً عند الباب.' : 'اضغط الآن على المكان الذي تريد فيه النقطة.'); });
    $('#angle').onclick = () => { here().view = viewer.look(); change(); toast('سيبدأ هذا المشهد من هذه الزاوية'); };
    $('#preview').onclick = async e => { const at = viewer.current, on = e.target.getAttribute('aria-pressed') !== 'true'; e.target.setAttribute('aria-pressed', on); e.target.textContent = on ? 'العودة إلى التعديل' : 'معاينة'; chosen = null; await mount(at); if (on) say('هكذا يرى الزائر الجولة.'); draw(); };
    $$('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; chosen = null; viewer?.mark(null); draw(); });

    /* side panel */
    function draw() {
      if (left) return;
      $$('[data-tab]').forEach(b => b.setAttribute('aria-selected', !chosen && b.dataset.tab === tab));
      side.replaceChildren(); (chosen ? spotPanel : { scenes: scenesPanel, plan: planPanel, more: morePanel }[tab])();
    }
    const bind = (sel, fn) => { const x = $(sel, side); if (x) x.oninput = () => fn(x.value); };

    function scenesPanel() {
      side.innerHTML = drop('addScenes', 'أضف صور 360°', 'يمكنك اختيار عدة صور معاً. الأفضل 8192×4096', 'image/jpeg,image/png,image/webp', true) +
        '<ol class="scenes">' + data.scenes.map((s, i) => '<li data-id="' + s.id + '"' + (s.id === viewer?.current ? ' class="on"' : '') + '><button type="button" class="pic1" data-do="open" aria-label="فتح المشهد"><img src="' + esc(s.thumb || s.image) + '" alt=""></button><div><input dir="auto" aria-label="اسم المشهد" placeholder="اسم المشهد" value="' + esc(s.name) + '">' +
          '<div class="mini">' + (i ? '' : '<span>البداية</span>') + '<button type="button" data-do="up" aria-label="تقديم"' + (i ? '' : ' disabled') + '>↑</button><button type="button" data-do="down" aria-label="تأخير"' + (i < data.scenes.length - 1 ? '' : ' disabled') + '>↓</button><button type="button" data-do="del">حذف</button></div></div></li>').join('') + '</ol>';
      onDrop('addScenes', addScenes);
      const list = $('.scenes', side);
      list.oninput = e => { const s = data.scenes.find(x => x.id === e.target.closest('li').dataset.id); s.name = e.target.value; change(); if (viewer) { viewer.strip(); viewer.spots(viewer.current); if (s === here()) $('.t-name').textContent = s.name; } };
      list.onclick = async e => {
        const b = e.target.closest('[data-do]'); if (!b) return;
        const sid = b.closest('li').dataset.id, i = data.scenes.findIndex(s => s.id === sid), what = b.dataset.do;
        if (what === 'open') return viewer?.show(sid);
        if (what === 'del') {
          if (!await ask({ title: 'حذف «' + nameOf(data.scenes[i]) + '»؟', text: 'ستُحذف معه الأسهم التي تؤدي إليه.', yes: 'حذف المشهد' })) return;
          const at = viewer?.current; data.scenes.splice(i, 1);
          data.scenes.forEach(s => { s.spots = s.spots.filter(h => h.to !== sid); }); data.floors.forEach(f => { f.pins = f.pins.filter(p => p.scene !== sid); });
          change(); await mount(at); return draw();
        }
        const j = i + (what === 'up' ? -1 : 1); [data.scenes[i], data.scenes[j]] = [data.scenes[j], data.scenes[i]];
        change(); viewer?.strip(); draw();
      };
    }
    async function addScenes(files) {
      const failed = [], at = viewer?.current; let added = null;
      for (let i = 0; i < files.length; i++) {
        const label = 'الصورة ' + (i + 1) + ' من ' + files.length;
        try {
          toast('جارٍ تجهيز ' + label + '…', 'wait'); const f = await panoramaFiles(files[i]);
          toast('جارٍ رفع ' + label + '…', 'wait');
          const s = { id: newId(), name: files[i].name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').trim(), width: f.width, view: { yaw: 0, pitch: 0, fov: 1.35 }, spots: [] };
          for (const k of ['thumb', 'small', 'image']) s[k] = f[k] ? (await upload(f[k], 'image')).url : '';
          data.scenes.push(s); added ||= s.id; change();
        } catch (e) { failed.push(e.message); }
        if (left) return;
      }
      if (added) { await mount(at || added); draw(); }
      failed.length ? toast(failed.join(' '), 'bad') : toast(files.length > 1 ? 'تمت إضافة المشاهد' : 'تمت إضافة المشهد');
    }

    function spotPanel() {
      const h = chosen, go = h.kind === 'go', s = here();
      const kinds = { text: 'نص', image: 'صورة', video: 'فيديو', audio: 'صوت', link: 'رابط' };
      const fresh = () => { viewer.spots(viewer.current); viewer.mark(h.id); change(); };
      side.innerHTML = '<div class="panel"><h2>' + (go ? 'سهم انتقال' : 'نقطة معلومات') + '</h2>' +
        (go ? '<div><p class="lab">إلى أين ينقل الزائر؟</p><div class="targets">' + (data.scenes.filter(x => x !== s).map(x => '<button type="button" data-to="' + x.id + '" aria-pressed="' + (x.id === h.to) + '"><img src="' + esc(x.thumb || x.image) + '" alt=""><span dir="auto">' + esc(nameOf(x)) + '</span></button>').join('') || '<p class="hint">أضف مشهداً آخر أولاً.</p>') + '</div></div><label>الاسم فوق السهم<input id="hTitle" dir="auto" placeholder="اسم المشهد إذا تركته فارغاً" value="' + esc(h.title) + '"></label>' + arrowControls(h.look)
          : '<label>النوع<select id="hKind">' + Object.entries(kinds).map(([k, v]) => '<option value="' + k + '"' + (k === h.kind ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label><label>العنوان<input id="hTitle" dir="auto" value="' + esc(h.title) + '"></label>' +
            (h.kind === 'image' ? (h.url ? '<img class="shown" src="' + esc(h.url) + '" alt="الصورة الحالية">' : '') + drop('hFile', h.url ? 'تغيير الصورة' : 'اختر الصورة', 'JPG أو PNG أو WEBP', 'image/jpeg,image/png,image/webp') : '') +
            (h.kind === 'audio' ? (h.url ? '<audio controls preload="none" src="' + esc(h.url) + '"></audio>' : '') + drop('hFile', h.url ? 'تغيير الصوت' : 'اختر ملف MP3', 'حتى 20 ميجابايت', 'audio/mpeg,.mp3') : '') +
            (h.kind === 'video' || h.kind === 'link' ? '<label>' + (h.kind === 'video' ? 'رابط الفيديو (YouTube أو Vimeo أو Google Drive)' : 'الرابط') + '<input id="hUrl" type="url" dir="ltr" placeholder="https://" value="' + esc(h.url) + '"></label>' : '') +
            (h.kind === 'link' ? '' : '<label>النص<textarea id="hText" dir="auto">' + esc(h.text) + '</textarea></label>')) +
        '<div class="row"><button type="button" class="btn hot" id="hDone">تم</button>' + (go && data.scenes.some(x => x.id === h.to) ? '<button type="button" class="btn line" id="hGo">الذهاب إليه</button>' : '') + '<button type="button" class="text bad" id="hDel">حذف</button></div></div>';
      $$('[data-to]', side).forEach(b => b.onclick = () => { h.to = b.dataset.to; fresh(); draw(); });
      bind('#hTitle', v => { h.title = v; fresh(); }); bind('#hText', v => { h.text = v; change(); });
      bind('#hUrl', v => { h.url = v.trim(); change(); }); bind('#hKind', v => { h.kind = v; h.url = ''; fresh(); draw(); });
      if (go) bindArrow(h, fresh);
      if ($('#hFile')) onDrop('hFile', async ([f]) => {
        const r = await run(null, 'جارٍ الرفع…', 'تم الرفع', async () => { if (h.kind === 'image') f = await shrink(f, 2000, 0.88); return upload(f, h.kind === 'audio' ? 'projectAudio' : 'image'); });
        if (r) { h.url = r.url; change(); if (chosen === h) draw(); }
      });
      $('#hDone').onclick = () => { chosen = null; viewer.mark(null); draw(); };
      if ($('#hGo')) $('#hGo').onclick = () => { chosen = null; viewer.show(h.to); };
      $('#hDel').onclick = () => { s.spots = s.spots.filter(x => x !== h); chosen = null; fresh(); viewer.mark(null); draw(); };
    }

    function arrowControls(k) {
      const slide = (key, label, min, max, step) => '<label>' + label + '<span class="slide"><input type="range" dir="ltr" data-look="' + key + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + (key === 'size' ? k.size * 100 : k.turn) + '"><output></output></span></label>';
      return '<div><p class="lab">الشكل</p><div class="shapes">' + Tour360.shapes.map(x => '<button type="button" data-set="shape" data-v="' + x + '" aria-label="' + ARROW_NAMES[x] + '" title="' + ARROW_NAMES[x] + '"></button>').join('') + '</div></div>' +
        '<div><p class="lab">الخلفية</p><div class="seg">' + [['fill', 'دائرة ملونة'], ['ring', 'إطار فقط'], ['none', 'بدون خلفية']].map(([v, l]) => '<button type="button" data-set="ground" data-v="' + v + '">' + l + '</button>').join('') + '</div></div>' +
        '<div><p class="lab">اللون</p><div class="colors">' + Object.entries(ARROW_COLORS).map(([c, l]) => '<button type="button" data-set="color" data-v="' + c + '" style="background:' + c + '" aria-label="' + l + '" title="' + l + '"></button>').join('') + '</div><label class="own">أي لون آخر<input type="color" id="aColor" value="' + k.color + '"></label></div>' +
        slide('size', 'الحجم', 50, 300, 5) + slide('turn', 'الاتجاه', 0, 360, 5) +
        [['flat', 'ممدّد على الأرض'], ['pulse', 'نبض يلفت الانتباه'], ['name', 'إظهار الاسم دائماً']].map(([x, l]) => '<label class="check"><input type="checkbox" data-flag="' + x + '"' + (k[x] ? ' checked' : '') + '>' + l + '</label>').join('') +
        '<button type="button" class="btn line" id="aAll">تطبيق هذا الشكل على كل الأسهم</button>';
    }
    function bindArrow(h, fresh) {
      const paint = () => {
        $$('[data-set]', side).forEach(b => {
          b.setAttribute('aria-pressed', h.look[b.dataset.set] === b.dataset.v);
          if (b.dataset.set === 'shape') b.replaceChildren(Tour360.art({ ...h.look, shape: b.dataset.v, turn: 0, flat: false, pulse: false }));
        });
        $$('[data-look]', side).forEach(r => { r.nextElementSibling.textContent = r.value + (r.dataset.look === 'size' ? '%' : '°'); });
        $('#aColor').value = h.look.color;
      };
      const set = (k, v) => { h.look[k] = v; style = h.look; fresh(); paint(); };
      $$('[data-set]', side).forEach(b => b.onclick = () => set(b.dataset.set, b.dataset.v));
      $$('[data-look]', side).forEach(r => r.oninput = () => set(r.dataset.look, r.dataset.look === 'size' ? r.value / 100 : Number(r.value)));
      $$('[data-flag]', side).forEach(c => c.onchange = () => set(c.dataset.flag, c.checked));
      $('#aColor').oninput = e => set('color', e.target.value);
      $('#aAll').onclick = () => {
        // Each arrow keeps its own direction.
        const all = data.scenes.flatMap(x => x.spots).filter(x => x.kind === 'go');
        all.forEach(x => { x.look = { ...h.look, turn: x.look.turn }; }); style = h.look;
        [...viewer.scenes.keys()].forEach(x => viewer.spots(x)); fresh(); toast('تم تطبيق الشكل على كل الأسهم (' + all.length + ')');
      };
      paint();
    }

    function planPanel() {
      floor = Math.max(0, Math.min(floor, data.floors.length - 1));
      const f = data.floors[floor], s = here(), sync = () => { change(); viewer?.refresh(); };
      const pin = f && s && f.pins.find(p => p.scene === s.id);
      side.innerHTML = '<div class="panel">' + (data.floors.length > 1 ? '<label>الطابق<select id="fPick">' + data.floors.map((x, i) => '<option value="' + i + '"' + (i === floor ? ' selected' : '') + '>' + esc(x.name || 'طابق ' + (i + 1)) + '</option>').join('') + '</select></label>' : '') +
        (f ? '<p class="hint">' + (s ? 'اضغط على البلان لتحديد مكان «<bdi>' + esc(nameOf(s)) + '</bdi>». افتح مشهداً آخر لتحديد مكانه.' : 'أضف مشهداً أولاً.') + '</p><div class="planmap" id="fMap" dir="ltr"><img src="' + esc(f.image) + '" alt="البلان">' +
            f.pins.map(p => { const x = data.scenes.find(q => q.id === p.scene); return x ? '<button type="button" data-id="' + p.scene + '" class="' + (p === pin ? 'on' : '') + '" style="left:' + p.x * 100 + '%;top:' + p.y * 100 + '%" aria-label="' + esc(nameOf(x)) + '" title="' + esc(nameOf(x)) + '"><i></i></button>' : ''; }).join('') + '</div>' +
            (pin ? '<label>اتجاه النظر على البلان<input type="range" id="fTurn" dir="ltr" min="0" max="360" step="1"><span class="hint">حرّكه حتى يشير المخروط إلى ما تراه الآن في الصورة.</span></label><button type="button" class="text bad" id="fUnpin">إزالة هذا المشهد من البلان</button>' : '') +
            '<label>اسم الطابق<input id="fName" dir="auto" placeholder="الطابق الأرضي" value="' + esc(f.name) + '"></label>' : '<p class="hint">يظهر البلان للزائر، ويعرف منه أين هو، وينتقل منه بين المشاهد.</p>') +
        drop('fAdd', f ? 'إضافة طابق آخر' : 'ارفع صورة البلان', 'JPG أو PNG أو WEBP', 'image/jpeg,image/png,image/webp') + (f ? '<button type="button" class="text bad" id="fDel">حذف هذا البلان</button>' : '') + '</div>';
      onDrop('fAdd', async ([file]) => {
        const r = await run(null, 'جارٍ رفع البلان…', 'تم رفع البلان', async () => upload(await shrink(file, 2000, 0.9), 'image'));
        if (r) { data.floors.push({ id: newId(), name: '', image: r.url, pins: [] }); floor = data.floors.length - 1; sync(); if (tab === 'plan') draw(); }
      });
      if (!f) return;
      if ($('#fPick')) $('#fPick').onchange = e => { floor = Number(e.target.value); draw(); };
      bind('#fName', v => { f.name = v; sync(); });
      $('#fMap').onclick = e => {
        const b = e.target.closest('button'); if (b) return viewer.show(b.dataset.id);
        if (!s) return;
        const r = $('#fMap').getBoundingClientRect(), turn = data.floors.flatMap(x => x.pins).find(p => p.scene === s.id)?.turn ?? -viewer.look().yaw;
        data.floors.forEach(x => { x.pins = x.pins.filter(p => p.scene !== s.id); });
        f.pins.push({ scene: s.id, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, turn }); sync(); draw();
      };
      if (pin) {
        const T = Math.PI * 2, cone = $('#fMap .on i'), range = $('#fTurn');
        const paint = look => { if (!look || !cone.isConnected) return; const a = (((pin.turn || 0) + look.yaw) % T + T) % T; cone.style.rotate = a + 'rad'; if (document.activeElement !== range) range.value = a / T * 360; };
        viewer.on.look = paint; paint(viewer.look());
        range.oninput = () => { pin.turn = range.value / 360 * T - viewer.look().yaw; paint(viewer.look()); viewer.heading(); change(); };
        $('#fUnpin').onclick = () => { f.pins = f.pins.filter(p => p !== pin); sync(); draw(); };
      }
      $('#fDel').onclick = async () => { if (await ask({ title: 'حذف هذا البلان؟', yes: 'حذف البلان' })) { data.floors.splice(floor, 1); sync(); draw(); } };
    }

    function morePanel() {
      const url = tourAddress(tour.slug), sync = () => { change(); viewer?.refresh(); };
      side.innerHTML = '<div class="panel"><label>اسم الجولة<input id="mName" dir="auto" value="' + esc(tour.name) + '"></label>' +
        '<label>تظهر في مشروع<select id="mProject"><option value="">بدون مشروع، بالرابط فقط</option>' + projects.map(p => '<option value="' + p.id + '"' + (p.id === tour.project_id ? ' selected' : '') + '>' + esc(p.title) + '</option>').join('') + '</select></label>' +
        '<div><p class="lab">الشعار</p>' + (data.logo ? '<img class="shown dark" src="' + esc(data.logo) + '" alt="شعار الجولة"><button type="button" class="text bad" id="mNoLogo">الرجوع إلى شعار الموقع</button>' : '<p class="hint">يظهر شعار موقعك. يمكنك وضع شعار العميل لهذه الجولة.</p>') + drop('mLogo', 'اختر شعاراً لهذه الجولة', 'PNG بخلفية شفافة أفضل', 'image/png,image/webp,image/jpeg') + '</div>' +
        [['hide', 'إظهار الشعار', !data.hideLogo], ['strip', 'إظهار المصغرات أسفل الجولة', data.strip], ['rotate', 'دوران بطيء عندما يتوقف الزائر', data.rotate], ['gyro', 'في الهاتف: تدور الجولة مع حركة الهاتف', data.gyro]].map(([k, l, on]) => '<label class="check"><input type="checkbox" data-k="' + k + '"' + (on ? ' checked' : '') + '>' + l + '</label>').join('') +
        (tour.published ? '<div><p class="lab">رابط الجولة</p><p class="link" dir="ltr">' + esc(url) + '</p><div class="row"><button type="button" class="btn line" data-copy="' + esc(url) + '">نسخ الرابط</button><a class="btn line" target="_blank" rel="noopener" href="' + esc(url) + '">فتح الجولة</a></div><button type="button" class="text" data-copy="' + esc('<iframe src="' + url + '" width="100%" height="600" style="border:0" allow="fullscreen; gyroscope; accelerometer" allowfullscreen></iframe>') + '">نسخ كود لوضعها في موقع آخر</button></div><button type="button" class="text" id="mHide">إلغاء النشر</button>' : '<p class="hint">سيظهر رابط الجولة هنا بعد نشرها.</p>') +
        '<button type="button" class="text bad" id="mDel">حذف الجولة</button></div>';
      bind('#mName', v => { tour.name = v.trim() || tour.name; $('h1', page).textContent = tour.name; change(false); });
      $('#mProject').onchange = e => { tour.project_id = Number(e.target.value) || null; change(false); };
      onDrop('mLogo', async ([f]) => { const r = await run(null, 'جارٍ رفع الشعار…', 'تم حفظ الشعار', () => upload(f, 'logo')); if (r) { data.logo = r.url; sync(); draw(); } });
      if ($('#mNoLogo')) $('#mNoLogo').onclick = () => { data.logo = ''; sync(); draw(); };
      $$('[data-k]', side).forEach(c => c.onchange = () => { c.dataset.k === 'hide' ? data.hideLogo = !c.checked : data[c.dataset.k] = c.checked; sync(); });
      $$('[data-copy]', side).forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast('تم النسخ'); } catch { toast('تعذر النسخ. حدد الرابط وانسخه يدوياً.', 'bad'); } });
      if ($('#mHide')) $('#mHide').onclick = async e => { if (await ask({ title: 'إلغاء نشر الجولة؟', text: 'سيتوقف رابطها عند كل من أرسلته إليه، حتى تنشرها من جديد.', yes: 'إلغاء النشر' }) && await run(e.target, 'جارٍ الحفظ…', 'تم إلغاء النشر', () => api('/tours/' + id + '/publish', 'PUT', { published: false }))) { tour.published = tour.changed = false; state(); draw(); } };
      $('#mDel').onclick = async e => { if (await ask({ title: 'حذف «' + tour.name + '»؟', text: 'ستُحذف الجولة وأسهمها ونقطها، ولا يمكن استرجاعها.', yes: 'حذف الجولة' }) && await run(e.target, 'جارٍ الحذف…', 'تم حذف الجولة', () => api('/tours/' + id, 'DELETE'))) { clearTimeout(timer); dirty = false; location.hash = '#tours'; } };
    }

    state(); draw(); await mount(); draw();
  };
}
