/**
 * 定时引流推送模块
 * - 从 KV 读取网址库，按推送历史去重后随机挑 1~2 条
 * - 推送渠道：Telegram（Bot API）、X（OAuth 1.0a）、Bluesky（AT Protocol）、Mastodon（REST API）
 * - 任一渠道失败只记录错误，不中断其他渠道；无凭证的渠道自动跳过
 * - 成人向定位：Bluesky 打 sexual 自标签，Mastodon 用 sensitive + spoiler_text
 *
 * 依赖的 env：
 *   NAV_DATA              KV namespace（已有）
 *   TELEGRAM_BOT_TOKEN    secret，Telegram Bot token
 *   TELEGRAM_CHAT_ID      secret 或 vars，频道 ID（如 -1001234567890 或 @mychannel）
 *   X_CONSUMER_KEY        secret，X API OAuth 1.0a consumer key
 *   X_CONSUMER_SECRET     secret
 *   X_ACCESS_TOKEN        secret
 *   X_ACCESS_TOKEN_SECRET secret
 *   BLUESKY_IDENTIFIER    secret，Bluesky handle（如 xxx.bsky.social）
 *   BLUESKY_APP_PASSWORD  secret，Bluesky App Password（不是主密码）
 *   BLUESKY_SERVICE       vars，可选，PDS 地址（默认 https://bsky.social）
 *   MASTODON_INSTANCE     secret 或 vars，实例域名（如 mastodon.social）
 *   MASTODON_TOKEN        secret，access token（需 write:statuses）
 *   MASTODON_VISIBILITY   vars，可选，public / unlisted（默认 public）
 *   MASTODON_SPOILER_TEXT vars，可选，默认 "NSFW / 成人向导航"
 *   SITE_BASE             vars，站点首页（默认 https://cr.72tool.com）
 */

const KV_DATA = 'navdata';
const KV_PUSH_HISTORY = 'push:history';
const HISTORY_MAX = 120;      // 历史保留条数
const DEDUPE_DAYS = 30;       // 同一网址多少天内不重复推

// ---------- 基础工具 ----------
function enc(s) { return new TextEncoder().encode(String(s)); }
function dec(buf) { return new TextDecoder().decode(buf); }

