/**
 * 静态站自动发布模块
 * 后台保存数据后：读取 index.html 模板 -> 注入数据 -> 生成 sitemap/robots
 * -> 带上政策页与站点图标 -> 走 Cloudflare Pages Direct Upload 三步上传，触发新部署。
 *
 * Pages 文件 hash 算法（与 wrangler 一致）：BLAKE3(base64(文件内容) + 扩展名) 前 32 位 hex。
 * 使用纯 JS BLAKE3（@noble/hashes），因 Workers 禁止 WASM 代码生成。
 *
 * 依赖 Worker secrets（不落盘）：
 *   CF_API_TOKEN     Pages Write 权限的 API Token
 *   CF_ACCOUNT_ID    Cloudflare 账户 ID
 *   CF_PAGES_PROJECT Pages 项目名（默认 nav-static）
 *   SITE_BASE        站点根 URL（默认 https://cr.72tool.com）
 * 可选：PLAUSIBLE_DOMAIN  无 Cookie 统计域名（不配置则不注入脚本）
 */
import { blake3Hash } from './blake3-js.js';

const LANGS = ['zh', 'en', 'es', 'fr', 'de'];
const POLICY_TYPES = ['privacy', 'terms', 'cookies', 'dmca'];
const POLICY_LANGS = ['zh', 'en'];
const EXTRA_ASSETS = ['policy.html', 'blog.html', 'post.html', 'about.html', 'faq.html', 'favicon.svg', 'apple-touch-icon.png', 'assets/site.css', 'assets/site.js'];
const POST_SLUGS = ['nav-guide', 'bookmark-tips', 'ai-tools', 'privacy-habits'];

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
function fileHashFromBase64(b64, name) {
  const ext = name.includes('.') ? name.split('.').pop() : '';
  return blake3Hash(b64 + ext).slice(0, 32);
}
function fileHash(text, name) { return fileHashFromBase64(toBase64(text), name); }

function countLinks(nodes) {
  let total = 0;
  for (const n of nodes || []) {
    total += (n.links || []).length;
    total += countLinks(n.children || []);
  }
  return total;
}

const esc = (url) => url.replace(/&/g, '&amp;');

function hreflangs(makeUrl, langs = LANGS) {
  const lines = langs.map(code => {
    const tag = code === 'zh' ? 'zh-CN' : code;
    return `    <xhtml:link rel="alternate" hreflang="${tag}" href="${esc(makeUrl(code))}"/>`;
  });
  const def = langs[0] === 'zh' ? 'en' : langs[0];
  lines.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${esc(makeUrl(def))}"/>`);
  return lines.join('\n');
}

