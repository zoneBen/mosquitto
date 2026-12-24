// Broker overview dashboard.

import { state } from '../store.js';
import { escapeHtml, formatNumber, APP_VERSION } from '../util.js';

const PROTOCOL_LABELS = {
  mqtt: 'MQTT',
  websockets: 'WebSocket',
  'mqtt-sn': 'MQTT-SN',
  httpapi: 'HTTP API',
};

function countOnlineConnections() {
  return (state.data.clients || []).reduce((sum, c) => sum + ((c.connections || []).length), 0);
}

function renderListeners() {
  const listeners = state.http.listeners || [];
  if (!listeners.length) {
    return '<div class="empty-hint">未能获取监听端口信息（请确认管理员角色具有接收权限 #）</div>';
  }
  return `
    <div class="listener-grid">
      ${listeners.map((l) => `
        <div class="listener-card">
          <div class="listener-proto">${escapeHtml(PROTOCOL_LABELS[l.protocol] || l.protocol || '未知')}</div>
          <div class="listener-addr">${l.path ? escapeHtml(l.path) : `端口 ${escapeHtml(l.port)}`}</div>
          <div class="listener-tags">
            ${l.tls ? '<span class="badge badge-ok">TLS</span>' : '<span class="badge badge-plain">明文</span>'}
            ${l.allow_anonymous ? '<span class="badge badge-warn">允许匿名</span>' : '<span class="badge badge-ok">需认证</span>'}
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function metricRow(key, label, formatter = (v) => String(v)) {
  const sys = state.http.systree;
  const value = sys && sys[key] !== undefined ? sys[key] : null;
  return `
    <div class="metric-cell">
      <div class="metric-label">${escapeHtml(label)}</div>
      <div class="metric-value">${value === null ? '—' : escapeHtml(formatter(value))}</div>
    </div>
  `;
}

export async function render(container) {
  const details = state.data.details || {};
  const clients = state.data.clients || [];
  const roles = state.data.roles || [];
  const groups = state.data.groups || [];
  const online = countOnlineConnections();
  const disabled = clients.filter((c) => c.disabled).length;
  const adminUsers = clients.filter((c) => (c.roles || []).some((r) => r.rolename === 'admin' || r.rolename === 'super-admin')).length;
  const httpErrors = state.http.errors || [];

  const aclDefaults = state.data.defaultAcls || [];
  const allowMap = Object.fromEntries(aclDefaults.map((a) => [a.acltype, a.allow]));

  container.innerHTML = `
    <div class="page-section">
      <div class="hero-banner">
        <div>
          <div class="hero-kicker">Mosquitto MQTT Broker</div>
          <h2 class="hero-title">欢迎回来，${escapeHtml(state.username)}</h2>
          <p class="hero-desc">通过统一的管理后台维护授权用户、角色权限与访问令牌策略。所有管理操作通过加密/受控的 MQTT 管理通道实时生效。</p>
          <div class="hero-actions">
            <button type="button" class="btn btn-primary btn-hero" data-goto="users">＋ 新建授权用户</button>
            <button type="button" class="btn btn-ghost btn-hero" data-goto="roles">配置角色权限</button>
          </div>
        </div>
        <div class="hero-version">
          <div class="hero-version-label">集成版版本</div>
          <div class="hero-version-value">${escapeHtml(APP_VERSION)}</div>
          <div class="hero-version-sub">基于 Mosquitto ${escapeHtml(state.http.version || '2.1.4')}</div>
        </div>
      </div>

      <div class="stat-grid">
        <div class="stat-card">
          <div class="stat-label">授权用户</div>
          <div class="stat-value">${details.clientCount ?? clients.length}</div>
          <div class="stat-sub">在线连接 ${online} · 已禁用 ${disabled}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">角色</div>
          <div class="stat-value">${details.roleCount ?? roles.length}</div>
          <div class="stat-sub">权限规则模板</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">用户组</div>
          <div class="stat-value">${details.groupCount ?? groups.length}</div>
          <div class="stat-sub">批量授权组织方式</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">管理员账号</div>
          <div class="stat-value">${adminUsers}</div>
          <div class="stat-sub">具备 dynsec 管理角色</div>
        </div>
      </div>

      ${httpErrors.length ? `
        <div class="notice notice-warn">
          部分只读指标获取失败（管理接口需要管理员角色具备 <code>#</code> 接收权限）：${escapeHtml(httpErrors[0])}
        </div>
      ` : ''}

      <div class="dashboard-grid">
        <div class="panel">
          <div class="panel-head">
            <div>
              <h3 class="panel-title">监听端口</h3>
              <p class="panel-desc">当前 Broker 开放的接入协议与认证状态</p>
            </div>
          </div>
          ${renderListeners()}
        </div>

        <div class="panel">
          <div class="panel-head">
            <div>
              <h3 class="panel-title">默认访问策略</h3>
              <p class="panel-desc">没有匹配到角色规则时采用的默认值</p>
            </div>
            <button type="button" class="link-btn" data-goto="access">前往设置</button>
          </div>
          <div class="policy-list">
            ${[
              ['publishClientSend', '发布消息', '客户端 → Broker'],
              ['publishClientReceive', '接收消息', 'Broker → 客户端'],
              ['subscribe', '订阅主题', 'SUBSCRIBE'],
              ['unsubscribe', '退订主题', 'UNSUBSCRIBE'],
            ].map(([key, title, sub]) => {
              const allow = allowMap[key];
              return `
                <div class="policy-row">
                  <div>
                    <div class="policy-title">${title}</div>
                    <div class="policy-sub">${sub}</div>
                  </div>
                  ${allow === undefined
                    ? '<span class="badge badge-plain">—</span>'
                    : `<span class="badge ${allow ? 'badge-ok' : 'badge-deny'}">${allow ? '默认允许' : '默认拒绝'}</span>`}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">系统运行指标</h3>
            <p class="panel-desc">数据来源：<code>$SYS</code> 主题与 HTTP API</p>
          </div>
        </div>
        <div class="metric-grid">
          ${metricRow('$SYS/broker/clients/connected', '当前连接数')}
          ${metricRow('$SYS/broker/clients/total', '会话总数')}
          ${metricRow('$SYS/broker/subscriptions/count', '订阅数')}
          ${metricRow('$SYS/broker/retained messages/count', '保留消息数')}
          ${metricRow('$SYS/broker/messages/received', '累计接收消息')}
          ${metricRow('$SYS/broker/messages/sent', '累计发送消息')}
          ${metricRow('$SYS/broker/bytes/received', '累计接收流量', (v) => formatNumber(v))}
          ${metricRow('$SYS/broker/bytes/sent', '累计发送流量', (v) => formatNumber(v))}
          ${metricRow('$SYS/broker/uptime', '运行时长', (v) => `${Math.floor(v / 86400)} 天 ${Math.floor((v % 86400) / 3600)} 小时`)}
        </div>
      </div>
    </div>
  `;
}
