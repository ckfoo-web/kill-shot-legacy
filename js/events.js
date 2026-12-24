// Tiny event bus so systems talk without importing each other.
// Events used:
//   'shot'        {weapon, hit:bool}            player fired (hit = struck an enemy/projectile/pickup)
//   'enemyHit'    {enemy, killed, headshot, quickDraw, shield, point}
//   'enemyKilled' {enemy, points, headshot, quickDraw, point}
//   'projectileDestroyed' {projectile, point}
//   'pickup'      {weapon, amount, point}
//   'playerHurt'  {}
//   'coverChanged'{inCover}
//   'reloaded'    {weapon, fromCover}
//   'waveStart'   {node, wave, waves}
//   'waveClear'   {node, wave, singleMag}
//   'areaClear'   {node, elapsed, enemies}
//   'moveStart' / 'moveEnd'
//   'telegraph'   {enemy}
//   'gameOver'    {reason}
export class EventBus {
  constructor() { this.map = new Map(); }
  on(type, fn) { (this.map.get(type) ?? this.map.set(type, []).get(type)).push(fn); return () => this.off(type, fn); }
  off(type, fn) { const a = this.map.get(type); if (a) a.splice(a.indexOf(fn) >>> 0, 1); }
  emit(type, data = {}) { for (const fn of [...(this.map.get(type) || [])]) fn(data); }
}
