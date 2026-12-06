import io, os, re

base = os.path.dirname(os.path.abspath(__file__))

# 复用博客页里已生成的共享样式与 i18n 引擎，保证一致
blog = io.open(os.path.join(base, 'blog.html'), encoding='utf-8').read()
css = blog.split('<style>')[1].split('</style>')[0]
start = blog.index("(function () {\n  'use strict';")
end = blog.index('})();', start) + len('})();')
common_js = blog[start:end]

def nav_html(active):
    def on(k):
        return ' class="on"' if k == active else ''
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
</div></nav>""" % (on('blog'), on('about'), on('faq'))

foot = """<footer class="site-foot"><span data-i18n="foot">© 2026 我的导航页</span> · <a href="/">Home</a> <a href="/faq.html">FAQ</a> <a href="/policy?type=privacy">Privacy</a></footer>"""

SECTIONS = [
    ('🧭', 'linear-gradient(135deg,#5b7cff,#7b5cf0)',
     '一屏直达', '分类标签加即时搜索，常用网站不用翻收藏夹，打开页面就能找到。',
     'One screen away', 'Category tabs plus instant search — no more digging through bookmarks.'),
    ('🌍', 'linear-gradient(135deg,#43b8a0,#2d8f8a)',
     '五种语言', '中文、英文、西班牙文、法文和德文，切换后分类、描述与文章一起变化。',
     'Five languages', 'Chinese, English, Spanish, French and German — categories, descriptions and articles switch together.'),
    ('🔒', 'linear-gradient(135deg,#f0936b,#e9644b)',
     '隐私优先', '收藏、语言偏好与年龄确认只保存在你自己的浏览器里，不会上传到服务器。',
     'Privacy first', 'Bookmarks, language and age confirmation stay in your own browser and are never uploaded.'),
    ('📝', 'linear-gradient(135deg,#6f7bf7,#9a5cf0)',
     '持续更新', '博客分享使用技巧与工具清单；访客也可以投稿新网址，审核通过后自动发布。',
     'Always evolving', 'The blog shares tips and tool picks; visitors can submit links for review and publication.'),
]

sec_html = ''.join(
    '<section class="about-sec"><div class="about-pic" style="background:%s">%s</div>'
    '<div><h2 data-lang-zh="%s" data-lang-en="%s">%s</h2>'
    '<p data-lang-zh="%s" data-lang-en="%s">%s</p></div></section>'
    % (color, emoji, zh_t, en_t, zh_t, zh_d, en_d, zh_d)
    for emoji, color, zh_t, zh_d, en_t, en_d in SECTIONS
)

FAQS = [
    ('这是免费的吗？', '是的，导航页和博客都可以免费使用，不需要注册账号。',
     'Is it free?', 'Yes. The directory and blog are free to use and no account is required.'),
    ('如何收藏一个网址？', '点页面右上角的「收藏本页」可以把导航页加入浏览器书签；每个网站详情页也提供复制网址按钮。',
     'How do I bookmark a link?', 'Use “Bookmark this page” at the top, or copy a specific URL from a link detail page.'),
    ('可以提交新网址吗？', '可以。在后台开启投稿模式后，访客提交的新网址会进入审核队列，通过后才公开。',
     'Can I submit a link?', 'Yes. When submission mode is enabled, visitor submissions enter a review queue before going live.'),
    ('我的数据会上传吗？', '不会。收藏、语言偏好与年龄确认状态只保存在你的浏览器本地存储里。',
     'Is my data uploaded?', 'No. Bookmarks, language preference and age confirmation stay in your browser’s local storage.'),
    ('为什么有年龄验证？', '本站面向成年读者，部分分类含成人内容，首次访问需要确认已年满 18 周岁。',
     'Why the age check?', 'The site is for adults and some categories contain mature content, so a one-time 18+ confirmation is required.'),
    ('怎么切换语言？', '页面右上角的下拉框可以切换五种语言，选择会被记住。也可以通过网址里的 lang 参数指定。',
     'How do I change language?', 'Use the language selector at the top right. Your choice is remembered, and a lang URL parameter also works.'),
    ('网址打不开怎么办？', '第三方网站可能改址或下线。你可以在后台编辑该网址，或通过投稿渠道提交更新。',
     'What if a link is broken?', 'Third-party sites may move or close. You can edit the entry in the admin panel or submit an update.'),
    ('如何联系我们？', '法律页面列出了投诉与联系邮箱，也可以在博客文章下方找到站点信息。',
     'How can I contact you?', 'The legal pages list the contact and complaint email address.'),
]

faq_html = ''.join(
    '<details class="faq-item"><summary data-lang-zh="%s" data-lang-en="%s">%s</summary>'
    '<p data-lang-zh="%s" data-lang-en="%s">%s</p></details>'
    % (qz, qe, qz, az, ae, az)
    for qz, az, qe, ae in FAQS
)

LANG_JS = r"""
window.renderPage = function () {
  var lang = navLang();
  Array.prototype.forEach.call(document.querySelectorAll('[data-lang-zh]'), function (el) {
    var preferEn = lang !== 'zh';
    var v = el.getAttribute(preferEn ? 'data-lang-en' : 'data-lang-zh');
    if (v && el.textContent !== v) el.textContent = v;
  });
};
"""

about_html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>About - My Navigation Page</title>
<meta name="description" content="About My Navigation Page: categories, search, five languages and privacy.">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="canonical" href="https://cr.72tool.com/about.html">
<style>%s</style>
</head>
<body>
%s
<main class="page">
  <div class="page-head"><h1 data-i18n="navAbout">关于</h1><p data-lang-zh="一个把常用网站收进一屏的导航页。" data-lang-en="A directory that keeps your favorite sites one screen away.">一个把常用网站收进一屏的导航页。</p></div>
  %s
</main>
%s
<script>
%s
%s
</script>
</body>
</html>
""" % (css, nav_html('about'), sec_html, foot, common_js, LANG_JS)

faq_extra = '.page { max-width: 900px; }'
faq_html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>FAQ - My Navigation Page</title>
<meta name="description" content="Frequently asked questions about My Navigation Page.">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="canonical" href="https://cr.72tool.com/faq.html">
<style>%s\n%s</style>
</head>
<body>
%s
<main class="page">
  <div class="page-head"><h1 data-i18n="navFaq">常见问题</h1><p data-lang-zh="关于收藏、投稿、语言与隐私的几个常见问题。" data-lang-en="Common questions about bookmarks, submissions, languages and privacy.">关于收藏、投稿、语言与隐私的几个常见问题。</p></div>
  %s
</main>
%s
<script>
%s
%s
</script>
</body>
</html>
""" % (css, faq_extra, nav_html('faq'), faq_html, foot, common_js, LANG_JS)

for rel, content in [('about.html', about_html), ('faq.html', faq_html)]:
    for d in [base, os.path.join(base, 'cf-worker', 'public')]:
        path = os.path.join(d, rel)
        with io.open(path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(content)
        print('WROTE', path, len(content))
