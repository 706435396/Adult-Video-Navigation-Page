import io, os

base = os.path.dirname(os.path.abspath(__file__))

POSTS_JS = r"""
var POSTS = [
  { slug:'nav-guide', emoji:'🧭', color:'linear-gradient(135deg,#5b7cff,#7b5cf0)', date:'2026-12-01',
    title:{ zh:'导航页使用指南：一屏找到你要的网站', en:'Nav Page Guide: Find Sites in One Screen' },
    desc:{ zh:'从分类浏览到快速搜索，几步上手这个导航页，把常用网站收进一屏。', en:'From category browsing to instant search — get started in a few steps and keep your favorite sites one screen away.' },
    tags:['指南','效率'],
    content:{
      zh:'<h2>快速开始</h2><p>打开首页后，顶部是分类标签，点一下就能切到对应分类。搜索框支持名称、描述和网址匹配，按 <code>/</code> 可以直接聚焦。</p><h2>收藏与分享</h2><p>点「收藏本页」可以把导航页加到浏览器书签；每个网站都有自己的详情页，点详情页里的「复制详情页链接」就能把这一条分享出去。</p><h2>多语言</h2><p>右上角切换语言后，分类、描述与文章内容会一起切换，语言偏好会记住，下次打开仍然生效。</p>',
      en:'<h2>Quick start</h2><p>Category tabs sit at the top — tap one to jump. The search box matches names, descriptions and URLs; press <code>/</code> to focus it instantly.</p><h2>Bookmarks and sharing</h2><p>Use “Bookmark this page” to save the directory. Every link has its own detail page — copy its link to share a single entry.</p><h2>Languages</h2><p>Switching language updates categories, descriptions and articles. Your preference is remembered for next time.</p>'
    } },
  { slug:'bookmark-tips', emoji:'🔖', color:'linear-gradient(135deg,#f0936b,#e9644b)', date:'2026-11-24',
    title:{ zh:'书签管理技巧：让收藏夹不再混乱', en:'Bookmark Tips: Keep Your Collections Tidy' },
    desc:{ zh:'按场景建文件夹、定期清理、用好快捷键，收藏夹也能很清爽。', en:'Folders by scenario, regular cleanup and a few shortcuts can keep your bookmarks tidy.' },
    tags:['效率','书签'],
    content:{
      zh:'<h2>按场景而不是按字母</h2><p>把「工作」「学习」「娱乐」分开，比按字母排序更容易找到。导航页的分类标签就是同样的思路。</p><h2>定期清理</h2><p>每月花五分钟删掉不再访问的链接，收藏夹才不会变成垃圾场。导航页里可以直接编辑或删除网址。</p><h2>快捷键</h2><p>桌面端按 <code>Ctrl+D</code>（Mac 是 <code>⌘D</code>）可以快速收藏当前页面。</p>',
      en:'<h2>By scenario, not alphabet</h2><p>Splitting work, study and entertainment is easier to scan than alphabetical order. Category tabs follow the same idea.</p><h2>Clean regularly</h2><p>Five minutes a month to remove dead links keeps things usable. In the directory you can edit or delete entries directly.</p><h2>Shortcuts</h2><p>Press <code>Ctrl+D</code> (<code>⌘D</code> on Mac) to bookmark the current page.</p>'
    } },
  { slug:'ai-tools', emoji:'🤖', color:'linear-gradient(135deg,#6f7bf7,#9a5cf0)', date:'2026-11-18',
    title:{ zh:'值得收藏的 AI 工具清单', en:'AI Tools Worth Bookmarking' },
    desc:{ zh:'写作、绘图、编程三类 AI 工具，按用途挑几个放进导航页。', en:'Writing, image and coding tools — pick a few by purpose and pin them to your directory.' },
    tags:['AI','工具'],
    content:{
      zh:'<h2>写作类</h2><p>适合润色、改写和提纲生成。把常用的一个放进导航页，比每次翻搜索结果快得多。</p><h2>绘图类</h2><p>文生图工具更新很快，建议只留一到两个自己顺手的，避免收藏一堆用不上的链接。</p><h2>编程类</h2><p>代码补全与解释工具能省不少时间。同样建议按语言或场景分类，而不是一股脑堆在「AI」里。</p>',
      en:'<h2>Writing</h2><p>Good for polishing, rewriting and outlining. Pin one favorite to your directory instead of searching every time.</p><h2>Images</h2><p>Text-to-image tools change fast. Keep one or two you actually use rather than hoarding links.</p><h2>Coding</h2><p>Completion and explanation tools save real time. Group them by language or scenario, not just “AI”.</p>'
    } },
  { slug:'privacy-habits', emoji:'🛡️', color:'linear-gradient(135deg,#43b8a0,#2d8f8a)', date:'2026-11-10',
    title:{ zh:'几个简单的隐私上网习惯', en:'A Few Simple Privacy Habits' },
    desc:{ zh:'不装多余扩展、定期清理站点数据、慎用公共网络，几件事就够。', en:'Fewer extensions, occasional data cleanup and care on public networks go a long way.' },
    tags:['隐私','安全'],
    content:{
      zh:'<h2>扩展越少越好</h2><p>每装一个扩展就多一层权限，只保留确实需要的。</p><h2>定期清理站点数据</h2><p>浏览器里保存的语言偏好、收藏状态都在本机，清除站点数据即可重置。</p><h2>公共网络</h2><p>在公共 Wi-Fi 下尽量避免登录重要账号，必要时使用可信的网络通道。</p>',
      en:'<h2>Fewer extensions</h2><p>Each extension adds permissions. Keep only what you actually need.</p><h2>Clean site data</h2><p>Language and bookmark state live in your browser. Clearing site data resets them.</p><h2>Public networks</h2><p>Avoid signing in to important accounts on public Wi-Fi; use a trusted connection when needed.</p>'
    } }
];
"""

