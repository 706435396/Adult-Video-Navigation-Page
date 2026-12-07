/*!
 * 统一站点组件脚本 v1
 * 提供 SiteUI.header / SiteUI.footer 渲染器、移动菜单、语言切换。
 * 内置五语文案兜底，不依赖各页面自身的 i18n 字典；
 * 渲染结果用 data-site-i18n 标记，避免被页面级 i18nApply 覆盖。
 */
(function () {
  'use strict';
  var LANGS = [
    { code: 'zh', label: '简体中文' },
    { code: 'en', label: 'English' },
    { code: 'es', label: 'Español' },
    { code: 'fr', label: 'Français' },
    { code: 'de', label: 'Deutsch' }
  ];

  var NAV_ITEMS = [
    { key: 'navHome', href: '/', match: 'home' },
    { key: 'navAll', href: '/all.html', match: 'all' },
    { key: 'navLatest', href: '/latest.html', match: 'latest' },
    { key: 'navTop', href: '/top.html', match: 'top' },
    { key: 'navBlog', href: '/blog.html', match: 'blog' },
    { key: 'navAbout', href: '/about.html', match: 'about' },
    { key: 'navFaq', href: '/faq.html', match: 'faq' },
    { key: 'navSubmit', href: '/submit.html', match: 'submit' }
  ];

  var WORDS = {
    zh: { navHome:'首页', navAll:'全部网站', navLatest:'最新收录', navTop:'热门排行', navBlog:'博客', navAbout:'关于', navFaq:'常见问题', navSubmit:'提交网址', navPrivacy:'隐私政策', navTerms:'使用条款', navDmca:'版权投诉', foot:'我的导航页', tagline:'精选网址，一屏直达', colDir:'目录', colContent:'内容', colLegal:'合规' },
    en: { navHome:'Home', navAll:'All Sites', navLatest:'Latest', navTop:'Top Rated', navBlog:'Blog', navAbout:'About', navFaq:'FAQ', navSubmit:'Submit', navPrivacy:'Privacy', navTerms:'Terms', navDmca:'DMCA', foot:'My Navigation Page', tagline:'Handpicked sites, one screen away', colDir:'Directory', colContent:'Content', colLegal:'Legal' },
    es: { navHome:'Inicio', navAll:'Todos', navLatest:'Recientes', navTop:'Mejor valorados', navBlog:'Blog', navAbout:'Acerca de', navFaq:'Preguntas', navSubmit:'Enviar', navPrivacy:'Privacidad', navTerms:'Términos', navDmca:'DMCA', foot:'Mi Página de Navegación', tagline:'Sitios seleccionados, en una pantalla', colDir:'Directorio', colContent:'Contenido', colLegal:'Legal' },
    fr: { navHome:'Accueil', navAll:'Tous les sites', navLatest:'Récents', navTop:'Les mieux notés', navBlog:'Blog', navAbout:'À propos', navFaq:'FAQ', navSubmit:'Soumettre', navPrivacy:'Confidentialité', navTerms:'Conditions', navDmca:'DMCA', foot:'Ma Page de Navigation', tagline:'Sites sélectionnés, en un écran', colDir:'Annuaire', colContent:'Contenu', colLegal:'Mentions' },
    de: { navHome:'Start', navAll:'Alle Seiten', navLatest:'Neueste', navTop:'Top bewertet', navBlog:'Blog', navAbout:'Über uns', navFaq:'FAQ', navSubmit:'Einreichen', navPrivacy:'Datenschutz', navTerms:'Nutzung', navDmca:'DMCA', foot:'Meine Navigationsseite', tagline:'Ausgewählte Seiten, ein Blick', colDir:'Verzeichnis', colContent:'Inhalt', colLegal:'Rechtliches' }
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function currentLang() {
    try {
      var m = location.search.match(/[?&]lang=([a-z]{2})/i);
      if (m && WORDS[m[1].toLowerCase()]) return m[1].toLowerCase();
      var s = localStorage.getItem('my-navpage-lang-v1');
      if (s && WORDS[s]) return s;
      var n = (navigator.language || 'zh').toLowerCase().slice(0, 2);
      return WORDS[n] ? n : 'zh';
    } catch (e) { return 'zh'; }
  }

  function t(key, lang) {
    return (WORDS[lang] && WORDS[lang][key]) || WORDS.zh[key] || key;
  }

  function langOptions(lang) {
    return LANGS.map(function (l) {
      return '<option value="' + l.code + '"' + (l.code === lang ? ' selected' : '') + '>' + esc(l.label) + '</option>';
    }).join('');
  }

  /**
   * 统一 Header
   * @param {string} active 当前页标记：home/all/latest/top/blog/about/faq/submit
   * @param {string} brand 站点名称
   */
  function header(active, brand) {
    var lang = currentLang();
    var links = NAV_ITEMS.map(function (it) {
      var on = it.match === active ? ' class="is-active"' : '';
      return '<a href="' + it.href + '"' + on + ' data-site-i18n="' + it.key + '">' + esc(t(it.key, lang)) + '</a>';
    }).join('');
    var brandText = brand || t('foot', lang);
    return '<header class="ui-header"><div class="ui-header-inner">' +
      '<a class="ui-brand" href="/"><span class="ui-brand-mark">N</span><span>' + esc(brandText) + '</span></a>' +
      '<button class="ui-menu-toggle" type="button" aria-label="Menu" aria-expanded="false">☰</button>' +
      '<nav class="ui-nav">' + links + '</nav>' +
      '<div class="ui-header-actions"><span class="ui-lang"><select aria-label="Language">' +
      langOptions(lang) + '</select></span></div>' +
      '</div></header>';
  }

  /**
   * 统一 Footer
   * @param {string} siteName 站点名称
   */
  function footer(siteName) {
    var lang = currentLang();
    var y = new Date().getFullYear();
    var cols = [
      { title: t('colDir', lang), links: [['navAll', '/all.html'], ['navLatest', '/latest.html'], ['navTop', '/top.html']] },
      { title: t('colContent', lang), links: [['navBlog', '/blog.html'], ['navAbout', '/about.html'], ['navFaq', '/faq.html']] },
      { title: t('colLegal', lang), links: [['navPrivacy', '/policy?type=privacy'], ['navTerms', '/policy?type=terms'], ['navDmca', '/policy?type=dmca']] }
    ];
    var brand = siteName || t('foot', lang);
    var html = cols.map(function (c) {
      return '<div class="ui-footer-col"><h3>' + esc(c.title) + '</h3>' +
        c.links.map(function (l) {
          return '<a href="' + l[1] + '" data-site-i18n="' + l[0] + '">' + esc(t(l[0], lang)) + '</a>';
        }).join('') + '</div>';
    }).join('');
    return '<footer class="ui-footer"><div class="ui-footer-inner">' +
      '<div class="ui-footer-cols"><div class="ui-footer-col">' +
      '<h3>' + esc(brand) + '</h3>' +
      '<span>' + esc(t('tagline', lang)) + '</span>' +
      '<span>© ' + y + '</span></div>' + html + '</div>' +
      '<div class="ui-footer-bottom"><span>© ' + y + ' ' + esc(brand) + '</span>' +
      '<span><a href="/submit.html">' + esc(t('navSubmit', lang)) + '</a> · ' +
      '<a href="/policy?type=privacy">' + esc(t('navPrivacy', lang)) + '</a></span>' +
      '</div></div></footer>';
  }

  /** 挂载：把渲染结果写入占位容器 */
  function mount(active, brand) {
    var h = document.querySelector('[data-site-header]');
    var f = document.querySelector('[data-site-footer]');
    if (h) h.innerHTML = header(active || h.getAttribute('data-site-header') || '', brand);
    if (f) f.innerHTML = footer(brand);
    bind();
  }

  /** 绑定移动菜单与语言切换 */
  function bind() {
    var toggle = document.querySelector('.ui-menu-toggle');
    var nav = document.querySelector('.ui-nav');
    if (toggle && nav) {
      toggle.addEventListener('click', function () {
        var open = nav.classList.toggle('is-open');
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        toggle.textContent = open ? '✕' : '☰';
      });
      nav.addEventListener('click', function (e) {
        if (e.target.tagName === 'A') {
          nav.classList.remove('is-open');
          toggle.setAttribute('aria-expanded', 'false');
          toggle.textContent = '☰';
        }
      });
    }
    var sel = document.querySelector('.ui-lang select');
    if (sel) {
      sel.addEventListener('change', function () {
        var v = this.value;
        try { localStorage.setItem('my-navpage-lang-v1', v); } catch (e) {}
        var u = new URL(location.href);
        u.searchParams.set('lang', v);
        location.href = u.toString();
      });
    }
  }

  window.SiteUI = { header: header, footer: footer, mount: mount, bind: bind, lang: currentLang, navItems: NAV_ITEMS, words: WORDS };

  document.addEventListener('DOMContentLoaded', function () {
    if (document.querySelector('[data-site-header]') || document.querySelector('[data-site-footer]')) {
      window.SiteUI.mount();
    }
  });
})();
