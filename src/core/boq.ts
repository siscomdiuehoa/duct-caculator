import { getFitting, solveOffsetS } from './fittings';
import { totals, type Design, type FlangeType } from './io';

export interface BoqItem {
  id: string;
  code: string;
  spec: string;
  material: string;
  unit: string;
  quantity: number;
  areaPerPc: number;
  gasketPerPc: number;
  cornersPerPc: number;
  weightPerPc: number;
  note: string;
}

const trim = (v: number, digits = 2) => String(+v.toFixed(digits));

const CODE_VI: Record<string, string> = {
  straight: 'Ống',
  rectCap: 'Bịt đầu',
  offsetS: 'Z',
  elbow90: 'Cút',
  reducer: 'Côn',
  squareElbow: 'Co vuông',
  angleElbow: 'Co góc',
  tapRound: 'Chân rẽ vuông-tròn',
  tapRect: 'Chân rẽ vuông-vuông',
  silencer: 'Hộp tiêu âm vách',
  rectSilencer: 'Ống tiêu âm',
  plenum: 'Hộp gió',
  plenumCT14: 'Hộp gió CT14',
  fcuBox: 'Hộp FCU',
  tee: 'Tê',
  bullhead: 'Tê cong',
  cross3: 'Chữ thập 3 miệng',
  cross90: 'Chuyển hướng 90°',
  roundStraight: 'Ống tròn',
  roundElbow: 'Co tròn',
  roundReducer: 'Côn tròn',
  roundCoupling: 'Măng sông tròn',
  roundCap: 'Bịt đầu tròn',
  roundTee: 'Tê tròn',
  roundSilencer: 'Tiêu âm tròn',
};

function flangeLabel(d: Design): string {
  const f = getFitting(d.fitting);
  if (f?.category === 'round' || d.fitting === 'plenum' || d.fitting === 'plenumCT14') return '';
  if (d.fitting === 'tapRound' && d.params.flangeEnabled !== 1) return '';
  const ft: FlangeType = d.flange <= 0 ? 'none' : d.flangeType ?? 'flat';
  if (ft === 'none') return 'không bích';
  if (ft === 'tdc35') return 'bích TDC 35';
  if (ft === 'tdc30') return 'bích TDC 30';
  if (ft === 'tdf') return 'bích TDF';
  if (ft === 'v30') return 'bích V30x3';
  if (ft === 'v40') return 'bích V40x4';
  if (ft === 'v50') return 'bích V50x5';
  return `bích ${trim(d.flange)}`;
}

