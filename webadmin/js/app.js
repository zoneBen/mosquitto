// Application entry: login flow, shell layout and page routing.

import { state, PAGES, events, refreshAll, resetState } from './store.js';
import { MqttOverWebSocket } from './mqtt-ws.js';
import { DynsecApi } from './dynsec.js';
import { escapeHtml, defaultWsAddress, translateError, $ } from './util.js';
import { toast, confirmDialog } from './ui.js';
import * as overviewPage from './pages/overview.js';
import * as usersPage from './pages/users.js';
import * as rolesPage from './pages/roles.js';
import * as groupsPage from './pages/groups.js';
import * as accessPage from './pages/access.js';
import * as systemPage from './pages/system.js';

const PAGE_MODULES = {
  overview: overviewPage,
  users: usersPage,
  roles: rolesPage,
  groups: groupsPage,
  access: accessPage,
  system: systemPage,
};

const STORAGE_WS = 'mosquitto_admin_ws_url';
const STORAGE_USER = 'mosquitto_admin_username';

const NAV_ICONS = {
  overview: '<path d="M4 13h6V4H4v9Zm10 7h6V4h-6v16ZM4 20h6v-4H4v4Zm10-10h6V4h-6v6Z"/>',
  users: '<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-4 0-7 2-7 5v1h14v-1c0-3-3-5-7-5Z"/>',
  roles: '<path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3Zm-1 13-3-3 1.4-1.4L11 12.2l4.6-4.6L17 9l-6 6Z"/>',
  groups: '<path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm6.5 1a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM9 13c-3.3 0-6 1.7-6 4v1h12v-1c0-2.3-2.7-4-6-4Zm6.5 0c-.7 0-1.4.1-2 .3 1.2 .9 2 2.2 2 3.7v1h4v-1c0-2.2-2-4-4-4Z"/>',
  access: '<path d="M12 2a7 7 0 0 0-7 7v3H4v10h16V12h-1V9a7 7 0 0 0-7-7Zm-5 7a5 5 0 0 1 10 0v3H7V9Zm5 5a2 2 0 0 1 1 3.7V20h-2v-2.3A2 2 0 0 1 12 14Z"/>',
  system: '<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm9 4-1.9-1.1.3-2.2-2.1-.7-.8-2-2 .8L14 5.2 12 4l-2 1.2-1.5 1.6-2-.8-.8 2-2.1.7.3 2.2L2 12l1.9 1.1-.3 2.2 2.1.7.8 2 2-.8L10 18.8 12 20l2-1.2 1.5-1.6 2 .8.8-2 2.1-.7-.3-2.2L21 12Z"/>',
};

function loadPrefs() {
  let ws = '';
  let username = '';
  try {
    ws = localStorage.getItem(STORAGE_WS) || '';
    username = localStorage.getItem(STORAGE_USER) || '';
  } catch (_) { /* storage may be unavailable */ }
  return { ws, username };
}

function savePrefs(wsUrl, username) {
  try {
    localStorage.setItem(STORAGE_WS, wsUrl);
    localStorage.setItem(STORAGE_USER, username);
  } catch (_) { /* ignore */ }
}

