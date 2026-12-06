import { earcut, type P2 } from './earcut';
import { loopNormal } from './measure';
import type { Dim, FittingDef, Model, Panel, ParamDef, Params, Vec3 } from './types';

const ARC_STEPS = 48;
/** Points around a round collar; a multiple of 4 so the quadrant points exist. */
const ROUND_STEPS = 64;

const size = (key: string, def: number, max = 5000): ParamDef => ({ key, def, min: 1, max, step: 1 });
/** A length that may be zero, such as a tangent straight. */
const length = (key: string, def: number, max = 5000): ParamDef => ({ key, def, min: 0, max, step: 1 });
const count = (key: string, def: number, max: number, min = 1): ParamDef => ({ key, def, min, max, step: 1, kind: 'count' });
const named = (d: ParamDef, label: string): ParamDef => ({ ...d, label });

/** Four panels joining consecutive rectangular sections (corners in loop order). */
function sweep(sections: Vec3[][], names: string[]): Panel[] {
  return [0, 1, 2, 3].map((k) => ({
    name: names[k],
    a: sections.map((s) => s[k]),
    b: sections.map((s) => s[(k + 1) % 4]),
  }));
}

const rect = (x0: number, x1: number, y0: number, y1: number, z: number): Vec3[] => [
  [x0, y0, z],
  [x1, y0, z],
  [x1, y1, z],
  [x0, y1, z],
];

const quad = (name: string, p: Vec3, q: Vec3, r: Vec3, s: Vec3): Panel => ({ name, a: [p, q], b: [s, r] });

const SIDES = ['front', 'right', 'back', 'left'];

/** Removes repeated consecutive points, including a last point equal to the first. */
function dedupe(pts: P2[]): P2[] {
  const same = (p: P2, q: P2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9;
  const out = pts.filter((p, i) => i === 0 || !same(p, pts[i - 1]));
  while (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  return out;
}

/** Points on a circle of radius r around (cx, cz), from angle t0 to t1 inclusive. */
function arc(cx: number, cz: number, r: number, t0: number, t1: number, steps = ARC_STEPS): P2[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = t0 + ((t1 - t0) * i) / steps;
    return [cx + r * Math.cos(t), cz + r * Math.sin(t)] as P2;
  });
}

/** A flat plate bounded by one simple loop. */
function plate(name: string, loop: Vec3[]): Panel {
  const n = loopNormal(loop);
  const ax = n.map(Math.abs);
  // Triangulate in the coordinate plane the plate is most nearly parallel to.
  const [i, j] = ax[0] >= ax[1] && ax[0] >= ax[2] ? [1, 2] : ax[1] >= ax[2] ? [2, 0] : [0, 1];
  const tris = earcut(loop.map((p) => [p[i], p[j]] as P2)).map(([a, b, c]) => [loop[a], loop[b], loop[c]] as [Vec3, Vec3, Vec3]);
  return { name, a: [], b: [], tris, lines: loop.map((p, k) => [p, loop[(k + 1) % loop.length]] as [Vec3, Vec3]) };
}

/**
 * A rectangle (centre cx, cy, size w x h) and a concentric circle sampled at the same angles,
 * with the rectangle corners included, so the two can be joined by straight rungs.
 */
function rectRound(cx: number, cy: number, w: number, h: number, r: number, ry = r) {
  const tau = Math.PI * 2;
  const norm = (t: number) => ((t % tau) + tau) % tau;
  const cornerAngles = [Math.atan2(h, w), Math.atan2(h, -w), Math.atan2(-h, -w), Math.atan2(-h, w)].map(norm);
  const angles = [...Array.from({ length: ROUND_STEPS }, (_, k) => (tau * k) / ROUND_STEPS), ...cornerAngles]
    .sort((a, b) => a - b)
    .filter((t, k, all) => k === 0 || t - all[k - 1] > 1e-9);
  const rect = angles.map((t): P2 => {
    const c = Math.cos(t);
    const s = Math.sin(t);
    const d = Math.min(Math.abs(c) > 1e-12 ? w / 2 / Math.abs(c) : Infinity, Math.abs(s) > 1e-12 ? h / 2 / Math.abs(s) : Infinity);
    return [cx + d * c, cy + d * s];
  });
  const circ = angles.map((t): P2 => [cx + r * Math.cos(t), cy + ry * Math.sin(t)]);
  const find = (t: number) => angles.findIndex((u) => Math.abs(u - t) < 1e-9);
  return { rect, circ, corners: cornerAngles.map(find), quadrants: [0, 1, 2, 3].map((q) => find((q * tau) / 4)) };
}

const closed = <T>(loop: T[]): T[] => [...loop, loop[0]];

/** A flat plate between an outer rectangle and an inner circle: a panel face with a round hole. */
function holedPlate(name: string, outer: Vec3[], inner: Vec3[]): Panel {
  const a = closed(outer);
  const b = closed(inner);
  const lines: [Vec3, Vec3][] = inner.map((p, k) => [p, inner[(k + 1) % inner.length]]);
  return { name, a, b, lines };
}

/** A round collar: cylinder between two circles; 2D keeps 4 silhouette lines, 3D shows 1 seam line. */
function collar(name: string, base: Vec3[], end: Vec3[], quadrants: number[], seamIndex = 0): Panel {
  return { name, a: closed(base), b: closed(end), rungs: quadrants, rungs3d: [seamIndex] };
}

const xz = (p: P2, y: number): Vec3 => [p[0], y, p[1]];
/** A wall swept through depth H along a path drawn in the X-Z plane. */
const wall = (name: string, path: P2[], H: number): Panel => ({ name, a: path.map((p) => xz(p, 0)), b: path.map((p) => xz(p, H)) });

/**
 * Trunk with two side branches in the X-Z plane, depth H along Y. Inlet A (width W1) sits at the
 * bottom; each side wall turns outwards through radius R into a branch of width W2 that runs a
 * further E. With W3 > 0 a neck of width W3 continues up to outlet C at height L; otherwise the
 * top is closed flat across both branches.
 */
function branchCross({ W1, W2, W3, H, L, R, E }: { W1: number; W2: number; W3: number; H: number; L: number; R: number; E: number }): Model {
  const a = W1 / 2;
  const xe = a + R + E;
  const zt = R + W2;
  const arcR = arc(a + R, 0, R, Math.PI, Math.PI / 2);
  const arcL = arcR.map(([x, z]): P2 => [-x, z]).reverse();
  const top: P2[] = W3 > 0 ? [[xe, zt], [W3 / 2, zt], [W3 / 2, L], [-W3 / 2, L], [-W3 / 2, zt], [-xe, zt]] : [[xe, zt], [-xe, zt]];
  const outline = dedupe([[-a, 0], ...arcR, [xe, R], ...top, [-xe, R], ...arcL]);
  const panels: Panel[] = [
    plate('front', outline.map((p) => xz(p, 0))),
    plate('back', outline.map((p) => xz(p, H))),
    wall('arc-right', arcR, H),
    wall('arc-left', arcL, H),
  ];
  if (E > 0) panels.push(wall('branch-right', [[a + R, R], [xe, R]], H), wall('branch-left', [[-xe, R], [-a - R, R]], H));
  if (W3 > 0) {
    panels.push(
      wall('top-right', [[xe, zt], [W3 / 2, zt]], H),
      wall('neck-right', [[W3 / 2, zt], [W3 / 2, L]], H),
      wall('top-left', [[-W3 / 2, zt], [-xe, zt]], H),
      wall('neck-left', [[-W3 / 2, L], [-W3 / 2, zt]], H),
    );
  } else {
    panels.push(wall('top', [[xe, zt], [-xe, zt]], H));
  }
  const mouth = (p: P2, q: P2): Vec3[] => [xz(p, 0), xz(q, 0), xz(q, H), xz(p, H)];
  const openings = [mouth([-a, 0], [a, 0]), mouth([xe, R], [xe, zt]), mouth([-xe, zt], [-xe, R])];
  if (W3 > 0) openings.push(mouth([W3 / 2, L], [-W3 / 2, L]));
  const mid = arcR[ARC_STEPS / 2];
  const dims: Dim[] = [
    { a: [-a, 0, 0], b: [a, 0, 0], label: 'W1' },
    { a: [a, 0, 0], b: [a, H, 0], label: 'H' },
    { a: [xe, 0, R], b: [xe, 0, zt], label: 'W2' },
    { a: [a + R, 0, 0], b: xz(mid, 0), label: 'R' },
  ];
  if (W3 > 0) dims.push({ a: [-W3 / 2, 0, L], b: [W3 / 2, 0, L], label: 'W3' }, { a: [-xe, 0, 0], b: [-xe, 0, L], label: 'L' });
  if (E > 0) dims.push({ a: [a + R, 0, R], b: [xe, 0, R], label: 'E' });
  return { panels, dims, openings };
}

function baseValidate(def: ParamDef[], p: Params): string | null {
  for (const d of def) {
    const v = p[d.key];
    if (!Number.isFinite(v) || v < d.min || v > d.max) return 'err.range';
    if (d.kind === 'count' && !Number.isInteger(v)) return 'err.range';
  }
  return null;
}

const straight: FittingDef = {
  id: 'straight',
  params: [size('W', 400), size('H', 300), size('L', 1000, 20000)],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ W, H, L }): Model {
    const dims: Dim[] = [
      { a: [0, 0, 0], b: [W, 0, 0], label: 'W' },
      { a: [W, 0, 0], b: [W, H, 0], label: 'H' },
      { a: [0, 0, 0], b: [0, 0, L], label: 'L' },
    ];
    const ends = [rect(0, W, 0, H, 0), rect(0, W, 0, H, L)];
    return { panels: sweep(ends, SIDES), dims, openings: ends };
  },
};

const reducer: FittingDef = {
  id: 'reducer',
  params: [
    size('W1', 400),
    size('H1', 300),
    size('W2', 200),
    size('H2', 200),
    size('L', 500, 20000),
    { key: 'offsetW', def: 0, min: -5000, max: 5000, step: 1, label: 'p.redOffsetW' },
    { key: 'offsetH', def: 0, min: -5000, max: 5000, step: 1, label: 'p.redOffsetH' },
  ],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ W1, H1, W2, H2, L, offsetW = 0, offsetH = 0 }): Model {
    const dx = (W1 - W2) / 2 + offsetW;
    const dy = (H1 - H2) / 2 + offsetH;
    const dims: Dim[] = [
      { a: [0, 0, 0], b: [W1, 0, 0], label: 'W1' },
      { a: [W1, 0, 0], b: [W1, H1, 0], label: 'H1' },
      { a: [dx, dy, L], b: [dx + W2, dy, L], label: 'W2' },
      { a: [dx + W2, dy, L], b: [dx + W2, dy + H2, L], label: 'H2' },
      { a: [Math.min(0, dx), 0, 0], b: [Math.min(0, dx), 0, L], label: 'L' },
    ];
    const ends = [rect(0, W1, 0, H1, 0), rect(dx, dx + W2, dy, dy + H2, L)];
    return { panels: sweep(ends, SIDES), dims, openings: ends };
  },
};

