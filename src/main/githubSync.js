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
    if (!password) {
      throw new Error('Bản sao lưu trên đám mây có mã hóa AES-256. Hãy vào "⚙️ Cấu hình kết nối" và nhập đúng Mật khẩu mã hóa (giống máy đã đẩy lên)!');
    }
    try {
      const salt = buf.subarray(4, 20);
      const iv = buf.subarray(20, 32);
      const tag = buf.subarray(32, 48);
      const data = buf.subarray(48);
      const key = crypto.scryptSync(password, salt, 32);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]);
    } catch {
      throw new Error('Sai Mật khẩu mã hóa (Mật khẩu khôi phục)! Mật khẩu trên máy này không khớp với máy đã đẩy dữ liệu lên. Hãy vào "⚙️ Cấu hình kết nối" và nhập đúng cùng 1 mật khẩu trên cả 2 máy.');
    }
  }

  async _getFileMeta(cfg, repoPath) {
    const url = `${GITHUB_API}/repos/${cfg.owner}/${cfg.repo}/contents/${repoPath}?ref=${encodeURIComponent(cfg.branch)}&_t=${Date.now()}`;
    const res = await fetch(url, { headers: this._headers(cfg.token), cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub API lỗi (${res.status}): ${await res.text()}`);
    return res.json();
  }

  async _downloadFileBuffer(cfg, fileObj) {
    if (fileObj.content && fileObj.encoding === 'base64') {
      return Buffer.from(fileObj.content.replace(/\s+/g, ''), 'base64');
    }
    // Ưu tiên Git Blobs API (hỗ trợ file > 1MB tới 100MB trên Private Repo ổn định tuyệt đối)
    if (fileObj.sha) {
      const blobUrl = `${GITHUB_API}/repos/${cfg.owner}/${cfg.repo}/git/blobs/${fileObj.sha}`;
      const res = await fetch(blobUrl, {
        headers: {
          ...this._headers(cfg.token),
          Accept: 'application/vnd.github.raw+json'
        },
        cache: 'no-store'
      });
      if (res.ok) {
        return Buffer.from(await res.arrayBuffer());
      }
    }
    if (fileObj.download_url) {
      const res = await fetch(fileObj.download_url, { cache: 'no-store' });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      const resAuth = await fetch(fileObj.download_url, {
        headers: { Authorization: `Bearer ${cfg.token}`, 'User-Agent': 'NGHIA-KWA/2.0' },
        cache: 'no-store'
      });
      if (resAuth.ok) return Buffer.from(await resAuth.arrayBuffer());
      throw new Error(`Tải file sao lưu thất bại (${resAuth.status})`);
    }
    throw new Error('Không tải được nội dung file sao lưu từ GitHub.');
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

  async downloadVerifiedDbFromGitHub(repoFilePath) {
    const cfg = this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      throw new Error('Chưa cấu hình Đồng bộ đám mây (Owner / Repo / Token).');
    }
    const fileObj = await this._getFileMeta(cfg, repoFilePath);
    if (!fileObj) throw new Error(`Không tìm thấy file sao lưu trên đám mây (${repoFilePath}).`);

    const encryptedOrGz = await this._downloadFileBuffer(cfg, fileObj);
    const gzBuf = this._decryptBuffer(encryptedOrGz, cfg.encryptionKey);
    let dbBuf;
    try {
      dbBuf = zlib.gunzipSync(gzBuf);
    } catch {
      throw new Error('Giải nén file sao lưu thất bại (file có thể bị hỏng hoặc sai mật khẩu mã hóa).');
    }

    // Kiểm tra header file SQLite hợp lệ ("SQLite format 3\0")
    if (dbBuf.subarray(0, 15).toString('utf8') !== 'SQLite format 3') {
      throw new Error('File tải về không phải cơ sở dữ liệu SQLite hợp lệ!');
    }
    return dbBuf;
  }

  async writeVerifiedDbToDisk(dbBuf, targetDbPath, localBackupDir) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const retryOp = async (fn, retries = 6) => {
      let lastErr;
      for (let i = 0; i < retries; i++) {
        try {
          return fn();
        } catch (err) {
          lastErr = err;
          if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
            await sleep(150 * (i + 1));
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    };

    // Sao lưu dự phòng bản cục bộ hiện tại trước khi ghi đè
    if (fs.existsSync(targetDbPath)) {
      fs.mkdirSync(localBackupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      try {
        await retryOp(() => fs.copyFileSync(targetDbPath, path.join(localBackupDir, `pre_restore_${stamp}.db`)));
      } catch {
        // Không để lỗi sao lưu dự phòng phụ chặn quá trình khôi phục chính
      }
    }

    // Đợi nhẹ để Windows nhả hẳn file handle SQLite sau khi đóng DB
    await sleep(120);

    // Xóa file WAL/SHM cũ trước khi ghi file mới (tránh SQLite đọc lại WAL cũ & chống lỗi EBUSY trên Windows)
    for (const suffix of ['-wal', '-shm']) {
      const sidePath = targetDbPath + suffix;
      if (fs.existsSync(sidePath)) {
        try {
          await retryOp(() => fs.unlinkSync(sidePath), 10);
        } catch (err) {
          if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
            // Nếu Windows Defender hoặc tiến trình khác giữ khóa tạm: thử cắt rỗng file về 0 byte
            try {
              fs.truncateSync(sidePath, 0);
            } catch {
              throw new Error('Tệp dữ liệu (kho_data.db-wal) đang bị một cửa sổ NGHIA KWA khác hoặc phần mềm diệt virus khóa tạm thời. Hãy tắt hết các cửa sổ NGHIA KWA khác rồi bấm Đồng bộ lại!');
            }
          } else {
            throw err;
          }
        }
      }
    }

    const tmpTarget = `${targetDbPath}.incoming`;
    fs.writeFileSync(tmpTarget, dbBuf);
    try {
      await retryOp(() => fs.renameSync(tmpTarget, targetDbPath), 10);
    } catch {
      try {
        await retryOp(() => fs.writeFileSync(targetDbPath, dbBuf), 10);
      } catch (err) {
        if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
          throw new Error('Tệp kho_data.db đang bị khóa bởi một cửa sổ NGHIA KWA khác. Hãy đóng hết cửa sổ NGHIA KWA rồi mở lại và thử đồng bộ!');
        }
        throw err;
      } finally {
        if (fs.existsSync(tmpTarget)) {
          try { fs.unlinkSync(tmpTarget); } catch {}
        }
      }
    }
    return true;
  }

  async resolveLatestSnapshotInfo() {
    const cfg = this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      return null;
    }
    const latestMeta = await this._getFileMeta(cfg, 'latest/metadata.json');
    if (latestMeta && latestMeta.content) {
      const meta = JSON.parse(Buffer.from(latestMeta.content.replace(/\s+/g, ''), 'base64').toString('utf8'));
      if (meta?.file) {
        return {
          label: `Bản mới nhất (${String(meta.updated_at || '').slice(0, 19).replace('T', ' ')})`,
          path: meta.file,
          sha256: meta.sha256,
          product_count: meta.product_count,
          voucher_count: meta.voucher_count,
          machine: meta.machine
        };
      }
    }
    const snapshots = await this.listSnapshots();
    return snapshots && snapshots.length > 0 ? snapshots[0] : null;
  }

  async restoreFromGitHub(repoFilePath, targetDbPath, localBackupDir) {
    const dbBuf = await this.downloadVerifiedDbFromGitHub(repoFilePath);
    return this.writeVerifiedDbToDisk(dbBuf, targetDbPath, localBackupDir);
  }

  async pullLatestFromGitHub(dbPath, localBackupDir) {
    const latest = await this.resolveLatestSnapshotInfo();
    if (!latest) {
      return { pulled: false, message: 'Chưa có bản sao lưu nào trên GitHub.' };
    }
    await this.restoreFromGitHub(latest.path, dbPath, localBackupDir);
    return { pulled: true, label: latest.label, path: latest.path };
  }

  _lockCachePath() {
    return path.join(path.dirname(this.configPath), 'app_lock_cache.json');
  }

  _readLockCache() {
    try {
      const p = this._lockCachePath();
      if (!fs.existsSync(p)) return { locked: false, message: '', updated_at: '' };
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {
      return { locked: false, message: '', updated_at: '' };
    }
  }

  _writeLockCache(obj) {
    try {
      const p = this._lockCachePath();
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8');
    } catch {}
  }

  async _fetchJsonWithTimeout(url, headers = {}, timeoutMs = 5000) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers, signal: ac.signal });
      return res;
    } finally {
      clearTimeout(t);
    }
  }

  async checkAppLock(publicAppRepo = 'nobiteo479-ux/nghia-kwa') {
    const cfg = this.loadConfig();
    let fetched = null;

    // 1. Ưu tiên kiểm tra cờ app_lock.json trên repo đồng bộ GitHub (Private/Public)
    if (cfg.owner && cfg.repo && cfg.token) {
      try {
        const url = `${GITHUB_API}/repos/${cfg.owner}/${cfg.repo}/contents/app_lock.json?ref=${encodeURIComponent(cfg.branch || 'main')}`;
        const res = await this._fetchJsonWithTimeout(url, this._headers(cfg.token), 5000);
        if (res.ok) {
          const json = await res.json();
          const decoded = Buffer.from(json.content || '', 'base64').toString('utf8');
          const parsed = JSON.parse(decoded);
          fetched = {
            locked: !!parsed.locked,
            message: String(parsed.message || 'Phần mềm tạm khóa. Liên hệ chủ sở hữu để mở khóa.'),
            locked_by: String(parsed.locked_by || 'admin'),
            updated_at: String(parsed.updated_at || ''),
            source: 'sync_repo'
          };
        } else if (res.status === 404) {
          fetched = { locked: false, message: '', locked_by: '', updated_at: '', source: 'sync_repo' };
        }
      } catch {}
    }

    // 2. Nếu chưa bị khóa từ repo đồng bộ, kiểm tra thêm app_lock.json trên repo public chính của ứng dụng
    if ((!fetched || !fetched.locked) && publicAppRepo) {
      try {
        const rawUrl = `https://raw.githubusercontent.com/${publicAppRepo}/main/app_lock.json?t=${Date.now()}`;
        const res = await this._fetchJsonWithTimeout(rawUrl, { 'Cache-Control': 'no-cache' }, 4500);
        if (res.ok) {
          const parsed = await res.json();
          if (parsed && typeof parsed.locked === 'boolean') {
            fetched = {
              locked: !!parsed.locked,
              message: String(parsed.message || 'Phần mềm tạm khóa. Liên hệ chủ sở hữu để mở khóa.'),
              locked_by: String(parsed.locked_by || 'admin'),
              updated_at: String(parsed.updated_at || ''),
              source: 'public_repo'
            };
          }
        } else if (res.status === 404 && !fetched) {
          fetched = { locked: false, message: '', locked_by: '', updated_at: '', source: 'public_repo' };
        }
      } catch {}
    }

    if (fetched) {
      this._writeLockCache(fetched);
      return fetched;
    }
    // Khi mất mạng: dùng trạng thái cache gần nhất (tránh rút mạng để né khóa)
    return { ...this._readLockCache(), offline: true };
  }

  async setAppLock({ locked, message = '', lockedBy = 'admin' }) {
    const cfg = this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      throw new Error('Chưa cấu hình GitHub Sync! Hãy vào Đồng bộ đám mây để nhập Repo & Token có quyền ghi trước khi gửi cờ khóa lên GitHub.');
    }
    if (cfg.viewerOnly) {
      throw new Error('Máy này đang ở chế độ Chỉ xem (Viewer), không thể gửi cờ khóa lên GitHub.');
    }

    const payload = {
      locked: !!locked,
      message: String(message || (locked ? 'Phần mềm tạm khóa. Liên hệ chủ sở hữu để mở khóa. Vui lòng liên hệ chủ ứng dụng.' : '')).trim(),
      locked_by: String(lockedBy || 'admin'),
      updated_at: new Date().toISOString()
    };

    const url = `${GITHUB_API}/repos/${cfg.owner}/${cfg.repo}/contents/app_lock.json`;
    let existingSha = undefined;
    try {
      const checkRes = await this._fetchJsonWithTimeout(`${url}?ref=${encodeURIComponent(cfg.branch || 'main')}`, this._headers(cfg.token), 6000);
      if (checkRes.ok) {
        const existing = await checkRes.json();
        existingSha = existing.sha;
      }
    } catch {}

    const body = {
      message: payload.locked ? '🔒 Khóa tạm thời ứng dụng NGHIA KWA (Admin)' : '🔓 Mở khóa ứng dụng NGHIA KWA (Admin)',
      content: Buffer.from(JSON.stringify(payload, null, 2), 'utf8').toString('base64'),
      branch: cfg.branch || 'main',
      ...(existingSha ? { sha: existingSha } : {})
    };

    const putRes = await fetch(url, {
      method: 'PUT',
      headers: { ...this._headers(cfg.token), 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!putRes.ok) {
      const errTxt = await putRes.text();
      throw new Error(`Không thể đẩy cờ khóa lên GitHub (${putRes.status}): ${errTxt.slice(0, 200)}`);
    }

    this._writeLockCache({ ...payload, source: 'sync_repo' });
    return payload;
  }

  async getRemoteLatestMeta() {
    const cfg = this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) return null;
    try {
      const metaFile = await this._getFileMeta(cfg, 'latest/metadata.json');
      if (!metaFile || !metaFile.content) return null;
      return JSON.parse(Buffer.from(metaFile.content.replace(/\s+/g, ''), 'base64').toString('utf8'));
    } catch {
      return null;
    }
  }

  // ===== TỰ ĐỘNG SAO LƯU & ĐỒNG BỘ TÀI KHOẢN NHÂN VIÊN =====
  async restoreUsersFromGitHub() {
    const cfg = this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) return null;
    try {
      const meta = await this._getFileMeta(cfg, 'backups/users_accounts.json');
      if (!meta || !meta.content) return null;
      const rawBuf = Buffer.from(meta.content.replace(/\n/g, ''), 'base64');
      const plainBuf = this._decryptBuffer(rawBuf, cfg.encryptionKey);
      const parsed = JSON.parse(plainBuf.toString('utf8'));
      return parsed && Array.isArray(parsed.users) ? parsed : null;
    } catch {
      return null;
    }
  }

  async backupUsersToGitHub(localSnapshot) {
    const cfg = this.loadConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token || !localSnapshot || !Array.isArray(localSnapshot.users)) {
      return { synced: false, reason: 'Chưa cấu hình GitHub Sync' };
    }
    const mergedMap = new Map();
    const remote = await this.restoreUsersFromGitHub().catch(() => null);
    if (remote && Array.isArray(remote.users)) {
      for (const u of remote.users) {
        if (u && u.username) mergedMap.set(String(u.username).toLowerCase(), u);
      }
    }
    for (const u of localSnapshot.users) {
      if (u && u.username) mergedMap.set(String(u.username).toLowerCase(), u);
    }

    const finalPayload = {
      version: 1,
      updated_at: new Date().toISOString(),
      machine: os.hostname(),
      users: Array.from(mergedMap.values()),
    };
    const jsonBuf = Buffer.from(JSON.stringify(finalPayload, null, 2), 'utf8');
    const outBuf = cfg.encryptionKey ? this._encryptBuffer(jsonBuf, cfg.encryptionKey) : jsonBuf;
    await this._putFile(
      cfg,
      'backups/users_accounts.json',
      outBuf,
      `Auto backup employee accounts (${finalPayload.users.length} users) from ${os.hostname()}`
    );
    return { synced: true, count: finalPayload.users.length };
  }
}

module.exports = GitHubSyncService;
