# Mosquitto WebSocket 支持能力与改造可行性分析

## 1. 结论摘要

- 当前版本（基于 Mosquitto 2.1.4）**原生已经支持 MQTT over WebSocket**，无需额外打补丁或引入 libwebsockets 等第三方库。
- 2.1.4 默认启用内置 WebSocket 实现（`WITH_WEBSOCKETS=ON`、`WITH_WEBSOCKETS_BUILTIN=ON`），由 `picohttpparser` 完成 HTTP Upgrade 握手，由 `net_ws.c` 完成 WebSocket 帧编解码。
- 本项目已将 WebSocket 监听写入默认配置并随所有打包产物启用：
  - 地址：`ws://<服务器IP>:9001/mqtt`
  - 启用 TLS 后：`wss://<服务器IP>:9001/mqtt`
- 本次交付的中文管理后台就是通过 WebSocket 直连 Broker 的（前端使用浏览器原生 WebSocket + MQTT 3.1.1 二进制协议，已通过协议层回环测试）。**改造为 WebSocket 连接的成本极低，基本属于“配置开启”级别**，不需要修改 Broker 核心协议栈。

## 2. 现有代码证据

| 能力 | 代码位置 | 说明 |
|---|---|---|
| 编译开关 | `src/CMakeLists.txt`、`src/config.mk` | `WITH_WEBSOCKETS` 默认 `ON`，`WITH_WEBSOCKETS_BUILTIN` 默认 `ON`；Makefile 构建同样内置 |
| Broker 监听启动 | `src/src/listeners.c` | `protocol websockets` 监听器走 MQTT 接入路径，复用连接/认证/ACL 逻辑 |
| HTTP Upgrade 握手 | `src/src/http_serv.c` | 解析 `Upgrade: websocket`、`Connection: Upgrade`、`Sec-WebSocket-Key`、`Sec-WebSocket-Version: 13`、`Sec-WebSocket-Protocol: mqtt`/`mqttv3.1`，返回 101 并切换到 WebSocket 上下文 |
| WebSocket 帧编解码 | `src/lib/net_ws.c` | 支持二元帧（`WS_BINARY`）、续帧（`WS_CONTINUATION`）、Ping/Pong/Close；客户端发送自动加掩码；拒绝文本帧（Text） |
| 客户端库支持 | `src/lib/net_ws.c`、`src/client/client_shared.c` | `mosquitto_pub/sub/rr` 支持 `--ws` 或 `-L ws://...`、`wss://...` |
| 配置解析 | `src/src/conf.c` | `listener <port>` + `protocol websockets`；支持 `websockets_origin`、`certfile`/`keyfile`、`cafile` 等 |
| 管理后台使用 | `webadmin/js/mqtt-ws.js` | 浏览器通过 `new WebSocket(url, 'mqtt')` 建立 MQTT 3.1.1 会话，订阅 `$CONTROL/dynamic-security/v1/response` 并发布管理命令 |

## 3. 协议细节与限制

1. **子协议**：客户端必须携带 `Sec-WebSocket-Protocol: mqtt`（或旧版 `mqttv3.1`），否则握手失败。
2. **帧类型**：仅接受二进制帧；文本帧会被断开（`disconnect_reason 0xEB`）。MQTT 控制报文作为二进制负载承载。
3. **MQTT 版本**：沿用 MQTT 监听器规则，默认接受 3.1 / 3.1.1 / 5.0（可通过 `accept_protocol_versions` 限制）。内置客户端实现基于 MQTT 3.1.1。
4. **帧大小**：单个 WebSocket 负载上限与 `MQTT_MAX_PAYLOAD` 一致（268435455 字节），超过会断开连接。
5. **压缩扩展**：内置实现不启用 `permessage-deflate`，浏览器默认协商即可，不需要额外配置。
6. **Origin 限制**：默认不校验 Origin；如需限制来源网页，可在监听器下配置 `websockets_origin https://admin.example.com`（可重复多行）。
7. **TLS / WSS**：与普通 MQTT 监听器共用 `certfile`、`keyfile`、`cafile`、`require_certificate` 等 TLS 配置；内置 WebSocket 依赖 TLS 构建（`WITH_TLS=yes`），本项目打包均已开启。
8. **注意**：`http_dir` 在 libwebsockets 旧实现中可用于同端口托管静态页面；**内置 WebSocket 实现不负责静态文件服务**。本项目使用独立的 `http_api` 监听器（9883）托管管理后台静态资源与只读指标 API，WebSocket 监听器（9001）专注 MQTT over WS，两者职责清晰。

