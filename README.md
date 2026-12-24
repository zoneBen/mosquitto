# Mosquitto 集成版 v1.0.0（中文管理后台 + 多平台打包版）

集成程序拥有独立版本号（当前 **v1.0.0**），底层基于 Eclipse Mosquitto 2.1.4 源码（位于 [`src/`](src/)），新增：

1. **中文管理后台**（[`webadmin/`](webadmin/)）
   - 通过 MQTT over WebSocket 连接 Broker，基于动态安全插件（dynsec）实现登录与鉴权
   - 支持用户管理（添加授权用户、重置密码、启用/禁用、绑定客户端 ID）、角色权限（ACL 规则）、用户组、默认 ACL 策略、匿名组、运行概览与系统信息
   - 中文界面、符合国内后台使用习惯，静态资源随安装包部署，由 Broker 的 `http_api` 监听器（9883 端口）提供访问
2. **GitHub Actions 打包流水线**（[`.github/workflows/release.yml`](.github/workflows/release.yml)）
   - 推送 `v*` 标签自动构建并发布 Release，也支持手动 `workflow_dispatch` 触发
   - 产物覆盖：
     - `deb`：amd64 / arm64 / armhf（Ubuntu 18.04+）
     - `rpm`：x86_64 / aarch64（CentOS 7+）
     - `tar.gz`：x86_64 / aarch64（含 `install.sh` / `uninstall.sh`）
     - `exe`：Windows 10+ x64 安装包（含系统托盘状态与控制程序）
   - 所有 Linux 运行/日志/配置/数据目录统一位于 `/opt/apps/mosquitto/`，systemd 服务自动启用开机自启
3. **WebSocket 支持分析与启用**
   - 2.1.4 原生已支持 MQTT over WebSocket（内置实现），默认配置启用 `ws://<IP>:9001/mqtt`
   - 详细评估见 [`docs/websocket-analysis.md`](docs/websocket-analysis.md)

## 文档

- [管理后台使用说明](docs/admin-guide.md)
- [WebSocket 支持能力与改造可行性分析](docs/websocket-analysis.md)
- [打包说明](packaging/README.md)

## 快速体验

安装完成后：

- 管理后台：`http://<服务器IP>:9883/`
- 初始管理员：`admin`，密码见 `/opt/apps/mosquitto/etc/initial-admin-password.txt`（Windows：`C:\opt\apps\mosquitto\etc\initial-admin-password.txt`）
- MQTT：`1883` 端口
- MQTT over WebSocket：`ws://<服务器IP>:9001/mqtt`

## 目录结构

```
.github/workflows/release.yml   CI 打包与发布工作流
webadmin/                       中文管理后台前端（原生 ES Modules，无需构建）
packaging/linux/                Linux 默认配置、systemd 服务、初始化/安装/卸载/构建脚本
packaging/deb/                  deb 维护脚本
packaging/rpm/                  rpm spec 模板
packaging/windows/              Windows 安装包模板、初始化脚本、托盘程序与图标
docs/                           使用说明与 WebSocket 分析报告
src/                            上游 Mosquitto 2.1.4 源码（http_api.c 做了静态资源托管增强）
```
