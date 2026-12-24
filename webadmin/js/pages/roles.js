// Role and ACL permission management page.

import { state, refreshAll, emitDataChanged } from '../store.js';
import { escapeHtml, translateError, $ } from '../util.js';
import { toast, openModal, confirmDialog, setButtonLoading } from '../ui.js';

export const ACL_TYPES = [
  { value: 'publishClientSend', label: '发布消息（客户端 → Broker）' },
  { value: 'publishClientReceive', label: '接收消息（Broker → 客户端）' },
  { value: 'subscribeLiteral', label: '订阅（精确主题）' },
  { value: 'subscribePattern', label: '订阅（通配符主题）' },
  { value: 'unsubscribeLiteral', label: '退订（精确主题）' },
  { value: 'unsubscribePattern', label: '退订（通配符主题）' },
];

const ACL_LABEL = Object.fromEntries(ACL_TYPES.map((t) => [t.value, t.label]));

let searchText = '';

function filteredRoles() {
  const keyword = searchText.trim().toLowerCase();
  const roles = state.data.roles || [];
  if (!keyword) return roles;
  return roles.filter((r) => {
    return [r.rolename, r.textname, r.textdescription].filter(Boolean).join(' ').toLowerCase().includes(keyword);
  });
}

function renderTable() {
  const tbody = $('#roles-table-body');
  if (!tbody) return;
  const roles = filteredRoles();
  if (!roles.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">${searchText ? '没有匹配的角色' : '暂无角色，点击“新建角色”创建权限模板'}</td></tr>`;
    return;
  }
  tbody.innerHTML = roles.map((role) => {
    const name = escapeHtml(role.rolename);
    const acls = role.acls || [];
    return `
      <tr>
        <td>
          <div class="cell-primary">${name}</div>
          ${role.textname ? `<div class="cell-sub">${escapeHtml(role.textname)}</div>` : ''}
        </td>
        <td class="cell-desc">${role.textdescription ? escapeHtml(role.textdescription) : '<span class="muted">—</span>'}</td>
        <td><span class="badge badge-count">${acls.length} 条</span></td>
        <td>${role.allowwildcardsubs === false ? '<span class="badge badge-warn">禁止</span>' : '<span class="badge badge-ok">允许</span>'}</td>
        <td class="cell-tags">${acls.slice(0, 3).map((a) =>
          `<span class="topic-chip" title="${escapeHtml(ACL_LABEL[a.acltype] || a.acltype)}">${escapeHtml(a.topic)}</span>`).join('')}
          ${acls.length > 3 ? `<span class="muted">等 ${acls.length} 条</span>` : ''}
          ${!acls.length ? '<span class="muted">无规则</span>' : ''}
        </td>
        <td class="cell-actions">
          <button type="button" class="link-btn" data-action="edit" data-rolename="${name}">编辑权限</button>
          <button type="button" class="link-btn link-danger" data-action="delete" data-rolename="${name}">删除</button>
        </td>
      </tr>
    `;
  }).join('');
}

