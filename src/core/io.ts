import { defaults, getFitting, solveOffsetS, solveSilencer } from './fittings';
import { area, dist, flangeLength, flangedOpenings, flanges } from './measure';
import type { Params } from './types';

export type FlangeType = 'flat' | 'tdc35' | 'tdc30' | 'tdf' | 'v30' | 'v40' | 'v50' | 'none';

export interface FlangeSpec {
  widthMm: number;
  /** Strip width (mm) folded from duct sheet per opening perimeter (TDC). */
  stripMm: number;
  /** Profile steel weight (kg/m) for separate angle/TDF bars. */
  kgPerM: number;
  /** Uses 4 pressed corners + cleats per rectangular opening. */
  hasCorners: boolean;
}

export const FLANGE_SPECS: Record<FlangeType, FlangeSpec> = {
  flat: { widthMm: 32, stripMm: 0, kgPerM: 0, hasCorners: false },
  tdc35: { widthMm: 35, stripMm: 50, kgPerM: 0, hasCorners: true },
  tdc30: { widthMm: 30, stripMm: 45, kgPerM: 0, hasCorners: true },
  tdf: { widthMm: 30, stripMm: 0, kgPerM: 0.75, hasCorners: true },
  v30: { widthMm: 30, stripMm: 0, kgPerM: 1.36, hasCorners: false },
  v40: { widthMm: 40, stripMm: 0, kgPerM: 2.42, hasCorners: false },
  v50: { widthMm: 50, stripMm: 0, kgPerM: 3.77, hasCorners: false },
  none: { widthMm: 0, stripMm: 0, kgPerM: 0, hasCorners: false },
};

export interface Design {
  fitting: string;
  params: Params;
  thickness: number;
  density: number;
  quantity: number;
  includeExtras: boolean;
  flangeType?: FlangeType;
  flangeKgPerM: number;
  seamAllowanceMm: number;
  seamLengthM: number;
  /** Flange width in mm; 0 means no flange. */
  flange: number;
}

export const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4 } as const;
export type Unit = keyof typeof UNITS;

export const DEFAULT_THICKNESS = 0.75;
export const DEFAULT_DENSITY = 7850;
export const DEFAULT_FLANGE = 32;

/** User-selected sheet gauges, grouped by DW/144 low-pressure size ranges. */
export function lowPressureThickness(fitting: string, params: Params): number | null {
  if (!['straight', 'rectCap', 'reducer', 'elbow90', 'squareElbow', 'angleElbow', 'offsetS', 'rectSilencer', 'tee', 'bullhead', 'cross90', 'cross3'].includes(fitting)) return null;
  const def = getFitting(fitting);
  if (!def || def.validate(params)) return null;
  const openings = def.build(params).openings.filter((opening) => opening.length === 4);
  if (!openings.length) return null;
  const longest = Math.max(...openings.flatMap((opening) => opening.map((p, i) => {
    const q = opening[(i + 1) % opening.length];
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  })));
  if (longest <= 400 + 1e-7) return 0.58;
  if (longest <= 1000 + 1e-7) return 0.75;
  if (longest <= 2500 + 1e-7) return 0.95;
  if (longest <= 3000 + 1e-7) return 1.15;
  return null;
}

export function newDesign(fitting: string): Design {
  const f = getFitting(fitting);
  if (!f) throw new Error('unknown fitting');
  const params = defaults(f);
  const isRound = f.category === 'round';
  const isNoFlange = isRound || fitting === 'plenumCT14';
  const thickness = lowPressureThickness(fitting, params) ?? (isRound || fitting === 'plenumCT14' ? 0.8 : DEFAULT_THICKNESS);
  const density = isRound && fitting !== 'roundSilencer' ? 7930 : DEFAULT_DENSITY;
  const flange = isNoFlange ? 0 : DEFAULT_FLANGE;
  const flangeType: FlangeType = isNoFlange ? 'none' : 'flat';
  return { fitting, params, thickness, density, flange, flangeType, quantity: 1, includeExtras: false, flangeKgPerM: 0, seamAllowanceMm: 0, seamLengthM: 0 };
}