## 4. 默认配置与本项目改动

默认配置 `packaging/linux/mosquitto.conf`（Windows 对应 `packaging/windows/mosquitto.conf.template`）已包含：

```conf
listener 1883 0.0.0.0
protocol mqtt

listener 9001 0.0.0.0
protocol websockets

listener 9883 0.0.0.0
protocol http_api
http_dir /opt/apps/mosquitto/admin
```

所有连接统一经过动态安全插件认证（`allow_anonymous false`）：

```conf
plugin /opt/apps/mosquitto/lib/mosquitto_dynamic_security.so
plugin_opt_config_file /opt/apps/mosquitto/etc/dynamic-security.json
```

WebSocket 客户端与管理后台使用同一个用户体系：在管理后台“用户管理”中创建用户并分配角色后，浏览器或前端即可使用该账号连接 `ws://<服务器IP>:9001/mqtt`。

### 启用 WSS（推荐公网使用）

1. 准备证书与私钥（例如 Let's Encrypt 或自签证书）。
2. 在 `mosquitto.conf` 的 WebSocket 监听器下添加：
   ```conf
   listener 9001 0.0.0.0
   protocol websockets
   certfile /opt/apps/mosquitto/etc/certs/server.crt
   keyfile /opt/apps/mosquitto/etc/certs/server.key
   ```
3. 重启服务：`systemctl restart mosquitto`。
4. 浏览器访问管理后台时若页面为 HTTPS，登录地址自动切换为 `wss://<域名>:9001/mqtt`。

## 5. 验证方法

使用自带的客户端工具验证 WebSocket 链路：

```bash
# 订阅端
/opt/apps/mosquitto/bin/mosquitto_sub --ws -h 127.0.0.1 -p 9001 \
  -u <用户名> -P <密码> -t 'demo/#' -v

# 发布端
/opt/apps/mosquitto/bin/mosquitto_pub --ws -h 127.0.0.1 -p 9001 \
  -u <用户名> -P <密码> -t demo/hello -m 'websocket ok'
```

浏览器侧 `ws://127.0.0.1:9001/mqtt` 握手成功后应返回 `101 Switching Protocols`，`Sec-WebSocket-Protocol: mqtt`。

## 6. 改造工作量评估

| 方案 | 工作量 | 说明 |
|---|---|---|
| 使用当前内置 WebSocket 支持（本项目采用） | **极低（已完成）** | 仅需配置监听器与防火墙；无第三方依赖；与 TLS、认证、ACL、动态安全插件完全兼容 |
| 改为 libwebsockets 实现 | 低 | 编译时 `-DWITH_WEBSOCKETS_BUILTIN=OFF` 并链接 libwebsockets；需额外部署/打包 libwebsockets，且部分高级 TLS 能力受限，不建议 |
| 自研/代理层 WebSocket 网关 | 高 | 额外进程、额外端口、认证与 ACL 需二次实现，不推荐 |

**风险与注意事项**

- 反代/负载均衡场景需支持 WebSocket Upgrade（HTTP/1.1、`Upgrade`/`Connection` 头透传），并保持长连接超时足够大（大于 MQTT keepalive，默认 60 秒）。
- 浏览器跨域访问由 WebSocket 自身机制决定；如限制来源，请配置 `websockets_origin`。
- 公网部署建议同时开启 WSS 并关闭明文 1883/9001 或通过防火墙限制来源；管理后台 9883 建议仅在内网或反代后访问。
- 管理后台登录用户必须具备动态安全插件权限（默认安装脚本创建的 `admin` 角色已包含 `$CONTROL/dynamic-security/#`、`$SYS/#` 与主题只读权限）。
