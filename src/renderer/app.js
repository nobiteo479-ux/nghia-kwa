
// Hộp thoại nội bộ HTML/CSS thay cho native alert/confirm (chữa dứt điểm lỗi kẹt phím Electron Windows)
function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function appAlert(message, title = 'Thông báo') {
  return new Promise((resolve) => {
    const ov = document.getElementById('dialogOverlay');
    document.getElementById('dlgTitle').textContent = title;
    document.getElementById('dlgMessage').textContent = String(message || '');
    document.getElementById('dlgFooter').innerHTML = '<button id="dlgOkBtn" class="btn btn-primary">Đồng ý</button>';
    ov.classList.remove('hidden');
    const done = () => { ov.classList.add('hidden'); resolve(true); };
    document.getElementById('dlgOkBtn').onclick = done;
    document.getElementById('dlgOkBtn').focus();
  });
}

function appConfirm(message, title = 'Xác nhận') {
  return new Promise((resolve) => {
    const ov = document.getElementById('dialogOverlay');
    document.getElementById('dlgTitle').textContent = title;
    document.getElementById('dlgMessage').textContent = String(message || '');
    document.getElementById('dlgFooter').innerHTML =
      '<button id="dlgCancelBtn" class="btn btn-secondary">Hủy</button>' +
      '<button id="dlgOkBtn" class="btn btn-primary">Đồng ý</button>';
    ov.classList.remove('hidden');
    const finish = (val) => { ov.classList.add('hidden'); resolve(val); };
    document.getElementById('dlgCancelBtn').onclick = () => finish(false);
    document.getElementById('dlgOkBtn').onclick = () => finish(true);
    document.getElementById('dlgOkBtn').focus();
  });
}

let state = {
  user: null,
  activeWarehouseId: null,
  currentModule: 'home',
  company: null,
  master: null,
  masterDirty: true
};

const fmtNum = (n) => Number(n || 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const fmtMoney = (n) => Math.round(Number(n || 0)).toLocaleString('vi-VN');
const todayISO = () => new Date().toISOString().slice(0, 10);
const firstDayOfMonthISO = () => todayISO().slice(0, 8) + '01';

function debounce(fn, ms = 150) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 3200);
}

async function callApi(promise) {
  const res = await promise;
  if (!res.ok) {
    await appAlert(res.error, 'Lỗi / Thông báo');
    throw new Error(res.error);
  }
  return res.data;
}

function openModal(title, bodyHtml, footerHtml = '') {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = bodyHtml;
  document.getElementById('modalFooter').innerHTML = footerHtml;
  document.getElementById('modalOverlay').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modalOverlay').classList.add('hidden');
}

// ===== ĐĂNG NHẬP & NHÂN VIÊN TỰ TẠO TÀI KHOẢN =====
async function initAuthScreen() {
  const whs = await callApi(window.api.authGetPublicWarehouses());
  const box = document.getElementById('regWhCheckboxes');
  box.innerHTML = whs.map((w, i) => `
    <label><input type="checkbox" class="reg-wh-cb" value="${w.id}" ${i === 0 ? 'checked' : ''} /> <b>${w.code}</b> — ${w.name}</label>
  `).join('') || '<div style="color:#64748b">Chưa có kho nào, hãy chọn "Tạo kho mới ngay".</div>';
}

function switchAuthTab(tab) {
  document.getElementById('tabLogin').classList.toggle('active', tab === 'login');
  document.getElementById('tabRegister').classList.toggle('active', tab === 'register');
  document.getElementById('loginForm').classList.toggle('hidden', tab !== 'login');
  document.getElementById('registerForm').classList.toggle('hidden', tab !== 'register');
  if (tab === 'register') initAuthScreen();
}

function toggleRegWhMode() {
  const mode = document.querySelector('input[name="whMode"]:checked').value;
  document.getElementById('regExistingWhBox').classList.toggle('hidden', mode !== 'EXISTING');
  document.getElementById('regNewWhBox').classList.toggle('hidden', mode !== 'NEW');
}

async function handleLogin(e) {
  e.preventDefault();
  const user = await callApi(window.api.authLogin({
    username: document.getElementById('loginUser').value,
    password: document.getElementById('loginPass').value
  }));
  enterApp(user);
}

async function handleRegister(e) {
  e.preventDefault();
  const mode = document.querySelector('input[name="whMode"]:checked').value;
  const checkedIds = [...document.querySelectorAll('.reg-wh-cb:checked')].map((el) => Number(el.value));
  const payload = {
    full_name: document.getElementById('regFullName').value,
    department: document.getElementById('regDept').value,
    username: document.getElementById('regUser').value,
    password: document.getElementById('regPass').value,
    warehouse_mode: mode,
    warehouse_ids: checkedIds,
    new_warehouse: mode === 'NEW' ? {
      code: document.getElementById('regNewWhCode').value,
      name: document.getElementById('regNewWhName').value,
      address: document.getElementById('regNewWhAddr').value
    } : null
  };
  const user = await callApi(window.api.authRegister(payload));
  showToast(`Chào mừng ${user.full_name}! Tài khoản đã sẵn sàng.`);
  enterApp(user);
}

async function enterApp(user) {
  state.user = user;
  state.activeWarehouseId = user.default_warehouse_id || user.warehouses[0]?.id || null;
  state.masterDirty = true;
  document.getElementById('authScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
  renderHeaderUserAndWarehouses();
  await switchModule('home');
}

async function handleLogout() {
  await callApi(window.api.authLogout());
  state.user = null;
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('authScreen').classList.remove('hidden');
  initAuthScreen();
}

function renderHeaderUserAndWarehouses() {
  const u = state.user;
  document.getElementById('hdrUserBadge').textContent = `👤 ${u.full_name} (${u.role})`;
  const sel = document.getElementById('activeWhSelect');
  const allOpt = u.role === 'ADMIN' ? '<option value="">-- Tất cả các kho --</option>' : '';
  sel.innerHTML = allOpt + u.warehouses.map((w) => `<option value="${w.id}" ${w.id == state.activeWarehouseId ? 'selected' : ''}>${w.code} - ${w.name}</option>`).join('');
}

async function handleSwitchActiveWarehouse(val) {
  state.activeWarehouseId = val ? Number(val) : null;
  if (state.activeWarehouseId) {
    state.user = await callApi(window.api.authSwitchWarehouse(state.activeWarehouseId));
  }
  state.masterDirty = true;
  showToast('Đã chuyển kho làm việc!');
  switchModule(state.currentModule);
}

async function refreshGlobalState(force = false) {
  if (!state.company || force) {
    state.company = await callApi(window.api.getCompanyInfo());
    const dbPath = await callApi(window.api.getDbPath());
    document.getElementById('hdrCompanyName').textContent = state.company.name;
    document.getElementById('hdrCompanySub').textContent = `${state.company.phone || ''}  |  ${state.company.address || ''}`;
    document.getElementById('footerDbPath').textContent = dbPath;
    document.getElementById('footerLockDate').textContent = `Khóa sổ: ${state.company.lock_date || 'Chưa khóa'}`;
  }
  if (state.masterDirty || force || !state.master) {
    state.master = await callApi(window.api.getMasterData(state.activeWarehouseId));
    state.masterDirty = false;
  }
}

async function switchModule(mod) {
  state.currentModule = mod;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.mod === mod));
  await refreshGlobalState();
  const ws = document.getElementById('workspace');

  if (mod === 'home') return renderHome(ws);
  if (mod === 'system') return renderSystem(ws);
  if (mod === 'catalog') return renderCatalog(ws);
  if (mod === 'purchase') return renderPurchase(ws);
  if (mod === 'inventory') return renderInventory(ws);
  if (mod === 'reports') return renderReportsHub(ws);
}

