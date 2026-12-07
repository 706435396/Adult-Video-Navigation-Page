/**
 * 导航页云端后台 Worker
 * - 托管前台 index.html 与后台 admin.html
 * - KV 存网址数据 + 鉴权配置
 * - 密码 SHA-256 加盐；token 用 HMAC-SHA256 签名，带密码版本号，改密码后旧 token 自动失效
 *
 * 前端契约（与本地 admin.html/index.html 完全一致）：
 *   GET  /api/status   -> {ok, service, version}
 *   GET  /api/state    -> {ok, data}
 *   GET  /api/search?q=&lang=&limit= -> {ok, items, total} 公开，服务端搜索（结果缓存 5 分钟）
 *   POST /api/login    {password}            -> {ok, token} | {error} (401)
 *   POST /api/password {token,oldPassword,newPassword} -> {ok} | {error}
 *   POST /api/state    {token, data}         -> {ok, saved} | {error} (401/400)
 *   POST /api/translate {token,text,desc,langs} -> {ok, i18n} | {error} (401)
 *   POST /api/translate/batch {token,items:[{key,text,desc,langs}]} -> {ok, results:[{key,i18n}]} | {error} (401)
 *
 * 访客投稿 + 后台审核（前台可写、后台审核后重建静态站）：
 *   POST /api/submit    {items,catId|newCatName,catDesc,website} -> {ok, queued} 公开，带防灌水
 *   GET  /api/submissions      (Authorization: Bearer <token>) -> {ok, submissions}
 *   POST /api/review     {token,id,action:'approve'|'reject',edit?} -> {ok,...} 需登录
 */
import initData from './init-data.json';
import { publishStatic } from './publish.js';
import { runPush, buildPreview, channelStatus } from './push.js';

const KV_AUTH = 'auth';       // {salt, hash, pv}
const KV_DATA = 'navdata';    // 分类数组
const KV_SUBS = 'submissions';// 待审核投稿队列
const KV_COMMENTS = 'comments:';  // comments:<siteId> -> 已发布评论
const KV_C_PENDING = 'comments:pending'; // 待审核评论队列
const COMMENT_DAILY_LIMIT = 5;    // 每 IP 每日最多评论条数
const COMMENT_MAX = 100;          // 每个站点最多保留评论数
const TOKEN_TTL = 7 * 24 * 3600 * 1000; // token 7 天有效
const SUB_DAILY_LIMIT = 8;    // 每 IP 每日最多投稿条数
const SUB_MAX_ITEMS = 200;    // 单次投稿最多网址数
const PUSH_RUN_LIMIT = 5;     // /api/push/run 每窗口最多手动触发次数（宽松，防误触连发）
const PUSH_RUN_WINDOW = 60 * 1000; // 限流窗口：60 秒

