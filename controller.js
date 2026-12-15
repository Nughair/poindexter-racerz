// Racerz bot v3 for battle.training (Armor, Season 3)
// v3: hull-face target while halted (front armor 20 vs side 10/rear 4) +
// 240-tick contact memory. v2: fix waypoint progress,
// buffer-reusing BFS, staggered/throttled repaths to cut tick timeouts.
// 3x MBT. BFS pathfinding around impassable terrain, objective assignment by
// weight/distance with centre priority after it opens, focus fire on the
// weakest visible contact with target leading, halt to shoot accurately.
const FP = 65536, FULL = 4096;
let rules, map, side, paths = {}, pathTick = {}, lastSeen = null;
function dist(ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); }
function angleTo(ax, ay, bx, by) { return Math.round((Math.atan2(by - ay, bx - ax) / (2 * Math.PI)) * FULL) & (FULL - 1); }
function angDiff(a, b) { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; }
function passTile(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return false;
  return (rules.terrainSpeed[map.terrain[ty * map.width + tx]] ?? 0) > 0;
}
let bfsPrev=null,bfsSeen=null,bfsQ=null,bfsGen=0;
function bfs(sx, sy, gx, gy) {
  const W = map.width, H = map.height;
  if (!passTile(gx, gy)) { // nudge goal to nearest passable tile
    outer: for (let r = 1; r < 8; r++)
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++)
        if (passTile(gx + dx, gy + dy)) { gx += dx; gy += dy; break outer; }
  }
  if (!bfsPrev || bfsPrev.length !== W * H) {
    bfsPrev = new Int32Array(W * H); bfsSeen = new Int32Array(W * H); bfsQ = new Int32Array(W * H);
  }
  const gen = ++bfsGen, goal = gy * W + gx, start = sy * W + sx;
  let head = 0, tail = 0;
  bfsQ[tail++] = start; bfsSeen[start] = gen; bfsPrev[start] = -1;
  while (head < tail) {
    const c = bfsQ[head++], cx = c % W, cy = (c / W) | 0;
    if (c === goal) break;
    if (cx + 1 < W && bfsSeen[c + 1] !== gen && passTile(cx + 1, cy)) { bfsSeen[c + 1] = gen; bfsPrev[c + 1] = c; bfsQ[tail++] = c + 1; }
    if (cx > 0 && bfsSeen[c - 1] !== gen && passTile(cx - 1, cy)) { bfsSeen[c - 1] = gen; bfsPrev[c - 1] = c; bfsQ[tail++] = c - 1; }
    if (cy + 1 < H && bfsSeen[c + W] !== gen && passTile(cx, cy + 1)) { bfsSeen[c + W] = gen; bfsPrev[c + W] = c; bfsQ[tail++] = c + W; }
    if (cy > 0 && bfsSeen[c - W] !== gen && passTile(cx, cy - 1)) { bfsSeen[c - W] = gen; bfsPrev[c - W] = c; bfsQ[tail++] = c - W; }
  }
  if (bfsSeen[goal] !== gen) return null;
  const path = [];
  for (let c = goal; c !== -1; c = bfsPrev[c]) path.push([c % W, (c / W) | 0]);
  return path.reverse();
}
function waypoint(u, goal, tick, slot) {
  const key = u.id, gt = [Math.floor(goal[0] / FP), Math.floor(goal[1] / FP)];
  const cur = paths[key];
  const goalMoved = cur && Math.abs(cur.goal[0] - gt[0]) + Math.abs(cur.goal[1] - gt[1]) > 6;
  const age = tick - (pathTick[key] || -9999);
  const offPath = cur && cur.pts.length && dist(u.x, u.y,
    cur.pts[Math.min(cur.idx, cur.pts.length - 1)][0] * FP + FP / 2,
    cur.pts[Math.min(cur.idx, cur.pts.length - 1)][1] * FP + FP / 2) > 9 * FP;
  if (!cur || age > 300 + slot * 60 || (goalMoved && age > 40) || (offPath && age > 40) || (cur && !cur.pts.length && age > 40)) {
    const p = bfs(Math.floor(u.x / FP), Math.floor(u.y / FP), gt[0], gt[1]);
    paths[key] = { goal: gt, pts: p || [], idx: 0 }; pathTick[key] = tick;
  }
  const st = paths[key], pts = st.pts;
  if (!pts.length) return goal;
  // advance progress: never steer back to points already passed
  while (st.idx < pts.length - 1) {
    const n = pts[st.idx + 1];
    if (dist(u.x, u.y, n[0] * FP + FP / 2, n[1] * FP + FP / 2) < 1.6 * FP) st.idx++;
    else break;
  }
  // lookahead: furthest path point within 4 tiles, scanning forward from progress
  let look = st.idx;
  for (let i = st.idx; i < pts.length && i < st.idx + 12; i++) {
    if (dist(u.x, u.y, pts[i][0] * FP + FP / 2, pts[i][1] * FP + FP / 2) < 2.4 * FP) look = i;
  }
  const p = pts[Math.min(Math.max(look, st.idx + 1), pts.length - 1)];
  return [p[0] * FP + FP / 2, p[1] * FP + FP / 2];
}
globalThis.controller = {
  draft(h) {
    const d = h.draft; if (!d) return undefined;
    const pick = ["mbt", "mbt", "mbt"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },
  hello(h) { rules = h.rules; map = h.map; side = h.side; paths = {}; pathTick = {}; lastSeen = null; },
  tick(o) {
    const units = [], alive = o.units.filter(u => u.alive);
    // focus target: weakest contact anyone can see (drones deprioritised: MBT cannot hit air)
    let focus = null;
    for (const c of o.contacts) {
      if (c.kind === "drone") continue;
      if (!focus || c.hpFrac < focus.hpFrac) focus = c;
    }
    if (focus) lastSeen = { x: focus.x, y: focus.y, tick: o.tick };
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
      if (!target && lastSeen && o.tick - lastSeen.tick < 240 && o.tick > 500) moveGoal = [lastSeen.x, lastSeen.y];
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
        const wp = waypoint(u, moveGoal, o.tick, i);
        const want = angleTo(u.x, u.y, wp[0], wp[1]);
        const d = angDiff(u.heading, want);
        order.steer = Math.max(-FP, Math.min(FP, Math.round((d / spec.turnRate) * FP)));
        order.throttle = Math.abs(d) > 700 ? Math.round(FP * 0.25) : FP;
        if (u.blocked) { order.throttle = -FP; order.steer = FP; }
      } else if (halt) { order.throttle = 0;
        if (target) { const d = angDiff(u.heading, angleTo(u.x, u.y, target.x, target.y));
          order.steer = Math.max(-FP, Math.min(FP, Math.round((d / spec.turnRate) * FP))); } }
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
