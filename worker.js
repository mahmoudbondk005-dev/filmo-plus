// CimaCima CimaLight importer proxy — Cloudflare Worker
const ALLOWED_HOSTS = new Set(['e.cimalight.co', 'cimalight.co', 'www.cimalight.co']);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store'
};
function response(data, status=200) {
  return new Response(JSON.stringify(data), {status, headers:{...cors,'Content-Type':'application/json; charset=utf-8'}});
}
function decode(s='') { return s.replace(/&amp;/g,'&').replace(/&#0*39;/g,"'").replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(+n)); }
function text(s='') { return decode(s.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()); }
export default {
 async fetch(request) {
  if (request.method === 'OPTIONS') return new Response(null,{headers:cors});
  const u = new URL(request.url);
  const target = u.searchParams.get('url');
  if (!target) return response({error:'أرسل باراميتر url'},400);
  let page;
  try { page = new URL(target); } catch { return response({error:'الرابط غير صحيح'},400); }
  if (page.protocol !== 'https:' || !ALLOWED_HOSTS.has(page.hostname)) return response({error:'النطاق غير مسموح'},403);
  try {
   const upstream = await fetch(page.href,{headers:{'User-Agent':'Mozilla/5.0 (compatible; CimaCimaImporter/1.0)','Accept':'text/html'},redirect:'follow'});
   if (!upstream.ok) return response({error:`المصدر رجع HTTP ${upstream.status}`},502);
   const finalUrl = new URL(upstream.url);
   if (!ALLOWED_HOSTS.has(finalUrl.hostname)) return response({error:'تم تحويل الرابط إلى نطاق غير مسموح'},403);
   const html = await upstream.text();
   const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
   const headings=[];
   const reHead=/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi; let m;
   while((m=reHead.exec(html))) headings.push({pos:m.index,label:text(m[2])});
   const links=[]; const reA=/<a\b([^>]*?)href\s*=\s*(["'])(.*?)\2([^>]*)>([\s\S]*?)<\/a>/gi;
   while((m=reA.exec(html))) {
    let href=decode(m[3].trim()); let label=text(m[5]);
    if(!href || /^(javascript:|#|mailto:)/i.test(href)) continue;
    let absolute; try { absolute=new URL(href,finalUrl).href; } catch { continue; }
    const host=new URL(absolute).hostname.toLowerCase();
    if(host===finalUrl.hostname.toLowerCase() || host.endsWith('.cimalight.co')) continue;
    const before=headings.filter(h=>h.pos<m.index).pop();
    const quality=before?.label || 'روابط أخرى';
    if(!links.some(x=>x.url===absolute)) links.push({name:label||host, url:absolute, quality});
   }
   return response({title:titleMatch?text(titleMatch[1]):'',source:finalUrl.href,links});
  } catch(e) { return response({error:'تعذر قراءة المصدر: '+String(e.message||e)},502); }
 }
};
