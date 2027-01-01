const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored) return false;
  if (stored.startsWith('scrypt:')) {
    const [, salt, hash] = stored.split(':');
    const derived = crypto.scryptSync(password, salt, 64);
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), derived);
  }
  // Tương thích ngược với SHA-256 cũ
  const legacy = crypto.createHash('sha256').update(password).digest('hex');
  return legacy === stored;
}

class WarehouseDB {
  constructor(dbPath) {
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('temp_store = MEMORY');
    this.db.pragma('cache_size = -64000');
    this._initSchema();
    this._migrateIfNeeded();
    this._seedDefaults();
  }

  _initSchema() {
    const schemaPath = path.join(__dirname, 'schema.sql');
    const sql = fs.readFileSync(schemaPath, 'utf8');
    this.db.exec(sql);
  }

  _migrateIfNeeded() {
    // Đảm bảo tương thích nếu nâng cấp từ file .db phiên bản 1.0.0
    const userCols = this.db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    if (!userCols.includes('department')) {
      this.db.exec("ALTER TABLE users ADD COLUMN department TEXT DEFAULT ''");
    }
    if (!userCols.includes('default_warehouse_id')) {
      this.db.exec('ALTER TABLE users ADD COLUMN default_warehouse_id INTEGER');
    }
    const compCols = this.db.prepare('PRAGMA table_info(company_info)').all().map((c) => c.name);
    if (!compCols.includes('default_print_template')) {
      this.db.exec("ALTER TABLE company_info ADD COLUMN default_print_template TEXT DEFAULT 'A4_FULL'");
    }
    // v2.0.5: Đổi tên ĐVT mặc định 'Cây (4m)' -> 'Cây' và bổ sung 'Cuộn' nếu chưa có
    this.db.prepare("UPDATE units SET name = 'Cây' WHERE code = 'CAY' AND name = 'Cây (4m)'").run();
    const hasCuon = this.db.prepare("SELECT id FROM units WHERE UPPER(code) = 'CUON' OR LOWER(name) = 'cuộn'").get();
    if (!hasCuon) {
      this.db.prepare("INSERT OR IGNORE INTO units (code, name) VALUES ('CUON', 'Cuộn')").run();
    }
    // v2.0.41: Hỗ trợ cột dữ liệu tùy chỉnh cho vật tư (sau import có thể thêm cột & chỉnh sửa)
    const prodCols = this.db.prepare('PRAGMA table_info(products)').all().map((c) => c.name);
    if (!prodCols.includes('custom_fields')) {
      this.db.exec("ALTER TABLE products ADD COLUMN custom_fields TEXT DEFAULT '{}'");
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS product_custom_columns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        col_key TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL,
        col_type TEXT NOT NULL DEFAULT 'text',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      CREATE TABLE IF NOT EXISTS voucher_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        voucher_type TEXT NOT NULL DEFAULT 'PX',
        partner_id INTEGER,
        note TEXT DEFAULT '',
        items_json TEXT NOT NULL DEFAULT '[]',
        created_by TEXT DEFAULT 'admin',
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
    `);
  }

  _seedDefaults() {
    const comp = this.db.prepare('SELECT id FROM company_info WHERE id = 1').get();
    if (!comp) this.db.prepare('INSERT INTO company_info (id) VALUES (1)').run();

    let defaultWhId;
    const wh = this.db.prepare('SELECT id FROM warehouses ORDER BY id LIMIT 1').get();
    if (!wh) {
      defaultWhId = this.db.prepare(
        "INSERT INTO warehouses (code, name, address, manager) VALUES ('KHO-CHINH', 'Kho Vật tư Chính - Mộc Hóa', 'Xí nghiệp Cấp nước Mộc Hóa', 'Thủ kho chính')"
      ).run().lastInsertRowid;
      this.db.prepare(
        "INSERT INTO warehouse_locations (warehouse_id, code, name) VALUES (?, 'KE-A1', 'Kệ A1 - Ống nhựa'), (?, 'KE-B1', 'Kệ B1 - Phụ kiện & Đồng hồ')"
      ).run(defaultWhId, defaultWhId);
    } else {
      defaultWhId = wh.id;
    }

    const admin = this.db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
    if (!admin) {
      const adminId = this.db.prepare(
        "INSERT INTO users (username, password_hash, full_name, department, role, can_view_cost, default_warehouse_id) VALUES ('admin', ?, 'Quản trị viên', 'Ban Giám đốc', 'ADMIN', 1, ?)"
      ).run(hashPassword('admin123'), defaultWhId).lastInsertRowid;
      this.db.prepare('INSERT OR IGNORE INTO user_warehouses (user_id, warehouse_id) VALUES (?, ?)').run(adminId, defaultWhId);
    }

    const unitCount = this.db.prepare('SELECT COUNT(*) AS c FROM units').get().c;
    if (unitCount === 0) {
      const ins = this.db.prepare('INSERT INTO units (code, name) VALUES (?, ?)');
      [['CAI', 'Cái'], ['MET', 'Mét'], ['CAY', 'Cây'], ['CUON', 'Cuộn'], ['BO', 'Bộ'], ['THUNG', 'Thùng'], ['KG', 'Kg'], ['LIT', 'Lít']].forEach(
        ([c, n]) => ins.run(c, n)
      );
    }

    const insGrp = this.db.prepare('INSERT OR IGNORE INTO product_groups (code, name) VALUES (?, ?)');
    [
      ['ONG', 'Ống nhựa uPVC / HDPE'],
      ['DHN', 'Đồng hồ nước'],
      ['VAN', 'Van, Bơm & Thiết bị'],
      ['PK', 'Phụ kiện (Co, Tê, Măng sông, Mặt bích)'],
      ['VTP', 'Bu lông, Keo, Ron & Vật tư phụ'],
      ['HC', 'Hóa chất & Vật tư xử lý'],
    ].forEach(([c, n]) => insGrp.run(c, n));

    // Tự động phân nhóm cho các vật tư chưa có nhóm (giữ nguyên các vật tư đã chọn nhóm thủ công)
    this.autoCategorizeProducts('system');
  }

  autoCategorizeProducts(username = 'admin') {
    const insGrp = this.db.prepare('INSERT OR IGNORE INTO product_groups (code, name) VALUES (?, ?)');
    [
      ['ONG', 'Ống nhựa uPVC / HDPE'],
      ['DHN', 'Đồng hồ nước'],
      ['VAN', 'Van, Bơm & Thiết bị'],
      ['PK', 'Phụ kiện (Co, Tê, Măng sông, Mặt bích)'],
      ['VTP', 'Bu lông, Keo, Ron & Vật tư phụ'],
      ['HC', 'Hóa chất & Vật tư xử lý'],
    ].forEach(([c, n]) => insGrp.run(c, n));

    const groups = this.db.prepare('SELECT id, code FROM product_groups').all();
    const gMap = new Map(groups.map((g) => [String(g.code).toUpperCase(), g.id]));
    const ungrouped = this.db.prepare('SELECT id, name FROM products WHERE is_active = 1 AND group_id IS NULL').all();
    if (!ungrouped.length) return { categorized: 0, remaining: 0 };

    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').trim();
    const pickGroupCode = (name) => {
      const n = norm(name);
      if (/(dong ho|hop bao ve|hop dong ho)/.test(n)) return 'DHN';
      if (/^(ong\b|ong )/.test(n) || /\bong (pvc|upvc|pe|hdpe|nhua|kem|thep|gang)\b/.test(n)) return 'ONG';
      if (/^(van\b|bom\b|bet\b|phao\b|romine|hop van)/.test(n) || /\b(van khoa|van 1 chieu|van xa|van bi|van cong|van buom|hop van|romine|phao)\b/.test(n)) return 'VAN';
      if (/(bulong|bulon|bu long|ron\b|keo\b|bang keo|long den|oc vit|tan inox)/.test(n)) return 'VTP';
      if (/(hoa chat|clo\b|chlorine|phen\b|javen|pac\b)/.test(n)) return 'HC';
      if (/(coude|manchon|tec\b|te\b|dau\b|moi\b|kep\b|nut\b|mat bich|kieng\b|rac co|dai\b|bu\b|chup\b|conse|con\b|coporation|hai dau|noi\b|mang song|co\b|bich\b)/.test(n)) return 'PK';
      return null;
    };

    const upd = this.db.prepare('UPDATE products SET group_id = ? WHERE id = ?');
    let categorized = 0;
    const tx = this.db.transaction(() => {
      for (const p of ungrouped) {
        const code = pickGroupCode(p.name);
        const gid = code ? gMap.get(code) : null;
        if (gid) {
          upd.run(gid, p.id);
          categorized += 1;
        }
      }
    });
    tx();
    if (categorized > 0 && username !== 'system') {
      this.logAction(username, 'AUTO_GROUP', 'products', '', `Tự động phân nhóm ${categorized} vật tư`);
    }
    return { categorized, remaining: ungrouped.length - categorized };
  }

  setBatchAuditMode(enabled) {
    this._batchAuditMode = !!enabled;
  }

  logAction(username, action, entity, entityId = '', detail = '') {
    const act = String(action || '').toUpperCase();
    const ent = String(entity || '');
    const user = username || 'admin';

    // Bỏ qua các thao tác phụ / rác không cần ghi nhật ký chi tiết
    if (['AUTO_GROUP', 'CREATE_TEMPLATE', 'UPDATE_TEMPLATE', 'DELETE_TEMPLATE'].includes(act)) {
      return;
    }

    // Khi đang import Excel hàng loạt, gom chung 1 dòng IMPORT_EXCEL ở cuối thay vì ghi từng vật tư
    if (this._batchAuditMode && ent === 'products' && ['IMPORT_FILL', 'UPDATE_PRICE', 'CREATE', 'UPDATE'].includes(act)) {
      return;
    }

    // Tránh ghi trùng nhiều dòng LOGIN liên tiếp của cùng 1 tài khoản trong vòng 30 phút
    if (act === 'LOGIN') {
      try {
        const recent = this.db.prepare(`
          SELECT id FROM audit_logs
          WHERE username = ? AND action = 'LOGIN'
            AND (strftime('%s', 'now', 'localtime') - strftime('%s', created_at)) < 1800
          ORDER BY id DESC LIMIT 1
        `).get(user);
        if (recent) return;
      } catch {}
    }

    this.db.prepare(
      'INSERT INTO audit_logs (username, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
    ).run(user, act, ent, String(entityId), detail);
  }

  close() {
    if (this.db) {
      try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
      try { this.db.pragma('journal_mode = DELETE'); } catch {}
      try { this.db.close(); } catch {}
      this.db = null;
    }
  }

  createConsistentSnapshot(targetFilePath) {
    if (fs.existsSync(targetFilePath)) fs.unlinkSync(targetFilePath);
    fs.mkdirSync(path.dirname(targetFilePath), { recursive: true });
    const escaped = targetFilePath.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}'`);
    return targetFilePath;
  }

