// =====================================================================
//  Score, hit-streak combo and time-attack timer.
//  Listens to gameplay events; owns no visuals (the HUD reads its fields).
// =====================================================================
import { SCORE, TIMER } from './config.js';
import { BOSS } from './bossData.js';
import { sfx } from './audio.js';

export class ScoreSystem {
  constructor(bus) {
    this.bus = bus;
    this.reset();
    bus.on('shot', ({ hit }) => { if (!hit) this.breakCombo('MISS'); });
    bus.on('enemyHit', () => this.bump());
    bus.on('enemyKilled', ({ base, headshot, quickDraw, point }) => {
      let pts = base * this.multiplier;
      const tags = [];
      if (headshot) { pts *= SCORE.headshotMult; tags.push('HEADSHOT'); }
      if (quickDraw) { pts *= SCORE.quickDrawMult; tags.push('QUICK DRAW'); }
      this.kills++;
      this.add(Math.round(pts), point, tags.join(' · '));
    });
    bus.on('projectileDestroyed', ({ points, point, label }) => { this.bump(); this.add(points * this.multiplier, point, label ?? 'DYNAMITE!'); });
    bus.on('pickup', () => { this.bump(); this.add(SCORE.pickupPoints * this.multiplier); });   // the HUD shows its own pickup popup
    // civilians and powder barrels
    bus.on('civilianShot', ({ points }) => { this.score = Math.max(0, this.score - points); this.civiliansHit++; this.breakCombo('CIVILIAN'); });
    bus.on('civilianSaved', ({ points, point }) => { this.civiliansSaved++; this.add(points, point, 'CIVILIAN SAFE'); });
    bus.on('barrelExploded', ({ points, point }) => { this.bump(); this.add(points * this.multiplier, point, 'KABOOM!'); });
    bus.on('reloaded', ({ fromCover }) => { if (fromCover) this.waveReloaded = true; });
    bus.on('waveStart', () => { this.waveReloaded = false; });
    bus.on('waveClear', () => {
      const extra = this.perks?.waveTime || 0;   // Pocket Watch upgrade
      this.timer += TIMER.waveClear + extra;
      const bonuses = [{ label: `Time +${TIMER.waveClear + extra}s` }];
      if (!this.waveReloaded) { this.add(SCORE.singleMagBonus); bonuses.push({ label: 'Single-mag clear', pts: SCORE.singleMagBonus }); }
      bus.emit('bonus', { title: 'WAVE CLEAR', bonuses });
    });
    // boss stage: +25 s when the warning hits, points for every hit, a big bonus + 10 s when he falls
    bus.on('bossIntro', () => { this.timer += BOSS.introTime; });
    bus.on('bossHit', ({ zone, point }) => this.add(Math.round(BOSS.hitPoints * this.multiplier * (zone === 'head' ? 2 : 1)), point, zone === 'head' ? 'HEAD' : ''));
    bus.on('areaClear', ({ elapsed, enemies, boss }) => {
      this.timer += TIMER.areaClear;
      const par = enemies * SCORE.parPerEnemy;
      const speed = Math.max(0, Math.round((par - elapsed) * SCORE.speedBonusPerSecond));
      if (speed) this.add(speed);
      const bonuses = [];
      if (boss) {
        this.timer += BOSS.defeatTime; this.add(boss.points);
        bonuses.push({ label: `${boss.name} defeated (${boss.time.toFixed(1)}s)`, pts: boss.points }, { label: `Time +${BOSS.defeatTime + TIMER.areaClear}s` });
      } else bonuses.push({ label: `Time +${TIMER.areaClear}s` });
      bonuses.push({ label: `Speed bonus (${elapsed.toFixed(1)}s / par ${par.toFixed(0)}s)`, pts: speed });
      bus.emit('bonus', { title: 'AREA CLEAR', big: true, bonuses });
    });
  }
  reset() {
    this.score = 0; this.streak = 0; this.bestStreak = 0; this.decay = 0;
    this.timer = TIMER.start; this.running = false; this.kills = 0; this.waveReloaded = false; this.over = false;
    this.civiliansHit = 0; this.civiliansSaved = 0;
  }
  get multiplier() { return Math.max(1, Math.min(this.streak, SCORE.comboMax)); }
  get decayFrac() { return this.streak > 0 ? this.decay / SCORE.comboDecay : 0; }
  bump() {
    this.streak++; this.bestStreak = Math.max(this.bestStreak, this.streak); this.decay = SCORE.comboDecay;
    if (this.streak > 1 && this.streak <= SCORE.comboMax) sfx.combo(this.streak);
    this.bus.emit('combo', { multiplier: this.multiplier });
  }
  breakCombo(reason) {
    if (this.streak === 0) return;
    const had = this.multiplier; this.streak = 0; this.decay = 0;
    if (had > 1) this.bus.emit('comboBroken', { reason, had });
  }
  add(pts, point, label) {
    this.score += pts;
    if (point) this.bus.emit('points', { pts, point, label });
  }
  /** Timer and combo decay only run while an encounter is live (not on the rail or between waves). */
  update(dt) {
    if (!this.running || this.over) return;
    this.timer = Math.max(0, this.timer - dt);
    if (this.streak > 0) { this.decay -= dt; if (this.decay <= 0) this.breakCombo('TIMEOUT'); }
    if (this.timer <= 0) { this.over = true; this.bus.emit('gameOver', { reason: 'time' }); }
  }
}
