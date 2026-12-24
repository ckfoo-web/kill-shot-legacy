// =====================================================================
//  Area rewards: after each boss falls, pick 1 of 3 upgrades for the
//  rest of the run. Every pick changes how the next areas play.
// =====================================================================
import { PLAYER } from './config.js';

export const PERK_LIMITS = { maxLives: 8, magBonus: 8 };

export const PERKS = [
  { id: 'heart', icon: '❤', name: 'Iron Heart', text: '+1 maximum life, and heal 1 life now',
    ok: c => c.player.maxLives < PERK_LIMITS.maxLives,
    apply: c => { c.player.maxLives++; c.player.heal(1); } },
  { id: 'doctor', icon: '✚', name: 'Town Doctor', text: 'Heal all your lives now',
    ok: c => c.player.lives < c.player.maxLives,
    apply: c => { c.player.heal(99); } },
  { id: 'bigiron', icon: '✦', name: 'Big Iron', text: 'Pistol holds 4 more bullets',
    ok: c => c.player.weapons.handgun.def.mag < 8 + PERK_LIMITS.magBonus,
    apply: c => { const w = c.player.weapons.handgun; w.def.mag += 4; w.mag = w.def.mag; } },
  { id: 'wagon', icon: '✸', name: 'Supply Wagon', text: 'Unlock and stock every gun: +45 MG, +6 shells, +2 grenades',
    ok: () => true,
    apply: c => { for (const k of ['mg', 'shotgun', 'grenade']) { c.player.weapons[k].unlocked = true; c.player.addAmmo(k, { mg: 45, shotgun: 6, grenade: 2 }[k]); } } },
  { id: 'lucky', icon: '☘', name: 'Lucky Charm', text: 'Outlaws drop hearts twice as often',
    ok: c => c.perks.heartMult < 4,
    apply: c => { c.perks.heartMult *= 2; } },
  { id: 'deadeye', icon: '◎', name: 'Deadeye Training', text: 'Deadeye meter fills 50% faster, and starts full',
    ok: c => c.deadeye.rate < 2.5,
    apply: c => { c.deadeye.rate *= 1.5; c.deadeye.charge = 1; c.bus.emit('deadeyeReady', {}); } },
  { id: 'watch', icon: '◷', name: 'Pocket Watch', text: '+15 s now, and +3 s more for every wave cleared',
    ok: () => true,
    apply: c => { c.score.timer += 15; c.perks.waveTime += 3; } },
  { id: 'crate', icon: '▣', name: 'Sturdy Crates', text: 'Your cover crate takes 50% more boss fire',
    ok: c => c.perks.coverMult < 3,
    apply: c => { c.perks.coverMult *= 1.5; } },
];

export function resetPerks(ctx) {
  ctx.perks = { heartMult: 1, waveTime: 0, coverMult: 1, taken: [] };
  ctx.player.maxLives = PLAYER.maxLives;
  if (ctx.score) ctx.score.perks = ctx.perks;
}

/** Three different upgrades the player can still use. */
export function rollPerks(ctx, n = 3) {
  const pool = PERKS.filter(p => p.ok(ctx));
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, n);
}

export function applyPerk(ctx, perk) {
  perk.apply(ctx);
  ctx.perks.taken.push(perk.id);
  ctx.bus.emit('perkTaken', { perk });
}
