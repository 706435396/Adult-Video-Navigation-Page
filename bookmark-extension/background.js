/* 导航页一键书签 - 后台服务（Manifest V3 Service Worker）
 * 唯一有权限调用 chrome.bookmarks 的地方。
 * 接收 content.js 转发的消息，直接写入书签，全程无需用户确认。
 */

const ROOT_TITLE = '我的导航页';
const VERSION = '1.0.0';

// Chrome/Edge 书签栏在书签树中是根节点的第一个子节点（id 通常为 "1"，但用树结构更可靠）
async function getBarId() {
  const tree = await chrome.bookmarks.getTree();
  const roots = tree[0].children || [];
  const bar = roots.find(function (n) { return !n.url; }) || roots[0];
  return bar.id;
}

// 找同名文件夹，没有则新建
async function ensureFolder(parentId, title) {
  const children = await chrome.bookmarks.getChildren(parentId);
  const found = children.find(function (n) { return !n.url && n.title === title; });
  if (found) return found.id;
  const created = await chrome.bookmarks.create({ parentId: parentId, title: title });
  return created.id;
}

// 清空文件夹里的所有子节点（用于批量重建，保证与页面数据同步）
async function clearFolder(folderId) {
  const children = await chrome.bookmarks.getChildren(folderId);
  for (const node of children) {
    await chrome.bookmarks.removeTree(node.id);
  }
}

// ① 一键收藏当前页
async function addCurrent(payload) {
  if (!payload || !payload.url) throw new Error('缺少网址');
  const barId = await getBarId();
  const rootId = await ensureFolder(barId, ROOT_TITLE);
  const children = await chrome.bookmarks.getChildren(rootId);
  const exists = children.find(function (n) { return n.url === payload.url; });
  if (exists) return { ok: true, message: '该页已在书签中', count: 0 };
  await chrome.bookmarks.create({
    parentId: rootId,
    title: payload.title || '我的导航页',
    url: payload.url
  });
  return { ok: true, message: '已一键收藏到书签栏「' + ROOT_TITLE + '」', count: 1 };
}

// ② 按分类批量写入全部网址
async function addBatch(payload) {
  if (!payload || !Array.isArray(payload.categories)) throw new Error('缺少分类数据');
  const barId = await getBarId();
  const rootId = await ensureFolder(barId, ROOT_TITLE);
  await clearFolder(rootId); // 重建，保证与页面当前数据一致
  let count = 0;
  // 保留「本页」书签，排在文件夹最前
  if (payload.current && payload.current.url) {
    await chrome.bookmarks.create({
      parentId: rootId,
      title: payload.current.title || ROOT_TITLE,
      url: payload.current.url
    });
    count++;
  }
  for (const cat of payload.categories) {
    if (!cat || !Array.isArray(cat.links) || !cat.links.length) continue;
    const catId = await ensureFolder(rootId, cat.name || '未命名分类');
    for (const link of cat.links) {
      if (!link || !link.url) continue;
      await chrome.bookmarks.create({
        parentId: catId,
        title: link.name || link.url,
        url: link.url
      });
      count++;
    }
  }
  return {
    ok: true,
    message: '已写入 ' + count + ' 个网址，按 ' + payload.categories.length + ' 个分类整理',
    count: count
  };
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  (async function () {
    try {
      let result;
      if (msg.type === 'PING') {
        result = { ok: true, message: '扩展已就绪', version: VERSION };
      } else if (msg.type === 'ADD_CURRENT') {
        result = await addCurrent(msg.payload);
      } else if (msg.type === 'ADD_BATCH') {
        result = await addBatch(msg.payload);
      } else {
        result = { ok: false, message: '未知指令' };
      }
      sendResponse(result);
    } catch (err) {
      sendResponse({ ok: false, message: '书签写入失败：' + (err && err.message ? err.message : String(err)) });
    }
  })();
  return true; // 异步响应
});
