import { describe, expect, it } from 'vitest';
import { toDxf } from './dxf';
import { earcut } from './earcut';
import { FITTINGS, defaults, getFitting, offsetSWithAy, offsetSWithAz, solveOffsetS, solveOffsetSFromAngleA, solveOffsetSLFromDim, solveSilencer } from './fittings';
import { fromJson, newDesign, toJson, totals } from './io';
import { area, bounds, edges, flangedOpenings, flangeLength, flanges } from './measure';
import { project, VIEWS } from './project';

const build = (id: string, p?: Record<string, number>) => {
  const f = getFitting(id)!;
  return f.build({ ...defaults(f), ...p });
};
const close = (got: number, want: number, tol: number) => expect(Math.abs(got - want) / want).toBeLessThan(tol);
const PI = Math.PI;

describe('earcut', () => {
  it('splits an L shape into triangles covering its area', () => {
    const L: [number, number][] = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 3], [0, 3]];
    const sum = earcut(L).reduce((s, [a, b, c]) => {
      const [p, q, r] = [L[a], L[b], L[c]];
      return s + Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / 2;
    }, 0);
    expect(sum).toBeCloseTo(4 + 2, 9);
  });
});

describe('every fitting', () => {
  it('builds its defaults into a finite model with openings and labels it can draw', () => {
    expect(FITTINGS).toHaveLength(24);
    for (const f of FITTINGS) {
      const p = defaults(f);
      expect(f.validate(p), f.id).toBeNull();
      const m = f.build(p);
      expect(area(m), f.id).toBeGreaterThan(0);
      expect(m.openings.length, f.id).toBeGreaterThanOrEqual(f.id === 'roundCap' || f.id === 'rectCap' ? 1 : 2);
      const { min, max } = bounds(m);
      expect([...min, ...max].every(Number.isFinite), f.id).toBe(true);
      expect(new Set(m.dims.map((d) => d.label)).size, f.id).toBe(m.dims.length);
      expect(flanges(m, 30), f.id).toHaveLength(flangedOpenings(m).length);
      for (const v of VIEWS) expect(project(m, v, 30).segs.length, `${f.id} ${v}`).toBeGreaterThan(0);
      expect(toDxf(m, 30)).toContain('EOF');
      expect(fromJson(toJson({ ...newDesign(f.id) })).fitting).toBe(f.id);
    }
  });
});

