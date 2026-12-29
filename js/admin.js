const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const page = $('#page'), MAX = 20 * 1024 * 1024;
let dirty = false, currentHash = '', drawing = 0, leavePage = null;

async function api(path, method = 'GET', body) {
  const form = body instanceof FormData;
  let r;
  try {
    r = await fetch('/api' + path, { method, credentials: 'same-origin', headers: body && !form ? { 'Content-Type': 'application/json' } : {}, body: body && !form ? JSON.stringify(body) : body });
  } catch { throw new Error('لا يوجد اتصال بالإنترنت. حاول مرة أخرى.'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/login') showLogin();
  if (!r.ok) throw new Error(d.error || 'حدث خطأ (' + r.status + ')');
  return d;
}
let toastTimer;
function toast(text, kind = '') {
  const t = $('#toast'); clearTimeout(toastTimer);
  t.textContent = text; t.className = kind; t.hidden = false;
  if (kind !== 'wait') toastTimer = setTimeout(() => { t.hidden = true; }, kind === 'bad' ? 7000 : 3000);
}
// Runs one change: blocks a second click, reports the result either way.
async function run(button, wait, done, job) {
  if (button) { if (button.disabled) return; button.disabled = true; }
  toast(wait, 'wait');
  try { const r = await job(); toast(done); return r ?? true; }
  catch (e) { toast(e.message, 'bad'); return null; }
  finally { if (button) button.disabled = false; }
}
function ask({ title, text = '', yes, field }) {
  const d = $('#ask'), label = $('label', d), input = $('input', d);
  $('h2', d).textContent = title; $('p', d).textContent = text; $('p', d).hidden = !text; $('.btn.hot', d).textContent = yes;
  label.hidden = !field; input.required = !!field; input.value = ''; $('span', label).textContent = field || '';
  d.returnValue = 'no'; d.showModal();
  return new Promise(ok => d.addEventListener('close', () => ok(d.returnValue === 'yes' && (field ? input.value.trim() : true)), { once: true }));
}

/* Large renders are reduced in the browser so uploads and visitor pages stay fast. */
async function shrink(file, maxWidth, quality, pano) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('تعذرت قراءة الصورة ' + file.name); }
  if (pano && Math.abs(bmp.width / bmp.height - 2) > 0.04) throw new Error(file.name + ' ليست بانوراما 360° (العرض يجب أن يكون ضعف الارتفاع).');
  const k = Math.min(1, maxWidth / bmp.width);
  if (k === 1 && file.size < 900 * 1024) return file;
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', quality));
  return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
}
async function upload(file, type, projectId = 'general') {
  if (type === 'gallery') file = await shrink(file, 2560, 0.86);
  if (type === 'tour360') file = await shrink(file, 8192, 0.86, true);
  if (file.size > MAX) throw new Error(file.name + ' أكبر من 20 ميجابايت.');
  const f = new FormData(); f.append('file', file); f.append('project_id', String(projectId)); f.append('image_type', type);
  return api('/upload', 'POST', f);
}
const drop = (id, title, hint, accept, many) => '<label class="drop" id="' + id + '"><input type="file" accept="' + accept + '"' + (many ? ' multiple' : '') + '><span>' + title + '</span><span class="hint">' + hint + '</span></label>';
function onDrop(id, fn) {
  const z = $('#' + id), input = $('input', z);
  const go = files => { files = [...files]; input.value = ''; if (files.length) fn(files); };
  input.onchange = () => go(input.files);
  z.ondragover = e => { e.preventDefault(); z.classList.add('over'); };
  z.ondragleave = () => z.classList.remove('over');
  z.ondrop = e => { e.preventDefault(); z.classList.remove('over'); go(e.dataTransfer.files); };
}

