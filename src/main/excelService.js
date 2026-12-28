const XLSX = require('xlsx');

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
  const cleaned = String(val).replace(/[^\d.,-]/g, '').trim();
  if (!cleaned) return 0;
  // Xử lý kiểu 1.500.000 hoặc 1,500,000
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) return Number(cleaned.replace(/\./g, '')) || 0;
  if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) return Number(cleaned.replace(/,/g, '')) || 0;
  return Number(cleaned.replace(/,/g, '.')) || 0;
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

function detectColumns(rows) {
  let headerRowIdx = -1;
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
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

  // Không tìm thấy tiêu đề: dùng chế độ 2 cột (Tên, Giá) hoặc 7 cột chuẩn cũ
  if (headerRowIdx === -1) {
    const sample = rows.find((r) => r && r.some((c) => c !== null && c !== undefined && String(c).trim() !== '')) || [];
    const nonEmptyCount = sample.filter((c) => c !== null && c !== undefined && String(c).trim() !== '').length;
    if (nonEmptyCount <= 3) {
      return {
        headerRowIdx: 0,
        dataStartRow: 1,
        cols: { stt: -1, code: -1, name: 0, unit: nonEmptyCount === 3 ? 1 : -1, group: -1, min: -1, max: -1, newImportPrice: -1, importPrice: nonEmptyCount === 3 ? 2 : 1, exportPriceVat: -1, exportPrice: -1 }
      };
    }
    return {
      headerRowIdx: 0,
      dataStartRow: 1,
      cols: { stt: -1, code: 0, name: 1, unit: 2, group: 3, min: 4, max: 5, newImportPrice: -1, importPrice: 6, exportPriceVat: -1, exportPrice: -1 }
    };
  }

  const row1 = rows[headerRowIdx] || [];
  const row2 = rows[headerRowIdx + 1] || [];
  // Kiểm tra dòng dưới có phải tiêu đề phụ gộp ô không (VD: "ĐƠN GIÁ BÁN 01 ĐVT đã có thuế GTGT")
  const row2Norm = row2.map((c) => normalizeVN(c));
  const hasSubHeader = row2Norm.some((t) =>
    t.includes('don gia') || t.includes('thue suat') || t.includes('chua thue') || t.includes('co thue')
  );
  const dataStartRow = headerRowIdx + (hasSubHeader ? 2 : 1);

  const maxCol = Math.max(row1.length, hasSubHeader ? row2.length : 0);
  const cols = {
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
    exportPrice: -1
  };

  for (let c = 0; c < maxCol; c++) {
    const h1 = normalizeVN(row1[c]);
    const h2 = hasSubHeader ? normalizeVN(row2[c]) : '';
    const h = `${h1} ${h2}`.trim();
    if (!h) continue;

    if (cols.stt === -1 && (h1 === 'stt' || h1 === 'tt')) { cols.stt = c; continue; }
    if (cols.code === -1 && (h.includes('ma hang') || h.includes('ma vt') || h.includes('ma vat tu') || h1 === 'ma')) { cols.code = c; continue; }
    if (cols.name === -1 && (h.includes('ten vat tu') || h.includes('ten hang') || h.includes('ten san pham') || h1 === 'ten')) { cols.name = c; continue; }
    if (cols.unit === -1 && (h1 === 'dvt' || h.includes('don vi tinh') || h1 === 'don vi')) { cols.unit = c; continue; }
    if (cols.group === -1 && h.includes('nhom')) { cols.group = c; continue; }
    if (cols.min === -1 && (h.includes('toi thieu') || h1 === 'min')) { cols.min = c; continue; }
    if (cols.max === -1 && (h.includes('toi da') || h1 === 'max')) { cols.max = c; continue; }

    // Phân biệt rõ giá mới nhập, giá vốn/giá nhập, giá bán có thuế và giá bán thường
    if (h.includes('gia moi nhap') || (h.includes('gia nhap') && h.includes('moi'))) {
      cols.newImportPrice = c;
      continue;
    }
    if (cols.importPrice === -1 && (h.includes('gia von') || h.includes('gia nhap') || (h.includes('don gia') && !h.includes('ban')) || h1 === 'gia' || h.includes('gia tien'))) {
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
  }

  return { headerRowIdx, dataStartRow, cols };
}

async function exportTableToExcel({ title, companyName, columns, rows, filePath }) {
  const aoa = [
    [companyName || 'CÔNG TY CP CẤP NƯỚC KIẾN TƯỜNG - XÍ NGHIỆP CẤP NƯỚC MỘC HÓA'],
    [(title || 'BÁO CÁO KHO').toUpperCase()],
    [],
    columns.map((col) => col.label),
    ...rows.map((r) =>
      columns.map((col) => {
        const val = r[col.key];
        return val !== undefined && val !== null ? val : '';
      })
    )
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = columns.map((col) => ({ wch: col.width || 18 }));
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(0, columns.length - 1) } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: Math.max(0, columns.length - 1) } }
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'BaoCao');
  XLSX.writeFile(wb, filePath);
  return filePath;
}