// RFC3986 percent-encode，OAuth 1.0a 要求（encodeURIComponent 不编码 !'()*，需补）
function pct(s) {
  return encodeURIComponent(String(s)).replace(/[!'()*]/g, function (c) {
    return '%' + c.charCodeAt(0).toString(16).toUpperCase();
  });
}
function randomHex(n) {
  var bytes = new Uint8Array(n);
  if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (var i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.prototype.map.call(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}
async function hmacSha1Base64(key, msg) {
  var k = await crypto.subtle.importKey('raw', enc(key), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  var sig = await crypto.subtle.sign('HMAC', k, enc(msg));
  var bin = '';
  var bytes = new Uint8Array(sig);
  for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

// ---------- 数据：平铺网址库 ----------
// 返回 [{ id, name, url, desc, catName, catId }]
function collectLinks(data) {
  var out = [];
  (function walk(nodes, parentName, parentId) {
    (nodes || []).forEach(function (n) {
      var catName = n.name || parentName || '';
      var catId = n.id || parentId || '';
      (n.links || []).forEach(function (l) {
        if (!l || !l.url) return;
        out.push({
          id: String(l.id || ''),
          name: String(l.name || ''),
          url: String(l.url),
          desc: String(l.desc || ''),
          catName: catName,
          catId: catId
        });
      });
      walk(n.children || [], catName, catId);
    });
  })(data, '', '');
  return out;
}

async function getHistory(env) {
  try {
    var h = await env.NAV_DATA.get(KV_PUSH_HISTORY, 'json');
    return Array.isArray(h) ? h : [];
  } catch (e) { return []; }
}
async function putHistory(env, history) {
  try {
    await env.NAV_DATA.put(KV_PUSH_HISTORY, JSON.stringify(history.slice(-HISTORY_MAX)));
  } catch (e) { /* 历史写入失败不影响推送 */ }
}

// 从候选里排除最近 DEDUPE_DAYS 推过的，随机挑 count 条
function pickItems(all, history, count) {
  var cutoff = Date.now() - DEDUPE_DAYS * 24 * 3600 * 1000;
  var recentIds = {};
  (history || []).forEach(function (h) {
    if (h && h.at && new Date(h.at).getTime() >= cutoff && h.id) recentIds[h.id] = 1;
  });
  var pool = all.filter(function (l) { return l.id && !recentIds[l.id]; });
  // 全部都在去重窗口内时，放开历史从头轮一遍
  if (!pool.length) pool = all.filter(function (l) { return l.id; });
  if (!pool.length) return [];
  // Fisher-Yates 洗牌
  for (var i = pool.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = pool[i]; pool[i] = pool[j]; pool[j] = t;
  }
  return pool.slice(0, Math.min(count, pool.length));
}

// 给网址加 UTM 追踪参数，便于统计引流效果
function withUtm(url, source) {
  try {
    var u = new URL(url);
    u.searchParams.set('utm_source', source);
    u.searchParams.set('utm_medium', 'social');
    u.searchParams.set('utm_campaign', 'nav-auto');
    return u.toString();
  } catch (e) { return url; }
}

// ---------- 文案 ----------
function buildMessage(item, platform, siteBase) {
  var base = siteBase || 'https://cr.72tool.com';
  var p = String(platform || 'telegram');
  var source = (p === 'x' || p === 'bluesky' || p === 'mastodon') ? p : 'telegram';
  var link = withUtm(item.url, source);
  var host = base.replace(/^https?:\/\//, '').replace(/\/$/, '');

  if (p === 'x') {
    // X 限 280 字符，做精简
    var xDesc = item.desc ? (' — ' + item.desc.slice(0, 60)) : '';
    var xText = '🌟 每日精选 · ' + host + '\n\n' +
      item.name + xDesc + '\n🔗 ' + link + '\n\n更多好站 → ' + base;
    if (xText.length > 280) xText = xText.slice(0, 275) + '…';
    return xText;
  }

  // Bluesky / Mastodon：短文案，避免超长
  if (p === 'bluesky' || p === 'mastodon') {
    var shortDesc = item.desc ? (' — ' + item.desc.slice(0, 70)) : '';
    var tag = p === 'bluesky' ? ' #NSFW' : ' #NSFW #导航';
    var shortText = '【' + item.name + '】' + shortDesc + '\n🔗 ' + link +
      '\n发现更多好站：' + base + tag;
    var limit = p === 'bluesky' ? 280 : 480;
    if (shortText.length > limit) shortText = shortText.slice(0, limit - 1) + '…';
    return shortText;
  }

  return '🌐 每日精选 · ' + base + '\n\n' +
    '【' + item.name + '】\n' +
    (item.desc ? item.desc + '\n' : '') +
    (item.catName ? '分类：' + item.catName + '\n' : '') +
    '🔗 ' + link + '\n\n' +
    '发现更多好站：' + base;
}

// ---------- Telegram ----------
async function sendTelegram(env, text) {
  var token = env.TELEGRAM_BOT_TOKEN;
  var chat = env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return { platform: 'telegram', ok: false, skipped: true, error: '未配置 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID' };
  try {
    var body = new URLSearchParams();
    body.set('chat_id', chat);
    body.set('text', text);
    body.set('disable_web_page_preview', 'false');
    var res = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    var data = await res.json().catch(function () { return null; });
    if (!res.ok || !data || !data.ok) {
      return { platform: 'telegram', ok: false, error: (data && data.description) || ('HTTP ' + res.status) };
    }
    return { platform: 'telegram', ok: true };
  } catch (e) {
    return { platform: 'telegram', ok: false, error: String(e && e.message ? e.message : e) };
  }
}

// ---------- X (Twitter API v2, OAuth 1.0a) ----------
async function sendX(env, text) {
  var ck = env.X_CONSUMER_KEY, cs = env.X_CONSUMER_SECRET;
  var at = env.X_ACCESS_TOKEN, ats = env.X_ACCESS_TOKEN_SECRET;
  if (!ck || !cs || !at || !ats) return { platform: 'x', ok: false, skipped: true, error: '未配置 X API OAuth 凭证' };
  var url = 'https://api.twitter.com/2/tweets';
  var oauth = {
    oauth_consumer_key: ck,
    oauth_nonce: randomHex(16),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_token: at,
    oauth_version: '1.0'
  };
  // signature base string：POST & pct(url) & pct(排序后的参数串)
  var keys = Object.keys(oauth).sort();
  var paramStr = keys.map(function (k) { return pct(k) + '=' + pct(oauth[k]); }).join('&');
  var baseStr = 'POST&' + pct(url) + '&' + pct(paramStr);
  var signingKey = pct(cs) + '&' + pct(ats);
  var sig = await hmacSha1Base64(signingKey, baseStr);
  var auth = 'OAuth ' + keys.map(function (k) {
    return pct(k) + '="' + pct(oauth[k]) + '"';
  }).join(', ') + ', oauth_signature="' + pct(sig) + '"';
  try {
    var res = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text })
    });
    var data = await res.json().catch(function () { return null; });
    if (!res.ok) {
      return { platform: 'x', ok: false, error: (data && (data.title || data.detail)) || ('HTTP ' + res.status) };
    }
    return { platform: 'x', ok: true, id: data && data.data && data.data.id };
  } catch (e) {
    return { platform: 'x', ok: false, error: String(e && e.message ? e.message : e) };
  }
}

// ---------- Bluesky (AT Protocol) ----------
// facet 的 index 用 UTF-8 字节偏移，不能直接用 JS 字符串下标
function byteIndex(text, sub) {
  var at = text.indexOf(sub);
  if (at < 0) return null;
  return {
    start: enc(text.slice(0, at)).length,
    end: enc(text.slice(0, at + sub.length)).length
  };
}
function bskyFacets(text, link) {
  var idx = byteIndex(text, link);
  if (!idx) return undefined;
  return [{
    index: { byteStart: idx.start, byteEnd: idx.end },
    features: [{ $type: 'app.bsky.richtext.facet#link', uri: link }]
  }];
}
async function sendBluesky(env, text, link) {
  var identifier = env.BLUESKY_IDENTIFIER;
  var password = env.BLUESKY_APP_PASSWORD;
  if (!identifier || !password) {
    return { platform: 'bluesky', ok: false, skipped: true, error: '未配置 BLUESKY_IDENTIFIER / BLUESKY_APP_PASSWORD' };
  }
  var service = String(env.BLUESKY_SERVICE || 'https://bsky.social').trim().replace(/\/$/, '');
  if (!/^https?:\/\//.test(service)) service = 'https://' + service;
  try {
    var sessionRes = await fetch(service + '/xrpc/com.atproto.server.createSession', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: identifier, password: password })
    });
    var session = await sessionRes.json().catch(function () { return null; });
    if (!sessionRes.ok || !session || !session.accessJwt) {
      return {
        platform: 'bluesky',
        ok: false,
        error: (session && (session.error || session.message)) || ('登录失败 HTTP ' + sessionRes.status)
      };
    }
    var record = {
      $type: 'app.bsky.feed.post',
      text: text,
      createdAt: new Date().toISOString(),
      langs: ['zh'],
      // 成人向定位：自标签 sexual（Bluesky 合法值不含 nsfw）
      labels: {
        $type: 'com.atproto.label.defs#selfLabels',
        values: [{ val: 'sexual' }]
      }
    };
    var facets = bskyFacets(text, link);
    if (facets) record.facets = facets;

    var res = await fetch(service + '/xrpc/com.atproto.repo.createRecord', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + session.accessJwt,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        repo: session.did || identifier,
        collection: 'app.bsky.feed.post',
        record: record
      })
    });
    var data = await res.json().catch(function () { return null; });
    if (!res.ok) {
      return {
        platform: 'bluesky',
        ok: false,
        error: (data && (data.error || data.message)) || ('HTTP ' + res.status)
      };
    }
    return { platform: 'bluesky', ok: true, id: data && data.uri };
  } catch (e) {
    return { platform: 'bluesky', ok: false, error: String(e && e.message ? e.message : e) };
  }
}