const elbow90: FittingDef = {
  id: 'elbow90',
  params: [size('W', 500), size('H', 300), size('R', 250), { key: 'angle', def: 90, min: 1, max: 180, step: 1, kind: 'angle' }, length('A', 60), length('B', 60)],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ W, H, R, A, B, angle = 90 }): Model {
    // Inlet A faces -X at x = 0. After a straight of length A the duct bends upwards in the
    // X-Z plane around (A, y, H + R), then runs straight for B to outlet B, which faces +Z.
    // H lies in the bend plane; W is the depth along Y.
    const zc = H + R;
    const theta = angle * Math.PI / 180;
    const at = (r: number, t: number, y: number): Vec3 => [A + r * Math.sin(t), y, zc - r * Math.cos(t)];
    const ring = (f: (r: number, y: number) => Vec3): Vec3[] => [f(R + H, 0), f(R, 0), f(R, W), f(R + H, W)];
    const inlet = ring((r, y) => [0, y, zc - r]);
    const end = (r: number, y: number): Vec3 => {
      const p = at(r, theta, y);
      return [p[0] + B * Math.cos(theta), y, p[2] + B * Math.sin(theta)];
    };
    const outlet = ring(end);
    const sections: Vec3[][] = [inlet];
    for (let i = 0; i <= ARC_STEPS; i++) {
      const t = theta * (i / ARC_STEPS);
      sections.push(ring((r, y) => at(r, t, y)));
    }
    sections.push(outlet);
    const middle = end(R + H / 2, 0);
    const dims: Dim[] = [
      { a: [0, 0, H / 2], b: [0, W, H / 2], label: 'W A' },
      { a: [0, 0, 0], b: [0, 0, H], label: 'H A' },
      { a: middle, b: [middle[0], W, middle[2]], label: 'W B' },
      { a: end(R, 0), b: end(R + H, 0), label: 'H B' },
      { a: [A, 0, zc], b: at(R, theta / 2, 0), label: 'R' },
    ];
    if (A > 0) dims.push({ a: [0, 0, 0], b: [A, 0, 0], label: 'A' });
    if (B > 0) dims.push({ a: at(R + H, theta, 0), b: end(R + H, 0), label: 'B' });
    return {
      panels: sweep(sections, ['front', 'inner', 'back', 'outer']),
      dims,
      openings: [inlet, outlet],
    };
  },
};

const tee: FittingDef = {
  id: 'tee',
  params: [size('W', 400), size('H', 300), size('L', 1000, 20000), size('Wb', 300), size('Lb', 250)],
  validate(p) {
    return baseValidate(this.params, p) ?? (p.Wb >= p.L ? 'err.branch' : null);
  },
  build({ W, H, L, Wb, Lb }): Model {
    // Main duct runs along Z; the branch leaves the x = W wall, centred, with the same depth H.
    const z1 = (L - Wb) / 2;
    const z2 = z1 + Wb;
    const xb = W + Lb;
    const panels: Panel[] = [
      quad('left', [0, 0, 0], [0, H, 0], [0, H, L], [0, 0, L]),
      quad('front', [0, 0, 0], [W, 0, 0], [W, 0, L], [0, 0, L]),
      quad('back', [0, H, 0], [W, H, 0], [W, H, L], [0, H, L]),
      quad('right-low', [W, 0, 0], [W, H, 0], [W, H, z1], [W, 0, z1]),
      quad('right-high', [W, 0, z2], [W, H, z2], [W, H, L], [W, 0, L]),
      quad('branch-low', [W, 0, z1], [xb, 0, z1], [xb, H, z1], [W, H, z1]),
      quad('branch-high', [W, 0, z2], [xb, 0, z2], [xb, H, z2], [W, H, z2]),
      quad('branch-front', [W, 0, z1], [xb, 0, z1], [xb, 0, z2], [W, 0, z2]),
      quad('branch-back', [W, H, z1], [xb, H, z1], [xb, H, z2], [W, H, z2]),
    ];
    const dims: Dim[] = [
      { a: [0, 0, 0], b: [W, 0, 0], label: 'W' },
      { a: [0, 0, 0], b: [0, H, 0], label: 'H' },
      { a: [0, 0, 0], b: [0, 0, L], label: 'L' },
      { a: [xb, 0, z1], b: [xb, 0, z2], label: 'Wb' },
      { a: [W, 0, z2], b: [xb, 0, z2], label: 'Lb' },
    ];
    const openings: Vec3[][] = [
      rect(0, W, 0, H, 0),
      rect(0, W, 0, H, L),
      [
        [xb, 0, z1],
        [xb, H, z1],
        [xb, H, z2],
        [xb, 0, z2],
      ],
    ];
    return { panels, dims, openings };
  },
};

export type OffsetSDimKey = 'T1' | 'T2' | 'T3' | 'B1' | 'B2' | 'B3';

export interface OffsetSGeometry {
  Ay: number;
  Az: number;
  RcA: number;
  RcB: number;
  angle: number;
  straight: number;
  midCenterline: number;
  centerlineA: number;
  centerlineB: number;
  centerlineLength: number;
  T1: number;
  T2: number;
  T3: number;
  B1: number;
  B2: number;
  B3: number;
  Hc: number;
}

/**
 * Solves the S-offset (Z elevation offset) geometry matching DU_DuctLab:
 * Mouth A (W x H) at x = 0, Mouth B (W2 x H2) at x = L, centered in Y,
 * with bottom offset Ay = Az + (H - H2) / 2 and centre offset Az along Z.
 * Both rounded (bendMode = 1) and mitred (bendMode = 0) share the same
 * tangent-corner envelope T1-T3 (top) and B1-B3 (bottom).
 */
export function solveOffsetS(p: {
  W: number;
  H: number;
  W2: number;
  H2: number;
  L: number;
  R: number;
  Az: number;
  bendMode?: number;
}): OffsetSGeometry | null {
  const { W, H, W2, H2, L, R, Az, bendMode = 1 } = p;
  if (!(W > 0 && H > 0 && W2 > 0 && H2 > 0 && L > 0 && R >= 0 && Number.isFinite(Az))) return null;
  const Ay = Az + (H - H2) / 2;
  const RcA = R + H / 2;
  const RcB = R + H2 / 2;
  const Sr = RcA + RcB;
  const absAz = Math.abs(Az);
  const dZT = Az + (H2 - H) / 2;

  if (absAz < 1e-9) {
    return {
      Ay,
      Az,
      RcA,
      RcB,
      angle: 0,
      straight: L,
      midCenterline: L,
      centerlineA: 0,
      centerlineB: 0,
      centerlineLength: L,
      T1: 0,
      T2: Math.hypot(L, dZT),
      T3: 0,
      B1: 0,
      B2: Math.hypot(L, Ay),
      B3: 0,
      Hc: (H + H2) / 2,
    };
  }

  const disc = L * L + absAz * absAz - 2 * Sr * absAz;
  if (disc < -1e-7) return null;
  const straight = Math.sqrt(Math.max(0, disc));
  const D = Math.hypot(L, Sr - absAz);
  if (!(D > 0) || Sr / D > 1 + 1e-9) return null;
  const theta = Math.asin(Math.min(1, Sr / D)) - Math.atan2(Sr - absAz, L);
  if (!(theta > 0 && theta < Math.PI / 2 - 1e-6)) return null;

  const u = Math.tan(theta / 2);
  const goingDown = Az < 0;
  const T1 = (goingDown ? R + H : R) * u;
  const B1 = (goingDown ? R : R + H) * u;
  const T3 = (goingDown ? R : R + H2) * u;
  const B3 = (goingDown ? R + H2 : R) * u;
  if (!(L - T1 - T3 > 1e-6 && L - B1 - B3 > 1e-6)) return null;

  const T2 = Math.hypot(L - T1 - T3, dZT);
  const B2 = Math.hypot(L - B1 - B3, Ay);
  const centerlineA = RcA * u;
  const centerlineB = RcB * u;
  const midCenterline = absAz / Math.sin(theta);
  const centerlineLength = bendMode === 1 ? Sr * theta + straight : centerlineA + midCenterline + centerlineB;

  // Perpendicular height between the top and bottom inclined segments at mid-span.
  const xMid = L / 2;
  const zTopMid = H + (dZT * (xMid - T1)) / (L - T1 - T3);
  const zBotMid = (Ay * (xMid - B1)) / (L - B1 - B3);
  const Hc = Math.abs(zTopMid - zBotMid) * Math.cos(theta);

  return {
    Ay,
    Az,
    RcA,
    RcB,
    angle: (theta * 180) / Math.PI,
    straight,
    midCenterline,
    centerlineA,
    centerlineB,
    centerlineLength,
    T1,
    T2,
    T3,
    B1,
    B2,
    B3,
    Hc,
  };
}

/**
 * Solves for the horizontal length L (X) when the user directly edits one of T1-T3 or B1-B3,
 * keeping W, H, W2, H2, R, Ay and Az fixed.
 */
export function solveOffsetSLFromDim(
  p: { W: number; H: number; W2: number; H2: number; R: number; Az: number; bendMode?: number },
  key: OffsetSDimKey,
  value: number,
): number | null {
  const { H, H2, R, Az } = p;
  if (!Number.isFinite(value) || value < 0) return null;
  const absAz = Math.abs(Az);
  const Ay = Az + (H - H2) / 2;
  const dZT = Az + (H2 - H) / 2;
  const Sr = 2 * R + (H + H2) / 2;
  const goingDown = Az < 0;

  let nextL: number;
  if (key === 'T1' || key === 'B1' || key === 'T3' || key === 'B3') {
    if (absAz < 1e-9 || value <= 0) return null;
    const rad =
      key === 'T1'
        ? goingDown
          ? R + H
          : R
        : key === 'B1'
          ? goingDown
            ? R
            : R + H
          : key === 'T3'
            ? goingDown
              ? R
              : R + H2
            : goingDown
              ? R + H2
              : R;
    if (!(rad > 0)) return null;
    const u = value / rad;
    if (!(u > 0 && u < 1 - 1e-6)) return null;
    const theta = 2 * Math.atan(u);
    nextL = Sr * u + absAz / Math.tan(theta);
  } else {
    const dz = key === 'T2' ? dZT : Ay;
    if (value <= Math.abs(dz) + 1e-6) return null;
    const dx = Math.sqrt(value * value - dz * dz);
    if (absAz < 1e-9) {
      nextL = dx;
    } else {
      const K = key === 'T2' ? 2 * R + (goingDown ? H : H2) : 2 * R + (goingDown ? H2 : H);
      const a = absAz - 2 * (Sr - K);
      const b = 2 * dx;
      const c = -absAz;
      let u: number;
      if (Math.abs(a) < 1e-9) {
        u = -c / b;
      } else {
        const disc = b * b - 4 * a * c;
        if (disc < 0) return null;
        u = (-b + Math.sqrt(disc)) / (2 * a);
      }
      if (!(u > 0 && u < 1 - 1e-6)) return null;
      nextL = dx + K * u;
    }
  }
  if (!(nextL > 0 && nextL <= 20000)) return null;
  return solveOffsetS({ ...p, L: nextL }) ? nextL : null;
}

/**
 * Solves for (L, R) in mitred mode when the user enters bend angle theta (deg) and
 * centerline straight length A at end A, keeping H, H2, Ay and Az fixed.
 */
