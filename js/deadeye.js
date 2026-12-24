// =====================================================================
//  Deadeye: kills fill a meter; when it's full, press F (or tap the meter)
//  for a few seconds of slow motion in which every hit counts as a headshot
//  (bosses take head damage wherever you hit them). The player's own gun
//  and reload run at full speed: only the world slows down.
// =====================================================================
import { sfx } from './audio.js';

export const DEADEYE = {
  perKill: 0.12,        // meter gained per outlaw kill
  perHeadshot: 0.2,     // ... per headshot kill
  perBossHit: 0.035,    // ... per hit on a boss (single-shot weapons)
  perBossHitAuto: 0.008, // ... per hit on a boss from an automatic weapon (machine gun): stops Deadeye chaining
  duration: 5,          // seconds of Deadeye (real time)
  timeScale: 0.35,      // world speed while it's on
  bossCap: 0.3,         // one Deadeye can take at most this share of a boss's max health, then it ends ("DEADEYE SPENT!")
};

export class Deadeye {
  constructor(ctx) {
    this.ctx = ctx;
    this.reset();
    ctx.bus.on('enemyKilled', ({ headshot }) => this.add(headshot ? DEADEYE.perHeadshot : DEADEYE.perKill));
    ctx.bus.on('bossHit', ({ weapon }) => this.add(weapon?.fire === 'auto' ? DEADEYE.perBossHitAuto : DEADEYE.perBossHit));
  }
  reset() { this.charge = 0; this.active = false; this.t = 0; this.rate = 1; }
  get ready() { return this.charge >= 1 && !this.active; }
  add(n) {
    if (this.active) return;
    const before = this.charge;
    this.charge = Math.min(1, this.charge + n * this.rate);
    if (before < 1 && this.charge >= 1) this.ctx.bus.emit('deadeyeReady', {});
  }
  /** Only while there is something to shoot at (a wave or a boss fight). */
  canUse() {
    const s = this.ctx.encounter?.state;
    return this.ready && this.ctx.player.enabled && (s === 'Engaged' || s === 'Boss_Fight');
  }
  activate() {
    if (!this.canUse()) return false;
    this.active = true; this.t = DEADEYE.duration;
    this.uses = (this.uses || 0) + 1;            // lets bosses count damage per activation (DEADEYE.bossCap)
    sfx.combo?.(10);
    this.ctx.bus.emit('deadeyeStart', {});
    return true;
  }
  stop() {
    if (!this.active) return;
    this.active = false; this.charge = 0; this.t = 0;
    this.ctx.bus.emit('deadeyeEnd', {});
  }
  /** realDt: unscaled frame time. */
  update(realDt) {
    if (!this.active) return;
    this.t -= realDt;
    this.charge = Math.max(0, this.t / DEADEYE.duration);
    const s = this.ctx.encounter?.state;
    if (this.t <= 0 || !(s === 'Engaged' || s === 'Boss_Fight' || s === 'Wave_Gap')) this.stop();
  }
}
