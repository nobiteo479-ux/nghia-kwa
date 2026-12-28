// Bộ mẫu in đa dạng cho phần mềm Quản lý Kho Desktop
// Hỗ trợ: A4 Chuẩn kế toán, A5 Gọn, Bill nhiệt K80, Phiếu giao nhận kỹ thuật (không giá), Tem nhãn Barcode

const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

function readTriple(num, showZeroHundred) {
  const tr = Math.floor(num / 100);
  const ch = Math.floor((num % 100) / 10);
  const dv = num % 10;
  let res = '';
  if (tr > 0 || showZeroHundred) {
    res += DIGITS[tr] + ' trăm ';
  }
  if (ch === 0 && dv > 0 && (tr > 0 || showZeroHundred)) {
    res += 'lẻ ' + DIGITS[dv];
  } else if (ch === 1) {
    res += 'mười' + (dv === 5 ? ' lăm' : dv > 0 ? ' ' + DIGITS[dv] : '');
  } else if (ch > 1) {
    res += DIGITS[ch] + ' mươi' + (dv === 1 ? ' mốt' : dv === 5 ? ' lăm' : dv > 0 ? ' ' + DIGITS[dv] : '');
  } else if (dv > 0) {
    res += DIGITS[dv];
  }
  return res.trim();
}

function readMoneyVN(amount) {
  const n = Math.round(Math.abs(Number(amount || 0)));
  if (n === 0) return 'Không đồng';
  const units = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ'];
  const groups = [];
  let temp = n;
  while (temp > 0) {
    groups.push(temp % 1000);
    temp = Math.floor(temp / 1000);
  }
  let parts = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    if (groups[i] > 0) {
      const showZero = i < groups.length - 1;
      parts.push(readTriple(groups[i], showZero) + (units[i] ? ' ' + units[i] : ''));
    }
  }
  const text = parts.join(' ').replace(/\s+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1) + ' đồng';
}

const VOUCHER_TITLES = {
  PN: 'PHIẾU NHẬP KHO',
  PX: 'PHIẾU XUẤT KHO',
  CK: 'PHIẾU CHUYỂN KHO NỘI BỘ',
  CM: 'PHIẾU CHUYỂN KHO CHUYỂN MÃ',
  MH: 'PHIẾU NHẬP MUA HÀNG',
  KK: 'BIÊN BẢN ĐIỀU CHỈNH KIỂM KÊ',
  DK: 'PHIẾU NHẬP TỒN ĐẦU KỲ'
};

