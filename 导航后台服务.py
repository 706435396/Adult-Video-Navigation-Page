# -*- coding: utf-8 -*-
"""
导航页本地后台服务（零第三方依赖，仅用标准库）
功能：
  1. 托管前台 index.html 与管理页 admin.html
  2. /api/state  读写分类/网址数据（落盘到 data/navdata.json）
  3. /api/login  登录鉴权（密码 SHA-256 加盐哈希，token 内存态）
  4. /api/password 修改管理密码

安全约定：
  - 明文密码不写死在代码里；首次启动生成随机密码打印到控制台，用户可在管理页修改
  - 配置文件只存密码哈希 + 盐，不存明文
  - 写操作必须带有效 token；读操作公开（导航数据本身公开）
"""
import os
import sys
import json
import hashlib
import secrets
import threading
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
DATA_FILE = os.path.join(DATA_DIR, "navdata.json")
CONFIG_FILE = os.path.join(DATA_DIR, "admin-config.json")
PORT = 8771

# 初始数据（与前台 DEFAULT_DATA 一致，仅首次初始化用）
INITIAL_DATA = [
    {"id": "dev", "name": "开发工具", "links": [
        {"id": "github", "name": "GitHub", "url": "https://github.com", "desc": "代码托管与协作平台"},
        {"id": "stackoverflow", "name": "Stack Overflow", "url": "https://stackoverflow.com", "desc": "程序员问答社区"},
        {"id": "mdn", "name": "MDN Web Docs", "url": "https://developer.mozilla.org/zh-CN/", "desc": "Web 技术权威文档"},
        {"id": "npm", "name": "npm", "url": "https://www.npmjs.com", "desc": "JavaScript 包管理仓库"},
        {"id": "cloudflare", "name": "Cloudflare", "url": "https://dash.cloudflare.com", "desc": "CDN、DNS 与 Workers"}
    ]},
    {"id": "ai", "name": "AI 工具", "links": [
        {"id": "chatgpt", "name": "ChatGPT", "url": "https://chatgpt.com", "desc": "通用对话大模型"},
        {"id": "zhipu", "name": "智谱 AI", "url": "https://open.bigmodel.cn", "desc": "国产大模型开放平台"},
        {"id": "hf", "name": "Hugging Face", "url": "https://huggingface.co", "desc": "开源模型与数据集社区"}
    ]},
    {"id": "design", "name": "设计资源", "links": [
        {"id": "figma", "name": "Figma", "url": "https://www.figma.com", "desc": "在线界面设计与协作"},
        {"id": "unsplash", "name": "Unsplash", "url": "https://unsplash.com", "desc": "免费高清图片素材"},
        {"id": "iconfont", "name": "iconfont", "url": "https://www.iconfont.cn", "desc": "阿里图标库"}
    ]},
    {"id": "office", "name": "效率办公", "links": [
        {"id": "docsqq", "name": "腾讯文档", "url": "https://docs.qq.com", "desc": "在线协作文档与表格"},
        {"id": "feishu", "name": "飞书", "url": "https://www.feishu.cn", "desc": "一站式协作平台"},
        {"id": "notion", "name": "Notion", "url": "https://www.notion.so", "desc": "知识库与项目管理"}
    ]}
]

_lock = threading.Lock()
_tokens = set()          # 有效 token 集合（内存态，重启失效）


def ensure_files():
    os.makedirs(DATA_DIR, exist_ok=True)
    generated_password = None
    if not os.path.exists(DATA_FILE):
        with open(DATA_FILE, "w", encoding="utf-8") as f:
            json.dump(INITIAL_DATA, f, ensure_ascii=False, indent=2)
    if not os.path.exists(CONFIG_FILE):
        generated_password = "nav" + secrets.token_hex(4)  # 纯 ascii，避免 GBK 控制台乱码
        salt = secrets.token_hex(16)
        cfg = {"salt": salt, "hash": hashlib.sha256((salt + generated_password).encode()).hexdigest()}
        with open(CONFIG_FILE, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
    return generated_password


def read_data():
    try:
        with open(DATA_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, list):
            return data
    except Exception:
        pass
    return []


def write_data(data):
    tmp = DATA_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, DATA_FILE)


