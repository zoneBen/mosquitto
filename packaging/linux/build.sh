#!/usr/bin/env bash
# Build Linux packages (deb / rpm / tar.gz) for one architecture inside a
# container. Invoked by .github/workflows/release.yml, but can also be run
# manually inside an appropriate container:
#
#   PACKAGE_TYPE=deb TARGET_ARCH=amd64 APP_VERSION=1.0.0 build.sh
#
set -euo pipefail

PACKAGE_TYPE="${PACKAGE_TYPE:?PACKAGE_TYPE is required (deb|rpm|targz)}"
TARGET_ARCH="${TARGET_ARCH:-$(uname -m)}"
APP_VERSION="${APP_VERSION:-1.0.0}"
MOSQUITTO_VERSION="$(sed -n 's/^VERSION=//p' "${WORKSPACE:-/workspace}/src/config.mk" 2>/dev/null | head -n 1 | tr -d '\r')"
MOSQUITTO_VERSION="${MOSQUITTO_VERSION:-2.1.4}"
WORKSPACE="${WORKSPACE:-/workspace}"
APP_NAME=mosquitto
PREFIX="/opt/apps/${APP_NAME}"
DEPS=/opt/deps
JOBS="$(nproc 2>/dev/null || echo 2)"
if [ "$JOBS" -gt 4 ]; then JOBS=4; fi

log() { echo "==> $*"; }

# ---------------------------------------------------------------------------
# Distro preparation
# ---------------------------------------------------------------------------
setup_ubuntu() {
    log "Preparing Ubuntu 18.04 build environment"
    export DEBIAN_FRONTEND=noninteractive
    local base security
    if [ "$(uname -m)" = "x86_64" ]; then
        base="http://archive.ubuntu.com/ubuntu"
        security="http://security.ubuntu.com/ubuntu"
    else
        base="http://ports.ubuntu.com/ubuntu-ports"
        security="http://ports.ubuntu.com/ubuntu-ports"
    fi
    cat > /etc/apt/sources.list <<EOF
deb [trusted=yes] ${base}/ bionic main restricted universe multiverse
deb [trusted=yes] ${base}/ bionic-updates main restricted universe multiverse
deb [trusted=yes] ${base}/ bionic-backports main restricted universe multiverse
deb [trusted=yes] ${security}/ bionic-security main restricted universe multiverse
EOF
    apt-get -o Acquire::Check-Valid-Until=false update -qq
    apt-get -o Acquire::Check-Valid-Until=false install -y -qq --no-install-recommends \
        build-essential g++ libssl-dev libmicrohttpd-dev ca-certificates curl xz-utils
}

setup_centos() {
    log "Preparing CentOS 7 build environment"
    local machine vault sclo
    machine="$(uname -m)"
    if [ "$machine" = "aarch64" ]; then
        vault="http://linuxsoft.cern.ch/centos-vault/altarch/7.9.2009"
        sclo="http://linuxsoft.cern.ch/centos-vault/altarch/7.9.2009/sclo/\$basearch/rh/"
    else
        vault="http://linuxsoft.cern.ch/centos-vault/7.9.2009"
        sclo="http://linuxsoft.cern.ch/centos-vault/7.9.2009/sclo/\$basearch/rh/"
    fi
    mkdir -p /etc/yum.repos.d/orig
    mv /etc/yum.repos.d/CentOS-*.repo /etc/yum.repos.d/orig/ 2>/dev/null || true
    cat > /etc/yum.repos.d/CentOS-Base.repo <<EOF
[base]
name=CentOS-7 - Base
baseurl=${vault}/os/\$basearch/
gpgcheck=0
enabled=1

[updates]
name=CentOS-7 - Updates
baseurl=${vault}/updates/\$basearch/
gpgcheck=0
enabled=1

[extras]
name=CentOS-7 - Extras
baseurl=${vault}/extras/\$basearch/
gpgcheck=0
enabled=1
EOF
    cat > /etc/yum.repos.d/CentOS-SCLo.repo <<EOF
[centos-sclo-rh]
name=CentOS-7 - SCLo rh
baseurl=${sclo}
gpgcheck=0
enabled=1
EOF
    yum clean all
    yum_retry() {
        local attempt
        for attempt in 1 2 3 4 5; do
            if yum install -y "$@"; then
                return 0
            fi
            sleep 5
        done
        return 1
    }
    yum_retry gcc gcc-c++ make perl perl-core gnutls-devel ca-certificates curl tar gzip xz rpm-build pkgconfig
    if yum_retry devtoolset-9-gcc devtoolset-9-gcc-c++ >/dev/null 2>&1; then
        log "Using devtoolset-9 toolchain"
        set +u
        # shellcheck disable=SC1091
        source /opt/rh/devtoolset-9/enable
        set -u
    else
        log "devtoolset-9 unavailable, using system GCC $(gcc -dumpversion)"
    fi
}