function renderVoucherTemplate(templateId, { company, header, items, canViewCost = true }) {
  const title = VOUCHER_TITLES[header.voucher_type] || 'CHỨNG TỪ KHO';
  const fmtNum = (n) => Number(n || 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 });
  const fmtMoney = (n) => Math.round(Number(n || 0)).toLocaleString('vi-VN');
  const showPrice = canViewCost && templateId !== 'TECH_NO_PRICE';

  // 1. MẪU BILL NHIỆT K80 (80mm)
  if (templateId === 'K80_THERMAL') {
    return `
      <div class="tpl-k80">
        <div class="k80-center"><b>${company.name}</b></div>
        <div class="k80-center k80-small">${company.address || ''}</div>
        <div class="k80-center k80-small">ĐT: ${company.phone || ''}</div>
        <div class="k80-hr"></div>
        <div class="k80-center"><b>${title}</b></div>
        <div class="k80-center k80-small">Số: ${header.voucher_no} | ${header.voucher_date}</div>
        <div class="k80-small">Kho: ${header.warehouse_name}</div>
        ${header.to_warehouse_name ? `<div class="k80-small">Đến: ${header.to_warehouse_name}</div>` : ''}
        ${header.partner_name ? `<div class="k80-small">Đ/tượng: ${header.partner_name}</div>` : ''}
        <div class="k80-hr"></div>
        <table class="k80-table">
          <thead><tr><th>Vật tư</th><th class="num">SL</th>${showPrice ? '<th class="num">T.Tiền</th>' : ''}</tr></thead>
          <tbody>
            ${items.map((it) => `<tr>
              <td>${it.product_name}<br/><span class="k80-small">${it.product_code} (${it.unit_name})</span></td>
              <td class="num">${fmtNum(it.qty_input)}</td>
              ${showPrice ? `<td class="num">${fmtMoney(it.amount)}</td>` : ''}
            </tr>`).join('')}
          </tbody>
        </table>
        <div class="k80-hr"></div>
        ${showPrice ? `<div style="display:flex;justify-content:space-between;font-weight:700"><span>TỔNG CỘNG:</span><span>${fmtMoney(header.total_amount)} đ</span></div>` : ''}
        <div class="k80-small" style="margin-top:6px">Người lập: ${header.created_by || 'admin'}</div>
        <div class="k80-small" style="margin-top:16px;display:flex;justify-content:space-between">
          <span>Thủ kho ký</span><span>Người nhận ký</span>
        </div>
      </div>
    `;
  }

  // 2. MẪU GIAO NHẬN KỸ THUẬT KHÔNG HIỆN GIÁ (A4/A5)
  if (templateId === 'TECH_NO_PRICE') {
    return `
      <div class="tpl-a4">
        <div class="doc-head">
          <div><b>${company.name}</b><br/>${company.address || ''}<br/>ĐT: ${company.phone || ''}</div>
          <div style="text-align:right"><b>PHIẾU GIAO NHẬN VẬT TƯ</b><br/><i>(Bản giao Đội kỹ thuật - Không hiện giá)</i></div>
        </div>
        <h2 class="doc-title">${title}</h2>
        <div class="doc-sub">Số: <b>${header.voucher_no}</b> — Ngày: ${header.voucher_date}</div>
        <div class="doc-meta">
          <div><b>Kho xuất/nhập:</b> ${header.warehouse_name} ${header.to_warehouse_name ? ' → ' + header.to_warehouse_name : ''}</div>
          <div><b>Đội thi công / Đối tượng:</b> ${header.partner_name || '............................................'}</div>
          <div><b>Công trình / Lý do:</b> ${header.note || '............................................'}</div>
        </div>
        <table class="doc-table">
          <thead><tr><th style="width:40px">STT</th><th style="width:110px">Mã vật tư</th><th>Tên vật tư / Quy cách</th><th style="width:65px">ĐVT</th><th class="num" style="width:75px">SL Yêu cầu</th><th class="num" style="width:75px">Thực nhận</th><th style="width:110px">Ghi chú</th></tr></thead>
          <tbody>
            ${items.map((it, i) => `<tr>
              <td style="text-align:center">${i + 1}</td><td>${it.product_code}</td><td>${it.product_name}</td>
              <td style="text-align:center">${it.unit_name}</td><td class="num"><b>${fmtNum(it.qty_input)}</b></td>
              <td></td><td>${it.note || ''}</td>
            </tr>`).join('')}
          </tbody>
        </table>
        <div class="sig-row-3">
          <div><b>Người lập phiếu</b><br/><i>(Ký, họ tên)</i><br/><br/><br/>${header.created_by || ''}</div>
          <div><b>Thủ kho xuất/nhập</b><br/><i>(Ký, họ tên)</i><br/><br/><br/>${company.storekeeper || ''}</div>
          <div><b>Đội trưởng / Người nhận</b><br/><i>(Ký, họ tên)</i><br/><br/><br/></div>
        </div>
      </div>
    `;
  }

  // 3. MẪU A5 GỌN & 4. MẪU A4 CHUẨN KẾ TOÁN (TT133/TT200)
  const isA5 = templateId === 'A5_COMPACT';
  return `
    <div class="${isA5 ? 'tpl-a5' : 'tpl-a4'}">
      <div class="doc-head">
        <div><b>${company.name}</b><br/>${company.address || ''}<br/>ĐT: ${company.phone || ''}${company.tax_code ? ' — MST: ' + company.tax_code : ''}</div>
        <div style="text-align:right"><b>Mẫu số: ${header.voucher_type === 'PX' ? '02-VT' : '01-VT'}</b><br/><i>(Ban hành theo TT 133/2016/TT-BTC)</i></div>
      </div>
      <h2 class="doc-title">${title}</h2>
      <div class="doc-sub">Số: <b>${header.voucher_no}</b> — Ngày ${header.voucher_date}</div>
      <div class="doc-meta">
        <div><b>Kho:</b> ${header.warehouse_name}${header.to_warehouse_name ? ' → <b>Kho đích:</b> ' + header.to_warehouse_name : ''}</div>
        <div><b>Đối tượng (NCC / Bộ phận):</b> ${header.partner_name || '................................'}</div>
        <div><b>Diễn giải:</b> ${header.note || ''}</div>
      </div>
      <table class="doc-table">
        <thead>
          <tr>
            <th style="width:36px">STT</th><th>Mã VT</th><th>Tên nhãn hiệu, quy cách vật tư</th><th>ĐVT</th><th class="num">Số lượng</th>
            ${showPrice ? '<th class="num">Đơn giá</th><th class="num">Thành tiền</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${items.map((it, i) => `<tr>
            <td style="text-align:center">${i + 1}</td>
            <td>${it.product_code}</td>
            <td>${it.product_name}${it.to_product_code ? ` → <i>${it.to_product_code}</i>` : ''}</td>
            <td style="text-align:center">${it.unit_name}</td>
            <td class="num">${fmtNum(it.qty_input)}</td>
            ${showPrice ? `<td class="num">${fmtMoney(it.unit_price)}</td><td class="num">${fmtMoney(it.amount)}</td>` : ''}
          </tr>`).join('')}
          ${showPrice ? `<tr><td colspan="6" style="text-align:right"><b>Tổng cộng:</b></td><td class="num"><b>${fmtMoney(header.total_amount)}</b></td></tr>` : ''}
        </tbody>
      </table>
      ${showPrice ? `<div style="margin-top:8px;font-size:${isA5 ? '10pt' : '11.5pt'}"><b>Tổng số tiền (viết bằng chữ):</b> <i>${readMoneyVN(header.total_amount)}</i>.</div>` : ''}
      <div class="sig-row">
        <div><b>Người lập phiếu</b><br/><i>(Ký, họ tên)</i><br/><br/><br/>${header.created_by || ''}</div>
        <div><b>Người giao / nhận</b><br/><i>(Ký, họ tên)</i><br/><br/><br/></div>
        <div><b>Thủ kho</b><br/><i>(Ký, họ tên)</i><br/><br/><br/>${company.storekeeper || ''}</div>
        <div><b>Kế toán trưởng / GĐ</b><br/><i>(Ký, họ tên)</i><br/><br/><br/>${company.director || ''}</div>
      </div>
    </div>
  `;
}

function renderBarcodeLabelsHTML(products, companyName) {
  return `
    <div class="tpl-labels">
      <div style="margin-bottom:8px;font-size:11pt"><b>${companyName}</b> — Tem nhãn mã vật tư kho</div>
      <div class="label-grid">
        ${products.map((p) => `
          <div class="label-card">
            <div class="label-name">${p.name}</div>
            <div class="label-code">*${p.barcode || p.code}*</div>
            <div class="label-meta">Mã: <b>${p.code}</b> | ĐVT: ${p.base_unit_name}</div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

window.PrintTemplates = { renderVoucherTemplate, renderBarcodeLabelsHTML, readMoneyVN };
