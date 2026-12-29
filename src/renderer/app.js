
// Hộp thoại nội bộ HTML/CSS thay cho native alert/confirm (chữa dứt điểm lỗi kẹt phím Electron Windows)
function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function normalizeSearchVN(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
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
  masterDirty: true,
  viewerOnly: false,
  tempStorekeeper: false
};

function isStorekeeperAllowed() {
  if (!state.user) return false;
  if (state.tempStorekeeper) return true;
  return Boolean(state.user.role === 'STOREKEEPER' && !state.viewerOnly);
}

function openSecretStorekeeperModal() {
  if (!state.user) return;
  if (state.tempStorekeeper) {
    openModal('Quyền Thủ kho tạm thời đang bật', `
      <div style="font-size:13.5px;color:#0f172a;line-height:1.55">
        Bạn đang sử dụng <b>quyền Thủ kho tạm thời</b> (được phép lập phiếu, chỉnh sửa và in phiếu).<br/>
        Bấm nút bên dưới để khóa lại về chế độ Chỉ xem ngay lập tức.
      </div>
    `, `
      <button type="button" class="btn btn-secondary" onclick="closeModal(true)">Giữ nguyên</button>
      <button type="button" class="btn btn-danger" onclick="disableTempStorekeeperMode()">🔒 Tắt quyền Thủ kho tạm thời</button>
    `);
    return;
  }
  openModal('Nhập mật khẩu bí mật để dùng quyền thủ kho tạm thời', `
    <div class="form-group">
      <label for="secretSkPasswordInput">Nhập mật khẩu bí mật để dùng quyền thủ kho tạm thời</label>
      <input type="password" id="secretSkPasswordInput" placeholder="Nhập mật khẩu bí mật..." autocomplete="off"
        onkeydown="if(event.key==='Enter'){event.preventDefault();submitSecretStorekeeperPassword();}" />
    </div>
    <div id="secretSkErrBox" class="hidden" style="margin-top:8px;padding:8px 10px;border-radius:6px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:12.5px"></div>
  `, `
    <button type="button" class="btn btn-secondary" onclick="closeModal(true)">Hủy</button>
    <button type="button" class="btn btn-primary" onclick="submitSecretStorekeeperPassword()">🔓 Mở khóa tạm thời</button>
  `);
  setTimeout(() => document.getElementById('secretSkPasswordInput')?.focus(), 60);
}

async function submitSecretStorekeeperPassword() {
  const inp = document.getElementById('secretSkPasswordInput');
  const errBox = document.getElementById('secretSkErrBox');
  const pw = (inp?.value || '').trim();
  if (!pw) {
    if (errBox) { errBox.textContent = 'Vui lòng nhập mật khẩu bí mật!'; errBox.classList.remove('hidden'); }
    return;
  }
  if (errBox) errBox.classList.add('hidden');
  const res = await window.api.authUnlockTempStorekeeper(pw);
  if (!res || !res.ok) {
    if (errBox) { errBox.textContent = res?.error || '❌ Mật khẩu bí mật không đúng!'; errBox.classList.remove('hidden'); }
    if (inp) { inp.value = ''; inp.focus(); }
    return;
  }
  state.tempStorekeeper = true;
  closeModal(true);
  renderHeaderUserAndWarehouses();
  await switchModule(state.currentModule);
  showToast('🔑 Đã bật quyền Thủ kho tạm thời! Bấm lại vào tên của bạn hoặc đăng xuất để khóa lại.');
}

async function disableTempStorekeeperMode() {
  await window.api.authLockTempStorekeeper();
  state.tempStorekeeper = false;
  closeModal(true);
  renderHeaderUserAndWarehouses();
  await switchModule(state.currentModule);
  showToast('🔒 Đã tắt quyền Thủ kho tạm thời — quay lại chế độ Chỉ xem.');
}

function isAdminReadOnly() {
  return !isStorekeeperAllowed();
}

function guardAdminReadOnly() {
  if (!isAdminReadOnly()) return false;
  const reason = state.viewerOnly
    ? 'Máy đang ở chế độ CHỈ TẢI VỀ (Máy Quản lý)'
    : `Tài khoản (${state.user?.role || 'Chỉ xem'}) không phải Thủ kho`;
  showToast(`🔒 ${reason} — đã khóa lập phiếu & chỉnh sửa, chỉ được xem và Xuất Excel!`);
  return true;
}

function guardPrintOnlyStorekeeper() {
  if (!isAdminReadOnly()) return false;
  showToast('🔒 Đã khóa quyền IN PHIẾU — chỉ Thủ kho mới được in, bạn chỉ được xem và Xuất file Excel!');
  return true;
}

function adminReadOnlyBannerHtml() {
  const modeLabel = state.viewerOnly
    ? 'Máy Quản lý (Chỉ tải về)'
    : `Tài khoản ${escHtml(state.user?.role || 'Chỉ xem')}`;
  return `<div style="margin-bottom:10px;padding:10px 12px;background:#eff6ff;border:1px solid #93c5fd;border-radius:6px;color:#1e3a8a;font-size:13px">
    👁️ <b>Chế độ Chỉ xem (${modeLabel}):</b> Đã khóa toàn bộ quyền Nhập kho, Xuất kho, Chỉnh sửa dữ liệu và <b>In phiếu</b>. Bạn chỉ được xem báo cáo, tồn kho và <b>Xuất file Excel</b>.
  </div>`;
}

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

let modalBackStack = [];

function pushModalBack(fn) {
  if (typeof fn === 'function') modalBackStack.push(fn);
}

function clearModalBackStack() {
  modalBackStack = [];
}

function toggleModalFullscreen(forceState = null) {
  const box = document.getElementById('modalBox');
  const btn = document.getElementById('modalFullscreenBtn');
  if (!box) return;
  const isFs = forceState !== null ? Boolean(forceState) : !box.classList.contains('fullscreen');
  box.classList.toggle('fullscreen', isFs);
  if (btn) btn.textContent = isFs ? '🗗 Thu gọn' : '⛶ Toàn màn hình';
}

function openModal(title, bodyHtml, footerHtml = '') {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = bodyHtml;
  document.getElementById('modalFooter').innerHTML = footerHtml;
  document.getElementById('modalOverlay').classList.remove('hidden');
}

function closeModal(forceCloseAll = false) {
  if (!forceCloseAll && modalBackStack.length > 0) {
    const goBack = modalBackStack.pop();
    goBack();
    return;
  }
  modalBackStack = [];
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
  clearAuthErrors();
  if (tab === 'register') initAuthScreen();
}

function toggleRegWhMode() {
  const mode = document.querySelector('input[name="whMode"]:checked').value;
  document.getElementById('regExistingWhBox').classList.toggle('hidden', mode !== 'EXISTING');
  document.getElementById('regNewWhBox').classList.toggle('hidden', mode !== 'NEW');
}

function clearAuthErrors() {
  const lb = document.getElementById('loginErrorBox');
  const rb = document.getElementById('registerErrorBox');
  if (lb) { lb.textContent = ''; lb.classList.add('hidden'); }
  if (rb) { rb.textContent = ''; rb.classList.add('hidden'); }
}

function showAuthError(boxId, msg) {
  const box = document.getElementById(boxId);
  if (box) {
    box.textContent = `❌ ${msg}`;
    box.classList.remove('hidden');
  } else {
    appAlert(msg, 'Lỗi đăng nhập');
  }
}

async function handleLogin(e) {
  e.preventDefault();
  clearAuthErrors();
  const res = await window.api.authLogin({
    username: document.getElementById('loginUser').value,
    password: document.getElementById('loginPass').value
  });
  if (!res || !res.ok) {
    const errMsg = res?.error || 'Sai tên đăng nhập hoặc mật khẩu! Vui lòng kiểm tra lại.';
    showAuthError('loginErrorBox', errMsg);
    const passEl = document.getElementById('loginPass');
    if (passEl) { passEl.value = ''; passEl.focus(); }
    return;
  }
  enterApp(res.data);
}

async function handleRegister(e) {
  e.preventDefault();
  clearAuthErrors();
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
  const res = await window.api.authRegister(payload);
  if (!res || !res.ok) {
    showAuthError('registerErrorBox', res?.error || 'Không thể tạo tài khoản. Vui lòng kiểm tra lại thông tin.');
    return;
  }
  showToast(`Chào mừng ${res.data.full_name}! Tài khoản đã tạo & tự động sao lưu lên kho lưu trữ.`);
  enterApp(res.data);
}

async function applyViewerSyncHeaderUI() {
  try {
    const cfg = await callApi(window.api.ghLoadConfig());
    state.viewerOnly = Boolean(cfg && cfg.viewerOnly);
    const btn = document.querySelector('.btn-sync-quick');
    if (btn) {
      if (cfg.viewerOnly) {
        btn.textContent = '☁️⬇️ Đồng bộ đám mây (Chỉ tải về)';
        btn.title = 'Chế độ Máy Quản lý (Chỉ xem): chỉ tải dữ liệu mới nhất từ đám mây về (đã khóa lập phiếu, in ấn & đẩy ngược)';
      } else {
        btn.textContent = '☁️⬆️⬇️ Đồng bộ đám mây';
        btn.title = 'Mở bảng Đồng bộ đám mây (⬆️ Sao lưu lên / ⬇️ Tải về)';
      }
    }
    return cfg;
  } catch {
    state.viewerOnly = false;
    return { viewerOnly: false };
  }
}

