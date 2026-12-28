PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -64000;

-- 1. Thông tin đơn vị & cấu hình hệ thống
CREATE TABLE IF NOT EXISTS company_info (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL DEFAULT 'Công ty CP Cấp nước Kiến Tường - Xí nghiệp Cấp nước Mộc Hóa',
  address TEXT DEFAULT 'Đường Nguyễn Thái Bình, ấp Bình Phong Thạnh 2, xã Mộc Hóa, tỉnh Tây Ninh',
  phone TEXT DEFAULT '0975246449',
  tax_code TEXT DEFAULT '',
  director TEXT DEFAULT '',
  chief_accountant TEXT DEFAULT '',
  storekeeper TEXT DEFAULT '',
  lock_date TEXT DEFAULT '',
  default_print_template TEXT DEFAULT 'A4_FULL',
  auto_backup_local INTEGER DEFAULT 1,
  auto_backup_github INTEGER DEFAULT 0
);

-- 2. Kho hàng
CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  address TEXT DEFAULT '',
  manager TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now', 'localtime'))
);

-- 3. Người dùng & phân quyền (hỗ trợ tự đăng ký + chọn kho mặc định)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  department TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'STAFF' CHECK (role IN ('ADMIN', 'MANAGER', 'STOREKEEPER', 'STAFF')),
  can_view_cost INTEGER NOT NULL DEFAULT 1,
  default_warehouse_id INTEGER REFERENCES warehouses(id) ON DELETE SET NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now', 'localtime'))
);

-- 4. Phân quyền nhân viên theo từng kho (nhiều-nhiều)
CREATE TABLE IF NOT EXISTS user_warehouses (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, warehouse_id)
);

-- 5. Vị trí / Kệ trong kho
CREATE TABLE IF NOT EXISTS warehouse_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  note TEXT DEFAULT '',
  UNIQUE(warehouse_id, code)
);

-- 6. Nhóm hàng hóa
CREATE TABLE IF NOT EXISTS product_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  note TEXT DEFAULT ''
);

-- 7. Đơn vị tính
CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL
);

-- 8. Danh mục Hàng hóa / Vật tư
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  barcode TEXT DEFAULT '',
  name TEXT NOT NULL,
  group_id INTEGER REFERENCES product_groups(id) ON DELETE SET NULL,
  base_unit_id INTEGER NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  min_stock REAL NOT NULL DEFAULT 0,
  max_stock REAL NOT NULL DEFAULT 0,
  default_import_price REAL NOT NULL DEFAULT 0,
  default_export_price REAL NOT NULL DEFAULT 0,
  note TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now', 'localtime'))
);

-- 9. Quy đổi nhiều đơn vị tính
CREATE TABLE IF NOT EXISTS product_unit_conversions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  unit_id INTEGER NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  conversion_rate REAL NOT NULL CHECK (conversion_rate > 0),
  UNIQUE(product_id, unit_id)
);

-- 10. Đối tác: Nhà cung cấp (NCC), Khách hàng (KH), Bộ phận/Đội thi công (BO_PHAN)
CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('NCC', 'KH', 'BO_PHAN')),
  phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  tax_code TEXT DEFAULT '',
  note TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1
);

-- 11. Chứng từ tổng hợp (Header)
CREATE TABLE IF NOT EXISTS vouchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_no TEXT UNIQUE NOT NULL,
  voucher_type TEXT NOT NULL CHECK (voucher_type IN ('DK', 'PN', 'PX', 'CK', 'CM', 'KK', 'MH')),
  voucher_date TEXT NOT NULL,
  partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  to_warehouse_id INTEGER REFERENCES warehouses(id) ON DELETE RESTRICT,
  note TEXT DEFAULT '',
  total_amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'CANCELLED')),
  created_by TEXT DEFAULT 'admin',
  created_at TEXT DEFAULT (datetime('now', 'localtime'))
);

-- 12. Chi tiết chứng từ (Lines)
CREATE TABLE IF NOT EXISTS voucher_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_id INTEGER NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  to_product_id INTEGER REFERENCES products(id) ON DELETE RESTRICT,
  unit_id INTEGER NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  conversion_rate REAL NOT NULL DEFAULT 1,
  qty_input REAL NOT NULL,
  qty_base REAL NOT NULL,
  to_qty_base REAL DEFAULT 0,
  unit_price REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  location_id INTEGER REFERENCES warehouse_locations(id) ON DELETE SET NULL,
  to_location_id INTEGER REFERENCES warehouse_locations(id) ON DELETE SET NULL,
  note TEXT DEFAULT ''
);

-- 13. Sổ cái tồn kho (Inventory Ledger)
CREATE TABLE IF NOT EXISTS stock_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_id INTEGER NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
  voucher_item_id INTEGER NOT NULL REFERENCES voucher_items(id) ON DELETE CASCADE,
  voucher_no TEXT NOT NULL,
  voucher_type TEXT NOT NULL,
  voucher_date TEXT NOT NULL,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  location_id INTEGER REFERENCES warehouse_locations(id) ON DELETE SET NULL,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  qty_in REAL NOT NULL DEFAULT 0,
  qty_out REAL NOT NULL DEFAULT 0,
  unit_cost REAL NOT NULL DEFAULT 0,
  amount_in REAL NOT NULL DEFAULT 0,
  amount_out REAL NOT NULL DEFAULT 0
);

-- 14. Đánh số chứng từ tự động
CREATE TABLE IF NOT EXISTS voucher_sequences (
  prefix TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  last_number INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (prefix, period_ym)
);

-- 15. Nhật ký hệ thống (Audit Log)
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  username TEXT NOT NULL DEFAULT 'admin',
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT DEFAULT '',
  detail TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_ledger_date ON stock_ledger(voucher_date);
CREATE INDEX IF NOT EXISTS idx_ledger_prod_wh ON stock_ledger(product_id, warehouse_id, voucher_date);
CREATE INDEX IF NOT EXISTS idx_vouchers_date_type ON vouchers(voucher_date, voucher_type);
CREATE INDEX IF NOT EXISTS idx_vouchers_wh ON vouchers(warehouse_id, voucher_date);
CREATE INDEX IF NOT EXISTS idx_products_code ON products(code);
CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
