// Thin request/response wrapper around the Mosquitto dynamic-security
// $CONTROL API. Each request publishes a single command and resolves with
// the first matching response received on the response topic.

const COMMAND_TOPIC = '$CONTROL/dynamic-security/v1';
const RESPONSE_TOPIC = '$CONTROL/dynamic-security/v1/response';

export class DynsecApi {
  constructor(mqtt) {
    this.mqtt = mqtt;
    this.sequence = 0;
    this.pending = new Map(); // correlationData -> {resolve, reject, timer}
    this.ready = false;
  }

  async init() {
    this.mqtt.onMessage = (topic, payload) => {
      if (topic === RESPONSE_TOPIC) this._handleResponse(payload);
    };
    try {
      await this.mqtt.subscribe(RESPONSE_TOPIC, 0);
    } catch (err) {
      throw new Error('无法订阅管理响应主题，请确认当前账号具有 dynsec 管理权限');
    }
    this.ready = true;
  }

  _handleResponse(payload) {
    let tree;
    try {
      tree = JSON.parse(payload);
    } catch (_) {
      return;
    }
    if (!tree || !Array.isArray(tree.responses)) return;
    for (const resp of tree.responses) {
      const correlation = resp.correlationData;
      let entry = correlation ? this.pending.get(correlation) : null;
      if (!entry) {
        // Fallback for responses without correlationData: match oldest pending.
        const firstKey = this.pending.keys().next().value;
        if (firstKey !== undefined) {
          entry = this.pending.get(firstKey);
          this.pending.delete(firstKey);
        }
      } else {
        this.pending.delete(correlation);
      }
      if (!entry) continue;
      clearTimeout(entry.timer);
      if (resp.error) {
        const err = new Error(resp.error);
        err.command = resp.command;
        err.raw = resp.error;
        entry.reject(err);
      } else {
        entry.resolve(resp);
      }
    }
  }

  request(command, timeoutMs = 12000) {
    return new Promise((resolve, reject) => {
      if (!this.ready) {
        reject(new Error('管理通道尚未就绪'));
        return;
      }
      const correlation = `webadmin-${++this.sequence}`;
      const payload = JSON.stringify({
        commands: [{ ...command, correlationData: correlation }],
      });
      const timer = setTimeout(() => {
        this.pending.delete(correlation);
        reject(new Error('请求超时，请检查当前账号权限或网络连接'));
      }, timeoutMs);
      this.pending.set(correlation, { resolve, reject, timer });

      this.mqtt.publish(COMMAND_TOPIC, payload, 1).catch((err) => {
        clearTimeout(timer);
        this.pending.delete(correlation);
        reject(err);
      });
    });
  }

  async getDetails() {
    const resp = await this.request({ command: 'getDetails' });
    return resp.data || {};
  }

  async listClients() {
    const resp = await this.request({
      command: 'listClients', verbose: true, count: -1, offset: 0,
    });
    return (resp.data && resp.data.clients) || [];
  }

  async listRoles() {
    const resp = await this.request({
      command: 'listRoles', verbose: true, count: -1, offset: 0,
    });
    return (resp.data && resp.data.roles) || [];
  }

  async listGroups() {
    const resp = await this.request({
      command: 'listGroups', verbose: true, count: -1, offset: 0,
    });
    return (resp.data && resp.data.groups) || [];
  }

  async getDefaultACLAccess() {
    const resp = await this.request({ command: 'getDefaultACLAccess' });
    return (resp.data && resp.data.acls) || [];
  }

  async setDefaultACLAccess(acls) {
    await this.request({ command: 'setDefaultACLAccess', acls });
  }

  async getAnonymousAccess() {
    const resp = await this.request({ command: 'getAnonymousAccess' });
    return !!(resp.data && resp.data.allow);
  }

  async setAnonymousAccess(allow) {
    await this.request({ command: 'setAnonymousAccess', allow: !!allow });
  }

  async getAnonymousGroup() {
    const resp = await this.request({ command: 'getAnonymousGroup' });
    return (resp.data && resp.data.group && resp.data.group.groupname) || '';
  }

  async setAnonymousGroup(groupname) {
    await this.request({ command: 'setAnonymousGroup', groupname });
  }

  async createClient({ username, password, clientid, textname, textdescription, roles, groups }) {
    const cmd = {
      command: 'createClient',
      username,
      password,
      textname: textname || '',
      textdescription: textdescription || '',
      roles: (roles || []).map((r) => ({ rolename: r, priority: -1 })),
      groups: (groups || []).map((g) => ({ groupname: g, priority: -1 })),
    };
    if (clientid) cmd.clientid = clientid;
    await this.request(cmd);
  }

  async modifyClient({ username, password, clientid, textname, textdescription, roles, groups }) {
    const cmd = {
      command: 'modifyClient',
      username,
      clientid: clientid || '',
      textname: textname || '',
      textdescription: textdescription || '',
      roles: (roles || []).map((r) => ({ rolename: r, priority: -1 })),
      groups: (groups || []).map((g) => ({ groupname: g, priority: -1 })),
    };
    if (password) cmd.password = password;
    await this.request(cmd);
  }

  async setClientPassword(username, password) {
    await this.request({ command: 'setClientPassword', username, password });
  }

  async deleteClient(username) {
    await this.request({ command: 'deleteClient', username });
  }

  async enableClient(username) {
    await this.request({ command: 'enableClient', username });
  }

  async disableClient(username) {
    await this.request({ command: 'disableClient', username });
  }

  async createRole({ rolename, textname, textdescription, allowwildcardsubs, acls }) {
    await this.request({
      command: 'createRole',
      rolename,
      textname: textname || '',
      textdescription: textdescription || '',
      allowwildcardsubs: !!allowwildcardsubs,
      acls: acls || [],
    });
  }

  async modifyRole({ rolename, textname, textdescription, allowwildcardsubs, acls }) {
    await this.request({
      command: 'modifyRole',
      rolename,
      textname: textname || '',
      textdescription: textdescription || '',
      allowwildcardsubs: !!allowwildcardsubs,
      acls: acls || [],
    });
  }

  async deleteRole(rolename) {
    await this.request({ command: 'deleteRole', rolename });
  }

  async createGroup({ groupname, textname, textdescription, roles, clients }) {
    await this.request({
      command: 'createGroup',
      groupname,
      textname: textname || '',
      textdescription: textdescription || '',
      roles: (roles || []).map((r) => ({ rolename: r, priority: -1 })),
    });
    if (clients && clients.length) {
      await this.request({
        command: 'modifyGroup',
        groupname,
        clients: clients.map((c) => ({ username: c, priority: -1 })),
      });
    }
  }

  async modifyGroup({ groupname, textname, textdescription, roles, clients }) {
    await this.request({
      command: 'modifyGroup',
      groupname,
      textname: textname || '',
      textdescription: textdescription || '',
      roles: (roles || []).map((r) => ({ rolename: r, priority: -1 })),
      clients: (clients || []).map((c) => ({ username: c, priority: -1 })),
    });
  }

  async deleteGroup(groupname) {
    await this.request({ command: 'deleteGroup', groupname });
  }
}