function renderLogin(message = '') {
  document.body.classList.add('is-login');
  const root = $('#app');
  const prefs = loadPrefs();
  root.innerHTML = `
    <div class="login-page">
      <div class="login-art">
        <div class="login-art-inner">
          <div class="brand-mark">
            <svg viewBox="0 0 48 48" aria-hidden="true">
              <rect x="4" y="4" width="40" height="40" rx="11" fill="url(#brandGrad)"/>
              <path d="M15 30V18l7 7 7-7v12" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
              <circle cx="34" cy="14" r="3" fill="#ffd9a8"/>
              <defs>
                <linearGradient id="brandGrad" x1="0" y1="0" x2="48" y2="48">
                  <stop stop-color="#ef7a34"/><stop offset="1" stop-color="#d94f1e"/>
                </linearGradient>
              </defs>
            </svg>
          </div>
          <h1 class="login-brand">Mosquitto 管理后台</h1>
          <p class="login-tagline">MQTT Broker 授权与访问控制中心</p>
          <ul class="login-features">
            <li><span>◆</span> 添加授权用户，按需分配角色与用户组</li>
            <li><span>◆</span> 细粒度主题权限（发布 / 订阅 / 接收 / 退订）</li>
            <li><span>◆</span> 支持 WebSocket 接入与实时权限生效</li>
            <li><span>◆</span> 适配国产化运维习惯的简洁管理界面</li>
          </ul>
          <div class="login-art-foot">Mosquitto MQTT Broker · 动态安全插件 (dynsec)</div>
        </div>
      </div>
      <div class="login-panel">
        <form class="login-card" id="login-form" autocomplete="off">
          <div class="login-card-head">
            <h2>管理员登录</h2>
            <p>使用 Broker 中具备管理权限的账号登录</p>
          </div>
          ${message ? `<div class="login-alert" role="alert">${escapeHtml(message)}</div>` : ''}
          <div class="form-row">
            <label class="form-label" for="login-ws">WebSocket 服务器地址</label>
            <input class="input" id="login-ws" type="text" spellcheck="false"
              value="${escapeHtml(prefs.ws || defaultWsAddress())}"
              placeholder="ws://127.0.0.1:9001/mqtt">
            <div class="form-hint">默认端口 9001，路径通常为 /mqtt；启用 TLS 时使用 wss://</div>
          </div>
          <div class="form-row">
            <label class="form-label" for="login-username">用户名</label>
            <input class="input" id="login-username" type="text" spellcheck="false"
              value="${escapeHtml(prefs.username || 'admin')}" placeholder="例如：admin">
          </div>
          <div class="form-row">
            <label class="form-label" for="login-password">密码</label>
            <input class="input" id="login-password" type="password" placeholder="请输入密码">
            <div class="form-hint">初始密码见安装目录下 <code>etc/initial-admin-password.txt</code></div>
          </div>
          <div class="login-status" id="login-status" aria-live="polite"></div>
          <button type="submit" class="btn btn-primary btn-block" id="login-submit">登录管理后台</button>
          <div class="login-foot">登录后将通过 WebSocket 连接 Broker，请确保网络通畅</div>
        </form>
      </div>
    </div>
  `;

  const form = $('#login-form', root);
  const submitBtn = $('#login-submit', root);
  const statusEl = $('#login-status', root);
  const setStatus = (text, kind = '') => {
    statusEl.textContent = text;
    statusEl.className = `login-status ${kind ? `login-status-${kind}` : ''}`;
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitBtn.disabled) return;
    const wsUrl = $('#login-ws', root).value.trim();
    const username = $('#login-username', root).value.trim();
    const password = $('#login-password', root).value;
    if (!wsUrl) { setStatus('请输入 WebSocket 服务器地址', 'error'); return; }
    if (!/^wss?:\/\//i.test(wsUrl)) { setStatus('地址需以 ws:// 或 wss:// 开头', 'error'); return; }
    if (!username) { setStatus('请输入用户名', 'error'); return; }
    if (!password) { setStatus('请输入密码', 'error'); return; }

    submitBtn.disabled = true;
    submitBtn.textContent = '正在连接…';
    setStatus('正在连接 Broker…');
    savePrefs(wsUrl, username);

    const mqtt = new MqttOverWebSocket(wsUrl, { username, password });
    mqtt.onStatus = (text, kind) => setStatus(text, kind === 'ok' ? 'ok' : '');

    try {
      await mqtt.connect();
      setStatus('认证成功，正在加载管理数据…');
      const api = new DynsecApi(mqtt);
      await api.init();
      state.wsUrl = wsUrl;
      state.username = username;
      state.password = password;
      state.clientId = mqtt.clientId;
      state.mqtt = mqtt;
      state.api = api;
      state.currentPage = 'overview';

      mqtt.onClose = (err) => handleConnectionLost(err);
      mqtt.onStatus = () => {};

      await refreshAll();
      renderShell();
      renderPage();
    } catch (err) {
      mqtt.disconnect();
      const messageText = translateError(err);
      setStatus(messageText, 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = '登录管理后台';
    }
  });
}

function handleConnectionLost(err) {
  if (!state.mqtt) return;
  const msg = err instanceof Error ? err.message : '与 Broker 的连接已断开';
  teardownSession();
  document.body.classList.remove('is-authenticated');
  renderLogin(`${msg}，请重新登录`);
}

function teardownSession() {
  if (state.mqtt) {
    state.mqtt.onClose = null;
    try { state.mqtt.disconnect(); } catch (_) { /* ignore */ }
  }
  state.mqtt = null;
  state.api = null;
  state.password = '';
  resetState();
}

async function logout() {
  const ok = await confirmDialog({
    title: '退出登录',
    message: '确定要退出管理后台吗？',
    confirmText: '退出登录',
    danger: false,
  });
  if (!ok) return;
  teardownSession();
  document.body.classList.remove('is-authenticated');
  renderLogin();
}

