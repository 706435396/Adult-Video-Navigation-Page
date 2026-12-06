# -*- coding: utf-8 -*-
"""生成 10,000+ 条网址的性能验证数据（不参与正式构建）。"""
import json, os

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "data", "navdata-perf.json")
CATS, PER = 20, 500

data = []
for i in range(CATS):
    links = []
    for j in range(PER):
        links.append({
            "id": "site-%02d-%04d" % (i, j),
            "name": "测试站点 %02d-%04d" % (i, j),
            "url": "https://example%d.com/%d" % (i, j),
            "desc": "第 %d 类第 %d 个站点，用于验证万级数据下的分片加载与分页性能。" % (i, j),
            "i18n": {"en": {"name": "Demo Site %02d-%04d" % (i, j),
                             "desc": "Demo site %d-%d for performance testing." % (i, j)}},
            "tags": (["标签%d" % (j % 12), "精选"] if j % 3 == 0 else ["标签%d" % (j % 12)]),
            "image": ("https://picsum.photos/seed/p%d/800/600" % j) if j % 5 == 0 else "",
            "cats": [("cat%02d" % ((i + 1) % CATS))] if j % 10 == 0 else [],
        })
    data.append({
        "id": "cat%02d" % i,
        "name": "分类 %02d" % i,
        "i18n": {"en": {"name": "Category %02d" % i}},
        "links": links,
        "children": [],
    })

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, "w", encoding="utf-8") as f:
    json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
print("written", OUT, "categories", len(data), "links", CATS * PER,
      "bytes", os.path.getsize(OUT))
