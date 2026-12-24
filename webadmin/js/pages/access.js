// Default ACL policy and anonymous group settings.

import { state, refreshAll, emitDataChanged } from '../store.js';
import { escapeHtml, translateError, $ } from '../util.js';
import { toast, setButtonLoading } from '../ui.js';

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
  const listenerAllowAnonymous = (state.http.listeners || []).some((l) => l.allow_anonymous);

  container.innerHTML = `
    <div class="page-section access-layout">
      <div class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">默认权限策略</h3>
            <p class="panel-desc">当用户的所有角色规则都没有匹配到主题时，使用以下默认值。建议保持“发布/订阅默认拒绝、接收默认允许”。</p>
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
          <strong>说明：</strong>拒绝规则应优先于允许规则被检查。修改默认策略后，新连接立即生效；已有连接在下次鉴权时生效。
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">匿名用户组</h3>
            <p class="panel-desc">当配置中开启 <code>allow_anonymous true</code> 时，未携带用户名密码的客户端会继承该用户组的权限。</p>
          </div>
        </div>
        <div class="form-row">
          <label class="form-label" for="anon-group">选择用户组</label>
          <div class="inline-control">
            <select class="input" id="anon-group">
              <option value="">未设置（匿名用户无任何权限）</option>
              ${groups.map((g) => `<option value="${escapeHtml(g.groupname)}" ${anon === g.groupname ? 'selected' : ''}>
                ${escapeHtml(g.groupname)}${g.textname ? ` · ${escapeHtml(g.textname)}` : ''}
              </option>`).join('')}
            </select>
            <button type="button" class="btn btn-primary" id="anon-save">保存匿名组</button>
          </div>
        </div>
        <div class="notice ${listenerAllowAnonymous ? 'notice-warn' : 'notice-ok'}">
          ${listenerAllowAnonymous
            ? '当前监听器允许匿名接入，匿名用户组设置会立即影响匿名客户端。'
            : '当前默认配置已关闭匿名接入（allow_anonymous false），匿名用户组设置暂不生效，仅作为预留配置。'}
        </div>
        <div class="notice notice-info">
          <strong>安全建议：</strong>生产环境请保持 <code>allow_anonymous false</code>，并为每个设备分配独立账号与最小权限角色。
        </div>
      </div>
    </div>
  `;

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
