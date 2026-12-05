# -*- coding: utf-8 -*-
"""
静态站构建脚本（GitHub Actions / 本地 / Worker 自动发布 共用）
把 data/navdata.json 的后台数据注入 index.html，输出纯静态站到 _site/。

纯静态站特点：
  1. 用 navdata.json 覆盖前台 DEFAULT_DATA（发布时快照）
  2. 把 state = load() 改为 state = clone(DEFAULT_DATA)，强制以发布数据为准，
     避免访客浏览器旧的 localStorage 覆盖线上数据
  3. 静态站没有后端，fetch('/api/state') 返回 404 时静默回退，不影响展示
  4. 生成静态 sitemap.xml（五语言 × 所有分类路径，等价于原 Worker 的动态 sitemap）
  5. 生成 robots.txt（声明 sitemap）
  6. 复制 CNAME（GitHub Pages 兼容；CF Pages 忽略此文件）

站点根 URL 可由环境变量 SITE_BASE 指定（Worker 自动发布时传入），默认 https://cr.72tool.com
"""
import os
import re
import json
import shutil
import sys
import urllib.parse

BASE = os.path.dirname(os.path.abspath(__file__))
DATA_FILE = os.path.join(BASE, "data", "navdata.json")
SRC_HTML = os.path.join(BASE, "index.html")
SITE_DIR = os.path.join(BASE, "_site")
CNAME_FILE = os.path.join(BASE, "CNAME")
SITE_BASE = os.environ.get("SITE_BASE", "https://cr.72tool.com").rstrip("/")
LANGS = ["zh", "en", "es", "fr", "de"]


def count_links(nodes):
    total = 0
    for n in nodes or []:
        total += len(n.get("links", []))
        total += count_links(n.get("children", []))
    return total


def build_sitemap(data):
    urls = []
    for lang in LANGS:
        urls.append("  <url><loc>%s/?lang=%s</loc><changefreq>daily</changefreq><priority>1.0</priority></url>" % (SITE_BASE, lang))

    def walk(nodes, prefix):
        for node in nodes:
            cat = (prefix + "/" + node["id"]) if prefix else node["id"]
            enc = urllib.parse.quote(cat, safe="")
            for lang in LANGS:
                urls.append(
                    "  <url><loc>%s/?cat=%s&amp;lang=%s</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>"
                    % (SITE_BASE, enc, lang)
                )
            walk(node.get("children", []), cat)

    walk(data, "")
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(urls)
        + "\n</urlset>\n"
    )


ROBOTS = (
    "User-agent: *\n"
    "Allow: /\n\n"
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

    # 1) 注入 DEFAULT_DATA
    data_js = json.dumps(data, ensure_ascii=False, indent=2)
    html, n1 = re.subn(
        r"  var DEFAULT_DATA = \[.*?\n  \];",
        "  var DEFAULT_DATA = " + data_js + ";",
        html, count=1, flags=re.S,
    )
    if n1 != 1:
        print("ERROR: 未找到 DEFAULT_DATA 定义（匹配数=%d）" % n1, file=sys.stderr)
        sys.exit(1)

    # 2) 强制以发布数据为准，跳过 localStorage 覆盖
    html, n2 = re.subn(
        r"  state = load\(\);",
        "  state = clone(DEFAULT_DATA); // 静态发布版：使用构建时注入的数据",
        html, count=1,
    )
    if n2 != 1:
        print("ERROR: 未找到 state = load() 初始化（匹配数=%d）" % n2, file=sys.stderr)
        sys.exit(1)

    os.makedirs(SITE_DIR, exist_ok=True)
    with open(os.path.join(SITE_DIR, "index.html"), "w", encoding="utf-8") as f:
        f.write(html)
    with open(os.path.join(SITE_DIR, "sitemap.xml"), "w", encoding="utf-8") as f:
        f.write(build_sitemap(data))
    with open(os.path.join(SITE_DIR, "robots.txt"), "w", encoding="utf-8") as f:
        f.write(ROBOTS)

    if os.path.isfile(CNAME_FILE):
        shutil.copyfile(CNAME_FILE, os.path.join(SITE_DIR, "CNAME"))

    print("构建完成：%d 个分类 / %d 个网址 / %d 条 sitemap -> %s" % (
        len(data), count_links(data), len(LANGS) * (1 + len(data)), SITE_DIR))


if __name__ == "__main__":
    main()