async function enterApp(user) {
  state.user = user;
  state.tempStorekeeper = false;
  state.activeWarehouseId = user.default_warehouse_id || user.warehouses[0]?.id || null;
  state.masterDirty = true;
  document.getElementById('authScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
  const ghCfg = await applyViewerSyncHeaderUI();
  renderHeaderUserAndWarehouses();
  await switchModule('home');
  if (window.ThemeEngine) window.ThemeEngine.applyAppTheme(false);
  initMimiPet();
  checkRemoteAppLock(false);
  if (ghCfg?.viewerOnly && ghCfg.owner && ghCfg.repo && ghCfg.token) {
    try {
      showToast('👁️ Chế độ Máy Quản lý: đang tải dữ liệu mới nhất từ GitHub...');
      const pulled = await callApi(window.api.ghPullLatest());
      if (pulled?.pulled) {
        state.masterDirty = true;
        await refreshGlobalState(true);
        await switchModule(state.currentModule);
        showToast(`👁️ Đã cập nhật dữ liệu mới nhất từ GitHub (${pulled.label})!`);
      }
    } catch {}
  }
}

async function handleLogout() {
  await callApi(window.api.authLogout());
  state.user = null;
  state.tempStorekeeper = false;
  hideMimiPet();
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('authScreen').classList.remove('hidden');
  initAuthScreen();
}

function renderHeaderUserAndWarehouses() {
  const u = state.user;
  const ro = isAdminReadOnly();
  const badgeText = state.tempStorekeeper
    ? `🔑 ${u.full_name} (Thủ kho tạm thời)`
    : (ro
      ? (state.viewerOnly ? `👁️ ${u.full_name} (Chỉ xem - Máy Quản lý)` : `👁️ ${u.full_name} (${u.role} - Chỉ xem)`)
      : `👤 ${u.full_name} (Thủ kho)`);
  const badgeEl = document.getElementById('hdrUserBadge');
  if (badgeEl) {
    const avUrl = window.ThemeEngine?.getUserAvatarUrl(u.username);
    badgeEl.innerHTML = avUrl
      ? `<img src="${avUrl}" class="user-avatar-img" alt="Avatar"/><span>${escHtml(badgeText.replace(/^[👁️👤🔑]\s*/, ''))}</span>`
      : escHtml(badgeText);
  }
  ['btnAddWarehouseMini', 'btnQuickPN', 'btnQuickPX', 'btnQuickCK', 'btnQuickCM', 'btnGearBarcode'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', ro);
  });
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
    ${renderModuleGuide('home')}
    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label">Tổng số mã vật tư đang quản lý</div>
        <div class="kpi-val">${fmtNum(dash.kpi.total_products)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Tổng giá trị tồn kho (theo kho đang chọn)</div>
        <div class="kpi-val">${canCost ? fmtMoney(dash.kpi.total_inventory_value) + ' đ' : '*** (Ẩn theo phân quyền)'}</div>
      </div>
      <div class="kpi-card ${dash.kpi.low_stock_count > 0 ? 'warn' : ''}" style="cursor:pointer" title="Bấm để xem danh sách vật tư tồn thiếu" onclick="openMinMaxReport('UNDER')">
        <div class="kpi-label">Vật tư dưới mức tồn tối thiểu <span style="font-size:11px;color:#0072bc">(Xem →)</span></div>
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
    ${renderModuleGuide('system')}
    <div class="adaline-grid">
      <div class="left-zones">
        ${isAdmin ? adminReadOnlyBannerHtml() : ''}
        <div class="zone-box">
          <div class="zone-title">Tiện ích & Phân quyền</div>
          <div class="tile-grid">
            ${!isAdmin ? '<button class="tile tile-blue" onclick="importProductsExcel()">Nhập dữ liệu Hàng hóa (Excel)</button>' : ''}
            <button class="tile tile-blue" onclick="openAuditLogs()">Nhật ký hệ thống</button>
            ${!isAdmin ? `<button class="tile tile-blue" onclick="openVoucherModal('DK')">Nhập Tồn kho đầu kỳ</button>` : ''}
            ${isAdmin ? '<button class="tile tile-teal" onclick="openUsersManagerModal()">Quản lý Tài khoản & Phân quyền</button>' : ''}
          </div>
        </div>
        <div class="zone-box">
          <div class="zone-title">Thông tin công ty, Mẫu in & Khóa sổ</div>
          <div class="tile-grid">
            <button class="tile tile-green" onclick="openCompanyModal()">Thông tin Công ty & Mẫu in mặc định</button>
            <button class="tile tile-green" onclick="openCompanyModal()">Khóa sổ Chứng từ</button>
            <button class="tile tile-teal" onclick="openGitHubModal()">⚙️ Cấu hình Đồng bộ đám mây</button>
            <button class="tile tile-blue" style="background:#7c3aed" onclick="openAiAssistantModal()">🐱 Quản gia Mimi (Trợ lý AI)</button>
            ${String(state.user?.username || '').toLowerCase() === 'admin' ? '<button class="tile tile-blue" style="background:#dc2626" onclick="openAppLockModal()">🔒 Khóa / Mở khóa ứng dụng (GitHub)</button>' : ''}
          </div>
        </div>
      </div>
      <div class="right-reports">
        <div class="zone-title">Sao lưu & Khôi phục dữ liệu</div>
        <button class="report-link" style="background:#fef3c7;border-color:#f59e0b;color:#92400e;font-weight:700" onclick="openSafeVaultModal()">🛡️ Kho Sao lưu An toàn (Chống xóa / Chống ghi đè)</button>
        <button class="report-link" onclick="backupLocalNow()">💾 Sao lưu dữ liệu ra file cục bộ (.db)</button>
        <button class="report-link" onclick="restoreLocalNow()">📂 Phục hồi dữ liệu từ file cục bộ</button>
        ${!isAdmin ? '<button class="report-link" onclick="quickGitHubBackup()">☁️⬆️ Sao lưu dữ liệu lên đám mây ngay</button>' : ''}
        <button class="report-link" onclick="openGitHubRestoreModal()">☁️⬇️ Tải / Khôi phục dữ liệu từ đám mây</button>
        <button class="report-link" onclick="checkAppUpdateNow()">⬆️ Kiểm tra cập nhật phần mềm (GitHub Releases)</button>
        <button class="report-link" onclick="openAboutModal()">ℹ️ Thông tin phần mềm & Người phát triển</button>
      </div>
    </div>
  `;
}

// ===== 3. DANH MỤC =====
function renderCatalog(ws) {
  const ro = isAdminReadOnly();
  ws.innerHTML = `
    ${renderModuleGuide('catalog')}
    ${ro ? adminReadOnlyBannerHtml() : ''}
    <div class="adaline-grid">
      <div class="left-zones">
        ${!ro ? `<div class="zone-box">
          <div class="zone-title">Nhập liệu</div>
          <div class="tile-grid">
            <button class="tile tile-blue" onclick="openProductModal()">Thêm Hàng hóa / Vật tư</button>
            <button class="tile tile-blue" onclick="openPartnerModal('NCC')">Thêm mới Nhà cung cấp</button>
            <button class="tile tile-blue" onclick="openPartnerModal('BO_PHAN')">Thêm Bộ phận / Đội thi công</button>
            <button class="tile tile-blue" onclick="openWarehouseModal()">Tạo Kho hàng mới</button>
            <button class="tile tile-blue" onclick="openLocationModal()">Thêm Vị trí / Kệ kho</button>
            <button class="tile tile-blue" onclick="openUnitOrGroupModal('unit')">Thêm Đơn vị tính</button>
          </div>
        </div>` : ''}
        <div class="zone-box">
          <div class="zone-title">Bảng kê Danh mục</div>
          <div class="tile-grid">
            <button class="tile tile-green" onclick="openProductsList()">Danh sách Hàng hóa (${state.master.products.length})</button>
            <button class="tile tile-green" onclick="openPartnersList('NCC')">Bảng kê Nhà cung cấp</button>
            <button class="tile tile-green" onclick="openPartnersList('BO_PHAN')">Bảng kê Bộ phận / Đội</button>
            ${!ro ? `<button class="tile tile-green" onclick="openUnitOrGroupModal('group')">Phân nhóm Hàng hóa</button>` : ''}
          </div>
        </div>
      </div>
      <div class="right-reports">
        <div class="zone-title">Danh mục khác & Mã vạch</div>
        <button class="report-link" onclick="openUnitsList()">Danh mục Đơn vị tính</button>
        <button class="report-link" onclick="openLocationsList()">Danh mục Vị trí kho</button>
        ${!ro ? '<button class="report-link" onclick="openRenameCodeModal()">Đổi mã Hàng hóa</button>' : ''}
        ${!ro ? `<button class="report-link" onclick="openBarcodePrintModal()">🏷️ In tem nhãn Barcode vật tư</button>` : ''}
        ${!ro ? '<button class="report-link" onclick="importProductsExcel()">Import Hàng hóa từ Excel</button>' : ''}
      </div>
    </div>
  `;
}

// ===== 4. MUA HÀNG =====
function renderPurchase(ws) {
  const ro = isAdminReadOnly();
  ws.innerHTML = `
    ${renderModuleGuide('purchase')}
    ${ro ? adminReadOnlyBannerHtml() : ''}
    <div class="adaline-grid">
      <div class="left-zones">
        ${!ro ? `<div class="zone-box">
          <div class="zone-title">Nhập liệu Mua hàng</div>
          <div class="tile-grid">
            <button class="tile tile-blue" onclick="openVoucherModal('MH')">Hóa đơn mua hàng (Nhập NCC)</button>
            <button class="tile tile-blue" onclick="openPartnerModal('NCC')">Thêm Nhà cung cấp mới</button>
          </div>
        </div>` : ''}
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
  const ro = isAdminReadOnly();
  ws.innerHTML = `
    ${renderModuleGuide('inventory')}
    ${ro ? adminReadOnlyBannerHtml() : ''}
    <div class="adaline-grid">
      <div class="left-zones">
        ${!ro ? `<div class="zone-box">
          <div class="zone-title">Nhập liệu Tồn kho</div>
          <div class="tile-grid">
            <button class="tile tile-blue" onclick="openVoucherModal('PN')">Phiếu nhập kho (F2)</button>
            <button class="tile tile-blue" onclick="openVoucherModal('PX')">Phiếu xuất kho (F3)</button>
            <button class="tile tile-blue" onclick="openVoucherModal('CK')">Phiếu chuyển kho (F4)</button>
            <button class="tile tile-blue" onclick="openVoucherModal('CM')">Chuyển kho chuyển mã</button>
            <button class="tile tile-blue" onclick="openCalcCostModal()">Tính giá vốn (BQGQ)</button>
            <button class="tile tile-teal" onclick="openVoucherModal('KK')">Kiểm kê kho (Điều chỉnh)</button>
            <button class="tile tile-blue" style="background:#7c3aed" onclick="openVoucherTemplatesBox()">📦 Hộp Mẫu Vật Tư (Combo lặp lại)</button>
          </div>
        </div>` : ''}
        <div class="zone-box">
          <div class="zone-title">Bảng kê Chứng từ kho</div>
          <div class="tile-grid">
            <button class="tile tile-green" onclick="openVoucherList('PN', 'Bảng kê Phiếu nhập kho')">Bảng kê Phiếu nhập kho</button>
            <button class="tile tile-green" onclick="openVoucherList('PX', 'Bảng kê Phiếu xuất kho')">Bảng kê Phiếu xuất kho</button>
            <button class="tile tile-green" onclick="openVoucherList('CK', 'Bảng kê Phiếu chuyển kho')">Bảng kê Phiếu chuyển kho</button>
            <button class="tile tile-green" onclick="openVoucherList('CM', 'Bảng kê Chuyển kho chuyển mã')">B.kê Chuyển kho chuyển mã</button>
            <button class="tile tile-green" onclick="openVoucherList('KK', 'Bảng kê Kiểm kê kho')">Bảng kê Kiểm kê kho</button>
            <button class="tile tile-green" onclick="openVoucherList('', 'Tất cả Chứng từ kho')">Tất cả Chứng từ kho</button>
            <button class="tile tile-teal" style="background:#0f766e" onclick="openYearEndStockCheckModal()">📋 Kiểm tra kho thực tế cuối năm</button>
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
    ${renderModuleGuide('reports')}
    <div class="zone-box">
      <div class="zone-title">Báo cáo quản trị kho tổng hợp</div>
      <div class="tile-grid">
        <button class="tile tile-green" onclick="openNXTReport()">Tổng hợp Nhập - Xuất - Tồn</button>
        <button class="tile tile-green" onclick="openStockCardModal()">Thẻ kho chi tiết từng vật tư</button>
        <button class="tile tile-green" onclick="openMinMaxReport('UNDER')">Cảnh báo tồn dưới tối thiểu</button>
        <button class="tile tile-green" onclick="openMinMaxReport('OVER')">Cảnh báo tồn vượt tối đa</button>
        <button class="tile tile-green" onclick="openMultiUnitReport()">Tồn kho nhiều đơn vị tính</button>
        <button class="tile tile-green" onclick="openLocationStockReport()">Tồn kho theo vị trí / kệ</button>
        <button class="tile tile-teal" style="background:#0f766e" onclick="openYearEndStockCheckModal()">📋 Kiểm tra kho thực tế cuối năm (Thừa / Thiếu)</button>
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

function normVN(str) {
  return String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
}

function splitSmartTokens(q) {
  const cleaned = normVN(q).replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');
  return cleaned.split(/[^a-z0-9]+/).filter(Boolean);
}

function smartMatchScore(p, rawQuery) {
  const q = String(rawQuery || '').trim();
  if (!q) return 1;
  const tokens = splitSmartTokens(q);
  if (!tokens.length) return 1;
  const hayRaw = normVN(`${p.code || ''} ${p.name || ''} ${p.group_name || ''} ${p.barcode || ''}`);
  const haySpaced = hayRaw.replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');
  const hayCompact = hayRaw.replace(/[^a-z0-9]/g, '');
  const qCompact = normVN(q).replace(/[^a-z0-9]/g, '');

  const allTokensHit = tokens.every((t) => haySpaced.includes(t) || hayCompact.includes(t));
  if (!allTokensHit && !(qCompact && hayCompact.includes(qCompact))) return 0;

  let score = 10;
  const codeNorm = normVN(p.code || '');
  const nameCompact = normVN(p.name || '').replace(/[^a-z0-9]/g, '');
  if (codeNorm === normVN(q)) score += 100;
  else if (codeNorm.includes(qCompact) && qCompact) score += 60;
  if (qCompact && nameCompact.includes(qCompact)) score += 50;
  if (tokens.every((t) => new RegExp(`(^|[^a-z0-9])${t}([^a-z0-9]|$)`).test(haySpaced))) score += 30;
  return score;
}

function searchProductsSmart(products, rawQuery, groupFilter = '') {
  const q = String(rawQuery || '').trim();
  let list = products || [];
  if (groupFilter === '__UNGROUPED__') list = list.filter((p) => !p.group_id);
  else if (groupFilter) list = list.filter((p) => String(p.group_id || '') === String(groupFilter));
  if (!q) return list;
  return list
    .map((p) => ({ p, score: smartMatchScore(p, q) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || String(a.p.name).localeCompare(String(b.p.name), 'vi'))
    .map((x) => x.p);
}

function renderQuickSearchResults(q) {
  const list = searchProductsSmart(state.master.products, q).slice(0, 60);
  document.getElementById('qsResults').innerHTML = `
    <table class="data-table">
      <thead><tr><th>Mã</th><th>Tên vật tư</th><th>ĐVT</th><th class="num">Tồn hiện tại</th><th>Thao tác nhanh</th></tr></thead>
      <tbody>
        ${list.map((p) => `<tr>
          <td><b>${p.code}</b></td><td>${p.name}</td><td>${p.base_unit_name}</td>
          <td class="num"><b style="${Number(p.current_stock) < 0 ? 'color:#dc2626' : ''}">${fmtNum(p.current_stock)}</b></td>
          <td><button class="btn-mini" onclick="pushModalBack(() => openQuickSearch());openStockCardFor(${p.id})">Xem Thẻ kho</button></td>
        </tr>`).join('') || '<tr><td colspan="5" style="text-align:center">Không tìm thấy vật tư phù hợp.</td></tr>'}
      </tbody>
    </table>
  `;
}

async function openStockCardFor(prodId) {
  await openStockCardModal();
  pickStockCardProduct(prodId);
}

// ===== MODAL LẬP CHỨNG TỪ (GỌN GÀNG, Ô HÀNG HÓA TÌM NHANH AUTOCOMPLETE, TAB/ENTER MƯỢT, BÁNH RĂNG CÀI ĐẶT) =====
let draftItems = [];
let editingVoucherId = null;
let currentVoucherType = 'PX';
let vRowSuggestHits = {};
let vRowSuggestActive = {};

function getVoucherShowLoc() {
  try { return localStorage.getItem('kwa_voucher_show_loc') === '1'; } catch { return false; }
}
function toggleVoucherShowLoc(type) {
  const next = !getVoucherShowLoc();
  try { localStorage.setItem('kwa_voucher_show_loc', next ? '1' : '0'); } catch {}
  const th = document.getElementById('vThLocation');
  if (th) th.classList.toggle('hidden', !next);
  const cb = document.getElementById('vGearShowLocCb');
  if (cb) cb.checked = next;
  renderVoucherLines(type);
}

function closeAllGearMenus() {
  document.querySelectorAll('.gear-dropdown').forEach((el) => el.classList.add('hidden'));
}
function toggleHeaderGearMenu(e) {
  e.stopPropagation();
  const menu = document.getElementById('hdrGearMenu');
  if (!menu) return;
  const wasHidden = menu.classList.contains('hidden');
  closeAllGearMenus();
  if (wasHidden) menu.classList.remove('hidden');
}
function toggleVoucherGearMenu(e) {
  e.stopPropagation();
  const menu = document.getElementById('vGearMenu');
  if (!menu) return;
  const wasHidden = menu.classList.contains('hidden');
  closeAllGearMenus();
  if (wasHidden) menu.classList.remove('hidden');
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.gear-dropdown') && !e.target.closest('.btn-gear')) {
    closeAllGearMenus();
  }
  if (!e.target.closest('.v-prod-combo')) {
    document.querySelectorAll('.v-prod-suggest').forEach((el) => { el.style.display = 'none'; });
  }
});

function openVoucherModal(type, prefill = null) {
  if (guardAdminReadOnly()) return;
  currentVoucherType = type;
  editingVoucherId = prefill?.editId || null;
  vRowSuggestHits = {};
  vRowSuggestActive = {};
  const titles = {
    DK: 'Nhập Tồn kho đầu kỳ', PN: 'Lập Phiếu nhập kho', PX: 'Lập Phiếu xuất kho',
    CK: 'Lập Phiếu chuyển kho', CM: 'Lập Phiếu chuyển kho chuyển mã',
    KK: 'Phiếu Kiểm kê điều chỉnh', MH: 'Lập Hóa đơn mua hàng'
  };
  const modalTitle = editingVoucherId
    ? `✏️ Sửa ${titles[type] || 'Chứng từ'} — ${prefill.voucher_no || ''}`
    : (titles[type] || 'Lập chứng từ');
  draftItems = (prefill && Array.isArray(prefill.items) && prefill.items.length) ? JSON.parse(JSON.stringify(prefill.items)).map((it) => {
    const p = (state.master.products || []).find((x) => Number(x.id) === Number(it.product_id));
    return {
      ...it,
      search_text: p ? `${p.code} - ${p.name}` : (it.search_text || '')
    };
  }) : [];

  const defaultWh = prefill?.warehouse_id || state.activeWarehouseId || state.master.warehouses[0]?.id;
  const defaultDestWh = prefill?.to_warehouse_id || (state.master.warehouses.length > 1 ? state.master.warehouses[1].id : state.master.warehouses[0]?.id);
  const whOpts = state.master.warehouses.map((w) => `<option value="${w.id}" ${w.id == defaultWh ? 'selected' : ''}>${escHtml(w.code)} - ${escHtml(w.name)}</option>`).join('');
  const partnerOpts = `<option value="">-- Không chọn --</option>` + state.master.partners.map((p) => `<option value="${p.id}" ${p.id == prefill?.partner_id ? 'selected' : ''}>[${p.type}] ${escHtml(p.code)} - ${escHtml(p.name)}</option>`).join('');
  const showDestWh = type === 'CK' || type === 'CM';
  const showLoc = getVoucherShowLoc();
  const supportsTemplates = ['PX', 'PN', 'MH'].includes(type);

  openModal(modalTitle, `
    <div class="v-header-compact">
      <div class="form-group">
        <label>Ngày chứng từ</label>
        <input type="date" id="vDate" value="${prefill?.voucher_date || todayISO()}" onkeydown="if(event.key==='Enter'){event.preventDefault();}" />
      </div>
      <div class="form-group">
        <label>${showDestWh ? 'Kho nguồn' : 'Kho'}</label>
        <select id="vWh">${whOpts}</select>
      </div>
      ${showDestWh
        ? `<div class="form-group"><label>Kho đích</label><select id="vToWh">${state.master.warehouses.map((w) => `<option value="${w.id}" ${w.id == defaultDestWh ? 'selected' : ''}>${escHtml(w.code)} - ${escHtml(w.name)}</option>`).join('')}</select></div>`
        : `<div class="form-group"><label>Đối tượng (NCC / Đội)</label><select id="vPartner">${partnerOpts}</select></div>`}
      <div class="form-group">
        <label>Diễn giải / Ghi chú</label>
        <input id="vNote" value="${escHtml(prefill?.note || '')}" placeholder="Công trình, lý do..." onkeydown="if(event.key==='Enter'){event.preventDefault();}" />
      </div>
    </div>

    <div class="v-mini-bar">
      <span class="v-mini-bar-title">Danh sách vật tư</span>
      <div class="v-mini-actions">
        ${supportsTemplates ? `<button type="button" class="btn-compact btn-compact-purple" onclick="toggleInlineTemplatePicker('${type}')">📦 Hộp mẫu</button>` : ''}
        <button type="button" class="btn-compact btn-compact-green" onclick="openMultiPickModal('${type}')">☑️ Chọn nhiều</button>
        <button type="button" class="btn-gear" onclick="toggleVoucherGearMenu(event)" title="Tùy chọn phiếu">⚙️</button>
        <div id="vGearMenu" class="gear-dropdown hidden">
          ${supportsTemplates ? `
            <button type="button" class="gear-item" onclick="closeAllGearMenus();promptSaveCurrentAsTemplate('${type}')">💾 Lưu danh sách này làm Mẫu</button>
            <div class="gear-check-wrap">
              <label>
                <input type="checkbox" id="vAlsoSaveTplCb" onchange="document.getElementById('vAlsoSaveTplName').classList.toggle('hidden', !this.checked); if(this.checked) document.getElementById('vAlsoSaveTplName').focus();" />
                Tự lưu thành Mẫu mới khi lưu phiếu
              </label>
              <input id="vAlsoSaveTplName" class="hidden" style="padding:4px 7px;font-size:12px;border:1px solid #cbd5e1;border-radius:4px" placeholder="Tên mẫu mới..." onkeydown="if(event.key==='Enter'){event.preventDefault();}" />
            </div>
            <div class="gear-sep"></div>
          ` : ''}
          <div class="gear-check-wrap">
            <label>
              <input type="checkbox" id="vGearShowLocCb" ${showLoc ? 'checked' : ''} onchange="toggleVoucherShowLoc('${type}')" />
              Hiện cột Vị trí / Kệ kho
            </label>
          </div>
          <div class="gear-sep"></div>
          <button type="button" class="gear-item" onclick="closeAllGearMenus();addVoucherLine('${type}', true)">➕ Thêm 1 dòng trống</button>
        </div>
      </div>
    </div>

    ${supportsTemplates ? `<div id="vInlineTplBox" class="hidden" style="margin-bottom:8px;padding:8px 10px;background:#f5f3ff;border:1px solid #ddd6fe;border-radius:6px"></div>` : ''}

    <table class="data-table v-table-compact">
      <thead>
        <tr>
          <th style="min-width:270px">Hàng hóa</th>
          ${type === 'CM' ? '<th>Sang Mã mới</th><th style="width:82px">SL mới</th>' : ''}
          <th style="width:110px">ĐVT</th>
          ${type === 'KK' ? '<th class="num" style="width:85px">Sổ sách</th><th class="num" style="width:92px">Thực tế</th><th class="num" style="width:85px">Chênh lệch</th>' : '<th class="num" style="width:88px">Số lượng</th>'}
          <th class="num" style="width:112px">Đơn giá</th>
          <th class="num" style="width:115px">Thành tiền</th>
          <th id="vThLocation" class="${showLoc ? '' : 'hidden'}" style="width:92px">Vị trí</th>
          <th style="width:34px"></th>
        </tr>
      </thead>
      <tbody id="vLinesBody"></tbody>
    </table>
    <div id="vSummaryBar" style="margin-top:8px;padding:7px 12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;font-size:13px"></div>
  `, `
    <button type="button" class="btn btn-secondary" onclick="closeModal()">Hủy (Esc)</button>
    <button type="button" class="btn btn-primary" onclick="submitVoucher('${type}', true)">💾 Lưu & In ngay</button>
    <button type="button" class="btn btn-success" onclick="submitVoucher('${type}', false)">💾 Lưu chứng từ</button>
  `);

  if (draftItems.length === 0) addVoucherLine(type, true);
  else {
    renderVoucherLines(type);
    setTimeout(() => document.getElementById('vLineProd_0')?.focus(), 40);
  }
}

function handleVoucherRowEnter(e, idx, type) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  e.stopPropagation();
  addVoucherLine(type, true);
}

function addVoucherLine(type, focusNewRow = false) {
  if (!state.master?.products?.length) return appAlert('Chưa có Hàng hóa trong Danh mục! Hãy thêm Hàng hóa trước.');
  draftItems.push({
    product_id: null,
    to_product_id: null,
    search_text: '',
    unit_id: null,
    conversion_rate: 1,
    qty_input: type === 'KK' ? 0 : 1,
    actual_qty: type === 'KK' ? 0 : undefined,
    to_qty_base: 1,
    unit_price: 0,
    location_id: ''
  });
  renderVoucherLines(type);
  if (focusNewRow) {
    const newIdx = draftItems.length - 1;
    setTimeout(() => {
      const inp = document.getElementById(`vLineProd_${newIdx}`);
      if (inp) {
        inp.focus();
        inp.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 25);
  }
}

function updateVoucherSummary(type) {
  const bar = document.getElementById('vSummaryBar');
  if (!bar) return;
  let validRows = 0;
  let totalQty = 0;
  let totalAmt = 0;
  draftItems.forEach((it, idx) => {
    const qty = Number(it.qty_input || 0);
    const rate = Number(it.conversion_rate || 1);
    const price = Number(it.unit_price || 0);
    const lineAmt = it.product_id ? qty * rate * price : 0;
    if (it.product_id) {
      validRows++;
      totalQty += Math.abs(qty);
      totalAmt += lineAmt;
    }
    const cell = document.getElementById(`vLineAmt_${idx}`);
    if (cell) cell.textContent = fmtMoney(lineAmt);
  });
  bar.innerHTML = `
    <div><b>Tổng số dòng:</b> ${validRows} vật tư &nbsp;|&nbsp; <b>Tổng SL:</b> ${fmtNum(totalQty)}</div>
    <div style="font-size:14px;color:#0369a1"><b>Tổng cộng tiền: ${fmtMoney(totalAmt)} đ</b></div>
  `;
}

function onLineQtyInput(idx, val, type) {
  draftItems[idx].qty_input = Number(val || 0);
  draftItems[idx]._touched = true;
  updateVoucherSummary(type);
}

function onLinePriceInput(idx, val, type) {
  draftItems[idx].unit_price = Number(val || 0);
  draftItems[idx]._touched = true;
  updateVoucherSummary(type);
}

function renderVoucherRowSuggest(idx, type) {
  const box = document.getElementById(`vLineSuggest_${idx}`);
  const inp = document.getElementById(`vLineProd_${idx}`);
  if (!box || !inp) return;
  const q = inp.value.trim();
  const prods = state.master.products || [];
  const hits = q ? searchProductsSmart(prods, q).slice(0, 12) : prods.slice(0, 12);
  vRowSuggestHits[idx] = hits;
  if (vRowSuggestActive[idx] === undefined || vRowSuggestActive[idx] >= hits.length) {
    vRowSuggestActive[idx] = 0;
  }
  if (!hits.length) {
    box.style.display = 'block';
    box.innerHTML = `<div style="padding:8px 10px;color:#b45309;font-size:12px">Không tìm thấy vật tư "${escHtml(q)}".</div>`;
    return;
  }
  const activeI = vRowSuggestActive[idx] || 0;
  box.style.display = 'block';
  box.innerHTML = hits.map((p, i) => `
    <div class="v-prod-suggest-item ${i === activeI ? 'active' : ''}"
         onmousedown="event.preventDefault();pickVoucherRowProduct(${idx}, ${p.id}, '${type}', true)">
      <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
        <b style="color:#0369a1">${escHtml(p.code)}</b> — <span>${escHtml(p.name)}</span>
        <span style="font-size:11px;color:#64748b">(${escHtml(p.base_unit_name || '')})</span>
      </div>
      <div style="white-space:nowrap;font-size:11.5px;color:#334155">
        <b>${fmtNum(p.default_import_price)}</b> | Tồn: <b style="${Number(p.current_stock) <= 0 ? 'color:#dc2626' : 'color:#0f766e'}">${fmtNum(p.current_stock)}</b>
      </div>
    </div>
  `).join('');
}

function onVoucherProdInput(idx, val, type) {
  draftItems[idx].search_text = val;
  draftItems[idx].product_id = null;
  draftItems[idx].unit_id = null;
  vRowSuggestActive[idx] = 0;
  renderVoucherRowSuggest(idx, type);
  updateVoucherSummary(type);
}

function onVoucherProdFocus(idx, type) {
  document.querySelectorAll('.v-prod-suggest').forEach((el) => {
    if (el.id !== `vLineSuggest_${idx}`) el.style.display = 'none';
  });
  if (!draftItems[idx]?.product_id) {
    renderVoucherRowSuggest(idx, type);
  }
}

function onVoucherProdKeyDown(e, idx, type) {
  const box = document.getElementById(`vLineSuggest_${idx}`);
  const isOpen = box && box.style.display !== 'none';
  const hits = vRowSuggestHits[idx] || [];

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (!isOpen) {
      renderVoucherRowSuggest(idx, type);
      return;
    }
    if (hits.length > 0) {
      vRowSuggestActive[idx] = ((vRowSuggestActive[idx] || 0) + 1) % hits.length;
      renderVoucherRowSuggest(idx, type);
    }
    return;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (isOpen && hits.length > 0) {
      vRowSuggestActive[idx] = ((vRowSuggestActive[idx] || 0) - 1 + hits.length) % hits.length;
      renderVoucherRowSuggest(idx, type);
    }
    return;
  }
  if (e.key === 'Escape') {
    if (isOpen) {
      e.preventDefault();
      e.stopPropagation();
      box.style.display = 'none';
    }
    return;
  }
  if (e.key === 'Tab') {
    // Nếu đang gõ tên và chưa chọn hẳn -> tự chốt gợi ý đang chọn trước khi Tab sang ĐVT / SL / Giá
    if (!draftItems[idx].product_id && isOpen && hits.length > 0 && String(e.target.value || '').trim()) {
      const chosen = hits[vRowSuggestActive[idx] || 0];
      if (chosen) {
        e.preventDefault();
        pickVoucherRowProduct(idx, chosen.id, type, true);
        return;
      }
    }
    if (box) box.style.display = 'none';
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    if (!draftItems[idx].product_id) {
      if (hits.length > 0 && String(e.target.value || '').trim()) {
        const chosen = hits[vRowSuggestActive[idx] || 0];
        if (chosen) {
          pickVoucherRowProduct(idx, chosen.id, type, true);
          return;
        }
      }
      renderVoucherRowSuggest(idx, type);
      return;
    }
    // Đã chọn hàng hóa rồi -> Enter thêm ngay dòng trống mới
    if (box) box.style.display = 'none';
    addVoucherLine(type, true);
  }
}

function pickVoucherRowProduct(idx, prodId, type, focusQty = false) {
  const p = (state.master.products || []).find((x) => Number(x.id) === Number(prodId));
  if (!p) return;
  draftItems[idx].product_id = Number(p.id);
  draftItems[idx].to_product_id = Number(p.id);
  draftItems[idx].search_text = `${p.code} - ${p.name}`;
  draftItems[idx].unit_id = p.base_unit_id;
  draftItems[idx].conversion_rate = 1;
  draftItems[idx].unit_price = p.default_import_price || 0;
  draftItems[idx]._touched = true;
  if (type === 'KK') {
    draftItems[idx].actual_qty = Number(p.current_stock || 0);
    draftItems[idx].qty_input = 0;
  }
  renderVoucherLines(type);
  if (focusQty) {
    setTimeout(() => {
      const qtyEl = document.getElementById(`vLineQty_${idx}`);
      if (qtyEl) { qtyEl.focus(); qtyEl.select(); }
    }, 20);
  }
}

function onVoucherToProdInput(idx, val) {
  draftItems[idx].to_search_text = val;
  draftItems[idx].to_product_id = null;
  const box = document.getElementById(`vLineToSuggest_${idx}`);
  if (!box) return;
  const q = val.trim();
  const prods = state.master.products || [];
  const hits = q ? searchProductsSmart(prods, q).slice(0, 10) : prods.slice(0, 10);
  box.style.display = 'block';
  box.innerHTML = hits.length
    ? hits.map((p) => `<div class="v-prod-suggest-item" onmousedown="event.preventDefault();pickVoucherToProduct(${idx}, ${p.id})"><div><b style="color:#0369a1">${escHtml(p.code)}</b> — ${escHtml(p.name)}</div></div>`).join('')
    : `<div style="padding:7px 10px;color:#b45309;font-size:12px">Không tìm thấy "${escHtml(q)}"</div>`;
}

function pickVoucherToProduct(idx, prodId) {
  const p = (state.master.products || []).find((x) => Number(x.id) === Number(prodId));
  if (!p) return;
  draftItems[idx].to_product_id = Number(p.id);
  draftItems[idx].to_search_text = `${p.code} - ${p.name}`;
  const inp = document.getElementById(`vLineToProd_${idx}`);
  if (inp) inp.value = draftItems[idx].to_search_text;
  const box = document.getElementById(`vLineToSuggest_${idx}`);
  if (box) box.style.display = 'none';
}

function onKKActualLiveInput(idx, val, bookStock) {
  const actual = Number(val || 0);
  const rate = Number(draftItems[idx].conversion_rate || 1);
  draftItems[idx].actual_qty = actual;
  draftItems[idx].qty_input = rate > 0 ? Number(((actual - bookStock) / rate).toFixed(4)) : (actual - bookStock);
  const diffVal = Number((actual - bookStock).toFixed(4));
  const diffEl = document.getElementById(`vLineDiff_${idx}`);
  if (diffEl) {
    diffEl.innerHTML = `<b style="color:${diffVal < 0 ? '#dc2626' : (diffVal > 0 ? '#16a34a' : '#64748b')}">${diffVal > 0 ? '+' : ''}${fmtNum(diffVal)}</b>`;
  }
  updateVoucherSummary('KK');
}

function renderVoucherLines(type) {
  const tbody = document.getElementById('vLinesBody');
  const locOpts = (sel) => `<option value="">--</option>` + state.master.locations.map((l) => `<option value="${l.id}" ${l.id == sel ? 'selected' : ''}>${escHtml(l.code)}</option>`).join('');
  const showStockHint = type === 'PX' || type === 'CK' || type === 'CM';
  const showLoc = getVoucherShowLoc();

  tbody.innerHTML = draftItems.map((it, idx) => {
    const p = it.product_id ? state.master.products.find((x) => Number(x.id) === Number(it.product_id)) : null;
    const toP = it.to_product_id ? state.master.products.find((x) => Number(x.id) === Number(it.to_product_id)) : null;
    const displayVal = p ? `${p.code} - ${p.name}` : (it.search_text || '');
    const toDisplayVal = toP ? `${toP.code} - ${toP.name}` : (it.to_search_text || '');
    const convs = p ? state.master.conversions.filter((c) => c.product_id == p.id) : [];
    const unitOpts = p
      ? [
          `<option value="${p.base_unit_id}|1" ${it.unit_id == p.base_unit_id ? 'selected' : ''}>${escHtml(p.base_unit_name)} (x1)</option>`,
          ...convs.map((c) => `<option value="${c.unit_id}|${c.conversion_rate}" ${it.unit_id == c.unit_id ? 'selected' : ''}>${escHtml(c.unit_name)} (x${c.conversion_rate})</option>`)
        ].join('')
      : `<option value="">--</option>`;
    const lineAmt = p ? Number(it.qty_input || 0) * Number(it.conversion_rate || 1) * Number(it.unit_price || 0) : 0;

    return `<tr>
      <td>
        <div class="v-prod-combo">
          <input type="text" class="v-prod-input" id="vLineProd_${idx}" autocomplete="off"
                 value="${escHtml(displayVal)}"
                 placeholder="Gõ tên hoặc mã vật tư..."
                 oninput="onVoucherProdInput(${idx}, this.value, '${type}')"
                 onfocus="onVoucherProdFocus(${idx}, '${type}')"
                 onkeydown="onVoucherProdKeyDown(event, ${idx}, '${type}')" />
          <div id="vLineSuggest_${idx}" class="v-prod-suggest" style="display:none"></div>
        </div>
        ${(showStockHint && p) ? `<div style="font-size:11px;margin-top:2px;color:${Number(p.current_stock) <= 0 ? '#dc2626' : '#0f766e'}">Tồn: <b>${fmtNum(p.current_stock)} ${escHtml(p.base_unit_name || '')}</b></div>` : ''}
      </td>
      ${type === 'CM' ? `
        <td>
          <div class="v-prod-combo">
            <input type="text" class="v-prod-input" id="vLineToProd_${idx}" autocomplete="off"
                   value="${escHtml(toDisplayVal)}" placeholder="Gõ mã đích..."
                   oninput="onVoucherToProdInput(${idx}, this.value)"
                   onfocus="onVoucherToProdInput(${idx}, this.value)"
                   onkeydown="handleVoucherRowEnter(event, ${idx}, '${type}')" />
            <div id="vLineToSuggest_${idx}" class="v-prod-suggest" style="display:none"></div>
          </div>
        </td>
        <td><input type="number" step="any" style="width:72px;text-align:right" value="${it.to_qty_base}" onfocus="this.select()" onchange="draftItems[${idx}].to_qty_base=Number(this.value)" onkeydown="handleVoucherRowEnter(event, ${idx}, '${type}')" /></td>
      ` : ''}
      <td><select id="vLineUnit_${idx}" onchange="onLineUnitChange(${idx}, this.value, '${type}')" onkeydown="handleVoucherRowEnter(event, ${idx}, '${type}')" ${!p ? 'disabled' : ''}>${unitOpts}</select></td>
      ${type === 'KK' ? (() => {
        const bookStock = p ? Number(p.current_stock || 0) : 0;
        const actualVal = p ? (it.actual_qty !== undefined ? it.actual_qty : (bookStock + Number(it.qty_input || 0))) : 0;
        const diffVal = Number((actualVal - bookStock).toFixed(4));
        return `
          <td class="num" style="color:#475569">${fmtNum(bookStock)}</td>
          <td><input id="vLineQty_${idx}" type="number" step="any" style="width:80px;text-align:right" value="${actualVal}" onfocus="this.select()" oninput="onKKActualLiveInput(${idx}, this.value, ${bookStock})" onkeydown="handleVoucherRowEnter(event, ${idx}, '${type}')" /></td>
          <td class="num" id="vLineDiff_${idx}"><b style="color:${diffVal < 0 ? '#dc2626' : (diffVal > 0 ? '#16a34a' : '#64748b')}">${diffVal > 0 ? '+' : ''}${fmtNum(diffVal)}</b></td>
        `;
      })() : `<td><input id="vLineQty_${idx}" type="number" step="any" style="width:78px;text-align:right" value="${it.qty_input}" onfocus="this.select()" oninput="onLineQtyInput(${idx}, this.value, '${type}')" onkeydown="handleVoucherRowEnter(event, ${idx}, '${type}')" /></td>`}
      <td><input id="vLinePrice_${idx}" type="number" step="any" style="width:102px;text-align:right" value="${it.unit_price}" onfocus="this.select()" oninput="onLinePriceInput(${idx}, this.value, '${type}')" onkeydown="handleVoucherRowEnter(event, ${idx}, '${type}')" /></td>
      <td class="num" id="vLineAmt_${idx}" style="font-weight:600;white-space:nowrap">${fmtMoney(lineAmt)}</td>
      <td class="${showLoc ? '' : 'hidden'}"><select onchange="draftItems[${idx}].location_id=this.value?Number(this.value):null" onkeydown="handleVoucherRowEnter(event, ${idx}, '${type}')">${locOpts(it.location_id)}</select></td>
      <td><button type="button" tabindex="-1" class="btn btn-danger" style="padding:2px 7px;font-size:12px" onclick="draftItems.splice(${idx},1);if(!draftItems.length)addVoucherLine('${type}',true);else renderVoucherLines('${type}')">✕</button></td>
    </tr>`;
  }).join('');
  updateVoucherSummary(type);
}

function onLineUnitChange(idx, val, type) {
  const [uid, rate] = val.split('|').map(Number);
  draftItems[idx].unit_id = uid;
  draftItems[idx].conversion_rate = rate;
  if (type === 'KK') renderVoucherLines(type);
}

function onKKActualChange(idx, val, bookStock) {
  const actual = Number(val || 0);
  const rate = Number(draftItems[idx].conversion_rate || 1);
  draftItems[idx].actual_qty = actual;
  draftItems[idx].qty_input = rate > 0 ? Number(((actual - bookStock) / rate).toFixed(4)) : (actual - bookStock);
  renderVoucherLines('KK');
}

// ===== CHỌN NHIỀU / TẤT CẢ HÀNG HÓA ĐƯA VÀO PHIẾU =====
let multiPickSelectedIds = new Set();
let multiPickVoucherType = 'PN';

function openMultiPickModal(type) {
  multiPickVoucherType = type;
  multiPickSelectedIds = new Set();
  const prods = state.master.products || [];
  if (!prods.length) return appAlert('Chưa có Hàng hóa trong Danh mục! Hãy thêm hoặc Import Excel trước.');

  const grpOpts = `<option value="">-- Tất cả nhóm --</option>` + (state.master.groups || []).map((g) => `<option value="${g.id}">${escHtml(g.name)}</option>`).join('');
  document.getElementById('mpBody').innerHTML = `
    <div class="filter-bar" style="margin-bottom:8px">
      <div class="form-group" style="flex:1"><label>Tìm nhanh (Mã hoặc Tên)</label><input id="mpSearch" placeholder="Gõ để lọc nhanh..." oninput="renderMultiPickRows()" /></div>
      <div class="form-group"><label>Lọc theo Nhóm</label><select id="mpGroup" onchange="renderMultiPickRows()">${grpOpts}</select></div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px">
      <div style="display:flex;gap:8px">
        <button type="button" class="btn btn-primary" style="padding:5px 10px;font-size:12.5px" onclick="multiPickSelectAllVisible(true)">☑️ Chọn tất cả (đang hiện)</button>
        <button type="button" class="btn btn-secondary" style="padding:5px 10px;font-size:12.5px" onclick="multiPickSelectAllVisible(false)">☐ Bỏ chọn tất cả</button>
      </div>
      <span id="mpCountBadge" style="font-weight:700;color:#0072bc;font-size:13px">Đã chọn: 0 vật tư</span>
    </div>
    <div id="mpTableWrap" style="max-height:48vh;overflow-y:auto;border:1px solid #cbd5e1;border-radius:4px"></div>
  `;
  document.getElementById('mpFooter').innerHTML = `
    <button class="btn btn-secondary" onclick="closeMultiPickModal()">Hủy</button>
    <button id="mpConfirmBtn" class="btn btn-success" onclick="applyMultiPickToVoucher()">✅ Đưa 0 vật tư vào phiếu</button>
  `;
  document.getElementById('multiPickOverlay').classList.remove('hidden');
  renderMultiPickRows();
  setTimeout(() => document.getElementById('mpSearch')?.focus(), 50);
}

function getFilteredMultiPickProducts() {
  const kw = (document.getElementById('mpSearch')?.value || '').trim();
  const grp = document.getElementById('mpGroup')?.value || '';
  return searchProductsSmart(state.master.products || [], kw, grp);
}

function renderMultiPickRows() {
  const list = getFilteredMultiPickProducts();
  const wrap = document.getElementById('mpTableWrap');
  if (!wrap) return;
  wrap.innerHTML = `
    <table class="data-table" style="margin:0">
      <thead><tr><th style="width:38px;text-align:center">Chọn</th><th>Mã</th><th>Tên vật tư</th><th>ĐVT gốc</th><th class="num">Giá nhập</th><th class="num">Tồn hiện tại</th></tr></thead>
      <tbody>${list.map((p) => {
        const chk = multiPickSelectedIds.has(p.id) ? 'checked' : '';
        return `<tr style="cursor:pointer" onclick="toggleMultiPickRow(${p.id})">
          <td style="text-align:center"><input type="checkbox" ${chk} onclick="event.stopPropagation();toggleMultiPickRow(${p.id})" /></td>
          <td><b>${escHtml(p.code)}</b></td>
          <td>${escHtml(p.name)}</td>
          <td>${escHtml(p.base_unit_name || '')}</td>
          <td class="num">${fmtNum(p.default_import_price)}</td>
          <td class="num"><b>${fmtNum(p.current_stock)}</b></td>
        </tr>`;
      }).join('') || '<tr><td colspan="6" style="text-align:center">Không tìm thấy vật tư phù hợp.</td></tr>'}</tbody>
    </table>
  `;
  updateMultiPickCounter();
}

function toggleMultiPickRow(id) {
  if (multiPickSelectedIds.has(id)) multiPickSelectedIds.delete(id);
  else multiPickSelectedIds.add(id);
  renderMultiPickRows();
}

function multiPickSelectAllVisible(selectAll) {
  const list = getFilteredMultiPickProducts();
  for (const p of list) {
    if (selectAll) multiPickSelectedIds.add(p.id);
    else multiPickSelectedIds.delete(p.id);
  }
  renderMultiPickRows();
}

function updateMultiPickCounter() {
  const n = multiPickSelectedIds.size;
  const badge = document.getElementById('mpCountBadge');
  const btn = document.getElementById('mpConfirmBtn');
  if (badge) badge.textContent = `Đã chọn: ${n} vật tư`;
  if (btn) btn.textContent = `✅ Đưa ${n} vật tư vào phiếu`;
}

function closeMultiPickModal() {
  document.getElementById('multiPickOverlay')?.classList.add('hidden');
}

function applyMultiPickToVoucher() {
  if (multiPickSelectedIds.size === 0) {
    return appAlert('Vui lòng tick chọn ít nhất 1 vật tư!');
  }
  const existingIds = new Set(draftItems.map((it) => Number(it.product_id)));
  // Loại bỏ các dòng trống chưa chọn hàng hóa
  draftItems = draftItems.filter((it) => Boolean(it.product_id));
  existingIds.clear();
  draftItems.forEach((it) => existingIds.add(Number(it.product_id)));

  let added = 0;
  for (const p of state.master.products || []) {
    if (!multiPickSelectedIds.has(p.id)) continue;
    if (existingIds.has(p.id)) continue;
    draftItems.push({
      product_id: p.id,
      to_product_id: p.id,
      unit_id: p.base_unit_id,
      conversion_rate: 1,
      qty_input: multiPickVoucherType === 'KK' ? 0 : 1,
      actual_qty: multiPickVoucherType === 'KK' ? Number(p.current_stock || 0) : undefined,
      to_qty_base: 1,
      unit_price: p.default_import_price || 0,
      location_id: ''
    });
    added++;
  }
  closeMultiPickModal();
  renderVoucherLines(multiPickVoucherType);
  showToast(`Đã thêm ${added} dòng vật tư vào phiếu!`);
}

async function submitVoucher(type, printAfter = false) {
  // Tự bỏ qua các dòng trống chưa nhập gì (trường hợp bấm Enter dư 1 dòng cuối)
  const nonEmptyItems = (draftItems || []).filter((it) => it.product_id || String(it.search_text || '').trim());
  if (nonEmptyItems.length === 0) {
    return appAlert('Phiếu phải có ít nhất 1 dòng hàng hóa đã chọn!');
  }
  const invalidIdx = nonEmptyItems.findIndex((it) => !it.product_id);
  if (invalidIdx !== -1) {
    return appAlert(`Dòng số ${invalidIdx + 1} chưa chọn vật tư hợp lệ từ danh sách gợi ý! Hãy gõ tên vật tư và chọn trong danh sách.`);
  }
  if (type !== 'KK' && nonEmptyItems.some((it) => Number(it.qty_input) <= 0)) {
    return appAlert('Số lượng trên từng dòng phải lớn hơn 0!');
  }
  const finalItems = type === 'KK'
    ? nonEmptyItems.filter((it) => Math.abs(Number(it.qty_input || 0)) > 1e-9)
    : nonEmptyItems;
  if (type === 'KK' && finalItems.length === 0) {
    return appAlert('Tất cả vật tư đang khớp đúng tồn sổ sách (chênh lệch = 0), không cần lập phiếu điều chỉnh!');
  }

  // Kiểm tra xuất vượt tồn kho (gây âm hàng) cho PX, CK, CM
  if (['PX', 'CK', 'CM'].includes(type)) {
    const whId = Number(document.getElementById('vWh').value);
    const needByProd = new Map();
    for (const it of finalItems) {
      const pid = Number(it.product_id);
      const qtyBase = Number(it.qty_input || 0) * Number(it.conversion_rate || 1);
      needByProd.set(pid, (needByProd.get(pid) || 0) + qtyBase);
    }
    const freshMaster = await callApi(window.api.getMasterData(whId));
    const oldOutByProd = new Map();
    if (editingVoucherId) {
      const prev = await callApi(window.api.getVoucherDetail(editingVoucherId));
      if (prev?.header && Number(prev.header.warehouse_id) === whId) {
        for (const pi of prev.items || []) {
          const pid = Number(pi.product_id);
          oldOutByProd.set(pid, (oldOutByProd.get(pid) || 0) + Number(pi.qty_base || 0));
        }
      }
    }
    const shortages = [];
    for (const [pid, needQty] of needByProd.entries()) {
      const p = freshMaster.products.find((x) => Number(x.id) === pid);
      if (!p) continue;
      const avail = Number(p.current_stock || 0) + (oldOutByProd.get(pid) || 0);
      if (needQty > avail + 1e-9) {
        const lack = needQty - avail;
        shortages.push(`• ${p.code} - ${p.name}: Xuất ${fmtNum(needQty)} ${p.base_unit_name}, tồn kho chỉ còn ${fmtNum(avail)} ${p.base_unit_name} (THIẾU ${fmtNum(lack)} ${p.base_unit_name})`);
      }
    }
    if (shortages.length > 0) {
      const allowNeg = await appConfirm(
        `Các vật tư sau đang xuất NHIỀU HƠN tồn kho hiện có:\n\n${shortages.join('\n')}\n\n• Bấm "Hủy" để quay lại sửa số lượng.\n• Bấm "Đồng ý" nếu bạn vẫn muốn cho phép xuất âm tạm thời.`,
        '⚠️ Cảnh báo thiếu hàng (Xuất vượt tồn kho)'
      );
      if (!allowNeg) return;
    }
  }

  const payload = {
    voucher_type: type,
    voucher_date: document.getElementById('vDate').value,
    warehouse_id: Number(document.getElementById('vWh').value),
    to_warehouse_id: document.getElementById('vToWh') ? Number(document.getElementById('vToWh').value) : null,
    partner_id: document.getElementById('vPartner') && document.getElementById('vPartner').value ? Number(document.getElementById('vPartner').value) : null,
    note: document.getElementById('vNote').value,
    items: finalItems
  };
  const isEdit = !!editingVoucherId;
  const res = isEdit
    ? await callApi(window.api.updateVoucher(editingVoucherId, payload))
    : await callApi(window.api.createVoucher(payload));
  const alsoSaveCb = document.getElementById('vAlsoSaveTplCb');
  const alsoSaveName = document.getElementById('vAlsoSaveTplName')?.value.trim();
  let savedTplMsg = '';
  if (alsoSaveCb && alsoSaveCb.checked && ['PX', 'PN', 'MH'].includes(type)) {
    const tplName = alsoSaveName || payload.note?.trim() || `Mẫu ${type} (${todayISO()})`;
    try {
      await callApi(window.api.saveVoucherTemplate({
        name: tplName,
        voucher_type: type,
        partner_id: payload.partner_id,
        note: payload.note || '',
        items: finalItems
      }));
      savedTplMsg = ` + Đã lưu mẫu "${tplName}" vào Hộp Mẫu!`;
    } catch {}
  }
  editingVoucherId = null;
  state.masterDirty = true;
  showToast((isEdit ? `Đã cập nhật chứng từ ${res.voucher_no}!` : `Đã lưu chứng từ ${res.voucher_no}!`) + savedTplMsg);
  await switchModule(state.currentModule);
  if (printAfter) openPrintPreviewModal(res.id);
  else closeModal();
}

// ===== HỘP MẪU VẬT TƯ NHANH (COMBO LẮP ĐẶT / NHẬP XUẤT LẶP LẠI) =====
let cachedVoucherTemplates = [];

function getTemplateTypeBadge(vType) {
  if (vType === 'PX') return '<span style="background:#fee2e2;color:#b91c1c;padding:2px 7px;border-radius:10px;font-size:11px;font-weight:700">Xuất kho</span>';
  if (vType === 'PN') return '<span style="background:#dcfce7;color:#15803d;padding:2px 7px;border-radius:10px;font-size:11px;font-weight:700">Nhập kho</span>';
  if (vType === 'MH') return '<span style="background:#dbeafe;color:#1d4ed8;padding:2px 7px;border-radius:10px;font-size:11px;font-weight:700">Mua hàng</span>';
  return '<span style="background:#f3e8ff;color:#6d28d9;padding:2px 7px;border-radius:10px;font-size:11px;font-weight:700">Dùng chung</span>';
}

async function toggleInlineTemplatePicker(type) {
  const box = document.getElementById('vInlineTplBox');
  if (!box) return;
  if (!box.classList.contains('hidden')) {
    box.classList.add('hidden');
    return;
  }
  const tpls = await callApi(window.api.listVoucherTemplates(null));
  cachedVoucherTemplates = tpls || [];
  if (cachedVoucherTemplates.length === 0) {
    box.innerHTML = `<div style="font-size:12.5px;color:#64748b">Chưa có mẫu nào trong Hộp Mẫu. Hãy thêm các vật tư vào phiếu rồi bấm <b>💾 Lưu danh sách này làm Mẫu</b>!</div>`;
    box.classList.remove('hidden');
    return;
  }
  box.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;font-size:12px">
      <b>Số bộ nhân lên (VD: lắp 5 đồng hồ nhập 5):</b>
      <input id="vInlineTplMult" type="number" min="1" step="any" value="1" style="width:70px;padding:3px 6px;font-weight:700;text-align:center" />
      <span style="color:#64748b">Bấm vào mẫu để nạp nhanh vật tư vào phiếu:</span>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;max-height:140px;overflow-y:auto">
      ${cachedVoucherTemplates.map((t) => `
        <button type="button" class="btn btn-secondary" style="background:#fff;border:1px solid #a78bfa;color:#4c1d95;padding:5px 10px;font-size:12px;text-align:left" onclick="applyInlineTemplate(${t.id}, '${type}')">
          📦 <b>${escHtml(t.name)}</b> (${t.items.length} món) ${getTemplateTypeBadge(t.voucher_type)}
        </button>
      `).join('')}
    </div>
  `;
  box.classList.remove('hidden');
}

function applyInlineTemplate(tplId, type) {
  const tpl = cachedVoucherTemplates.find((t) => Number(t.id) === Number(tplId));
  if (!tpl) return;
  const mult = Math.max(0.01, Number(document.getElementById('vInlineTplMult')?.value || 1));
  const validItems = (tpl.items || []).filter((it) => it.exists);
  if (validItems.length === 0) {
    appAlert('Các vật tư trong mẫu này không còn tồn tại trong danh mục!', 'Thông báo');
    return;
  }
  draftItems = validItems.map((it) => ({
    product_id: it.product_id,
    unit_id: it.unit_id,
    conversion_rate: Number(it.conversion_rate || 1),
    qty_input: Number((Number(it.qty_input || 1) * mult).toFixed(4)),
    unit_price: Number(it.unit_price || 0),
    location_id: it.location_id || null,
    note: it.note || ''
  }));
  const noteEl = document.getElementById('vNote');
  if (noteEl && !noteEl.value.trim()) {
    noteEl.value = tpl.note || `${tpl.name}${mult !== 1 ? ` (x${mult} bộ)` : ''}`;
  }
  const partnerEl = document.getElementById('vPartner');
  if (partnerEl && !partnerEl.value && tpl.partner_id) {
    partnerEl.value = String(tpl.partner_id);
  }
  renderVoucherLines(type);
  document.getElementById('vInlineTplBox')?.classList.add('hidden');
  showToast(`📦 Đã nạp mẫu "${tpl.name}" (${draftItems.length} vật tư${mult !== 1 ? ` × ${mult} bộ` : ''})!`);
}

async function promptSaveCurrentAsTemplate(type) {
  const validItems = (draftItems || []).filter((it) => Number(it.product_id) > 0 && Number(it.qty_input) > 0);
  if (validItems.length === 0) {
    await appAlert('Hãy chọn ít nhất 1 vật tư với số lượng > 0 trước khi lưu thành Mẫu!', 'Chưa có vật tư');
    return;
  }
  const box = document.getElementById('vInlineTplBox');
  if (!box) return;
  const defaultName = document.getElementById('vNote')?.value.trim() || '';
  box.innerHTML = `
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <input id="vQuickSaveTplName" style="flex:1;min-width:220px;padding:5px 8px" value="${escHtml(defaultName)}" placeholder="Đặt tên mẫu (VD: Bộ lắp đặt đồng hồ nước D27)..." />
      <button type="button" class="btn btn-success" style="padding:5px 12px;font-size:12px" onclick="confirmQuickSaveTemplate('${type}')">💾 Lưu vào Hộp Mẫu (${validItems.length} món)</button>
      <button type="button" class="btn btn-secondary" style="padding:5px 10px;font-size:12px" onclick="document.getElementById('vInlineTplBox').classList.add('hidden')">Đóng</button>
    </div>
  `;
  box.classList.remove('hidden');
  document.getElementById('vQuickSaveTplName')?.focus();
}

async function confirmQuickSaveTemplate(type) {
  const name = document.getElementById('vQuickSaveTplName')?.value.trim();
  if (!name) {
    await appAlert('Vui lòng nhập tên Mẫu vật tư!', 'Thiếu tên mẫu');
    return;
  }
  const validItems = (draftItems || []).filter((it) => Number(it.product_id) > 0 && Number(it.qty_input) > 0);
  const partnerVal = document.getElementById('vPartner')?.value;
  await callApi(window.api.saveVoucherTemplate({
    name,
    voucher_type: type,
    partner_id: partnerVal ? Number(partnerVal) : null,
    note: document.getElementById('vNote')?.value.trim() || name,
    items: validItems
  }));
  document.getElementById('vInlineTplBox')?.classList.add('hidden');
  showToast(`📦 Đã lưu mẫu "${name}" (${validItems.length} vật tư) vào Hộp Mẫu!`);
}

async function openVoucherTemplatesBox(filterType = 'ALL') {
  const tpls = await callApi(window.api.listVoucherTemplates(null));
  cachedVoucherTemplates = tpls || [];
  const filtered = filterType === 'ALL'
    ? cachedVoucherTemplates
    : cachedVoucherTemplates.filter((t) => t.voucher_type === filterType || t.voucher_type === 'ALL');

  const cardsHtml = filtered.map((t) => {
    const previewList = (t.items || []).slice(0, 6).map((it) =>
      `<span style="display:inline-block;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:2px 7px;margin:2px;font-size:11.5px"><b>${escHtml(it.product_name)}</b> × ${fmtNum(it.qty_input)} ${escHtml(it.unit_name)}</span>`
    ).join('') + ((t.items || []).length > 6 ? `<span style="font-size:11.5px;color:#64748b"> ...và ${t.items.length - 6} món khác</span>` : '');

    return `
      <div style="border:1px solid #cbd5e1;border-radius:8px;padding:12px;margin-bottom:10px;background:#fff">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div>
            <span style="font-size:15px;font-weight:700;color:#1e293b">📦 ${escHtml(t.name)}</span>
            <span style="margin-left:6px">${getTemplateTypeBadge(t.voucher_type)}</span>
            <span style="font-size:12px;color:#64748b;margin-left:6px">(${(t.items || []).length} vật tư)</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <label style="font-size:12px;color:#475569">Số bộ:
              <input id="tplMult_${t.id}" type="number" min="1" step="any" value="1" style="width:58px;padding:3px 6px;text-align:center;font-weight:700" />
            </label>
            <button class="btn btn-primary" style="padding:4px 10px;font-size:12px" onclick="useTemplateToCreateVoucher(${t.id}, 'PX')">📤 Xuất kho</button>
            <button class="btn btn-success" style="padding:4px 10px;font-size:12px" onclick="useTemplateToCreateVoucher(${t.id}, 'PN')">📥 Nhập kho</button>
            <button class="btn btn-danger" style="padding:4px 8px;font-size:12px" onclick="deleteVoucherTemplateUI(${t.id}, '${escHtml(t.name).replace(/'/g, "\'")}')">Xóa</button>
          </div>
        </div>
        <div style="margin-top:8px">${previewList}</div>
      </div>
    `;
  }).join('');

  openModal('📦 Hộp Lưu Trữ Mẫu Vật Tư (Combo Nhập / Xuất nhanh)', `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
      <div style="display:flex;gap:6px">
        <button class="btn ${filterType === 'ALL' ? 'btn-primary' : 'btn-secondary'}" style="padding:4px 10px;font-size:12px" onclick="openVoucherTemplatesBox('ALL')">Tất cả (${cachedVoucherTemplates.length})</button>
        <button class="btn ${filterType === 'PX' ? 'btn-primary' : 'btn-secondary'}" style="padding:4px 10px;font-size:12px" onclick="openVoucherTemplatesBox('PX')">Mẫu Xuất kho</button>
        <button class="btn ${filterType === 'PN' ? 'btn-primary' : 'btn-secondary'}" style="padding:4px 10px;font-size:12px" onclick="openVoucherTemplatesBox('PN')">Mẫu Nhập kho</button>
      </div>
      <span style="font-size:12px;color:#475569">Chọn mẫu để nạp nhanh vào phiếu</span>
    </div>
    <div style="max-height:420px;overflow-y:auto">
      ${cardsHtml || `
        <div style="text-align:center;padding:30px 16px;color:#64748b;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:8px">
          <div style="font-size:28px;margin-bottom:6px">📦</div>
          <b>Hộp Mẫu Vật Tư đang trống!</b>
          <div style="font-size:12.5px;margin-top:4px">Khi lập Phiếu Xuất kho hoặc Nhập kho, chỉ cần bấm <b>💾 Lưu danh sách này làm Mẫu</b> (hoặc tick ô lưu mẫu) là lần sau bấm vào đây sẽ có sẵn ngay.</div>
        </div>
      `}
    </div>
  `, `
    <button class="btn btn-secondary" onclick="closeModal()">Đóng</button>
    <button class="btn btn-primary" onclick="closeModal(true);openVoucherModal('PX')">+ Lập Phiếu xuất kho mới</button>
  `);
}

function useTemplateToCreateVoucher(tplId, targetType) {
  const tpl = cachedVoucherTemplates.find((t) => Number(t.id) === Number(tplId));
  if (!tpl) return;
  const mult = Math.max(0.01, Number(document.getElementById(`tplMult_${tplId}`)?.value || 1));
  const validItems = (tpl.items || []).filter((it) => it.exists);
  if (validItems.length === 0) {
    appAlert('Các vật tư trong mẫu này không còn trong danh mục!', 'Thông báo');
    return;
  }
  const prefill = {
    partner_id: tpl.partner_id || null,
    note: `${tpl.note || tpl.name}${mult !== 1 ? ` (x${mult} bộ)` : ''}`,
    items: validItems.map((it) => ({
      product_id: it.product_id,
      unit_id: it.unit_id,
      conversion_rate: Number(it.conversion_rate || 1),
      qty_input: Number((Number(it.qty_input || 1) * mult).toFixed(4)),
      unit_price: Number(it.unit_price || 0),
      location_id: it.location_id || null,
      note: it.note || ''
    }))
  };
  closeModal(true);
  openVoucherModal(targetType || tpl.voucher_type || 'PX', prefill);
  showToast(`📦 Đã mở phiếu với mẫu "${tpl.name}" (${prefill.items.length} vật tư${mult !== 1 ? ` × ${mult} bộ` : ''})!`);
}

async function deleteVoucherTemplateUI(id, name) {
  if (guardAdminReadOnly()) return;
  if (!(await appConfirm(`Xóa mẫu "${name}" khỏi Hộp Mẫu Vật Tư?`, 'Xác nhận xóa mẫu'))) return;
  await callApi(window.api.deleteVoucherTemplate(id));
  showToast(`Đã xóa mẫu "${name}"!`);
  openVoucherTemplatesBox('ALL');
}

// ===== BẢNG KÊ CHỨNG TỪ (TÌM NHANH + NHÂN BẢN + CHỌN MẪU IN) =====
function applyDatePreset(fromId, toId, preset, onDone) {
  const now = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let from = iso(now);
  let to = iso(now);
  if (preset === 'THIS_MONTH') {
    from = iso(new Date(now.getFullYear(), now.getMonth(), 1));
  } else if (preset === 'LAST_MONTH') {
    from = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    to = iso(new Date(now.getFullYear(), now.getMonth(), 0));
  } else if (preset === 'THIS_YEAR') {
    from = `${now.getFullYear()}-01-01`;
  }
  const fEl = document.getElementById(fromId);
  const tEl = document.getElementById(toId);
  if (fEl) fEl.value = from;
  if (tEl) tEl.value = to;
  if (typeof onDone === 'function') onDone();
}

async function openVoucherList(type = '', title = '') {
  const defaultTitles = {
    PN: 'Bảng kê Phiếu nhập kho', PX: 'Bảng kê Phiếu xuất kho', CK: 'Bảng kê Phiếu chuyển kho',
    CM: 'Bảng kê Chuyển kho chuyển mã', KK: 'Bảng kê Kiểm kê kho', MH: 'Bảng kê Hóa đơn mua hàng',
    DK: 'Bảng kê Tồn kho đầu kỳ'
  };
  title = title || defaultTitles[type] || 'Tất cả Chứng từ kho';
  const safeTitle = escHtml(title).replace(/'/g, "\\'");
  openModal(title, `
    <div class="filter-bar">
      <div class="form-group" style="flex:1"><label>Tìm nhanh (Số phiếu, Diễn giải, Đối tượng)</label><input id="vlSearch" placeholder="Gõ để lọc tức thì..." oninput="debouncedLoadVoucherList('${type}', '${safeTitle}')" /></div>
      <div class="form-group"><label>Từ ngày</label><input type="date" id="vlFrom" value="${firstDayOfMonthISO()}" onchange="loadVoucherListData('${type}', '${safeTitle}')" /></div>
      <div class="form-group"><label>Đến ngày</label><input type="date" id="vlTo" value="${todayISO()}" onchange="loadVoucherListData('${type}', '${safeTitle}')" /></div>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:-4px 0 8px">
      <button type="button" class="btn-mini" onclick="applyDatePreset('vlFrom','vlTo','TODAY', () => loadVoucherListData('${type}', '${safeTitle}'))">Hôm nay</button>
      <button type="button" class="btn-mini" onclick="applyDatePreset('vlFrom','vlTo','THIS_MONTH', () => loadVoucherListData('${type}', '${safeTitle}'))">Tháng này</button>
      <button type="button" class="btn-mini" onclick="applyDatePreset('vlFrom','vlTo','LAST_MONTH', () => loadVoucherListData('${type}', '${safeTitle}'))">Tháng trước</button>
      <button type="button" class="btn-mini" onclick="applyDatePreset('vlFrom','vlTo','THIS_YEAR', () => loadVoucherListData('${type}', '${safeTitle}'))">Cả năm nay</button>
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
            <button class="btn btn-primary" style="padding:3px 7px" onclick="pushModalBack(() => openVoucherList('${type}', '${escHtml(title).replace(/'/g, "\\'")}'));openPrintPreviewModal(${v.id})" title="${isAdminReadOnly() ? 'Xem chi tiết phiếu (Chỉ xem)' : 'Chọn mẫu in & Xem trước'}">${isAdminReadOnly() ? '👁️ Xem' : '🖨️ In'}</button>
            ${!isAdminReadOnly() ? `
            <button class="btn btn-success" style="padding:3px 7px" onclick="pushModalBack(() => openVoucherList('${type}', '${escHtml(title).replace(/'/g, "\\'")}'));editVoucherUI(${v.id})" title="Mở lại phiếu để sửa vật tư, số lượng, đơn giá">✏️ Sửa</button>
            <button class="btn btn-secondary" style="padding:3px 7px" onclick="pushModalBack(() => openVoucherList('${type}', '${escHtml(title).replace(/'/g, "\\'")}'));duplicateVoucher(${v.id})" title="Nhân bản phiếu này">📋 Copy</button>
            <button class="btn btn-danger" style="padding:3px 7px" onclick="deleteVoucherUI(${v.id}, '${type}', '${escHtml(title).replace(/'/g, "\\'")}')">Xóa</button>
            ` : ''}
          </td>
        </tr>`).join('') || '<tr><td colspan="8" style="text-align:center">Không có chứng từ nào trong khoảng lọc này.</td></tr>'}
      </tbody>
    </table>
  `;
}

async function editVoucherUI(id) {
  if (guardAdminReadOnly()) return;
  const { header, items } = await callApi(window.api.getVoucherDetail(id));
  openVoucherModal(header.voucher_type, {
    editId: header.id,
    voucher_no: header.voucher_no,
    voucher_date: header.voucher_date,
    warehouse_id: header.warehouse_id,
    to_warehouse_id: header.to_warehouse_id,
    partner_id: header.partner_id,
    note: header.note || '',
    items: items.map((it) => ({
      product_id: it.product_id, to_product_id: it.to_product_id, unit_id: it.unit_id,
      conversion_rate: it.conversion_rate, qty_input: it.qty_input, to_qty_base: it.to_qty_base,
      unit_price: it.unit_price, location_id: it.location_id
    }))
  });
}

async function duplicateVoucher(id) {
  if (guardAdminReadOnly()) return;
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
  if (guardAdminReadOnly()) return;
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
  const ro = isAdminReadOnly();
  printEditEnabled = !ro;
  const defTpl = state.company?.default_print_template || 'A4_FULL';
  openModal(ro
    ? `Xem chi tiết phiếu (Chỉ xem) — ${currentPrintVoucherData.header.voucher_no}`
    : `Xem trước & Chỉnh sửa trước khi in — ${currentPrintVoucherData.header.voucher_no}`, `
    ${ro ? `
      <div style="margin-bottom:8px;padding:8px 12px;background:#eff6ff;border:1px solid #93c5fd;border-radius:6px;color:#1e3a8a;font-size:12.5px">
        👁️ <b>Chế độ Chỉ xem:</b> Đã khóa quyền chỉnh sửa và <b>In phiếu</b> (chỉ Thủ kho mới được in). Bạn có thể xem chi tiết phiếu hoặc quay lại bảng kê để <b>Xuất Excel</b>.
      </div>
      <select id="printTplSelect" class="hidden"><option value="${defTpl}" selected></option></select>
      <div id="printPreviewBox" class="print-preview-frame" contenteditable="false" spellcheck="false"></div>
    ` : `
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
      <div class="print-edit-hint" style="padding:5px 10px;font-size:12px">Bấm trực tiếp vào nội dung trên phiếu để chỉnh sửa trước khi in.</div>
      <div id="printPreviewBox" class="print-preview-frame editable-mode" contenteditable="true" spellcheck="false"></div>
    `}
  `, `
    ${!ro ? `<button class="btn btn-primary" style="background:#d97706" onclick="editVoucherUI(${voucherId})">⬅️ Quay lại sửa phiếu (Vật tư / SL / Giá)</button>` : ''}
    <button class="btn btn-secondary" onclick="closeModal()">Đóng</button>
  `);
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
  if (guardPrintOnlyStorekeeper()) return;
  const box = document.getElementById('printPreviewBox');
  if (box) {
    document.getElementById('printArea').innerHTML = box.innerHTML;
  }
  await window.api.printCurrent();
}

function openBarcodePrintModal() {
  if (guardPrintOnlyStorekeeper()) return;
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
let cachedNxtRows = [];
let nxtStatusFilter = 'ALL';

function setNXTStatusFilter(status) {
  nxtStatusFilter = status;
  renderNXTTable();
}

async function openNXTReport() {
  nxtStatusFilter = 'ALL';
  const whOpts = `<option value="">-- Tất cả kho --</option>` + state.master.warehouses.map((w) => `<option value="${w.id}" ${w.id == state.activeWarehouseId ? 'selected' : ''}>${escHtml(w.name)}</option>`).join('');
  openModal('Báo cáo Tổng hợp Nhập - Xuất - Tồn', `
    <div class="filter-bar">
      <div class="form-group"><label>Từ ngày</label><input type="date" id="rFrom" value="${firstDayOfMonthISO()}" /></div>
      <div class="form-group"><label>Đến ngày</label><input type="date" id="rTo" value="${todayISO()}" /></div>
      <div class="form-group"><label>Kho</label><select id="rWh" onchange="loadNXTData()">${whOpts}</select></div>
      <button class="btn btn-primary" onclick="loadNXTData()">Xem báo cáo</button>
      <button class="btn btn-success" onclick="exportLastReport()">📥 Xuất Excel</button>
      ${!isAdminReadOnly() ? `<button class="btn btn-secondary" onclick="printCurrentTable('BÁO CÁO TỔNG HỢP NHẬP - XUẤT - TỒN', 'nxtTableWrap')">🖨️ In A4</button>` : ''}
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:-4px 0 8px">
      <button type="button" class="btn-mini" onclick="applyDatePreset('rFrom','rTo','TODAY', loadNXTData)">Hôm nay</button>
      <button type="button" class="btn-mini" onclick="applyDatePreset('rFrom','rTo','THIS_MONTH', loadNXTData)">Tháng này</button>
      <button type="button" class="btn-mini" onclick="applyDatePreset('rFrom','rTo','LAST_MONTH', loadNXTData)">Tháng trước</button>
      <button type="button" class="btn-mini" onclick="applyDatePreset('rFrom','rTo','THIS_YEAR', loadNXTData)">Cả năm nay</button>
      <input id="rSearch" style="flex:1;min-width:180px;padding:4px 8px;font-size:12.5px" placeholder="Lọc nhanh vật tư (VD: pvc90)..." oninput="renderNXTTable()" />
      <label style="display:flex;align-items:center;gap:5px;font-size:12.5px;cursor:pointer;white-space:nowrap">
        <input type="checkbox" id="rOnlyActive" onchange="renderNXTTable()" /> Chỉ hiện mã có phát sinh / còn tồn
      </label>
    </div>
    <div id="nxtStatusBar" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px"></div>
    <div id="nxtTableWrap"></div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
  loadNXTData();
}