function createAclRow(acl = {}) {
  const row = document.createElement('div');
  row.className = 'acl-row';
  row.innerHTML = `
    <select class="input acl-type" aria-label="权限类型">
      ${ACL_TYPES.map((t) => `<option value="${t.value}" ${acl.acltype === t.value ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}
    </select>
    <input class="input acl-topic" type="text" placeholder="主题，例如 sensor/+/data 或 devices/#" value="${escapeHtml(acl.topic || '')}">
    <select class="input acl-allow" aria-label="允许或拒绝">
      <option value="true" ${acl.allow !== false ? 'selected' : ''}>允许</option>
      <option value="false" ${acl.allow === false ? 'selected' : ''}>拒绝</option>
    </select>
    <input class="input acl-priority" type="number" min="-100000" max="100000" step="1"
      title="优先级，数值越大越优先" value="${Number.isInteger(acl.priority) ? acl.priority : 0}">
    <button type="button" class="icon-btn acl-remove" title="删除此规则" aria-label="删除此规则">×</button>
  `;
  row.querySelector('.acl-remove').addEventListener('click', () => row.remove());
  return row;
}

function openRoleModal(role = null) {
  const isEdit = !!role;
  const body = document.createElement('div');
  body.innerHTML = `
    <form id="role-form" class="form" autocomplete="off">
      <div class="form-grid-2">
        <div class="form-row">
          <label class="form-label" for="rf-name">角色名称 <span class="required">*</span></label>
          <input class="input" id="rf-name" type="text" maxlength="128"
            value="${escapeHtml(role?.rolename || '')}" ${isEdit ? 'disabled' : ''}
            placeholder="例如：device_rw">
        </div>
        <div class="form-row">
          <label class="form-label" for="rf-textname">显示名称</label>
          <input class="input" id="rf-textname" type="text" maxlength="256"
            value="${escapeHtml(role?.textname || '')}" placeholder="例如：设备读写权限">
        </div>
      </div>
      <div class="form-row">
        <label class="form-label" for="rf-desc">描述</label>
        <input class="input" id="rf-desc" type="text" maxlength="512"
          value="${escapeHtml(role?.textdescription || '')}" placeholder="说明该角色的用途">
      </div>
      <div class="form-row">
        <label class="check-line">
          <input type="checkbox" id="rf-wildcard" ${role?.allowwildcardsubs === false ? '' : 'checked'}>
          <span>允许通配符订阅（+/#）</span>
        </label>
        <div class="form-hint">关闭后，即使 ACL 规则允许，使用 + 或 # 的订阅也会被拒绝</div>
      </div>
      <div class="form-row">
        <div class="section-head">
          <div>
            <div class="form-label">权限规则（ACL）</div>
            <div class="form-hint">按优先级从高到低匹配，命中第一条后立即生效；未命中时使用“访问控制”中的默认策略</div>
          </div>
          <button type="button" class="btn btn-default btn-sm" id="rf-add-acl">＋ 添加规则</button>
        </div>
        <div class="acl-rows" id="rf-acls"></div>
        <div class="acl-help">
          <div><strong>主题通配符：</strong><code>+</code> 匹配单层，<code>#</code> 匹配剩余所有层级；示例：<code>sensor/+/temp</code>、<code>devices/#</code></div>
          <div><strong>接收权限</strong>同时控制管理后台 HTTP API 的访问（路径视为主题），管理员角色需保留 <code>#</code> 接收权限。</div>
        </div>
      </div>
      <div class="form-error" id="rf-error" role="alert"></div>
    </form>
  `;
  const aclRows = $('#rf-acls', body);
  const initialAcls = role?.acls || [];
  if (initialAcls.length) {
    initialAcls.forEach((acl) => aclRows.appendChild(createAclRow(acl)));
  } else {
    aclRows.appendChild(createAclRow({ acltype: 'publishClientSend', allow: true, priority: 0 }));
  }
  $('#rf-add-acl', body).addEventListener('click', () => {
    const row = createAclRow({ acltype: 'publishClientSend', allow: true, priority: 0 });
    aclRows.appendChild(row);
    row.querySelector('.acl-topic').focus();
  });

  const footer = document.createElement('div');
  footer.className = 'modal-actions';
  footer.innerHTML = `
    <button type="button" class="btn btn-default" data-action="cancel">取消</button>
    <button type="button" class="btn btn-primary" data-action="save">${isEdit ? '保存权限' : '创建角色'}</button>
  `;
  const modal = openModal({
    title: isEdit ? `编辑角色 - ${role.rolename}` : '新建角色',
    size: 'xl',
    body,
    footer,
  });
  footer.querySelector('[data-action=cancel]').addEventListener('click', () => modal.close());
  const saveBtn = footer.querySelector('[data-action=save]');
  const errorBox = $('#rf-error', body);

  saveBtn.addEventListener('click', async () => {
    errorBox.textContent = '';
    const rolename = isEdit ? role.rolename : $('#rf-name', body).value.trim();
    const textname = $('#rf-textname', body).value.trim();
    const textdescription = $('#rf-desc', body).value.trim();
    const allowwildcardsubs = $('#rf-wildcard', body).checked;
    if (!rolename) { errorBox.textContent = '请输入角色名称'; return; }

    const acls = [];
    for (const row of Array.from(aclRows.querySelectorAll('.acl-row'))) {
      const acltype = row.querySelector('.acl-type').value;
      const topic = row.querySelector('.acl-topic').value.trim();
      const allow = row.querySelector('.acl-allow').value === 'true';
      const priorityRaw = row.querySelector('.acl-priority').value.trim();
      let priority = priorityRaw === '' ? 0 : Number(priorityRaw);
      if (!Number.isFinite(priority)) priority = 0;
      if (!topic) { errorBox.textContent = '请填写每条规则的主题，或删除空白规则'; return; }
      acls.push({ acltype, topic, allow, priority: Math.trunc(priority) });
    }

    setButtonLoading(saveBtn, true, isEdit ? '保存中…' : '创建中…');
    try {
      if (isEdit) {
        await state.api.modifyRole({ rolename, textname, textdescription, allowwildcardsubs, acls });
        toast('角色权限已更新', 'success');
      } else {
        await state.api.createRole({ rolename, textname, textdescription, allowwildcardsubs, acls });
        toast(`角色 ${rolename} 创建成功`, 'success');
      }
      modal.close();
      await refreshAll();
      emitDataChanged();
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
            <input id="roles-search" class="input search-input" type="search"
              placeholder="搜索角色名称、描述" value="${escapeHtml(searchText)}">
          </div>
          <div class="toolbar-right">
            <span class="toolbar-count" id="roles-count"></span>
            <button type="button" class="btn btn-primary" id="roles-create">＋ 新建角色</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>角色名称 / 显示名称</th>
                <th>描述</th>
                <th>规则数量</th>
                <th>通配符订阅</th>
                <th>主要规则</th>
                <th class="col-actions">操作</th>
              </tr>
            </thead>
            <tbody id="roles-table-body"></tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const updateCount = () => {
    const count = $('#roles-count');
    if (count) count.textContent = `共 ${filteredRoles().length} 个角色`;
  };
  renderTable();
  updateCount();

  $('#roles-search', container).addEventListener('input', (event) => {
    searchText = event.target.value;
    renderTable();
    updateCount();
  });
  $('#roles-create', container).addEventListener('click', () => openRoleModal());

  $('#roles-table-body', container).addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    const rolename = button.dataset.rolename;
    const role = (state.data.roles || []).find((r) => r.rolename === rolename);
    if (!role) return;

    if (action === 'edit') {
      openRoleModal(role);
    } else if (action === 'delete') {
      const ok = await confirmDialog({
        title: '删除角色',
        message: (rolename === 'admin' || rolename === 'super-admin' || rolename === 'dynsec-admin')
          ? `“${rolename}”是管理类角色，删除后可能导致管理员账号无法管理后台，请谨慎操作！确定要删除角色“${rolename}”吗？`
          : `确定要删除角色“${rolename}”吗？所有绑定该角色的用户和用户组都会失去对应权限。`,
        confirmText: '确认删除',
        danger: true,
      });
      if (!ok) return;
      try {
        await state.api.deleteRole(rolename);
        toast(`角色 ${rolename} 已删除`, 'success');
        await refreshAll();
        emitDataChanged();
      } catch (err) {
        toast(translateError(err), 'error');
      }
    }
  });
}
