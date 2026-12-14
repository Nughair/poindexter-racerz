// Racerz bot for battle.training (Armor, Season 3)
// 3x MBT. BFS pathfinding around impassable terrain, objective assignment by
// weight/distance with centre priority after it opens, focus fire on the
// weakest visible contact with target leading, halt to shoot accurately.
const FP = 65536, FULL = 4096;
let rules, map, side, paths = {}, pathTick = {};
function dist(ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); }
function angleTo(ax, ay, bx, by) { return Math.round((Math.atan2(by - ay, bx - ax) / (2 * Math.PI)) * FULL) & (FULL - 1); }
function angDiff(a, b) { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; }
function passTile(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return false;
  return (rules.terrainSpeed[map.terrain[ty * map.width + tx]] ?? 0) > 0;
}
function bfs(sx, sy, gx, gy) {
  const W = map.width, H = map.height;
  if (!passTile(gx, gy)) { // nudge goal to nearest passable tile
    outer: for (let r = 1; r < 8; r++)
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++)
        if (passTile(gx + dx, gy + dy)) { gx += dx; gy += dy; break outer; }
  }
  const prev = new Int32Array(W * H).fill(-2), q = [sy * W + sx];
  prev[sy * W + sx] = -1;
  for (let i = 0; i < q.length; i++) {
    const c = q[i], cx = c % W, cy = (c / W) | 0;
    if (cx === gx && cy === gy) break;
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (!passTile(nx, ny) || prev[ny * W + nx] !== -2) continue;
      prev[ny * W + nx] = c; q.push(ny * W + nx);
    }
  }
  if (prev[gy * W + gx] === -2) return null;
  const path = [];
  for (let c = gy * W + gx; c !== -1; c = prev[c]) path.push([c % W, (c / W) | 0]);
  return path.reverse();
}
function waypoint(u, goal, tick) {
  const key = u.id, gt = [Math.floor(goal[0] / FP), Math.floor(goal[1] / FP)];
  if (!paths[key] || tick - (pathTick[key] || 0) > 120 ||
      Math.abs(paths[key].goal[0] - gt[0]) + Math.abs(paths[key].goal[1] - gt[1]) > 4) {
    const p = bfs(Math.floor(u.x / FP), Math.floor(u.y / FP), gt[0], gt[1]);
    paths[key] = { goal: gt, pts: p || [] }; pathTick[key] = tick;
  }
  const pts = paths[key].pts;
  if (!pts.length) return goal;
  // furthest path point within 4 tiles, else the point ~4 tiles along
  let idx = 0;
  for (let i = 0; i < pts.length; i++) {
    const d = dist(u.x, u.y, pts[i][0] * FP + FP / 2, pts[i][1] * FP + FP / 2) / FP;
    if (d < 4) idx = i; else break;
  }
  const p = pts[Math.min(idx + 1, pts.length - 1)];
  return [p[0] * FP + FP / 2, p[1] * FP + FP / 2];
}
globalThis.controller = {
  draft(h) {
    const d = h.draft; if (!d) return undefined;
    const pick = ["mbt", "mbt", "mbt"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },
  hello(h) { rules = h.rules; map = h.map; side = h.side; paths = {}; pathTick = {}; },
  tick(o) {
    const units = [], alive = o.units.filter(u => u.alive);
    // focus target: weakest contact anyone can see (drones deprioritised: MBT cannot hit air)
    let focus = null;
    for (const c of o.contacts) {
      if (c.kind === "drone") continue;
      if (!focus || c.hpFrac < focus.hpFrac) focus = c;
    }
    alive.forEach((u, i) => {
      const spec = rules.units[u.kind], order = { id: u.id };
      let target = null, best = Infinity;
      for (const c of o.contacts) {
        if (c.kind === "drone") continue;
        const d = dist(u.x, u.y, c.x, c.y);
        const score = d - (focus && c.id === focus.id ? 12 * FP : 0);
        if (score < best) { best = score; target = c; }
      }
      const tdist = target ? dist(u.x, u.y, target.x, target.y) : Infinity;
      // objective: centre (weight>=3) after tick 500 for 2 units, flanks otherwise
      let goal = null, gs = -1;
      for (const ob of o.objectives || []) {
        if (ob.owner === side && ob.state === "held" && i > 0) continue;
        let w = ob.weight;
        if (w >= 3 && o.tick < 500) w = 0.5;
        if (w >= 3 && i === 2) w = 1; // third MBT takes a flank
        const s = w / (1 + dist(u.x, u.y, ob.x, ob.y) / FP / 12);
        if (s > gs) { gs = s; goal = [ob.x, ob.y]; }
      }
      if (!goal) goal = [map.width * FP / 2, map.height * FP / 2];
      // combat positioning: close to 16-22 tiles, then halt (move dispersion hurts aim)
      let moveGoal = goal, halt = false;
      if (target && tdist < spec.gun.maxRange) {
        if (tdist > 22 * FP) moveGoal = [target.x, target.y];
        else if (tdist < 10 * FP) moveGoal = [u.x * 2 - target.x, u.y * 2 - target.y];
        else halt = true;
      }
      // dodge incoming artillery
      for (const inc of o.incoming || []) {
        if (dist(u.x, u.y, inc.x, inc.y) < 4 * FP) {
          moveGoal = [u.x + (u.x - inc.x) * 2, u.y + (u.y - inc.y) * 2]; halt = false;
        }
      }
      if (o.canMove && !halt) {
        const wp = waypoint(u, moveGoal, o.tick);
        const want = angleTo(u.x, u.y, wp[0], wp[1]);
        const d = angDiff(u.heading, want);
        order.steer = Math.max(-FP, Math.min(FP, Math.round((d / spec.turnRate) * FP)));
        order.throttle = Math.abs(d) > 700 ? Math.round(FP * 0.25) : FP;
        if (u.blocked) { order.throttle = -FP; order.steer = FP; delete paths[u.id]; }
      } else if (halt) { order.throttle = 0; }
      if (target && tdist <= spec.gun.maxRange) {
        // lead the target by shell flight time
        const flight = tdist / spec.gun.shellSpeed;
        const rad = (target.heading / FULL) * 2 * Math.PI;
        const lx = target.x + Math.cos(rad) * target.speed * flight;
        const ly = target.y + Math.sin(rad) * target.speed * flight;
        order.aimAt = [Math.round(lx), Math.round(ly)];
        const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, lx, ly))) <= spec.gun.aimTolerance;
        if (u.reload === 0 && aimed && u.ammo !== 0) order.fire = true;
      }
      units.push(order);
    });
    return { units };
  },
};
