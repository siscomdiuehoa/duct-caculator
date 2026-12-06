import { useEffect, useMemo, useRef, useState } from 'react';
import { consolidateBoq, createBoqItem, mergeBoqItem, toBoqXlsx, type BoqItem } from '../core/boq';
import { toDxf } from '../core/dxf';
import { defaults, FITTINGS, getFitting, solveOffsetS, solveOffsetSFromAngleA, solveOffsetSLFromDim, solveSilencer, type OffsetSDimKey } from '../core/fittings';
import { DEFAULT_FLANGE, FLANGE_SPECS, lowPressureThickness, newDesign, toCsv, totals, UNITS, type Design, type FlangeType, type Unit } from '../core/io';
import { flangeLength } from '../core/measure';
import type { Model } from '../core/types';
import { translate, type Lang } from '../i18n';
import { FittingPicker } from './FittingPicker';
import { Viewer3D, type Preset } from './Viewer3D';
import { Views2D } from './Views2D';

type Tab = 'params' | 'views' | 'boq' | 'library';
interface Saved {
  id: string;
  name: string;
  design: Design;
}

const STEP: Record<Unit, number> = { mm: 1, cm: 1, m: 0.1, in: 1 };
const PRESETS: Preset[] = ['iso', 'front', 'side', 'plan'];
const HARD_DIM_LABELS = new Set(['T1', 'T2', 'T3', 'B1', 'B2', 'B3']);

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`siscom-duct.${key}`);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(`siscom-duct.${key}`, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const trim = (v: number, digits = 4) => String(+v.toFixed(digits));

function download(name: string, data: string | Uint8Array, type: string) {
  const part: BlobPart = typeof data === 'string' ? data : new Uint8Array(data);
  const url = URL.createObjectURL(new Blob([part], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface FieldProps {
  label: string;
  value: number;
  /** Size of one display unit in stored units. */
  factor: number;
  step: number;
  suffix: string;
  min: number;
  max: number;
  errText: string;
  onChange: (v: number) => void;
}

function Field({ label, value, factor, step, suffix, min, max, errText, onChange }: FieldProps) {
  const shown = trim(value / factor);
  const [text, setText] = useState(shown);
  const parsed = Number(text.trim().replace(',', '.'));
  const typed = text.trim() !== '' && Number.isFinite(parsed);
  // Follow outside changes (unit switch, reset, opened file) unless the text already means the same value.
  useEffect(() => {
    if (!typed || Math.abs(parsed * factor - value) > 1e-9) setText(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  const bad = !typed || value < min || value > max;
  const edit = (t: string) => {
    setText(t);
    const v = Number(t.trim().replace(',', '.'));
    if (t.trim() !== '' && Number.isFinite(v)) onChange(v * factor);
  };
  const bump = (dir: number) => {
    const next = Math.max(min / factor, +(value / factor + dir * step).toFixed(6));
    setText(trim(next));
    onChange(next * factor);
  };
  return (
    <label className={bad ? 'field bad' : 'field'}>
      <span>{label}</span>
      <div className="input">
        <button type="button" onClick={() => bump(-1)} aria-label={`− ${label}`}>
          −
        </button>
        <input inputMode="decimal" value={text} onChange={(e) => edit(e.target.value)} aria-invalid={bad} />
        <em>{suffix}</em>
        <button type="button" onClick={() => bump(1)} aria-label={`+ ${label}`}>
          +
        </button>
      </div>
      {!typed && <small>{errText}</small>}
    </label>
  );
}

export function App() {
  const [lang, setLang] = useState<Lang>(() => (load<string>('lang', 'vi') === 'en' ? 'en' : 'vi'));
  const [unit, setUnit] = useState<Unit>(() => {
    const u = load<string>('unit', 'mm');
    return u in UNITS ? (u as Unit) : 'mm';
  });
  const [design, setDesign] = useState<Design>(() => newDesign('elbow90'));
  const [offsetInputMode, setOffsetInputMode] = useState<'xr' | 'angleA'>('xr');
  const [tab, setTab] = useState<Tab>('params');
  const [preset, setPreset] = useState<Preset>('iso');
  const [frame, setFrame] = useState(0);
  const [showDims, setShowDims] = useState(true);
  const [showHardDims, setShowHardDims] = useState(false);
  const [hideShell, setHideShell] = useState(false);
  const [notice, setNotice] = useState('');
  const [library, setLibrary] = useState<Saved[]>(() => {
    const v = load<unknown>('library', []);
    return Array.isArray(v) ? (v as Saved[]) : [];
  });
  const [boq, setBoq] = useState<BoqItem[]>(() => {
    const v = load<unknown>('boq', []);
    return Array.isArray(v) ? consolidateBoq(v as BoqItem[]) : [];
  });
  const [name, setName] = useState('');

  const t = translate(lang);
  useEffect(() => {
    document.documentElement.lang = lang;
    store('lang', lang);
  }, [lang]);
  useEffect(() => void store('unit', unit), [unit]);

  const fitting = getFitting(design.fitting)!;
  const ductFamily: 'rect' | 'round' = fitting.category === 'round' ? 'round' : 'rect';
  const familyFittings = useMemo(
    () => FITTINGS.filter((f) => (f.category === 'round' ? 'round' : 'rect') === ductFamily),
    [ductFamily],
  );
  const tapOutsideDiameter = design.params.D + (design.params.neck > 0 && design.params.ribCount > 0 ? 2 * (design.params.ribHeight ?? 0) : 0);
  const automaticThickness = lowPressureThickness(design.fitting, design.params);
  const effectiveDesign = { ...design, quantity: design.quantity ?? 1, includeExtras: design.includeExtras ?? false,
    flangeKgPerM: design.flangeKgPerM ?? 0, seamAllowanceMm: design.seamAllowanceMm ?? 0, seamLengthM: design.seamLengthM ?? 0,
    thickness: automaticThickness ?? design.thickness };
  const problem =
    fitting.validate(design.params) ??
    (design.thickness > 0 && design.density > 0 && design.flange >= 0 && design.flange <= 200 ? null : 'err.range');

  // Keep showing the last buildable shape while the input is invalid.
  const last = useRef<{ model: Model; design: Design } | null>(null);
  const current = useMemo(() => {
    if (!problem) last.current = { model: fitting.build(design.params), design: effectiveDesign };
    return last.current!;
  }, [design, fitting, problem]);
  const { model } = current;
  const displayModel = useMemo(
    () =>
      current.design.fitting === 'offsetS' && !showHardDims
        ? { ...model, dims: model.dims.filter((d) => !HARD_DIM_LABELS.has(d.label)) }
        : model,
    [current.design.fitting, model, showHardDims],
  );

  const factor = UNITS[unit];
  const dimText = (label: string, mm: number) => `${label} ${trim(mm / factor, 2)}`;
  const result = totals(current.design);
  const sqm = result.sheetArea;
  const kg = result.weight;
  const flange = current.design.flange;
  const noFlange = fitting.category === 'round' || design.fitting === 'plenum' || design.fitting === 'plenumCT14' || (design.fitting === 'tapRound' && design.params.flangeEnabled !== 1);

  const setParam = (key: string, v: number) => setDesign((d) => ({
    ...d,
    params: { ...d.params, [key]: v, ...(d.fitting === 'elbow90' && key === 'W' ? { R: v / 2 } : {}) },
  }));
  const tapAlignment = (value: number, limit: number) => {
    if (Math.abs(value) < 1e-7) return 'center';
    if (Math.abs(value + limit) < 1e-7) return 'start';
    if (Math.abs(value - limit) < 1e-7) return 'end';
    return 'custom';
  };
  const open = (d: Design) => {
    // Library entries saved before flanges existed have no flange width.
    const legacy = d.fitting === 'elbow90' || d.fitting === 'squareElbow' || d.fitting === 'silencer' || d.fitting === 'plenum' || d.fitting === 'tapRound' || d.fitting === 'offsetS';
    const priorTap: Record<string, number> =
      d.fitting === 'tapRound'
        ? { base: 0, neck: 0, ribCount: 0 }
        : d.fitting === 'squareElbow'
          ? { ...(d.params.dir === undefined ? { dir: 1 } : {}) }
          : d.fitting === 'silencer'
            ? {
                ...(typeof d.params.Wt === 'number' ? { W: d.params.Wt } : {}),
                ...(typeof d.params.Ht === 'number' ? { H: d.params.Ht } : {}),
              }
            : d.fitting === 'offsetS'
          ? {
              ...(d.params.W2 === undefined && typeof d.params.W === 'number' ? { W2: d.params.W } : {}),
              ...(d.params.H2 === undefined && typeof d.params.H === 'number' ? { H2: d.params.H } : {}),
              ...(d.params.Az === undefined && typeof d.params.S === 'number' ? { Az: d.params.S } : {}),
              ...(d.params.bendMode === undefined && d.params.S !== undefined ? { bendMode: 0 } : {}),
            }
          : {};
    const params = legacy ? { ...defaults(getFitting(d.fitting)!), ...priorTap, ...d.params } : d.params;
    const extras = newDesign(d.fitting);
    setDesign({ ...extras, ...d, params, quantity: Number.isInteger(d.quantity) && d.quantity > 0 ? d.quantity : 1, flange: Number.isFinite(d.flange) ? d.flange : DEFAULT_FLANGE });
    setOffsetInputMode('xr');
    setPreset('iso');
    setFrame((n) => n + 1);
  };
  const pick = (id: string) => {
    const nextDef = getFitting(id)!;
    if (id === 'straight' || id === 'rectCap') {
      const base = newDesign(id);
      open({ ...base, flangeType: 'tdc35', flange: FLANGE_SPECS.tdc35.widthMm, params: { ...base.params, L: id === 'straight' ? 1110 : 500 } });
      return;
    }
    if ((nextDef.category ?? 'rect') !== (fitting.category ?? 'rect') || id === 'roundSilencer' || design.fitting === 'roundSilencer') {
      open(newDesign(id));
      return;
    }
    open({ ...design, fitting: id, params: defaults(nextDef) });
  };
  const switchFamily = (fam: 'rect' | 'round') => {
    if (fam === ductFamily) return;
    open(newDesign(fam === 'round' ? 'roundStraight' : 'elbow90'));
  };

  const exportAs = (kind: 'dxf' | 'csv') => {
    const d = current.design;
    const file = `siscom-duct-${d.fitting}`;
    if (kind === 'dxf') download(`${file}.dxf`, toDxf(displayModel, d.flange), 'application/dxf');
    if (kind === 'csv') download(`${file}.csv`, toCsv(d, t(`f.${d.fitting}`)), 'text/csv');
  };

  const saveLibrary = (next: Saved[]) => {
    setLibrary(next);
    setNotice(store('library', next) ? '' : t('lib.off'));
  };
  const saveBoq = (next: BoqItem[]) => {
    setBoq(next);
    store('boq', next);
  };
  const addToBoq = () => {
    const item = createBoqItem(current.design);
    const next = mergeBoqItem(boq, item);
    saveBoq(next);
    setNotice(`${t('boq.added')}: ${item.spec} (+${item.quantity})`);
    setTimeout(() => setNotice((prev) => (prev.startsWith(t('boq.added')) ? '' : prev)), 3000);
  };
  const exportBoqExcel = () => {
    if (!boq.length) return;
    download(
      'bang-khoi-luong-ong-gio.xlsx',
      toBoqXlsx(boq),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  };
  const autoName = `${t(`f.${current.design.fitting}`)} ${fitting.params
    .slice(0, 2)
    .map((p) => trim(current.design.params[p.key] / factor, 2))
    .join('×')}`;
  const addToLibrary = () => {
    saveLibrary([{ id: Date.now().toString(36), name: name.trim() || autoName, design: current.design }, ...library]);
    setName('');
  };

  return (
    <>
      <header className="top">
        <div className="brand">
          <img src="./icon.svg" alt="" width="34" height="34" />
          <div>
            <strong>SISCOM Duct</strong>
            <span>{t('tagline')}</span>
          </div>
        </div>
        <div className="prefs">
          <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)} aria-label={t('unit')}>
            {Object.keys(UNITS).map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
          <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label="Language">
            <option value="vi">Tiếng Việt</option>
            <option value="en">English</option>
          </select>
        </div>
      </header>

      <main className="layout" data-tab={tab}>
        <section className="viewer card">
          <div className="viewer-bar">
            <div className="seg">
              {PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  className={p === preset ? 'on' : ''}
                  onClick={() => {
                    setPreset(p);
                    setFrame((n) => n + 1);
                  }}
                >
                  {t(`view.${p}`)}
                </button>
              ))}
            </div>
            <div className="viewer-checks">
              <label className="check">
                <input type="checkbox" aria-label={t('dims')} checked={showDims} onChange={(e) => setShowDims(e.target.checked)} />
                <span>{t('dims')}</span>
              </label>
              {design.fitting === 'offsetS' && showDims && (
                <label className="check">
                  <input type="checkbox" aria-label={t('z.showHardDims')} checked={showHardDims} onChange={(e) => setShowHardDims(e.target.checked)} />
                  <span>{t('z.showHardDims')}</span>
                </label>
              )}
              {((design.fitting === 'squareElbow' && design.params.vanes > 0) || design.fitting === 'silencer' || design.fitting === 'rectSilencer' || design.fitting === 'roundSilencer') && (
                <label className="check">
                  <input type="checkbox" aria-label={t('sq.hideShell')} checked={hideShell} onChange={(e) => setHideShell(e.target.checked)} />
                  <span>{t('sq.hideShell')}</span>
                </label>
              )}
            </div>
          </div>
          <Viewer3D
            model={displayModel}
            flange={flange}
            frameKey={`${current.design.fitting}:${frame}`}
            preset={preset}
            showDims={showDims}
            hideShell={(design.fitting === 'squareElbow' || design.fitting === 'silencer' || design.fitting === 'rectSilencer' || design.fitting === 'roundSilencer') && hideShell}
            dimText={dimText}
            failText={t('err.webgl')}
          />
          <p className="hint">{t('hint')}</p>
        </section>

        <nav className="tabs seg">
          {(['params', 'views', 'boq', 'library'] as Tab[]).map((id) => (
            <button
              key={id}
              type="button"
              className={`${id === tab ? 'on' : ''} tab-${id}`}
              onClick={() => setTab(id)}
            >
              {t(`tab.${id}`)}
              {id === 'boq' && boq.length > 0 ? ` (${boq.length})` : ''}
            </button>
          ))}
        </nav>

        <section className="panel card">
          {notice && (
            <p className="alert" role="alert">
              {notice}
            </p>
          )}
          {tab === 'boq' ? (
            <>
              <div className="row" style={{ marginTop: 0 }}>
                <h2>{t('tab.boq')} ({boq.length})</h2>
                {boq.length > 0 && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => window.confirm(t('boq.confirmClear')) && saveBoq([])}
                  >
                    {t('boq.clear')}
                  </button>
                )}
              </div>
              {boq.length === 0 ? (
                <p className="muted">{t('boq.empty')}</p>
              ) : (
                <>
                  <dl className="result">
                    <div>
                      <dt>{t('boq.totalArea')}</dt>
                      <dd>{boq.reduce((s, it) => s + it.quantity * it.areaPerPc, 0).toFixed(2)} <em>m²</em></dd>
                    </div>
                    <div>
                      <dt>{t('boq.totalWeight')}</dt>
                      <dd>{boq.reduce((s, it) => s + it.quantity * it.weightPerPc, 0).toFixed(2)} <em>kg</em></dd>
                    </div>
                    <div>
                      <dt>{t('boq.totalGasket')}</dt>
                      <dd>{boq.reduce((s, it) => s + it.quantity * it.gasketPerPc, 0).toFixed(2)} <em>m</em></dd>
                    </div>
                    <div>
                      <dt>{t('boq.totalCorners')}</dt>
                      <dd>{boq.reduce((s, it) => s + it.quantity * it.cornersPerPc, 0)} <em>{t('flange.pcs')}</em></dd>
                    </div>
                  </dl>
                  <div className="exports" style={{ marginBottom: 12 }}>
                    <button type="button" className="primary" onClick={exportBoqExcel}>
                      {t('boq.export')}
                    </button>
                  </div>
                  <ul className="boq-list">
                    {boq.map((item, idx) => (
                      <li key={item.id} className="boq-item">
                        <div className="boq-head">
                          <strong>#{idx + 1} · {item.code}</strong>
                          <span className="boq-mat">{item.material}</span>
                          <button type="button" className="ghost" onClick={() => saveBoq(boq.filter((x) => x.id !== item.id))}>
                            {t('lib.delete')}
                          </button>
                        </div>
                        <p className="boq-spec">{item.spec}</p>
                        <div className="boq-meta">
                          <label className="boq-qty">
                            <span>SL:</span>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={item.quantity}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isInteger(v) && v >= 1) {
                                  saveBoq(boq.map((x) => (x.id === item.id ? { ...x, quantity: v } : x)));
                                }
                              }}
                            />
                          </label>
                          <span>{(item.quantity * item.areaPerPc).toFixed(3)} m²</span>
                          <span>{(item.quantity * item.gasketPerPc).toFixed(2)} m gioăng</span>
                          <span>{item.quantity * item.cornersPerPc} ke</span>
                        </div>
                        <input
                          className="boq-note"
                          value={item.note}
                          placeholder={t('boq.note')}
                          aria-label={t('boq.note')}
                          onChange={(e) => saveBoq(boq.map((x) => (x.id === item.id ? { ...x, note: e.target.value } : x)))}
                        />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : tab === 'library' ? (
            <>
              <div className="save-row">
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder={autoName} aria-label={t('lib.name')} />
                <button type="button" className="primary" onClick={addToLibrary}>
                  {t('lib.save')}
                </button>
              </div>
              {library.length === 0 && <p className="muted">{t('lib.empty')}</p>}
              <ul className="library">
                {library.map((item) => (
                  <li key={item.id}>
                    <button type="button" className="open" onClick={() => open(item.design)}>
                      <strong>{item.name}</strong>
                      <span>{t(`f.${item.design.fitting}`)}</span>
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => window.confirm(t('lib.confirm')) && saveLibrary(library.filter((x) => x.id !== item.id))}
                    >
                      {t('lib.delete')}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <div className="seg" style={{ marginBottom: 12 }}>
                <button type="button" className={ductFamily === 'rect' ? 'on' : ''} onClick={() => switchFamily('rect')}>
                  {t('duct.rect')}
                </button>
                <button type="button" className={ductFamily === 'round' ? 'on' : ''} onClick={() => switchFamily('round')}>
                  {t('duct.round')}
                </button>
              </div>
              <h2>{t('fitting')}</h2>
              <FittingPicker value={design.fitting} items={familyFittings} label={t('fitting')} name={(id) => t(`f.${id}`)} onChange={pick} />

              <div className="row">
                <h2>{t('size')}</h2>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    const base = newDesign(design.fitting);
                    open(
                      design.fitting === 'straight' || design.fitting === 'rectCap'
                        ? { ...base, flangeType: 'tdc35', flange: FLANGE_SPECS.tdc35.widthMm, params: { ...base.params, L: design.fitting === 'straight' ? 1110 : 500 } }
                        : base,
                    );
                  }}
                >
                  {t('reset')}
                </button>
              </div>
              {problem && (
                <p className="alert" role="alert">
                  {t(problem)}
                </p>
              )}
              {design.fitting === 'tapRound' && <div className="tap-options">
                <label className="extras-check"><input type="checkbox" checked={design.params.baseEnabled === 1} onChange={(e) => setParam('baseEnabled', e.target.checked ? 1 : 0)} /><span>{t('tap.hasBase')}</span></label>
                <label className="extras-check"><input type="checkbox" checked={design.params.flangeEnabled === 1} onChange={(e) => setParam('flangeEnabled', e.target.checked ? 1 : 0)} /><span>{t('tap.hasFlange')}</span></label>
              </div>}
              {!['offsetS', 'squareElbow', 'silencer', 'roundSilencer', 'rectSilencer', 'plenumCT14'].includes(design.fitting) && <div className="grid">
                {fitting.params.filter((p) => (design.fitting !== 'tapRound' || (!['baseEnabled', 'flangeEnabled'].includes(p.key) && (p.key !== 'base' || design.params.baseEnabled === 1)))).map((p) => (
                  <Field
                    key={`${design.fitting}.${p.key}`}
                    label={t(p.label ?? `p.${p.key}`)}
                    value={design.params[p.key]}
                    factor={p.kind ? 1 : factor}
                    step={p.kind ? p.step : STEP[unit]}
                    suffix={p.kind === 'angle' ? '°' : p.kind === 'count' ? '' : unit}
                    min={design.fitting === 'tapRound' && p.key === 'offsetW' ? -Math.max(0, (design.params.W - tapOutsideDiameter) / 2) : design.fitting === 'tapRound' && p.key === 'offsetH' ? -Math.max(0, (design.params.H - tapOutsideDiameter) / 2) : p.min}
                    max={design.fitting === 'tapRound' && p.key === 'offsetW' ? Math.max(0, (design.params.W - tapOutsideDiameter) / 2) : design.fitting === 'tapRound' && p.key === 'offsetH' ? Math.max(0, (design.params.H - tapOutsideDiameter) / 2) : p.max}
                    errText={t('err.number')}
                    onChange={(v) => setParam(p.key, v)}
                  />
                ))}
              </div>}
              {design.fitting === 'squareElbow' && (() => {
                const p = design.params;
                const gap = p.vanes > 0 ? (p.H - p.vanes * p.vaneThickness) / (p.vanes + 1) : 0;
                return <>
                  <h3>{t('sq.section')}</h3>
                  <div className="grid">
                    <Field key="sq.W" label={t('p.W')} value={p.W} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('W', v)} />
                    <Field key="sq.H" label={t('p.H')} value={p.H} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('H', v)} />
                  </div>
                  <h3>{t('sq.geometry')}</h3>
                  <div className="grid">
                    <Field key="sq.angle" label={t('p.angle')} value={p.angle} factor={1} step={1} suffix="°" min={1} max={179} errText={t('err.number')} onChange={(v) => setParam('angle', v)} />
                    <label className="field"><span>{t('sq.dir')}</span><select style={{ width: '100%' }} value={p.dir} onChange={(e) => setParam('dir', Number(e.target.value))}>
                      <option value={0}>{t('sq.dirDown')}</option>
                      <option value={1}>{t('sq.dirUp')}</option>
                    </select></label>
                  </div>
                  <h3>{t('sq.straights')}</h3>
                  <div className="grid">
                    <Field key="sq.A" label={t('p.A')} value={p.A} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('A', v)} />
                    <Field key="sq.B" label={t('p.B')} value={p.B} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('B', v)} />
                  </div>
                  <p className="muted">{t('sq.straightsNote')}</p>
                  <h3>{t('sq.vanes')}</h3>
                  <div className="grid">
                    <Field
                      key="sq.vanes"
                      label={t('sq.vaneCount')}
                      value={p.vanes}
                      factor={1}
                      step={1}
                      suffix=""
                      min={0}
                      max={24}
                      errText={t('err.number')}
                      onChange={(v) => {
                        const next = Math.max(0, Math.min(24, Math.round(v)));
                        if (next === 0) setHideShell(false);
                        setParam('vanes', next);
                      }}
                    />
                    {p.vanes > 0 && (
                      <Field key="sq.vaneThickness" label={t('p.vaneThickness')} value={p.vaneThickness} factor={1} step={0.1} suffix="mm" min={0.1} max={20} errText={t('err.number')} onChange={(v) => setParam('vaneThickness', v)} />
                    )}
                  </div>
                  {p.vanes > 0 && <>
                    <div className="grid">
                      <Field key="sq.vaneSetbackA" label={t('p.vaneSetbackA')} value={p.vaneSetbackA} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('vaneSetbackA', v)} />
                      <Field key="sq.vaneSetbackB" label={t('p.vaneSetbackB')} value={p.vaneSetbackB} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('vaneSetbackB', v)} />
                    </div>
                    <p className="muted">{t('sq.vaneNote')} {t('sq.vaneGap')}: {trim(gap / factor, 2)} {unit}.</p>
                  </>}
                </>;
              })()}
              {design.fitting === 'silencer' && (() => {
                const p = design.params;
                const sol = solveSilencer(p);
                return <>
                  <h3>{t('sil.box')}</h3>
                  <div className="grid">
                    <Field key="sil.W" label={t('p.W')} value={p.W} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('W', v)} />
                    <Field key="sil.H" label={t('p.H')} value={p.H} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('H', v)} />
                    <Field key="sil.L" label={t('p.L')} value={p.L} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={20000} errText={t('err.number')} onChange={(v) => setParam('L', v)} />
                  </div>
                  <h3>{t('sil.baffles')}</h3>
                  <label className="field"><span>{t('sil.layout')}</span><select style={{ width: '100%' }} value={p.layout} onChange={(e) => setParam('layout', Number(e.target.value))}>
                    <option value={0}>{t('sil.layout0')}</option>
                    <option value={1}>{t('sil.layout1')}</option>
                    <option value={2}>{t('sil.layout2')}</option>
                  </select></label>
                  <div className="grid">
                    <Field key="sil.midCount" label={t(p.layout === 1 ? 'sil.totalCount' : 'sil.midCount')} value={p.midCount} factor={1} step={1} suffix="" min={0} max={20} errText={t('err.number')} onChange={(v) => setParam('midCount', Math.max(0, Math.min(20, Math.round(v))))} />
                    <Field key="sil.midThick" label={t('sil.midThick')} value={p.midThick} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('midThick', v)} />
                    <Field key="sil.baffleLen" label={t('sil.baffleLen')} value={p.baffleLen} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={20000} errText={t('err.number')} onChange={(v) => setParam('baffleLen', v)} />
                    <Field key="sil.baffleHeight" label={t('sil.baffleHeight')} value={p.baffleHeight} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('baffleHeight', v)} />
                    {p.layout !== 1 && <>
                      <Field key="sil.leftThick" label={t('sil.leftThick')} value={p.leftThick} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('leftThick', v)} />
                      <Field key="sil.rightThick" label={t('sil.rightThick')} value={p.rightThick} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('rightThick', v)} />
                    </>}
                    {p.layout === 0 && (
                      <Field key="sil.leftGap" label={t('sil.leftGap')} value={p.leftGap} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('leftGap', v)} />
                    )}
                  </div>
                  <p className="muted">{t('sil.baffleNote')}</p>
                  {sol && (
                    <p className="muted">
                      {t('sil.summary')}: {sol.baffles.length} · {t('sil.actualH')}: {trim(sol.actualH / factor, 1)} {unit} · {t('sil.gaps')}: {sol.gaps.map((g) => trim(g / factor, 1)).join(' / ')} {unit} · {t('sil.freeArea')}: {(sol.freeRatio * 100).toFixed(1)}%
                    </p>
                  )}
                  <h3>{t('sil.bevel')}</h3>
                  <div className="grid">
                    <label className="field"><span>{t('sil.bevelMode')}</span><select style={{ width: '100%' }} value={p.bevelMode} onChange={(e) => setParam('bevelMode', Number(e.target.value))}>
                      <option value={0}>{t('sil.bevel0')}</option>
                      <option value={1}>{t('sil.bevel1')}</option>
                      <option value={2}>{t('sil.bevel2')}</option>
                      <option value={3}>{t('sil.bevel3')}</option>
                    </select></label>
                    {p.bevelMode !== 3 && (
                      <Field key="sil.bevelAngle" label={t('sil.bevelAngle')} value={p.bevelAngle} factor={1} step={1} suffix="°" min={10} max={85} errText={t('err.number')} onChange={(v) => setParam('bevelAngle', v)} />
                    )}
                    <Field key="sil.setbackA" label={t('sil.setbackA')} value={p.setbackA} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('setbackA', v)} />
                    <Field key="sil.setbackB" label={t('sil.setbackB')} value={p.setbackB} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('setbackB', v)} />
                  </div>
                  <details className="hard-dims">
                    <summary>{t('sil.insulation')}</summary>
                    <div className="grid">
                      <Field key="sil.insTopBot" label={t('sil.insTopBot')} value={p.insTopBot} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={500} errText={t('err.number')} onChange={(v) => setParam('insTopBot', v)} />
                      <Field key="sil.insSides" label={t('sil.insSides')} value={p.insSides} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={500} errText={t('err.number')} onChange={(v) => setParam('insSides', v)} />
                      <Field key="sil.coreSheetThick" label={t('sil.coreSheetThick')} value={p.coreSheetThick} factor={1} step={0.1} suffix="mm" min={0.1} max={5} errText={t('err.number')} onChange={(v) => setParam('coreSheetThick', v)} />
                      <Field key="sil.coreDensity" label={t('sil.coreDensity')} value={p.coreDensity} factor={1} step={1} suffix="kg/m³" min={0} max={500} errText={t('err.number')} onChange={(v) => setParam('coreDensity', v)} />
                      <Field key="sil.insDensity" label={t('sil.insDensity')} value={p.insDensity} factor={1} step={1} suffix="kg/m³" min={0} max={500} errText={t('err.number')} onChange={(v) => setParam('insDensity', v)} />
                    </div>
                  </details>
                </>;
              })()}
              {design.fitting === 'roundSilencer' && (() => {
                const p = design.params;
                return <>
                  <div className="grid">
                    <Field key="rs.D" label={t('p.rsD')} value={p.D} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('D', v)} />
                    <Field key="rs.L" label={t('p.rsL')} value={p.L} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={20000} errText={t('err.number')} onChange={(v) => setParam('L', v)} />
                    <Field key="rs.collar" label={t('p.rsCollar')} value={p.collar} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={1000} errText={t('err.number')} onChange={(v) => setParam('collar', v)} />
                  </div>
                  <label className="extras-check">
                    <input type="checkbox" checked={p.hasPod === 1} onChange={(e) => setParam('hasPod', e.target.checked ? 1 : 0)} />
                    <span>{t('rs.hasPod')}</span>
                  </label>
                  <details className="hard-dims">
                    <summary>{t('rs.layers')}</summary>
                    <div className="grid">
                      <Field key="rs.perfThick" label={t('p.rsPerfThick')} value={p.perfThick} factor={1} step={0.1} suffix="mm" min={0.1} max={5} errText={t('err.number')} onChange={(v) => setParam('perfThick', v)} />
                      <Field key="rs.openRatio" label={t('p.rsOpenRatio')} value={p.openRatio} factor={1} step={1} suffix="%" min={0} max={80} errText={t('err.number')} onChange={(v) => setParam('openRatio', v)} />
                      <Field key="rs.woolThick" label={t('p.rsWoolThick')} value={p.woolThick} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={500} errText={t('err.number')} onChange={(v) => setParam('woolThick', v)} />
                      <Field key="rs.woolDensity" label={t('p.rsWoolDensity')} value={p.woolDensity} factor={1} step={1} suffix="kg/m³" min={0} max={500} errText={t('err.number')} onChange={(v) => setParam('woolDensity', v)} />
                    </div>
                  </details>
                </>;
              })()}
              {design.fitting === 'angleElbow' && <p className="muted">{t('angleElbow.note')}</p>}
              {design.fitting === 'reducer' && (() => {
                const p = design.params;
                const limW = (p.W1 - p.W2) / 2;
                const limH = (p.H1 - p.H2) / 2;
                return <>
                  <div className="row" style={{ marginTop: 10 }}>
                    <button type="button" className="ghost" onClick={() => setDesign((d) => ({ ...d, params: { ...d.params, offsetW: 0, offsetH: 0 } }))}>{t('tap.centerBoth')}</button>
                    <button type="button" className="ghost" onClick={() => setDesign((d) => ({ ...d, params: { ...d.params, offsetW: -limW, offsetH: -limH } }))}>{t('red.cornerLeftBot')}</button>
                  </div>
                </>;
              })()}
              {design.fitting === 'rectSilencer' && (() => {
                const p = design.params;
                return <>
                  <div className="grid">
                    <Field key="rects.W" label={t('p.W')} value={p.W} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('W', v)} />
                    <Field key="rects.H" label={t('p.H')} value={p.H} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('H', v)} />
                    <Field key="rects.L" label={t('p.L')} value={p.L} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={20000} errText={t('err.number')} onChange={(v) => setParam('L', v)} />
                  </div>
                  <details className="hard-dims">
                    <summary>{t('rs.layers')}</summary>
                    <div className="grid">
                      <Field key="rects.perfThick" label={t('p.rsPerfThick')} value={p.perfThick} factor={1} step={0.1} suffix="mm" min={0.1} max={5} errText={t('err.number')} onChange={(v) => setParam('perfThick', v)} />
                      <Field key="rects.openRatio" label={t('p.rsOpenRatio')} value={p.openRatio} factor={1} step={1} suffix="%" min={0} max={80} errText={t('err.number')} onChange={(v) => setParam('openRatio', v)} />
                      <Field key="rects.woolThick" label={t('p.rsWoolThick')} value={p.woolThick} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={500} errText={t('err.number')} onChange={(v) => setParam('woolThick', v)} />
                      <Field key="rects.woolDensity" label={t('p.rsWoolDensity')} value={p.woolDensity} factor={1} step={1} suffix="kg/m³" min={0} max={500} errText={t('err.number')} onChange={(v) => setParam('woolDensity', v)} />
                    </div>
                  </details>
                </>;
              })()}
              {design.fitting === 'plenumCT14' && (() => {
                const p = design.params;
                return <>
                  <div className="grid">
                    <Field key="ct.W" label={t('p.ctW')} value={p.W} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('W', v)} />
                    <Field key="ct.H" label={t('p.ctH')} value={p.H} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('H', v)} />
                    <Field key="ct.W2" label={t('p.ctW2')} value={p.W2} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('W2', v)} />
                    <Field key="ct.H2" label={t('p.ctH2')} value={p.H2} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('H2', v)} />
                    <Field key="ct.offsetY" label={t('p.ctOffsetY')} value={p.offsetY} factor={factor} step={STEP[unit]} suffix={unit} min={-2000} max={2000} errText={t('err.number')} onChange={(v) => setParam('offsetY', v)} />
                    <Field key="ct.L" label={t('p.ctL')} value={p.L} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('L', v)} />
                    <Field key="ct.collarA" label={t('p.ctCollarA')} value={p.collarA} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={500} errText={t('err.number')} onChange={(v) => setParam('collarA', v)} />
                    <Field key="ct.collarB" label={t('p.ctCollarB')} value={p.collarB} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={500} errText={t('err.number')} onChange={(v) => setParam('collarB', v)} />
                  </div>
                  <label className="extras-check">
                    <input type="checkbox" checked={p.collarOn === 1} onChange={(e) => setParam('collarOn', e.target.checked ? 1 : 0)} />
                    <span>{t('ct.collarOn')}</span>
                  </label>
                  {p.collarOn === 1 && (
                    <div className="grid">
                      <label className="field"><span>{t('ct.face')}</span><select style={{ width: '100%' }} value={p.collarFace} onChange={(e) => setParam('collarFace', Number(e.target.value))}>
                        <option value={0}>{t('ct.face0')}</option>
                        <option value={1}>{t('ct.face1')}</option>
                        <option value={2}>{t('ct.face2')}</option>
                        <option value={3}>{t('ct.face3')}</option>
                      </select></label>
                      <Field key="ct.collarD" label={t('p.D')} value={p.collarD} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={2000} errText={t('err.number')} onChange={(v) => setParam('collarD', v)} />
                      <Field key="ct.collarK" label={t('p.C')} value={p.collarK} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={1000} errText={t('err.number')} onChange={(v) => setParam('collarK', v)} />
                      <Field key="ct.collarU" label={t('p.ctU')} value={p.collarU} factor={factor} step={STEP[unit]} suffix={unit} min={-2000} max={2000} errText={t('err.number')} onChange={(v) => setParam('collarU', v)} />
                      <Field key="ct.collarZ" label={t('p.ctZ')} value={p.collarZ} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('collarZ', v)} />
                    </div>
                  )}
                </>;
              })()}
              {design.fitting === 'plenum' && <p className="muted">{t('plenum.ellipse')}</p>}
              {design.fitting === 'tapRound' && <>
                <h2>{t('tap.alignment')}</h2>
                <button type="button" onClick={() => setDesign((d) => ({ ...d, params: { ...d.params, offsetW: 0, offsetH: 0 } }))}>{t('tap.centerBoth')}</button>
                <div className="grid">
                  {(['offsetW', 'offsetH'] as const).map((key) => {
                    const limit = Math.max(0, ((key === 'offsetW' ? design.params.W : design.params.H) - tapOutsideDiameter) / 2);
                    return <label className="field" key={key}>
                      <span>{t(key === 'offsetW' ? 'tap.alignWidth' : 'tap.alignHeight')}</span>
                      <select style={{ width: '100%' }} value={tapAlignment(design.params[key], limit)} onChange={(e) => {
                        const v = e.target.value;
                        if (v !== 'custom') setParam(key, v === 'start' ? -limit : v === 'end' ? limit : 0);
                      }}>
                        <option value="center">{t('tap.center')}</option>
                        <option value="start">{t(key === 'offsetW' ? 'tap.left' : 'tap.bottom')}</option>
                        <option value="end">{t(key === 'offsetW' ? 'tap.right' : 'tap.top')}</option>
                        <option value="custom" disabled>{t('tap.custom')}</option>
                      </select>
                    </label>;
                  })}
                </div>
                <p className="muted">{t('tap.offsetNote')}</p>
                <p className="muted">{t('tap.ribNote')}</p>
              </>}
              {design.fitting === 'offsetS' && (() => {
                const p = design.params;
                const ay = p.Az + (p.H - p.H2) / 2;
                const sol = solveOffsetS({ W: p.W, H: p.H, W2: p.W2, H2: p.H2, L: p.L, R: p.R, Az: p.Az, bendMode: p.bendMode });
                const isMitred = p.bendMode === 0;
                const useAngleA = isMitred && offsetInputMode === 'angleA';
                const hardKeys: { key: OffsetSDimKey; label: string }[] = [
                  { key: 'T1', label: 'z.t1' },
                  { key: 'B1', label: 'z.b1' },
                  { key: 'T2', label: 'z.t2' },
                  { key: 'B2', label: 'z.b2' },
                  { key: 'T3', label: 'z.t3' },
                  { key: 'B3', label: 'z.b3' },
                ];
                const onEditHard = (key: OffsetSDimKey, nextVal: number) => {
                  const nextL = solveOffsetSLFromDim({ W: p.W, H: p.H, W2: p.W2, H2: p.H2, R: p.R, Az: p.Az, bendMode: p.bendMode }, key, nextVal);
                  if (nextL !== null) setParam('L', nextL);
                };
                const onEditAngleA = (nextAngle: number, nextA: number) => {
                  const solved = solveOffsetSFromAngleA({ W: p.W, H: p.H, W2: p.W2, H2: p.H2, Az: p.Az }, nextAngle, nextA);
                  if (solved) setDesign((d) => ({ ...d, params: { ...d.params, L: solved.L, R: solved.R } }));
                };
                return <>
                  <h3>{t('z.mouthA')}</h3>
                  <div className="grid">
                    <Field key="offsetS.W" label={t('p.zWA')} value={p.W} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('W', v)} />
                    <Field key="offsetS.H" label={t('p.zHA')} value={p.H} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('H', v)} />
                  </div>
                  <h3>{t('z.mouthB')}</h3>
                  <div className="grid">
                    <Field key="offsetS.W2" label={t('p.zWB')} value={p.W2} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('W2', v)} />
                    <Field key="offsetS.H2" label={t('p.zHB')} value={p.H2} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={5000} errText={t('err.number')} onChange={(v) => setParam('H2', v)} />
                  </div>
                  <h3>{t('z.geometry')}</h3>
                  <div className="grid">
                    <label className="field"><span>{t('z.mode')}</span><select style={{ width: '100%' }} value={p.bendMode} onChange={(e) => {
                      const nextMode = Number(e.target.value);
                      if (nextMode === 1) setOffsetInputMode('xr');
                      setParam('bendMode', nextMode);
                    }}>
                      <option value={1}>{t('z.rounded')}</option>
                      <option value={0}>{t('z.mitred')}</option>
                    </select></label>
                    {isMitred && <label className="field"><span>{t('z.inputMode')}</span><select style={{ width: '100%' }} value={offsetInputMode} onChange={(e) => setOffsetInputMode(e.target.value as 'xr' | 'angleA')}>
                      <option value="xr">{t('z.inputXR')}</option>
                      <option value="angleA">{t('z.inputAngleA')}</option>
                    </select></label>}
                  </div>
                  {useAngleA ? (
                    <>
                      <div className="grid">
                        <Field key="offsetS.angle" label={t('p.zAngleInput')} value={sol?.angle ?? 0} factor={1} step={1} suffix="°" min={0.1} max={89} errText={t('err.number')} onChange={(v) => onEditAngleA(v, sol?.centerlineA ?? 0)} />
                        <Field key="offsetS.straightA" label={t('p.zStraightA')} value={sol?.centerlineA ?? 0} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => onEditAngleA(sol?.angle ?? 15, v)} />
                        <label className="field"><span>{t('p.zLength')}</span><div className="input"><input value={trim(p.L / factor, 2)} readOnly aria-label={t('p.zLength')} /><em>{unit}</em></div></label>
                        <label className="field"><span>{t('p.zRadiusMitre')}</span><div className="input"><input value={trim(p.R / factor, 2)} readOnly aria-label={t('p.zRadiusMitre')} /><em>{unit}</em></div></label>
                      </div>
                      <p className="muted">{t('z.angleANote')}</p>
                    </>
                  ) : (
                    <div className="grid">
                      <Field key="offsetS.L" label={t('p.zLength')} value={p.L} factor={factor} step={STEP[unit]} suffix={unit} min={1} max={20000} errText={t('err.number')} onChange={(v) => setParam('L', v)} />
                      <Field key="offsetS.R" label={t(isMitred ? 'p.zRadiusMitre' : 'p.zRadius')} value={p.R} factor={factor} step={STEP[unit]} suffix={unit} min={0} max={5000} errText={t('err.number')} onChange={(v) => setParam('R', v)} />
                    </div>
                  )}
                  <div className="grid">
                    <Field key="offsetS.Ay" label={t('p.zAy')} value={ay} factor={factor} step={STEP[unit]} suffix={unit} min={-5000} max={5000} errText={t('err.number')} onChange={(nextAy) => {
                      setDesign((d) => ({ ...d, params: { ...d.params, H2: d.params.H + 2 * (d.params.Az - nextAy) } }));
                    }} />
                    <Field key="offsetS.Az" label={t('p.zAz')} value={p.Az} factor={factor} step={STEP[unit]} suffix={unit} min={-5000} max={5000} errText={t('err.number')} onChange={(nextAz) => {
                      setDesign((d) => {
                        const curAy = d.params.Az + (d.params.H - d.params.H2) / 2;
                        return { ...d, params: { ...d.params, Az: nextAz, H2: d.params.H + 2 * (nextAz - curAy) } };
                      });
                    }} />
                  </div>
                  <p className="muted">{t('z.offsetNote')}</p>
                  <details className="hard-dims">
                    <summary>{t('z.hardDims')}</summary>
                    <div className="grid">
                      {hardKeys.map(({ key, label }) =>
                        useAngleA || !sol ? (
                          <label className="field" key={`offsetS.${key}`}>
                            <span>{t(label)}</span>
                            <div className="input"><input value={sol ? trim(sol[key] / factor, 4) : '—'} readOnly aria-label={t(label)} /><em>{unit}</em></div>
                          </label>
                        ) : (
                          <Field
                            key={`offsetS.${key}`}
                            label={t(label)}
                            value={sol[key]}
                            factor={factor}
                            step={STEP[unit]}
                            suffix={unit}
                            min={0}
                            max={20000}
                            errText={t('err.number')}
                            onChange={(v) => onEditHard(key, v)}
                          />
                        ),
                      )}
                    </div>
                    {!useAngleA && <p className="muted">{t('z.hardNote')}</p>}
                  </details>
                  {sol && (
                    <p className="muted">
                      {t('z.angle')}: {sol.angle.toFixed(2)}° · {t('z.centerline')}: {trim(sol.centerlineLength / factor, 2)} {unit} ·{' '}
                      {isMitred ? `${t('z.hc')}: ${trim(sol.Hc / factor, 2)} ${unit}` : `${t('z.midStraight')}: ${trim(sol.straight / factor, 2)} ${unit}`}
                    </p>
                  )}
                </>;
              })()}

              <h2>{t('result')}</h2>
              <div className="boq-actions">
                <label className="field quantity-field">
                  <span>{t('quantity')}</span>
                  <div className="input"><input type="number" min="1" step="1" value={design.quantity ?? 1} onChange={(e) => {
                    const value = Number(e.target.value);
                    if (Number.isInteger(value) && value >= 1) setDesign((d) => ({ ...d, quantity: value }));
                  }} /></div>
                </label>
                <button type="button" className="primary boq-add-btn" onClick={addToBoq}>
                  {t('boq.add')}
                  {boq.length > 0 ? ` (${boq.length})` : ''}
                </button>
              </div>
              {boq.length > 0 && (
                <div className="exports" style={{ marginTop: 8 }}>
                  <button type="button" onClick={exportBoqExcel}>
                    {t('boq.export')} ({boq.length})
                  </button>
                  <button type="button" className="ghost" onClick={() => setTab('boq')}>
                    {t('tab.boq')} →
                  </button>
                </div>
              )}
              <label className="extras-check">
                <input type="checkbox" checked={design.includeExtras ?? false} onChange={(e) => setDesign((d) => ({ ...d, includeExtras: e.target.checked }))} />
                <span>{t(noFlange ? 'extras.includeSeams' : 'extras.include')}</span>
              </label>
              {design.includeExtras && <>
                <div className="grid">
                  <Field label={t('extras.seamWidth')} value={design.seamAllowanceMm ?? 0} factor={1} step={1} suffix="mm" min={0} max={1000} errText={t('err.number')} onChange={(v) => setDesign((d) => ({ ...d, seamAllowanceMm: v }))} />
                  <Field label={t('extras.seamLength')} value={design.seamLengthM ?? 0} factor={1} step={0.1} suffix="m" min={0} max={100000} errText={t('err.number')} onChange={(v) => setDesign((d) => ({ ...d, seamLengthM: v }))} />
                </div>
                <p className="muted">{t(noFlange ? 'extras.seamsNote' : 'extras.note')}</p>
              </>}
              <dl className="result">
                <div>
                  <dt>{t('area')}</dt>
                  <dd>
                    {sqm.toFixed(3)} <em>m²</em>
                  </dd>
                </div>
                <div>
                  <dt>{t('weight')}</dt>
                  <dd>
                    {kg.toFixed(2)} <em>kg</em>
                  </dd>
                </div>
                {design.includeExtras && result.flangeArea > 0 && <div><dt>{t('extras.flangeArea')}</dt><dd>{result.flangeArea.toFixed(3)} <em>m²</em></dd></div>}
                {design.includeExtras && result.flangeSteelWeight > 0 && <div><dt>{t('flange.steelWeight')}</dt><dd>{result.flangeSteelWeight.toFixed(2)} <em>kg</em></dd></div>}
                {flange > 0 && flangeLength(model) > 0 && (
                  <div className="wide">
                    <dt>{t('flange.length')}</dt>
                    <dd>
                      {(flangeLength(model) * current.design.quantity / 1e3).toFixed(2)} <em>m</em>
                    </dd>
                  </div>
                )}
                {result.flangeCorners > 0 && (
                  <div>
                    <dt>{t('flange.corners')}</dt>
                    <dd>{result.flangeCorners} <em>{t('flange.pcs')}</em></dd>
                  </div>
                )}
                {result.flangeCleats > 0 && (
                  <div>
                    <dt>{t('flange.cleats')}</dt>
                    <dd>{result.flangeCleats} <em>{t('flange.pcs')}</em></dd>
                  </div>
                )}
              </dl>
              <p className="muted">{t(noFlange ? (design.includeExtras ? 'extras.seamsResult' : 'extras.noFlange') : (design.includeExtras ? 'extras.resultNote' : 'note'))}</p>

              <h2>{t('export')}</h2>
              <div className="exports">
                <button type="button" className="primary" onClick={() => exportAs('dxf')}>
                  {t('ex.dxf')}
                </button>
                <button type="button" onClick={() => exportAs('csv')}>
                  {t('ex.csv')}
                </button>
              </div>

              <h2>{t('material')}</h2>
              <div className="grid">
                {automaticThickness !== null ? <label className="field">
                  <span>{t('thickness')}</span>
                  <div className="input"><input value={trim(automaticThickness)} readOnly aria-label={t('thickness')} /><em>mm</em></div>
                </label> : <Field
                  label={t('thickness')}
                  value={design.thickness}
                  factor={1}
                  step={0.1}
                  suffix="mm"
                  min={0.01}
                  max={50}
                  errText={t('err.number')}
                  onChange={(v) => setDesign((d) => ({ ...d, thickness: v }))}
                />}
                <Field
                  label={t('density')}
                  value={design.density}
                  factor={1}
                  step={10}
                  suffix="kg/m³"
                  min={1}
                  max={30000}
                  errText={t('err.number')}
                  onChange={(v) => setDesign((d) => ({ ...d, density: v }))}
                />
                {!noFlange && (() => {
                  const fType: FlangeType = design.flange <= 0 ? 'none' : design.flangeType ?? 'flat';
                  return <>
                    <label className="field">
                      <span>{t('flange.type')}</span>
                      <select
                        style={{ width: '100%' }}
                        value={fType}
                        onChange={(e) => {
                          const next = e.target.value as FlangeType;
                          const spec = FLANGE_SPECS[next];
                          const isNextTdc = next === 'tdc35' || next === 'tdc30';
                          setDesign((d) => {
                            const nextParams =
                              d.fitting === 'straight'
                                ? {
                                    ...d.params,
                                    ...(isNextTdc && d.params.L === 1000 ? { L: 1110 } : !isNextTdc && d.params.L === 1110 ? { L: 1000 } : {}),
                                  }
                                : d.params;
                            return {
                              ...d,
                              params: nextParams,
                              flangeType: next,
                              flange: next === 'flat' ? (d.flange > 0 ? d.flange : DEFAULT_FLANGE) : spec.widthMm,
                            };
                          });
                        }}
                      >
                        <option value="flat">{t('flange.flat')}</option>
                        <option value="tdc35">{t('flange.tdc35')}</option>
                        <option value="tdc30">{t('flange.tdc30')}</option>
                        <option value="tdf">{t('flange.tdf')}</option>
                        <option value="v30">{t('flange.v30')}</option>
                        <option value="v40">{t('flange.v40')}</option>
                        <option value="v50">{t('flange.v50')}</option>
                        <option value="none">{t('flange.none')}</option>
                      </select>
                    </label>
                    {fType === 'flat' && (
                      <Field
                        label={t('flange')}
                        value={design.flange}
                        factor={1}
                        step={5}
                        suffix="mm"
                        min={0}
                        max={200}
                        errText={t('err.number')}
                        onChange={(v) => setDesign((d) => ({ ...d, flange: v, flangeType: v === 0 ? 'none' : 'flat' }))}
                      />
                    )}
                  </>;
                })()}
              </div>
              <p className="muted">{automaticThickness !== null ? t('thickness.auto') : t('thickness.manual')}</p>
              {!noFlange && <p className="muted">{t('flange.note')}</p>}

            </>
          )}
        </section>

        <section className="views">
          <Views2D model={displayModel} flange={flange} title={(id) => t(`view.${id}`)} dimText={dimText} />
        </section>
      </main>
    </>
  );
}
