// Wall-clock deadlines survive suspend, lock, and delayed GLib callbacks.
export const durations = [5, 15, 25, 45];
export const intervals = [30, 45, 60, 90];
export const seconds = (until, now) => Math.max(0, Math.ceil((until - now) / 1000));
export const fmt = s => [Math.floor(s / 60), s % 60].map(x => String(x).padStart(2, '0')).join(':');

export class Clock {
    constructor(saved, now) {
        const t = JSON.parse(saved || '{}') ?? {};
        this.duration = durations.includes(t.duration) ? t.duration : 25;
        this.interval = intervals.includes(t.interval) ? t.interval : 45;
        this.enabled = t.enabled !== false;
        this.timerEnd = Number(t.timerEnd) || 0;
        this.paused = Number(t.paused) || 0;
        this.due = Number(t.due) || now + this.interval * 60000;
        this.deferred = !!t.deferred;
        this.moveEnd = Number(t.moveEnd) || 0;
        this.movePaused = Number(t.movePaused) || 0;
        this.standing = !!t.standing;
    }

    get timing() { return !!(this.timerEnd || this.paused); }
    get moving() { return !!(this.moveEnd || this.movePaused); }
    left(now) { return this.timerEnd ? seconds(this.timerEnd, now) : this.paused || this.duration * 60; }
    exerciseLeft(now) { return this.movePaused || seconds(this.moveEnd, now); }

    reset(minutes = this.duration) {
        this.duration = minutes;
        this.timerEnd = this.paused = 0;
    }

    toggleTimer(now) {
        if (this.timerEnd) {
            this.paused = Math.max(1, this.left(now));
            this.timerEnd = 0;
        } else {
            this.timerEnd = now + 1000 * this.left(now);
            this.paused = 0;
        }
    }

    schedule(now, delay = null) {
        this.standing = false;
        this.moveEnd = this.movePaused = 0;
        this.due = now + (delay ?? this.interval * 60000);
        this.deferred = delay !== null;
    }

    start(now) {
        this.standing = this.deferred = false;
        this.movePaused = 0;
        this.moveEnd = now + 60000;
    }

    pauseMove(now) {
        if (this.moveEnd) {
            this.movePaused = Math.max(1, this.exerciseLeft(now));
            this.moveEnd = 0;
        } else if (this.movePaused) {
            this.moveEnd = now + this.movePaused * 1000;
            this.movePaused = 0;
        }
    }

    tick(now) {
        const events = [];
        if (this.timerEnd && now >= this.timerEnd) {
            this.reset();
            events.push('finished');
        }
        if (this.moveEnd && now >= this.moveEnd) {
            this.schedule(now);
            events.push('done');
        } else if (this.enabled && !this.standing && !this.moving && now >= this.due) {
            this.standing = true;
            this.deferred = false;
            events.push('stand');
        }
        return events;
    }
}
