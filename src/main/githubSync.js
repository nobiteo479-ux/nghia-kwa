const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const os = require('os');

const GITHUB_API = 'https://api.github.com';

class GitHubSyncService {
  constructor(configPath, safeStorage) {
    this.configPath = configPath;
    this.safeStorage = safeStorage;
  }

  loadConfig() {
    if (!fs.existsSync(this.configPath)) {
      return { owner: '', repo: '', branch: 'main', token: '', encryptionKey: '', autoSync: true, viewerOnly: false };
    }
    const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
    let token = '';
    if (raw.tokenEncrypted && this.safeStorage && this.safeStorage.isEncryptionAvailable()) {
      try {
        token = this.safeStorage.decryptString(Buffer.from(raw.tokenEncrypted, 'base64'));
      } catch {
        token = '';
      }
    } else if (raw.tokenPlain) {
      token = raw.tokenPlain;
    }
    return {
      owner: raw.owner || '',
      repo: raw.repo || '',
      branch: raw.branch || 'main',
      token,
      encryptionKey: raw.encryptionKey || '',
      autoSync: raw.viewerOnly ? false : raw.autoSync !== false,
      viewerOnly: !!raw.viewerOnly
    };
  }

  saveConfig({ owner, repo, branch = 'main', token, encryptionKey = '', autoSync = true, viewerOnly = false }) {
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    const cleanOwner = (owner || '').replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/g, '').split('/')[0].trim();
    const cleanRepo = (repo || '').replace(/^https?:\/\/github\.com\/[^/]+\//i, '').replace(/\.git$/i, '').replace(/\/+$/g, '').trim();
    const isViewer = !!viewerOnly;
    const data = {
      owner: cleanOwner,
      repo: cleanRepo,
      branch: (branch || 'main').trim() || 'main',
      encryptionKey,
      autoSync: isViewer ? false : autoSync !== false,
      viewerOnly: isViewer
    };
    if (token) {
      if (this.safeStorage && this.safeStorage.isEncryptionAvailable()) {
        data.tokenEncrypted = this.safeStorage.encryptString(token.trim()).toString('base64');
      } else {
        data.tokenPlain = token.trim();
      }
    }
    fs.writeFileSync(this.configPath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  }

  _headers(token) {
    return {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'NGHIA-KWA/2.0'
    };
  }

  _encryptBuffer(buf, password) {
    if (!password) return buf;
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(password, salt, 32);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(buf), cipher.final()]);
    const tag = cipher.getAuthTag();
    // Header: MAGIC(4) + SALT(16) + IV(12) + TAG(16) + DATA
    return Buffer.concat([Buffer.from('KHO1'), salt, iv, tag, encrypted]);
  }

  _decryptBuffer(buf, password) {
    if (buf.subarray(0, 4).toString('utf8') !== 'KHO1') return buf; // Không mã hóa
    if (!password) throw new Error('Bản sao lưu trên GitHub có mã hóa AES-256. Vui lòng nhập Mật khẩu khôi phục!');
    const salt = buf.subarray(4, 20);
    const iv = buf.subarray(20, 32);
    const tag = buf.subarray(32, 48);
    const data = buf.subarray(48);
    const key = crypto.scryptSync(password, salt, 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  }

  async _getFileMeta(cfg, repoPath) {
    const url = `${GITHUB_API}/repos/${cfg.owner}/${cfg.repo}/contents/${repoPath}?ref=${cfg.branch}`;
    const res = await fetch(url, { headers: this._headers(cfg.token) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub API lỗi (${res.status}): ${await res.text()}`);
    return res.json();
  }

  async _putFile(cfg, repoPath, buffer, message) {
    const existing = await this._getFileMeta(cfg, repoPath);
    const url = `${GITHUB_API}/repos/${cfg.owner}/${cfg.repo}/contents/${repoPath}`;
    const body = {
      message,
      content: buffer.toString('base64'),
      branch: cfg.branch
    };
    if (existing && existing.sha) body.sha = existing.sha;

    const res = await fetch(url, {
      method: 'PUT',
      headers: { ...this._headers(cfg.token), 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error(`Đẩy file ${repoPath} thất bại (${res.status}): ${await res.text()}`);
    return res.json();
  }

  async testConnection(overrideCfg) {
    const cfg = overrideCfg || this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      throw new Error('Vui lòng nhập đủ Owner, Tên Repo và Personal Access Token.');
    }
    let res;
    try {
      res = await fetch(`${GITHUB_API}/repos/${cfg.owner}/${cfg.repo}`, {
        headers: this._headers(cfg.token)
      });
    } catch {
      throw new Error('Không có kết nối Internet hoặc không truy cập được GitHub.');
    }
    if (!res.ok) throw new Error(`Không kết nối được Repo (${res.status}). Kiểm tra lại tên Repo hoặc quyền Token.`);
    const repo = await res.json();
    return {
      full_name: repo.full_name,
      private: repo.private,
      default_branch: repo.default_branch
    };
  }

  _getLocalDbStats(warehouseDB) {
    try {
      const product_count = warehouseDB.db.prepare('SELECT COUNT(*) AS c FROM products WHERE is_active = 1').get().c;
      const voucher_count = warehouseDB.db.prepare('SELECT COUNT(*) AS c FROM vouchers').get().c;
      return { product_count, voucher_count };
    } catch {
      return { product_count: 0, voucher_count: 0 };
    }
  }

  _stampNow() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  }

  async _rescueRemoteLatestToVault(cfg, remoteMeta) {
    if (!remoteMeta?.file) return null;
    try {
      const fileObj = await this._getFileMeta(cfg, remoteMeta.file);
      if (!fileObj) return null;
      let buf;
      if (fileObj.content && fileObj.encoding === 'base64') {
        buf = Buffer.from(fileObj.content.replace(/\s+/g, ''), 'base64');
      } else if (fileObj.download_url) {
        const res = await fetch(fileObj.download_url, { headers: this._headers(cfg.token) });
        if (!res.ok) return null;
        buf = Buffer.from(await res.arrayBuffer());
      } else {
        return null;
      }
      const ext = remoteMeta.file.endsWith('.enc') ? 'db.gz.enc' : 'db.gz';
      const rescuePath = `protected_archives/auto_rescue_${this._stampNow()}.${ext}`;
      await this._putFile(cfg, rescuePath, buf, `Auto rescue before mass-drop (${remoteMeta.product_count || '?'} products)`);
      return rescuePath;
    } catch {
      return null;
    }
  }

  // Đẩy snapshot nén (.gz) lên 2 tầng: latest/ và snapshots/YYYY-MM/ (kèm lá chắn chống xóa sạch dữ liệu)
  async backupToGitHub(warehouseDB, tempDir, force = false) {
    const cfg = this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      throw new Error('Chưa cấu hình Đồng bộ đám mây trong phân hệ Hệ Thống.');
    }

    const stats = this._getLocalDbStats(warehouseDB);
    const snapPath = path.join(tempDir, 'snapshot_sync.db');
    warehouseDB.createConsistentSnapshot(snapPath);
    const rawDb = fs.readFileSync(snapPath);
    const sha256 = crypto.createHash('sha256').update(rawDb).digest('hex');

    // Kiểm tra xung đột & lá chắn chống xóa sạch dữ liệu qua metadata.json
    const remoteMetaFile = await this._getFileMeta(cfg, 'latest/metadata.json');
    if (remoteMetaFile) {
      const remoteMeta = JSON.parse(Buffer.from((remoteMetaFile.content || '').replace(/\s+/g, ''), 'base64').toString('utf8'));
      if (!force && remoteMeta.sha256 === sha256) {
        fs.unlinkSync(snapPath);
        return { status: 'UP_TO_DATE', message: 'Dữ liệu không thay đổi so với bản mới nhất trên đám mây.' };
      }
      const prodDrop = Number(remoteMeta.product_count || 0) >= 10 && stats.product_count < Number(remoteMeta.product_count) * 0.5;
      const voucherDrop = Number(remoteMeta.voucher_count || 0) >= 5 && stats.voucher_count < Number(remoteMeta.voucher_count) * 0.5;
      if (prodDrop || voucherDrop) {
        await this._rescueRemoteLatestToVault(cfg, remoteMeta);
        if (!force) {
          fs.unlinkSync(snapPath);
          throw new Error(
            `⚠️ LÁ CHẮN CHỐNG MẤT DỮ LIỆU: Dữ liệu máy này giảm đột ngột (Vật tư: ${remoteMeta.product_count} → ${stats.product_count}, Chứng từ: ${remoteMeta.voucher_count} → ${stats.voucher_count}).\n\nHệ thống đã TỰ ĐỘNG chốt cứu bản dữ liệu cũ vào Kho Sao lưu An toàn (protected_archives) và chặn ghi đè!`
          );
        }
      }
    }

    const compressed = zlib.gzipSync(rawDb, { level: 9 });
    const payload = this._encryptBuffer(compressed, cfg.encryptionKey);

    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const dateStr = `${yyyy}-${mm}-${dd}`;
    const ext = cfg.encryptionKey ? 'db.gz.enc' : 'db.gz';

    const latestPath = `latest/kho_data.${ext}`;
    const dailyPath = `snapshots/${yyyy}-${mm}/kho_data_${dateStr}.${ext}`;

    await this._putFile(cfg, latestPath, payload, `Backup latest ${now.toISOString()}`);
    await this._putFile(cfg, dailyPath, payload, `Daily snapshot ${dateStr}`);

    const metadata = {
      updated_at: now.toISOString(),
      machine: os.hostname(),
      sha256,
      encrypted: Boolean(cfg.encryptionKey),
      file: latestPath,
      size_bytes: payload.length,
      product_count: stats.product_count,
      voucher_count: stats.voucher_count
    };
    await this._putFile(cfg, 'latest/metadata.json', Buffer.from(JSON.stringify(metadata, null, 2)), `Update metadata ${dateStr}`);

    fs.unlinkSync(snapPath);
    return { status: 'SUCCESS', metadata, dailyPath };
  }

  async createProtectedArchive(warehouseDB, tempDir, label = '') {
    const cfg = this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) return null;
    const snapPath = path.join(tempDir, 'snapshot_safe_vault.db');
    warehouseDB.createConsistentSnapshot(snapPath);
    const rawDb = fs.readFileSync(snapPath);
    const compressed = zlib.gzipSync(rawDb, { level: 9 });
    const payload = this._encryptBuffer(compressed, cfg.encryptionKey);
    fs.unlinkSync(snapPath);

    const ext = cfg.encryptionKey ? 'db.gz.enc' : 'db.gz';
    const slug = String(label || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
    const fname = `kho_safe_${this._stampNow()}${slug ? '_' + slug : ''}.${ext}`;
    const repoPath = `protected_archives/${fname}`;
    await this._putFile(cfg, repoPath, payload, `Protected Safe Vault Archive: ${label || fname}`);
    return { path: repoPath, name: fname, size_bytes: payload.length };
  }

  async listProtectedArchives() {
    const cfg = this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) return [];
    const files = await this._getFileMeta(cfg, 'protected_archives');
    if (!Array.isArray(files)) return [];
    return files
      .filter((f) => f.type === 'file')
      .sort((a, b) => String(b.name).localeCompare(String(a.name)))
      .map((f) => ({ name: f.name, path: f.path, size: f.size || 0 }));
  }

  async listSnapshots() {
    const cfg = this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) throw new Error('Chưa cấu hình GitHub Sync.');

    const results = [];
    const latestMeta = await this._getFileMeta(cfg, 'latest/metadata.json');
    if (latestMeta) {
      const meta = JSON.parse(Buffer.from((latestMeta.content || '').replace(/\s+/g, ''), 'base64').toString('utf8'));
      results.push({ label: `Bản mới nhất (${meta.updated_at.slice(0, 19).replace('T', ' ')})`, path: meta.file, sha256: meta.sha256 });
    }

    const months = await this._getFileMeta(cfg, 'snapshots');
    if (Array.isArray(months)) {
      for (const m of months.slice(-6).reverse()) {
        if (m.type === 'dir') {
          const files = await this._getFileMeta(cfg, m.path);
          if (Array.isArray(files)) {
            for (const f of files.reverse()) {
              results.push({ label: `Snapshot: ${f.name}`, path: f.path, size: f.size });
            }
          }
        }
      }
    }
    return results;
  }

  async restoreFromGitHub(repoFilePath, targetDbPath, localBackupDir) {
    const cfg = this.loadConfig();
    const fileObj = await this._getFileMeta(cfg, repoFilePath);
    if (!fileObj) throw new Error('Không tìm thấy file sao lưu trên GitHub.');

    let encryptedOrGz;
    if (fileObj.content && fileObj.encoding === 'base64') {
      encryptedOrGz = Buffer.from(fileObj.content.replace(/\s+/g, ''), 'base64');
    } else if (fileObj.download_url) {
      const res = await fetch(fileObj.download_url, { headers: this._headers(cfg.token) });
      if (!res.ok) throw new Error(`Tải file sao lưu thất bại (${res.status})`);
      encryptedOrGz = Buffer.from(await res.arrayBuffer());
    } else {
      throw new Error('Không tải được nội dung file sao lưu từ GitHub.');
    }

    const gzBuf = this._decryptBuffer(encryptedOrGz, cfg.encryptionKey);
    const dbBuf = zlib.gunzipSync(gzBuf);

    // Kiểm tra header file SQLite hợp lệ ("SQLite format 3\0")
    if (dbBuf.subarray(0, 15).toString('utf8') !== 'SQLite format 3') {
      throw new Error('File tải về không phải cơ sở dữ liệu SQLite hợp lệ!');
    }

    // Sao lưu dự phòng bản cục bộ hiện tại trước khi ghi đè
    if (fs.existsSync(targetDbPath)) {
      fs.mkdirSync(localBackupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      fs.copyFileSync(targetDbPath, path.join(localBackupDir, `pre_restore_${stamp}.db`));
    }

    fs.writeFileSync(targetDbPath, dbBuf);
    // Xóa file WAL/SHM cũ nếu còn sót
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(targetDbPath + suffix)) fs.unlinkSync(targetDbPath + suffix);
    }
    return true;
  }
  async pullLatestFromGitHub(dbPath, localBackupDir) {
    const snapshots = await this.listSnapshots();
    if (!snapshots || snapshots.length === 0) {
      return { pulled: false, message: 'Chưa có bản sao lưu nào trên GitHub.' };
    }
    const latest = snapshots[0];
    await this.restoreFromGitHub(latest.path, dbPath, localBackupDir);
    return { pulled: true, label: latest.label, path: latest.path };
  }
}

module.exports = GitHubSyncService;