# ---------------------------------------------------------------------------
# Third-party dependencies
# ---------------------------------------------------------------------------
install_cjson() {
    log "Building cJSON 1.7.18"
    mkdir -p /tmp/builddeps
    cd /tmp/builddeps
    curl -fsSL --retry 3 -o cjson.tar.gz \
        "https://github.com/DaveGamble/cJSON/archive/refs/tags/v1.7.18.tar.gz"
    rm -rf cJSON-1.7.18
    tar -xzf cjson.tar.gz
    cd cJSON-1.7.18
    gcc -O2 -fPIC -shared -Wl,-soname,libcjson.so.1 cJSON.c -lm -o libcjson.so.1.7.18
    mkdir -p "$DEPS/lib" "$DEPS/include/cjson"
    cp cJSON.h "$DEPS/include/cjson/"
    cp libcjson.so.1.7.18 "$DEPS/lib/"
    ln -sf libcjson.so.1.7.18 "$DEPS/lib/libcjson.so.1"
    ln -sf libcjson.so.1.7.18 "$DEPS/lib/libcjson.so"
    ldconfig 2>/dev/null || true
}

install_openssl() {
    log "Building OpenSSL 1.1.1w"
    mkdir -p /tmp/builddeps
    cd /tmp/builddeps
    curl -fsSL --retry 3 -o openssl.tar.gz \
        "https://github.com/openssl/openssl/releases/download/OpenSSL_1_1_1w/openssl-1.1.1w.tar.gz"
    rm -rf openssl-1.1.1w
    tar -xzf openssl.tar.gz
    cd openssl-1.1.1w
    ./config --prefix="$DEPS" --openssldir="$DEPS/ssl" shared
    make -j"$JOBS"
    make install_sw
    ldconfig 2>/dev/null || true
}

install_microhttpd() {
    log "Building libmicrohttpd 0.9.77"
    mkdir -p /tmp/builddeps
    cd /tmp/builddeps
    curl -fsSL --retry 3 -o mhd.tar.gz \
        "https://ftp.gnu.org/gnu/libmicrohttpd/libmicrohttpd-0.9.77.tar.gz"
    rm -rf libmicrohttpd-0.9.77
    tar -xzf mhd.tar.gz
    cd libmicrohttpd-0.9.77
    ./configure --prefix="$DEPS" --disable-doc --disable-examples --disable-curl
    make -j"$JOBS"
    make install
    ldconfig 2>/dev/null || true
}

# ---------------------------------------------------------------------------
# Mosquitto build
# ---------------------------------------------------------------------------
build_mosquitto() {
    log "Building Mosquitto ${MOSQUITTO_VERSION} for ${TARGET_ARCH} (integrated package ${APP_VERSION})"
    cd "$WORKSPACE/src"
    make clean >/dev/null 2>&1 || true
    make -j"$JOBS" \
        VERSION="$MOSQUITTO_VERSION" \
        prefix="$PREFIX" \
        libdir="$PREFIX/lib" \
        WITH_DOCS=no \
        WITH_EDITLINE=no \
        WITH_SQLITE=no \
        WITH_SYSTEMD=no \
        WITH_TESTS=no \
        WITH_TLS=yes \
        WITH_TLS_PSK=yes \
        WITH_WEBSOCKETS=yes \
        WITH_HTTP_API=yes \
        WITH_CONTROL=yes \
        WITH_BRIDGE=yes \
        WITH_PERSISTENCE=yes \
        WITH_SYS_TREE=yes \
        WITH_UNIX_SOCKETS=yes \
        WITH_SHARED_LIBRARIES=yes \
        WITH_STATIC_LIBRARIES=no \
        WITH_BUNDLED_DEPS=yes \
        WITH_MEMORY_TRACKING=yes \
        WITH_STRIP=no \
        CPPFLAGS="-I${DEPS}/include" \
        LDFLAGS="-L${DEPS}/lib -Wl,-rpath,${PREFIX}/lib -Wl,--disable-new-dtags"
}