/* ---------- login and navigation ---------- */
function showLogin() { $('#app').hidden = true; $('#login').hidden = false; $('#toast').hidden = true; }
$('#login').onsubmit = async e => {
  e.preventDefault();
  const f = e.target, err = $('.err', f), b = $('button', f); err.hidden = true; b.disabled = true;
  try { await api('/login', 'POST', { username: f.username.value, password: f.password.value }); f.reset(); start(); }
  catch (x) { err.textContent = x.message; err.hidden = false; }
  b.disabled = false;
};
$('#logout').onclick = async () => { await api('/logout', 'POST').catch(() => {}); dirty = false; showLogin(); };
function start() { $('#login').hidden = true; $('#app').hidden = false; route(); }
async function route() {
  // The tour editor saves on its own, so let it finish first.
  if (leavePage) { const leave = leavePage; leavePage = null; await leave(); }
  if (dirty && location.hash !== currentHash) {
    const target = location.hash;
    history.replaceState(null, '', currentHash || '#projects');
    if (!await ask({ title: 'لديك تعديلات غير محفوظة', text: 'إذا خرجت الآن ستضيع هذه التعديلات.', yes: 'الخروج بدون حفظ' })) return;
    history.replaceState(null, '', target);
  }
  dirty = false; currentHash = location.hash;
  const [name, id] = (location.hash.slice(1) || 'projects').split('/');
  $$('.top nav a').forEach(a => a.toggleAttribute('aria-current', a.hash === '#' + ({ project: 'projects', tour: 'tours' }[name] || name)));
  const mine = ++drawing;
  page.innerHTML = '<p class="hint">جارٍ التحميل…</p>'; scrollTo(0, 0);
  try {
    const draw = await ({ projects: projectsPage, project: () => projectPage(Number(id)), tours: toursPage, tour: () => tourPage(Number(id)), home: homePage, categories: categoriesPage }[name] || projectsPage)();
    if (mine === drawing) await draw();
  } catch (e) { if (mine === drawing) page.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; }
}
addEventListener('hashchange', route);
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
const watch = form => form.addEventListener('input', e => { if (e.target.type !== 'file') { dirty = true; const s = $('.save span', form); if (s) s.textContent = 'لديك تعديلات غير محفوظة'; } });
const saveBar = text => '<div class="save"><span>' + text + '</span><button class="btn hot">حفظ</button></div>';

/* ---------- projects ---------- */
async function projectsPage() {
  const { projects } = await api('/projects');
  return () => {
    page.innerHTML = '<div class="title"><h1>المشاريع</h1><button class="btn hot" id="new">إضافة مشروع</button></div><div class="list">' +
      (projects.map(p => '<a class="card" href="#project/' + p.id + '">' + (p.cover_image ? '<img src="' + esc(p.cover_image) + '" alt="" loading="lazy">' : '<div class="none">بدون صورة</div>') +
        '<div class="t"><b dir="auto">' + esc(p.title) + '</b><span class="state ' + (p.status === 'published' ? 'live">ظاهر في الموقع' : '">مسودة، غير ظاهر') + '</span></div></a>').join('') ||
        '<p>لا توجد مشاريع بعد. اضغط «إضافة مشروع» للبدء.</p>') + '</div>';
    $('#new').onclick = async e => {
      const title = await ask({ title: 'مشروع جديد', field: 'اسم المشروع', yes: 'إنشاء', text: 'بعدها تضيف الصور والفيديو والجولات. لن يظهر في الموقع حتى تنشره.' });
      if (!title) return;
      // Names without Latin letters all give the same address, so they get a unique one.
      const slug = (title.toLowerCase().match(/[a-z0-9]+/g) || []).join('-').slice(0, 60) || 'project-' + Date.now().toString(36);
      const taken = projects.some(p => p.slug === slug);
      const r = await run(e.target, 'جارٍ إنشاء المشروع…', 'تم إنشاء المشروع', () => api('/projects', 'POST', { title, slug: taken ? slug + '-' + Date.now().toString(36) : slug, sort_order: Math.max(0, ...projects.map(p => p.sort_order || 0)) + 1 }));
      if (r) location.hash = '#project/' + r.id;
    };
  };
}