export function solveOffsetSFromAngleA(
  p: { W: number; H: number; W2: number; H2: number; Az: number },
  angleDeg: number,
  A: number,
): { L: number; R: number } | null {
  const { H, H2, Az } = p;
  const absAz = Math.abs(Az);
  if (!(angleDeg > 0 && angleDeg < 90 - 1e-4 && A >= 0 && absAz > 1e-6)) return null;
  const theta = (angleDeg * Math.PI) / 180;
  const u = Math.tan(theta / 2);
  const RcA = A / u;
  const rawR = RcA - H / 2;
  if (rawR < -1e-6) return null;
  const R = Math.max(0, rawR);
  const RcB = R + H2 / 2;
  const L = (RcA + RcB) * u + absAz / Math.tan(theta);
  if (!(L > 0 && L <= 20000 && R <= 5000)) return null;
  return solveOffsetS({ ...p, L, R, bendMode: 0 }) ? { L, R } : null;
}

const offsetS: FittingDef = {
  id: 'offsetS',
  params: [
    named(size('W', 500), 'p.zWA'),
    named(size('H', 300), 'p.zHA'),
    named(size('W2', 500), 'p.zWB'),
    named(size('H2', 300), 'p.zHB'),
    named(size('L', 850, 20000), 'p.zLength'),
    named(length('R', 160), 'p.zRadius'),
    { key: 'Az', def: -260, min: -5000, max: 5000, step: 1, label: 'p.zAz' },
    count('bendMode', 1, 1, 0),
  ],
  validate(p) {
    const problem = baseValidate(this.params, p);
    if (problem) return problem;
    return solveOffsetS({
      W: p.W,
      H: p.H,
      W2: p.W2,
      H2: p.H2,
      L: p.L,
      R: p.R,
      Az: p.Az,
      bendMode: p.bendMode,
    })
      ? null
      : 'err.zGeometry';
  },
  build({ W, H, W2, H2, L, R = 160, Az = -260, bendMode = 1 }): Model {
    const sol = solveOffsetS({ W, H, W2, H2, L, R, Az, bendMode });
    if (!sol) throw new Error('invalid Z elevation offset');
    const { Ay, T1, T3, B1, B3 } = sol;
    const theta = (sol.angle * Math.PI) / 180;
    const goingDown = Az < 0;
    const wAt = (x: number) => W + ((W2 - W) * x) / L;
    const ring = (bot: P2, top: P2): Vec3[] => {
      const wb = wAt(bot[0]) / 2;
      const wt = wAt(top[0]) / 2;
      return [
        [bot[0], -wb, bot[1]],
        [bot[0], wb, bot[1]],
        [top[0], wt, top[1]],
        [top[0], -wt, top[1]],
      ];
    };

    let sections: Vec3[][];
    let wrapRungs: number[];
    let cheekRungs: number[];

    if (theta <= 1e-9) {
      sections = [ring([0, 0], [0, H]), ring([L, Ay], [L, Ay + H2])];
      wrapRungs = [0, 1];
      cheekRungs = [0, 1];
    } else if (bendMode === 1) {
      // Rounded S-offset: Arc A (0 -> theta), straight transition, Arc B (theta -> 0).
      sections = [];
      for (let k = 0; k <= ARC_STEPS; k++) {
        const a = (theta * k) / ARC_STEPS;
        const bot: P2 = goingDown
          ? [R * Math.sin(a), -R * (1 - Math.cos(a)) || 0]
          : [(R + H) * Math.sin(a), (R + H) * (1 - Math.cos(a))];
        const top: P2 = goingDown
          ? [(R + H) * Math.sin(a), H - (R + H) * (1 - Math.cos(a))]
          : [R * Math.sin(a), H + R * (1 - Math.cos(a))];
        sections.push(ring(bot, top));
      }
      for (let k = 0; k <= ARC_STEPS; k++) {
        const a = theta * (1 - k / ARC_STEPS);
        const bot: P2 = goingDown
          ? [L - (R + H2) * Math.sin(a), Ay + (R + H2) * (1 - Math.cos(a))]
          : [L - R * Math.sin(a), Ay - R * (1 - Math.cos(a))];
        const top: P2 = goingDown
          ? [L - R * Math.sin(a), Ay + H2 + R * (1 - Math.cos(a))]
          : [L - (R + H2) * Math.sin(a), Ay + H2 - (R + H2) * (1 - Math.cos(a))];
        sections.push(ring(bot, top));
      }
      const last = sections.length - 1;
      wrapRungs = [0, ARC_STEPS, ARC_STEPS + 1, last];
      cheekRungs = [0, last];
    } else {
      // Mitred S-offset: sharp folds along T1-T3 (top) and B1-B3 (bottom).
      sections = [
        ring([0, 0], [0, H]),
        ring([B1, 0], [T1, H]),
        ring([L - B3, Ay], [L - T3, Ay + H2]),
        ring([L, Ay], [L, Ay + H2]),
      ];
      wrapRungs = [0, 1, 2, 3];
      cheekRungs = [0, 3];
    }

    const panels = sweep(sections, ['bottom', 'right', 'top', 'left']).map((panel, k) => ({
      ...panel,
      rungs: k % 2 === 0 ? wrapRungs : cheekRungs,
    }));

    const yRef = -Math.max(W, W2) / 2;
    const minZ = Math.min(0, Ay);
    const dims: Dim[] = [
      { a: [0, -W / 2, H], b: [0, W / 2, H], label: 'W A' },
      { a: [0, -W / 2, 0], b: [0, -W / 2, H], label: 'H A' },
      { a: [L, -W2 / 2, Ay], b: [L, W2 / 2, Ay], label: 'W B' },
      { a: [L, -W2 / 2, Ay], b: [L, -W2 / 2, Ay + H2], label: 'H B' },
      { a: [0, yRef, minZ], b: [L, yRef, minZ], label: 'L' },
    ];
    if (Math.abs(Ay) > 1e-6) dims.push({ a: [0, yRef, 0], b: [0, yRef, Ay], label: 'Ay' });
    if (Math.abs(Az) > 1e-6 && Math.abs(Az - Ay) > 1e-6) dims.push({ a: [L, yRef, H / 2], b: [L, yRef, H / 2 + Az], label: 'Az' });
    if (Math.abs(Az) > 1e-6 || Math.abs(H - H2) > 1e-6) {
      if (T1 > 1e-6) dims.push({ a: [0, yRef, H], b: [T1, yRef, H], label: 'T1' });
      dims.push({ a: [T1, yRef, H], b: [L - T3, yRef, Ay + H2], label: 'T2' });
      if (T3 > 1e-6) dims.push({ a: [L - T3, yRef, Ay + H2], b: [L, yRef, Ay + H2], label: 'T3' });
      if (B1 > 1e-6) dims.push({ a: [0, yRef, 0], b: [B1, yRef, 0], label: 'B1' });
      dims.push({ a: [B1, yRef, 0], b: [L - B3, yRef, Ay], label: 'B2' });
      if (B3 > 1e-6) dims.push({ a: [L - B3, yRef, Ay], b: [L, yRef, Ay], label: 'B3' });
    }
    return { panels, dims, openings: [sections[0], sections[sections.length - 1]] };
  },
};

const squareElbow: FittingDef = {
  id: 'squareElbow',
  params: [
    size('W', 500),
    size('H', 300),
    { key: 'angle', def: 90, min: 1, max: 179, step: 1, kind: 'angle' },
    count('dir', 0, 1, 0),
    length('A', 120),
    length('B', 120),
    count('vanes', 0, 24, 0),
    { key: 'vaneThickness', def: 1, min: 0.1, max: 20, step: 0.1, label: 'p.vaneThickness' },
    named(length('vaneSetbackA', 10), 'p.vaneSetbackA'),
    named(length('vaneSetbackB', 10), 'p.vaneSetbackB'),
  ],
  validate(p) {
    const problem = baseValidate(this.params, p);
    if (problem) return problem;
    if (p.vanes > 0) {
      if (p.vaneSetbackA > p.A || p.vaneSetbackB > p.B) return 'err.vaneSetback';
      if (p.vanes * p.vaneThickness >= p.H) return 'err.vaneFit';
    }
    return null;
  },
  build({ W, H, angle = 90, dir = 0, A = 120, B = 120, vanes = 0, vaneSetbackA = 10, vaneSetbackB = 10 }): Model {
    // Inlet A faces -X at x = 0, z in [0, H]; W is depth along Y.
    // dir = 0 turns down (-Z, matching DU_DuctLab default); dir = 1 turns up (+Z).
    const theta = (angle * Math.PI) / 180;
    const mitre = H * Math.tan(theta / 2);
    const down = dir === 0;
    const tB: P2 = [Math.cos(theta), down ? -Math.sin(theta) : Math.sin(theta)];
    const nB: P2 = [Math.sin(theta), down ? Math.cos(theta) : -Math.cos(theta)];
    const inner0: P2 = [0, down ? 0 : H];
    const outer0: P2 = [0, down ? H : 0];
    const innerM: P2 = [A, down ? 0 : H];
    const outerM: P2 = [A + mitre, down ? H : 0];
    const inner1: P2 = [innerM[0] + B * tB[0], innerM[1] + B * tB[1]];
    const outer1: P2 = [inner1[0] + H * nB[0], inner1[1] + H * nB[1]];

    const ring = (outer: P2, inner: P2): Vec3[] => [xz(outer, 0), xz(inner, 0), xz(inner, W), xz(outer, W)];
    const sections = [ring(outer0, inner0), ring(outerM, innerM), ring(outer1, inner1)];
    const panels: Panel[] = sweep(sections, ['front', 'inner', 'back', 'outer']).map((p, k) => ({
      ...p,
      // The mitre line is a crease on the inner and outer wraps, not on the flat cheeks.
      rungs: k % 2 === 1 ? [0, 1, 2] : [0, 2],
    }));

    // Concentric circular-arc splitter vanes centred at the inner mitre corner.
    for (let k = 1; k <= vanes; k++) {
      const rk = (k * H) / (vanes + 1);
      const path: P2[] = [];
      if (A - vaneSetbackA > 1e-6) path.push([vaneSetbackA, down ? rk : H - rk]);
      for (let i = 0; i <= ARC_STEPS; i++) {
        const a = (theta * i) / ARC_STEPS;
        path.push([A + rk * Math.sin(a), down ? rk * Math.cos(a) : H - rk * Math.cos(a)]);
      }
      if (B - vaneSetbackB > 1e-6) {
        const end = path[path.length - 1];
        path.push([end[0] + (B - vaneSetbackB) * tB[0], end[1] + (B - vaneSetbackB) * tB[1]]);
      }
      panels.push(wall(`vane-${k}`, dedupe(path), W));
    }

    const midB: P2 = [(inner1[0] + outer1[0]) / 2, (inner1[1] + outer1[1]) / 2];
    const dims: Dim[] = [
      { a: [0, 0, down ? H : 0], b: [0, W, down ? H : 0], label: 'W A' },
      { a: [0, 0, 0], b: [0, 0, H], label: 'H A' },
      { a: xz(midB, 0), b: xz(midB, W), label: 'W B' },
      { a: xz(inner1, 0), b: xz(outer1, 0), label: 'H B' },
    ];
    if (A > 0) dims.push({ a: xz(inner0, 0), b: xz(innerM, 0), label: 'A' });
    if (B > 0) dims.push({ a: xz(innerM, 0), b: xz(inner1, 0), label: 'B' });
    return { panels, dims, openings: [sections[0], sections[2]] };
  },
};

