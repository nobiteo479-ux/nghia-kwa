const XLSX = require('xlsx');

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

async function importProductsFromExcel(filePath, db) {
  const wb = XLSX.readFile(filePath);
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) throw new Error('File Excel không có dữ liệu!');
  const ws = wb.Sheets[firstSheet];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1 });

  const master = db.getMasterData();
  const units = master.units;
  const groups = master.groups;
  const defaultUnitId = units[0]?.id;

  let imported = 0;
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const code = String(row[0] || '').trim();
    const name = String(row[1] || '').trim();
    if (!code || !name) continue;

    const unitName = String(row[2] || '').trim().toLowerCase();
    const groupName = String(row[3] || '').trim().toLowerCase();
    const minStock = Number(row[4] || 0);
    const maxStock = Number(row[5] || 0);
    const importPrice = Number(row[6] || 0);

    const matchedUnit = units.find((u) => u.name.toLowerCase() === unitName || u.code.toLowerCase() === unitName);
    const matchedGroup = groups.find((g) => g.name.toLowerCase() === groupName || g.code.toLowerCase() === groupName);

    try {
      db.saveProduct({
        code,
        barcode: code,
        name,
        group_id: matchedGroup ? matchedGroup.id : null,
        base_unit_id: matchedUnit ? matchedUnit.id : defaultUnitId,
        min_stock: minStock,
        max_stock: maxStock,
        default_import_price: importPrice,
        default_export_price: 0,
        note: 'Import từ Excel'
      });
      imported++;
    } catch {
      // Bỏ qua mã trùng
    }
  }
  return imported;
}

module.exports = { exportTableToExcel, importProductsFromExcel };
