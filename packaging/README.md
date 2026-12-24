# 打包说明

## 触发方式

GitHub Actions 工作流位于 [`.github/workflows/release.yml`](../.github/workflows/release.yml)：

- **Tag 自动触发**：推送符合 `v*` 的标签（例如 `git tag v1.0.0 && git push origin v1.0.0`）时自动构建全部安装包，并创建 GitHub Release 上传所有产物。
- **手动触发**：在 Actions 页面选择 `Build Release Packages` → `Run workflow`，可填写集成程序版本号（默认 `1.0.0`），构建结果作为工作流 Artifacts 保存（不自动发布 Release）。

## 产物清单

| 格式 | 架构 | 运行环境 | 产物示例 |
|---|---|---|---|
| deb | amd64 / arm64 / armhf(armv7) | Ubuntu 18.04 及以上（含 Debian 系） | `mosquitto_1.0.0-1_amd64.deb`、`mosquitto_1.0.0-1_arm64.deb`、`mosquitto_1.0.0-1_armhf.deb` |
| rpm | x86_64 / aarch64 | CentOS 7 及以上（含 RHEL 系） | `mosquitto-1.0.0-1.x86_64.rpm`、`mosquitto-1.0.0-1.aarch64.rpm` |
| tar.gz | x86_64 / aarch64 | 通用 Linux（CentOS 7+ / Ubuntu 18+） | `mosquitto-1.0.0-linux-x86_64.tar.gz`、`mosquitto-1.0.0-linux-aarch64.tar.gz` |
| exe | x64(x86_64) | Windows 10 及以上 | `mosquitto-1.0.0-windows-x64-setup.exe` |

> 说明：需求中的 “x86” 按 x86_64（amd64/x64）构建。rpm 与 tar.gz 在 CentOS 7（glibc 2.17）容器中构建并随包携带 OpenSSL 1.1.1、cJSON、libmicrohttpd 及其依赖库，因此可同时兼容 CentOS 7+ 与 Ubuntu 18+；deb 在 Ubuntu 18.04 容器中构建，适配 Ubuntu 18.04 及以上版本。

## 统一安装规范

- 安装前缀：`/opt/apps/mosquitto`（Windows 默认 `C:\opt\apps\mosquitto`）
- 可执行文件：`/opt/apps/mosquitto/bin`
- 动态库与插件：`/opt/apps/mosquitto/lib`（程序通过 RPATH 加载随包依赖库）
- 配置目录：`/opt/apps/mosquitto/etc`
- 日志目录：`/opt/apps/mosquitto/logs`
- 数据目录：`/opt/apps/mosquitto/data`
- PID 目录：`/opt/apps/mosquitto/run`
- 管理后台：`/opt/apps/mosquitto/admin`（HTTP 端口 9883）
- systemd 服务：`mosquitto.service`，安装后自动 `enable` 并启动
- Windows：注册自动启动服务 `mosquitto`，并写入登录自启动托盘程序 `mosquitto_tray.exe`

首次安装自动执行 `mosquitto-setup.sh`（Windows 为 `setup.ps1`）：创建系统用户 `mosquitto`、初始化 `dynamic-security.json`、生成随机管理员密码并保存到 `etc/initial-admin-password.txt`。

默认接入模式为**匿名开放**（`allow_anonymous true`，匿名用户组 `anonymous` 拥有全部主题权限），MQTT 客户端开箱即用；可在管理后台“访问控制 → 接入认证模式”关闭匿名访问，切换为用户名密码认证模式。

## 各格式安装/卸载

### deb（Ubuntu 18+）

```bash
sudo apt install ./mosquitto_1.0.0-1_amd64.deb
# 或
sudo dpkg -i mosquitto_1.0.0-1_amd64.deb
sudo apt-get -f install
```

卸载：`sudo apt remove mosquitto`（保留运行数据）；彻底清理：`sudo apt purge mosquitto`。

### rpm（CentOS 7+）

```bash
sudo rpm -ivh mosquitto-1.0.0-1.x86_64.rpm
# 或
sudo yum localinstall -y mosquitto-1.0.0-1.x86_64.rpm
```

卸载：`sudo rpm -e mosquitto`（同时清理 `/opt/apps/mosquitto` 与运行用户）。

### tar.gz（通用）

```bash
tar -xzf mosquitto-1.0.0-linux-x86_64.tar.gz
cd mosquitto-1.0.0-linux-x86_64
sudo ./install.sh
# 卸载
sudo ./uninstall.sh
```

### exe（Windows 10+）

双击 `mosquitto-1.0.0-windows-x64-setup.exe` 按向导安装；也支持静默安装：

```powershell
mosquitto-1.0.0-windows-x64-setup.exe /S
```

安装完成后：
- 服务 `mosquitto` 自动启动并设置为开机自启
- 托盘程序 `mosquitto_tray.exe` 随当前会话启动并写入登录自启动项
- 管理后台：`http://127.0.0.1:9883/`
- 初始密码：`C:\opt\apps\mosquitto\etc\initial-admin-password.txt`

卸载通过“应用和功能”或 `"C:\opt\apps\mosquitto\Uninstall.exe"` 执行。

## 本地复现构建

Linux 包（需要 Docker，在 Linux 或 Docker Desktop 环境执行）：

```bash
# deb (amd64)
PACKAGE_TYPE=deb TARGET_ARCH=amd64 APP_VERSION=1.0.0 WORKSPACE="$PWD" \
  docker run --rm -v "$PWD:/workspace" -w /workspace \
  -e PACKAGE_TYPE=deb -e TARGET_ARCH=amd64 -e APP_VERSION=1.0.0 \
  ubuntu:18.04 /bin/bash /workspace/packaging/linux/build.sh

# rpm / tar.gz (x86_64)
docker run --rm -v "$PWD:/workspace" -w /workspace \
  -e PACKAGE_TYPE=rpm -e TARGET_ARCH=x86_64 -e APP_VERSION=1.0.0 \
  centos:7 /bin/bash /workspace/packaging/linux/build.sh
```

ARM 架构需要宿主机先启用 QEMU binfmt（GitHub Actions 中由 `docker/setup-qemu-action` 自动完成）。

Windows 安装包由工作流中的 `windows` 任务构建，步骤包括：vcpkg 安装依赖 → CMake 构建 Mosquitto → 编译托盘程序 → NSIS 打包。