# ---------------------------------------------------------------------------
# Staging and dependency bundling
# ---------------------------------------------------------------------------
STAGE="$WORKSPACE/.stage"
ROOT="$STAGE/opt/apps/${APP_NAME}"
LIBDIR="$ROOT/lib"

stage_tree() {
    log "Staging install tree"
    rm -rf "$STAGE"
    mkdir -p "$ROOT"/{bin,lib,etc/examples,admin,docs,logs,data,run}
    mkdir -p "$STAGE/usr/lib/systemd/system"

    cd "$WORKSPACE/src"

    install -m 0755 src/mosquitto "$ROOT/bin/mosquitto"
    install -m 0755 apps/mosquitto_ctrl/mosquitto_ctrl "$ROOT/bin/mosquitto_ctrl"
    install -m 0755 apps/mosquitto_passwd/mosquitto_passwd "$ROOT/bin/mosquitto_passwd"
    install -m 0755 apps/mosquitto_signal/mosquitto_signal "$ROOT/bin/mosquitto_signal"
    install -m 0755 apps/db_dump/mosquitto_db_dump "$ROOT/bin/mosquitto_db_dump"
    install -m 0755 client/mosquitto_pub "$ROOT/bin/mosquitto_pub"
    install -m 0755 client/mosquitto_sub "$ROOT/bin/mosquitto_sub"
    install -m 0755 client/mosquitto_rr "$ROOT/bin/mosquitto_rr"

    install -m 0755 lib/libmosquitto.so.1 "$ROOT/lib/libmosquitto.so.1"
    ln -sf libmosquitto.so.1 "$ROOT/lib/libmosquitto.so"
    if [ -f lib/cpp/libmosquittopp.so.1 ]; then
        install -m 0755 lib/cpp/libmosquittopp.so.1 "$ROOT/lib/libmosquittopp.so.1"
        ln -sf libmosquittopp.so.1 "$ROOT/lib/libmosquittopp.so"
    fi

    for plugin in \
        plugins/dynamic-security/mosquitto_dynamic_security.so \
        plugins/acl-file/mosquitto_acl_file.so \
        plugins/password-file/mosquitto_password_file.so \
        plugins/sparkplug-aware/mosquitto_sparkplug_aware.so; do
        if [ -f "$plugin" ]; then
            install -m 0755 "$plugin" "$ROOT/lib/$(basename "$plugin")"
        fi
    done

    cp -a "$WORKSPACE/webadmin/." "$ROOT/admin/"
    install -m 0644 "$WORKSPACE/packaging/linux/mosquitto.conf" "$ROOT/etc/mosquitto.conf"
    cp aclfile.example pwfile.example pskfile.example "$ROOT/etc/examples/" 2>/dev/null || true
    cp mosquitto.conf "$ROOT/etc/examples/mosquitto.conf.example" 2>/dev/null || true
    install -m 0755 "$WORKSPACE/packaging/linux/mosquitto-setup.sh" "$ROOT/bin/mosquitto-setup.sh"

    cp "$WORKSPACE/src/epl-v20" "$ROOT/docs/" 2>/dev/null || true
    cp "$WORKSPACE/src/edl-v10" "$ROOT/docs/" 2>/dev/null || true
    cp "$WORKSPACE/src/README.md" "$ROOT/docs/README-upstream.md" 2>/dev/null || true
    if [ -f "$WORKSPACE/docs/admin-guide.md" ]; then
        cp "$WORKSPACE/docs/admin-guide.md" "$ROOT/docs/admin-guide.md"
    fi

    install -m 0644 "$WORKSPACE/packaging/linux/mosquitto.service" \
        "$STAGE/usr/lib/systemd/system/mosquitto.service"

    chmod 0755 "$ROOT/bin/"* "$ROOT/lib/"*.so* 2>/dev/null || true

    # Strip debug information to keep packages compact.
    if command -v strip >/dev/null 2>&1; then
        for f in "$ROOT/bin/"*; do
            [ -f "$f" ] && strip --strip-unneeded "$f" 2>/dev/null || true
        done
        for f in "$ROOT/lib/"*.so*; do
            [ -f "$f" ] && [ ! -L "$f" ] && strip --strip-unneeded "$f" 2>/dev/null || true
        done
    fi
}