COMMON_CSS = r"""
  :root { --bg:#f5f7fb; --surface:#fff; --border:#e7ebf2; --text:#172033; --muted:#6b7688; --accent:#4f6ef7; --accent-soft:#eef2ff; --radius:14px; --shadow:0 10px 28px rgba(28,45,90,.06); }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif; line-height:1.75; }
  a { color:inherit; text-decoration:none; }
  .site-nav { position:sticky; top:0; z-index:20; background:rgba(255,255,255,.94); backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px); border-bottom:1px solid var(--border); }
  .nav-inner { max-width:1100px; margin:0 auto; padding:11px 20px; display:flex; align-items:center; gap:16px; }
  .brand { display:flex; align-items:center; gap:9px; font-weight:800; font-size:15px; white-space:nowrap; }
  .brand-mark { width:30px; height:30px; border-radius:9px; background:linear-gradient(135deg,#5b7cff,#7b5cf0); color:#fff; display:grid; place-items:center; font-size:14px; }
  .nav-links { display:flex; gap:4px; margin-left:auto; flex-wrap:wrap; }
  .nav-links a { font-size:13px; padding:6px 11px; border-radius:9px; color:var(--muted); white-space:nowrap; }
  .nav-links a.on, .nav-links a:hover { background:var(--accent-soft); color:var(--accent); }
  .nav-lang select { padding:6px 10px; border:1px solid var(--border); border-radius:9px; background:var(--surface); color:var(--text); font-size:12px; }
  .page { max-width:1100px; margin:0 auto; padding:30px 20px 64px; }
  .page-head { margin-bottom:24px; }
  .page-head h1 { font-size:28px; margin:0 0 6px; letter-spacing:-.4px; }
  .page-head p { margin:0; color:var(--muted); font-size:14px; }
  .site-foot { max-width:1100px; margin:0 auto; padding:0 20px 44px; color:var(--muted); font-size:12px; text-align:center; }
  .site-foot a { color:var(--accent); margin:0 6px; }
  .grid-posts { display:grid; grid-template-columns:repeat(auto-fill,minmax(280px,1fr)); gap:16px; }
  .post-card { background:var(--surface); border:1px solid var(--border); border-radius:var(--radius); overflow:hidden; box-shadow:var(--shadow); transition:.2s cubic-bezier(.2,.7,.3,1); display:block; }
  .post-card:hover { transform:translateY(-3px); box-shadow:0 16px 34px rgba(28,45,90,.11); }
  .post-cover { height:118px; display:grid; place-items:center; font-size:42px; color:#fff; }
  .post-card-body { padding:16px 17px 17px; }
  .post-card h2 { font-size:16px; margin:0 0 8px; line-height:1.5; }
  .post-card p { font-size:13px; color:var(--muted); margin:0; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
  .post-meta { font-size:11px; color:#9aa5b8; margin-top:13px; display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
  .tag { font-size:10px; padding:2px 8px; border-radius:999px; background:var(--accent-soft); color:var(--accent); }
  .post-layout { display:grid; grid-template-columns:minmax(0,1fr) 250px; gap:24px; align-items:start; }
  .post-main { background:var(--surface); border:1px solid var(--border); border-radius:var(--radius); padding:30px 34px; box-shadow:var(--shadow); min-width:0; }
  .post-main > a.back { font-size:13px; color:var(--accent); }
  .post-main h1 { font-size:27px; margin:16px 0 8px; line-height:1.4; }
  .post-content { font-size:15px; color:#39445a; }
  .post-content h2 { font-size:18px; margin:26px 0 8px; color:var(--text); }
  .post-content p { margin:0 0 14px; }
  .post-content code { background:var(--accent-soft); color:var(--accent); padding:1px 5px; border-radius:5px; font-size:13px; }
  .post-aside { display:flex; flex-direction:column; gap:12px; }
  .aside-block { background:var(--surface); border:1px solid var(--border); border-radius:13px; padding:15px; }
  .aside-block h3 { margin:0 0 10px; font-size:13px; color:var(--muted); font-weight:600; }
  .aside-link { display:block; width:100%; text-align:left; background:none; border:0; border-bottom:1px solid var(--border); padding:7px 0; font-size:12px; color:var(--text); cursor:pointer; line-height:1.5; }
  .aside-link:last-child { border-bottom:0; }
  .aside-link:hover { color:var(--accent); }
  .aside-btn { width:100%; padding:8px 12px; border:1px solid var(--border); border-radius:9px; background:#fafbff; color:var(--accent); font-size:12px; cursor:pointer; }
  .faq-item { background:var(--surface); border:1px solid var(--border); border-radius:12px; margin-bottom:10px; padding:0 16px; }
  .faq-item summary { cursor:pointer; padding:14px 0; font-size:15px; font-weight:600; list-style:none; }
  .faq-item summary::-webkit-details-marker { display:none; }
  .faq-item summary::after { content:'+'; float:right; color:var(--accent); font-weight:700; }
  .faq-item[open] summary::after { content:'−'; }
  .faq-item p { margin:0 0 14px; font-size:14px; color:#39445a; }
  .about-sec { display:grid; grid-template-columns:220px minmax(0,1fr); gap:24px; align-items:center; background:var(--surface); border:1px solid var(--border); border-radius:var(--radius); padding:24px; margin-bottom:16px; box-shadow:var(--shadow); }
  .about-sec:nth-child(even) { grid-template-columns:minmax(0,1fr) 220px; }
  .about-sec:nth-child(even) .about-pic { order:2; }
  .about-pic { height:150px; border-radius:13px; display:grid; place-items:center; font-size:52px; color:#fff; }
  .about-sec h2 { margin:0 0 8px; font-size:19px; }
  .about-sec p { margin:0; font-size:14px; color:#39445a; }
  @media (max-width:640px) {
    .nav-inner { flex-wrap:wrap; padding:10px 14px; gap:8px; }
    .nav-links { width:100%; margin-left:0; flex-wrap:nowrap; overflow-x:auto; }
    .page { padding:22px 14px 52px; }
    .page-head h1 { font-size:23px; }
    .grid-posts { grid-template-columns:1fr; }
    .post-layout { grid-template-columns:1fr; gap:14px; }
    .post-main { padding:22px 18px; }
    .post-main h1 { font-size:21px; }
    .post-content { font-size:14px; }
    .post-aside { order:2; }
    .about-sec, .about-sec:nth-child(even) { grid-template-columns:1fr; gap:14px; padding:18px; }
    .about-sec:nth-child(even) .about-pic { order:0; }
    .about-pic { height:120px; font-size:42px; }
  }
"""

