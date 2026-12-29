const path = require('path');
const XLSX = require('xlsx');

const UNIT_CANONICAL_MAP = {
  cai: 'Cái',
  bo: 'Bộ',
  cuon: 'Cuộn',
  cay: 'Cây',
  met: 'Mét',
  m: 'Mét',
  chiec: 'Chiếc',
  hop: 'Hộp',
  thung: 'Thùng',
  chai: 'Chai',
  binh: 'Bình',
  kg: 'Kg',
  bao: 'Bao',
  tam: 'Tấm',
  thanh: 'Thanh',
  soi: 'Sợi',
  lit: 'Lít',
  l: 'Lít',
  lo: 'Lọ',
  goi: 'Gói',
  bich: 'Bịch',
  cap: 'Cặp',
  doi: 'Đôi',
  ong: 'Ống',
  can: 'Can',
  tuyp: 'Tuýp',
  tuy: 'Tuýp',
};

const VALID_FIELD_KEYS = new Set([
  'ignore', 'stt', 'code', 'name', 'unit', 'group', 'min', 'max',
  'importPrice', 'newImportPrice', 'exportPrice', 'exportPriceVat',
  'openQty', 'openAmt', 'inQty', 'inAmt', 'outQty', 'outAmt',
  'closeQty', 'closeAmt', 'actualQty', 'actualAmt', 'note'
]);

function colIndexToLetter(idx) {
  let n = Number(idx);
  let s = '';
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s || 'A';
}

function normalizeVN(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function parseNumberCell(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  let cleaned = String(val).replace(/[^\d.,-]/g, '').trim();
  if (!cleaned || cleaned === '-') return 0;
  // Loại bỏ dấu phẩy/chấm thừa ở cuối ô (VD: "30,", "89.250,", "-18.000,")
  cleaned = cleaned.replace(/[.,]+$/, '');
  if (!cleaned || cleaned === '-') return 0;

  const isNeg = cleaned.startsWith('-');
  const unsigned = cleaned.replace(/-/g, '');
  if (!unsigned) return 0;

  let num = 0;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(unsigned)) {
    num = Number(unsigned.replace(/\./g, '').replace(',', '.'));
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(unsigned)) {
    num = Number(unsigned.replace(/,/g, ''));
  } else if (/^\d+,\d+$/.test(unsigned)) {
    num = Number(unsigned.replace(',', '.'));
  } else {
    num = Number(unsigned.replace(/,/g, '.'));
  }

  if (!Number.isFinite(num)) return 0;
  return isNeg ? -num : num;
}

function canonicalizeUnitName(rawUnit) {
  const trimmed = String(rawUnit || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  const norm = normalizeVN(trimmed);
  return UNIT_CANONICAL_MAP[norm] || trimmed;
}

function makeUnitCode(unitName, existingCodes) {
  const base = normalizeVN(unitName)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8) || 'DVT';
  let code = base;
  let seq = 2;
  while (existingCodes.has(code)) {
    code = `${base}${seq++}`;
  }
  existingCodes.add(code);
  return code;
}

function generateNextProductCode(existingCodes, counterRef) {
  let code = '';
  do {
    counterRef.n += 1;
    code = `VT-${String(counterRef.n).padStart(4, '0')}`;
  } while (existingCodes.has(code.toUpperCase()));
  existingCodes.add(code.toUpperCase());
  return code;
}

function emptyCols() {
  return {
    stt: -1,
    code: -1,
    name: -1,
    unit: -1,
    group: -1,
    min: -1,
    max: -1,
    newImportPrice: -1,
    importPrice: -1,
    exportPriceVat: -1,
    exportPrice: -1,
    openQty: -1,
    openAmt: -1,
    inQty: -1,
    inAmt: -1,
    outQty: -1,
    outAmt: -1,
    closeQty: -1,
    closeAmt: -1,
    actualQty: -1,
    actualAmt: -1,
    noteCols: [],
    customCols: [],
  };
}