describe('sheet area by hand', () => {
  it('S-offset default rounded mode matches DU_DuctLab geometry and area', () => {
    const f = getFitting('offsetS')!;
    const p = defaults(f);
    const sol = solveOffsetS({ W: p.W, H: p.H, W2: p.W2, H2: p.H2, L: p.L, R: p.R, Az: p.Az, bendMode: 1 })!;
    expect(sol.Ay).toBeCloseTo(-260, 6);
    expect(sol.angle).toBeCloseTo(19.2409, 3);
    expect(sol.straight).toBeCloseTo(683.886, 2);
    expect(sol.centerlineLength).toBeCloseTo(892.09, 2);
    expect(sol.T2).toBeCloseTo(788.9785, 3);
    expect(sol.B2).toBeCloseTo(788.9785, 3);
    expect(sol.T1).toBeCloseTo(sol.B3, 6);
    expect(sol.B1).toBeCloseTo(sol.T3, 6);
    const model = build('offsetS');
    expect(model.openings[0][0]).toEqual([0, -250, 0]);
    expect(model.openings[1][0]).toEqual([850, -250, -260]);
    expect(flangeLength(model)).toBeCloseTo(2 * 2 * (500 + 300), 6);
    close(area(model), 2 * (500 + 300) * sol.centerlineLength, 0.002);
    expect(area(build('offsetS', { Az: 0 }))).toBeCloseTo(2 * (500 + 300) * 850, 6);
    expect(f.validate({ ...p, L: 300 })).toBe('err.zGeometry');
  });
  it('S-offset supports different mouths A and B with linked Ay and Az', () => {
    const params = { W: 600, H: 400, W2: 400, H2: 300, L: 850, R: 160, Az: -260 };
    const rounded = solveOffsetS({ ...params, bendMode: 1 })!;
    expect(rounded.Ay).toBeCloseTo(-210, 6);
    expect(rounded.angle).toBeCloseTo(19.4811, 3);
    expect(rounded.straight).toBeCloseTo(664.605, 2);
    expect(rounded.centerlineLength).toBeCloseTo(892.41, 2);
    expect(rounded.T2).toBeCloseTo(789.786, 2);
    expect(rounded.B2).toBeCloseTo(772.655, 2);

    const mRounded = build('offsetS', { ...params, bendMode: 1 });
    const mMitred = build('offsetS', { ...params, bendMode: 0 });
    expect(flangeLength(mRounded)).toBeCloseTo(2 * (600 + 400) + 2 * (400 + 300), 6);
    expect(flangeLength(mMitred)).toBeCloseTo(2 * (600 + 400) + 2 * (400 + 300), 6);
    expect(area(mRounded)).toBeGreaterThan(1_450_000);
    expect(area(mMitred)).toBeGreaterThan(1_450_000);
    // Projections and DXF carry both mouths and hard dimensions.
    const front = project(mMitred, 'front');
    expect(front.w).toBeCloseTo(850, 5);
    expect(front.h).toBeCloseTo(610, 5);
    expect(front.dims.map((d) => d.label)).toEqual(expect.arrayContaining(['H A', 'H B', 'L', 'Ay', 'Az', 'T1', 'T2', 'T3', 'B1', 'B2', 'B3']));
    const plan = project(mMitred, 'plan');
    expect(plan.w).toBeCloseTo(850, 5);
    expect(plan.h).toBeCloseTo(600, 5);
    const dxf = toDxf(mMitred, 32);
    expect(dxf).toContain('T1 ');
    expect(dxf).toContain('B2 ');
    expect(dxf).toContain('Ay ');
    expect(dxf).toContain('Az ');
  });
  it('S-offset handles positive and negative offsets symmetrically and solves T1-T3, B1-B3 and (angle, A)', () => {
    for (const bendMode of [0, 1]) {
      const down = build('offsetS', { W: 500, H: 300, W2: 500, H2: 300, L: 850, R: 160, Az: -200, bendMode });
      const up = build('offsetS', { W: 500, H: 300, W2: 500, H2: 300, L: 850, R: 160, Az: 200, bendMode });
      expect(area(up)).toBeCloseTo(area(down), 4);
      const solUp = solveOffsetS({ W: 500, H: 300, W2: 500, H2: 300, L: 850, R: 160, Az: 200, bendMode })!;
      const solDown = solveOffsetS({ W: 500, H: 300, W2: 500, H2: 300, L: 850, R: 160, Az: -200, bendMode })!;
      expect(solUp.angle).toBeCloseTo(14.54, 2);
      expect(solUp.T1).toBeCloseTo(solDown.B1, 6);
      expect(solUp.B1).toBeCloseTo(solDown.T1, 6);
      expect(solUp.T3).toBeCloseTo(solDown.B3, 6);
      expect(solUp.B3).toBeCloseTo(solDown.T3, 6);
    }
    // Two-way solve from T2 = 900 on A != B (matches DU_DuctLab Case 8a: L = 952.294, angle = 16.96 deg).
    const base = { W: 600, H: 400, W2: 400, H2: 300, R: 160, Az: -260, bendMode: 0 };
    const solvedL = solveOffsetSLFromDim(base, 'T2', 900)!;
    expect(solvedL).toBeCloseTo(952.294, 2);
    const afterT2 = solveOffsetS({ ...base, L: solvedL })!;
    expect(afterT2.T2).toBeCloseTo(900, 4);
    expect(afterT2.angle).toBeCloseTo(16.96, 2);
    // Round-trip solve from T1, B1, T3, B3, B2.
    for (const key of ['T1', 'B1', 'T3', 'B3', 'B2'] as const) {
      const target = afterT2[key] * 1.05;
      const nextL = solveOffsetSLFromDim(base, key, target)!;
      expect(solveOffsetS({ ...base, L: nextL })![key]).toBeCloseTo(target, 4);
    }
    // Mitred mode from (angle = 30 deg, A = 100 mm) matches DU_DuctLab Case 6 (L = 650.33, R = 223.21, T2 = 520).
    const fromAngle = solveOffsetSFromAngleA({ W: 500, H: 300, W2: 500, H2: 300, Az: -260 }, 30, 100)!;
    expect(fromAngle.L).toBeCloseTo(650.333, 2);
    expect(fromAngle.R).toBeCloseTo(223.205, 2);
    const solAngle = solveOffsetS({ W: 500, H: 300, W2: 500, H2: 300, L: fromAngle.L, R: fromAngle.R, Az: -260, bendMode: 0 })!;
    expect(solAngle.T2).toBeCloseTo(520, 4);
    expect(solAngle.Hc).toBeCloseTo(300, 4);
  });
  it('square elbow: two L-shaped cheeks, inner/outer wraps, angles, direction and turning vanes', () => {
    // Default: 500 x 300, 90 deg, down (-Z), straights 120 and 120 -> centerline = 540.
    const want90 = 2 * (500 + 300) * (120 + 120 + 300);
    expect(area(build('squareElbow'))).toBeCloseTo(want90, 5);
    expect(area(build('squareElbow', { dir: 1 }))).toBeCloseTo(want90, 5);
    // 45 deg and 135 deg match DU_DuctLab centerline = A + B + H * tan(theta / 2).
    for (const deg of [45, 135]) {
      const cl = 120 + 120 + 300 * Math.tan((deg * Math.PI) / 360);
      expect(area(build('squareElbow', { angle: deg }))).toBeCloseTo(2 * (500 + 300) * cl, 4);
    }
    // 2 and 3 curved splitter vanes match DU_DuctLab area (+0.4556 m2 / +0.6834 m2) and vane-thickness weight.
    const m2 = build('squareElbow', { vanes: 2, vaneSetbackA: 10, vaneSetbackB: 10 });
    const vaneArea2 = 2 * 500 * (110 + 110 + (300 / 2) * (Math.PI / 2));
    close(area(m2), want90 + vaneArea2, 0.002);
    const d0 = { ...newDesign('squareElbow'), thickness: 0.8, density: 7850 };
    const d2 = { ...d0, params: { ...d0.params, vanes: 2, vaneThickness: 1 } };
    const deltaW = totals(d2).weight - totals(d0).weight;
    close(deltaW, (vaneArea2 / 1e6) * 0.001 * 7850, 0.002);
    const f = getFitting('squareElbow')!;
    expect(f.validate({ ...defaults(f), vanes: 2, vaneSetbackA: 130 })).toBe('err.vaneSetback');
    expect(f.validate({ ...defaults(f), vanes: 20, vaneThickness: 20 })).toBe('err.vaneFit');
  });
  it('rectangular tap: two trapezoids, a square back and a sloped front', () => {
    const [W, H, E, L] = [300, 200, 100, 150];
    expect(area(build('tapRect'))).toBeCloseTo(L * (2 * W + E) + H * L + H * Math.hypot(L, E), 6);
  });
  it('round tap flattens to the foot plate minus the neck', () => {
    close(area(build('tapRound', { W: 300, H: 200, D: 100, L: 1e-6, base: 0, neck: 0 })), 300 * 200 - PI * 50 * 50, 0.002);
  });
  it('offsets the circular outlet independently along both axes', () => {
    const m = build('tapRound', { offsetW: 70, offsetH: -40 });
    const rim = m.openings[1];
    const middle = (axis: 0 | 1) => (Math.max(...rim.map(p => p[axis])) + Math.min(...rim.map(p => p[axis]))) / 2;
    expect(middle(0)).toBeCloseTo(370, 6);
    expect(middle(1)).toBeCloseTo(185, 6);
    expect(flangeLength(m)).toBe(0);
    expect(area(m)).toBeGreaterThan(0);
    const d = m.dims.find(d => d.label === 'D')!;
    expect((d.a[0] + d.b[0]) / 2).toBeCloseTo(370, 6);
    expect(d.a[1]).toBeCloseTo(185, 6);
  });
  it('limits offsets so the round collar stays inside the base', () => {
    const f = getFitting('tapRound')!;
    const p = { ...defaults(f), ribCount: 0 };
    expect(f.validate({ ...p, offsetH: 67.5 })).toBeNull();
    expect(f.validate({ ...p, offsetH: 67.6 })).toBe('err.tapOffset');
    expect(f.validate({ ...p, D: 451 })).toBe('err.tapOffset');
    expect(f.validate({ ...p, offsetW: -142.5 })).toBeNull();
    expect(f.validate({ ...p, offsetW: -142.6 })).toBe('err.tapOffset');
    expect(f.validate({ ...p, ribCount: 2, ribHeight: 2, offsetH: 67.5 })).toBe('err.tapOffset');
    expect(f.validate({ ...p, ribCount: 2, ribHeight: 2, offsetH: 65.5 })).toBeNull();
  });
  it('toggles the base extension and rectangular flange independently', () => {
    const normal = build('tapRound');
    const noBase = build('tapRound', { baseEnabled: 0 });
    const withFlange = build('tapRound', { flangeEnabled: 1 });
    expect(noBase.panels.some(p => p.name === 'front')).toBe(false);
    expect(area(noBase)).toBeLessThan(area(normal));
    expect(flangeLength(normal)).toBe(0);
    expect(flangeLength(withFlange)).toBeCloseTo(2 * (600 + 450));
    expect(flanges(withFlange, 32)).toHaveLength(1);
  });
  it('draws end-on and lengthwise fan projections matching the reference', () => {
    const m = build('tapRound');
    const end = project(m, 'side');
    expect(end.w).toBeCloseTo(600);
    expect(end.h).toBeCloseTo(450);
    expect(end.segs.length).toBeGreaterThan(20);
    for (const [id, width] of [['front', 450], ['plan', 600]] as const) {
      const view = project(m, id);
      expect(view.w).toBeCloseTo(320);
      expect(view.h).toBeCloseTo(width);
      expect(view.segs.length).toBeGreaterThan(20);
      expect(view.dims.find(d => d.label === 'D')?.value).toBeCloseTo(315, 3);
    }
  });
  it('moves the round mouth in both drawing directions', () => {
    const m = build('tapRound', { offsetW: 70, offsetH: -40 });
    const front = project(m, 'front');
    const plan = project(m, 'plan');
    const mouthMid = (d: { a: number[]; b: number[] }) => (d.a[1] + d.b[1]) / 2;
    expect(mouthMid(front.dims.find(d => d.label === 'D')!)).toBeCloseTo(185);
    expect(mouthMid(plan.dims.find(d => d.label === 'D')!)).toBeCloseTo(370);
  });
  it('adds approximate rolled beads to the collar surface and dimensions', () => {
    const flat = build('tapRound', { ribCount: 0 });
    const ribbed = build('tapRound', { ribCount: 2, ribHeight: 2, ribWidth: 6 });
    expect(area(ribbed)).toBeGreaterThan(area(flat));
    const rings = ribbed.panels.filter(p => p.name.startsWith('neck-'));
    expect(rings.length).toBeGreaterThan(2);
    const radii = rings.flatMap(p => [...p.a, ...p.b].map(v => Math.hypot(v[0] - 300, v[1] - 225)));
    expect(Math.max(...radii)).toBeCloseTo(159.5, 5);
    expect(getFitting('tapRound')!.validate({ ...defaults(getFitting('tapRound')!), ribWidth: 20 })).toBe('err.ribSpacing');
  });
  it('round tap includes straight rectangular base and round collar', () => {
    const m = build('tapRound');
    expect(area({ ...m, panels: m.panels.filter(p => ['front', 'right', 'back', 'left'].includes(p.name)) })).toBeCloseTo(2 * (600 + 450) * 50, 5);
    const plain = build('tapRound', { ribCount: 0 });
    close(area({ ...plain, panels: plain.panels.filter(p => p.name.startsWith('neck-')) }), Math.PI * 315 * 50, 0.002);
    expect(project(m, 'front', 32).w).toBeCloseTo(320, 6);
    expect(getFitting('tapRound')!.validate({ ...defaults(getFitting('tapRound')!), base: 200, neck: 120 })).toBe('err.tapLengths');
  });
  it('silencer: casing plus beveled splitter baffles, gaps, free area and lining weight', () => {
    const f = getFitting('silencer')!;
    const p = defaults(f);
    // Case 1 (default): 700x700x900, 2 side cores (100) + 1 mid (200), 25mm top/bot lining -> actualH 650, gaps 150/150.
    const sol = solveSilencer(p)!;
    expect(sol.baffles).toHaveLength(3);
    expect(sol.actualH).toBe(650);
    expect(sol.gaps).toEqual([150, 150]);
    expect(sol.freeAreaMm2).toBeCloseTo(195_000, 4);
    expect(sol.freeRatio * 100).toBeCloseTo(39.796, 2);
    // Sheet area = casing (2.52 m2) + 3 beveled baffles (~4.558 m2) ≈ 7.078 m2 (matches DU_DuctLab ~7.034 m2).
    const res = totals(newDesign('silencer'));
    close(res.sheetArea, 7.078, 0.005);
    expect(flangeLength(build('silencer'))).toBeCloseTo(2 * 2 * (700 + 700), 6);
    // Case 2a (layout = 1, Chia đều): 3 mid baffles of 100 mm -> 4 gaps of 100 mm, free ratio 53.06%.
    const solEven = solveSilencer({ ...p, layout: 1, midCount: 3, midThick: 100 })!;
    expect(solEven.baffles).toHaveLength(3);
    expect(solEven.gaps).toEqual([100, 100, 100, 100]);
    expect(solEven.freeRatio * 100).toBeCloseTo(53.06, 2);
    // Case 3 (custom leftGap = 80, 2 mid baffles of 150): gaps 80 / 60 / 60, height 500.
    const solCustom = solveSilencer({ ...p, midCount: 2, midThick: 150, baffleLen: 750, baffleHeight: 500, leftGap: 80 })!;
    expect(solCustom.baffles).toHaveLength(4);
    expect(solCustom.actualH).toBe(500);
    expect(solCustom.gaps).toEqual([80, 60, 60]);
    // Flat ends (bevelMode = 3) with zero lining gives exact flat prism sheet area.
    const flatNoIns = totals({ ...newDesign('silencer'), params: { ...p, bevelMode: 3, insTopBot: 0 } });
    const wantFlat = (2 * (700 + 700) * 900 + 2 * (2 * (900 + 100) * 700 + 2 * 900 * 100) + (2 * (900 + 200) * 700 + 2 * 900 * 200)) / 1e6;
    expect(flatNoIns.sheetArea).toBeCloseTo(wantFlat, 4);
  });
  it('plenum: four sides, top plate less the collar hole, and the collar', () => {
    const [W, L, H, D, C] = [600, 600, 300, 250, 100];
    close(area(build('plenum', { D })), 2 * (W + L) * H + W * L - (PI * D * D) / 4 + PI * D * C, 0.002);
  });
  it('plenum: accounts for multiple collars on top and sides', () => {
    const D = 100, C = 80, n = 5;
    const m = build('plenum', { D, C, nTop: 2, nFront: 2, nRight: 1 });
    close(area(m), 2 * (600 + 600) * 300 + 600 * 600 - n * PI * D * D / 4 + n * PI * D * C, 0.002);
    expect(m.openings).toHaveLength(1 + n);
    expect(flanges(m, 32)).toEqual([]);
    expect(getFitting('plenum')!.validate({ ...defaults(getFitting('plenum')!), W: 10, nTop: 3 })).toBe('err.collar');
  });
  it('plenum: makes a 200 by 120 ellipse on a 130 mm wide top face', () => {
    const m = build('plenum', { W: 130, L: 1120, H: 300, D: 200, C: 100 });
    const rim = m.openings[1];
    const span = (axis: 0 | 1) => Math.max(...rim.map((p) => p[axis])) - Math.min(...rim.map((p) => p[axis]));
    expect(span(0)).toBeCloseTo(120, 6);
    expect(span(1)).toBeCloseTo(200, 6);
    const a = 100, b = 60;
    const circumference = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
    const want = 2 * (130 + 1120) * 300 + 130 * 1120 - PI * a * b + circumference * 100;
    close(area(m), want, 0.003);
    expect(getFitting('plenum')!.validate({ ...defaults(getFitting('plenum')!), W: 130, L: 1120 })).toBeNull();
  });
  it('spreads two top collars along the long side of a narrow plenum', () => {
    const m = build('plenum', { W: 130, L: 1200, H: 300, D: 200, nTop: 2 });
    const center = (rim: number[][], axis: number) => (Math.max(...rim.map(p => p[axis])) + Math.min(...rim.map(p => p[axis]))) / 2;
    expect(center(m.openings[1], 0)).toBeCloseTo(65);
    expect(center(m.openings[2], 0)).toBeCloseTo(65);
    expect(center(m.openings[1], 1)).toBeCloseTo(300);
    expect(center(m.openings[2], 1)).toBeCloseTo(900);
    expect(Math.max(...m.openings[1].map(p => p[0])) - Math.min(...m.openings[1].map(p => p[0]))).toBeCloseTo(120);
  });
  it('FCU box: four closed faces, the collar face with n holes, and n collars', () => {
    const [W, H, L, n, D, C] = [1000, 250, 400, 3, 200, 100];
    close(area(build('fcuBox')), 2 * W * L + 2 * L * H + W * H - (n * PI * D * D) / 4 + n * PI * D * C, 0.002);
    // Two more collars on each end: four more holes and four more collars.
    close(
      area(build('fcuBox', { nL: 2, nR: 2 })),
      2 * W * L + 2 * L * H + W * H - ((n + 4) * PI * D * D) / 4 + (n + 4) * PI * D * C,
      0.002,
    );
  });
  it('cross3: 3-way curved branch tee matches DU_DuctLab dimensions, openings and area', () => {
    const m = build('cross3');
    expect(m.openings).toHaveLength(3);
    expect(flangeLength(m)).toBeCloseTo(2 * (400 + 250) + 2 * (300 + 250) + 2 * (220 + 250), 6);
    expect(project(m, 'front')).toMatchObject({ w: 540, h: 650 });
    expect(project(m, 'side')).toMatchObject({ w: 250, h: 650 });
    expect(project(m, 'plan')).toMatchObject({ w: 540, h: 250 });
    // Exact cheek + 5-wall sheet area for W1=400, W2=300, W3=220, H=250, L=650, R=140.
    const rOut = 140 + 300;
    const dx = 400 + 140 - 220;
    const dz = Math.sqrt(rOut * rOut - dx * dx);
    const alpha = Math.asin(dx / rOut);
    const cheek = 540 * 650 - (140 * 210 + (PI * 140 * 140) / 4) - (dx * rOut - (0.5 * rOut * rOut * alpha + 0.5 * dx * dz));
    const walls = 250 * (650 + 210 + (PI * 140) / 2 + rOut * alpha + (rOut - dz));
    close(area(m), 2 * cheek + walls, 0.002);
    const f = getFitting('cross3')!;
    expect(f.validate({ ...defaults(f), L: 440 })).toBe('err.crossL');
    expect(f.validate({ ...defaults(f), W3: 540 })).toBe('err.crossW3');
  });
  it('90 degree cross: cheeks from the outline, walls from the path lengths', () => {
    const [W1, W2, W3, H, L, R, E] = [420, 240, 360, 250, 680, 200, 0];
    const xe = W1 / 2 + R + E;
    const cheek = W1 * R + 2 * (R * R - (PI * R * R) / 4) + 2 * xe * W2 + W3 * (L - R - W2);
    const walls = 2 * H * ((PI * R) / 2 + E) + 2 * H * (xe - W3 / 2 + L - R - W2);
    close(area(build('cross90')), 2 * cheek + walls, 0.002);
  });
  it('bullhead tee: the same with the top closed across both branches', () => {
    const [W1, W2, H, R, E] = [400, 300, 300, 150, 100];
    const xe = W1 / 2 + R + E;
    const cheek = W1 * R + 2 * (R * R - (PI * R * R) / 4) + 2 * xe * W2;
    const walls = 2 * H * ((PI * R) / 2 + E) + H * 2 * xe;
    close(area(build('bullhead')), 2 * cheek + walls, 0.002);
  });
  it('new rectangular fittings (angleElbow, rectSilencer, plenumCT14, eccentric reducer) match DU_DuctLab', () => {
    // 1. Angle elbow (500 x 400, 45 deg, A=0, B=0) -> ~0.298 m2
    close(area(build('angleElbow')), 2 * (500 + 400) * 400 * Math.tan((45 * Math.PI) / 360), 0.002);
    // 2. Rectangular acoustic duct (500 x 400 x 900, wool=50) -> ~3.80 m2, weight includes perf & wool
    const rsil = totals(newDesign('rectSilencer'));
    close(rsil.sheetArea, 3.8, 0.01);
    expect(rsil.weight).toBeGreaterThan(22);
    // 3. Eccentric reducer shifts outlet B cleanly
    const red = build('reducer', { W1: 600, H1: 400, W2: 400, H2: 300, L: 500, offsetW: -100, offsetH: -50 });
    expect(red.openings[1][0]).toEqual([0, 0, 500]);
    expect(red.openings[1][2]).toEqual([400, 300, 500]);
    // 5. Capped rectangular duct (rectCap): 4 sides + 1 closed cap, only 1 flanged opening (4 TDC corners).
    const cap = build('rectCap', { W: 400, H: 300, L: 1110 });
    expect(cap.openings).toHaveLength(1);
    expect(area(cap)).toBeCloseTo(2 * (400 + 300) * 1110 + 400 * 300, 5);
    expect(flangeLength(cap)).toBeCloseTo(2 * (400 + 300), 6);
    const capTotals = totals({ ...newDesign('rectCap'), flangeType: 'tdc35', flange: 35, includeExtras: true });
    expect(capTotals.flangeCorners).toBe(4);
  });
  it('round fittings match DU_DuctLab areas, weights and extents', () => {
    // 1. Round straight duct (D=200, L=1000) -> ~0.628 m2
    close(area(build('roundStraight')), PI * 200 * 1000, 0.002);
    expect(project(build('roundStraight'), 'front')).toMatchObject({ w: 1000, h: 200 });
    // 2. Round 4-gore elbow (D=200, R=250, 90 deg, A=40, B=40) -> ~0.303 m2, 390 x 390
    close(area(build('roundElbow')), 302_800, 0.01);
    expect(project(build('roundElbow'), 'front')).toMatchObject({ w: 390, h: 390 });
    expect(getFitting('roundElbow')!.validate({ ...defaults(getFitting('roundElbow')!), R: 100 })).toBe('err.roundRadius');
    // 3. Round reducer (D1=200, D2=160, L=180) -> ~0.1024 m2
    close(area(build('roundReducer')), PI * 180 * Math.hypot(180, 20), 0.002);
    // 4. Round coupling (D=200, L=100, clearance=0.5) -> ~0.063 m2
    close(area(build('roundCoupling')), PI * 200.5 * 100, 0.002);
    // 5. Round end cap (D=200, L=35, clearance=0.5) -> ~0.0536 m2
    close(area(build('roundCap')), PI * 200.5 * 35 + (PI * 200.5 * 200.5) / 4, 0.002);
    // 6. Round 90 deg tee (D=200, L=350, Db=160, Hb=170) -> ~0.240 m2, 350 x 270
    close(area(build('roundTee')), 240_000, 0.02);
    expect(project(build('roundTee'), 'front')).toMatchObject({ w: 350, h: 270 });
    expect(getFitting('roundTee')!.validate({ ...defaults(getFitting('roundTee')!), Db: 220 })).toBe('err.roundTeeD');
    expect(getFitting('roundTee')!.validate({ ...defaults(getFitting('roundTee')!), Hb: 100 })).toBe('err.roundTeeH');
    // 7. Round silencer (D=315, L=900, collar=50, woolThick=50) -> ~2.28 m2, ~14.4 kg; pod increases both
    const rs0 = totals(newDesign('roundSilencer'));
    const rs1 = totals({ ...newDesign('roundSilencer'), params: { ...defaults(getFitting('roundSilencer')!), hasPod: 1 } });
    close(rs0.sheetArea, 2.278, 0.01);
    close(rs0.weight, 14.42, 0.02);
    expect(rs1.sheetArea).toBeGreaterThan(rs0.sheetArea + 0.25);
    expect(rs1.weight).toBeGreaterThan(rs0.weight + 1.2);
  });
});