collect_deps() {
    LD_LIBRARY_PATH="$LIBDIR:${DEPS}/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" ldd "$1" 2>/dev/null | awk '
        /=> \// {print $1 " " $3; next}
        /^\// {print $1 " " $1}
    '
}

is_glibc_core() {
    case "$1" in
        libc.so.*|libm.so.*|libdl.so.*|libpthread.so.*|librt.so.*|libresolv.so.*) return 0 ;;
        libutil.so.*|libnsl.so.*|libanl.so.*|libmvec.so.*|libBrokenLocale.so.*) return 0 ;;
        libnss_*.so.*|libgcc_s.so.*|ld-linux*.so.*|ld-musl*.so.*|linux-vdso.so.*) return 0 ;;
    esac
    return 1
}

bundle_libs() {
    log "Bundling runtime shared libraries"
    local round added f name path
    for round in 1 2 3 4 5 6; do
        added=0
        while IFS= read -r f; do
            while read -r name path; do
                [ -n "$path" ] || continue
                if is_glibc_core "$name"; then continue; fi
                if [ -e "$LIBDIR/$name" ]; then continue; fi
                if [ -f "$path" ]; then
                    cp -L "$path" "$LIBDIR/$name"
                    chmod 0755 "$LIBDIR/$name"
                    added=$((added + 1))
                fi
            done < <(collect_deps "$f")
        done < <(find "$ROOT/bin" "$ROOT/lib" -maxdepth 1 -type f \( -perm -u+x -o -name '*.so*' \) 2>/dev/null | sort)
        if [ "$added" -eq 0 ]; then break; fi
    done
    log "Bundled libraries:"
    ls -1 "$LIBDIR" | sed 's/^/    /'
}

# ---------------------------------------------------------------------------
# Package creation
# ---------------------------------------------------------------------------
create_targz() {
    log "Creating tar.gz package"
    local name="mosquitto-${APP_VERSION}-linux-${TARGET_ARCH}"
    local pkgdir="$WORKSPACE/.pkg/${name}"
    rm -rf "$pkgdir"
    mkdir -p "$pkgdir/systemd" "$pkgdir/opt/apps"
    cp -a "$ROOT" "$pkgdir/opt/apps/${APP_NAME}"
    install -m 0644 "$WORKSPACE/packaging/linux/mosquitto.service" "$pkgdir/systemd/mosquitto.service"
    install -m 0755 "$WORKSPACE/packaging/linux/install.sh" "$pkgdir/install.sh"
    install -m 0755 "$WORKSPACE/packaging/linux/uninstall.sh" "$pkgdir/uninstall.sh"
    cat > "$pkgdir/README.txt" <<EOF
Mosquitto 集成版 ${APP_VERSION}（基于 Mosquitto ${MOSQUITTO_VERSION}，${TARGET_ARCH}）通用安装包

安装：sudo ./install.sh
卸载：sudo ./uninstall.sh

安装目录：/opt/apps/${APP_NAME}
管理后台：http://<服务器IP>:9883/
WebSocket：ws://<服务器IP>:9001/mqtt
EOF
    mkdir -p "$WORKSPACE/dist"
    tar -C "$WORKSPACE/.pkg" -czf "$WORKSPACE/dist/${name}.tar.gz" "$name"
}

