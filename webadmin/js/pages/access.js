// Access mode, default ACL policy and anonymous group settings.

import { state, refreshAll, emitDataChanged } from '../store.js';
import { escapeHtml, translateError, $ } from '../util.js';
import { toast, setButtonLoading, confirmDialog } from '../ui.js';

const DEFAULT_ACL_META = [
  { acltype: 'publishClientSend', title: '发布消息', desc: '客户端向 Broker 发布消息（无规则匹配时的默认策略）' },
  { acltype: 'publishClientReceive', title: '接收消息', desc: 'Broker 向客户端投递消息（同时影响管理后台 HTTP API 访问）' },
  { acltype: 'subscribe', title: '订阅主题', desc: '客户端订阅主题（无规则匹配时的默认策略）' },
  { acltype: 'unsubscribe', title: '退订主题', desc: '客户端取消订阅（无规则匹配时的默认策略）' },
];

export async function render(container) {
  const aclMap = Object.fromEntries((state.data.defaultAcls || []).map((a) => [a.acltype, !!a.allow]));
  const groups = state.data.groups || [];
  const anon = state.data.anonymousGroup || '';
  const allowAnonymous = state.data.allowAnonymous !== false;

  container.innerHTML = `
    <div class="page-section access-layout">
      <div class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">接入认证模式</h3>
            <p class="panel-desc">默认匿名开放，可一键切换为账号密码认证模式</p>
          </div>
          <span class="badge ${allowAnonymous ? 'badge-ok' : 'badge-warn'}">
            ${allowAnonymous ? '匿名开放模式（默认）' : '账号密码认证模式'}
          </span>
        </div>
        <div class="switch-list">
          <div class="switch-row">
            <div class="switch-text">
              <div class="switch-title">允许匿名访问</div>
              <div class="switch-desc">
                开启：无需用户名密码即可连接，匿名客户端获得匿名用户组权限（默认拥有全部主题的发布 / 订阅 / 接收 / 退订权限）。<br>
                关闭：切换为用户名密码认证模式，匿名连接会被直接拒绝，需要为客户端分配用户账号与角色。
              </div>
            </div>
            <label class="switch">
              <input type="checkbox" id="anon-access-toggle" ${allowAnonymous ? 'checked' : ''}>
              <span class="switch-track"><span class="switch-thumb"></span></span>
              <span class="switch-label">${allowAnonymous ? '已开启' : '已关闭'}</span>
            </label>
          </div>
        </div>
        <div class="notice ${allowAnonymous ? 'notice-ok' : 'notice-info'}">
          ${allowAnonymous
            ? '当前为匿名开放模式：MQTT 客户端无需账号密码即可连接 1883 / 9001 端口并使用全部主题权限；管理后台仍使用管理员账号登录。'
            : '当前为账号密码认证模式：请先在“用户管理”中创建客户端账号，并在“角色与权限 / 用户组管理”中为其分配权限。'}
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">匿名用户组</h3>
            <p class="panel-desc">匿名开放模式下，未携带用户名密码的客户端继承该用户组的权限</p>
          </div>
        </div>
        <div class="form-row">
          <label class="form-label" for="anon-group">选择用户组</label>
          <div class="inline-control">
            <select class="input" id="anon-group">
              <option value="">未设置（匿名用户使用默认权限策略）</option>
              ${groups.map((g) => `<option value="${escapeHtml(g.groupname)}" ${anon === g.groupname ? 'selected' : ''}>
                ${escapeHtml(g.groupname)}${g.textname ? ` · ${escapeHtml(g.textname)}` : ''}
              </option>`).join('')}
            </select>
            <button type="button" class="btn btn-primary" id="anon-save">保存匿名组</button>
          </div>
        </div>
        <div class="notice ${allowAnonymous ? 'notice-ok' : 'notice-warn'}">
          ${allowAnonymous
            ? '匿名访问已开启，匿名客户端会继承所选匿名用户组的权限；默认已配置 anonymous 用户组并授予全部主题权限。'
            : '匿名访问当前已关闭，匿名用户组设置不会生效；开启匿名访问后立即生效。'}
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">默认权限策略</h3>
            <p class="panel-desc">当已认证用户的角色规则均未匹配主题时使用的默认值；建议在账号密码模式下保持默认拒绝以确保权限精确</p>
          </div>
          <button type="button" class="btn btn-primary" id="default-acl-save">保存默认策略</button>
        </div>
        <div class="switch-list" id="default-acl-list">
          ${DEFAULT_ACL_META.map((item) => {
            const allow = aclMap[item.acltype] !== undefined ? aclMap[item.acltype] : true;
            return `
              <div class="switch-row">
                <div class="switch-text">
                  <div class="switch-title">${escapeHtml(item.title)} <code class="inline-code">${item.acltype}</code></div>
                  <div class="switch-desc">${escapeHtml(item.desc)}</div>
                </div>
                <label class="switch">
                  <input type="checkbox" data-acltype="${item.acltype}" ${allow ? 'checked' : ''}>
                  <span class="switch-track"><span class="switch-thumb"></span></span>
                  <span class="switch-label">${allow ? '默认允许' : '默认拒绝'}</span>
                </label>
              </div>
            `;
          }).join('')}
        </div>
        <div class="notice notice-info">
          <strong>说明：</strong>角色/用户组规则命中时优先于默认策略；未命中时才使用以上默认值。$CONTROL 管理主题始终需要显式授权，不会受默认策略放行。
        </div>
      </div>
    </div>
  `;

  const anonToggle = $('#anon-access-toggle', container);
  anonToggle.addEventListener('change', async () => {
    const allow = anonToggle.checked;
    if (!allow) {
      const ok = await confirmDialog({
        title: '切换为账号密码认证模式',
        message: '关闭匿名访问后，所有匿名客户端将被拒绝连接，现有匿名连接会被强制断开。请确认已为用户分配账号和角色。',
        confirmText: '确认关闭',
        danger: true,
      });
      if (!ok) {
        anonToggle.checked = true;
        return;
      }
    }
    anonToggle.disabled = true;
    try {
      await state.api.setAnonymousAccess(allow);
      toast(allow ? '已开启匿名访问模式' : '已切换为账号密码认证模式', 'success');
      await refreshAll();
      emitDataChanged();
    } catch (err) {
      toast(translateError(err), 'error');
      anonToggle.disabled = false;
      anonToggle.checked = !allow;
    }
  });

  $('#default-acl-list', container).addEventListener('change', (event) => {
    const input = event.target.closest('input[type=checkbox][data-acltype]');
    if (!input) return;
    const label = input.closest('.switch').querySelector('.switch-label');
    label.textContent = input.checked ? '默认允许' : '默认拒绝';
  });

  $('#default-acl-save', container).addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const acls = Array.from(container.querySelectorAll('#default-acl-list input[data-acltype]')).map((input) => ({
      acltype: input.dataset.acltype,
      allow: input.checked,
    }));
    setButtonLoading(button, true, '保存中…');
    try {
      await state.api.setDefaultACLAccess(acls);
      toast('默认权限策略已保存', 'success');
      await refreshAll();
      emitDataChanged();
    } catch (err) {
      toast(translateError(err), 'error');
      setButtonLoading(button, false);
    }
  });

  $('#anon-save', container).addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const groupname = $('#anon-group', container).value;
    if (!groupname) {
      toast('请选择一个用户组作为匿名组', 'warning');
      return;
    }
    setButtonLoading(button, true, '保存中…');
    try {
      await state.api.setAnonymousGroup(groupname);
      toast(`匿名用户组已设置为 ${groupname}`, 'success');
      await refreshAll();
      emitDataChanged();
    } catch (err) {
      toast(translateError(err), 'error');
      setButtonLoading(button, false);
    }
  });
}