describe('overall sizes', () => {
  it('90 degree cross spans the branches and reaches L', () => {
    expect(project(build('cross90'), 'front')).toMatchObject({ w: 820, h: 680 });
  });
  it('plenum stands H + C tall', () => {
    expect(project(build('plenum'), 'front')).toMatchObject({ w: 600, h: 400 });
  });
  it('FCU box reaches L + C deep', () => {
    expect(project(build('fcuBox'), 'plan')).toMatchObject({ w: 1000, h: 500 });
  });
  it('FCU box end collars stick out C on each side that has them', () => {
    expect(project(build('fcuBox', { nL: 1 }), 'plan').w).toBeCloseTo(1100, 6);
    expect(project(build('fcuBox', { nL: 1, nR: 2 }), 'plan').w).toBeCloseTo(1200, 6);
  });
});

describe('flanges on round collars', () => {
  it('do not add flanges to either end of the round tap', () => {
    const m = build('tapRound');
    expect(flanges(m, 30)).toEqual([]);
    expect(flangeLength(m)).toBe(0);
  });
  it('are left off the FCU box collars; only the FCU side has one', () => {
    const m = build('fcuBox', { nL: 1, nR: 2 });
    expect(m.openings).toHaveLength(1 + 3 + 1 + 2);
    expect(flanges(m, 30)).toHaveLength(1);
    expect(flangeLength(m)).toBeCloseTo(2 * (1000 + 250), 6);
  });
  it('are left off the diffuser plenum at both ends', () => {
    const m = build('plenum');
    expect(flanges(m, 30)).toEqual([]);
    expect(flangeLength(m)).toBe(0);
    expect(project(m, 'front', 30)).toMatchObject({ w: 600, h: 400 });
  });
});