function detectColumns(rows) {
  let headerRowIdx = -1;
  for (let r = 0; r < Math.min(rows.length, 25); r++) {
    const row = rows[r] || [];
    const joined = row.map((c) => normalizeVN(c)).join(' | ');
    if (
      joined.includes('ten vat tu') ||
      joined.includes('ten hang') ||
      joined.includes('ten san pham') ||
      (joined.includes('ten') && (joined.includes('gia') || joined.includes('dvt') || joined.includes('ma')))
    ) {
      headerRowIdx = r;
      break;
    }
  }

  // Không tìm thấy tiêu đề: dùng chế độ 2-3 cột hoặc 7 cột chuẩn cũ
  if (headerRowIdx === -1) {
    const sample = rows.find((r) => r && r.some((c) => c !== null && c !== undefined && String(c).trim() !== '')) || [];
    const nonEmptyCount = sample.filter((c) => c !== null && c !== undefined && String(c).trim() !== '').length;
    const cols = emptyCols();
    if (nonEmptyCount <= 3) {
      cols.name = 0;
      cols.unit = nonEmptyCount === 3 ? 1 : -1;
      cols.importPrice = nonEmptyCount === 3 ? 2 : 1;
      return { headerRowIdx: 0, dataStartRow: 1, hasSubHeader: false, cols };
    }
    cols.code = 0;
    cols.name = 1;
    cols.unit = 2;
    cols.group = 3;
    cols.min = 4;
    cols.max = 5;
    cols.importPrice = 6;
    return { headerRowIdx: 0, dataStartRow: 1, hasSubHeader: false, cols };
  }

  const row1 = rows[headerRowIdx] || [];
  const row2 = rows[headerRowIdx + 1] || [];
  const row2Norm = row2.map((c) => normalizeVN(c));
  const hasSubHeader = row2Norm.some((t) =>
    t.includes('don gia') || t.includes('thue suat') || t.includes('chua thue') || t.includes('co thue') ||
    t === 'so luong' || t === 's.luong' || t === 'gia tri' || t === 'thanh tien'
  );
  const dataStartRow = headerRowIdx + (hasSubHeader ? 2 : 1);

  const maxCol = Math.max(row1.length, hasSubHeader ? row2.length : 0);
  const cols = emptyCols();

  let lastGroupHeader = '';
  for (let c = 0; c < maxCol; c++) {
    const rawH1 = normalizeVN(row1[c]);
    if (rawH1) lastGroupHeader = rawH1;
    const h1 = rawH1 || (hasSubHeader ? lastGroupHeader : '');
    const h2 = hasSubHeader ? normalizeVN(row2[c]) : '';
    const h = `${h1} ${h2}`.trim();
    if (!h) continue;

    if (cols.stt === -1 && (rawH1 === 'stt' || rawH1 === 'tt')) { cols.stt = c; continue; }
    if (cols.code === -1 && (h.includes('ma hang') || h.includes('ma vt') || h.includes('ma vat tu') || rawH1 === 'ma')) { cols.code = c; continue; }
    if (cols.name === -1 && (h.includes('ten vat tu') || h.includes('ten hang') || h.includes('ten san pham') || rawH1 === 'ten')) { cols.name = c; continue; }
    if (cols.unit === -1 && (rawH1 === 'dvt' || h.includes('don vi tinh') || rawH1 === 'don vi')) { cols.unit = c; continue; }
    if (cols.group === -1 && h.includes('nhom')) { cols.group = c; continue; }
    if (cols.min === -1 && (h.includes('toi thieu') || rawH1 === 'min')) { cols.min = c; continue; }
    if (cols.max === -1 && (h.includes('toi da') || rawH1 === 'max')) { cols.max = c; continue; }

    const isValueCol = h.includes('gia tri') || h.includes('thanh tien');
    const isQtyCol = h.includes('luong') || h.includes('s.luong') || h.includes('sl') || h.includes('ton');

    if (cols.actualAmt === -1 && isValueCol && (h.includes('thuc te') || h.includes('thuc ton') || h.includes('con lai'))) { cols.actualAmt = c; continue; }
    if (cols.actualQty === -1 && !isValueCol && (h.includes('thuc te') || h.includes('thuc ton') || h.includes('con lai')) && (isQtyCol || h.includes('con lai'))) { cols.actualQty = c; continue; }

    if (cols.openAmt === -1 && isValueCol && (h.includes('dau ky') || h.includes('ton dau'))) { cols.openAmt = c; continue; }
    if (cols.openQty === -1 && !isValueCol && isQtyCol && (h.includes('dau ky') || h.includes('ton dau'))) { cols.openQty = c; continue; }

    if (cols.closeAmt === -1 && isValueCol && (h.includes('cuoi') || h.includes('ton kho') || h.includes('ton'))) { cols.closeAmt = c; continue; }
    if (cols.closeQty === -1 && !isValueCol && (h.includes('ton cuoi') || h.includes('cuoi ky') || h.includes('ton kho') || h.includes('so luong ton') || rawH1 === 'ton')) { cols.closeQty = c; continue; }

    if (cols.inAmt === -1 && isValueCol && h.includes('nhap')) { cols.inAmt = c; continue; }
    if (cols.inQty === -1 && !isValueCol && isQtyCol && h.includes('nhap') && !h.includes('gia')) { cols.inQty = c; continue; }

    if (cols.outAmt === -1 && isValueCol && h.includes('xuat')) { cols.outAmt = c; continue; }
    if (cols.outQty === -1 && !isValueCol && isQtyCol && h.includes('xuat') && !h.includes('gia')) { cols.outQty = c; continue; }

    if (h.includes('gia moi nhap') || (h.includes('gia nhap') && h.includes('moi'))) {
      cols.newImportPrice = c;
      continue;
    }
    if (cols.importPrice === -1 && !isValueCol && (h.includes('gia von') || h.includes('gia nhap') || (h.includes('don gia') && !h.includes('ban')) || rawH1 === 'gia' || h.includes('gia tien'))) {
      cols.importPrice = c;
      continue;
    }
    if (h.includes('gia ban') && (h.includes('da co thue') || h.includes('co thue'))) {
      cols.exportPriceVat = c;
      continue;
    }
    if (cols.exportPrice === -1 && h.includes('gia ban') && !h.includes('cu')) {
      cols.exportPrice = c;
      continue;
    }
    if (h.includes('ghi chu') || h.includes('quy cach') || h.includes('xuat xu') || h.includes('hang sx') || h.includes('nha sx') || h.includes('mo ta')) {
      cols.noteCols.push(c);
      continue;
    }
  }

  return { headerRowIdx, dataStartRow, hasSubHeader, cols };
}

function pickFirstNonEmptySheet(wb, requestedSheet = null) {
  if (requestedSheet && wb.SheetNames.includes(requestedSheet)) return requestedSheet;
  return wb.SheetNames.find((sn) => {
    const s = wb.Sheets[sn];
    const r = XLSX.utils.sheet_to_json(s, { header: 1, defval: null });
    return r && r.some((row) => row && row.some((c) => c !== null && c !== undefined && String(c).trim() !== ''));
  }) || wb.SheetNames[0];
}

