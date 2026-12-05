/**
 * 静态站自动发布模块
 * 后台保存数据后：读取 index.html 模板 -> 注入数据 -> 生成 sitemap/robots
 * -> 走 Cloudflare Pages Direct Upload 三步上传，触发新部署。
 *
 * Pages 文件 hash 算法（与 wrangler 一致）：BLAKE3(base64(文件内容) + 扩展名) 前 32 位 hex。
 * 使用纯 JS BLAKE3（@noble/hashes），因 Workers 禁止 WASM 代码生成。
 *
 * 依赖 Worker secrets（不落盘）：
 *   CF_API_TOKEN     Pages Write 权限的 API Token
 *   CF_ACCOUNT_ID    Cloudflare 账户 ID
 *   CF_PAGES_PROJECT Pages 项目名（默认 nav-static）
 *   SITE_BASE        站点根 URL（默认 https://cr.72tool.com）
 */
import { blake3Hash } from './blake3-js.js';

const LANGS = ['zh', 'en', 'es', 'fr', 'de'];

function enc(s) { return new TextEncoder().encode(s); }
function toBase64(text) {
  const bytes = enc(text);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

/** 复刻 wrangler 的 hashFile：BLAKE3(base64内容 + 扩展名) 前 32 位 hex */
function fileHash(content, name) {
  const ext = name.includes('.') ? name.split('.').pop() : '';
  return blake3Hash(toBase64(content) + ext).slice(0, 32);
}

function countLinks(nodes) {
  let total = 0;
  for (const n of nodes || []) {
    total += (n.links || []).length;
    total += countLinks(n.children || []);
  }
  return total;
}

function buildSitemap(data, base) {
  const urls = [];
  for (const lang of LANGS) {
    urls.push(`  <url><loc>${base}/?lang=${lang}</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`);
  }
  function walk(nodes, prefix) {
    for (const node of nodes) {
      const cat = prefix ? prefix + '/' + node.id : node.id;
      const path = encodeURIComponent(cat);
      for (const lang of LANGS) {
        urls.push(`  <url><loc>${base}/?cat=${path}&amp;lang=${lang}</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>`);
      }
      walk(node.children || [], cat);
    }
  }
  walk(data, '');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.join('\n') + '\n</urlset>\n';
}

function buildHtml(template, data) {
  const dataJs = JSON.stringify(data, null, 2);
  let html = template.replace(/  var DEFAULT_DATA = \[.*?\n  \];/s, '  var DEFAULT_DATA = ' + dataJs + ';');
  html = html.replace('  state = load();', '  state = clone(DEFAULT_DATA); // 静态发布版：使用构建时注入的数据');
  return html;
}

async function api(path, token, options = {}) {
  const res = await fetch('https://api.cloudflare.com/client/v4' + path, {
    method: options.method || 'GET',
    headers: Object.assign({ Authorization: 'Bearer ' + token }, options.headers || {}),
    body: options.body,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { throw new Error('CF API 非 JSON 响应: ' + text.slice(0, 200)); }
  if (!json.success) throw new Error('CF API 错误: ' + JSON.stringify(json.errors || []).slice(0, 300));
  return json.result;
}

/**
 * 执行静态发布
 */
export async function publishStatic(env, data, origin) {
  const token = env.CF_API_TOKEN;
  const account = env.CF_ACCOUNT_ID;
  const project = env.CF_PAGES_PROJECT || 'nav-static';
  const base = (env.SITE_BASE || 'https://cr.72tool.com').replace(/\/$/, '');
  if (!token || !account) throw new Error('未配置 CF_API_TOKEN / CF_ACCOUNT_ID，无法自动发布');

  // 1) 读取 index.html 模板（来自 Worker assets）
  const assetUrl = new URL('/index.html', origin).toString();
  const tplRes = await env.ASSETS.fetch(assetUrl);
  if (!tplRes.ok) throw new Error('读取 index.html 模板失败: ' + tplRes.status);
  const template = await tplRes.text();

  // 2) 生成三个文件
  const files = {
    'index.html': buildHtml(template, data),
    'sitemap.xml': buildSitemap(data, base),
    'robots.txt': 'User-agent: *\nAllow: /\n\nSitemap: ' + base + '/sitemap.xml\n',
  };

  // 3) 拿 upload-token (JWT)
  const uploadToken = await api(`/accounts/${account}/pages/projects/${project}/upload-token`, token);

  // 4) 计算 wrangler 兼容 hash 并上传文件字节（base64）
  const payload = [];
  const manifest = {};
  for (const [name, content] of Object.entries(files)) {
    const hash = fileHash(content, name);
    payload.push({ key: hash, value: toBase64(content), metadata: { contentType: contentTypeOf(name) }, base64: true });
    manifest['/' + name] = hash;
  }
  await api('/pages/assets/upload', uploadToken.jwt, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  try {
    await api('/pages/assets/upsert-hashes', uploadToken.jwt, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hashes: payload.map(p => p.key) }),
    });
  } catch (e) { /* 非致命 */ }

  // 5) 创建部署（manifest + branch=main）
  const form = new FormData();
  form.append('manifest', JSON.stringify(manifest));
  form.append('branch', 'main');
  const deployment = await api(`/accounts/${account}/pages/projects/${project}/deployments`, token, {
    method: 'POST',
    body: form,
  });
  return { id: deployment.id, files: Object.keys(files), urls: countLinks(data) };
}

function contentTypeOf(name) {
  if (name.endsWith('.html')) return 'text/html; charset=utf-8';
  if (name.endsWith('.xml')) return 'application/xml; charset=utf-8';
  if (name.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}