function urlBlock(loc, alts, freq, priority) {
  return `  <url>\n    <loc>${esc(loc)}</loc>\n${alts}\n    <changefreq>${freq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
}

function buildSitemap(data, base) {
  const urls = [];
  for (const lang of LANGS) {
    urls.push(urlBlock(`${base}/?lang=${lang}`, hreflangs(c => `${base}/?lang=${c}`), 'daily', '1.0'));
  }
  for (const page of ['blog.html', 'about.html', 'faq.html']) {
    for (const lang of LANGS) {
      urls.push(urlBlock(
        `${base}/${page}?lang=${lang}`,
        hreflangs(c => `${base}/${page}?lang=${c}`),
        'weekly', '0.7'));
    }
  }
  for (const slug of POST_SLUGS) {
    for (const lang of LANGS) {
      urls.push(urlBlock(
        `${base}/post.html?slug=${slug}&lang=${lang}`,
        hreflangs(c => `${base}/post.html?slug=${slug}&lang=${c}`),
        'weekly', '0.6'));
    }
  }
  for (const p of POLICY_TYPES) {
    for (const lang of POLICY_LANGS) {
      urls.push(urlBlock(
        `${base}/policy?type=${p}&lang=${lang}`,
        hreflangs(c => `${base}/policy?type=${p}&lang=${c}`, POLICY_LANGS),
        'monthly', '0.3'));
    }
  }
  function walk(nodes, prefix) {
    for (const node of nodes) {
      const cat = prefix ? prefix + '/' + node.id : node.id;
      const path = encodeURIComponent(cat);
      for (const lang of LANGS) {
        urls.push(urlBlock(
          `${base}/?cat=${path}&lang=${lang}`,
          hreflangs(c => `${base}/?cat=${path}&lang=${c}`),
          'weekly', '0.8'));
      }
      // 网址详情页 × 5 语言
      for (const link of node.links || []) {
        const sid = encodeURIComponent(String(link.id || ''));
        if (!sid) continue;
        for (const lang of LANGS) {
          urls.push(urlBlock(
            `${base}/?site=${sid}&lang=${lang}`,
            hreflangs(c => `${base}/?site=${sid}&lang=${c}`),
            'weekly', '0.6'));
        }
      }
      walk(node.children || [], cat);
    }
  }
  walk(data, '');
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
    + urls.join('\n') + '\n</urlset>\n';
}

function buildHtml(template, data, plausibleDomain, submitApi) {
  const dataJs = JSON.stringify(data, null, 2);
  let html = template.replace(/  var DEFAULT_DATA = \[.*?\n[ \t]*\];/s, '  var DEFAULT_DATA = ' + dataJs + ';');
  html = html.replace('  state = load();', '  state = clone(DEFAULT_DATA); // 静态发布版：使用构建时注入的数据');
  if (submitApi) {
    html = html.replace('  var SUBMIT_API = \'\';\n  var SUBMIT_MODE = false;',
      '  var SUBMIT_API = ' + JSON.stringify(submitApi) + ';\n  var SUBMIT_MODE = true;');
  }
  if (plausibleDomain) {
    const inject = `<script>window.__NAV_ANALYTICS__=${JSON.stringify({ plausible: plausibleDomain })};</script>\n`;
    html = html.replace('<script type="application/ld+json" id="ldJson"></script>',
      inject + '<script type="application/ld+json" id="ldJson"></script>');
  }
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

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

async function readAsset(env, origin, name) {
  const res = await env.ASSETS.fetch(new URL('/' + name, origin).toString());
  if (!res.ok) throw new Error('读取静态资产失败: ' + name + ' (' + res.status + ')');
  if (/\.(png|ico|jpg|webp)$/i.test(name)) {
    return { text: null, b64: arrayBufferToBase64(await res.arrayBuffer()) };
  }
  return { text: await res.text(), b64: null };
}

/** 执行静态发布 */
export async function publishStatic(env, data, origin) {
  const token = env.CF_API_TOKEN;
  const account = env.CF_ACCOUNT_ID;
  const project = env.CF_PAGES_PROJECT || 'nav-static';
  const base = (env.SITE_BASE || 'https://cr.72tool.com').replace(/\/$/, '');
  const plausible = env.PLAUSIBLE_DOMAIN || '';
  if (!token || !account) throw new Error('未配置 CF_API_TOKEN / CF_ACCOUNT_ID，无法自动发布');

  // 1) 读取模板与附加资产（来自 Worker assets）
  const templateObj = await readAsset(env, origin, 'index.html');
  const template = templateObj.text;
  const extraText = {};
  for (const name of EXTRA_ASSETS) extraText[name] = await readAsset(env, origin, name);

  // 2) 生成文件集合
  const files = {
    'index.html': buildHtml(template, data, plausible, (env.SUBMIT_API || '').replace(/\/$/, '') + '/api/submit'),
    'sitemap.xml': buildSitemap(data, base),
    'robots.txt': 'User-agent: *\nAllow: /\n\nDisallow: /admin.html\nDisallow: /api/\n\nSitemap: ' + base + '/sitemap.xml\n',
  };
  for (const name of EXTRA_ASSETS) files[name] = extraText[name];
  for (const name of ['index.html', 'sitemap.xml', 'robots.txt']) {
    files[name] = { text: files[name], b64: null };
  }

  // 3) 拿 upload-token (JWT)
  const uploadToken = await api(`/accounts/${account}/pages/projects/${project}/upload-token`, token);

  // 4) 计算 wrangler 兼容 hash 并上传文件字节（base64）
  const payload = [];
  const manifest = {};
  for (const [name, item] of Object.entries(files)) {
    const b64 = (item.b64 !== null && item.b64 !== undefined) ? item.b64 : toBase64(item.text);
    const hash = fileHashFromBase64(b64, name);
    payload.push({ key: hash, value: b64, metadata: { contentType: contentTypeOf(name) }, base64: true });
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
  if (name.endsWith('.svg')) return 'image/svg+xml';
  if (name.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}
