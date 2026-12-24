// System information and current-account actions.

import { state } from '../store.js';
import { escapeHtml, formatNumber, APP_VERSION } from '../util.js';
import { openResetPasswordModal } from './users.js';

const PROTOCOL_LABELS = {
  mqtt: 'MQTT',
  websockets: 'WebSocket',
  'mqtt-sn': 'MQTT-SN',
  httpapi: 'HTTP API',
};

const METRIC_LABELS = {
  '$SYS/broker/clients/connected': '当前连接数',
  '$SYS/broker/clients/total': '会话总数',
  '$SYS/broker/clients/disconnected': '离线会话数',
  '$SYS/broker/clients/maximum': '最大会话数',
  '$SYS/broker/subscriptions/count': '订阅数',
  '$SYS/broker/retained messages/count': '保留消息数',
  '$SYS/broker/messages/stored': '存储消息数',
  '$SYS/broker/messages/received': '累计接收消息',
  '$SYS/broker/messages/sent': '累计发送消息',
  '$SYS/broker/bytes/received': '累计接收流量',
  '$SYS/broker/bytes/sent': '累计发送流量',
  '$SYS/broker/heap/current': '当前内存占用',
  '$SYS/broker/heap/maximum': '峰值内存占用',
  '$SYS/broker/uptime': '运行时长（秒）',
};

export async function render(container) {
  const listeners = state.http.listeners || [];
  const systree = state.http.systree || {};
  const metricKeys = Object.keys(systree);
  const clientId = state.mqtt ? state.mqtt.clientId : '—';

  container.innerHTML = `
    <div class="page-section system-layout">
      <div class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">当前会话</h3>
            <p class="panel-desc">管理后台通过 MQTT over WebSocket 连接 Broker 并调用动态安全控制接口</p>
          </div>
        </div>
        <div class="info-grid">
          <div class="info-item">
            <div class="info-label">集成版版本</div>
            <div class="info-value">${escapeHtml(APP_VERSION)}</div>
          </div>
          <div class="info-item">
            <div class="info-label">Broker 版本（基于 Mosquitto）</div>
            <div class="info-value">${escapeHtml(state.http.version || '2.1.4')}</div>
          </div>
          <div class="info-item">
            <div class="info-label">WebSocket 地址</div>
            <div class="info-value mono">${escapeHtml(state.wsUrl)}</div>
          </div>
          <div class="info-item">
            <div class="info-label">登录账号</div>
            <div class="info-value">${escapeHtml(state.username)}</div>
          </div>
          <div class="info-item">
            <div class="info-label">管理客户端 ID</div>
            <div class="info-value mono">${escapeHtml(clientId)}</div>
          </div>
          <div class="info-item">
            <div class="info-label">管理响应主题</div>
            <div class="info-value mono">$CONTROL/dynamic-security/v1/response</div>
          </div>
          <div class="info-item">
            <div class="info-label">配置变更序号</div>
            <div class="info-value">${escapeHtml(state.data.details?.changeIndex ?? '—')}</div>
          </div>
        </div>
        <div class="inline-actions">
          <button type="button" class="btn btn-default" id="system-change-password">修改当前账号密码</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">监听端口</h3>
            <p class="panel-desc">来自 <code>/api/v1/listeners</code></p>
          </div>
        </div>
        ${listeners.length ? `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>协议</th>
                  <th>地址 / 端口</th>
                  <th>TLS</th>
                  <th>双向认证 (mTLS)</th>
                  <th>允许匿名</th>
                </tr>
              </thead>
              <tbody>
                ${listeners.map((l) => `
                  <tr>
                    <td><span class="badge badge-plain">${escapeHtml(PROTOCOL_LABELS[l.protocol] || l.protocol)}</span></td>
                    <td class="mono">${l.path ? escapeHtml(l.path) : escapeHtml(l.port)}</td>
                    <td>${l.tls ? '<span class="badge badge-ok">已启用</span>' : '<span class="muted">未启用</span>'}</td>
                    <td>${l.mtls ? '<span class="badge badge-ok">已启用</span>' : '<span class="muted">未启用</span>'}</td>
                    <td>${l.allow_anonymous ? '<span class="badge badge-warn">允许</span>' : '<span class="badge badge-ok">禁止</span>'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : '<div class="empty-hint">未能获取监听端口信息</div>'}
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">$SYS 指标</h3>
            <p class="panel-desc">来自 <code>/api/v1/systree</code></p>
          </div>
        </div>
        ${metricKeys.length ? `
          <div class="metric-grid">
            ${metricKeys.map((key) => {
              const value = systree[key];
              const label = METRIC_LABELS[key] || key;
              const display = /bytes|heap/i.test(key) ? formatNumber(value) : value;
              return `
                <div class="metric-cell">
                  <div class="metric-label" title="${escapeHtml(key)}">${escapeHtml(label)}</div>
                  <div class="metric-value">${escapeHtml(display ?? '—')}</div>
                </div>
              `;
            }).join('')}
          </div>
        ` : '<div class="empty-hint">未获取到系统指标数据</div>'}
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">安全提示</h3>
            <p class="panel-desc">首次使用与日常运维建议</p>
          </div>
        </div>
        <ul class="tips-list">
          <li>初始管理员密码保存在安装目录的 <code>etc/initial-admin-password.txt</code>（Linux：<code>/opt/apps/mosquitto/etc/</code>，Windows：<code>C:\\opt\\apps\\mosquitto\\etc\\</code>），首次登录后请立即修改密码并删除该文件。</li>
          <li>生产环境请为每个设备/应用创建独立账号，仅授予其业务所需的主题权限。</li>
          <li>如需通过 HTTPS 访问管理页面或 wss:// 连接 WebSocket，请配置 TLS 证书（<code>certfile</code>/<code>keyfile</code>）。</li>
          <li>建议定期导出/备份 <code>etc/dynamic-security.json</code>，其中保存了用户、角色与权限配置。</li>
        </ul>
      </div>
    </div>
  `;

  container.querySelector('#system-change-password').addEventListener('click', () => {
    openResetPasswordModal(state.username, { isSelf: true });
  });
}