/** Compute sheet area, weight, flange steel, and TDC/TDF hardware (corners, cleats, gasket). */
export function totals(d: Design) {
  const model = getFitting(d.fitting)!.build(d.params);
  const qty = d.quantity;
  const fType: FlangeType = d.flange <= 0 ? 'none' : d.flangeType ?? 'flat';
  const spec = FLANGE_SPECS[fType] ?? FLANGE_SPECS.flat;
  const rectOpenings = flangedOpenings(model).filter((o) => o.length === 4);
  const flangeM = d.flange > 0 ? flangeLength(model) / 1000 : 0;
  const seamArea = d.includeExtras ? d.seamAllowanceMm / 1000 * d.seamLengthM : 0;

  let flangeArea = 0;
  let flangeSteelWeight = 0;
  if (d.includeExtras && d.flange > 0 && flangeM > 0) {
    if (spec.stripMm > 0) {
      // TDC folded directly from duct sheet (~45-50 mm strip per opening perimeter).
      flangeArea = flangeM * (spec.stripMm / 1000);
    } else if (spec.kgPerM > 0) {
      // Separate bar flange (TDF or V30/V40/V50 steel angle).
      flangeSteelWeight = flangeM * spec.kgPerM;
    } else if (fType === 'flat') {
      const rings = flanges(model, d.flange);
      flangeArea = rings.length ? area({ ...model, panels: rings }) / 1e6 : 0;
    }
  }

  const flangeCorners = spec.hasCorners && d.flange > 0 ? rectOpenings.length * 4 : 0;
  const flangeCleats =
    spec.hasCorners && d.flange > 0
      ? rectOpenings.reduce(
          (sum, loop) =>
            sum +
            loop.reduce((s, p, i) => {
              const len = dist(p, loop[(i + 1) % loop.length]);
              return s + (len > 450 ? Math.max(1, Math.floor(len / 200) - 1) : 0);
            }, 0),
          0,
        )
      : 0;
  const gasketLength = flangeM;
  const hw = {
    flangeArea: flangeArea * qty,
    flangeLength: flangeM * qty,
    flangeSteelWeight: flangeSteelWeight * qty,
    flangeCorners: flangeCorners * qty,
    flangeCleats: flangeCleats * qty,
    gasketLength: gasketLength * qty,
  };

  if (d.fitting === 'silencer') {
    const sol = solveSilencer(d.params);
    const casingPanels = model.panels.filter((p) => !p.name.startsWith('baffle-') && !p.name.startsWith('insulation-'));
    const bafflePanels = model.panels.filter((p) => p.name.startsWith('baffle-'));
    const casingArea = area({ ...model, panels: casingPanels }) / 1e6;
    const baffleArea = bafflePanels.length ? area({ ...model, panels: bafflePanels }) / 1e6 : 0;
    const sheetArea = casingArea + baffleArea + seamArea + flangeArea;
    const coreSheetThick = d.params.coreSheetThick ?? 0.4;
    const steelWeight = ((casingArea + seamArea + flangeArea) * d.thickness + baffleArea * coreSheetThick) / 1000 * d.density;
    const woolWeight = sol ? sol.coreVolumeM3 * (d.params.coreDensity ?? 32) + sol.insVolumeM3 * (d.params.insDensity ?? 40) : 0;
    return { sheetArea: sheetArea * qty, weight: (steelWeight + woolWeight + flangeSteelWeight) * qty, ...hw };
  }
  if (d.fitting === 'rectSilencer') {
    const perfPanels = model.panels.filter((p) => p.name.startsWith('perf-'));
    const casingPanels = model.panels.filter((p) => !p.name.startsWith('perf-'));
    const casingArea = area({ ...model, panels: casingPanels }) / 1e6;
    const perfArea = perfPanels.length ? area({ ...model, panels: perfPanels }) / 1e6 : 0;
    const sheetArea = casingArea + perfArea + seamArea + flangeArea;
    const openFrac = Math.max(0, Math.min(1, (d.params.openRatio ?? 23) / 100));
    const perfThick = d.params.perfThick ?? 0.6;
    const t = d.params.woolThick ?? 50;
    const woolVolM3 = (((d.params.W + 2 * t) * (d.params.H + 2 * t) - d.params.W * d.params.H) * d.params.L) / 1e9;
    const steelWeight = ((casingArea + seamArea + flangeArea) * d.thickness + perfArea * (1 - openFrac) * perfThick) / 1000 * d.density;
    const woolWeight = woolVolM3 * (d.params.woolDensity ?? 48);
    return { sheetArea: sheetArea * qty, weight: (steelWeight + woolWeight + flangeSteelWeight) * qty, ...hw };
  }
  if (d.fitting === 'roundSilencer') {
    const perfPanels = model.panels.filter((p) => p.name.startsWith('perf-'));
    const casingPanels = model.panels.filter((p) => !p.name.startsWith('perf-'));
    const casingArea = area({ ...model, panels: casingPanels }) / 1e6;
    const perfArea = perfPanels.length ? area({ ...model, panels: perfPanels }) / 1e6 : 0;
    const sheetArea = casingArea + perfArea + seamArea;
    const openFrac = Math.max(0, Math.min(1, (d.params.openRatio ?? 23) / 100));
    const perfThick = d.params.perfThick ?? 0.6;
    const r = d.params.D / 2;
    const rOut = r + (d.params.woolThick ?? 50);
    const rPod = d.params.hasPod === 1 ? r * 0.45 : 0;
    const woolVolM3 = (Math.PI * (rOut * rOut - r * r + rPod * rPod) * d.params.L) / 1e9;
    const steelWeight = ((casingArea + seamArea) * d.thickness + perfArea * (1 - openFrac) * perfThick) / 1000 * d.density;
    const woolWeight = woolVolM3 * (d.params.woolDensity ?? 48);
    return { sheetArea: sheetArea * qty, weight: (steelWeight + woolWeight) * qty, ...hw };
  }
  const vanePanels = d.fitting === 'squareElbow' && d.params.vanes > 0 ? model.panels.filter((p) => p.name.startsWith('vane-')) : [];
  const vaneArea = vanePanels.length ? area({ ...model, panels: vanePanels }) / 1e6 : 0;
  const bodyArea = area(model) / 1e6 - vaneArea;
  const sheetArea = bodyArea + vaneArea + seamArea + flangeArea;
  const vaneThickness = d.params.vaneThickness ?? d.thickness;
  const weight = ((bodyArea + seamArea + flangeArea) * d.thickness + vaneArea * vaneThickness) / 1000 * d.density + flangeSteelWeight;
  return { sheetArea: sheetArea * qty, weight: weight * qty, ...hw };
}

