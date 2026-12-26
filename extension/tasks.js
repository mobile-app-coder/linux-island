// Native GNOME task plan. All changes, including writes from this panel, use
// the same transactional command as the local agent clients.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const center = Clutter.ActorAlign.CENTER;
const priorities = ['high','medium','low'];
const colors = ['#ff908c','#ffc478','#8cbdff'];
const sources = ['Direct','Trello','TZ','Bug'];
const pad = id => String(id).padStart(2,'0');
const cap = s => s[0].toUpperCase()+s.slice(1);
const duration = m => m < 60 ? m+'m' : Math.floor(m/60)+'h'+(m%60?' '+m%60+'m':'');
const sum = tasks => tasks.reduce((n,t)=>n+t.minutes,0);
const source = t => t.source+(t.reference?' '+(/^\d+$/.test(t.reference)?'#':'')+t.reference:'');
const issue = /^([A-Z][A-Z0-9]+-\d+):\s+(?=\S)/;
function shortSource(t) {
    const key=t.title.match(issue)?.[1];
    if (key) return t.source+' '+key;
    const card=t.reference.match(/^https?:\/\/trello\.com\/c\/[^/]+\/(\d+)(?:-|$)/i);
    if (card) return t.source+' #'+card[1];
    return /^https?:\/\//i.test(t.reference)||t.reference.length>22?t.source:source(t);
}
const grow = {x_expand:true};
const dayKey = () => GLib.DateTime.new_now_local().format('%F');
function add(parent,...items) {
    for (const item of items) if (item) parent.add_child(item);
    return parent;
}
function box(cls='',vertical=false,opts={}) {
    return new St.BoxLayout({style_class:cls,orientation:vertical?Clutter.Orientation.VERTICAL:Clutter.Orientation.HORIZONTAL,...opts});
}
function label(text,cls='',opts={}) {
    return new St.Label({text,style_class:cls,y_align:center,...opts});
}
function icon(name,size=15) {
    return new St.Icon({icon_name:name+'-symbolic',icon_size:size,y_align:center});
}
function button(title,child,fn,cls='') {
    const b=new St.Button({child,accessible_name:title,can_focus:true,style_class:'li-button '+cls});
    b.connect('clicked',fn);
    return b;
}
function action(title,fn,primary=false) {
    return button(title,label(title),fn,'tp-action'+(primary?' tp-lav':''));
}
function line(...items) { return add(box('tp-line'),...items); }
function column(...items) { return add(box('tp-column',true),...items); }
function fill() { return new St.Widget(grow); }
function wrap(text,cls) {
    const l=label(text,cls,grow);
    l.clutter_text.line_wrap=true;
    l.clutter_text.line_wrap_mode=Pango.WrapMode.WORD_CHAR;
    l.clutter_text.ellipsize=Pango.EllipsizeMode.NONE;
    return l;
}
function copy(text) {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD,text);
}
function copyButton(title,value) {
    const text=label(title);
    const glyph=icon('edit-copy',14);
    let timer=0;
    const b=button(title,line(glyph,text),()=>{
        copy(value);
        text.text='Copied';
        glyph.icon_name='object-select-symbolic';
        if (timer) GLib.Source.remove(timer);
        timer=GLib.timeout_add(GLib.PRIORITY_DEFAULT,1500,()=>{
            text.text=title;
            glyph.icon_name='edit-copy-symbolic';
            timer=0;
            return GLib.SOURCE_REMOVE;
        });
    },'tp-clipboard');
    b.connect('destroy',()=>{if (timer) GLib.Source.remove(timer);});
    return b;
}
function selectable(value,cls='tp-prose') {
    const l=wrap(value,cls);
    const text=l.clutter_text;
    text.reactive=true;
    text.selectable=true;
    text.connect('button-press-event',(_,event)=>{
        if (event.get_button()===1) text.grab_key_focus();
        return Clutter.EVENT_PROPAGATE;
    });
    text.connect('key-press-event',(_,event)=>{
        if (!(event.get_state() & Clutter.ModifierType.CONTROL_MASK)) return Clutter.EVENT_PROPAGATE;
        switch (event.get_key_symbol()) {
        case Clutter.KEY_c:
        case Clutter.KEY_C:
            copy(text.get_selection() || value);
            return Clutter.EVENT_STOP;
        case Clutter.KEY_a:
        case Clutter.KEY_A:
            text.set_selection(0,-1);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    });
    text.connect('key-focus-out',()=>text.set_selection(0,0));
    return l;
}

// Recognize section headings in imported briefs. Keep every original line
// available verbatim, including metadata, links and code excerpts.
function sections(brief) {
    const items=[];
    const heading=/^(?:#{1,4}\s+)?(requirement|problem|issue|summary|description|action|next steps?|remaining|done when|acceptance criteria|notes?|status|trello|services?|code check|uncommitted changes)(?:\s+\(([^)]*)\))?\s*:\s*(.*)$/i;
    let current;
    for (const row of brief.replace(/([.!?])\s+(Action|Next steps?|Done when): /gi,'$1\n$2: ').split(/\r?\n/)) {
        const match=row.trim().match(heading);
        if (match) {
            const key=match[1].toLowerCase();
            const title=/^(action|next step|remaining)/.test(key)?'Next step':
                key==='acceptance criteria'?'Done when':cap(key);
            current={title:match[2]?title+' · '+match[2]:title,body:match[3]};
            if (!/^(trello|services?|code check|uncommitted changes)$/.test(key)) items.push(current);
        } else if (current) current.body+='\n'+row;
        else if (row.trim()) {
            current={title:'Description',body:row};
            items.push(current);
        }
    }
    return items.map(({title,body})=>[title,body.trim()]).filter(([,body])=>body);
}
function agent(name) {
    const style={Codex:'tp-codex',Claude:'tp-claude',Gemini:'tp-gemini'}[name];
    if (typeof style==='string') return label(({Codex:'❯_',Claude:'✳',Gemini:'✦'})[name],'tp-logo '+style);
    if (name==='Unassigned') return icon('avatar-default',14);
    const palette=['#bdaaff','#85caff','#ffaf8c','#8ce5ce','#ffc977','#efa1cd'];
    const hue=Array.from(name).reduce((n,ch)=>(31*n+ch.codePointAt(0))>>>0,0)%palette.length;
    return new St.Bin({child:label(Array.from(name)[0]?.toUpperCase()||'?', 'tp-initial',{x_align:center}),
        style_class:'tp-avatar',style:'background-color:'+palette[hue]+';',y_align:center});
}
function level(priority,short=false) {
    const i=priorities.indexOf(priority);
    const signal=box('tp-signal',false,{y_align:center});
    for (let k=0;k<3;k++) {
        const c=k<=2-i?colors[i]:'#55555e';
        add(signal,new St.Widget({style:'width:3px;height:'+(5+4*k)+'px;background-color:'+c+';border-radius:1px;',y_align:Clutter.ActorAlign.END}));
    }
    const text=label(cap(priority)+(short?'':' priority'),short?'tp-mini':'tp-section');
    text.set_style('color:'+colors[i]+';');
    return line(signal,text);
}
function badge(t) {
    const {status,blocked_by:needs}=t;
    const glyph={blocked:'changes-prevent',working:'alarm',done:'object-select',ready:'media-playback-start'}[status];
    const title=status==='blocked'?'After '+(needs.length<=2?needs.map(pad).join(' + '):needs.length+' tasks'):cap(status);
    return add(box('tp-pill tp-'+status,false,{y_align:center,x_align:Clutter.ActorAlign.END}),icon(glyph,12),label(title));
}
function number(t) {
    return new St.Bin({child:label(pad(t.id),'tp-num-text',{x_align:center}),y_align:center,style_class:'tp-number tp-number-'+t.status});
}
function scroll(child,limit) {
    const s=new St.ScrollView({style:'max-height:'+limit+'px;',overlay_scrollbars:false});
    s.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
    s.set_child(child);
    return s;
}

export class TaskPlan {
    constructor(host) {
        this.host=host;
        this.agent='You';
        this.page=this.tab='priority';
        this.resetOverview();
        this.tasks=[];
        this.estimate=this.effort=0;
        this.count=label('…','tp-count');
        this.button=button('Task plan',line(icon('view-list-bullet',17),this.count),()=>{
            if (host.view==='tasks' && host.peek) {
                host.peek=false;
                host._cancel('hover');
            } else if (host.view==='tasks') host._dismiss();
            else this.go(this.tab);
        },'tp-chip');
        this.button.y_align=center;
        this.button.track_hover=true;
        this.button.connect('notify::hover',()=>{
            if (this.button.hover && host.peek && host.view==='notes')
                this.go(this.tab,true);
        });
        this.command=host.dir.get_child('island-tasks').get_path();
        const dir=GLib.build_filenamev([GLib.get_user_state_dir(),'shahriyor-island']);
        GLib.mkdir_with_parents(dir,0o700);
        // Optional local labels leave the source cards and agent-visible task titles intact.
        const localMap=name=>{
            const path=GLib.build_filenamev([dir,name]);
            if (!GLib.file_test(path,GLib.FileTest.IS_REGULAR)) return new Map();
            try {
                const data=JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path)[1]));
                return new Map(Object.entries(data));
            } catch (e) { console.warn('Island '+name,e.message); return new Map(); }
        };
        this.labels=new Map([...localMap('display-titles.json')].filter(([,v])=>typeof v==='string'&&v.trim()));
        this.summaries=localMap('display-summaries.json');
        try {
            this.monitor=Gio.File.new_for_path(dir).monitor_directory(Gio.FileMonitorFlags.NONE,null);
            this.monitor.set_rate_limit(50);
            this.monitor.connect('changed',(_,file,other,event)=>{
                const name=file.get_basename();
                // A second writer can commit while file changes are being coalesced.
                // The rollback journal disappears at commit, after the data is visible.
                if (name==='tasks.sqlite3' || (name==='tasks.sqlite3-journal' && event===Gio.FileMonitorEvent.DELETED))
                    host._later('tasksRead',110,()=>{ if (!this.disposed) this.refresh(); });
            });
        } catch (e) {
            console.warn('Island task watch',e);
            host._every('tasksPoll',5000,()=>this.refresh());
        }
        this.refresh();
    }

    destroy() {
        this.disposed=true;
        this.monitor?.cancel();
        this.fields=null;
        this.choice=null;
    }

    async request(action,args={}) {
        const flags=Gio.SubprocessFlags.STDIN_PIPE|Gio.SubprocessFlags.STDOUT_PIPE|Gio.SubprocessFlags.STDERR_PIPE;
        const proc=Gio.Subprocess.new([this.command,'--actor='+this.agent,'request'],flags);
        const [,out,err]=await new Promise((resolve,reject)=>{
            proc.communicate_utf8_async(JSON.stringify({action,args}),null,(source,result)=>{
                try { resolve(source.communicate_utf8_finish(result)); }
                catch (e) { reject(e); }
            });
        });
        if (!proc.get_successful()) throw Error(err.trim()||'Task command failed');
        return JSON.parse(out);
    }

    async refresh() {
        const token=this.readToken={};
        try {
            const data=await this.request('list');
            if (this.disposed || this.readToken!==token) return;
            const changed=JSON.stringify(data.tasks)!==JSON.stringify(this.tasks)||!this.loaded||this.loadError;
            this.loaded=true;
            this.loadError='';
            Object.assign(this,data);
            this.count.text=String(this.open.length);
            this.host._layout();
            if (!this.busy && ['detail','edit','remove'].includes(this.page) && !this.selected) {
                this.choice=null;
                this.draft=null;
                this.notice='Task '+pad(this.id)+' was removed';
                this.page=this.tab;
            }
            if (changed && this.host.view==='tasks' && !this.host.closing && !this.editing && !this.busy)
                this.go(this.page,this.host.peek);
        } catch (e) {
            if (this.disposed) return;
            this.loadError=e.message;
            this.count.text='!';
            console.error('Island tasks',e);
        }
    }

    async change(action,args={},expectedVersion=null) {
        if (this.busy) return;
        this.busy=true;
        const editor=this.page;
        const original=this.selected;
        const version=expectedVersion??this.draft?.version??original?.version;
        const currentBody=this.host.live;
        try {
            const result=await this.request(action,action==='add'?args:{id:this.id,version,...args});
            if (this.disposed) return;
            await this.refresh();
            if (this.disposed || this.host.closing) return;
            if (currentBody!==this.host.live) {
                if (this.host.view==='tasks'&&!this.editing&&!this.choice) this.go(this.page);
                return;
            }
            if (action==='remove') {
                this.notice='Task '+pad(result.removed)+' removed from Island';
                this.go(this.tab);
            } else if (action==='update' && 'planned_for' in args) {
                this.go('today');
            } else if (action==='complete'||action==='reopen') {
                const unlocked=this.open.filter(t=>t.needs.includes(result.id)&&t.status==='ready');
                this.notice=pad(result.id)+(action==='complete'?' complete':' reopened')+
                    (unlocked.length?'  ·  '+unlocked.map(t=>pad(t.id)).join(', ')+' now ready':'');
                this.go(this.tab);
            } else {
                this.id=result.id;
                this.go('detail');
            }
        } catch (e) {
            if (this.disposed) return;
            await this.refresh();
            if (this.disposed) return;
            if (this.host.view==='tasks'&&editor===this.page&&this.error) {
                if (editor==='remove' || (editor!=='new' && !this.selected))
                    this.go(this.selected?'detail':this.tab);
                this.error.text=e.message;
                this.error.show();
            } else Main.notify('Island tasks',e.message);
        } finally {
            this.busy=false;
        }
    }

    get open() { return this.tasks.filter(t=>t.status!=='done'); }
    get selected() { return this.tasks.find(t=>t.id===this.id); }
    get editing() { return this.page==='edit'||this.page==='new'; }
    get people() { return [...new Set(['You','Codex','Claude','Gemini',...this.tasks.map(t=>t.owner)])]; }

    go(page,peek=false) {
        this.page=page;
        if (['today','priority','sequence'].includes(page)) this.tab=page;
        if (!this.editing) this.draft=null;
        this.host.show('tasks',peek);
    }

    detail(id) { this.id=id; this.go('detail'); }

    resetOverview() {
        this.focusPriority=null;
        this.sequencePage=0;
    }

    title(t) { return this.labels.get(t.title) || t.title.replace(issue,''); }

    checkDay(date) {
        if (this.host.view==='tasks' && !this.host.closing && !this.editing && !this.choice &&
            date!==this.renderedDay) this.go(this.page,this.host.peek);
    }

    schedule(t) {
        if (this.busy) return;
        this.id=t.id;
        this.change('update',{planned_for:t.planned_for===dayKey()?'':'today'},t.version);
    }

    render() {
        this.renderedDay=dayKey();
        const frame=box('tp-panel',true,grow);
        const overview=this.page===this.tab;
        const close=button('Collapse task plan',icon('go-up'),()=>this.host._dismiss(),'li-circle');
        this.error=wrap('','tp-error');
        this.error.hide();
        const height=Main.layoutManager.primaryMonitor?.height/this.host.theme.scale_factor||800;
        const limit=Math.min(526,Math.max(164,Math.floor(height-264)));
        if (this.choice) { this.choose(frame,limit); add(this.host.body,frame); return; }
        if (overview) {
            const total=this.tab==='today'?this.open.length+' open overall':this.open.length+' open · '+duration(this.effort)+' left';
            add(frame,line(label('Task plan','li-heading'),label(total,'li-muted'),
                fill(),button('New task',line(icon('list-add'),label('New task')),()=>this.go('new'),'tp-action tp-lav'),close));
            const tabs=box('tp-tabs');
            for (const [page,glyph] of [['today','x-office-calendar'],['priority','view-list-ordered'],['sequence','view-grid']]) {
                const b=button(cap(page),line(icon(glyph),label(cap(page))),
                    ()=>{this.resetOverview(); this.go(page);},'tp-tab'+(this.tab===page?' tp-selected':''));
                b.x_expand=true;
                add(tabs,b);
            }
            add(frame,tabs);
        } else {
            add(frame,line(button('Back to tasks',line(icon('go-previous'),label('Task plan')),()=>{
                this.go(this.page==='edit'?'detail':this.tab);
            },'tp-back'),fill(),this.page==='detail'?button('Remove task',line(icon('user-trash',15),label('Remove')),
                ()=>{this.removeVersion=this.selected.version; this.go('remove');},'tp-action tp-remove'):null,
                this.page==='detail'?action('Edit',()=>this.go('edit')):null,close));
        }
        add(frame,this.error);
        if (this.loadError) {
            add(frame,wrap(this.loadError,'tp-error'),action('Retry',()=>this.refresh()));
        } else if (!this.loaded) {
            add(frame,label('Loading tasks…','li-muted'));
        } else if (overview) {
            if (this.notice) {
                add(frame,label(this.notice,'tp-notice'));
                this.notice='';
            }
            const available=limit-(frame.get_n_children()>3?30:0);
            const list=this.tab==='today'?this.today(available):
                this.tab==='sequence' && this.open.length?this.sequence(available):this.groups(available);
            add(frame,list,this.footer());
        } else if (this.page==='planDay') {
            const tasks=this.dayOptions();
            add(frame,label('Add to Today','li-heading'),scroll(this.taskRows(tasks,true),limit+78));
        } else if (this.page==='completed') {
            const items=this.tasks.filter(t=>t.status==='done').reverse();
            add(frame,label('Completed','li-heading'),items.length?scroll(this.taskRows(items),limit+78):label('No completed tasks yet','li-muted li-empty',{x_align:center}));
        } else if (this.page==='remove' && this.selected) {
            this.confirmRemoval(frame,this.selected,limit);
        } else if (this.editing) {
            this.editor(frame,limit);
        } else if (this.selected) {
            this.details(frame,this.selected,limit);
        }
        add(this.host.body,frame);
    }

    footer() {
        const done=this.tasks.length-this.open.length;
        const today=this.tab==='today';
        const ready=this.open.filter(t=>t.status==='ready' && (!today || t.planned_for===this.renderedDay)).length;
        return add(box('tp-footer'),button('Completed tasks',line(icon('object-select'),label('Done · '+done)),()=>this.go('completed'),'tp-back'),
            fill(),label('●  '+ready+(today?' ready today':' ready'),'tp-notice'),fill(),label('Act as','li-sub'),
            this.picker('Act as',this.people,this.agent,value=>{this.agent=value;}));
    }

    row(t,selectDay=false) {
        const priority=this.tab==='today'?label('·  '+cap(t.priority),'li-sub',{style:'color:'+colors[priorities.indexOf(t.priority)]+';'}):null;
        const meta=add(box('tp-meta'),agent(t.owner),label(t.owner,'li-sub'),priority,label('·  '+shortSource(t),'li-sub',grow));
        const copy=add(box('tp-copy',true,{...grow,y_align:center}),wrap(this.title(t),'li-bold'),meta);
        const right=new St.Bin({child:badge(t),style_class:'tp-badge-box',y_align:center,x_align:Clutter.ActorAlign.END});
        const inner=add(box('tp-row',false,grow),number(t),copy,line(icon('alarm',13),label(duration(t.minutes),'tp-duration')),right);
        const item=button('Task '+t.id+' · '+t.title,inner,()=>this.detail(t.id),'tp-item');
        if (!selectDay) return item;
        item.x_expand=true;
        const select=button('Add '+t.id+' to Today',icon('list-add',16),()=>this.schedule(t),'tp-add-day');
        select.y_align=center;
        return add(box(),item,select);
    }

    dayOptions() {
        return this.open.filter(t=>t.planned_for!==this.renderedDay).sort((a,b)=>
            Number(a.status==='blocked')-Number(b.status==='blocked') ||
            Number(b.status==='working')-Number(a.status==='working') ||
            priorities.indexOf(a.priority)-priorities.indexOf(b.priority) || a.minutes-b.minutes || a.id-b.id);
    }

    taskRows(tasks,select=false) {
        const rows=box('tp-group',true);
        for (const task of tasks) {
            if (rows.get_n_children()) add(rows,new St.Widget({style_class:'tp-separator'}));
            add(rows,this.row(task,select));
        }
        return rows;
    }

    today(limit) {
        const tasks=this.tasks.filter(t=>t.planned_for===this.renderedDay);
        const todo=tasks.filter(t=>t.status!=='done');
        const done=tasks.length-todo.length;
        const options=this.dayOptions();
        const date=GLib.DateTime.new_now_local().format('%A, %b %e').replace(/ +/g,' ');
        const summary=tasks.length?done+' of '+tasks.length+' done  ·  '+duration(sum(todo))+' left':'No tasks planned yet';
        const heading=add(box('tp-day-head'),new St.Bin({child:icon('weather-clear',22),style_class:'tp-sun',y_align:center}),
            add(box('tp-copy',true,{...grow,y_align:center}),label(date,'tp-day-date'),label(summary,'li-muted')),
            options.length?button('Choose tasks',line(icon('list-add',14),label('Choose tasks')),()=>this.go('planDay'),'tp-action'):null);
        const entries=box('tp-groups',true);
        if (!tasks.length) {
            const me=new Set(['you',GLib.get_user_name().toLowerCase(),this.agent.toLowerCase()]);
            const ready=options.filter(t=>t.status!=='blocked' && !t.planned_for);
            const mine=ready.filter(t=>me.has(t.owner.toLowerCase()));
            const suggested=(mine.length?mine:ready).slice(0,3);
            if (suggested.length) {
                add(entries,column(line(label(mine.length?'Suggested for you':'Suggested for today','tp-caption'),
                    fill(),label(duration(sum(suggested))+' total','li-sub')),this.taskRows(suggested,true)));
            } else add(entries,label(options.length?'Choose a task to plan your day':'No open tasks to add','li-muted li-empty',{x_align:center}));
        }
        for (const [status,title] of [['working','In progress'],['ready','Ready to start'],['blocked','Waiting on prerequisites'],['done','Completed']]) {
            const group=tasks.filter(t=>t.status===status).sort((a,b)=>priorities.indexOf(a.priority)-priorities.indexOf(b.priority));
            if (group.length) add(entries,column(line(label(title,status==='blocked'?'tp-caption':'tp-notice'),
                fill(),label(duration(sum(group)),'li-sub')),this.taskRows(group)));
        }
        return column(heading,scroll(entries,limit-76));
    }

    groups(limit) {
        const result=box('tp-groups',true);
        const groups=priorities.map(p=>({p,items:this.open.filter(t=>t.priority===p),count:0}))
            .filter(g=>g.items.length);
        if (!groups.some(g=>g.p===this.focusPriority)) this.focusPriority=null;
        // Distribute five preview slots across nonempty sections, highest first.
        let remaining=Math.min(5,groups.reduce((n,g)=>n+g.items.length,0));
        while (remaining>0) {
            for (const g of groups) if (remaining && g.count<g.items.length) { g.count++; remaining--; }
        }
        for (const {p,items,count} of groups) {
            if (this.focusPriority && this.focusPriority!==p) continue;
            const body=this.taskRows(this.focusPriority?items:items.slice(0,count));
            const toggle=this.focusPriority?'All priorities':items.length>count?'View all '+items.length:null;
            const more=toggle?button(toggle+' · '+p,line(label(toggle),icon(this.focusPriority?'go-up':'go-next',11)),()=>{
                this.focusPriority=this.focusPriority?null:p;
                this.go('priority');
            },'tp-more'):null;
            const header=line(level(p),more,fill(),label(duration(sum(items)),'li-sub'));
            if (this.focusPriority) return column(header,scroll(body,limit-30));
            add(result,column(header,body));
        }
        if (!this.open.length)
            add(result,label(this.tasks.length?'All tasks complete':'No open tasks','li-muted li-empty',{x_align:center}));
        return scroll(result,limit);
    }

    node(t,later=false) {
        const next=later && t.status==='ready';
        const top=line(number(t),level(t.priority,true),fill(),next?
            add(box('tp-pill tp-next',false,{y_align:center}),icon('go-down',11),label('Next')):badge(t));
        const bottom=line(agent(t.owner),label(t.owner,'li-sub',grow),label(duration(t.minutes),'tp-duration'));
        const inner=add(box('tp-node-body',true,grow),top,wrap(this.title(t),'li-bold'),bottom);
        const b=button('Task '+t.id+' · '+t.title,inner,()=>this.detail(t.id),'tp-node tp-card-'+(next?'next':t.status));
        b.set_style('width: 224px;');
        return b;
    }

    suggestions(items) {
        // Use the same tie breakers as the task store's time estimate.
        const queues=new Map();
        for (const t of items.sort((a,b)=>Number(b.status==='working')-Number(a.status==='working') ||
            priorities.indexOf(a.priority)-priorities.indexOf(b.priority) || a.id-b.id)) {
            const key=t.owner.toLowerCase();
            if (!queues.has(key)) queues.set(key,[]);
            queues.get(key).push(t);
        }
        const pages=[];
        const waiting=[...queues.values()].sort((a,b)=>Number(a[0].owner==='Unassigned')-Number(b[0].owner==='Unassigned'));
        for (let i=0;i<waiting.length;i+=2) pages.push(waiting.slice(i,i+2));
        return pages;
    }

    suggestedArrow() {
        const arrow=new St.DrawingArea({style_class:'tp-arrow',x_align:center});
        arrow.connect('repaint',area=>{
            const cr=area.get_context();
            try {
                const s=this.host.theme.scale_factor;
                cr.scale(s,s);
                cr.setLineWidth(1.6);
                cr.setSourceRGBA(.69,.63,.89,.9);
                for (let y=0;y<24;y+=6) {
                    cr.moveTo(6,y);
                    cr.lineTo(6,y+4);
                }
                cr.moveTo(2,20);
                cr.lineTo(6,24);
                cr.lineTo(10,20);
                cr.stroke();
            } finally { cr.$dispose(); }
        });
        return arrow;
    }

    lanes(pair) {
        const row=box('tp-cells');
        for (const tasks of pair) {
            const lane=box('',true,{...grow,x_align:center,y_align:Clutter.ActorAlign.START});
            for (const [i,t] of tasks.entries()) {
                if (i) add(lane,this.suggestedArrow());
                add(lane,this.node(t,i>0));
            }
            add(row,lane);
        }
        return row;
    }

    sequence(limit) {
        // Only real dependency chains get solid edges and lock badges.
        const visible=new Set(this.open.filter(t=>t.needs.length).map(t=>t.id));
        for (const t of [...this.tasks].sort((a,b)=>b.level-a.level))
            if (visible.has(t.id)) for (const id of t.needs) visible.add(id);
        const items=this.tasks.filter(t=>visible.has(t.id));
        const pages=this.suggestions(this.open.filter(t=>!visible.has(t.id)));
        if (items.length) pages.unshift(null);
        this.sequencePage=Math.min(this.sequencePage,pages.length-1);
        const page=pages[this.sequencePage];
        const info=line(label('~'+duration(this.estimate)+' to finish','tp-notice'),
            label((this.estimate<this.effort?'with parallel work  ·  ':'')+duration(this.effort)+' of effort','li-muted'));
        const content=column(info);
        if (page || pages.length>1) {
            const nav=line(label(page?'Suggested order by assignee':'Dependencies','tp-caption'),fill());
            if (pages.length>1) {
                const turn=step=>{
                    this.sequencePage=(this.sequencePage+step+pages.length)%pages.length;
                    this.go('sequence');
                };
                add(nav,button('Previous sequence',icon('go-previous',14),()=>turn(-1),'tp-page'),
                    label((this.sequencePage+1)+' / '+pages.length,'li-sub'),
                    button('Next sequence',icon('go-next',14),()=>turn(1),'tp-page'));
            }
            add(content,nav);
        }
        // St.ScrollView needs a scrollable box around the graph's drawing layer.
        const board=page?this.lanes(page):column(this.graph(items));
        return add(content,scroll(board,limit-(page||pages.length>1?58:24)));
    }

    graph(items) {
        const board=new St.Widget({layout_manager:new Clutter.BinLayout(),x_expand:true});
        const grid=box('tp-grid',true,grow);
        const nodes=new Map();
        const canvas=new St.DrawingArea({x_expand:true,y_expand:true,reactive:false});
        add(board,canvas,grid);
        let row=0;
        const branch=t=>t.needs.length===1?nodes.get(t.needs[0])?.side:0;
        for (const depth of [...new Set(items.map(t=>t.level))].sort((a,b)=>a-b)) {
            const wave=items.filter(t=>t.level===depth);
            for (let i=0;i<wave.length;i+=2) {
                const pair=wave.slice(i,i+2);
                if (pair.length===2&&(branch(pair[0])===2||branch(pair[1])===1)) pair.reverse();
                const cells=box('tp-cells');
                for (const [j,t] of pair.entries()) {
                    const side=pair.length===2?j+1:branch(t)||0;
                    const node=this.node(t);
                    if (side===2 && j===0) add(cells,fill());
                    if (!side) {
                        node.set_style('width: 278px;');
                        node.x_align=center;
                        node.x_expand=true;
                    }
                    add(cells,node);
                    if (side===1) add(cells,fill());
                    nodes.set(t.id,{node,row,side,t});
                }
                add(grid,cells);
                row++;
            }
        }
        canvas.connect('repaint',area=>{
            const cr=area.get_context();
            try {
                const s=this.host.theme.scale_factor;
                cr.setLineWidth(1.6*s);
                for (const b of nodes.values()) {
                    const y=b.node.get_parent().y-4*s;
                    const {needs}=b.t;
                    for (const [index,id] of needs.entries()) {
                        const a=nodes.get(id);
                        const x=a.node.x+a.node.width/2;
                        const start=a.node.get_parent().y+a.node.height;
                        const end=b.node.x+b.node.width*(.5+(index-(needs.length-1)/2)*.66/needs.length);
                        if (a.t.status==='done') cr.setSourceRGBA(.45,.86,.72,.96);
                        else cr.setSourceRGBA(.65,.61,.81,.9);
                        cr.moveTo(x,start);
                        if (b.row>a.row+1 && [...nodes.values()].some(k=>k.row>a.row && k.row<b.row &&
                            (!k.side||!a.side||k.side===a.side))) {
                            const gutter=x>grid.width/2?grid.width-3*s:3*s;
                            cr.lineTo(x,start+10*s);
                            cr.lineTo(gutter,start+10*s);
                            cr.lineTo(gutter,y-10*s);
                        } else cr.lineTo(x,y-10*s);
                        cr.lineTo(end,y-10*s);
                        cr.lineTo(end,y);
                        cr.relMoveTo(-4*s,-4*s);
                        cr.relLineTo(4*s,4*s);
                        cr.relLineTo(4*s,-4*s);
                        cr.stroke();
                    }
                }
            } finally { cr.$dispose(); }
        });
        return board;
    }

    picker(title,choices,value,select) {
        return button(title,line(label(cap(value),'tp-duration'),icon('pan-down',12)),()=>{
            this.choice={title,choices,value,select};
            this.host.show('tasks');
        },'tp-picker');
    }

    choose(frame,limit) {
        const {title,choices,value,select}=this.choice;
        const list=box('tp-group',true);
        for (const name of choices) {
            const row=add(box('tp-line',false,grow),label(cap(name),'li-bold',grow),name===value?icon('object-select'):null);
            add(list,button(title+' · '+name,row,()=>{
                this.choice=null;
                const assigning=this.page==='detail';
                if (assigning) this.host.show('tasks');
                select(name);
                if (!assigning) this.host.show('tasks');
            },'tp-back'));
        }
        add(frame,line(button('Cancel selection',line(icon('go-previous'),label(title)),()=>{
            this.choice=null;
            this.host.show('tasks');
        },'tp-back'),fill()),scroll(list,limit+65));
    }

    link(t) {
        return button('Open task '+t.id,add(box('tp-line',false,grow),number(t),wrap(this.title(t),'li-bold'),
            label(t.status==='done'?'Done':duration(t.minutes),'li-sub'),icon('go-next',14)),()=>this.detail(t.id),'tp-link');
    }

    confirmRemoval(frame,t,limit) {
        const next=this.tasks.filter(item=>item.needs.includes(t.id));
        const body=box('tp-detail',true);
        add(body,line(number(t),wrap(t.title,'li-bold')),line(agent(t.owner),label(t.owner,'li-sub'),
            label('·  '+shortSource(t)+'  ·  '+duration(t.minutes),'li-sub',grow)));
        const actions=line(fill(),action('Cancel',()=>this.go('detail')));
        if (next.length) {
            add(body,wrap('Other tasks need this one. Edit their prerequisites first.','li-muted'));
            for (const item of next) add(body,this.link(item));
        } else if (t.version!==this.removeVersion) {
            add(body,wrap('This task changed. Review it again before removing it.','tp-error'));
        } else if (t.status==='working' && this.agent!=='You' && t.owner!==this.agent) {
            add(body,wrap(t.owner+' is working on this task. They can pause it first.','li-muted'));
        } else {
            add(body,wrap('This permanently removes the task from Island for everyone.'+
                (t.source==='Trello'?' The Trello card stays unchanged.':''),'li-muted'));
            add(actions,button('Confirm removal',label('Remove task'),()=>this.change('remove',{},t.version),'tp-action tp-danger'));
        }
        add(frame,label('Remove task '+pad(t.id)+'?','li-heading'),scroll(body,limit),actions);
    }

    description(t) {
        const card=box('tp-brief',true);
        const key=GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256,t.title+'\n'+t.brief,-1);
        const saved=this.summaries.get(key);
        const parts=Array.isArray(saved) && saved.length && saved.every(part=>Array.isArray(part) &&
            part.length===2 && part.every(s=>typeof s==='string'&&s.trim()))?saved:sections(t.brief);
        const structured=parts.length && (parts.length>1 || parts[0][1]!==t.brief.trim());
        if (structured) {
            const summary=parts.map(([title,body])=>title+'\n'+body).join('\n\n');
            for (const [index,[title,body]] of parts.entries()) {
                const heading=label(title,title==='Next step'?'tp-step':'tp-caption',grow);
                add(card,index?heading:line(heading,copyButton('Copy summary',summary)),selectable(body));
            }
        }
        const original=column(selectable(t.brief));
        const originalCopy=copyButton('Copy description',t.brief);
        if (structured) {
            original.hide();
            const arrow=icon('go-next',13);
            const toggle=button('Original description',line(arrow,label('Original description')),()=>{
                original.visible=!original.visible;
                arrow.icon_name=original.visible?'go-down-symbolic':'go-next-symbolic';
            },'tp-disclosure');
            add(card,add(box('tp-original'),toggle,fill(),originalCopy));
        } else add(card,line(label('Description','tp-caption'),fill(),originalCopy));
        return add(card,original);
    }

    details(frame,t,limit) {
        const detail=box('tp-detail',true);
        const trello=t.source==='Trello' && /^https:\/\/trello\.com\/c\/[a-zA-Z0-9]+(?:\/[^\s]*)?$/.test(t.reference);
        const ref=trello?button('Open Trello card',line(label(shortSource(t)),icon('external-link',13)),()=>{
            try {
                Gio.AppInfo.launch_default_for_uri(t.reference,global.create_app_launch_context(0,-1));
                this.host._dismiss();
            } catch (e) { Main.notify('Island tasks',e.message); }
        },'tp-clipboard'):label(shortSource(t),'li-muted');
        add(detail,line(level(t.priority),fill(),badge(t)),line(number(t),selectable(this.title(t),'li-heading')),
            line(agent(t.owner),this.picker('Assign to',this.people,t.owner,owner=>{
                if (owner!==t.owner) this.change('update',{owner},t.version);
            }),icon('alarm',14),label(duration(t.minutes),'tp-duration'),fill(),ref),
            !trello && shortSource(t)!==source(t)?selectable(t.reference,'li-muted'):null,
            t.brief?this.description(t):null);
        if (t.needs.length) add(detail,label('Complete first','li-muted'));
        for (const id of t.needs) add(detail,this.link(this.tasks.find(a=>a.id===id)));
        const next=this.tasks.filter(a=>a.needs.includes(t.id));
        if (next.length) add(detail,label('Required for','li-muted'));
        for (const item of next) add(detail,this.link(item));
        const scheduled=t.planned_for===this.renderedDay;
        const actions=add(box('tp-footer'),scheduled || t.status!=='done'?action(scheduled?'Remove from Today':
            t.planned_for?'Move to Today':'Add to Today',()=>this.schedule(t)):null,fill());
        if (t.status==='done') {
            add(actions,action('Reopen',()=>this.change('reopen')));
            if (next.length) add(detail,wrap('Reopening also puts dependent work back on hold.','li-muted'));
        } else if (t.blocked_by.length) {
            const first=t.blocked_by[0];
            add(actions,action('Go to '+pad(first),()=>this.detail(first),true));
        } else {
            const working=t.status==='working';
            add(actions,action(working?'Pause':this.agent!=='You'&&this.agent!==t.owner?'Claim & start':'Start task',
                ()=>this.change(working?'pause':'start')),
                action('Mark done',()=>this.change('complete'),true));
        }
        add(detail,line(t.planned_for?label(scheduled?'Today':'Planned for '+t.planned_for,'tp-notice'):null,
            fill(),label('Updated by '+t.updated_by,'li-sub')));
        add(frame,scroll(detail,limit+24),actions);
    }

    editor(frame,limit) {
        const editing=this.page==='edit';
        if (!this.draft) {
            const t=editing?this.selected:{title:'',owner:this.agent,source:'Direct',minutes:30,
                priority:'medium',reference:'',brief:'',needs:[]};
            this.draft={...t,needs:[...t.needs]};
        }
        const d=this.draft;
        const form=box('tp-detail',true);
        this.fields={};
        const entry=(key,hint)=>{
            const field=new St.Entry({hint_text:hint,accessible_name:hint,
                style_class:'tp-input',can_focus:true,x_expand:true});
            if (d[key] !== '') {
                const buffer=new Clutter.TextBuffer();
                buffer.set_text(String(d[key]),-1);
                field.clutter_text.set_buffer(buffer);
            }
            if (field.hint_actor) field.hint_actor.set_style('color: #aaa9b6;');
            field.clutter_text.connect('text-changed',()=>{ d[key]=field.get_text(); });
            // Delay IME activation until focus. Pre-filled fields can request a cursor before they map.
            field.clutter_text.editable=false;
            field.reactive=true;
            field.clutter_text.reactive=true;
            field.connect('captured-event',(_,e)=>{
                if (e.type()===Clutter.EventType.BUTTON_PRESS || e.type()===Clutter.EventType.TOUCH_BEGIN) {
                    field.clutter_text.editable=true;
                    field.clutter_text.grab_key_focus();
                }
                return Clutter.EVENT_PROPAGATE;
            });
            field.clutter_text.connect('key-focus-in',()=>{field.clutter_text.editable=true;});
            this.fields[key]=field;
            return field;
        };
        const choose=(name,key,choices)=>this.picker(name,choices,d[key],v=>{d[key]=v;});
        const half=(name,item)=>{
            const field=column(label(name,'li-sub'),item);
            field.set_style('width: 241px;');
            field.x_expand=true;
            return field;
        };
        const heading=editing?'Edit task':this.tab==='today'?'New task for today':'New task';
        add(frame,line(label(heading,'li-heading'),fill(),label('Acting as '+this.agent,'li-muted')));
        add(form,column(label('Task name','li-sub'),entry('title','What needs to happen?')),
            line(half('Priority',choose('Priority level','priority',priorities)),half('Estimate in minutes',entry('minutes','Minutes'))),
            line(half('Assign to',choose('Assign to','owner',this.people)),half('Source',choose('Source','source',sources))),
            line(half('Reference (optional)',entry('reference','Card or issue ID')),half('Brief (optional)',entry('brief','Expected result'))),
            label('Complete first','li-muted'));
        const excluded=new Set(editing?[d.id]:[]);
        for (const t of [...this.tasks].sort((a,b)=>a.level-b.level))
            if (t.needs.some(n=>excluded.has(n))) excluded.add(t.id);
        const choices=this.tasks.filter(t=>!excluded.has(t.id));
        if (!choices.length) add(form,label('No earlier tasks available','li-sub'));
        const list=box('tp-group',true);
        for (const t of choices) {
            const check=label(d.needs.includes(t.id)?'☑':'☐','tp-check');
            const row=add(box('tp-line',false,grow),check,wrap(pad(t.id)+' · '+this.title(t),'li-bold'),
                label(t.status==='done'?'Done':duration(t.minutes),'li-sub'));
            add(list,button('Requires '+t.id,row,()=>{
                d.needs=d.needs.includes(t.id)?d.needs.filter(n=>n!==t.id):[...d.needs,t.id];
                check.text=d.needs.includes(t.id)?'☑':'☐';
            },'tp-back'));
        }
        if (choices.length) add(form,list);
        const save=()=>{
            const {title,priority,owner,source,reference,brief,needs}=d;
            const args={title,priority,minutes:Number(d.minutes),owner,source,reference,brief,needs};
            if (!editing && this.tab==='today') args.planned_for='today';
            this.change(editing?'update':'add',args);
        };
        add(frame,scroll(form,limit-46),line(fill(),action('Cancel',()=>this.go(editing?'detail':this.tab)),
            action(editing?'Save changes':'Create task',save,true)));
    }
}
