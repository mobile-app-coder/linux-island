from pathlib import Path
import gi
gi.require_version('Gtk', '4.0')
from gi.repository import Gtk, GLib
app = Gtk.Application(application_id="local.shahriyor.IslandTest")

def start(app):
    window = Gtk.ApplicationWindow(application=app, title="Island full-screen test")
    window.set_child(Gtk.Label(label="Fullscreen test"))
    click = Gtk.GestureClick()
    click.connect('pressed', lambda *_: (Path.home() / 'received').touch())
    window.add_controller(click)
    window.maximize()
    window.present()
    GLib.timeout_add(1850, window.fullscreen)
    GLib.timeout_add(8650, window.unfullscreen)
    def check_switch():
        if not (Path.home() / "switch").exists():
            return True
        other = Gtk.ApplicationWindow(application=app, title="Second window")
        other.present()
        return False
    GLib.timeout_add(50, check_switch)
    GLib.timeout_add_seconds(24, app.quit)
app.connect('activate', start)
app.run([])
