(() => {
  const $ = (id) => document.getElementById(id);
  const els = {
    status: $('status'),
    endpoint: $('endpoint'),
    connect: $('connect'),
    refresh: $('refresh'),
    auto: $('auto'),
    interval: $('interval'),
    module: $('module'),
    history: $('history'),
    clearHistory: $('clear-history'),
    meta: $('meta'),
    error: $('error'),
    summary: $('summary'),
    output: $('output'),
  };

  let socket = null;
  let nextId = 1;
  const pending = new Map();
  let timer = null;
  let lastSnapshot = null;
  let info = null;

  function setStatus(text, connected) {
    els.status.textContent = text;
    els.status.className = `badge ${connected ? 'on' : 'off'}`;
    els.refresh.disabled = !connected;
    els.history.disabled = !connected;
    els.clearHistory.disabled = !connected;
  }

  function showError(message) {
    els.error.hidden = !message;
    els.error.textContent = message || '';
  }

  function disconnect() {
    if (timer) { clearInterval(timer); timer = null; }
    if (socket) {
      socket.onclose = null;
      socket.close();
      socket = null;
    }
    for (const { reject } of pending.values()) reject(new Error('连接已关闭'));
    pending.clear();
    setStatus('未连接', false);
  }

  function connect() {
    disconnect();
    showError('');
    const url = els.endpoint.value.trim();
    if (!/^wss?:\/\//.test(url)) {
      showError('请输入 ws:// 或 wss:// 开头的地址');
      return;
    }
    setStatus('连接中…', false);
    try {
      socket = new WebSocket(url);
    } catch (e) {
      setStatus('连接失败', false);
      showError(String(e));
      return;
    }

    socket.onopen = async () => {
      setStatus('已连接', true);
      try {
        info = await rpc('DevTools.getInfo');
        els.meta.textContent = `OH-Arsenal v${info.version} · 协议 v${info.protocolVersion}`;
        await refresh();
      } catch (e) {
        showError(String(e));
      }
      syncTimer();
    };

    socket.onmessage = (event) => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.error) entry.reject(new Error(`${data.error.code}: ${data.error.message}`));
      else entry.resolve(data.result);
    };

    socket.onerror = () => showError('WebSocket 连接异常，请确认中继已启动（npm run devtools:bridge）');
    socket.onclose = () => {
      disconnect();
      showError('连接已断开');
    };
  }

  function rpc(method) {
    return new Promise((resolve, reject) => {
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        reject(new Error('尚未连接到中继'));
        return;
      }
      const id = nextId++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method }));
    });
  }

  function syncTimer() {
    if (timer) { clearInterval(timer); timer = null; }
    if (els.auto.checked && socket && socket.readyState === WebSocket.OPEN) {
      timer = setInterval(() => { refresh().catch((e) => showError(String(e))); }, Number(els.interval.value));
    }
  }

  function renderSummary(snap) {
    const modules = snap.modules || {};
    const cards = [
      ['已注册模块', (snap.registeredModules || []).length],
      ['Stores', (modules.state || []).length],
      ['Containers', modules.inject ? 1 : 0],
      ['Channels', modules.bridge ? modules.bridge.channelCount : 0],
      ['Persistors', (modules.persist || []).length],
      ['Profiler 采样', modules.profiler ? modules.profiler.totalRecords : 0],
    ];
    els.summary.innerHTML = cards
      .map(([label, value]) => `<div class="card"><div class="label">${label}</div><div class="value">${value}</div></div>`)
      .join('');
  }

  function renderOutput(value) {
    const selected = els.module.value;
    const data = selected === 'all' || !value || !value.modules
      ? value
      : { timestamp: value.timestamp, registeredModules: value.registeredModules, modules: { [selected]: value.modules[selected] } };
    els.output.textContent = JSON.stringify(data, null, 2);
  }

  async function refresh() {
    showError('');
    const snap = await rpc('DevTools.getSnapshot');
    lastSnapshot = snap;
    renderSummary(snap);
    renderOutput(snap);
  }

  els.connect.addEventListener('click', () => {
    if (socket && socket.readyState === WebSocket.OPEN) disconnect();
    else connect();
  });
  els.refresh.addEventListener('click', () => refresh().catch((e) => showError(String(e))));
  els.module.addEventListener('change', () => renderOutput(lastSnapshot));
  els.auto.addEventListener('change', syncTimer);
  els.interval.addEventListener('change', syncTimer);
  els.history.addEventListener('click', async () => {
    try { renderOutput(await rpc('DevTools.getHistory')); }
    catch (e) { showError(String(e)); }
  });
  els.clearHistory.addEventListener('click', async () => {
    try { await rpc('DevTools.clearHistory'); }
    catch (e) { showError(String(e)); }
  });
})();