describe('drawing', () => {
  it('shows no seam or triangulation lines on flat plates', () => {
    // The cross cheek is one plate: its visible edges are only its outline.
    const m = build('cross90', { R: 0 });
    const front = m.panels.find((p) => p.name === 'front')!;
    expect(edges([front])).toHaveLength(8);
  });
  it('rejects collars larger than their face and a cross neck wider than the branches', () => {
    expect(getFitting('plenum')!.validate({ ...defaults(getFitting('plenum')!), D: 600 })).toBeNull();
    expect(getFitting('fcuBox')!.validate({ ...defaults(getFitting('fcuBox')!), n: 5 })).toBe('err.collar');
    expect(getFitting('fcuBox')!.validate({ ...defaults(getFitting('fcuBox')!), n: 2.5 })).toBe('err.range');
    expect(getFitting('fcuBox')!.validate({ ...defaults(getFitting('fcuBox')!), nL: 1 })).toBeNull();
    expect(getFitting('fcuBox')!.validate({ ...defaults(getFitting('fcuBox')!), nR: 2 })).toBe('err.collar');
    expect(getFitting('cross90')!.validate({ ...defaults(getFitting('cross90')!), W3: 900 })).toBe('err.crossW3');
    expect(getFitting('cross90')!.validate({ ...defaults(getFitting('cross90')!), L: 400 })).toBe('err.crossL');
    expect(getFitting('silencer')!.validate({ ...defaults(getFitting('silencer')!), midCount: 5, midThick: 200 })).toBe('err.silencer');
  });
});

