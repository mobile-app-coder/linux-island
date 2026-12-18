"""Silent MPRIS fixture for the private headless session bus."""
import os
import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

if os.getenv('ISLAND_HEADLESS_TEST') != '1' or os.getenv('GSETTINGS_BACKEND') != 'keyfile':
    raise SystemExit("Use tests/headless.sh")

ROOT = 'org.mpris.MediaPlayer2'
PLAYER = ROOT + '.Player'
PROPS = 'org.freedesktop.DBus.Properties'


class Player(dbus.service.Object):
    status = 'Playing'
    track = 0

    def metadata(self):
        titles = ['A short video with a very long title that should fit the player', 'Audio test']
        return dbus.Dictionary({'xesam:title': titles[self.track],
                                'xesam:artist': dbus.Array(['Studio'], signature='s')}, signature='sv')

    @dbus.service.method(PROPS, in_signature='s', out_signature='a{sv}')
    def GetAll(self, interface):
        if interface == ROOT:
            return {'Identity': 'Test player', 'CanRaise': False}
        return {'PlaybackStatus': self.status, 'CanPlay': True, 'CanPause': True,
                'CanGoNext': True, 'CanGoPrevious': True, 'CanControl': True, 'Metadata': self.metadata()}

    @dbus.service.signal(PROPS, signature='sa{sv}as')
    def PropertiesChanged(self, interface, changed, invalidated):
        pass

    @dbus.service.method(PLAYER)
    def PlayPause(self):
        self.status = 'Paused' if self.status == 'Playing' else 'Playing'
        self.PropertiesChanged(PLAYER, {'PlaybackStatus': self.status}, [])

    @dbus.service.method(PLAYER)
    def Next(self):
        self.track = 1
        self.PropertiesChanged(PLAYER, {'Metadata': self.metadata()}, [])

    @dbus.service.method(PLAYER)
    def Previous(self):
        self.track = 0
        self.PropertiesChanged(PLAYER, {'Metadata': self.metadata()}, [])


DBusGMainLoop(set_as_default=True)
name = dbus.service.BusName(ROOT + '.IslandTest', dbus.SessionBus())
player = Player(name, '/org/mpris/MediaPlayer2')
GLib.MainLoop().run()
