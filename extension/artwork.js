import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Cairo from 'cairo';

function color(c, hex, alpha = 1) {
    const v = parseInt(hex, 16);
    c.setSourceRGBA((v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, alpha);
}

function drawing(w, h, paint) {
    const area = new St.DrawingArea({
        style: 'width: ' + w + 'px; height: ' + h + 'px;',
        y_align: Clutter.ActorAlign.CENTER,
    });
    area.connect('repaint', actor => {
        const c = actor.get_context();
        try {
            const [x, y] = actor.get_surface_size();
            c.scale(x / w, y / h);
            c.setLineCap(Cairo.LineCap.ROUND);
            c.setLineJoin(Cairo.LineJoin.ROUND);
            paint(c);
        } finally {
            c.$dispose();
        }
    });
    return area;
}

function line(c, a, b, width, col) {
    color(c, col);
    c.setLineWidth(width);
    c.moveTo(...a);
    c.lineTo(...b);
    c.stroke();
}
function dot(c, x, y, r, col, alpha = 1) {
    color(c, col, alpha);
    c.arc(x, y, r, 0, 2 * Math.PI);
    c.fill();
}
function glyph(c, name, col) {
    const l = (a,b) => line(c, a, b, 2, col);
    color(c, col);
    c.setLineWidth(2);
    if (name === 'move') {
        c.arc(12, 4, 2.2, 0, 2 * Math.PI);
        c.stroke();
        c.moveTo(3,7); c.curveTo(7,10.5,17,10.5,21,7); c.stroke();
        l([12,10],[12,14]); l([12,14],[7,21]); l([12,14],[17,21]);
    } else if (name === 'timer') {
        c.arc(12,14,8,0,Math.PI*2); c.stroke();
        l([9.5,2],[14.5,2]); l([12,2],[12,6]); l([18,8],[20,6]);
        l([12,10],[12,14]); l([12,14],[15,15]);
    } else if (name === 'switch') {
        for (const y of [6.5,17.5]) {
            color(c, col);
            c.arc(18,y,3.5,-Math.PI/2,Math.PI/2);
            c.arc(6,y,3.5,Math.PI/2,Math.PI*1.5);
            c.closePath(); c.stroke();
            dot(c,y < 10 ? 6 : 18,y,1.6,col);
        }
    } else if (name === 'bell') {
        c.moveTo(4,18);
        c.curveTo(8,13,2,4,12,3);
        c.curveTo(22,4,16,13,20,18);
        c.closePath(); c.stroke();
        l([10.5,21],[13.5,21]);
    } else if (name === 'pause') {
        l([8,5],[8,19]); l([16,5],[16,19]);
    }
}

export function symbol(name, col='fafafa', size=18, badge=()=>false) {
    return drawing(size, size, c => {
        c.scale(size/24, size/24);
        glyph(c, name, col);
        if (badge()) {
            dot(c,19,5,5,'17171b');
            dot(c,19,5,4,'b6a2ff');
        }
    });
}
export function ring(name, col, size, ratio) {
    return drawing(size, size, c => {
        const mid = size/2;
        c.setLineWidth(5);
        color(c, 'ffffff', .1);
        c.arc(mid,mid,mid-3,0,Math.PI*2); c.stroke();
        color(c, col);
        c.arc(mid,mid,mid-3,-Math.PI/2,Math.PI*(2*Math.max(0,Math.min(1,ratio()))-.5));
        c.stroke();
        c.translate(mid-17,mid-17);
        c.scale(34/24,34/24);
        glyph(c,name,col);
    });
}

// Two-link legs keep the feet planted while the hips move off the chair.
export function athlete(sit, phase) {
    return drawing(180,210,c => {
        const [t,second] = phase();
        const p = (1-Math.cos(t))/2;
        const lean = sit ? Math.sin(Math.PI*p)*.38+.09*(1-p) : second ? .25*Math.sin(t) : 0;
        const x = sit ? 58+41*p : 90, y = sit ? 129-20*p : 109;
        const skin='f2ae80', ink='202037';
        dot(c,90,107,74,'97ffda',.08);
        color(c,'b7ffe4',.3); c.setDash([2,5],0);
        c.arc(90,107,82,0,2*Math.PI); c.stroke(); c.setDash([],0);
        for (const [a,b] of [[25,72],[145,146]]) {
            line(c,[a-4,b],[a+4,b],1.6,'88cdb7');
            line(c,[a,b-4],[a,b+4],1.6,'88cdb7');
        }
        c.save(); c.translate(90,191); c.scale(1,.11); dot(c,0,0,59,'092320',.45); c.restore();
        if (sit) {
            line(c,[39,140],[34,187],5,'aebfce'); line(c,[71,140],[76,187],5,'aebfce');
            line(c,[28,101],[33,139],8,'887de1'); line(c,[33,139],[82,139],8,'887de1');
        }
        const arm = i => {
            const a=[i*(sit?3:13),-37];
            const rot=sit?.35+(1-p)*.7+Math.sin(p*Math.PI)*.65:second?2.86:.28+p*2.57;
            const to=(v,angle,n)=>[v[0]+Math.sin(angle)*n,v[1]+Math.cos(angle)*n];
            const dir=sit?1:i, elbow=to(a,rot*dir,24), hand=to(elbow,dir*(rot+(sit?.36:.32)),23);
            line(c,a,elbow,9,skin); line(c,elbow,hand,7,skin);
            line(c,a,to(a,dir*rot,13),13,i<0?'56cda6':'80f1c5');
        };
        for (const i of [-1,1]) {
            const hip=[x+(sit?3:8)*i,y], ankle=[sit?99+7*i:90+20*i,181];
            const dx=ankle[0]-hip[0], dy=ankle[1]-hip[1], dist=Math.hypot(dx,dy);
            const bend=Math.sqrt(Math.max(0,38.6**2-(dist*.5)**2));
            const knee=sit?[hip[0]+dx/2+bend*dy/dist,hip[1]+dy/2-bend*dx/dist]:[90+i*16,144];
            const foot=[ankle[0]+(sit?10:i*10),188], col=i<0?'5750ad':'8577f1';
            line(c,ankle,[ankle[0],187],9,'d3cdfb');
            line(c,hip,knee,17,col); line(c,knee,[ankle[0],177],12,col);
            line(c,[ankle[0],186],foot,9,'f6f4ff');
            line(c,[ankle[0]-(sit?4:i*4),191],[foot[0]+(sit?3:i*3),191],2,ink);
        }
        c.translate(x,y); c.rotate(lean);
        if (sit) arm(-1);
        color(c,'68dfb4');
        c.moveTo(-15,-2); c.lineTo(-18,-35); c.curveTo(-18,-44,-10,-44,-7,-44);
        c.lineTo(7,-44); c.curveTo(18,-44,18,-36,18,-35); c.lineTo(15,-2);
        c.curveTo(0,3,-10,0,-15,-2); c.fill();
        line(c,[0,-54],[0,-44],10,skin);
        c.save(); c.translate(sit?4:0,-56);
        c.save(); c.scale(1,1.2); dot(c,0,0,10,skin); c.restore();
        color(c,ink); c.moveTo(-10,4); c.curveTo(-17,-7,-10,-17,4,-14);
        c.curveTo(17,-13,13,-2,7,-5); c.lineTo(-3,-7); c.lineTo(-8,3); c.fill();
        dot(c,-9,1,2.5,skin); dot(c,6,0,1,ink);
        if (!sit) dot(c,-4,0,1,ink);
        color(c,'874c3b'); c.setLineWidth(1); c.moveTo(1,6); c.curveTo(2,7,4,7,5,6); c.stroke();
        c.restore();
        if (!sit) arm(-1);
        arm(1);
    });
}