// ---------- Web Crypto 工具 ----------
function enc(s) { return new TextEncoder().encode(s); }
function toHex(buf) {
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
async function sha256(s) {
  return toHex(await crypto.subtle.digest('SHA-256', enc(s)));
}
function b64url(str) {
  const bytes = enc(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function hmacSign(secret, msg) {
  const key = await hmacKey(secret);
  return b64url(String.fromCharCode.apply(null, new Uint8Array(await crypto.subtle.sign('HMAC', key, enc(msg)))));
}

// ---------- 鉴权 ----------
async function getAuth(env) {
  let auth = await env.NAV_DATA.get(KV_AUTH, 'json');
  if (!auth || !auth.salt || !auth.hash) {
    // 首次初始化：用 secret 里的初始密码（只在此处使用，不落盘）
    const pwd = env.INIT_PASSWORD || 'nav';
    const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
    auth = { salt, hash: await sha256(salt + pwd), pv: 1 };
    await env.NAV_DATA.put(KV_AUTH, JSON.stringify(auth));
  }
  if (typeof auth.pv !== 'number') auth.pv = 1;
  return auth;
}
async function checkPassword(auth, pwd) {
  return (await sha256(auth.salt + String(pwd || ''))) === auth.hash;
}
async function makeToken(env, auth) {
  const secret = env.TOKEN_SECRET || (auth.hash + auth.salt); // 兜底密钥（生产建议配 secret）
  const payload = JSON.stringify({ exp: Date.now() + TOKEN_TTL, pv: auth.pv });
  const body = b64url(payload);
  const sig = await hmacSign(secret, body);
  return body + '.' + sig;
}
async function verifyToken(env, auth, token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return false;
    const secret = env.TOKEN_SECRET || (auth.hash + auth.salt);
    const expect = await hmacSign(secret, parts[0]);
    if (expect !== parts[1]) return false;
    const payload = JSON.parse(unb64url(parts[0]));
    if (!payload.exp || payload.exp < Date.now()) return false;
    if (payload.pv !== auth.pv) return false; // 改密码后旧 token 失效
    return true;
  } catch (e) { return false; }
}

// ---------- 数据 ----------
async function getData(env) {
  const raw = await env.NAV_DATA.get(KV_DATA, 'json');
  if (Array.isArray(raw)) return raw;
  // 首次：写入初始数据
  await env.NAV_DATA.put(KV_DATA, JSON.stringify(initData));
  return initData;
}
function validData(data) {
  function validI18n(i) {
    return i === undefined || (i && typeof i === 'object' && !Array.isArray(i));
  }
  function validNode(n) {
    return n && typeof n.id === 'string' && typeof n.name === 'string' &&
      Array.isArray(n.links) &&
      validI18n(n.i18n) &&
      n.links.every(function (l) { return l && validI18n(l.i18n); }) &&
      (n.children === undefined || (Array.isArray(n.children) && n.children.every(validNode)));
  }
  return Array.isArray(data) && data.every(validNode);
}

// ---------- 投稿队列 ----------
async function getSubmissions(env) {
  const raw = await env.NAV_DATA.get(KV_SUBS, 'json');
  return Array.isArray(raw) ? raw : [];
}
async function putSubmissions(env, list) {
  await env.NAV_DATA.put(KV_SUBS, JSON.stringify(list));
}
function safeUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (!u.hostname || !u.hostname.includes('.')) return '';
    return u.toString();
  } catch (e) { return ''; }
}
function clientIp(request) {
  return (request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
}
function todayKey() { return new Date().toISOString().slice(0, 10); }

// ---------- 评论队列 ----------
async function getPendingComments(env) {
  const raw = await env.NAV_DATA.get(KV_C_PENDING, 'json');
  return Array.isArray(raw) ? raw : [];
}
async function putPendingComments(env, list) {
  await env.NAV_DATA.put(KV_C_PENDING, JSON.stringify(list));
}
async function getComments(env, siteId) {
  const raw = await env.NAV_DATA.get(KV_COMMENTS + siteId, 'json');
  return Array.isArray(raw) ? raw : [];
}
async function putComments(env, siteId, list) {
  await env.NAV_DATA.put(KV_COMMENTS + siteId, JSON.stringify(list));
}
function cleanCommentSiteId(raw) {
  return String(raw || '').trim().replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 80);
}
function cleanCommentText(raw, max) {
  return String(raw || '').trim().replace(/<[^>]*>/g, '').slice(0, max);
}