const tapRound: FittingDef = {
  id: 'tapRound',
  params: [size('W', 600), size('H', 450), named(size('D', 315), 'p.D'), named(size('L', 320), 'p.tapTotal'), named(length('base', 50), 'p.tapBase'), named(length('neck', 50), 'p.tapNeck'), named(count('ribCount', 2, 6, 0), 'p.ribCount'), named(length('ribHeight', 2, 20), 'p.ribHeight'), named(size('ribWidth', 6, 100), 'p.ribWidth'), count('baseEnabled', 1, 1, 0), count('flangeEnabled', 0, 1, 0), { key: 'offsetW', def: 0, min: -5000, max: 5000, step: 1, label: 'p.tapOffsetW' }, { key: 'offsetH', def: 0, min: -5000, max: 5000, step: 1, label: 'p.tapOffsetH' }],
  validate(p) {
    const outerD = p.D + (p.neck > 0 && p.ribCount > 0 ? 2 * p.ribHeight : 0);
    return baseValidate(this.params, p) ?? ((p.baseEnabled ? p.base : 0) + p.neck >= p.L ? 'err.tapLengths' : null) ?? (p.neck > 0 && p.ribCount > 0 && p.ribHeight > 0 && p.ribWidth > p.neck / (p.ribCount + 1) ? 'err.ribSpacing' : null) ?? (outerD > Math.min(p.W, p.H) || Math.abs(p.offsetW) > (p.W - outerD) / 2 + 1e-7 || Math.abs(p.offsetH) > (p.H - outerD) / 2 + 1e-7 ? 'err.tapOffset' : null);
  },
  build({ W, H, D, L, base: requestedBase = 0, neck: neckLength = 0, offsetW = 0, offsetH = 0, baseEnabled = 1, flangeEnabled = 0, ribCount = 0, ribHeight = 2, ribWidth = 6 }): Model {
    const base = baseEnabled ? requestedBase : 0;
    // L is the total length: rectangular foot, transition, and straight round collar.
    const r = D / 2;
    const { circ, quadrants } = rectRound(W / 2, H / 2, W, H, r);
    const neck = circ.map(([x, y]): Vec3 => [x + offsetW, y + offsetH, L - neckLength]);
    const end = circ.map(([x, y]): Vec3 => [x + offsetW, y + offsetH, L]);
    // Four flat side triangles connect to four fan-shaped corner surfaces.
    const corner: P2[] = [[W, H], [0, H], [0, 0], [W, 0]];
    const lower: Vec3[] = [];
    const upper: Vec3[] = [];
    const append = (p: P2, k: number) => {
      lower.push([p[0], p[1], base]);
      upper.push(neck[k % neck.length]);
    };
    append(corner[3], 0);
    for (let q = 0; q < 4; q++) {
      const from = quadrants[q];
      const to = q < 3 ? quadrants[q + 1] : neck.length;
      append(corner[q], from);
      for (let k = from + 1; k <= to; k++) append(corner[q], k);
    }
    const panels: Panel[] = [{ name: 'transition', a: lower, b: upper, rungs: lower.map((_, k) => k) }];
    if (base > 0) panels.push(...sweep([rect(0, W, 0, H, 0), rect(0, W, 0, H, base)], SIDES));
    if (neckLength > 0) {
      // Approximate rolled beads as rounded, outward profiles. Their radial rise
      // and axial width are editable; centers are equally spaced on the collar.
      const profile: [number, number][] = [[0, 0]];
      if (ribCount > 0 && ribHeight > 0 && ribWidth > 0) {
        for (let q = 1; q <= ribCount; q++) {
          const center = neckLength * q / (ribCount + 1);
          profile.push([center - ribWidth / 2, 0]);
          for (let j = 1; j <= 4; j++) {
            const u = j / 4;
            profile.push([center - ribWidth / 2 + ribWidth * u, ribHeight * (1 - Math.cos(2 * Math.PI * u)) / 2]);
          }
        }
      }
      profile.push([neckLength, 0]);
      const cx = W / 2 + offsetW, cy = H / 2 + offsetH;
      const ring = (at: number, rise: number) => circ.map(([x, y]): Vec3 => [
        cx + (x - W / 2) * (r + rise) / r,
        cy + (y - H / 2) * (r + rise) / r,
        L - neckLength + at,
      ]);
      for (let k = 0; k + 1 < profile.length; k++) {
        if (profile[k + 1][0] - profile[k][0] < 1e-9) continue;
        panels.push(collar('neck-' + k, ring(...profile[k]), ring(...profile[k + 1]), quadrants));
      }
    }
    const dims: Dim[] = [
      { a: [0, 0, 0], b: [W, 0, 0], label: 'W' },
      { a: [W, 0, 0], b: [W, H, 0], label: 'H' },
      { a: [W / 2 + offsetW - r, H / 2 + offsetH, L], b: [W / 2 + offsetW + r, H / 2 + offsetH, L], label: 'D' },
      { a: [0, 0, 0], b: [0, 0, L], label: 'L' },
    ];
    if (base > 0) dims.push({ a: [0, 0, 0], b: [0, 0, base], label: 'Đế' });
    if (neckLength > 0) dims.push({ a: [W / 2 + offsetW + r, H / 2 + offsetH, L - neckLength], b: [W / 2 + offsetW + r, H / 2 + offsetH, L], label: 'Cổ' });
    return {
      panels,
      dims,
      openings: [rect(0, W, 0, H, 0), end],
      projectionKind: 'square-to-round',
      bare: flangeEnabled ? [1] : [0, 1],
    };
  },
};

const tapRect: FittingDef = {
  id: 'tapRect',
  params: [named(size('W', 300), 'p.neckW'), size('H', 200), named(length('E', 100), 'p.E'), named(size('L', 150), 'p.tapL')],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ W, H, E, L }): Model {
    // Foot W + E long on the duct; the leading side slopes back over E to the W wide neck.
    const foot = rect(0, W + E, 0, H, 0);
    const neck = rect(E, W + E, 0, H, L);
    const dims: Dim[] = [
      { a: [E, 0, L], b: [W + E, 0, L], label: 'W' },
      { a: [W + E, 0, L], b: [W + E, H, L], label: 'H' },
      { a: [W + E, 0, 0], b: [W + E, 0, L], label: 'L' },
    ];
    if (E > 0) dims.push({ a: [0, 0, 0], b: [E, 0, 0], label: 'E' });
    return { panels: sweep([foot, neck], SIDES), dims, openings: [foot, neck] };
  },
};

export interface SilencerBaffle {
  kind: 'left' | 'mid' | 'right';
  y0: number;
  y1: number;
  thickness: number;
  x0: number;
  x1: number;
  length: number;
  height: number;
  bevelA: number;
  bevelB: number;
}

export interface SilencerSolution {
  clearW: number;
  clearH: number;
  actualH: number;
  actualLen: number;
  z0: number;
  z1: number;
  baffles: SilencerBaffle[];
  gaps: number[];
  freeAreaMm2: number;
  freeRatio: number;
  coreVolumeM3: number;
  insVolumeM3: number;
}

/**
 * Solves splitter-baffle silencer layout matching DU_DuctLab:
 * Casing W (Y) x H (Z) x L (X), with top/bottom & side lining,
 * 3 baffle layout modes, and aerodynamic beveled noses.
 */
export function solveSilencer(p: Params): SilencerSolution | null {
  const {
    W,
    H,
    L,
    layout = 0,
    midCount = 1,
    midThick = 200,
    baffleLen = 900,
    baffleHeight = 0,
    leftThick = 100,
    rightThick = 100,
    leftGap = 0,
    bevelMode = 0,
    bevelAngle = 45,
    setbackA = 0,
    setbackB = 0,
    insTopBot = 25,
    insSides = 0,
  } = p;

  if (!(W > 0 && H > 0 && L > 0)) return null;
  const clearW = W - 2 * insSides;
  const clearH = H - 2 * insTopBot;
  if (!(clearW > 0 && clearH > 0)) return null;
  const availLen = L - setbackA - setbackB;
  if (!(availLen > 0)) return null;
  const actualLen = Math.min(baffleLen, availLen);
  if (!(actualLen > 0)) return null;
  const actualH = baffleHeight > 0 ? Math.min(baffleHeight, clearH) : clearH;
  if (!(actualH > 0)) return null;

  const hasSides = layout !== 1;
  const tL = hasSides ? leftThick : 0;
  const tR = hasSides ? rightThick : 0;
  const totalBaffleW = tL + tR + midCount * midThick;
  const totalGap = clearW - totalBaffleW;
  if (!(totalGap > 1e-6)) return null;

  const gapCount = midCount + 1;
  let gaps: number[];
  if (layout === 0 && leftGap > 0) {
    if (gapCount === 1) {
      if (leftGap > totalGap + 1e-6) return null;
      gaps = [totalGap];
    } else {
      const rem = totalGap - leftGap;
      if (!(rem > 1e-6)) return null;
      gaps = [leftGap, ...Array.from({ length: gapCount - 1 }, () => rem / (gapCount - 1))];
    }
  } else {
    gaps = Array.from({ length: gapCount }, () => totalGap / gapCount);
  }

  const tanA = Math.tan((bevelAngle * Math.PI) / 180);
  if (!(tanA > 0)) return null;
  const hasBevA = bevelMode === 0 || bevelMode === 2;
  const hasBevB = bevelMode === 1 || bevelMode === 2;
  const x0 = setbackA;
  const x1 = setbackA + actualLen;
  const z0 = (H - actualH) / 2;
  const z1 = z0 + actualH;

  const baffles: SilencerBaffle[] = [];
  let cursor = insSides;
  const pushBaffle = (kind: 'left' | 'mid' | 'right', thickness: number) => {
    if (!(thickness > 0)) return;
    const rawBev = (kind === 'mid' ? thickness / 2 : thickness) / tanA;
    const bevelA = hasBevA ? rawBev : 0;
    const bevelB = hasBevB ? rawBev : 0;
    baffles.push({ kind, y0: cursor, y1: cursor + thickness, thickness, x0, x1, length: actualLen, height: actualH, bevelA, bevelB });
    cursor += thickness;
  };

  if (tL > 0) pushBaffle('left', tL);
  for (let i = 0; i < midCount; i++) {
    cursor += gaps[i];
    pushBaffle('mid', midThick);
  }
  cursor += gaps[gapCount - 1];
  if (tR > 0) pushBaffle('right', tR);

  for (const b of baffles) {
    if (b.bevelA + b.bevelB >= b.length - 1e-6) return null;
  }

  const freeAreaMm2 = clearW * clearH - totalBaffleW * actualH;
  const freeRatio = freeAreaMm2 / (W * H);
  const coreVolumeMm3 = baffles.reduce((sum, b) => {
    const planArea = b.length * b.thickness - 0.5 * b.thickness * (b.bevelA + b.bevelB);
    return sum + planArea * b.height;
  }, 0);
  const insVolumeMm3 = (2 * insTopBot * W + 2 * insSides * clearH) * L;

  return {
    clearW,
    clearH,
    actualH,
    actualLen,
    z0,
    z1,
    baffles,
    gaps,
    freeAreaMm2,
    freeRatio,
    coreVolumeM3: coreVolumeMm3 / 1e9,
    insVolumeM3: insVolumeMm3 / 1e9,
  };
}