// ===== 1. TRANG CHỦ =====
async function renderHome(ws) {
  const year = new Date().getFullYear();
  const dash = await callApi(window.api.reportDashboard({ year, warehouseId: state.activeWarehouseId }));
  const canCost = state.user?.can_view_cost;
  ws.innerHTML = `
    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label">Tổng số mã vật tư đang quản lý</div>
        <div class="kpi-val">${fmtNum(dash.kpi.total_products)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Tổng giá trị tồn kho (theo kho đang chọn)</div>
        <div class="kpi-val">${canCost ? fmtMoney(dash.kpi.total_inventory_value) + ' đ' : '*** (Ẩn theo phân quyền)'}</div>
      </div>
      <div class="kpi-card ${dash.kpi.low_stock_count > 0 ? 'warn' : ''}">
        <div class="kpi-label">Vật tư dưới mức tồn tối thiểu</div>
        <div class="kpi-val">${fmtNum(dash.kpi.low_stock_count)} mã</div>
      </div>
    </div>
    <div class="zone-box">
      <div class="zone-title">Tổng hợp Nhập - Xuất theo tháng (Năm ${year})</div>
      <table class="data-table">
        <thead><tr><th>Tháng</th><th class="num">Giá trị Nhập kho</th><th class="num">Giá trị Xuất kho</th></tr></thead>
        <tbody>
          ${dash.monthly.length ? dash.monthly.map((m) => `<tr><td>${m.ym}</td><td class="num">${canCost ? fmtMoney(m.total_in) : '***'}</td><td class="num">${canCost ? fmtMoney(m.total_out) : '***'}</td></tr>`).join('') : '<tr><td colspan="3" style="text-align:center;color:#64748b">Chưa có phát sinh trong năm nay. Nhấn <b>F2</b> để lập Phiếu nhập kho nhanh.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

// ===== 2. HỆ THỐNG =====
function renderSystem(ws) {
  const isAdmin = state.user?.role === 'ADMIN';
  ws.innerHTML = `
    <div class="adaline-grid">
      <div class="left-zones">
        <div class="zone-box">
          <div class="zone-title">Tiện ích & Phân quyền</div>
          <div class="tile-grid">
            <button class="tile tile-blue" onclick="importProductsExcel()">Nhập dữ liệu Hàng hóa (Excel)</button>
            <button class="tile tile-blue" onclick="openAuditLogs()">Nhật ký hệ thống</button>
            <button class="tile tile-blue" onclick="openVoucherModal('DK')">Nhập Tồn kho đầu kỳ</button>
            ${isAdmin ? '<button class="tile tile-teal" onclick="openUsersManagerModal()">Quản lý Tài khoản & Phân quyền</button>' : ''}
          </div>
        </div>
        <div class="zone-box">
          <div class="zone-title">Thông tin công ty, Mẫu in & Khóa sổ</div>
          <div class="tile-grid">
            <button class="tile tile-green" onclick="openCompanyModal()">Thông tin Công ty & Mẫu in mặc định</button>
            <button class="tile tile-green" onclick="openCompanyModal()">Khóa sổ Chứng từ</button>
            <button class="tile tile-teal" onclick="openGitHubModal()">Cấu hình Đồng bộ GitHub</button>
          </div>
        </div>
      </div>
      <div class="right-reports">
        <div class="zone-title">Sao lưu & Khôi phục dữ liệu</div>
        <button class="report-link" onclick="backupLocalNow()">💾 Sao lưu dữ liệu ra file cục bộ (.db)</button>
        <button class="report-link" onclick="restoreLocalNow()">📂 Phục hồi dữ liệu từ file cục bộ</button>
        <button class="report-link" onclick="quickGitHubBackup()">☁️ Sao lưu lên GitHub Private Repo ngay</button>
        <button class="report-link" onclick="openGitHubRestoreModal()">🔄 Khôi phục dữ liệu từ GitHub</button>
        <button class="report-link" onclick="checkAppUpdateNow()">⬆️ Kiểm tra cập nhật phần mềm (GitHub Releases)</button>
        <button class="report-link" onclick="openAboutModal()">ℹ️ Thông tin phần mềm & Người phát triển</button>
      </div>
    </div>
  `;
}

// ===== 3. DANH MỤC =====
function renderCatalog(ws) {
  ws.innerHTML = `
    <div class="adaline-grid">
      <div class="left-zones">
        <div class="zone-box">
          <div class="zone-title">Nhập liệu</div>
          <div class="tile-grid">
            <button class="tile tile-blue" onclick="openProductModal()">Thêm Hàng hóa / Vật tư</button>
            <button class="tile tile-blue" onclick="openPartnerModal('NCC')">Thêm mới Nhà cung cấp</button>
            <button class="tile tile-blue" onclick="openPartnerModal('BO_PHAN')">Thêm Bộ phận / Đội thi công</button>
            <button class="tile tile-blue" onclick="openWarehouseModal()">Tạo Kho hàng mới</button>
            <button class="tile tile-blue" onclick="openLocationModal()">Thêm Vị trí / Kệ kho</button>
            <button class="tile tile-blue" onclick="openUnitOrGroupModal('unit')">Thêm Đơn vị tính</button>
          </div>
        </div>
        <div class="zone-box">
          <div class="zone-title">Bảng kê Danh mục</div>
          <div class="tile-grid">
            <button class="tile tile-green" onclick="openProductsList()">Danh sách Hàng hóa (${state.master.products.length})</button>
            <button class="tile tile-green" onclick="openPartnersList('NCC')">Bảng kê Nhà cung cấp</button>
            <button class="tile tile-green" onclick="openPartnersList('BO_PHAN')">Bảng kê Bộ phận / Đội</button>
            <button class="tile tile-green" onclick="openUnitOrGroupModal('group')">Phân nhóm Hàng hóa</button>
          </div>
        </div>
      </div>
      <div class="right-reports">
        <div class="zone-title">Danh mục khác & Mã vạch</div>
        <button class="report-link" onclick="openUnitsList()">Danh mục Đơn vị tính</button>
        <button class="report-link" onclick="openLocationsList()">Danh mục Vị trí kho</button>
        <button class="report-link" onclick="openRenameCodeModal()">Đổi mã Hàng hóa</button>
        <button class="report-link" onclick="openBarcodePrintModal()">🏷️ In tem nhãn Barcode vật tư</button>
        <button class="report-link" onclick="importProductsExcel()">Import Hàng hóa từ Excel</button>
      </div>
    </div>
  `;
}

// ===== 4. MUA HÀNG =====
function renderPurchase(ws) {
  ws.innerHTML = `
    <div class="adaline-grid">
      <div class="left-zones">
        <div class="zone-box">
          <div class="zone-title">Nhập liệu Mua hàng</div>
          <div class="tile-grid">
            <button class="tile tile-blue" onclick="openVoucherModal('MH')">Hóa đơn mua hàng (Nhập NCC)</button>
            <button class="tile tile-blue" onclick="openPartnerModal('NCC')">Thêm Nhà cung cấp mới</button>
          </div>
        </div>
        <div class="zone-box">
          <div class="zone-title">Bảng kê Mua hàng</div>
          <div class="tile-grid">
            <button class="tile tile-green" onclick="openVoucherList('MH', 'Bảng kê Hóa đơn mua hàng')">Bảng kê Hóa đơn mua hàng</button>
          </div>
        </div>
      </div>
      <div class="right-reports">
        <div class="zone-title">Báo cáo Mua hàng</div>
        <button class="report-link" onclick="openVoucherList('MH', 'Báo cáo Tổng hợp hàng nhập mua')">Báo cáo Tổng hợp hàng nhập mua</button>
      </div>
    </div>
  `;
}

// ===== 5. TỒN KHO =====
function renderInventory(ws) {
  ws.innerHTML = `
    <div class="adaline-grid">
      <div class="left-zones">
        <div class="zone-box">
          <div class="zone-title">Nhập liệu Tồn kho</div>
          <div class="tile-grid">
            <button class="tile tile-blue" onclick="openVoucherModal('PN')">Phiếu nhập kho (F2)</button>
            <button class="tile tile-blue" onclick="openVoucherModal('PX')">Phiếu xuất kho (F3)</button>
            <button class="tile tile-blue" onclick="openVoucherModal('CK')">Phiếu chuyển kho (F4)</button>
            <button class="tile tile-blue" onclick="openVoucherModal('CM')">Chuyển kho chuyển mã</button>
            <button class="tile tile-blue" onclick="openCalcCostModal()">Tính giá vốn (BQGQ)</button>
            <button class="tile tile-teal" onclick="openVoucherModal('KK')">Kiểm kê kho (Điều chỉnh)</button>
          </div>
        </div>
        <div class="zone-box">
          <div class="zone-title">Bảng kê Chứng từ kho</div>
          <div class="tile-grid">
            <button class="tile tile-green" onclick="openVoucherList('PN', 'Bảng kê Phiếu nhập kho')">Bảng kê Phiếu nhập kho</button>
            <button class="tile tile-green" onclick="openVoucherList('PX', 'Bảng kê Phiếu xuất kho')">Bảng kê Phiếu xuất kho</button>
            <button class="tile tile-green" onclick="openVoucherList('CK', 'Bảng kê Phiếu chuyển kho')">Bảng kê Phiếu chuyển kho</button>
            <button class="tile tile-green" onclick="openVoucherList('CM', 'Bảng kê Chuyển kho chuyển mã')">B.kê Chuyển kho chuyển mã</button>
            <button class="tile tile-green" onclick="openVoucherList('KK', 'Bảng kê Kiểm kê kho')">Bảng kê Kiểm kê kho</button>
            <button class="tile tile-green" onclick="openVoucherList('', 'Tất cả Chứng từ kho')">Tất cả Chứng từ kho</button>
          </div>
        </div>
      </div>
      <div class="right-reports">
        <div class="zone-title">Báo cáo Tồn kho</div>
        <button class="report-link" onclick="openNXTReport()">Báo cáo Tổng hợp Nhập xuất tồn (F5)</button>
        <button class="report-link" onclick="openStockCardModal()">Báo cáo Thẻ kho / Sổ chi tiết hàng hóa</button>
        <button class="report-link" onclick="openMinMaxReport('UNDER')">BC hàng tồn dưới SL tối thiểu</button>
        <button class="report-link" onclick="openMinMaxReport('OVER')">BC hàng tồn trên SL tối đa</button>
        <button class="report-link" onclick="openMultiUnitReport()">BC tồn kho nhiều đơn vị tính</button>
        <button class="report-link" onclick="openLocationStockReport()">BC Tồn kho theo vị trí kho</button>
      </div>
    </div>
  `;
}

// ===== 6. BÁO CÁO QUẢN TRỊ =====
function renderReportsHub(ws) {
  ws.innerHTML = `
    <div class="zone-box">
      <div class="zone-title">Báo cáo quản trị kho tổng hợp</div>
      <div class="tile-grid">
        <button class="tile tile-green" onclick="openNXTReport()">Tổng hợp Nhập - Xuất - Tồn</button>
        <button class="tile tile-green" onclick="openStockCardModal()">Thẻ kho chi tiết từng vật tư</button>
        <button class="tile tile-green" onclick="openMinMaxReport('UNDER')">Cảnh báo tồn dưới tối thiểu</button>
        <button class="tile tile-green" onclick="openMinMaxReport('OVER')">Cảnh báo tồn vượt tối đa</button>
        <button class="tile tile-green" onclick="openMultiUnitReport()">Tồn kho nhiều đơn vị tính</button>
        <button class="tile tile-green" onclick="openLocationStockReport()">Tồn kho theo vị trí / kệ</button>
      </div>
    </div>
  `;
}

// ===== TÌM KIẾM NHANH TOÀN HỆ THỐNG (CTRL+K) =====
function openQuickSearch() {
  openModal('Tìm kiếm nhanh vật tư & Kiểm tra tồn tức thì (Ctrl+K)', `
    <input id="qsInput" style="width:100%;padding:9px 12px;font-size:14px" placeholder="Gõ Mã vật tư, Barcode hoặc Tên vật tư..." oninput="debouncedQuickSearch(this.value)" />
    <div id="qsResults" style="margin-top:10px;max-height:55vh;overflow-y:auto"></div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng (Esc)</button>`);
  setTimeout(() => document.getElementById('qsInput')?.focus(), 50);
  renderQuickSearchResults('');
}

const debouncedQuickSearch = debounce((q) => renderQuickSearchResults(q), 120);

function renderQuickSearchResults(q) {
  const kw = (q || '').trim().toLowerCase();
  const list = state.master.products.filter((p) =>
    !kw || p.code.toLowerCase().includes(kw) || p.name.toLowerCase().includes(kw) || (p.barcode || '').toLowerCase().includes(kw)
  ).slice(0, 60);
  document.getElementById('qsResults').innerHTML = `
    <table class="data-table">
      <thead><tr><th>Mã</th><th>Tên vật tư</th><th>ĐVT</th><th class="num">Tồn hiện tại</th><th>Thao tác nhanh</th></tr></thead>
      <tbody>
        ${list.map((p) => `<tr>
          <td><b>${p.code}</b></td><td>${p.name}</td><td>${p.base_unit_name}</td>
          <td class="num"><b>${fmtNum(p.current_stock)}</b></td>
          <td><button class="btn-mini" onclick="closeModal();openStockCardFor(${p.id})">Xem Thẻ kho</button></td>
        </tr>`).join('') || '<tr><td colspan="5" style="text-align:center">Không tìm thấy vật tư phù hợp.</td></tr>'}
      </tbody>
    </table>
  `;
}

async function openStockCardFor(prodId) {
  await openStockCardModal();
  const sel = document.getElementById('scProd');
  if (sel) { sel.value = prodId; loadStockCardData(); }
}

// ===== MODAL LẬP CHỨNG TỪ (HỖ TRỢ QUÉT BARCODE + NHÂN BẢN PHIẾU) =====
let draftItems = [];
function openVoucherModal(type, prefill = null) {
  const titles = {
    DK: 'Nhập Tồn kho đầu kỳ', PN: 'Lập Phiếu nhập kho', PX: 'Lập Phiếu xuất kho',
    CK: 'Lập Phiếu chuyển kho', CM: 'Lập Phiếu chuyển kho chuyển mã',
    KK: 'Phiếu Kiểm kê điều chỉnh (+ Thừa / - Thiếu)', MH: 'Lập Hóa đơn mua hàng'
  };
  draftItems = prefill ? JSON.parse(JSON.stringify(prefill.items)) : [];
  const defaultWh = prefill?.warehouse_id || state.activeWarehouseId || state.master.warehouses[0]?.id;
  const whOpts = state.master.warehouses.map((w) => `<option value="${w.id}" ${w.id == defaultWh ? 'selected' : ''}>${w.code} - ${w.name}</option>`).join('');
  const partnerOpts = `<option value="">-- Không chọn --</option>` + state.master.partners.map((p) => `<option value="${p.id}" ${p.id == prefill?.partner_id ? 'selected' : ''}>[${p.type}] ${p.code} - ${p.name}</option>`).join('');
  const showDestWh = type === 'CK' || type === 'CM';

  openModal(titles[type] || 'Lập chứng từ', `
    <div class="form-grid-3">
      <div class="form-group"><label>Ngày chứng từ</label><input type="date" id="vDate" value="${todayISO()}" /></div>
      <div class="form-group"><label>Kho nguồn / Kho chính</label><select id="vWh">${whOpts}</select></div>
      ${showDestWh
        ? `<div class="form-group"><label>Kho đích</label><select id="vToWh">${state.master.warehouses.map((w, idx) => `<option value="${w.id}" ${(state.master.warehouses.length > 1 ? idx === 1 : idx === 0) ? 'selected' : ''}>${escHtml(w.code)} - ${escHtml(w.name)}</option>`).join('')}</select></div>`
        : `<div class="form-group"><label>Đối tượng (NCC / Đội nhận)</label><select id="vPartner">${partnerOpts}</select></div>`}
    </div>
    <div class="form-group" style="margin-top:8px">
      <label>Diễn giải / Ghi chú (Công trình, lý do xuất nhập)</label>
      <input id="vNote" value="${prefill?.note || ''}" placeholder="Nhập diễn giải chứng từ..." />
    </div>
    <div class="barcode-bar">
      <span>⚡ Quét Barcode / Gõ mã nhanh:</span>
      <input id="vQuickScan" placeholder="Quét mã vạch hoặc gõ mã vật tư rồi nhấn Enter (+1 SL tự động)..." onkeydown="handleQuickScanKey(event, '${type}')" />
      <button class="btn btn-primary" onclick="addVoucherLine('${type}')">+ Thêm dòng</button>
    </div>
    <table class="data-table">
      <thead>
        <tr>
          <th>Hàng hóa</th>
          ${type === 'CM' ? '<th>Sang Mã hàng mới</th><th>SL mới (ĐVT gốc)</th>' : ''}
          <th>ĐVT</th>
          <th class="num">Số lượng</th>
          <th class="num">Đơn giá</th>
          <th>Vị trí</th>
          <th></th>
        </tr>
      </thead>
      <tbody id="vLinesBody"></tbody>
    </table>
  `, `
    <button class="btn btn-secondary" onclick="closeModal()">Hủy (Esc)</button>
    <button class="btn btn-primary" onclick="submitVoucher('${type}', true)">💾 Lưu & In ngay</button>
    <button class="btn btn-success" onclick="submitVoucher('${type}', false)">💾 Lưu chứng từ</button>
  `);
  if (draftItems.length === 0) addVoucherLine(type);
  else renderVoucherLines(type);
  setTimeout(() => document.getElementById('vQuickScan')?.focus(), 60);
}

function handleQuickScanKey(e, type) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const code = e.target.value.trim().toLowerCase();
  if (!code) return;
  const prod = state.master.products.find((p) => p.code.toLowerCase() === code || (p.barcode || '').toLowerCase() === code);
  if (!prod) {
    showToast(`Không tìm thấy mã "${e.target.value}"!`);
    e.target.select();
    return;
  }
  const existing = draftItems.find((it) => it.product_id === prod.id);
  if (existing) {
    existing.qty_input = Number(existing.qty_input) + 1;
  } else {
    draftItems.push({
      product_id: prod.id, to_product_id: prod.id, unit_id: prod.base_unit_id, conversion_rate: 1,
      qty_input: 1, to_qty_base: 1, unit_price: prod.default_import_price || 0, location_id: ''
    });
  }
  e.target.value = '';
  renderVoucherLines(type);
  showToast(`+1 ${prod.name}`);
}

function addVoucherLine(type) {
  const prods = state.master.products;
  if (!prods.length) return appAlert('Chưa có Hàng hóa trong Danh mục! Hãy thêm Hàng hóa trước.');
  const p0 = prods[0];
  draftItems.push({
    product_id: p0.id, to_product_id: p0.id, unit_id: p0.base_unit_id, conversion_rate: 1,
    qty_input: 1, to_qty_base: 1, unit_price: p0.default_import_price || 0, location_id: ''
  });
  renderVoucherLines(type);
}

function renderVoucherLines(type) {
  const tbody = document.getElementById('vLinesBody');
  const prodOpts = (sel) => state.master.products.map((p) => `<option value="${p.id}" ${p.id == sel ? 'selected' : ''}>${p.code} - ${p.name}</option>`).join('');
  const locOpts = (sel) => `<option value="">--</option>` + state.master.locations.map((l) => `<option value="${l.id}" ${l.id == sel ? 'selected' : ''}>${l.code}</option>`).join('');

  tbody.innerHTML = draftItems.map((it, idx) => {
    const p = state.master.products.find((x) => x.id == it.product_id) || state.master.products[0];
    const convs = state.master.conversions.filter((c) => c.product_id == p.id);
    const unitOpts = [
      `<option value="${p.base_unit_id}|1" ${it.unit_id == p.base_unit_id ? 'selected' : ''}>${p.base_unit_name} (x1)</option>`,
      ...convs.map((c) => `<option value="${c.unit_id}|${c.conversion_rate}" ${it.unit_id == c.unit_id ? 'selected' : ''}>${c.unit_name} (x${c.conversion_rate})</option>`)
    ].join('');

    return `<tr>
      <td><select onchange="onLineProdChange(${idx}, this.value, '${type}')">${prodOpts(it.product_id)}</select></td>
      ${type === 'CM' ? `
        <td><select onchange="draftItems[${idx}].to_product_id=Number(this.value)">${prodOpts(it.to_product_id)}</select></td>
        <td><input type="number" step="any" style="width:75px" value="${it.to_qty_base}" onchange="draftItems[${idx}].to_qty_base=Number(this.value)" /></td>
      ` : ''}
      <td><select onchange="onLineUnitChange(${idx}, this.value)">${unitOpts}</select></td>
      <td><input type="number" step="any" style="width:75px" value="${it.qty_input}" onchange="draftItems[${idx}].qty_input=Number(this.value)" /></td>
      <td><input type="number" step="any" style="width:100px" value="${it.unit_price}" onchange="draftItems[${idx}].unit_price=Number(this.value)" /></td>
      <td><select onchange="draftItems[${idx}].location_id=this.value?Number(this.value):null">${locOpts(it.location_id)}</select></td>
      <td><button class="btn btn-danger" style="padding:3px 7px" onclick="draftItems.splice(${idx},1);renderVoucherLines('${type}')">✕</button></td>
    </tr>`;
  }).join('');
}

function onLineProdChange(idx, prodId, type) {
  const p = state.master.products.find((x) => x.id == prodId);
  draftItems[idx].product_id = Number(prodId);
  draftItems[idx].unit_id = p.base_unit_id;
  draftItems[idx].conversion_rate = 1;
  draftItems[idx].unit_price = p.default_import_price || 0;
  renderVoucherLines(type);
}

function onLineUnitChange(idx, val) {
  const [uid, rate] = val.split('|').map(Number);
  draftItems[idx].unit_id = uid;
  draftItems[idx].conversion_rate = rate;
}

async function submitVoucher(type, printAfter = false) {
  if (!draftItems || draftItems.length === 0) {
    return appAlert('Phiếu phải có ít nhất 1 dòng hàng hóa!');
  }
  if (type !== 'KK' && draftItems.some((it) => Number(it.qty_input) <= 0)) {
    return appAlert('Số lượng trên từng dòng phải lớn hơn 0!');
  }
  const payload = {
    voucher_type: type,
    voucher_date: document.getElementById('vDate').value,
    warehouse_id: Number(document.getElementById('vWh').value),
    to_warehouse_id: document.getElementById('vToWh') ? Number(document.getElementById('vToWh').value) : null,
    partner_id: document.getElementById('vPartner') && document.getElementById('vPartner').value ? Number(document.getElementById('vPartner').value) : null,
    note: document.getElementById('vNote').value,
    items: draftItems
  };
  const res = await callApi(window.api.createVoucher(payload));
  state.masterDirty = true;
  closeModal();
  showToast(`Đã lưu chứng từ ${res.voucher_no}!`);
  await switchModule(state.currentModule);
  if (printAfter) openPrintPreviewModal(res.id);
}

// ===== BẢNG KÊ CHỨNG TỪ (TÌM NHANH + NHÂN BẢN + CHỌN MẪU IN) =====
async function openVoucherList(type, title) {
  openModal(title, `
    <div class="filter-bar">
      <div class="form-group" style="flex:1"><label>Tìm nhanh (Số phiếu, Diễn giải, Đối tượng)</label><input id="vlSearch" placeholder="Gõ để lọc tức thì..." oninput="debouncedLoadVoucherList('${type}', '${title}')" /></div>
      <div class="form-group"><label>Từ ngày</label><input type="date" id="vlFrom" value="${firstDayOfMonthISO()}" onchange="loadVoucherListData('${type}', '${title}')" /></div>
      <div class="form-group"><label>Đến ngày</label><input type="date" id="vlTo" value="${todayISO()}" onchange="loadVoucherListData('${type}', '${title}')" /></div>
    </div>
    <div id="vlTableWrap"></div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
  loadVoucherListData(type, title);
}