async function loadNXTData() {
  cachedNxtRows = await callApi(window.api.reportNXT({
    from_date: document.getElementById('rFrom').value,
    to_date: document.getElementById('rTo').value,
    warehouse_id: document.getElementById('rWh').value ? Number(document.getElementById('rWh').value) : null
  }));
  renderNXTTable();
}

function renderNXTTable() {
  const kw = document.getElementById('rSearch')?.value?.trim() || '';
  const onlyActive = !!document.getElementById('rOnlyActive')?.checked;
  let baseRows = cachedNxtRows || [];
  if (onlyActive) {
    baseRows = baseRows.filter((r) => Number(r.open_qty) !== 0 || Number(r.in_qty) !== 0 || Number(r.out_qty) !== 0 || Number(r.close_qty) !== 0);
  }
  if (kw) {
    baseRows = searchProductsSmart(baseRows, kw);
  }

  const isNeg = (r) => Number(r.close_qty || 0) < -1e-9 || Number(r.close_amt || 0) < -1e-9;
  const isLow = (r) => Number(r.min_stock || 0) > 0 && Number(r.close_qty || 0) < Number(r.min_stock || 0);
  const isPos = (r) => Number(r.close_qty || 0) > 1e-9;
  const isZero = (r) => Math.abs(Number(r.close_qty || 0)) <= 1e-9;
  const isMoved = (r) => Math.abs(Number(r.in_qty || 0)) > 1e-9 || Math.abs(Number(r.out_qty || 0)) > 1e-9;

  const negCount = baseRows.filter(isNeg).length;
  const lowCount = baseRows.filter(isLow).length;
  const posCount = baseRows.filter(isPos).length;
  const zeroCount = baseRows.filter(isZero).length;
  const movedCount = baseRows.filter(isMoved).length;

  const statusBar = document.getElementById('nxtStatusBar');
  if (statusBar) {
    const pill = (key, label, styleActive, styleIdle) => {
      const active = nxtStatusFilter === key;
      return `<button type="button" class="btn-compact" onclick="setNXTStatusFilter('${key}')" style="${active ? styleActive : styleIdle};font-weight:${active ? '700' : '600'}">${label}</button>`;
    };
    statusBar.innerHTML = [
      pill('ALL', `Tất cả (${baseRows.length})`, 'background:#1e40af;color:#fff;border-color:#1e40af', 'background:#f8fafc;color:#334155;border-color:#cbd5e1'),
      pill('NEGATIVE', `🔴 Tồn âm báo đỏ (${negCount})`, 'background:#dc2626;color:#fff;border-color:#dc2626', 'background:#fef2f2;color:#dc2626;border-color:#fca5a5'),
      pill('LOW_STOCK', `⚠️ Dưới tồn tối thiểu (${lowCount})`, 'background:#d97706;color:#fff;border-color:#d97706', 'background:#fffbeb;color:#b45309;border-color:#fcd34d'),
      pill('POSITIVE', `🟢 Còn tồn > 0 (${posCount})`, 'background:#15803d;color:#fff;border-color:#15803d', 'background:#f0fdf4;color:#15803d;border-color:#86efac'),
      pill('ZERO', `⬜ Hết hàng = 0 (${zeroCount})`, 'background:#475569;color:#fff;border-color:#475569', 'background:#f8fafc;color:#475569;border-color:#cbd5e1'),
      pill('MOVED', `🔄 Có Nhập/Xuất (${movedCount})`, 'background:#0369a1;color:#fff;border-color:#0369a1', 'background:#f0f9ff;color:#0369a1;border-color:#7dd3fc'),
    ].join('');
  }

  let rows = baseRows;
  if (nxtStatusFilter === 'NEGATIVE') rows = baseRows.filter(isNeg);
  else if (nxtStatusFilter === 'LOW_STOCK') rows = baseRows.filter(isLow);
  else if (nxtStatusFilter === 'POSITIVE') rows = baseRows.filter(isPos);
  else if (nxtStatusFilter === 'ZERO') rows = baseRows.filter(isZero);
  else if (nxtStatusFilter === 'MOVED') rows = baseRows.filter(isMoved);

  const canCost = state.user?.can_view_cost;
  const sumOpen = rows.reduce((s, r) => s + Number(r.open_qty || 0), 0);
  const sumIn = rows.reduce((s, r) => s + Number(r.in_qty || 0), 0);
  const sumOut = rows.reduce((s, r) => s + Number(r.out_qty || 0), 0);
  const sumClose = rows.reduce((s, r) => s + Number(r.close_qty || 0), 0);
  const sumAmt = rows.reduce((s, r) => s + Number(r.close_amt || 0), 0);

  lastReportExport = {
    title: nxtStatusFilter === 'NEGATIVE' ? 'DANH SÁCH VẬT TƯ TỒN ÂM (BÁO ĐỎ)' : 'BÁO CÁO TỔNG HỢP NHẬP - XUẤT - TỒN',
    columns: [
      { key: 'code', label: 'Mã hàng', width: 15 }, { key: 'name', label: 'Tên hàng hóa / Vật tư', width: 36 },
      { key: 'unit_name', label: 'ĐVT', width: 10 },
      { key: 'open_qty', label: 'Tồn đầu', width: 13, isNumber: true },
      { key: 'in_qty', label: 'SL Nhập', width: 13, isNumber: true },
      { key: 'out_qty', label: 'SL Xuất', width: 13, isNumber: true },
      { key: 'close_qty', label: 'Tồn cuối', width: 13, isNumber: true },
      ...(canCost ? [{ key: 'close_amt', label: 'Giá trị tồn cuối', width: 22, isNumber: true, isCurrency: true }] : [])
    ],
    rows
  };
  document.getElementById('nxtTableWrap').innerHTML = `
    <table class="data-table doc-table">
      <thead><tr><th>Mã</th><th>Tên vật tư</th><th>ĐVT</th><th class="num">Tồn đầu</th><th class="num">Nhập</th><th class="num">Xuất</th><th class="num">Tồn cuối</th>${canCost ? '<th class="num">Giá trị cuối</th>' : ''}</tr></thead>
      <tbody>
        ${rows.map((r) => {
          const neg = isNeg(r);
          const rowStyle = neg ? 'background:#fef2f2;' : '';
          return `<tr style="${rowStyle}"><td>${neg ? '<span style="color:#dc2626;font-weight:700">🔴 </span>' : ''}${escHtml(r.code)}</td><td style="${neg ? 'color:#991b1b;font-weight:600' : ''}">${escHtml(r.name)}</td><td>${escHtml(r.unit_name)}</td><td class="num">${fmtNum(r.open_qty)}</td><td class="num">${fmtNum(r.in_qty)}</td><td class="num">${fmtNum(r.out_qty)}</td><td class="num"><b style="${neg ? 'color:#dc2626' : ''}">${fmtNum(r.close_qty)}</b></td>${canCost ? `<td class="num" style="${neg ? 'color:#dc2626;font-weight:700' : ''}">${fmtMoney(r.close_amt)}</td>` : ''}</tr>`;
        }).join('') || `<tr><td colspan="${canCost ? 8 : 7}" style="text-align:center;color:#64748b">Không có vật tư nào phù hợp bộ lọc.</td></tr>`}
      </tbody>
      <tfoot>
        <tr style="background:#f1f5f9;font-weight:700">
          <td colspan="3">TỔNG CỘNG (${rows.length} vật tư)</td>
          <td class="num">${fmtNum(sumOpen)}</td>
          <td class="num">${fmtNum(sumIn)}</td>
          <td class="num">${fmtNum(sumOut)}</td>
          <td class="num" style="${sumClose < 0 ? 'color:#dc2626' : ''}">${fmtNum(sumClose)}</td>
          ${canCost ? `<td class="num" style="${sumAmt < 0 ? 'color:#dc2626' : ''}">${fmtMoney(sumAmt)}</td>` : ''}
        </tr>
      </tfoot>
    </table>
  `;
}

function printCurrentTable(title, wrapId) {
  if (guardPrintOnlyStorekeeper()) return;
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

function onStockCardProdInput(val) {
  const box = document.getElementById('scProdSuggest');
  if (!box) return;
  const q = String(val || '').trim();
  const prods = state.master.products || [];
  const hits = q ? searchProductsSmart(prods, q).slice(0, 12) : prods.slice(0, 12);
  box.style.display = 'block';
  box.innerHTML = hits.length
    ? hits.map((p) => `<div class="v-prod-suggest-item" onmousedown="event.preventDefault();pickStockCardProduct(${p.id})"><div><b style="color:#0369a1">${escHtml(p.code)}</b> — ${escHtml(p.name)}</div><div style="font-size:11.5px;color:#64748b">Tồn: ${fmtNum(p.current_stock)}</div></div>`).join('')
    : `<div style="padding:7px 10px;color:#b45309;font-size:12px">Không tìm thấy "${escHtml(q)}"</div>`;
}

function pickStockCardProduct(prodId) {
  const p = (state.master.products || []).find((x) => Number(x.id) === Number(prodId));
  if (!p) return;
  const hid = document.getElementById('scProd');
  const inp = document.getElementById('scProdInput');
  const box = document.getElementById('scProdSuggest');
  if (hid) hid.value = p.id;
  if (inp) inp.value = `${p.code} - ${p.name}`;
  if (box) box.style.display = 'none';
  loadStockCardData();
}

let cachedBatchStockCards = [];
let selectedStockCardIds = new Set();

async function openStockCardModal() {
  cachedBatchStockCards = [];
  selectedStockCardIds = new Set();
  openModal('Báo cáo Thẻ kho / Sổ chi tiết hàng hóa', `
    <div class="filter-bar" style="align-items:flex-end;gap:8px;flex-wrap:wrap">
      <div class="form-group" style="flex:1;min-width:230px">
        <label>Hàng hóa (Xem lẻ 1 thẻ)</label>
        <div class="v-prod-combo">
          <input type="hidden" id="scProd" value="" />
          <input type="text" id="scProdInput" class="v-prod-input" autocomplete="off" placeholder="Gõ tên hoặc mã vật tư..." oninput="onStockCardProdInput(this.value)" onfocus="onStockCardProdInput(this.value)" />
          <div id="scProdSuggest" class="v-prod-suggest" style="display:none"></div>
        </div>
      </div>
      <div class="form-group"><label>Từ ngày</label><input type="date" id="scFrom" value="${firstDayOfMonthISO()}" /></div>
      <div class="form-group"><label>Đến ngày</label><input type="date" id="scTo" value="${todayISO()}" /></div>
      <button type="button" class="btn btn-primary" onclick="loadStockCardData()">Xem 1 thẻ</button>
      <button type="button" class="btn btn-success" style="background:#0f766e;border-color:#0f766e" onclick="loadAllStockCards()">📋 Xem tất cả thẻ</button>
      ${!isAdminReadOnly() ? `<button type="button" class="btn btn-secondary" onclick="printCurrentTable('THẺ KHO CHI TIẾT VẬT TƯ', 'scTableWrap')">🖨️ In thẻ đang xem</button>` : ''}
    </div>
    <div id="scBatchToolbar" class="hidden" style="margin:6px 0 8px;padding:7px 10px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:6px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <input id="scBatchSearch" style="width:220px;padding:4px 8px;font-size:12.5px" placeholder="Lọc nhanh mã / tên thẻ..." oninput="renderAllStockCardsUI()" />
        <label style="display:flex;align-items:center;gap:5px;font-size:12.5px;cursor:pointer;margin:0">
          <input type="checkbox" id="scOnlyActiveCb" checked onchange="loadAllStockCards()" />
          Chỉ hiện vật tư có tồn / phát sinh
        </label>
        <button type="button" class="btn-compact" onclick="toggleSelectAllStockCards(true)">☑️ Chọn tất cả</button>
        <button type="button" class="btn-compact" onclick="toggleSelectAllStockCards(false)">☐ Bỏ chọn</button>
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <span id="scSelectedCount" style="font-size:12.5px;font-weight:700;color:#0369a1">Đã chọn: 0 thẻ</span>
        ${!isAdminReadOnly() ? `<button type="button" class="btn btn-primary" style="padding:5px 12px;font-size:12.5px" onclick="printSelectedStockCards()">🖨️ In các thẻ đã chọn</button>` : ''}
      </div>
    </div>
    <div id="scTableWrap" style="color:#64748b;font-size:13px;padding:12px 4px">Gõ tên vật tư để xem 1 thẻ kho, hoặc bấm <b>📋 Xem tất cả thẻ</b> để xem và chọn in nhiều thẻ cùng lúc.</div>
  `, `<button type="button" class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
  setTimeout(() => document.getElementById('scProdInput')?.focus(), 40);
}

async function loadStockCardData() {
  const pid = Number(document.getElementById('scProd')?.value || 0);
  if (!pid) return showToast('Vui lòng gõ và chọn 1 vật tư cần xem thẻ kho!');
  document.getElementById('scBatchToolbar')?.classList.add('hidden');
  const data = await callApi(window.api.reportStockCard({
    product_id: pid,
    from_date: document.getElementById('scFrom').value,
    to_date: document.getElementById('scTo').value,
    warehouse_id: state.activeWarehouseId || null
  }));
  const prodName = document.getElementById('scProdInput')?.value || '';
  document.getElementById('scTableWrap').innerHTML = `
    <div style="margin-bottom:8px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">
      <div><b>Vật tư:</b> ${escHtml(prodName)}</div>
      <div><b>Tồn đầu kỳ:</b> ${fmtNum(data.opening.open_qty)} &nbsp;|&nbsp; <b>Tồn cuối kỳ:</b> <span style="color:#0369a1">${fmtNum(data.closing.close_qty)}</span></div>
    </div>
    <table class="data-table doc-table">
      <thead><tr><th>Ngày</th><th>Số phiếu</th><th>Loại</th><th>Kho</th><th>Diễn giải</th><th class="num">Nhập</th><th class="num">Xuất</th><th class="num">Tồn lũy kế</th></tr></thead>
      <tbody>
        ${data.movements.map((m) => `<tr><td>${m.voucher_date}</td><td>${escHtml(m.voucher_no)}</td><td>${escHtml(m.voucher_type)}</td><td>${escHtml(m.warehouse_name)}</td><td>${escHtml(m.note || '')}</td><td class="num">${fmtNum(m.qty_in)}</td><td class="num">${fmtNum(m.qty_out)}</td><td class="num"><b>${fmtNum(m.balance_qty)}</b></td></tr>`).join('') || '<tr><td colspan="8" style="text-align:center;color:#64748b">Không có phát sinh trong kỳ.</td></tr>'}
      </tbody>
    </table>
  `;
}

async function loadAllStockCards() {
  const from_date = document.getElementById('scFrom').value;
  const to_date = document.getElementById('scTo').value;
  const onlyWithActivity = document.getElementById('scOnlyActiveCb')?.checked !== false;
  showToast('📋 Đang tải tất cả thẻ kho...');
  const cards = await callApi(window.api.reportStockCardsBatch({
    from_date,
    to_date,
    warehouse_id: state.activeWarehouseId || null,
    onlyWithActivity
  }));
  cachedBatchStockCards = cards || [];
  selectedStockCardIds = new Set(cachedBatchStockCards.map((c) => Number(c.product.id)));
  document.getElementById('scBatchToolbar')?.classList.remove('hidden');
  renderAllStockCardsUI();
}

function getFilteredBatchStockCards() {
  const q = normalizeSearchVN(document.getElementById('scBatchSearch')?.value || '');
  if (!q) return cachedBatchStockCards;
  return cachedBatchStockCards.filter((c) => {
    const hay = normalizeSearchVN(`${c.product.code} ${c.product.name} ${c.product.group_name || ''}`);
    return hay.includes(q);
  });
}

function updateStockCardSelectedCounter() {
  const el = document.getElementById('scSelectedCount');
  if (el) el.textContent = `Đã chọn: ${selectedStockCardIds.size} / ${cachedBatchStockCards.length} thẻ`;
}

function toggleStockCardCheck(prodId, checked) {
  const id = Number(prodId);
  if (checked) selectedStockCardIds.add(id);
  else selectedStockCardIds.delete(id);
  updateStockCardSelectedCounter();
}

function toggleSelectAllStockCards(selectAll) {
  const visible = getFilteredBatchStockCards();
  visible.forEach((c) => {
    if (selectAll) selectedStockCardIds.add(Number(c.product.id));
    else selectedStockCardIds.delete(Number(c.product.id));
  });
  renderAllStockCardsUI();
}

function renderAllStockCardsUI() {
  const wrap = document.getElementById('scTableWrap');
  if (!wrap) return;
  const list = getFilteredBatchStockCards();
  updateStockCardSelectedCounter();
  if (!list.length) {
    wrap.innerHTML = `<div style="text-align:center;color:#64748b;padding:24px">Không có thẻ kho nào phù hợp.</div>`;
    return;
  }
  wrap.innerHTML = list.map((c) => {
    const pid = Number(c.product.id);
    const checked = selectedStockCardIds.has(pid) ? 'checked' : '';
    const rowsHtml = c.movements.length
      ? c.movements.map((m) => `<tr><td>${m.voucher_date}</td><td>${escHtml(m.voucher_no)}</td><td>${escHtml(m.voucher_type)}</td><td>${escHtml(m.warehouse_name)}</td><td>${escHtml(m.note || '')}</td><td class="num">${fmtNum(m.qty_in)}</td><td class="num">${fmtNum(m.qty_out)}</td><td class="num"><b>${fmtNum(m.balance_qty)}</b></td></tr>`).join('')
      : `<tr><td colspan="8" style="text-align:center;color:#64748b;font-size:12px">Không có phát sinh trong kỳ (Tồn giữ nguyên: ${fmtNum(c.closing.close_qty)})</td></tr>`;
    return `
      <div class="sc-card-box">
        <div class="sc-card-head">
          <label>
            <input type="checkbox" ${checked} onchange="toggleStockCardCheck(${pid}, this.checked)" />
            <span style="color:#0369a1">${escHtml(c.product.code)}</span> — ${escHtml(c.product.name)} <span style="font-weight:500;color:#64748b">(${escHtml(c.product.unit_name || '')})</span>
          </label>
          <div style="font-size:12.5px">
            Đầu kỳ: <b>${fmtNum(c.opening.open_qty)}</b> &nbsp;|&nbsp; Cuối kỳ: <b style="color:${c.closing.close_qty < 0 ? '#dc2626' : '#0f766e'}">${fmtNum(c.closing.close_qty)}</b>
          </div>
        </div>
        <table class="data-table v-table-compact" style="margin:0;border:none">
          <thead><tr><th>Ngày</th><th>Số phiếu</th><th>Loại</th><th>Kho</th><th>Diễn giải</th><th class="num">Nhập</th><th class="num">Xuất</th><th class="num">Tồn lũy kế</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }).join('');
}

function printSelectedStockCards() {
  if (guardPrintOnlyStorekeeper()) return;
  const chosen = cachedBatchStockCards.filter((c) => selectedStockCardIds.has(Number(c.product.id)));
  if (!chosen.length) {
    return appAlert('Vui lòng tick chọn ít nhất 1 thẻ kho để in!');
  }
  const fromD = document.getElementById('scFrom')?.value || '';
  const toD = document.getElementById('scTo')?.value || '';
  const compName = escHtml(state.company?.name || 'CÔNG TY CP CẤP NƯỚC KIẾN TƯỜNG');
  const compAddr = escHtml(state.company?.address || '');
  const htmlBlocks = chosen.map((c, idx) => {
    const rowsHtml = c.movements.length
      ? c.movements.map((m) => `<tr><td>${m.voucher_date}</td><td>${escHtml(m.voucher_no)}</td><td>${escHtml(m.voucher_type)}</td><td>${escHtml(m.note || '')}</td><td class="num">${fmtNum(m.qty_in)}</td><td class="num">${fmtNum(m.qty_out)}</td><td class="num"><b>${fmtNum(m.balance_qty)}</b></td></tr>`).join('')
      : `<tr><td colspan="7" style="text-align:center;color:#64748b">Không có phát sinh trong kỳ.</td></tr>`;
    return `
      <div style="page-break-inside:avoid;margin-bottom:22px;padding-bottom:12px;border-bottom:1px dashed #94a3b8">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px">
          <div>
            <div style="font-weight:700;font-size:12px">${compName}</div>
            <div style="font-size:11px;color:#475569">${compAddr}</div>
          </div>
          <div style="text-align:right;font-size:11px;color:#475569">Thẻ ${idx + 1}/${chosen.length} | Kỳ: ${fromD} → ${toD}</div>
        </div>
        <div style="text-align:center;font-weight:800;font-size:15px;margin:4px 0">THẺ KHO CHI TIẾT VẬT TƯ</div>
        <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:6px;background:#f8fafc;padding:5px 8px;border:1px solid #cbd5e1">
          <div><b>Mã:</b> ${escHtml(c.product.code)} &nbsp;|&nbsp; <b>Tên:</b> ${escHtml(c.product.name)} &nbsp;|&nbsp; <b>ĐVT:</b> ${escHtml(c.product.unit_name || '')}</div>
          <div><b>Tồn đầu:</b> ${fmtNum(c.opening.open_qty)} &nbsp;|&nbsp; <b>Tồn cuối:</b> ${fmtNum(c.closing.close_qty)}</div>
        </div>
        <table class="data-table doc-table" style="font-size:12px">
          <thead><tr><th>Ngày</th><th>Số phiếu</th><th>Loại</th><th>Diễn giải</th><th class="num">Nhập</th><th class="num">Xuất</th><th class="num">Tồn lũy kế</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }).join('');

  document.getElementById('printArea').innerHTML = htmlBlocks;
  window.api.printCurrent();
}

// ===== KIỂM TRA KHO THỰC TẾ CUỐI NĂM (TỰ TÍNH THỪA XANH / THIẾU ĐỎ) =====
let yearEndAuditRows = [];
let yearEndAuditFilter = 'ALL';
let yearEndAiFiles = [];
let yearEndAiPasted = [];
let yearEndAiPreview = null;

function toggleYearEndAiScanPanel(forceState) {
  const panel = document.getElementById('yeAiScanPanel');
  if (!panel) return;
  const show = typeof forceState === 'boolean' ? forceState : (panel.style.display === 'none');
  panel.style.display = show ? 'block' : 'none';
  if (show) renderYearEndAiFileList();
}

function renderYearEndAiFileList() {
  const box = document.getElementById('yeAiFileList');
  if (!box) return;
  const chips = [];
  yearEndAiFiles.forEach((f, idx) => {
    chips.push(`<span style="display:inline-flex;align-items:center;gap:5px;background:#ede9fe;color:#4c1d95;padding:3px 9px;border-radius:14px;font-size:12px;font-weight:600;">🖼️ ${escHtml(f.fileName)} <a href="#" onclick="event.preventDefault();yearEndAiFiles.splice(${idx},1);renderYearEndAiFileList();" style="color:#dc2626;text-decoration:none;font-weight:800;">×</a></span>`);
  });
  yearEndAiPasted.forEach((p, idx) => {
    chips.push(`<span style="display:inline-flex;align-items:center;gap:5px;background:#dbeafe;color:#1e40af;padding:3px 9px;border-radius:14px;font-size:12px;font-weight:600;">📋 ${escHtml(p.name)} <a href="#" onclick="event.preventDefault();yearEndAiPasted.splice(${idx},1);renderYearEndAiFileList();" style="color:#dc2626;text-decoration:none;font-weight:800;">×</a></span>`);
  });
  if (!chips.length) {
    box.innerHTML = `<span style="font-size:12px;color:#64748b;">Chưa chọn ảnh nào. Hãy bấm <b>Chọn ảnh từ máy</b> hoặc <b>Ctrl + V</b> dán ảnh vào khung nét đứt phía trên.</span>`;
  } else {
    box.innerHTML = chips.join('') + `<button type="button" class="btn-compact" style="margin-left:auto" onclick="yearEndAiFiles=[];yearEndAiPasted=[];yearEndAiPreview=null;renderYearEndAiFileList();document.getElementById('yeAiResultArea').innerHTML='';">🗑️ Xóa hết ảnh</button>`;
  }
}

async function pickYearEndAiImages() {
  const picked = await callApi(window.api.aiPickImages());
  if (!Array.isArray(picked) || !picked.length) return;
  for (const f of picked) {
    if (!yearEndAiFiles.some((x) => x.filePath === f.filePath)) {
      yearEndAiFiles.push(f);
    }
  }
  renderYearEndAiFileList();
}

function handleYearEndAiPaste(e) {
  const items = e.clipboardData?.items || [];
  let added = 0;
  for (const item of items) {
    if (item.type && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (!file) continue;
      added++;
      const reader = new FileReader();
      const idxNum = yearEndAiPasted.length + added;
      reader.onload = () => {
        yearEndAiPasted.push({
          name: `Ảnh dán #${idxNum}`,
          mimeType: file.type || 'image/png',
          data: String(reader.result || '')
        });
        renderYearEndAiFileList();
      };
      reader.readAsDataURL(file);
    }
  }
  if (added > 0) {
    e.preventDefault();
    showToast(`📋 Đã dán ${added} ảnh kiểm kê! Bấm "AI Đọc chữ & số" để phân tích.`);
  }
}

async function runYearEndAiScan() {
  if (!yearEndAiFiles.length && !yearEndAiPasted.length) {
    return appAlert('Vui lòng chọn ít nhất 1 ảnh chụp giấy kiểm kê (hoặc dán ảnh từ Zalo bằng Ctrl+V) trước khi bấm quét!');
  }
  const btn = document.getElementById('yeAiRunBtn');
  const resArea = document.getElementById('yeAiResultArea');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ AI đang đọc chữ viết tay...'; }
  if (resArea) {
    resArea.innerHTML = `<div style="padding:12px;text-align:center;color:#5b21b6;font-weight:600;background:#fff;border-radius:8px;border:1px solid #e9d5ff;">⏳ Quản gia Mimi AI đang đọc ảnh viết tay và đối chiếu mã vật tư trong kho... (khoảng 5–15 giây)</div>`;
  }
  try {
    const whId = document.getElementById('yeWh')?.value || null;
    const textHint = document.getElementById('yeAiHint')?.value || '';
    const data = await callApi(window.api.aiParseStockCount({
      warehouseId: whId,
      imagePaths: yearEndAiFiles.map((f) => f.filePath),
      imageBase64List: yearEndAiPasted,
      textHint
    }));
    if (!data) {
      if (resArea) resArea.innerHTML = '';
      return;
    }
    yearEndAiPreview = {
      modelUsed: data.modelUsed,
      imageCount: data.imageCount,
      matched: (data.matched || []).map((m) => ({ ...m, selected: true })),
      unmatched: data.unmatched || []
    };
    renderYearEndAiPreview();
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '✨ AI Đọc chữ & số'; }
  }
}