// ---------- Mastodon (REST API) ----------
function normalizeInstance(raw) {
  var s = String(raw || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//.test(s)) s = 'https://' + s;
  return s.replace(/\/$/, '');
}
async function sendMastodon(env, text, item) {
  var instance = normalizeInstance(env.MASTODON_INSTANCE);
  var token = env.MASTODON_TOKEN;
  if (!instance || !token) {
    return { platform: 'mastodon', ok: false, skipped: true, error: '未配置 MASTODON_INSTANCE / MASTODON_TOKEN' };
  }
  var body = new URLSearchParams();
  body.set('status', text);
  body.set('sensitive', 'true');
  body.set('spoiler_text', env.MASTODON_SPOILER_TEXT || 'NSFW / 成人向导航');
  body.set('visibility', env.MASTODON_VISIBILITY === 'unlisted' ? 'unlisted' : 'public');
  body.set('language', 'zh');
  try {
    var res = await fetch(instance + '/api/v1/statuses', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + token,
        'Content-Type': 'application/x-www-form-urlencoded',
        // 同一条网址 1 小时内重复提交会被实例忽略
        'Idempotency-Key': 'nav-' + (item && item.id ? item.id : 'x') + '-mastodon'
      },
      body: body.toString()
    });
    var data = await res.json().catch(function () { return null; });
    if (!res.ok) {
      return {
        platform: 'mastodon',
        ok: false,
        error: (data && (data.error || data.message)) || ('HTTP ' + res.status)
      };
    }
    return { platform: 'mastodon', ok: true, id: data && data.id, url: data && data.url };
  } catch (e) {
    return { platform: 'mastodon', ok: false, error: String(e && e.message ? e.message : e) };
  }
}

