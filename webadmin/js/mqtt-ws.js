// Minimal MQTT 3.1.1 client over WebSocket for the Mozzi admin console.
// Supports CONNECT/SUBSCRIBE/PUBLISH(QoS 0/1)/PING/DISCONNECT, enough for the
// $CONTROL/dynamic-security request/response API.

const CONNACK_ERRORS = {
  1: '服务器不支持 MQTT 协议版本',
  2: '客户端标识被拒绝',
  3: '服务器不可用',
  4: '用户名或密码错误',
  5: '未授权，请检查账号权限',
};

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

function encodeUtf8(str) {
  const bytes = encoder.encode(str);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function encodeRemainingLength(len) {
  const out = [];
  do {
    let digit = len % 128;
    len = Math.floor(len / 128);
    if (len > 0) digit |= 0x80;
    out.push(digit);
  } while (len > 0);
  return out;
}

function concatBytes(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function buildPacket(type, flags, body) {
  const bodyBytes = body || new Uint8Array(0);
  const remaining = encodeRemainingLength(bodyBytes.length);
  const out = new Uint8Array(1 + remaining.length + bodyBytes.length);
  out[0] = (type << 4) | (flags & 0x0f);
  out.set(remaining, 1);
  out.set(bodyBytes, 1 + remaining.length);
  return out;
}

function topicMatches(filter, topic) {
  if (filter === topic) return true;
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

export class MqttOverWebSocket {
  constructor(url, options = {}) {
    this.url = url;
    this.username = options.username || '';
    this.password = options.password || '';
    this.clientId = options.clientId || `webadmin-${Math.random().toString(16).slice(2, 10)}`;
    this.keepalive = options.keepalive || 60;

    this.ws = null;
    this.buffer = new Uint8Array(0);
    this.connected = false;
    this.closedByUser = false;

    this.packetId = 0;
    this.pendingSubs = new Map();
    this.pendingPubs = new Map();
    this.subscriptions = new Map();
    this.pingTimer = null;
    this.connectTimer = null;

    this.onMessage = null;
    this.onClose = null;
    this.onStatus = null;
  }

  _status(text, kind = '') {
    if (this.onStatus) this.onStatus(text, kind);
  }

  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      this.closedByUser = false;

      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(this.connectTimer);
        reject(err);
      };

      try {
        // Mosquitto accepts the WebSocket upgrade on any path; "mqtt" is the
        // required subprotocol name.
        this.ws = new WebSocket(this.url, 'mqtt');
      } catch (err) {
        reject(new Error(`无效的服务器地址：${err.message}`));
        return;
      }
      this.ws.binaryType = 'arraybuffer';

      this.connectTimer = setTimeout(() => {
        this.ws?.close();
        fail(new Error('连接服务器超时，请检查地址和端口'));
      }, 10000);

      this.ws.onopen = () => {
        this._status('正在认证…');
        this._sendConnectPacket();
      };

      this.ws.onmessage = (event) => {
        const data = event.data;
        const bytes = data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        this._handleBytes(bytes, (packet) => {
          if (packet.type === 2) {
            this._handleConnack(packet, resolve, fail);
          } else {
            this._handlePacket(packet);
          }
        });
      };

      this.ws.onerror = () => {
        if (!this.connected) {
          fail(new Error('无法连接到服务器，请确认地址、端口和 WebSocket 服务已开启'));
        }
      };

      this.ws.onclose = (event) => {
        const wasConnected = this.connected;
        this.connected = false;
        this._stopPing();
        clearTimeout(this.connectTimer);
        if (!settled && !wasConnected) {
          fail(new Error('连接被服务器关闭'));
        }
        // Reject pending requests
        for (const [, entry] of this.pendingSubs) entry.reject(new Error('连接已断开'));
        for (const [, entry] of this.pendingPubs) entry.reject(new Error('连接已断开'));
        this.pendingSubs.clear();
        this.pendingPubs.clear();
        if (!this.closedByUser) {
          const msg = event.code === 1006
            ? '连接异常断开'
            : `连接已断开 (${event.code}${event.reason ? ': ' + event.reason : ''})`;
          if (wasConnected && this.onClose) this.onClose(new Error(msg));
        }
      };
    });
  }

  _sendConnectPacket() {
    const flags = 0x02 // clean session
      | 0x80 // username
      | 0x40; // password
    const variableHeader = new Uint8Array([
      0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // protocol name "MQTT"
      0x04, // protocol level 4 (3.1.1)
      flags,
      (this.keepalive >> 8) & 0xff,
      this.keepalive & 0xff,
    ]);
    const payload = concatBytes(
      encodeUtf8(this.clientId),
      encodeUtf8(this.username),
      encodeUtf8(this.password),
    );
    this._sendRaw(buildPacket(1, 0, concatBytes(variableHeader, payload)));
  }

  _handleConnack(packet, resolve, reject) {
    const code = packet.body.length >= 2 ? packet.body[1] : 1;
    if (code === 0) {
      this.connected = true;
      clearTimeout(this.connectTimer);
      this._startPing();
      this._status('已连接', 'ok');
      resolve();
    } else {
      const msg = CONNACK_ERRORS[code] || `登录失败（错误码 ${code}）`;
      clearTimeout(this.connectTimer);
      this.closedByUser = true;
      try { this.ws?.close(); } catch (_) { /* ignore */ }
      reject(new Error(msg));
    }
  }

  _handleBytes(bytes, onPacket) {
    this.buffer = concatBytes(this.buffer, bytes);
    let offset = 0;
    while (this.buffer.length - offset >= 2) {
      const header = this.buffer[offset];
      let multiplier = 1;
      let remaining = 0;
      let pos = offset + 1;
      let complete = false;
      while (pos < this.buffer.length) {
        const digit = this.buffer[pos];
        remaining += (digit & 0x7f) * multiplier;
        pos++;
        if ((digit & 0x80) === 0) { complete = true; break; }
        multiplier *= 128;
        if (multiplier > 128 * 128 * 128) return; // malformed
      }
      if (!complete) break;
      const packetEnd = pos + remaining;
      if (packetEnd > this.buffer.length) break;
      const packet = {
        type: (header >> 4) & 0x0f,
        flags: header & 0x0f,
        body: this.buffer.slice(pos, packetEnd),
      };
      offset = packetEnd;
      onPacket(packet);
    }
    if (offset > 0) this.buffer = this.buffer.slice(offset);
  }

  _handlePacket(packet) {
    switch (packet.type) {
      case 3: // PUBLISH
        this._handlePublish(packet);
        break;
      case 4: // PUBACK
        if (packet.body.length >= 2) {
          const id = (packet.body[0] << 8) | packet.body[1];
          const entry = this.pendingPubs.get(id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pendingPubs.delete(id);
            entry.resolve();
          }
        }
        break;
      case 9: // SUBACK
        if (packet.body.length >= 3) {
          const id = (packet.body[0] << 8) | packet.body[1];
          const entry = this.pendingSubs.get(id);
          const granted = packet.body[2];
          if (entry) {
            clearTimeout(entry.timer);
            this.pendingSubs.delete(id);
            if (granted === 0x80) {
              entry.reject(new Error('订阅被拒绝，当前账号没有权限'));
            } else {
              entry.resolve(granted);
            }
          }
        }
        break;
      case 11: // UNSUBACK
        break;
      case 13: // PINGRESP
        this._lastPong = Date.now();
        break;
      default:
        break;
    }
  }

  _handlePublish(packet) {
    const qos = (packet.flags >> 1) & 0x03;
    const body = packet.body;
    if (body.length < 2) return;
    const topicLen = (body[0] << 8) | body[1];
    let pos = 2;
    if (body.length < pos + topicLen) return;
    const topic = decoder.decode(body.subarray(pos, pos + topicLen));
    pos += topicLen;
    if (qos > 0) {
      if (body.length < pos + 2) return;
      const packetId = (body[pos] << 8) | body[pos + 1];
      pos += 2;
      if (qos === 1) {
        this._sendRaw(buildPacket(4, 0, new Uint8Array([packetId >> 8, packetId & 0xff])));
      }
    }
    const payloadBytes = body.subarray(pos);
    const payload = decoder.decode(payloadBytes);
    if (this.onMessage) {
      this.onMessage(topic, payload, payloadBytes);
    }
  }

  _nextPacketId() {
    this.packetId = (this.packetId % 65535) + 1;
    return this.packetId;
  }

  subscribe(topicFilter, qos = 0) {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('尚未连接到服务器'));
        return;
      }
      const id = this._nextPacketId();
      const body = concatBytes(
        new Uint8Array([id >> 8, id & 0xff]),
        encodeUtf8(topicFilter),
        new Uint8Array([qos]),
      );
      const timer = setTimeout(() => {
        this.pendingSubs.delete(id);
        reject(new Error('订阅超时'));
      }, 10000);
      this.pendingSubs.set(id, { resolve, reject, timer });
      this.subscriptions.set(topicFilter, qos);
      this._sendRaw(buildPacket(8, 0x02, body));
    });
  }

  publish(topic, payload, qos = 1) {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('尚未连接到服务器'));
        return;
      }
      const payloadBytes = typeof payload === 'string' ? encoder.encode(payload) : payload;
      const parts = [encodeUtf8(topic)];
      let id = null;
      if (qos > 0) {
        id = this._nextPacketId();
        parts.push(new Uint8Array([id >> 8, id & 0xff]));
        const timer = setTimeout(() => {
          this.pendingPubs.delete(id);
          reject(new Error('发布超时，请检查当前账号发布权限'));
        }, 10000);
        this.pendingPubs.set(id, { resolve, reject, timer });
      }
      parts.push(payloadBytes);
      this._sendRaw(buildPacket(3, qos > 0 ? 0x02 : 0x00, concatBytes(...parts)));
      if (qos === 0) resolve();
    });
  }

  _sendRaw(bytes) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(bytes);
    }
  }

  _startPing() {
    this._stopPing();
    this._lastPong = Date.now();
    const interval = Math.max(10, Math.floor(this.keepalive * 1000 * 0.7));
    this.pingTimer = setInterval(() => {
      if (!this.connected) return;
      this._sendRaw(buildPacket(12, 0, new Uint8Array(0)));
      if (Date.now() - this._lastPong > Math.max(30000, this.keepalive * 2000)) {
        // Server stopped responding: force close so the UI can show a clear state.
        try { this.ws?.close(); } catch (_) { /* ignore */ }
      }
    }, interval);
  }

  _stopPing() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  disconnect() {
    this.closedByUser = true;
    this._stopPing();
    if (this.connected) {
      try { this._sendRaw(buildPacket(14, 0, new Uint8Array(0))); } catch (_) { /* ignore */ }
    }
    this.connected = false;
    try { this.ws?.close(); } catch (_) { /* ignore */ }
  }
}

export { topicMatches };