async function importProductsFromExcel(filePath, db, username = 'admin') {
  const wb = XLSX.readFile(filePath);
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) throw new Error('File Excel không có dữ liệu!');
  const ws = wb.Sheets[firstSheet];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });

  const { dataStartRow, cols } = detectColumns(rows);
  if (cols.name === -1) {
    throw new Error('Không tìm thấy cột Tên hàng hóa / Tên vật tư trong file Excel!');
  }

  const master = db.getMasterData();
  const units = [...master.units];
  const groups = [...master.groups];
  const defaultUnitId = units[0]?.id;

  const existingUnitCodes = new Set(units.map((u) => String(u.code || '').toUpperCase()));
  const existingProductCodes = new Set(master.products.map((p) => String(p.code || '').toUpperCase()));
  const byCode = new Map(master.products.map((p) => [String(p.code || '').toUpperCase(), p]));
  const byName = new Map(master.products.map((p) => [normalizeVN(p.name), p]));
  const codeCounter = { n: master.products.length };

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let unitsCreated = 0;

  const FOOTER_KEYWORDS = ['nguoi lap', 'ke toan truong', 'tong giam doc', 'tong cong', 'kien tuong, ngay', 'moc hoa, ngay'];

  for (let r = dataStartRow; r < rows.length; r++) {
    const row = rows[r] || [];
    const rawName = row[cols.name];
    const name = String(rawName || '').replace(/\s+/g, ' ').trim();
    if (!name) continue;

    const normName = normalizeVN(name);
    if (FOOTER_KEYWORDS.some((kw) => normName.includes(kw))) continue;

    // Nếu bảng có cột STT, bỏ qua các dòng ghi chú / tổng kết không có STT dạng số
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
    const minStock = cols.min !== -1 ? parseNumberCell(row[cols.min]) : 0;
    const maxStock = cols.max !== -1 ? parseNumberCell(row[cols.max]) : 0;

    // Giá nhập: ưu tiên "Giá mới nhập" nếu có, không thì lấy "Đơn giá vốn / Giá nhập"
    const newImportVal = cols.newImportPrice !== -1 ? parseNumberCell(row[cols.newImportPrice]) : 0;
    const fallbackImportVal = cols.importPrice !== -1 ? parseNumberCell(row[cols.importPrice]) : 0;
    const importPrice = Math.round(newImportVal > 0 ? newImportVal : fallbackImportVal);

    // Giá bán: ưu tiên giá bán có thuế GTGT, không thì lấy giá bán thường
    const sellVatVal = cols.exportPriceVat !== -1 ? parseNumberCell(row[cols.exportPriceVat]) : 0;
    const sellPlainVal = cols.exportPrice !== -1 ? parseNumberCell(row[cols.exportPrice]) : 0;
    const exportPrice = Math.round(sellVatVal > 0 ? sellVatVal : sellPlainVal);

    // Khớp ĐVT (chuẩn hóa "Cuồn" -> "Cuộn"), nếu chưa có thì tự tạo mới
    let unitId = defaultUnitId;
    if (rawUnit) {
      let cleanUnitName = rawUnit;
      if (normalizeVN(cleanUnitName) === 'cuon') cleanUnitName = 'Cuộn';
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

    // Kiểm tra hàng hóa đã tồn tại (theo Mã hoặc theo Tên) -> tự cập nhật giá
    const existing = (rawCode && byCode.get(rawCode.toUpperCase())) || byName.get(normName);
    if (existing) {
      const nextImport = importPrice > 0 ? importPrice : Number(existing.default_import_price || 0);
      const nextExport = exportPrice > 0 ? exportPrice : Number(existing.default_export_price || 0);
      db.updateProductPrices(existing.id, nextImport, nextExport, username);
      existing.default_import_price = nextImport;
      existing.default_export_price = nextExport;
      updated++;
      continue;
    }

    // Thêm mới & tự sinh mã hàng nếu file Excel chưa có cột Mã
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
      default_import_price: importPrice,
      default_export_price: exportPrice,
      note: `Import Excel (${firstSheet})`
    }, [], username);

    const createdObj = {
      id: newId,
      code: finalCode,
      name,
      default_import_price: importPrice,
      default_export_price: exportPrice
    };
    byCode.set(finalCode.toUpperCase(), createdObj);
    byName.set(normName, createdObj);
    inserted++;
  }

  return { inserted, updated, skipped, unitsCreated, sheetName: firstSheet };
}

module.exports = { exportTableToExcel, importProductsFromExcel, detectColumns, normalizeVN };
