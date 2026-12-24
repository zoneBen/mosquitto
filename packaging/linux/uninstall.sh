#!/bin/sh
# Mosquitto 通用 tar.gz 包卸载脚本
set -e

APP_DIR=/opt/apps/mosquitto

if [ "$(id -u)" -ne 0 ]; then
    echo "错误：请使用 root 权限运行本卸载脚本。" >&2
    exit 1
fi

if [ -d /usr/lib/systemd/system ] && [ -f /usr/lib/systemd/system/mosquitto.service ]; then
    UNIT=/usr/lib/systemd/system/mosquitto.service
elif [ -f /lib/systemd/system/mosquitto.service ]; then
    UNIT=/lib/systemd/system/mosquitto.service
elif [ -f /etc/systemd/system/mosquitto.service ]; then
    UNIT=/etc/systemd/system/mosquitto.service
else
    UNIT=""
fi

if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    systemctl stop mosquitto.service 2>/dev/null || true
    systemctl disable mosquitto.service 2>/dev/null || true
fi
if [ -n "$UNIT" ] && [ -f "$UNIT" ]; then
    rm -f "$UNIT"
fi
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    systemctl daemon-reload 2>/dev/null || true
fi

rm -rf "$APP_DIR"

# 仅当 mosquitto 用户的家目录指向本应用目录时删除该用户
if getent passwd mosquitto >/dev/null 2>&1; then
    home=$(getent passwd mosquitto | cut -d: -f6)
    if [ "$home" = "$APP_DIR" ]; then
        userdel mosquitto 2>/dev/null || true
    fi
fi

echo "Mosquitto 已卸载（包括配置、日志与数据目录 $APP_DIR）。"
