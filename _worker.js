const SUPABASE_URL = "https://axvibvssjizkrfdqlyow.supabase.co";
const SUPABASE_KEY = "sb_publishable_72qMAroeSPFAMXfL2AoVQA_5RnDslsh";
const SITE = "https://cimacima.online";
// INDEX_EPISODES = true  -> صفحات الحلقات index,follow (قابلة للفهرسة).
// SITEMAP_EPISODES = false -> لا نُدرج الحلقات في الـ sitemap الآن (نرسل صفحات الأفلام والمسلسلات فقط حتى تُفهرس).
// الفصل بينهما مقصود: الفهرسة مسموحة، لكن إرسال آلاف روابط الحلقات قبل فهرسة صفحات المسلسلات يستهلك حصة الزحف.
const INDEX_EPISODES = true;
const SITEMAP_EPISODES = false;
const SITEMAP_CHUNK = 10000;   // عدد الروابط في كل ملف sitemap (الحد الأقصى المسموح 50000)
const HOME_LATEST = 48;        // عدد الأعمال المعروضة كروابط في الصفحة الرئيسية للزواحف

// ===== جلب من Supabase بمهلة قصيرة: لا نعلّق الطلب إذا تعطّل الاتصال =====
const SB_TIMEOUT = 2500;
async function sbfetch(input, init) {
  const ctrl = new AbortController();
  const t = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, SB_TIMEOUT);
  try { return await fetch(input, Object.assign({}, init, { signal: ctrl.signal })); }
  finally { clearTimeout(t); }
}
// ===== نسخة احتياطية طويلة الأجل: تُستخدم لو فشل Supabase بدل صفحة 503 =====
function fbKey(request) { const u = new URL(request.url); return new Request(SITE + "/__fb" + u.pathname + u.search); }
async function putFallback(ctx, request, html) {
  try {
    const copy = new Response(html, { status: 200, headers: { "content-type": "text/html; charset=UTF-8", "cache-control": "public, max-age=86400" } });
    if (ctx && ctx.waitUntil) ctx.waitUntil(caches.default.put(fbKey(request), copy)); else await caches.default.put(fbKey(request), copy);
  } catch (e) {}
}
async function getFallback(request) {
  try {
    const hit = await caches.default.match(fbKey(request));
    if (hit) {
      const body = await hit.text();
      return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8", "cache-control": "public, max-age=60", "x-cima-fallback": "1" } });
    }
  } catch (e) {}
  return null;
}
function headers() {
  return { apikey: SUPABASE_KEY, Authorization: "Bearer " + SUPABASE_KEY };
}
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
}
function xmlEsc(v) { return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&apos;"}[c])); }
function slugify(v) {
  return String(v || "").trim().toLowerCase()
    .replace(/[^\u0600-\u06FFa-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "") || "item";
}
function isSeries(cat) {
  // دعم التصنيفات الفرعية مثل التركية والكورية والآسيوية دون اعتبارها أفلامًا.
  const c = String(cat || "").trim().toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/\s+/g, " ");
  return /^(مسلسل|مسلسلات)(?:\s|$)/.test(c) ||
    /^(series|tv series|tv show|web series|television series)$/.test(c);
}
function itemPath(row) {
  const kind = isSeries(row.category) ? "series" : "movie";
  return `/${kind}/${encodeURIComponent(slugify(row.title))}~${encodeURIComponent(String(row.Id ?? row.id))}`;
}
function trimText(s, max) {
  s = String(s || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  let c = s.slice(0, max - 1);
  const i = c.lastIndexOf(" ");
  if (i > max * 0.6) c = c.slice(0, i);
  return c.replace(/[\s\u060C,.;:\u061F!\-]+$/, "") + "\u2026";
}
// ===== أوصاف محرَّرة لكل عمل: تُقرأ من /seo-data.json في جذر الموقع (لا تعتمد على قاعدة البيانات) =====
let SEO_DATA = null;
async function loadSeoData(env, url, request) {
  if (SEO_DATA) return SEO_DATA;
  SEO_DATA = {};
  try {
    const r = await env.ASSETS.fetch(new Request(new URL("/seo-data.json", url), request));
    if (r && r.status === 200) {
      const data = await r.json();
      if (data && typeof data === "object") SEO_DATA = data;
    }
  } catch (e) { SEO_DATA = {}; }
  return SEO_DATA;
}
function seoEntry(row) {
  if (!SEO_DATA) return null;
  const id = String((row && (row.Id ?? row.id)) ?? "");
  return (id && SEO_DATA[id]) || null;
}
function description(row) {
  const type = isSeries(row.category) ? "مسلسل" : "فيلم";
  const year = row.year ? ` ${row.year}` : "";
  const lead = `مشاهدة وتحميل ${type} ${row.title || ""}${year} كامل اون لاين.`.replace(/\s+/g, " ");
  const own = seoEntry(row);
  const d = String((own && own.meta) || row.description || "").trim().replace(/\s+/g, " ");
  return trimText(d ? `${lead} ${d}` : `${lead} معلومات العمل وقصته وروابط المشاهدة عبر سيما سيما.`, 160);
}
// قسم تحريري مرئي للزائر والزاحف: يظهر فقط للأعمال التي لها وصف محرَّر في seo-data.json
function editorialHtml(row) {
  const e = seoEntry(row);
  if (!e || !String(e.text || "").trim()) return "";
  const kind = isSeries(row.category) ? "مسلسل" : "فيلم";
  const facts = [];
  if (row.year) facts.push(`سنة الإنتاج: ${row.year}`);
  if (e.director) facts.push(`الإخراج: ${e.director}`);
  if (e.cast) facts.push(`البطولة: ${Array.isArray(e.cast) ? e.cast.join("، ") : e.cast}`);
  if (row.category) facts.push(`التصنيف: ${row.category}`);
  const src = e.source && e.source.url ? `<p style="margin:10px 0 0;font-size:13px;color:#8b93a1">المصدر: <a href="${esc(e.source.url)}" rel="nofollow noopener" target="_blank" style="color:#8b93a1">${esc(e.source.name || e.source.url)}</a></p>` : "";
  return `<section id="about-work" class="wrap" style="margin:28px auto 0"><div style="padding:18px;background:#0f1622;border:1px solid #202c3e;border-radius:16px"><h2 style="margin:0 0 10px;font-size:20px">عن ${esc(kind)} ${esc(row.title || "")}</h2><p style="margin:0;line-height:1.95">${esc(String(e.text).trim())}</p>${facts.length ? `<p style="margin:12px 0 0;line-height:1.9;color:#a3a8b3">${facts.map(f => esc(f)).join(" • ")}</p>` : ""}${src}</div></section>\n`;
}
async function getMovie(id) {
  let sawOk = false;
  for (const key of ["Id", "id"]) {
    const url = `${SUPABASE_URL}/rest/v1/movies?select=*&${key}=eq.${encodeURIComponent(id)}&limit=1`;
    const r = await sbfetch(url, { headers: headers() });
    if (!r.ok) continue;
    sawOk = true;
    const data = await r.json();
    if (Array.isArray(data) && data[0]) return data[0];
  }
  return sawOk ? null : undefined;
}
async function getAllRows() {
  const ep = SITEMAP_EPISODES ? ",episodes" : "";
  const attempts = [
    { sel: "Id,title,category,created_at,updated_at" + ep, order: "Id.desc" },
    { sel: "Id,title,category,created_at" + ep, order: "Id.desc" },
    { sel: "Id,title,category" + ep, order: "Id.desc" },
    { sel: "id,title,category" + ep, order: "id.desc" },
    { sel: "*", order: "Id.desc" },
    { sel: "*", order: "id.desc" },
    { sel: "*", order: "" }
  ];
  const page = 1000;
  for (const at of attempts) {
    const rows = [];
    let start = 0;
    let ok = true;
    for (;;) {
      const url = `${SUPABASE_URL}/rest/v1/movies?select=${at.sel}${at.order ? "&order=" + at.order : ""}&limit=${page}&offset=${start}`;
      const r = await sbfetch(url, { headers: headers() });
      if (!r.ok) { ok = false; break; }
      const data = await r.json();
      if (!Array.isArray(data) || !data.length) break;
      rows.push(...data);
      if (data.length < page) break;
      start += page;
      if (start > 100000) break;
    }
    if (ok) return rows;
  }
  throw new Error("Supabase sitemap request failed");
}
function episodeUrlList(row) {
  const data = parseEpisodesForWorker(row.episodes);
  const out = [];
  const sd = data.find(x => x && x.__cimaSeasons === true && x.enabled !== false);
  if (sd && Array.isArray(sd.seasons) && sd.seasons.length) {
    sd.seasons.forEach((s, si) => (Array.isArray(s.episodes) ? s.episodes : []).forEach((ep, ei) => out.push({ p: itemPath(row) + `/season/${si + 1}/episode/${ei + 1}`, label: `${s.name || ("الموسم " + (si + 1))} - ${(ep && ep.title) || ("الحلقة " + (ei + 1))}` })));
  } else {
    data.filter(x => x && !x.__cimaOverlay && !x.__cimaSeasons && !x.__cimaMeta).forEach((ep, ei) => out.push({ p: itemPath(row) + `/episode/${ei + 1}`, label: String(ep.title || ("الحلقة " + (ei + 1))) }));
  }
  return out;
}
function episodeNavHtml(row, currentPath) {
  const list = episodeUrlList(row).slice(0, 60);
  if (!list.length) return "";
  return `<nav aria-label="الحلقات" style="margin-top:14px;display:flex;flex-wrap:wrap;gap:8px">` + list.map(e => `<a href="${esc(e.p)}" style="color:#ffb000;text-decoration:none;border:1px solid #202c3e;border-radius:10px;padding:6px 12px;font-size:14px"${e.p === currentPath ? ' aria-current="page"' : ""}>${esc(e.label)}</a>`).join("") + `</nav>`;
}
async function getRelated(row) {
  try {
    const cat = String(row.category || "").trim();
    const id = row.Id ?? row.id;
    if (!cat) return [];
    for (const key of ["Id", "id"]) {
      const url = `${SUPABASE_URL}/rest/v1/movies?select=${key},title,category&category=eq.${encodeURIComponent(cat)}&${key}=neq.${encodeURIComponent(id)}&order=${key}.desc&limit=12`;
      const r = await sbfetch(url, { headers: headers() });
      if (!r.ok) continue;
      const data = await r.json();
      if (Array.isArray(data)) return data.filter(x => x && x.title);
    }
  } catch (e) {}
  return [];
}
function relatedHtml(items, label) {
  if (!items || !items.length) return "";
  label = label || "أعمال مشابهة";
  return `<nav aria-label="${esc(label)}" style="margin-top:14px"><div style="font-weight:700;margin-bottom:6px">${esc(label)}</div><div style="display:flex;flex-wrap:wrap;gap:8px">` + items.map(r => `<a href="${esc(itemPath(r))}" style="color:#ffb000;text-decoration:none;border:1px solid #202c3e;border-radius:10px;padding:6px 12px;font-size:14px">${esc(r.title)}</a>`).join("") + `</div></nav>`;
}
function breadcrumbHtml(crumbs) {
  return `<nav aria-label="مسار التنقل" style="display:block;max-width:none;margin:0 0 10px;padding:0;position:static;font-size:13px;color:#a3a8b3">` + crumbs.map((c, i) => i < crumbs.length - 1 ? `<a href="${esc(c.url.replace(SITE, "") || "/")}" style="color:#a3a8b3;text-decoration:none">${esc(c.name)}</a>` : `<span>${esc(c.name)}</span>`).join(" › ") + `</nav>`;
}
function breadcrumbJson(crumbs) {
  return JSON.stringify({ "@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": crumbs.map((c, i) => ({ "@type": "ListItem", "position": i + 1, "name": c.name, "item": c.url })) }).replace(/</g, "\\u003c");
}
function hashId(v) { let h = 0; const t = String(v ?? ""); for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0; return h; }
// قسم نصي مرئي للزائر والزاحف معًا: فقرة تعريفية مبنية من بيانات العمل + أسئلة شائعة + روابط أعمال أخرى
function aboutHtml(row, related) {
  return ""; // أُزيل قسم "عن الفيلم" والأسئلة الشائعة (وبياناتها المنظمة FAQPage) بطلب صاحب الموقع
  const title = String(row.title || "").trim();
  if (!title) return "";
  const series = isSeries(row.category);
  const kind = series ? "مسلسل" : "فيلم";
  const cat = String(row.category || "").trim();
  const year = String(row.year || "").trim();
  const dur = String(row.duration || "").trim();
  const rating = String(row.rating || "").trim();
  const cast = castNames(row, 6);
  let eps = 0;
  try { eps = series ? episodeUrlList(row).length : 0; } catch (e) {}
  const h = hashId(row.Id ?? row.id);

  const bits = [];
  if (cat) bits.push(`ضمن تصنيف ${cat}`);
  if (year) bits.push(`صدر عام ${year}`);
  if (dur && !series) bits.push(`مدته ${dur}`);
  if (series && eps) bits.push(`يتوفر منه ${eps} حلقة على الموقع`);
  if (rating) bits.push(`بتقييم ${rating}`);
  const facts = bits.join("، ");
  const top = cast.slice(0, 4).join("، ");

  const openers = [
    `يقدّم لك سيما سيما ${kind} «${title}»${facts ? "، وهو عمل " + facts : ""}.`,
    `${kind} «${title}»${facts ? " " + facts : " متاح الآن على سيما سيما"}، ويمكنك متابعته من صفحة العمل مباشرة.`,
    `هل تبحث عن ${kind} «${title}»؟ ${facts ? "هذا العمل " + facts + "، " : ""}وهو متاح للمشاهدة على سيما سيما.`,
    `تعرّف على ${kind} «${title}»${facts ? ": " + facts : ""}، واختر السيرفر المناسب لك من الصفحة أعلاه.`
  ];
  const castLines = [
    `يشارك في العمل ${top}.`,
    `من أبرز نجوم العمل: ${top}.`,
    `يضم طاقم العمل ${top}.`,
    `بطولة ${top}.`
  ];
  let text = openers[h % openers.length];
  if (cast.length) text += " " + castLines[(h >> 3) % castLines.length];

  const faq = [];
  if (cat) faq.push([`ما تصنيف ${kind} ${title}؟`, `${kind} ${title} ضمن تصنيف ${cat}.`]);
  if (year) faq.push([`متى صدر ${kind} ${title}؟`, `صدر ${kind} ${title} عام ${year}.`]);
  if (dur && !series) faq.push([`كم مدة فيلم ${title}؟`, `مدة فيلم ${title} ${dur}.`]);
  if (series && eps) faq.push([`كم عدد حلقات ${title}؟`, `يتوفر حاليًا على الموقع ${eps} حلقة من ${title}.`]);
  if (cast.length) faq.push([`من هم أبطال ${kind} ${title}؟`, `من أبرز المشاركين في ${kind} ${title}: ${cast.join("، ")}.`]);
  faq.push([`كيف أشاهد ${kind} ${title} على سيما سيما؟`, `افتح صفحة ${kind} ${title} واختر أحد السيرفرات المتاحة في الأعلى، وإذا لم يعمل سيرفر جرّب سيرفرًا آخر.`]);

  const jsonld = faq.length >= 2 ? `<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org", "@type": "FAQPage",
    "mainEntity": faq.map(q => ({ "@type": "Question", "name": q[0], "acceptedAnswer": { "@type": "Answer", "text": q[1] } }))
  }).replace(/</g, "\\u003c")}</script>` : "";

  const faqHtml = faq.length >= 2 ? `<h3 style="margin:18px 0 8px;font-size:17px">أسئلة شائعة</h3>` + faq.map(q => `<div style="margin-bottom:10px"><div style="font-weight:700">${esc(q[0])}</div><p style="margin:4px 0 0;color:#a3a8b3;line-height:1.8">${esc(q[1])}</p></div>`).join("") : "";

  return `<section id="seo-extra" class="wrap" style="margin-top:28px"><div style="padding:16px;background:#0f1622;border:1px solid #202c3e;border-radius:16px"><h2 style="margin:0 0 8px;font-size:20px">عن ${esc(kind)} ${esc(title)}</h2><p style="margin:0;line-height:1.9">${esc(text)}</p>${faqHtml}</div>${jsonld}</section>\n`;
}
function ssrBlock(row, extra) {
  extra = extra || {};
  const title = esc(row.title || "");
  const desc = esc(String(row.description || "").trim() || description(row));
  const img = String(row.poster_url || "").trim();
  const series = isSeries(row.category);
  const meta = [row.category, row.year, row.duration, row.rating ? "تقييم " + row.rating : ""].filter(Boolean).map(esc).join(" • ");
  // معلومات سريعة من نفس صف قاعدة البيانات (بدون أي استعلام إضافي)
  const m = metaOf(row);
  const facts = [];
  if (row.year) facts.push(["سنة الإنتاج", String(row.year)]);
  if (row.duration) facts.push([series ? "مدة الحلقة" : "مدة العرض", String(row.duration)]);
  if (row.rating && String(row.rating) !== "—") facts.push(["التقييم", String(row.rating)]);
  if (m.country) facts.push(["بلد الإنتاج", String(m.country)]);
  if (m.genres) facts.push(["التصنيفات", String(m.genres)]);
  if (m.quality) facts.push(["الجودة المتاحة", String(m.quality)]);
  if (series) { let n = 0; try { n = episodeUrlList(row).length; } catch (e) {} if (n) facts.push(["عدد الحلقات", n + " حلقة"]); }
  const cast = castNames(row, 10);
  const factsHtml = facts.length ? `<ul style="list-style:none;display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 0;padding:0">` + facts.map(f => `<li style="border:1px solid #202c3e;border-radius:10px;padding:6px 12px;font-size:14px;color:#c8ccd6"><span style="color:#8b93a1">${esc(f[0])}:</span> ${esc(f[1])}</li>`).join("") + `</ul>` : "";
  const castHtml = cast.length ? `<h2 style="margin:16px 0 8px;font-size:18px">أبطال ${series ? "المسلسل" : "الفيلم"}</h2><div style="display:flex;flex-wrap:wrap;gap:8px">` + cast.map(n => `<span style="border:1px solid #202c3e;border-radius:10px;padding:6px 12px;font-size:14px;color:#a3a8b3">${esc(n)}</span>`).join("") + `</div>` : "";
  return `<section id="ssr-seo" style="max-width:1100px;margin:16px auto;padding:16px;background:#0f1622;border:1px solid #202c3e;border-radius:16px;display:flex;gap:16px;align-items:flex-start"><div style="flex:1;min-width:0">${extra.crumbs ? breadcrumbHtml(extra.crumbs) : ""}<h1 style="margin:0 0 8px;font-size:24px">${title}</h1><p style="margin:0 0 8px;color:#a3a8b3">${meta}</p><p style="margin:0;line-height:1.9">${desc}</p>${factsHtml}${castHtml}${series ? episodeNavHtml(row, "") : ""}${relatedHtml(extra.related)}</div>${img ? `<img src="${esc(img)}" alt="${title}" width="120" height="180" style="border-radius:12px;object-fit:cover;flex:0 0 auto">` : ""}</section>`;
}
function injectSeo(html, row, url, extra) {
  extra = extra || {};
  const crumbs = extra.crumbs || (row.category
    ? [{ name: "الرئيسية", url: SITE + "/" }, { name: String(row.category).trim(), url: SITE + categoryPath(String(row.category).trim()) }, { name: row.title || "", url: SITE + itemPath(row) }]
    : [{ name: "الرئيسية", url: SITE + "/" }, { name: row.title || "", url: SITE + itemPath(row) }]);
  const title = `${row.title || "عمل"} - مشاهدة وتحميل | سيما سيما`;
  const desc = description(row);
  const image = String(row.poster_url || "").trim();
  const type = isSeries(row.category) ? "TVSeries" : "Movie";
  const data = {
    "@context": "https://schema.org",
    "@type": type,
    "name": row.title || "",
    "description": desc,
    "url": url
  };
  if (image) data.image = image;
  if (row.year) data.dateCreated = `${row.year}-01-01`;
  if (row.category) data.genre = row.category;
  const actors = castNames(row, 10);
  if (actors.length) data.actor = actors.map(n => ({ "@type": "Person", "name": n }));
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const meta = `\n<title>${esc(title)}</title>\n<meta name="description" content="${esc(desc)}">\n<link rel="canonical" href="${esc(url)}">\n<meta property="og:type" content="website">\n<meta property="og:site_name" content="سيما سيما">\n<meta property="og:title" content="${esc(title)}">\n<meta property="og:description" content="${esc(desc)}">\n<meta property="og:url" content="${esc(url)}">${image ? `\n<meta property="og:image" content="${esc(image)}">` : ""}\n<script type="application/ld+json">${json}</script>\n<script type="application/ld+json">${breadcrumbJson(crumbs)}</script>`;
  html = html.replace(/<h1>الأفلام والمسلسلات في مكان واحد<\/h1>/, '<h2 class="hero-title">الأفلام والمسلسلات في مكان واحد</h2>');
  return html.replace(/<title>[\s\S]*?<\/title>/i, "").replace(/<meta name="description"[^>]*>/i, "").replace(/<link rel="canonical"[^>]*>/i, "").replace(/<meta property="og:(type|site_name|title|description|url|image)"[^>]*>/gi, "").replace("</head>", meta + "\n<style>body:has(#ssr-seo) #details:not([style*=\"display: block\"]){display:none!important}body:has(#details[style*=\"display: block\"]) #dtitle{display:none!important}body:has(#ssr-seo) footer{visibility:hidden}body:has(#details[style*=\"display: block\"]) footer{visibility:visible}.hero .hero-title{font-size:36px;margin:0 0 12px;font-weight:700;line-height:1.25}@media(max-width:600px){.hero .hero-title{font-size:26px}}</style><noscript><style>footer{visibility:visible!important}</style></noscript>\n</head>").replace('<div id="details"', () => ssrBlock(row, { related: extra.related, crumbs }) + '<div id="details"').replace('<footer', () => aboutHtml(row, extra.related) + editorialHtml(row) + '<footer');
}
async function loadHtml(env, url, request, paths) {
  for (const p of paths) {
    try {
      const r = await env.ASSETS.fetch(new Request(new URL(p, url), request));
      if (r && r.status === 200) return r;
    } catch (e) {}
  }
  return null;
}
function lastmod(row) {
  const v = row.updated_at || row.created_at;
  if (!v) return "";
  const d = new Date(v);
  return isNaN(d) ? "" : `<lastmod>${d.toISOString().slice(0, 10)}</lastmod>`;
}
function buildEntries(rows) {
  const entries = ["/", "/privacy", "/terms", "/contact", "/dmca"].map(p => ({ p, lm: "" }));
  for (const row of rows) {
    if (row && (row.Id ?? row.id) != null && row.title) {
      entries.push({ p: itemPath(row), lm: lastmod(row) });
      if (SITEMAP_EPISODES && isSeries(row.category)) {
        for (const e of episodeUrlList(row)) entries.push({ p: e.p, lm: lastmod(row) });
      }
    }
  }
  const seen = new Set();
  return entries.filter(e => !seen.has(e.p) && seen.add(e.p));
}
function sitemapUrlset(list) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` + list.map(e => `  <url><loc>${xmlEsc(SITE + e.p)}</loc>${e.lm || ""}</url>`).join("\n") + "\n</urlset>";
}
function sitemapIndex(n) {
  const now = new Date().toISOString().slice(0, 10);
  let out = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
  for (let k = 1; k <= n; k++) out += `  <sitemap><loc>${SITE}/sitemap-${k}.xml</loc><lastmod>${now}</lastmod></sitemap>\n`;
  return out + "</sitemapindex>";
}
// نخزّن قائمة الروابط في Cache API 10 دقائق حتى لا نسحب الجدول كله من Supabase مع كل طلب
async function getEntriesCached(ctx) {
  const cache = caches.default;
  const key = new Request(SITE + "/__cache/sitemap-entries-v4");
  const hit = await cache.match(key);
  if (hit) { try { return await hit.json(); } catch (e) {} }
  const allRows = await getAllRows();
  const list = buildEntries(allRows);
  try { const cnt = {}; for (const r of allRows) { const n = String(r && r.category || "").trim(); if (n && r.title) (cnt[n] = cnt[n] || 0, cnt[n]++); } for (const n in cnt) if (cnt[n] >= MIN_CATEGORY_ITEMS) list.push({ p: categoryPath(n), lm: "" }); } catch (e) {}
  const res = new Response(JSON.stringify(list), { headers: { "content-type": "application/json", "cache-control": "public, max-age=600" } });
  if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(key, res)); else await cache.put(key, res);
  return list;
}
const XML_HEADERS = { "content-type": "application/xml; charset=UTF-8", "cache-control": "public, max-age=600" };
async function handleSitemap(url, ctx) {
  let list;
  try { list = await getEntriesCached(ctx); }
  catch (e) { return new Response("Sitemap temporarily unavailable", { status: 503, headers: { "content-type": "text/plain; charset=UTF-8", "retry-after": "300" } }); }
  const total = Math.max(1, Math.ceil(list.length / SITEMAP_CHUNK));
  if (url.pathname === "/sitemap.xml") return new Response(sitemapIndex(total), { headers: XML_HEADERS });
  const m = url.pathname.match(/^\/sitemap-(\d+)\.xml$/);
  const n = m ? Number(m[1]) : 0;
  if (!n || n > total) return new Response("Not found", { status: 404, headers: { "x-robots-tag": "noindex" } });
  return new Response(sitemapUrlset(list.slice((n - 1) * SITEMAP_CHUNK, n * SITEMAP_CHUNK)), { headers: XML_HEADERS });
}

// ===== الصفحة الرئيسية: روابط حقيقية لأحدث الأعمال داخل الـ HTML (يستفيد منها الزاحف قبل تشغيل JS) =====
async function getLatest(limit) {
  const attempts = [
    { sel: "Id,title,category,year", order: "Id.desc" },
    { sel: "id,title,category,year", order: "id.desc" },
    { sel: "Id,title,category", order: "Id.desc" },
    { sel: "id,title,category", order: "id.desc" },
    { sel: "*", order: "" }
  ];
  for (const at of attempts) {
    const r = await sbfetch(`${SUPABASE_URL}/rest/v1/movies?select=${at.sel}${at.order ? "&order=" + at.order : ""}&limit=${limit}`, { headers: headers() });
    if (!r.ok) continue;
    const data = await r.json();
    if (Array.isArray(data)) return data.filter(x => x && x.title && (x.Id ?? x.id) != null);
  }
  throw new Error("latest failed");
}
function homeListHtml(rows) {
  if (!rows.length) return "";
  const links = rows.map(r => `<a href="${esc(itemPath(r))}" style="color:#ffb000;text-decoration:none;border:1px solid #202c3e;border-radius:10px;padding:6px 12px;font-size:14px">${esc(r.title)}${r.year ? " (" + esc(r.year) + ")" : ""}</a>`).join("");
  return `<section id="ssr-home" style="margin:28px 0"><h2 style="font-size:20px;margin:0 0 12px">أحدث الأفلام والمسلسلات المضافة</h2><nav aria-label="أحدث الأعمال" style="display:flex;flex-wrap:wrap;gap:8px">${links}</nav></section>`;
}

// ===== حالة عدم توفر قاعدة البيانات: 503 مؤقتة بدل صفحة 200 بلا SEO، فلا تُفهرس نسخة عامة بالغلط =====
async function unavailable(env, url, request, paths) {
  const page = await loadHtml(env, url, request, paths);
  const h = { "content-type": "text/html; charset=UTF-8", "retry-after": "300", "cache-control": "no-store" };
  if (!page) return new Response("Service temporarily unavailable", { status: 503, headers: { "content-type": "text/plain; charset=UTF-8", "retry-after": "300", "cache-control": "no-store" } });
  return new Response(page.body, { status: 503, headers: h });
}
function parseEpisodesForWorker(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") { try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch (e) {} }
  return [];
}
function workerHasSeasons(row) {
  const sd = parseEpisodesForWorker(row.episodes).find(x => x && x.__cimaSeasons === true && x.enabled !== false);
  return !!(sd && Array.isArray(sd.seasons) && sd.seasons.length);
}
function workerEpisode(row, seasonNumber, episodeNumber) {
  const data = parseEpisodesForWorker(row.episodes);
  const seasonData = data.find(x => x && x.__cimaSeasons === true && x.enabled !== false);
  let list = data.filter(x => x && !x.__cimaSeasons && !x.__cimaOverlay && !x.__cimaMeta);
  let seasonName = "";
  if (seasonData && Array.isArray(seasonData.seasons) && seasonNumber > 0) {
    const season = seasonData.seasons[seasonNumber - 1];
    if (!season || !Array.isArray(season.episodes)) return null;
    list = season.episodes;
    seasonName = season.name || ("الموسم " + seasonNumber);
  }
  const ep = list[episodeNumber - 1];
  if (!ep) return null;
  const nameAt = n => { const e = list[n - 1]; return e ? String(e.title || ("الحلقة " + n)) : ""; };
  return { ep, seasonName, title: String(ep.title || ("الحلقة " + episodeNumber)), seasonNumber, episodeNumber, total: list.length, prevTitle: nameAt(episodeNumber - 1), nextTitle: nameAt(episodeNumber + 1) };
}
function episodeDescription(row, info) {
  const ep = info && info.ep ? info.ep : {};
  const specific = [ep.description, ep.summary, ep.overview, ep.synopsis, ep.plot]
    .find(v => typeof v === "string" && v.trim().length > 30);
  if (specific) return String(specific).replace(/\s+/g, " ").trim();
  // لا ننسب أحداثًا غير موجودة للحلقة؛ نستخدم بياناتها المؤكدة فقط.
  const season = info.seasonName ? ` ضمن ${info.seasonName}` : "";
  return `هذه صفحة ${info.title} من مسلسل ${row.title || ""}${season}. رقم الحلقة ${info.episodeNumber} من إجمالي ${info.total} حلقة. يمكنك الانتقال إلى الحلقة السابقة أو التالية والعودة إلى صفحة المسلسل للاطلاع على القصة والتفاصيل الكاملة.`.replace(/\s+/g, " ").trim();
}
function smallPoster(url) {
  const u = String(url || "").trim();
  if (!u || /via\.placeholder\.com/.test(u)) return "";
  return u.replace(/(image\.tmdb\.org\/t\/p\/)(?:w\d+|original)(\/)/, "$1w185$2");
}
function metaOf(row) {
  const item = parseEpisodesForWorker(row.episodes).find(x => x && x.__cimaMeta);
  return (item && item.__cimaMeta) || {};
}
function castNames(row, limit) {
  const item = parseEpisodesForWorker(row.episodes).find(x => x && x.__cimaMeta);
  const meta = item && item.__cimaMeta ? item.__cimaMeta : {};
  let cast = Array.isArray(meta.cast) ? meta.cast : [];
  if (typeof meta.cast === "string") cast = meta.cast.split("،").map(n => ({ name: n.trim() }));
  return cast.map(c => String((c && c.name) || "").trim()).filter(Boolean).slice(0, limit || 10);
}
function episodeHasDownloads(info) {
  let d = info && info.ep ? info.ep.downloads : null;
  if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { d = null; } }
  return Array.isArray(d) && d.some(x => x && x.url);
}
function episodeFaqHtml(nameWithKind, info, sName, label) {
  const items = [[`كم عدد حلقات ${nameWithKind}؟`, `يتوفر حاليًا على الموقع ${info.total} حلقة${sName ? " في " + sName : ""}.`]];
  if (episodeHasDownloads(info)) items.push([`كيف أحمّل ${label(info.title)}؟`, "اضغط على أحد روابط التحميل الظاهرة في هذه الصفحة، ثم اختر الجودة المناسبة من صفحة التحميل."]);
  return `<h2 class="ei-h">أسئلة شائعة</h2><div class="ei-faq">${items.map(q => `<div><h3>${esc(q[0])}</h3><p>${esc(q[1])}</p></div>`).join("")}</div>`;
}
function episodeInfoHtml(row, info, seasonsCount) {
  const multi = seasonsCount > 1;
  const sName = multi ? (info.seasonName || "") : "";
  const label = t => ((sName ? sName + " " : "") + t).trim();
  const title = String(row.title || "");
  const nameWithKind = title.indexOf("مسلسل ") === 0 ? title : "مسلسل " + title;
  const cat = String(row.category || "");
  const castAll = castNames(row, 10);
  const castTop = castAll.slice(0, 3).join("، ");
  const lead = `شاهد ${nameWithKind} — ${label(info.title)} اون لاين على سيما سيما.${cat ? " التصنيف: " + cat + "." : ""}${castTop ? " بطولة: " + castTop + "." : ""} القصة الكاملة وباقي الحلقات في صفحة المسلسل.`;
  const castHtml = castAll.length ? `<h2 class="ei-h">أبطال المسلسل</h2><div class="ei-chips">${castAll.map(n => `<span>${esc(n)}</span>`).join("")}</div>` : "";
  const chips = [];
  if (row.year) chips.push(String(row.year));
  if (row.rating && String(row.rating) !== "—") chips.push("⭐ " + row.rating);
  if (cat) chips.push(cat);
  if (row.duration) chips.push(String(row.duration));
  if (sName) chips.push(sName);
  chips.push(`الحلقة ${info.episodeNumber} من ${info.total}`);
  const base = itemPath(row) + (info.seasonNumber > 0 ? `/season/${info.seasonNumber}` : "");
  const links = [];
  if (info.episodeNumber > 1 && info.prevTitle) links.push(`<a href="${esc(base + "/episode/" + (info.episodeNumber - 1))}" onclick="return epClick(event, ${info.episodeNumber - 2})">الحلقة السابقة: ${esc(label(info.prevTitle))}</a>`);
  if (info.episodeNumber < info.total && info.nextTitle) links.push(`<a href="${esc(base + "/episode/" + (info.episodeNumber + 1))}" onclick="return epClick(event, ${info.episodeNumber})">الحلقة التالية: ${esc(label(info.nextTitle))}</a>`);
  const d = episodeDescription(row, info);
  const short = d.length > 300 ? d.slice(0, 300).replace(/\s+\S*$/, "") + "…" : d;
  const poster = smallPoster(row.poster_url);
  const posterTag = poster ? `<img class="ei-poster" src="${esc(poster)}" width="84" height="126" alt="${esc("بوستر " + nameWithKind)}" loading="lazy" decoding="async">` : "";
  const topInner = `<p class="ei-lead">${esc(lead)}</p>` +
    `<div class="ei-chips">${chips.map(c => `<span>${esc(c)}</span>`).join("")}</div>` +
    (links.length ? `<div class="ei-links">${links.join("")}</div>` : "");
  const topHtml = posterTag ? `<div class="ei-top">${posterTag}<div class="ei-topt">${topInner}</div></div>` : topInner;
  return `<section id="epInfo" class="ep-info">` + topHtml +
    (short ? `<h2 class="ei-h">نبذة سريعة</h2><p class="ei-desc">${esc(short)}</p>` : "") +
    castHtml +
    episodeFaqHtml(nameWithKind, info, sName, label) +
    `<a class="ei-more" href="${esc(itemPath(row))}">← اقرأ القصة والتفاصيل كاملة</a></section>`;
}
function injectEpisodeSeo(html, row, url, info, extra) {
  extra = extra || {};
  const epName = info.title;
  const seasonsCount = (() => { const sd = parseEpisodesForWorker(row.episodes).find(x => x && x.__cimaSeasons === true && x.enabled !== false); return sd && Array.isArray(sd.seasons) ? sd.seasons.length : 0; })();
  const heading = `${/^مسلسل\s/.test(String(row.title || "")) ? "مشاهدة وتحميل" : "مشاهدة وتحميل مسلسل"} ${row.title || ""}${seasonsCount > 1 && info.seasonName ? " " + info.seasonName : ""} ${epName}`.replace(/\s+/g, " ").trim();
  const title = `${heading} | سيما سيما`;
  const desc = trimText(`${heading}. ` + episodeDescription(row, info), 160);
  const crumbs = [{ name: "الرئيسية", url: SITE + "/" }, { name: row.title || "", url: SITE + itemPath(row) }, { name: (seasonsCount > 1 && info.seasonName ? info.seasonName + " " : "") + epName, url }];
  let out = injectSeo(html, row, url, { related: extra.related, crumbs });
  // watch.html الأصلية noindex. لصفحات الحلقات الصحيحة نحدد الفهرسة حسب INDEX_EPISODES.
  out = out.replace(/<meta\s+name=["']robots["'][^>]*>/i, `<meta name="robots" content="${INDEX_EPISODES ? "index,follow" : "noindex,follow"}">`);
  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/i, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<meta property="og:title"[^>]*>/i, `<meta property="og:title" content="${esc(title)}">`)
    .replace(/<meta property="og:description"[^>]*>/i, `<meta property="og:description" content="${esc(desc)}">`);
  out = out.replace(/<section id="ssr-seo"[\s\S]*?<\/section>/i, `<section id="ssr-seo" style="max-width:1100px;margin:16px auto;padding:16px;background:#0f1622;border:1px solid #202c3e;border-radius:16px">${breadcrumbHtml(crumbs)}<h1 style="margin:0 0 8px;font-size:24px">${esc(heading)}</h1><p style="margin:0 0 8px;color:#a3a8b3">${esc(info.seasonName || "حلقة من المسلسل")}</p><p style="margin:0;line-height:1.9">${esc(desc)}</p><p style="margin:8px 0 0"><a href="${esc(itemPath(row))}" style="color:#ffb000;text-decoration:none">${esc(row.title || "المسلسل")} - كل الحلقات</a></p>${episodeNavHtml(row, url.slice(SITE.length))}${relatedHtml(extra.related)}</section>`);
  out = out.replace('<section id="epInfo" class="ep-info"></section>', () => episodeInfoHtml(row, info, seasonsCount));
  const schema = {
    "@context": "https://schema.org", "@type": "TVEpisode",
    "name": heading, "episodeNumber": info.episodeNumber,
    "description": desc, "url": url,
    "partOfSeries": { "@type": "TVSeries", "name": row.title || "", "url": SITE + itemPath(row) }
  };
  const episodeImage = String(info.ep && (info.ep.poster_url || info.ep.image || info.ep.thumbnail) || row.poster_url || "").trim();
  if (episodeImage) schema.image = episodeImage;
  const epActors = castNames(row, 10);
  if (epActors.length) schema.actor = epActors.map(n => ({ "@type": "Person", "name": n }));
  if (info.seasonNumber > 0) schema.partOfSeason = { "@type": "TVSeason", "seasonNumber": info.seasonNumber, "name": info.seasonName };
  out = out.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/i, `<script type="application/ld+json">${JSON.stringify(schema).replace(/</g, "\\u003c")}</script>`);
  return out;
}

function redirect301(path) {
  let loc = SITE + path;
  try { loc = new URL(path, SITE).toString(); } catch (e) {}
  return new Response(null, { status: 301, headers: { location: loc, "cache-control": "public, max-age=3600" } });
}
async function notFound(env, url, request) {
  const r = await env.ASSETS.fetch(new Request(new URL("/__not-found__", url), request));
  const h = new Headers(r.headers);
  h.set("x-robots-tag", "noindex");
  h.set("cache-control", "public, max-age=60");
  return new Response(r.body, { status: 404, headers: h });
}
// نخزّن الصفحات المُولّدة 5 دقائق على حافة كلاودفلير: أسرع للزائر والزاحف ويخفف الضغط على Supabase
function cacheAndReturn(ctx, request, res) {
  if (request.method === "GET" && ctx && ctx.waitUntil) ctx.waitUntil(caches.default.put(request, res.clone()));
  return res;
}

// ===== صفحات التصنيفات: /category/<slug> (روابط حقيقية + عنوان ووصف خاص + ItemList) =====
// ===== نص تعريفي محرَّر لكل قسم (يظهر للزائر والزاحف فوق قائمة الأعمال) =====
const CATEGORY_TEXT = {
  "أفلام-عربي": "قسم الأفلام العربية على سيما سيما يجمع الأفلام المصرية والعربية التي وصلت إلى الموقع، مرتبة من الأحدث إضافة إلى الأقدم، مع صفحة مستقلة لكل فيلم فيها القصة الكاملة وسنة الإنتاج والمدة والتقييم وأسماء فريق العمل وروابط المشاهدة والتحميل. تتنوع الأعمال هنا بين الكوميديا والدراما والأكشن والرومانسية وأفلام الجريمة، من إنتاجات السينما المصرية الحديثة والكلاسيكية وأعمال من دول عربية أخرى. كل صفحة فيلم تعرض تصنيفه وسنته حتى تختار بسرعة ما يناسب مزاجك، وفيها قسم أعمال مشابهة يقترح عليك أفلامًا من نفس التصنيف لو حبيت تكمّل في نفس الخط. ولو مش لاقي عملًا معينًا، استخدم خانة البحث في أعلى الصفحة واكتب اسم الفيلم أو اسم أحد أبطاله. المحتوى يتحدث باستمرار مع إضافة أفلام جديدة، فالقسم ده هو أسرع طريق لمتابعة الجديد في السينما العربية على الموقع.",
  "أفلام-أجنبي": "قسم الأفلام الأجنبية على سيما سيما مخصص للأفلام العالمية المترجمة التي أُضيفت إلى الموقع، ولكل فيلم صفحة مستقلة تحتوي على قصته وتصنيفه وسنة إنتاجه ومدته وتقييمه وأسماء أبطاله، إضافة إلى روابط المشاهدة والتحميل المتاحة. تجد في القسم أفلام الأكشن والخيال العلمي والدراما والجريمة والرعب والأنيميشن، من إنتاجات هوليوود والأفلام الأوروبية والآسيوية، مرتبة من الأحدث إضافة. وتظهر في كل صفحة قائمة أعمال مشابهة من نفس التصنيف تساعدك على اختيار الفيلم التالي، مع مسار تنقل واضح يرجعك إلى القسم أو الصفحة الرئيسية في أي وقت. بنحرص على كتابة قصة كل فيلم بشكل مختصر وواضح يساعدك تقرر إذا كان يناسبك قبل ما تبدأ المشاهدة، وبنحدّث القسم أولًا بأول مع كل فيلم جديد يضاف.",
  "مسلسلات-عربي": "قسم المسلسلات العربية على سيما سيما يجمع المسلسلات المصرية والعربية المتاحة على الموقع، ولكل مسلسل صفحة رئيسية فيها قصته وتصنيفه وسنة إنتاجه وقائمة أبطاله، وقائمة الحلقات مرتّبة بالموسم ورقم الحلقة، وصفحة منفصلة لكل حلقة فيها ملخصها وروابط المشاهدة والتحميل. القسم يغطي الدراما الاجتماعية والتاريخية والكوميدية وأعمال الجريمة والإثارة، من إنتاجات حديثة وأعمال أقدم، وكل الأعمال مرتبة من الأحدث إضافة حتى تلاقي الجديد بسرعة. ولو بتتابع مسلسل بدأ قبل كده، تقدر توصل للحلقة اللي وقفت عندها من صفحة المسلسل مباشرة، وتنتقل للحلقة السابقة أو التالية من داخل صفحة الحلقة نفسها. القسم بيتحدث باستمرار مع إضافة مسلسلات وحلقات جديدة.",
  "مسلسلات-أجنبي": "قسم المسلسلات الأجنبية على سيما سيما مخصص للمسلسلات العالمية المترجمة المتاحة على الموقع، ولكل مسلسل صفحة رئيسية تعرض قصته وتصنيفه وسنة إنتاجه وأبطاله، مع قائمة الحلقات مقسّمة على المواسم، وصفحة لكل حلقة فيها ملخصها وروابط المشاهدة والتحميل. يضم القسم مسلسلات الدراما والجريمة والإثارة والخيال العلمي والكوميديا من إنتاجات أمريكية وبريطانية وأوروبية وآسيوية، مرتبة من الأحدث إضافة إلى الأقدم. وتقدر من صفحة أي مسلسل تتنقل بين المواسم والحلقات بسهولة، وتشوف عدد الحلقات المتاحة حاليًا، وترجع لصفحة المسلسل في أي وقت من رابط واضح في أعلى صفحة الحلقة. القسم بيتحدث مع كل مسلسل أو موسم جديد يضاف إلى الموقع.",
};
const MIN_CATEGORY_ITEMS = 3;   // لا نُنشئ صفحة تصنيف بمحتوى ضعيف (أقل من 3 أعمال)
const CATEGORY_PAGE_LIMIT = 120;
function categoryPath(name) { return "/category/" + encodeURIComponent(slugify(name)); }
async function getCategoriesCached(ctx) {
  const cache = caches.default;
  const key = new Request(SITE + "/__cache/categories-v3");
  const hit = await cache.match(key);
  if (hit) {
    try {
      const list = await hit.json();
      // لا نستخدم مدخلاً مخزّنًا شكله قديم (بلا items) حتى لا تتعطل صفحات التصنيفات
      if (Array.isArray(list) && list.length && list.every(c => c && Array.isArray(c.items))) return list;
    } catch (e) {}
  }
  const rows = await getAllRows();
  const map = {};
  for (const r of rows) {
    if (!r || !r.title || !r.category) continue;
    const name = String(r.category).trim();
    if (!name) continue;
    const c = map[slugify(name)] || (map[slugify(name)] = { name, count: 0, items: [] });
    c.count++;
    if (c.items.length < CATEGORY_PAGE_LIMIT) c.items.push({ Id: r.Id ?? r.id, title: r.title, category: r.category });
  }
  const list = Object.entries(map).filter(([, c]) => c.count >= MIN_CATEGORY_ITEMS).map(([slug, c]) => ({ slug, ...c }));
  const res = new Response(JSON.stringify(list), { headers: { "content-type": "application/json", "cache-control": "max-age=600" } });
  if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(key, res.clone()));
  return list;
}
function categoryNavHtml(cats) {
  if (!cats || !cats.length) return "";
  const links = cats.map(c => `<a href="${esc(categoryPath(c.name))}" style="color:#f5f5f5;text-decoration:none;border:1px solid #202633;background:#141821;border-radius:10px;padding:6px 12px;font-size:14px">${esc(c.name)}</a>`).join("");
  return `<section id="ssr-cats" style="margin:28px 0"><h2 style="font-size:20px;margin:0 0 12px">تصفح حسب التصنيف</h2><nav aria-label="التصنيفات" style="display:flex;flex-wrap:wrap;gap:8px">${links}</nav></section>`;
}
function categoryPageHtml(html, cat, cats) {
  const url = SITE + categoryPath(cat.name);
  const title = `${cat.name} | مشاهدة أحدث ${cat.name} اون لاين - سيما سيما`;
  const desc = trimText(`تصفح قائمة ${cat.name} على سيما سيما: ${cat.count} عمل بالتفاصيل والقصة وروابط المشاهدة، مع تحديث مستمر بالجديد.`, 160);
  const ld = { "@context": "https://schema.org", "@type": "CollectionPage", name: cat.name, url, inLanguage: "ar",
    isPartOf: { "@type": "WebSite", name: "سيما سيما", url: SITE + "/" },
    mainEntity: { "@type": "ItemList", numberOfItems: cat.count, itemListElement: cat.items.slice(0, 50).map((r, i) => ({ "@type": "ListItem", position: i + 1, url: SITE + itemPath(r), name: r.title })) } };
  const bc = { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
    { "@type": "ListItem", position: 1, name: "الرئيسية", item: SITE + "/" },
    { "@type": "ListItem", position: 2, name: cat.name, item: url } ] };
  const links = cat.items.map(r => `<a href="${esc(itemPath(r))}" style="color:#ffb000;text-decoration:none;border:1px solid #202633;border-radius:10px;padding:6px 12px;font-size:14px">${esc(r.title)}</a>`).join("");
  // للزائر: نعرض قائمة القسم بدل واجهة الرئيسية (نفس المحتوى الذي يراه جوجل)
  const viewCss = `<style id="cima-category-view">#homePage>*:not(#ssr-category){display:none!important}#homePage>#ssr-category{display:block!important;margin:24px 0}footer{visibility:visible!important}</style>`;
  const intro = CATEGORY_TEXT[cat.slug] || "";
  const introHtml = intro ? `<p style="margin:0 0 14px;line-height:1.95;color:#c8ccd6">${esc(intro)}</p>` : "";
  const section = `${viewCss}<section id="ssr-category" style="margin:24px 0"><h1 style="font-size:24px;margin:0 0 8px">${esc(cat.name)}</h1><p style="margin:0 0 14px;color:#c8ccd6">${esc(desc)}</p>${introHtml}<nav aria-label="${esc(cat.name)}" style="display:flex;flex-wrap:wrap;gap:8px">${links}</nav></section>` + categoryNavHtml(cats.filter(c => c.slug !== cat.slug));
  let out = html
    .replace(/<h1>الأفلام والمسلسلات في مكان واحد<\/h1>/, '<h2 class="hero-title">الأفلام والمسلسلات في مكان واحد</h2>')
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical"[^>]*>/, () => `<link rel="canonical" href="${esc(url)}">`)
    .replace(/<meta property="og:title"[^>]*>/, () => `<meta property="og:title" content="${esc(title)}">`)
    .replace(/<meta property="og:url"[^>]*>/, () => `<meta property="og:url" content="${esc(url)}">`)
    .replace(/<script type="application\/ld\+json" id="ld-site">[\s\S]*?<\/script>/, () => `<script type="application/ld+json">${JSON.stringify(ld)}</script><script type="application/ld+json">${JSON.stringify(bc)}</script>`);
  return out.replace("</main>", () => section + "</main>");
}

const HTML_OK = { "content-type": "text/html; charset=UTF-8", "cache-control": "public, max-age=300" };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const isGet = request.method === "GET";
    try {
      if (url.pathname === "/sitemap.xml" || /^\/sitemap-\d+\.xml$/.test(url.pathname)) {
        return await handleSitemap(url, ctx);
      }
      const p = url.pathname;

      // ===== توحيد الروابط القديمة على الرابط الأساسي (301) =====
      if (p === "/index.html") return redirect301("/");
      if (p === "/" || p === "/movie" || p === "/movie.html" || p === "/watch" || p === "/watch.html") {
        if (url.searchParams.has("movie")) {
          const legacyId = String(url.searchParams.get("movie") || "").trim();
          // ?movie= الفارغ كان يرجّع 200 بنسخة مكررة من الرئيسية
          if (!legacyId) return redirect301("/");
          // /watch?movie=ID يبقى صفحة المشاهدة الحالية (noindex) كما هو
          if (p !== "/watch" && p !== "/watch.html") {
            const oldRow = await getMovie(legacyId);
            if (oldRow && oldRow.title) return redirect301(itemPath(oldRow));
            if (oldRow === null) return notFound(env, url, request);
            return unavailable(env, url, request, ["/", "/index.html"]);
          }
        } else if (p !== "/") {
          return redirect301("/");
        }
      }

      // الصفحة الرئيسية: نضيف قائمة روابط حقيقية لأحدث الأعمال داخل الـ HTML
      if (isGet && p === "/" && !url.search) {
        const hit = await caches.default.match(request);
        if (hit) return hit;
        const asset = await env.ASSETS.fetch(request);
        if (!asset || asset.status !== 200) return asset;
        try {
          const rows = await getLatest(HOME_LATEST);
          let cats = []; try { cats = await getCategoriesCached(ctx); } catch (e) {}
          const list = homeListHtml(rows) + categoryNavHtml(cats);
          if (!list) return asset;
          const html = (await asset.clone().text()).replace("</main>", () => list + "</main>");
          return cacheAndReturn(ctx, request, new Response(html, { status: 200, headers: HTML_OK }));
        } catch (e) { return asset; }
      }

      // صفحات التصنيفات: /category/<slug> — صفحة تصنيف حقيقية بمحتوى من قاعدة البيانات
      if (isGet && /^\/category\//i.test(p)) {
        try {
          const catMatch = p.match(/^\/category\/([^/]+)\/?$/i);
          if (!catMatch) return notFound(env, url, request);
          let slug;
          try { slug = slugify(decodeURIComponent(catMatch[1])); } catch (e) { return notFound(env, url, request); }
          const cats = await getCategoriesCached(ctx);
          const cat = (cats || []).find(c => c && c.slug === slug && Array.isArray(c.items));
          if (!cat) return notFound(env, url, request);
          const canonical = categoryPath(cat.name);
          if (p.replace(/\/$/, "") !== canonical) return redirect301(canonical);
          const page = await loadHtml(env, url, request, ["/", "/index.html"]);
          if (!page) return unavailable(env, url, request, ["/", "/index.html"]);
          const html = categoryPageHtml(await page.text(), cat, cats);
          return new Response(html, { status: 200, headers: HTML_OK });
        } catch (e) {
          // أي خطأ غير متوقع في صفحة التصنيف: 503 مؤقتة (الزاحف يعيد المحاولة) وليس 404
          return unavailable(env, url, request, ["/", "/index.html"]);
        }
      }

      const cacheable = isGet && /^\/(movie|series)\//i.test(p);
      if (cacheable) { try { await loadSeoData(env, url, request); } catch (e) {} }
      if (cacheable) {
        const hit = await caches.default.match(request);
        if (hit) return hit;
      }

      // روابط الحلقات
      const episodeMatch = p.match(/^\/series\/[^/]+~([^/]+)\/(?:season\/(\d+)\/)?episode\/(\d+)\/?$/i);
      if (episodeMatch) {
        let id;
        try { id = decodeURIComponent(episodeMatch[1]); } catch (e) { return notFound(env, url, request); }
        const row = await getMovie(id);
        if (row === null) return notFound(env, url, request);
        // قاعدة البيانات غير متاحة مؤقتًا: 503 بدل 404 حتى لا تُحذف الصفحة من الفهرس
        if (row === undefined) { const fb = await getFallback(request); if (fb) return fb; return unavailable(env, url, request, ["/watch", "/", "/index.html"]); }
        if (!row.title || !isSeries(row.category)) return notFound(env, url, request);
        const seasonNumber = Number(episodeMatch[2] || 0);
        const episodeNumber = Number(episodeMatch[3]);
        if (seasonNumber && !workerHasSeasons(row)) {
          if (workerEpisode(row, 0, episodeNumber)) return redirect301(itemPath(row) + `/episode/${episodeNumber}`);
          return notFound(env, url, request);
        }
        const info = workerEpisode(row, seasonNumber, episodeNumber);
        if (!info) return notFound(env, url, request);
        const canonical = itemPath(row) + (seasonNumber ? `/season/${seasonNumber}` : "") + `/episode/${episodeNumber}`;
        if (p.replace(/\/$/, "") !== canonical) return redirect301(canonical);
        const page = await loadHtml(env, url, request, ["/watch", "/watch.html", "/", "/index.html"]);
        if (!page) return env.ASSETS.fetch(request);
        const related = await getRelated(row);
        const html = injectEpisodeSeo(await page.text(), row, SITE + canonical, info, { related });
        await putFallback(ctx, request, html);
        return cacheAndReturn(ctx, request, new Response(html, { status: 200, headers: HTML_OK }));
      }
      if (/^\/(movie|series)\//i.test(p)) {
        const m = p.match(/^\/(movie|series)\/[^/]+~([^/]+)\/?$/i);
        if (!m) return notFound(env, url, request);
        let id;
        try { id = decodeURIComponent(m[2]); } catch (e) { return notFound(env, url, request); }
        const row = await getMovie(id);
        if (row === null) return notFound(env, url, request);
        // قاعدة البيانات غير متاحة مؤقتًا: 503 (الزاحف يعيد المحاولة) بدل صفحة 200 عامة بلا SEO
        if (row === undefined) { const fb = await getFallback(request); if (fb) return fb; return unavailable(env, url, request, ["/watch", "/", "/index.html"]); }
        if (row.title) {
          const canon = itemPath(row);
          let same = false;
          try { same = !p.endsWith("/") && decodeURIComponent(p) === decodeURIComponent(canon); } catch (e) {}
          if (!same) return redirect301(canon);
        }
        // الرابط الجميل يعرض صفحة الفيلم الحقيقية (movie.html) بنفس الـ SEO
        const mergedWatch = true;
    const page = await loadHtml(env, url, request, mergedWatch ? ["/watch", "/watch.html"] : ["/movie", "/movie.html"]);
        const asset = page || await loadHtml(env, url, request, ["/", "/index.html"]);
        if (!asset) return env.ASSETS.fetch(request);
        const related = await getRelated(row);
        let html = injectSeo(await asset.text(), row, SITE + itemPath(row), { related });
        if (page) {
          const fix = '<script>window.__MOVIE_ID__=' + JSON.stringify(String(row.Id ?? row.id)) + ';</script>';
          html = html.replace(/<head[^>]*>/i, mm => mm + fix);
      if (mergedWatch) html = html.replace(/<meta\s+name=["']robots["'][^>]*>/i, '<meta name="robots" content="index,follow">');
        }
        await putFallback(ctx, request, html);
        return cacheAndReturn(ctx, request, new Response(html, { status: 200, headers: HTML_OK }));
      }
      // الروابط القديمة /movie.html?movie=ID تتحول نهائيًا (301) للرابط الأساسي
      if (p === "/movie" || p === "/movie.html") {
        const id = url.searchParams.get("movie");
        if (id) {
          const row = await getMovie(id);
          if (row === null) return notFound(env, url, request);
          if (row && row.title) return redirect301(itemPath(row));
        }
      }
      return env.ASSETS.fetch(request);
    } catch (e) {
      if (/^\/(movie|series|category)\//i.test(url.pathname)) {
        try { return await unavailable(env, url, request, ["/watch", "/", "/index.html"]); } catch (e2) {}
      }
      return env.ASSETS.fetch(request);
    }
  }
};
