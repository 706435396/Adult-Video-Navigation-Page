# Adult-Video-Navigation-Page

一个带年龄验证门禁的网址导航页，支持本地后台统一管理网址数据。

## 功能

- **年龄验证门禁**：首次访问需确认已年满 18 岁，验证状态本地记住
- **网址导航**：分类 Tab 切换、实时搜索、`/` 快速聚焦搜索框
- **收藏夹**：系统分享调用 / `Ctrl+D` 引导 / 导出标准书签文件
- **浏览器扩展**：一键把网址写入浏览器书签（见 `bookmark-extension/`）
- **后台管理**：本地服务 + 管理页，登录后增删改分类与网址，数据落盘保存
- **手机适配**：收藏引导按 iOS / Android / 桌面自动切换

## 目录结构

| 文件 | 说明 |
|---|---|
| `index.html` | 导航页前台（双击即可打开；通过本地服务打开时为只读） |
| `admin.html` | 后台管理页（需登录） |
| `导航后台服务.py` | 本地后台服务（数据落盘 + 登录鉴权），端口 8771 |
| `启动导航后台.bat` | 双击启动后台服务 |
| `bookmark-extension/` | 浏览器书签扩展（Chrome / Edge Manifest V3） |
| `data/navdata.json` | 网址数据（服务自动创建） |
| `data/admin-config.json` | 管理员密码哈希（**已加入 .gitignore，不提交**） |

## 快速开始

1. 双击 `启动导航后台.bat` 启动服务
2. 浏览器打开 `http://127.0.0.1:8771/admin.html`，用首次启动时控制台显示的管理员密码登录
3. 在管理页增删改网址并保存
4. 打开 `http://127.0.0.1:8771/` 查看前台

也可以直接双击 `index.html`，以纯本地模式使用（数据存浏览器 localStorage）。

## 自动部署

推送到 `main` 分支后，GitHub Actions 会自动构建并发布到 GitHub Pages：

1. `build_static.py` 读取 `data/navdata.json`，把后台数据注入前台，生成 `_site/index.html`
2. 发布到 Pages，公网地址形如 `https://<用户名>.github.io/<仓库名>/`

**工作流**：本地启动后台改数据 → 提交 `data/navdata.json` → push → 自动更新线上网址。

> 注意：GitHub Pages 只托管静态前台，本地 Python 后台（管理页）不会上线。管理操作在本地完成，提交数据后由 Actions 同步到公网。

首次使用需在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。

## 安全说明

- 管理员密码以 SHA-256 加盐哈希存储，不保存明文
- 后台写操作需 token 鉴权，token 重启服务后失效
- 敏感配置已通过 `.gitignore` 排除，不会提交到仓库