const silencer: FittingDef = {
  id: 'silencer',
  params: [
    size('W', 700),
    size('H', 700),
    size('L', 900, 20000),
    count('layout', 0, 2, 0),
    count('midCount', 1, 20, 0),
    size('midThick', 200),
    size('baffleLen', 900, 20000),
    length('baffleHeight', 0),
    length('leftThick', 100),
    length('rightThick', 100),
    length('leftGap', 0),
    count('bevelMode', 0, 3, 0),
    { key: 'bevelAngle', def: 45, min: 10, max: 85, step: 1, kind: 'angle' },
    length('setbackA', 0),
    length('setbackB', 0),
    length('insTopBot', 25, 500),
    length('insSides', 0, 500),
    { key: 'coreSheetThick', def: 0.4, min: 0.1, max: 5, step: 0.1 },
    { key: 'coreDensity', def: 32, min: 0, max: 500, step: 1 },
    { key: 'insDensity', def: 40, min: 0, max: 500, step: 1 },
  ],
  validate(p) {
    const problem = baseValidate(this.params, p);
    if (problem) return problem;
    return solveSilencer(p) ? null : 'err.silencer';
  },
  build(p): Model {
    const { W, H, L, insTopBot = 25, insSides = 0 } = p;
    const sol = solveSilencer(p);
    if (!sol) throw new Error('invalid silencer');
    const { z0, z1, baffles, gaps } = sol;

    // Outer casing along X (0 -> L), width W along Y, height H along Z.
    const mouth = (x: number): Vec3[] => [
      [x, 0, 0],
      [x, W, 0],
      [x, W, H],
      [x, 0, H],
    ];
    const panels: Panel[] = sweep([mouth(0), mouth(L)], ['bottom', 'right', 'top', 'left']);

    // Acoustic splitter baffles (closed prisms with optional aerodynamic bevels).
    baffles.forEach((b, idx) => {
      const ym = (b.y0 + b.y1) / 2;
      const xy: P2[] = [];
      if (b.kind === 'left') {
        xy.push([b.x0, b.y0], [b.x1, b.y0]);
        if (b.bevelB > 0) xy.push([b.x1 - b.bevelB, b.y1]);
        else xy.push([b.x1, b.y1]);
        if (b.bevelA > 0) xy.push([b.x0 + b.bevelA, b.y1]);
        else xy.push([b.x0, b.y1]);
      } else if (b.kind === 'right') {
        if (b.bevelA > 0) xy.push([b.x0 + b.bevelA, b.y0]);
        else xy.push([b.x0, b.y0]);
        if (b.bevelB > 0) xy.push([b.x1 - b.bevelB, b.y0]);
        else xy.push([b.x1, b.y0]);
        xy.push([b.x1, b.y1], [b.x0, b.y1]);
      } else {
        if (b.bevelA > 0) xy.push([b.x0, ym], [b.x0 + b.bevelA, b.y0]);
        else xy.push([b.x0, b.y0]);
        if (b.bevelB > 0) xy.push([b.x1 - b.bevelB, b.y0], [b.x1, ym], [b.x1 - b.bevelB, b.y1]);
        else xy.push([b.x1, b.y0], [b.x1, b.y1]);
        if (b.bevelA > 0) xy.push([b.x0 + b.bevelA, b.y1]);
        else xy.push([b.x0, b.y1]);
      }
      const loop = dedupe(xy);
      const botLoop = loop.map(([x, y]): Vec3 => [x, y, z0]);
      const topLoop = loop.map(([x, y]): Vec3 => [x, y, z1]);
      panels.push(
        plate(`baffle-${idx}-bot`, botLoop),
        plate(`baffle-${idx}-top`, topLoop),
        {
          name: `baffle-${idx}-side`,
          a: closed(botLoop),
          b: closed(topLoop),
          rungs: loop.map((_, k) => k),
        },
      );
    });

    // Optional casing insulation slabs (top, bottom, and sides).
    const boxPrism = (name: string, xA: number, xB: number, yA: number, yB: number, zA: number, zB: number) => {
      const endA: Vec3[] = [[xA, yA, zA], [xA, yB, zA], [xA, yB, zB], [xA, yA, zB]];
      const endB: Vec3[] = [[xB, yA, zA], [xB, yB, zA], [xB, yB, zB], [xB, yA, zB]];
      panels.push(
        ...sweep([endA, endB], [`${name}-bot`, `${name}-r`, `${name}-top`, `${name}-l`]),
        plate(`${name}-a`, endA),
        plate(`${name}-b`, endB),
      );
    };
    if (insTopBot > 0) {
      boxPrism('insulation-bot', 0, L, 0, W, 0, insTopBot);
      boxPrism('insulation-top', 0, L, 0, W, H - insTopBot, H);
    }
    if (insSides > 0) {
      boxPrism('insulation-left', 0, L, 0, insSides, insTopBot, H - insTopBot);
      boxPrism('insulation-right', 0, L, W - insSides, W, insTopBot, H - insTopBot);
    }

    const dims: Dim[] = [
      { a: [0, 0, H], b: [0, W, H], label: 'W' },
      { a: [0, 0, 0], b: [0, 0, H], label: 'H' },
      { a: [0, 0, 0], b: [L, 0, 0], label: 'L' },
    ];
    if (gaps.length > 0) {
      const g0Start = insSides + (baffles[0]?.kind === 'left' ? baffles[0].thickness : 0);
      dims.push({ a: [L, g0Start, H / 2], b: [L, g0Start + gaps[0], H / 2], label: 'Khe' });
    }
    return {
      panels,
      dims,
      openings: [mouth(0), mouth(L)],
    };
  },
};

const plenum: FittingDef = {
  id: 'plenum',
  params: [
    named(size('W', 600), 'p.boxW'),
    named(size('L', 600), 'p.boxL'),
    named(size('H', 300), 'p.boxH'),
    named(count('nTop', 1, 8, 0), 'p.nTop'),
    named(count('nFront', 0, 8, 0), 'p.nFront'),
    named(count('nBack', 0, 8, 0), 'p.nBack'),
    named(count('nLeft', 0, 8, 0), 'p.nLeft'),
    named(count('nRight', 0, 8, 0), 'p.nRight'),
    named(size('D', 200), 'p.D'),
    named(length('C', 100), 'p.C'),
  ],
  validate(p) {
    const error = baseValidate(this.params, p);
    if (error) return error;
    const fits = (n: number, width: number, height: number) => n === 0 || (Math.max(width, height) / n > 10 && Math.min(width, height) > 10);
    return fits(p.nTop, p.W, p.L) && fits(p.nFront, p.W, p.H) && fits(p.nBack, p.W, p.H)
      && fits(p.nLeft, p.L, p.H) && fits(p.nRight, p.L, p.H) ? null : 'err.collar';
  },
  build({ W, L, H, D, C, nTop = 1, nFront = 0, nBack = 0, nLeft = 0, nRight = 0 }): Model {
    // Bottom is open for the diffuser; round collars are equally spaced on each face.
    const panels: Panel[] = [];
    const openings: Vec3[][] = [rect(0, W, 0, L, 0)];
    let collarDims: Dim[] = [];
    const face = (name: string, n: number, width: number, height: number, place: (u: number, v: number, out: number) => Vec3) => {
      if (!n) {
        panels.push(quad(name, place(0, 0, 0), place(width, 0, 0), place(width, height, 0), place(0, height, 0)));
        return;
      }
      const alongWidth = width >= height;
      const cellW = alongWidth ? width / n : width;
      const cellH = alongWidth ? height : height / n;
      for (let i = 0; i < n; i++) {
        const axisU = D < cellW ? D : cellW - 10;
        const axisV = D < cellH ? D : cellH - 10;
        const centerU = alongWidth ? cellW * (i + 0.5) : width / 2;
        const centerV = alongWidth ? height / 2 : cellH * (i + 0.5);
        const { rect: edge, circ, quadrants } = rectRound(centerU, centerV, cellW, cellH, axisU / 2, axisV / 2);
        const at = (pts: P2[], out: number) => pts.map(([u, v]) => place(u, v, out));
        panels.push(holedPlate(`${name}-${i}`, at(edge, 0), at(circ, 0)));
        if (C > 0) panels.push(collar(`${name}-collar-${i}`, at(circ, 0), at(circ, C), quadrants));
        openings.push(at(circ, C));
        if (!collarDims.length) {
          const rim = at(circ, C);
          collarDims = [{ a: rim[quadrants[0]], b: rim[quadrants[2]], label: axisU === axisV ? 'D' : 'D1' }];
          if (axisU !== axisV) collarDims.push({ a: rim[quadrants[1]], b: rim[quadrants[3]], label: 'D2' });
          if (C > 0) collarDims.push({ a: at(circ, 0)[quadrants[0]], b: rim[quadrants[0]], label: 'C' });
        }
      }
    };
    face('top', nTop, W, L, (u, v, out) => [u, v, H + out]);
    face('front', nFront, W, H, (u, v, out) => [u, -out, v]);
    face('back', nBack, W, H, (u, v, out) => [u, L + out, v]);
    face('left', nLeft, L, H, (u, v, out) => [-out, u, v]);
    face('right', nRight, L, H, (u, v, out) => [W + out, u, v]);
    const dims: Dim[] = [
      { a: [0, 0, 0], b: [W, 0, 0], label: 'W' },
      { a: [W, 0, 0], b: [W, L, 0], label: 'L' },
      { a: [0, 0, 0], b: [0, 0, H], label: 'H' },
    ];
    dims.push(...collarDims);
    // The bottom takes the diffuser and the collar takes flexible duct, so neither has a flange.
    return { panels, dims, openings, bare: openings.map((_, i) => i) };
  },
};

const fcuBox: FittingDef = {
  id: 'fcuBox',
  params: [
    named(size('W', 1000), 'p.fcuW'),
    named(size('H', 250), 'p.boxH'),
    named(size('L', 400), 'p.fcuL'),
    named(count('n', 3, 8), 'p.n'),
    named(count('nL', 0, 4, 0), 'p.nL'),
    named(count('nR', 0, 4, 0), 'p.nR'),
    named(size('D', 200), 'p.D'),
    named(length('C', 100), 'p.C'),
  ],
  validate(p) {
    const e = baseValidate(this.params, p);
    if (e) return e;
    const fits = (count: number, width: number) => count === 0 || p.D < Math.min(width / count, p.H);
    return fits(p.n, p.W) && fits(p.nL, p.L) && fits(p.nR, p.L) ? null : 'err.collar';
  },
  build({ W, H, L, n, nL, nR, D, C }): Model {
    // Box W long (X) x L deep (Y) x H high (Z). The FCU side y = 0 is open; the far face y = L
    // carries n round collars at equal spacing, and each end may carry more (nL at x = 0,
    // nR at x = W). Collars take flexible duct, so only the FCU side has a flange.
    const r = D / 2;
    const panels: Panel[] = [
      quad('bottom', [0, 0, 0], [W, 0, 0], [W, L, 0], [0, L, 0]),
      quad('top', [0, 0, H], [W, 0, H], [W, L, H], [0, L, H]),
    ];
    const openings: Vec3[][] = [[[0, 0, 0], [W, 0, 0], [W, 0, H], [0, 0, H]]];
    /** A face of the given width split into `count` equal plates, each with a centred collar. */
    const face = (name: string, count: number, width: number, place: (u: number, z: number, out: number) => Vec3) => {
      if (count === 0) {
        panels.push(quad(name, place(0, 0, 0), place(width, 0, 0), place(width, H, 0), place(0, H, 0)));
        return;
      }
      const step = width / count;
      for (let i = 0; i < count; i++) {
        const { rect: edge, circ, quadrants } = rectRound(step * (i + 0.5), H / 2, step, H, r);
        const at = (pts: P2[], out: number) => pts.map(([u, z]) => place(u, z, out));
        panels.push(holedPlate(`${name}-${i}`, at(edge, 0), at(circ, 0)));
        if (C > 0) panels.push(collar(`${name}-collar-${i}`, at(circ, 0), at(circ, C), quadrants));
        openings.push(at(circ, C));
      }
    };
    face('face', n, W, (u, z, out) => [u, L + out, z]);
    face('end-left', nL, L, (u, z, out) => [-out, u, z]);
    face('end-right', nR, L, (u, z, out) => [W + out, u, z]);
    const cx = W / n / 2;
    const dims: Dim[] = [
      { a: [0, 0, 0], b: [W, 0, 0], label: 'W' },
      { a: [0, 0, 0], b: [0, 0, H], label: 'H' },
      { a: [W, 0, 0], b: [W, L, 0], label: 'L' },
      { a: [cx - r, L + C, H / 2], b: [cx + r, L + C, H / 2], label: 'D' },
    ];
    if (C > 0) dims.push({ a: [cx + r, L, H / 2], b: [cx + r, L + C, H / 2], label: 'C' });
    return { panels, dims, openings, bare: openings.map((_, k) => k).slice(1) };
  },
};