function renderYearEndAiPreview() {
  const resArea = document.getElementById('yeAiResultArea');
  if (!resArea || !yearEndAiPreview) return;
  const { matched, unmatched, imageCount, modelUsed } = yearEndAiPreview;
  const confBadge = (c) => c === 'HIGH'
    ? '<span style="background:#dcfce7;color:#166534;padding:2px 7px;border-radius:10px;font-size:11px;font-weight:700;">🟢 Rõ nét</span>'
    : (c === 'LOW'
      ? '<span style="background:#fee2e2;color:#991b1b;padding:2px 7px;border-radius:10px;font-size:11px;font-weight:700;">🔴 Cần kiểm tra</span>'
      : '<span style="background:#fef3c7;color:#92400e;padding:2px 7px;border-radius:10px;font-size:11px;font-weight:700;">🟡 Xem lại</span>');

  const unmatchedHtml = unmatched.length
    ? `<div style="margin-top:8px;padding:8px 10px;background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;font-size:12px;color:#92400e;">
        <b>⚠️ ${unmatched.length} dòng trên ảnh chưa khớp tự động được mã kho (bạn kiểm tra nhập tay):</b>
        <ul style="margin:4px 0 0 18px;padding:0;">${unmatched.map((u) => `<li><b>${escHtml(u.raw_name)}</b> → SL đọc được: <b>${fmtNum(u.actual_qty)}</b>${u.note ? ` (${escHtml(u.note)})` : ''}</li>`).join('')}</ul>
      </div>`
    : '';

  if (!matched.length) {
    resArea.innerHTML = `<div style="padding:10px;background:#fff;border:1px solid #fca5a5;border-radius:8px;color:#b91c1c;font-size:13px;">AI chưa khớp được dòng vật tư nào từ ${imageCount} ảnh. Hãy thử chụp gần hơn, đủ ánh sáng hoặc ghi rõ tên/mã vật tư.</div>${unmatchedHtml}`;
    return;
  }

  resArea.innerHTML = `
    <div style="background:#fff;border:1px solid #ddd6fe;border-radius:8px;padding:10px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <div style="font-size:13px;font-weight:700;color:#1e293b;">✅ Đọc được <b>${matched.length}</b> vật tư từ ${imageCount} ảnh <span style="font-weight:400;color:#64748b;font-size:11.5px;">(${escHtml(modelUsed || 'Gemini AI')})</span></div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <select id="yeAiApplyMode" style="font-size:12px;padding:4px 8px;">
            <option value="overwrite">Ghi đè SL thực tế</option>
            <option value="add">Cộng dồn vào SL đã nhập</option>
          </select>
          <button type="button" class="btn btn-success" onclick="applyYearEndAiToTable()">✅ Áp dụng vào bảng kiểm kê</button>
        </div>
      </div>
      <div style="max-height:230px;overflow:auto;">
        <table class="data-table v-table-compact">
          <thead>
            <tr>
              <th style="width:32px;text-align:center">✓</th>
              <th>Mã &amp; Tên vật tư trong kho</th>
              <th>Chữ đọc trên giấy</th>
              <th class="num" style="width:82px">Tồn sổ</th>
              <th class="num" style="width:105px">SL AI đọc</th>
              <th style="width:95px;text-align:center">Độ tin cậy</th>
            </tr>
          </thead>
          <tbody>
            ${matched.map((m, idx) => `
              <tr>
                <td style="text-align:center"><input type="checkbox" ${m.selected ? 'checked' : ''} onchange="yearEndAiPreview.matched[${idx}].selected=this.checked" /></td>
                <td><b>${escHtml(m.code)}</b> — ${escHtml(m.name)} <span style="color:#64748b;font-size:11px;">(${escHtml(m.unit_name)})</span></td>
                <td style="font-size:12px;color:#475569;">${escHtml(m.raw_name)}${m.note ? `<div style="color:#b45309;font-size:11px;">📝 ${escHtml(m.note)}</div>` : ''}</td>
                <td class="num">${fmtNum(m.book_qty)}</td>
                <td class="num"><input type="number" step="any" value="${m.actual_qty}" style="width:88px;text-align:right;font-weight:700;" oninput="yearEndAiPreview.matched[${idx}].actual_qty=Number(this.value)" /></td>
                <td style="text-align:center">${confBadge(m.confidence)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      ${unmatchedHtml}
    </div>
  `;
}

function applyYearEndAiToTable() {
  if (!yearEndAiPreview || !yearEndAiPreview.matched.length) return;
  const mode = document.getElementById('yeAiApplyMode')?.value || 'overwrite';
  let applied = 0;
  for (const m of yearEndAiPreview.matched) {
    if (!m.selected || !Number.isFinite(Number(m.actual_qty)) || Number(m.actual_qty) < 0) continue;
    const row = yearEndAuditRows.find((r) => r.product_id === Number(m.product_id));
    if (!row) continue;
    if (mode === 'add' && row.actual_str !== '' && Number.isFinite(Number(row.actual_str))) {
      row.actual_str = String(Number((Number(row.actual_str) + Number(m.actual_qty)).toFixed(4)));
    } else {
      row.actual_str = String(Number(m.actual_qty));
    }
    applied++;
  }
  renderYearEndAuditTable();
  saveYearEndAuditDraft(false);
  toggleYearEndAiScanPanel(false);
  yearEndAiFiles = [];
  yearEndAiPasted = [];
  yearEndAiPreview = null;
  showToast(`✨ Đã tự động điền số lượng kiểm kê thực tế cho ${applied} vật tư từ ảnh chụp!`);
}

function _getYearEndDraftKey(whId) {
  return `nghia_kwa_ye_audit_v1_${whId || 'ALL'}`;
}

function _updateYearEndDraftStatus(msg) {
  const el = document.getElementById('yeDraftStatus');
  if (el) el.textContent = msg || '';
}

function saveYearEndAuditDraft(showFeedback = false) {
  try {
    const whId = document.getElementById('yeWh')?.value || '';
    const auditDate = document.getElementById('yeDate')?.value || todayISO();
    const counts = {};
    let savedCount = 0;
    for (const r of yearEndAuditRows) {
      if (r.actual_str !== '' && r.actual_str !== null && r.actual_str !== undefined) {
        counts[String(r.product_id)] = String(r.actual_str);
        savedCount++;
      }
    }
    const nowTime = new Date().toLocaleTimeString('vi-VN', { hour12: false });
    if (savedCount === 0) {
      localStorage.removeItem(_getYearEndDraftKey(whId));
      _updateYearEndDraftStatus('Chưa có dữ liệu nháp kiểm kê');
      if (showFeedback) showToast('Hiện chưa nhập số thực tế nào để lưu nháp.');
      return;
    }
    localStorage.setItem(_getYearEndDraftKey(whId), JSON.stringify({
      updatedAt: nowTime,
      auditDate,
      counts
    }));
    _updateYearEndDraftStatus(`💾 Đã tự động lưu nháp lúc ${nowTime} (${savedCount} mã)`);
    if (showFeedback) showToast(`💾 Đã lưu nháp kiểm kê thành công (${savedCount} mã)! Đóng cửa sổ hay tắt máy vẫn giữ nguyên.`);
  } catch (err) {
    console.error('saveYearEndAuditDraft error:', err);
  }
}

async function clearYearEndAuditDraft() {
  const whId = document.getElementById('yeWh')?.value || '';
  if (!(await appConfirm('Xóa toàn bộ số lượng kiểm kê thực tế đã nhập nháp của kho này để kiểm đếm lại từ đầu?'))) return;
  try { localStorage.removeItem(_getYearEndDraftKey(whId)); } catch {}
  yearEndAuditRows.forEach((r) => { r.actual_str = ''; });
  renderYearEndAuditTable();
  _updateYearEndDraftStatus('Đã xóa nháp kiểm kê');
  showToast('🗑️ Đã xóa nháp kiểm kê của kho này!');
}

async function openYearEndStockCheckModal() {
  yearEndAuditFilter = 'ALL';
  const whOpts = `<option value="">-- Tất cả kho --</option>` + (state.master?.warehouses || []).map((w) => `<option value="${w.id}" ${w.id == state.activeWarehouseId ? 'selected' : ''}>${escHtml(w.code)} - ${escHtml(w.name)}</option>`).join('');
  const year = new Date().getFullYear();

  openModal(`📋 Kiểm tra kho thực tế cuối năm ${year} (Đối chiếu Thừa / Thiếu)`, `
    <div class="filter-bar" style="align-items:flex-end;gap:8px;flex-wrap:wrap;margin-bottom:8px">
      <div class="form-group" style="min-width:210px">
        <label>Kho kiểm tra</label>
        <select id="yeWh" onchange="loadYearEndAuditData()">${whOpts}</select>
      </div>
      <div class="form-group">
        <label>Ngày kiểm kê</label>
        <input type="date" id="yeDate" value="${todayISO()}" onchange="saveYearEndAuditDraft(false)" />
      </div>
      <div class="form-group" style="flex:1;min-width:200px">
        <label>Tìm nhanh mã / tên vật tư</label>
        <input id="yeSearch" placeholder="Gõ mã hoặc tên vật tư..." oninput="renderYearEndAuditTable()" />
      </div>
      <button type="button" class="btn btn-primary" style="background:linear-gradient(135deg,#6366f1,#8b5cf6);border-color:#6366f1" onclick="toggleYearEndAiScanPanel()">📷 Quét ảnh kiểm kê AI</button>
      <button type="button" class="btn btn-success" style="background:#0f766e;border-color:#0f766e" onclick="exportYearEndAuditExcel()">📥 Xuất Excel</button>
      ${!isAdminReadOnly() ? `<button type="button" class="btn btn-secondary" onclick="printYearEndAuditSheet()">🖨️ In Biên bản</button>` : ''}
      ${!isAdminReadOnly() ? `<button type="button" class="btn btn-primary" onclick="createKKVoucherFromYearEndAudit()">✅ Lập phiếu điều chỉnh</button>` : ''}
    </div>

    <div id="yeAiScanPanel" style="display:none;background:linear-gradient(180deg,#f5f3ff,#ffffff);border:1.5px solid #c4b5fd;border-radius:12px;padding:12px 14px;margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <div style="font-weight:700;color:#4c1d95;font-size:14px;">📷 Quét ảnh giấy kiểm kê viết tay bằng AI (Tự đọc chữ &amp; số → điền vào bảng)</div>
        <button type="button" class="btn-compact" onclick="toggleYearEndAiScanPanel(false)">✕ Đóng khung quét</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
        <button type="button" class="btn btn-secondary" onclick="pickYearEndAiImages()">🖼️ Chọn ảnh từ máy (nhiều trang)</button>
        <input id="yeAiHint" style="flex:1;min-width:220px" placeholder="Ghi chú thêm cho AI (VD: Cột ngoài cùng bên phải là số đếm thực tế)..." />
        <button type="button" id="yeAiRunBtn" class="btn btn-primary" style="background:#6d28d9;border-color:#6d28d9" onclick="runYearEndAiScan()">✨ AI Đọc chữ &amp; số</button>
      </div>
      <div id="yeAiPasteZone" tabindex="0" onpaste="handleYearEndAiPaste(event)"
           style="border:1.5px dashed #a78bfa;border-radius:8px;padding:8px 12px;background:#ffffff;font-size:12.5px;color:#5b21b6;cursor:pointer;margin-bottom:8px;"
           title="Bấm vào đây rồi nhấn Ctrl+V để dán ảnh chụp gửi từ Zalo">
        💡 Mẹo nhanh: Gửi ảnh từ điện thoại qua Zalo máy tính → bấm chuột phải <b>Sao chép hình ảnh</b> → bấm vào khung này rồi nhấn <b>Ctrl + V</b> để dán trực tiếp!
      </div>
      <div id="yeAiFileList" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;"></div>
      <div id="yeAiResultArea"></div>
    </div>

    <div id="yeKpiBar" class="audit-kpi-row"></div>

    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
      <button type="button" class="btn-compact" id="yeFilt_ALL" onclick="setYearEndFilter('ALL')">Tất cả</button>
      <button type="button" class="btn-compact" id="yeFilt_STOCK" onclick="setYearEndFilter('STOCK')">Có tồn sổ &gt; 0</button>
      <button type="button" class="btn-compact" style="color:#dc2626;border-color:#fca5a5;background:#fef2f2" id="yeFilt_SHORT" onclick="setYearEndFilter('SHORT')">🔴 Chỉ xem Thiếu</button>
      <button type="button" class="btn-compact" style="color:#16a34a;border-color:#86efac;background:#f0fdf4" id="yeFilt_SURPLUS" onclick="setYearEndFilter('SURPLUS')">🟢 Chỉ xem Thừa</button>
      <button type="button" class="btn-compact" id="yeFilt_MATCH" onclick="setYearEndFilter('MATCH')">✅ Khớp sổ</button>
      <button type="button" class="btn-compact" id="yeFilt_EMPTY" onclick="setYearEndFilter('EMPTY')">Chưa nhập thực tế</button>
      <button type="button" class="btn-compact" style="margin-left:auto" onclick="fillAllYearEndMatchBook()" title="Điền nhanh SL Thực tế = Tồn sổ sách cho các dòng chưa nhập">⚡ Điền nhanh khớp sổ</button>
    </div>

    <div id="yeTableWrap"></div>
  `, `<button type="button" class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);

  await loadYearEndAuditData();
}

async function loadYearEndAuditData() {
  const whId = document.getElementById('yeWh')?.value || null;
  const fresh = await callApi(window.api.getMasterData(whId));
  const prods = fresh?.products || [];

  let savedCounts = {};
  let savedTime = '';
  try {
    const raw = localStorage.getItem(_getYearEndDraftKey(whId || ''));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.counts && typeof parsed.counts === 'object') {
        savedCounts = parsed.counts;
        savedTime = parsed.updatedAt || '';
        const dateEl = document.getElementById('yeDate');
        if (dateEl && parsed.auditDate) dateEl.value = parsed.auditDate;
      }
    }
  } catch {}

  let restoredCount = 0;
  yearEndAuditRows = prods.map((p) => {
    const pid = Number(p.id);
    const savedVal = savedCounts[String(pid)];
    const actual_str = (savedVal !== undefined && savedVal !== null && savedVal !== '') ? String(savedVal) : '';
    if (actual_str !== '') restoredCount++;
    return {
      product_id: pid,
      code: p.code || '',
      name: p.name || '',
      unit_id: p.base_unit_id,
      unit_name: p.base_unit_name || '',
      book_qty: Number(p.current_stock || 0),
      unit_price: Number(p.default_import_price || 0),
      actual_str
    };
  });
  renderYearEndAuditTable();
  if (restoredCount > 0) {
    _updateYearEndDraftStatus(`💾 Đã khôi phục bản nháp (${restoredCount} mã${savedTime ? ` — lưu lúc ${savedTime}` : ''})`);
  } else {
    _updateYearEndDraftStatus('💡 Tự động lưu nháp ngay khi bạn nhập số (đóng cửa sổ không bị mất)');
  }
}

function setYearEndFilter(f) {
  yearEndAuditFilter = f;
  renderYearEndAuditTable();
}

function fillAllYearEndMatchBook() {
  yearEndAuditRows.forEach((r) => {
    if (r.actual_str === '') r.actual_str = String(r.book_qty);
  });
  renderYearEndAuditTable();
  saveYearEndAuditDraft(false);
  showToast('⚡ Đã điền nhanh SL thực tế bằng tồn sổ sách cho các dòng chưa nhập!');
}

function getYearEndRowStatus(r) {
  if (r.actual_str === '' || r.actual_str === null || r.actual_str === undefined) {
    return { status: 'EMPTY', diff: 0, diffAmt: 0 };
  }
  const actual = Number(r.actual_str);
  if (!Number.isFinite(actual)) return { status: 'EMPTY', diff: 0, diffAmt: 0 };
  const diff = Number((actual - r.book_qty).toFixed(4));
  const diffAmt = diff * r.unit_price;
  if (diff < -1e-9) return { status: 'SHORT', diff, diffAmt };
  if (diff > 1e-9) return { status: 'SURPLUS', diff, diffAmt };
  return { status: 'MATCH', diff: 0, diffAmt: 0 };
}

function updateYearEndKpiBar() {
  const bar = document.getElementById('yeKpiBar');
  if (!bar) return;
  let checkedCount = 0;
  let matchCount = 0;
  let shortCount = 0;
  let shortAmt = 0;
  let surplusCount = 0;
  let surplusAmt = 0;

  for (const r of yearEndAuditRows) {
    const st = getYearEndRowStatus(r);
    if (st.status === 'EMPTY') continue;
    checkedCount++;
    if (st.status === 'MATCH') matchCount++;
    else if (st.status === 'SHORT') { shortCount++; shortAmt += Math.abs(st.diffAmt); }
    else if (st.status === 'SURPLUS') { surplusCount++; surplusAmt += st.diffAmt; }
  }
  const netAmt = surplusAmt - shortAmt;
  const canCost = state.user?.can_view_cost;

  bar.innerHTML = `
    <div class="audit-kpi">
      <div class="audit-kpi-lbl">Đã nhập kiểm kê</div>
      <div class="audit-kpi-val">${checkedCount} / ${yearEndAuditRows.length} mã</div>
    </div>
    <div class="audit-kpi">
      <div class="audit-kpi-lbl">✅ Khớp sổ sách</div>
      <div class="audit-kpi-val">${matchCount} mã</div>
    </div>
    <div class="audit-kpi short">
      <div class="audit-kpi-lbl">🔴 Thiếu hụt (Báo đỏ)</div>
      <div class="audit-kpi-val">${shortCount} mã ${canCost ? `<span style="font-size:12px;font-weight:700">(-${fmtMoney(shortAmt)} đ)</span>` : ''}</div>
    </div>
    <div class="audit-kpi surplus">
      <div class="audit-kpi-lbl">🟢 Dư thừa (Báo xanh)</div>
      <div class="audit-kpi-val">${surplusCount} mã ${canCost ? `<span style="font-size:12px;font-weight:700">(+${fmtMoney(surplusAmt)} đ)</span>` : ''}</div>
    </div>
    <div class="audit-kpi ${netAmt < 0 ? 'short' : (netAmt > 0 ? 'surplus' : '')}">
      <div class="audit-kpi-lbl">Chênh lệch giá trị ròng</div>
      <div class="audit-kpi-val">${canCost ? `${netAmt > 0 ? '+' : ''}${fmtMoney(netAmt)} đ` : '***'}</div>
    </div>
  `;
}

function onYearEndActualInput(prodId, val) {
  const row = yearEndAuditRows.find((r) => r.product_id === Number(prodId));
  if (!row) return;
  row.actual_str = String(val).trim();
  const st = getYearEndRowStatus(row);
  const tr = document.getElementById(`yeRow_${prodId}`);
  const diffCell = document.getElementById(`yeDiff_${prodId}`);
  const badgeCell = document.getElementById(`yeBadge_${prodId}`);
  const amtCell = document.getElementById(`yeAmt_${prodId}`);

  if (tr) {
    tr.classList.remove('audit-row-short', 'audit-row-surplus');
    if (st.status === 'SHORT') tr.classList.add('audit-row-short');
    else if (st.status === 'SURPLUS') tr.classList.add('audit-row-surplus');
  }
  if (diffCell) {
    if (st.status === 'EMPTY') diffCell.innerHTML = `<span style="color:#94a3b8">--</span>`;
    else if (st.status === 'SHORT') diffCell.innerHTML = `<b style="color:#dc2626">${fmtNum(st.diff)}</b>`;
    else if (st.status === 'SURPLUS') diffCell.innerHTML = `<b style="color:#16a34a">+${fmtNum(st.diff)}</b>`;
    else diffCell.innerHTML = `<span style="color:#475569">0</span>`;
  }
  if (badgeCell) {
    if (st.status === 'EMPTY') badgeCell.innerHTML = `<span style="color:#94a3b8;font-size:11.5px">Chưa nhập</span>`;
    else if (st.status === 'SHORT') badgeCell.innerHTML = `<span class="audit-badge-short">🔴 Thiếu</span>`;
    else if (st.status === 'SURPLUS') badgeCell.innerHTML = `<span class="audit-badge-surplus">🟢 Thừa</span>`;
    else badgeCell.innerHTML = `<span class="audit-badge-match">✅ Khớp</span>`;
  }
  if (amtCell) {
    const canCost = state.user?.can_view_cost;
    if (!canCost) amtCell.textContent = '***';
    else if (st.status === 'EMPTY' || st.status === 'MATCH') amtCell.innerHTML = `<span style="color:#94a3b8">0</span>`;
    else amtCell.innerHTML = `<b style="color:${st.status === 'SHORT' ? '#dc2626' : '#16a34a'}">${st.diffAmt > 0 ? '+' : ''}${fmtMoney(st.diffAmt)}</b>`;
  }
  updateYearEndKpiBar();
  saveYearEndAuditDraft(false);
}

function onYearEndInputKeyDown(e, visibleIdx) {
  if (e.key === 'Enter') {
    e.preventDefault();
    const nextInp = document.querySelector(`[data-ye-idx="${visibleIdx + 1}"]`);
    if (nextInp) {
      nextInp.focus();
      nextInp.select();
    }
  }
}

function renderYearEndAuditTable() {
  updateYearEndKpiBar();
  const q = normalizeSearchVN(document.getElementById('yeSearch')?.value || '');
  const canCost = state.user?.can_view_cost;

  const filtered = yearEndAuditRows.filter((r) => {
    if (q && !normalizeSearchVN(`${r.code} ${r.name}`).includes(q)) return false;
    const st = getYearEndRowStatus(r);
    if (yearEndAuditFilter === 'STOCK') return Math.abs(r.book_qty) > 1e-9;
    if (yearEndAuditFilter === 'SHORT') return st.status === 'SHORT';
    if (yearEndAuditFilter === 'SURPLUS') return st.status === 'SURPLUS';
    if (yearEndAuditFilter === 'MATCH') return st.status === 'MATCH';
    if (yearEndAuditFilter === 'EMPTY') return st.status === 'EMPTY';
    return true;
  });

  const wrap = document.getElementById('yeTableWrap');
  if (!wrap) return;
  wrap.innerHTML = `
    <table class="data-table v-table-compact">
      <thead>
        <tr>
          <th style="width:44px;text-align:center">STT</th>
          <th style="width:125px">Mã vật tư</th>
          <th>Tên hàng hóa / Vật tư</th>
          <th style="width:68px;text-align:center">ĐVT</th>
          <th class="num" style="width:95px">Tồn sổ sách</th>
          <th class="num" style="width:115px">SL Thực tế</th>
          <th class="num" style="width:95px">Chênh lệch</th>
          <th style="width:95px;text-align:center">Kết quả</th>
          ${canCost ? '<th class="num" style="width:125px">Giá trị chênh lệch</th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${filtered.map((r, i) => {
          const st = getYearEndRowStatus(r);
          const rowCls = st.status === 'SHORT' ? 'audit-row-short' : (st.status === 'SURPLUS' ? 'audit-row-surplus' : '');
          const diffHtml = st.status === 'EMPTY'
            ? `<span style="color:#94a3b8">--</span>`
            : (st.status === 'SHORT'
              ? `<b style="color:#dc2626">${fmtNum(st.diff)}</b>`
              : (st.status === 'SURPLUS' ? `<b style="color:#16a34a">+${fmtNum(st.diff)}</b>` : `<span style="color:#475569">0</span>`));
          const badgeHtml = st.status === 'EMPTY'
            ? `<span style="color:#94a3b8;font-size:11.5px">Chưa nhập</span>`
            : (st.status === 'SHORT'
              ? `<span class="audit-badge-short">🔴 Thiếu</span>`
              : (st.status === 'SURPLUS' ? `<span class="audit-badge-surplus">🟢 Thừa</span>` : `<span class="audit-badge-match">✅ Khớp</span>`));
          const amtHtml = !canCost ? '***' : (st.status === 'EMPTY' || st.status === 'MATCH'
            ? `<span style="color:#94a3b8">0</span>`
            : `<b style="color:${st.status === 'SHORT' ? '#dc2626' : '#16a34a'}">${st.diffAmt > 0 ? '+' : ''}${fmtMoney(st.diffAmt)}</b>`);
          return `
            <tr id="yeRow_${r.product_id}" class="${rowCls}">
              <td style="text-align:center;color:#64748b">${i + 1}</td>
              <td><b>${escHtml(r.code)}</b></td>
              <td>${escHtml(r.name)}</td>
              <td style="text-align:center">${escHtml(r.unit_name)}</td>
              <td class="num"><b>${fmtNum(r.book_qty)}</b></td>
              <td class="num">
                <input type="number" step="any" data-ye-idx="${i}"
                       style="width:96px;text-align:right;font-weight:700;background:#fff"
                       placeholder="Nhập SL..."
                       value="${escHtml(r.actual_str)}"
                       onfocus="this.select()"
                       oninput="onYearEndActualInput(${r.product_id}, this.value)"
                       onkeydown="onYearEndInputKeyDown(event, ${i})" />
              </td>
              <td class="num" id="yeDiff_${r.product_id}">${diffHtml}</td>
              <td style="text-align:center" id="yeBadge_${r.product_id}">${badgeHtml}</td>
              ${canCost ? `<td class="num" id="yeAmt_${r.product_id}">${amtHtml}</td>` : ''}
            </tr>
          `;
        }).join('') || `<tr><td colspan="${canCost ? 9 : 8}" style="text-align:center;color:#64748b;padding:20px">Không có vật tư nào trong bộ lọc này.</td></tr>`}
      </tbody>
    </table>
  `;
}

async function exportYearEndAuditExcel() {
  const checkedRows = yearEndAuditRows.filter((r) => r.actual_str !== '' || Math.abs(r.book_qty) > 1e-9);
  const canCost = state.user?.can_view_cost;
  const rows = checkedRows.map((r, idx) => {
    const st = getYearEndRowStatus(r);
    return {
      stt: idx + 1,
      code: r.code,
      name: r.name,
      unit_name: r.unit_name,
      book_qty: r.book_qty,
      actual_qty: r.actual_str === '' ? '' : Number(r.actual_str),
      diff_qty: st.status === 'EMPTY' ? '' : st.diff,
      status: st.status === 'SHORT' ? 'THIẾU' : (st.status === 'SURPLUS' ? 'THỪA' : (st.status === 'MATCH' ? 'KHỚP' : 'Chưa nhập')),
      unit_price: r.unit_price,
      diff_amt: st.status === 'EMPTY' ? 0 : st.diffAmt
    };
  });
  const year = (document.getElementById('yeDate')?.value || todayISO()).slice(0, 4);
  const fp = await callApi(window.api.exportExcel({
    title: `BIÊN BẢN KIỂM KÊ KHO THỰC TẾ CUỐI NĂM ${year}`,
    columns: [
      { key: 'stt', label: 'STT', width: 7 },
      { key: 'code', label: 'Mã vật tư', width: 15 },
      { key: 'name', label: 'Tên hàng hóa / Vật tư', width: 36 },
      { key: 'unit_name', label: 'ĐVT', width: 10 },
      { key: 'book_qty', label: 'Tồn sổ sách', width: 14, isNumber: true },
      { key: 'actual_qty', label: 'SL Thực tế', width: 14, isNumber: true },
      { key: 'diff_qty', label: 'Chênh lệch (+/-)', width: 16, isNumber: true },
      { key: 'status', label: 'Trạng thái', width: 13 },
      ...(canCost ? [
        { key: 'unit_price', label: 'Đơn giá', width: 18, isNumber: true, isCurrency: true },
        { key: 'diff_amt', label: 'Giá trị chênh lệch', width: 22, isNumber: true, isCurrency: true }
      ] : [])
    ],
    rows
  }));
  if (fp) showToast('📥 Đã xuất Excel Biên bản Kiểm kê: ' + fp);
}

function printYearEndAuditSheet() {
  if (guardPrintOnlyStorekeeper()) return;
  const checkedRows = yearEndAuditRows.filter((r) => r.actual_str !== '');
  if (!checkedRows.length) return appAlert('Bạn chưa nhập số liệu thực tế cho vật tư nào để in biên bản!');
  const dStr = document.getElementById('yeDate')?.value || todayISO();
  const canCost = state.user?.can_view_cost;
  const tbody = checkedRows.map((r, i) => {
    const st = getYearEndRowStatus(r);
    const color = st.status === 'SHORT' ? '#dc2626' : (st.status === 'SURPLUS' ? '#16a34a' : '#0f172a');
    const lbl = st.status === 'SHORT' ? 'Thiếu' : (st.status === 'SURPLUS' ? 'Thừa' : 'Khớp');
    return `<tr>
      <td style="text-align:center">${i + 1}</td>
      <td>${escHtml(r.code)}</td>
      <td>${escHtml(r.name)}</td>
      <td style="text-align:center">${escHtml(r.unit_name)}</td>
      <td class="num">${fmtNum(r.book_qty)}</td>
      <td class="num"><b>${fmtNum(Number(r.actual_str))}</b></td>
      <td class="num" style="color:${color};font-weight:700">${st.diff > 0 ? '+' : ''}${fmtNum(st.diff)}</td>
      <td style="text-align:center;color:${color};font-weight:700">${lbl}</td>
      ${canCost ? `<td class="num" style="color:${color};font-weight:700">${st.diffAmt > 0 ? '+' : ''}${fmtMoney(st.diffAmt)}</td>` : ''}
    </tr>`;
  }).join('');
  document.getElementById('printArea').innerHTML = `
    <div style="font-weight:700;font-size:13px">${escHtml(state.company?.name || '')}</div>
    <div style="font-size:12px;color:#475569;margin-bottom:8px">${escHtml(state.company?.address || '')}</div>
    <div style="text-align:center;font-weight:800;font-size:16px;margin:6px 0">BIÊN BẢN KIỂM KÊ KHO THỰC TẾ CUỐI NĂM</div>
    <div style="text-align:center;font-size:12.5px;margin-bottom:10px">Ngày kiểm kê: <b>${dStr}</b></div>
    <table class="data-table doc-table" style="font-size:12px">
      <thead><tr><th>STT</th><th>Mã</th><th>Tên vật tư</th><th>ĐVT</th><th class="num">Tồn sổ sách</th><th class="num">SL Thực tế</th><th class="num">Chênh lệch</th><th>Trạng thái</th>${canCost ? '<th class="num">Giá trị lệch</th>' : ''}</tr></thead>
      <tbody>${tbody}</tbody>
    </table>
    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;text-align:center;margin-top:26px;font-size:12.5px">
      <div><b>Người kiểm kê</b><br/><i style="font-size:11px">(Ký, họ tên)</i></div>
      <div><b>Thủ kho</b><br/><i style="font-size:11px">(Ký, họ tên)</i></div>
      <div><b>Giám đốc / Duyệt</b><br/><i style="font-size:11px">(Ký, đóng dấu)</i></div>
    </div>
  `;
  window.api.printCurrent();
}

function createKKVoucherFromYearEndAudit() {
  if (guardAdminReadOnly()) return;
  const diffRows = yearEndAuditRows
    .map((r) => ({ r, st: getYearEndRowStatus(r) }))
    .filter(({ st }) => st.status === 'SHORT' || st.status === 'SURPLUS');
  if (!diffRows.length) {
    return appAlert('Hiện chưa có vật tư nào bị Thiếu hoặc Thừa để lập phiếu điều chỉnh!');
  }
  const whId = Number(document.getElementById('yeWh')?.value || state.activeWarehouseId || state.master.warehouses[0]?.id);
  const dStr = document.getElementById('yeDate')?.value || todayISO();
  const prefill = {
    warehouse_id: whId,
    voucher_date: dStr,
    note: `Điều chỉnh kiểm kê kho thực tế cuối năm (${dStr})`,
    items: diffRows.map(({ r, st }) => ({
      product_id: r.product_id,
      to_product_id: r.product_id,
      unit_id: r.unit_id,
      conversion_rate: 1,
      qty_input: st.diff,
      actual_qty: Number(r.actual_str),
      to_qty_base: 1,
      unit_price: r.unit_price,
      location_id: ''
    }))
  };
  openVoucherModal('KK', prefill);
}

async function openMinMaxReport(mode) {
  const all = await callApi(window.api.reportNXT({ from_date: firstDayOfMonthISO(), to_date: todayISO(), warehouse_id: state.activeWarehouseId || null }));
  const filtered = mode === 'UNDER' ? all.filter((r) => r.min_stock > 0 && r.close_qty < r.min_stock) : all.filter((r) => r.max_stock > 0 && r.close_qty > r.max_stock);
  if (mode === 'UNDER') lastLowStockItems = filtered;
  openModal(mode === 'UNDER' ? 'Cảnh báo Hàng tồn dưới SL tối thiểu' : 'Cảnh báo Hàng tồn vượt SL tối đa', `
    <table class="data-table">
      <thead><tr><th>Mã</th><th>Tên vật tư</th><th>ĐVT</th><th class="num">Tồn hiện tại</th><th class="num">Tối thiểu</th><th class="num">Tối đa</th>${mode === 'UNDER' ? '<th class="num">Gợi ý nhập thêm</th>' : ''}</tr></thead>
      <tbody>${filtered.map((r) => {
        const target = r.max_stock > 0 ? r.max_stock : Math.max(r.min_stock * 2, r.min_stock);
        const suggest = Math.max(1, Math.ceil(target - Number(r.close_qty || 0)));
        return `<tr><td><b>${escHtml(r.code)}</b></td><td>${escHtml(r.name)}</td><td>${escHtml(r.unit_name)}</td><td class="num" style="color:#dc2626;font-weight:700">${fmtNum(r.close_qty)}</td><td class="num">${fmtNum(r.min_stock)}</td><td class="num">${fmtNum(r.max_stock)}</td>${mode === 'UNDER' ? `<td class="num" style="color:#0369a1;font-weight:700">+${fmtNum(suggest)}</td>` : ''}</tr>`;
      }).join('') || `<tr><td colspan="${mode === 'UNDER' ? 7 : 6}" style="text-align:center">Không có mặt hàng nào vượt ngưỡng.</td></tr>`}</tbody>
    </table>
  `, `
    ${mode === 'UNDER' && filtered.length > 0 ? `<button class="btn btn-success" onclick="createPurchaseFromLowStock()">⚡ Lập Phiếu Mua hàng (${filtered.length} mã thiếu)</button>` : ''}
    <button class="btn btn-secondary" onclick="closeModal()">Đóng</button>
  `);
}