// 审核通过：把投稿并入正式数据，返回新数据（含五语补全）
async function mergeSubmission(env, sub) {
  const data = await getData(env);
  const items = (sub.edit && sub.edit.items) || sub.items || [];
  const catName = (sub.edit && sub.edit.newCatName) || sub.newCatName || '';
  const catId = (sub.edit && sub.edit.catId) || sub.catId || '';

  let cat = null;
  if (catId) cat = findNode(data, catId);
  if (!cat && catName) {
    cat = data.find(function (c) { return c.name === catName; });
    if (!cat) {
      cat = {
        id: 'c-' + crypto.randomUUID().slice(0, 8),
        name: catName,
        links: [], children: [],
        desc: sub.catDesc || '',
        i18n: sub.catI18n || {}
      };
      data.push(cat);
    }
  }
  if (!cat) throw new Error('投稿的目标分类不存在');

  for (const item of items) {
    const url = safeUrl(item.url);
    if (!url || !item.name) continue;
    if (cat.links.some(function (l) { return l.url === url; })) continue; // 去重
    const link = {
      id: 'l-' + crypto.randomUUID().slice(0, 8),
      name: String(item.name).slice(0, 80),
      url: url,
      desc: String(item.desc || '').slice(0, 200),
      image: safeUrl(item.image) || ''
    };
    if (env.AI) {
      try { link.i18n = await buildAutoI18n(env.AI, link.name, link.desc); } catch (e) {}
    }
    cat.links.push(link);
  }
  return data;
}
function findNode(list, id) {
  for (const n of list) {
    if (n.id === id) return n;
    if (n.children) {
      const hit = findNode(n.children, id);
      if (hit) return hit;
    }
  }
  return null;
}

// 保存正式数据并触发静态站重建
function persistAndPublish(env, data, ctx, origin) {
  return publishStatic(env, data, origin)
    .then(result => console.log('静态发布成功:', JSON.stringify(result)))
    .catch(err => console.error('静态发布失败:', err && err.message ? err.message : String(err)));
}

// ---------- 自动翻译（Workers AI + 常见分类词典） ----------
// 词典命中时用高质量人工译文；未命中走 Workers AI m2m100。
const KNOWN_I18N = {
  '深夜放纵': { en:'Late Night Indulgence', es:'Indulgencia nocturna', fr:'Indulgence nocturne', de:'Nächtlicher Genuss' },
  '免费VPN丨魔法工具': { en:'Free VPN & Proxy Tools', es:'VPN gratuito y herramientas proxy', fr:'VPN gratuite et outils proxy', de:'Kostenloses VPN & Proxy-Tools' },
  '喝茶': { en:'Tea Time', es:'Hora del té', fr:'Heure du thé', de:'Teezeit' },
  '开发工具': { en:'Developer Tools', es:'Herramientas de desarrollo', fr:'Outils de développement', de:'Entwicklertools' },
  'AI 工具': { en:'AI Tools', es:'Herramientas de IA', fr:'Outils IA', de:'KI-Tools' },
  '设计资源': { en:'Design Resources', es:'Recursos de diseño', fr:'Ressources de design', de:'Design-Ressourcen' },
  '效率办公': { en:'Productivity', es:'Productividad', fr:'Productivité', de:'Produktivität' },
  '游戏': { en:'Games', es:'Juegos', fr:'Jeux', de:'Spiele' },
  '视频': { en:'Video', es:'Vídeos', fr:'Vidéos', de:'Videos' },
  '音乐': { en:'Music', es:'Música', fr:'Musique', de:'Musik' },
  '阅读': { en:'Reading', es:'Lectura', fr:'Lecture', de:'Lesen' },
  '购物': { en:'Shopping', es:'Compras', fr:'Shopping', de:'Einkaufen' },
  '社交': { en:'Social', es:'Redes sociales', fr:'Réseaux sociaux', de:'Soziale Medien' },
  '新闻': { en:'News', es:'Noticias', fr:'Actualités', de:'Nachrichten' },
  '学习': { en:'Learning', es:'Aprendizaje', fr:'Apprentissage', de:'Lernen' },
  '工具': { en:'Tools', es:'Herramientas', fr:'Outils', de:'Werkzeuge' },
  '编程': { en:'Programming', es:'Programación', fr:'Programmation', de:'Programmierung' }
};
const AI_TARGETS = [['en','en'], ['es','es'], ['fr','fr'], ['de','de']];

async function aiTranslate(ai, text, target) {
  if (!ai || !text) return '';
  try {
    const out = await ai.run('@cf/meta/m2m100-1.2b', {
      text: String(text).slice(0, 200),
      target_lang: target
    });
    return String((out && out.translated_text) || '').trim();
  } catch (e) { return ''; }
}

