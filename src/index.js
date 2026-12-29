const SESSION_COOKIE = "yn3d_admin_session";
const SESSION_SECONDS = 8 * 60 * 60;
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function cookieValue(request, name) {
  const cookies = request.headers.get("Cookie") || "";
  const item = cookies.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return item ? item.slice(name.length + 1) : "";
}

function toBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function sign(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value))));
}

async function constantTimeEqual(a, b) {
  const left = new TextEncoder().encode(String(a));
  const right = new TextEncoder().encode(String(b));
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}

async function isAuthenticated(request, env) {
  if (!env.SESSION_SECRET) return false;
  const token = cookieValue(request, SESSION_COOKIE);
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const expiry = Number(parts[0]);
  if (!Number.isFinite(expiry) || expiry < Math.floor(Date.now() / 1000)) return false;
  const expected = await sign(parts[0], env.SESSION_SECRET);
  return constantTimeEqual(parts[1], expected);
}

function sessionCookie(value, maxAge) {
  return SESSION_COOKIE + "=" + value + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=" + maxAge;
}

function slugify(value) {
  return String(value || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 70) || "project";
}

function safeFilename(value) {
  const name = String(value || "image").split(/[\\/]/).pop();
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-100) || "image";
}

function encodeBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function githubRequest(env, path, options = {}) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO || !env.GITHUB_BRANCH) {
    throw new Error("GitHub is not configured yet. Add the GitHub secrets in Cloudflare first.");
  }
  const url = "https://api.github.com/repos/" + env.GITHUB_REPO + path;
  const response = await fetch(url, {
    ...options,
    headers: {
      "Authorization": "Bearer " + env.GITHUB_TOKEN,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "YN3D-Admin-Panel",
      ...(options.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body.message || ("GitHub request failed (" + response.status + ")");
    throw new Error(message);
  }
  return body;
}

async function ensureSiteSettingsTable(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS site_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL DEFAULT '', updated_at TEXT DEFAULT CURRENT_TIMESTAMP)").run();

  // Upgrade older D1 layouts in place; preserve legacy columns and their constraints.
  let info = await db.prepare("PRAGMA table_info(site_settings)").all();
  let columns = new Set((info.results || []).map(column => column.name));
  if (!columns.has("setting_key")) {
    await db.prepare("ALTER TABLE site_settings ADD COLUMN setting_key TEXT").run();
  }
  if (!columns.has("setting_value")) {
    await db.prepare("ALTER TABLE site_settings ADD COLUMN setting_value TEXT NOT NULL DEFAULT ''").run();
  }
  if (!columns.has("updated_at")) {
    await db.prepare("ALTER TABLE site_settings ADD COLUMN updated_at TEXT").run();
  }
  info = await db.prepare("PRAGMA table_info(site_settings)").all();
  return new Set((info.results || []).map(column => column.name));
}
async function getHeroVideoSetting(db, columns) {
  if (columns.has("id") && columns.has("data")) {
    const row = await db.prepare("SELECT setting_value, data FROM site_settings WHERE id = 1").first();
    if (!row) return "";
    if (row.setting_value) return String(row.setting_value);
    try {
      const legacy = JSON.parse(row.data || "{}");
      return String(legacy.hero_video_url || "");
    } catch {
      return "";
    }
  }
  const row = await db.prepare("SELECT setting_value FROM site_settings WHERE setting_key = 'hero_video_url' LIMIT 1").first();
  return row ? String(row.setting_value || "") : "";
}

async function getAllSiteSettings(db, columns) {
  const defaults = {
    hero_video_url: "", logo_url: "", whatsapp_number: "",
    hero_eyebrow: "INDEPENDENT 3D DESIGNER · RIYADH",
    hero_heading: "DESIGN\nYOUR", hero_highlight: "VISION.",
    hero_description: "Architectural visualization that turns ideas into immersive experiences.",
    hero_primary_button: "EXPLORE PROJECTS", hero_secondary_button: "DISCOVER MORE",
    about_eyebrow: "01 — THE APPROACH",
    about_heading: "Spaces are not just seen.\nThey are experienced.",
    about_description: "Architectural imagery, detailed environments and interactive 360° tours — created to help clients understand and feel every space before it is built.",
    tour_eyebrow: "GO BEYOND THE IMAGE",
    tour_heading: "STEP INSIDE\nTHE DESIGN.",
    tour_description: "Explore architectural spaces through immersive 360° virtual tours.",
    tour_button: "LAUNCH VIRTUAL TOUR"
  };
  if (columns.has("id") && columns.has("data")) {
    const row = await db.prepare("SELECT setting_value, data FROM site_settings WHERE id = 1").first();
    if (!row) return defaults;
    let stored = {};
    try { const parsed = JSON.parse(row.data || "{}"); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed; } catch {}
    return { ...defaults, ...stored, hero_video_url: String(row.setting_value || stored.hero_video_url || "") };
  }
  const rows = await db.prepare("SELECT setting_key, setting_value FROM site_settings").all();
  const result = { ...defaults };
  for (const row of (rows.results || [])) if (Object.prototype.hasOwnProperty.call(defaults, row.setting_key)) result[row.setting_key] = String(row.setting_value || "");
  return result;
}
async function saveSiteSettings(db, columns, patch) {
  const allowed = ["hero_video_url","logo_url","whatsapp_number","hero_eyebrow","hero_heading","hero_highlight","hero_description","hero_primary_button","hero_secondary_button","about_eyebrow","about_heading","about_description","tour_eyebrow","tour_heading","tour_description","tour_button"];
  const clean = {};
  for (const key of allowed) if (Object.prototype.hasOwnProperty.call(patch, key)) clean[key] = String(patch[key] ?? "").trim();
  if (columns.has("id") && columns.has("data")) {
    const existing = await db.prepare("SELECT setting_value, data FROM site_settings WHERE id = 1").first();
    let stored = {};
    try { const parsed = JSON.parse(existing?.data || "{}"); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed; } catch {}
    Object.assign(stored, clean);
    const video = Object.prototype.hasOwnProperty.call(clean, "hero_video_url") ? clean.hero_video_url : String(existing?.setting_value || stored.hero_video_url || "");
    stored.hero_video_url = video;
    const serialized = JSON.stringify(stored);
    if (existing) {
      await db.prepare("UPDATE site_settings SET data = ?, setting_key = 'hero_video_url', setting_value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1").bind(serialized, video).run();
    } else {
      await db.prepare("INSERT INTO site_settings (id, data, setting_key, setting_value, updated_at) VALUES (1, ?, 'hero_video_url', ?, CURRENT_TIMESTAMP)").bind(serialized, video).run();
    }
    return;
  }
  for (const [key, value] of Object.entries(clean)) {
    const result = await db.prepare("UPDATE site_settings SET setting_value = ?, updated_at = CURRENT_TIMESTAMP WHERE setting_key = ?").bind(value, key).run();
    if (!result.meta || result.meta.changes === 0) await db.prepare("INSERT INTO site_settings (setting_key, setting_value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)").bind(key, value).run();
  }
}

async function ensureToursTable(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS studio_tours (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, project_id INTEGER, data TEXT NOT NULL DEFAULT '{}', live_data TEXT, sort_order INTEGER DEFAULT 0, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)").run();
}

// Keeps only the fields the viewer knows, with safe links and in-range numbers.
const ARROW_SHAPES = ["chevron", "double", "arrow", "bold", "triangle", "nav", "steps", "door", "stairs", "pin", "dot"];
function cleanTour(input) {
  const source = input && typeof input === "object" ? input : {};
  const list = (value, max) => (Array.isArray(value) ? value : []).slice(0, max).filter(x => x && typeof x === "object");
  const text = (value, max = 160) => String(value ?? "").trim().slice(0, max);
  const link = value => { const v = text(value, 1000); return /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : ""; };
  const number = (value, low, high, fallback) => value !== null && value !== "" && Number.isFinite(Number(value)) ? Math.min(high, Math.max(low, Number(value))) : fallback;
  const key = value => /^[a-z0-9]{1,20}$/i.test(String(value ?? "")) ? String(value) : "";
  const arrow = value => {
    const v = value && typeof value === "object" ? value : {};
    return {
      shape: ARROW_SHAPES.includes(v.shape) ? v.shape : "chevron", ground: ["fill", "ring", "none"].includes(v.ground) ? v.ground : "fill",
      color: /^#[0-9a-f]{6}$/i.test(String(v.color)) ? String(v.color).toLowerCase() : "#e8501e",
      size: number(v.size, 0.5, 3, 1), turn: number(v.turn, 0, 360, 0), flat: v.flat === true, pulse: v.pulse === true, name: v.name !== false
    };
  };
  const scenes = list(source.scenes, 200).map(x => ({
    id: key(x.id), name: text(x.name), image: link(x.image), small: link(x.small), thumb: link(x.thumb),
    width: Math.round(number(x.width, 512, 16384, 4096)),
    view: { yaw: number(x.view?.yaw, -7, 7, 0), pitch: number(x.view?.pitch, -1.6, 1.6, 0), fov: number(x.view?.fov, 0.3, 2.2, 1.35) },
    spots: list(x.spots, 100)
  })).filter(x => x.id && x.image);
  const ids = new Set(scenes.map(x => x.id));
  for (const scene of scenes) {
    scene.spots = scene.spots.map(h => {
      const base = { id: key(h.id), yaw: number(h.yaw, -7, 7, 0), pitch: number(h.pitch, -1.6, 1.6, 0), title: text(h.title) };
      if (h.kind === "go") return { ...base, kind: "go", to: key(h.to), look: arrow(h.look) };
      const kind = ["text", "image", "video", "audio", "link"].includes(h.kind) ? h.kind : "text";
      return { ...base, kind, text: text(h.text, 3000), url: link(h.url) };
    }).filter(h => h.id);
  }
  return {
    scenes,
    floors: list(source.floors, 30).map(f => ({
      id: key(f.id), name: text(f.name), image: link(f.image),
      pins: list(f.pins, 200).map(p => ({ scene: key(p.scene), x: number(p.x, 0, 1, 0.5), y: number(p.y, 0, 1, 0.5), turn: number(p.turn, -20, 20, null) })).filter(p => ids.has(p.scene))
    })).filter(f => f.id && f.image),
    logo: link(source.logo), hideLogo: source.hideLogo === true, rotate: source.rotate !== false, strip: source.strip !== false, gyro: source.gyro !== false
  };
}
function readTour(value) { try { return cleanTour(JSON.parse(value || "{}")); } catch { return cleanTour({}); } }
// Arrows whose destination was never chosen, or was deleted, are not shown to visitors.
function visitorTour(value) {
  const tour = readTour(value), ids = new Set(tour.scenes.map(x => x.id));
  for (const scene of tour.scenes) scene.spots = scene.spots.filter(h => h.kind !== "go" || ids.has(h.to));
  return tour;
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method !== "GET" && method !== "HEAD") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return json({ error: "Request origin rejected." }, 403);
  }

  if (path === "/api/login" && method === "POST") {
    if (!env.ADMIN_USERNAME || !env.ADMIN_PASSWORD || !env.SESSION_SECRET) {
      return json({ error: "Admin credentials are not configured in Cloudflare yet." }, 503);
    }
    const body = await request.json().catch(() => ({}));
    const validUser = await constantTimeEqual(body.username || "", env.ADMIN_USERNAME);
    const validPass = await constantTimeEqual(body.password || "", env.ADMIN_PASSWORD);
    if (!validUser || !validPass) return json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." }, 401);
    const expiry = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const token = expiry + "." + await sign(String(expiry), env.SESSION_SECRET);
    return new Response(JSON.stringify({ ok: true }), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Set-Cookie": sessionCookie(token, SESSION_SECONDS)
      }
    });
  }

  if (path === "/api/logout" && method === "POST") {
    return new Response(JSON.stringify({ ok: true }), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Set-Cookie": sessionCookie("", 0)
      }
    });
  }

  // Public homepage settings. Only non-sensitive display content is returned.
  if (path === "/api/public/site-settings" && method === "GET") {
    const settingColumns = await ensureSiteSettingsTable(env.DB);
    return json(await getAllSiteSettings(env.DB, settingColumns));
  }

  // Public portfolio endpoints: only published projects are exposed.
  if (path === "/api/public/projects" && method === "GET") {
    const result = await env.DB.prepare(
      "SELECT p.id, p.title, p.slug, p.description, p.location, p.cover_image, p.status, p.sort_order, c.name AS category_name FROM projects p LEFT JOIN categories c ON c.id = p.category_id WHERE p.status = 'published' ORDER BY p.sort_order, p.id DESC"
    ).all();
    return json({ projects: result.results || [] });
  }

  const publicProjectMatch = path.match(/^\/api\/public\/projects\/([^/]+)$/);
  if (publicProjectMatch && method === "GET") {
    const slug = decodeURIComponent(publicProjectMatch[1]);
    const project = await env.DB.prepare(
      "SELECT p.id, p.title, p.slug, p.description, p.location, p.cover_image, p.status, c.name AS category_name FROM projects p LEFT JOIN categories c ON c.id = p.category_id WHERE p.slug = ? AND p.status = 'published' LIMIT 1"
    ).bind(slug).first();
    if (!project) return json({ error: "المشروع غير موجود أو غير منشور." }, 404);
    const media = await env.DB.prepare(
      "SELECT id, github_path, image_url, image_type, sort_order FROM project_images WHERE project_id = ? ORDER BY sort_order, id"
    ).bind(project.id).all();
    await ensureToursTable(env.DB);
    const tours = await env.DB.prepare("SELECT name, slug, live_data FROM studio_tours WHERE project_id = ? AND live_data IS NOT NULL ORDER BY sort_order, id").bind(project.id).all();
    return json({
      project, media: media.results || [],
      tours: (tours.results || []).map(t => { const first = readTour(t.live_data).scenes[0]; return { name: t.name, slug: t.slug, cover: first ? first.thumb : "" }; })
    });
  }

  const publicTourMatch = path.match(/^\/api\/public\/tours\/([a-z0-9-]+)$/);
  if (publicTourMatch && method === "GET") {
    await ensureToursTable(env.DB);
    const tour = await env.DB.prepare("SELECT name, live_data FROM studio_tours WHERE slug = ? AND live_data IS NOT NULL LIMIT 1").bind(publicTourMatch[1]).first();
    if (!tour) return json({ error: "الجولة غير موجودة أو غير منشورة." }, 404);
    return json({ name: tour.name, data: visitorTour(tour.live_data) });
  }

  if (!(await isAuthenticated(request, env))) return json({ error: "يرجى تسجيل الدخول أولاً." }, 401);
  if (path === "/api/me" && method === "GET") return json({ ok: true });

  if (path === "/api/site-settings" && (method === "GET" || method === "PUT")) {
    const settingColumns = await ensureSiteSettingsTable(env.DB);
    if (method === "GET") return json(await getAllSiteSettings(env.DB, settingColumns));
    const body = await request.json().catch(() => ({}));
    if (body.hero_video_url && !/^https:\/\//i.test(String(body.hero_video_url))) return json({ error: "رابط فيديو الواجهة غير صالح." }, 400);
    if (body.logo_url && !/^https:\/\//i.test(String(body.logo_url))) return json({ error: "رابط الشعار غير صالح." }, 400);
    const phone = String(body.whatsapp_number || "").replace(/[\s()+.-]/g, "");
    if (Object.prototype.hasOwnProperty.call(body, "whatsapp_number") && phone && !/^\d{8,15}$/.test(phone)) return json({ error: "أدخل رقم واتساب مع رمز الدولة، من 8 إلى 15 رقماً." }, 400);
    if (Object.prototype.hasOwnProperty.call(body, "whatsapp_number")) body.whatsapp_number = phone;
    await saveSiteSettings(env.DB, settingColumns, body);
    return json({ ok: true });
  }

  if (path === "/api/tours" || path.startsWith("/api/tours/")) {
    await ensureToursTable(env.DB);
    const projectOf = value => Number(value) > 0 ? Number(value) : null;
    if (path === "/api/tours" && method === "GET") {
      const rows = await env.DB.prepare("SELECT t.id, t.name, t.slug, t.project_id, t.data, t.live_data, p.title AS project_title FROM studio_tours t LEFT JOIN projects p ON p.id = t.project_id ORDER BY t.id DESC").all();
      return json({ tours: (rows.results || []).map(({ data, live_data, ...t }) => {
        const scenes = readTour(data).scenes;
        return { ...t, published: live_data !== null, scenes: scenes.length, cover: scenes[0] ? scenes[0].thumb : "" };
      }) });
    }
    if (path === "/api/tours" && method === "POST") {
      const body = await request.json().catch(() => ({}));
      const name = String(body.name || "").trim().slice(0, 160);
      if (!name) return json({ error: "اسم الجولة مطلوب." }, 400);
      const slug = (/[a-z0-9]/i.test(name) ? slugify(name).slice(0, 50) : "tour") + "-" + crypto.randomUUID().slice(0, 8);
      const result = await env.DB.prepare("INSERT INTO studio_tours (name, slug, project_id, data) VALUES (?, ?, ?, ?)").bind(name, slug, projectOf(body.project_id), JSON.stringify(cleanTour({}))).run();
      return json({ ok: true, id: result.meta.last_row_id }, 201);
    }
    const tourMatch = path.match(/^\/api\/tours\/(\d+)(\/publish)?$/);
    if (!tourMatch) return json({ error: "المسار غير موجود." }, 404);
    const tourId = Number(tourMatch[1]);
    const tour = await env.DB.prepare("SELECT * FROM studio_tours WHERE id = ?").bind(tourId).first();
    if (!tour) return json({ error: "الجولة غير موجودة." }, 404);
    if (tourMatch[2] && method === "PUT") {
      const body = await request.json().catch(() => ({}));
      if (body.published && !readTour(tour.data).scenes.length) return json({ error: "أضف صورة 360° واحدة على الأقل قبل النشر." }, 400);
      await env.DB.prepare("UPDATE studio_tours SET live_data = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(body.published ? tour.data : null, tourId).run();
      return json({ ok: true });
    }
    if (method === "GET") return json({ id: tour.id, name: tour.name, slug: tour.slug, project_id: tour.project_id, data: readTour(tour.data), published: tour.live_data !== null, changed: tour.live_data !== null && tour.live_data !== tour.data });
    if (method === "PUT") {
      const body = await request.json().catch(() => ({}));
      const name = String(body.name ?? tour.name).trim().slice(0, 160) || tour.name;
      const data = body.data ? JSON.stringify(cleanTour(body.data)) : tour.data;
      await env.DB.prepare("UPDATE studio_tours SET name = ?, project_id = ?, data = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(name, Object.prototype.hasOwnProperty.call(body, "project_id") ? projectOf(body.project_id) : tour.project_id, data, tourId).run();
      return json({ ok: true });
    }
    if (method === "DELETE") {
      await env.DB.prepare("DELETE FROM studio_tours WHERE id = ?").bind(tourId).run();
      return json({ ok: true });
    }
  }

  if (path === "/api/categories" && method === "GET") {
    const result = await env.DB.prepare("SELECT id, name, slug, sort_order FROM categories ORDER BY sort_order, name").all();
    return json({ categories: result.results || [] });
  }

  if (path === "/api/categories" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || "").trim();
    if (!name) return json({ error: "اسم التصنيف مطلوب." }, 400);
    const slug = slugify(body.slug || name);
    try {
      const result = await env.DB.prepare(
        "INSERT INTO categories (name, slug, sort_order) VALUES (?, ?, ?)"
      ).bind(name, slug, Number(body.sort_order) || 0).run();
      return json({ ok: true, id: result.meta.last_row_id }, 201);
    } catch (error) {
      return json({ error: "تعذر إنشاء التصنيف. ربما الاسم المختصر مستخدم بالفعل." }, 409);
    }
  }

  const categoryMatch = path.match(/^\/api\/categories\/(\d+)$/);
  if (categoryMatch && method === "DELETE") {
    const categoryId = Number(categoryMatch[1]);
    await env.DB.prepare("UPDATE projects SET category_id = NULL WHERE category_id = ?").bind(categoryId).run();
    await env.DB.prepare("DELETE FROM categories WHERE id = ?").bind(categoryId).run();
    return json({ ok: true });
  }

  if (path === "/api/projects" && method === "GET") {
    const result = await env.DB.prepare(
      "SELECT p.*, c.name AS category_name FROM projects p LEFT JOIN categories c ON c.id = p.category_id ORDER BY p.sort_order, p.id DESC"
    ).all();
    return json({ projects: result.results || [] });
  }

  if (path === "/api/projects" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const title = String(body.title || "").trim();
    if (!title) return json({ error: "اسم المشروع مطلوب." }, 400);
    const slug = slugify(body.slug || title);
    try {
      const result = await env.DB.prepare(
        "INSERT INTO projects (title, slug, description, category_id, location, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        title, slug, String(body.description || ""), body.category_id ? Number(body.category_id) : null,
        String(body.location || ""), body.status === "published" ? "published" : "draft",
        Number(body.sort_order) || 0
      ).run();
      return json({ ok: true, id: result.meta.last_row_id }, 201);
    } catch (error) {
      return json({ error: "تعذر إنشاء المشروع. تحقق من عدم تكرار الرابط المختصر والتصنيف." }, 409);
    }
  }

  const projectCoverMatch = path.match(/^\/api\/projects\/(\d+)\/cover$/);
  if (projectCoverMatch && method === "PUT") {
    const projectId = Number(projectCoverMatch[1]);
    const body = await request.json().catch(() => ({}));
    const image = await env.DB.prepare(
      "SELECT id, image_url FROM project_images WHERE id = ? AND project_id = ? AND image_type IN ('cover', 'gallery', 'image')"
    ).bind(Number(body.image_id), projectId).first();
    if (!image) return json({ error: "الصورة المحددة غير موجودة ضمن صور هذا المشروع." }, 404);
    await env.DB.prepare(
      "UPDATE project_images SET image_type = CASE WHEN id = ? THEN 'cover' ELSE 'gallery' END WHERE project_id = ? AND image_type IN ('cover', 'gallery', 'image')"
    ).bind(image.id, projectId).run();
    await env.DB.prepare("UPDATE projects SET cover_image = ?, updated_at=CURRENT_TIMESTAMP WHERE id = ?")
      .bind(image.image_url, projectId).run();
    return json({ ok: true, cover_image: image.image_url });
  }

  const deleteProjectImageMatch = path.match(/^\/api\/projects\/(\d+)\/images\/(\d+)$/);
  if (deleteProjectImageMatch && method === "DELETE") {
    const projectId = Number(deleteProjectImageMatch[1]);
    const imageId = Number(deleteProjectImageMatch[2]);
    const image = await env.DB.prepare(
      "SELECT id, image_url, image_type FROM project_images WHERE id = ? AND project_id = ? AND image_type IN ('cover', 'gallery', 'image')"
    ).bind(imageId, projectId).first();
    if (!image) return json({ error: "الصورة غير موجودة ضمن صور هذا المشروع." }, 404);
    const project = await env.DB.prepare("SELECT cover_image FROM projects WHERE id = ?").bind(projectId).first();
    await env.DB.prepare("DELETE FROM project_images WHERE id = ? AND project_id = ?").bind(imageId, projectId).run();
    const tourRows=await env.DB.prepare("SELECT id, github_path FROM project_images WHERE project_id = ? AND image_type = 'externalTour'").bind(projectId).all();
    for(const tour of tourRows.results||[]){
      try{
        const metadata=JSON.parse(tour.github_path||"");
        if(metadata&&typeof metadata==="object"&&metadata.coverImage===image.image_url){
          metadata.coverImage="";
          await env.DB.prepare("UPDATE project_images SET github_path = ? WHERE id = ? AND project_id = ?").bind(JSON.stringify(metadata),tour.id,projectId).run();
        }
      }catch{}
    }
    let coverImage = project ? project.cover_image : null;
    if (coverImage === image.image_url || image.image_type === "cover") {
      const next = await env.DB.prepare(
        "SELECT id, image_url FROM project_images WHERE project_id = ? AND image_type IN ('cover', 'gallery', 'image') ORDER BY sort_order, id LIMIT 1"
      ).bind(projectId).first();
      coverImage = next ? next.image_url : null;
      await env.DB.prepare("UPDATE projects SET cover_image = ?, updated_at=CURRENT_TIMESTAMP WHERE id = ?")
        .bind(coverImage, projectId).run();
      if (next) {
        await env.DB.prepare("UPDATE project_images SET image_type='cover' WHERE project_id = ? AND id = ?")
          .bind(projectId, next.id).run();
      }
    }
    const remaining = await env.DB.prepare(
      "SELECT id, image_url, image_type, sort_order FROM project_images WHERE project_id = ? AND image_type IN ('cover', 'gallery', 'image') ORDER BY sort_order, id"
    ).bind(projectId).all();
    return json({ ok: true, images: remaining.results || [], cover_image: coverImage });
  }

  const imageOrderMatch = path.match(/^\/api\/projects\/(\d+)\/images\/reorder$/);
  if (imageOrderMatch && method === "PUT") {
    const projectId = Number(imageOrderMatch[1]);
    const body = await request.json().catch(() => ({}));
    const ids = Array.isArray(body.ids) ? body.ids.map(Number) : [];
    const current = await env.DB.prepare("SELECT id FROM project_images WHERE project_id = ? AND image_type IN ('cover', 'gallery', 'image')").bind(projectId).all();
    const valid = (current.results || []).map(x => Number(x.id));
    if (ids.length !== valid.length || ids.some(id => !valid.includes(id)) || new Set(ids).size !== ids.length) return json({ error: "قائمة ترتيب الصور غير صالحة." }, 400);
    for (let i = 0; i < ids.length; i++) {
      await env.DB.prepare("UPDATE project_images SET sort_order = ? WHERE id = ? AND project_id = ?").bind(i, ids[i], projectId).run();
    }
    return json({ ok: true });
  }

  const panoramaDeleteMatch = path.match(/^\/api\/projects\/(\d+)\/panoramas\/(\d+)$/);
  if (panoramaDeleteMatch && method === "DELETE") {
    const projectId = Number(panoramaDeleteMatch[1]), imageId = Number(panoramaDeleteMatch[2]);
    const result = await env.DB.prepare("DELETE FROM project_images WHERE id = ? AND project_id = ? AND image_type = 'tour360'").bind(imageId, projectId).run();
    if (!result.meta.changes) return json({ error: "مشهد 360° غير موجود." }, 404);
    const remaining = await env.DB.prepare("SELECT id FROM project_images WHERE project_id = ? AND image_type = 'tour360' ORDER BY sort_order, id").bind(projectId).all();
    for (let i = 0; i < (remaining.results || []).length; i++) {
      await env.DB.prepare("UPDATE project_images SET sort_order = ? WHERE id = ? AND project_id = ?").bind(i, remaining.results[i].id, projectId).run();
    }
    return json({ ok: true });
  }
  const panoramaOrderMatch = path.match(/^\/api\/projects\/(\d+)\/panoramas\/reorder$/);
  if (panoramaOrderMatch && method === "PUT") {
    const projectId = Number(panoramaOrderMatch[1]);
    const body = await request.json().catch(() => ({}));
    const ids = Array.isArray(body.ids) ? body.ids.map(Number) : [];
    const current = await env.DB.prepare("SELECT id FROM project_images WHERE project_id = ? AND image_type = 'tour360' ORDER BY sort_order, id").bind(projectId).all();
    const valid = (current.results || []).map(x => Number(x.id));
    if (ids.length !== valid.length || ids.some(id => !valid.includes(id)) || new Set(ids).size !== ids.length) return json({ error: "قائمة ترتيب المشاهد غير صالحة." }, 400);
    for (let i = 0; i < ids.length; i++) {
      await env.DB.prepare("UPDATE project_images SET sort_order = ? WHERE id = ? AND project_id = ? AND image_type = 'tour360'").bind(i, ids[i], projectId).run();
    }
    return json({ ok: true });
  }

  const projectAudioMatch=path.match(/^\/api\/projects\/(\d+)\/audio$/);
  if(projectAudioMatch&&method==="DELETE"){const projectId=Number(projectAudioMatch[1]);await env.DB.prepare("DELETE FROM project_images WHERE project_id = ? AND image_type = 'projectAudio'").bind(projectId).run();return json({ok:true});}
  const projectMediaMatch = path.match(/^\/api\/projects\/(\d+)\/media$/);
  if (projectMediaMatch && method === "GET") {
    const projectId = Number(projectMediaMatch[1]);
    const result = await env.DB.prepare(
      "SELECT id, github_path, image_url, image_type, sort_order FROM project_images WHERE project_id = ? ORDER BY image_type, sort_order, id"
    ).bind(projectId).all();
    const project = await env.DB.prepare("SELECT cover_image FROM projects WHERE id = ?").bind(projectId).first();
    return json({ media: result.results || [], cover_image: project ? project.cover_image : null });
  }
  if (projectMediaMatch && method === "PUT") {
    const projectId = Number(projectMediaMatch[1]);
    const exists = await env.DB.prepare("SELECT id FROM projects WHERE id = ?").bind(projectId).first();
    if (!exists) return json({ error: "المشروع غير موجود." }, 404);
    const body = await request.json().catch(() => ({}));
    const videos = Array.isArray(body.videos) ? body.videos : [];
    const validUrl = value => {
      const valueText = String(value || "").trim();
      return valueText.startsWith("https://") || valueText.startsWith("http://") || valueText.startsWith("/");
    };
    if (videos.some(value => !validUrl(value))) {
      return json({ error: "يجب إدخال روابط صحيحة تبدأ بـ https:// أو http:// أو /." }, 400);
    }
    // Replace video links only. Keep legacy external tour links and uploaded 360° panoramas intact.
    await env.DB.prepare("DELETE FROM project_images WHERE project_id = ? AND image_type = 'video'").bind(projectId).run();
    for (let i = 0; i < videos.length; i++) {
      const value = String(videos[i]).trim();
      if (!value) continue;
      await env.DB.prepare(
        "INSERT INTO project_images (project_id, github_path, image_url, image_type, sort_order) VALUES (?, ?, ?, ?, ?)"
      ).bind(projectId, "external-video-" + projectId + "-" + i, value, "video", i).run();
    }
    if (Object.prototype.hasOwnProperty.call(body,"panoeeTours") || Object.prototype.hasOwnProperty.call(body,"tourSource")) {
      let tours=Array.isArray(body.panoeeTours)?body.panoeeTours:[];
      if(!Object.prototype.hasOwnProperty.call(body,"panoeeTours")&&body.tourSource==="panoee"&&body.panoeeUrl)tours=[{name:"جولة 1",url:body.panoeeUrl}];
      const normalized=[];
      for(const item of tours){
        const name=String(item?.name||"").trim(),value=String(item?.url||"").trim();
        if(!name||!value)return json({error:"يرجى إدخال مسمّى ورابط لكل جولة."},400);
        let parsed;try{parsed=new URL(value);}catch{return json({error:"رابط Panoee غير صالح."},400);}
        if(parsed.protocol!=="https:"||parsed.hostname!=="tour.panoee.net"||!/^\/[A-Za-z0-9_-]+(?:\/.*)?$/.test(parsed.pathname))return json({error:"يرجى إدخال رابط جولة صحيح من tour.panoee.net."},400);
        const coverImage=String(item?.coverImage||"").trim();
        if(coverImage){
          const cover=await env.DB.prepare("SELECT id FROM project_images WHERE project_id = ? AND image_url = ? AND image_type IN ('cover','gallery','image') LIMIT 1").bind(projectId,coverImage).first();
          if(!cover)return json({error:"صورة غلاف الجولة يجب أن تكون من صور هذا المشروع المحفوظة."},400);
        }
        normalized.push({name,url:parsed.href,coverImage});
      }
      await env.DB.prepare("DELETE FROM project_images WHERE project_id = ? AND image_type = 'externalTour'").bind(projectId).run();
      for(let i=0;i<normalized.length;i++){
        const metadata=JSON.stringify({name:normalized[i].name,coverImage:normalized[i].coverImage});
        await env.DB.prepare("INSERT INTO project_images (project_id, github_path, image_url, image_type, sort_order) VALUES (?, ?, ?, ?, ?)").bind(projectId,metadata,normalized[i].url,"externalTour",i).run();
      }
    }
    return json({ ok: true });
  }

  const projectMatch = path.match(/^\/api\/projects\/(\d+)$/);
  if (projectMatch && method === "PUT") {
    const id = Number(projectMatch[1]);
    const body = await request.json().catch(() => ({}));
    const existing = await env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
    if (!existing) return json({ error: "المشروع غير موجود." }, 404);
    const title = String(body.title ?? existing.title).trim();
    if (!title) return json({ error: "اسم المشروع مطلوب." }, 400);
    try {
      await env.DB.prepare(
        "UPDATE projects SET title=?, slug=?, description=?, category_id=?, location=?, cover_image=?, status=?, sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id=?"
      ).bind(
        title, slugify(body.slug ?? existing.slug), String(body.description ?? existing.description ?? ""),
        body.category_id === "" || body.category_id === null ? null : Number(body.category_id ?? existing.category_id) || null,
        String(body.location ?? existing.location ?? ""), String(body.cover_image ?? existing.cover_image ?? ""),
        body.status === "published" ? "published" : (body.status === "draft" ? "draft" : existing.status),
        Number(body.sort_order ?? existing.sort_order) || 0, id
      ).run();
      return json({ ok: true });
    } catch (error) {
      return json({ error: "تعذر حفظ التعديلات. تحقق من الرابط المختصر والتصنيف." }, 409);
    }
  }

  if (projectMatch && method === "DELETE") {
    const id = Number(projectMatch[1]);
    await ensureToursTable(env.DB);
    await env.DB.prepare("UPDATE studio_tours SET project_id = NULL WHERE project_id = ?").bind(id).run();
    await env.DB.prepare("DELETE FROM project_images WHERE project_id = ?").bind(id).run();
    await env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(id).run();
    return json({ ok: true });
  }

  if (path === "/api/upload" && method === "POST") {
    const form = await request.formData();
    const file = form.get("file");
    if (!file || typeof file.arrayBuffer !== "function") return json({ error: "اختر ملفاً أولاً." }, 400);
    const isProjectAudio=String(form.get("image_type")||"")==="projectAudio";
    const isHeroVideo=String(form.get("image_type")||"")==="heroVideo";
    const isLogo=String(form.get("image_type")||"")==="logo";
    if(isHeroVideo?!["video/mp4","video/webm"].includes(file.type):isProjectAudio?(file.type!=="audio/mpeg"&&!/\.mp3$/i.test(file.name||"")):!["image/jpeg","image/png","image/webp"].includes(file.type)){
      return json({error:isHeroVideo?"يرجى رفع فيديو MP4 أو WEBM فقط.":isProjectAudio?"يرجى رفع ملف MP3 فقط.":"الصيغ المدعومة هي JPG وPNG وWEBP فقط."},415);
    }
    if (file.size > MAX_UPLOAD_BYTES) return json({ error: "حجم الملف يتجاوز 20 ميجابايت. قلّل حجمه ثم أعد المحاولة." }, 413);
    const projectId = String(form.get("project_id") || "general").replace(/[^0-9]/g, "") || "general";
    const requestedType = String(form.get("image_type") || "image");
    const allowedTypes = ["image", "cover", "gallery", "tour360", "projectAudio", "heroVideo", "logo"];
    if (!allowedTypes.includes(requestedType)) return json({ error: "نوع الصورة غير مسموح." }, 400);
    const imageType = requestedType;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hash = Array.from(digest).map(value => value.toString(16).padStart(2, "0")).join("");
    const filename = hash.slice(0, 20) + "-" + safeFilename(file.name);
    const repoPath = "assets/uploads/" + projectId + "/" + filename;
    const githubPath = "/" + repoPath.split("/").map(encodeURIComponent).join("/");
    if (projectId !== "general") {
      const existing = await env.DB.prepare(
        "SELECT id, image_url, github_path, image_type FROM project_images WHERE project_id = ? AND github_path = ? LIMIT 1"
      ).bind(Number(projectId), repoPath).first();
      if (existing) return json({ ok: true, id: existing.id, path: repoPath, url: existing.image_url, duplicate: true });
    }
    let uploaded = null;
    let githubFile = null;
    try {
      githubFile = await githubRequest(env, "/contents" + githubPath + "?ref=" + encodeURIComponent(env.GITHUB_BRANCH));
    } catch (error) {
      if (!/not found|404/i.test(String(error.message || error))) throw error;
    }
    if (!githubFile) {
      uploaded = await githubRequest(env, "/contents" + githubPath, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: "Upload project image: " + filename,
          content: encodeBase64(bytes),
          branch: env.GITHUB_BRANCH
        })
      });
    }
    const rawUrl = githubFile && githubFile.download_url
      ? githubFile.download_url
      : "https://raw.githubusercontent.com/" + env.GITHUB_REPO + "/" + env.GITHUB_BRANCH + "/" + repoPath;
    if (projectId !== "general") {
      if(imageType==="projectAudio")await env.DB.prepare("DELETE FROM project_images WHERE project_id = ? AND image_type = 'projectAudio'").bind(Number(projectId)).run();
      const inserted = await env.DB.prepare(
        "INSERT INTO project_images (project_id, github_path, image_url, image_type, sort_order) VALUES (?, ?, ?, ?, ?)"
      ).bind(Number(projectId), repoPath, rawUrl, imageType, 0).run();
      var imageId = inserted.meta.last_row_id;
      if (String(form.get("is_cover") || "") === "true") {
        await env.DB.prepare("UPDATE projects SET cover_image=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
          .bind(rawUrl, Number(projectId)).run();
      }
    }
    return json({ ok: true, id: typeof imageId === "number" ? imageId : null, path: repoPath, url: rawUrl, commit: uploaded && uploaded.commit && uploaded.commit.sha }, 201);
  }

  return json({ error: "المسار غير موجود." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env);
      } catch (error) {
        return json({ error: error && error.message ? error.message : "حدث خطأ غير متوقع." }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  }
};
