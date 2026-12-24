// UI primitives: toasts, modal dialogs and confirmation prompts.

import { $, el, escapeHtml } from './util.js';

export function toast(message, type = 'info', title = '') {
  const root = $('#toasts');
  if (!root) return;
  const icons = { success: '✓', error: '!', warning: '!', info: 'i' };
  const node = el(`
    <div class="toast toast-${type}" role="status">
      <span class="toast-icon">${icons[type] || icons.info}</span>
      <div class="toast-content">
        ${title ? `<div class="toast-title">${escapeHtml(title)}</div>` : ''}
        <div class="toast-message">${escapeHtml(message)}</div>
      </div>
      <button type="button" class="toast-close" aria-label="关闭">×</button>
    </div>
  `);
  root.appendChild(node);
  const remove = () => {
    node.classList.add('toast-leave');
    setTimeout(() => node.remove(), 180);
  };
  node.querySelector('.toast-close').addEventListener('click', remove);
  setTimeout(remove, type === 'error' ? 6000 : 3500);
}

/**
 * Open a modal dialog.
 * @param {{title: string, body: string|HTMLElement, footer?: string|HTMLElement, size?: 'sm'|'md'|'lg'|'xl', onClose?: () => void}} options
 */
export function openModal({ title, body, footer = '', size = 'md', onClose = null }) {
  const root = $('#modal-root');
  const backdrop = el(`
    <div class="modal-backdrop" role="presentation">
      <div class="modal modal-${size}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-header">
          <h3 class="modal-title">${escapeHtml(title)}</h3>
          <button type="button" class="modal-close" aria-label="关闭">×</button>
        </div>
        <div class="modal-body"></div>
        ${footer ? '<div class="modal-footer"></div>' : ''}
      </div>
    </div>
  `);
  const bodyEl = backdrop.querySelector('.modal-body');
  if (body instanceof HTMLElement) bodyEl.appendChild(body);
  else bodyEl.innerHTML = body;
  const footerEl = backdrop.querySelector('.modal-footer');
  if (footerEl) {
    if (footer instanceof HTMLElement) footerEl.appendChild(footer);
    else footerEl.innerHTML = footer;
  }

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeydown);
    backdrop.classList.add('modal-leave');
    setTimeout(() => backdrop.remove(), 150);
    if (onClose) onClose();
  };
  const onKeydown = (event) => {
    if (event.key === 'Escape') close();
  };

  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });
  backdrop.querySelector('.modal-close').addEventListener('click', close);
  document.addEventListener('keydown', onKeydown);
  root.appendChild(backdrop);

  requestAnimationFrame(() => {
    const first = backdrop.querySelector('input:not([type=hidden]):not([disabled]), select, textarea');
    if (first) first.focus();
  });

  return { close, element: backdrop, body: bodyEl, footer: footerEl };
}

export function confirmDialog({ title, message, confirmText = '确定', cancelText = '取消', danger = true }) {
  return new Promise((resolve) => {
    let result = false;
    const footer = el(`
      <div class="modal-actions">
        <button type="button" class="btn btn-default" data-action="cancel">${escapeHtml(cancelText)}</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm">${escapeHtml(confirmText)}</button>
      </div>
    `);
    const modal = openModal({
      title,
      size: 'sm',
      body: `<div class="confirm-message">${escapeHtml(message)}</div>`,
      footer,
      onClose: () => resolve(result),
    });
    footer.querySelector('[data-action=cancel]').addEventListener('click', () => modal.close());
    footer.querySelector('[data-action=confirm]').addEventListener('click', () => {
      result = true;
      modal.close();
    });
  });
}

export function setButtonLoading(button, loading, loadingText = '处理中…') {
  if (!button) return;
  if (loading) {
    button.dataset.originalText = button.textContent;
    button.textContent = loadingText;
    button.disabled = true;
    button.classList.add('is-loading');
  } else {
    if (button.dataset.originalText) button.textContent = button.dataset.originalText;
    button.disabled = false;
    button.classList.remove('is-loading');
  }
}

/**
 * Render checkbox chips for multi-select lists.
 * @param {string} name
 * @param {{value: string, label: string, hint?: string}[]} items
 * @param {string[]} selected
 */
export function checkboxChips(name, items, selected = []) {
  if (!items.length) {
    return '<div class="empty-hint">暂无可选项</div>';
  }
  const set = new Set(selected);
  return `
    <div class="chip-list" data-chip-group="${escapeHtml(name)}">
      ${items.map((item) => {
        const checked = set.has(item.value) ? 'checked' : '';
        return `
          <label class="chip ${checked ? 'is-checked' : ''}">
            <input type="checkbox" name="${escapeHtml(name)}" value="${escapeHtml(item.value)}" ${checked}>
            <span class="chip-label">${escapeHtml(item.label)}</span>
            ${item.hint ? `<span class="chip-hint">${escapeHtml(item.hint)}</span>` : ''}
          </label>
        `;
      }).join('')}
    </div>
  `;
}

export function bindChipStyles(root) {
  root.addEventListener('change', (event) => {
    const input = event.target.closest('.chip input[type=checkbox]');
    if (!input) return;
    input.closest('.chip').classList.toggle('is-checked', input.checked);
  });
}

export function selectedValues(root, name) {
  return Array.from(root.querySelectorAll(`input[name="${CSS.escape(name)}"]:checked`))
    .map((input) => input.value);
}
