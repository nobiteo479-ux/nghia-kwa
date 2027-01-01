const { app, BrowserWindow, ipcMain, dialog, safeStorage } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
const WarehouseDB = require('./database');
const GitHubSyncService = require('./githubSync');
const AiAssistantService = require('./aiService');
const { exportTableToExcel, importProductsFromExcel, inspectExcelFile } = require('./excelService');

let mainWindow;
let db;
let githubSync;
let aiService;
let activeSessionUser = null;
let tempStorekeeperOverride = false;
let dbReplaceInProgress = false;

// Chỉ cho phép chạy 1 cửa sổ NGHIA KWA duy nhất (chống 2 tiến trình cùng giữ khóa file kho_data.db-wal gây lỗi EBUSY)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function fetchSecretStorekeeperPassword() {
  const DEFAULT_SECRET = '123456';
  const parseSecretText = (txt) => {
    const lines = String(txt || '').replace(/^\uFEFF/, '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    return lines[0] || '';
  };

  // 1. Ưu tiên đọc file `matkhauan` từ kho GitHub Sync riêng tư (nếu đã cấu hình)
  try {
    const cfg = githubSync.loadConfig();
    if (cfg && cfg.owner && cfg.repo && cfg.token) {
      const branch = encodeURIComponent(cfg.branch || 'main');
      const apiUrl = `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/matkhauan?ref=${branch}`;
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch(apiUrl, {
          headers: {
            Authorization: `Bearer ${cfg.token}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'NGHIA-KWA-Desktop'
          },
          cache: 'no-store',
          signal: ctrl.signal
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.content) {
            const decoded = Buffer.from(String(data.content).replace(/\s+/g, ''), 'base64').toString('utf8');
            const pw = parseSecretText(decoded);
            if (pw) return { password: pw, source: 'github_private' };
          }
        }
      } finally { clearTimeout(t); }
    }
  } catch {}

  // 2. Đọc file `matkhauan` trực tiếp từ repo GitHub chính (nobiteo479-ux/nghia-kwa)
  try {
    const rawUrl = `https://raw.githubusercontent.com/nobiteo479-ux/nghia-kwa/main/matkhauan?t=${Date.now()}`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(rawUrl, {
        headers: { 'User-Agent': 'NGHIA-KWA-Desktop' },
        cache: 'no-store',
        signal: ctrl.signal
      });
      if (res.ok) {
        const pw = parseSecretText(await res.text());
        if (pw) return { password: pw, source: 'github_public' };
      }
    } finally { clearTimeout(t); }
  } catch {}

  return { password: DEFAULT_SECRET, source: 'default' };
}

const dataDir = path.join(app.getPath('userData'), 'data');
const dbPath = path.join(dataDir, 'kho_data.db');
const localBackupDir = path.join(dataDir, 'backups');
const safeVaultDir = path.join(dataDir, 'safe_vault');
const githubConfigPath = path.join(dataDir, 'github_sync.json');
const aiConfigPath = path.join(dataDir, 'ai_config.json');
const usersMirrorPath = path.join(dataDir, 'users_mirror.json');

function saveLocalUsersMirror() {
  try {
    if (!db) return null;
    const snap = db.exportUsersSnapshot();
    fs.writeFileSync(usersMirrorPath, JSON.stringify(snap, null, 2), 'utf8');
    return snap;
  } catch {
    return null;
  }
}

function mergeLocalUsersMirror() {
  try {
    if (!db || !fs.existsSync(usersMirrorPath)) return;
    const snap = JSON.parse(fs.readFileSync(usersMirrorPath, 'utf8'));
    db.mergeUsersSnapshot(snap);
  } catch {}
}

async function persistAndSyncUsers(reason = 'register') {
  const snap = saveLocalUsersMirror();
  if (!snap || !githubSync) return;
  try {
    await githubSync.backupUsersToGitHub(snap);
  } catch {}
  runSilentGitHubAutoSync(reason).catch(() => {});
}

async function syncUsersFromCloudOnStartup() {
  if (!db || !githubSync) return;
  try {
    const remoteSnap = await githubSync.restoreUsersFromGitHub();
    if (remoteSnap) {
      const res = db.mergeUsersSnapshot(remoteSnap);
      if (res.merged > 0) saveLocalUsersMirror();
    }
  } catch {}
}

function initServices() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(localBackupDir, { recursive: true });
  fs.mkdirSync(safeVaultDir, { recursive: true });
  db = new WarehouseDB(dbPath);
  githubSync = new GitHubSyncService(githubConfigPath, safeStorage);
  aiService = new AiAssistantService(aiConfigPath, safeStorage);
  mergeLocalUsersMirror();
  saveLocalUsersMirror();
}

function sendUpdateStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', payload);
  }
}

function setupAutoUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    sendUpdateStatus({ state: 'checking', message: 'Đang kiểm tra phiên bản mới trên GitHub...' });
  });

  autoUpdater.on('update-available', (info) => {
    sendUpdateStatus({ state: 'available', version: info.version, message: `Phát hiện phiên bản mới v${info.version}. Đang tải xuống...` });
  });

  autoUpdater.on('update-not-available', () => {
    sendUpdateStatus({ state: 'up-to-date', message: `Bạn đang dùng phiên bản mới nhất (v${app.getVersion()}).` });
  });

  autoUpdater.on('download-progress', (p) => {
    sendUpdateStatus({
      state: 'downloading',
      percent: Math.round(p.percent || 0),
      message: `Đang tải bản cập nhật: ${Math.round(p.percent || 0)}%`
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    sendUpdateStatus({ state: 'downloaded', version: info.version, message: `Đang tự động cập nhật lên v${info.version}...` });
    // Tự động cài đặt im lặng và mở lại app ngay, không cần bấm xác nhận
    setTimeout(() => {
      try {
        saveLocalUsersMirror();
        if (db && db.db) db.db.pragma('wal_checkpoint(TRUNCATE)');
      } catch {}
      autoUpdater.quitAndInstall(true, true);
    }, 2500);
  });

  autoUpdater.on('error', (err) => {
    sendUpdateStatus({ state: 'error', message: `Không thể kiểm tra cập nhật: ${err?.message || err}` });
  });

  if (app.isPackaged) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {});
      setInterval(() => { autoUpdater.checkForUpdates().catch(() => {}); }, 15 * 60 * 1000);
    }, 4000);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1100,
    minHeight: 700,
    title: 'NGHIA KWA - Quản Lý Kho Offline',
    icon: path.join(__dirname, '../../assets/icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
}

function performLocalBackup() {
  if (!db) return null;
  const stamp = new Date().toISOString().slice(0, 10);
  const target = path.join(localBackupDir, `kho_data_${stamp}.db`);
  db.createConsistentSnapshot(target);

  const files = fs.readdirSync(localBackupDir)
    .filter((f) => f.startsWith('kho_data_') && f.endsWith('.db'))
    .sort();
  while (files.length > 30) {
    fs.unlinkSync(path.join(localBackupDir, files.shift()));
  }
  return target;
}

function currentUsername() {
  return activeSessionUser ? activeSessionUser.username : 'admin';
}