describe('round flange rim', () => {
  it('stays a true circle, so overall sizes come out round', () => {
    // Neither opening adds a flange to the foot or neck.
    expect(project(build('tapRound'), 'side', 30).w).toBeCloseTo(600, 6);
  });
});

describe('Z offset Ay / Az inputs', () => {
  const base = { ...defaults(getFitting('offsetS')!), W: 500, H: 300, W2: 500, H2: 200, Az: -260 };
  const ay = (p: Record<string, number>) => p.Az + (p.H - p.H2) / 2;

  it('moves mouth B when Az changes, keeping both mouth sizes', () => {
    const next = offsetSWithAz(base, -300);
    expect(next.Az).toBe(-300);
    expect(next.H2).toBe(200);
    expect(next.H).toBe(300);
    expect(next.W2).toBe(500);
    expect(ay(next)).toBeCloseTo(-250, 9);
  });

  it('sets the bottom offset Ay by moving mouth B, not by resizing it', () => {
    const next = offsetSWithAy(base, -100);
    expect(next.H2).toBe(200);
    expect(ay(next)).toBeCloseTo(-100, 9);
    expect(next.Az).toBeCloseTo(-150, 9);
    expect(solveOffsetS(next as Parameters<typeof solveOffsetS>[0])!.Ay).toBeCloseTo(-100, 9);
  });
});