create_deb() {
    local deb_arch="${DEB_ARCH:-$TARGET_ARCH}"
    log "Creating deb package (${deb_arch})"
    local work="$WORKSPACE/.pkg/deb"
    rm -rf "$work"
    mkdir -p "$work/data/opt/apps" "$work/control"
    cp -a "$ROOT" "$work/data/opt/apps/${APP_NAME}"
    mkdir -p "$work/data/lib/systemd/system"
    install -m 0644 "$WORKSPACE/packaging/linux/mosquitto.service" "$work/data/lib/systemd/system/mosquitto.service"

    local size
    size="$(du -sk "$work/data" | cut -f1)"
    cat > "$work/control/control" <<EOF
Package: mosquitto
Version: ${APP_VERSION}-1
Section: net
Priority: optional
Architecture: ${deb_arch}
Depends: libc6 (>= 2.27), passwd
Maintainer: Mosquitto Packaging <packaging@localhost>
Installed-Size: ${size}
Description: Mosquitto MQTT Broker integrated package with Chinese web admin console
 Integrated package version ${APP_VERSION}, based on Eclipse Mosquitto ${MOSQUITTO_VERSION}.
 This package includes the broker, client utilities, dynamic-security plugin,
 built-in WebSocket support and a Chinese web administration console. Default
 runtime, configuration, log and data directories are under /opt/apps/mosquitto.
EOF
    echo "/opt/apps/${APP_NAME}/etc/mosquitto.conf" > "$work/control/conffiles"
    install -m 0755 "$WORKSPACE/packaging/deb/postinst" "$work/control/postinst"
    install -m 0755 "$WORKSPACE/packaging/deb/prerm" "$work/control/prerm"
    install -m 0755 "$WORKSPACE/packaging/deb/postrm" "$work/control/postrm"

    printf '2.0\n' > "$work/debian-binary"
    tar -C "$work/control" --owner=0 --group=0 --numeric-owner -czf "$work/control.tar.gz" .
    tar -C "$work/data" --owner=0 --group=0 --numeric-owner -czf "$work/data.tar.gz" .

    mkdir -p "$WORKSPACE/dist"
    local out="$WORKSPACE/dist/mosquitto_${APP_VERSION}-1_${deb_arch}.deb"
    rm -f "$out"
    ( cd "$work" && ar rc "$out" debian-binary control.tar.gz data.tar.gz )
}

create_rpm() {
    log "Creating rpm package"
    local work="$WORKSPACE/.pkg/rpm"
    rm -rf "$work"
    mkdir -p "$work/rpmbuild"/{BUILD,RPMS,SOURCES,SPECS,SRPMS,BUILDROOT}
    local spec="$work/mosquitto.spec"
    sed -e "s|@VERSION@|${APP_VERSION}|g" -e "s|@STAGE@|${STAGE}|g" \
        "$WORKSPACE/packaging/rpm/mosquitto.spec.in" > "$spec"
    rpmbuild --define "_topdir $work/rpmbuild" -bb "$spec"
    mkdir -p "$WORKSPACE/dist"
    find "$work/rpmbuild/RPMS" -name '*.rpm' -exec cp -f {} "$WORKSPACE/dist/" \;
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
main() {
    if command -v apt-get >/dev/null 2>&1; then
        setup_ubuntu
        install_cjson
    elif command -v yum >/dev/null 2>&1; then
        setup_centos
        install_openssl
        install_microhttpd
        install_cjson
    else
        echo "Unsupported build container: neither apt-get nor yum found" >&2
        exit 1
    fi

    export PKG_CONFIG_PATH="${DEPS}/lib/pkgconfig:${PKG_CONFIG_PATH:-}"
    export LD_LIBRARY_PATH="${DEPS}/lib:${LD_LIBRARY_PATH:-}"

    build_mosquitto
    stage_tree
    bundle_libs
    chown -R root:root "$STAGE"

    mkdir -p "$WORKSPACE/.pkg" "$WORKSPACE/dist"
    case "$PACKAGE_TYPE" in
        deb) create_deb ;;
        rpm) create_rpm ;;
        targz) create_targz ;;
        *) echo "Unknown PACKAGE_TYPE: $PACKAGE_TYPE" >&2; exit 1 ;;
    esac

    log "Artifacts:"
    ls -lh "$WORKSPACE/dist"

    if [ -n "${HOST_UID:-}" ] && [ -n "${HOST_GID:-}" ]; then
        chown -R "${HOST_UID}:${HOST_GID}" "$WORKSPACE/dist" "$WORKSPACE/src" 2>/dev/null || true
    fi
    rm -rf "$STAGE" "$WORKSPACE/.pkg"
}

main "$@"
