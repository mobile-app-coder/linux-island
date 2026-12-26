#!/bin/bash
# Run the extension inside an isolated GNOME Shell with a virtual display.
set -eu
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
unset DISPLAY WAYLAND_DISPLAY XAUTHORITY SESSION_MANAGER GNOME_DESKTOP_SESSION_ID DBUS_SESSION_BUS_ADDRESS
export HOME="$work/home" XDG_DATA_HOME="$work/home/data" XDG_CONFIG_HOME="$work/home/config"
export XDG_CACHE_HOME="$work/home/cache" XDG_RUNTIME_DIR="$work/run" XDG_STATE_HOME="$work/home/state"
export XDG_CURRENT_DESKTOP=GNOME GSETTINGS_BACKEND=keyfile LIBGL_ALWAYS_SOFTWARE=1
export ISLAND_HEADLESS_TEST=1
d="$XDG_DATA_HOME/gnome-shell/extensions/island@shahriyor.local"
mkdir -p "$d" "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"
cp -r ../extension/. "$d/"
glib-compile-schemas --strict "$d/schemas"
cp driver.js "$d"/extension.js
cp player.py "$HOME/"
python3 seed.py
dbus-run-session -- bash -c '
gsettings set org.gnome.shell enabled-extensions "[\"island@shahriyor.local\"]"
gsettings set org.gnome.desktop.interface enable-animations true
gsettings set org.gnome.shell disabled-extensions "[\"ding@rastersoft.com\",\"ubuntu-dock@ubuntu.com\",\"snapd-prompting@canonical.com\",\"snapd-search-provider@canonical.com\",\"web-search-provider@ubuntu.com\",\"tiling-assistant@ubuntu.com\"]"
(sleep 2; WAYLAND_DISPLAY=wayland-test python3 fullscreen.py) &
exec timeout 38s gnome-shell --mode=ubuntu --wayland --headless --no-x11 --virtual-monitor 1280x800 --wayland-display wayland-test --force-animations' >"$work/log" 2>&1 || test "$?" = 124
# IBus can emit disposal errors after the virtual compositor has shut down.
# Check all logs through the final reload assertion, before tearing down D-Bus.
sed -i '/Island loader restart/q' "$work/log"
grep -E 'Island |Clutter-CRITICAL' "$work/log" || true
if grep -qE 'JS ERROR|Extension island@shahriyor.local:|Gjs-CRITICAL|St-CRITICAL|Island (suite|pointer|view) ' "$work/log"; then
    cat "$work/log"
    exit 1
fi
for match in 'protected true true' 'deleted 5 3 true' 'external removal true 4 true' 'today 2 blocked' 'removed 1 true' 'editor values hello 30' 'tasks 5 85 5' 'typing tasks hello' 'unlock ready 4' 'create blocked Claude high' 'reassign Gemini' 'edit 35' 'external true ready true' 'compact time true' 'running time true' 'expanded time true' 'transition time true' 'workarea 46' 'maximized 46 754 0 46' 'tabs clear true' 'group spacing 16 16' 'folded true true 46' 'full screen true true false' 'hover notes true' 'reversed true true true' 'wired submenu true true' 'outside click true true true' 'escape true true' 'switched true true' 'loader restart true 46' 'click 640 22 controls' 'tapped Timer timer' 'tapped Start timer  true' 'live refresh true 46 true' 'player MPRIS passed' 'remaining true' 'indicator true' 'native menu true' 'due stand' 'restored 32 false' 're-enabled [0-9]* 46' 'settings true' 'dismiss true'; do
    grep -q "Island $match" "$work/log" || { echo "Missing expected result $match"; exit 1; }
done
mkdir -p screenshots
cp "$HOME"/{priority,sequence,blocked,new-task,today,remove}.png screenshots/