/** Builds a concise Vietnamese technical specification string matching the workshop BOQ sheet. */
export function formatSpec(d: Design): { code: string; spec: string; material: string } {
  const p = d.params;
  const fl = flangeLabel(d);
  const tail = fl ? `, ${fl}` : '';
  const isInox = Math.abs(d.density - 7930) < 30;
  const material = isInox ? `Inox 304-${trim(d.thickness)}` : `Z08-${trim(d.thickness)}`;

  let code = CODE_VI[d.fitting] ?? d.fitting;
  let spec = '';

  switch (d.fitting) {
    case 'straight':
      spec = `Ống KT: ${trim(p.W)}x${trim(p.H)}, L${trim(p.L)}${tail}`;
      break;
    case 'rectCap':
      spec = `Ống KT: ${trim(p.W)}x${trim(p.H)}, L${trim(p.L)}${fl ? `, 1 đầu ${fl}` : ''}, 1 đầu bịt`;
      break;
    case 'elbow90':
      spec = `Cút ${trim(p.angle ?? 90)} độ KT: ${trim(p.W)}x${trim(p.H)}, R${trim(p.R)}${p.A || p.B ? `, A${trim(p.A)}/B${trim(p.B)}` : ''}${tail}`;
      break;
    case 'squareElbow':
      spec = `Co vuông ${trim(p.angle ?? 90)} độ KT: ${trim(p.W)}x${trim(p.H)}, A${trim(p.A)}/B${trim(p.B)}${p.vanes > 0 ? `, ${p.vanes} cánh` : ''}${tail}`;
      break;
    case 'angleElbow':
      spec = `Co góc ${trim(p.angle ?? 45)} độ KT: ${trim(p.W)}x${trim(p.H)}${p.A || p.B ? `, A${trim(p.A)}/B${trim(p.B)}` : ''}${tail}`;
      break;
    case 'reducer': {
      const eccentric = Math.abs(p.offsetW ?? 0) > 1e-6 || Math.abs(p.offsetH ?? 0) > 1e-6;
      code = eccentric ? 'Côn lệch tâm' : 'Côn cân đều';
      spec = `${code} KT: ${trim(p.W1)}x${trim(p.H1)}/${trim(p.W2)}x${trim(p.H2)}, L${trim(p.L)}${tail}`;
      break;
    }
    case 'offsetS': {
      const sol = solveOffsetS({ W: p.W, H: p.H, W2: p.W2, H2: p.H2, L: p.L, R: p.R, Az: p.Az, bendMode: p.bendMode });
      const mode = p.bendMode === 1 ? 'bo cong' : 'gấp khúc';
      spec = `Z ${mode} KT: ${trim(p.W)}x${trim(p.H)}/${trim(p.W2)}x${trim(p.H2)}, L${trim(p.L)}, Ay${trim(sol?.Ay ?? p.Az)}, Az${trim(p.Az)}, R${trim(p.R)}${tail}`;
      break;
    }
    case 'tapRound':
      spec = `Chân rẽ vuông-tròn KT: ${trim(p.W)}x${trim(p.H)}/Ø${trim(p.D)}, L${trim(p.L)}${tail}`;
      break;
    case 'tapRect':
      spec = `Chân rẽ KT: ${trim(p.W + p.E)}x${trim(p.H)}/${trim(p.W)}x${trim(p.H)}, L${trim(p.L)}${tail}`;
      break;
    case 'silencer':
      spec = `Hộp tiêu âm vách KT: ${trim(p.W)}x${trim(p.H)}, L${trim(p.L)}${tail}`;
      break;
    case 'rectSilencer':
      spec = `Ống tiêu âm chữ nhật KT: ${trim(p.W)}x${trim(p.H)}, L${trim(p.L)}, bông ${trim(p.woolThick)}${tail}`;
      break;
    case 'plenum':
      spec = `Hộp gió KT: ${trim(p.W)}x${trim(p.L)}x${trim(p.H)}, cổ Ø${trim(p.D)}`;
      break;
    case 'plenumCT14':
      spec = `Hộp gió thu lệch CT14 KT: ${trim(p.W)}x${trim(p.H)}/${trim(p.W2)}x${trim(p.H2)}, Z${trim(p.L + p.collarA + p.collarB)}${p.collarOn ? `, cổ Ø${trim(p.collarD)}` : ''}`;
      break;
    case 'fcuBox':
      spec = `Hộp FCU KT: ${trim(p.W)}x${trim(p.L)}x${trim(p.H)}, ${p.n} cổ Ø${trim(p.D)}${tail}`;
      break;
    case 'tee':
      spec = `Tê KT: ${trim(p.W)}x${trim(p.H)}, L${trim(p.L)}, nhánh ${trim(p.Wb)}x${trim(p.Lb)}${tail}`;
      break;
    case 'bullhead':
      spec = `Tê cong hai nhánh KT: ${trim(p.W1)}/${trim(p.W2)}x${trim(p.H)}, R${trim(p.R)}${tail}`;
      break;
    case 'cross3':
      spec = `Chữ thập 3 miệng KT: A${trim(p.W1)}/B${trim(p.W2)}/C${trim(p.W3)}x${trim(p.H)}, L${trim(p.L)}, R${trim(p.R)}${tail}`;
      break;
    case 'cross90':
      spec = `Chuyển hướng 90° KT: ${trim(p.W1)}/${trim(p.W2)}/${trim(p.W3)}x${trim(p.H)}, L${trim(p.L)}, R${trim(p.R)}${tail}`;
      break;
    case 'roundStraight':
      spec = `Ống tròn KT: Ø${trim(p.D)}, L${trim(p.L)}`;
      break;
    case 'roundElbow':
      spec = `Co tròn ${trim(p.angle ?? 90)} độ KT: Ø${trim(p.D)}, R${trim(p.R)}, ${p.segments} đốt`;
      break;
    case 'roundReducer':
      spec = `Côn thu tròn KT: Ø${trim(p.D1)}/Ø${trim(p.D2)}, L${trim(p.L)}`;
      break;
    case 'roundCoupling':
      spec = `Măng sông tròn KT: Ø${trim(p.D)}, L${trim(p.L)}`;
      break;
    case 'roundCap':
      spec = `Nắp bịt tròn KT: Ø${trim(p.D)}, sâu ${trim(p.L)}`;
      break;
    case 'roundTee':
      spec = `Tê tròn 90° KT: Ø${trim(p.D)}/Ø${trim(p.Db)}, L${trim(p.L)}, Hb${trim(p.Hb)}`;
      break;
    case 'roundSilencer':
      spec = `Tiêu âm ống tròn KT: Ø${trim(p.D)}, L${trim(p.L)}, bông ${trim(p.woolThick)}${p.hasPod ? ', có lõi giữa' : ''}`;
      break;
    default:
      spec = `${code} ${Object.entries(p).map(([k, v]) => `${k}${trim(v)}`).join(' ')}${tail}`;
  }

  return { code, spec, material };
}