COMMON_JS = r"""
(function () {
  'use strict';
  var LANGS = ['zh','en','es','fr','de'];
  var UI = {
    zh:{navHome:'首页',navBlog:'博客',navAbout:'关于',navFaq:'常见问题',blogTitle:'博客',blogDesc:'导航技巧、工具推荐与使用指南。',readMore:'阅读全文',toc:'目录',related:'相关推荐',share:'分享',copyLink:'复制链接',copied:'链接已复制',backBlog:'← 返回博客',lang:'语言',foot:'© 2026 我的导航页'},
    en:{navHome:'Home',navBlog:'Blog',navAbout:'About',navFaq:'FAQ',blogTitle:'Blog',blogDesc:'Navigation tips, tool picks and how-tos.',readMore:'Read more',toc:'Contents',related:'Related',share:'Share',copyLink:'Copy link',copied:'Link copied',backBlog:'← Back to blog',lang:'Language',foot:'© 2026 My Navigation Page'},
    es:{navHome:'Inicio',navBlog:'Blog',navAbout:'Acerca de',navFaq:'Preguntas',blogTitle:'Blog',blogDesc:'Consejos de navegación, herramientas y guías.',readMore:'Leer más',toc:'Contenido',related:'Relacionados',share:'Compartir',copyLink:'Copiar enlace',copied:'Enlace copiado',backBlog:'← Volver al blog',lang:'Idioma',foot:'© 2026 Mi página de navegación'},
    fr:{navHome:'Accueil',navBlog:'Blog',navAbout:'À propos',navFaq:'FAQ',blogTitle:'Blog',blogDesc:'Conseils de navigation, outils et guides.',readMore:'Lire la suite',toc:'Sommaire',related:'Liés',share:'Partager',copyLink:'Copier le lien',copied:'Lien copié',backBlog:'← Retour au blog',lang:'Langue',foot:'© 2026 Ma page de navigation'},
    de:{navHome:'Start',navBlog:'Blog',navAbout:'Über uns',navFaq:'FAQ',blogTitle:'Blog',blogDesc:'Navigationstipps, Tools und Anleitungen.',readMore:'Weiterlesen',toc:'Inhalt',related:'Verwandt',share:'Teilen',copyLink:'Link kopieren',copied:'Link kopiert',backBlog:'← Zum Blog',lang:'Sprache',foot:'© 2026 Meine Navigationsseite'}
  };
  function getLang() {
    var m = location.search.match(/[?&]lang=([a-z]{2})/i);
    if (m && LANGS.indexOf(m[1].toLowerCase()) > -1) return m[1].toLowerCase();
    try { var s = localStorage.getItem('my-navpage-lang-v1'); if (s && LANGS.indexOf(s) > -1) return s; } catch (e) {}
    var n = (navigator.language || 'zh').toLowerCase().slice(0, 2);
    return LANGS.indexOf(n) > -1 ? n : 'en';
  }
  var lang = getLang();
  window.navLang = function () { return lang; };
  window.navT = function (k) { return (UI[lang] && UI[lang][k]) || UI.zh[k] || k; };
  window.navText = function (obj) { return (obj && (obj[lang] || obj.en || obj.zh)) || ''; };
  var TAG_I18N = {'指南':'Guide','效率':'Productivity','书签':'Bookmarks','AI':'AI','工具':'Tools','隐私':'Privacy','安全':'Security'};
  window.navTag = function (t) { return lang === 'zh' ? t : (TAG_I18N[t] || t); };
  window.navSetLang = function (v) {
    if (LANGS.indexOf(v) < 0) return;
    lang = v;
    try { localStorage.setItem('my-navpage-lang-v1', v); } catch (e) {}
    var u = new URL(location.href); u.searchParams.set('lang', v);
    history.replaceState(null, '', u.toString());
    applyUI();
    if (typeof window.renderPage === 'function') window.renderPage();
  };
  function applyUI() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n]'), function (el) {
      var v = window.navT(el.getAttribute('data-i18n'));
      if (el.textContent !== v) el.textContent = v;
    });
    var sel = document.getElementById('langSel');
    if (sel) sel.value = lang;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  }
  document.addEventListener('DOMContentLoaded', function () {
    var sel = document.getElementById('langSel');
    if (sel) sel.addEventListener('change', function () { window.navSetLang(this.value); });
    applyUI();
    if (typeof window.renderPage === 'function') window.renderPage();
  });
})();
"""

