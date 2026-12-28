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

  // Đăng nhập / Đăng ký / Phân quyền
  authGetPublicWarehouses: () => ipcRenderer.invoke('auth:getPublicWarehouses'),
  authLogin: (payload) => ipcRenderer.invoke('auth:login', payload),
  authRegister: (payload) => ipcRenderer.invoke('auth:register', payload),
  authLogout: () => ipcRenderer.invoke('auth:logout'),
  authSwitchWarehouse: (whId) => ipcRenderer.invoke('auth:switchWarehouse', whId),
  authListUsers: () => ipcRenderer.invoke('auth:listUsers'),
  authUpdateUser: (payload) => ipcRenderer.invoke('auth:updateUser', payload),

  // Hệ thống
  getCompanyInfo: () => ipcRenderer.invoke('sys:getCompanyInfo'),
  updateCompanyInfo: (data) => ipcRenderer.invoke('sys:updateCompanyInfo', data),
  getAuditLogs: (limit) => ipcRenderer.invoke('sys:getAuditLogs', limit),
  getDbPath: () => ipcRenderer.invoke('sys:getDbPath'),
  backupLocalNow: () => ipcRenderer.invoke('sys:backupLocalNow'),
  restoreLocalNow: () => ipcRenderer.invoke('sys:restoreLocalNow'),

  // GitHub Sync
  ghLoadConfig: () => ipcRenderer.invoke('gh:loadConfig'),
  ghSaveConfig: (cfg) => ipcRenderer.invoke('gh:saveConfig', cfg),
  ghTestConnection: (cfg) => ipcRenderer.invoke('gh:testConnection', cfg),
  ghBackupNow: (force) => ipcRenderer.invoke('gh:backupNow', force),
  ghListSnapshots: () => ipcRenderer.invoke('gh:listSnapshots'),
  ghRestore: (repoFilePath) => ipcRenderer.invoke('gh:restore', repoFilePath),

  // Danh mục
  getMasterData: (whId) => ipcRenderer.invoke('master:getAll', whId),
  saveProduct: (payload) => ipcRenderer.invoke('master:saveProduct', payload),
  renameProductCode: (payload) => ipcRenderer.invoke('master:renameProductCode', payload),
  savePartner: (p) => ipcRenderer.invoke('master:savePartner', p),
  saveWarehouse: (w) => ipcRenderer.invoke('master:saveWarehouse', w),
  saveLocation: (l) => ipcRenderer.invoke('master:saveLocation', l),
  saveUnit: (u) => ipcRenderer.invoke('master:saveUnit', u),
  deleteUnit: (id) => ipcRenderer.invoke('master:deleteUnit', id),
  saveGroup: (g) => ipcRenderer.invoke('master:saveGroup', g),

  // Chứng từ & Tính giá vốn
  createVoucher: (payload) => ipcRenderer.invoke('voucher:create', payload),
  deleteVoucher: (id) => ipcRenderer.invoke('voucher:delete', id),
  listVouchers: (filters) => ipcRenderer.invoke('voucher:list', filters),
  getVoucherDetail: (id) => ipcRenderer.invoke('voucher:detail', id),
  calcWeightedCost: (payload) => ipcRenderer.invoke('stock:calcCost', payload),

  // Báo cáo
  reportNXT: (filters) => ipcRenderer.invoke('report:nxt', filters),
  reportStockCard: (filters) => ipcRenderer.invoke('report:stockCard', filters),
  reportByLocation: (whId) => ipcRenderer.invoke('report:byLocation', whId),
  reportMultiUnit: (whId) => ipcRenderer.invoke('report:multiUnit', whId),
  reportDashboard: (payload) => ipcRenderer.invoke('report:dashboard', payload),

  // Excel & In
  exportExcel: (payload) => ipcRenderer.invoke('excel:export', payload),
  importProductsExcel: () => ipcRenderer.invoke('excel:importProducts'),
  printCurrent: (options) => ipcRenderer.invoke('app:printCurrent', options)
});
