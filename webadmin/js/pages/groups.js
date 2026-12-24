// User group management page.

import { state, refreshAll, emitDataChanged } from '../store.js';
import { escapeHtml, translateError, $ } from '../util.js';
import {
  toast, openModal, confirmDialog, setButtonLoading, checkboxChips, bindChipStyles, selectedValues,
} from '../ui.js';

let searchText = '';

function filteredGroups() {
  const keyword = searchText.trim().toLowerCase();
  const groups = state.data.groups || [];
  if (!keyword) return groups;
  return groups.filter((g) => {
    return [g.groupname, g.textname, g.textdescription].filter(Boolean).join(' ').toLowerCase().includes(keyword);
  });
}

function renderTable() {
  const tbody = $('#groups-table-body');
  if (!tbody) return;
  const groups = filteredGroups();
  if (!groups.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">${searchText ? '没有匹配的用户组' : '暂无用户组，点击“新建用户组”创建'}</td></tr>`;
    return;
  }
  const anonymousGroup = state.data.anonymousGroup;
  tbody.innerHTML = groups.map((group) => {
    const name = escapeHtml(group.groupname);
    const roles = group.roles || [];
    const clients = group.clients || [];
    const roleTags = roles.length
      ? roles.map((r) => `<span class="badge badge-role">${escapeHtml(r.rolename)}</span>`).join(' ')
      : '<span class="muted">未分配</span>';
    const clientTags = clients.length
      ? clients.slice(0, 4).map((c) => `<span class="badge badge-group">${escapeHtml(c.username || c)}</span>`).join(' ')
        + (clients.length > 4 ? `<span class="muted"> 等 ${clients.length} 人</span>` : '')
      : '<span class="muted">无成员</span>';
    return `
      <tr>
        <td>
          <div class="cell-primary">${name}
            ${anonymousGroup && group.groupname === anonymousGroup ? '<span class="badge badge-anon">匿名组</span>' : ''}
          </div>
          ${group.textname ? `<div class="cell-sub">${escapeHtml(group.textname)}</div>` : ''}
        </td>
        <td>${roleTags}</td>
        <td>${clientTags}</td>
        <td><span class="badge badge-count">${clients.length} 人</span></td>
        <td class="cell-desc">${group.textdescription ? escapeHtml(group.textdescription) : '<span class="muted">—</span>'}</td>
        <td class="cell-actions">
          <button type="button" class="link-btn" data-action="edit" data-groupname="${name}">编辑</button>
          <button type="button" class="link-btn link-danger" data-action="delete" data-groupname="${name}">删除</button>
        </td>
      </tr>
    `;
  }).join('');
}