function renderShell() {
  document.body.classList.remove('is-login');
  document.body.classList.add('is-authenticated');
  const app = $('#app');
  app.innerHTML = `
    <div class="admin-shell">
      <aside class="sidebar" id="sidebar">
        <div class="sidebar-brand">
          <svg viewBox="0 0 48 48" class="sidebar-logo" aria-hidden="true">
            <rect x="4" y="4" width="40" height="40" rx="11" fill="url(#sideGrad)"/>
            <path d="M15 30V18l7 7 7-7v12" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="34" cy="14" r="3" fill="#ffd9a8"/>
            <defs>
              <linearGradient id="sideGrad" x1="0" y1="0" x2="48" y2="48">
                <stop stop-color="#f08a45"/><stop offset="1" stop-color="#dd5a24"/>
              </linearGradient>
            </defs>
          </svg>
          <div>
            <div class="sidebar-title">Mosquitto</div>
            <div class="sidebar-subtitle">管理后台</div>
          </div>
        </div>
        <nav class="sidebar-nav" aria-label="主导航">
          ${Object.entries(PAGES).map(([key, page]) => `
            <button type="button" class="nav-item" data-page="${key}">
              <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">${NAV_ICONS[page.icon] || ''}</svg>
              <span>${escapeHtml(page.title.replace('管理', ''))}</span>
            </button>
          `).join('')}
        </nav>
        <div class="sidebar-footer">
          <div class="sidebar-user">
            <div class="avatar">${escapeHtml((state.username || '?').slice(0, 1).toUpperCase())}</div>
            <div class="sidebar-user-info">
              <div class="sidebar-user-name">${escapeHtml(state.username)}</div>
              <div class="sidebar-user-role">管理员</div>
            </div>
          </div>
          <button type="button" class="nav-item nav-logout" id="logout-btn">
            <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 17l1.4-1.4L8.8 13H15v-2H8.8l2.6-2.6L10 7l-5 5 5 5Zm9-14H5a2 2 0 0 0-2 2v4h2V5h14v14H5v-4H3v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2Z"/></svg>
            <span>退出登录</span>
          </button>
        </div>
      </aside>
      <div class="main-area">
        <header class="topbar">
          <div class="topbar-left">
            <button type="button" class="mobile-menu-btn" id="mobile-menu-btn" aria-label="切换菜单">☰</button>
            <div>
              <h1 class="topbar-title" id="page-title"></h1>
              <div class="topbar-subtitle" id="page-subtitle"></div>
            </div>
          </div>
          <div class="topbar-right">
            <span class="conn-badge conn-ok"><span class="status-dot status-online"></span>已连接</span>
            <button type="button" class="btn btn-default btn-sm" id="refresh-btn">刷新数据</button>
          </div>
        </header>
        <main class="view" id="view"></main>
      </div>
    </div>
  `;

  app.querySelector('.sidebar-nav').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-page]');
    if (!button) return;
    navigate(button.dataset.page);
  });
  $('#logout-btn', app).addEventListener('click', logout);
  $('#refresh-btn', app).addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = '刷新中…';
    try {
      await refreshAll();
      await renderPage();
      toast('数据已刷新', 'success');
    } catch (err) {
      toast(translateError(err), 'error');
    } finally {
      button.disabled = false;
      button.textContent = '刷新数据';
    }
  });
  $('#mobile-menu-btn', app).addEventListener('click', () => {
    $('#sidebar', app).classList.toggle('sidebar-open');
  });
}

function handleDataGoto(event) {
  const target = event.target.closest('[data-goto]');
  if (!target || !state.api) return;
  const page = target.dataset.goto;
  if (PAGES[page]) {
    $('#sidebar')?.classList.remove('sidebar-open');
    navigate(page);
  }
}

function navigate(page) {
  if (!PAGES[page] || state.currentPage === page) return;
  state.currentPage = page;
  renderPage();
}

async function renderPage() {
  const page = PAGES[state.currentPage];
  if (!page) return;
  const titleEl = $('#page-title');
  const subtitleEl = $('#page-subtitle');
  if (titleEl) titleEl.textContent = page.title;
  if (subtitleEl) subtitleEl.textContent = page.subtitle;
  document.querySelectorAll('.sidebar-nav .nav-item').forEach((item) => {
    item.classList.toggle('is-active', item.dataset.page === state.currentPage);
  });
  const view = $('#view');
  if (!view) return;
  view.innerHTML = '<div class="page-loading"><span class="spinner"></span>正在加载…</div>';
  try {
    const module = PAGE_MODULES[state.currentPage];
    await module.render(view);
  } catch (err) {
    view.innerHTML = `<div class="panel"><div class="empty-cell">页面加载失败：${escapeHtml(translateError(err))}</div></div>`;
    toast(translateError(err), 'error');
  }
}

events.addEventListener('datachanged', () => {
  if (state.api) renderPage();
});

window.addEventListener('mosquitto:self-password-changed', () => {
  teardownSession();
  document.body.classList.remove('is-authenticated');
  renderLogin('密码已修改，请使用新密码重新登录');
});

document.addEventListener('click', handleDataGoto);
renderLogin();
