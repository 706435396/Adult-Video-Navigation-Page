# -*- coding: utf-8 -*-
"""
静态站构建脚本（GitHub Actions / 本地 / Worker 自动发布 共用）
把 data/navdata.json 的后台数据构建为「骨架 HTML + 按需分片」，支撑 10,000+ 网址。

性能架构：
  1. index.html 只注入「分类树骨架 + 每类前 PREVIEW 条」，不再内嵌全量数据
  2. 全量数据拆为 data/b<hash>/cat/<id>-<page>.json（每页 PAGE_SIZE 条）
  3. 每个网址单独写 data/b<hash>/site/<id>.json，详情页按 ?site=id 单独加载
  4. data/manifest.json 提供分类统计、热门标签、分片路径（短缓存）
  5. _headers 给分片 immutable 长缓存，manifest/HTML 短缓存
  6. 搜索由后台 Worker /api/search 提供（服务端查询 + 结果缓存）

可用环境变量：
  SITE_BASE        站点根 URL，默认 https://cr.72tool.com
  NAVDATA_FILE     数据文件，默认 data/navdata.json
  SITE_DIR         输出目录，默认 _site
  PLAUSIBLE_DOMAIN 无 Cookie 统计域名
"""
import os
import re
import json
import shutil
import sys
import hashlib
import urllib.parse

BASE = os.path.dirname(os.path.abspath(__file__))
DATA_FILE = os.environ.get("NAVDATA_FILE") or os.path.join(BASE, "data", "navdata.json")
SRC_HTML = os.path.join(BASE, "index.html")
SITE_DIR = os.environ.get("SITE_DIR") or os.path.join(BASE, "_site")
CNAME_FILE = os.path.join(BASE, "CNAME")
SITE_BASE = os.environ.get("SITE_BASE", "https://cr.72tool.com").rstrip("/")
PLAUSIBLE_DOMAIN = os.environ.get("PLAUSIBLE_DOMAIN", "").strip()
LANGS = ["zh", "en", "es", "fr", "de"]
POLICY_TYPES = ["privacy", "terms", "cookies", "dmca"]
POLICY_LANGS = ["zh", "en"]
EXTRA_ASSETS = ["policy.html", "blog.html", "post.html", "about.html", "faq.html", "favicon.svg", "apple-touch-icon.png", "assets/site.css", "assets/site.js"]
POST_SLUGS = ["nav-guide", "bookmark-tips", "ai-tools", "privacy-habits"]
PAGE_SIZE = 30     # 分类页每页网址数
PREVIEW = 12       # 首页每个分类预置的网址数
HOME_MODULE_SIZE = 8   # 首页「最新收录 / 热门排行榜」展示条数


# ---------- 通用 ----------
def esc(url):
    return url.replace("&", "&amp;")


def hreflangs(make_url, langs=None):
    langs = langs or LANGS
    lines = []
    for code in langs:
        tag = "zh-CN" if code == "zh" else code
        lines.append('    <xhtml:link rel="alternate" hreflang="%s" href="%s"/>'
                     % (tag, esc(make_url(code))))
    lines.append('    <xhtml:link rel="alternate" hreflang="x-default" href="%s"/>'
                 % esc(make_url(langs[0] if langs[0] != "zh" else "en")))
    return "\n".join(lines)


def url_block(loc, alts, freq, priority):
    return ("  <url>\n    <loc>%s</loc>\n%s\n    <changefreq>%s</changefreq>\n    <priority>%s</priority>\n  </url>"
            % (esc(loc), alts, freq, priority))


def count_links(nodes):
    total = 0
    for n in nodes or []:
        total += len(n.get("links", []))
        total += count_links(n.get("children", []))
    return total