const debouncedLoadVoucherList = debounce((t, title) => loadVoucherListData(t, title), 150);

async function loadVoucherListData(type, title) {
  const list = await callApi(window.api.listVouchers({
    voucher_type: type || undefined,
    warehouse_id: state.activeWarehouseId || undefined,
    from_date: document.getElementById('vlFrom')?.value || undefined,
    to_date: document.getElementById('vlTo')?.value || undefined,
    search: document.getElementById('vlSearch')?.value?.trim() || undefined
  }));
  const canCost = state.user?.can_view_cost;
  document.getElementById('vlTableWrap').innerHTML = `
    <table class="data-table">
      <thead><tr><th>Số phiếu</th><th>Loại</th><th>Ngày</th><th>Kho</th><th>Đối tượng</th><th>Diễn giải</th><th class="num">Tổng tiền</th><th>Thao tác</th></tr></thead>
      <tbody>
        ${list.map((v) => `<tr>
          <td><b>${v.voucher_no}</b></td><td>${v.voucher_type}</td><td>${v.voucher_date}</td>
          <td>${v.warehouse_name}${v.to_warehouse_name ? ' → ' + v.to_warehouse_name : ''}</td>
          <td>${v.partner_name || ''}</td><td>${v.note || ''}</td>
          <td class="num">${canCost ? fmtMoney(v.total_amount) : '***'}</td>
          <td style="white-space:nowrap">
            <button class="btn btn-primary" style="padding:3px 7px" onclick="openPrintPreviewModal(${v.id})" title="Chọn mẫu in & Xem trước">🖨️ In</button>
            <button class="btn btn-secondary" style="padding:3px 7px" onclick="duplicateVoucher(${v.id})" title="Nhân bản phiếu này">📋 Copy</button>
            <button class="btn btn-danger" style="padding:3px 7px" onclick="deleteVoucherUI(${v.id}, '${type}', '${title}')">Xóa</button>
          </td>
        </tr>`).join('') || '<tr><td colspan="8" style="text-align:center">Không có chứng từ nào trong khoảng lọc này.</td></tr>'}
      </tbody>
    </table>
  `;
}