  // ===== ĐĂNG NHẬP, TỰ ĐĂNG KÝ TÀI KHOẢN & CHỌN/TẠO KHO =====
  getPublicWarehouses() {
    return this.db.prepare('SELECT id, code, name, address, manager FROM warehouses WHERE is_active = 1 ORDER BY code').all();
  }

  _buildUserSession(userRow) {
    const allowedWhs = userRow.role === 'ADMIN'
      ? this.getPublicWarehouses()
      : this.db.prepare(`
          SELECT w.id, w.code, w.name, w.address, w.manager
          FROM warehouses w
          JOIN user_warehouses uw ON uw.warehouse_id = w.id
          WHERE uw.user_id = ? AND w.is_active = 1
          ORDER BY w.code
        `).all(userRow.id);

    const activeWhId = userRow.default_warehouse_id || allowedWhs[0]?.id || null;
    return {
      id: userRow.id,
      username: userRow.username,
      full_name: userRow.full_name,
      department: userRow.department || '',
      role: userRow.role,
      can_view_cost: Boolean(userRow.can_view_cost),
      default_warehouse_id: activeWhId,
      warehouses: allowedWhs
    };
  }

  loginUser(username, password) {
    const u = this.db.prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)').get((username || '').trim());
    if (!u || !verifyPassword(password || '', u.password_hash)) {
      throw new Error('Tên đăng nhập hoặc mật khẩu không đúng!');
    }
    if (!u.is_active) {
      throw new Error('Tài khoản này đã bị tạm khóa. Liên hệ Quản trị viên.');
    }
    this.logAction(u.username, 'LOGIN', 'users', u.id, `Đăng nhập hệ thống (${u.full_name})`);
    return this._buildUserSession(u);
  }

  registerUser({ username, password, full_name, department = '', warehouse_mode = 'EXISTING', warehouse_ids = [], new_warehouse = null }) {
    const cleanUser = (username || '').trim();
    if (!cleanUser || cleanUser.length < 3) throw new Error('Tên đăng nhập phải từ 3 ký tự trở lên.');
    if (!password || password.length < 4) throw new Error('Mật khẩu phải từ 4 ký tự trở lên.');
    if (!full_name || !full_name.trim()) throw new Error('Vui lòng nhập Họ và tên nhân viên.');

    const exists = this.db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').get(cleanUser);
    if (exists) throw new Error(`Tên đăng nhập "${cleanUser}" đã tồn tại!`);

    const tx = this.db.transaction(() => {
      let assignedIds = [];
      if (warehouse_mode === 'NEW') {
        if (!new_warehouse || !new_warehouse.code?.trim() || !new_warehouse.name?.trim()) {
          throw new Error('Vui lòng nhập Mã kho và Tên kho mới!');
        }
        const whId = this.db.prepare(
          'INSERT INTO warehouses (code, name, address, manager) VALUES (?, ?, ?, ?)'
        ).run(
          new_warehouse.code.trim().toUpperCase(),
          new_warehouse.name.trim(),
          (new_warehouse.address || '').trim(),
          full_name.trim()
        ).lastInsertRowid;
        assignedIds = [whId];
      } else {
        assignedIds = (warehouse_ids || []).map(Number).filter(Boolean);
        if (assignedIds.length === 0) {
          const firstWh = this.db.prepare('SELECT id FROM warehouses WHERE is_active = 1 ORDER BY id LIMIT 1').get();
          if (firstWh) assignedIds = [firstWh.id];
        }
      }

      const defaultWh = assignedIds[0] || null;
      const userId = this.db.prepare(`
        INSERT INTO users (username, password_hash, full_name, department, role, can_view_cost, default_warehouse_id)
        VALUES (?, ?, ?, ?, 'STOREKEEPER', 1, ?)
      `).run(cleanUser, hashPassword(password), full_name.trim(), department.trim(), defaultWh).lastInsertRowid;

      const insUW = this.db.prepare('INSERT OR IGNORE INTO user_warehouses (user_id, warehouse_id) VALUES (?, ?)');
      for (const wid of assignedIds) insUW.run(userId, wid);

      this.logAction(cleanUser, 'REGISTER', 'users', userId, `Tự đăng ký tài khoản (${warehouse_mode === 'NEW' ? 'Tạo kho mới' : 'Dùng kho hiện có'})`);
      const u = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      return this._buildUserSession(u);
    });

    const session = tx();
    try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
    return session;
  }

  exportUsersSnapshot() {
    const users = this.db.prepare('SELECT id, username, password_hash, full_name, department, role, can_view_cost, default_warehouse_id, is_active, created_at FROM users ORDER BY id').all();
    const whMap = new Map(this.db.prepare('SELECT id, code FROM warehouses').all().map((w) => [w.id, w.code]));
    const uwStmt = this.db.prepare('SELECT warehouse_id FROM user_warehouses WHERE user_id = ?');
    return {
      version: 1,
      updated_at: new Date().toISOString(),
      users: users.map((u) => ({
        username: u.username,
        password_hash: u.password_hash,
        full_name: u.full_name,
        department: u.department || '',
        role: u.role || 'STOREKEEPER',
        can_view_cost: Number(u.can_view_cost ? 1 : 0),
        is_active: Number(u.is_active ? 1 : 0),
        default_warehouse_code: whMap.get(u.default_warehouse_id) || null,
        warehouse_codes: uwStmt.all(u.id).map((r) => whMap.get(r.warehouse_id)).filter(Boolean),
        created_at: u.created_at || new Date().toISOString()
      }))
    };
  }

  mergeUsersSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.users) || snapshot.users.length === 0) {
      return { merged: 0 };
    }
    const whByCode = new Map(this.db.prepare('SELECT id, code FROM warehouses WHERE is_active = 1').all().map((w) => [String(w.code).toUpperCase(), w.id]));
    const fallbackWh = this.db.prepare('SELECT id FROM warehouses WHERE is_active = 1 ORDER BY id LIMIT 1').get();
    const fallbackWhId = fallbackWh ? fallbackWh.id : null;

    let merged = 0;
    const tx = this.db.transaction(() => {
      const findUser = this.db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)');
      const insUser = this.db.prepare(`
        INSERT INTO users (username, password_hash, full_name, department, role, can_view_cost, default_warehouse_id, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insUW = this.db.prepare('INSERT OR IGNORE INTO user_warehouses (user_id, warehouse_id) VALUES (?, ?)');

      for (const u of snapshot.users) {
        const uname = String(u.username || '').trim();
        if (!uname || !u.password_hash) continue;
        if (findUser.get(uname)) continue;

        const defWhId = (u.default_warehouse_code && whByCode.get(String(u.default_warehouse_code).toUpperCase())) || fallbackWhId;
        const userId = insUser.run(
          uname,
          u.password_hash,
          String(u.full_name || uname).trim(),
          String(u.department || '').trim(),
          u.role === 'ADMIN' ? 'ADMIN' : 'STOREKEEPER',
          u.can_view_cost ? 1 : 0,
          defWhId,
          u.is_active === 0 ? 0 : 1
        ).lastInsertRowid;

        const mappedWhIds = (Array.isArray(u.warehouse_codes) ? u.warehouse_codes : [])
          .map((c) => whByCode.get(String(c).toUpperCase()))
          .filter(Boolean);
        if (mappedWhIds.length === 0 && defWhId) mappedWhIds.push(defWhId);
        for (const wid of mappedWhIds) insUW.run(userId, wid);
        merged++;
      }
    });
    tx();
    if (merged > 0) {
      try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
    }
    return { merged };
  }

  setUserDefaultWarehouse(userId, warehouseId) {
    this.db.prepare('UPDATE users SET default_warehouse_id = ? WHERE id = ?').run(warehouseId, userId);
    const u = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return this._buildUserSession(u);
  }

  getAllUsers() {
    const users = this.db.prepare('SELECT id, username, full_name, department, role, can_view_cost, default_warehouse_id, is_active, created_at FROM users ORDER BY id').all();
    const uwStmt = this.db.prepare('SELECT warehouse_id FROM user_warehouses WHERE user_id = ?');
    return users.map((u) => ({
      ...u,
      warehouse_ids: uwStmt.all(u.id).map((r) => r.warehouse_id)
    }));
  }

  updateUserPermissions({ id, role, can_view_cost, is_active, warehouse_ids }, actor = 'admin') {
    const tx = this.db.transaction(() => {
      this.db.prepare('UPDATE users SET role = ?, can_view_cost = ?, is_active = ? WHERE id = ?')
        .run(role, can_view_cost ? 1 : 0, is_active ? 1 : 0, id);
      if (Array.isArray(warehouse_ids)) {
        this.db.prepare('DELETE FROM user_warehouses WHERE user_id = ?').run(id);
        const ins = this.db.prepare('INSERT OR IGNORE INTO user_warehouses (user_id, warehouse_id) VALUES (?, ?)');
        for (const wid of warehouse_ids) ins.run(id, Number(wid));
      }
      this.logAction(actor, 'UPDATE_USER', 'users', id, `Cập nhật quyền user #${id} (${role}, xem giá vốn: ${can_view_cost})`);
    });
    tx();
    try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
    return true;
  }

  // ===== HỆ THỐNG =====
  getCompanyInfo() {
    return this.db.prepare('SELECT * FROM company_info WHERE id = 1').get();
  }

  updateCompanyInfo(data, username = 'admin') {
    this.db.prepare(`
      UPDATE company_info
      SET name = @name, address = @address, phone = @phone, tax_code = @tax_code,
          director = @director, chief_accountant = @chief_accountant, storekeeper = @storekeeper,
          lock_date = @lock_date, default_print_template = @default_print_template,
          auto_backup_local = @auto_backup_local, auto_backup_github = @auto_backup_github
      WHERE id = 1
    `).run({ default_print_template: 'A4_FULL', ...data });
    this.logAction(username, 'UPDATE', 'company_info', '1', `Cập nhật thông tin công ty / khóa sổ (${data.lock_date || 'chưa khóa'})`);
    return this.getCompanyInfo();
  }

  getAuditLogs(limit = 200) {
    const maxRows = Math.max(50, Number(limit) || 200);
    const rawLimit = Math.min(maxRows * 10, 3000);
    const rows = this.db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?').all(rawLimit);
    const IGNORED_ACTIONS = new Set(['AUTO_GROUP', 'CREATE_TEMPLATE', 'UPDATE_TEMPLATE', 'DELETE_TEMPLATE']);
    const GROUPABLE_PRODUCT_ACTIONS = new Set(['IMPORT_FILL', 'UPDATE_PRICE', 'CREATE', 'UPDATE']);

    const formatDetailNumbers = (text) => {
      if (!text) return '';
      return String(text).replace(/(Tổng(?: mới)?:\s*)(\d+(?:\.\d+)?)(?!\s*đ)/g, (_, prefix, numStr) => {
        const n = Math.round(Number(numStr));
        return Number.isFinite(n) ? `${prefix}${n.toLocaleString('vi-VN')} đ` : `${prefix}${numStr}`;
      });
    };

    const grouped = [];
    let i = 0;
    while (i < rows.length && grouped.length < maxRows) {
      const row = rows[i];
      if (IGNORED_ACTIONS.has(row.action)) {
        i++;
        continue;
      }

      // Gom các dòng nhật ký thao tác vật tư giống nhau trong cùng 1 phút (dữ liệu cũ từ các phiên bản trước)
      if (row.entity === 'products' && GROUPABLE_PRODUCT_ACTIONS.has(row.action)) {
        const minuteKey = String(row.created_at || '').slice(0, 16);
        let j = i + 1;
        while (
          j < rows.length &&
          rows[j].username === row.username &&
          rows[j].entity === 'products' &&
          rows[j].action === row.action &&
          String(rows[j].created_at || '').slice(0, 16) === minuteKey
        ) {
          j++;
        }
        const count = j - i;
        if (count > 1) {
          const isImportFill = row.action === 'IMPORT_FILL';
          const summaryAction = isImportFill ? 'IMPORT_EXCEL' : row.action;
          const summaryDetail = isImportFill
            ? `Import / bổ sung dữ liệu vật tư từ Excel (đã gom ${count} dòng giống nhau)`
            : row.action === 'UPDATE_PRICE'
              ? `Cập nhật đơn giá hàng loạt từ Excel (đã gom ${count} vật tư)`
              : row.action === 'CREATE'
                ? `Thêm mới vật tư hàng loạt (đã gom ${count} vật tư)`
                : `Cập nhật danh mục vật tư hàng loạt (đã gom ${count} vật tư)`;
          grouped.push({
            ...row,
            action: summaryAction,
            detail: summaryDetail,
            grouped_count: count,
          });
          i = j;
          continue;
        }
      }

      grouped.push({
        ...row,
        detail: formatDetailNumbers(row.detail),
      });
      i++;
    }
    return grouped;
  }

  cleanAuditLogsNoise(username = 'admin') {
    const tx = this.db.transaction(() => {
      const r1 = this.db.prepare(
        "DELETE FROM audit_logs WHERE action IN ('IMPORT_FILL', 'AUTO_GROUP', 'CREATE_TEMPLATE', 'UPDATE_TEMPLATE', 'DELETE_TEMPLATE')"
      ).run();

      // Xóa các dòng LOGIN trùng lặp của cùng 1 tài khoản trong vòng 30 phút (giữ lại bản mới nhất)
      const logins = this.db.prepare(
        "SELECT id, username, created_at FROM audit_logs WHERE action = 'LOGIN' ORDER BY id DESC"
      ).all();
      const keptLastByUser = new Map();
      const dupIds = [];
      for (const row of logins) {
        const ts = Date.parse(String(row.created_at || '').replace(' ', 'T'));
        const prevTs = keptLastByUser.get(row.username);
        if (Number.isFinite(ts) && Number.isFinite(prevTs) && Math.abs(prevTs - ts) < 30 * 60 * 1000) {
          dupIds.push(row.id);
        } else {
          keptLastByUser.set(row.username, ts);
        }
      }
      let dupDeleted = 0;
      if (dupIds.length > 0) {
        const delStmt = this.db.prepare('DELETE FROM audit_logs WHERE id = ?');
        for (const id of dupIds) {
          delStmt.run(id);
          dupDeleted++;
        }
      }
      return (r1.changes || 0) + dupDeleted;
    });
    const deleted = tx();
    if (deleted > 0) {
      this.logAction(username, 'CLEAN_LOG', 'system', '', `Dọn dẹp ${deleted} dòng nhật ký rác cũ`);
    }
    return { deleted };
  }

  _checkLockDate(voucherDate) {
    const info = this.getCompanyInfo();
    if (info && info.lock_date && voucherDate <= info.lock_date) {
      throw new Error(`Chứng từ ngày ${voucherDate} nằm trong kỳ đã khóa sổ (<= ${info.lock_date}). Không thể thêm/sửa/xóa!`);
    }
  }

  generateVoucherNo(voucherType, voucherDate) {
    const ym = voucherDate.replace(/-/g, '').slice(2, 6);
    const row = this.db.prepare('SELECT last_number FROM voucher_sequences WHERE prefix = ? AND period_ym = ?').get(voucherType, ym);
    const nextNum = (row ? row.last_number : 0) + 1;
    this.db.prepare(`
      INSERT INTO voucher_sequences (prefix, period_ym, last_number) VALUES (?, ?, ?)
      ON CONFLICT(prefix, period_ym) DO UPDATE SET last_number = excluded.last_number
    `).run(voucherType, ym, nextNum);
    return `${voucherType}${ym}-${String(nextNum).padStart(4, '0')}`;
  }

  // ===== DANH MỤC =====
  getMasterData(warehouseFilterId = null) {
    const whSub = warehouseFilterId ? 'AND sl.warehouse_id = @whId' : '';
    return {
      warehouses: this.db.prepare('SELECT * FROM warehouses WHERE is_active = 1 ORDER BY code').all(),
      locations: this.db.prepare(`
        SELECT wl.*, w.code AS warehouse_code, w.name AS warehouse_name
        FROM warehouse_locations wl JOIN warehouses w ON w.id = wl.warehouse_id
        ORDER BY w.code, wl.code
      `).all(),
      groups: this.db.prepare('SELECT * FROM product_groups ORDER BY code').all(),
      units: this.db.prepare('SELECT * FROM units ORDER BY name').all(),
      partners: this.db.prepare('SELECT * FROM partners WHERE is_active = 1 ORDER BY type, code').all(),
      products: this.db.prepare(`
        SELECT p.*, pg.name AS group_name, u.name AS base_unit_name,
               COALESCE((SELECT SUM(qty_in - qty_out) FROM stock_ledger sl WHERE sl.product_id = p.id ${whSub}), 0) AS current_stock
        FROM products p
        LEFT JOIN product_groups pg ON pg.id = p.group_id
        JOIN units u ON u.id = p.base_unit_id
        WHERE p.is_active = 1
        ORDER BY p.code
      `).all({ whId: warehouseFilterId }).map((p) => {
        let parsedCustom = {};
        try { parsedCustom = JSON.parse(p.custom_fields || '{}') || {}; } catch { parsedCustom = {}; }
        return { ...p, custom_fields_obj: parsedCustom };
      }),
      customColumns: this.db.prepare('SELECT * FROM product_custom_columns ORDER BY sort_order, id').all(),
      conversions: this.db.prepare(`
        SELECT c.*, u.name AS unit_name
        FROM product_unit_conversions c JOIN units u ON u.id = c.unit_id
      `).all()
    };
  }

  saveProduct(p, conversions = [], username = 'admin') {
    const tx = this.db.transaction(() => {
      const payload = {
        ...p,
        custom_fields: typeof p.custom_fields === 'string'
          ? p.custom_fields
          : JSON.stringify(p.custom_fields_obj || p.custom_fields || {})
      };
      let id = payload.id;
      if (id) {
        this.db.prepare(`
          UPDATE products SET code=@code, barcode=@barcode, name=@name, group_id=@group_id,
            base_unit_id=@base_unit_id, min_stock=@min_stock, max_stock=@max_stock,
            default_import_price=@default_import_price, default_export_price=@default_export_price,
            note=@note, custom_fields=@custom_fields
          WHERE id=@id
        `).run(payload);
        this.db.prepare('DELETE FROM product_unit_conversions WHERE product_id = ?').run(id);
      } else {
        id = this.db.prepare(`
          INSERT INTO products (code, barcode, name, group_id, base_unit_id, min_stock, max_stock, default_import_price, default_export_price, note, custom_fields)
          VALUES (@code, @barcode, @name, @group_id, @base_unit_id, @min_stock, @max_stock, @default_import_price, @default_export_price, @note, @custom_fields)
        `).run(payload).lastInsertRowid;
      }
      const insConv = this.db.prepare('INSERT INTO product_unit_conversions (product_id, unit_id, conversion_rate) VALUES (?, ?, ?)');
      for (const c of conversions) {
        if (c.unit_id && Number(c.conversion_rate) > 0 && Number(c.unit_id) !== Number(p.base_unit_id)) {
          insConv.run(id, c.unit_id, Number(c.conversion_rate));
        }
      }
      this.logAction(username, p.id ? 'UPDATE' : 'CREATE', 'products', id, `${p.code} - ${p.name}`);
      return id;
    });
    return tx();
  }

  getCustomColumns() {
    return this.db.prepare('SELECT * FROM product_custom_columns ORDER BY sort_order, id').all();
  }

  saveCustomColumn({ label, col_type = 'text' }, username = 'admin') {
    const cleanLabel = String(label || '').replace(/\s+/g, ' ').trim();
    if (!cleanLabel) throw new Error('Vui lòng nhập tên cột dữ liệu!');
    const slug = cleanLabel
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd').replace(/Đ/g, 'D')
      .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || 'cot';
    let colKey = slug;
    let seq = 2;
    while (this.db.prepare('SELECT id FROM product_custom_columns WHERE col_key = ?').get(colKey)) {
      colKey = `${slug}_${seq++}`;
    }
    const maxOrder = this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM product_custom_columns').get().m;
    const id = this.db.prepare(
      'INSERT INTO product_custom_columns (col_key, label, col_type, sort_order) VALUES (?, ?, ?, ?)'
    ).run(colKey, cleanLabel, col_type === 'number' ? 'number' : 'text', maxOrder + 1).lastInsertRowid;
    this.logAction(username, 'CREATE_COLUMN', 'product_custom_columns', id, `Thêm cột: ${cleanLabel} (${colKey})`);
    return { id, col_key: colKey, label: cleanLabel, col_type: col_type === 'number' ? 'number' : 'text' };
  }

  deleteCustomColumn(colKey, username = 'admin') {
    const row = this.db.prepare('SELECT * FROM product_custom_columns WHERE col_key = ?').get(String(colKey || ''));
    if (!row) throw new Error('Không tìm thấy cột dữ liệu cần xóa!');
    this.db.prepare('DELETE FROM product_custom_columns WHERE col_key = ?').run(row.col_key);
    this.logAction(username, 'DELETE_COLUMN', 'product_custom_columns', row.id, `Xóa cột: ${row.label}`);
    return true;
  }

  bulkUpdateProducts(items = [], username = 'admin') {
    if (!Array.isArray(items) || items.length === 0) return { updated: 0 };
    let updated = 0;
    const getStmt = this.db.prepare('SELECT * FROM products WHERE id = ?');
    const updStmt = this.db.prepare(`
      UPDATE products
      SET name=@name, base_unit_id=@base_unit_id, group_id=@group_id,
          default_import_price=@default_import_price, default_export_price=@default_export_price,
          min_stock=@min_stock, max_stock=@max_stock, note=@note, custom_fields=@custom_fields
      WHERE id=@id
    `);
    const tx = this.db.transaction(() => {
      for (const it of items) {
        const cur = getStmt.get(Number(it.id));
        if (!cur) continue;
        let curCustom = {};
        try { curCustom = JSON.parse(cur.custom_fields || '{}') || {}; } catch { curCustom = {}; }
        const mergedCustom = { ...curCustom, ...(it.custom_fields_obj || {}) };
        updStmt.run({
          id: cur.id,
          name: it.name !== undefined && String(it.name).trim() ? String(it.name).trim() : cur.name,
          base_unit_id: it.base_unit_id ? Number(it.base_unit_id) : cur.base_unit_id,
          group_id: it.group_id !== undefined ? (it.group_id ? Number(it.group_id) : null) : cur.group_id,
          default_import_price: it.default_import_price !== undefined ? Number(it.default_import_price || 0) : cur.default_import_price,
          default_export_price: it.default_export_price !== undefined ? Number(it.default_export_price || 0) : cur.default_export_price,
          min_stock: it.min_stock !== undefined ? Number(it.min_stock || 0) : cur.min_stock,
          max_stock: it.max_stock !== undefined ? Number(it.max_stock || 0) : cur.max_stock,
          note: it.note !== undefined ? String(it.note || '').trim() : (cur.note || ''),
          custom_fields: JSON.stringify(mergedCustom),
        });
        updated++;
      }
    });
    tx();
    if (updated > 0) {
      this.logAction(username, 'BULK_UPDATE', 'products', '', `Chỉnh sửa nhanh ${updated} mặt hàng trên bảng`);
      try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
    }
    return { updated };
  }

  renameProductCode(productId, newCode, username = 'admin') {
    const old = this.db.prepare('SELECT code, name FROM products WHERE id = ?').get(productId);
    if (!old) throw new Error('Không tìm thấy hàng hóa');
    this.db.prepare('UPDATE products SET code = ? WHERE id = ?').run(newCode.trim(), productId);
    this.logAction(username, 'RENAME_CODE', 'products', productId, `Đổi mã ${old.code} -> ${newCode.trim()}`);
    return true;
  }

  savePartner(partner, username = 'admin') {
    const clean = {
      id: partner.id ? Number(partner.id) : undefined,
      code: String(partner.code || '').trim(),
      name: String(partner.name || '').trim(),
      type: partner.type || 'BP',
      phone: String(partner.phone || '').trim(),
      address: String(partner.address || '').trim(),
      tax_code: String(partner.tax_code || '').trim(),
      note: String(partner.note || '').trim(),
    };
    if (!clean.code || !clean.name) throw new Error('Vui lòng nhập đủ Mã và Tên!');
    if (clean.id) {
      this.db.prepare(`
        UPDATE partners SET code=@code, name=@name, type=@type, phone=@phone, address=@address, tax_code=@tax_code, note=@note
        WHERE id=@id
      `).run(clean);
      this.logAction(username, 'UPDATE', 'partners', clean.id, `${clean.code} - ${clean.name}`);
      return clean.id;
    }
    const id = this.db.prepare(`
      INSERT INTO partners (code, name, type, phone, address, tax_code, note)
      VALUES (@code, @name, @type, @phone, @address, @tax_code, @note)
    `).run(clean).lastInsertRowid;
    this.logAction(username, 'CREATE', 'partners', id, `${clean.code} - ${clean.name}`);
    return id;
  }

  deletePartner(id, username = 'admin') {
    const pid = Number(id);
    const partner = this.db.prepare('SELECT id, code, name FROM partners WHERE id = ?').get(pid);
    if (!partner) throw new Error('Không tìm thấy đối tượng cần xóa!');
    const used = this.db.prepare('SELECT COUNT(*) AS c FROM vouchers WHERE partner_id = ?').get(pid).c;
    if (used > 0) {
      throw new Error(`Không thể xóa "${partner.code} - ${partner.name}" vì đang có ${used} chứng từ liên quan!`);
    }
    this.db.prepare('DELETE FROM partners WHERE id = ?').run(pid);
    this.logAction(username, 'DELETE', 'partners', pid, `${partner.code} - ${partner.name}`);
    return true;
  }

  saveWarehouse(wh, username = 'admin', assignUserId = null) {
    if (wh.id) {
      this.db.prepare('UPDATE warehouses SET code=@code, name=@name, address=@address, manager=@manager WHERE id=@id').run(wh);
      return wh.id;
    }
    const id = this.db.prepare('INSERT INTO warehouses (code, name, address, manager) VALUES (@code, @name, @address, @manager)').run(wh).lastInsertRowid;
    if (assignUserId) {
      this.db.prepare('INSERT OR IGNORE INTO user_warehouses (user_id, warehouse_id) VALUES (?, ?)').run(assignUserId, id);
    }
    this.logAction(username, 'CREATE', 'warehouses', id, `${wh.code} - ${wh.name}`);
    return id;
  }

  saveLocation(loc, username = 'admin') {
    const code = String(loc.code || '').trim().toUpperCase();
    const name = String(loc.name || '').trim();
    if (!code || !name) throw new Error('Vui lòng nhập đủ Mã vị trí và Tên vị trí!');
    if (loc.id) {
      this.db.prepare(
        'UPDATE warehouse_locations SET warehouse_id = ?, code = ?, name = ?, note = ? WHERE id = ?'
      ).run(Number(loc.warehouse_id), code, name, loc.note || '', Number(loc.id));
      this.logAction(username, 'UPDATE', 'warehouse_locations', loc.id, `${code} - ${name}`);
      return Number(loc.id);
    }
    const id = this.db.prepare(
      'INSERT INTO warehouse_locations (warehouse_id, code, name, note) VALUES (?, ?, ?, ?)'
    ).run(Number(loc.warehouse_id), code, name, loc.note || '').lastInsertRowid;
    this.logAction(username, 'CREATE', 'warehouse_locations', id, `${code} - ${name}`);
    return id;
  }

  deleteLocation(id, username = 'admin') {
    const lid = Number(id);
    const loc = this.db.prepare('SELECT id, code, name FROM warehouse_locations WHERE id = ?').get(lid);
    if (!loc) throw new Error('Không tìm thấy vị trí kho!');
    const inItems = this.db.prepare('SELECT COUNT(*) AS c FROM voucher_items WHERE location_id = ? OR to_location_id = ?').get(lid, lid).c;
    const inLedger = this.db.prepare('SELECT COUNT(*) AS c FROM stock_ledger WHERE location_id = ?').get(lid).c;
    if (inItems > 0 || inLedger > 0) {
      throw new Error(`Không thể xóa vị trí "${loc.code} - ${loc.name}" vì đang có chứng từ/tồn kho gắn với vị trí này!`);
    }
    this.db.prepare('DELETE FROM warehouse_locations WHERE id = ?').run(lid);
    this.logAction(username, 'DELETE', 'warehouse_locations', lid, `${loc.code} - ${loc.name}`);
    return true;
  }

  saveUnit(u) {
    const code = String(u.code || '').trim().toUpperCase();
    const name = String(u.name || '').trim();
    if (!code || !name) throw new Error('Vui lòng nhập đủ Mã và Tên đơn vị tính!');
    if (u.id) {
      this.db.prepare('UPDATE units SET code = ?, name = ? WHERE id = ?').run(code, name, Number(u.id));
      return Number(u.id);
    }
    return this.db.prepare('INSERT INTO units (code, name) VALUES (?, ?)').run(code, name).lastInsertRowid;
  }

  deleteUnit(id) {
    const uid = Number(id);
    const inProd = this.db.prepare('SELECT COUNT(*) AS c FROM products WHERE base_unit_id = ?').get(uid).c;
    const inConv = this.db.prepare('SELECT COUNT(*) AS c FROM product_unit_conversions WHERE unit_id = ?').get(uid).c;
    const inVoucher = this.db.prepare('SELECT COUNT(*) AS c FROM voucher_items WHERE unit_id = ?').get(uid).c;
    if (inProd > 0 || inConv > 0 || inVoucher > 0) {
      throw new Error('Không thể xóa ĐVT này vì đang được sử dụng bởi hàng hóa hoặc chứng từ!');
    }
    this.db.prepare('DELETE FROM units WHERE id = ?').run(uid);
    return true;
  }

  updateProductPrices(id, importPrice, exportPrice, username = 'admin') {
    this.db.prepare(
      'UPDATE products SET default_import_price = ?, default_export_price = ? WHERE id = ?'
    ).run(Number(importPrice || 0), Number(exportPrice || 0), Number(id));
    this.logAction(username, 'UPDATE_PRICE', 'products', id, `Giá nhập: ${importPrice}, Giá bán: ${exportPrice}`);
    return true;
  }

  patchProductMissingFields(id, patch = {}, username = 'admin') {
    const existing = this.db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) return [];
    const filledFields = [];
    const next = {
      id,
      code: existing.code,
      barcode: existing.barcode,
      group_id: existing.group_id,
      base_unit_id: existing.base_unit_id,
      min_stock: Number(existing.min_stock || 0),
      max_stock: Number(existing.max_stock || 0),
      default_import_price: Number(existing.default_import_price || 0),
      default_export_price: Number(existing.default_export_price || 0),
      note: String(existing.note || ''),
    };

    if (patch.code && /^VT-\d{4,}$/i.test(String(existing.code || '')) && String(patch.code).toUpperCase() !== String(existing.code).toUpperCase()) {
      const dup = this.db.prepare('SELECT id FROM products WHERE UPPER(code) = UPPER(?) AND id != ?').get(patch.code, id);
      if (!dup) {
        next.code = String(patch.code).trim();
        if (!existing.barcode || existing.barcode === existing.code) next.barcode = next.code;
        filledFields.push('mã hàng');
      }
    }
    if ((!existing.barcode || !String(existing.barcode).trim()) && (patch.barcode || next.code)) {
      next.barcode = String(patch.barcode || next.code).trim();
      filledFields.push('mã vạch');
    }
    if (!existing.group_id && patch.group_id) {
      next.group_id = patch.group_id;
      filledFields.push('nhóm hàng');
    }
    if (next.min_stock <= 0 && Number(patch.min_stock) > 0) {
      next.min_stock = Number(patch.min_stock);
      filledFields.push('tồn tối thiểu');
    }
    if (next.max_stock <= 0 && Number(patch.max_stock) > 0) {
      next.max_stock = Number(patch.max_stock);
      filledFields.push('tồn tối đa');
    }
    if (Number(patch.default_import_price) > 0 && Number(patch.default_import_price) !== next.default_import_price) {
      if (next.default_import_price <= 0 || patch.explicitImportPrice) {
        next.default_import_price = Number(patch.default_import_price);
        filledFields.push('giá nhập');
      }
    }
    if (Number(patch.default_export_price) > 0 && Number(patch.default_export_price) !== next.default_export_price) {
      if (next.default_export_price <= 0 || patch.explicitExportPrice) {
        next.default_export_price = Number(patch.default_export_price);
        filledFields.push('giá bán');
      }
    }

    if (patch.note && String(patch.note).trim()) {
      const curNote = String(existing.note || '').trim();
      if (!curNote || /^Import Excel/i.test(curNote)) {
        next.note = String(patch.note).trim();
        filledFields.push('ghi chú');
      }
    }

    let curCustom = {};
    try { curCustom = JSON.parse(existing.custom_fields || '{}') || {}; } catch { curCustom = {}; }
    let customChanged = false;
    if (patch.custom_fields_obj && typeof patch.custom_fields_obj === 'object') {
      for (const [ck, cv] of Object.entries(patch.custom_fields_obj)) {
        if (cv !== null && cv !== undefined && String(cv).trim() !== '' && (curCustom[ck] === undefined || curCustom[ck] === '')) {
          curCustom[ck] = cv;
          customChanged = true;
        }
      }
    }
    if (customChanged) filledFields.push('cột tùy chỉnh');
    next.custom_fields = JSON.stringify(curCustom);

    if (filledFields.length > 0) {
      this.db.prepare(`
        UPDATE products
        SET code=@code, barcode=@barcode, group_id=@group_id, base_unit_id=@base_unit_id,
            min_stock=@min_stock, max_stock=@max_stock,
            default_import_price=@default_import_price, default_export_price=@default_export_price,
            note=@note, custom_fields=@custom_fields
        WHERE id=@id
      `).run(next);
      this.logAction(username, 'IMPORT_FILL', 'products', id, `Bổ sung từ Excel: ${filledFields.join(', ')}`);
    }
    return filledFields;
  }

  deleteProduct(id, username = 'admin') {
    const pid = Number(id);
    const prod = this.db.prepare('SELECT id, code, name FROM products WHERE id = ?').get(pid);
    if (!prod) throw new Error('Không tìm thấy vật tư cần xóa!');
    const inVoucher = this.db.prepare('SELECT COUNT(*) AS c FROM voucher_items WHERE product_id = ? OR to_product_id = ?').get(pid, pid).c;
    const inLedger = this.db.prepare('SELECT COUNT(*) AS c FROM stock_ledger WHERE product_id = ?').get(pid).c;
    if (inVoucher > 0 || inLedger > 0) {
      throw new Error(`Không thể xóa "${prod.code} - ${prod.name}" vì vật tư này đã có phát sinh phiếu nhập/xuất trong sổ kho!`);
    }
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM product_unit_conversions WHERE product_id = ?').run(pid);
      this.db.prepare('DELETE FROM products WHERE id = ?').run(pid);
      this.logAction(username, 'DELETE', 'products', pid, `${prod.code} - ${prod.name}`);
    });
    tx();
    return true;
  }

  saveGroup(g) {
    return this.db.prepare('INSERT INTO product_groups (code, name, note) VALUES (@code, @name, @note)').run(g).lastInsertRowid;
  }

  // ===== HỘP MẪU VẬT TƯ NHANH (COMBO NHẬP / XUẤT LẶP LẠI) =====
  getVoucherTemplates(voucherType = null) {
    const rows = voucherType && voucherType !== 'ALL'
      ? this.db.prepare("SELECT * FROM voucher_templates WHERE voucher_type = ? OR voucher_type = 'ALL' ORDER BY updated_at DESC, id DESC").all(voucherType)
      : this.db.prepare('SELECT * FROM voucher_templates ORDER BY updated_at DESC, id DESC').all();
    const prodMap = new Map(this.db.prepare(`
      SELECT p.id, p.code, p.name, p.base_unit_id, p.default_import_price, u.name AS base_unit_name
      FROM products p JOIN units u ON u.id = p.base_unit_id WHERE p.is_active = 1
    `).all().map((p) => [p.id, p]));
    const unitMap = new Map(this.db.prepare('SELECT id, name FROM units').all().map((u) => [u.id, u.name]));

    return rows.map((r) => {
      let rawItems = [];
      try { rawItems = JSON.parse(r.items_json || '[]') || []; } catch { rawItems = []; }
      const hydrated = rawItems.map((it) => {
        const p = prodMap.get(Number(it.product_id));
        return {
          product_id: Number(it.product_id),
          product_code: p ? p.code : (it.product_code || ''),
          product_name: p ? p.name : (it.product_name || '(Vật tư đã xóa)'),
          unit_id: Number(it.unit_id || p?.base_unit_id || 0),
          unit_name: unitMap.get(Number(it.unit_id)) || p?.base_unit_name || '',
          conversion_rate: Number(it.conversion_rate || 1),
          qty_input: Number(it.qty_input || 1),
          unit_price: Number(it.unit_price || p?.default_import_price || 0),
          location_id: it.location_id || null,
          note: String(it.note || ''),
          exists: !!p,
        };
      });
      return {
        id: r.id,
        name: r.name,
        voucher_type: r.voucher_type,
        partner_id: r.partner_id || null,
        note: r.note || '',
        items: hydrated,
        created_by: r.created_by || 'admin',
        created_at: r.created_at,
        updated_at: r.updated_at,
      };
    });
  }

  saveVoucherTemplate({ id = null, name, voucher_type = 'PX', partner_id = null, note = '', items = [] }, username = 'admin') {
    const cleanName = String(name || '').replace(/\s+/g, ' ').trim();
    if (!cleanName) throw new Error('Vui lòng nhập tên Mẫu vật tư!');
    const cleanItems = (Array.isArray(items) ? items : [])
      .filter((it) => it && Number(it.product_id) > 0 && Number(it.qty_input) > 0)
      .map((it) => ({
        product_id: Number(it.product_id),
        unit_id: Number(it.unit_id || 0),
        conversion_rate: Number(it.conversion_rate || 1),
        qty_input: Number(it.qty_input || 1),
        unit_price: Number(it.unit_price || 0),
        location_id: it.location_id ? Number(it.location_id) : null,
        note: String(it.note || '').trim(),
      }));
    if (cleanItems.length === 0) throw new Error('Mẫu vật tư phải có ít nhất 1 mặt hàng với số lượng > 0!');

    const vType = ['PX', 'PN', 'MH', 'ALL'].includes(voucher_type) ? voucher_type : 'PX';
    const itemsJson = JSON.stringify(cleanItems);

    if (id) {
      this.db.prepare(`
        UPDATE voucher_templates
        SET name = ?, voucher_type = ?, partner_id = ?, note = ?, items_json = ?, updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(cleanName, vType, partner_id || null, String(note || '').trim(), itemsJson, Number(id));
      this.logAction(username, 'UPDATE_TEMPLATE', 'voucher_templates', id, `Cập nhật mẫu: ${cleanName} (${cleanItems.length} vật tư)`);
      try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
      return { id: Number(id), name: cleanName, count: cleanItems.length };
    }

    const newId = this.db.prepare(`
      INSERT INTO voucher_templates (name, voucher_type, partner_id, note, items_json, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(cleanName, vType, partner_id || null, String(note || '').trim(), itemsJson, username).lastInsertRowid;
    this.logAction(username, 'CREATE_TEMPLATE', 'voucher_templates', newId, `Tạo mẫu: ${cleanName} (${cleanItems.length} vật tư)`);
    try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
    return { id: Number(newId), name: cleanName, count: cleanItems.length };
  }

  deleteVoucherTemplate(id, username = 'admin') {
    const row = this.db.prepare('SELECT id, name FROM voucher_templates WHERE id = ?').get(Number(id));
    if (!row) throw new Error('Không tìm thấy mẫu vật tư cần xóa!');
    this.db.prepare('DELETE FROM voucher_templates WHERE id = ?').run(row.id);
    this.logAction(username, 'DELETE_TEMPLATE', 'voucher_templates', row.id, `Xóa mẫu: ${row.name}`);
    try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
    return true;
  }

  // ===== CHỨNG TỪ KHO & SỔ CÁI =====
  createVoucher(payload, username = 'admin') {
    const { voucher_type, voucher_date, partner_id, warehouse_id, to_warehouse_id, note, items } = payload;
    if (!items || items.length === 0) throw new Error('Phiếu phải có ít nhất 1 dòng hàng hóa!');
    this._checkLockDate(voucher_date);

    if (voucher_type === 'CK' && (!to_warehouse_id || Number(to_warehouse_id) === Number(warehouse_id))) {
      const hasLocTransfer = items.some((i) => i.to_location_id && i.to_location_id !== i.location_id);
      if (!hasLocTransfer) throw new Error('Phiếu chuyển kho cần chọn Kho đích hoặc Vị trí đích khác nguồn!');
    }

    const tx = this.db.transaction(() => {
      const voucherNo = payload.voucher_no && payload.voucher_no.trim()
        ? payload.voucher_no.trim()
        : this.generateVoucherNo(voucher_type, voucher_date);

      let totalAmount = 0;
      for (const it of items) {
        totalAmount += Math.abs(Number(it.qty_input || 0)) * Number(it.unit_price || 0);
      }

      const vId = this.db.prepare(`
        INSERT INTO vouchers (voucher_no, voucher_type, voucher_date, partner_id, warehouse_id, to_warehouse_id, note, total_amount, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(voucherNo, voucher_type, voucher_date, partner_id || null, warehouse_id, to_warehouse_id || null, note || '', totalAmount, username).lastInsertRowid;

      const insItem = this.db.prepare(`
        INSERT INTO voucher_items (voucher_id, product_id, to_product_id, unit_id, conversion_rate, qty_input, qty_base, to_qty_base, unit_price, amount, location_id, to_location_id, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insLedger = this.db.prepare(`
        INSERT INTO stock_ledger (voucher_id, voucher_item_id, voucher_no, voucher_type, voucher_date, warehouse_id, location_id, product_id, qty_in, qty_out, unit_cost, amount_in, amount_out)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const it of items) {
        const rate = Number(it.conversion_rate || 1);
        const qtyInput = Number(it.qty_input);
        const qtyBase = qtyInput * rate;
        const priceInput = Number(it.unit_price || 0);
        const unitCostBase = rate > 0 ? priceInput / rate : 0;
        const amount = Math.abs(qtyInput) * priceInput;
        const toQtyBase = Number(it.to_qty_base || qtyBase);

        const itemId = insItem.run(
          vId, it.product_id, it.to_product_id || null, it.unit_id, rate,
          qtyInput, qtyBase, toQtyBase, priceInput, amount,
          it.location_id || null, it.to_location_id || null, it.note || ''
        ).lastInsertRowid;

        if (voucher_type === 'DK' || voucher_type === 'PN' || voucher_type === 'MH') {
          insLedger.run(vId, itemId, voucherNo, voucher_type, voucher_date, warehouse_id, it.location_id || null, it.product_id, qtyBase, 0, unitCostBase, amount, 0);
        } else if (voucher_type === 'PX') {
          insLedger.run(vId, itemId, voucherNo, voucher_type, voucher_date, warehouse_id, it.location_id || null, it.product_id, 0, qtyBase, unitCostBase, 0, amount);
        } else if (voucher_type === 'CK') {
          const destWh = to_warehouse_id || warehouse_id;
          insLedger.run(vId, itemId, voucherNo, voucher_type, voucher_date, warehouse_id, it.location_id || null, it.product_id, 0, qtyBase, unitCostBase, 0, amount);
          insLedger.run(vId, itemId, voucherNo, voucher_type, voucher_date, destWh, it.to_location_id || null, it.product_id, qtyBase, 0, unitCostBase, amount, 0);
        } else if (voucher_type === 'CM') {
          if (!it.to_product_id) throw new Error('Chuyển mã yêu cầu chọn Mã hàng đích!');
          const destWh = to_warehouse_id || warehouse_id;
          const newUnitCost = toQtyBase > 0 ? amount / toQtyBase : 0;
          insLedger.run(vId, itemId, voucherNo, voucher_type, voucher_date, warehouse_id, it.location_id || null, it.product_id, 0, qtyBase, unitCostBase, 0, amount);
          insLedger.run(vId, itemId, voucherNo, voucher_type, voucher_date, destWh, it.to_location_id || null, it.to_product_id, toQtyBase, 0, newUnitCost, amount, 0);
        } else if (voucher_type === 'KK') {
          if (qtyBase > 0) {
            insLedger.run(vId, itemId, voucherNo, voucher_type, voucher_date, warehouse_id, it.location_id || null, it.product_id, qtyBase, 0, unitCostBase, amount, 0);
          } else if (qtyBase < 0) {
            insLedger.run(vId, itemId, voucherNo, voucher_type, voucher_date, warehouse_id, it.location_id || null, it.product_id, 0, Math.abs(qtyBase), unitCostBase, 0, amount);
          }
        }
      }

      this.logAction(username, 'CREATE', 'vouchers', vId, `${voucherNo} (${voucher_type}) - Tổng: ${Math.round(Number(totalAmount || 0)).toLocaleString('vi-VN')} đ`);
      return { id: vId, voucher_no: voucherNo };
    });

    return tx();
  }

  updateVoucher(voucherId, payload, username = 'admin') {
    const vid = Number(voucherId);
    const existing = this.db.prepare('SELECT * FROM vouchers WHERE id = ?').get(vid);
    if (!existing) throw new Error('Không tìm thấy chứng từ để cập nhật!');
    const { voucher_type, voucher_date, partner_id, warehouse_id, to_warehouse_id, note, items } = payload;
    if (!items || items.length === 0) throw new Error('Phiếu phải có ít nhất 1 dòng hàng hóa!');
    this._checkLockDate(existing.voucher_date);
    this._checkLockDate(voucher_date);

    const vType = voucher_type || existing.voucher_type;
    if (vType === 'CK' && (!to_warehouse_id || Number(to_warehouse_id) === Number(warehouse_id))) {
      const hasLocTransfer = items.some((i) => i.to_location_id && i.to_location_id !== i.location_id);
      if (!hasLocTransfer) throw new Error('Phiếu chuyển kho cần chọn Kho đích hoặc Vị trí đích khác nguồn!');
    }

    const tx = this.db.transaction(() => {
      let totalAmount = 0;
      for (const it of items) {
        totalAmount += Math.abs(Number(it.qty_input || 0)) * Number(it.unit_price || 0);
      }

      this.db.prepare(`
        UPDATE vouchers
        SET voucher_date = ?, partner_id = ?, warehouse_id = ?, to_warehouse_id = ?, note = ?, total_amount = ?
        WHERE id = ?
      `).run(voucher_date, partner_id || null, warehouse_id, to_warehouse_id || null, note || '', totalAmount, vid);

      this.db.prepare('DELETE FROM stock_ledger WHERE voucher_id = ?').run(vid);
      this.db.prepare('DELETE FROM voucher_items WHERE voucher_id = ?').run(vid);

      const insItem = this.db.prepare(`
        INSERT INTO voucher_items (voucher_id, product_id, to_product_id, unit_id, conversion_rate, qty_input, qty_base, to_qty_base, unit_price, amount, location_id, to_location_id, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insLedger = this.db.prepare(`
        INSERT INTO stock_ledger (voucher_id, voucher_item_id, voucher_no, voucher_type, voucher_date, warehouse_id, location_id, product_id, qty_in, qty_out, unit_cost, amount_in, amount_out)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const voucherNo = existing.voucher_no;
      for (const it of items) {
        const rate = Number(it.conversion_rate || 1);
        const qtyInput = Number(it.qty_input);
        const qtyBase = qtyInput * rate;
        const priceInput = Number(it.unit_price || 0);
        const unitCostBase = rate > 0 ? priceInput / rate : 0;
        const amount = Math.abs(qtyInput) * priceInput;
        const toQtyBase = Number(it.to_qty_base || qtyBase);

        const itemId = insItem.run(
          vid, it.product_id, it.to_product_id || null, it.unit_id, rate,
          qtyInput, qtyBase, toQtyBase, priceInput, amount,
          it.location_id || null, it.to_location_id || null, it.note || ''
        ).lastInsertRowid;

        if (vType === 'DK' || vType === 'PN' || vType === 'MH') {
          insLedger.run(vid, itemId, voucherNo, vType, voucher_date, warehouse_id, it.location_id || null, it.product_id, qtyBase, 0, unitCostBase, amount, 0);
        } else if (vType === 'PX') {
          insLedger.run(vid, itemId, voucherNo, vType, voucher_date, warehouse_id, it.location_id || null, it.product_id, 0, qtyBase, unitCostBase, 0, amount);
        } else if (vType === 'CK') {
          const destWh = to_warehouse_id || warehouse_id;
          insLedger.run(vid, itemId, voucherNo, vType, voucher_date, warehouse_id, it.location_id || null, it.product_id, 0, qtyBase, unitCostBase, 0, amount);
          insLedger.run(vid, itemId, voucherNo, vType, voucher_date, destWh, it.to_location_id || null, it.product_id, qtyBase, 0, unitCostBase, amount, 0);
        } else if (vType === 'CM') {
          if (!it.to_product_id) throw new Error('Chuyển mã yêu cầu chọn Mã hàng đích!');
          const destWh = to_warehouse_id || warehouse_id;
          const newUnitCost = toQtyBase > 0 ? amount / toQtyBase : 0;
          insLedger.run(vid, itemId, voucherNo, vType, voucher_date, warehouse_id, it.location_id || null, it.product_id, 0, qtyBase, unitCostBase, 0, amount);
          insLedger.run(vid, itemId, voucherNo, vType, voucher_date, destWh, it.to_location_id || null, it.to_product_id, toQtyBase, 0, newUnitCost, amount, 0);
        } else if (vType === 'KK') {
          if (qtyBase > 0) {
            insLedger.run(vid, itemId, voucherNo, vType, voucher_date, warehouse_id, it.location_id || null, it.product_id, qtyBase, 0, unitCostBase, amount, 0);
          } else if (qtyBase < 0) {
            insLedger.run(vid, itemId, voucherNo, vType, voucher_date, warehouse_id, it.location_id || null, it.product_id, 0, Math.abs(qtyBase), unitCostBase, 0, amount);
          }
        }
      }

      this.logAction(username, 'UPDATE', 'vouchers', vid, `Sửa phiếu ${voucherNo} (${vType}) - Tổng mới: ${Math.round(Number(totalAmount || 0)).toLocaleString('vi-VN')} đ`);
      return { id: vid, voucher_no: voucherNo };
    });

    return tx();
  }

  deleteVoucher(voucherId, username = 'admin') {
    const v = this.db.prepare('SELECT * FROM vouchers WHERE id = ?').get(voucherId);
    if (!v) throw new Error('Không tìm thấy chứng từ');
    this._checkLockDate(v.voucher_date);
    this.db.prepare('DELETE FROM vouchers WHERE id = ?').run(voucherId);
    this.logAction(username, 'DELETE', 'vouchers', voucherId, `Xóa phiếu ${v.voucher_no} ngày ${v.voucher_date}`);
    return true;
  }

  getVouchers({ voucher_type, from_date, to_date, warehouse_id, search, limit = 300 } = {}) {
    let sql = `
      SELECT v.*, w.name AS warehouse_name, tw.name AS to_warehouse_name, p.name AS partner_name
      FROM vouchers v
      JOIN warehouses w ON w.id = v.warehouse_id
      LEFT JOIN warehouses tw ON tw.id = v.to_warehouse_id
      LEFT JOIN partners p ON p.id = v.partner_id
      WHERE 1=1
    `;
    const params = [];
    if (voucher_type) { sql += ' AND v.voucher_type = ?'; params.push(voucher_type); }
    if (from_date) { sql += ' AND v.voucher_date >= ?'; params.push(from_date); }
    if (to_date) { sql += ' AND v.voucher_date <= ?'; params.push(to_date); }
    if (warehouse_id) { sql += ' AND (v.warehouse_id = ? OR v.to_warehouse_id = ?)'; params.push(warehouse_id, warehouse_id); }
    if (search) {
      sql += ' AND (v.voucher_no LIKE ? OR v.note LIKE ? OR p.name LIKE ?)';
      const s = `%${search}%`;
      params.push(s, s, s);
    }
    sql += ' ORDER BY v.voucher_date DESC, v.id DESC LIMIT ?';
    params.push(limit);
    return this.db.prepare(sql).all(...params);
  }

  getVoucherDetail(voucherId) {
    const header = this.db.prepare(`
      SELECT v.*, w.name AS warehouse_name, tw.name AS to_warehouse_name,
             p.name AS partner_name, p.address AS partner_address, p.phone AS partner_phone
      FROM vouchers v
      JOIN warehouses w ON w.id = v.warehouse_id
      LEFT JOIN warehouses tw ON tw.id = v.to_warehouse_id
      LEFT JOIN partners p ON p.id = v.partner_id
      WHERE v.id = ?
    `).get(voucherId);
    const items = this.db.prepare(`
      SELECT vi.*, pr.code AS product_code, pr.name AS product_name,
             tpr.code AS to_product_code, tpr.name AS to_product_name,
             u.name AS unit_name, wl.code AS location_code, twl.code AS to_location_code
      FROM voucher_items vi
      JOIN products pr ON pr.id = vi.product_id
      LEFT JOIN products tpr ON tpr.id = vi.to_product_id
      JOIN units u ON u.id = vi.unit_id
      LEFT JOIN warehouse_locations wl ON wl.id = vi.location_id
      LEFT JOIN warehouse_locations twl ON twl.id = vi.to_location_id
      WHERE vi.voucher_id = ?
    `).all(voucherId);
    return { header, items };
  }

  calculateWeightedAverageCost(fromDate, toDate, username = 'admin') {
    this._checkLockDate(fromDate);
    const tx = this.db.transaction(() => {
      const products = this.db.prepare('SELECT id, code FROM products WHERE is_active = 1').all();
      let updatedCount = 0;

      for (const prod of products) {
        const opening = this.db.prepare(`
          SELECT COALESCE(SUM(qty_in - qty_out), 0) AS qty, COALESCE(SUM(amount_in - amount_out), 0) AS amt
          FROM stock_ledger WHERE product_id = ? AND voucher_date < ?
        `).get(prod.id, fromDate);

        const periodIn = this.db.prepare(`
          SELECT COALESCE(SUM(qty_in), 0) AS qty, COALESCE(SUM(amount_in), 0) AS amt
          FROM stock_ledger
          WHERE product_id = ? AND voucher_date >= ? AND voucher_date <= ? AND qty_in > 0
            AND voucher_type IN ('DK', 'PN', 'MH', 'KK')
        `).get(prod.id, fromDate, toDate);

        const denomQty = opening.qty + periodIn.qty;
        const avgCost = denomQty > 0 ? (opening.amt + periodIn.amt) / denomQty : 0;

        if (avgCost > 0) {
          const res = this.db.prepare(`
            UPDATE stock_ledger SET unit_cost = ?, amount_out = ROUND(qty_out * ?, 2)
            WHERE product_id = ? AND voucher_date >= ? AND voucher_date <= ? AND qty_out > 0
          `).run(avgCost, avgCost, prod.id, fromDate, toDate);

          this.db.prepare(`
            UPDATE stock_ledger SET unit_cost = ?, amount_in = ROUND(qty_in * ?, 2)
            WHERE product_id = ? AND voucher_date >= ? AND voucher_date <= ? AND qty_in > 0 AND voucher_type = 'CK'
          `).run(avgCost, avgCost, prod.id, fromDate, toDate);

          updatedCount += res.changes;
        }
      }

      this.logAction(username, 'COSTING', 'stock_ledger', `${fromDate}_${toDate}`, `Tính giá vốn BQGQ kỳ ${fromDate} -> ${toDate} (${updatedCount} dòng xuất)`);
      return { updatedCount, fromDate, toDate };
    });
    return tx();
  }

  getNXTReport({ from_date, to_date, warehouse_id, group_id } = {}) {
    const whFilter = warehouse_id ? 'AND sl.warehouse_id = @warehouse_id' : '';
    const grpFilter = group_id ? 'AND p.group_id = @group_id' : '';
    return this.db.prepare(`
      SELECT
        p.id AS product_id, p.code, p.name, pg.name AS group_name, u.name AS unit_name,
        p.min_stock, p.max_stock,
        COALESCE(SUM(CASE WHEN sl.voucher_date < @from_date THEN sl.qty_in - sl.qty_out ELSE 0 END), 0) AS open_qty,
        COALESCE(SUM(CASE WHEN sl.voucher_date < @from_date THEN sl.amount_in - sl.amount_out ELSE 0 END), 0) AS open_amt,
        COALESCE(SUM(CASE WHEN sl.voucher_date >= @from_date AND sl.voucher_date <= @to_date THEN sl.qty_in ELSE 0 END), 0) AS in_qty,
        COALESCE(SUM(CASE WHEN sl.voucher_date >= @from_date AND sl.voucher_date <= @to_date THEN sl.amount_in ELSE 0 END), 0) AS in_amt,
        COALESCE(SUM(CASE WHEN sl.voucher_date >= @from_date AND sl.voucher_date <= @to_date THEN sl.qty_out ELSE 0 END), 0) AS out_qty,
        COALESCE(SUM(CASE WHEN sl.voucher_date >= @from_date AND sl.voucher_date <= @to_date THEN sl.amount_out ELSE 0 END), 0) AS out_amt,
        COALESCE(SUM(CASE WHEN sl.voucher_date <= @to_date THEN sl.qty_in - sl.qty_out ELSE 0 END), 0) AS close_qty,
        COALESCE(SUM(CASE WHEN sl.voucher_date <= @to_date THEN sl.amount_in - sl.amount_out ELSE 0 END), 0) AS close_amt
      FROM products p
      JOIN units u ON u.id = p.base_unit_id
      LEFT JOIN product_groups pg ON pg.id = p.group_id
      LEFT JOIN stock_ledger sl ON sl.product_id = p.id ${whFilter}
      WHERE p.is_active = 1 ${grpFilter}
      GROUP BY p.id
      ORDER BY p.code
    `).all({ from_date, to_date, warehouse_id: warehouse_id || null, group_id: group_id || null });
  }

  getStockCard({ product_id, from_date, to_date, warehouse_id }) {
    const whFilter = warehouse_id ? 'AND sl.warehouse_id = @warehouse_id' : '';
    const opening = this.db.prepare(`
      SELECT COALESCE(SUM(qty_in - qty_out), 0) AS open_qty, COALESCE(SUM(amount_in - amount_out), 0) AS open_amt
      FROM stock_ledger sl WHERE sl.product_id = @product_id AND sl.voucher_date < @from_date ${whFilter}
    `).get({ product_id, from_date, warehouse_id: warehouse_id || null });

    const rows = this.db.prepare(`
      SELECT sl.*, v.note, w.name AS warehouse_name, p.name AS partner_name
      FROM stock_ledger sl
      JOIN vouchers v ON v.id = sl.voucher_id
      JOIN warehouses w ON w.id = sl.warehouse_id
      LEFT JOIN partners p ON p.id = v.partner_id
      WHERE sl.product_id = @product_id AND sl.voucher_date >= @from_date AND sl.voucher_date <= @to_date ${whFilter}
      ORDER BY sl.voucher_date ASC, sl.id ASC
    `).all({ product_id, from_date, to_date, warehouse_id: warehouse_id || null });

    let runningQty = opening.open_qty;
    let runningAmt = opening.open_amt;
    const movements = rows.map((r) => {
      runningQty += r.qty_in - r.qty_out;
      runningAmt += r.amount_in - r.amount_out;
      return { ...r, balance_qty: runningQty, balance_amt: runningAmt };
    });

    return { opening, movements, closing: { close_qty: runningQty, close_amt: runningAmt } };
  }

  getAllStockCards({ from_date, to_date, warehouse_id, onlyWithActivity = true }) {
    const whFilter = warehouse_id ? 'AND sl.warehouse_id = @warehouse_id' : '';
    const params = { from_date, to_date, warehouse_id: warehouse_id || null };

    const products = this.db.prepare(`
      SELECT p.id, p.code, p.name, COALESCE(u.name, '') AS unit_name, COALESCE(g.name, '') AS group_name
      FROM products p
      LEFT JOIN units u ON u.id = p.base_unit_id
      LEFT JOIN product_groups g ON g.id = p.group_id
      WHERE p.is_active = 1
      ORDER BY p.code ASC
    `).all();

    const openingRows = this.db.prepare(`
      SELECT sl.product_id, COALESCE(SUM(sl.qty_in - sl.qty_out), 0) AS open_qty, COALESCE(SUM(sl.amount_in - sl.amount_out), 0) AS open_amt
      FROM stock_ledger sl
      WHERE sl.voucher_date < @from_date ${whFilter}
      GROUP BY sl.product_id
    `).all(params);
    const openMap = new Map(openingRows.map((r) => [Number(r.product_id), r]));

    const moveRows = this.db.prepare(`
      SELECT sl.*, v.note, w.name AS warehouse_name, p.name AS partner_name
      FROM stock_ledger sl
      JOIN vouchers v ON v.id = sl.voucher_id
      JOIN warehouses w ON w.id = sl.warehouse_id
      LEFT JOIN partners p ON p.id = v.partner_id
      WHERE sl.voucher_date >= @from_date AND sl.voucher_date <= @to_date ${whFilter}
      ORDER BY sl.product_id ASC, sl.voucher_date ASC, sl.id ASC
    `).all(params);
    const moveMap = new Map();
    for (const r of moveRows) {
      const pid = Number(r.product_id);
      if (!moveMap.has(pid)) moveMap.set(pid, []);
      moveMap.get(pid).push(r);
    }

    const cards = [];
    for (const prod of products) {
      const op = openMap.get(Number(prod.id)) || { open_qty: 0, open_amt: 0 };
      const rawMoves = moveMap.get(Number(prod.id)) || [];
      let runningQty = Number(op.open_qty || 0);
      let runningAmt = Number(op.open_amt || 0);
      const movements = rawMoves.map((r) => {
        runningQty += Number(r.qty_in || 0) - Number(r.qty_out || 0);
        runningAmt += Number(r.amount_in || 0) - Number(r.amount_out || 0);
        return { ...r, balance_qty: runningQty, balance_amt: runningAmt };
      });
      if (onlyWithActivity && Math.abs(Number(op.open_qty || 0)) < 1e-9 && movements.length === 0 && Math.abs(runningQty) < 1e-9) {
        continue;
      }
      cards.push({
        product: prod,
        opening: { open_qty: Number(op.open_qty || 0), open_amt: Number(op.open_amt || 0) },
        movements,
        closing: { close_qty: runningQty, close_amt: runningAmt }
      });
    }
    return cards;
  }

  getStockByLocation(warehouseId = null) {
    const whFilter = warehouseId ? 'WHERE sl.warehouse_id = ?' : '';
    const params = warehouseId ? [warehouseId] : [];
    return this.db.prepare(`
      SELECT w.name AS warehouse_name, COALESCE(wl.code, 'CHUA-XEP') AS location_code,
             COALESCE(wl.name, 'Chưa phân vị trí') AS location_name,
             p.code AS product_code, p.name AS product_name, u.name AS unit_name,
             SUM(sl.qty_in - sl.qty_out) AS stock_qty
      FROM stock_ledger sl
      JOIN warehouses w ON w.id = sl.warehouse_id
      LEFT JOIN warehouse_locations wl ON wl.id = sl.location_id
      JOIN products p ON p.id = sl.product_id
      JOIN units u ON u.id = p.base_unit_id
      ${whFilter}
      GROUP BY sl.warehouse_id, sl.location_id, sl.product_id
      HAVING ABS(stock_qty) > 0.0001
      ORDER BY w.code, location_code, p.code
    `).all(...params);
  }

  getMultiUnitStockReport(warehouseId = null) {
    const whFilter = warehouseId ? 'AND sl.warehouse_id = ?' : '';
    const params = warehouseId ? [warehouseId] : [];
    const rows = this.db.prepare(`
      SELECT p.id, p.code, p.name, u.name AS base_unit_name,
             COALESCE(SUM(sl.qty_in - sl.qty_out), 0) AS qty_base
      FROM products p
      JOIN units u ON u.id = p.base_unit_id
      LEFT JOIN stock_ledger sl ON sl.product_id = p.id ${whFilter}
      WHERE p.is_active = 1
      GROUP BY p.id
      ORDER BY p.code
    `).all(...params);

    const convStmt = this.db.prepare(`
      SELECT c.conversion_rate, u.name AS unit_name
      FROM product_unit_conversions c JOIN units u ON u.id = c.unit_id
      WHERE c.product_id = ? ORDER BY c.conversion_rate DESC
    `);

    return rows.map((r) => {
      const convs = convStmt.all(r.id);
      let multiDisplay = `${r.qty_base} ${r.base_unit_name}`;
      if (convs.length > 0 && r.qty_base > 0) {
        const top = convs[0];
        const whole = Math.floor(r.qty_base / top.conversion_rate);
        const rem = Number((r.qty_base - whole * top.conversion_rate).toFixed(3));
        multiDisplay = whole > 0
          ? (rem > 0 ? `${whole} ${top.unit_name} + ${rem} ${r.base_unit_name}` : `${whole} ${top.unit_name}`)
          : `${r.qty_base} ${r.base_unit_name}`;
      }
      return { ...r, multi_unit_display: multiDisplay };
    });
  }

  getDashboardSummary(year, warehouseId = null) {
    const whFilter = warehouseId ? 'AND warehouse_id = ?' : '';
    const whParams = warehouseId ? [String(year), warehouseId] : [String(year)];
    const monthly = this.db.prepare(`
      SELECT substr(voucher_date, 1, 7) AS ym,
             SUM(CASE WHEN voucher_type IN ('PN', 'MH') THEN amount_in ELSE 0 END) AS total_in,
             SUM(CASE WHEN voucher_type = 'PX' THEN amount_out ELSE 0 END) AS total_out
      FROM stock_ledger
      WHERE substr(voucher_date, 1, 4) = ? ${whFilter}
      GROUP BY ym ORDER BY ym
    `).all(...whParams);

    const kpiWh = warehouseId ? `AND sl.warehouse_id = ${Number(warehouseId)}` : '';
    const kpi = this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM products WHERE is_active = 1) AS total_products,
        (SELECT COALESCE(SUM(amount_in - amount_out), 0) FROM stock_ledger sl WHERE 1=1 ${kpiWh}) AS total_inventory_value,
        (SELECT COUNT(*) FROM (
          SELECT p.id FROM products p
          LEFT JOIN stock_ledger sl ON sl.product_id = p.id ${kpiWh}
          WHERE p.is_active = 1 AND p.min_stock > 0
          GROUP BY p.id HAVING COALESCE(SUM(sl.qty_in - sl.qty_out), 0) < p.min_stock
        )) AS low_stock_count
    `).get();

    return { monthly, kpi };
  }
}

module.exports = WarehouseDB;
