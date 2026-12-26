import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {Clock, durations, intervals, fmt, seconds} from './clock.js';
import {athlete, symbol, ring} from './artwork.js';

// GJS caches each imported module separately across live extension reloads.
const {TaskPlan}=await import('./tasks.js'+(import.meta.url.match(/[?].*$/)?.[0]??''));
const SHELF_HEIGHT = 46;
const CENTER = Clutter.ActorAlign.CENTER;
const STOP = Clutter.EVENT_STOP, PASS = Clutter.EVENT_PROPAGATE;
const orange = 'ffad54', mint = '73ebbd';
const box = (cls='', vertical=false, opts={}) => new St.BoxLayout({
    style_class: cls, orientation: vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL, ...opts,
});
const label = (text='', cls='', opts={}) => new St.Label({text, style_class: cls, y_align: CENTER, ...opts});
const icon = (name, size=17) => new St.Icon({icon_name: name+'-symbolic', icon_size:size, y_align:CENTER});
function add(parent, ...children) {
    for (const child of children) if (child) parent.add_child(child);
    return parent;
}
function button(name, child, callback, cls='') {
    const b = new St.Button({child, accessible_name:name, can_focus:true, style_class:'li-button '+cls});
    b.connect('clicked', () => callback());
    return b;
}
function textButton(text, fn, cls='') {
    return button(text,label(text),fn,cls);
}
function put(actor, value) {
    if (actor && actor.text !== value) actor.text = value;
}
function moveTo(actor, parent, index=-1) {
    actor.get_parent()?.remove_child(actor);
    parent.insert_child_at_index(actor,index);
}


export default class Island extends Extension {
    enable() {
        this.jobs = new Map();
        this.signals = [];
        this.moved = new Map();
        this.alive = true;
        this.progress = 0;
        this.peek = this.closing = false;
        this.player = this.mediaKey = null;
        try {
            this.settings = this.getSettings();
            this.clock = new Clock(this.settings.get_string('state'), Date.now());
            this._save(); // Preserve the first deadline through lock and unlock.
            this.theme = St.ThemeContext.get_for_stage(global.stage);
            this.q = Main.panel.statusArea.quickSettings;
            this.media = Main.panel.statusArea.dateMenu._messageList?._messageView?._mediaSource;
            this.actions = SystemActions.getDefault();
            this.root = box('li-root',true,{reactive:true,track_hover:true});
            this.dim = new St.Widget({reactive:false,style:'background-color: black;'});
            Main.layoutManager.addChrome(this.dim);
            // A fixed work area keeps browser tabs below the header even while the
            // notification list animates. Fullscreen surfaces ignore struts.
            this.shelf = new St.Widget({style_class:'li-shelf',reactive:false});
            Main.layoutManager.addChrome(this.shelf,{affectsStruts:true,trackFullscreen:true});
            Main.layoutManager.addChrome(this.root,{trackFullscreen:false});
            // Above normal windows, fullscreen surfaces and application popups, below
            // system dialogs, lock screen and the shell's own popup menus.
            Main.uiGroup.set_child_above_sibling(this.root,global.top_window_group);
            this._bar();
            this.body = box('li-body',true,{x_expand:true,y_expand:true,y_align:Clutter.ActorAlign.START});
            this.reveal = new St.Bin({clip_to_allocation:true,child:this.body});
            add(this.root,this.bar,this.reveal);

            this.watch(this.root,'notify::hover',()=>this._hover());
            this.watch(this.root,'button-press-event',(_,e)=>{
                if (this.tray.contains(global.stage.get_event_actor(e))) return PASS;
                if (e.get_button() === 3) {
                    this._native();
                    return STOP;
                }
                const target = global.stage.get_event_actor(e);
                if (this.plan.button.contains(target) || this.body.contains(target) || this.status.contains(target) || this.clockButton.contains(target))
                    return PASS;
                if (e.get_button() === 1) this._toggle('controls');
                return STOP;
            });
            this.watch(global.stage,'captured-event',(_,e)=>{
                if (!this.view && !this.jobs.has('hover')) return PASS;
                if (e.type() === Clutter.EventType.KEY_PRESS && e.get_key_symbol() === Clutter.KEY_Escape) {
                    const open = !!this.view;
                    this._dismiss();
                    return open ? STOP : PASS;
                }
                if ([Clutter.EventType.BUTTON_PRESS,Clutter.EventType.TOUCH_BEGIN].includes(e.type())) {
                    const target = global.stage.get_event_actor(e);
                    if (!target || !this.root.contains(target) || this.tray.contains(target))
                        this._dismiss();
                }
                // The original click still belongs to the application.
                return PASS;
            });
            this.watch(global.display,'notify::focus-window',()=>{
                if (global.display.focus_window) this._dismiss();
            });
            this.watch(global.workspace_manager,'active-workspace-changed',()=>this._dismiss());
            this.watch(Main.layoutManager,'monitors-changed',()=>this._layout());
            this.watch(this.theme,'notify::scale-factor',()=>this._layout());
            this.watch(Main.overview,'showing',()=>this.show(''));
            this.watch(Main.messageTray,'source-added',()=>this._notesChanged());
            this.watch(Main.messageTray,'source-removed',()=>this._notesChanged());
            for (const b of [Main.panel._rightBox,Main.panel._leftBox,Main.panel._centerBox]) {
                this.watch(b,'child-added',()=>this._queueTray());
                this.watch(b,'child-removed',()=>this._queueTray());
            }
            this.watch(this.tray,'child-removed',()=>this._queueTray());
            this.watch(this.q.menu,'open-state-changed',(_,open)=>{if (open) this.show('');});
            this.watch(Main.panel.statusArea.dateMenu.menu,'open-state-changed',(_,open)=>{if (open) this.show('');});

            this._syncTray();
            this._later('startup',1800,()=>this._syncTray());
            this._notesChanged();
            this.show(this.clock.standing?'stand':'');
            this._tick();
            this._every('clock',500,()=>this._tick());
            // Leave native menus and shortcuts mounted. The stylesheet keeps
            // the clipped panel off the screen edge so it has no work-area strut.
            this.oldClip = Main.panel.has_clip ? Main.panel.get_clip() : null;
            this.replaced = true;
            Main.panel.set_clip(0,0,0,0);
            this._layout();
        } catch (error) {
            this.disable();
            throw error;
        }
    }

