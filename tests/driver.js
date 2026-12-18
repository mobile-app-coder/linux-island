import Clutter from 'gi://Clutter';
// Run only in a throwaway, headless GNOME session.
import Island from './island.js';
import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Tray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
const delay = ms=>new Promise(resolve=>GLib.timeout_add_once(GLib.PRIORITY_DEFAULT,ms,resolve));
export default class Test extends Island {
    enable() {
        if (GLib.getenv('ISLAND_HEADLESS_TEST') !== '1' || GLib.getenv('GSETTINGS_BACKEND') !== 'keyfile')
            throw Error('Requires a dedicated test session');
        super.enable();
        if (this.tested) return;
        this.tested = true;
        this.run().catch(e=>console.error('Island suite',e));
    }
    async run() {
        const find = (name,actor=this.body)=>{
            if (actor.accessible_name===name && actor instanceof St.Button) return actor;
            for (const child of actor.get_children()) {
                const result=find(name,child);
                if (result) return result;
            }
            return null;
        };
        await delay(2300);
        Main.overview.hide();
        await delay(500);
        console.log('Island workarea', Main.layoutManager.getWorkAreaForMonitor(0).y,Main.panel.get_clip(),this.root.x,this.root.width);
        const save = async name=>{
            await delay(450);
            const path = GLib.get_home_dir()+'/'+name+'.png';
            const stream = Gio.File.new_for_path(path).replace(null,false,Gio.FileCreateFlags.NONE,null);
            await new Shell.Screenshot().screenshot_area(304,0,672,640,stream);
            stream.close(null);
            console.log('Island captured',name,this.root.width,this.root.height);
        };
        const checkTime = () => [this.time,this.orangeTime,this.greenTime].every(label=>{
            if (!label.visible) return true;
            const text = label.clutter_text;
            const layout = text.get_layout();
            return !layout.is_ellipsized() && layout.get_pixel_size()[0] <= text.width &&
                layout.get_pixel_size()[1] <= text.height;
        });
        await save('compact');
        console.log('Island compact time',checkTime());
        const frame = global.display.focus_window?.get_frame_rect();
        console.log('Island maximized',frame?.y,frame?.height,this.root.y,this.root.height);
        console.log('Island tabs clear', frame.y >= this.root.y + this.root.height);
        await delay(1150);
        try {
            const seat=global.stage.context.get_backend().get_default_seat();
            const ptr=seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
            const motion=(x,y)=>ptr.notify_absolute_motion(GLib.get_monotonic_time(),x,y);
            const tap=async(x,y)=>{
                motion(x,y);
                await delay(65);
                ptr.notify_button(GLib.get_monotonic_time(),1,Clutter.ButtonState.PRESSED);
                await delay(50);
                ptr.notify_button(GLib.get_monotonic_time(),1,Clutter.ButtonState.RELEASED);
                await delay(290);
                console.log('Island click',x,y,this.view,this.clock.timing);
            };
            console.log('Island full screen',global.display.get_monitor_in_fullscreen(0),this.root.visible, Main.layoutManager.panelBox.visible);
            this.root.connect("notify::hover",()=>console.log("Island hover signal",this.root.hover));
            motion(140,321); await delay(140);
            motion(640,24); await delay(120);
            motion(640,22);
            await delay(610);
            console.log('Island hover',this.view,this.root.hover,global.get_pointer());
            console.log('Island expanded time',checkTime());
            const expandedWidth=this.root.width;
            motion(700,510);
            await delay(210);
            const partial = this.progress;
            console.log('Island transition time',checkTime());
            motion(640,22);
            await delay(380);
            console.log('Island reversed',partial>0 && partial<1,this.progress===1,this.peek);
            motion(700,510);
            await delay(570);
            console.log('Island folded',!this.view,this.root.width < expandedWidth,this.root.height);
            await tap(640,22);
            const click = async name=>{
                const actor=find(name);
                const [x,y]=actor.get_transformed_position();
                await tap(Math.round(x+actor.width/2),Math.round(y+actor.height/2));
                console.log('Island tapped',name,this.view,this.clock.timing);
            };
            await click('Timer');
            await click('Start timer');
            await tap(640,535);
            this.clock.reset();
            this.show('timer');
            await delay(380);
            await tap(245,430);
            await delay(100);
            console.log('Island outside click',!this.view,!!global.display.focus_window,
                Gio.File.new_for_path(GLib.get_home_dir()+'/received').query_exists(null));
            this.show('controls');
            await delay(400);
            const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
            keyboard.notify_keyval(GLib.get_monotonic_time(),Clutter.KEY_Escape,Clutter.KeyState.PRESSED);
            await delay(70);
            keyboard.notify_keyval(GLib.get_monotonic_time(),Clutter.KEY_Escape,Clutter.KeyState.RELEASED);
            await delay(380);
            console.log('Island escape',!this.view,!!global.display.focus_window);
            this.show('move');
            const focus = global.display.focus_window;
            Gio.File.new_for_path(GLib.get_home_dir()+'/switch').create(Gio.FileCreateFlags.NONE,null).close(null);
            await delay(820);
            console.log('Island switched',!this.view,!!global.display.focus_window && global.display.focus_window!==focus);
            this.show('');
        } catch (e) {console.error('Island pointer',e);}
        const ind = new PanelMenu.Button(.5,'Test');
        ind.add_child(new St.Icon({icon_name:'help-about-symbolic',icon_size:16}));
        Main.panel.addToStatusArea('appindicator-test',ind);
        await delay(150);
        console.log('Island indicator',this.tray.contains(ind));
        ind.destroy();
        const src = new Tray.Source({title:'Calendar',icon_name:'x-office-calendar'});
        Main.messageTray.add(src);
        for (const title of ['Review the layout','Planning meeting','A long notification with a lot of text to wrap and display correctly in the island']) {
            const n = new Tray.Notification({source:src,title,body:'Starts in ten minutes',urgency:Tray.Urgency.LOW});
            src.addNotification(n);
        }
        for (const view of ['notes','controls','power','timer','move','stand','exercise','finished']) {
            try {
                if (view==='exercise') this.clock.start(Date.now()-2500);
                if (view==='finished') this.clock.schedule(Date.now());
                this.show(view);
                await save(view);
                if (view==='controls') {
                    const dnd = this.q._doNotDisturb.quickSettingsItems[0];
                    const before = dnd.checked;
                    const btn = find('Do Not Disturb');
                    btn.emit('clicked',1);
                    await delay(100);
                    console.log('Island settings',before !== dnd.checked);
                    btn.emit('clicked',1);
                    const wired = this.q._network._wiredToggle;
                    find('Wired options').emit('clicked',1);
                    await delay(300);
                    console.log('Island wired submenu',this.q.menu.isOpen,wired.menu.isOpen);
                    this.q.menu.close();
                    await delay(220);
                }
                if (view==='notes') {
                    const count = this._allNotes().length;
                    const scroll = this.body.get_children()[1];
                    const first = scroll.get_child().get_first_child();
                    first.get_last_child().emit('clicked',1);
                    await delay(160);
                    console.log('Island dismiss',this._allNotes().length===count-1);
                }
            } catch (e) {console.error('Island view '+view,e);}
        }
        console.log('Island remaining',this.greenTime.visible,this.greenTime.text);
        const waitFor = async condition=>{
            for (let i=0; i<35; i++) {
                if (condition()) return;
                await delay(75);
            }
            throw Error('Player timed out: '+String(condition));
        };
        const fixture = Gio.Subprocess.new(['python3','player.py'], Gio.SubprocessFlags.NONE);
        await waitFor(()=>this.mediaButton.visible && this.player?.status==='Playing');
        this.show('media');
        await save('media');
        this.show('notes',true);
        await save('media-hover');
        this.show('media');
        find('Pause').emit('clicked',1);
        await waitFor(()=>find('Play'));
        find('Play').emit('clicked',1);
        await waitFor(()=>find('Pause'));
        find('Next').emit('clicked',1);
        await waitFor(()=>this.player?.trackTitle==='Audio test');
        find('Previous').emit('clicked',1);
        await waitFor(()=>this.player?.trackTitle.startsWith('A short video'));
        fixture.force_exit();
        await waitFor(()=>!this.mediaButton.visible);
        console.log('Island player MPRIS passed');
        this.clock.toggleTimer(Date.now());
        this.show('');
        await save('running');
        console.log('Island running time',checkTime());
        const gap1=this.clockButton.x - (this.tray.x + this.tray.width);
        const gap2=this.status.x - (this.clockButton.x + this.clockButton.width);
        console.log("Island group spacing",gap1,gap2);
        this._native(); await delay(350); console.log("Island native menu", this.q.menu.isOpen); this.q.menu.close();
        this.clock.reset();
        this.clock.schedule(Date.now(),1000);
        await delay(1750);
        console.log('Island due',this.view);
        this.clock.schedule(Date.now());
        this._save();
        Main.extensionManager.disableExtension(this.uuid);
        await delay(350);
        console.log('Island restored',Main.layoutManager.getWorkAreaForMonitor(0).y,Main.panel.has_clip,Main.layoutManager.panelBox.margin_top,Main.layoutManager.panelBox.visible);
        Main.extensionManager.enableExtension(this.uuid);
        await delay(400);
        console.log('Island re-enabled',this.root.width,Main.layoutManager.getWorkAreaForMonitor(0).y);
        const evaluate = async function(){}.constructor;
        await evaluate("return await import('file://'+global.userdatadir+'/extensions/island@shahriyor.local/live.js')")();
        await delay(450);
        const loader = Main.extensionManager.lookup(this.uuid).stateObj;
        console.log('Island live refresh',loader.island?.alive,loader.island?.root.height,loader.island?.greenTime.visible);
        Main.extensionManager.disableExtension(this.uuid);
        await delay(300);
        Main.extensionManager.enableExtension(this.uuid);
        await delay(450);
        console.log('Island loader restart',loader.island?.alive,loader.island?.root.height);
    }
}