// 只返回是否已配置，绝不返回凭证值
function channelStatus(env) {
  return {
    telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
    x: !!(env.X_CONSUMER_KEY && env.X_CONSUMER_SECRET && env.X_ACCESS_TOKEN && env.X_ACCESS_TOKEN_SECRET),
    bluesky: !!(env.BLUESKY_IDENTIFIER && env.BLUESKY_APP_PASSWORD),
    mastodon: !!(normalizeInstance(env.MASTODON_INSTANCE) && env.MASTODON_TOKEN)
  };
}

// ---------- 主入口：定时任务调用 ----------
async function runPush(env, options) {
  options = options || {};
  var count = Math.max(1, Math.min(2, Number(options.count) || 1));
  var data = await env.NAV_DATA.get(KV_DATA, 'json');
  if (!Array.isArray(data)) return { ok: false, error: 'KV 中无网址数据', results: [] };
  var all = collectLinks(data);
  if (!all.length) return { ok: false, error: '网址库为空', results: [] };
  var history = await getHistory(env);
  var items = pickItems(all, history, count);
  if (!items.length) return { ok: false, error: '无可选网址', results: [] };

  var siteBase = env.SITE_BASE || 'https://cr.72tool.com';
  var results = [];
  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    var bskyLink = withUtm(item.url, 'bluesky');
    var txt = {
      telegram: buildMessage(item, 'telegram', siteBase),
      x: buildMessage(item, 'x', siteBase),
      bluesky: buildMessage(item, 'bluesky', siteBase),
      mastodon: buildMessage(item, 'mastodon', siteBase)
    };
    var rs = [
      await sendTelegram(env, txt.telegram),
      await sendX(env, txt.x),
      await sendBluesky(env, txt.bluesky, bskyLink),
      await sendMastodon(env, txt.mastodon, item)
    ];
    rs.forEach(function (r) {
      r.item = item.id || item.name;
      results.push(r);
    });
    // 任一已配置渠道尝试过（成功或失败）就记历史，避免反复挑同一条失败项
    var attempted = rs.some(function (r) { return !r.skipped; });
    if (attempted) {
      await putHistory(env, history.concat([{ id: item.id, at: new Date().toISOString(), name: item.name }]));
      history = await getHistory(env);
    }
  }
  var anyOk = results.some(function (r) { return r.ok; });
  var anyConfigured = results.some(function (r) { return !r.skipped; });
  return {
    ok: anyOk,
    configured: anyConfigured,
    items: items.map(function (x) { return { id: x.id, name: x.name, url: x.url }; }),
    results: results
  };
}

// ---------- 本地/测试预览：只算文案与挑选，不发请求 ----------
function buildPreview(data, history, options) {
  options = options || {};
  var all = collectLinks(data || []);
  var items = pickItems(all, history || [], Math.max(1, Math.min(2, Number(options.count) || 1)));
  var siteBase = options.siteBase || 'https://cr.72tool.com';
  return {
    total: all.length,
    items: items.map(function (item) {
      return {
        id: item.id,
        name: item.name,
        telegram: buildMessage(item, 'telegram', siteBase),
        x: buildMessage(item, 'x', siteBase),
        bluesky: buildMessage(item, 'bluesky', siteBase),
        mastodon: buildMessage(item, 'mastodon', siteBase)
      };
    })
  };
}

export { runPush, buildPreview, channelStatus, collectLinks, pickItems, buildMessage, withUtm };
