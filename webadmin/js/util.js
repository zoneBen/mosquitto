// Shared helpers for the admin console.

export const APP_VERSION = '1.0.0';

const ERROR_TRANSLATIONS = {
  'Client not found': '用户不存在',
  'Client already exists': '用户已存在',
  'Client is already in this group': '该用户已在此用户组中',
  'Group not found': '用户组不存在',
  'Group already exists': '用户组已存在',
  'Role not found': '角色不存在',
  'Role does not exist': '角色不存在',
  'Role already exists': '角色已存在',
  'ACL with this topic already exists': '该主题的权限规则已存在',
  'ACL not found': '权限规则不存在',
  'Unknown acltype': '未知的权限类型',
  'Invalid ACL topic': '主题格式无效，请检查通配符（+、#）用法',
  'Invalid/missing username': '用户名缺失或格式无效',
  'Empty username': '用户名不能为空',
  'Username not valid UTF-8': '用户名包含无效字符',
  'Invalid/missing password': '密码缺失或格式无效',
  'Empty password is not allowed': '密码不能为空',
  'Invalid/missing rolename': '角色名称缺失或格式无效',
  'Empty rolename': '角色名称不能为空',
  'Role name not valid UTF-8': '角色名称包含无效字符',
  'Invalid/missing groupname': '用户组名称缺失或格式无效',
  'Empty groupname': '用户组名称不能为空',
  'Group name not valid UTF-8': '用户组名称包含无效字符',
  'Invalid/missing topic': '主题缺失或格式无效',
  'Invalid/missing clientid': '客户端 ID 格式无效',
  'Client ID not valid UTF-8': '客户端 ID 包含无效字符',
  'Invalid/missing textname': '显示名称格式无效',
  'Invalid/missing textdescription': '描述格式无效',
  'Invalid/missing commands': '请求格式无效',
  'Payload not valid JSON': '请求数据不是有效的 JSON',
  'Unknown command': '不支持的操作命令',
  'Internal error': '服务器内部错误，请稍后重试',
  'Not authorised': '未授权：当前账号没有执行该操作的权限',
  'Not authorized': '未授权：当前账号没有执行该操作的权限',
  "'groups' contains an object with a 'groupname' that does not exist": '所选用户组不存在，请刷新后重试',
  "'clients' contains an object with a 'username' that does not exist": '所选用户不存在，请刷新后重试',
  "'roles' contains an object with a 'rolename' that does not exist": '所选角色不存在，请刷新后重试',
};

/**
 * Translate a raw dynsec error message into user-friendly Chinese.
 * @param {unknown} err
 * @returns {string}
 */
export function translateError(err) {
  const raw = err instanceof Error ? err.message : String(err || '未知错误');
  if (ERROR_TRANSLATIONS[raw]) return ERROR_TRANSLATIONS[raw];
  // Handle messages like "Role not found" embedded in longer strings.
  for (const [key, value] of Object.entries(ERROR_TRANSLATIONS)) {
    if (raw.includes(key)) return value;
  }
  return raw;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function $(selector, root = document) {
  return root.querySelector(selector);
}

export function $$(selector, root = document) {
  return Array.from(root.querySelectorAll(selector));
}

export function el(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

export function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function basicAuthHeader(username, password) {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  return `Basic ${bytesToBase64(bytes)}`;
}

/**
 * Fetch a broker HTTP API endpoint using the current admin credentials.
 * @param {string} path
 * @param {{username: string, password: string}} credentials
 */
export async function apiFetch(path, credentials, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(path, {
      headers: {
        Authorization: basicAuthHeader(credentials.username, credentials.password),
        Accept: 'application/json, text/plain, */*',
      },
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) {
      if (response.status === 401) throw new Error('管理接口认证失败');
      throw new Error(`管理接口返回错误（HTTP ${response.status}）`);
    }
    const text = await response.text();
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
      try { return JSON.parse(text); } catch (_) { return text; }
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export function formatNumber(value, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  const num = Number(value);
  if (Math.abs(num) >= 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(digits)} MB`;
  if (Math.abs(num) >= 1024) return `${(num / 1024).toFixed(digits)} KB`;
  return String(num);
}

export function defaultWsAddress() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.hostname || '127.0.0.1';
  return `${protocol}//${host}:9001/mqtt`;
}