function createPurchaseFromLowStock() {
  if (!lastLowStockItems.length) return;
  const items = [];
  for (const r of lastLowStockItems) {
    const p = state.master.products.find((x) => x.code === r.code);
    if (!p) continue;
    const target = r.max_stock > 0 ? r.max_stock : Math.max(r.min_stock * 2, r.min_stock);
    const suggest = Math.max(1, Math.ceil(target - Number(r.close_qty || 0)));
    items.push({
      product_id: p.id, to_product_id: p.id, unit_id: p.base_unit_id, conversion_rate: 1,
      qty_input: suggest, to_qty_base: suggest, unit_price: p.default_import_price || 0, location_id: '', _touched: true
    });
  }
  pushModalBack(() => openMinMaxReport('UNDER'));
  openVoucherModal('MH', {
    warehouse_id: state.activeWarehouseId || state.master.warehouses[0]?.id,
    note: `Đề nghị mua bổ sung ${items.length} vật tư dưới mức tồn tối thiểu (${todayISO()})`,
    items
  });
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
function openProductModal(editId = null) {
  if (guardAdminReadOnly()) return;
  const existing = editId ? state.master.products.find((p) => p.id === editId) : null;
  const firstConv = existing?.conversions?.[0] || null;
  const customCols = state.master.customColumns || [];
  const customObj = existing?.custom_fields_obj || {};
  const grpOpts = `<option value="">-- Chọn nhóm --</option>` + state.master.groups.map((g) => `<option value="${g.id}" ${existing?.group_id === g.id ? 'selected' : ''}>${escHtml(g.name)}</option>`).join('');
  const unitOpts = state.master.units.map((u) => `<option value="${u.id}" ${existing?.base_unit_id === u.id ? 'selected' : ''}>${escHtml(u.name)}</option>`).join('');
  const subUnitOpts = state.master.units.map((u) => `<option value="${u.id}" ${firstConv?.unit_id === u.id ? 'selected' : ''}>${escHtml(u.name)}</option>`).join('');

  const customFieldsHtml = customCols.length > 0 ? `
    <div style="margin-top:12px;padding:10px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:6px">
      <b style="font-size:12.5px;color:#0369a1">Cột dữ liệu tùy chỉnh đã thêm (${customCols.length} cột)</b>
      <div class="form-grid-2" style="margin-top:6px">
        ${customCols.map((c) => `
          <div class="form-group">
            <label>${escHtml(c.label)}</label>
            <input class="p-custom-field" data-col-key="${escHtml(c.col_key)}" type="${c.col_type === 'number' ? 'number' : 'text'}" step="any" value="${escHtml(customObj[c.col_key] ?? '')}" placeholder="Nhập ${escHtml(c.label)}..." />
          </div>
        `).join('')}
      </div>
    </div>
  ` : '';

  openModal(existing ? `Sửa Hàng hóa / Vật tư — ${existing.code}` : 'Thêm Hàng hóa / Vật tư mới', `
    <div class="form-grid-2">
      <div class="form-group"><label>Mã hàng *</label><input id="pCode" value="${escHtml(existing?.code || '')}" placeholder="VD: ONG-HDPE-63" /></div>
      <div class="form-group"><label>Mã vạch (Barcode)</label><input id="pBarcode" value="${escHtml(existing?.barcode || '')}" /></div>
      <div class="form-group"><label>Tên hàng hóa *</label><input id="pName" value="${escHtml(existing?.name || '')}" placeholder="VD: Ống HDPE D63 PN10" /></div>
      <div class="form-group"><label>Nhóm hàng</label><select id="pGroup">${grpOpts}</select></div>
      <div class="form-group"><label>ĐVT gốc (nhỏ nhất) *</label><select id="pUnit">${unitOpts}</select></div>
      <div class="form-group"><label>Giá nhập tham khảo</label><input id="pPrice" type="number" value="${existing ? Number(existing.default_import_price || 0) : 0}" /></div>
      <div class="form-group"><label>Giá bán tham khảo</label><input id="pExportPrice" type="number" value="${existing ? Number(existing.default_export_price || 0) : 0}" /></div>
      <div class="form-group"><label>Tồn tối thiểu (Min)</label><input id="pMin" type="number" value="${existing ? Number(existing.min_stock || 0) : 0}" /></div>
      <div class="form-group"><label>Tồn tối đa (Max)</label><input id="pMax" type="number" value="${existing ? Number(existing.max_stock || 0) : 0}" /></div>
      <div class="form-group"><label>Ghi chú / Quy cách</label><input id="pNote" value="${escHtml(existing?.note || '')}" placeholder="VD: Nhựa Bình Minh, PN10..." /></div>
    </div>
    ${customFieldsHtml}
    <div style="margin-top:12px;padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:4px">
      <b style="font-size:12.5px">Quy đổi ĐVT phụ (Tùy chọn — VD: 1 Cây = 4 Mét)</b>
      <div class="form-grid-2" style="margin-top:6px">
        <div class="form-group"><label>ĐVT phụ</label><select id="pSubUnit"><option value="">-- Không dùng --</option>${subUnitOpts}</select></div>
        <div class="form-group"><label>Hệ số quy đổi ra ĐVT gốc</label><input id="pSubRate" type="number" step="any" value="${firstConv ? firstConv.conversion_rate : ''}" placeholder="VD: 4" /></div>
      </div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-success" onclick="submitProduct(${editId || 'null'})">Lưu hàng hóa</button>`);
}

async function submitProduct(editId = null) {
  const existing = editId ? state.master.products.find((p) => p.id === editId) : null;
  const subUnit = document.getElementById('pSubUnit').value;
  const subRate = Number(document.getElementById('pSubRate').value || 0);
  const conversions = subUnit && subRate > 0 ? [{ unit_id: Number(subUnit), conversion_rate: subRate }] : [];
  const custom_fields_obj = { ...(existing?.custom_fields_obj || {}) };
  document.querySelectorAll('.p-custom-field').forEach((el) => {
    const k = el.getAttribute('data-col-key');
    if (k) custom_fields_obj[k] = el.value.trim();
  });
  await callApi(window.api.saveProduct({
    product: {
      id: editId || undefined,
      code: document.getElementById('pCode').value.trim(),
      barcode: document.getElementById('pBarcode').value.trim(),
      name: document.getElementById('pName').value.trim(),
      group_id: document.getElementById('pGroup').value ? Number(document.getElementById('pGroup').value) : null,
      base_unit_id: Number(document.getElementById('pUnit').value),
      default_import_price: Number(document.getElementById('pPrice').value || 0),
      default_export_price: Number(document.getElementById('pExportPrice')?.value || 0),
      min_stock: Number(document.getElementById('pMin').value || 0),
      max_stock: Number(document.getElementById('pMax').value || 0),
      note: document.getElementById('pNote')?.value.trim() || '',
      custom_fields_obj
    },
    conversions
  }));
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(editId ? 'Đã cập nhật hàng hóa!' : 'Đã lưu hàng hóa mới!');
  await switchModule(state.currentModule);
  closeModal();
}

let lastProdListQuery = '';
let prodListInlineEdit = false;
let lastProdListGroup = '';

function openProductsList() {
  const prods = state.master.products || [];
  const groups = state.master.groups || [];
  const ungroupedCount = prods.filter((p) => !p.group_id).length;
  const grpCounts = new Map();
  prods.forEach((p) => {
    if (p.group_id) grpCounts.set(String(p.group_id), (grpCounts.get(String(p.group_id)) || 0) + 1);
  });

  const grpOpts = `<option value="">-- Tất cả mặt hàng (${prods.length}) --</option>`
    + groups.map((g) => `<option value="${g.id}" ${String(lastProdListGroup) === String(g.id) ? 'selected' : ''}>${escHtml(g.name)} (${grpCounts.get(String(g.id)) || 0})</option>`).join('')
    + (ungroupedCount > 0 ? `<option value="__UNGROUPED__" ${lastProdListGroup === '__UNGROUPED__' ? 'selected' : ''}>Chưa phân nhóm (${ungroupedCount})</option>` : '');

  const pillsHtml = `
    <button type="button" class="btn ${!lastProdListGroup ? 'btn-primary' : 'btn-secondary'}" style="padding:4px 10px;font-size:12px" onclick="selectProdListGroup('')">Tất cả (${prods.length})</button>
    ${groups.map((g) => `<button type="button" class="btn ${String(lastProdListGroup) === String(g.id) ? 'btn-primary' : 'btn-secondary'}" style="padding:4px 10px;font-size:12px" onclick="selectProdListGroup('${g.id}')">${escHtml(g.name)} (${grpCounts.get(String(g.id)) || 0})</button>`).join('')}
    ${ungroupedCount > 0 ? `<button type="button" class="btn ${lastProdListGroup === '__UNGROUPED__' ? 'btn-primary' : 'btn-secondary'}" style="padding:4px 10px;font-size:12px" onclick="selectProdListGroup('__UNGROUPED__')">Chưa phân nhóm (${ungroupedCount})</button>` : ''}
  `;

  openModal('Danh sách Hàng hóa / Vật tư', `
    <div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap;align-items:center">
      <input id="plSearchInput" style="flex:1;min-width:220px" value="${escHtml(lastProdListQuery)}" placeholder="Nhập mã hoặc tên (VD: pvc90, pe 160, đồng hồ)..." oninput="filterProdListTable(this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();runProdListSearchNow();}" />
      <select id="plGroupSelect" style="min-width:200px" onchange="selectProdListGroup(this.value)">${grpOpts}</select>
      <button type="button" class="btn btn-primary" onclick="runProdListSearchNow()">🔍 Tìm</button>
      <button type="button" class="btn btn-success" style="background:#0f766e;border-color:#0f766e" onclick="exportProductsListExcel()">📥 Xuất Excel</button>
      ${!isAdminReadOnly() ? `
      ${ungroupedCount > 0 ? `<button type="button" class="btn btn-secondary" title="Tự động xếp nhóm cho các vật tư chưa có nhóm" onclick="runAutoCategorizeProducts()">🪄 Tự phân nhóm (${ungroupedCount})</button>` : ''}
      <button type="button" class="btn btn-secondary" style="background:#0284c7;color:#fff;border:none" onclick="openCustomColumnsModal()">➕ Thêm / Quản lý cột</button>
      <button type="button" class="btn ${prodListInlineEdit ? 'btn-danger' : 'btn-primary'}" onclick="toggleProdInlineEdit()">${prodListInlineEdit ? '✖ Thoát sửa nhanh' : '✏️ Sửa nhanh trên bảng'}</button>
      ${prodListInlineEdit ? `<button type="button" class="btn btn-success" onclick="saveProdInlineEdits()">💾 Lưu tất cả thay đổi</button>` : ''}
      <button type="button" class="btn btn-success" onclick="pushModalBack(() => openProductsList());openProductModal()">+ Thêm mới</button>
      ` : ''}
    </div>
    <div id="plGroupPills" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">${pillsHtml}</div>
    <div id="plSuggestBox" style="display:none;margin-bottom:8px;padding:8px 10px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:6px"></div>
    <div id="plCountInfo" style="font-size:12.5px;color:#475569;margin-bottom:6px;font-weight:600"></div>
    <div id="plTableWrap"></div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
  runProdListSearchNow();
}

function selectProdListGroup(gid) {
  lastProdListGroup = gid || '';
  openProductsList();
}

async function runAutoCategorizeProducts() {
  const res = await callApi(window.api.autoCategorizeProducts());
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(`Đã tự động phân nhóm ${res.categorized} vật tư!` + (res.remaining > 0 ? ` (Còn ${res.remaining} mã khác)` : ''));
  openProductsList();
}

function pickProdSuggestion(keyword) {
  const inp = document.getElementById('plSearchInput');
  if (inp) inp.value = keyword;
  lastProdListQuery = keyword;
  runProdListSearchNow();
}

async function deleteProductUI(id, code, name) {
  if (guardAdminReadOnly()) return;
  const ok = await appConfirm(`Bạn có chắc muốn xóa vật tư "${code} - ${name}" khỏi danh mục?`, 'Xác nhận xóa vật tư');
  if (!ok) return;
  await callApi(window.api.deleteProduct(id));
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(`Đã xóa vật tư ${code}!`);
  openProductsList();
}

function runProdListSearchNow() {
  const q = document.getElementById('plSearchInput')?.value ?? lastProdListQuery;
  lastProdListQuery = q || '';
  const allProds = state.master.products || [];
  const rows = searchProductsSmart(allProds, lastProdListQuery, lastProdListGroup);

  const sugBox = document.getElementById('plSuggestBox');
  if (sugBox) {
    if (lastProdListQuery.trim() && rows.length > 0) {
      const topSug = rows.slice(0, 8);
      sugBox.style.display = 'block';
      sugBox.innerHTML = `
        <div style="font-size:12px;color:#0369a1;font-weight:700;margin-bottom:5px">💡 Gợi ý liên quan cho "${escHtml(lastProdListQuery.trim())}" (${rows.length} kết quả):</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${topSug.map((p) => `<button type="button" class="btn-mini" style="background:#fff;border:1px solid #7dd3fc;color:#0c4a6e;padding:3px 8px;border-radius:14px;cursor:pointer" onclick="pickProdSuggestion('${escHtml(p.name).replace(/'/g, "\\'")}')">${escHtml(p.code)} · ${escHtml(p.name)}</button>`).join('')}
        </div>
      `;
    } else if (lastProdListQuery.trim() && rows.length === 0) {
      sugBox.style.display = 'block';
      sugBox.innerHTML = `<div style="font-size:12.5px;color:#b45309">Không tìm thấy vật tư khớp "${escHtml(lastProdListQuery.trim())}"${lastProdListGroup ? ' trong nhóm đang chọn — thử bấm <b>Tất cả</b> ở trên!' : '.'}</div>`;
    } else {
      sugBox.style.display = 'none';
      sugBox.innerHTML = '';
    }
  }

  const infoEl = document.getElementById('plCountInfo');
  if (infoEl) {
    infoEl.textContent = `Đang hiển thị ${rows.length} / ${allProds.length} vật tư`;
  }

  const wrap = document.getElementById('plTableWrap');
  if (!wrap) return;
  const customCols = state.master.customColumns || [];
  const totalCols = 8 + customCols.length;
  const customHeaders = customCols.map((c) => `<th>${escHtml(c.label)}</th>`).join('');

  if (prodListInlineEdit) {
    const unitOptions = state.master.units || [];
    const groupOptions = state.master.groups || [];
    wrap.innerHTML = `
      <div style="margin-bottom:6px;padding:7px 10px;background:#fefce8;border:1px solid #fde047;border-radius:6px;font-size:12.5px;color:#854d0e">
        ✏️ <b>Đang bật chế độ Sửa nhanh trên bảng:</b> Bạn có thể gõ sửa trực tiếp Tên, Nhóm, ĐVT, Giá nhập, Ghi chú và các Cột tùy chỉnh rồi bấm <b>💾 Lưu tất cả thay đổi</b>.
      </div>
      <div style="overflow-x:auto">
      <table class="data-table">
        <thead><tr><th>Mã</th><th>Tên vật tư</th><th>Nhóm</th><th>ĐVT</th><th class="num">Giá nhập</th><th class="num">Tồn</th><th>Ghi chú</th>${customHeaders}</tr></thead>
        <tbody>${rows.map((p) => {
          const cObj = p.custom_fields_obj || {};
          return `
          <tr class="pl-edit-row" data-prod-id="${p.id}">
            <td><b>${escHtml(p.code)}</b></td>
            <td><input class="pl-ed-name" value="${escHtml(p.name)}" style="min-width:170px;padding:3px 6px;font-size:12px" /></td>
            <td>
              <select class="pl-ed-group" style="padding:3px 5px;font-size:12px;max-width:140px">
                <option value="">-- Chưa phân nhóm --</option>
                ${groupOptions.map((g) => `<option value="${g.id}" ${Number(p.group_id) === Number(g.id) ? 'selected' : ''}>${escHtml(g.name)}</option>`).join('')}
              </select>
            </td>
            <td>
              <select class="pl-ed-unit" style="padding:3px 5px;font-size:12px">
                ${unitOptions.map((u) => `<option value="${u.id}" ${Number(p.base_unit_id) === Number(u.id) ? 'selected' : ''}>${escHtml(u.name)}</option>`).join('')}
              </select>
            </td>
            <td class="num"><input class="pl-ed-price" type="number" value="${Number(p.default_import_price || 0)}" style="width:95px;text-align:right;padding:3px 6px;font-size:12px" /></td>
            <td class="num"><b>${fmtNum(p.current_stock)}</b></td>
            <td><input class="pl-ed-note" value="${escHtml(p.note || '')}" style="min-width:120px;padding:3px 6px;font-size:12px" /></td>
            ${customCols.map((c) => `
              <td><input class="pl-ed-custom" data-col-key="${escHtml(c.col_key)}" type="${c.col_type === 'number' ? 'number' : 'text'}" step="any" value="${escHtml(cObj[c.col_key] ?? '')}" style="min-width:105px;padding:3px 6px;font-size:12px" /></td>
            `).join('')}
          </tr>`;
        }).join('') || `<tr><td colspan="${totalCols}" style="text-align:center;color:#64748b">Không có vật tư nào phù hợp.</td></tr>`}</tbody>
      </table>
      </div>
    `;
    return;
  }

  wrap.innerHTML = `
    <div style="overflow-x:auto">
    <table class="data-table">
      <thead><tr><th>Mã</th><th>Tên vật tư</th><th>Nhóm</th><th>ĐVT gốc</th><th class="num">Giá nhập</th><th class="num">Tồn hiện tại</th><th>Ghi chú</th>${customHeaders}<th style="width:125px">Thao tác</th></tr></thead>
      <tbody>${rows.map((p) => {
        const cObj = p.custom_fields_obj || {};
        return `
        <tr>
          <td><b>${escHtml(p.code)}</b></td>
          <td>${escHtml(p.name)}</td>
          <td>${escHtml(p.group_name || 'Chưa phân nhóm')}</td>
          <td>${escHtml(p.base_unit_name || '')}</td>
          <td class="num">${fmtNum(p.default_import_price)}</td>
          <td class="num"><b style="${Number(p.current_stock) < 0 ? 'color:#dc2626' : ''}">${fmtNum(p.current_stock)}</b></td>
          <td style="font-size:12px;color:#475569;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(p.note || '')}">${escHtml(p.note || '')}</td>
          ${customCols.map((c) => `<td class="${c.col_type === 'number' ? 'num' : ''}">${escHtml(cObj[c.col_key] ?? '')}</td>`).join('')}
          <td style="white-space:nowrap">
            ${!isAdminReadOnly() ? `
            <button class="btn btn-primary" style="padding:3px 8px;font-size:12px" onclick="pushModalBack(() => openProductsList());openProductModal(${p.id})">Sửa</button>
            <button class="btn btn-danger" style="padding:3px 8px;font-size:12px;margin-left:4px" onclick="deleteProductUI(${p.id}, '${escHtml(p.code).replace(/'/g, "\\'")}', '${escHtml(p.name).replace(/'/g, "\\'")}')">Xóa</button>
            ` : '<span style="color:#64748b;font-size:12px">Chỉ xem</span>'}
          </td>
        </tr>`;
      }).join('') || `<tr><td colspan="${totalCols}" style="text-align:center;color:#64748b">Không có vật tư nào phù hợp.</td></tr>`}</tbody>
    </table>
    </div>
  `;
}

async function exportProductsListExcel() {
  const prods = state.master?.products || [];
  const customCols = state.master?.customColumns || [];
  const rows = prods.map((p, idx) => {
    const cObj = p.custom_fields_obj || {};
    const base = {
      stt: idx + 1,
      code: p.code || '',
      name: p.name || '',
      group_name: p.group_name || 'Chưa phân nhóm',
      base_unit_name: p.base_unit_name || '',
      current_stock: Number(p.current_stock || 0),
      default_import_price: Number(p.default_import_price || 0),
      default_export_price: Number(p.default_export_price || 0),
      stock_value: Number(p.current_stock || 0) * Number(p.default_import_price || 0),
      note: p.note || ''
    };
    for (const c of customCols) {
      base[`custom_${c.col_key}`] = cObj[c.col_key] ?? '';
    }
    return base;
  });
  const canCost = state.user?.can_view_cost;
  const payload = {
    title: 'DANH SÁCH HÀNG HÓA VẬT TƯ TỒN KHO',
    columns: [
      { key: 'stt', label: 'STT', width: 7 },
      { key: 'code', label: 'Mã vật tư', width: 16 },
      { key: 'name', label: 'Tên hàng hóa / Vật tư', width: 38 },
      { key: 'group_name', label: 'Nhóm hàng', width: 20 },
      { key: 'base_unit_name', label: 'ĐVT', width: 10 },
      { key: 'current_stock', label: 'Tồn hiện tại', width: 14, isNumber: true },
      ...(canCost ? [
        { key: 'default_import_price', label: 'Đơn giá nhập', width: 18, isNumber: true, isCurrency: true },
        { key: 'default_export_price', label: 'Đơn giá bán', width: 18, isNumber: true, isCurrency: true },
        { key: 'stock_value', label: 'Giá trị tồn kho', width: 22, isNumber: true, isCurrency: true }
      ] : []),
      { key: 'note', label: 'Ghi chú', width: 22 },
      ...customCols.map((c) => ({ key: `custom_${c.col_key}`, label: c.col_label, width: 16, isNumber: c.col_type === 'number' }))
    ],
    rows
  };
  const fp = await callApi(window.api.exportExcel(payload));
  if (fp) showToast('📥 Đã xuất Excel Danh sách Hàng hóa: ' + fp);
}

function toggleProdInlineEdit() {
  prodListInlineEdit = !prodListInlineEdit;
  openProductsList();
}

async function saveProdInlineEdits() {
  const rowEls = [...document.querySelectorAll('.pl-edit-row')];
  if (!rowEls.length) return;
  const payload = rowEls.map((tr) => {
    const custom_fields_obj = {};
    tr.querySelectorAll('.pl-ed-custom').forEach((inp) => {
      const k = inp.getAttribute('data-col-key');
      if (k) custom_fields_obj[k] = inp.value.trim();
    });
    return {
      id: Number(tr.getAttribute('data-prod-id')),
      name: tr.querySelector('.pl-ed-name')?.value.trim() || '',
      group_id: tr.querySelector('.pl-ed-group')?.value ? Number(tr.querySelector('.pl-ed-group').value) : null,
      base_unit_id: Number(tr.querySelector('.pl-ed-unit')?.value || 0),
      default_import_price: Number(tr.querySelector('.pl-ed-price')?.value || 0),
      note: tr.querySelector('.pl-ed-note')?.value.trim() || '',
      custom_fields_obj,
    };
  });
  const res = await callApi(window.api.bulkUpdateProducts(payload));
  prodListInlineEdit = false;
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(`💾 Đã lưu chỉnh sửa cho ${res.updated || payload.length} mặt hàng!`);
  openProductsList();
}

function openCustomColumnsModal() {
  const cols = state.master.customColumns || [];
  pushModalBack(() => openProductsList());
  openModal('Quản lý & Thêm cột dữ liệu Hàng hóa', `
    <div style="padding:10px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;margin-bottom:12px">
      <div style="font-weight:700;color:#0369a1;margin-bottom:6px">➕ Thêm cột dữ liệu mới</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <input id="newCustomColLabel" style="flex:1;min-width:200px" placeholder="VD: Giá trị thực tế, Xuất xứ, Hãng SX, Vị trí kệ..." />
        <select id="newCustomColType" style="width:140px">
          <option value="text">Dạng chữ (Text)</option>
          <option value="number">Dạng số (Number)</option>
        </select>
        <button class="btn btn-success" onclick="submitNewCustomColumn()">+ Thêm cột</button>
      </div>
    </div>
    <table class="data-table">
      <thead><tr><th>Tên cột hiển thị</th><th>Kiểu dữ liệu</th><th>Mã cột</th><th style="width:90px">Xóa</th></tr></thead>
      <tbody>
        ${cols.map((c) => `
          <tr>
            <td><b>${escHtml(c.label)}</b></td>
            <td>${c.col_type === 'number' ? 'Số' : 'Chữ'}</td>
            <td><code>${escHtml(c.col_key)}</code></td>
            <td><button class="btn btn-danger" style="padding:3px 8px;font-size:12px" onclick="deleteCustomColumnUI('${escHtml(c.col_key)}', '${escHtml(c.label).replace(/'/g, "\\'")}')">Xóa</button></td>
          </tr>
        `).join('') || '<tr><td colspan="4" style="text-align:center;color:#64748b">Chưa có cột tùy chỉnh nào. Hãy thêm cột mới ở trên!</td></tr>'}
      </tbody>
    </table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Quay lại Danh sách</button>`);
}

async function submitNewCustomColumn() {
  const label = document.getElementById('newCustomColLabel')?.value.trim();
  const col_type = document.getElementById('newCustomColType')?.value || 'text';
  if (!label) { await appAlert('Vui lòng nhập tên cột dữ liệu!', 'Thiếu thông tin'); return; }
  await callApi(window.api.saveCustomColumn({ label, col_type }));
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(`Đã thêm cột "${label}"!`);
  openCustomColumnsModal();
}

async function deleteCustomColumnUI(colKey, label) {
  if (!(await appConfirm(`Xóa cột dữ liệu "${label}" khỏi bảng hàng hóa?`, 'Xác nhận xóa cột'))) return;
  await callApi(window.api.deleteCustomColumn(colKey));
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(`Đã xóa cột "${label}"!`);
  openCustomColumnsModal();
}

const filterProdListTable = debounce(() => runProdListSearchNow(), 120);

function openPartnerModal(type, editId = null) {
  if (guardAdminReadOnly()) return;
  const existing = editId ? state.master.partners.find((p) => p.id === editId) : null;
  const label = type === 'NCC' ? 'Nhà cung cấp' : 'Bộ phận / Đội thi công';
  openModal(existing ? `Sửa ${label} — ${existing.code}` : `Thêm ${label}`, `
    <div class="form-grid-2">
      <div class="form-group"><label>Mã *</label><input id="ptCode" value="${escHtml(existing?.code || '')}" /></div>
      <div class="form-group"><label>Tên *</label><input id="ptName" value="${escHtml(existing?.name || '')}" /></div>
      <div class="form-group"><label>Điện thoại</label><input id="ptPhone" value="${escHtml(existing?.phone || '')}" /></div>
      <div class="form-group"><label>Địa chỉ</label><input id="ptAddr" value="${escHtml(existing?.address || '')}" /></div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-success" onclick="submitPartner('${type}', ${editId || 'null'})">Lưu</button>`);
}

async function submitPartner(type, editId = null) {
  const existing = editId ? state.master.partners.find((p) => p.id === editId) : null;
  await callApi(window.api.savePartner({
    id: editId || undefined,
    code: document.getElementById('ptCode').value.trim(),
    name: document.getElementById('ptName').value.trim(),
    type,
    phone: document.getElementById('ptPhone').value.trim(),
    address: document.getElementById('ptAddr').value.trim(),
    tax_code: existing?.tax_code || '',
    note: existing?.note || ''
  }));
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(editId ? 'Đã cập nhật thông tin!' : 'Đã lưu thành công!');
  await switchModule(state.currentModule);
  closeModal();
}

async function deletePartnerById(id, type, code, name) {
  const label = type === 'NCC' ? 'nhà cung cấp' : 'bộ phận / đội thi công';
  const ok = await appConfirm(`Xóa ${label} "${code} - ${name}"?`, 'Xác nhận xóa');
  if (!ok) return;
  await callApi(window.api.deletePartner(id));
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(`Đã xóa ${code}!`);
  openPartnersList(type);
}

function openPartnersList(type) {
  const list = state.master.partners.filter((p) => p.type === type);
  const label = type === 'NCC' ? 'Nhà cung cấp' : 'Bộ phận / Đội thi công';
  openModal(`Bảng kê ${label}`, `
    <div style="margin-bottom:10px;display:flex;justify-content:flex-end">
      <button class="btn btn-success" onclick="pushModalBack(() => openPartnersList('${type}'));openPartnerModal('${type}')">+ Thêm ${label}</button>
    </div>
    <table class="data-table">
      <thead><tr><th>Mã</th><th>Tên</th><th>Điện thoại</th><th>Địa chỉ</th><th style="width:130px">Thao tác</th></tr></thead>
      <tbody>${list.map((p) => `
        <tr>
          <td><b>${escHtml(p.code)}</b></td>
          <td>${escHtml(p.name)}</td>
          <td>${escHtml(p.phone || '')}</td>
          <td>${escHtml(p.address || '')}</td>
          <td style="white-space:nowrap">
            <button class="btn btn-primary" style="padding:3px 9px;font-size:12px" onclick="pushModalBack(() => openPartnersList('${type}'));openPartnerModal('${type}', ${p.id})">Sửa</button>
            <button class="btn btn-danger" style="padding:3px 9px;font-size:12px;margin-left:4px" onclick="deletePartnerById(${p.id}, '${type}', '${escHtml(p.code).replace(/'/g, "\'")}', '${escHtml(p.name).replace(/'/g, "\'")}')">Xóa</button>
          </td>
        </tr>`).join('') || '<tr><td colspan="5" style="text-align:center">Chưa có dữ liệu.</td></tr>'}</tbody>
    </table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

function openWarehouseModal() {
  if (guardAdminReadOnly()) return;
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

function openLocationModal(editId = null) {
  const existing = editId ? state.master.locations.find((l) => l.id === editId) : null;
  const selWh = existing ? existing.warehouse_id : state.activeWarehouseId;
  const whOpts = state.master.warehouses.map((w) => `<option value="${w.id}" ${w.id == selWh ? 'selected' : ''}>${escHtml(w.name)}</option>`).join('');
  openModal(existing ? `Sửa Vị trí / Kệ kho — ${existing.code}` : 'Thêm Vị trí / Kệ kho', `
    <div class="form-grid-3">
      <div class="form-group"><label>Thuộc Kho</label><select id="locWh">${whOpts}</select></div>
      <div class="form-group"><label>Mã vị trí *</label><input id="locCode" value="${escHtml(existing?.code || '')}" placeholder="VD: KE-C2" /></div>
      <div class="form-group"><label>Tên vị trí *</label><input id="locName" value="${escHtml(existing?.name || '')}" placeholder="VD: Kệ C2 - Van khóa" /></div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-success" onclick="submitLocation(${editId || 'null'})">Lưu</button>`);
}

async function submitLocation(editId = null) {
  await callApi(window.api.saveLocation({
    id: editId || undefined,
    warehouse_id: Number(document.getElementById('locWh').value),
    code: document.getElementById('locCode').value.trim(),
    name: document.getElementById('locName').value.trim(),
    note: ''
  }));
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(editId ? 'Đã cập nhật vị trí kho!' : 'Đã thêm vị trí kho!');
  await switchModule(state.currentModule);
  closeModal();
}

async function deleteLocationById(id, code, name) {
  const ok = await appConfirm(`Xóa vị trí kho "${code} - ${name}"?`, 'Xác nhận xóa vị trí kho');
  if (!ok) return;
  await callApi(window.api.deleteLocation(id));
  state.masterDirty = true;
  await refreshGlobalState(true);
  showToast(`Đã xóa vị trí ${code}!`);
  openLocationsList();
}

function openLocationsList() {
  openModal('Danh mục Vị trí kho', `
    <div style="margin-bottom:10px;display:flex;justify-content:flex-end">
      <button class="btn btn-success" onclick="pushModalBack(() => openLocationsList());openLocationModal()">+ Thêm Vị trí kho</button>
    </div>
    <table class="data-table">
      <thead><tr><th>Kho</th><th>Mã vị trí</th><th>Tên vị trí</th><th style="width:130px">Thao tác</th></tr></thead>
      <tbody>${state.master.locations.map((l) => `
        <tr>
          <td>${escHtml(l.warehouse_name)}</td>
          <td><b>${escHtml(l.code)}</b></td>
          <td>${escHtml(l.name)}</td>
          <td style="white-space:nowrap">
            <button class="btn btn-primary" style="padding:3px 9px;font-size:12px" onclick="pushModalBack(() => openLocationsList());openLocationModal(${l.id})">Sửa</button>
            <button class="btn btn-danger" style="padding:3px 9px;font-size:12px;margin-left:4px" onclick="deleteLocationById(${l.id}, '${escHtml(l.code).replace(/'/g, "\\'")}', '${escHtml(l.name).replace(/'/g, "\\'")}')">Xóa</button>
          </td>
        </tr>`).join('') || '<tr><td colspan="4" style="text-align:center">Chưa có vị trí kho nào.</td></tr>'}</tbody>
    </table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

function openUnitsList() {
  const rows = state.master.units.map((u) => `
    <tr>
      <td><b>${escHtml(u.code)}</b></td>
      <td>${escHtml(u.name)}</td>
      <td style="white-space:nowrap">
        <button class="btn btn-primary" style="padding:3px 9px;font-size:12px" onclick="pushModalBack(() => openUnitsList());openUnitOrGroupModal('unit', ${u.id})">Sửa</button>
        <button class="btn btn-danger" style="padding:3px 9px;font-size:12px;margin-left:4px" onclick="deleteUnitById(${u.id}, '${escHtml(u.name).replace(/'/g, "\\'")}')">Xóa</button>
      </td>
    </tr>
  `).join('');
  openModal('Danh mục Đơn vị tính', `
    <div style="margin-bottom:10px;display:flex;justify-content:flex-end">
      <button class="btn btn-success" onclick="pushModalBack(() => openUnitsList());openUnitOrGroupModal('unit')">+ Thêm Đơn vị tính</button>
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
  showToast('Đã lưu thành công!');
  await switchModule(state.currentModule);
  closeModal();
}

function onRenameProdInput(val) {
  const box = document.getElementById('rnProdSuggest');
  if (!box) return;
  const q = String(val || '').trim();
  const prods = state.master.products || [];
  const hits = q ? searchProductsSmart(prods, q).slice(0, 12) : prods.slice(0, 12);
  box.style.display = 'block';
  box.innerHTML = hits.length
    ? hits.map((p) => `<div class="v-prod-suggest-item" onmousedown="event.preventDefault();pickRenameProduct(${p.id})"><div><b style="color:#0369a1">${escHtml(p.code)}</b> — ${escHtml(p.name)}</div></div>`).join('')
    : `<div style="padding:7px 10px;color:#b45309;font-size:12px">Không tìm thấy "${escHtml(q)}"</div>`;
}

function pickRenameProduct(prodId) {
  const p = (state.master.products || []).find((x) => Number(x.id) === Number(prodId));
  if (!p) return;
  const hid = document.getElementById('rnProd');
  const inp = document.getElementById('rnProdInput');
  const box = document.getElementById('rnProdSuggest');
  if (hid) hid.value = p.id;
  if (inp) inp.value = `${p.code} - ${p.name}`;
  if (box) box.style.display = 'none';
  document.getElementById('rnNewCode')?.focus();
}

function openRenameCodeModal() {
  if (guardAdminReadOnly()) return;
  openModal('Đổi mã Hàng hóa (Giữ nguyên lịch sử sổ kho)', `
    <div class="form-grid-2">
      <div class="form-group">
        <label>Hàng hóa cần đổi mã</label>
        <div class="v-prod-combo">
          <input type="hidden" id="rnProd" value="" />
          <input type="text" id="rnProdInput" class="v-prod-input" autocomplete="off" placeholder="Gõ tên hoặc mã vật tư..." oninput="onRenameProdInput(this.value)" onfocus="onRenameProdInput(this.value)" />
          <div id="rnProdSuggest" class="v-prod-suggest" style="display:none"></div>
        </div>
      </div>
      <div class="form-group"><label>Mã mới *</label><input id="rnNewCode" placeholder="Nhập mã mới..." /></div>
    </div>
  `, `<button type="button" class="btn btn-secondary" onclick="closeModal()">Hủy</button><button type="button" class="btn btn-primary" onclick="submitRename()">Đổi mã</button>`);
  setTimeout(() => document.getElementById('rnProdInput')?.focus(), 40);
}

async function submitRename() {
  const pid = Number(document.getElementById('rnProd')?.value || 0);
  if (!pid) return appAlert('Vui lòng gõ và chọn hàng hóa cần đổi mã!');
  await callApi(window.api.renameProductCode({ productId: pid, newCode: document.getElementById('rnNewCode').value }));
  state.masterDirty = true; closeModal(); showToast('Đã đổi mã hàng hóa!'); switchModule(state.currentModule);
}

// ===== HỆ THỐNG & GITHUB SYNC =====
function openCompanyInfoOnlyModal() {
  const c = state.company || {};
  openModal('Thông tin Công ty / Đơn vị', `
    <div class="form-grid-2">
      <div class="form-group" style="grid-column:span 2"><label>Tên công ty / Đơn vị</label><input id="coOnlyName" value="${escHtml(c.name || '')}" /></div>
      <div class="form-group"><label>Điện thoại</label><input id="coOnlyPhone" value="${escHtml(c.phone || '')}" /></div>
      <div class="form-group"><label>Mã số thuế</label><input id="coOnlyTax" value="${escHtml(c.tax_code || '')}" /></div>
      <div class="form-group" style="grid-column:span 2"><label>Địa chỉ</label><input id="coOnlyAddr" value="${escHtml(c.address || '')}" /></div>
      <div class="form-group"><label>Giám đốc</label><input id="coOnlyDir" value="${escHtml(c.director || '')}" /></div>
      <div class="form-group"><label>Kế toán trưởng</label><input id="coOnlyAcc" value="${escHtml(c.chief_accountant || '')}" /></div>
      <div class="form-group"><label>Thủ kho</label><input id="coOnlyStore" value="${escHtml(c.storekeeper || '')}" /></div>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button><button class="btn btn-success" onclick="submitCompanyInfoOnly()">Lưu thông tin</button>`);
}

async function submitCompanyInfoOnly() {
  const c = state.company || {};
  await callApi(window.api.updateCompanyInfo({
    name: document.getElementById('coOnlyName').value.trim(),
    phone: document.getElementById('coOnlyPhone').value.trim(),
    address: document.getElementById('coOnlyAddr').value.trim(),
    tax_code: document.getElementById('coOnlyTax').value.trim(),
    director: document.getElementById('coOnlyDir').value.trim(),
    chief_accountant: document.getElementById('coOnlyAcc').value.trim(),
    storekeeper: document.getElementById('coOnlyStore').value.trim(),
    lock_date: c.lock_date || '',
    default_print_template: c.default_print_template || 'A4_FULL',
    auto_backup_local: c.auto_backup_local ?? 1,
    auto_backup_github: c.auto_backup_github ?? 0
  }));
  closeModal();
  showToast('Đã cập nhật thông tin công ty!');
  refreshGlobalState(true);
}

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

const AUDIT_ACTION_META = {
  CREATE: { label: 'Tạo mới', bg: '#e8f5e9', color: '#1b5e20' },
  UPDATE: { label: 'Cập nhật', bg: '#e3f2fd', color: '#0d47a1' },
  DELETE: { label: 'Xóa', bg: '#ffebee', color: '#b71c1c' },
  IMPORT_EXCEL: { label: 'Import Excel', bg: '#ede7f6', color: '#4527a0' },
  IMPORT_FILL: { label: 'Import Excel', bg: '#ede7f6', color: '#4527a0' },
  LOGIN: { label: 'Đăng nhập', bg: '#f1f5f9', color: '#334155' },
  REGISTER: { label: 'Đăng ký TK', bg: '#e0f2fe', color: '#0369a1' },
  TEMP_STOREKEEPER: { label: 'Mở quyền Thủ kho', bg: '#fef3c7', color: '#92400e' },
  RENAME_CODE: { label: 'Đổi mã vật tư', bg: '#fff3e0', color: '#e65100' },
  UPDATE_PRICE: { label: 'Cập nhật giá', bg: '#e0f7fa', color: '#006064' },
  CLEAN_LOG: { label: 'Dọn nhật ký', bg: '#f3e5f5', color: '#6a1b9a' },
  BACKUP: { label: 'Sao lưu', bg: '#e8f5e9', color: '#2e7d32' },
  RESTORE: { label: 'Phục hồi', bg: '#fff8e1', color: '#f57f17' },
};

const AUDIT_ENTITY_LABEL = {
  vouchers: 'Chứng từ kho',
  products: 'Vật tư',
  users: 'Tài khoản',
  company_info: 'Cấu hình / Khóa sổ',
  warehouses: 'Kho hàng',
  partners: 'Đối tác',
  units: 'Đơn vị tính',
  product_groups: 'Nhóm vật tư',
  system: 'Hệ thống',
};

let _auditLogCache = [];
let _auditLogFilter = 'ALL';

function _renderAuditLogRows() {
  const tbody = document.getElementById('auditLogTbody');
  const countEl = document.getElementById('auditLogCount');
  if (!tbody) return;

  const filtered = _auditLogCache.filter((l) => {
    if (_auditLogFilter === 'ALL') return true;
    if (_auditLogFilter === 'VOUCHERS') return l.entity === 'vouchers';
    if (_auditLogFilter === 'IMPORT') return l.action === 'IMPORT_EXCEL' || l.action === 'IMPORT_FILL';
    if (_auditLogFilter === 'MASTER') return ['products', 'warehouses', 'partners', 'units', 'product_groups'].includes(l.entity) && l.action !== 'IMPORT_EXCEL' && l.action !== 'IMPORT_FILL';
    if (_auditLogFilter === 'SYSTEM') return ['users', 'company_info', 'system'].includes(l.entity);
    return true;
  });

  if (countEl) countEl.textContent = `Hiển thị ${filtered.length} sự kiện quan trọng (đã tự động gom thao tác lặp)`;

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#64748b;padding:24px;">Không có nhật ký nào trong mục này.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map((l) => {
    const meta = AUDIT_ACTION_META[l.action] || { label: l.action, bg: '#f1f5f9', color: '#334155' };
    const entLabel = AUDIT_ENTITY_LABEL[l.entity] || l.entity;
    const badge = `<span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:11.5px;font-weight:700;background:${meta.bg};color:${meta.color};white-space:nowrap;">${escHtml(meta.label)}</span>`;
    return `<tr>
      <td style="white-space:nowrap;font-size:12.5px;color:#475569;">${escHtml(l.created_at || '')}</td>
      <td style="font-weight:600;">${escHtml(l.username || '')}</td>
      <td>${badge}</td>
      <td style="white-space:nowrap;color:#334155;">${escHtml(entLabel)}</td>
      <td>${escHtml(l.detail || '')}</td>
    </tr>`;
  }).join('');
}

function setAuditLogFilter(filterKey) {
  _auditLogFilter = filterKey;
  document.querySelectorAll('.audit-filter-btn').forEach((btn) => {
    const active = btn.dataset.filter === filterKey;
    btn.className = `btn btn-sm audit-filter-btn ${active ? 'btn-primary' : 'btn-secondary'}`;
  });
  _renderAuditLogRows();
}

async function cleanOldAuditLogs() {
  if (!(await appConfirm('Dọn sạch các dòng nhật ký rác cũ (import lẻ từng dòng, phân nhóm tự động, đăng nhập trùng lặp)? Các nhật ký chứng từ và sự kiện quan trọng vẫn được giữ nguyên.'))) return;
  const res = await callApi(window.api.cleanAuditLogs());
  if (!res) return;
  if (res.deleted > 0) {
    showToast(`Đã dọn sạch ${res.deleted} dòng nhật ký rác cũ!`);
  } else {
    showToast('Nhật ký hệ thống đã gọn gàng, không có dòng rác cũ!');
  }
  await openAuditLogs();
}