def nav_html(active):
    def cls(key):
        return ' class="on"' if key == active else ''
    return """<nav class="site-nav"><div class="nav-inner">
  <a class="brand" href="/"><span class="brand-mark">N</span><span data-i18n="navHome">首页</span></a>
  <div class="nav-links">
    <a href="/blog.html"%s data-i18n="navBlog">博客</a>
    <a href="/about.html"%s data-i18n="navAbout">关于</a>
    <a href="/faq.html"%s data-i18n="navFaq">常见问题</a>
    <a href="/policy?type=privacy">Privacy</a>
  </div>
  <span class="nav-lang"><select id="langSel" aria-label="Language">
    <option value="zh">简体中文</option><option value="en">English</option><option value="es">Español</option><option value="fr">Français</option><option value="de">Deutsch</option>
  </select></span>
</div></nav>""" % (cls('blog'), cls('about'), cls('faq'))

foot_html = """<footer class="site-foot"><span data-i18n="foot">© 2026 我的导航页</span> · <a href="/">Home</a> <a href="/faq.html">FAQ</a> <a href="/policy?type=privacy">Privacy</a></footer>"""

blog_html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>Blog - My Navigation Page</title>
<meta name="description" content="Navigation tips, tool picks and how-tos.">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="canonical" href="https://cr.72tool.com/blog.html">
<style>%s</style>
</head>
<body>
%s
<main class="page">
  <div class="page-head"><h1 data-i18n="blogTitle">博客</h1><p data-i18n="blogDesc">导航技巧、工具推荐与使用指南。</p></div>
  <div class="grid-posts" id="posts"></div>
