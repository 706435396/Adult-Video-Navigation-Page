/**
 * 导航页云端后台 Worker
 * - 托管前台 index.html 与后台 admin.html
 * - KV 存网址数据 + 鉴权配置
 * - 密码 SHA-256 加盐；token 用 HMAC-SHA256 签名，带密码版本号，改密码后旧 token 自动失效
 *
 * 前端契约（与本地 admin.html/index.html 完全一致）：
 *   GET  /api/status   -> {ok, service, version}
 *   GET  /api/state    -> {ok, data}
 *   POST /api/login    {password}            -> {ok, token} | {error} (401)
 *   POST /api/password {token,oldPassword,newPassword} -> {ok} | {error}
 *   POST /api/state    {token, data}         -> {ok, saved} | {error} (401/400)
 */
import initData from './init-data.json';

const KV_AUTH = 'auth';       // {salt, hash, pv}
const KV_DATA = 'navdata';    // 分类数组
const TOKEN_TTL = 7 * 24 * 3600 * 1000; // token 7 天有效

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

// ---------- 响应 ----------
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
function htmlPage(text) {
  return new Response(text, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      // 静态页面：/admin 映射到 admin.html，其余交给 Assets 自动处理
      if (request.method === 'GET' && (path === '/admin')) {
        const r = await env.ASSETS.fetch(new URL('/admin.html', url).toString());
        return htmlPage(await r.text());
      }
      if (request.method === 'GET' && path === '/api/status') {
        return json({ ok: true, service: 'nav-admin', version: '1.1', platform: 'cloudflare-worker', i18n: ['zh', 'en', 'es', 'fr', 'de'] });
      }
      if (request.method === 'GET' && path === '/sitemap.xml') {
        const langs = ['zh', 'en', 'es', 'fr', 'de'];
        const data = await getData(env);
        const base = url.origin;
        let urls = [];
        langs.forEach(l => {
          urls.push('  <url><loc>' + base + '/?lang=' + l + '</loc><changefreq>daily</changefreq><priority>1.0</priority></url>');
        });
        function walk(nodes, prefix) {
          nodes.forEach(c => {
            langs.forEach(l => {
              const cat = prefix ? prefix + '/' + c.id : c.id;
              urls.push('  <url><loc>' + base + '/?cat=' + encodeURIComponent(cat) + '&amp;lang=' + l + '</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>');
            });
            walk(c.children || [], prefix ? prefix + '/' + c.id : c.id);
          });
        }
        walk(data, '');
        const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.join('\n') + '\n</urlset>';
        return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
      }
      if (request.method === 'GET' && path === '/api/state') {
        return json({ ok: true, data: await getData(env) });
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
        return json({ ok: true, saved: data.data.length });
      }

      return json({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
      return json({ ok: false, error: '服务异常: ' + (err && err.message ? err.message : String(err)) }, 500);
    }
  }
};