function registerIpcHandlers() {
  const STOREKEEPER_ONLY_CHANNELS = new Set([
    'voucher:create', 'voucher:update', 'voucher:delete',
    'excel:importProducts', 'excel:executeImport', 'excel:pickAndInspect',
    'master:saveProduct', 'master:bulkUpdateProducts', 'master:deleteProduct',
    'master:renameCode', 'master:autoCategorize',
    'master:saveCustomColumn', 'master:deleteCustomColumn',
    'master:savePartner', 'master:deletePartner',
    'master:saveWarehouse', 'master:saveLocation', 'master:deleteLocation',
    'master:saveUnit', 'master:deleteUnit', 'master:saveGroup',
    'template:save', 'template:delete',
    'report:calcWeightedCost',
    'gh:backupNow',
    'app:printCurrent',
    'sys:cleanAuditLogs'
  ]);

  const isStorekeeperWriteAllowed = () => {
    if (!activeSessionUser) return false;
    if (tempStorekeeperOverride) return true;
    if (activeSessionUser.role !== 'STOREKEEPER') return false;
    try {
      const ghCfg = githubSync.loadConfig();
      if (ghCfg && ghCfg.viewerOnly) return false;
    } catch {}
    return true;
  };

  const safeHandle = (channel, fn) => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        if (STOREKEEPER_ONLY_CHANNELS.has(channel) && !isStorekeeperWriteAllowed()) {
          if (channel === 'app:printCurrent') {
            throw new Error('🔒 Đã khóa quyền IN PHIẾU! Chỉ tài khoản Thủ kho (STOREKEEPER) trên máy Thủ kho mới được in. Bạn chỉ được xem và Xuất file Excel!');
          }
          throw new Error('🔒 Chế độ CHỈ XEM! Chỉ tài khoản Thủ kho (STOREKEEPER) trên máy Thủ kho mới được lập phiếu, chỉnh sửa dữ liệu kho hoặc đẩy dữ liệu. Bạn chỉ được xem và Xuất file Excel!');
        }
        const result = await fn(...args);
        const AUTO_PUSH_CHANNELS = new Set([
          'excel:importProducts', 'excel:executeImport',
          'master:saveProduct', 'master:bulkUpdateProducts', 'master:deleteProduct',
          'master:renameCode', 'master:autoCategorize',
          'master:saveCustomColumn', 'master:deleteCustomColumn',
          'master:savePartner', 'master:deletePartner',
          'master:saveWarehouse', 'master:saveLocation', 'master:deleteLocation',
          'master:saveUnit', 'master:deleteUnit', 'master:saveGroup',
          'voucher:create', 'voucher:update', 'voucher:delete',
          'template:save', 'template:delete',
          'sys:updateCompanyInfo'
        ]);
        if (AUTO_PUSH_CHANNELS.has(channel) && result !== null && result !== undefined) {
          scheduleAutoCloudSync(channel, 4000);
        }
        return { ok: true, data: result };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    });
  };

  // Cập nhật phần mềm (GitHub Releases)
  safeHandle('app:getVersion', () => app.getVersion());
  safeHandle('app:checkUpdate', async () => {
    if (!app.isPackaged) {
      return { state: 'dev', message: `Đang chạy chế độ phát triển (v${app.getVersion()}). Tự động cập nhật hoạt động trên bản cài đặt .exe.` };
    }
    await autoUpdater.checkForUpdates();
    return { state: 'checking', message: 'Đã gửi yêu cầu kiểm tra cập nhật lên GitHub Releases.' };
  });
  safeHandle('app:installUpdate', () => {
    autoUpdater.quitAndInstall(true, true);
    return true;
  });

  // Tài khoản & Đăng nhập / Tự đăng ký
  safeHandle('auth:getPublicWarehouses', () => db.getPublicWarehouses());
  safeHandle('auth:login', ({ username, password }) => {
    tempStorekeeperOverride = false;
    activeSessionUser = db.loginUser(username, password);
    return activeSessionUser;
  });
  safeHandle('auth:register', (payload) => {
    tempStorekeeperOverride = false;
    activeSessionUser = db.registerUser(payload);
    persistAndSyncUsers('register').catch(() => {});
    return activeSessionUser;
  });
  safeHandle('auth:logout', () => {
    activeSessionUser = null;
    tempStorekeeperOverride = false;
    return true;
  });
  safeHandle('auth:unlockTempStorekeeper', async ({ password }) => {
    if (!activeSessionUser) throw new Error('Chưa đăng nhập!');
    const inputPw = String(password || '').trim();
    if (!inputPw) throw new Error('Vui lòng nhập mật khẩu bí mật!');
    const { password: expectedPw, source } = await fetchSecretStorekeeperPassword();
    if (inputPw !== expectedPw) {
      throw new Error('❌ Mật khẩu bí mật không đúng!');
    }
    tempStorekeeperOverride = true;
    db.logAction(currentUsername(), 'TEMP_STOREKEEPER', 'users', activeSessionUser.id, `Mở khóa quyền Thủ kho tạm thời (${activeSessionUser.full_name || activeSessionUser.username})`);
    return { unlocked: true, source };
  });
  safeHandle('auth:lockTempStorekeeper', () => {
    tempStorekeeperOverride = false;
    return { unlocked: false };
  });
  safeHandle('auth:switchWarehouse', (warehouseId) => {
    if (!activeSessionUser) throw new Error('Chưa đăng nhập');
    activeSessionUser = db.setUserDefaultWarehouse(activeSessionUser.id, warehouseId);
    return activeSessionUser;
  });
  safeHandle('auth:listUsers', () => db.getAllUsers());
  safeHandle('auth:updateUser', (payload) => {
    const res = db.updateUserPermissions(payload, currentUsername());
    persistAndSyncUsers('update_user').catch(() => {});
    return res;
  });

  // Hệ thống
  safeHandle('sys:getCompanyInfo', () => db.getCompanyInfo());
  safeHandle('sys:updateCompanyInfo', (data) => db.updateCompanyInfo(data, currentUsername()));
  safeHandle('sys:getAuditLogs', (limit) => db.getAuditLogs(limit));
  safeHandle('sys:cleanAuditLogs', () => db.cleanAuditLogsNoise(currentUsername()));
  safeHandle('sys:getDbPath', () => dbPath);

  safeHandle('sys:backupLocalNow', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Lưu bản sao lưu cơ sở dữ liệu',
      defaultPath: `kho_data_${new Date().toISOString().slice(0, 10)}.db`,
      filters: [{ name: 'SQLite Database', extensions: ['db'] }]
    });
    if (canceled || !filePath) return null;
    db.createConsistentSnapshot(filePath);
    db.logAction(currentUsername(), 'BACKUP_LOCAL', 'system', '', `Sao lưu cục bộ tới ${filePath}`);
    return filePath;
  });

  safeHandle('sys:restoreLocalNow', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn file sao lưu (.db) để phục hồi',
      filters: [{ name: 'SQLite Database', extensions: ['db'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths.length) return null;
    performLocalBackup();
    db.close();
    fs.copyFileSync(filePaths[0], dbPath);
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix);
    }
    db = new WarehouseDB(dbPath);
    mergeLocalUsersMirror();
    saveLocalUsersMirror();
    return true;
  });

  // GitHub Sync
  safeHandle('gh:loadConfig', () => githubSync.loadConfig());
  safeHandle('gh:saveConfig', (cfg) => githubSync.saveConfig(cfg));
  safeHandle('gh:testConnection', (cfg) => githubSync.testConnection(cfg));
  safeHandle('gh:backupNow', (force) => {
    const cfg = githubSync.loadConfig();
    if (cfg.viewerOnly) {
      throw new Error('Máy này đang bật Chế độ Máy Quản lý (Chỉ xem) nên đã khóa đẩy ngược dữ liệu lên GitHub để tránh ghi đè dữ liệu kho chính!');
    }
    return githubSync.backupToGitHub(db, path.join(dataDir, 'tmp'), force);
  });
  safeHandle('gh:listSnapshots', () => githubSync.listSnapshots());
  safeHandle('gh:getRemoteMeta', () => githubSync.getRemoteLatestMeta());
  safeHandle('gh:restore', async (repoFilePath) => {
    if (dbReplaceInProgress) throw new Error('Đang có tiến trình đồng bộ / phục hồi khác chạy, vui lòng đợi vài giây rồi thử lại!');
    // Hủy mọi lịch tự động đẩy đang chờ để tránh ghi đè ngược lên đám mây
    if (autoSyncDebounceTimer) { clearTimeout(autoSyncDebounceTimer); autoSyncDebounceTimer = null; }
    autoSyncPendingReason = null;
    dbReplaceInProgress = true;
    try {
      // Tải & kiểm tra toàn vẹn file SQLite TRƯỚC khi đóng DB cục bộ
      const dbBuf = await githubSync.downloadVerifiedDbFromGitHub(repoFilePath);
      db.close();
      try {
        await githubSync.writeVerifiedDbToDisk(dbBuf, dbPath, localBackupDir);
      } finally {
        db = new WarehouseDB(dbPath);
        mergeLocalUsersMirror();
        saveLocalUsersMirror();
      }
      const stats = githubSync._getLocalDbStats(db);
      return { restored: true, ...stats };
    } finally {
      dbReplaceInProgress = false;
    }
  });
  // Kho Sao lưu An toàn (Chống xóa / Chống ghi đè)
  safeHandle('vault:create', async ({ label = '', includeCloud = true } = {}) => {
    fs.mkdirSync(safeVaultDir, { recursive: true });
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}`;
    const slug = String(label || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
    const localName = `kho_safe_${stamp}${slug ? '_' + slug : ''}.db`;
    const localPath = path.join(safeVaultDir, localName);
    db.createConsistentSnapshot(localPath);
    db.logAction(currentUsername(), 'SAFE_VAULT_CREATE', 'system', '', `Tạo bản chốt an toàn: ${localName}`);

    let cloudRes = null;
    let cloudError = null;
    if (includeCloud) {
      try {
        cloudRes = await githubSync.createProtectedArchive(db, path.join(dataDir, 'tmp'), label);
      } catch (e) {
        cloudError = e.message || String(e);
      }
    }
    return { localName, localPath, cloud: cloudRes, cloudError };
  });

  safeHandle('vault:list', async () => {
    fs.mkdirSync(safeVaultDir, { recursive: true });
    const local = fs.readdirSync(safeVaultDir)
      .filter((f) => f.endsWith('.db'))
      .map((f) => {
        const st = fs.statSync(path.join(safeVaultDir, f));
        return { name: f, size: st.size, mtime: st.mtime.toISOString() };
      })
      .sort((a, b) => b.name.localeCompare(a.name));
    let cloud = [];
    let cloudError = null;
    try {
      cloud = await githubSync.listProtectedArchives();
    } catch (e) {
      cloudError = e.message || String(e);
    }
    return { local, cloud, vaultDir: safeVaultDir, cloudError };
  });

  safeHandle('vault:restoreLocal', async (fileName) => {
    const safeName = path.basename(String(fileName || ''));
    const srcPath = path.join(safeVaultDir, safeName);
    if (!fs.existsSync(srcPath)) throw new Error('Không tìm thấy file bản chốt an toàn trên máy!');
    performLocalBackup();
    db.close();
    try {
      fs.copyFileSync(srcPath, dbPath);
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix);
      }
    } finally {
      db = new WarehouseDB(dbPath);
      mergeLocalUsersMirror();
      saveLocalUsersMirror();
    }
    return true;
  });

  safeHandle('gh:checkAppLock', async () => githubSync.checkAppLock());
  safeHandle('gh:setAppLock', async (payload) => {
    if (!activeSessionUser || String(activeSessionUser.username || '').toLowerCase() !== 'admin') {
      throw new Error('Chỉ tài khoản admin gốc mới có quyền gửi cờ khóa / mở khóa ứng dụng!');
    }
    return githubSync.setAppLock({
      locked: !!payload?.locked,
      message: payload?.message || '',
      lockedBy: activeSessionUser.username
    });
  });

  safeHandle('gh:pullLatest', async () => {
    if (dbReplaceInProgress) return { pulled: false, message: 'Đang đồng bộ dữ liệu, vui lòng chờ trong giây lát...' };
    const cfg = githubSync.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) return { pulled: false, message: 'Chưa cấu hình GitHub Sync.' };
    if (autoSyncDebounceTimer) { clearTimeout(autoSyncDebounceTimer); autoSyncDebounceTimer = null; }
    autoSyncPendingReason = null;
    dbReplaceInProgress = true;
    try {
      // Đọc trực tiếp metadata mới nhất & tải + xác thực file TRƯỚC khi đóng DB cục bộ
      const latest = await githubSync.resolveLatestSnapshotInfo();
      if (!latest) return { pulled: false, message: 'Chưa có bản sao lưu nào trên đám mây.' };
      const dbBuf = await githubSync.downloadVerifiedDbFromGitHub(latest.path);
      db.close();
      try {
        await githubSync.writeVerifiedDbToDisk(dbBuf, dbPath, localBackupDir);
      } finally {
        db = new WarehouseDB(dbPath);
        mergeLocalUsersMirror();
        saveLocalUsersMirror();
      }
      const stats = githubSync._getLocalDbStats(db);
      return { pulled: true, label: latest.label, path: latest.path, ...stats };
    } finally {
      dbReplaceInProgress = false;
    }
  });

  // Danh mục
  safeHandle('master:getAll', (whId) => db.getMasterData(whId || null));
  safeHandle('master:saveProduct', ({ product, conversions }) => db.saveProduct(product, conversions, currentUsername()));
  safeHandle('master:getCustomColumns', () => db.getCustomColumns());
  safeHandle('master:saveCustomColumn', (col) => db.saveCustomColumn(col, currentUsername()));
  safeHandle('master:deleteCustomColumn', (colKey) => db.deleteCustomColumn(colKey, currentUsername()));
  safeHandle('master:bulkUpdateProducts', (items) => db.bulkUpdateProducts(items, currentUsername()));
  safeHandle('master:deleteProduct', (id) => db.deleteProduct(id, currentUsername()));
  safeHandle('master:renameProductCode', ({ productId, newCode }) => db.renameProductCode(productId, newCode, currentUsername()));
  safeHandle('master:savePartner', (p) => db.savePartner(p, currentUsername()));
  safeHandle('master:deletePartner', (id) => db.deletePartner(id, currentUsername()));
  safeHandle('master:saveWarehouse', (w) => {
    const id = db.saveWarehouse(w, currentUsername(), activeSessionUser?.id || null);
    if (activeSessionUser) {
      activeSessionUser = db.setUserDefaultWarehouse(activeSessionUser.id, activeSessionUser.default_warehouse_id || id);
    }
    return { id, session: activeSessionUser };
  });
  safeHandle('master:saveLocation', (l) => db.saveLocation(l, currentUsername()));
  safeHandle('master:deleteLocation', (id) => db.deleteLocation(id, currentUsername()));
  safeHandle('master:saveUnit', (u) => db.saveUnit(u));
  safeHandle('master:deleteUnit', (id) => db.deleteUnit(id));
  safeHandle('master:saveGroup', (g) => db.saveGroup(g));
  safeHandle('master:autoCategorize', () => db.autoCategorizeProducts(currentUsername()));

  // Chứng từ & Tính giá vốn
  safeHandle('voucher:create', (payload) => db.createVoucher(payload, currentUsername()));
  safeHandle('template:list', (voucherType) => db.getVoucherTemplates(voucherType || null));
  safeHandle('template:save', (payload) => db.saveVoucherTemplate(payload, currentUsername()));
  safeHandle('template:delete', (id) => db.deleteVoucherTemplate(id, currentUsername()));
  safeHandle('voucher:update', ({ id, payload }) => db.updateVoucher(id, payload, currentUsername()));
  safeHandle('voucher:delete', (id) => db.deleteVoucher(id, currentUsername()));
  safeHandle('voucher:list', (filters) => db.getVouchers(filters));
  safeHandle('voucher:detail', (id) => db.getVoucherDetail(id));
  safeHandle('stock:calcCost', ({ fromDate, toDate }) => db.calculateWeightedAverageCost(fromDate, toDate, currentUsername()));

  // Báo cáo
  safeHandle('report:nxt', (filters) => db.getNXTReport(filters));
  safeHandle('report:stockCard', (filters) => db.getStockCard(filters));
  safeHandle('report:stockCardsBatch', (filters) => db.getAllStockCards(filters));
  safeHandle('report:byLocation', (whId) => db.getStockByLocation(whId));
  safeHandle('report:multiUnit', (whId) => db.getMultiUnitStockReport(whId));
  safeHandle('report:dashboard', ({ year, warehouseId }) => db.getDashboardSummary(year, warehouseId));

  // Excel & In ấn
  safeHandle('excel:export', async ({ title, columns, rows }) => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Xuất báo cáo Excel',
      defaultPath: `${title.replace(/[^a-zA-Z0-9_-]/g, '_')}_${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }]
    });
    if (canceled || !filePath) return null;
    const comp = db.getCompanyInfo();
    await exportTableToExcel({ title, companyName: comp.name, companyAddress: comp.address || '', companyPhone: comp.phone || '', columns, rows, filePath });
    return filePath;
  });

  safeHandle('excel:importProducts', async (opts = {}) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn file Excel Danh mục / Bảng giá / Báo cáo NXT (.xlsx, .xls)',
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx', 'xls'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths.length) return null;
    const actor = activeSessionUser?.username || 'admin';
    return importProductsFromExcel(filePaths[0], db, actor, { warehouseId: opts?.warehouseId || null });
  });

  safeHandle('excel:pickAndInspect', async (opts = {}) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn file Excel cần rà soát & Import (.xlsx, .xls)',
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx', 'xls'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths.length) return null;
    return inspectExcelFile(filePaths[0], {
      aiService,
      useAi: opts?.useAi !== false,
      forceAi: !!opts?.forceAi,
    });
  });

  safeHandle('excel:inspectSheet', async ({ filePath, sheetName, useAi = true, forceAi = false } = {}) => {
    if (!filePath) throw new Error('Thiếu đường dẫn file Excel!');
    return inspectExcelFile(filePath, { sheetName, aiService, useAi, forceAi });
  });

  safeHandle('excel:executeImport', async (payload = {}) => {
    if (!payload.filePath) throw new Error('Thiếu đường dẫn file Excel!');
    const actor = activeSessionUser?.username || 'admin';
    return importProductsFromExcel(payload.filePath, db, actor, {
      warehouseId: payload.warehouseId || null,
      sheetName: payload.sheetName || null,
      dataStartRow: payload.dataStartRow,
      selectedColumns: payload.selectedColumns || null,
      importOptions: payload.importOptions || {},
    });
  });

  // Trợ lý Kho AI (Gemini API)
  safeHandle('ai:loadConfig', () => aiService.loadConfig());
  safeHandle('ai:saveConfig', (cfg) => aiService.saveConfig(cfg));
  safeHandle('ai:testConnection', (cfg) => aiService.testConnection(cfg));
  safeHandle('ai:ask', ({ warehouseId, question }) => aiService.askWarehouseQuestion(db, warehouseId || null, question));
  safeHandle('ai:parseVoucher', ({ warehouseId, voucherType, textInput, imagePath }) =>
    aiService.parseVoucherFromInput(db, warehouseId || null, { voucherType, textInput, imagePath })
  );
  safeHandle('ai:pickImage', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn ảnh chụp hóa đơn / phiếu giao hàng',
      filters: [{ name: 'Ảnh (JPG, PNG, WEBP)', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths.length) return null;
    return { filePath: filePaths[0], fileName: path.basename(filePaths[0]) };
  });
  safeHandle('ai:pickImages', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn ảnh chụp giấy kiểm kê viết tay (có thể chọn nhiều ảnh)',
      filters: [{ name: 'Ảnh (JPG, PNG, WEBP)', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
      properties: ['openFile', 'multiSelections']
    });
    if (canceled || !filePaths.length) return [];
    return filePaths.map((fp) => ({ filePath: fp, fileName: path.basename(fp) }));
  });
  safeHandle('ai:parseStockCount', ({ warehouseId, imagePaths, imageBase64List, textHint }) =>
    aiService.parseStockCountFromImages(db, warehouseId || null, { imagePaths, imageBase64List, textHint })
  );

  safeHandle('app:printCurrent', async (options = {}) => {
    mainWindow.webContents.print({ silent: false, printBackground: true, ...options });
    return true;
  });
}