def read_config():
    try:
        with open(CONFIG_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def check_password(pwd):
    cfg = read_config()
    salt = cfg.get("salt", "")
    target = cfg.get("hash", "")
    calc = hashlib.sha256((salt + str(pwd)).encode()).hexdigest()
    return secrets.compare_digest(calc, target)


def change_password(old, new):
    if not check_password(old):
        return False
    if not new or len(str(new)) < 4:
        return False
    salt = secrets.token_hex(16)
    cfg = {"salt": salt, "hash": hashlib.sha256((salt + str(new)).encode()).hexdigest()}
    with open(CONFIG_FILE, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
    return True


def valid_data(data):
    return isinstance(data, list) and all(
        isinstance(c, dict) and isinstance(c.get("id"), str)
        and isinstance(c.get("name"), str) and isinstance(c.get("links"), list)
        for c in data
    )


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write("[nav] " + (fmt % args) + "\n")

    def _send(self, obj, status=200, ctype="application/json; charset=utf-8"):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, filename):
        path = os.path.join(BASE_DIR, filename)
        if not os.path.exists(path):
            self._send({"ok": False, "error": "文件不存在: " + filename}, 404)
            return
        with open(path, "rb") as f:
            body = f.read()
        ctype = "text/html; charset=utf-8" if filename.endswith(".html") else "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return {}

    def _authed(self, data):
        token = data.get("token", "")
        with _lock:
            return token in _tokens

    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/", "/index.html"):
            self._send_file("index.html")
        elif path == "/admin.html":
            self._send_file("admin.html")
        elif path == "/api/status":
            self._send({"ok": True, "service": "nav-admin", "version": "1.0"})
        elif path == "/api/state":
            self._send({"ok": True, "data": read_data()})
        else:
            self._send({"ok": False, "error": "Not found"}, 404)

    def do_POST(self):
        path = urlparse(self.path).path
        data = self._body()
        if path == "/api/login":
            if check_password(data.get("password", "")):
                token = secrets.token_urlsafe(24)
                with _lock:
                    _tokens.add(token)
                self._send({"ok": True, "token": token})
            else:
                self._send({"ok": False, "error": "密码错误"}, 401)
        elif path == "/api/state":
            if not self._authed(data):
                self._send({"ok": False, "error": "未登录或登录已过期"}, 401)
                return
            new_data = data.get("data")
            if not valid_data(new_data):
                self._send({"ok": False, "error": "数据格式不正确"}, 400)
                return
            write_data(new_data)
            self._send({"ok": True, "saved": len(new_data)})
        elif path == "/api/password":
            if not self._authed(data):
                self._send({"ok": False, "error": "未登录或登录已过期"}, 401)
                return
            if change_password(data.get("oldPassword", ""), data.get("newPassword", "")):
                with _lock:
                    _tokens.clear()  # 改密码后所有会话失效，需重新登录
                self._send({"ok": True, "message": "密码已修改，请重新登录"})
            else:
                self._send({"ok": False, "error": "原密码错误或新密码少于 4 位"}, 400)
        else:
            self._send({"ok": False, "error": "Not found"}, 404)


def main():
    gen_pwd = ensure_files()
    print("=" * 56)
    print(" 导航页后台服务已启动")
    print(" 前台: http://127.0.0.1:%d/" % PORT)
    print(" 管理: http://127.0.0.1:%d/admin.html" % PORT)
    if gen_pwd:
        print(" 首次启动，管理员密码: " + gen_pwd)
        print(" 请登录后到管理页修改密码（密码不会明文保存）")
    else:
        print(" 管理员密码已在 data/admin-config.json 中配置（仅存哈希）")
    print(" 数据文件: data/navdata.json")
    print("=" * 56)
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")
        server.shutdown()


if __name__ == "__main__":
    main()
