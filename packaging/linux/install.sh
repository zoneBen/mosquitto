#!/bin/sh
# Mosquitto 通用 tar.gz 包安装脚本
set -e

APP_DIR=/opt/apps/mosquitto
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
PKG_ROOT="$SCRIPT_DIR/opt/apps/mosquitto"

if [ "$(id -u)" -ne 0 ]; then
    echo "错误：请使用 root 权限运行本安装脚本。" >&2
    exit 1
fi

if [ ! -d "$PKG_ROOT" ]; then
    echo "错误：安装包内容不完整，未找到 $PKG_ROOT" >&2
    exit 1
fi

mkdir -p /opt/apps "$APP_DIR/etc" "$APP_DIR/logs" "$APP_DIR/data" "$APP_DIR/run"

# 覆盖程序文件，保留已有的配置、日志与数据
for dir in bin lib admin docs; do
    if [ -d "$PKG_ROOT/$dir" ]; then
        rm -rf "$APP_DIR/$dir"
        cp -a "$PKG_ROOT/$dir" "$APP_DIR/$dir"
    fi
done

if [ -f "$PKG_ROOT/etc/mosquitto.conf" ] && [ ! -f "$APP_DIR/etc/mosquitto.conf" ]; then
    cp "$PKG_ROOT/etc/mosquitto.conf" "$APP_DIR/etc/mosquitto.conf"
fi
if [ -d "$PKG_ROOT/etc/examples" ]; then
    mkdir -p "$APP_DIR/etc/examples"
    for f in "$PKG_ROOT/etc/examples"/*; do
        [ -f "$f" ] || continue
        base=$(basename "$f")
        [ -f "$APP_DIR/etc/examples/$base" ] || cp "$f" "$APP_DIR/etc/examples/$base"
    done
fi

# 安装 systemd 服务
if [ -d /usr/lib/systemd/system ]; then
    UNIT_DIR=/usr/lib/systemd/system
elif [ -d /lib/systemd/system ]; then
    UNIT_DIR=/lib/systemd/system
else
    UNIT_DIR=/etc/systemd/system
fi
mkdir -p "$UNIT_DIR"
install -m 0644 "$SCRIPT_DIR/systemd/mosquitto.service" "$UNIT_DIR/mosquitto.service"

chmod +x "$APP_DIR/bin/"* 2>/dev/null || true

# 创建运行用户、初始化动态安全配置与随机管理员密码
"$APP_DIR/bin/mosquitto-setup.sh"

if [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload
    systemctl enable mosquitto.service
    systemctl restart mosquitto.service
    echo "Mosquitto 服务已启动并设置为开机自启动。"
else
    echo "未检测到运行中的 systemd，已安装服务文件，请稍后手动启用："
    echo "  systemctl daemon-reload && systemctl enable --now mosquitto.service"
fi

echo ""
echo "安装完成！"
echo "  安装目录：$APP_DIR"
echo "  管理后台：http://<服务器IP>:9883/"
echo "  MQTT 端口：1883"
echo "  WebSocket：ws://<服务器IP>:9001/mqtt"
if [ -f "$APP_DIR/etc/initial-admin-password.txt" ]; then
    echo "  初始管理员信息：$APP_DIR/etc/initial-admin-password.txt"
    cat "$APP_DIR/etc/initial-admin-password.txt"
fi
