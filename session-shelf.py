#!/usr/bin/python3
"""Reserve the top row only while GNOME is using its cached first build.

Run once from the existing graphical session. The new extension handles this
natively on the next login, so this is never installed as a startup program.
"""
import os
import subprocess
import gi

os.environ['GDK_BACKEND'] = 'x11'
for name in ('Gtk', 'Gdk', 'GdkX11'):
    gi.require_version(name, '3.0')
from gi.repository import Gtk, Gdk, GdkX11, Gio

HEIGHT = 46
UUID = 'island@shahriyor.local'
settings = Gio.Settings.new('org.gnome.shell')
display = Gdk.Display.get_default()
window = Gtk.Window(title='Island tab clearance')
window.set_accept_focus(False)
window.set_focus_on_map(False)
window.set_decorated(False)
window.set_type_hint(Gdk.WindowTypeHint.DOCK)
window.set_skip_taskbar_hint(True)
window.set_skip_pager_hint(True)
window.stick()
# Only the work-area hint matters. Keep the backing window at a single
# transparent, input-free pixel under the island, never across the screen.
window.set_default_size(1, 1)
window.realize()
window.get_window().set_pass_through(True)
window.get_window().set_opacity(0.0)

def place(*args):
    monitor = display.get_primary_monitor()
    if monitor is None:
        return
    g = monitor.get_geometry()
    window.move(g.x + g.width // 2, g.y)
    window.resize(1, 1)
    display.sync()
    scale = monitor.get_scale_factor()
    values = [0, 0, (g.y + HEIGHT)*scale, 0, 0, 0, 0, 0, g.x*scale,
              (g.x+g.width)*scale-1, 0, 0]
    prop = '_NET_WM_STRUT_PARTIAL'
    subprocess.run(['xprop', '-id', str(window.get_window().get_xid()),
                    '-f', prop, '32c', '-set', prop, ','.join(map(str, values))], check=True)

def enabled():
    return (UUID in settings.get_strv('enabled-extensions') and
            UUID not in settings.get_strv('disabled-extensions') and
            not settings.get_boolean('disable-user-extensions'))

def on_change(*args):
    if not enabled():
        Gtk.main_quit()

if enabled():
    place()
    window.show()
    display.get_default_screen().connect('monitors-changed', place)
    window.connect('destroy', lambda *_: Gtk.main_quit())
    settings.connect('changed', on_change)
    Gtk.main()
