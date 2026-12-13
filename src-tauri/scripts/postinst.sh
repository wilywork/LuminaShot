#!/bin/sh
set -e

start_for_user() {
    TARGET_USER="$1"
    [ -z "$TARGET_USER" ] || [ "$TARGET_USER" = "root" ] && return 0
    TARGET_UID=$(id -u "$TARGET_USER" 2>/dev/null || true)
    [ -z "$TARGET_UID" ] || [ "$TARGET_UID" -eq 0 ] && return 0

    # If already running for this user, do nothing
    pgrep -u "$TARGET_USER" -x luminashot >/dev/null 2>&1 && return 0

    # 1. Try systemd-run --machine=USER@ --user
    if systemd-run --machine="${TARGET_USER}@" --user --no-block /usr/bin/luminashot --autostart >/dev/null 2>&1; then
        return 0
    fi

    # 2. Try runuser with systemd-run --user
    if runuser -u "$TARGET_USER" -- env XDG_RUNTIME_DIR="/run/user/${TARGET_UID}" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/${TARGET_UID}/bus" systemd-run --user --no-block /usr/bin/luminashot --autostart >/dev/null 2>&1; then
        return 0
    fi

    # 3. Direct background launch via runuser
    WAYLAND_DISP=""
    for s in /run/user/"$TARGET_UID"/wayland-*; do
        if [ -S "$s" ]; then
            WAYLAND_DISP=$(basename "$s")
            break
        fi
    done

    runuser -u "$TARGET_USER" -- env \
        XDG_RUNTIME_DIR="/run/user/${TARGET_UID}" \
        DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/${TARGET_UID}/bus" \
        ${WAYLAND_DISP:+WAYLAND_DISPLAY="$WAYLAND_DISP"} \
        DISPLAY="${DISPLAY:-:0}" \
        nohup /usr/bin/luminashot --autostart >/dev/null 2>&1 &
}

# The running app owns the restart after an upgrade.
if [ "${1:-}" = "configure" ] && [ -z "${2:-}" ]; then
    # If installed via sudo, start for the sudo user
    if [ -n "$SUDO_USER" ] && [ "$SUDO_USER" != "root" ]; then
        start_for_user "$SUDO_USER"
    fi

    # If installed via GUI / desktop package manager, find active user
    if command -v loginctl >/dev/null 2>&1; then
        for session in $(loginctl list-sessions --no-legend 2>/dev/null | awk '{print $1}'); do
            s_user=$(loginctl show-session -p Name --value "$session" 2>/dev/null || true)
            s_class=$(loginctl show-session -p Class --value "$session" 2>/dev/null || true)
            s_state=$(loginctl show-session -p State --value "$session" 2>/dev/null || true)
            if [ "$s_state" = "active" ] && [ "$s_class" = "user" ] && [ -n "$s_user" ] && [ "$s_user" != "root" ]; then
                start_for_user "$s_user"
            fi
        done
    fi
fi

exit 0