async function buildAutoI18n(ai, name, desc, langs) {
  const result = {};
  const known = KNOWN_I18N[name];
  const wanted = Array.isArray(langs) && langs.length
    ? AI_TARGETS.filter(([code]) => langs.includes(code))
    : AI_TARGETS;
  for (const [code, target] of wanted) {
    const n = (known && known[code]) || await aiTranslate(ai, name, target);
    if (!n) continue;
    const entry = { name: n };
    if (desc) {
      const d = await aiTranslate(ai, desc, target);
      if (d) entry.desc = d;
    }
    result[code] = entry;
  }
  return result;
}
function cleanLangs(langs) {
  if (!Array.isArray(langs)) return null;
  const allowed = AI_TARGETS.map(([code]) => code);
  const out = langs.filter(code => allowed.includes(code));
  return out.length ? out : null;
}

// ---------- 响应 ----------
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};
// ---------- 服务端搜索：静态站不下载全量数据，查询在边缘完成 ----------
function localizedField(item, field, lang) {
  const i = item && item.i18n;
  if (i && i[lang] && typeof i[lang][field] === 'string' && i[lang][field].trim()) return i[lang][field];
  return (item && item[field]) || '';
}
function searchData(data, q, lang, limit) {
  const needle = q.toLowerCase();
  const items = [];
  let total = 0;
  function walk(nodes) {
    for (const n of nodes || []) {
      const catName = localizedField(n, 'name', lang);
      for (const l of (n.links || [])) {
        const name = localizedField(l, 'name', lang);
        const desc = localizedField(l, 'desc', lang);
        const hay = (name + ' ' + desc + ' ' + (l.url || '') + ' ' + (l.tags || []).join(' ') +
          ' ' + catName + ' ' + (n.name || '')).toLowerCase();
        if (hay.indexOf(needle) === -1) continue;
        total++;
        if (items.length < limit) {
          items.push({
            id: l.id, name: name, desc: desc, url: l.url, image: l.image || '',
            tags: l.tags || [], cats: l.cats || [], catId: n.id, catName: catName
          });
        }
      }
      walk(n.children || []);
    }
  }
  walk(data);
  return { items: items, total: total };
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, CORS_HEADERS)
  });
}
function htmlPage(text) {
  return new Response(text, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export default {
  // Cron Trigger：每天定时随机推送网址到 Telegram / X / Bluesky / Mastodon（crons 见 wrangler.prod.toml）
  async scheduled(controller, env, ctx) {
    try {
      var result = await runPush(env, { count: 1 });
      console.log('[push] scheduled result:', JSON.stringify(result));
    } catch (err) {
      console.error('[push] scheduled error:', err && err.message ? err.message : String(err));
    }
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      // 定时推送：配置状态（公开，仅显示是否已配置，不泄露凭证）
      if (request.method === 'GET' && (path === '/api/push/status' || path === '/api/push/channels')) {
        var channels = channelStatus(env);
        return json(Object.assign({
          ok: true,
          cron: '每天 09:00 / 20:00（北京时间）',
          dedupeDays: 30
        }, channels));
      }
      // 定时推送：预览下次会推什么（公开，只算文案不发请求）
      if (request.method === 'GET' && path === '/api/push/preview') {
        const count = Math.max(1, Math.min(2, Number(url.searchParams.get('count')) || 1));
        const data = await getData(env);
        return json({ ok: true, preview: buildPreview(data, [], { count: count, siteBase: env.SITE_BASE }) });
      }
      // 定时推送：手动立即推送一次（需登录）
      if (request.method === 'POST' && path === '/api/push/run') {
        const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
        const auth = await getAuth(env);
        if (!(await verifyToken(env, auth, token))) return json({ ok: false, error: '未登录' }, 401);
        // 宽松限流：60 秒内最多 5 次，只防误触连发，不影响正常手动测试。
        // 用 KV 存最近时间戳，滑动窗口计算剩余等待秒数。
        var now = Date.now();
        var runLog = [];
        try {
          var rawLog = await env.NAV_DATA.get('push:runlog');
          if (rawLog) runLog = JSON.parse(rawLog);
        } catch (e) { runLog = []; }
        if (!Array.isArray(runLog)) runLog = [];
        runLog = runLog.filter(function (ts) { return now - ts < PUSH_RUN_WINDOW; });
        if (runLog.length >= PUSH_RUN_LIMIT) {
          var retryAfter = Math.max(1, Math.ceil((runLog[0] + PUSH_RUN_WINDOW - now) / 1000));
          return json({ ok: false, error: '手动推送太频繁，请 ' + retryAfter + ' 秒后再试', retryAfter: retryAfter }, 429);
        }
        runLog.push(now);
        await env.NAV_DATA.put('push:runlog', JSON.stringify(runLog));
        const body = await request.json().catch(() => ({}));
        const count = Math.max(1, Math.min(2, Number(body.count) || 1));
        const result = await runPush(env, { count: count });
        return json(result, result.ok ? 200 : 502);
      }
      // 纯后台模式：本 Worker 只服务后台管理，前台静态站由 CF Pages 承载（不计 Worker 请求配额）
      if (request.method === 'GET' && (path === '/admin')) {
        const r = await env.ASSETS.fetch(new URL('/admin.html', url).toString());
        return htmlPage(await r.text());
      }
      if (request.method === 'GET' && path === '/api/status') {
        return json({ ok: true, service: 'nav-admin', version: '2.0', platform: 'cloudflare-worker', mode: 'submission', i18n: ['zh', 'en', 'es', 'fr', 'de'] });
      }

      // 公开搜索：KV 全量数据只在边缘读取，结果按查询词缓存，静态站无需下载数据
      if (request.method === 'GET' && path === '/api/search') {
        const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
        const lang = String(url.searchParams.get('lang') || 'zh').slice(0, 8);
        const limit = Math.max(1, Math.min(parseInt(url.searchParams.get('limit') || '60', 10) || 60, 100));
        if (!q) return json({ ok: true, items: [], total: 0 });
        const cacheKey = new Request('https://nav-search.cache/api/search?q=' + encodeURIComponent(q) +
          '&lang=' + encodeURIComponent(lang) + '&limit=' + limit);
        const cache = (typeof caches !== 'undefined') ? caches.default : null;
        if (cache) {
          const hit = await cache.match(cacheKey);
          if (hit) return hit;
        }
        const data = await getData(env);
        const result = searchData(data, q, lang, limit);
        const base = json(Object.assign({ ok: true }, result));
        const headers = new Headers(base.headers);
        headers.set('Cache-Control', 'public, max-age=300');
        const resp = new Response(base.body, { status: base.status, headers: headers });
        if (cache) ctx.waitUntil(cache.put(cacheKey, resp.clone()));
        return resp;
      }

      // 访客公开投稿：写入待审核队列，不直接改正式数据、不触发发布
      if (request.method === 'POST' && path === '/api/submit') {
        const data = await request.json().catch(() => ({}));
        // honeypot：机器人填了这个隐藏字段就静默拒绝
        if (data.website) return json({ ok: false, error: '提交被拒绝' }, 400);
        let items = Array.isArray(data.items) ? data.items.slice(0, SUB_MAX_ITEMS) : [];
        items = items.map(function (it) {
          return {
            name: String((it && it.name) || '').trim().slice(0, 80),
            url: safeUrl(it && it.url),
            desc: String((it && it.desc) || '').trim().slice(0, 200),
            image: safeUrl(it && it.image),
            tags: Array.isArray(it && it.tags) ? it.tags.filter(function (t) { return typeof t === 'string'; }).slice(0, 12).map(function (t) { return t.trim().replace(/^#/, '').slice(0, 20); }).filter(Boolean) : [],
            cats: Array.isArray(it && it.cats) ? it.cats.filter(function (c) { return typeof c === 'string'; }).slice(0, 20) : []
          };
        }).filter(function (it) { return it.name && it.url; });
        if (!items.length) return json({ ok: false, error: '没有有效的网址' }, 400);

        const ip = clientIp(request);
        const ipHash = await sha256(ip + '|' + todayKey());
        const subs = await getSubmissions(env);
        const todayCount = subs.filter(function (s) { return s.ipHash === ipHash; })
          .reduce(function (sum, s) { return sum + ((s.items && s.items.length) || 0); }, 0);
        if (todayCount + items.length > SUB_DAILY_LIMIT) {
          return json({ ok: false, error: '今日投稿数量已达上限，请明天再试' }, 429);
        }

        const newCatName = String(data.newCatName || '').trim().slice(0, 40);
        const catId = String(data.catId || '').slice(0, 80);
        if (!catId && !newCatName) return json({ ok: false, error: '请选择或提议分类' }, 400);
        const sub = {
          id: 'sub-' + crypto.randomUUID().slice(0, 8),
          status: 'pending',
          createdAt: new Date().toISOString(),
          ipHash: ipHash,
          catId: catId,
          newCatName: newCatName,
          catDesc: String(data.catDesc || '').trim().slice(0, 200),
          items: items
        };
        subs.unshift(sub);
        await putSubmissions(env, subs.slice(0, 200));
        return json({ ok: true, queued: items.length, id: sub.id });
      }

      // 后台：读取待审核列表（需登录）
      if (request.method === 'GET' && path === '/api/submissions') {
        const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
        const auth = await getAuth(env);
        if (!(await verifyToken(env, auth, token))) return json({ ok: false, error: '未登录' }, 401);
        return json({ ok: true, submissions: await getSubmissions(env) });
      }

      // 后台：审核通过或拒绝（需登录）
      if (request.method === 'POST' && path === '/api/review') {
        const data = await request.json().catch(() => ({}));
        const auth = await getAuth(env);
        if (!(await verifyToken(env, auth, data.token))) return json({ ok: false, error: '未登录或已过期' }, 401);
        const subs = await getSubmissions(env);
        const idx = subs.findIndex(function (s) { return s.id === data.id; });
        if (idx < 0) return json({ ok: false, error: '投稿不存在' }, 404);
        const sub = subs[idx];

        if (data.action === 'reject') {
          subs.splice(idx, 1);
          await putSubmissions(env, subs);
          return json({ ok: true, rejected: sub.id });
        }
        if (data.action !== 'approve') return json({ ok: false, error: '未知操作' }, 400);

        // edit 允许管理员在通过前修改分类与网址
        if (data.edit && typeof data.edit === 'object') {
          if (typeof data.edit.newCatName === 'string') sub.newCatName = data.edit.newCatName.trim().slice(0, 40);
          if (typeof data.edit.catId === 'string') sub.catId = data.edit.catId;
          if (Array.isArray(data.edit.items)) {
            sub.items = data.edit.items.map(function (it) {
              return {
                name: String((it && it.name) || '').trim().slice(0, 80),
                url: safeUrl(it && it.url),
                desc: String((it && it.desc) || '').trim().slice(0, 200),
                image: safeUrl(it && it.image),
                tags: Array.isArray(it && it.tags) ? it.tags.filter(function (t) { return typeof t === 'string'; }).slice(0, 12).map(function (t) { return t.trim().replace(/^#/, '').slice(0, 20); }).filter(Boolean) : [],
                cats: Array.isArray(it && it.cats) ? it.cats.filter(function (c) { return typeof c === 'string'; }).slice(0, 20) : []
              };
            }).filter(function (it) { return it.name && it.url; });
          }
        }
        const nextData = await mergeSubmission(env, sub);
        await env.NAV_DATA.put(KV_DATA, JSON.stringify(nextData));
        subs.splice(idx, 1);
        await putSubmissions(env, subs);
        if (env.CF_API_TOKEN && env.CF_ACCOUNT_ID) {
          const publishPromise = persistAndPublish(env, nextData, ctx, url.origin);
          if (ctx && ctx.waitUntil) ctx.waitUntil(publishPromise);
        }
        return json({ ok: true, approved: sub.id, links: nextData.reduce(function (n, c) { return n + ((c.links || []).length); }, 0) });
      }

      // 访客评论：写入待审核队列，审核通过后才公开
      if (request.method === 'POST' && path === '/api/comment') {
        const data = await request.json().catch(() => ({}));
        if (data.website) return json({ ok: false, error: '提交被拒绝' }, 400);
        const siteId = cleanCommentSiteId(data.siteId);
        const text = cleanCommentText(data.text, 500);
        if (!siteId || !text) return json({ ok: false, error: '请填写评论内容' }, 400);
        const ipHash = await sha256(clientIp(request) + '|c|' + todayKey());
        const pending = await getPendingComments(env);
        const todayCount = pending.filter(function (c) { return c.ipHash === ipHash; }).length;
        if (todayCount >= COMMENT_DAILY_LIMIT) {
          return json({ ok: false, error: '今日评论数量已达上限，请明天再试' }, 429);
        }
        const cmt = {
          id: 'cmt-' + crypto.randomUUID().slice(0, 8),
          siteId: siteId,
          name: cleanCommentText(data.name, 40) || '匿名访客',
          text: text,
          createdAt: new Date().toISOString(),
          ipHash: ipHash
        };
        pending.unshift(cmt);
        await putPendingComments(env, pending.slice(0, 200));
        return json({ ok: true, queued: true, id: cmt.id });
      }

      // 公开读取某站的已发布评论
      if (request.method === 'GET' && path === '/api/comments') {
        const siteId = cleanCommentSiteId(url.searchParams.get('siteId'));
        if (!siteId) return json({ ok: false, error: '缺少站点 ID' }, 400);
        return json({ ok: true, comments: await getComments(env, siteId) });
      }

      // 后台：读取待审核评论（需登录）
      if (request.method === 'GET' && path === '/api/comments/pending') {
        const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
        const auth = await getAuth(env);
        if (!(await verifyToken(env, auth, token))) return json({ ok: false, error: '未登录' }, 401);
        return json({ ok: true, comments: await getPendingComments(env) });
      }

      // 后台：审核评论（需登录）
      if (request.method === 'POST' && path === '/api/comment/review') {
        const data = await request.json().catch(() => ({}));
        const auth = await getAuth(env);
        if (!(await verifyToken(env, auth, data.token))) return json({ ok: false, error: '未登录或已过期' }, 401);
        const pending = await getPendingComments(env);
        const idx = pending.findIndex(function (c) { return c.id === data.id; });
        if (idx < 0) return json({ ok: false, error: '评论不存在' }, 404);
        const cmt = pending[idx];
        if (data.action === 'reject') {
          pending.splice(idx, 1);
          await putPendingComments(env, pending);
          return json({ ok: true, rejected: cmt.id });
        }
        if (data.action !== 'approve') return json({ ok: false, error: '未知操作' }, 400);
        if (data.edit && typeof data.edit === 'object') {
          if (typeof data.edit.name === 'string') cmt.name = cleanCommentText(data.edit.name, 40) || cmt.name;
          if (typeof data.edit.text === 'string') cmt.text = cleanCommentText(data.edit.text, 500) || cmt.text;
        }
        const published = await getComments(env, cmt.siteId);
        published.unshift({ id: cmt.id, siteId: cmt.siteId, name: cmt.name, text: cmt.text, createdAt: cmt.createdAt });
        await putComments(env, cmt.siteId, published.slice(0, COMMENT_MAX));
        pending.splice(idx, 1);
        await putPendingComments(env, pending);
        return json({ ok: true, approved: cmt.id });
      }

      if (request.method === 'GET' && path === '/api/state') {
        return json({ ok: true, data: await getData(env) });
      }
      if (request.method === 'POST' && path === '/api/translate') {
        const data = await request.json().catch(() => ({}));
        const auth = await getAuth(env);
        if (!(await verifyToken(env, auth, data.token))) {
          return json({ ok: false, error: '未登录或登录已过期' }, 401);
        }
        const name = String(data.text || '').trim();
        if (!name) return json({ ok: false, error: '缺少名称' }, 400);
        try {
          const i18n = await buildAutoI18n(env.AI, name, String(data.desc || '').trim(), cleanLangs(data.langs));
          return json({ ok: true, i18n });
        } catch (e) {
          return json({ ok: false, error: '翻译失败' }, 500);
        }
      }

      if (request.method === 'POST' && path === '/api/translate/batch') {
        const data = await request.json().catch(() => ({}));
        const auth = await getAuth(env);
        if (!(await verifyToken(env, auth, data.token))) {
          return json({ ok: false, error: '未登录或登录已过期' }, 401);
        }
        const items = Array.isArray(data.items) ? data.items.slice(0, 50) : [];
        if (!items.length) return json({ ok: false, error: '缺少待翻译条目' }, 400);
        const results = [];
        // 每 4 条并发，避免一次性打满 Workers AI；前端按 10 条一批调用
        for (let i = 0; i < items.length; i += 4) {
          const chunk = items.slice(i, i + 4);
          const part = await Promise.all(chunk.map(async it => {
            const name = String(it && it.text ? it.text : '').trim();
            if (!name) return { key: it && it.key, i18n: {} };
            return {
              key: it && it.key,
              i18n: await buildAutoI18n(env.AI, name, String(it.desc || '').trim(), cleanLangs(it.langs))
            };
          }));
          results.push(...part);
        }
        return json({ ok: true, results });
      }

      if (request.method === 'POST' && path === '/api/login') {
        const data = await request.json().catch(() => ({}));
        const auth = await getAuth(env);
        if (await checkPassword(auth, data.password)) {
          return json({ ok: true, token: await makeToken(env, auth) });
        }
        return json({ ok: false, error: '密码错误' }, 401);
      }

      if (request.method === 'POST' && path === '/api/password') {
        const data = await request.json().catch(() => ({}));
        const auth = await getAuth(env);
        if (!(await verifyToken(env, auth, data.token))) {
          return json({ ok: false, error: '未登录或登录已过期' }, 401);
        }
        if (!(await checkPassword(auth, data.oldPassword))) {
          return json({ ok: false, error: '原密码错误' }, 400);
        }
        const newP = String(data.newPassword || '');
        if (newP.length < 4) {
          return json({ ok: false, error: '新密码少于 4 位' }, 400);
        }
        const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
        const next = { salt, hash: await sha256(salt + newP), pv: (auth.pv || 1) + 1 };
        await env.NAV_DATA.put(KV_AUTH, JSON.stringify(next));
        return json({ ok: true, message: '密码已修改，请重新登录' });
      }

      if (request.method === 'POST' && path === '/api/state') {
        const data = await request.json().catch(() => ({}));
        const auth = await getAuth(env);
        if (!(await verifyToken(env, auth, data.token))) {
          return json({ ok: false, error: '未登录或登录已过期' }, 401);
        }
        if (!validData(data.data)) {
          return json({ ok: false, error: '数据格式不正确' }, 400);
        }
        await env.NAV_DATA.put(KV_DATA, JSON.stringify(data.data));
        // 保存成功后，后台异步重建静态站（CF Pages），前台实时生效且不占 Worker 请求配额
        if (env.CF_API_TOKEN && env.CF_ACCOUNT_ID) {
          const publishPromise = persistAndPublish(env, data.data, ctx, url.origin);
          if (ctx && ctx.waitUntil) ctx.waitUntil(publishPromise);
        }
        return json({ ok: true, saved: data.data.length });
      }

      return json({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
      return json({ ok: false, error: '服务异常: ' + (err && err.message ? err.message : String(err)) }, 500);
    }
  }
};
