# Mosquitto 集成版 v1.0.3 中文管理后台使用说明

> 集成程序独立版本：v1.0.3；底层 Broker 基于 Eclipse Mosquitto 2.1.4。

## 1. 访问方式

- 管理后台地址：`http://<服务器IP>:9883/`
- MQTT 端口：`<服务器IP>:1883`
- MQTT over WebSocket：`ws://<服务器IP>:9001/mqtt`（管理后台登录页无需填写地址，自动按当前访问主机与 9001 端口识别）
- 管理后台通过浏览器的 WebSocket 直连 Broker，使用动态安全插件（dynsec）账号登录并调用 `$CONTROL/dynamic-security/v1` 管理接口。

> 默认接入模式为**匿名开放**：MQTT 客户端无需用户名密码即可连接 1883/9001 并使用全部主题权限（由默认 `anonymous` 用户组与 `anonymous` 角色授权）。管理后台始终需要管理员账号登录。可在“访问控制 → 接入认证模式”中一键关闭匿名访问，切换为用户名/密码认证模式。

首次安装时，安装脚本会自动生成随机管理员密码并写入：

- Linux：`/opt/apps/mosquitto/etc/initial-admin-password.txt`（仅 root 可读）
- Windows：`C:\opt\apps\mosquitto\etc\initial-admin-password.txt`（仅管理员组可读）

默认用户名为 `admin`。**首次登录后请立即在“系统信息 → 修改当前账号密码”中修改密码，并删除该初始密码文件。**

## 2. 功能说明

### 运行概览
查看授权用户数、在线连接数、角色/用户组数量、监听端口、默认 ACL 策略以及 `$SYS` 运行指标。

### 用户管理（添加授权用户）
- 新建用户：用户名、密码（至少 6 位）、可选客户端 ID 绑定、显示名称、描述。
- 分配角色：角色决定该用户可发布/接收/订阅/退订哪些主题。
- 加入用户组：继承用户组绑定的角色权限，用户自身角色与用户组权限共同生效。
- 重置密码：重置后该用户在线连接会被强制断开，需使用新密码重新连接。
- 启用/禁用：禁用后账号无法登录，已有连接会被断开。
- 删除用户：删除后不可恢复。

### 角色与权限
管理 ACL 权限模板。规则由以下字段组成：

| 字段 | 说明 |
|---|---|
| 权限类型 | `publishClientSend` 发布到 Broker；`publishClientReceive` 从 Broker 接收；`subscribeLiteral` 精确订阅；`subscribePattern` 通配符订阅；`unsubscribeLiteral` 精确退订；`unsubscribePattern` 通配符退订 |
| 主题 | 支持 `+`（单层通配）与 `#`（多层通配），例如 `sensor/+/temp`、`devices/#` |
| 允许/拒绝 | 命中第一条规则后立即生效；建议拒绝规则设置更高优先级 |
| 优先级 | 数值越大越优先，范围 -100000 ~ 100000 |

> 注意：`publishClientReceive` 同时控制只读 HTTP API（`/api/v1/*`）的访问，管理员角色需保留 `#` 的接收权限；管理后台登录账号还需要 `$CONTROL/dynamic-security/#` 的发布、接收与订阅权限（安装时初始化的 `admin` 角色已满足）。

### 用户组管理
将多个用户组织在一起统一分配角色；可随时调整组内角色与成员，变更会对在线连接执行强制刷新使其重新鉴权。

### 访问控制
- **接入认证模式**：默认开启“允许匿名访问”（匿名开放模式，客户端免密连接并拥有全部主题权限）。关闭后立即切换为“用户名密码认证模式”：匿名连接被拒绝并断开现有匿名连接，必须使用已授权账号登录。
- **匿名用户组**：匿名开放模式下匿名客户端继承的用户组，默认配置为 `anonymous`，其关联角色 `anonymous` 拥有 `#` 全部主题的发布、接收、订阅、退订权限。
- **默认权限策略**：已认证用户的角色/用户组规则均未命中主题时采用的默认值。切换为用户名密码认证模式后建议保持默认拒绝，以实现精确权限控制。

### 系统信息
查看 Broker 版本、WebSocket 地址、当前管理客户端 ID、监听端口列表、`$SYS` 指标，并可修改当前账号密码。