function openGroupModal(group = null) {
  const isEdit = !!group;
  const roleItems = (state.data.roles || []).map((r) => ({
    value: r.rolename,
    label: r.textname ? `${r.rolename} · ${r.textname}` : r.rolename,
  }));
  const clientItems = (state.data.clients || []).map((c) => ({
    value: c.username,
    label: c.textname ? `${c.username} · ${c.textname}` : c.username,
  }));
  const selectedRoles = group ? (group.roles || []).map((r) => r.rolename) : [];
  const selectedClients = group ? (group.clients || []).map((c) => c.username || c) : [];

  const body = document.createElement('div');
  body.innerHTML = `
    <form id="group-form" class="form" autocomplete="off">
      <div class="form-grid-2">
        <div class="form-row">
          <label class="form-label" for="gf-name">用户组名称 <span class="required">*</span></label>
          <input class="input" id="gf-name" type="text" maxlength="128"
            value="${escapeHtml(group?.groupname || '')}" ${isEdit ? 'disabled' : ''}
            placeholder="例如：production_devices">
        </div>
        <div class="form-row">
          <label class="form-label" for="gf-textname">显示名称</label>
          <input class="input" id="gf-textname" type="text" maxlength="256"
            value="${escapeHtml(group?.textname || '')}" placeholder="例如：生产设备组">
        </div>
      </div>
      <div class="form-row">
        <label class="form-label" for="gf-desc">描述</label>
        <input class="input" id="gf-desc" type="text" maxlength="512"
          value="${escapeHtml(group?.textdescription || '')}" placeholder="备注该用户组的用途">
      </div>
      <div class="form-row">
        <label class="form-label">关联角色（组内所有用户继承这些权限）</label>
        ${checkboxChips('group-roles', roleItems, selectedRoles)}
      </div>
      <div class="form-row">
        <label class="form-label">组内用户</label>
        ${checkboxChips('group-clients', clientItems, selectedClients)}
        <div class="form-hint">保存后，组内用户的连接会被刷新以应用新的权限</div>
      </div>
      <div class="form-error" id="gf-error" role="alert"></div>
    </form>
  `;
  bindChipStyles(body);

  const footer = document.createElement('div');
  footer.className = 'modal-actions';
  footer.innerHTML = `
    <button type="button" class="btn btn-default" data-action="cancel">取消</button>
    <button type="button" class="btn btn-primary" data-action="save">${isEdit ? '保存修改' : '创建用户组'}</button>
  `;
  const modal = openModal({
    title: isEdit ? `编辑用户组 - ${group.groupname}` : '新建用户组',
    size: 'lg',
    body,
    footer,
  });
  footer.querySelector('[data-action=cancel]').addEventListener('click', () => modal.close());

  const saveBtn = footer.querySelector('[data-action=save]');
  const errorBox = $('#gf-error', body);

  saveBtn.addEventListener('click', async () => {
    errorBox.textContent = '';
    const groupname = isEdit ? group.groupname : $('#gf-name', body).value.trim();
    const textname = $('#gf-textname', body).value.trim();
    const textdescription = $('#gf-desc', body).value.trim();
    const roles = selectedValues(body, 'group-roles');
    const clients = selectedValues(body, 'group-clients');
    if (!groupname) { errorBox.textContent = '请输入用户组名称'; return; }

    setButtonLoading(saveBtn, true, isEdit ? '保存中…' : '创建中…');
    try {
      if (isEdit) {
        await state.api.modifyGroup({ groupname, textname, textdescription, roles, clients });
        toast('用户组已更新', 'success');
      } else {
        await state.api.createGroup({ groupname, textname, textdescription, roles, clients });
        toast(`用户组 ${groupname} 创建成功`, 'success');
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
            <input id="groups-search" class="input search-input" type="search"
              placeholder="搜索用户组名称、描述" value="${escapeHtml(searchText)}">
          </div>
          <div class="toolbar-right">
            <span class="toolbar-count" id="groups-count"></span>
            <button type="button" class="btn btn-primary" id="groups-create">＋ 新建用户组</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>用户组名称 / 显示名称</th>
                <th>关联角色</th>
                <th>组内用户</th>
                <th>成员数量</th>
                <th>描述</th>
                <th class="col-actions">操作</th>
              </tr>
            </thead>
            <tbody id="groups-table-body"></tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const updateCount = () => {
    const count = $('#groups-count');
    if (count) count.textContent = `共 ${filteredGroups().length} 个用户组`;
  };
  renderTable();
  updateCount();

  $('#groups-search', container).addEventListener('input', (event) => {
    searchText = event.target.value;
    renderTable();
    updateCount();
  });
  $('#groups-create', container).addEventListener('click', () => openGroupModal());

  $('#groups-table-body', container).addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    const groupname = button.dataset.groupname;
    const group = (state.data.groups || []).find((g) => g.groupname === groupname);
    if (!group) return;

    if (action === 'edit') {
      openGroupModal(group);
    } else if (action === 'delete') {
      const isAnon = state.data.anonymousGroup && state.data.anonymousGroup === groupname;
      const ok = await confirmDialog({
        title: '删除用户组',
        message: isAnon
          ? `用户组“${groupname}”当前是匿名用户组，删除后匿名用户将不再继承其权限。确定继续删除吗？`
          : `确定要删除用户组“${groupname}”吗？组内成员不会被删除，但会失去该组授予的权限。`,
        confirmText: '确认删除',
        danger: true,
      });
      if (!ok) return;
      try {
        await state.api.deleteGroup(groupname);
        toast(`用户组 ${groupname} 已删除`, 'success');
        await refreshAll();
        emitDataChanged();
      } catch (err) {
        toast(translateError(err), 'error');
      }
    }
  });
}
