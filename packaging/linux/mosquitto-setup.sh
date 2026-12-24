#!/bin/sh
# Idempotent post-install initialisation for /opt/apps/mosquitto.
# Called by deb/rpm maintainer scripts and by install.sh.
set -e

APP_DIR="${MOSQUITTO_APP_DIR:-/opt/apps/mosquitto}"

if ! getent group mosquitto >/dev/null 2>&1; then
    groupadd --system mosquitto 2>/dev/null || groupadd -r mosquitto 2>/dev/null || true
fi
if ! getent passwd mosquitto >/dev/null 2>&1; then
    useradd --system --home-dir "$APP_DIR" --no-create-home --shell /usr/sbin/nologin --gid mosquitto mosquitto 2>/dev/null \
        || useradd -r -M -d "$APP_DIR" -s /sbin/nologin -g mosquitto mosquitto 2>/dev/null \
        || true
fi

mkdir -p "$APP_DIR/etc" "$APP_DIR/logs" "$APP_DIR/data" "$APP_DIR/run"

# Generate the initial dynamic-security configuration with a random admin password.
if [ ! -f "$APP_DIR/etc/dynamic-security.json" ] && [ -x "$APP_DIR/bin/mosquitto_ctrl" ]; then
    pw=""
    if [ -r /dev/urandom ]; then
        pw=$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom 2>/dev/null | head -c 20 || true)
    fi
    if [ -z "$pw" ]; then
        pw=$(date +%s%N 2>/dev/null | sha256sum 2>/dev/null | cut -c1-20 || true)
    fi
    if [ -z "$pw" ]; then
        pw="MosqAdmin$(date +%s)"
    fi
    if LD_LIBRARY_PATH="$APP_DIR/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
        "$APP_DIR/bin/mosquitto_ctrl" dynsec init "$APP_DIR/etc/dynamic-security.json" admin "$pw" >/dev/null 2>&1; then
        umask 077
        {
            echo "Mosquitto 管理后台初始账号信息"
            echo "登录地址: http://<服务器IP>:9883/"
            echo "用户名:   admin"
            echo "密码:     $pw"
            echo "WebSocket: ws://<服务器IP>:9001/mqtt"
            echo "首次登录后请立即修改密码，并删除本文件。"
        } > "$APP_DIR/etc/initial-admin-password.txt"
        chmod 600 "$APP_DIR/etc/initial-admin-password.txt"
        chown root:root "$APP_DIR/etc/initial-admin-password.txt" 2>/dev/null || true
    else
        echo "Warning: failed to initialise dynamic-security.json with mosquitto_ctrl" >&2
    fi
fi

# Runtime directories and files must be writable by the broker user, because
# the dynamic security plugin rewrites dynamic-security.json on every change.
chown -R mosquitto:mosquitto "$APP_DIR/etc" "$APP_DIR/logs" "$APP_DIR/data" "$APP_DIR/run" 2>/dev/null || true
chmod 750 "$APP_DIR/etc" "$APP_DIR/logs" "$APP_DIR/data" "$APP_DIR/run" 2>/dev/null || true
[ -f "$APP_DIR/etc/mosquitto.conf" ] && chmod 640 "$APP_DIR/etc/mosquitto.conf" 2>/dev/null || true
[ -f "$APP_DIR/etc/dynamic-security.json" ] && chmod 640 "$APP_DIR/etc/dynamic-security.json" 2>/dev/null || true
if [ -f "$APP_DIR/etc/initial-admin-password.txt" ]; then
    chown root:root "$APP_DIR/etc/initial-admin-password.txt" 2>/dev/null || true
    chmod 600 "$APP_DIR/etc/initial-admin-password.txt" 2>/dev/null || true
fi

exit 0
