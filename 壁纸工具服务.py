# -*- coding: utf-8 -*-
"""
爆款壁纸筛选工具 - 本地服务
零 GUI 依赖，仅用 Python 标准库 + requests（已安装）。

功能：
  1. 托管增强版 HTML 页面（同源，避免 CORS）
  2. /api/ai-label  代理智谱 GLM-4.5V 视觉模型，给图片打氛围/风格标签
  3. /api/browse    网页版目录浏览器（无需 tkinter）
  4. /api/classify  按标签创建文件夹并复制/移动图片
  5. /api/open-folder 在资源管理器中打开目标目录

安全约定：
  - API Key 仅随请求在内存中使用，不写磁盘、不写日志。
  - 分类默认「复制」；「移动」需前端二次确认。
  - 所有路径在服务端校验，防止越过源目录。
"""
import os
import sys
import io
import json
import base64
import string
import shutil
import webbrowser
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, unquote

try:
    import requests
except ImportError:
    print("错误：需要 requests 库，请先 pip install requests")
    sys.exit(1)

HOST = "127.0.0.1"
PORT = 8765
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
HTML_FILE = os.path.join(BASE_DIR, "壁纸筛选工具.html")
API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions"
MODEL = "glm-4.5v"

IMG_EXT = (".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".avif")
ILLEGAL = '\\/:*?"<>|'


def clean_name(name, max_len=40):
    """清理成合法的 Windows 文件夹名"""
    out = "".join(ch for ch in str(name) if ch not in ILLEGAL).strip(" .")
    return (out or "未分类")[:max_len]


def safe_join(src_root, rel):
    """把相对路径安全地拼到源目录内，防止目录穿越"""
    rel = rel.replace("/", os.sep).replace("\\", os.sep)
    parts = [p for p in rel.split(os.sep) if p not in ("", ".")]
    if any(p == ".." for p in parts):
        raise ValueError("路径越界：" + rel)
    root = os.path.abspath(src_root)
    target = os.path.abspath(os.path.join(root, *parts))
    if not (target == root or target.startswith(root + os.sep)):
        raise ValueError("路径越界：" + rel)
    return target


def list_drives():
    drives = []
    for c in string.ascii_uppercase:
        d = c + ":\\"
        if os.path.exists(d):
            drives.append(d)
    return drives


def browse(path):
    """网页版目录浏览：返回当前路径、父目录、子目录、图片文件"""
    if not path or path == "/":
        return {"path": "", "parent": None, "dirs": [{"name": d, "path": d} for d in list_drives()], "files": []}
    path = os.path.abspath(path)
    if not os.path.isdir(path):
        return {"error": "目录不存在：" + path}
    parent = os.path.dirname(path)
    if parent == path:
        parent = ""
    dirs, files = [], []
    try:
        for name in os.listdir(path):
            full = os.path.join(path, name)
            if os.path.isdir(full):
                if name.startswith("."):
                    continue
                dirs.append({"name": name, "path": full})
            elif name.lower().endswith(IMG_EXT):
                files.append({"name": name, "size": os.path.getsize(full)})
    except PermissionError:
        return {"error": "无权限访问：" + path}
    dirs.sort(key=lambda x: x["name"])
    files.sort(key=lambda x: x["name"])
    return {"path": path, "parent": parent, "dirs": dirs, "files": files}


def scan_dir(path):
    """扫描目录（含子目录）返回图片相对路径"""
    path = os.path.abspath(path)
    if not os.path.isdir(path):
        return {"error": "目录不存在：" + path}
    out = []
    for root, dirs, files in os.walk(path):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for name in files:
            if name.lower().endswith(IMG_EXT):
                full = os.path.join(root, name)
                rel = os.path.relpath(full, path)
                try:
                    size = os.path.getsize(full)
                except OSError:
                    size = 0
                out.append({"rel": rel, "name": name, "size": size})
    out.sort(key=lambda x: x["rel"].lower())
    return {"files": out, "total": len(out)}


def ai_labels(images, api_key, style_hint="", model=None):
    """批量调用智谱视觉模型打标签。images: [{id, b64(dataURL或纯base64)}]"""
    if not api_key:
        return {"error": "未填写 API Key"}
    model = model or MODEL
    results = {}
    prompt = (
        "你是一位资深壁纸内容运营。分析这张图片，判断它作为手机/电脑壁纸的风格和氛围。"
        "只输出一个 JSON 对象，不要任何解释文字、不要 markdown 代码块，格式如下：\n"
        '{"style":"风格标签(2-4字,如 极简/赛博朋克/自然风光/动漫/暗黑/复古/科技感/清新/治愈系)",'
        '"mood":"氛围标签(2-4字,如 宁静/震撼/孤独/浪漫/热血/温馨/神秘)",'
        '"subject":"主体(如 山水/城市/人物/抽象/动物/建筑)",'
        '"tags":["关键词1","关键词2","关键词3"],'
        '"suitable":"phone|desktop|both"}'
    )
    if style_hint:
        prompt += "\n额外要求：" + style_hint

    session = requests.Session()
    for item in images:
        b64 = item.get("b64", "")
        if "," in b64:
            b64 = b64.split(",", 1)[1]
        payload = {
            "model": model,
            "messages": [{
                "role": "user",
                "content": [
                    {"type": "image_url", "image_url": {"url": b64}},
                    {"type": "text", "text": prompt}
                ]
            }]
        }
        headers = {
            "Authorization": "Bearer " + api_key,
            "Content-Type": "application/json"
        }
        ok, last_err = False, ""
        for attempt in range(3):
            try:
                resp = session.post(API_URL, headers=headers, json=payload, timeout=60)
                if resp.status_code == 200:
                    data = resp.json()
                    text = data["choices"][0]["message"]["content"]
                    text = text.strip()
                    if text.startswith("```"):
                        text = text.strip("`")
                        if text.lower().startswith("json"):
                            text = text[4:].strip()
                    obj = json.loads(text)
                    results[item["id"]] = {
                        "style": clean_name(obj.get("style", "未分类")),
                        "mood": clean_name(obj.get("mood", "未分类")),
                        "subject": clean_name(obj.get("subject", "")),
                        "tags": [clean_name(t) for t in obj.get("tags", []) if t][:5],
                        "suitable": obj.get("suitable", "both")
                    }
                    ok = True
                    break
                else:
                    last_err = "HTTP %s: %s" % (resp.status_code, resp.text[:200])
                    if resp.status_code in (401, 403):
                        break
            except Exception as e:
                last_err = str(e)
        if not ok:
            results[item["id"]] = {"error": last_err or "识别失败"}
    return {"labels": results}


def classify(source_dir, target_dir, items, mode, conflict):
    """按标签建文件夹并复制/移动。items: [{rel, folder}]"""
    source_dir = os.path.abspath(source_dir)
    target_dir = os.path.abspath(target_dir)
    if not os.path.isdir(source_dir):
        return {"error": "源目录不存在：" + source_dir}
    try:
        os.makedirs(target_dir, exist_ok=True)
    except Exception as e:
        return {"error": "无法创建目标目录：" + str(e)}

    moved, skipped, errors, folders = [], [], [], set()
    for it in items:
        rel = it.get("rel", "")
        folder = clean_name(it.get("folder", "未分类"))
        try:
            src = safe_join(source_dir, rel)
        except ValueError as e:
            errors.append({"rel": rel, "error": str(e)})
            continue
        if not os.path.isfile(src):
            errors.append({"rel": rel, "error": "源文件不存在"})
            continue
        dst_dir = os.path.join(target_dir, folder)
        try:
            os.makedirs(dst_dir, exist_ok=True)
            folders.add(folder)
        except Exception as e:
            errors.append({"rel": rel, "error": "建文件夹失败：" + str(e)})
            continue
        name = os.path.basename(src)
        dst = os.path.join(dst_dir, name)
        if os.path.exists(dst):
            if conflict == "skip":
                skipped.append({"rel": rel, "folder": folder, "reason": "目标已存在"})
                continue
            elif conflict == "rename":
                stem, ext = os.path.splitext(name)
                i = 2
                while os.path.exists(dst):
                    dst = os.path.join(dst_dir, "%s_%d%s" % (stem, i, ext))
                    i += 1
        try:
            if mode == "move":
                shutil.move(src, dst)
            else:
                shutil.copy2(src, dst)
            moved.append({"rel": rel, "folder": folder, "to": dst})
        except Exception as e:
            errors.append({"rel": rel, "error": str(e)})

    return {
        "mode": mode,
        "moved": len(moved),
        "skipped": len(skipped),
        "errors": errors[:50],
        "errorCount": len(errors),
        "folders": sorted(folders),
        "targetDir": target_dir,
        "details": moved[:200]
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # 不记录请求体，避免 API Key 或路径落入日志
        pass

    def _send(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            raw = self.rfile.read(length)
            return json.loads(raw.decode("utf-8"))
        except Exception as e:
            return {"__error__": str(e)}

    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/", "/index.html"):
            if not os.path.isfile(HTML_FILE):
                self.send_error(500, "找不到 壁纸筛选工具.html")
                return
            with open(HTML_FILE, "rb") as f:
                body = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif path == "/api/status":
            self._send({"ok": True, "service": "wallpaper-tool", "version": "1.1"})
        else:
            self.send_error(404)

    def do_POST(self):
        path = urlparse(self.path).path
        data = self._read_json()
        if "__error__" in data:
            self._send({"error": "请求解析失败：" + data["__error__"]}, 400)
            return
        try:
            if path == "/api/ai-label":
                self._send(ai_labels(data.get("images", []), data.get("apiKey", ""), data.get("hint", ""), data.get("model")))
            elif path == "/api/browse":
                self._send(browse(data.get("path", "")))
            elif path == "/api/scan":
                self._send(scan_dir(data.get("path", "")))
            elif path == "/api/classify":
                self._send(classify(
                    data.get("sourceDir", ""),
                    data.get("targetDir", ""),
                    data.get("items", []),
                    data.get("mode", "copy"),
                    data.get("conflict", "skip")
                ))
            elif path == "/api/open-folder":
                p = data.get("path", "")
                if p and os.path.isdir(p):
                    os.startfile(p)
                    self._send({"ok": True})
                else:
                    self._send({"error": "目录不存在"})
            else:
                self.send_error(404)
        except Exception as e:
            self._send({"error": "服务异常：" + str(e)}, 500)


def main():
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    url = "http://%s:%d/" % (HOST, PORT)
    print("=" * 56)
    print("爆款壁纸筛选工具 - 本地服务已启动")
    print("访问地址：" + url)
    print("API Key 只在页面输入，仅内存中转，不会保存到磁盘")
    print("按 Ctrl+C 停止服务")
    print("=" * 56)
    if "--no-browser" not in sys.argv:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")
        srv.shutdown()


if __name__ == "__main__":
    main()
