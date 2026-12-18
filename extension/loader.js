import GLib from 'gi://GLib';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

// GNOME caches extension.js until logout. A content key lets a normal
// disable/enable load a new build without reimporting it on every unlock.
export default class IslandLoader extends Extension {
    async enable() {
        const file = this.dir.get_child('island.js');
        const [, bytes] = file.load_contents(null);
        const key = GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, new GLib.Bytes(bytes));
        const {default: Island} = await import(file.get_uri() + '?build=' + key);
        this.island = new Island(this.metadata);
        this.island.enable();
        console.log('Island active build ' + key.slice(0,12));
    }

    disable() {
        this.island?.disable();
        this.island = null;
    }
}
