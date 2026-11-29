# -*- coding: utf-8 -*-
"""
静态站构建脚本（供 GitHub Actions 调用）
把 data/navdata.json 的后台数据注入 index.html，输出可发布到 GitHub Pages 的 _site/。

静态站没有 Python 后台，因此：
  1. 用 navdata.json 覆盖前台的 DEFAULT_DATA（发布时快照）
  2. 把 state = load() 改为 state = clone(DEFAULT_DATA)，强制以发布数据为准，
     避免访客浏览器旧的 localStorage 覆盖线上数据
  3. 保留 fetch('/api/state') 逻辑——静态站返回 404 时会静默回退，不影响展示
  4. 把仓库根目录的 CNAME 复制进 _site，保证自定义域名随每次部署保留
"""
import os
import re
import json
import shutil
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
DATA_FILE = os.path.join(BASE, "data", "navdata.json")
SRC_HTML = os.path.join(BASE, "index.html")
SITE_DIR = os.path.join(BASE, "_site")
CNAME_FILE = os.path.join(BASE, "CNAME")


def main():
    with open(DATA_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, list):
        print("ERROR: navdata.json 必须是数组", file=sys.stderr)
        sys.exit(1)

    with open(SRC_HTML, "r", encoding="utf-8") as f:
        html = f.read()

    # 1) 替换 DEFAULT_DATA（非贪婪匹配到第一个 "\n  ];"，即数组结束）
    data_js = json.dumps(data, ensure_ascii=False, indent=2)
    html, n1 = re.subn(
        r"  var DEFAULT_DATA = \[.*?\n  \];",
        "  var DEFAULT_DATA = " + data_js + ";",
        html, count=1, flags=re.S,
    )
    if n1 != 1:
        print("ERROR: 未找到 DEFAULT_DATA 定义（匹配数=%d）" % n1, file=sys.stderr)
        sys.exit(1)

    # 2) 强制前台以发布数据为准，跳过本地 localStorage 覆盖
    html, n2 = re.subn(
        r"  state = load\(\);",
        "  state = clone(DEFAULT_DATA); // 静态发布版：使用构建时注入的数据",
        html, count=1,
    )
    if n2 != 1:
        print("ERROR: 未找到 state = load() 初始化（匹配数=%d）" % n2, file=sys.stderr)
        sys.exit(1)

    os.makedirs(SITE_DIR, exist_ok=True)
    out = os.path.join(SITE_DIR, "index.html")
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)

    # 3) 复制 CNAME 到发布目录（GitHub Pages 靠它识别自定义域名，且每次部署都要带上）
    if os.path.isfile(CNAME_FILE):
        shutil.copyfile(CNAME_FILE, os.path.join(SITE_DIR, "CNAME"))
        with open(CNAME_FILE, "r", encoding="utf-8") as f:
            domain = f.read().strip()
        print("已写入 CNAME: %s" % domain)
    else:
        print("提示：仓库根目录无 CNAME 文件，本次构建不配置自定义域名")

    count = sum(len(c.get("links", [])) for c in data)
    print("构建完成：%d 个分类 / %d 个网址 -> %s" % (len(data), count, out))


if __name__ == "__main__":
    main()
