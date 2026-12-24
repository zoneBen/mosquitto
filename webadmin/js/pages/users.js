// User (client) management page.

import { state, refreshAll, emitDataChanged } from '../store.js';
import { escapeHtml, translateError, $ } from '../util.js';
import {
  toast, openModal, confirmDialog, setButtonLoading, checkboxChips, bindChipStyles, selectedValues,
} from '../ui.js';

let searchText = '';

function filteredClients() {
  const keyword = searchText.trim().toLowerCase();
  const clients = state.data.clients || [];
  if (!keyword) return clients;
  return clients.filter((c) => {
    const haystack = [c.username, c.textname, c.clientid, c.textdescription].filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(keyword);
  });
}

function roleBadges(roles) {
  if (!roles || !roles.length) return '<span class="muted">未分配</span>';
  return roles.map((r) => `<span class="badge badge-role">${escapeHtml(r.rolename)}</span>`).join(' ');
}

function groupBadges(groups) {
  if (!groups || !groups.length) return '<span class="muted">无</span>';
  return groups.map((g) => `<span class="badge badge-group">${escapeHtml(g.groupname)}</span>`).join(' ');
}

function statusCell(client) {
  if (client.disabled) return '<span class="status-dot status-disabled"></span><span class="text-disabled">已禁用</span>';
  const online = (client.connections || []).length;
  if (online > 0) {
    return `<span class="status-dot status-online"></span>在线 <span class="muted">(${online})</span>`;
  }
  return '<span class="status-dot status-offline"></span><span class="muted">离线</span>';
}

function renderTable() {
  const tbody = $('#users-table-body');
  if (!tbody) return;
  const clients = filteredClients();
  if (!clients.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">${searchText ? '没有匹配的用户' : '暂无用户，点击右上角“新建用户”开始授权'}</td></tr>`;
    return;
  }
  tbody.innerHTML = clients.map((client) => {
    const username = escapeHtml(client.username);
    const disabled = !!client.disabled;
    return `
      <tr>
        <td>
          <div class="cell-primary">${username}</div>
          ${client.textname ? `<div class="cell-sub">${escapeHtml(client.textname)}</div>` : ''}
        </td>
        <td>${client.clientid ? `<code class="inline-code">${escapeHtml(client.clientid)}</code>` : '<span class="muted">不限制</span>'}</td>
        <td>${roleBadges(client.roles)}</td>
        <td>${groupBadges(client.groups)}</td>
        <td>${statusCell(client)}</td>
        <td class="cell-desc">${client.textdescription ? escapeHtml(client.textdescription) : '<span class="muted">—</span>'}</td>
        <td class="cell-actions">
          <button type="button" class="link-btn" data-action="edit" data-username="${username}">编辑</button>
          <button type="button" class="link-btn" data-action="password" data-username="${username}">重置密码</button>
          <button type="button" class="link-btn" data-action="toggle" data-username="${username}">${disabled ? '启用' : '禁用'}</button>
          <button type="button" class="link-btn link-danger" data-action="delete" data-username="${username}">删除</button>
        </td>
      </tr>
    `;
  }).join('');
}