async function inspectExcelFile(filePath, { sheetName = null, aiService = null, useAi = true, forceAi = false } = {}) {
  const wb = XLSX.readFile(filePath);
  const targetSheet = pickFirstNonEmptySheet(wb, sheetName);
  if (!targetSheet) throw new Error('File Excel không có dữ liệu!');

  const ws = wb.Sheets[targetSheet];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
  const { headerRowIdx, dataStartRow, hasSubHeader, cols } = detectColumns(rows);

  const row1 = rows[headerRowIdx] || [];
  const row2 = hasSubHeader ? (rows[headerRowIdx + 1] || []) : [];

  // Tính tổng số cột tối đa trong vùng tiêu đề và 15 dòng dữ liệu đầu
  let maxCol = Math.max(row1.length, row2.length);
  for (let r = dataStartRow; r < Math.min(rows.length, dataStartRow + 15); r++) {
    if (rows[r] && rows[r].length > maxCol) maxCol = rows[r].length;
  }

  // Ánh xạ ngược từ colIndex -> fieldKey từ bộ quy tắc offline
  const ruleMap = new Map();
  for (const [k, v] of Object.entries(cols)) {
    if (k === 'noteCols') {
      for (const nc of (v || [])) ruleMap.set(nc, 'note');
    } else if (typeof v === 'number' && v >= 0) {
      ruleMap.set(v, k);
    }
  }

  const detectedColumns = [];
  let lastH1 = '';
  for (let c = 0; c < maxCol; c++) {
    const raw1 = row1[c] !== null && row1[c] !== undefined ? String(row1[c]).replace(/\s+/g, ' ').trim() : '';
    const raw2 = row2[c] !== null && row2[c] !== undefined ? String(row2[c]).replace(/\s+/g, ' ').trim() : '';
    if (raw1) lastH1 = raw1;
    const headerText = hasSubHeader && raw2
      ? (raw1 ? `${raw1} - ${raw2}` : (lastH1 ? `${lastH1} - ${raw2}` : raw2))
      : (raw1 || `Cột ${colIndexToLetter(c)}`);

    // Thu thập tối đa 3 giá trị mẫu không rỗng
    const sampleValues = [];
    for (let r = dataStartRow; r < Math.min(rows.length, dataStartRow + 25) && sampleValues.length < 3; r++) {
      const cell = rows[r]?.[c];
      if (cell !== null && cell !== undefined && String(cell).trim() !== '') {
        sampleValues.push(String(cell).replace(/\s+/g, ' ').trim());
      }
    }

    // Bỏ qua cột hoàn toàn trống cả tiêu đề lẫn dữ liệu mẫu
    if (!raw1 && !raw2 && sampleValues.length === 0) continue;

    const fieldKey = ruleMap.get(c) || 'ignore';
    detectedColumns.push({
      colIndex: c,
      colLetter: colIndexToLetter(c),
      headerText,
      sampleValues,
      fieldKey,
      enabled: fieldKey !== 'ignore',
      source: fieldKey !== 'ignore' ? 'rule' : 'none',
    });
  }

  // Kết hợp AI Gemini để nhận diện thêm các cột chưa rõ hoặc phân tích lại toàn bộ theo yêu cầu
  let aiUsed = false;
  let aiSummary = '';
  let aiModel = '';
  const hasUnmapped = detectedColumns.some((c) => c.fieldKey === 'ignore');
  const needsAi = useAi && aiService && typeof aiService.analyzeExcelColumns === 'function' && (forceAi || hasUnmapped || cols.name === -1);

  if (needsAi) {
    try {
      const aiRes = await aiService.analyzeExcelColumns({
        sheetName: targetSheet,
        columns: detectedColumns.map((c) => ({
          colIndex: c.colIndex,
          colLetter: c.colLetter,
          headerText: c.headerText,
          samples: c.sampleValues,
          currentRuleGuess: c.fieldKey,
        })),
      });
      if (aiRes && aiRes.used && aiRes.mappings) {
        aiUsed = true;
        aiSummary = aiRes.fileType || '';
        aiModel = aiRes.modelUsed || '';
        for (const col of detectedColumns) {
          const aiKey = aiRes.mappings[String(col.colIndex)];
          if (aiKey && VALID_FIELD_KEYS.has(aiKey)) {
            if (forceAi || col.fieldKey === 'ignore' || cols.name === -1) {
              col.fieldKey = aiKey;
              col.enabled = aiKey !== 'ignore';
              col.source = aiKey !== 'ignore' ? 'ai' : 'none';
            }
          }
        }
      }
    } catch {
      // Giữ nguyên kết quả nhận diện offline nếu AI lỗi / mất mạng
    }
  }

  // Đếm sơ bộ số dòng dữ liệu hợp lệ
  let totalDataRows = 0;
  for (let r = dataStartRow; r < rows.length; r++) {
    const row = rows[r] || [];
    if (row.some((c) => c !== null && c !== undefined && String(c).trim() !== '')) totalDataRows++;
  }

  return {
    filePath,
    fileName: path.basename(filePath),
    sheetName: targetSheet,
    sheetNames: wb.SheetNames,
    headerRowIdx,
    dataStartRow,
    totalDataRows,
    detectedColumns,
    aiUsed,
    aiSummary,
    aiModel,
  };
}

function buildColsFromSelection(selectedColumns = []) {
  const cols = emptyCols();
  for (const col of selectedColumns) {
    if (!col || !col.enabled || !col.fieldKey || col.fieldKey === 'ignore') continue;
    const idx = Number(col.colIndex);
    if (!Number.isInteger(idx) || idx < 0) continue;
    if (col.fieldKey === 'note') {
      cols.noteCols.push({ colIndex: idx, headerText: col.headerText || 'Ghi chú' });
    } else if (String(col.fieldKey).startsWith('custom:')) {
      cols.customCols.push({ colIndex: idx, colKey: String(col.fieldKey).slice(7) });
    } else if (Object.prototype.hasOwnProperty.call(cols, col.fieldKey)) {
      cols[col.fieldKey] = idx;
    }
  }
  return cols;
}

function isCurrencyColumn(col) {
  if (col.isCurrency) return true;
  const k = normalizeVN(col.key || '');
  const l = normalizeVN(col.label || '');
  return /(price|amt|amount|total|cost|value|gia|tien|von|thanh tien|gia tri)/.test(k) ||
         /(don gia|gia nhap|gia ban|gia tri|thanh tien|tong tien|gia von|so tien)/.test(l);
}