async function duplicateVoucher(id) {
  const { header, items } = await callApi(window.api.getVoucherDetail(id));
  openVoucherModal(header.voucher_type, {
    warehouse_id: header.warehouse_id,
    partner_id: header.partner_id,
    note: `Nhân bản từ ${header.voucher_no}: ${header.note || ''}`,
    items: items.map((it) => ({
      product_id: it.product_id, to_product_id: it.to_product_id, unit_id: it.unit_id,
      conversion_rate: it.conversion_rate, qty_input: it.qty_input, to_qty_base: it.to_qty_base,
      unit_price: it.unit_price, location_id: it.location_id
    }))
  });
}

async function deleteVoucherUI(id, type, title) {
  if (!(await appConfirm('Xác nhận xóa chứng từ này? Sổ kho sẽ tự động hoàn tác.'))) return;
  await callApi(window.api.deleteVoucher(id));
  state.masterDirty = true;
  showToast('Đã xóa chứng từ!');
  loadVoucherListData(type, title);
}

// ===== XEM TRƯỚC, CHỈNH SỬA TRỰC TIẾP & CHỌN NHIỀU KIỂU MẪU IN =====
let currentPrintVoucherData = null;
let printEditEnabled = true;

async function openPrintPreviewModal(voucherId) {
  currentPrintVoucherData = await callApi(window.api.getVoucherDetail(voucherId));
  printEditEnabled = true;
  const defTpl = state.company?.default_print_template || 'A4_FULL';
  openModal(`Xem trước & Chỉnh sửa trước khi in — ${currentPrintVoucherData.header.voucher_no}`, `
    <div class="filter-bar">
      <div class="form-group" style="flex:1">
        <label>Chọn kiểu mẫu in</label>
        <select id="printTplSelect" onchange="updatePrintPreview()">
          <option value="A4_FULL" ${defTpl === 'A4_FULL' ? 'selected' : ''}>1. Khổ A4 Chuẩn Kế toán (TT133 — Có giá & đọc số tiền bằng chữ)</option>
          <option value="A5_COMPACT" ${defTpl === 'A5_COMPACT' ? 'selected' : ''}>2. Khổ A5 Gọn (Tiết kiệm giấy — Đầy đủ chữ ký)</option>
          <option value="TECH_NO_PRICE" ${defTpl === 'TECH_NO_PRICE' ? 'selected' : ''}>3. Phiếu Giao nhận Đội Kỹ thuật (Ẩn đơn giá & thành tiền)</option>
          <option value="K80_THERMAL" ${defTpl === 'K80_THERMAL' ? 'selected' : ''}>4. Bill nhiệt K80 (80mm — In nhanh tại quầy kho)</option>
        </select>
      </div>
      <button id="btnTogglePrintEdit" class="btn btn-success" onclick="togglePrintEditMode()">✏️ Đang bật sửa trực tiếp</button>
      <button class="btn btn-secondary" onclick="updatePrintPreview()" title="Đặt lại nội dung gốc của phiếu">🔄 Khôi phục gốc</button>
      <button class="btn btn-primary" onclick="executePrintNow()">🖨️ In ngay</button>
    </div>
    <div class="print-edit-hint">💡 <b>Mẹo:</b> Bấm chuột trực tiếp vào bất kỳ dòng chữ nào trên tờ phiếu bên dưới (Tên công ty, Địa chỉ, SĐT, Đối tượng, Tên hàng, Số lượng, Đơn giá, Ghi chú, Người ký...) để sửa nội dung trước khi bấm <b>In ngay</b>.</div>
    <div id="printPreviewBox" class="print-preview-frame editable-mode" contenteditable="true" spellcheck="false"></div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
  updatePrintPreview();
}

function togglePrintEditMode() {
  printEditEnabled = !printEditEnabled;
  const box = document.getElementById('printPreviewBox');
  const btn = document.getElementById('btnTogglePrintEdit');
  if (box) {
    box.contentEditable = printEditEnabled ? 'true' : 'false';
    box.classList.toggle('editable-mode', printEditEnabled);
  }
  if (btn) {
    btn.className = printEditEnabled ? 'btn btn-success' : 'btn btn-secondary';
    btn.textContent = printEditEnabled ? '✏️ Đang bật sửa trực tiếp' : '🔒 Đã khóa sửa';
  }
}

function updatePrintPreview() {
  const tpl = document.getElementById('printTplSelect').value;
  const html = window.PrintTemplates.renderVoucherTemplate(tpl, {
    company: state.company,
    header: currentPrintVoucherData.header,
    items: currentPrintVoucherData.items,
    canViewCost: state.user?.can_view_cost
  });
  document.getElementById('printPreviewBox').innerHTML = html;
  document.getElementById('printArea').innerHTML = html;
}

async function executePrintNow() {
  const box = document.getElementById('printPreviewBox');
  if (box) {
    document.getElementById('printArea').innerHTML = box.innerHTML;
  }
  await window.api.printCurrent();
}

function openBarcodePrintModal() {
  const html = window.PrintTemplates.renderBarcodeLabelsHTML(state.master.products.slice(0, 30), state.company.name);
  document.getElementById('printArea').innerHTML = html;
  openModal('In tem nhãn mã vạch vật tư (30 mã đầu tiên)', `
    <div class="print-preview-frame">${html}</div>
  `, `
    <button class="btn btn-secondary" onclick="closeModal()">Đóng</button>
    <button class="btn btn-primary" onclick="window.api.printCurrent()">🖨️ In tem mã vạch</button>
  `);
}

// ===== TÍNH GIÁ VỐN & BÁO CÁO =====
function openCalcCostModal() {
  openModal('Tính giá vốn Bình quân gia quyền cuối kỳ', `
    <div class="form-grid-2">
      <div class="form-group"><label>Từ ngày</label><input type="date" id="cFrom" value="${firstDayOfMonthISO()}" /></div>
      <div class="form-group"><label>Đến ngày</label><input type="date" id="cTo" value="${todayISO()}" /></div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-primary" onclick="runCalcCost()">Chạy Tính giá vốn</button>`);
}

async function runCalcCost() {
  const res = await callApi(window.api.calcWeightedCost({ fromDate: document.getElementById('cFrom').value, toDate: document.getElementById('cTo').value }));
  closeModal(); showToast(`Đã tính giá vốn xong! Cập nhật ${res.updatedCount} dòng xuất kho.`);
}

let lastReportExport = null;
async function openNXTReport() {
  const whOpts = `<option value="">-- Tất cả kho --</option>` + state.master.warehouses.map((w) => `<option value="${w.id}" ${w.id == state.activeWarehouseId ? 'selected' : ''}>${w.name}</option>`).join('');
  openModal('Báo cáo Tổng hợp Nhập - Xuất - Tồn', `
    <div class="filter-bar">
      <div class="form-group"><label>Từ ngày</label><input type="date" id="rFrom" value="${firstDayOfMonthISO()}" /></div>
      <div class="form-group"><label>Đến ngày</label><input type="date" id="rTo" value="${todayISO()}" /></div>
      <div class="form-group"><label>Kho</label><select id="rWh">${whOpts}</select></div>
      <button class="btn btn-primary" onclick="loadNXTData()">Xem báo cáo</button>
      <button class="btn btn-success" onclick="exportLastReport()">📥 Xuất Excel</button>
      <button class="btn btn-secondary" onclick="printCurrentTable('BÁO CÁO TỔNG HỢP NHẬP - XUẤT - TỒN', 'nxtTableWrap')">🖨️ In A4</button>
    </div>
    <div id="nxtTableWrap"></div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
  loadNXTData();
}

async function loadNXTData() {
  const rows = await callApi(window.api.reportNXT({
    from_date: document.getElementById('rFrom').value,
    to_date: document.getElementById('rTo').value,
    warehouse_id: document.getElementById('rWh').value ? Number(document.getElementById('rWh').value) : null
  }));
  const canCost = state.user?.can_view_cost;
  lastReportExport = {
    title: 'Bao_cao_Nhap_Xuat_Ton',
    columns: [
      { key: 'code', label: 'Mã hàng', width: 14 }, { key: 'name', label: 'Tên hàng hóa', width: 32 },
      { key: 'unit_name', label: 'ĐVT', width: 10 },
      { key: 'open_qty', label: 'Tồn đầu', width: 12, isNumber: true },
      { key: 'in_qty', label: 'SL Nhập', width: 12, isNumber: true },
      { key: 'out_qty', label: 'SL Xuất', width: 12, isNumber: true },
      { key: 'close_qty', label: 'Tồn cuối', width: 12, isNumber: true },
      ...(canCost ? [{ key: 'close_amt', label: 'Giá trị tồn cuối', width: 18, isNumber: true }] : [])
    ],
    rows
  };
  document.getElementById('nxtTableWrap').innerHTML = `
    <table class="data-table doc-table">
      <thead><tr><th>Mã</th><th>Tên vật tư</th><th>ĐVT</th><th class="num">Tồn đầu</th><th class="num">Nhập</th><th class="num">Xuất</th><th class="num">Tồn cuối</th>${canCost ? '<th class="num">Giá trị cuối</th>' : ''}</tr></thead>
      <tbody>
        ${rows.map((r) => `<tr><td>${r.code}</td><td>${r.name}</td><td>${r.unit_name}</td><td class="num">${fmtNum(r.open_qty)}</td><td class="num">${fmtNum(r.in_qty)}</td><td class="num">${fmtNum(r.out_qty)}</td><td class="num"><b>${fmtNum(r.close_qty)}</b></td>${canCost ? `<td class="num">${fmtMoney(r.close_amt)}</td>` : ''}</tr>`).join('')}
      </tbody>
    </table>
  `;
}

function printCurrentTable(title, wrapId) {
  const tableHtml = document.getElementById(wrapId).innerHTML;
  document.getElementById('printArea').innerHTML = `
    <div class="tpl-a4">
      <div><b>${state.company.name}</b></div>
      <h2 class="doc-title">${title}</h2>
      <div class="doc-sub">Ngày in: ${todayISO()} — Người in: ${state.user?.full_name || 'admin'}</div>
      ${tableHtml}
    </div>
  `;
  window.api.printCurrent();
}

async function openStockCardModal() {
  const prodOpts = state.master.products.map((p) => `<option value="${p.id}">${p.code} - ${p.name}</option>`).join('');
  openModal('Báo cáo Thẻ kho / Sổ chi tiết hàng hóa', `
    <div class="filter-bar">
      <div class="form-group"><label>Hàng hóa</label><select id="scProd">${prodOpts}</select></div>
      <div class="form-group"><label>Từ ngày</label><input type="date" id="scFrom" value="${firstDayOfMonthISO()}" /></div>
      <div class="form-group"><label>Đến ngày</label><input type="date" id="scTo" value="${todayISO()}" /></div>
      <button class="btn btn-primary" onclick="loadStockCardData()">Xem Thẻ kho</button>
      <button class="btn btn-secondary" onclick="printCurrentTable('THẺ KHO CHI TIẾT VẬT TƯ', 'scTableWrap')">🖨️ In Thẻ kho</button>
    </div>
    <div id="scTableWrap"></div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
  if (state.master.products.length) loadStockCardData();
}

async function loadStockCardData() {
  const data = await callApi(window.api.reportStockCard({
    product_id: Number(document.getElementById('scProd').value),
    from_date: document.getElementById('scFrom').value,
    to_date: document.getElementById('scTo').value,
    warehouse_id: state.activeWarehouseId || null
  }));
  document.getElementById('scTableWrap').innerHTML = `
    <div style="margin-bottom:8px"><b>Tồn đầu kỳ:</b> ${fmtNum(data.opening.open_qty)} | <b>Tồn cuối kỳ:</b> ${fmtNum(data.closing.close_qty)}</div>
    <table class="data-table doc-table">
      <thead><tr><th>Ngày</th><th>Số phiếu</th><th>Loại</th><th>Kho</th><th>Diễn giải</th><th class="num">Nhập</th><th class="num">Xuất</th><th class="num">Tồn lũy kế</th></tr></thead>
      <tbody>
        ${data.movements.map((m) => `<tr><td>${m.voucher_date}</td><td>${m.voucher_no}</td><td>${m.voucher_type}</td><td>${m.warehouse_name}</td><td>${m.note || ''}</td><td class="num">${fmtNum(m.qty_in)}</td><td class="num">${fmtNum(m.qty_out)}</td><td class="num"><b>${fmtNum(m.balance_qty)}</b></td></tr>`).join('') || '<tr><td colspan="8" style="text-align:center">Không có phát sinh trong kỳ.</td></tr>'}
      </tbody>
    </table>
  `;
}

async function openMinMaxReport(mode) {
  const all = await callApi(window.api.reportNXT({ from_date: firstDayOfMonthISO(), to_date: todayISO(), warehouse_id: state.activeWarehouseId || null }));
  const filtered = mode === 'UNDER' ? all.filter((r) => r.min_stock > 0 && r.close_qty < r.min_stock) : all.filter((r) => r.max_stock > 0 && r.close_qty > r.max_stock);
  openModal(mode === 'UNDER' ? 'Cảnh báo Hàng tồn dưới SL tối thiểu' : 'Cảnh báo Hàng tồn vượt SL tối đa', `
    <table class="data-table">
      <thead><tr><th>Mã</th><th>Tên vật tư</th><th>ĐVT</th><th class="num">Tồn hiện tại</th><th class="num">Tối thiểu</th><th class="num">Tối đa</th></tr></thead>
      <tbody>${filtered.map((r) => `<tr><td>${r.code}</td><td>${r.name}</td><td>${r.unit_name}</td><td class="num" style="color:#dc2626;font-weight:700">${fmtNum(r.close_qty)}</td><td class="num">${fmtNum(r.min_stock)}</td><td class="num">${fmtNum(r.max_stock)}</td></tr>`).join('') || '<tr><td colspan="6" style="text-align:center">Không có mặt hàng nào vượt ngưỡng.</td></tr>'}</tbody>
    </table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

async function openMultiUnitReport() {
  const rows = await callApi(window.api.reportMultiUnit(state.activeWarehouseId || null));
  openModal('Báo cáo Tồn kho nhiều đơn vị tính', `
    <table class="data-table">
      <thead><tr><th>Mã</th><th>Tên vật tư</th><th class="num">Tồn ĐVT gốc</th><th>Quy đổi nhiều ĐVT</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${r.code}</td><td>${r.name}</td><td class="num">${fmtNum(r.qty_base)} ${r.base_unit_name}</td><td><b>${r.multi_unit_display}</b></td></tr>`).join('')}</tbody>
    </table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

async function openLocationStockReport() {
  const rows = await callApi(window.api.reportByLocation(state.activeWarehouseId || null));
  openModal('Báo cáo Tồn kho theo Vị trí kho', `
    <table class="data-table">
      <thead><tr><th>Kho</th><th>Vị trí</th><th>Mã hàng</th><th>Tên vật tư</th><th>ĐVT</th><th class="num">Số lượng tồn</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${r.warehouse_name}</td><td>${r.location_code} - ${r.location_name}</td><td>${r.product_code}</td><td>${r.product_name}</td><td>${r.unit_name}</td><td class="num"><b>${fmtNum(r.stock_qty)}</b></td></tr>`).join('') || '<tr><td colspan="6" style="text-align:center">Chưa có tồn kho theo vị trí.</td></tr>'}</tbody>
    </table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

async function exportLastReport() {
  if (!lastReportExport) return;
  const fp = await callApi(window.api.exportExcel(lastReportExport));
  if (fp) showToast('Đã xuất Excel: ' + fp);
}

// ===== QUẢN LÝ TÀI KHOẢN & PHÂN QUYỀN (ADMIN) =====
async function openUsersManagerModal() {
  const users = await callApi(window.api.authListUsers());
  openModal('Quản lý Tài khoản Nhân viên & Phân quyền', `
    <table class="data-table">
      <thead><tr><th>Tài khoản</th><th>Họ tên</th><th>Bộ phận</th><th>Vai trò</th><th>Xem giá vốn</th><th>Trạng thái</th><th>Lưu</th></tr></thead>
      <tbody>
        ${users.map((u) => `<tr>
          <td><b>${u.username}</b></td><td>${u.full_name}</td><td>${u.department || ''}</td>
          <td>
            <select id="uRole_${u.id}" ${u.username === 'admin' ? 'disabled' : ''}>
              ${['ADMIN', 'MANAGER', 'STOREKEEPER', 'STAFF'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}
            </select>
          </td>
          <td style="text-align:center"><input type="checkbox" id="uCost_${u.id}" ${u.can_view_cost ? 'checked' : ''} /></td>
          <td style="text-align:center"><input type="checkbox" id="uAct_${u.id}" ${u.is_active ? 'checked' : ''} ${u.username === 'admin' ? 'disabled' : ''} /></td>
          <td><button class="btn-mini" onclick="saveUserPerm(${u.id})">Lưu</button></td>
        </tr>`).join('')}
      </tbody>
    </table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

async function saveUserPerm(id) {
  await callApi(window.api.authUpdateUser({
    id,
    role: document.getElementById(`uRole_${id}`).value,
    can_view_cost: document.getElementById(`uCost_${id}`).checked,
    is_active: document.getElementById(`uAct_${id}`).checked
  }));
  showToast('Đã cập nhật quyền nhân viên!');
}

// ===== DANH MỤC MODALS =====
function openProductModal() {
  const grpOpts = `<option value="">-- Chọn nhóm --</option>` + state.master.groups.map((g) => `<option value="${g.id}">${g.name}</option>`).join('');
  const unitOpts = state.master.units.map((u) => `<option value="${u.id}">${u.name}</option>`).join('');
  openModal('Thêm Hàng hóa / Vật tư mới', `
    <div class="form-grid-2">
      <div class="form-group"><label>Mã hàng *</label><input id="pCode" placeholder="VD: ONG-HDPE-63" /></div>
      <div class="form-group"><label>Mã vạch (Barcode)</label><input id="pBarcode" /></div>
      <div class="form-group"><label>Tên hàng hóa *</label><input id="pName" placeholder="VD: Ống HDPE D63 PN10" /></div>
      <div class="form-group"><label>Nhóm hàng</label><select id="pGroup">${grpOpts}</select></div>
      <div class="form-group"><label>ĐVT gốc (nhỏ nhất) *</label><select id="pUnit">${unitOpts}</select></div>
      <div class="form-group"><label>Giá nhập tham khảo</label><input id="pPrice" type="number" value="0" /></div>
      <div class="form-group"><label>Tồn tối thiểu (Min)</label><input id="pMin" type="number" value="0" /></div>
      <div class="form-group"><label>Tồn tối đa (Max)</label><input id="pMax" type="number" value="0" /></div>
    </div>
    <div style="margin-top:12px;padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:4px">
      <b style="font-size:12.5px">Quy đổi ĐVT phụ (Tùy chọn — VD: 1 Cây = 4 Mét)</b>
      <div class="form-grid-2" style="margin-top:6px">
        <div class="form-group"><label>ĐVT phụ</label><select id="pSubUnit"><option value="">-- Không dùng --</option>${unitOpts}</select></div>
        <div class="form-group"><label>Hệ số quy đổi ra ĐVT gốc</label><input id="pSubRate" type="number" step="any" placeholder="VD: 4" /></div>
      </div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-success" onclick="submitProduct()">Lưu hàng hóa</button>`);
}

async function submitProduct() {
  const subUnit = document.getElementById('pSubUnit').value;
  const subRate = Number(document.getElementById('pSubRate').value || 0);
  const conversions = subUnit && subRate > 0 ? [{ unit_id: Number(subUnit), conversion_rate: subRate }] : [];
  await callApi(window.api.saveProduct({
    product: {
      code: document.getElementById('pCode').value.trim(),
      barcode: document.getElementById('pBarcode').value.trim(),
      name: document.getElementById('pName').value.trim(),
      group_id: document.getElementById('pGroup').value ? Number(document.getElementById('pGroup').value) : null,
      base_unit_id: Number(document.getElementById('pUnit').value),
      default_import_price: Number(document.getElementById('pPrice').value || 0),
      default_export_price: 0,
      min_stock: Number(document.getElementById('pMin').value || 0),
      max_stock: Number(document.getElementById('pMax').value || 0),
      note: ''
    },
    conversions
  }));
  state.masterDirty = true; closeModal(); showToast('Đã lưu hàng hóa mới!'); switchModule(state.currentModule);
}

function openProductsList() {
  openModal('Danh sách Hàng hóa / Vật tư', `
    <input style="width:100%;margin-bottom:8px" placeholder="Lọc nhanh theo mã hoặc tên..." oninput="filterProdListTable(this.value)" />
    <div id="plTableWrap"></div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
  filterProdListTable('');
}

const filterProdListTable = debounce((q) => {
  const kw = (q || '').trim().toLowerCase();
  const rows = state.master.products.filter((p) => !kw || p.code.toLowerCase().includes(kw) || p.name.toLowerCase().includes(kw));
  document.getElementById('plTableWrap').innerHTML = `
    <table class="data-table">
      <thead><tr><th>Mã</th><th>Tên vật tư</th><th>Nhóm</th><th>ĐVT gốc</th><th class="num">Tồn hiện tại</th><th class="num">Min / Max</th></tr></thead>
      <tbody>${rows.map((p) => `<tr><td><b>${p.code}</b></td><td>${p.name}</td><td>${p.group_name || ''}</td><td>${p.base_unit_name}</td><td class="num"><b>${fmtNum(p.current_stock)}</b></td><td class="num">${fmtNum(p.min_stock)} / ${fmtNum(p.max_stock)}</td></tr>`).join('')}</tbody>
    </table>
  `;
}, 120);

function openPartnerModal(type) {
  openModal(type === 'NCC' ? 'Thêm Nhà cung cấp' : 'Thêm Bộ phận / Đội thi công', `
    <div class="form-grid-2">
      <div class="form-group"><label>Mã *</label><input id="ptCode" /></div>
      <div class="form-group"><label>Tên *</label><input id="ptName" /></div>
      <div class="form-group"><label>Điện thoại</label><input id="ptPhone" /></div>
      <div class="form-group"><label>Địa chỉ</label><input id="ptAddr" /></div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-success" onclick="submitPartner('${type}')">Lưu</button>`);
}

async function submitPartner(type) {
  await callApi(window.api.savePartner({
    code: document.getElementById('ptCode').value.trim(), name: document.getElementById('ptName').value.trim(),
    type, phone: document.getElementById('ptPhone').value.trim(), address: document.getElementById('ptAddr').value.trim(), tax_code: '', note: ''
  }));
  state.masterDirty = true; closeModal(); showToast('Đã lưu đối tác!'); switchModule(state.currentModule);
}

function openPartnersList(type) {
  const list = state.master.partners.filter((p) => p.type === type);
  openModal(type === 'NCC' ? 'Bảng kê Nhà cung cấp' : 'Bảng kê Bộ phận / Đội thi công', `
    <table class="data-table"><thead><tr><th>Mã</th><th>Tên</th><th>Điện thoại</th><th>Địa chỉ</th></tr></thead>
    <tbody>${list.map((p) => `<tr><td>${p.code}</td><td>${p.name}</td><td>${p.phone}</td><td>${p.address}</td></tr>`).join('') || '<tr><td colspan="4" style="text-align:center">Chưa có dữ liệu.</td></tr>'}</tbody></table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

function openWarehouseModal() {
  openModal('Tạo Kho hàng mới', `
    <div class="form-grid-2">
      <div class="form-group"><label>Mã kho *</label><input id="whCode" placeholder="VD: KHO-TRAM-2" /></div>
      <div class="form-group"><label>Tên kho *</label><input id="whName" placeholder="VD: Kho Trạm bơm số 2" /></div>
      <div class="form-group"><label>Địa chỉ</label><input id="whAddr" /></div>
      <div class="form-group"><label>Thủ kho phụ trách</label><input id="whMgr" value="${state.user?.full_name || ''}" /></div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-success" onclick="submitWarehouse()">Tạo kho</button>`);
}

async function submitWarehouse() {
  const res = await callApi(window.api.saveWarehouse({
    code: document.getElementById('whCode').value.trim().toUpperCase(), name: document.getElementById('whName').value.trim(),
    address: document.getElementById('whAddr').value.trim(), manager: document.getElementById('whMgr').value.trim()
  }));
  if (res.session) state.user = res.session;
  state.masterDirty = true;
  renderHeaderUserAndWarehouses();
  closeModal(); showToast('Đã tạo kho hàng mới!'); switchModule(state.currentModule);
}

function openLocationModal() {
  const whOpts = state.master.warehouses.map((w) => `<option value="${w.id}" ${w.id == state.activeWarehouseId ? 'selected' : ''}>${w.name}</option>`).join('');
  openModal('Thêm Vị trí / Kệ kho', `
    <div class="form-grid-3">
      <div class="form-group"><label>Thuộc Kho</label><select id="locWh">${whOpts}</select></div>
      <div class="form-group"><label>Mã vị trí *</label><input id="locCode" placeholder="VD: KE-C2" /></div>
      <div class="form-group"><label>Tên vị trí *</label><input id="locName" placeholder="VD: Kệ C2 - Van khóa" /></div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-success" onclick="submitLocation()">Lưu</button>`);
}

async function submitLocation() {
  await callApi(window.api.saveLocation({
    warehouse_id: Number(document.getElementById('locWh').value),
    code: document.getElementById('locCode').value.trim(), name: document.getElementById('locName').value.trim(), note: ''
  }));
  state.masterDirty = true; closeModal(); showToast('Đã thêm vị trí kho!'); switchModule(state.currentModule);
}

function openLocationsList() {
  openModal('Danh mục Vị trí kho', `
    <table class="data-table"><thead><tr><th>Kho</th><th>Mã vị trí</th><th>Tên vị trí</th></tr></thead>
    <tbody>${state.master.locations.map((l) => `<tr><td>${l.warehouse_name}</td><td><b>${l.code}</b></td><td>${l.name}</td></tr>`).join('')}</tbody></table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

function openUnitsList() {
  const rows = state.master.units.map((u) => `
    <tr>
      <td><b>${escHtml(u.code)}</b></td>
      <td>${escHtml(u.name)}</td>
      <td style="white-space:nowrap">
        <button class="btn btn-primary" style="padding:3px 9px;font-size:12px" onclick="openUnitOrGroupModal('unit', ${u.id})">Sửa</button>
        <button class="btn btn-danger" style="padding:3px 9px;font-size:12px;margin-left:4px" onclick="deleteUnitById(${u.id}, '${escHtml(u.name).replace(/'/g, "\\'")}')">Xóa</button>
      </td>
    </tr>
  `).join('');
  openModal('Danh mục Đơn vị tính', `
    <div style="margin-bottom:10px;display:flex;justify-content:flex-end">
      <button class="btn btn-success" onclick="openUnitOrGroupModal('unit')">+ Thêm Đơn vị tính</button>
    </div>
    <table class="data-table">
      <thead><tr><th>Mã ĐVT</th><th>Tên đơn vị tính</th><th style="width:130px">Thao tác</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

async function deleteUnitById(id, name) {
  const ok = await appConfirm(`Xóa đơn vị tính "${name}"?`, 'Xác nhận xóa ĐVT');
  if (!ok) return;
  await callApi(window.api.deleteUnit(id));
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(`Đã xóa ĐVT "${name}"!`);
  openUnitsList();
}

function openUnitOrGroupModal(kind, editId = null) {
  const existing = (kind === 'unit' && editId) ? state.master.units.find((u) => u.id === editId) : null;
  const title = kind === 'unit' ? (existing ? 'Sửa Đơn vị tính' : 'Thêm Đơn vị tính') : 'Thêm Nhóm hàng hóa';
  openModal(title, `
    <div class="form-grid-2">
      <div class="form-group"><label>Mã *</label><input id="ugCode" value="${escHtml(existing?.code || '')}" placeholder="VD: CUON, CAY, MET" /></div>
      <div class="form-group"><label>Tên *</label><input id="ugName" value="${escHtml(existing?.name || '')}" placeholder="VD: Cuộn, Cây, Mét" /></div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-success" onclick="submitUnitOrGroup('${kind}', ${editId || 'null'})">Lưu</button>`);
}

async function submitUnitOrGroup(kind, editId = null) {
  const payload = { id: editId || undefined, code: document.getElementById('ugCode').value.trim(), name: document.getElementById('ugName').value.trim(), note: '' };
  await callApi(kind === 'unit' ? window.api.saveUnit(payload) : window.api.saveGroup(payload));
  state.masterDirty = true;
  await refreshGlobalState(true);
  closeModal();
  showToast('Đã lưu thành công!');
  if (kind === 'unit' && editId) openUnitsList();
  else switchModule(state.currentModule);
}

function openRenameCodeModal() {
  const opts = state.master.products.map((p) => `<option value="${p.id}">${p.code} - ${p.name}</option>`).join('');
  openModal('Đổi mã Hàng hóa (Giữ nguyên lịch sử sổ kho)', `
    <div class="form-grid-2">
      <div class="form-group"><label>Chọn hàng hóa</label><select id="rnProd">${opts}</select></div>
      <div class="form-group"><label>Mã mới *</label><input id="rnNewCode" /></div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-primary" onclick="submitRename()">Đổi mã</button>`);
}

async function submitRename() {
  await callApi(window.api.renameProductCode({ productId: Number(document.getElementById('rnProd').value), newCode: document.getElementById('rnNewCode').value }));
  state.masterDirty = true; closeModal(); showToast('Đã đổi mã hàng hóa!'); switchModule(state.currentModule);
}

// ===== HỆ THỐNG & GITHUB SYNC =====
function openCompanyModal() {
  const c = state.company;
  const tpl = c.default_print_template || 'A4_FULL';
  openModal('Thông tin Công ty, Mẫu in mặc định & Khóa sổ', `
    <div class="form-grid-2">
      <div class="form-group"><label>Tên đơn vị</label><input id="coName" value="${c.name || ''}" /></div>
      <div class="form-group"><label>Điện thoại</label><input id="coPhone" value="${c.phone || ''}" /></div>
      <div class="form-group"><label>Địa chỉ</label><input id="coAddr" value="${c.address || ''}" /></div>
      <div class="form-group"><label>Mã số thuế</label><input id="coTax" value="${c.tax_code || ''}" /></div>
      <div class="form-group"><label>Giám đốc</label><input id="coDir" value="${c.director || ''}" /></div>
      <div class="form-group"><label>Kế toán trưởng</label><input id="coAcc" value="${c.chief_accountant || ''}" /></div>
      <div class="form-group"><label>Thủ kho</label><input id="coStore" value="${c.storekeeper || ''}" /></div>
      <div class="form-group"><label>Ngày khóa sổ chứng từ</label><input type="date" id="coLock" value="${c.lock_date || ''}" /></div>
      <div class="form-group" style="grid-column:span 2">
        <label>Mẫu in phiếu mặc định</label>
        <select id="coPrintTpl">
          <option value="A4_FULL" ${tpl === 'A4_FULL' ? 'selected' : ''}>Khổ A4 Chuẩn Kế toán (TT133)</option>
          <option value="A5_COMPACT" ${tpl === 'A5_COMPACT' ? 'selected' : ''}>Khổ A5 Gọn</option>
          <option value="TECH_NO_PRICE" ${tpl === 'TECH_NO_PRICE' ? 'selected' : ''}>Phiếu Giao nhận Kỹ thuật (Ẩn giá)</option>
          <option value="K80_THERMAL" ${tpl === 'K80_THERMAL' ? 'selected' : ''}>Bill nhiệt K80 (80mm)</option>
        </select>
      </div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-success" onclick="submitCompany()">Lưu cấu hình</button>`);
}

async function submitCompany() {
  await callApi(window.api.updateCompanyInfo({
    name: document.getElementById('coName').value, phone: document.getElementById('coPhone').value,
    address: document.getElementById('coAddr').value, tax_code: document.getElementById('coTax').value,
    director: document.getElementById('coDir').value, chief_accountant: document.getElementById('coAcc').value,
    storekeeper: document.getElementById('coStore').value, lock_date: document.getElementById('coLock').value,
    default_print_template: document.getElementById('coPrintTpl').value,
    auto_backup_local: 1, auto_backup_github: 0
  }));
  closeModal(); showToast('Đã lưu cấu hình!'); refreshGlobalState(true);
}

async function openAuditLogs() {
  const logs = await callApi(window.api.getAuditLogs(150));
  openModal('Nhật ký hệ thống (Audit Log)', `
    <table class="data-table"><thead><tr><th>Thời gian</th><th>Tài khoản</th><th>Hành động</th><th>Đối tượng</th><th>Chi tiết</th></tr></thead>
    <tbody>${logs.map((l) => `<tr><td>${l.created_at}</td><td>${l.username}</td><td><b>${l.action}</b></td><td>${l.entity}</td><td>${l.detail}</td></tr>`).join('')}</tbody></table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

async function backupLocalNow() { const fp = await callApi(window.api.backupLocalNow()); if (fp) showToast('Đã sao lưu: ' + fp); }
async function restoreLocalNow() {
  if (!(await appConfirm('Phục hồi dữ liệu sẽ thay thế CSDL hiện tại (tự động sao lưu dự phòng bản cũ). Tiếp tục?'))) return;
  if (await callApi(window.api.restoreLocalNow())) { state.masterDirty = true; showToast('Phục hồi thành công!'); switchModule('home'); }
}
async function importProductsExcel() {
  const res = await callApi(window.api.importProductsExcel());
  if (!res) return;
  state.masterDirty = true;
  await refreshGlobalState(true);
  if (typeof res === 'object') {
    const lines = [
      `Sheet đã đọc: ${res.sheetName || 'Sheet1'}`,
      `• Thêm mới: ${res.inserted} vật tư (tự sinh mã hàng nếu chưa có)`,
      `• Cập nhật giá mới: ${res.updated} vật tư đã tồn tại`,
      res.unitsCreated > 0 ? `• Tự tạo thêm: ${res.unitsCreated} đơn vị tính mới` : ''
    ].filter(Boolean).join('\n');
    await appAlert(lines, 'Import bảng giá Excel thành công');
  } else {
    showToast(`Đã nhập ${res} mã hàng từ Excel!`);
  }
  switchModule(state.currentModule);
}

async function openGitHubModal() {
  const cfg = await callApi(window.api.ghLoadConfig());
  openModal('Cấu hình Đồng bộ dữ liệu lên GitHub Private Repository', `
    <div class="form-grid-2">
      <div class="form-group"><label>GitHub Username / Owner *</label><input id="ghOwner" value="${cfg.owner || ''}" placeholder="VD: nobiteo479-ux" /></div>
      <div class="form-group"><label>Tên Private Repository *</label><input id="ghRepo" value="${cfg.repo || ''}" placeholder="VD: kwaco-kho-backup" /></div>
      <div class="form-group"><label>Nhánh (Branch)</label><input id="ghBranch" value="${cfg.branch || 'main'}" /></div>
      <div class="form-group"><label>Mật khẩu mã hóa AES-256 (Tùy chọn)</label><input type="password" id="ghKey" value="${cfg.encryptionKey || ''}" /></div>
    </div>
    <div class="form-group" style="margin-top:8px">
      <label>GitHub Personal Access Token (Lưu mã hóa Windows DPAPI)</label>
      <input type="password" id="ghToken" value="${cfg.token || ''}" placeholder="github_pat_..." />
    </div>
  `, `
    <button class="btn btn-secondary" onclick="closeModal()">Đóng</button>
    <button class="btn btn-primary" onclick="testGitHubCfg()">🔍 Kiểm tra kết nối</button>
    <button class="btn btn-success" onclick="saveGitHubCfg()">💾 Lưu cấu hình</button>
  `);
}

function readGhForm() {
  return {
    owner: document.getElementById('ghOwner').value.trim(), repo: document.getElementById('ghRepo').value.trim(),
    branch: document.getElementById('ghBranch').value.trim() || 'main', token: document.getElementById('ghToken').value.trim(),
    encryptionKey: document.getElementById('ghKey').value
  };
}
async function testGitHubCfg() {
  const info = await callApi(window.api.ghTestConnection(readGhForm()));
  await appAlert(`Kết nối thành công!\nRepo: ${info.full_name}\nPrivate: ${info.private ? 'CÓ (An toàn)' : 'KHÔNG (Nên đổi sang Private!)'}`, 'Kiểm tra kết nối GitHub');
}
async function saveGitHubCfg() { await callApi(window.api.ghSaveConfig(readGhForm())); closeModal(); showToast('Đã lưu cấu hình GitHub Sync!'); }
async function quickGitHubBackup() {
  const cfg = await callApi(window.api.ghLoadConfig());
  if (!cfg.owner || !cfg.repo || !cfg.token) {
    showToast('Chưa cấu hình GitHub Sync. Vui lòng điền thông tin Repo & Token!');
    return openGitHubModal();
  }
  showToast('Đang nén và đồng bộ dữ liệu lên GitHub...');
  const res = await callApi(window.api.ghBackupNow(false));
  showToast(res.status === 'UP_TO_DATE' ? res.message : `Đồng bộ GitHub thành công! (${Math.round(res.metadata.size_bytes / 1024)} KB)`);
}
async function openGitHubRestoreModal() {
  const list = await callApi(window.api.ghListSnapshots());
  openModal('Khôi phục dữ liệu từ GitHub', `
    <table class="data-table"><thead><tr><th>Phiên bản sao lưu</th><th>Đường dẫn</th><th>Thao tác</th></tr></thead>
    <tbody>${list.map((s) => `<tr><td><b>${s.label}</b></td><td>${s.path}</td><td><button class="btn btn-primary" onclick="restoreFromGitHubUI('${s.path}')">Khôi phục</button></td></tr>`).join('') || '<tr><td colspan="3" style="text-align:center">Chưa có bản sao lưu nào.</td></tr>'}</tbody></table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}
async function restoreFromGitHubUI(repoPath) {
  if (!(await appConfirm(`Khôi phục dữ liệu từ ${repoPath}?`))) return;
  await callApi(window.api.ghRestore(repoPath));
  state.masterDirty = true; closeModal(); showToast('Khôi phục dữ liệu từ GitHub thành công!'); switchModule('home');
}

// ===== PHÍM TẮT TOÀN CỤC =====
window.addEventListener('keydown', (e) => {
  if (!state.user) return;
  if (e.key === 'Escape') { closeModal(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openQuickSearch(); return; }
  if (e.key === 'F2') { e.preventDefault(); openVoucherModal('PN'); }
  else if (e.key === 'F3') { e.preventDefault(); openVoucherModal('PX'); }
  else if (e.key === 'F4') { e.preventDefault(); openVoucherModal('CK'); }
  else if (e.key === 'F5') { e.preventDefault(); openNXTReport(); }
});

setInterval(() => {
  const el = document.getElementById('footerClock');
  if (el) el.textContent = new Date().toLocaleString('vi-VN');
}, 1000);

// ===== TỰ ĐỘNG CẬP NHẬT PHẦN MỀM QUA GITHUB RELEASES =====
async function checkAppUpdateNow() {
  showToast('Đang kiểm tra bản cập nhật mới trên GitHub...');
  const res = await callApi(window.api.checkForUpdate());
  if (res && res.message) showToast(res.message);
}

window.addEventListener('DOMContentLoaded', async () => {
  initAuthScreen();
  try {
    const ver = await callApi(window.api.getAppVersion());
    const el = document.getElementById('footerVersion');
    if (el && ver) el.textContent = 'v' + ver;
  } catch {}
  if (window.api.onUpdateStatus) {
    window.api.onUpdateStatus((st) => {
      if (st && st.message) showToast(st.message);
    });
  }
});


function openAboutModal() {
  const ver = document.getElementById('footerVersion')?.textContent || 'v2.0.0';
  openModal('Thông tin phần mềm NGHIA KWA', `
    <div style="display:flex;gap:18px;align-items:center;padding:8px 0">
      <img src="assets/logo.png" alt="NGHIA KWA" style="width:96px;height:96px;border-radius:14px;box-shadow:0 4px 12px rgba(0,0,0,0.18)" />
      <div style="line-height:1.7;font-size:13.5px">
        <h2 style="color:#00548f;margin-bottom:4px">NGHIA KWA — Phần mềm Quản lý Kho Desktop</h2>
        <div><b>Phiên bản:</b> ${ver} (Offline SQLite + GitHub Sync)</div>
        <div><b>Người phát triển:</b> Nguyễn Trọng Nghĩa</div>
        <div><b>Năm phát hành:</b> 2027</div>
        <div><b>Bản quyền:</b> © 2027 Nguyễn Trọng Nghĩa. Bảo lưu mọi quyền.</div>
      </div>
    </div>
  `, `<button class="btn btn-primary" onclick="closeModal()">Đóng</button>`);
}


// ===== NÚT VUI NHỘN "KHI BẠN MỆT MỎI" =====
function openTiredFunModal() {
  const confetti = [
    { l: '8%', t: '12%', bg: '#f59e0b', d: '0s' },
    { l: '18%', t: '28%', bg: '#3b82f6', d: '0.3s' },
    { l: '26%', t: '10%', bg: '#ef4444', d: '0.6s' },
    { l: '74%', t: '10%', bg: '#10b981', d: '0.2s' },
    { l: '83%', t: '26%', bg: '#ec4899', d: '0.5s' },
    { l: '90%', t: '14%', bg: '#f59e0b', d: '0.8s' },
    { l: '14%', t: '68%', bg: '#10b981', d: '0.4s' },
    { l: '86%', t: '66%', bg: '#3b82f6', d: '0.7s' }
  ].map((c) => `<span class="fun-confetti-dot" style="left:${c.l};top:${c.t};background:${c.bg};animation-delay:${c.d}"></span>`).join('');

  const mascotSvg = `
    <svg width="136" height="144" viewBox="0 0 140 150" xmlns="http://www.w3.org/2000/svg" aria-label="Linh vật giọt nước">
      <!-- Bóng mờ -->
      <ellipse cx="70" cy="142" rx="34" ry="6" fill="#e2e8f0"/>
      <!-- Thân áo phản quang -->
      <path d="M40 108 C40 94, 100 94, 100 108 L104 136 C104 140, 36 140, 36 136 Z" fill="#f97316" stroke="#1e293b" stroke-width="3"/>
      <rect x="48" y="102" width="10" height="35" fill="#fde047"/>
      <rect x="82" y="102" width="10" height="35" fill="#fde047"/>
      <!-- Cánh tay trái chống hông -->
      <path d="M42 110 C25 112, 24 126, 38 130" fill="none" stroke="#38bdf8" stroke-width="11" stroke-linecap="round"/>
      <path d="M42 110 C25 112, 24 126, 38 130" fill="none" stroke="#1e293b" stroke-width="3" stroke-linecap="round"/>
      <!-- Cánh tay phải gồng cơ bắp -->
      <path d="M98 110 C116 112, 124 96, 118 82" fill="none" stroke="#38bdf8" stroke-width="12" stroke-linecap="round"/>
      <circle cx="116" cy="79" r="9" fill="#38bdf8" stroke="#1e293b" stroke-width="3"/>
      <path d="M98 110 C116 112, 124 96, 118 82" fill="none" stroke="#1e293b" stroke-width="3" stroke-linecap="round"/>
      <!-- Đầu giọt nước -->
      <path d="M70 22 C44 54, 34 74, 34 90 C34 110, 50 122, 70 122 C90 122, 106 110, 106 90 C106 74, 96 54, 70 22 Z" fill="#60a5fa" stroke="#1e293b" stroke-width="3.2"/>
      <path d="M46 84 C46 72, 53 60, 62 49" fill="none" stroke="#bae6fd" stroke-width="5" stroke-linecap="round"/>
      <!-- Mắt & Miệng cười tươi -->
      <circle cx="57" cy="82" r="5" fill="#0f172a"/>
      <circle cx="55.5" cy="80.5" r="1.7" fill="#fff"/>
      <circle cx="83" cy="82" r="5" fill="#0f172a"/>
      <circle cx="81.5" cy="80.5" r="1.7" fill="#fff"/>
      <ellipse cx="47" cy="92" rx="5" ry="3" fill="#fda4af" opacity="0.7"/>
      <ellipse cx="93" cy="92" rx="5" ry="3" fill="#fda4af" opacity="0.7"/>
      <path d="M58 95 Q70 109 82 95 Z" fill="#1e293b"/>
      <path d="M62 100 Q70 106 78 100" fill="#fb7185"/>
      <!-- Nón bảo hộ màu vàng -->
      <path d="M40 52 C40 30, 100 30, 100 52 Z" fill="#facc15" stroke="#1e293b" stroke-width="3"/>
      <rect x="64" y="30" width="12" height="22" rx="3" fill="#eab308" stroke="#1e293b" stroke-width="2.5"/>
      <path d="M33 52 Q70 60 107 52" fill="none" stroke="#ca8a04" stroke-width="6" stroke-linecap="round"/>
      <path d="M33 52 Q70 60 107 52" fill="none" stroke="#1e293b" stroke-width="2.5" stroke-linecap="round"/>
    </svg>
  `;

  openModal('⚡ Trạm sạc năng lượng NGHIA KWA', `
    <div class="fun-modal-stage">
      ${confetti}
      <div class="fun-mascot-wrap">${mascotSvg}</div>
      <div class="fun-main-msg">Mệt Thì Cũng Phải Làm<br/>Cố Lên Nhé 💪🤣🤣</div>
      <button class="btn btn-success" style="padding:10px 26px;font-size:15px;border-radius:8px;box-shadow:0 4px 12px rgba(0,166,90,0.3)" onclick="closeModal();showToast('Nạp đầy năng lượng rồi, chiến tiếp thôi! 🔥')">OK, làm tiếp thôi! 🔥</button>
      <div class="fun-sub-msg">Hãy mỉm cười và tiếp tục cố gắng nhé!</div>
    </div>
  `, ``);
}