</main>
%s
<script>
%s
%s
window.renderPage = function () {
  var box = document.getElementById('posts');
  box.innerHTML = POSTS.map(function (p) {
    return '<a class="post-card" href="/post.html?slug=' + encodeURIComponent(p.slug) + '&lang=' + encodeURIComponent(navLang()) + '">' +
      '<div class="post-cover" style="background:' + p.color + '">' + p.emoji + '</div>' +
      '<div class="post-card-body"><h2>' + navText(p.title) + '</h2><p>' + navText(p.desc) + '</p>' +
      '<div class="post-meta"><span>' + p.date + '</span>' + p.tags.map(function (t) { return '<span class="tag">' + navTag(t) + '</span>'; }).join('') + '</div>' +
      '</div></a>';
  }).join('');
};
</script>
</body>
</html>
""" % (COMMON_CSS, nav_html('blog'), foot_html, POSTS_JS, COMMON_JS)

post_html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>Article - My Navigation Page</title>
<meta name="description" content="Article from My Navigation Page blog.">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="canonical" id="canonical" href="">
<style>%s</style>
</head>
<body>
%s
<main class="page">
  <article class="post-layout">
    <div class="post-main">
      <a class="back" href="/blog.html" data-i18n="backBlog">← 返回博客</a>
      <h1 id="postTitle"></h1>
      <div class="post-meta" id="postMeta"></div>
      <div class="post-content" id="postContent"></div>
    </div>
    <aside class="post-aside">
      <div class="aside-block"><h3 data-i18n="toc">目录</h3><div id="toc"></div></div>
      <div class="aside-block"><h3 data-i18n="related">相关推荐</h3><div id="related"></div></div>
      <div class="aside-block"><h3 data-i18n="share">分享</h3><button type="button" class="aside-btn" id="copyLink" data-i18n="copyLink">复制链接</button></div>
    </aside>
  </article>
</main>
%s
<script>
%s
%s
window.renderPage = function () {
  var m = location.search.match(/[?&]slug=([^&]*)/);
  var slug = m ? decodeURIComponent(m[1]) : '';
  var p = null;
  for (var i = 0; i < POSTS.length; i++) { if (POSTS[i].slug === slug) { p = POSTS[i]; break; } }
  if (!p) p = POSTS[0];
  var title = navText(p.title), body = navText(p.content);
  document.getElementById('postTitle').textContent = title;
  document.title = title + ' - ' + navT('navBlog');
  document.getElementById('canonical').href = 'https://cr.72tool.com/post.html?slug=' + encodeURIComponent(p.slug) + '&lang=' + encodeURIComponent(navLang());
  document.getElementById('postMeta').innerHTML = '<span>' + p.date + '</span>' + p.tags.map(function (t) { return '<span class="tag">' + navTag(t) + '</span>'; }).join('');
  var box = document.getElementById('postContent');
  box.innerHTML = body;
  var heads = box.querySelectorAll('h2');
  document.getElementById('toc').innerHTML = Array.prototype.map.call(heads, function (h, i) {
    h.id = 'sec' + i;
    return '<button type="button" class="aside-link" data-sec="sec' + i + '">' + h.textContent + '</button>';
  }).join('');
  var rel = POSTS.filter(function (x) { return x.slug !== p.slug; }).slice(0, 3);
  document.getElementById('related').innerHTML = rel.map(function (x) {
    return '<a class="aside-link" href="/post.html?slug=' + encodeURIComponent(x.slug) + '&lang=' + encodeURIComponent(navLang()) + '">' + navText(x.title) + '</a>';
  }).join('');
};
document.addEventListener('click', function (e) {
  var sec = e.target.closest('[data-sec]');
  if (sec) { var el = document.getElementById(sec.dataset.sec); if (el) el.scrollIntoView({behavior:'smooth'}); }
  if (e.target.closest('#copyLink')) {
    var u = location.href.split('#')[0];
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(u);
    e.target.textContent = navT('copied');
  }
});
</script>
</body>
</html>
""" % (COMMON_CSS, nav_html('blog'), foot_html, POSTS_JS, COMMON_JS)

for rel in ['blog.html', 'post.html']:
    content = blog_html if rel == 'blog.html' else post_html
    for d in [base, os.path.join(base, 'cf-worker', 'public')]:
        path = os.path.join(d, rel)
        with io.open(path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(content)
        print('WROTE', path, len(content))