const bullhead: FittingDef = {
  id: 'bullhead',
  params: [
    named(size('W1', 400), 'p.cA'),
    named(size('W2', 300), 'p.bW2'),
    named(size('H', 300), 'p.depth'),
    named(length('R', 150), 'p.cR'),
    named(length('E', 100), 'p.Eb'),
  ],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ W1, W2, H, R, E }): Model {
    return branchCross({ W1, W2, W3: 0, H, L: 0, R, E });
  },
};

const cross90: FittingDef = {
  id: 'cross90',
  params: [
    named(size('W1', 420), 'p.cA'),
    named(size('W2', 240), 'p.cB'),
    named(size('W3', 360), 'p.cC'),
    named(size('H', 250), 'p.depth'),
    named(size('L', 680), 'p.cL'),
    named(length('R', 200), 'p.cR'),
    named(length('E', 0), 'p.Eb'),
  ],
  validate(p) {
    const e = baseValidate(this.params, p);
    if (e) return e;
    if (p.L <= p.R + p.W2) return 'err.crossL';
    if (p.W3 / 2 >= p.W1 / 2 + p.R + p.E) return 'err.crossW3';
    return null;
  },
  build(p): Model {
    return branchCross({ W1: p.W1, W2: p.W2, W3: p.W3, H: p.H, L: p.L, R: p.R, E: p.E });
  },
};

const cross3: FittingDef = {
  id: 'cross3',
  params: [
    named(size('W1', 400), 'p.cA'),
    named(size('W2', 300), 'p.c3B'),
    named(size('W3', 220), 'p.cC'),
    named(size('H', 250), 'p.depth'),
    named(size('L', 650, 20000), 'p.cL'),
    named(length('R', 140), 'p.cR'),
  ],
  validate(p) {
    const e = baseValidate(this.params, p);
    if (e) return e;
    if (p.L <= p.R + p.W2) return 'err.crossL';
    if (p.W3 >= p.W1 + p.R) return 'err.crossW3';
    const dx = p.W1 + p.R - p.W3;
    const rOut = Math.max(p.R + p.W2, dx * 1.05);
    const zInt = p.L - rOut + Math.sqrt(Math.max(0, rOut * rOut - dx * dx));
    if (!(zInt > 1e-6)) return 'err.crossL';
    return null;
  },
  build({ W1, W2, W3, H, L, R }): Model {
    // 3-way curved branch tee matching DU_DuctLab ("Chữ thập 3 miệng"):
    // Mouth A (W1 x H) at bottom z = 0, Mouth C (W3 x H) at top z = L flush left (x = 0),
    // Mouth B (W2 x H) on right x = W1 + R flush top (z = L - W2 .. L).
    const xB = W1 + R;
    const zBotB = L - W2;
    const zArcC = zBotB - R;
    const dx = xB - W3;
    const rOut = Math.max(R + W2, dx * 1.05);
    const alpha = Math.asin(Math.min(1, dx / rOut));
    const zInt = L - rOut + Math.sqrt(Math.max(0, rOut * rOut - dx * dx));

    // Inner throat arc from (W1, zArcC) to (xB, zBotB).
    const innerArc: P2[] = R > 0 ? arc(xB, zArcC, R, Math.PI, Math.PI / 2) : [[W1, zBotB]];
    // Outer heel arc from (xB, L) to (W3, zInt).
    const outerArc: P2[] = arc(xB, L - rOut, rOut, Math.PI / 2, Math.PI / 2 + alpha);

    const outline = dedupe([
      [0, 0],
      [W1, 0],
      [W1, zArcC],
      ...innerArc,
      [xB, zBotB],
      [xB, L],
      ...outerArc,
      [W3, zInt],
      [W3, L],
      [0, L],
    ]);

    const panels: Panel[] = [
      plate('front', outline.map((p) => xz(p, 0))),
      plate('back', outline.map((p) => xz(p, H))),
      wall('left-wall', [[0, L], [0, 0]], H),
      wall('right-straight', [[W1, 0], [W1, zArcC]], H),
      wall('inner-arc', innerArc, H),
      wall('outer-arc', outerArc, H),
      wall('neck-right', [[W3, zInt], [W3, L]], H),
    ];

    const mouth = (p: P2, q: P2): Vec3[] => [xz(p, 0), xz(q, 0), xz(q, H), xz(p, H)];
    const openings = [
      mouth([0, 0], [W1, 0]),
      mouth([xB, zBotB], [xB, L]),
      mouth([W3, L], [0, L]),
    ];

    const dims: Dim[] = [
      { a: [0, 0, 0], b: [W1, 0, 0], label: 'W1' },
      { a: [xB, 0, zBotB], b: [xB, 0, L], label: 'W2' },
      { a: [0, 0, L], b: [W3, 0, L], label: 'W3' },
      { a: [0, 0, 0], b: [0, H, 0], label: 'H' },
      { a: [0, 0, 0], b: [0, 0, L], label: 'L' },
    ];
    if (R > 0) {
      const mid = innerArc[Math.floor(innerArc.length / 2)];
      dims.push({ a: [xB, 0, zArcC], b: xz(mid, 0), label: 'R' });
    }
    return { panels, dims, openings };
  },
};

const ROUND_QUADRANTS = [0, ROUND_STEPS / 4, ROUND_STEPS / 2, (3 * ROUND_STEPS) / 4];

/** A circle in the Y-Z plane centred at (x, 0, 0). */
function circleYZ(x: number, r: number, steps = ROUND_STEPS): Vec3[] {
  return Array.from({ length: steps }, (_, k) => {
    const a = (Math.PI * 2 * k) / steps;
    return [x, r * Math.sin(a), r * Math.cos(a)] as Vec3;
  });
}

const roundStraight: FittingDef = {
  id: 'roundStraight',
  category: 'round',
  params: [named(size('D', 200), 'p.rD'), named(size('L', 1000, 20000), 'p.rL')],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ D, L }): Model {
    const r = D / 2;
    const c0 = circleYZ(0, r);
    const c1 = circleYZ(L, r);
    const dims: Dim[] = [
      { a: [0, 0, -r], b: [0, 0, r], label: 'ØD' },
      { a: [0, -r, -r], b: [L, -r, -r], label: 'L' },
    ];
    return {
      panels: [collar('body', c0, c1, ROUND_QUADRANTS)],
      dims,
      openings: [c0, c1],
      bare: [0, 1],
    };
  },
};

const roundElbow: FittingDef = {
  id: 'roundElbow',
  category: 'round',
  params: [
    named(size('D', 200), 'p.rD'),
    named(size('R', 250), 'p.rR'),
    { key: 'angle', def: 90, min: 5, max: 180, step: 1, kind: 'angle' },
    named(count('segments', 4, 12, 2), 'p.rSegments'),
    length('A', 40),
    length('B', 40),
  ],
  validate(p) {
    const e = baseValidate(this.params, p);
    if (e) return e;
    if (p.R <= p.D / 2) return 'err.roundRadius';
    return null;
  },
  build({ D, R, angle = 90, segments = 4, A = 40, B = 40 }): Model {
    // Segmented (gore) round elbow in X-Z plane bending upwards (+Z) around (A, 0, R).
    const r = D / 2;
    const theta = (angle * Math.PI) / 180;
    const delta = theta / (2 * (segments - 1));
    const cosD = Math.cos(delta);
    const ringAt = (fn: (u: number) => Vec3): Vec3[] =>
      Array.from({ length: ROUND_STEPS }, (_, k) => fn((Math.PI * 2 * k) / ROUND_STEPS));

    const inlet = ringAt((u) => [0, r * Math.sin(u), -r * Math.cos(u)]);
    const joints: Vec3[][] = [];
    for (let j = 0; j < segments - 1; j++) {
      const a = (2 * j + 1) * delta;
      joints.push(
        ringAt((u) => {
          const rho = (R + r * Math.cos(u)) / cosD;
          return [A + rho * Math.sin(a), r * Math.sin(u), R - rho * Math.cos(a)];
        }),
      );
    }
    const outlet = ringAt((u) => {
      const rho = R + r * Math.cos(u);
      return [
        A + rho * Math.sin(theta) + B * Math.cos(theta),
        r * Math.sin(u),
        R - rho * Math.cos(theta) + B * Math.sin(theta),
      ];
    });

    const rings = [inlet, ...joints, outlet];
    const panels: Panel[] = [];
    for (let i = 0; i + 1 < rings.length; i++) {
      panels.push(collar(`gore-${i}`, rings[i], rings[i + 1], ROUND_QUADRANTS));
    }
    const dims: Dim[] = [
      { a: [0, 0, -r], b: [0, 0, r], label: 'ØD' },
      { a: [A, 0, R], b: [A + R * Math.sin(theta / 2), 0, R - R * Math.cos(theta / 2)], label: 'R' },
    ];
    if (A > 0) dims.push({ a: [0, 0, -r], b: [A, 0, -r], label: 'A' });
    if (B > 0) {
      const p0: Vec3 = [A + (R + r) * Math.sin(theta), 0, R - (R + r) * Math.cos(theta)];
      const p1: Vec3 = [p0[0] + B * Math.cos(theta), 0, p0[2] + B * Math.sin(theta)];
      dims.push({ a: p0, b: p1, label: 'B' });
    }
    return { panels, dims, openings: [inlet, outlet], bare: [0, 1] };
  },
};

const roundReducer: FittingDef = {
  id: 'roundReducer',
  category: 'round',
  params: [named(size('D1', 200), 'p.rD1'), named(size('D2', 160), 'p.rD2'), named(size('L', 180, 20000), 'p.rL')],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ D1, D2, L }): Model {
    const r1 = D1 / 2;
    const r2 = D2 / 2;
    const c0 = circleYZ(0, r1);
    const c1 = circleYZ(L, r2);
    const rm = Math.max(r1, r2);
    const dims: Dim[] = [
      { a: [0, 0, -r1], b: [0, 0, r1], label: 'ØA' },
      { a: [L, 0, -r2], b: [L, 0, r2], label: 'ØB' },
      { a: [0, -rm, -rm], b: [L, -rm, -rm], label: 'L' },
    ];
    return {
      panels: [collar('cone', c0, c1, ROUND_QUADRANTS)],
      dims,
      openings: [c0, c1],
      bare: [0, 1],
    };
  },
};