async function openAuditLogs() {
  const logs = await callApi(window.api.getAuditLogs(200));
  _auditLogCache = Array.isArray(logs) ? logs : [];
  _auditLogFilter = 'ALL';
  const canClean = isStorekeeperAllowed();
  const body = `
    <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:space-between;margin-bottom:10px;">
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        <button class="btn btn-sm btn-primary audit-filter-btn" data-filter="ALL" onclick="setAuditLogFilter('ALL')">Tất cả</button>
        <button class="btn btn-sm btn-secondary audit-filter-btn" data-filter="VOUCHERS" onclick="setAuditLogFilter('VOUCHERS')">📄 Chứng từ kho</button>
        <button class="btn btn-sm btn-secondary audit-filter-btn" data-filter="IMPORT" onclick="setAuditLogFilter('IMPORT')">📥 Import Excel</button>
        <button class="btn btn-sm btn-secondary audit-filter-btn" data-filter="MASTER" onclick="setAuditLogFilter('MASTER')">📦 Vật tư & Danh mục</button>
        <button class="btn btn-sm btn-secondary audit-filter-btn" data-filter="SYSTEM" onclick="setAuditLogFilter('SYSTEM')">⚙️ Hệ thống & Tài khoản</button>
      </div>
      <div id="auditLogCount" style="font-size:12px;color:#64748b;"></div>
    </div>
    <table class="data-table">
      <thead><tr><th>Thời gian</th><th>Tài khoản</th><th>Hành động</th><th>Đối tượng</th><th>Chi tiết</th></tr></thead>
      <tbody id="auditLogTbody"></tbody>
    </table>
  `;
  const footer = `
    ${canClean ? '<button class="btn btn-warning" onclick="cleanOldAuditLogs()">🧹 Dọn nhật ký rác cũ</button>' : ''}
    <button class="btn btn-secondary" onclick="closeModal()">Đóng</button>
  `;
  openModal('Nhật ký hệ thống (Audit Log)', body, footer);
  _renderAuditLogRows();
}

async function backupLocalNow() { const fp = await callApi(window.api.backupLocalNow()); if (fp) showToast('Đã sao lưu: ' + fp); }
async function restoreLocalNow() {
  if (!(await appConfirm('Phục hồi dữ liệu sẽ thay thế CSDL hiện tại (tự động sao lưu dự phòng bản cũ). Tiếp tục?'))) return;
  if (await callApi(window.api.restoreLocalNow())) { state.masterDirty = true; showToast('Phục hồi thành công!'); switchModule('home'); }
}
let excelWizardState = null;

const EXCEL_FIELD_OPTIONS = [
  { key: 'ignore', label: '— Bỏ qua cột này —' },
  { key: 'stt', label: 'STT (lọc dòng tiêu đề / tổng)' },
  { key: 'code', label: 'Mã hàng / Mã vật tư' },
  { key: 'name', label: 'Tên hàng hóa / Vật tư (*)' },
  { key: 'unit', label: 'Đơn vị tính (ĐVT)' },
  { key: 'group', label: 'Nhóm hàng hóa' },
  { key: 'min', label: 'Tồn tối thiểu (Min)' },
  { key: 'max', label: 'Tồn tối đa (Max)' },
  { key: 'importPrice', label: 'Đơn giá nhập / Giá vốn' },
  { key: 'newImportPrice', label: 'Đơn giá mới nhập' },
  { key: 'exportPrice', label: 'Đơn giá bán' },
  { key: 'exportPriceVat', label: 'Đơn giá bán (có VAT)' },
  { key: 'openQty', label: 'Số lượng đầu kỳ' },
  { key: 'openAmt', label: 'Giá trị đầu kỳ' },
  { key: 'inQty', label: 'Số lượng nhập trong kỳ' },
  { key: 'inAmt', label: 'Giá trị nhập trong kỳ' },
  { key: 'outQty', label: 'Số lượng xuất trong kỳ' },
  { key: 'outAmt', label: 'Giá trị xuất trong kỳ' },
  { key: 'closeQty', label: 'Số lượng tồn cuối' },
  { key: 'closeAmt', label: 'Giá trị tồn cuối' },
  { key: 'actualQty', label: 'Số lượng thực tế còn lại' },
  { key: 'actualAmt', label: 'Giá trị vật tư thực tế còn lại' },
  { key: 'note', label: 'Ghi chú / Quy cách / Thông tin thêm' },
];

async function importProductsExcel() {
  if (guardAdminReadOnly()) return;
  showToast('Đang đọc file Excel & tự động nhận diện cột...');
  const info = await callApi(window.api.pickAndInspectExcel({ useAi: true }));
  if (!info) return;
  excelWizardState = {
    ...info,
    warehouseId: state.activeWarehouseId || state.master.warehouses[0]?.id || null,
    importOptions: {
      allowInsert: true,
      allowUpdateMissing: true,
      autoCategorize: true,
      autoImportStock: true,
    }
  };
  renderExcelImportWizardModal();
}

function renderExcelImportWizardModal() {
  const st = excelWizardState;
  if (!st) return;

  const sheetOpts = (st.sheetNames || [st.sheetName]).map((sn) =>
    `<option value="${escHtml(sn)}" ${sn === st.sheetName ? 'selected' : ''}>${escHtml(sn)}</option>`
  ).join('');
  const whOpts = (state.master.warehouses || []).map((w) =>
    `<option value="${w.id}" ${Number(w.id) === Number(st.warehouseId) ? 'selected' : ''}>${escHtml(w.code)} - ${escHtml(w.name)}</option>`
  ).join('');

  const enabledCount = st.detectedColumns.filter((c) => c.enabled && c.fieldKey !== 'ignore').length;
  const allRecognizedChecked = st.detectedColumns.length > 0 && st.detectedColumns.every((c) => c.enabled);

  const aiBadge = st.aiUsed
    ? `<span style="background:#f3e8ff;color:#6d28d9;padding:3px 9px;border-radius:12px;font-size:12px;font-weight:700">✨ AI đã hỗ trợ phân tích${st.aiSummary ? `: ${escHtml(st.aiSummary)}` : ''}</span>`
    : `<span style="background:#e0f2fe;color:#0369a1;padding:3px 9px;border-radius:12px;font-size:12px;font-weight:700">⚡ Tự động nhận diện Offline (${enabledCount}/${st.detectedColumns.length} cột)</span>`;

  const dynamicCustomOpts = (state.master.customColumns || []).map((c) => ({
    key: `custom:${c.col_key}`,
    label: `Cột tùy chỉnh: ${c.label}`,
  }));
  const allFieldOpts = [...EXCEL_FIELD_OPTIONS, ...dynamicCustomOpts];

  const rowsHtml = st.detectedColumns.map((col, idx) => {
    const optsHtml = allFieldOpts.map((o) =>
      `<option value="${o.key}" ${o.key === col.fieldKey ? 'selected' : ''}>${escHtml(o.label)}</option>`
    ).join('');
    const sampleText = (col.sampleValues || []).slice(0, 3).map((v) => escHtml(v)).join(' &nbsp;|&nbsp; ') || '<i style="color:#94a3b8">(trống)</i>';
    const srcTag = col.source === 'ai'
      ? '<span style="background:#ede9fe;color:#6d28d9;font-size:10px;padding:1px 6px;border-radius:8px;margin-left:4px;font-weight:700">AI</span>'
      : (col.source === 'rule' ? '<span style="background:#dcfce7;color:#15803d;font-size:10px;padding:1px 6px;border-radius:8px;margin-left:4px;font-weight:700">Tự nhận</span>' : '');
    const rowBg = col.enabled && col.fieldKey !== 'ignore' ? '#ffffff' : '#f8fafc';
    return `
      <tr style="background:${rowBg}">
        <td style="text-align:center;width:42px">
          <input type="checkbox" ${col.enabled ? 'checked' : ''} onchange="toggleExcelWizardCol(${idx}, this.checked)" style="width:16px;height:16px;cursor:pointer">
        </td>
        <td>
          <b>Cột ${escHtml(col.colLetter)}</b> — ${escHtml(col.headerText)}${srcTag}
          <div style="font-size:11px;color:#64748b;margin-top:2px;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${(col.sampleValues || []).map((v) => escHtml(v)).join(' | ')}">Mẫu: ${sampleText}</div>
        </td>
        <td style="width:255px">
          <select class="form-control" style="padding:5px 8px;font-size:12px" onchange="changeExcelWizardField(${idx}, this.value)">
            ${optsHtml}
          </select>
        </td>
      </tr>
    `;
  }).join('');

  const bodyHtml = `
    <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:10px;padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px">
      <div style="font-size:13px">
        <div>📄 <b>${escHtml(st.fileName)}</b> (${st.totalDataRows || 0} dòng dữ liệu)</div>
        <div style="margin-top:5px">${aiBadge}</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <label style="font-size:12px">Sheet:
          <select id="xlWizSheet" onchange="changeExcelWizardSheet(this.value)" style="padding:4px 8px;border-radius:6px;border:1px solid #cbd5e1">${sheetOpts}</select>
        </label>
        <label style="font-size:12px">Kho nhập tồn:
          <select id="xlWizWh" onchange="excelWizardState.warehouseId = Number(this.value)" style="padding:4px 8px;border-radius:6px;border:1px solid #cbd5e1">${whOpts}</select>
        </label>
        <button class="btn btn-secondary" style="padding:5px 10px;font-size:12px;background:#7c3aed;color:#fff;border:none" onclick="reanalyzeExcelWithAi()">✨ AI phân tích lại cột</button>
      </div>
    </div>

    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;flex-wrap:wrap;gap:8px">
      <label style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:13px;cursor:pointer">
        <input type="checkbox" ${allRecognizedChecked ? 'checked' : ''} onchange="toggleAllExcelWizardCols(this.checked)" style="width:16px;height:16px">
        Chọn tất cả các cột trong file Excel (${enabledCount}/${st.detectedColumns.length} cột đang chọn)
      </label>
      <button class="btn btn-secondary" style="padding:4px 10px;font-size:12px" onclick="selectOnlyRecognizedExcelCols()">Chỉ chọn các cột đã nhận diện</button>
    </div>

    <div style="max-height:290px;overflow-y:auto;border:1px solid #cbd5e1;border-radius:8px">
      <table class="data-table" style="margin:0">
        <thead>
          <tr>
            <th style="width:42px;text-align:center">Chọn</th>
            <th>Cột trong file Excel &amp; dữ liệu mẫu</th>
            <th style="width:255px">Đưa vào thông tin phần mềm</th>
          </tr>
        </thead>
        <tbody>${rowsHtml || '<tr><td colspan="3" style="text-align:center">Không tìm thấy cột dữ liệu nào trong sheet này.</td></tr>'}</tbody>
      </table>
    </div>

    <div style="margin-top:10px;padding:10px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;font-size:12.5px">
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
        <input type="checkbox" ${st.importOptions.allowInsert ? 'checked' : ''} onchange="excelWizardState.importOptions.allowInsert = this.checked">
        Tự thêm vật tư mới còn thiếu
      </label>
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
        <input type="checkbox" ${st.importOptions.allowUpdateMissing ? 'checked' : ''} onchange="excelWizardState.importOptions.allowUpdateMissing = this.checked">
        Tự bổ sung thông tin thiếu cho hàng đã có
      </label>
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
        <input type="checkbox" ${st.importOptions.autoCategorize ? 'checked' : ''} onchange="excelWizardState.importOptions.autoCategorize = this.checked">
        Tự động phân nhóm vật tư
      </label>
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
        <input type="checkbox" ${st.importOptions.autoImportStock ? 'checked' : ''} onchange="excelWizardState.importOptions.autoImportStock = this.checked">
        Tự lập phiếu Tồn đầu kỳ (DK) cho hàng thiếu tồn
      </label>
    </div>
  `;

  openModal(
    'Rà soát cột & Chọn thông tin Import Excel (Hỗ trợ AI)',
    bodyHtml,
    `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button>
     <button class="btn btn-primary" onclick="confirmExecuteExcelImport()">🚀 Tiến hành Import (${enabledCount} cột)</button>`
  );
}

function toggleExcelWizardCol(idx, checked) {
  const col = excelWizardState?.detectedColumns?.[idx];
  if (!col) return;
  col.enabled = checked;
  if (checked && col.fieldKey === 'ignore') {
    col.fieldKey = 'note';
  }
  renderExcelImportWizardModal();
}

function changeExcelWizardField(idx, fieldKey) {
  const col = excelWizardState?.detectedColumns?.[idx];
  if (!col) return;
  col.fieldKey = fieldKey;
  col.enabled = fieldKey !== 'ignore';
  renderExcelImportWizardModal();
}

function toggleAllExcelWizardCols(checked) {
  if (!excelWizardState) return;
  for (const col of excelWizardState.detectedColumns) {
    col.enabled = checked;
    if (checked && col.fieldKey === 'ignore') {
      col.fieldKey = 'note';
    }
  }
  renderExcelImportWizardModal();
}

function selectOnlyRecognizedExcelCols() {
  if (!excelWizardState) return;
  for (const col of excelWizardState.detectedColumns) {
    col.enabled = col.fieldKey !== 'ignore';
  }
  renderExcelImportWizardModal();
}

async function changeExcelWizardSheet(sheetName) {
  if (!excelWizardState) return;
  showToast(`Đang đọc sheet "${sheetName}"...`);
  const info = await callApi(window.api.inspectExcelSheet({
    filePath: excelWizardState.filePath,
    sheetName,
    useAi: true,
  }));
  if (!info) return;
  excelWizardState = {
    ...excelWizardState,
    ...info,
  };
  renderExcelImportWizardModal();
}

async function reanalyzeExcelWithAi() {
  if (!excelWizardState) return;
  showToast('✨ Đang nhờ AI phân tích lại toàn bộ cột Excel...');
  const info = await callApi(window.api.inspectExcelSheet({
    filePath: excelWizardState.filePath,
    sheetName: excelWizardState.sheetName,
    useAi: true,
    forceAi: true,
  }));
  if (!info) return;
  excelWizardState = {
    ...excelWizardState,
    ...info,
  };
  if (!info.aiUsed) {
    showToast('Chưa cấu hình Gemini API Key hoặc đang offline — đang dùng bộ nhận diện Offline.');
  } else {
    showToast('✨ AI đã hoàn tất phân tích & ánh xạ cột!');
  }
  renderExcelImportWizardModal();
}

async function confirmExecuteExcelImport() {
  const st = excelWizardState;
  if (!st) return;
  const hasNameCol = st.detectedColumns.some((c) => c.enabled && c.fieldKey === 'name');
  if (!hasNameCol) {
    await appAlert('Vui lòng tick chọn ít nhất 1 cột làm "Tên hàng hóa / Vật tư (*)" trước khi Import.', 'Thiếu cột Tên hàng hóa');
    return;
  }

  const res = await callApi(window.api.executeExcelImport({
    filePath: st.filePath,
    sheetName: st.sheetName,
    dataStartRow: st.dataStartRow,
    warehouseId: st.warehouseId,
    selectedColumns: st.detectedColumns,
    importOptions: st.importOptions,
  }));
  if (!res) return;

  state.masterDirty = true;
  await refreshGlobalState(true);
  showExcelImportAuditReport(res);
  switchModule(state.currentModule);
}

function showExcelImportAuditReport(res) {
  const summaryRows = [
    `<li><b>File / Sheet:</b> ${escHtml(res.fileName || '')} (${escHtml(res.sheetName || 'Sheet1')})${res.warehouseName ? ` → Kho: <b>${escHtml(res.warehouseName)}</b>` : ''}</li>`,
    `<li><b>Thêm mới vật tư còn thiếu:</b> <span style="color:#15803d;font-weight:700">${res.inserted || 0}</span> mặt hàng</li>`,
    `<li><b>Rà soát &amp; bổ sung thông tin thiếu:</b> <span style="color:#1d4ed8;font-weight:700">${res.updated || 0}</span> mặt hàng đã có (${res.fieldsFilledCount || 0} trường dữ liệu được điền tự động)</li>`,
    res.autoCategorized > 0 ? `<li><b>Tự động phân nhóm vật tư:</b> <b>${res.autoCategorized}</b> mặt hàng</li>` : '',
    res.unitsCreated > 0 ? `<li><b>Tự tạo đơn vị tính mới:</b> <b>${res.unitsCreated}</b> ĐVT</li>` : '',
    res.derivedPriceCount > 0 ? `<li><b>Tự tính đơn giá bình quân (Giá trị ÷ Số lượng):</b> <b>${res.derivedPriceCount}</b> mặt hàng</li>` : '',
    res.stockVoucherNo
      ? `<li><b>Tự động nhập tồn kho còn thiếu:</b> Đã lập phiếu Tồn đầu kỳ <b>${escHtml(res.stockVoucherNo)}</b> gồm <b>${res.stockImportedCount}</b> mặt hàng (Tổng SL: <b>${fmtNum(res.stockImportedTotalQty)}</b>, Tổng giá trị: <b>${fmtMoney(res.stockImportedTotalAmt)} đ</b>)</li>`
      : (res.isNxtFile ? `<li><b>Tồn kho:</b> Không có mặt hàng mới nào cần lập phiếu bổ sung tồn đầu kỳ.</li>` : '')
  ].filter(Boolean).join('');

  let warnHtml = '';
  if (res.negativeCount > 0) {
    warnHtml += `
      <div style="margin-top:10px;padding:10px;border-radius:8px;background:#fef2f2;border:1px solid #fecaca">
        <div style="font-weight:700;color:#b91c1c;margin-bottom:4px">⚠️ Phát hiện ${res.negativeCount} dòng tồn kho/giá trị âm trong file Excel (không tự nhập âm):</div>
        <div style="font-size:12px;color:#7f1d1d">${res.negativeSample.map((x) => `• <b>${escHtml(x.code)}</b> (${escHtml(x.name)}): SL ${fmtNum(x.qty)}, Giá trị ${fmtMoney(x.amt)} đ`).join('<br>')}${res.negativeCount > res.negativeSample.length ? `<br><i>...và ${res.negativeCount - res.negativeSample.length} dòng khác</i>` : ''}</div>
      </div>`;
  }
  if (res.stockDiffCount > 0) {
    warnHtml += `
      <div style="margin-top:10px;padding:10px;border-radius:8px;background:#fffbeb;border:1px solid #fde68a">
        <div style="font-weight:700;color:#92400e;margin-bottom:4px">ℹ️ ${res.stockDiffCount} mặt hàng đã có tồn kho trong phần mềm (giữ nguyên để tránh cộng dồn):</div>
        <div style="font-size:12px;color:#78350f">${res.stockDiffSample.map((x) => `• <b>${escHtml(x.code)}</b>: Phần mềm đang tồn ${fmtNum(x.dbStock)} / Excel ghi ${fmtNum(x.excelStock)}`).join('<br>')}${res.stockDiffCount > res.stockDiffSample.length ? `<br><i>...và ${res.stockDiffCount - res.stockDiffSample.length} mặt hàng khác</i>` : ''}</div>
      </div>`;
  }
  if (res.missingPriceCount > 0) {
    warnHtml += `
      <div style="margin-top:10px;padding:10px;border-radius:8px;background:#f8fafc;border:1px solid #cbd5e1">
        <div style="font-weight:700;color:#334155;margin-bottom:4px">📋 ${res.missingPriceCount} mặt hàng chưa có đơn giá (file Excel đang để 0 đ):</div>
        <div style="font-size:12px;color:#475569">${res.missingPriceSample.map((x) => `• <b>${escHtml(x.code)}</b> — ${escHtml(x.name)}`).join('<br>')}${res.missingPriceCount > res.missingPriceSample.length ? `<br><i>...và ${res.missingPriceCount - res.missingPriceSample.length} mặt hàng khác</i>` : ''}</div>
      </div>`;
  }

  openModal('Kết quả rà soát & Import Excel thông minh', `
    <div style="line-height:1.6">
      <ul style="margin:0;padding-left:18px">${summaryRows}</ul>
      ${warnHtml}
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button><button class="btn btn-primary" onclick="closeModal(true);openProductsList()">📋 Mở bảng hàng hóa để chỉnh sửa / thêm cột</button>`);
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
    <div style="margin-top:10px;background:#f0fdf4;border:1px solid #bbf7d0;padding:8px 10px;border-radius:5px">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:#166534;font-weight:600">
        <input type="checkbox" id="ghAutoSync" ${cfg.autoSync !== false && !cfg.viewerOnly ? 'checked' : ''} onchange="if(this.checked){const v=document.getElementById('ghViewerOnly');if(v)v.checked=false;}" />
        Tự động sao lưu ngầm lên GitHub (mỗi 20 phút & khi tắt phần mềm — dành cho máy Thủ kho)
      </label>
    </div>
    <div style="margin-top:8px;background:#eff6ff;border:1px solid #bfdbfe;padding:8px 10px;border-radius:5px">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:#1e40af;font-weight:600">
        <input type="checkbox" id="ghViewerOnly" ${cfg.viewerOnly ? 'checked' : ''} onchange="if(this.checked){const a=document.getElementById('ghAutoSync');if(a)a.checked=false;}" />
        👁️ Chế độ Máy Quản lý (Chỉ xem): Tự động tải bản mới nhất khi mở phần mềm & khóa đẩy ngược lên GitHub
      </label>
    </div>
  `, `
    <button class="btn btn-secondary" onclick="closeModal()">Đóng</button>
    <button class="btn btn-primary" onclick="testGitHubCfg()">🔍 Kiểm tra kết nối</button>
    <button class="btn btn-success" onclick="saveGitHubCfg()">💾 Lưu cấu hình</button>
  `);
}

function readGhForm() {
  const viewerOnly = !!document.getElementById('ghViewerOnly')?.checked;
  return {
    owner: document.getElementById('ghOwner').value.trim(), repo: document.getElementById('ghRepo').value.trim(),
    branch: document.getElementById('ghBranch').value.trim() || 'main', token: document.getElementById('ghToken').value.trim(),
    encryptionKey: document.getElementById('ghKey').value,
    autoSync: viewerOnly ? false : !!document.getElementById('ghAutoSync')?.checked,
    viewerOnly
  };
}
async function testGitHubCfg() {
  const info = await callApi(window.api.ghTestConnection(readGhForm()));
  await appAlert(`Kết nối thành công!\nRepo: ${info.full_name}\nPrivate: ${info.private ? 'CÓ (An toàn)' : 'KHÔNG (Nên đổi sang Private!)'}`, 'Kiểm tra kết nối GitHub');
}
async function saveGitHubCfg() {
  const cfg = readGhForm();
  await callApi(window.api.ghSaveConfig(cfg));
  await applyViewerSyncHeaderUI();
  closeModal();
  await applyViewerSyncHeaderUI(); renderHeaderUserAndWarehouses(); await switchModule(state.currentModule); showToast(cfg.viewerOnly ? 'Đã bật Chế độ Máy Quản lý (Chỉ xem & Xuất Excel)!' : 'Đã lưu cấu hình GitHub Sync!');
}
async function openCloudSyncHub() {
  const cfg = await callApi(window.api.ghLoadConfig());
  const configured = !!(cfg.owner && cfg.repo && cfg.token);
  const prodCount = (state.master?.products || []).length;
  let remoteMeta = null;
  if (configured) {
    try { remoteMeta = await callApi(window.api.ghGetRemoteMeta()); } catch {}
  }
  const remoteTime = remoteMeta?.updated_at ? new Date(remoteMeta.updated_at).toLocaleString('vi-VN') : '';
  const remoteLine = remoteMeta
    ? `<div style="margin-top:6px;padding-top:6px;border-top:1px dashed #93c5fd;color:#0c4a6e">📡 <b>Bản mới nhất trên đám mây:</b> Máy <b>${escHtml(remoteMeta.machine || 'Không rõ')}</b> đẩy lúc <b>${escHtml(remoteTime)}</b> — <b>${remoteMeta.product_count ?? '?'}</b> vật tư, <b>${remoteMeta.voucher_count ?? '?'}</b> chứng từ</div>`
    : (configured ? `<div style="margin-top:6px;color:#64748b;font-size:12px">📡 Chưa có bản sao lưu nào trên đám mây hoặc máy đang offline.</div>` : '');

  openModal('☁️⬆️⬇️ Đồng bộ đám mây (Sao lưu lên / Tải về)', `
    <div style="margin-bottom:12px;padding:10px 12px;background:${configured ? '#f0f9ff' : '#fffbeb'};border:1px solid ${configured ? '#bae6fd' : '#fde68a'};border-radius:6px;font-size:13px">
      ${configured
        ? `<b>Kho đám mây đang kết nối:</b> <code>${escHtml(cfg.owner)}/${escHtml(cfg.repo)}</code> (${escHtml(cfg.branch || 'main')}) — Chế độ: <b>${cfg.viewerOnly ? '👁️ Máy Quản lý (Chỉ tải về)' : '💻 Máy Thủ kho (Tự động đẩy lên sau 4 giây & Tải về)'}</b>${remoteLine}`
        : '⚠️ <b>Chưa cấu hình Đồng bộ đám mây.</b> Hãy bấm nút <b>⚙️ Cấu hình</b> bên dưới để nhập thông tin kho sao lưu & Token trước.'}
    </div>
    <div class="form-grid-2" style="gap:12px">
      <div style="border:2px solid ${cfg.viewerOnly ? '#cbd5e1' : '#16a34a'};border-radius:8px;padding:14px;background:${cfg.viewerOnly ? '#f8fafc' : '#f0fdf4'};display:flex;flex-direction:column;justify-content:space-between;gap:10px">
        <div>
          <div style="font-size:15px;font-weight:700;color:${cfg.viewerOnly ? '#64748b' : '#166534'}">☁️⬆️ Sao lưu dữ liệu LÊN đám mây</div>
          <div style="font-size:12.5px;color:#475569;margin-top:4px">Đẩy toàn bộ dữ liệu từ <b>máy này</b> (đang có <b>${prodCount}</b> vật tư) lên đám mây để lưu trữ và chia sẻ cho máy khác.</div>
        </div>
        <button type="button" class="btn btn-success" style="width:100%;padding:9px;font-weight:700" ${(cfg.viewerOnly || isAdminReadOnly()) ? 'disabled title="Đã khóa đẩy ngược (Chế độ Chỉ xem)"' : ''} onclick="closeModal(true);quickGitHubBackup()">
          ${(cfg.viewerOnly || isAdminReadOnly()) ? '🔒 Đã khóa (Chế độ Chỉ xem)' : '⬆️ Đẩy dữ liệu LÊN đám mây'}
        </button>
      </div>
      <div style="border:2px solid #0284c7;border-radius:8px;padding:14px;background:#f0f9ff;display:flex;flex-direction:column;justify-content:space-between;gap:10px">
        <div>
          <div style="font-size:15px;font-weight:700;color:#0369a1">☁️⬇️ Tải dữ liệu TỪ đám mây về</div>
          <div style="font-size:12.5px;color:#475569;margin-top:4px">Tải bản dữ liệu <b>mới nhất</b> trên đám mây về máy này để xem tồn kho và báo cáo mới nhất.</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px">
          <button type="button" class="btn btn-primary" style="width:100%;padding:9px;font-weight:700" onclick="pullLatestFromCloudUI(this)">⬇️ Tải bản MỚI NHẤT về máy</button>
          <button type="button" class="btn btn-secondary" style="width:100%;padding:6px;font-size:12.5px" onclick="pushModalBack(() => openCloudSyncHub());openGitHubRestoreModal()">📋 Chọn bản sao lưu cũ hơn...</button>
        </div>
      </div>
    </div>
  `, `
    <button class="btn btn-primary" style="background:#d97706;border-color:#d97706" onclick="pushModalBack(() => openCloudSyncHub());openSafeVaultModal()">🛡️ Kho Sao lưu An toàn</button>
    <button class="btn btn-secondary" onclick="pushModalBack(() => openCloudSyncHub());openGitHubModal()">⚙️ Cấu hình kết nối</button>
    <button class="btn btn-secondary" onclick="closeModal()">Đóng</button>
  `);
}

async function syncWarehousesAfterRestore() {
  state.masterDirty = true;
  await refreshGlobalState(true);
  const allWhs = state.master?.warehouses || [];
  if (state.user && allWhs.length > 0) {
    if (state.user.role === 'ADMIN') {
      state.user.warehouses = allWhs;
    }
    const stillValid = allWhs.some((w) => String(w.id) === String(state.activeWarehouseId));
    if (!stillValid && state.activeWarehouseId !== null && state.activeWarehouseId !== '') {
      state.activeWarehouseId = allWhs[0].id;
    }
    renderHeaderUserAndWarehouses();
  }
}

async function pullLatestFromCloudUI(btnEl) {
  const cfg = await callApi(window.api.ghLoadConfig());
  if (!cfg.owner || !cfg.repo || !cfg.token) {
    showToast('Chưa cấu hình Đồng bộ đám mây!');
    return openGitHubModal();
  }
  const ok = await appConfirm('Tải bản dữ liệu mới nhất từ đám mây về máy này? (Dữ liệu cũ trên máy sẽ được tự động sao lưu dự phòng trước khi thay thế)', '☁️⬇️ Xác nhận tải dữ liệu từ đám mây');
  if (!ok) return;
  const origText = btnEl ? btnEl.textContent : '';
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = '⏳ Đang tải dữ liệu từ đám mây...'; }
  showToast('☁️⬇️ Đang tải dữ liệu mới nhất từ đám mây...');
  try {
    const res = await callApi(window.api.ghPullLatest());
    if (res?.pulled) {
      await syncWarehousesAfterRestore();
      closeModal(true);
      await switchModule('home');
      const detail = (res.product_count !== undefined) ? ` — Hiện có ${res.product_count} vật tư, ${res.voucher_count ?? 0} chứng từ` : '';
      showToast(`☁️⬇️ Tải dữ liệu thành công (${res.label})${detail}!`);
    } else {
      await appAlert(res?.message || 'Chưa có bản sao lưu nào trên đám mây.', 'Thông báo');
    }
  } finally {
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = origText; }
  }
}

async function quickGitHubBackup() {
  if (guardAdminReadOnly()) return;
  const cfg = await callApi(window.api.ghLoadConfig());
  if (!cfg.owner || !cfg.repo || !cfg.token) {
    showToast('Chưa cấu hình Đồng bộ đám mây. Vui lòng điền thông tin Repo & Token!');
    return openGitHubModal();
  }
  if (cfg.viewerOnly) {
    return pullLatestFromCloudUI();
  }
  const prodCount = (state.master?.products || []).length;
  if (prodCount === 0) {
    const forceEmpty = await appConfirm(
      '⚠️ CẢNH BÁO: Máy này hiện đang có 0 vật tư!\n\nNếu bạn đẩy lên đám mây lúc này sẽ ghi đè bản dữ liệu chính. Nếu bạn muốn LẤY dữ liệu về máy, hãy bấm "Hủy" rồi chọn "⬇️ Tải dữ liệu từ đám mây về".\n\nBạn vẫn chắc chắn muốn đẩy bản trống này lên?',
      'Cảnh báo tránh ghi đè dữ liệu'
    );
    if (!forceEmpty) return;
  }
  showToast('☁️⬆️ Đang nén và sao lưu dữ liệu lên đám mây...');
  const res = await callApi(window.api.ghBackupNow(false));
  showToast(res.status === 'UP_TO_DATE' ? res.message : `☁️⬆️ Sao lưu lên đám mây thành công! (${Math.round(res.metadata.size_bytes / 1024)} KB)`);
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
  showToast('☁️⬇️ Đang khôi phục dữ liệu từ đám mây...');
  const res = await callApi(window.api.ghRestore(repoPath));
  await syncWarehousesAfterRestore();
  closeModal(true);
  await switchModule('home');
  const detail = (res && res.product_count !== undefined) ? ` (${res.product_count} vật tư, ${res.voucher_count ?? 0} chứng từ)` : '';
  showToast(`☁️⬇️ Khôi phục dữ liệu từ đám mây thành công${detail}!`);
}

async function openSafeVaultModal() {
  const data = await callApi(window.api.vaultList());
  const localRows = (data.local || []).map((f) => `
    <tr>
      <td><b>${escHtml(f.name)}</b></td>
      <td class="num">${Math.max(1, Math.round(f.size / 1024))} KB</td>
      <td><button class="btn btn-primary" style="padding:3px 9px;font-size:12px" onclick="restoreSafeVaultLocalUI('${escHtml(f.name).replace(/'/g, "\\'")}')">Khôi phục</button></td>
    </tr>
  `).join('') || '<tr><td colspan="3" style="text-align:center;color:#64748b">Chưa có bản chốt an toàn cục bộ nào.</td></tr>';

  const cloudRows = (data.cloud || []).map((f) => `
    <tr>
      <td><b>${escHtml(f.name)}</b></td>
      <td class="num">${Math.max(1, Math.round((f.size || 0) / 1024))} KB</td>
      <td><button class="btn btn-primary" style="padding:3px 9px;font-size:12px" onclick="restoreFromGitHubUI('${escHtml(f.path).replace(/'/g, "\\'")}')">Khôi phục</button></td>
    </tr>
  `).join('') || `<tr><td colspan="3" style="text-align:center;color:#64748b">${data.cloudError ? 'Chưa kết nối đám mây hoặc offline.' : 'Chưa có bản chốt an toàn nào trên đám mây.'}</td></tr>`;

  openModal('🛡️ Kho Sao lưu An toàn (Chống xóa / Chống ghi đè)', `
    <div style="background:#fffbeb;border:1px solid #fcd34d;color:#92400e;padding:10px 12px;border-radius:6px;font-size:12.5px;margin-bottom:12px">
      <b>🛡️ Cơ chế bảo vệ kép:</b> Các bản chốt ở đây được lưu riêng biệt (trên máy & thư mục <code>protected_archives</code> trên đám mây), <b>KHÔNG BAO GIỜ bị ghi đè</b> bởi đồng bộ thường ngày và <b>KHÔNG có nút xóa</b>. Ngoài ra, nếu nhân viên xóa mất trên 50% dữ liệu rồi đẩy lên đám mây, hệ thống sẽ <b>tự động cứu bản cũ</b> vào đây và chặn ghi đè!
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;padding:10px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px">
      <input id="vaultLabelInput" style="flex:1;min-width:200px" placeholder="Ghi chú bản chốt (VD: Chot_thang_12_2026)..." />
      <label style="display:flex;align-items:center;gap:5px;font-size:12.5px;cursor:pointer;white-space:nowrap">
        <input type="checkbox" id="vaultIncludeCloud" checked /> Lưu thêm lên Đám mây
      </label>
      <button type="button" class="btn btn-success" onclick="createSafeVaultNowUI()">🛡️ Chốt bản An toàn ngay</button>
      <button type="button" class="btn btn-secondary" onclick="backupLocalNow()" title="Lưu thêm 1 bản ra USB hoặc ổ đĩa ngoài">💾 Lưu ra USB / Ổ khác</button>
    </div>
    <div style="font-weight:700;font-size:13px;color:#0369a1;margin-bottom:6px">☁️ Bản chốt An toàn trên Đám mây (protected_archives — không bị ghi đè)</div>
    <table class="data-table" style="margin-bottom:14px">
      <thead><tr><th>Tên bản chốt an toàn</th><th class="num" style="width:90px">Dung lượng</th><th style="width:105px">Thao tác</th></tr></thead>
      <tbody>${cloudRows}</tbody>
    </table>
    <div style="font-weight:700;font-size:13px;color:#166534;margin-bottom:6px">💻 Bản chốt An toàn trên Máy tính này (<code>${escHtml(data.vaultDir || '')}</code>)</div>
    <table class="data-table">
      <thead><tr><th>Tên bản chốt an toàn</th><th class="num" style="width:90px">Dung lượng</th><th style="width:105px">Thao tác</th></tr></thead>
      <tbody>${localRows}</tbody>
    </table>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

async function createSafeVaultNowUI() {
  const label = document.getElementById('vaultLabelInput')?.value?.trim() || '';
  const includeCloud = !!document.getElementById('vaultIncludeCloud')?.checked;
  showToast('🛡️ Đang tạo bản chốt Sao lưu An toàn...');
  const res = await callApi(window.api.vaultCreate({ label, includeCloud }));
  let msg = `🛡️ Đã chốt bản An toàn trên máy (${res.localName})`;
  if (res.cloud) msg += ` và trên Đám mây (${res.cloud.path})!`;
  else if (res.cloudError) msg += ` (Đám mây chưa đẩy được: ${res.cloudError})`;
  showToast(msg);
  openSafeVaultModal();
}

async function restoreSafeVaultLocalUI(fileName) {
  const ok = await appConfirm(`Khôi phục toàn bộ dữ liệu từ bản chốt an toàn "${fileName}"? (Dữ liệu hiện tại vẫn được sao lưu dự phòng trước khi thay thế)`, '🛡️ Xác nhận khôi phục từ Kho An toàn');
  if (!ok) return;
  await callApi(window.api.vaultRestoreLocal(fileName));
  state.masterDirty = true;
  closeModal(true);
  await switchModule('home');
  showToast(`🛡️ Đã khôi phục thành công từ ${fileName}!`);
}