def write_json(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


# ---------- 分片构建 ----------
def aggregate_for_cat(data, cat_id):
    """与前端 linksForCat 一致：宿主分类 + cats 标记的多分类共享网址。"""
    out, seen = [], set()
    def walk(nodes):
        for n in nodes:
            for l in n.get("links", []):
                cats = l.get("cats") or []
                hit = (cat_id in cats) or (n.get("id") == cat_id and not cats)
                if hit and l.get("id") and l["id"] not in seen:
                    seen.add(l["id"])
                    out.append(l)
            walk(n.get("children", []))
    walk(data)
    return out


def skeleton(data):
    """首页内嵌的骨架：保留分类树，每个分类只留前 PREVIEW 条。"""
    out = []
    for n in data:
        c = dict(n)
        c["links"] = list(n.get("links", []))[:PREVIEW]
        if n.get("children"):
            c["children"] = skeleton(n["children"])
        out.append(c)
    return out


def collect_links(data):
    """去重收集全部网址（保持源顺序），供首页模块使用。"""
    out, seen = [], set()
    def walk(nodes):
        for n in nodes:
            for l in n.get("links", []):
                lid = l.get("id")
                if lid and lid not in seen:
                    seen.add(lid)
                    out.append({"link": l, "catId": n.get("id", "")})
            walk(n.get("children", []))
    walk(data)
    return out


def link_stamp(l):
    """网址的收录时间字段（可选）；没有则按数据顺序倒序视为最新。"""
    for key in ("createdAt", "created_at", "addedAt", "added_at", "date", "time"):
        v = l.get(key)
        if v:
            return str(v)
    return ""


def link_hot(l):
    """可选的热度字段；没有则按跨分类覆盖 + 标签数排序。"""
    for key in ("clicks", "visits", "views", "hits", "rank", "popularity", "score"):
        v = l.get(key)
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            return float(v)
    return None


def home_module_items(data):
    """首页「最新收录 / 热门排行榜」数据，只写入 manifest，不增加首屏下载量。"""
    all_links = collect_links(data)
    dated = [x for x in all_links if link_stamp(x["link"])]
    if dated:
        dated.sort(key=lambda x: link_stamp(x["link"]), reverse=True)
        latest = dated + [x for x in all_links if not link_stamp(x["link"])]
    else:
        latest = all_links[::-1]

    cat_sizes = {}
    for x in all_links:
        cat_sizes[x["catId"]] = cat_sizes.get(x["catId"], 0) + 1

    def coverage(x):
        l = x["link"]
        # 无热度字段时：跨分类覆盖 > 标签数 > 所在分类规模（常用分类权重更高）
        return (len(l.get("cats") or []), len(l.get("tags") or []), cat_sizes.get(x["catId"], 0))

    if any(link_hot(x["link"]) is not None for x in all_links):
        ranked = sorted(all_links, key=lambda x: (
            link_hot(x["link"]) is not None, link_hot(x["link"]) or 0.0, coverage(x)
        ), reverse=True)
    else:
        ranked = sorted(all_links, key=coverage, reverse=True)

    def pack(items):
        out = []
        for x in items[:HOME_MODULE_SIZE]:
            item = dict(x["link"])
            item["_catId"] = x["catId"]
            out.append(item)
        return out
    return pack(latest), pack(ranked)


def build_shards(data, site_dir):
    """输出 manifest + 分类分页分片 + 单站详情分片，返回 manifest 与分片基路径。"""
    payload = json.dumps(data, ensure_ascii=False, sort_keys=True)
    build_id = hashlib.md5(payload.encode("utf-8")).hexdigest()[:10]
    base = "data/b%s/" % build_id
    shard_root = os.path.join(site_dir, base)
    os.makedirs(os.path.join(shard_root, "cat"), exist_ok=True)
    os.makedirs(os.path.join(shard_root, "site"), exist_ok=True)

    hot_freq = {}

    def walk(nodes):
        out = []
        for n in nodes:
            cat_id = n.get("id", "")
            links = aggregate_for_cat(data, cat_id)
            nm = n.get("name", "")
            for l in links:
                for t in (l.get("tags") or []):
                    t = str(t).strip()
                    if t:
                        hot_freq[t] = hot_freq.get(t, 0) + 1

            pages = (len(links) + PAGE_SIZE - 1) // PAGE_SIZE
            key = urllib.parse.quote(str(cat_id), safe="")
            for p in range(1, pages + 1):
                chunk = links[(p - 1) * PAGE_SIZE: p * PAGE_SIZE]
                write_json(os.path.join(shard_root, "cat", key + "-" + str(p) + ".json"),
                           {"id": cat_id, "page": p, "pages": pages, "total": len(links), "links": chunk})

            out.append({
                "id": cat_id,
                "name": nm,
                "i18n": n.get("i18n") or {},
                "image": n.get("image") or "",
                "count": len(links),
                "preview": links[:PREVIEW],
                "pages": pages,
                "key": key,
                "children": walk(n.get("children", [])),
            })
        return out

    cats = walk(data)

    # 每个网址一份详情（宿主分类内写一次即可）
    def write_sites(nodes):
        for n in nodes:
            for l in n.get("links", []):
                sid = urllib.parse.quote(str(l.get("id", "")), safe="")
                if not sid or sid == "None":
                    continue
                write_json(os.path.join(shard_root, "site", sid + ".json"),
                           {"link": l, "catId": n.get("id", "")})
            write_sites(n.get("children", []))
    write_sites(data)

    hot = sorted(hot_freq.items(), key=lambda kv: (-kv[1], kv[0]))[:12]
    latest, ranking = home_module_items(data)
    manifest = {
        "v": 1,
        "base": base,
        "build": build_id,
        "total": count_links(data),
        "pageSize": PAGE_SIZE,
        "preview": PREVIEW,
        "hotTags": [k for k, _ in hot],
        "latest": latest,
        "ranking": ranking,
        "cats": cats,
    }
    os.makedirs(os.path.join(site_dir, "data"), exist_ok=True)
    write_json(os.path.join(site_dir, "data", "manifest.json"), manifest)
    return manifest, build_id


HEADERS = """# 缓存规则：路径之间不重叠，避免 Cloudflare 把多条 Cache-Control 拼接成冲突值。
# CDN-Cache-Control 单独控制边缘缓存，让 HTML / manifest 也真正命中边缘。

# hash 命名的静态分片：内容永不变化，浏览器与边缘都长缓存
/data/b*/cat/*
  Cache-Control: public, max-age=31536000, immutable
  CDN-Cache-Control: public, max-age=31536000

/data/b*/site/*
  Cache-Control: public, max-age=31536000, immutable
  CDN-Cache-Control: public, max-age=31536000

# manifest 会被重新构建覆盖，只能短缓存
/data/manifest.json
  Cache-Control: public, max-age=300
  CDN-Cache-Control: public, max-age=300

# 首页：根路径与 index.html 分别声明（/index.html 规则不会匹配 /）
/
  Cache-Control: public, max-age=600
  CDN-Cache-Control: public, max-age=600

/index.html
  Cache-Control: public, max-age=600
  CDN-Cache-Control: public, max-age=600

# 其余静态 HTML（.html 会被 Pages 308 到无扩展名路径，重定向本身也可缓存）
/*.html
  Cache-Control: public, max-age=600
  CDN-Cache-Control: public, max-age=600

# Pages pretty URL 的实际内容页：/xxx.html -> /xxx，缓存规则必须命中 /xxx
/blog
  Cache-Control: public, max-age=600
  CDN-Cache-Control: public, max-age=600

/about
  Cache-Control: public, max-age=600
  CDN-Cache-Control: public, max-age=600

/faq
  Cache-Control: public, max-age=600
  CDN-Cache-Control: public, max-age=600

/post
  Cache-Control: public, max-age=600
  CDN-Cache-Control: public, max-age=600

/policy
  Cache-Control: public, max-age=600
  CDN-Cache-Control: public, max-age=600

# 资源与站点地图
/assets/*
  Cache-Control: public, max-age=3600
  CDN-Cache-Control: public, max-age=3600

/sitemap*.xml
  Cache-Control: public, max-age=3600
  CDN-Cache-Control: public, max-age=3600

/robots.txt
  Cache-Control: public, max-age=3600
  CDN-Cache-Control: public, max-age=3600

# 兜底只加安全头，不再设置 Cache-Control
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
"""


# ---------- sitemap ----------
def sitemap_blocks(data):
    urls = []
    for lang in LANGS:
        urls.append(url_block(
            SITE_BASE + "/?lang=" + lang,
            hreflangs(lambda c: SITE_BASE + "/?lang=" + c),
            "daily", "1.0"))

    for page in ["blog.html", "about.html", "faq.html"]:
        for lang in LANGS:
            urls.append(url_block(
                SITE_BASE + "/" + page + "?lang=" + lang,
                hreflangs(lambda c, page=page: SITE_BASE + "/" + page + "?lang=" + c),
                "weekly", "0.7"))

    for slug in POST_SLUGS:
        for lang in LANGS:
            urls.append(url_block(
                SITE_BASE + "/post.html?slug=" + slug + "&lang=" + lang,
                hreflangs(lambda c, slug=slug: SITE_BASE + "/post.html?slug=" + slug + "&lang=" + c),
                "weekly", "0.6"))

    for p in POLICY_TYPES:
        for lang in POLICY_LANGS:
            urls.append(url_block(
                SITE_BASE + "/policy?type=" + p + "&lang=" + lang,
                hreflangs(lambda c, p=p: SITE_BASE + "/policy?type=" + p + "&lang=" + c, POLICY_LANGS),
                "monthly", "0.3"))

    def walk(nodes, prefix):
        for node in nodes:
            cat = (prefix + "/" + node["id"]) if prefix else node["id"]
            enc = urllib.parse.quote(cat, safe="")
            for lang in LANGS:
                urls.append(url_block(
                    SITE_BASE + "/?cat=" + enc + "&lang=" + lang,
                    hreflangs(lambda c, enc=enc: SITE_BASE + "/?cat=" + enc + "&lang=" + c),
                    "weekly", "0.8"))
            for link in node.get("links", []):
                sid = urllib.parse.quote(str(link.get("id", "")), safe="")
                if not sid:
                    continue
                for lang in LANGS:
                    urls.append(url_block(
                        SITE_BASE + "/?site=" + sid + "&lang=" + lang,
                        hreflangs(lambda c, sid=sid: SITE_BASE + "/?site=" + sid + "&lang=" + c),
                        "weekly", "0.6"))
            walk(node.get("children", []), cat)

    walk(data, "")
    return urls


SITEMAP_HEAD = ('<?xml version="1.0" encoding="UTF-8"?>\n'
                '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
                'xmlns:xhtml="http://www.w3.org/1999/xhtml">\n')
SITEMAP_TAIL = "\n</urlset>\n"


def write_sitemaps(data, site_dir):
    """小站单文件；超过 1 万条时自动拆索引 + 分片，规避 Google 5 万 URL 上限。"""
    urls = sitemap_blocks(data)
    if len(urls) <= 10000:
        with open(os.path.join(site_dir, "sitemap.xml"), "w", encoding="utf-8") as f:
            f.write(SITEMAP_HEAD + "\n".join(urls) + SITEMAP_TAIL)
        return len(urls), 1

    per = 5000
    count = (len(urls) + per - 1) // per
    for i in range(count):
        chunk = urls[i * per:(i + 1) * per]
        with open(os.path.join(site_dir, "sitemap-%d.xml" % (i + 1)), "w", encoding="utf-8") as f:
            f.write(SITEMAP_HEAD + "\n".join(chunk) + SITEMAP_TAIL)
    index = ['<?xml version="1.0" encoding="UTF-8"?>',
             '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for i in range(count):
        index.append('  <sitemap><loc>%s/sitemap-%d.xml</loc></sitemap>' % (SITE_BASE, i + 1))
    index.append('</sitemapindex>')
    with open(os.path.join(site_dir, "sitemap.xml"), "w", encoding="utf-8") as f:
        f.write("\n".join(index) + "\n")
    return len(urls), count

ROBOTS = (
    "User-agent: *\n"
    "Allow: /\n\n"
    "Disallow: /admin.html\n"
    "Disallow: /api/\n\n"
    "Sitemap: %s/sitemap.xml\n" % SITE_BASE
)


def main():
    with open(DATA_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, list):
        print("ERROR: navdata.json 必须是数组", file=sys.stderr)
        sys.exit(1)

    with open(SRC_HTML, "r", encoding="utf-8") as f:
        html = f.read()

    # 1) 注入骨架（每类 PREVIEW 条），不再内嵌全量
    skel = skeleton(data)
    data_js = json.dumps(skel, ensure_ascii=False, indent=2)
    html, n1 = re.subn(
        r"  var DEFAULT_DATA = \[.*?\n[ \t]*\];",
        "  var DEFAULT_DATA = " + data_js + ";",
        html, count=1, flags=re.S,
    )
    if n1 != 1:
        print("ERROR: 未找到 DEFAULT_DATA 定义（匹配数=%d）" % n1, file=sys.stderr)
        sys.exit(1)

    # 2) 强制以发布数据为准，跳过 localStorage 覆盖
    html, n2 = re.subn(
        r"  state = load\(\);",
        "  state = clone(DEFAULT_DATA); // 静态发布版：骨架数据，全量走分片按需加载",
        html, count=1,
    )
    if n2 != 1:
        print("ERROR: 未找到 state = load() 初始化（匹配数=%d）" % n2, file=sys.stderr)
        sys.exit(1)

    # 3) 可选无 Cookie 统计
    if PLAUSIBLE_DOMAIN:
        inject = ("<script>window.__NAV_ANALYTICS__="
                  + json.dumps({"plausible": PLAUSIBLE_DOMAIN}, ensure_ascii=False)
                  + ";</script>\n")
        html = html.replace("<script type=\"application/ld+json\" id=\"ldJson\"></script>",
                            inject + "<script type=\"application/ld+json\" id=\"ldJson\"></script>", 1)

    os.makedirs(SITE_DIR, exist_ok=True)
    with open(os.path.join(SITE_DIR, "index.html"), "w", encoding="utf-8") as f:
        f.write(html)
    sitemap_total, sitemap_parts = write_sitemaps(data, SITE_DIR)
    with open(os.path.join(SITE_DIR, "robots.txt"), "w", encoding="utf-8") as f:
        f.write(ROBOTS)
    with open(os.path.join(SITE_DIR, "_headers"), "w", encoding="utf-8") as f:
        f.write(HEADERS)

    manifest, build_id = build_shards(data, SITE_DIR)

    for name in EXTRA_ASSETS:
        src = os.path.join(BASE, name)
        if os.path.isfile(src):
            dst = os.path.join(SITE_DIR, name)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copyfile(src, dst)
        else:
            print("WARN: 缺少资产 %s" % name, file=sys.stderr)
    if os.path.isfile(CNAME_FILE):
        shutil.copyfile(CNAME_FILE, os.path.join(SITE_DIR, "CNAME"))

    shard_count = sum(1 for _ in os.scandir(os.path.join(SITE_DIR, manifest["base"], "cat")))
    site_count = sum(1 for _ in os.scandir(os.path.join(SITE_DIR, manifest["base"], "site")))
    print("构建完成：%d 分类 / %d 网址 / %d sitemap URL（%d 个 sitemap 文件）" % (
        len(data), count_links(data), sitemap_total, sitemap_parts))
    print("分片：build=%s，分类分片 %d 个，单站分片 %d 个，每页 %d 条，首页每类 %d 条 -> %s" % (
        build_id, shard_count, site_count, PAGE_SIZE, PREVIEW, SITE_DIR))


if __name__ == "__main__":
    main()
