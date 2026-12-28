const ExcelJS = require('exceljs');

async function exportTableToExcel({ title, companyName, columns, rows, filePath }) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('BaoCao');

  ws.mergeCells(1, 1, 1, columns.length);
  ws.getCell(1, 1).value = companyName || 'CÔNG TY CP CẤP NƯỚC KIẾN TƯỜNG - XÍ NGHIỆP CẤP NƯỚC MỘC HÓA';
  ws.getCell(1, 1).font = { bold: true, size: 11, color: { argb: 'FF1F4E78' } };

  ws.mergeCells(2, 1, 2, columns.length);
  ws.getCell(2, 1).value = (title || 'BÁO CÁO KHO').toUpperCase();
  ws.getCell(2, 1).font = { bold: true, size: 14 };
  ws.getCell(2, 1).alignment = { horizontal: 'center' };

  const headerRow = ws.getRow(4);
  columns.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col.label;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0078D4' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
    ws.getColumn(idx + 1).width = col.width || 18;
  });

  rows.forEach((r, rIdx) => {
    const row = ws.getRow(5 + rIdx);
    columns.forEach((col, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      const val = r[col.key];
      cell.value = val !== undefined && val !== null ? val : '';
      if (col.isNumber) {
        cell.numFmt = '#,##0.##';
        cell.alignment = { horizontal: 'right' };
      }
      cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
    });
  });

  await wb.xlsx.writeFile(filePath);
  return filePath;
}

async function importProductsFromExcel(filePath, db) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('File Excel không có dữ liệu!');

  const units = db.getMasterData().units;
  const groups = db.getMasterData().groups;
  const defaultUnitId = units[0]?.id;

  let imported = 0;
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return; // Bỏ qua dòng tiêu đề
    const code = String(row.getCell(1).value || '').trim();
    const name = String(row.getCell(2).value || '').trim();
    if (!code || !name) return;

    const unitName = String(row.getCell(3).value || '').trim().toLowerCase();
    const groupName = String(row.getCell(4).value || '').trim().toLowerCase();
    const minStock = Number(row.getCell(5).value || 0);
    const maxStock = Number(row.getCell(6).value || 0);
    const importPrice = Number(row.getCell(7).value || 0);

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
  });
  return imported;
}

module.exports = { exportTableToExcel, importProductsFromExcel };