// ===== PHÍM TẮT TOÀN CỤC =====
window.addEventListener('keydown', (e) => {
  if (!state.user) return;
  if (e.key === 'Escape') { if (!document.getElementById('multiPickOverlay')?.classList.contains('hidden')) { closeMultiPickModal(); return; } closeModal(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openQuickSearch(); return; }
  if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'p') { if (guardPrintOnlyStorekeeper()) { e.preventDefault(); return; } }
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
    if (window.api.onSyncStatus) {
  window.api.onSyncStatus((p) => {
    if (p?.message) showToast(p.message);
    const btn = document.querySelector('.btn-sync-quick');
    if (btn && p?.time) btn.title = `Lần tự động đồng bộ gần nhất: ${p.time}`;
  });
}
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


// ===== HƯỚNG DẪN NHANH CÓ VÍ DỤ TỪNG MỤC CHO NGƯỜI MỚI =====
const MODULE_GUIDES = {
  home: {
    title: '📖 Hướng dẫn nhanh cho người mới (4 bước cơ bản)',
    items: [
      '<b>Bước 1 — Tạo danh mục:</b> Vào <b>Danh Mục</b> để thêm vật tư (hoặc bấm <b>Import Hàng hóa từ Excel</b> để nạp cả bảng giá trong 3 giây).',
      '<b>Bước 2 — Nhập kho:</b> Bấm <b>Nhập kho (F2)</b> khi mua vật tư về (VD: nhập <code>30 Cây</code> ống PVC giá <code>21.000đ/Cây</code> → kho tự cộng <code>120 Mét</code>).',
      '<b>Bước 3 — Xuất kho:</b> Bấm <b>Xuất kho (F3)</b> khi giao đội thi công (VD: xuất lẻ <code>25 Mét</code> → tồn tự trừ còn <code>95 Mét</code>).',
      '<b>Bước 4 — Xem báo cáo & In phiếu:</b> Bấm <b>Tổng hợp NXT (F5)</b> để xem tồn kho, hoặc mở phiếu in và bấm sửa trực tiếp trước khi in.'
    ]
  },
  catalog: {
    title: '📖 Ví dụ khai báo Vật tư, ĐVT & Import bảng giá Excel',
    items: [
      '<b>Ví dụ ống bán theo cây (4m):</b> Chọn <b>ĐVT gốc</b> = <code>Mét</code>, <b>ĐVT phụ</b> = <code>Cây</code>, <b>Hệ số quy đổi</b> = <code>4</code>.',
      '<b>Ví dụ cuộn ống PE (100m):</b> Chọn <b>ĐVT gốc</b> = <code>Mét</code>, <b>ĐVT phụ</b> = <code>Cuộn</code>, <b>Hệ số quy đổi</b> = <code>100</code>.',
      '<b>Import bảng giá Excel:</b> Bấm <b>Import Hàng hóa từ Excel</b> bên phải — phần mềm tự tạo mã <code>VT-0001...</code> và tự cập nhật giá mới mỗi khi bạn import lại bảng giá.'
    ]
  },
  purchase: {
    title: '📖 Ví dụ lập Hóa đơn Mua hàng (Nhập từ Nhà cung cấp)',
    items: [
      'Bấm <b>Hóa đơn mua hàng</b> → chọn Nhà cung cấp → chọn vật tư (VD: <code>Ống PVC D27</code>), chọn ĐVT <code>Cây</code>, SL <code>30</code>, Đơn giá <code>21000</code> (tính theo 1 Cây).',
      'Phần mềm tự tính thành tiền <code>630.000đ</code>, quy đổi nhập kho <code>120 Mét</code> (giá vốn <code>5.250đ/Mét</code>). Khi in có thể bấm sửa trực tiếp mọi dòng chữ trên phiếu.'
    ]
  },
  inventory: {
    title: '📖 Ví dụ Nhập / Xuất / Chuyển kho & Sửa phiếu trước khi in',
    items: [
      '<b>Xuất kho thi công (F3):</b> Chọn Đội thi công → chọn vật tư → chọn ĐVT <code>Mét</code> hoặc <code>Cây</code> tùy thực tế giao nhận.',
      '<b>Chuyển kho (F4):</b> Chuyển vật tư từ <b>Kho Chính</b> sang kho chi nhánh/đội (kho nguồn tự trừ, kho đích tự cộng).',
      '<b>In & Sửa phiếu:</b> Vào <b>Bảng kê chứng từ</b> → bấm <b>In</b> → bấm trực tiếp vào bất kỳ dòng nào trên phiếu để chỉnh sửa trước khi bấm <b>In ngay</b>.'
    ]
  },
  reports: {
    title: '📖 Ví dụ xem Báo cáo Nhập - Xuất - Tồn & Xuất Excel',
    items: [
      '<b>Tổng hợp NXT (F5):</b> Chọn khoảng thời gian (VD: đầu tháng đến hôm nay) → bấm <b>Xem báo cáo</b> → bấm <b>Xuất Excel</b> để gửi kế toán.',
      '<b>Thẻ kho chi tiết:</b> Chọn 1 mã vật tư bất kỳ để đối chiếu từng lần nhập/xuất và tồn lũy kế theo ngày.'
    ]
  },
  system: {
    title: '📖 Hướng dẫn đổi Thông tin Công ty & Tự động Sao lưu',
    items: [
      '<b>Đổi Tên công ty / SĐT / Địa chỉ:</b> Bấm trực tiếp nút <b>✏️ Sửa</b> ngay trên dòng tên công ty màu cam ở góc trên bên trái màn hình.',
      '<b>Tự động sao lưu:</b> Phần mềm tự sao lưu trên máy khi tắt app, và tự động đẩy ngầm lên <b>GitHub Private Repo</b> mỗi 20 phút (chỉ đẩy khi dữ liệu thay đổi).'
    ]
  }
};

function renderModuleGuide(modKey) {
  if (localStorage.getItem('nghia_kwa_show_guide_banner') !== '1') return '';
  const g = MODULE_GUIDES[modKey];
  if (!g) return '';
  return `
    <div class="guide-banner">
      <div class="guide-banner-head">
        <span>${g.title}</span>
        <div style="display:flex;gap:6px">
          <button type="button" class="guide-toggle-btn" onclick="openUserGuideModal()">Sổ tay đầy đủ</button>
          <button type="button" class="guide-toggle-btn" onclick="toggleGuideBanner()">Ẩn ✕</button>
        </div>
      </div>
      <div class="guide-banner-body">
        <ul>${g.items.map((x) => `<li>${x}</li>`).join('')}</ul>
      </div>
    </div>
  `;
}

function toggleGuideBanner() {
  const cur = localStorage.getItem('nghia_kwa_show_guide_banner') === '1';
  localStorage.setItem('nghia_kwa_show_guide_banner', cur ? '0' : '1');
  switchModule(state.currentModule);
}

function openUserGuideModal() {
  openModal('📖 Sổ tay Hướng dẫn Sử dụng Nhanh — NGHIA KWA', `
    <div class="guide-card-grid">
      <div class="guide-card">
        <h4>1. Khai báo vật tư có quy đổi (Cây / Cuộn → Mét)</h4>
        Vào <b>Danh Mục → Thêm Hàng hóa</b>:<br/>
        • <b>Ống PVC 27 (cây 4m):</b> ĐVT gốc = <code>Mét</code>, ĐVT phụ = <code>Cây</code>, Hệ số = <code>4</code>.<br/>
        • <b>Ống PE (cuộn 100m):</b> ĐVT gốc = <code>Mét</code>, ĐVT phụ = <code>Cuộn</code>, Hệ số = <code>100</code>.
      </div>
      <div class="guide-card">
        <h4>2. Import bảng giá Excel & tự cập nhật giá</h4>
        Vào <b>Danh Mục → Import Hàng hóa từ Excel</b>:<br/>
        • Chọn file Excel có cột <b>Tên vật tư</b> và <b>Đơn giá</b> (có thể không cần cột Mã).<br/>
        • Phần mềm tự tạo mã <code>VT-0001...</code>. Lần sau đổi giá chỉ cần import lại, giá tự cập nhật mà không mất lịch sử kho.
      </div>
      <div class="guide-card">
        <h4>3. Nhập kho (F2) & Xuất kho (F3)</h4>
        • <b>Nhập 30 cây PVC 27 giá 21.000đ/cây:</b> Chọn ĐVT <code>Cây</code>, SL <code>30</code>, Đơn giá <code>21000</code> → kho tự cộng <code>120 Mét</code> (giá vốn <code>5.250đ/m</code>).<br/>
        • <b>Xuất lẻ thi công:</b> Chọn ĐVT <code>Mét</code>, gõ số mét cắt xuất.
      </div>
      <div class="guide-card">
        <h4>4. Chỉnh sửa trực tiếp phiếu trước khi in</h4>
        • Khi bấm <b>Lưu & In ngay</b> hoặc mở <b>In</b> từ Bảng kê chứng từ, bấm chuột trực tiếp vào bất kỳ dòng chữ nào trên tờ phiếu để sửa rồi bấm <b>🖨️ In ngay</b>.<br/>
        • Có 4 mẫu in: <b>A4 TT133</b>, <b>A5 gọn</b>, <b>Phiếu kỹ thuật (ẩn giá)</b>, và <b>Bill K80</b>.
      </div>
      <div class="guide-card">
        <h4>5. Đổi Tên công ty, SĐT, Địa chỉ</h4>
        • Bấm trực tiếp vào dòng tên công ty màu cam (hoặc nút <b>✏️ Sửa</b>) ở góc trên bên trái màn hình.<br/>
        • Lưu xong sẽ tự động áp dụng cho toàn bộ màn hình, phiếu in và file Excel xuất ra.
      </div>
      <div class="guide-card">
        <h4>6. Tự động Sao lưu & Cập nhật phần mềm</h4>
        • <b>Sao lưu máy:</b> Tự động lưu file <code>.db</code> mỗi khi tắt phần mềm.<br/>
        • <b>GitHub Sync:</b> Tự động sao lưu ngầm lên kho riêng mỗi <b>20 phút</b> và khi đóng app (chỉ đẩy khi có thay đổi).<br/>
        • <b>Cập nhật:</b> Bấm <b>(Kiểm tra cập nhật)</b> ở góc dưới trái.
      </div>
    </div>
  `, `<button class="btn btn-primary" onclick="closeModal()">Đã hiểu!</button>`);
}


// ===== TRỢ LÝ KHO AI (GEMINI API) =====
let aiCurrentTab = 'chat';
let aiSelectedImage = null;
let aiLastParsedVoucher = null;
let aiChatHistory = [];

function formatAiChatText(raw) {
  return escHtml(raw || '').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
}

async function openAiAssistantModal(tab = null, silent = false) {
  wakeMimiFromSleepIfNeeded(false);
  resetMimiSleepTimer();
  const cfg = await callApi(window.api.aiLoadConfig());
  if (tab) aiCurrentTab = tab;
  else if (!cfg.apiKey) aiCurrentTab = 'settings';

  const tabBtn = (id, label) => `<button type="button" class="btn ${aiCurrentTab === id ? 'btn-primary' : 'btn-secondary'}" style="padding:6px 12px;font-size:13px" onclick="openAiAssistantModal('${id}', true)">${label}</button>`;

  let contentHtml = '';
  if (aiCurrentTab === 'chat') {
    const historyHtml = aiChatHistory.length
      ? aiChatHistory.map((m, idx) => `
          <div style="margin-bottom:10px;padding:9px 12px;border-radius:8px;${m.role === 'user' ? 'background:#eff6ff;border:1px solid #bfdbfe;margin-left:36px' : 'background:#f8fafc;border:1px solid #cbd5e1;margin-right:16px'}">
            <div style="font-size:11.5px;font-weight:700;color:${m.role === 'user' ? '#1d4ed8' : '#6d28d9'};margin-bottom:4px">${m.role === 'user' ? '👤 Bạn hỏi:' : `<img src="assets/mimi/mimi_idle.png" style="width:18px;height:18px;vertical-align:middle;border-radius:50%;margin-right:4px"/>Quản gia Mimi (${escHtml(m.model || 'Gemini')}):`}</div>
            <div style="white-space:pre-wrap;font-size:13px;line-height:1.55;color:#0f172a">${formatAiChatText(m.text)}</div>
            ${m.action ? `<div style="margin-top:8px"><button type="button" class="btn btn-success" style="padding:5px 11px;font-size:12.5px" onclick="executeMimiActionByHistory(${idx})">⚡ ${escHtml(m.action.label || 'Thực hiện lệnh này')}</button></div>` : ''}
          </div>
        `).join('')
      : '<div style="text-align:center;color:#64748b;padding:24px 10px;font-size:13px"><img src="assets/mimi/mimi_idle.png" style="width:68px;height:68px;object-fit:contain;display:block;margin:0 auto 6px"/><b>Meo~ Quản gia Mimi nghe đây ạ!</b><br/>Hãy chọn một câu hỏi gợi ý bên trên hoặc hỏi bất kỳ điều gì về tồn kho, xuất nhập, vật tư sắp hết...</div>';

    contentHtml = `
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
        <button type="button" class="btn-mini" onclick="askAiQuick('Mở báo cáo vật tư sắp hết dưới mức tồn tối thiểu giúp anh')">📉 Mở BC vật tư sắp hết</button>
        <button type="button" class="btn-mini" onclick="askAiQuick('Mở báo cáo tổng hợp nhập xuất tồn tháng này')">📊 Mở báo cáo NXT</button>
        <button type="button" class="btn-mini" onclick="askAiQuick('Tính tiền 10 co PVC 90 giúp anh')">🧮 Tính tiền 10 co PVC 90</button>
        <button type="button" class="btn-mini" onclick="askAiQuick('Mimi làm được gì?')">✨ Mimi làm được gì?</button>
      </div>
      <div id="aiChatBox" style="max-height:300px;overflow-y:auto;padding:8px;background:#fff;border:1px solid #e2e8f0;border-radius:6px;margin-bottom:10px">${historyHtml}</div>
      <div style="display:flex;gap:8px">
        <input id="aiQuestionInput" style="flex:1" placeholder="Hỏi hoặc ra lệnh cho Quản gia Mimi (VD: Tính tiền 10 co 90, Xuất 5 ống PVC 90, Mở báo cáo NXT, Sao lưu an toàn...)..." onkeydown="if(event.key==='Enter'){event.preventDefault();sendAiQuestionUI();}" />
        <button type="button" id="btnSendAiQ" class="btn btn-primary" onclick="sendAiQuestionUI()">Hỏi Quản gia Mimi</button>
      </div>
    `;
  } else if (aiCurrentTab === 'voucher') {
    contentHtml = `
      <div style="background:#f5f3ff;border:1px solid #ddd6fe;color:#4c1d95;padding:8px 12px;border-radius:6px;font-size:12.5px;margin-bottom:10px">
        Dán tin nhắn Zalo yêu cầu vật tư của đội thi công <b>hoặc</b> chọn ảnh chụp phiếu giao hàng / hóa đơn giấy → AI tự ghép đúng mã <code>VT-...</code> trong kho để mở sẵn màn hình lập phiếu!
      </div>
      <div class="form-grid-2" style="margin-bottom:8px">
        <div class="form-group">
          <label>Loại phiếu muốn tạo</label>
          <select id="aiVoucherType">
            <option value="PX">Phiếu Xuất kho (PX)</option>
            <option value="PN">Phiếu Nhập kho (PN)</option>
            <option value="MH">Đề nghị / Hóa đơn Mua hàng (MH)</option>
          </select>
        </div>
        <div class="form-group">
          <label>Ảnh chụp hóa đơn / phiếu giấy (Tùy chọn)</label>
          <div style="display:flex;gap:6px;align-items:center">
            <button type="button" class="btn btn-secondary" style="padding:6px 10px" onclick="pickAiVoucherImageUI()">📷 Chọn ảnh...</button>
            <span id="aiImgName" style="font-size:12px;color:#475569;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${aiSelectedImage ? escHtml(aiSelectedImage.fileName) : 'Chưa chọn ảnh'}</span>
            ${aiSelectedImage ? `<button type="button" class="btn-mini" onclick="aiSelectedImage=null;openAiAssistantModal('voucher', true)">✕</button>` : ''}
          </div>
        </div>
      </div>
      <div class="form-group" style="margin-bottom:10px">
        <label>Dán tin nhắn Zalo / danh sách vật tư cần nhập xuất</label>
        <textarea id="aiVoucherText" rows="4" style="width:100%;padding:8px;border:1px solid #cbd5e1;border-radius:4px;font-family:inherit" placeholder="VD: Xuất cho Đội Thi Công 10 cây ống PVC 90, 4 coude PVC 90, 2 van đồng 34 đi sửa tuyến Bình Phong Thạnh..."></textarea>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:10px">
        <button type="button" id="btnAiParse" class="btn btn-primary" onclick="runAiParseVoucherUI()">✨ AI Phân tích & Ghép mã vật tư</button>
      </div>
      <div id="aiParsePreview">${renderAiParsedPreviewHtml()}</div>
    `;
  } else {
    contentHtml = `
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;padding:10px 12px;border-radius:6px;font-size:12.5px;margin-bottom:12px">
        <b>Cách lấy Gemini API Key miễn phí (1 phút):</b><br/>
        1. Mở trang <b>https://aistudio.google.com/apikey</b> và đăng nhập Gmail.<br/>
        2. Bấm <b>Create API key</b> → Copy chuỗi bắt đầu bằng <code>AIza...</code>.<br/>
        3. Dán vào ô bên dưới → bấm <b>🔍 Kiểm tra kết nối</b> → <b>💾 Lưu cấu hình</b>. (Khóa được mã hóa an toàn bằng Windows DPAPI trên máy bạn).
      </div>
      <div class="form-group" style="margin-bottom:10px">
        <label>Gemini API Key *</label>
        <div style="display:flex;gap:6px">
          <input type="password" id="aiApiKeyInput" style="flex:1" value="${escHtml(cfg.apiKey || '')}" placeholder="AIzaSy..." />
          <button type="button" class="btn btn-secondary" style="padding:6px 10px" onclick="const i=document.getElementById('aiApiKeyInput');if(i)i.type=i.type==='password'?'text':'password';" title="Hiện/Ẩn khóa">👁️</button>
        </div>
      </div>
      <div class="form-group" style="margin-bottom:12px">
        <label>Mô hình AI (Model)</label>
        <select id="aiModelSelect">
          <option value="auto" ${(!cfg.model || cfg.model === 'auto' || /^gemini-2\./i.test(cfg.model)) ? 'selected' : ''}>✨ Tự động chọn Gemini mới nhất (Khuyên dùng — Không bao giờ lỗi 404)</option>
          <option value="gemini-3.5-flash-lite" ${cfg.model === 'gemini-3.5-flash-lite' ? 'selected' : ''}>Gemini 3.5 Flash-Lite (Ổn định nhất, siêu nhanh, ít quá tải)</option>
          <option value="gemini-3.8-flash" ${cfg.model === 'gemini-3.8-flash' ? 'selected' : ''}>Gemini 3.8 Flash (Thông minh nhất, đọc ảnh phiếu giấy cực tốt)</option>
        </select>
      </div>
      <div style="display:flex;gap:8px">
        <button type="button" id="btnTestAiCfg" class="btn btn-primary" onclick="testAiConfigUI()">🔍 Kiểm tra kết nối & Tự lưu</button>
        <button type="button" class="btn btn-success" onclick="saveAiConfigUI()">💾 Lưu cấu hình AI</button>
      </div>
    `;
  }

  if (!silent) setMimiState('excited', 'Dạ, Quản gia Mimi nghe đây ạ! 🐱');
  openModal('🐱 Quản gia Mimi — Trợ lý Kho AI (Gemini)', `
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid #e2e8f0">
      ${tabBtn('chat', '💬 Hỏi đáp & Phân tích kho')}
      ${tabBtn('voucher', '📝 Zalo / Ảnh giấy → Lập phiếu')}
      ${tabBtn('settings', cfg.apiKey ? '⚙️ Cài đặt AI (Đã kết nối)' : '⚙️ Cài đặt API Key')}
    </div>
    ${contentHtml}
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

function askAiQuick(q) {
  const inp = document.getElementById('aiQuestionInput');
  if (inp) inp.value = q;
  sendAiQuestionUI();
}

async function sendAiQuestionUI() {
  resetMimiSleepTimer();
  const inp = document.getElementById('aiQuestionInput');
  const q = inp?.value?.trim();
  if (!q) return;
  const btn = document.getElementById('btnSendAiQ');
  if (btn) { btn.disabled = true; btn.textContent = 'Quản gia Mimi đang tra kho...'; }
  setMimiState('thinking', 'Meo~ Để Quản gia Mimi tra sổ kho ngay nha! 🔍');
  aiChatHistory.push({ role: 'user', text: q });
  if (inp) inp.value = '';
  try {
    const res = await callApi(window.api.aiAsk({ warehouseId: state.activeWarehouseId || null, question: q }));
    aiChatHistory.push({ role: 'ai', text: res.answer, model: res.modelUsed, action: res.action || null });
    setMimiState('excited', res.action ? `Dạ, Quản gia Mimi mở ngay: ${res.action.label}! ⚡` : 'Quản gia Mimi tra xong rồi ạ! 🐱✨');
    let pendingAct = (res.action && res.autoExecute !== false) ? res.action : null;
    await openAiAssistantModal('chat', true);
    const box = document.getElementById('aiChatBox');
    if (box) box.scrollTop = box.scrollHeight;
    if (pendingAct) {
      setTimeout(() => executeMimiAction(pendingAct), 550);
    }
    return;
  } catch {
    aiChatHistory.pop();
    await openAiAssistantModal('chat', true);
  }
}


function executeMimiActionByHistory(idx) {
  const item = aiChatHistory[Number(idx)];
  if (!item || !item.action) {
    showToast('Không tìm thấy lệnh mở nhanh tương ứng.');
    return;
  }
  executeMimiAction(item.action);
}

async function executeMimiAction(action) {
  if (!action || !action.type) return;
  const actType = String(action.type).trim().toUpperCase();
  clearModalBackStack();
  try {
    switch (actType) {
      case 'OPEN_VOUCHER': {
        if (guardAdminReadOnly()) return;
        const items = (action.items || []).map((it) => ({
          product_id: it.product_id,
          to_product_id: it.product_id,
          unit_id: it.unit_id,
          conversion_rate: 1,
          qty_input: it.qty,
          to_qty_base: it.qty,
          unit_price: it.unit_price,
          location_id: '',
          _touched: true
        }));
        const prefill = items.length || action.partner_id || action.note
          ? {
              warehouse_id: state.activeWarehouseId || state.master?.warehouses?.[0]?.id,
              partner_id: action.partner_id || '',
              note: action.note || 'Lập nhanh bởi Quản gia Mimi',
              items
            }
          : null;
        openVoucherModal(action.voucher_type || 'PX', prefill);
        showToast(`🐱 Quản gia Mimi đã mở ${action.label || 'màn hình lập phiếu'}!`);
        break;
      }
      case 'OPEN_NXT_REPORT':
        await openNXTReport();
        showToast('🐱 Quản gia Mimi đã mở Báo cáo Tổng hợp Nhập – Xuất – Tồn!');
        break;
      case 'OPEN_LOW_STOCK':
        await openMinMaxReport('UNDER');
        showToast('🐱 Quản gia Mimi đã mở Báo cáo vật tư dưới tồn tối thiểu!');
        break;
      case 'OPEN_OVER_STOCK':
        await openMinMaxReport('OVER');
        showToast('🐱 Quản gia Mimi đã mở Báo cáo vật tư vượt tồn tối đa!');
        break;
      case 'OPEN_VOUCHER_LIST':
        await openVoucherList(action.voucher_type || '', action.label || '');
        showToast('🐱 Quản gia Mimi đã mở Danh sách chứng từ!');
        break;
      case 'OPEN_PRODUCTS':
        openProductsList();
        showToast('🐱 Quản gia Mimi đã mở Danh mục hàng hóa!');
        break;
      case 'OPEN_PARTNERS': {
        const pt = String(action.partner_type || '').toUpperCase();
        const mappedPt = (pt === 'SUPPLIER' || pt === 'NCC') ? 'NCC' : 'BO_PHAN';
        openPartnersList(mappedPt);
        showToast('🐱 Quản gia Mimi đã mở Danh mục đối tượng!');
        break;
      }
      case 'OPEN_CLOUD_SYNC':
        await openCloudSyncHub();
        showToast('🐱 Quản gia Mimi đã mở Đồng bộ đám mây!');
        break;
      case 'OPEN_SAFE_VAULT':
        await openSafeVaultModal();
        showToast('🐱 Quản gia Mimi đã mở Kho Sao lưu An toàn!');
        break;
      case 'OPEN_QUICK_SEARCH':
        openQuickSearch();
        break;
      case 'OPEN_STOCK_CARD':
        openStockCardModal();
        break;
      case 'OPEN_YEAR_END_AUDIT':
        openYearEndStockCheckModal();
        break;
      case 'OPEN_THEME_SETTINGS':
        openThemeAndAvatarModal();
        break;
      case 'OPEN_BARCODE':
        openBarcodePrintModal();
        break;
      case 'OPEN_EXCEL_IMPORT':
        if (guardAdminReadOnly()) return;
        closeModal(true);
        importProductsExcel();
        break;
      case 'OPEN_COMPANY_INFO':
        openCompanyInfoOnlyModal();
        break;
      default:
        showToast(`⚠️ Lệnh mở nhanh chưa hỗ trợ: ${actType}`);
        break;
    }
  } catch (err) {
    showToast(`⚠️ Không mở được chức năng: ${err?.message || err}`);
  }
}

async function pickAiVoucherImageUI() {
  const res = await callApi(window.api.aiPickImage());
  if (!res) return;
  aiSelectedImage = res;
  const el = document.getElementById('aiImgName');
  if (el) el.textContent = res.fileName;
  showToast(`Đã chọn ảnh: ${res.fileName}`);
}

function renderAiParsedPreviewHtml() {
  if (!aiLastParsedVoucher) return '';
  const r = aiLastParsedVoucher;
  const rows = (r.matched || []).map((it) => `
    <tr>
      <td><b>${escHtml(it.code)}</b></td>
      <td>${escHtml(it.name)}</td>
      <td>${escHtml(it.unit_name || '')}</td>
      <td class="num"><b>${fmtNum(it.qty)}</b></td>
      <td class="num">${fmtNum(it.unit_price)}</td>
    </tr>
  `).join('') || '<tr><td colspan="5" style="text-align:center;color:#b45309">Không ghép được mã vật tư nào.</td></tr>';

  const unmatchedHtml = (r.unmatched || []).length
    ? `<div style="margin-top:8px;padding:8px 10px;background:#fef2f2;border:1px solid #fecaca;border-radius:5px;font-size:12.5px;color:#991b1b"><b>⚠️ Chưa khớp mã trong danh mục (${r.unmatched.length} dòng):</b> ${r.unmatched.map((u) => `${escHtml(u.raw_name)} (SL: ${u.qty})`).join('; ')}</div>`
    : '';

  return `
    <div style="border:1px solid #86efac;background:#f0fdf4;border-radius:6px;padding:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
        <div style="font-size:13px;color:#166534"><b>✅ AI đã ghép thành công ${r.matched.length} dòng vật tư</b>${r.partner_name ? ` — Đối tượng: <b>${escHtml(r.partner_name)}</b>` : ''}</div>
        ${r.matched.length > 0 ? `<button type="button" class="btn btn-success" onclick="applyAiParsedToVoucher()">✅ Đổ ${r.matched.length} dòng vào màn hình Lập phiếu</button>` : ''}
      </div>
      <table class="data-table">
        <thead><tr><th>Mã</th><th>Tên vật tư khớp trong kho</th><th>ĐVT</th><th class="num">SL</th><th class="num">Đơn giá</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${unmatchedHtml}
    </div>
  `;
}

async function runAiParseVoucherUI() {
  const voucherType = document.getElementById('aiVoucherType')?.value || 'PX';
  const textInput = document.getElementById('aiVoucherText')?.value?.trim() || '';
  if (!textInput && !aiSelectedImage) {
    return appAlert('Vui lòng dán tin nhắn Zalo hoặc chọn ảnh phiếu giao hàng trước khi bấm phân tích!');
  }
  const btn = document.getElementById('btnAiParse');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Quản gia Mimi đang đọc & ghép mã...'; }
  setMimiState('thinking', 'Đợi Quản gia Mimi đọc phiếu & ghép mã VT nha! 🐾');
  try {
    aiLastParsedVoucher = await callApi(window.api.aiParseVoucher({
      warehouseId: state.activeWarehouseId || null,
      voucherType,
      textInput,
      imagePath: aiSelectedImage?.filePath || ''
    }));
    const wrap = document.getElementById('aiParsePreview');
    if (wrap) wrap.innerHTML = renderAiParsedPreviewHtml();
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '✨ Quản gia Mimi Phân tích & Ghép mã vật tư'; }
    setMimiState('excited', 'Ghép mã xong rồi nè! Kiểm tra lại rồi đổ vào phiếu nha 🐱');
  }
}

function applyAiParsedToVoucher() {
  if (!aiLastParsedVoucher || !aiLastParsedVoucher.matched?.length) return;
  const r = aiLastParsedVoucher;
  const items = r.matched.map((it) => ({
    product_id: it.product_id,
    to_product_id: it.product_id,
    unit_id: it.unit_id,
    conversion_rate: 1,
    qty_input: it.qty,
    to_qty_base: it.qty,
    unit_price: it.unit_price,
    location_id: '',
    _touched: true
  }));
  clearModalBackStack();
  openVoucherModal(r.voucher_type || 'PX', {
    warehouse_id: state.activeWarehouseId || state.master.warehouses[0]?.id,
    partner_id: r.partner_id || '',
    note: r.note || 'Lập tự động từ Quản gia Mimi (AI)',
    items
  });
  showToast(`🤖 Đã đổ ${items.length} vật tư vào phiếu! Kiểm tra lại rồi bấm Lưu nhé.`);
}

async function testAiConfigUI() {
  const apiKey = document.getElementById('aiApiKeyInput')?.value?.trim() || '';
  const model = document.getElementById('aiModelSelect')?.value || 'auto';
  const btn = document.getElementById('btnTestAiCfg');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang kiểm tra kết nối...'; }
  setMimiState('thinking', 'Đợi Quản gia Mimi gọi sang máy chủ Google nha! 🔍');
  try {
    const res = await callApi(window.api.aiTestConnection({ apiKey, model }));
    await callApi(window.api.aiSaveConfig({ apiKey, model }));
    setMimiState('excited', 'Kết nối thành công rồi ạ! 🐱✨');
    await appAlert(`${res.reply}\n(Model đang dùng: ${res.modelUsed})\n\n✅ Đã tự động lưu cấu hình API Key an toàn trên máy!`, '🐱 Quản gia Mimi kết nối thành công');
    openAiAssistantModal('chat', true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔍 Kiểm tra kết nối & Tự lưu'; }
  }
}

async function saveAiConfigUI() {
  const apiKey = document.getElementById('aiApiKeyInput')?.value?.trim() || '';
  const model = document.getElementById('aiModelSelect')?.value || 'auto';
  await callApi(window.api.aiSaveConfig({ apiKey, model }));
  showToast('🤖 Đã lưu cấu hình Trợ lý Kho AI!');
  openAiAssistantModal('chat', true);
}

// ==================== QUẢN GIA MIMI AI PET CONTROLLER ====================
const MIMI_SPRITES = {
  idle: 'assets/mimi/mimi_idle.png',
  lick: 'assets/mimi/mimi_lick.png',
  whisker: 'assets/mimi/mimi_whisker.png',
  ball: 'assets/mimi/mimi_ball.png',
  excited: 'assets/mimi/mimi_idle.png',
  thinking: 'assets/mimi/mimi_whisker.png',
  tet: 'assets/mimi/mimi_tet.png',
  midautumn: 'assets/mimi/mimi_midautumn.png',
  national: 'assets/mimi/mimi_national.png',
  noel: 'assets/mimi/mimi_noel.png'
};

// Lịch Lễ Hội Việt Nam (Dương lịch + Âm lịch 2025–2035) để Quản gia Mimi tự đổi trang phục & chúc mừng
const VN_LUNAR_HOLIDAYS = {
  // Mùng 1 Tết Nguyên Đán (YYYY-MM-DD)
  tet: {
    2025: '2025-01-29', 2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26',
    2029: '2029-02-13', 2030: '2030-02-03', 2031: '2031-01-23', 2032: '2032-02-11',
    2033: '2033-01-31', 2034: '2034-02-19', 2035: '2035-02-08'
  },
  // Giỗ Tổ Hùng Vương 10/3 Âm lịch
  hungvuong: {
    2025: '2025-04-07', 2026: '2026-04-26', 2027: '2027-04-16', 2028: '2028-04-04',
    2029: '2029-04-23', 2030: '2030-04-12', 2031: '2031-04-02', 2032: '2032-04-20',
    2033: '2033-04-09', 2034: '2034-04-28', 2035: '2035-04-17'
  },
  // Tết Trung Thu 15/8 Âm lịch
  trungthu: {
    2025: '2025-10-06', 2026: '2026-09-25', 2027: '2027-09-15', 2028: '2028-10-03',
    2029: '2029-09-22', 2030: '2030-09-12', 2031: '2031-10-01', 2032: '2032-09-19',
    2033: '2033-09-08', 2034: '2034-09-27', 2035: '2035-09-16'
  }
};

function _daysDiff(dateA, isoB) {
  if (!isoB) return 999;
  const b = new Date(isoB + 'T00:00:00');
  const a = new Date(dateA.getFullYear(), dateA.getMonth(), dateA.getDate());
  return Math.round((a - b) / 86400000);
}

function getActiveVnHoliday(now = new Date()) {
  let override = 'auto';
  try { override = localStorage.getItem('nghia_kwa_mimi_costume') || 'auto'; } catch {}

  const presets = {
    tet: {
      id: 'tet', name: 'Tết Nguyên Đán', sprite: 'tet', fx: '🧧', badge: '🧧 Tết',
      wishes: [
        '🧧 Chúc Mừng Năm Mới! Quản gia Mimi chúc Xí nghiệp An Khang – Thịnh Vượng – Vạn Sự Như Ý!',
        '🌸 Meo~ Mặc áo dài đỏ cầm lì xì trực kho, chúc năm mới kho luôn đủ đầy, suôn sẻ cả năm!'
      ]
    },
    midautumn: {
      id: 'midautumn', name: 'Tết Trung Thu', sprite: 'midautumn', fx: '🏮', badge: '🏮 Trung Thu',
      wishes: [
        '🏮 Chúc Tết Trung Thu vui vẻ, đầm ấm bên gia đình nhé! Quản gia Mimi đang rước đèn ông sao đây~',
        '🥮 Meo~ Rằm tháng 8 trăng tròn, chúc anh chị em Xí nghiệp Trung Thu ngọt ngào hạnh phúc!'
      ]
    },
    national: {
      id: 'national', name: 'Lễ Quốc Khánh & 30/4', sprite: 'national', fx: '🇻🇳', badge: '🇻🇳 Lễ VN',
      wishes: [
        '🇻🇳 Chào mừng Ngày Lễ Lớn của dân tộc! Quản gia Mimi mặc áo cờ đỏ sao vàng trực kho đây ạ!',
        '⭐ Chúc anh chị em kỳ nghỉ lễ thật vui vẻ, bình an và tràn đầy năng lượng!'
      ]
    },
    noel: {
      id: 'noel', name: 'Giáng Sinh (Noel)', sprite: 'noel', fx: '🎄', badge: '🎄 Noel',
      wishes: [
        '🎄 Giáng Sinh An Lành! Quản gia Mimi mang hộp quà Noel đến chúc bạn thật nhiều niềm vui!',
        '❄️ Meo~ Merry Christmas! Chúc Xí nghiệp mùa Noel ấm áp và một năm mới rực rỡ!'
      ]
    }
  };

  if (override === 'default') return null;
  if (presets[override]) return presets[override];

  // Chế độ TỰ ĐỘNG theo lịch lễ hội Việt Nam (Dương lịch + Âm lịch)
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();

  // Tết Nguyên Đán (từ 27 Tết đến Mùng 6 Tết: diff từ -4 đến +5)
  const diffTet = _daysDiff(now, VN_LUNAR_HOLIDAYS.tet[y]);
  if (diffTet >= -4 && diffTet <= 5) return presets.tet;

  // Tết Dương Lịch (31/12 – 02/01)
  if ((m === 12 && d === 31) || (m === 1 && d <= 2)) {
    return {
      ...presets.tet,
      name: 'Tết Dương Lịch',
      badge: '🎆 Năm Mới',
      wishes: [
        `🎆 Chúc Mừng Năm Mới ${m === 12 ? y + 1 : y}! Quản gia Mimi chúc cả Xí nghiệp một năm thuận lợi, thành công!`,
        '🧧 Khai xuân rực rỡ, xuất nhập kho hanh thông, số liệu chuẩn 100% ạ!'
      ]
    };
  }

  // Giỗ Tổ Hùng Vương (10/3 Âm lịch, ±1 ngày)
  const diffHV = _daysDiff(now, VN_LUNAR_HOLIDAYS.hungvuong[y]);
  if (diffHV >= -1 && diffHV <= 1) {
    return {
      ...presets.national,
      name: 'Giỗ Tổ Hùng Vương (10/3 ÂL)',
      badge: '🇻🇳 Giỗ Tổ',
      wishes: [
        '🇻🇳 Dù ai đi ngược về xuôi, nhớ ngày Giỗ Tổ mùng mười tháng ba! Chúc bạn kỳ nghỉ lễ bình an ạ!'
      ]
    };
  }

  // 30/4 - 1/5 (29/04 – 02/05)
  if ((m === 4 && d >= 29) || (m === 5 && d <= 2)) {
    return {
      ...presets.national,
      name: 'Lễ 30/4 & Quốc tế Lao động 1/5',
      badge: '🇻🇳 30/4 - 1/5',
      wishes: [
        '🇻🇳 Chào mừng ngày Giải phóng Miền Nam 30/4 & Quốc tế Lao động 1/5! Chúc anh chị em nghỉ lễ vui vẻ!'
      ]
    };
  }

  // Tết Trung Thu (13/8 – 16/8 Âm lịch: diff từ -2 đến +1)
  const diffTT = _daysDiff(now, VN_LUNAR_HOLIDAYS.trungthu[y]);
  if (diffTT >= -2 && diffTT <= 1) return presets.midautumn;

  // Quốc Khánh 2/9 (01/09 – 03/09)
  if (m === 9 && d >= 1 && d <= 3) {
    return {
      ...presets.national,
      name: 'Quốc Khánh 2/9',
      badge: '🇻🇳 2/9',
      wishes: [
        '🇻🇳 Chúc Mừng Ngày Quốc Khánh 2/9! Quản gia Mimi tự hào mặc áo cờ đỏ sao vàng trực kho ạ!'
      ]
    };
  }

  // Quốc tế Phụ nữ 8/3 & Phụ nữ Việt Nam 20/10
  if ((m === 3 && d === 8) || (m === 10 && d === 20)) {
    const label = m === 3 ? '8/3 Quốc tế Phụ nữ' : '20/10 Phụ nữ Việt Nam';
    return {
      id: 'women', name: label, sprite: 'idle', fx: '💐', badge: `💐 ${m === 3 ? '8/3' : '20/10'}`,
      wishes: [
        `💐 Chúc mừng ngày ${label}! Quản gia Mimi chúc các chị em Xí nghiệp luôn xinh đẹp, rạng rỡ và hạnh phúc!`
      ]
    };
  }

  // Ngày Nhà giáo Việt Nam 20/11
  if (m === 11 && d === 20) {
    return {
      id: 'teacher', name: 'Ngày Nhà giáo VN 20/11', sprite: 'idle', fx: '💐', badge: '💐 20/11',
      wishes: ['💐 Chúc mừng Ngày Nhà giáo Việt Nam 20/11 thật nhiều sức khỏe và niềm vui ạ!']
    };
  }

  // Lễ Giáng Sinh Noel (22/12 – 26/12)
  if (m === 12 && d >= 22 && d <= 26) return presets.noel;

  return null;
}

function openMimiWardrobeModal() {
  let current = 'auto';
  try { current = localStorage.getItem('nghia_kwa_mimi_costume') || 'auto'; } catch {}
  const activeHol = getActiveVnHoliday();
  const card = (id, img, title, sub) => `
    <button type="button" onclick="selectMimiCostume('${id}')" style="display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px;border-radius:10px;border:2px solid ${current === id ? '#7c3aed' : '#cbd5e1'};background:${current === id ? '#f5f3ff' : '#fff'};cursor:pointer;text-align:center">
      <img src="${img}" style="width:74px;height:74px;object-fit:contain"/>
      <div style="font-weight:700;font-size:13px;color:#1e293b">${title}</div>
      <div style="font-size:11.5px;color:#64748b">${sub}</div>
    </button>
  `;
  openModal('👘 Tủ đồ Lễ hội Việt Nam của Quản gia Mimi', `
    <div style="background:#f5f3ff;border:1px solid #ddd6fe;color:#4c1d95;padding:9px 12px;border-radius:6px;font-size:12.5px;margin-bottom:12px">
      Chế độ <b>Tự động theo lịch lễ VN</b> sẽ tự nhận diện <b>Tết Dương Lịch, Tết Nguyên Đán, 8/3, Giỗ Tổ Hùng Vương 10/3 ÂL, 30/4–1/5, Trung Thu 15/8 ÂL, Quốc Khánh 2/9, 20/10, 20/11 và Noel</b> để tự thay trang phục & chúc mừng! Bạn cũng có thể bấm mặc thử ngay bên dưới:
    </div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">
      ${card('auto', 'assets/mimi/mimi_idle.png', '✨ Tự động theo lịch VN', activeHol ? `Hôm nay: ${activeHol.name}` : 'Ngày thường mặc Vest')}
      ${card('default', 'assets/mimi/mimi_idle.png', '👔 Vest Thủ Kho', 'Trang phục mặc định')}
      ${card('tet', 'assets/mimi/mimi_tet.png', '🧧 Áo Dài Tết', 'Tết Nguyên Đán & 1/1')}
      ${card('midautumn', 'assets/mimi/mimi_midautumn.png', '🏮 Đèn Ông Sao', 'Tết Trung Thu 15/8 ÂL')}
      ${card('national', 'assets/mimi/mimi_national.png', '🇻🇳 Cờ Đỏ Sao Vàng', '30/4, 2/9 & Giỗ Tổ 10/3')}
      ${card('noel', 'assets/mimi/mimi_noel.png', '🎄 Giáng Sinh Noel', 'Noel 24–25/12')}
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

function selectMimiCostume(id) {
  try { localStorage.setItem('nghia_kwa_mimi_costume', id); } catch {}
  closeModal();
  const hol = getActiveVnHoliday();
  if (hol) {
    setMimiState('idle', hol.wishes[0], 6500);
    showToast(`👘 Quản gia Mimi đã mặc trang phục: ${hol.name}!`);
  } else {
    setMimiState('excited', 'Quản gia Mimi đã thay lại bộ Vest thủ kho lịch lãm rồi ạ! 👔', 4500);
    showToast('👔 Quản gia Mimi đã chuyển về trang phục mặc định!');
  }
}

const MIMI_FX = {
  idle: '',
  lick: '🐾',
  whisker: '✨',
  ball: '🧶',
  stretch: '💫',
  sleep: '💤',
  excited: '💛',
  thinking: '🔍'
};

const MIMI_AURA_COLORS = {
  default: 'transparent',
  tet: 'radial-gradient(circle, rgba(251,191,36,0.7), rgba(220,38,38,0.25))',
  spring: 'radial-gradient(circle, rgba(244,114,182,0.65), rgba(20,184,166,0.2))',
  summer: 'radial-gradient(circle, rgba(250,204,21,0.65), rgba(56,189,248,0.25))',
  autumn: 'radial-gradient(circle, rgba(245,158,11,0.65), rgba(180,83,9,0.2))',
  winter: 'radial-gradient(circle, rgba(147,197,253,0.7), rgba(37,99,235,0.2))',
  midautumn: 'radial-gradient(circle, rgba(253,224,71,0.75), rgba(67,56,202,0.25))',
  noel: 'radial-gradient(circle, rgba(239,68,68,0.55), rgba(22,163,74,0.3))',
  national: 'radial-gradient(circle, rgba(250,204,21,0.7), rgba(220,38,38,0.3))'
};

const MIMI_LINES = {
  idle: [
    'Kho sạch, số đẹp, tâm hồn thanh thản — châm ngôn sống của Mèo Thủ Kho! 😼',
    'Đố bạn biết trong kho có bao nhiêu cái co PVC? Không nhớ thì bấm hỏi Mimi liền nha! 🧮',
    'Mimi có 4 chân nên chạy kiểm kho nhanh gấp đôi người thường đó nha~ 🐾',
    'Nghe đồn ai hay kiểm tra tồn kho đều đặn là cuối năm kiểm kê không bao giờ lệch 1 cái! ✅',
    'Nước chảy đều thì dân vui, vật tư đủ thì đội thi công cười tươi! 💧😄',
    'Bấm em một cái đi, ngồi im một mình Mimi buồn lắm đó~ 🐱',
    'Làm việc nhớ ngồi thẳng lưng và uống ngụm nước nha, Mimi nhắc nhẹ đó! 🥤'
  ],
  lick: [
    'Chân phải sạch bong kin kít thì bấm bàn phím mới không bị gõ nhầm số 0! 🐾',
    'Đang spa bộ móng chuẩn 5 sao để lát nữa ký duyệt hồ sơ cho đẹp~ 💅🐱',
    'Liếm chân xong là thơm mùi xà phòng, mời bạn tiếp tục nhập xuất kho ạ! 🫧',
    'Mèo chuyên nghiệp: sáng kiểm kho, trưa liếm chân, chiều chốt sổ! 🐾'
  ],
  whisker: [
    'Vuốt râu chỉnh vest cho bảnh, lỡ sếp đi ngang nhìn thấy còn khen! 👔😼',
    'Râu Mimi là radar đó, hễ vật tư nào sắp hết là râu rung liền! 📡✨',
    'Đang vuốt râu suy nghĩ xem hôm nay đội thi công có mượn thêm đồng hồ nước không~ 🤔',
    'Thủ kho đẳng cấp là râu phải thẳng tắp như hàng cột Excel! 📊😼'
  ],
  ball: [
    'Lăn cuộn len tập thể dục chống đau vai gáy đây~ Bạn cũng xoay cổ tí nha! 🧶',
    'Meo meo~ Cuộn len này lăn nhanh y như tốc độ bạn bấm Enter thêm dòng vậy! ⚡🧶',
    'Chơi bóng 30 giây nạp năng lượng, cần tra mã vật tư cứ hú Mimi đứng dậy liền! 🏀🐱',
    'Suýt nữa thì bắt được quả bóng... mà thôi, công việc kho vẫn quan trọng hơn! 🧶😄'
  ],
  stretch: [
    'Ưỡn lưng một cái nghe rắc rắc đã quá trời~ Bạn ngồi lâu rồi cũng vươn vai theo Mimi đi! 💫',
    'Giãn gân cốt nạp 100% pin, sẵn sàng lập 50 phiếu xuất kho không biết mệt! 🔋🐱',
    'Vươn vai cao lên nào — chúc tồn kho luôn đẹp, không thiếu không dư! 💫'
  ],
  sleep: [
    'Khò khò... mơ thấy kho đầy ắp ống nhựa, không thiếu một con bulon nào~ 💤',
    'Chợp mắt 5 giây thôi nha, ai gõ phím là Mimi bật dậy liền! 😴🐱',
    'Mimi đang sạc pin bằng giấc ngủ trưa, đừng giật mình nha~ 💤'
  ]
};

function buildMimiTimeGreeting(empName) {
  const h = new Date().getHours();
  const morning = [
    `Chào ${empName}! Sáng nay uống cà phê chưa, vào kho cùng Mimi chiến đấu nhẹ nhàng nào! ☕🐱`,
    `Chào ${empName}! Chúc một buổi sáng năng lượng tràn đầy, xuất phiếu mượt như nước chảy! 💧✨`,
    `Meo~ Chào ${empName}! Mimi trực kho từ sáng sớm rồi, sổ sách gọn gàng chờ bạn đó!`
  ];
  const noon = [
    `Chào ${empName}! Ăn trưa ngon miệng nha, ăn no rồi mới có sức cân kho cùng Mimi! 🍱😸`,
    `Meo~ Buổi trưa dễ buồn ngủ lắm, có Mimi trực phụ ở đây rồi, cứ từ từ làm nhé!`
  ];
  const afternoon = [
    `Chào ${empName}! Buổi chiều cố lên xíu nữa là xong việc rồi, Mimi cổ vũ bạn hết mình! 💪🐱`,
    `Chào ${empName}! Giờ này vẫn chăm chỉ kiểm kho là xứng đáng thưởng 10 điểm luôn đó! 🌟`
  ];
  const pool = (h >= 5 && h < 11) ? morning : (h >= 11 && h < 14) ? noon : afternoon;
  return pool[Math.floor(Math.random() * pool.length)];
}

let mimiIdleTimer = null;
let mimiBubbleTimer = null;
let mimiCurrentState = 'idle';
let mimiDragBound = false;
let mimiLastGestureIdx = -1;

function getResolvedMimiOutfit() {
  const manualCostume = (() => { try { return localStorage.getItem('nghia_kwa_mimi_costume') || 'auto'; } catch { return 'auto'; } })();
  const resolvedTheme = window.ThemeEngine ? window.ThemeEngine.resolveActiveTheme() : null;
  if (manualCostume && manualCostume !== 'auto') {
    const mapBadge = {
      default: null, tet: '🧧 Tết', spring: '🌸 Xuân', summer: '☀️ Hè',
      autumn: '🍂 Thu', winter: '❄️ Đông', midautumn: '🏮 Trung Thu',
      noel: '🎄 Noel', national: '🇻🇳 Đại lễ'
    };
    return { outfitId: manualCostume, badge: mapBadge[manualCostume] || null, fx: '' };
  }
  if (resolvedTheme) {
    const outfitId = resolvedTheme.theme?.mimiOutfit || 'default';
    const badge = resolvedTheme.mode === 'auto'
      ? (resolvedTheme.autoCtx?.badge || null)
      : (resolvedTheme.themeId === 'default' ? null : resolvedTheme.theme?.badge);
    const fx = resolvedTheme.mode === 'auto' ? (resolvedTheme.autoCtx?.fx || '') : '';
    return { outfitId, badge, fx };
  }
  return { outfitId: 'default', badge: null, fx: '' };
}

window.syncMimiWithActiveTheme = function () {
  setMimiState(mimiCurrentState || 'idle', null, 0);
};

function setMimiState(mode = 'idle', customSpeech = null, bubbleDurationMs = 5200) {
  const wrap = document.getElementById('mimiSpriteWrap');
  const img = document.getElementById('mimiImg');
  const fx = document.getElementById('mimiFx');
  const outfitLayer = document.getElementById('mimiOutfitLayer');
  const auraEl = document.getElementById('mimiAura');
  const widget = document.getElementById('mimiWidget');
  if (!wrap || !img || !widget || widget.classList.contains('hidden')) return;

  mimiCurrentState = mode;
  const { outfitId, badge, fx: outfitFx } = getResolvedMimiOutfit();
  const baseMode = (mode === 'stretch' || mode === 'sleep') ? 'idle' : mode;
  const hasFullHolidayPng = ['tet', 'midautumn', 'national', 'noel'].includes(outfitId) && MIMI_SPRITES[outfitId];
  const useFullHolidayPng = hasFullHolidayPng && (mode === 'idle' || mode === 'excited' || mode === 'stretch' || mode === 'sleep');

  img.src = useFullHolidayPng ? MIMI_SPRITES[outfitId] : (MIMI_SPRITES[baseMode] || MIMI_SPRITES.idle);

  if (outfitLayer) {
    const svgMap = window.ThemeEngine?.MIMI_OUTFIT_SVGS || {};
    outfitLayer.innerHTML = (!useFullHolidayPng && outfitId !== 'default' && svgMap[outfitId]) ? svgMap[outfitId] : '';
  }
  if (auraEl) {
    const auraBg = MIMI_AURA_COLORS[outfitId] || 'transparent';
    auraEl.style.background = auraBg;
    auraEl.classList.toggle('active', outfitId !== 'default');
  }

  if (fx) fx.textContent = MIMI_FX[mode] || outfitFx || '';
  wrap.className = `mimi-sprite-wrap mimi-state-${mode}`;
  const tagEl = document.getElementById('mimiNameTag');
  if (tagEl) {
    tagEl.innerHTML = badge
      ? `<span class="mimi-dot"></span> Quản gia Mimi · ${escHtml(badge)}`
      : '<span class="mimi-dot"></span> Quản gia Mimi';
  }

  if (customSpeech && !widget.classList.contains('mimi-minimized')) {
    showMimiBubble(customSpeech, bubbleDurationMs);
  }
}

// ==================== CÀI ĐẶT GIAO DIỆN, LỄ HỘI VN, TRANG PHỤC MIMI & AVATAR ====================
function openThemeAndAvatarModal() {
  const TE = window.ThemeEngine;
  if (!TE) return;
  const currentMode = TE.getSavedThemeMode();
  const resolved = TE.resolveActiveTheme();
  const autoCtx = resolved.autoCtx;
  const particlesOn = TE.getParticlesEnabled();
  const currentAvatarUrl = TE.getUserAvatarUrl(state.user?.username);
  const savedAvatarKey = (() => { try { return localStorage.getItem(`nghia_kwa_avatar_${String(state.user?.username || 'guest').toLowerCase()}`) || ''; } catch { return ''; } })();

  const autoCard = `
    <button type="button" class="theme-card ${currentMode === 'auto' ? 'active' : ''}" onclick="selectAppThemeUI('auto')">
      <div class="theme-swatches">
        <span class="theme-swatch-dot" style="background:linear-gradient(135deg,#dc2626,#f59e0b)"></span>
        <span class="theme-swatch-dot" style="background:linear-gradient(135deg,#0d9488,#ec4899)"></span>
        <span class="theme-swatch-dot" style="background:linear-gradient(135deg,#4338ca,#38bdf8)"></span>
      </div>
      <div style="font-weight:700;font-size:13px;color:#0f172a">✨ Tự động theo Lịch VN</div>
      <div style="font-size:11.5px;color:#475569;margin-top:2px">Hôm nay: <b>${escHtml(autoCtx.holidayName)}</b> (${escHtml(autoCtx.lunarLabel)})</div>
    </button>
  `;

  const themeCards = Object.values(TE.THEMES).map((t) => `
    <button type="button" class="theme-card ${currentMode === t.id ? 'active' : ''}" onclick="selectAppThemeUI('${t.id}')">
      <div class="theme-swatches">
        ${t.swatch.map((c) => `<span class="theme-swatch-dot" style="background:${c}"></span>`).join('')}
      </div>
      <div style="font-weight:700;font-size:13px;color:#0f172a">${escHtml(t.name)}</div>
      <div style="font-size:11.5px;color:#64748b;margin-top:2px">${escHtml(t.desc)}</div>
    </button>
  `).join('');

  const avatarCards = TE.ACCOUNTING_AVATARS.map((av) => {
    const url = TE.avatarToDataUrl(av);
    return `
      <button type="button" class="avatar-opt ${savedAvatarKey === av.id ? 'active' : ''}" onclick="selectAccountingAvatarUI('${av.id}')">
        <img src="${url}" alt="${escHtml(av.label)}" />
        <span>${escHtml(av.label)}</span>
      </button>
    `;
  }).join('');

  openModal('🎨 Cài đặt Giao diện, Lễ hội Việt Nam & Avatar nhân viên', `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:10px 12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;margin-bottom:14px">
      <div style="font-size:13px;color:#1e293b">
        📅 <b>Lịch hôm nay:</b> Dương lịch <b>${escHtml(autoCtx.solarLabel)}</b> — Âm lịch <b>${escHtml(autoCtx.lunarLabel)}</b>
        · Tự động nhận diện: <b>${escHtml(autoCtx.holidayName)}</b> (Mèo Mimi tự đổi trang phục đồng bộ theo giao diện)
      </div>
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;cursor:pointer;color:#0f172a">
        <input type="checkbox" ${particlesOn ? 'checked' : ''} onchange="toggleThemeParticlesUI(this.checked)" />
        Hiệu ứng hoa / tuyết / lá rơi nhẹ
      </label>
    </div>

    <div style="font-weight:700;font-size:14px;color:#0f172a;margin-bottom:8px">1. Chọn giao diện ứng dụng (tự đồng bộ trang phục Mèo Mimi)</div>
    <div class="theme-grid" style="margin-bottom:18px">
      ${autoCard}
      ${themeCards}
    </div>

    <div style="font-weight:700;font-size:14px;color:#0f172a;margin-bottom:8px">2. Avatar nhân viên (${escHtml(state.user?.full_name || '')})</div>
    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;margin-bottom:10px">
      <div style="width:52px;height:52px;border-radius:50%;overflow:hidden;border:2px solid #2563eb;background:#e0f2fe;display:flex;align-items:center;justify-content:center;font-size:24px;flex-shrink:0">
        ${currentAvatarUrl ? `<img src="${currentAvatarUrl}" style="width:100%;height:100%;object-fit:cover"/>` : '👤'}
      </div>
      <div style="flex:1;min-width:180px">
        <div style="font-weight:700;font-size:13px;color:#0f172a">Tải ảnh đại diện từ Album máy tính</div>
        <div style="font-size:12px;color:#64748b">Tự động cắt tròn & nén gọn, hiển thị ngay trên thanh tiêu đề</div>
      </div>
      <label class="btn btn-primary" style="cursor:pointer;margin:0">
        🖼️ Chọn ảnh từ Album
        <input type="file" accept="image/*" style="display:none" onchange="handleUploadAvatarUI(this)" />
      </label>
      ${currentAvatarUrl ? `<button type="button" class="btn btn-secondary" onclick="resetUserAvatarUI()">↩️ Mặc định</button>` : ''}
    </div>

    <div style="font-size:12.5px;font-weight:600;color:#475569;margin-bottom:6px">Hoặc chọn nhanh Icon chủ đề Kế toán / Thủ kho gợi ý:</div>
    <div class="avatar-grid">${avatarCards}</div>
  `, `<button type="button" class="btn btn-primary" onclick="closeModal(true)">Xong</button>`);
}

function selectAppThemeUI(id) {
  try {
    localStorage.setItem('nghia_kwa_theme_mode', id);
    localStorage.setItem('nghia_kwa_mimi_costume', 'auto');
  } catch {}
  const resolved = window.ThemeEngine.applyAppTheme(true);
  setMimiState('excited', `Meo~ Giao diện "${resolved.theme.name}" đẹp quá đi! Em đã thay đồ đồng bộ rồi ạ! ✨`, 4800);
  openThemeAndAvatarModal();
  showToast(`🎨 Đã áp dụng giao diện: ${id === 'auto' ? 'Tự động theo Lịch VN (' + resolved.autoCtx.holidayName + ')' : resolved.theme.name}`);
}

function toggleThemeParticlesUI(checked) {
  try { localStorage.setItem('nghia_kwa_theme_particles', checked ? '1' : '0'); } catch {}
  window.ThemeEngine.applyAppTheme(false);
  showToast(checked ? '✨ Đã bật hiệu ứng mùa/lễ hội nhẹ!' : 'Đã tắt hiệu ứng rơi nền.');
}

function selectAccountingAvatarUI(avatarId) {
  if (!state.user) return;
  window.ThemeEngine.setUserAvatarValue(state.user.username, avatarId);
  renderHeaderUserAndWarehouses();
  openThemeAndAvatarModal();
  showToast('✅ Đã cập nhật Avatar nhân viên!');
}

function handleUploadAvatarUI(input) {
  const file = input?.files?.[0];
  if (!file || !state.user) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const size = 160;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const minSide = Math.min(img.width, img.height);
      const sx = (img.width - minSide) / 2;
      const sy = (img.height - minSide) / 2;
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      window.ThemeEngine.setUserAvatarValue(state.user.username, dataUrl);
      renderHeaderUserAndWarehouses();
      openThemeAndAvatarModal();
      showToast('🖼️ Đã cập nhật ảnh đại diện từ Album!');
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function resetUserAvatarUI() {
  if (!state.user) return;
  window.ThemeEngine.setUserAvatarValue(state.user.username, null);
  renderHeaderUserAndWarehouses();
  openThemeAndAvatarModal();
  showToast('Đã đưa Avatar về mặc định.');
}

const MIMI_SLEEP_INACTIVITY_MS = 10 * 60 * 1000; // 10 phút không gọi -> Mimi thu nhỏ đi ngủ
let mimiSleepTimer = null;

function showMimiBubble(text, durationMs = 5200, allowWhenMinimized = false) {
  const bubble = document.getElementById('mimiBubble');
  const widget = document.getElementById('mimiWidget');
  if (!bubble || !widget) return;
  if (widget.classList.contains('mimi-minimized') && !allowWhenMinimized) return;
  bubble.textContent = text;
  bubble.classList.remove('hidden');
  if (mimiBubbleTimer) clearTimeout(mimiBubbleTimer);
  mimiBubbleTimer = setTimeout(() => {
    bubble.classList.add('hidden');
  }, durationMs);
}

function resetMimiSleepTimer() {
  if (mimiSleepTimer) clearTimeout(mimiSleepTimer);
  mimiSleepTimer = setTimeout(() => {
    putMimiToSleepMode();
  }, MIMI_SLEEP_INACTIVITY_MS);
}

function putMimiToSleepMode() {
  const widget = document.getElementById('mimiWidget');
  if (!widget || widget.classList.contains('hidden')) return;
  setMimiState('sleep', null, 0);
  widget.classList.add('mimi-minimized', 'mimi-sleeping-mini');
  const tagEl = document.getElementById('mimiNameTag');
  if (tagEl) tagEl.innerHTML = '<span class="mimi-dot" style="background:#94a3b8;box-shadow:none"></span> Mimi đang ngủ 💤';
  showMimiBubble('Mimi đi ngủ, khi bạn cần gì gọi Mimi nhé 💤', 6500, true);
  showToast('💤 Mimi đi ngủ, khi bạn cần gì gọi Mimi nhé');
}

function wakeMimiFromSleepIfNeeded(announce = true) {
  const widget = document.getElementById('mimiWidget');
  if (!widget) return;
  const wasSleeping = widget.classList.contains('mimi-sleeping-mini');
  if (wasSleeping || widget.classList.contains('mimi-minimized')) {
    widget.classList.remove('mimi-minimized', 'mimi-sleeping-mini');
    try { localStorage.setItem('nghia_kwa_mimi_min', '0'); } catch {}
    if (announce) {
      const empName = state.user?.full_name || 'bạn';
      const wakeLines = [
        `Ơi! Mimi dậy rồi đây ${empName} ơi, ngủ có tí mà tỉnh như sáo liền! 🐱⚡`,
        `Meo~ Đang mơ ăn cá mà nghe ${empName} gọi là bật dậy phục vụ ngay! 🐟✨`
      ];
      setMimiState('excited', wakeLines[Math.floor(Math.random() * wakeLines.length)], 5200);
    } else {
      setMimiState('idle', null, 0);
    }
  }
}

function triggerMimiGesture(gesture) {
  wakeMimiFromSleepIfNeeded(false);
  resetMimiSleepTimer();
  const lines = MIMI_LINES[gesture] || MIMI_LINES.idle;
  const speech = lines[Math.floor(Math.random() * lines.length)];
  setMimiState(gesture, speech, 5500);
  scheduleMimiIdleLoop(9500);
}

function toggleMimiMinimize() {
  const widget = document.getElementById('mimiWidget');
  if (!widget) return;
  if (widget.classList.contains('mimi-sleeping-mini')) {
    wakeMimiFromSleepIfNeeded(true);
    resetMimiSleepTimer();
    scheduleMimiIdleLoop(8000);
    return;
  }
  const minimized = widget.classList.toggle('mimi-minimized');
  try { localStorage.setItem('nghia_kwa_mimi_min', minimized ? '1' : '0'); } catch {}
  if (minimized) {
    const bubble = document.getElementById('mimiBubble');
    if (bubble) bubble.classList.add('hidden');
  } else {
    resetMimiSleepTimer();
    setMimiState('excited', 'Quản gia Mimi quay lại trực kho rồi đây! 🐱', 4000);
  }
}

function scheduleMimiIdleLoop(delayMs = 8000) {
  if (mimiIdleTimer) clearTimeout(mimiIdleTimer);
  mimiIdleTimer = setTimeout(() => {
    const widget = document.getElementById('mimiWidget');
    if (!widget || widget.classList.contains('hidden') || widget.classList.contains('mimi-minimized')) {
      scheduleMimiIdleLoop(10000);
      return;
    }
    // Khi không bị gọi (modal AI không mở và không đang thinking), Quản gia Mimi tự diễn cử chỉ
    const modalOpen = !document.getElementById('modalOverlay')?.classList.contains('hidden');
    if (modalOpen || mimiCurrentState === 'thinking') {
      scheduleMimiIdleLoop(7000);
      return;
    }

    const cycle = ['lick', 'whisker', 'stretch', 'ball', 'sleep', 'idle'];
    mimiLastGestureIdx = (mimiLastGestureIdx + 1) % cycle.length;
    const nextGesture = cycle[mimiLastGestureIdx];

    let speech = null;
    const shouldSpeak = Math.random() < 0.72;
    if (shouldSpeak) {
      if (nextGesture === 'idle' && state.master?.products?.length) {
        const lowCount = state.master.products.filter((p) => Number(p.min_stock || 0) > 0 && Number(p.current_stock || 0) < Number(p.min_stock || 0)).length;
        if (lowCount > 0 && Math.random() < 0.5) {
          speech = `Meo! Có ${lowCount} vật tư dưới mức tồn tối thiểu đó nha! Bấm em hỏi liền! 📉`;
        }
      }
      if (!speech) {
        const arr = MIMI_LINES[nextGesture] || MIMI_LINES.idle;
        speech = arr[Math.floor(Math.random() * arr.length)];
      }
    }

    setMimiState(nextGesture, speech, 4800);
    const nextDelay = nextGesture === 'idle' ? 6500 : 8500;
    scheduleMimiIdleLoop(nextDelay);
  }, delayMs);
}

function initMimiPet() {
  const widget = document.getElementById('mimiWidget');
  if (!widget) return;
  widget.classList.remove('hidden');

  try {
    if (localStorage.getItem('nghia_kwa_mimi_min') === '1') {
      widget.classList.add('mimi-minimized');
    }
    const savedPos = JSON.parse(localStorage.getItem('nghia_kwa_mimi_pos') || 'null');
    if (savedPos && typeof savedPos.left === 'number' && typeof savedPos.top === 'number') {
      const maxL = Math.max(10, window.innerWidth - 130);
      const maxT = Math.max(10, window.innerHeight - 150);
      widget.style.left = `${Math.min(Math.max(8, savedPos.left), maxL)}px`;
      widget.style.top = `${Math.min(Math.max(8, savedPos.top), maxT)}px`;
      widget.style.right = 'auto';
      widget.style.bottom = 'auto';
    }
  } catch {}

  if (!mimiDragBound) {
    mimiDragBound = true;
    let dragging = false;
    let moved = false;
    let startX = 0, startY = 0, origLeft = 0, origTop = 0;

    widget.addEventListener('mousedown', (e) => {
      if (e.target.closest('button') || e.target.closest('#mimiBubble')) return;
      dragging = true;
      moved = false;
      const rect = widget.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) moved = true;
      if (!moved) return;
      const maxL = Math.max(10, window.innerWidth - widget.offsetWidth - 6);
      const maxT = Math.max(10, window.innerHeight - widget.offsetHeight - 6);
      const nextL = Math.min(Math.max(6, origLeft + dx), maxL);
      const nextT = Math.min(Math.max(6, origTop + dy), maxT);
      widget.style.left = `${nextL}px`;
      widget.style.top = `${nextT}px`;
      widget.style.right = 'auto';
      widget.style.bottom = 'auto';
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      if (moved) {
        const rect = widget.getBoundingClientRect();
        try { localStorage.setItem('nghia_kwa_mimi_pos', JSON.stringify({ left: rect.left, top: rect.top })); } catch {}
      } else {
        // Click trực tiếp vào Quản gia Mimi
        if (widget.classList.contains('mimi-minimized')) {
          toggleMimiMinimize();
        } else {
          openAiAssistantModal();
        }
      }
    });
  }

  // Khi vào ứng dụng, đánh thức Mimi để chào nhân viên và chúc ngày làm việc vui vẻ + chúc lễ hội
  widget.classList.remove('mimi-minimized', 'mimi-sleeping-mini');
  const empName = state.user?.full_name || 'bạn';
  const autoCtx = window.ThemeEngine ? window.ThemeEngine.detectVnAutoContext(new Date()) : null;
  const activeHol = getActiveVnHoliday();
  const holWish = (activeHol && activeHol.wishes?.length)
    ? activeHol.wishes[Math.floor(Math.random() * activeHol.wishes.length)]
    : (autoCtx && autoCtx.wishes?.length ? autoCtx.wishes[0] : '');
  const timeGreet = buildMimiTimeGreeting(empName);
  const initGreeting = holWish ? `${timeGreet} ${holWish}` : timeGreet;
  setMimiState('excited', initGreeting, 7500);
  scheduleMimiIdleLoop(9000);
  resetMimiSleepTimer();
}

function hideMimiPet() {
  const widget = document.getElementById('mimiWidget');
  if (widget) widget.classList.add('hidden');
  if (mimiIdleTimer) { clearTimeout(mimiIdleTimer); mimiIdleTimer = null; }
  if (mimiBubbleTimer) { clearTimeout(mimiBubbleTimer); mimiBubbleTimer = null; }
  if (mimiSleepTimer) { clearTimeout(mimiSleepTimer); mimiSleepTimer = null; }
}

// ==================== KHÓA TẠM THỜI ỨNG DỤNG QUA GITHUB (ADMIN GỐC) ====================
let appLockState = { locked: false, message: '', updated_at: '' };
let appLockPollTimer = null;

function isRootAdminUser() {
  return String(state.user?.username || '').toLowerCase() === 'admin';
}

function applyAppLockOverlay() {
  const ov = document.getElementById('appLockOverlay');
  if (!ov) return;
  // Khóa TOÀN BỘ ứng dụng (kể cả màn hình đăng nhập và tài khoản admin) khi cờ locked=true trên GitHub
  if (appLockState.locked) {
    const msgEl = document.getElementById('appLockMsg');
    const metaEl = document.getElementById('appLockMeta');
    if (msgEl) msgEl.textContent = appLockState.message || 'Phần mềm tạm khóa. Liên hệ chủ sở hữu để mở khóa.';
    if (metaEl) metaEl.textContent = appLockState.updated_at ? `Cập nhật lúc: ${new Date(appLockState.updated_at).toLocaleString('vi-VN')}` : '';
    ov.classList.remove('hidden');
  } else {
    ov.classList.add('hidden');
  }
}

async function checkRemoteAppLock(showFeedback = false) {
  try {
    const res = await window.api.ghCheckAppLock();
    if (res && res.ok && res.data) {
      appLockState = res.data;
      applyAppLockOverlay();
      if (showFeedback) {
        if (appLockState.locked) {
          showToast('🔒 Ứng dụng vẫn đang bị tạm khóa bởi Admin gốc.');
        } else {
          showToast('🔓 Ứng dụng đã được mở khóa! Bạn có thể tiếp tục làm việc.');
        }
      }
      if (appLockState.locked && isRootAdminUser() && !showFeedback) {
        showToast('⚠️ Lưu ý Admin: Ứng dụng đang ở trạng thái TẠM KHÓA với nhân viên!');
      }
    }
  } catch {}
}

async function switchToAdminUnlock() {
  const ov = document.getElementById('appLockOverlay');
  if (ov) ov.classList.add('hidden');
  if (state.user) {
    await handleLogout();
  }
  const u = document.getElementById('loginUser');
  if (u) { u.value = 'admin'; u.focus(); }
  showToast('🔑 Hãy nhập mật khẩu tài khoản admin gốc để vào mở khóa ứng dụng.');
}

async function openAppLockModal() {
  if (!isRootAdminUser()) {
    return appAlert('Chỉ tài khoản admin gốc mới được sử dụng chức năng này!');
  }
  const res = await callApi(window.api.ghCheckAppLock());
  appLockState = res || { locked: false, message: '' };
  const isLocked = !!appLockState.locked;
  openModal('🔒 Khóa / Mở khóa ứng dụng từ xa (GitHub)', `
    <div style="padding:10px 12px;border-radius:8px;margin-bottom:12px;border:1.5px solid ${isLocked ? '#fca5a5' : '#86efac'};background:${isLocked ? '#fef2f2' : '#f0fdf4'};color:${isLocked ? '#991b1b' : '#166534'};font-size:13.5px">
      <b>Trạng thái hiện tại trên GitHub:</b> ${isLocked ? '🔒 ĐANG TẠM KHÓA NHÂN VIÊN' : '🔓 ĐANG MỞ BÌNH THƯỜNG'}
      ${appLockState.updated_at ? `<div style="font-size:12px;margin-top:4px;opacity:0.85">Cập nhật lúc: ${escHtml(new Date(appLockState.updated_at).toLocaleString('vi-VN'))}</div>` : ''}
    </div>
    <div style="font-size:12.5px;color:#475569;margin-bottom:10px;line-height:1.5">
      Khi bạn bấm <b>Gửi cờ KHÓA lên GitHub</b>, app sẽ ghi tệp <code>app_lock.json</code> lên repo đồng bộ. Toàn bộ mọi máy (kể cả tài khoản <b>admin</b> và màn hình đăng nhập) sẽ tự động bị khóa toàn diện sau tối đa 60 giây. Để mở khóa lại, chủ ứng dụng chỉ cần sửa <code>"locked": false</code> hoặc xóa tệp <code>app_lock.json</code> trên GitHub.
    </div>
    <div class="form-group" style="margin-bottom:12px">
      <label>Thông báo hiển thị trên màn hình nhân viên khi khóa</label>
      <textarea id="appLockReasonInput" rows="3" style="width:100%;padding:8px;border:1px solid #cbd5e1;border-radius:5px;font-family:inherit">${escHtml(appLockState.message || 'Phần mềm tạm khóa. Liên hệ chủ sở hữu để mở khóa.')}</textarea>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" id="btnSendLockFlag" class="btn btn-danger" onclick="submitAppLockFlag(true)">🔒 Gửi cờ KHÓA tạm thời lên GitHub</button>
      <button type="button" id="btnSendUnlockFlag" class="btn btn-success" onclick="submitAppLockFlag(false)">🔓 Gửi cờ MỞ KHÓA lên GitHub</button>
    </div>
  `, `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
}

async function submitAppLockFlag(lockNow) {
  const msg = document.getElementById('appLockReasonInput')?.value?.trim() || '';
  const ok = await appConfirm(
    lockNow
      ? 'Bạn chắc chắn muốn gửi cờ KHÓA tạm thời toàn bộ máy nhân viên lên GitHub ngay bây giờ?'
      : 'Bạn chắc chắn muốn gửi cờ MỞ KHÓA để nhân viên sử dụng lại ứng dụng bình thường?',
    lockNow ? '🔒 Xác nhận khóa ứng dụng' : '🔓 Xác nhận mở khóa'
  );
  if (!ok) return;
  const btn = document.getElementById(lockNow ? 'btnSendLockFlag' : 'btnSendUnlockFlag');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang đẩy cờ lên GitHub...'; }
  try {
    const res = await callApi(window.api.ghSetAppLock({ locked: lockNow, message: msg }));
    appLockState = res;
    applyAppLockOverlay();
    showToast(lockNow ? '🔒 Đã đẩy cờ KHÓA tạm thời lên GitHub thành công!' : '🔓 Đã đẩy cờ MỞ KHÓA lên GitHub thành công!');
    openAppLockModal();
  } finally {
    if (btn) { btn.disabled = false; }
  }
}

// Tự kiểm tra cờ khóa GitHub mỗi 60 giây khi app đang chạy
if (!appLockPollTimer) {
  checkRemoteAppLock(false);
  appLockPollTimer = setInterval(() => {
    checkRemoteAppLock(false);
  }, 60000);
}


// Áp dụng giao diện đã lưu / tự động theo Lịch VN ngay khi mở app
try { if (window.ThemeEngine) window.ThemeEngine.applyAppTheme(false); } catch {}