const roundCoupling: FittingDef = {
  id: 'roundCoupling',
  category: 'round',
  params: [
    named(size('D', 200), 'p.rPipeD'),
    named(size('L', 100, 5000), 'p.rL'),
    { key: 'clearance', def: 0.5, min: 0, max: 20, step: 0.1, label: 'p.rClearance' },
  ],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ D, L, clearance = 0.5 }): Model {
    const r = (D + clearance) / 2;
    const c0 = circleYZ(0, r);
    const c1 = circleYZ(L, r);
    const dims: Dim[] = [
      { a: [0, 0, -r], b: [0, 0, r], label: 'ØD' },
      { a: [0, -r, -r], b: [L, -r, -r], label: 'L' },
    ];
    return {
      panels: [collar('sleeve', c0, c1, ROUND_QUADRANTS)],
      dims,
      openings: [c0, c1],
      bare: [0, 1],
    };
  },
};

const roundCap: FittingDef = {
  id: 'roundCap',
  category: 'round',
  params: [
    named(size('D', 200), 'p.rPipeD'),
    named(size('L', 35, 1000), 'p.rCapDepth'),
    { key: 'clearance', def: 0.5, min: 0, max: 20, step: 0.1, label: 'p.rClearance' },
  ],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ D, L, clearance = 0.5 }): Model {
    const r = (D + clearance) / 2;
    const c0 = circleYZ(0, r);
    const c1 = circleYZ(L, r);
    const dims: Dim[] = [
      { a: [0, 0, -r], b: [0, 0, r], label: 'ØD' },
      { a: [0, -r, -r], b: [L, -r, -r], label: 'L' },
    ];
    return {
      panels: [collar('sleeve', c0, c1, ROUND_QUADRANTS), plate('cap', c1)],
      dims,
      openings: [c0],
      bare: [0],
    };
  },
};

const roundTee: FittingDef = {
  id: 'roundTee',
  category: 'round',
  params: [
    named(size('D', 200), 'p.rMainD'),
    named(size('L', 350, 20000), 'p.rL'),
    named(size('Db', 160), 'p.rBranchD'),
    named(size('Hb', 170, 5000), 'p.rBranchH'),
  ],
  validate(p) {
    const e = baseValidate(this.params, p);
    if (e) return e;
    if (p.Db > p.D) return 'err.roundTeeD';
    if (p.Db >= p.L) return 'err.branch';
    if (p.Hb <= p.D / 2) return 'err.roundTeeH';
    return null;
  },
  build({ D, L, Db, Hb }): Model {
    // Main cylinder along X (0 -> L), perpendicular branch along +Z at x = L/2 with exact saddle cut.
    const r = D / 2;
    const rb = Db / 2;
    const xc = L / 2;
    const xL = xc - rb;
    const xR = xc + rb;
    const c0 = circleYZ(0, r);
    const cL = circleYZ(xL, r);
    const cR = circleYZ(xR, r);
    const c1 = circleYZ(L, r);

    const loopLines = (ring: Vec3[]): [Vec3, Vec3][] => ring.map((p, k) => [p, ring[(k + 1) % ring.length]]);
    const bottomIdx = ROUND_STEPS / 2;
    const panels: Panel[] = [
      {
        ...collar('main-left', c0, cL, ROUND_QUADRANTS, bottomIdx),
        lines3d: [...loopLines(c0), [c0[bottomIdx], cL[bottomIdx]]],
      },
      {
        ...collar('main-right', cR, c1, ROUND_QUADRANTS, bottomIdx),
        lines3d: [...loopLines(c1), [cR[bottomIdx], c1[bottomIdx]]],
      },
    ];

    // Middle trunk band split around the exact cylinder-cylinder saddle opening.
    const midTris: [Vec3, Vec3, Vec3][] = [];
    const midLines: [Vec3, Vec3][] = [];
    const pt = (x: number, a: number): Vec3 => [x, r * Math.sin(a), r * Math.cos(a)];
    const saddleDx = (a: number): number => {
      const y = r * Math.sin(a);
      const z = r * Math.cos(a);
      return z > 0 && Math.abs(y) < rb ? Math.sqrt(Math.max(0, rb * rb - y * y)) : 0;
    };
    const pushQuad = (p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3) => {
      midTris.push([p0, p1, p2], [p0, p2, p3]);
    };
    for (let k = 0; k < ROUND_STEPS; k++) {
      const a0 = (Math.PI * 2 * k) / ROUND_STEPS;
      const a1 = (Math.PI * 2 * (k + 1)) / ROUND_STEPS;
      const d0 = saddleDx(a0);
      const d1 = saddleDx(a1);
      if (d0 === 0 && d1 === 0) {
        pushQuad(pt(xL, a0), pt(xR, a0), pt(xR, a1), pt(xL, a1));
        if (k === ROUND_STEPS / 2) midLines.push([pt(xL, a0), pt(xR, a0)]);
      } else {
        const xl0 = xc - d0;
        const xl1 = xc - d1;
        const xr0 = xc + d0;
        const xr1 = xc + d1;
        if (xl0 > xL + 1e-6 || xl1 > xL + 1e-6) pushQuad(pt(xL, a0), pt(xl0, a0), pt(xl1, a1), pt(xL, a1));
        if (xr0 < xR - 1e-6 || xr1 < xR - 1e-6) pushQuad(pt(xr0, a0), pt(xR, a0), pt(xR, a1), pt(xr1, a1));
      }
    }
    panels.push({ name: 'main-mid', a: [], b: [], tris: midTris, lines: midLines });

    // Branch cylinder from saddle curve up to z = Hb.
    const saddle: Vec3[] = [];
    const top: Vec3[] = [];
    for (let k = 0; k < ROUND_STEPS; k++) {
      const u = (Math.PI * 2 * k) / ROUND_STEPS;
      const xb = xc + rb * Math.cos(u);
      const yb = rb * Math.sin(u);
      const zb = Math.sqrt(Math.max(0, r * r - yb * yb));
      saddle.push([xb, yb, zb]);
      top.push([xb, yb, Hb]);
    }
    panels.push(collar('branch', saddle, top, ROUND_QUADRANTS));

    const dims: Dim[] = [
      { a: [0, 0, -r], b: [0, 0, r], label: 'ØD' },
      { a: [0, -r, -r], b: [L, -r, -r], label: 'L' },
      { a: [xc - rb, 0, Hb], b: [xc + rb, 0, Hb], label: 'ØDb' },
      { a: [xc + rb, 0, 0], b: [xc + rb, 0, Hb], label: 'Hb' },
    ];
    return { panels, dims, openings: [c0, c1, top], bare: [0, 1, 2] };
  },
};

const roundSilencer: FittingDef = {
  id: 'roundSilencer',
  category: 'round',
  params: [
    named(size('D', 315), 'p.rsD'),
    named(size('L', 900, 20000), 'p.rsL'),
    named(length('collar', 50, 1000), 'p.rsCollar'),
    { key: 'perfThick', def: 0.6, min: 0.1, max: 5, step: 0.1, label: 'p.rsPerfThick' },
    { key: 'openRatio', def: 23, min: 0, max: 80, step: 1, kind: 'count', label: 'p.rsOpenRatio' },
    named(size('woolThick', 50, 500), 'p.rsWoolThick'),
    { key: 'woolDensity', def: 48, min: 0, max: 500, step: 1, label: 'p.rsWoolDensity' },
    count('hasPod', 0, 1, 0),
  ],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ D, L, collar: col = 50, woolThick = 50, hasPod = 0 }): Model {
    const r = D / 2;
    const rOut = r + woolThick;
    const x0 = 0;
    const x1 = col;
    const x2 = col + L;
    const x3 = L + 2 * col;

    const cIn0 = circleYZ(x0, r);
    const cIn1 = circleYZ(x1, r);
    const cIn2 = circleYZ(x2, r);
    const cIn3 = circleYZ(x3, r);
    const cOut1 = circleYZ(x1, rOut);
    const cOut2 = circleYZ(x2, rOut);

    const panels: Panel[] = [
      collar('body', cOut1, cOut2, ROUND_QUADRANTS),
      { name: 'end-a', a: closed(cIn1), b: closed(cOut1), rungs: [] },
      { name: 'end-b', a: closed(cIn2), b: closed(cOut2), rungs: [] },
      collar('perf-inner', cIn1, cIn2, ROUND_QUADRANTS),
    ];
    if (col > 0) {
      panels.push(
        collar('collar-a', cIn0, cIn1, ROUND_QUADRANTS),
        collar('collar-b', cIn2, cIn3, ROUND_QUADRANTS),
      );
    }
    if (hasPod === 1) {
      const rPod = r * 0.45;
      const p1 = circleYZ(x1, rPod);
      const p2 = circleYZ(x2, rPod);
      panels.push(
        collar('perf-pod', p1, p2, ROUND_QUADRANTS),
        plate('perf-pod-a', p1),
        plate('perf-pod-b', p2),
      );
    }

    const dims: Dim[] = [
      { a: [x0, 0, -r], b: [x0, 0, r], label: 'ØD' },
      { a: [x1, 0, -rOut], b: [x1, 0, rOut], label: 'ØNgoài' },
      { a: [x1, -rOut, -rOut], b: [x2, -rOut, -rOut], label: 'L' },
    ];
    if (col > 0) dims.push({ a: [x0, -r, -r], b: [x1, -r, -r], label: 'Khâu' });
    return { panels, dims, openings: [cIn0, cIn3], bare: [0, 1] };
  },
};

const angleElbow: FittingDef = {
  id: 'angleElbow',
  params: [
    size('W', 500),
    size('H', 400),
    { key: 'angle', def: 45, min: 1, max: 179, step: 1, kind: 'angle' },
    length('A', 0),
    length('B', 0),
  ],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ W, H, angle = 45, A = 0, B = 0 }): Model {
    // Single-mitre wedge elbow in X-Z plane bending upwards (+Z), matching DU_DuctLab "Co góc (Elbow)".
    const theta = (angle * Math.PI) / 180;
    const mitre = H * Math.tan(theta / 2);
    const tB: P2 = [Math.cos(theta), Math.sin(theta)];
    const nB: P2 = [Math.sin(theta), -Math.cos(theta)];
    const inner0: P2 = [0, H];
    const outer0: P2 = [0, 0];
    const innerM: P2 = [A, H];
    const outerM: P2 = [A + mitre, 0];
    const inner1: P2 = [innerM[0] + B * tB[0], innerM[1] + B * tB[1]];
    const outer1: P2 = [inner1[0] + H * nB[0], inner1[1] + H * nB[1]];

    const ring = (outer: P2, inner: P2): Vec3[] => [xz(outer, 0), xz(inner, 0), xz(inner, W), xz(outer, W)];
    const sections = [ring(outer0, inner0), ring(outerM, innerM), ring(outer1, inner1)];
    const panels = sweep(sections, ['front', 'inner', 'back', 'outer']).map((p, k) => ({
      ...p,
      rungs: k % 2 === 1 ? [0, 1, 2] : [0, 2],
    }));

    const midB: P2 = [(inner1[0] + outer1[0]) / 2, (inner1[1] + outer1[1]) / 2];
    const dims: Dim[] = [
      { a: [0, 0, H], b: [0, W, H], label: 'W A' },
      { a: [0, 0, 0], b: [0, 0, H], label: 'H A' },
      { a: xz(midB, 0), b: xz(midB, W), label: 'W B' },
      { a: xz(inner1, 0), b: xz(outer1, 0), label: 'H B' },
      { a: xz(outer0, 0), b: xz(outerM, 0), label: 'C1' },
      { a: xz(outerM, 0), b: xz(outer1, 0), label: 'C2' },
    ];
    if (A > 0) dims.push({ a: xz(inner0, 0), b: xz(innerM, 0), label: 'A' });
    if (B > 0) dims.push({ a: xz(innerM, 0), b: xz(inner1, 0), label: 'B' });
    return { panels, dims, openings: [sections[0], sections[2]] };
  },
};