export function toJson(d: Design): string {
  return JSON.stringify({ app: 'siscom-duct', version: 1, ...d }, null, 2);
}

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Parses a saved design; throws when the text is not a buildable design. */
export function fromJson(text: string): Design {
  const o = JSON.parse(text);
  const f = o && o.app === 'siscom-duct' && typeof o.fitting === 'string' ? getFitting(o.fitting) : undefined;
  if (!f || typeof o.params !== 'object' || o.params === null) throw new Error('not a design');
  const params: Params = {};
  for (const d of f.params) {
    let v =
      f.id === 'silencer' && o.params.layout === undefined && typeof o.params.Wt === 'number' && typeof o.params.Ht === 'number'
        ? d.key === 'W'
          ? o.params.Wt
          : d.key === 'H'
            ? o.params.Ht
            : o.params[d.key]
        : o.params[d.key];
    if (v === undefined) {
      if (f.id === 'elbow90' && d.key === 'angle') v = d.def;
      else if (f.id === 'reducer' && ['offsetW', 'offsetH'].includes(d.key)) v = 0;
      else if (f.id === 'squareElbow' && ['angle', 'dir', 'vanes', 'vaneThickness', 'vaneSetbackA', 'vaneSetbackB'].includes(d.key)) {
        v = d.key === 'dir' ? 1 : d.def;
      } else if (f.id === 'plenum' && ['nTop', 'nFront', 'nBack', 'nLeft', 'nRight'].includes(d.key)) v = d.def;
      else if (f.id === 'tapRound' && ['base', 'neck', 'offsetW', 'offsetH', 'baseEnabled', 'flangeEnabled', 'ribCount', 'ribHeight', 'ribWidth'].includes(d.key)) {
        v = ['base', 'neck', 'ribCount'].includes(d.key) ? 0 : d.def;
      } else if (f.id === 'silencer') {
        v = d.def;
      } else if (f.id === 'cross3') {
        if (d.key === 'W1' && typeof o.params.W === 'number') v = o.params.W;
        else if (d.key === 'W2' && typeof o.params.Wb === 'number') v = o.params.Wb;
        else if (d.key === 'W3' && typeof o.params.W === 'number') v = o.params.W;
        else v = d.def;
      } else if (f.id === 'offsetS') {
        if (d.key === 'W2') v = typeof o.params.W === 'number' ? o.params.W : d.def;
        else if (d.key === 'H2') v = typeof o.params.H === 'number' ? o.params.H : d.def;
        else if (d.key === 'Az') v = typeof o.params.S === 'number' ? o.params.S : d.def;
        else if (d.key === 'R') v = d.def;
        else if (d.key === 'bendMode') v = o.params.S !== undefined ? 0 : d.def;
      }
    }
    if (typeof v !== 'number' || !Number.isFinite(v) || v < d.min) throw new Error('bad param');
    params[d.key] = v;
  }
  if (f.validate(params) || !positive(o.thickness) || !positive(o.density)) throw new Error('bad design');
  // Files saved before flanges existed have no flange field.
  const flange = o.flange === undefined ? DEFAULT_FLANGE : o.flange;
  if (typeof flange !== 'number' || !Number.isFinite(flange) || flange < 0) throw new Error('bad flange');
  const quantity = o.quantity === undefined ? 1 : o.quantity;
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('bad quantity');
  const extra = (key: string) => {
    const v = o[key] === undefined ? 0 : o[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error('bad extra');
    return v;
  };
  if (o.includeExtras !== undefined && typeof o.includeExtras !== 'boolean') throw new Error('bad extras flag');
  const flangeType: FlangeType =
    typeof o.flangeType === 'string' && o.flangeType in FLANGE_SPECS
      ? (o.flangeType as FlangeType)
      : flange === 0
        ? 'none'
        : 'flat';
  return { fitting: f.id, params, thickness: o.thickness, density: o.density, flange, flangeType, quantity, includeExtras: o.includeExtras === true, flangeKgPerM: extra('flangeKgPerM'), seamAllowanceMm: extra('seamAllowanceMm'), seamLengthM: extra('seamLengthM') };
}

/** Result sheet as CSV (with BOM so Excel reads UTF-8). All lengths in mm. */
export function toCsv(d: Design, name: string): string {
  const f = getFitting(d.fitting)!;
  const result = totals(d);
  const extraOffsetRows: [string, number][] = [];
  if (d.fitting === 'offsetS') {
    const sol = solveOffsetS({
      W: d.params.W,
      H: d.params.H,
      W2: d.params.W2,
      H2: d.params.H2,
      L: d.params.L,
      R: d.params.R,
      Az: d.params.Az,
      bendMode: d.params.bendMode,
    });
    if (sol) {
      extraOffsetRows.push(
        ['Ay (mm)', +sol.Ay.toFixed(4)],
        ['angle (deg)', +sol.angle.toFixed(4)],
        ['T1 (mm)', +sol.T1.toFixed(4)],
        ['T2 (mm)', +sol.T2.toFixed(4)],
        ['T3 (mm)', +sol.T3.toFixed(4)],
        ['B1 (mm)', +sol.B1.toFixed(4)],
        ['B2 (mm)', +sol.B2.toFixed(4)],
        ['B3 (mm)', +sol.B3.toFixed(4)],
        ['centerline length (mm)', +sol.centerlineLength.toFixed(4)],
      );
    }
  }
  const rows: [string, string | number][] = [
    ['fitting', name],
    ...f.params.map((p): [string, number] => [`${p.key} (${p.kind === 'angle' ? 'deg' : p.kind === 'count' ? 'count' : 'mm'})`, d.params[p.key]]),
    ...extraOffsetRows,
    ['thickness (mm)', d.thickness],
    ['density (kg/m3)', d.density],
    ['quantity', d.quantity],
    ['include flange and seam', d.includeExtras ? 1 : 0],
    ['seam allowance width (mm)', d.seamAllowanceMm],
    ['seam length per item (m)', d.seamLengthM],
    ['flange type', d.flangeType ?? (d.flange > 0 ? 'flat' : 'none')],
    ['flange width (mm)', d.flange],
    ['flange length (m)', +result.flangeLength.toFixed(3)],
    ['flange sheet area (m2)', +result.flangeArea.toFixed(4)],
    ['flange steel weight (kg)', +result.flangeSteelWeight.toFixed(3)],
    ['flange corners (pcs)', result.flangeCorners],
    ['flange cleats (pcs)', result.flangeCleats],
    ['gasket length (m)', +result.gasketLength.toFixed(3)],
    ['sheet area (m2)', +result.sheetArea.toFixed(4)],
    ['weight (kg)', +result.weight.toFixed(3)],
  ];
  return '﻿' + rows.map(([k, v]) => `"${String(k).replace(/"/g, '""')}",${typeof v === 'number' ? v : `"${v.replace(/"/g, '""')}"`}`).join('\r\n') + '\r\n';
}