    watch(obj, event, fn) {
        this.signals.push([obj,obj.connect(event,fn)]);
    }
    _cancel(key) {
        if (this.jobs.has(key)) GLib.Source.remove(this.jobs.get(key));
        this.jobs.delete(key);
    }
    _later(key,ms,fn,repeat=false) {
        this._cancel(key);
        this.jobs.set(key, GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
            if (!repeat) this.jobs.delete(key);
            try { fn(); } catch (e) { console.error('Island '+key,e); }
            return repeat && this.jobs.has(key) ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE;
        }));
    }
    _every(key,ms,fn) { this._later(key,ms,fn,true); }
    _save() { this.settings.set_string('state',JSON.stringify(this.clock)); }
    _change(view,fn) { fn(); this._save(); this.show(view); }

    _bar() {
        this.bar = box('li-bar');
        this.tray = box('li-tray',false,{x_expand:true,x_align:Clutter.ActorAlign.START,y_align:CENTER});
        this.status = box('li-status',false,{x_expand:true,x_align:Clutter.ActorAlign.END,y_align:CENTER});
        this.date = label('','li-date');
        this.dateClip = new St.Bin({child:this.date,clip_to_allocation:true,width:0});
        this.time = label('','li-time');
        this.clockButton = button('Control Center',add(box(),this.dateClip,this.time),()=>this._toggle('controls'),'li-clock-button');
        this.clockButton.x_align = CENTER;
        this.clockButton.y_align = CENTER;
        this.orangeTime = label('','li-orange');
        this.greenTime = label('','li-green');
        this.timerGlyph = symbol('timer',orange,22);
        this.pauseGlyph = symbol('pause',orange,22);
        const timer = button('Timer',add(box('li-chip'),this.timerGlyph,this.pauseGlyph,this.orangeTime),()=>this._toggle('timer'),'li-icon');
        const movement = button('Stand and exercise',add(box('li-chip'),symbol('move',mint,22),this.greenTime),
            ()=>this._toggle(this.clock.moving?'exercise':this.clock.standing?'stand':'move'),'li-icon');
        this.bell = symbol('bell','fafafa',22,()=>this.unread);
        this.privacy = box('li-privacy');
        this.mediaIcon = icon('media-playback-start',18);
        this.mediaButton = button('Now playing',this.mediaIcon,()=>this._toggle('media'),'li-icon li-media');
        add(this.status,this.privacy,this.mediaButton,timer,movement,
            button('Notifications',this.bell,()=>this._toggle('notes'),'li-icon'),
            button('Quick controls',symbol('switch','fafafa',22),()=>this._toggle('controls'),'li-icon'));
        this.plan=new TaskPlan(this);
        this.leading=add(box('tp-leading',false,{x_expand:true,x_align:Clutter.ActorAlign.START,y_align:CENTER}),
            this.tray,this.plan.button);
        add(this.bar,this.leading,this.clockButton,this.status);
    }

    _queueTray() {
        if (this.alive) this._later('tray',80,()=>this._syncTray());
    }
    _transfer(actor, dest) {
        const from = actor?.get_parent();
        if (!from || from === dest || this.moved.has(actor)) return;
        const pos = from.get_children().indexOf(actor);
        const signal = actor.connect('destroy',()=>this.moved.delete(actor));
        this.moved.set(actor,{from,pos,signal});
        moveTo(actor,dest);
    }
    _syncTray() {
        // Reuse the actual Ubuntu app indicators, including their menus, signals
        // and badge updates. A closing application owns destruction of its icon.
        const items = Object.entries(Main.panel.statusArea)
            .filter(([role,widget])=>role.startsWith('appindicator-') && widget?.container)
            .map(([,widget])=>widget.container);
        for (const b of [Main.panel._leftBox,Main.panel._centerBox,Main.panel._rightBox]) {
            for (const child of b.get_children())
                if (items.includes(child)) this._transfer(child,this.tray);
        }
        for (const item of [this.q._remoteAccess,this.q._camera,this.q._volumeInput,this.q._location])
            this._transfer(item,this.privacy);
        for (const key of ['screenRecording','screenSharing'])
            this._transfer(Main.panel.statusArea[key]?.container,this.privacy);
        if (items.length && this.launchers) {
            this.launchers.destroy();
            this.launchers = null;
        }
        if (!items.length && !this.launchers) {
            this.launchers = box();
            for (const id of ['chatgpt.desktop','com.anthropic.Claude.desktop','telegram-desktop_telegram-desktop.desktop','org.remmina.Remmina.desktop']) {
                const app = Shell.AppSystem.get_default().lookup_app(id);
                if (app) add(this.launchers,button(app.get_name(),app.create_icon_texture(20),()=>{
                    this.show(''); app.activate();
                },'li-icon'));
            }
            add(this.tray,this.launchers);
        }
        this._layout();
    }

    _layout() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || !this.root) return;
        const s = this.theme.scale_factor;
        this.dim.set_position(m.x,m.y);
        this.dim.set_size(m.width,m.height);
        this.dim.opacity = Math.round(255*this.settings.get_double('dimming'));
        this.dim.visible = this.dim.opacity > 0;
        // Size the actual surface around its top center. Keep icons and
        // lettering at native scale even when reversing a partial expansion.
        const dateWidth = this.view==='tasks' ? 0 : this.date.get_preferred_width(-1)[1] + 8*s;
        this.dateClip.width = Math.round(dateWidth*this.progress);
        this.dateClip.opacity = Math.round(255*this.progress);
        const compact = this.bar.get_preferred_width(-1)[1] - this.dateClip.width;
        const open = Math.max((this.view==='tasks'?560:468)*s,compact+dateWidth+32*s);
        const w = Math.min(m.width-12*s,Math.round(compact+(open-compact)*this.progress));
        const reserved = Math.min(compact,m.width);
        this.shelf.set_position(m.x+Math.round((m.width-reserved)/2),m.y);
        this.shelf.set_size(reserved,SHELF_HEIGHT*s);
        this.root.set_width(w);
        this.root.set_position(m.x+Math.round((m.width-w)/2),m.y);
    }

    _hover() {
        this._cancel('hover');
        if (this.root.hover) {
            if (this.closing && this.peek) this._animate(true);
            else if (!this.view)
                this._later('hover',95,()=>{
                    if (this.root.hover && !this.view && !this.q.menu.isOpen &&
                        !Main.panel.statusArea.dateMenu.menu.isOpen)
                        this.show(this.plan.button.hover?'tasks':'notes',true);
                });
        } else if (this.peek && !this.closing) {
            this._later('hover',105,()=>{
                if (this.peek && !this.root.hover) this._animate(false);
            });
        }
    }

    _outsideClicks(active) {
        this._cancel('outside');
        if (!active) return;
        // Wayland delivers app clicks directly to the client. Check only
        // pointer buttons while expanded, without grabbing focus or input.
        const buttons = Clutter.ModifierType.BUTTON1_MASK | Clutter.ModifierType.BUTTON2_MASK |
            Clutter.ModifierType.BUTTON3_MASK;
        let down = global.get_pointer()[2] & buttons;
        this._every('outside',16,()=>{
            const [x,y,state] = global.get_pointer();
            const pressed = state & buttons;
            if ((pressed & ~down) && (x<this.root.x || x>=this.root.x+this.root.width ||
                y<this.root.y || y>=this.root.y+this.root.height)) this._dismiss();
            down = pressed;
        });
    }

    _dismiss() {
        this._cancel('hover');
        this.peek = false;
        if (this.view && !this.closing) {
            this.body.remove_all_transitions();
            this._animate(false);
        }
    }

    _stopMotion() {
        this.timeline?.stop();
        this.timeline = null;
    }

    _animate(opening) {
        this._stopMotion();
        this.closing = !opening;
        const start = this.progress, end = opening ? 1 : 0;
        const height = this.body.get_preferred_height(Math.max(this.root.width,468*this.theme.scale_factor))[1];
        const draw = fraction => {
            this.progress = start + (end-start)*fraction;
            this.reveal.height = Math.round(height*this.progress);
            this.body.opacity = Math.round(255*this.progress*this.progress);
            this._layout();
        };
        const finish = () => {
            this.timeline = null;
            draw(1);
            if (opening) this.reveal.height = -1;
            else this.show('');
        };
        if (!St.Settings.get().enable_animations || start===end) {
            finish();
            return;
        }
        draw(0);
        const duration = Math.round((opening?330:260)*Math.sqrt(Math.abs(end-start)));
        const timeline = new Clutter.Timeline({actor:this.root,duration:Math.max(80,duration)});
        this.timeline = timeline;
        timeline.set_progress_mode(opening?Clutter.AnimationMode.EASE_OUT_CUBIC:Clutter.AnimationMode.EASE_IN_OUT_CUBIC);
        timeline.connect('new-frame',()=>draw(timeline.get_progress()));
        timeline.connect('completed',finish);
        timeline.start();
    }
    _toggle(page) { if (this.view===page && !this.peek && !this.closing) this._dismiss(); else this.show(page); }
    _native(item=null) {
        this.show('');
        const menu = this.q.menu;
        // The stock source unmaps in fullscreen. Anchor to the island for this opening.
        const old = menu.sourceActor;
        try {
            menu.sourceActor = this.clockButton;
            menu.toggle();
            if (menu.isOpen && item?.visible && item.menuEnabled) item.menu?.open();
        } finally {
            menu.sourceActor = old;
        }
    }

    show(page,peek=false) {
        if (!this.alive) return;
        for (const key of ['hover','motion','details','autoclose','redrawNotes']) this._cancel(key);
        const wasOpen = !!this.view;
        this._stopMotion();
        this.closing = false;
        if (!page) this.progress = 0;
        this.peek = peek;
        if (this.view==='tasks' && page!=='tasks') {
            this.plan.choice=null;
            this.plan.draft=null;
            this.plan.page=this.plan.tab;
            this.plan.resetOverview();
        }
        this.view = page;
        this._outsideClicks(!!page);
        this.live = {};
        this.reveal.remove_all_transitions();
        this.reveal.height = -1;
        this.body.remove_all_transitions();
        this.body.destroy_all_children();
        this.reveal.visible = !!page;
        this.root.style_class = 'li-root li-edge'+(page?' li-open':'')+(page==='tasks'?' li-plan':'');
        this.body.opacity = 255;
        this.body.scale_y = 1;
        if (page === 'tasks') this.plan.render();
        if (page === 'controls') this._controls();
        if (page === 'power') this._power();
        if (page === 'media') this._players();
        if (page === 'notes' && this.player) this._mediaCard(this.player);
        if (page === 'notes') this._notifications();
        if (page === 'timer') this._timer();
        if (page === 'move') this._move();
        if (page === 'exercise' || page === 'stand') this._guide(page==='stand');
        if (page === 'done' || page === 'finished') this._complete(page);
        this._refresh();
        this._layout();
        if (page && this.progress<1) this._animate(true);
        else if (page && wasOpen) {
            this.body.opacity = 110;
            this.body.ease({opacity:255,duration:145,mode:Clutter.AnimationMode.EASE_OUT_CUBIC});
        }
    }

    _head(title, ...extra) {
        const h = add(box('li-head'),label(title,'li-heading',{x_expand:true}),...extra,
            button('Collapse',icon('window-close',14),()=>{
                if (this.view==='stand') this._change('',()=>this.clock.schedule(Date.now()));
                else this.show('');
            },'li-circle'));
        add(this.body,h);
    }

    _notesChanged() {
        if (!this.alive) return;
        this._cancel('redrawNotes');
        this._later('redrawNotes',80,()=>{
            if (this.view === 'notes' && !this.closing) this.show('notes',this.peek);
            else this._refresh();
        });
    }
    _allNotes() {
        return Main.messageTray.getSources().flatMap(s=>s.notifications)
            .sort((a,b)=>(b.datetime?.to_unix()||0)-(a.datetime?.to_unix()||0));
    }

    _notifications() {
        const notes = this._allNotes();
        this.displayed = notes;
        this.stamps = notes.map(n=>n.datetime?.to_unix());
        const clearable = notes.filter(n=>!n.resident);
        this._head('Notifications',clearable.length?textButton('Clear all',()=>{
            for (const n of clearable) if (n.source?.notifications.includes(n)) n.destroy();
            this._notesChanged();
        },'li-small'):null);
        if (!notes.length) {
            add(this.body,label('No new notifications','li-muted li-empty',{x_align:CENTER}));
            return;
        }
        const list = box('li-list',true);
        const scroll = new St.ScrollView({style:'max-height: 340px;'});
        scroll.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
        scroll.set_child(list);
        add(this.body,scroll);
        for (const n of notes) {
            const gicon = n.gicon ?? n.source.icon;
            const image = gicon ? new St.Icon({gicon,icon_size:32,y_align:CENTER}) : icon('preferences-system-notifications',28);
            const age = Math.max(0,Math.floor(Date.now()/60000 - (n.datetime?.to_unix()??0)/60));
            const stamp = age < 1?'now':age<60?age+'m':age<1440?Math.floor(age/60)+'h':Math.floor(age/1440)+'d';
            const title = n.title || n.source.title || 'Notification';
            const line = add(box('li-line'),label(title,'li-bold',{x_expand:true}),label(stamp,'li-muted'));
            const body = (n.body || n.source.title || '').replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/\s+/g,' ');
            const copy = add(box('',true,{x_expand:true}),line,label(body,'li-note-body'));
            const open = button(title,add(box('li-line',false,{x_expand:true}),image,copy),()=>{
                this.show('');
                if (n.source.notifications.includes(n)) n.activate();
            },'li-note-open');
            open.x_expand = true;
            const dismiss = button('Dismiss',icon('window-close',13),()=>{
                if (n.source.notifications.includes(n)) n.destroy();
                this._notesChanged();
            },'li-dismiss');
            add(list,add(box('li-note'),open,dismiss));
            if (!n.acknowledged) n.acknowledged = true;
        }
    }

    _tile(name, glyph, sub, onClick, cls='', active=false) {
        const desc = label(sub,'li-sub');
        const disc = new St.Bin({child:glyph,style_class:'li-disc',y_align:CENTER});
        const inner = add(box('li-line',false,{x_expand:true}),disc,add(box('',true,{x_expand:true,y_align:CENTER}),label(name,'li-bold'),desc));
        const b = button(name,inner,onClick,'li-tile '+cls);
        b.x_expand = true;
        if (active) b.add_style_class_name('li-active');
        b.desc = desc;
        return b;
    }
    _pair(a,b) {
        const row = box('li-pair');
        for (const child of [a,b]) {
            child.set_style('width: ' + (child.has_style_class_name('li-tool') ? 184 : child.has_style_class_name('li-block') ? 194 : 210) + 'px;');
            child.x_expand = true;
            add(row,child);
        }
        return row;
    }

    _syncMedia() {
        // Share GNOME's existing MPRIS connections, including browser video.
        const players = (this.media?.players || []).filter(p=>p.status==='Playing' || p.status==='Paused');
        players.sort((a,b)=>Number(b.status==='Playing')-Number(a.status==='Playing'));
        const key = JSON.stringify(players.map(p=>[p.source.title,p.trackTitle,p.trackArtists,p.status,
            p.canGoNext,p.canGoPrevious,p._playerProxy?.CanPause]));
        if (key===this.mediaKey && players.every((p,i)=>p===this.players[i])) return;
        this.mediaKey = key;
        this.players = players;
        this.player = players[0];
        this.mediaButton.visible = !!this.player;
        this.mediaIcon.icon_name = this.player?.status==='Playing'?'audio-x-generic-symbolic':'media-playback-pause-symbolic';
        this.mediaButton.accessible_name = this.player?'Now playing '+this.player.trackTitle:'Now playing';
        if (this.view==='media' || this.view==='notes') {
            this._later('mediaUpdate',40,()=>{
                if (!this.closing && ['notes','media'].includes(this.view)) this.show(this.view,this.peek);
            });
        }
    }

    _mediaCard(player) {
        const playing = player.status==='Playing';
        const who = [player.trackArtists.join(', '),player.source.title].filter(Boolean).join(' · ');
        const info = add(box('',true,{x_expand:true,y_align:CENTER}),
            label(player.trackTitle,'li-bold'),label(who || (playing?'Playing':'Paused'),'li-sub'));
        const image = player.app?.create_icon_texture(32) ?? icon('audio-x-generic',26);
        const link = button('Show player',add(box('li-line'),image,info),()=>{
            if (this.media?.players.includes(player)) { this.show(''); player.raise(); }
        });
        link.x_expand = true;
        link.set_style('width: 248px;');
        const control = (title,glyph,method,enabled) => {
            const b = button(title,icon('media-'+glyph,17),()=>{
                if (this.media?.players.includes(player) && player.canPlay) player[method]();
            },'li-circle');
            b.reactive = b.can_focus = !!enabled;
            return b;
        };
        add(this.body,add(box('li-now'),link,
            control('Previous','skip-backward','previous',player.canGoPrevious),
            control(playing?'Pause':'Play',playing?'playback-pause':'playback-start','playPause',
                !playing || player._playerProxy?.CanPause!==false),
            control('Next','skip-forward','next',player.canGoNext)));
    }

    _players() {
        this._head('Now playing');
        if (!this.players.length) add(this.body,label('No active players','li-muted li-empty',{x_align:CENTER}));
        for (const player of this.players) this._mediaCard(player);
    }

    _systemAction(name) {
        if (!this.actions['can'+name]) return;
        this.show('');
        this.actions['activate'+name]();
    }

    _power() {
        this.actions.forceUpdate();
        this._head('Power',button('Back to controls',icon('go-previous',16),()=>this.show('controls'),'li-circle'));
        for (const [name,title,glyph] of [
            ['Suspend','Suspend','weather-clear-night'],
            ['Restart','Restart…','system-reboot'],
            ['PowerOff','Power Off…','system-shutdown'],
            ['Logout','Log Out…','system-log-out'],
        ]) {
            const b = button(title,add(box('li-line'),icon(glyph),label(title,'li-bold',{x_expand:true})),
                ()=>this._systemAction(name),'li-power');
            const sync = ()=>{ b.reactive = b.can_focus = !!this.actions['can'+name]; };
            sync();
            const property = name === 'PowerOff' ? 'power-off' : name.toLowerCase();
            this.actions.connectObject('notify::can-'+property,sync,b);
            add(this.body,b);
        }
    }

    _controls() {
        const q = this.q;
        const first = indicator=>indicator?.quickSettingsItems?.[0];
        const small = (name,img,action)=>button(name,icon(img,16),action,'li-circle');
        const lock = small('Lock screen','system-lock-screen',()=>this._systemAction('LockScreen'));
        lock.reactive = lock.can_focus = this.actions.canLockScreen;
        this._head('Control Center',
            small('Take screenshot','camera-photo',()=>{
                this.show('');
                this._later('screenshot',100,()=>Main.screenshotUI.open().catch(logError));
            }),
            small('Settings','emblem-system',()=>{
                const app = Shell.AppSystem.get_default().lookup_app('org.gnome.Settings.desktop');
                if (!app) return this._native();
                this.show('');
                Main.overview.hide();
                app.activate();
            }),lock,
            small('Power','system-shutdown',()=>this.show('power')),
            small('All quick settings','view-more-horizontal',()=>this._native()));
        const live = [];
        const arrow = (name,item)=>button(name,icon('go-next',14),()=>this._native(item),'li-arrow');
        const toggle = (name,glyph,item,action,detail,submenu=false) => {
            const b = this._tile(name,icon(glyph,18),'',()=>{
                if (item?.visible && item.reactive) action(item);
                else this._native();
            },'li-link');
            live.push(()=>{
                if (item?.checked) b.add_style_class_name('li-active');
                else b.remove_style_class_name('li-active');
                put(b.desc,item?.visible ? detail(item):'Unavailable');
            });
            return add(box('li-block'),b,submenu?arrow(name+' options',item):null);
        };
        const onOff = i => i.checked?'On':'Off';
        const check = i=>{i.checked=!i.checked;};
        const click = i=>i.emit('clicked',1);
        add(this.body,
            this._pair(toggle('Wired','network-wired',q._network?._wiredToggle,i=>i.activate(),i=>i.checked?'Connected':'Off',true),
                toggle('Wi-Fi','network-wireless-signal-excellent',q._network?._wirelessToggle,i=>i.activate(),onOff,true)),
            this._pair(toggle('Bluetooth','bluetooth-active',first(q._bluetooth),click,onOff,true),
                toggle('Power mode','power-profile-performance',first(q._powerProfiles),click,i=>i.subtitle||onOff(i),true)),
            this._pair(toggle('Night Light','night-light',first(q._nightLight),check,onOff),
                toggle('Dark Style','dark-mode',first(q._darkMode),click,onOff)),
            toggle('Do Not Disturb','notifications-disabled',first(q._doNotDisturb),check,onOff));
        const meters = box('li-meters',true);
        const sliderRow = (title,glyph,source) => {
            const slider = new Slider(source?.value ?? (1-this.settings.get_double('dimming')/.65));
            slider.accessible_name = title;
            slider.add_style_class_name('li-level');
            if (source) {
                source.bind_property('maximum-value',slider,'maximum-value',GObject.BindingFlags.SYNC_CREATE);
                source.bind_property('value',slider,'value',GObject.BindingFlags.BIDIRECTIONAL|GObject.BindingFlags.SYNC_CREATE);
            } else {
                slider.connect('notify::value',()=>{
                    this.settings.set_double('dimming',.65*(1-slider.value));
                    this._layout();
                });
            }
            const sound = source && source === volume?.slider;
            const image = icon(glyph,16);
            if (sound) live.push(()=>{image.icon_name=volume.getIcon() || 'audio-volume-muted-symbolic';});
            const leading = sound ? button('Mute or unmute',image,()=>volume.emit('icon-clicked')) : image;
            add(meters,add(box('li-line'),leading,source?null:label('Dim','li-sub'),slider,
                sound?arrow('Sound output',volume):null));
        };
        const bright = first(q._brightness), volume = first(q._volumeOutput);
        sliderRow('Brightness','display-brightness',bright?.visible?bright.slider:null);
        if (volume?.slider) sliderRow('Output volume','audio-volume-high',volume.slider);
        add(this.body,meters);
        const timer = this._tile('Timer',symbol('timer',orange),'',()=>this.show('timer'),'li-tool li-timer');
        const move = this._tile('Stand up',symbol('move',mint),'',()=>this.show(this.clock.moving?'exercise':this.clock.standing?'stand':'move'),'li-tool li-move');
        this.live.timer = timer.desc;
        this.live.break = move.desc;
        add(this.body,this._pair(timer,move));
        for (const sync of live) sync();
        this._every('details',400,()=>{for (const sync of live) sync();});
    }

    _presets(values,active,fn) {
        const row = box('li-presets');
        for (const v of values) {
            const b = textButton(v+' min',()=>fn(v),'li-preset'+(v===active?' li-selected':''));
            b.x_expand = true;
            add(row,b);
        }
        add(this.body,row);
    }
    _actions(left,a,right,b,tone='li-mint') {
        add(this.body,this._pair(textButton(left,a,'li-action'),textButton(right,b,'li-action '+tone)));
    }

    _timer() {
        const t = this.clock;
        this._head('Timer');
        this.live.ring = ring('timer',orange,88,()=>t.left(Date.now())/(t.duration*60));
        this.live.digits = label('','li-digits');
        const desc = t.timerEnd?'Ends at '+GLib.DateTime.new_from_unix_local(Math.floor(t.timerEnd/1000)).format('%H:%M'):t.paused?'Paused':'Set duration';
        add(this.body,add(box('li-face'),this.live.ring,add(box('',true,{y_align:CENTER}),this.live.digits,label(desc,'li-muted'))));
        this._presets(durations,t.duration,v=>this._change('timer',()=>t.reset(v)));
        this._actions('Reset',()=>this._change('timer',()=>t.reset()),t.timerEnd?'Pause':t.paused?'Resume':'Start timer',
            ()=>this._change(t.timerEnd?'timer':'',()=>t.toggleTimer(Date.now())),'li-amber');
    }
    _move() {
        const t = this.clock;
        this._head('Stand & exercise',textButton(t.enabled?'Turn off':'Turn on',()=>this._change('move',()=>{
            t.enabled=!t.enabled; t.schedule(Date.now());
        }),'li-small'));
        this.live.ring = ring('move',mint,70,()=>t.enabled?1-(t.due-Date.now())/(t.interval*60000):0);
        this.live.upcoming = label('','li-title');
        add(this.body,add(box('li-face'),this.live.ring,add(box('',true,{y_align:CENTER}),
            this.live.upcoming,label('One minute of guided movement','li-muted'))),label('Remind me every','li-note-body'));
        this._presets(intervals,t.interval,v=>this._change('move',()=>{
            t.interval=v; t.enabled=true; t.schedule(Date.now());
        }));
        this._actions('Preview in 3s',()=>this._change('',()=>{t.enabled=true;t.schedule(Date.now(),3000);}),
            'Stand now',()=>this._change('stand',()=>{t.standing=true;}));
    }
    _guide(sit) {
        const t = this.clock;
        const skip = ()=>this._change('',()=>t.schedule(Date.now()));
        this._head(sit?'Time to stand':'Movement break',sit?textButton('Skip',skip,'li-small'):null);
        const start = GLib.get_monotonic_time();
        const drawing = athlete(sit,()=>{
            const left = t.movePaused || Math.max(0,(t.moveEnd-Date.now())/1000);
            const phase = sit?(GLib.get_monotonic_time()-start)/790000:(60-left)*1.15;
            return [St.Settings.get().enable_animations?phase:2.48,!sit && left<=30];
        });
        if (St.Settings.get().enable_animations && !t.movePaused)
            this._every('motion',33,()=>drawing.queue_repaint());
        const info = box('li-info',true,{y_align:CENTER,x_expand:true});
        if (sit) {
            add(info,label('1 MIN BREAK','li-step'),label('Stand up','li-title'),label('Ready for a stretch?','li-cue'));
        } else {
            this.live.step = label('','li-step');
            this.live.task = label('','li-title');
            this.live.cue = label('','li-cue');
            this.live.exercise = label('','li-left');
            add(info,this.live.step,this.live.task,this.live.cue,this.live.exercise);
        }
        add(this.body,add(box('li-stage'),drawing,info));
        if (sit) {
            this._actions('In 5 min',()=>this._change('',()=>{t.enabled=true;t.schedule(Date.now(),300000);}),
                'Start exercise',()=>this._change('exercise',()=>t.start(Date.now())));
        } else {
            this.live.progress = new St.Widget({style_class:'li-fill',x_expand:true,x_align:Clutter.ActorAlign.START});
            add(this.body,new St.Bin({style_class:'li-track',child:this.live.progress}));
            this._actions('End break',skip,t.movePaused?'Resume':'Pause',()=>this._change('exercise',()=>t.pauseMove(Date.now())));
        }
    }
    _complete(page) {
        this._head(page==='finished'?'Timer complete':'Break complete');
        const t = this.clock;
        add(this.body,label(page==='finished'?t.duration+' minutes elapsed':t.enabled?'Next break in '+t.interval+' minutes':'Reminders off','li-muted'),
            textButton('Done',()=>this.show(''),'li-action '+(page==='finished'?'li-amber':'li-mint')));
        this._later('autoclose',12000,()=>this.show(''));
    }

    _tick() {
        const t = this.clock;
        const events = t.tick(Date.now());
        if (events.length) this._save();
        for (const page of events) {
            if (page==='finished') {
                global.display.get_sound_player().play_from_theme('complete','Timer complete',null);
                if (t.standing || t.moving) {
                    Main.notify('Timer complete',t.duration+' minutes elapsed');
                    if (this.view==='timer') this.show('');
                    continue;
                }
            }
            this.show(page);
        }
        this._refresh();
    }
    _refresh() {
        const t = this.clock, now = Date.now(), v = this.live;
        const local = GLib.DateTime.new_now_local();
        if (this.view==='tasks') this.plan.checkDay(local.format('%F'));
        put(this.date,local.format('%a %e').replace(/ +/g,' '));
        put(this.time,local.format('%H:%M'));
        const remaining = t.left(now);
        this.timerGlyph.visible = !t.paused;
        this.pauseGlyph.visible = !!t.paused;
        this.orangeTime.visible = t.timing;
        put(this.orangeTime,t.timing?fmt(remaining):'');
        const sec = t.exerciseLeft(now);
        const next = fmt(seconds(t.due,now));
        this.greenTime.visible = t.moving || t.enabled || t.standing;
        put(this.greenTime,t.moving?fmt(sec):t.standing?'Now':t.enabled?next:'');
        this._syncMedia();
        const notes = this._allNotes();
        const unread = notes.some(n=>!n.acknowledged);
        if (unread!==this.unread) {this.unread=unread;this.bell.queue_repaint();}
        if (this.view==='notes') {
            const changed = !this.displayed || notes.length!==this.displayed.length ||
                notes.some((n,i)=>this.displayed[i]!==n || this.stamps[i]!==n.datetime?.to_unix());
            if (changed) {
                this.displayed = notes;
                this.stamps = notes.map(n=>n.datetime?.to_unix());
                if (this.reveal.visible) this._notesChanged();
            }
        } else this.displayed = null;
        put(v.timer,t.timing?fmt(remaining)+(t.timerEnd?' left':' paused'):t.duration+' min');
        put(v.break,t.moving?fmt(sec):t.standing?'Now':t.enabled?'In '+next:'Off');
        put(v.upcoming,t.enabled?'Stand in '+next:'Reminders off');
        put(v.digits,fmt(remaining));
        v.ring?.queue_repaint();
        if (v.exercise) {
            put(v.step,t.movePaused?'PAUSED':sec>30?'MOVE 1 OF 2':'MOVE 2 OF 2');
            put(v.task,sec>30?'Arm raises':'Side bends');
            put(v.cue,sec>30?'Reach up, then slowly\nlower your arms.':'Lean gently from\nside to side.');
            put(v.exercise,fmt(sec));
            v.progress.width = Math.round((1-sec/60)*430*this.theme.scale_factor);
        }
        const sizes = [this.leading,this.status,this.clockButton].map(a=>a.get_preferred_width(-1)[1]).join('/');
        if (sizes!==this.sizes) { this.sizes=sizes; this._layout(); }
    }

    disable() {
        this.alive = false;
        this.plan?.destroy();
        this._outsideClicks(false);
        this._stopMotion();
        this.player = this.media = this.players = null;
        for (const key of this.jobs.keys()) this._cancel(key);
        for (const [obj,id] of this.signals) obj.disconnect(id);
        this.signals = [];
        if (this.replaced) {
            if (this.q.menu.isOpen) this.q.menu.close();
            if (this.oldClip) Main.panel.set_clip(...this.oldClip);
            else Main.panel.remove_clip();
            this.replaced = false;
        }
        for (const [actor,{from,pos,signal}] of [...this.moved].reverse()) {
            actor.disconnect(signal);
            if (actor.get_parent()===this.tray || actor.get_parent()===this.privacy)
                moveTo(actor,from,Math.min(pos,from.get_n_children()));
        }
        this.moved.clear();
        for (const actor of [this.root,this.shelf,this.dim]) {
            if (actor) {
                Main.layoutManager.removeChrome(actor);
                actor.destroy();
            }
        }
        this.launchers = this.root = this.shelf = this.dim = this.settings = this.displayed = this.live = null;
        this.view = '';
        this.unread = false;
    }
}