const rectSilencer: FittingDef = {
  id: 'rectSilencer',
  params: [
    size('W', 500),
    size('H', 400),
    size('L', 900, 20000),
    { key: 'perfThick', def: 0.6, min: 0.1, max: 5, step: 0.1, label: 'p.rsPerfThick' },
    { key: 'openRatio', def: 23, min: 0, max: 80, step: 1, kind: 'count', label: 'p.rsOpenRatio' },
    named(size('woolThick', 50, 500), 'p.rsWoolThick'),
    { key: 'woolDensity', def: 48, min: 0, max: 500, step: 1, label: 'p.rsWoolDensity' },
  ],
  validate(p) {
    return baseValidate(this.params, { offsetW: 0, offsetH: 0, ...p });
  },
  build({ W, H, L, woolThick = 50 }): Model {
    // Straight rectangular acoustic duct (no internal splitters): 4-side wool lining + perforated inner liner.
    const t = woolThick;
    const wOut = W + 2 * t;
    const hOut = H + 2 * t;
    const boxAt = (x: number, y0: number, y1: number, z0: number, z1: number): Vec3[] => [
      [x, y0, z0],
      [x, y1, z0],
      [x, y1, z1],
      [x, y0, z1],
    ];
    const outer0 = boxAt(0, 0, wOut, 0, hOut);
    const outer1 = boxAt(L, 0, wOut, 0, hOut);
    const inner0 = boxAt(0, t, t + W, t, t + H);
    const inner1 = boxAt(L, t, t + W, t, t + H);
    const endFrame = (name: string, o: Vec3[], i: Vec3[]): Panel => ({ name, a: closed(o), b: closed(i), rungs: [] });

    const panels: Panel[] = [
      ...sweep([outer0, outer1], ['bottom', 'right', 'top', 'left']),
      endFrame('end-a', outer0, inner0),
      endFrame('end-b', outer1, inner1),
      ...sweep([inner0, inner1], ['perf-bot', 'perf-r', 'perf-top', 'perf-l']),
    ];

    const dims: Dim[] = [
      { a: [0, t, t + H], b: [0, t + W, t + H], label: 'W' },
      { a: [0, t, t], b: [0, t, t + H], label: 'H' },
      { a: [0, 0, 0], b: [0, wOut, 0], label: 'W ngoài' },
      { a: [0, wOut, 0], b: [0, wOut, hOut], label: 'H ngoài' },
      { a: [0, 0, 0], b: [L, 0, 0], label: 'L' },
    ];
    return { panels, dims, openings: [outer0, outer1] };
  },
};

const plenumCT14: FittingDef = {
  id: 'plenumCT14',
  params: [
    named(size('W', 1195), 'p.ctW'),
    named(size('H', 410), 'p.ctH'),
    named(size('W2', 500), 'p.ctW2'),
    named(size('H2', 250), 'p.ctH2'),
    { key: 'offsetY', def: 55, min: -2000, max: 2000, step: 1, label: 'p.ctOffsetY' },
    named(size('L', 400, 5000), 'p.ctL'),
    named(length('collarA', 50, 500), 'p.ctCollarA'),
    named(length('collarB', 50, 500), 'p.ctCollarB'),
    named(length('insThick', 25, 200), 'p.ctIns'),
    count('collarOn', 1, 1, 0),
    named(size('collarD', 150, 2000), 'p.D'),
    named(length('collarK', 50, 1000), 'p.C'),
    count('collarFace', 0, 3, 0),
    { key: 'collarU', def: 30, min: -2000, max: 2000, step: 1, label: 'p.ctU' },
    named(size('collarZ', 240, 5000), 'p.ctZ'),
  ],
  validate(p) {
    const e = baseValidate(this.params, p);
    if (e) return e;
    if (p.W2 > p.W || p.H2 > p.H) return 'err.mouth';
    if (Math.abs(p.offsetY) > (p.H - p.H2) / 2 + 1e-6) return 'err.ctOffset';
    if (p.collarOn === 1 && (p.collarZ <= p.collarA + 10 || p.collarZ >= p.collarA + p.L - 10)) return 'err.collar';
    return null;
  },
  build({
    W,
    H,
    W2,
    H2,
    offsetY = 55,
    L = 400,
    collarA = 50,
    collarB = 50,
    collarOn = 1,
    collarD = 150,
    collarK = 50,
    collarFace = 0,
    collarU = 30,
    collarZ = 240,
  }): Model {
    // Vertical eccentric plenum (CT14): bottom simili collar -> tapered body -> top TDC collar + sloped-face round collar.
    const z1 = collarA;
    const z2 = collarA + L;
    const z3 = z2 + collarB;
    const botA = rect(-W / 2, W / 2, -H / 2, H / 2, 0);
    const botB = rect(-W / 2, W / 2, -H / 2, H / 2, z1);
    const topA = rect(-W2 / 2, W2 / 2, offsetY - H2 / 2, offsetY + H2 / 2, z2);
    const topB = rect(-W2 / 2, W2 / 2, offsetY - H2 / 2, offsetY + H2 / 2, z3);

    const panels: Panel[] = [];
    if (collarA > 0) panels.push(...sweep([botA, botB], ['simili-f', 'simili-r', 'simili-b', 'simili-l']));
    panels.push(...sweep([botB, topA], ['body-f', 'body-r', 'body-b', 'body-l']));
    if (collarB > 0) panels.push(...sweep([topA, topB], ['tdc-f', 'tdc-r', 'tdc-b', 'tdc-l']));

    const openings: Vec3[][] = [botA, topB];
    const dims: Dim[] = [
      { a: [-W / 2, -H / 2, 0], b: [W / 2, -H / 2, 0], label: 'W' },
      { a: [W / 2, -H / 2, 0], b: [W / 2, H / 2, 0], label: 'H' },
      { a: [-W2 / 2, offsetY - H2 / 2, z3], b: [W2 / 2, offsetY - H2 / 2, z3], label: 'W2' },
      { a: [W2 / 2, offsetY - H2 / 2, z3], b: [W2 / 2, offsetY + H2 / 2, z3], label: 'H2' },
      { a: [-W / 2, -H / 2, 0], b: [-W / 2, -H / 2, z3], label: 'Z' },
    ];

    if (collarOn === 1 && collarD > 0) {
      // Faces: 0 = left (-X), 1 = front (-Y), 2 = right (+X), 3 = back (+Y)
      const faceIdx = [3, 0, 1, 2][collarFace] ?? 3;
      const p0 = botB[faceIdx];
      const p1 = botB[(faceIdx + 1) % 4];
      const p2 = topA[(faceIdx + 1) % 4];
      const p3 = topA[faceIdx];
      const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      const cross3 = (u: Vec3, v: Vec3): Vec3 => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const norm3 = (u: Vec3): Vec3 => {
        const len = Math.hypot(...u) || 1;
        return [u[0] / len, u[1] / len, u[2] / len];
      };
      const uAxis = norm3(sub3(p1, p0));
      const slopeEdge = sub3(p3, p0);
      let n = norm3(cross3(uAxis, slopeEdge));
      const midBot: Vec3 = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2];
      const midTop: Vec3 = [(p3[0] + p2[0]) / 2, (p3[1] + p2[1]) / 2, (p3[2] + p2[2]) / 2];
      const t = (collarZ - z1) / L;
      const cBase: Vec3 = [
        midBot[0] + (midTop[0] - midBot[0]) * t + uAxis[0] * collarU,
        midBot[1] + (midTop[1] - midBot[1]) * t + uAxis[1] * collarU,
        midBot[2] + (midTop[2] - midBot[2]) * t + uAxis[2] * collarU,
      ];
      // Ensure n points away from box centre [0, offsetY/2, z1 + L/2].
      const fromCenter = sub3(cBase, [0, offsetY / 2, z1 + L / 2]);
      if (n[0] * fromCenter[0] + n[1] * fromCenter[1] + n[2] * fromCenter[2] < 0) n = [-n[0], -n[1], -n[2]];
      const vAxis = norm3(cross3(n, uAxis));
      const r = collarD / 2;
      const baseRing: Vec3[] = Array.from({ length: ROUND_STEPS }, (_, k) => {
        const a = (Math.PI * 2 * k) / ROUND_STEPS;
        const ca = Math.cos(a) * r;
        const sa = Math.sin(a) * r;
        return [cBase[0] + uAxis[0] * ca + vAxis[0] * sa, cBase[1] + uAxis[1] * ca + vAxis[1] * sa, cBase[2] + uAxis[2] * ca + vAxis[2] * sa];
      });
      const endRing: Vec3[] = baseRing.map((q) => [q[0] + n[0] * collarK, q[1] + n[1] * collarK, q[2] + n[2] * collarK]);
      panels.push(collar('ct-collar', baseRing, endRing, ROUND_QUADRANTS));
      openings.push(endRing);
      dims.push({ a: endRing[0], b: endRing[ROUND_STEPS / 2], label: 'ØD' });
      if (collarK > 0) dims.push({ a: baseRing[0], b: endRing[0], label: 'K' });
    }

    return { panels, dims, openings, bare: openings.map((_, k) => k) };
  },
};

const rectCap: FittingDef = {
  id: 'rectCap',
  params: [size('W', 400), size('H', 300), size('L', 1110, 20000)],
  validate(p) {
    return baseValidate(this.params, p);
  },
  build({ W, H, L }): Model {
    const inlet = rect(0, W, 0, H, 0);
    const closedEnd = rect(0, W, 0, H, L);
    const dims: Dim[] = [
      { a: [0, 0, 0], b: [W, 0, 0], label: 'W' },
      { a: [W, 0, 0], b: [W, H, 0], label: 'H' },
      { a: [0, 0, 0], b: [0, 0, L], label: 'L' },
    ];
    return {
      panels: [...sweep([inlet, closedEnd], SIDES), plate('cap', closedEnd)],
      dims,
      openings: [inlet],
    };
  },
};

export const FITTINGS: FittingDef[] = [
  straight,
  rectCap,
  offsetS,
  elbow90,
  reducer,
  squareElbow,
  angleElbow,
  tapRound,
  tapRect,
  silencer,
  rectSilencer,
  plenum,
  plenumCT14,
  fcuBox,
  tee,
  bullhead,
  cross3,
  cross90,
  roundStraight,
  roundElbow,
  roundReducer,
  roundCoupling,
  roundCap,
  roundTee,
  roundSilencer,
];

export function getFitting(id: string): FittingDef | undefined {
  return FITTINGS.find((f) => f.id === id);
}

export function defaults(f: FittingDef): Params {
  return Object.fromEntries(f.params.map((d) => [d.key, d.def]));
}