function isNumericColumn(col) {
  if (col.isNumber || isCurrencyColumn(col)) return true;
  const k = normalizeVN(col.key || '');
  const l = normalizeVN(col.label || '');
  return /(qty|stock|count|so luong|ton dau|ton cuoi|sl nhap|sl xuat|chenh lech)/.test(k) ||
         /(so luong|ton dau|ton cuoi|sl nhap|sl xuat|sl thuc te|ton so sach|chenh lech)/.test(l);
}

function toExcelColLetter(colIdx1) {
  let s = '';
  let n = colIdx1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

async function exportTableToExcel({ title, companyName, companyAddress = '', companyPhone = '', columns, rows, filePath }) {
  const safeCompany = companyName || 'CÔNG TY CP CẤP NƯỚC KIẾN TƯỜNG - XÍ NGHIỆP CẤP NƯỚC MỘC HÓA';
  const companySub = [companyAddress, companyPhone ? `ĐT: ${companyPhone}` : ''].filter(Boolean).join('  |  ');
  const cleanTitle = String(title || 'BÁO CÁO KHO').replace(/_/g, ' ').trim().toUpperCase();
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const exportStamp = `Ngày xuất: ${p2(now.getDate())}/${p2(now.getMonth() + 1)}/${now.getFullYear()} ${p2(now.getHours())}:${p2(now.getMinutes())}`;

  const enrichedCols = columns.map((col) => ({
    ...col,
    _isCurrency: isCurrencyColumn(col),
    _isNumber: isNumericColumn(col)
  }));

  const normalizedRows = (rows || []).map((r) =>
    enrichedCols.map((col) => {
      const raw = r[col.key];
      if (raw === undefined || raw === null || raw === '') return col._isNumber ? 0 : '';
      if (col._isNumber) {
        if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
        const parsed = parseNumberCell(raw);
        return Number.isFinite(parsed) ? parsed : 0;
      }
      return String(raw);
    })
  );

  // Ưu tiên dùng ExcelJS để xuất file Excel đẹp chuẩn kế toán (kẻ ô đầy đủ, định dạng tiền ₫, dòng Tổng cộng + chữ ký)
  let ExcelJS = null;
  try { ExcelJS = require('exceljs'); } catch {}

  if (ExcelJS) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'NGHIA KWA';
    wb.created = now;
    const ws = wb.addWorksheet('BaoCao', {
      views: [{ state: 'frozen', ySplit: 6 }],
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });

    const colCount = Math.max(1, enrichedCols.length);
    const lastColLetter = toExcelColLetter(colCount);

    // Hàng 1: Tên công ty (đen trắng in đậm)
    ws.mergeCells(`A1:${lastColLetter}1`);
    const c1 = ws.getCell('A1');
    c1.value = safeCompany;
    c1.font = { name: 'Arial', size: 11.5, bold: true, color: { argb: 'FF000000' } };
    c1.alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getRow(1).height = 22;

    // Hàng 2: Địa chỉ & SĐT
    ws.mergeCells(`A2:${lastColLetter}2`);
    const c2 = ws.getCell('A2');
    c2.value = companySub;
    c2.font = { name: 'Arial', size: 9.5, italic: true, color: { argb: 'FF000000' } };
    c2.alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getRow(2).height = companySub ? 17 : 6;

    // Hàng 3: Tiêu đề báo cáo (đen in đậm)
    ws.mergeCells(`A3:${lastColLetter}3`);
    const c3 = ws.getCell('A3');
    c3.value = cleanTitle;
    c3.font = { name: 'Arial', size: 15, bold: true, color: { argb: 'FF000000' } };
    c3.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(3).height = 28;

    // Hàng 4: Thời gian xuất
    ws.mergeCells(`A4:${lastColLetter}4`);
    const c4 = ws.getCell('A4');
    c4.value = exportStamp;
    c4.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF000000' } };
    c4.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(4).height = 18;

    // Hàng 5: Khoảng trắng
    ws.getRow(5).height = 8;

    // Hàng 6: Tiêu đề cột (nền trắng, chữ đen in đậm, viền đen sắc nét)
    const headerRow = ws.getRow(6);
    headerRow.height = 28;
    const cellBorder = {
      top: { style: 'thin', color: { argb: 'FF000000' } },
      left: { style: 'thin', color: { argb: 'FF000000' } },
      bottom: { style: 'thin', color: { argb: 'FF000000' } },
      right: { style: 'thin', color: { argb: 'FF000000' } }
    };
    const headerBorder = {
      top: { style: 'medium', color: { argb: 'FF000000' } },
      left: { style: 'thin', color: { argb: 'FF000000' } },
      bottom: { style: 'medium', color: { argb: 'FF000000' } },
      right: { style: 'thin', color: { argb: 'FF000000' } }
    };
    enrichedCols.forEach((col, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = col.label;
      cell.font = { name: 'Arial', size: 10.5, bold: true, color: { argb: 'FF000000' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = headerBorder;
    });

    // Tính trước độ rộng từng cột để tự căn chiều cao dòng khi chữ xuống dòng
    const colWidths = enrichedCols.map((col, idx) => {
      let maxLen = String(col.label || '').length + 4;
      for (const r of normalizedRows) {
        const val = r[idx];
        const len = col._isCurrency
          ? (Number(val || 0).toLocaleString('en-US') + ' ₫').length + 3
          : String(val ?? '').length + 2;
        if (len > maxLen) maxLen = len;
      }
      const keyNorm = normalizeVN(col.key || col.label || '');
      if (/^(stt)$/.test(keyNorm)) return 7;
      if (/^(dvt|don vi|unit)$/.test(keyNorm)) return Math.max(10, Math.min(14, maxLen));
      if (col._isCurrency) return Math.max(16, Math.min(24, maxLen));
      if (col._isNumber) return Math.max(12, Math.min(18, maxLen));
      return Math.max(13, Math.min(38, maxLen));
    });

    // Dữ liệu chi tiết (nền trắng, chữ đen, kẻ ô đen đầy đủ)
    const dataStartRow = 7;
    normalizedRows.forEach((vals, rIdx) => {
      const row = ws.getRow(dataStartRow + rIdx);
      let maxLines = 1;
      vals.forEach((v, cIdx) => {
        const col = enrichedCols[cIdx];
        const cell = row.getCell(cIdx + 1);
        cell.value = v;
        cell.font = { name: 'Arial', size: 10, color: { argb: 'FF000000' } };
        cell.border = cellBorder;
        if (col._isCurrency) {
          cell.numFmt = '#,##0 "₫"';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else if (col._isNumber) {
          cell.numFmt = '#,##0.###';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else {
          const isShortCenter = /^(stt|dvt|don vi|unit|code|ma|trang thai|status)/.test(normalizeVN(col.key || col.label || ''));
          cell.alignment = { vertical: 'middle', horizontal: isShortCenter ? 'center' : 'left', wrapText: true };
          const txtLen = String(v ?? '').length;
          const usableW = Math.max(8, colWidths[cIdx] - 2);
          const estLines = Math.ceil(txtLen / usableW);
          if (estLines > maxLines) maxLines = estLines;
        }
      });
      row.height = Math.max(23, Math.min(60, maxLines * 16 + 7));
    });

    // Dòng TỔNG CỘNG tự động bằng công thức SUM của Excel (nền trắng, chữ đen in đậm, viền kép đen)
    let lastTableRow = dataStartRow + normalizedRows.length - 1;
    const hasSummable = enrichedCols.some((c) => c._isNumber);
    if (hasSummable && normalizedRows.length > 0) {
      const dataEndRow = lastTableRow;
      lastTableRow = dataEndRow + 1;
      const totalRow = ws.getRow(lastTableRow);
      totalRow.height = 26;
      const firstNumIdx = enrichedCols.findIndex((c) => c._isNumber);
      const mergeEndCol = firstNumIdx >= 2 ? firstNumIdx : (colCount >= 3 ? 2 : 1);
      enrichedCols.forEach((col, cIdx) => {
        const cell = totalRow.getCell(cIdx + 1);
        const colLetter = toExcelColLetter(cIdx + 1);
        cell.font = { name: 'Arial', size: 10.5, bold: true, color: { argb: 'FF000000' } };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FF000000' } },
          left: { style: 'thin', color: { argb: 'FF000000' } },
          bottom: { style: 'double', color: { argb: 'FF000000' } },
          right: { style: 'thin', color: { argb: 'FF000000' } }
        };
        if (cIdx === 0) {
          cell.value = 'TỔNG CỘNG';
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else if (col._isNumber && !/^(stt|don gia|gia nhap|gia ban)/.test(normalizeVN(col.label || col.key || ''))) {
          cell.value = { formula: `SUM(${colLetter}${dataStartRow}:${colLetter}${dataEndRow})` };
          cell.numFmt = col._isCurrency ? '#,##0 "₫"' : '#,##0.###';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else {
          cell.value = '';
        }
      });
      if (mergeEndCol > 1) {
        ws.mergeCells(`A${lastTableRow}:${toExcelColLetter(mergeEndCol)}${lastTableRow}`);
      }
    }

    // Khối chữ ký (chỉ đen trắng, để trống ký tay)
    if (colCount >= 3) {
      const sigRowNum = lastTableRow + 2;
      const g1End = Math.max(1, Math.floor(colCount / 3));
      const g2Start = g1End + 1;
      const g2End = Math.max(g2Start, Math.floor((colCount * 2) / 3));
      const g3Start = Math.min(colCount, g2End + 1);
      const sigBlocks = [
        [1, g1End, 'Người lập biểu'],
        [g2Start, g2End, 'Thủ kho'],
        [g3Start, colCount, 'Kế toán trưởng / GĐ']
      ];
      ws.getRow(sigRowNum).height = 20;
      ws.getRow(sigRowNum + 1).height = 17;
      for (const [sCol, eCol, lbl] of sigBlocks) {
        if (eCol > sCol) {
          ws.mergeCells(`${toExcelColLetter(sCol)}${sigRowNum}:${toExcelColLetter(eCol)}${sigRowNum}`);
          ws.mergeCells(`${toExcelColLetter(sCol)}${sigRowNum + 1}:${toExcelColLetter(eCol)}${sigRowNum + 1}`);
        }
        const tCell = ws.getRow(sigRowNum).getCell(sCol);
        tCell.value = lbl;
        tCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF000000' } };
        tCell.alignment = { vertical: 'middle', horizontal: 'center' };
        const sCell = ws.getRow(sigRowNum + 1).getCell(sCol);
        sCell.value = '(Ký, họ tên)';
        sCell.font = { name: 'Arial', size: 9.5, italic: true, color: { argb: 'FF000000' } };
        sCell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
    }

    // Tự động co giãn độ rộng cột đủ rộng để số tiền lớn không bao giờ bị ###
    enrichedCols.forEach((col, cIdx) => {
      let maxLen = Math.max(String(col.label || '').length + 4, col.width || 14);
      normalizedRows.forEach((vals) => {
        const val = vals[cIdx];
        const len = col._isCurrency
          ? Math.round(Number(val || 0)).toLocaleString('en-US').length + 6
          : String(val ?? '').length + 3;
        if (len > maxLen) maxLen = len;
      });
      ws.getColumn(cIdx + 1).width = Math.min(Math.max(maxLen, col._isCurrency ? 20 : 10), 48);
    });

    ws.autoFilter = {
      from: { row: 6, column: 1 },
      to: { row: 6, column: colCount }
    };

    await wb.xlsx.writeFile(filePath);
    return filePath;
  }

  // Fallback bằng SheetJS (vẫn giữ chuẩn kiểu số & định dạng tiền tệ #,##0 "₫")
  const aoa = [
    [safeCompany],
    [companySub],
    [cleanTitle],
    [exportStamp],
    [],
    enrichedCols.map((col) => col.label),
    ...normalizedRows
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = enrichedCols.map((col) => ({ wch: Math.max(col.width || 18, col._isCurrency ? 20 : 14) }));
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(0, enrichedCols.length - 1) } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: Math.max(0, enrichedCols.length - 1) } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: Math.max(0, enrichedCols.length - 1) } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: Math.max(0, enrichedCols.length - 1) } }
  ];

  for (let r = 6; r < 6 + normalizedRows.length; r++) {
    for (let c = 0; c < enrichedCols.length; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (ws[addr] && typeof ws[addr].v === 'number') {
        ws[addr].z = enrichedCols[c]._isCurrency ? '#,##0 "₫"' : '#,##0.###';
      }
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'BaoCao');
  XLSX.writeFile(wb, filePath);
  return filePath;
}

async function importProductsFromExcel(filePath, db, username = 'admin', options = {}) {
  const wb = XLSX.readFile(filePath);
  const firstSheet = pickFirstNonEmptySheet(wb, options?.sheetName || null);

  if (!firstSheet) throw new Error('File Excel không có dữ liệu!');
  const ws = wb.Sheets[firstSheet];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });

  const autoDetected = detectColumns(rows);
  const dataStartRow = Number.isInteger(options?.dataStartRow) ? options.dataStartRow : autoDetected.dataStartRow;
  const cols = Array.isArray(options?.selectedColumns)
    ? buildColsFromSelection(options.selectedColumns)
    : autoDetected.cols;

  if (cols.name === -1) {
    throw new Error('Vui lòng chọn ít nhất 1 cột làm "Tên hàng hóa / Vật tư" để tiến hành import!');
  }

  const importOpts = {
    allowInsert: options?.importOptions?.allowInsert !== false,
    allowUpdateMissing: options?.importOptions?.allowUpdateMissing !== false,
    autoCategorize: options?.importOptions?.autoCategorize !== false,
    autoImportStock: options?.importOptions?.autoImportStock !== false,
  };

  // Xác định kho đích để rà soát & nhập tồn kho còn thiếu
  const baseMaster = db.getMasterData();
  const warehouses = baseMaster.warehouses || [];
  let targetWarehouse = null;
  if (options && options.warehouseId) {
    targetWarehouse = warehouses.find((w) => Number(w.id) === Number(options.warehouseId)) || null;
  }
  if (!targetWarehouse) targetWarehouse = warehouses[0] || null;
  const targetWarehouseId = targetWarehouse ? targetWarehouse.id : null;

  const master = db.getMasterData(targetWarehouseId);
  const units = [...master.units];
  const groups = [...master.groups];
  const defaultUnitId = units[0]?.id;

  const existingUnitCodes = new Set(units.map((u) => String(u.code || '').toUpperCase()));
  const existingProductCodes = new Set(master.products.map((p) => String(p.code || '').toUpperCase()));
  const byCode = new Map(master.products.map((p) => [String(p.code || '').toUpperCase(), { ...p }]));
  const byName = new Map(master.products.map((p) => [normalizeVN(p.name), { ...p }]));
  const codeCounter = { n: master.products.length };

  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let skipped = 0;
  let unitsCreated = 0;
  let derivedPriceCount = 0;
  let fieldsFilledCount = 0;

  const hasStockCols = cols.actualQty !== -1 || cols.closeQty !== -1 || cols.openQty !== -1;
  const openingStockMap = new Map();
  const stockAlreadyPresentDiff = [];
  const missingPriceItems = [];
  const negativeAnomalies = [];
  const seenMissingPrice = new Set();

  const FOOTER_KEYWORDS = [
    'nguoi lap', 'ke toan truong', 'tong giam doc', 'giam doc',
    'tong cong', 'cong cong', 'kien tuong, ngay', 'moc hoa, ngay'
  ];

  if (typeof db.setBatchAuditMode === 'function') db.setBatchAuditMode(true);
  let catRes = { categorized: 0 };
  try {
  for (let r = dataStartRow; r < rows.length; r++) {
    const row = rows[r] || [];
    const rawName = row[cols.name];
    const name = String(rawName || '').replace(/\s+/g, ' ').trim();
    if (!name) continue;

    const normName = normalizeVN(name);
    if (FOOTER_KEYWORDS.some((kw) => normName.includes(kw))) continue;

    if (cols.stt !== -1) {
      const sttVal = row[cols.stt];
      const sttNum = Number(sttVal);
      if (sttVal === null || sttVal === undefined || String(sttVal).trim() === '' || !Number.isFinite(sttNum) || sttNum <= 0) {
        skipped++;
        continue;
      }
    }

    const rawCode = cols.code !== -1 ? String(row[cols.code] || '').trim() : '';
    const rawUnit = cols.unit !== -1 ? String(row[cols.unit] || '').trim() : '';
    const rawGroup = cols.group !== -1 ? String(row[cols.group] || '').trim() : '';
    const minStock = cols.min !== -1 ? Math.max(0, parseNumberCell(row[cols.min])) : 0;
    const maxStock = cols.max !== -1 ? Math.max(0, parseNumberCell(row[cols.max])) : 0;

    // Gom các cột ghi chú / thông tin bổ sung (Quy cách, Xuất xứ, Ghi chú...)
    const noteParts = [];
    for (const nc of (cols.noteCols || [])) {
      const idx = typeof nc === 'number' ? nc : nc.colIndex;
      const lbl = typeof nc === 'number' ? '' : String(nc.headerText || '').trim();
      const val = row[idx];
      if (val !== null && val !== undefined && String(val).trim() !== '') {
        const cleanVal = String(val).replace(/\s+/g, ' ').trim();
        noteParts.push(lbl && normalizeVN(lbl) !== 'ghi chu' ? `${lbl}: ${cleanVal}` : cleanVal);
      }
    }
    const extraNote = noteParts.join(' | ');
    const customFieldsObj = {};
    for (const cc of (cols.customCols || [])) {
      const val = row[cc.colIndex];
      if (val !== null && val !== undefined && String(val).trim() !== '') {
        customFieldsObj[cc.colKey] = String(val).replace(/\s+/g, ' ').trim();
      }
    }

    const newImportVal = cols.newImportPrice !== -1 ? parseNumberCell(row[cols.newImportPrice]) : 0;
    const fallbackImportVal = cols.importPrice !== -1 ? parseNumberCell(row[cols.importPrice]) : 0;
    const explicitImportPrice = Math.round(newImportVal > 0 ? newImportVal : (fallbackImportVal > 0 ? fallbackImportVal : 0));

    const sellVatVal = cols.exportPriceVat !== -1 ? parseNumberCell(row[cols.exportPriceVat]) : 0;
    const sellPlainVal = cols.exportPrice !== -1 ? parseNumberCell(row[cols.exportPrice]) : 0;
    const explicitExportPrice = Math.round(sellVatVal > 0 ? sellVatVal : (sellPlainVal > 0 ? sellPlainVal : 0));

    const openQty = cols.openQty !== -1 ? parseNumberCell(row[cols.openQty]) : 0;
    const openAmt = cols.openAmt !== -1 ? parseNumberCell(row[cols.openAmt]) : 0;
    const inQty = cols.inQty !== -1 ? parseNumberCell(row[cols.inQty]) : 0;
    const inAmt = cols.inAmt !== -1 ? parseNumberCell(row[cols.inAmt]) : 0;
    const closeQty = cols.closeQty !== -1 ? parseNumberCell(row[cols.closeQty]) : 0;
    const closeAmt = cols.closeAmt !== -1 ? parseNumberCell(row[cols.closeAmt]) : 0;
    const actualQty = cols.actualQty !== -1 ? parseNumberCell(row[cols.actualQty]) : 0;
    const actualAmt = cols.actualAmt !== -1 ? parseNumberCell(row[cols.actualAmt]) : 0;

    const preferredQty = (cols.actualQty !== -1 && (actualQty !== 0 || cols.closeQty === -1))
      ? actualQty
      : (cols.closeQty !== -1 ? closeQty : openQty);
    const preferredAmt = (cols.actualAmt !== -1 && (actualAmt !== 0 || cols.closeAmt === -1))
      ? actualAmt
      : (cols.closeAmt !== -1 ? closeAmt : openAmt);

    let derivedImportPrice = 0;
    if (explicitImportPrice <= 0) {
      if (preferredQty > 0 && preferredAmt > 0) {
        derivedImportPrice = Math.round(preferredAmt / preferredQty);
      } else if (closeQty > 0 && closeAmt > 0) {
        derivedImportPrice = Math.round(closeAmt / closeQty);
      } else if (openQty > 0 && openAmt > 0) {
        derivedImportPrice = Math.round(openAmt / openQty);
      } else if (inQty > 0 && inAmt > 0) {
        derivedImportPrice = Math.round(inAmt / inQty);
      }
      if (derivedImportPrice > 0) derivedPriceCount++;
    }

    const effectiveImportPrice = explicitImportPrice > 0 ? explicitImportPrice : derivedImportPrice;

    let unitId = defaultUnitId;
    if (rawUnit) {
      const cleanUnitName = canonicalizeUnitName(rawUnit);
      const normUnit = normalizeVN(cleanUnitName);
      let matchedUnit = units.find((u) => normalizeVN(u.name) === normUnit || normalizeVN(u.code) === normUnit);
      if (!matchedUnit) {
        const newCode = makeUnitCode(cleanUnitName, existingUnitCodes);
        const newId = db.saveUnit({ code: newCode, name: cleanUnitName });
        matchedUnit = { id: newId, code: newCode, name: cleanUnitName };
        units.push(matchedUnit);
        unitsCreated++;
      }
      unitId = matchedUnit.id;
    }

    const normGroup = normalizeVN(rawGroup);
    const matchedGroup = normGroup
      ? groups.find((g) => normalizeVN(g.name) === normGroup || normalizeVN(g.code) === normGroup)
      : null;

    let productObj = (rawCode && byCode.get(rawCode.toUpperCase())) || byName.get(normName) || null;

    if (productObj) {
      if (importOpts.allowUpdateMissing) {
        const filled = db.patchProductMissingFields(productObj.id, {
          code: rawCode || null,
          barcode: rawCode || null,
          group_id: matchedGroup ? matchedGroup.id : null,
          min_stock: minStock,
          max_stock: maxStock,
          default_import_price: effectiveImportPrice,
          default_export_price: explicitExportPrice,
          explicitImportPrice: explicitImportPrice > 0,
          explicitExportPrice: explicitExportPrice > 0,
          note: extraNote || null,
          custom_fields_obj: customFieldsObj,
        }, username);

        if (filled.length > 0) {
          updated++;
          fieldsFilledCount += filled.length;
          if (effectiveImportPrice > 0 && (Number(productObj.default_import_price || 0) <= 0 || explicitImportPrice > 0)) {
            productObj.default_import_price = effectiveImportPrice;
          }
          if (explicitExportPrice > 0) {
            productObj.default_export_price = explicitExportPrice;
          }
          if (rawCode && filled.includes('mã hàng')) {
            productObj.code = rawCode;
            byCode.set(rawCode.toUpperCase(), productObj);
          }
        } else {
          unchanged++;
        }
      } else {
        unchanged++;
      }
    } else {
      if (!importOpts.allowInsert) {
        skipped++;
        continue;
      }
      let finalCode = rawCode;
      if (!finalCode || existingProductCodes.has(finalCode.toUpperCase())) {
        finalCode = generateNextProductCode(existingProductCodes, codeCounter);
      } else {
        existingProductCodes.add(finalCode.toUpperCase());
      }

      const newId = db.saveProduct({
        code: finalCode,
        barcode: finalCode,
        name,
        group_id: matchedGroup ? matchedGroup.id : null,
        base_unit_id: unitId,
        min_stock: minStock,
        max_stock: maxStock,
        default_import_price: effectiveImportPrice,
        default_export_price: explicitExportPrice,
        note: extraNote || `Import Excel (${firstSheet})`,
        custom_fields_obj: customFieldsObj,
      }, [], username);

      productObj = {
        id: newId,
        code: finalCode,
        name,
        base_unit_id: unitId,
        default_import_price: effectiveImportPrice,
        default_export_price: explicitExportPrice,
        current_stock: 0,
      };
      byCode.set(finalCode.toUpperCase(), productObj);
      byName.set(normName, productObj);
      inserted++;
    }

    if (hasStockCols && importOpts.autoImportStock) {
      const targetQty = preferredQty;
      const targetAmt = preferredAmt;

      if (targetQty < 0 || targetAmt < 0) {
        negativeAnomalies.push({
          code: productObj.code,
          name: productObj.name,
          qty: targetQty,
          amt: targetAmt,
        });
      } else if (targetQty > 0) {
        const currentStock = Number(productObj.current_stock || 0);
        if (Math.abs(currentStock) < 1e-6) {
          const exactDerivedCost = (explicitImportPrice <= 0 && targetAmt > 0 && targetQty > 0)
            ? Number((targetAmt / targetQty).toFixed(4))
            : 0;
          const unitCost = exactDerivedCost > 0
            ? exactDerivedCost
            : (effectiveImportPrice > 0 ? effectiveImportPrice : Number(productObj.default_import_price || 0));
          openingStockMap.set(productObj.id, {
            product_id: productObj.id,
            unit_id: productObj.base_unit_id || unitId,
            conversion_rate: 1,
            qty_input: targetQty,
            unit_price: unitCost,
            note: `Tự động bổ sung tồn từ Excel (${firstSheet})`,
          });
        } else if (Math.abs(currentStock - targetQty) > 1e-6) {
          stockAlreadyPresentDiff.push({
            code: productObj.code,
            name: productObj.name,
            dbStock: currentStock,
            excelStock: targetQty,
          });
        }
      }
    }

    if (Number(productObj.default_import_price || 0) <= 0 && !seenMissingPrice.has(productObj.id)) {
      seenMissingPrice.add(productObj.id);
      missingPriceItems.push({ code: productObj.code, name: productObj.name });
    }
  }

  catRes = importOpts.autoCategorize ? db.autoCategorizeProducts(username) : { categorized: 0 };
  } finally {
    if (typeof db.setBatchAuditMode === 'function') db.setBatchAuditMode(false);
  }

  let stockVoucherNo = null;
  let stockImportedCount = 0;
  let stockImportedTotalQty = 0;
  let stockImportedTotalAmt = 0;
  const openingStockItems = Array.from(openingStockMap.values());
  const fileName = path.basename(filePath);

  if (importOpts.autoImportStock && openingStockItems.length > 0 && targetWarehouseId) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const vRes = db.createVoucher({
      voucher_type: 'DK',
      voucher_date: todayIso,
      warehouse_id: targetWarehouseId,
      note: `Tự động rà soát & nhập tồn kho còn thiếu từ Excel (${fileName} - ${firstSheet})`,
      items: openingStockItems,
    }, username);
    stockVoucherNo = vRes.voucher_no;
    stockImportedCount = openingStockItems.length;
    for (const it of openingStockItems) {
      stockImportedTotalQty += Number(it.qty_input || 0);
      stockImportedTotalAmt += Number(it.qty_input || 0) * Number(it.unit_price || 0);
    }
  }

  const importSummaryParts = [];
  if (inserted > 0) importSummaryParts.push(`thêm mới ${inserted}`);
  if (updated > 0) importSummaryParts.push(`cập nhật ${updated}`);
  if (fieldsFilledCount > 0) importSummaryParts.push(`bổ sung ${fieldsFilledCount} trường`);
  if (stockVoucherNo) importSummaryParts.push(`tạo phiếu tồn ${stockVoucherNo} (${stockImportedCount} vật tư)`);
  const importSummaryText = importSummaryParts.length > 0
    ? importSummaryParts.join(', ')
    : `không có thay đổi (${unchanged} giữ nguyên)`;
  db.logAction(username, 'IMPORT_EXCEL', 'products', fileName, `Import Excel "${fileName}" (Sheet: ${firstSheet}): ${importSummaryText}`);

  return {
    sheetName: firstSheet,
    fileName,
    warehouseName: targetWarehouse ? `${targetWarehouse.code} - ${targetWarehouse.name}` : '',
    isNxtFile: hasStockCols,
    inserted,
    updated,
    unchanged,
    skipped,
    unitsCreated,
    fieldsFilledCount,
    autoCategorized: catRes?.categorized || 0,
    derivedPriceCount,
    stockVoucherNo,
    stockImportedCount,
    stockImportedTotalQty,
    stockImportedTotalAmt,
    stockDiffCount: stockAlreadyPresentDiff.length,
    stockDiffSample: stockAlreadyPresentDiff.slice(0, 10),
    missingPriceCount: missingPriceItems.length,
    missingPriceSample: missingPriceItems.slice(0, 10),
    negativeCount: negativeAnomalies.length,
    negativeSample: negativeAnomalies.slice(0, 10),
  };
}

module.exports = {
  exportTableToExcel,
  importProductsFromExcel,
  inspectExcelFile,
  detectColumns,
  normalizeVN,
  parseNumberCell,
};