function openUserModal(client = null) {
  const isEdit = !!client;
  const roles = state.data.roles || [];
  const groups = state.data.groups || [];
  const roleItems = roles.map((r) => ({
    value: r.rolename,
    label: r.textname ? `${r.rolename} · ${r.textname}` : r.rolename,
  }));
  const groupItems = groups.map((g) => ({
    value: g.groupname,
    label: g.textname ? `${g.groupname} · ${g.textname}` : g.groupname,
  }));
  const selectedRoles = client ? (client.roles || []).map((r) => r.rolename) : [];
  const selectedGroups = client ? (client.groups || []).map((g) => g.groupname) : [];

  const body = document.createElement('div');
  body.innerHTML = `
    <form id="user-form" class="form" autocomplete="off">
      <div class="form-row">
        <label class="form-label" for="uf-username">用户名 <span class="required">*</span></label>
        <input class="input" id="uf-username" name="username" type="text" maxlength="128"
          value="${escapeHtml(client?.username || '')}" ${isEdit ? 'disabled' : ''}
          placeholder="用于 MQTT 登录的账号，例如 device_001">
        <div class="form-hint">${isEdit ? '用户名创建后不可修改' : '建议使用字母、数字、下划线组合'}</div>
      </div>

      <div class="form-grid-2">
        <div class="form-row">
          <label class="form-label" for="uf-password">${isEdit ? '新密码（可选）' : '密码'} ${isEdit ? '' : '<span class="required">*</span>'}</label>
          <input class="input" id="uf-password" name="password" type="password" autocomplete="new-password"
            placeholder="${isEdit ? '留空则不修改密码' : '至少 6 位'}">
        </div>
        <div class="form-row">
          <label class="form-label" for="uf-password2">确认密码</label>
          <input class="input" id="uf-password2" name="password2" type="password" autocomplete="new-password"
            placeholder="再次输入密码">
        </div>
      </div>

      <div class="form-row">
        <label class="form-label" for="uf-clientid">客户端 ID（可选）</label>
        <input class="input" id="uf-clientid" name="clientid" type="text" maxlength="128"
          value="${escapeHtml(client?.clientid || '')}" placeholder="留空表示不限制客户端 ID">
        <div class="form-hint">填写后，该用户只能使用指定的 Client ID 登录</div>
      </div>

      <div class="form-grid-2">
        <div class="form-row">
          <label class="form-label" for="uf-textname">显示名称</label>
          <input class="input" id="uf-textname" name="textname" type="text" maxlength="256"
            value="${escapeHtml(client?.textname || '')}" placeholder="例如：1 号车间温控器">
        </div>
        <div class="form-row">
          <label class="form-label" for="uf-desc">描述</label>
          <input class="input" id="uf-desc" name="textdescription" type="text" maxlength="512"
            value="${escapeHtml(client?.textdescription || '')}" placeholder="备注用途或负责人">
        </div>
      </div>

      <div class="form-row">
        <label class="form-label">分配角色（权限）</label>
        ${checkboxChips('roles', roleItems, selectedRoles)}
        <div class="form-hint">角色决定了该用户可以发布/订阅哪些主题，可在“角色与权限”中配置</div>
      </div>

      <div class="form-row">
        <label class="form-label">加入用户组</label>
        ${checkboxChips('groups', groupItems, selectedGroups)}
        <div class="form-hint">用户组可统一管理一组用户的权限，也会叠加用户自身角色的权限</div>
      </div>
      <div class="form-error" id="uf-error" role="alert"></div>
    </form>
  `;
  bindChipStyles(body);

  const footer = document.createElement('div');
  footer.className = 'modal-actions';
  footer.innerHTML = `
    <button type="button" class="btn btn-default" data-action="cancel">取消</button>
    <button type="button" class="btn btn-primary" data-action="save">${isEdit ? '保存修改' : '创建用户'}</button>
  `;
  const modal = openModal({
    title: isEdit ? `编辑用户 - ${client.username}` : '新建授权用户',
    size: 'lg',
    body,
    footer,
  });
  footer.querySelector('[data-action=cancel]').addEventListener('click', () => modal.close());

  const saveBtn = footer.querySelector('[data-action=save]');
  const errorBox = $('#uf-error', body);
  const showError = (msg) => { errorBox.textContent = msg; };

  saveBtn.addEventListener('click', async () => {
    showError('');
    const username = isEdit ? client.username : $('#uf-username', body).value.trim();
    const password = $('#uf-password', body).value;
    const password2 = $('#uf-password2', body).value;
    const clientid = $('#uf-clientid', body).value.trim();
    const textname = $('#uf-textname', body).value.trim();
    const textdescription = $('#uf-desc', body).value.trim();
    const selectedRoleValues = selectedValues(body, 'roles');
    const selectedGroupValues = selectedValues(body, 'groups');

    if (!username) { showError('请输入用户名'); return; }
    if (!isEdit && !password) { showError('请输入密码'); return; }
    if (password && password.length < 6) { showError('密码长度至少为 6 位'); return; }
    if (password !== password2) { showError('两次输入的密码不一致'); return; }

    setButtonLoading(saveBtn, true, isEdit ? '保存中…' : '创建中…');
    try {
      if (isEdit) {
        await state.api.modifyClient({
          username,
          password: password || undefined,
          clientid,
          textname,
          textdescription,
          roles: selectedRoleValues,
          groups: selectedGroupValues,
        });
        toast('用户信息已更新', 'success');
      } else {
        await state.api.createClient({
          username,
          password,
          clientid,
          textname,
          textdescription,
          roles: selectedRoleValues,
          groups: selectedGroupValues,
        });
        toast(`用户 ${username} 创建成功`, 'success');
      }
      modal.close();
      await refreshAll();
      emitDataChanged();
    } catch (err) {
      showError(translateError(err));
      setButtonLoading(saveBtn, false);
    }
  });
}

