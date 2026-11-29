/* 导航页一键书签 - 内容脚本（注入页面，做 postMessage 桥接）
 * 页面通过 window.postMessage 发指令，这里转发给后台，再把结果回传页面。
 */
(function () {
  if (window.__navBookmarkBridgeReady) return;
  window.__navBookmarkBridgeReady = true;

  const TAG = '__navBookmarkBridge';

  function reply(data) {
    const msg = Object.assign({}, data);
    msg[TAG] = true;
    msg.fromExtension = true;
    window.postMessage(msg, '*');
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data[TAG] !== true || data.fromExtension) return;

    if (data.type === 'PING') {
      reply({ type: 'PONG', version: '1.0.0' });
      return;
    }
    if (data.type === 'ADD_CURRENT' || data.type === 'ADD_BATCH') {
      try {
        chrome.runtime.sendMessage({ type: data.type, payload: data.payload }, function (resp) {
          const lastErr = chrome.runtime.lastError;
          if (lastErr) {
            reply({ type: 'RESULT', requestType: data.type, ok: false, message: lastErr.message || '通信失败' });
          } else {
            reply({
              type: 'RESULT',
              requestType: data.type,
              ok: !!(resp && resp.ok),
              message: resp && resp.message ? resp.message : '操作完成',
              count: resp && resp.count ? resp.count : 0
            });
          }
        });
      } catch (err) {
        reply({ type: 'RESULT', requestType: data.type, ok: false, message: String(err) });
      }
    }
  });

  // 页面加载完成后主动广播一次就绪，页面据此立即启用按钮
  reply({ type: 'READY', version: '1.0.0' });
})();