export function createBoqItem(d: Design): BoqItem {
  const single = totals({ ...d, quantity: 1 });
  const { code, spec, material } = formatSpec(d);
  const noteParts: string[] = [`${single.weight.toFixed(2)} kg/cái`];
  if (single.flangeCleats > 0) noteParts.push(`${single.flangeCleats} kẹp/cái`);
  if (single.flangeSteelWeight > 0) noteParts.push(`thép bích ${single.flangeSteelWeight.toFixed(2)} kg/cái`);
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    code,
    spec,
    material,
    unit: 'Cái',
    quantity: d.quantity ?? 1,
    areaPerPc: +single.sheetArea.toFixed(4),
    gasketPerPc: +single.gasketLength.toFixed(3),
    cornersPerPc: single.flangeCorners,
    weightPerPc: +single.weight.toFixed(3),
    note: noteParts.join(' · '),
  };
}

// ---------------------------------------------------------------------------
// Minimal zero-dependency OpenXML (.xlsx) writer matching the template columns:
// STT | mã SP | Quy cách | Vật liệu | Đơn vị tính | Khối lượng | m2/cái | tổng m2 | Tổng chiều dài gioăng | Ke góc | Ghi chú
// ---------------------------------------------------------------------------

const escXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStore(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nb = enc.encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nb.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nb.length, true);
    local.set(nb, 30);
    local.set(data, 30 + nb.length);
    locals.push(local);

    const central = new Uint8Array(46 + nb.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nb.length, true);
    cv.setUint32(42, offset, true);
    central.set(nb, 46);
    centrals.push(central);

    offset += local.length;
  }

  const centralSize = centrals.reduce((s, b) => s + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let pos = 0;
  for (const b of locals) {
    out.set(b, pos);
    pos += b.length;
  }
  for (const b of centrals) {
    out.set(b, pos);
    pos += b.length;
  }
  out.set(eocd, pos);
  return out;
}

const sameBoqItem = (a: BoqItem, b: BoqItem) =>
  a.code === b.code &&
  a.spec === b.spec &&
  a.material === b.material &&
  a.unit === b.unit &&
  Math.abs(a.areaPerPc - b.areaPerPc) < 1e-4 &&
  Math.abs(a.gasketPerPc - b.gasketPerPc) < 1e-3 &&
  a.cornersPerPc === b.cornersPerPc;