## 3. 配置文件与目录

Linux 安装目录（所有运行、日志、配置目录均在 `/opt/apps/mosquitto/` 下）：

```
/opt/apps/mosquitto/
├── bin/                 可执行文件与 mosquitto-setup.sh
├── lib/                 动态库、插件与随包依赖库
├── admin/               中文管理后台静态页面
├── etc/
│   ├── mosquitto.conf   主配置
│   ├── dynamic-security.json  用户/角色/用户组/ACL 配置（自动生成）
│   ├── initial-admin-password.txt 初始管理员密码（首次登录后删除）
│   └── examples/        示例配置
├── logs/                日志目录（mosquitto.log）
├── data/                持久化数据目录
├── run/                 PID 文件目录
└── docs/                文档与许可证
```

systemd 服务文件：`/lib/systemd/system/mosquitto.service`（RPM 为 `/usr/lib/systemd/system/mosquitto.service`），默认 `WantedBy=multi-user.target` 且安装后自动 `enable`，实现开机自启动。

Windows 安装目录（默认 `C:\opt\apps\mosquitto\`）：

```
bin\      mosquitto.exe、mosquitto_ctrl.exe、插件 DLL、mosquitto_tray.exe 及状态图标
etc\      mosquitto.conf、dynamic-security.json、initial-admin-password.txt
logs\     日志目录
data\     持久化数据目录
run\      PID 文件目录
admin\    中文管理后台静态页面
docs\     许可证与文档
scripts\  setup.ps1 初始化脚本
```

Windows 服务名为 `mosquitto`，启动类型为自动。安装程序同时注册登录自启动的托盘程序 `mosquitto_tray.exe`：

- 任务栏通知区域显示 Broker 运行状态（绿色运行中 / 红色已停止 / 灰色未知）。
- 左键单击或双击打开管理后台。
- 右键菜单顶部显示当前运行状态（运行中 / 已停止 / 状态切换中 / 未安装 / 未知）。
- 右键菜单提供：运行、停止、重启、打开管理后台、打开日志目录、打开配置目录、开机自启（勾选切换）、关于、退出。
- 安装程序在桌面创建“Mosquitto 托盘”快捷方式，托盘退出后可双击快捷方式重新启动；程序已运行时再次启动会直接打开管理后台。
- “关于”对话框显示作者信息：小葱 / zh-lei@foxmail.com。
- 普通用户执行服务控制操作时会自动请求管理员权限（UAC）。

## 4. 常用运维命令

Linux：

```bash
systemctl status mosquitto
systemctl restart mosquitto
systemctl stop mosquitto
systemctl start mosquitto
journalctl -u mosquitto -f
tail -f /opt/apps/mosquitto/logs/mosquitto.log
```

备份权限配置：直接备份 `/opt/apps/mosquitto/etc/dynamic-security.json`（其中密码为加盐哈希，请妥善保护）。

防火墙放行端口（按需）：

```bash
# Ubuntu/Debian
sudo ufw allow 1883/tcp
sudo ufw allow 9001/tcp
sudo ufw allow 9883/tcp
# CentOS/RHEL
sudo firewall-cmd --permanent --add-port=1883/tcp
sudo firewall-cmd --permanent --add-port=9001/tcp
sudo firewall-cmd --permanent --add-port=9883/tcp
sudo firewall-cmd --reload
```

手动重置管理员密码（离线修改 dynsec 配置）：

```bash
/opt/apps/mosquitto/bin/mosquitto_ctrl -f /opt/apps/mosquitto/etc/dynamic-security.json \
  dynsec setClientPassword admin '新密码'
systemctl restart mosquitto
```

## 5. 安全建议

1. 修改默认 1883/9001/9883 端口或通过防火墙限制来源 IP。
2. 公网部署请为 MQTT/WebSocket 配置 TLS 证书（`certfile`/`keyfile`），使用 `wss://` 与 HTTPS 反向代理。
3. 默认匿名开放方便快速接入；如需更严格的访问控制，请在“访问控制”中关闭匿名访问并切换为用户名密码模式，再为每个设备/应用创建独立用户与最小权限角色。
4. 定期备份 `dynamic-security.json`，并在变更权限后验证业务连通性。
5. 管理后台 9883 端口如非必要请勿直接暴露到公网。
