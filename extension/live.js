// One-time migration from the original cached extension.js, run from Looking Glass.
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import IslandLoader from './loader.js';

const uuid = 'island@shahriyor.local';
const manager = Main.extensionManager;
const ext = manager.lookup(uuid);
if (!ext) {
    const {default: Gio} = await import('gi://Gio');
    const dir = Gio.File.new_for_path(global.userdatadir + '/extensions/' + uuid);
    await manager.loadExtension(manager.createExtensionObject(uuid,dir,2));
} else if (!(ext.stateObj instanceof IslandLoader)) {
    if (!ext.stateObj?.alive) throw Error('Enable Island first');
    const previous = ext.stateObj;
    const loader = new IslandLoader({...ext.metadata,dir:ext.dir,path:ext.path});
    previous.disable();
    try {
        await loader.enable();
        ext.stateObj = loader;
    } catch (e) {
        previous.enable();
        throw e;
    }
}