let autoSyncTimer = null;
let autoSyncDebounceTimer = null;
let autoSyncRunning = false;
let autoSyncPendingReason = null;
let isQuittingFinal = false;

function scheduleAutoCloudSync(reason = 'change', delayMs = 4000) {
  if (!db || !githubSync) return;
  if (activeSessionUser && activeSessionUser.role === 'ADMIN') return;
  const cfg = githubSync.loadConfig();
  if (!cfg.owner || !cfg.repo || !cfg.token || cfg.autoSync === false || cfg.viewerOnly) return;
  if (autoSyncDebounceTimer) clearTimeout(autoSyncDebounceTimer);
  autoSyncDebounceTimer = setTimeout(() => {
    autoSyncDebounceTimer = null;
    runSilentGitHubAutoSync(reason).catch(() => {});
  }, delayMs);
}

async function runSilentGitHubAutoSync(reason = 'timer') {
  if (!db || !githubSync) return;
  const cfg = githubSync.loadConfig();
  if (!cfg.owner || !cfg.repo || !cfg.token || cfg.autoSync === false || cfg.viewerOnly) return;
  if (autoSyncRunning) {
    autoSyncPendingReason = reason;
    return;
  }
  autoSyncRunning = true;
  try {
    const res = await githubSync.backupToGitHub(db, path.join(dataDir, 'tmp'), false);
    if (res && res.status === 'SUCCESS' && mainWindow && !mainWindow.isDestroyed()) {
      const timeStr = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      const pCount = res.metadata?.product_count ?? '';
      mainWindow.webContents.send('sync:status', {
        type: 'synced',
        time: timeStr,
        reason,
        message: `☁️⬆️ Đã tự động đẩy lên đám mây lúc ${timeStr}${pCount !== '' ? ` (${pCount} vật tư)` : ''}`
      });
    }
  } catch {
    // Offline hoặc lỗi mạng tạm thời: bỏ qua êm để không gián đoạn làm việc
  } finally {
    autoSyncRunning = false;
    if (autoSyncPendingReason) {
      const nextReason = autoSyncPendingReason;
      autoSyncPendingReason = null;
      scheduleAutoCloudSync(nextReason, 2500);
    }
  }
}