/** Reset a user's password; exported for reuse on the system page. */
export function openResetPasswordModal(username, options = {}) {
  const { isSelf = false, onDone = null } = options;
  const body = document.createElement('div');
  body.innerHTML = `
    <form id="pw-form" class="form" autocomplete="off">
      <div class="form-row">
        <label class="form-label">用户</label>
        <input class="input" type="text" value="${escapeHtml(username)}" disabled>
      </div>
      <div class="form-row">
        <label class="form-label" for="pw-new">新密码 <span class="required">*</span></label>
        <input class="input" id="pw-new" type="password" autocomplete="new-password" placeholder="至少 6 位">
      </div>
      <div class="form-row">
        <label class="form-label" for="pw-new2">确认新密码 <span class="required">*</span></label>
        <input class="input" id="pw-new2" type="password" autocomplete="new-password" placeholder="再次输入新密码">
      </div>
      ${isSelf ? '<div class="form-hint">修改当前登录账号的密码后，请使用新密码重新登录管理后台。</div>' : '<div class="form-hint">重置密码后，该用户已有的连接会被强制断开，需要重新登录。</div>'}
      <div class="form-error" id="pw-error" role="alert"></div>
    </form>
  `;
  const footer = document.createElement('div');
  footer.className = 'modal-actions';
  footer.innerHTML = `
    <button type="button" class="btn btn-default" data-action="cancel">取消</button>
    <button type="button" class="btn btn-primary" data-action="save">确认重置</button>
  `;
  const modal = openModal({ title: `重置密码 - ${username}`, size: 'sm', body, footer });
  footer.querySelector('[data-action=cancel]').addEventListener('click', () => modal.close());
  const saveBtn = footer.querySelector('[data-action=save]');
  const errorBox = $('#pw-error', body);

  saveBtn.addEventListener('click', async () => {
    errorBox.textContent = '';
    const password = $('#pw-new', body).value;
    const password2 = $('#pw-new2', body).value;
    if (!password) { errorBox.textContent = '请输入新密码'; return; }
    if (password.length < 6) { errorBox.textContent = '密码长度至少为 6 位'; return; }
    if (password !== password2) { errorBox.textContent = '两次输入的密码不一致'; return; }
    setButtonLoading(saveBtn, true, '提交中…');
    try {
      await state.api.setClientPassword(username, password);
      if (isSelf) {
        state.password = password;
        toast('密码修改成功，请使用新密码重新登录', 'success');
        modal.close();
        window.dispatchEvent(new CustomEvent('mosquitto:self-password-changed'));
        return;
      }
      toast(`用户 ${username} 的密码已重置`, 'success');
      modal.close();
      await refreshAll();
      emitDataChanged();
      if (onDone) onDone();
    } catch (err) {
      errorBox.textContent = translateError(err);
      setButtonLoading(saveBtn, false);
    }
  });
}

export async function render(container) {
  container.innerHTML = `
    <div class="page-section">
      <div class="panel">
        <div class="panel-toolbar">
          <div class="search-box">
            <span class="search-icon" aria-hidden="true">⌕</span>
            <input id="users-search" class="input search-input" type="search"
              placeholder="搜索用户名、显示名称、客户端 ID"
              value="${escapeHtml(searchText)}">
          </div>
          <div class="toolbar-right">
            <span class="toolbar-count" id="users-count"></span>
            <button type="button" class="btn btn-primary" id="users-create">＋ 新建用户</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>用户名 / 显示名称</th>
                <th>客户端 ID</th>
                <th>分配角色</th>
                <th>所属用户组</th>
                <th>状态</th>
                <th>描述</th>
                <th class="col-actions">操作</th>
              </tr>
            </thead>
            <tbody id="users-table-body"></tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const updateCount = () => {
    const count = $('#users-count');
    if (count) count.textContent = `共 ${filteredClients().length} 个用户`;
  };
  renderTable();
  updateCount();

  $('#users-search', container).addEventListener('input', (event) => {
    searchText = event.target.value;
    renderTable();
    updateCount();
  });

  $('#users-create', container).addEventListener('click', () => openUserModal());

  $('#users-table-body', container).addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    const username = button.dataset.username;
    const client = (state.data.clients || []).find((c) => c.username === username);
    if (!client) return;

    if (action === 'edit') {
      openUserModal(client);
    } else if (action === 'password') {
      openResetPasswordModal(username);
    } else if (action === 'toggle') {
      const disabling = !client.disabled;
      const ok = await confirmDialog({
        title: disabling ? '禁用用户' : '启用用户',
        message: disabling
          ? `确定要禁用用户“${username}”吗？禁用后该用户将无法登录，在线连接会被断开。`
          : `确定要重新启用用户“${username}”吗？`,
        confirmText: disabling ? '确认禁用' : '确认启用',
        danger: disabling,
      });
      if (!ok) return;
      try {
        if (disabling) await state.api.disableClient(username);
        else await state.api.enableClient(username);
        toast(`用户 ${username} 已${disabling ? '禁用' : '启用'}`, 'success');
        await refreshAll();
        emitDataChanged();
      } catch (err) {
        toast(translateError(err), 'error');
      }
    } else if (action === 'delete') {
      const ok = await confirmDialog({
        title: '删除用户',
        message: username === state.username
          ? `你正在删除当前登录的账号“${username}”，删除后将立即失去管理权限并断开连接！确定继续吗？`
          : `确定要删除用户“${username}”吗？删除后该用户的连接会被断开，且此操作不可恢复。`,
        confirmText: '确认删除',
        danger: true,
      });
      if (!ok) return;
      try {
        await state.api.deleteClient(username);
        toast(`用户 ${username} 已删除`, 'success');
        await refreshAll();
        emitDataChanged();
      } catch (err) {
        toast(translateError(err), 'error');
      }
    }
  });
}