async function projectPage(id) {
  const [{ projects }, { categories }, first, { tours }] = await Promise.all([api('/projects'), api('/categories'), api('/projects/' + id + '/media'), api('/tours')]);
  const p = projects.find(x => x.id === id);
  if (!p) throw new Error('هذا المشروع غير موجود.');
  let media = first.media, cover = first.cover_image;
  const by = t => media.filter(m => m.image_type === t);
  const order = (a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id;
  const images = () => media.filter(m => ['cover', 'gallery', 'image'].includes(m.image_type)).sort(order);
  const panos = () => by('tour360').sort(order);
  const reload = async () => { const r = await api('/projects/' + id + '/media'); media = r.media; cover = r.cover_image; };

  return () => {
    page.innerHTML =
      '<div class="title"><div><a class="hint" href="#projects">رجوع إلى المشاريع</a><h1 dir="auto">' + esc(p.title) + '</h1></div></div>' +
      '<section class="box pub" id="pub"></section>' +
      '<section class="box"><header><h2>الصور</h2><p class="hint">تُحفظ مباشرة. صورة الغلاف هي التي تظهر في الصفحة الرئيسية.</p></header>' + drop('addPics', 'اسحب الصور هنا أو اضغط للاختيار', 'JPG أو PNG أو WEBP، ويمكنك اختيار عدة صور معاً', 'image/jpeg,image/png,image/webp', true) + '<div class="pics" id="pics"></div></section>' +
      '<form id="info"><section class="box"><header><h2>المعلومات</h2></header><div class="two">' +
        '<label class="wide">اسم المشروع<input name="title" dir="auto" required value="' + esc(p.title) + '"></label>' +
        '<label>الموقع<input name="location" dir="auto" placeholder="Riyadh, Saudi Arabia" value="' + esc(p.location) + '"></label>' +
        '<label>التصنيف<select name="category_id"><option value="">بدون تصنيف</option>' + categories.map(c => '<option value="' + c.id + '"' + (c.id === p.category_id ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('') + '</select></label>' +
        '<label class="wide">وصف المشروع<textarea name="description" dir="auto">' + esc(p.description) + '</textarea></label>' +
        '<label>الترتيب في الموقع<input name="sort_order" type="number" value="' + (p.sort_order || 0) + '"><span class="hint">الرقم الأصغر يظهر أولاً</span></label>' +
        '<label>رابط الصفحة<input name="slug" dir="ltr" value="' + esc(p.slug) + '"><span class="hint">تغييره يوقف الروابط التي أرسلتها من قبل</span></label></div></section>' +
      '<section class="box"><header><h2>الفيديو</h2><p class="hint">الصق رابط YouTube أو Vimeo أو Google Drive.</p></header><div class="lines" id="videos"></div><div><button type="button" class="btn line" id="addVideo">إضافة فيديو</button></div></section>' +
      '<section class="box"><header><h2>روابط Panoee</h2><p class="hint">للجولات القديمة فقط. الصق رابط الجولة، وهو يبدأ بـ <bdi>https://tour.panoee.net/</bdi></p></header><div class="lines" id="tours"></div><div><button type="button" class="btn line" id="addTour">إضافة جولة</button></div></section>' +
      saveBar('المعلومات والفيديو وروابط Panoee') + '</form>' +
      '<section class="box" style="margin-top:20px"><header><h2>الجولات الافتراضية</h2><p class="hint">تصنعها هنا من صور 360°، وتظهر في صفحة المشروع بعد نشرها.</p></header><div class="list">' + tours.filter(t => t.project_id === id).map(tourCard).join('') + '</div><div><button type="button" class="btn" id="newTour">إضافة جولة لهذا المشروع</button></div></section>' +
      '<section class="box"' + (panos().length ? '' : ' hidden') + '><header><h2>صور 360°</h2><p class="hint">اختياري، إذا أردت عرض بانوراما بدون Panoee. تُحفظ مباشرة.</p></header>' + drop('addPanos', 'اسحب صور البانوراما هنا أو اضغط للاختيار', 'العرض ضعف الارتفاع، مثل 8192×4096', 'image/jpeg,image/png,image/webp', true) + '<div class="pics" id="panos"></div></section>' +
      '<section class="box"><header><h2>الموسيقى</h2><p class="hint">اختياري. يشغلها الزائر بنفسه من صفحة المشروع.</p></header><div id="audio"></div>' + drop('addAudio', 'اختر ملف MP3', 'حتى 20 ميجابايت', 'audio/mpeg,.mp3') + '</section>' +
      '<button type="button" class="text bad" id="del">حذف المشروع</button>';

    const pub = () => {
      const live = p.status === 'published';
      $('#pub').innerHTML = '<div><h2>' + (live ? 'المشروع ظاهر في الموقع' : 'المشروع مسودة') + '</h2><p class="hint">' + (live ? 'كل من يزور موقعك يراه.' : 'لا يراه أحد غيرك الآن.') + '</p></div><div class="row">' +
        (live ? '<a class="btn line" target="_blank" rel="noopener" href="project.html?slug=' + encodeURIComponent(p.slug) + '">عرض الصفحة</a>' : '') + '<button type="button" class="btn ' + (live ? 'line' : 'hot') + '">' + (live ? 'إخفاء من الموقع' : 'نشر في الموقع') + '</button></div>';
      $('#pub button').onclick = async e => {
        const status = live ? 'draft' : 'published';
        if (await run(e.target, 'جارٍ الحفظ…', live ? 'تم إخفاء المشروع' : 'تم نشر المشروع', () => api('/projects/' + id, 'PUT', { status }))) { p.status = status; pub(); }
      };
    };
    const card = (m, i, n, pano) => '<div class="pic' + (pano ? ' pano' : m.image_url === cover ? ' cover' : '') + '" data-id="' + m.id + '"><img src="' + esc(m.image_url) + '" alt="صورة ' + (i + 1) + '" loading="lazy"><div class="do">' +
      (pano ? '<span class="main"></span>' : '<button type="button" class="main" data-do="cover"' + (m.image_url === cover ? ' disabled>الغلاف' : '>اجعلها غلافاً') + '</button>') +
      '<button type="button" data-do="up" aria-label="تقديم"' + (i ? '' : ' disabled') + '>→</button><button type="button" data-do="down" aria-label="تأخير"' + (i < n - 1 ? '' : ' disabled') + '>←</button><button type="button" data-do="del" aria-label="حذف الصورة">حذف</button></div></div>';
    const paint = () => {
      const a = images(), b = panos();
      $('#pics').innerHTML = a.map((m, i) => card(m, i, a.length)).join('');
      $('#panos').innerHTML = b.map((m, i) => card(m, i, b.length, true)).join('');
      const s = by('projectAudio')[0];
      $('#audio').innerHTML = s ? '<div class="row"><audio controls preload="none" src="' + esc(s.image_url) + '"></audio><button type="button" class="text bad">حذف الموسيقى</button></div>' : '';
      if (s) $('#audio button').onclick = async e => { if (await run(e.target, 'جارٍ الحذف…', 'تم حذف الموسيقى', () => api('/projects/' + id + '/audio', 'DELETE').then(reload))) paint(); };
      $$('#tours select').forEach(x => { const v = x.value; x.innerHTML = coverOptions(v); });
    };
    const setOrder = (kind, ids) => api('/projects/' + id + '/' + kind + '/reorder', 'PUT', { ids });
    const actions = (host, list, kind) => host.onclick = async e => {
      const b = e.target.closest('[data-do]'); if (!b) return;
      const all = list(), i = all.findIndex(m => m.id === Number(b.closest('.pic').dataset.id)), what = b.dataset.do;
      let job;
      if (what === 'cover') job = () => api('/projects/' + id + '/cover', 'PUT', { image_id: all[i].id });
      else if (what === 'del') {
        if (!await ask({ title: 'حذف هذه الصورة؟', text: 'ستختفي من صفحة المشروع.', yes: 'حذف الصورة' })) return;
        job = () => api('/projects/' + id + '/' + kind + '/' + all[i].id, 'DELETE');
      } else { const j = i + (what === 'up' ? -1 : 1), ids = all.map(m => m.id); [ids[i], ids[j]] = [ids[j], ids[i]]; job = () => setOrder(kind, ids); }
      if (await run(b, 'جارٍ الحفظ…', 'تم الحفظ', () => job().then(reload))) paint();
    };
    actions($('#pics'), images, 'images'); actions($('#panos'), panos, 'panoramas');

    // Uploads go one at a time; one bad file does not stop the others.
    const addFiles = (type, list, kind) => async files => {
      const before = list().map(m => m.id), failed = [];
      for (let i = 0; i < files.length; i++) {
        toast('جارٍ رفع الصورة ' + (i + 1) + ' من ' + files.length + '…', 'wait');
        try { await upload(files[i], type, id); } catch (e) { failed.push(e.message); }
      }
      try {
        await reload();
        const added = list().map(m => m.id).filter(x => !before.includes(x)).sort((a, b) => a - b);
        if (added.length) await setOrder(kind, [...before, ...added]);
        if (type === 'gallery' && !cover && images().length) await api('/projects/' + id + '/cover', 'PUT', { image_id: [...before, ...added][0] });
        await reload();
      } catch (e) { failed.push(e.message); }
      paint();
      failed.length ? toast(failed.join(' '), 'bad') : toast('تم رفع الصور');
    };
    onDrop('addPics', addFiles('gallery', images, 'images'));
    onDrop('addPanos', addFiles('tour360', panos, 'panoramas'));
    onDrop('addAudio', async ([f]) => { if (await run(null, 'جارٍ رفع الموسيقى…', 'تم رفع الموسيقى', () => upload(f, 'projectAudio', id).then(reload))) paint(); });

    const form = $('#info');
    const coverOptions = v => '<option value="">غلاف المشروع</option>' + images().map((m, i) => '<option value="' + esc(m.image_url) + '"' + (m.image_url === v ? ' selected' : '') + '>الصورة ' + (i + 1) + '</option>').join('');
    const line = (host, cls, html) => {
      const d = document.createElement('div'); d.className = 'line ' + cls; d.innerHTML = html + '<button type="button" class="text bad">حذف</button>';
      d.lastChild.onclick = () => { d.remove(); form.dispatchEvent(new Event('input')); }; host.append(d); return d;
    };
    const addVideo = (url = '') => line($('#videos'), '', '<label>رابط الفيديو<input type="url" dir="ltr" value="' + esc(url) + '"></label>');
    const addTour = (t = {}) => line($('#tours'), 'tour', '<label>اسم الجولة<input data-k="name" dir="auto" value="' + esc(t.name) + '"></label><label>رابط الجولة<input data-k="url" type="url" dir="ltr" value="' + esc(t.url) + '"></label><label>صورتها<select data-k="coverImage">' + coverOptions(t.coverImage) + '</select></label>');
    by('video').sort(order).forEach(v => addVideo(v.image_url));
    by('externalTour').sort(order).forEach(t => { let m = {}; try { m = JSON.parse(t.github_path) || {}; } catch {} addTour({ name: m.name, coverImage: m.coverImage, url: t.image_url }); });
    $('#addVideo').onclick = () => $('input', addVideo()).focus();
    $('#addTour').onclick = () => $('input', addTour()).focus();
    watch(form);
    form.onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      const videos = $$('#videos input').map(x => x.value.trim()).filter(Boolean);
      const panoeeTours = $$('#tours .line').map(l => Object.fromEntries($$('[data-k]', l).map(x => [x.dataset.k, x.value.trim()]))).filter(t => t.name || t.url);
      const ok = await run($('.save button', form), 'جارٍ الحفظ…', 'تم حفظ المشروع', async () => {
        if (panoeeTours.some(t => !t.name || !t.url)) throw new Error('كل جولة تحتاج اسماً ورابطاً.');
        await api('/projects/' + id, 'PUT', { ...f, category_id: f.category_id || null, sort_order: Number(f.sort_order) || 0 });
        await api('/projects/' + id + '/media', 'PUT', { videos, panoeeTours });
        await reload();
        Object.assign(p, (await api('/projects')).projects.find(x => x.id === id));
      });
      if (ok) { dirty = false; $('.save span', form).textContent = 'كل شيء محفوظ'; $('h1', page).textContent = p.title; form.slug.value = p.slug; pub(); }
    };
    $('#del').onclick = async e => {
      if (!await ask({ title: 'حذف «' + p.title + '»؟', text: 'سيُحذف المشروع من الموقع ولا يمكن استرجاعه. إذا أردت إخفاءه فقط، استعمل «إخفاء من الموقع».', yes: 'حذف المشروع' })) return;
      if (await run(e.target, 'جارٍ الحذف…', 'تم حذف المشروع', () => api('/projects/' + id, 'DELETE'))) { dirty = false; location.hash = '#projects'; }
    };
    $('#newTour').onclick = e => newTour(e.target, id);
    pub(); paint();
  };
}

/* ---------- home page ---------- */
async function homePage() {
  const s = await api('/site-settings');
  const inp = (k, l, hint = '', cls = '') => '<label class="' + cls + '">' + l + '<input name="' + k + '" dir="auto" value="' + esc(s[k]) + '">' + (hint && '<span class="hint">' + hint + '</span>') + '</label>';
  const area = (k, l) => '<label class="wide">' + l + '<textarea name="' + k + '" dir="auto">' + esc(s[k]) + '</textarea></label>';
  return () => {
    page.innerHTML = '<div class="title"><h1>الصفحة الرئيسية</h1></div>' +
      '<section class="box"><header><h2>فيديو الواجهة</h2><p class="hint">يظهر خلف العنوان في أول الصفحة. يُحفظ مباشرة.</p></header><div id="video"></div>' + drop('addVideoFile', 'اختر فيديو جديداً', 'MP4 أو WEBM حتى 20 ميجابايت', 'video/mp4,video/webm') + '</section>' +
      '<section class="box"><header><h2>الشعار</h2><p class="hint">بدون شعار يظهر اسم YN. مكتوباً.</p></header><div id="logo"></div>' + drop('addLogo', 'اختر صورة الشعار', 'PNG بخلفية شفافة أفضل', 'image/png,image/webp,image/jpeg') + '</section>' +
      '<form id="texts"><section class="box"><header><h2>التواصل</h2></header>' + inp('whatsapp_number', 'رقم واتساب', 'مع رمز الدولة، مثل 9665XXXXXXXX') + '</section>' +
      '<section class="box"><header><h2>نصوص الواجهة</h2></header><div class="two">' + area('hero_heading', 'العنوان') + inp('hero_highlight', 'الكلمة الملونة في آخر العنوان') + inp('hero_eyebrow', 'التعريف بك') + area('hero_description', 'الوصف') + inp('hero_primary_button', 'زر المشاريع') + inp('hero_secondary_button', 'زر النبذة') + '</div></section>' +
      '<section class="box"><header><h2>قسم الجولات</h2></header><div class="two">' + area('tour_heading', 'العنوان') + area('tour_description', 'الوصف') + '</div></section>' +
      '<section class="box"><header><h2>قسم النبذة</h2></header><div class="two">' + area('about_heading', 'العنوان') + area('about_description', 'النص') + '</div></section>' + saveBar('نصوص الصفحة ورقم واتساب') + '</form>';
    const file = (key, host, zone, type, tag, what) => {
      const put = v => api('/site-settings', 'PUT', { [key]: v }).then(() => { s[key] = v; });
      const paint = () => {
        host.innerHTML = s[key] ? tag(esc(s[key])) + '<button type="button" class="text bad">إزالة ' + what + '</button>' : '';
        if (s[key]) $('button', host).onclick = async e => { if (await ask({ title: 'إزالة ' + what + '؟', yes: 'إزالة' }) && await run(e.target, 'جارٍ الحفظ…', 'تمت الإزالة', () => put(''))) paint(); };
      };
      onDrop(zone, async ([f]) => { if (await run(null, 'جارٍ الرفع…', 'تم الحفظ', () => upload(f, type).then(r => put(r.url)))) paint(); });
      paint();
    };
    file('hero_video_url', $('#video'), 'addVideoFile', 'heroVideo', u => '<video class="prev-video" src="' + u + '" muted controls preload="metadata"></video>', 'الفيديو');
    file('logo_url', $('#logo'), 'addLogo', 'logo', u => '<img class="prev-logo" src="' + u + '" alt="الشعار الحالي">', 'الشعار');
    const form = $('#texts'); watch(form);
    form.onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      if (await run($('.save button', form), 'جارٍ الحفظ…', 'تم الحفظ', () => api('/site-settings', 'PUT', f))) { dirty = false; $('.save span', form).textContent = 'كل شيء محفوظ'; }
    };
  };
}

/* ---------- categories ---------- */
async function categoriesPage() {
  const { categories } = await api('/categories');
  return () => {
    page.innerHTML = '<div class="title"><h1>التصنيفات</h1><button class="btn hot" id="new">إضافة تصنيف</button></div><section class="box">' +
      (categories.length ? '<ul class="cats">' + categories.map(c => '<li><span dir="auto">' + esc(c.name) + '</span><button type="button" class="text bad" data-id="' + c.id + '">حذف</button></li>').join('') + '</ul>' : '<p>لا توجد تصنيفات بعد. أضف مثلاً: سكني، مستشفيات، تجاري.</p>') + '</section>';
    $('#new').onclick = async e => {
      const name = await ask({ title: 'تصنيف جديد', field: 'اسم التصنيف', yes: 'إضافة' });
      if (name && await run(e.target, 'جارٍ الحفظ…', 'تمت إضافة التصنيف', () => api('/categories', 'POST', { name, slug: /[a-z0-9]/i.test(name) ? name : 'cat-' + Date.now().toString(36) }))) route();
    };
    $$('[data-id]').forEach(b => b.onclick = async () => {
      if (await ask({ title: 'حذف هذا التصنيف؟', text: 'المشاريع التي تستعمله تبقى، لكن بدون تصنيف.', yes: 'حذف التصنيف' }) && await run(b, 'جارٍ الحذف…', 'تم حذف التصنيف', () => api('/categories/' + b.dataset.id, 'DELETE'))) route();
    });
  };
}

api('/me').then(start).catch(showLogin);