function setupAutoGitHubSync() {
  if (autoSyncTimer) clearInterval(autoSyncTimer);
  // Tự động kiểm tra và đồng bộ ngầm mỗi 20 phút (chỉ đẩy khi dữ liệu thay đổi)
  autoSyncTimer = setInterval(() => { runSilentGitHubAutoSync('timer'); }, 20 * 60 * 1000);
}

app.whenReady().then(() => {
  initServices();
  registerIpcHandlers();
  createWindow();
  setupAutoUpdater();
  setupAutoGitHubSync();
  setTimeout(() => { syncUsersFromCloudOnStartup().catch(() => {}); }, 2500);
});

app.on('before-quit', (event) => {
  if (isQuittingFinal) return;
  if (autoSyncTimer) { clearInterval(autoSyncTimer); autoSyncTimer = null; }
  try {
    const comp = db?.getCompanyInfo();
    if (comp && comp.auto_backup_local) performLocalBackup();
  } catch {
    // Bỏ qua lỗi sao lưu cục bộ
  }

  const cfg = githubSync ? githubSync.loadConfig() : null;
  if (cfg && cfg.owner && cfg.repo && cfg.token && cfg.autoSync !== false && db) {
    event.preventDefault();
    isQuittingFinal = true;
    const timeout = new Promise((resolve) => setTimeout(resolve, 6000));
    Promise.race([runSilentGitHubAutoSync('quit'), timeout]).finally(() => {
      try { if (db) db.close(); } catch {}
      app.quit();
    });
    return;
  }
  isQuittingFinal = true;
  if (db) db.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