/** Merges an item into an existing BOQ list by summing quantity when an identical fitting already exists. */
export function mergeBoqItem(list: BoqItem[], next: BoqItem): BoqItem[] {
  const idx = list.findIndex((it) => sameBoqItem(it, next));
  if (idx === -1) return [...list, next];
  return list.map((it, i) => (i === idx ? { ...it, quantity: it.quantity + next.quantity } : it));
}

/** Consolidates any duplicate rows in a BOQ list into summed quantities. */
export function consolidateBoq(list: BoqItem[]): BoqItem[] {
  return list.reduce<BoqItem[]>((acc, item) => mergeBoqItem(acc, item), []);
}

/** Generates a genuine Excel .xlsx workbook matching the user's "BẢNG KHỐI LƯỢNG ỐNG GIÓ" template. */
export function toBoqXlsx(rawItems: BoqItem[]): Uint8Array {
  const items = consolidateBoq(rawItems);
  const enc = new TextEncoder();
  const sCell = (ref: string, val: string, s: number) =>
    `<c r="${ref}" t="inlineStr" s="${s}"><is><t>${escXml(val)}</t></is></c>`;
  const nCell = (ref: string, val: number, s: number) =>
    `<c r="${ref}" s="${s}"><v>${Number.isFinite(val) ? val : 0}</v></c>`;
  const fCell = (ref: string, formula: string, val: number, s: number) =>
    `<c r="${ref}" s="${s}"><f>${escXml(formula)}</f><v>${Number.isFinite(val) ? val : 0}</v></c>`;

  const rows: string[] = [];
  // Row 1: Title merged A1:K1
  rows.push(`<row r="1" ht="28" customHeight="1">${sCell('A1', 'BẢNG KHỐI LƯỢNG ỐNG GIÓ', 1)}</row>`);
  // Row 3: Table headers matching the attached template exactly
  const headers = [
    'STT',
    'mã SP',
    'Quy cách',
    'Vật liệu',
    'Đơn vị tính',
    'Khối lượng',
    'm2/cái',
    'tổng m2',
    'Tổng chiều dài gioăng',
    'Ke góc',
    'Ghi chú',
  ];
  const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
  rows.push(
    `<row r="3" ht="26" customHeight="1">${headers.map((h, i) => sCell(`${cols[i]}3`, h, 2)).join('')}</row>`,
  );

  const firstData = 4;
  let totalQty = 0;
  let totalArea = 0;
  let totalGasket = 0;
  let totalCorners = 0;
  let totalWeight = 0;

  items.forEach((it, idx) => {
    const r = firstData + idx;
    const rowArea = +(it.quantity * it.areaPerPc).toFixed(3);
    const rowGasket = +(it.quantity * it.gasketPerPc).toFixed(2);
    const rowCorners = it.quantity * it.cornersPerPc;
    totalQty += it.quantity;
    totalArea += rowArea;
    totalGasket += rowGasket;
    totalCorners += rowCorners;
    totalWeight += it.quantity * it.weightPerPc;

    rows.push(
      `<row r="${r}">` +
        nCell(`A${r}`, idx + 1, 3) +
        sCell(`B${r}`, it.code, 4) +
        sCell(`C${r}`, it.spec, 4) +
        sCell(`D${r}`, it.material, 3) +
        sCell(`E${r}`, it.unit, 3) +
        nCell(`F${r}`, it.quantity, 5) +
        nCell(`G${r}`, +it.areaPerPc.toFixed(3), 6) +
        fCell(`H${r}`, `F${r}*G${r}`, rowArea, 7) +
        fCell(`I${r}`, `F${r}*${+it.gasketPerPc.toFixed(3)}`, rowGasket, 7) +
        fCell(`J${r}`, `F${r}*${it.cornersPerPc}`, rowCorners, 5) +
        sCell(`K${r}`, it.note, 4) +
        `</row>`,
    );
  });

  const lastData = firstData + Math.max(items.length, 1) - 1;
  const totalRow = firstData + items.length;
  rows.push(
    `<row r="${totalRow}" ht="24" customHeight="1">` +
      sCell(`A${totalRow}`, 'TỔNG CỘNG', 8) +
      sCell(`B${totalRow}`, '', 8) +
      sCell(`C${totalRow}`, '', 8) +
      sCell(`D${totalRow}`, '', 8) +
      sCell(`E${totalRow}`, '', 8) +
      (items.length ? fCell(`F${totalRow}`, `SUM(F${firstData}:F${lastData})`, totalQty, 9) : nCell(`F${totalRow}`, 0, 9)) +
      sCell(`G${totalRow}`, '', 8) +
      (items.length ? fCell(`H${totalRow}`, `SUM(H${firstData}:H${lastData})`, +totalArea.toFixed(2), 10) : nCell(`H${totalRow}`, 0, 10)) +
      (items.length ? fCell(`I${totalRow}`, `SUM(I${firstData}:I${lastData})`, +totalGasket.toFixed(2), 10) : nCell(`I${totalRow}`, 0, 10)) +
      (items.length ? fCell(`J${totalRow}`, `SUM(J${firstData}:J${lastData})`, totalCorners, 9) : nCell(`J${totalRow}`, 0, 9)) +
      sCell(`K${totalRow}`, `Tổng KL: ${totalWeight.toFixed(2)} kg`, 8) +
      `</row>`,
  );

  const sheetXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<cols>` +
    `<col min="1" max="1" width="6" customWidth="1"/>` +
    `<col min="2" max="2" width="18" customWidth="1"/>` +
    `<col min="3" max="3" width="46" customWidth="1"/>` +
    `<col min="4" max="4" width="13" customWidth="1"/>` +
    `<col min="5" max="5" width="11" customWidth="1"/>` +
    `<col min="6" max="6" width="12" customWidth="1"/>` +
    `<col min="7" max="7" width="11" customWidth="1"/>` +
    `<col min="8" max="8" width="12" customWidth="1"/>` +
    `<col min="9" max="9" width="18" customWidth="1"/>` +
    `<col min="10" max="10" width="11" customWidth="1"/>` +
    `<col min="11" max="11" width="24" customWidth="1"/>` +
    `</cols>` +
    `<sheetData>${rows.join('')}</sheetData>` +
    `<mergeCells count="2"><mergeCell ref="A1:K1"/><mergeCell ref="A${totalRow}:E${totalRow}"/></mergeCells>` +
    `</worksheet>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="3">` +
    `<numFmt numFmtId="164" formatCode="#,##0"/>` +
    `<numFmt numFmtId="165" formatCode="#,##0.000"/>` +
    `<numFmt numFmtId="166" formatCode="#,##0.00"/>` +
    `</numFmts>` +
    `<fonts count="3">` +
    `<font><sz val="11"/><name val="Roboto"/></font>` +
    `<font><b/><sz val="14"/><name val="Roboto"/></font>` +
    `<font><b/><sz val="11"/><name val="Roboto"/></font>` +
    `</fonts>` +
    `<fills count="4">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFE2EFDA"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="2">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border>` +
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="11">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` + // 0 default
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 1 title
    `<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` + // 2 header
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 3 center text
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>` + // 4 left text
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` + // 5 int
    `<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` + // 6 3-dec
    `<xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` + // 7 2-dec
    `<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 8 total label
    `<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` + // 9 total int
    `<xf numFmtId="166" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` + // 10 total 2-dec
    `</cellXfs></styleSheet>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="PL" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  const wbRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`;

  return zipStore([
    { name: '[Content_Types].xml', data: enc.encode(contentTypesXml) },
    { name: '_rels/.rels', data: enc.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: enc.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(wbRelsXml) },
    { name: 'xl/styles.xml', data: enc.encode(stylesXml) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheetXml) },
  ]);
}
