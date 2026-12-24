// Global client state shared by the pages.

import { apiFetch } from './util.js';

export const state = {
  wsUrl: '',
  username: '',
  password: '',
  clientId: '',
  mqtt: null,
  api: null,
  currentPage: 'overview',
  loading: false,
  data: {
    details: {},
    clients: [],
    roles: [],
    groups: [],
    defaultAcls: [],
    anonymousGroup: '',
    allowAnonymous: true,
  },
  http: {
    version: '',
    listeners: [],
    systree: null,
    errors: [],
  },
};

export const PAGES = {
  overview: { title: '运行概览', subtitle: 'Broker 状态与授权资源统计', icon: 'overview' },
  users: { title: '用户管理', subtitle: '添加授权用户、重置密码与分配角色/用户组', icon: 'users' },
  roles: { title: '角色与权限', subtitle: '按主题配置发布、订阅与接收权限规则', icon: 'roles' },
  groups: { title: '用户组管理', subtitle: '批量组织用户并统一授予角色权限', icon: 'groups' },
  access: { title: '访问控制', subtitle: '默认 ACL 策略与匿名用户组设置', icon: 'access' },
  system: { title: '系统信息', subtitle: 'Broker 版本、监听端口与系统指标', icon: 'system' },
};

export const events = new EventTarget();

export function emitDataChanged() {
  events.dispatchEvent(new Event('datachanged'));
}

export async function refreshAll() {
  if (!state.api) return;
  state.loading = true;
  try {
    const api = state.api;
    const [details, clients, roles, groups, defaultAcls, anonymousGroup, allowAnonymous] = await Promise.all([
      api.getDetails(),
      api.listClients(),
      api.listRoles(),
      api.listGroups(),
      api.getDefaultACLAccess(),
      api.getAnonymousGroup(),
      api.getAnonymousAccess().catch(() => true),
    ]);

    const creds = { username: state.username, password: state.password };
    const errors = [];
    const safeFetch = async (path, fallback) => {
      try {
        return await apiFetch(path, creds);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
        return fallback;
      }
    };
    const [version, listenerData, systree] = await Promise.all([
      safeFetch('/api/v1/version', ''),
      safeFetch('/api/v1/listeners', { listeners: [] }),
      safeFetch('/api/v1/systree', null),
    ]);

    state.data = { details, clients, roles, groups, defaultAcls, anonymousGroup, allowAnonymous };
    state.http = {
      version: typeof version === 'string' ? version : '',
      listeners: (listenerData && listenerData.listeners) || [],
      systree: systree && typeof systree === 'object' ? systree : null,
      errors,
    };
  } finally {
    state.loading = false;
  }
}

export function resetState() {
  state.data = {
    details: {},
    clients: [],
    roles: [],
    groups: [],
    defaultAcls: [],
    anonymousGroup: '',
    allowAnonymous: true,
  };
  state.http = { version: '', listeners: [], systree: null, errors: [] };
}
