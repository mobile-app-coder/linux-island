#!/usr/bin/python3
"""Install or disable only this extension, preserving other GNOME settings."""
from pathlib import Path
import json
import shutil
import subprocess
import sys
import tempfile
from gi.repository import Gio, GLib

root = Path(__file__).resolve().parent
src = root / 'extension'
uuid = json.loads((src/'metadata.json').read_text())['uuid']
dest = Path(GLib.get_user_data_dir())/'gnome-shell/extensions'/uuid
settings = Gio.Settings.new('org.gnome.shell')
if sys.argv[1:] not in [[], ['--restore']]:
    raise SystemExit('Usage: ./install.py [--restore]')
restore = '--restore' in sys.argv
if not restore:
    if not subprocess.check_output(['gnome-shell','--version'],text=True).startswith('GNOME Shell 50.'):
        raise SystemExit('This extension is built for GNOME Shell 50.')
    dest.parent.mkdir(parents=True,exist_ok=True)
    if dest.is_symlink():
        raise SystemExit('Destination is a symlink. No changes made.')
    if dest.exists() and not (dest/'.island-managed').exists():
        raise SystemExit('An unmanaged extension exists at this location.')
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        staged = Path(tmp)/uuid
        shutil.copytree(src,staged,ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
        subprocess.run(['glib-compile-schemas','--strict',str(staged/'schemas')], check=True)
        (staged/'.island-managed').touch()
        previous = Path(tmp)/'previous'
        if dest.exists():
            dest.rename(previous)
        try:
            staged.rename(dest)
        except Exception:
            if previous.exists():
                previous.rename(dest)
            raise
    print('Installed',dest)
    command = Path.home()/'.local/bin/island-tasks'
    command.parent.mkdir(parents=True,exist_ok=True)
    if not command.is_symlink() and not command.exists():
        command.symlink_to(dest/'island-tasks')
    if command.resolve() != dest/'island-tasks':
        print('Left an unrelated command untouched at',command)
    else:
        print('Task command',command)

enabled = [s for s in settings.get_strv('enabled-extensions') if s != uuid]
if not restore:
    disabled = [s for s in settings.get_strv('disabled-extensions') if s != uuid]
    if not settings.set_strv('disabled-extensions', disabled):
        raise SystemExit('Could not remove this extension from disabled-extensions')
    enabled.append(uuid)
if not settings.set_strv('enabled-extensions',enabled):
    raise SystemExit('Could not update enabled-extensions')
# Ubuntu's indicator extension sets icon size and padding directly on the
# actor. Save the user's values so --restore only undoes our preferences.
indicator_schema = 'org.gnome.shell.extensions.appindicator'
if Gio.SettingsSchemaSource.get_default().lookup(indicator_schema, True):
    tray = Gio.Settings.new(indicator_schema)
    backup = Path(GLib.get_user_state_dir())/'shahriyor-island'/'tray.json'
    prefs = {'icon-size': 20, 'compact-mode-enabled': False}
    if not restore and not backup.exists():
        backup.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        backup.write_text(json.dumps({
            k: tray.get_user_value(k).unpack() if tray.get_user_value(k) is not None else None
            for k in prefs
        }))
    if not restore:
        for k, value in prefs.items():
            tray[k] = value
    elif backup.exists():
        old = json.loads(backup.read_text())
        for k, value in prefs.items():
            if tray[k] != value:
                continue
            if old[k] is None:
                tray.reset(k)
            else:
                tray[k] = old[k]
        backup.unlink()
Gio.Settings.sync()
print('Island disabled. Original panel restored.' if restore else 'Enabled for this user.')
