const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Cập nhật phần mềm (GitHub Releases)
  getAppVersion: () => ipcRenderer.invoke('app:getVersion'),
  checkForUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  installUpdateNow: () => ipcRenderer.invoke('app:installUpdate'),
  onUpdateStatus: (callback) => {
    ipcRenderer.removeAllListeners('updater:status');
    ipcRenderer.on('updater:status', (_event, payload) => callback(payload));
  },
  onSyncStatus: (callback) => {
    ipcRenderer.removeAllListeners('sync:status');
    ipcRenderer.on('sync:status', (_event, payload) => callback(payload));
  },

  // Đăng nhập / Đăng ký / Phân quyền
  authGetPublicWarehouses: () => ipcRenderer.invoke('auth:getPublicWarehouses'),
  authLogin: (payload) => ipcRenderer.invoke('auth:login', payload),
  authRegister: (payload) => ipcRenderer.invoke('auth:register', payload),
  authLogout: () => ipcRenderer.invoke('auth:logout'),
  authUnlockTempStorekeeper: (password) => ipcRenderer.invoke('auth:unlockTempStorekeeper', { password }),
  authLockTempStorekeeper: () => ipcRenderer.invoke('auth:lockTempStorekeeper'),
  authSwitchWarehouse: (whId) => ipcRenderer.invoke('auth:switchWarehouse', whId),
  authListUsers: () => ipcRenderer.invoke('auth:listUsers'),
  authUpdateUser: (payload) => ipcRenderer.invoke('auth:updateUser', payload),

  // Hệ thống
  getCompanyInfo: () => ipcRenderer.invoke('sys:getCompanyInfo'),
  updateCompanyInfo: (data) => ipcRenderer.invoke('sys:updateCompanyInfo', data),
  getAuditLogs: (limit) => ipcRenderer.invoke('sys:getAuditLogs', limit),
  cleanAuditLogs: () => ipcRenderer.invoke('sys:cleanAuditLogs'),
  getDbPath: () => ipcRenderer.invoke('sys:getDbPath'),
  backupLocalNow: () => ipcRenderer.invoke('sys:backupLocalNow'),
  restoreLocalNow: () => ipcRenderer.invoke('sys:restoreLocalNow'),

  // GitHub Sync
  ghLoadConfig: () => ipcRenderer.invoke('gh:loadConfig'),
  ghSaveConfig: (cfg) => ipcRenderer.invoke('gh:saveConfig', cfg),
  ghTestConnection: (cfg) => ipcRenderer.invoke('gh:testConnection', cfg),
  ghBackupNow: (force) => ipcRenderer.invoke('gh:backupNow', force),
  ghListSnapshots: () => ipcRenderer.invoke('gh:listSnapshots'),
  ghGetRemoteMeta: () => ipcRenderer.invoke('gh:getRemoteMeta'),
  ghRestore: (repoFilePath) => ipcRenderer.invoke('gh:restore', repoFilePath),
  ghPullLatest: () => ipcRenderer.invoke('gh:pullLatest'),
  ghCheckAppLock: () => ipcRenderer.invoke('gh:checkAppLock'),
  ghSetAppLock: (payload) => ipcRenderer.invoke('gh:setAppLock', payload),
  vaultCreate: (opts) => ipcRenderer.invoke('vault:create', opts),
  vaultList: () => ipcRenderer.invoke('vault:list'),
  vaultRestoreLocal: (fileName) => ipcRenderer.invoke('vault:restoreLocal', fileName),

  // Danh mục
  getMasterData: (whId) => ipcRenderer.invoke('master:getAll', whId),
  saveProduct: (payload) => ipcRenderer.invoke('master:saveProduct', payload),
  getCustomColumns: () => ipcRenderer.invoke('master:getCustomColumns'),
  saveCustomColumn: (col) => ipcRenderer.invoke('master:saveCustomColumn', col),
  deleteCustomColumn: (colKey) => ipcRenderer.invoke('master:deleteCustomColumn', colKey),
  bulkUpdateProducts: (items) => ipcRenderer.invoke('master:bulkUpdateProducts', items),
  deleteProduct: (id) => ipcRenderer.invoke('master:deleteProduct', id),
  renameProductCode: (payload) => ipcRenderer.invoke('master:renameProductCode', payload),
  savePartner: (p) => ipcRenderer.invoke('master:savePartner', p),
  deletePartner: (id) => ipcRenderer.invoke('master:deletePartner', id),
  saveWarehouse: (w) => ipcRenderer.invoke('master:saveWarehouse', w),
  saveLocation: (l) => ipcRenderer.invoke('master:saveLocation', l),
  deleteLocation: (id) => ipcRenderer.invoke('master:deleteLocation', id),
  saveUnit: (u) => ipcRenderer.invoke('master:saveUnit', u),
  deleteUnit: (id) => ipcRenderer.invoke('master:deleteUnit', id),
  saveGroup: (g) => ipcRenderer.invoke('master:saveGroup', g),
  autoCategorizeProducts: () => ipcRenderer.invoke('master:autoCategorize'),

  // Chứng từ & Tính giá vốn
  createVoucher: (payload) => ipcRenderer.invoke('voucher:create', payload),
  listVoucherTemplates: (voucherType) => ipcRenderer.invoke('template:list', voucherType || null),
  saveVoucherTemplate: (payload) => ipcRenderer.invoke('template:save', payload),
  deleteVoucherTemplate: (id) => ipcRenderer.invoke('template:delete', id),
  updateVoucher: (id, payload) => ipcRenderer.invoke('voucher:update', { id, payload }),
  deleteVoucher: (id) => ipcRenderer.invoke('voucher:delete', id),
  listVouchers: (filters) => ipcRenderer.invoke('voucher:list', filters),
  getVoucherDetail: (id) => ipcRenderer.invoke('voucher:detail', id),
  calcWeightedCost: (payload) => ipcRenderer.invoke('stock:calcCost', payload),

  // Báo cáo
  reportNXT: (filters) => ipcRenderer.invoke('report:nxt', filters),
  reportStockCard: (filters) => ipcRenderer.invoke('report:stockCard', filters),
  reportStockCardsBatch: (filters) => ipcRenderer.invoke('report:stockCardsBatch', filters),
  reportByLocation: (whId) => ipcRenderer.invoke('report:byLocation', whId),
  reportMultiUnit: (whId) => ipcRenderer.invoke('report:multiUnit', whId),
  reportDashboard: (payload) => ipcRenderer.invoke('report:dashboard', payload),

  // Excel & In
  exportExcel: (payload) => ipcRenderer.invoke('excel:export', payload),
  importProductsExcel: (opts) => ipcRenderer.invoke('excel:importProducts', opts || {}),
  pickAndInspectExcel: (opts) => ipcRenderer.invoke('excel:pickAndInspect', opts || {}),
  inspectExcelSheet: (payload) => ipcRenderer.invoke('excel:inspectSheet', payload || {}),
  executeExcelImport: (payload) => ipcRenderer.invoke('excel:executeImport', payload || {}),
  printCurrent: (options) => ipcRenderer.invoke('app:printCurrent', options),

  // Trợ lý Kho AI (Gemini)
  aiLoadConfig: () => ipcRenderer.invoke('ai:loadConfig'),
  aiSaveConfig: (cfg) => ipcRenderer.invoke('ai:saveConfig', cfg),
  aiTestConnection: (cfg) => ipcRenderer.invoke('ai:testConnection', cfg),
  aiAsk: (payload) => ipcRenderer.invoke('ai:ask', payload),
  aiParseVoucher: (payload) => ipcRenderer.invoke('ai:parseVoucher', payload),
  aiPickImage: () => ipcRenderer.invoke('ai:pickImage'),
  aiPickImages: () => ipcRenderer.invoke('ai:pickImages'),
  aiParseStockCount: (payload) => ipcRenderer.invoke('ai:parseStockCount', payload)
});
