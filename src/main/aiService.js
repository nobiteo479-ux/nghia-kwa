const fs = require('fs');
const path = require('path');

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

class AiAssistantService {
  constructor(configPath, safeStorage) {
    this.configPath = configPath;
    this.safeStorage = safeStorage;
    this._discoveredCache = { key: '', models: [], ts: 0 };
    this._lastWorkingModel = '';
  }

  loadConfig() {
    if (!fs.existsSync(this.configPath)) {
      return { apiKey: '', model: 'auto' };
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
      let apiKey = '';
      if (raw.apiKeyEncrypted && this.safeStorage && this.safeStorage.isEncryptionAvailable()) {
        try {
          apiKey = this.safeStorage.decryptString(Buffer.from(raw.apiKeyEncrypted, 'base64'));
        } catch {
          apiKey = '';
        }
      } else if (raw.apiKeyPlain) {
        apiKey = raw.apiKeyPlain;
      }
      return {
        apiKey,
        model: raw.model || 'auto'
      };
    } catch {
      return { apiKey: '', model: 'auto' };
    }
  }

  saveConfig({ apiKey, model = 'auto' }) {
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    const data = { model: (model || 'auto').trim() };
    const cleanKey = String(apiKey || '').trim();
    if (cleanKey) {
      if (this.safeStorage && this.safeStorage.isEncryptionAvailable()) {
        data.apiKeyEncrypted = this.safeStorage.encryptString(cleanKey).toString('base64');
      } else {
        data.apiKeyPlain = cleanKey;
      }
    }
    fs.writeFileSync(this.configPath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  }

  async _discoverAvailableModels(apiKey) {
    const now = Date.now();
    if (this._discoveredCache.key === apiKey && this._discoveredCache.models.length && (now - this._discoveredCache.ts) < 10 * 60 * 1000) {
      return this._discoveredCache.models;
    }
    try {
      const url = `${GEMINI_API_BASE}?key=${encodeURIComponent(apiKey)}&pageSize=100`;
      const res = await fetch(url);
      if (!res.ok) return [];
      const json = await res.json();
      const rawModels = Array.isArray(json.models) ? json.models : [];
      const blocked = /(embedding|aqa|imagen|veo|tts|audio|robotics|computer-use|deep-research|vision-only|learnlm)/i;
      const valid = rawModels
        .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter((name) => name.startsWith('gemini-') && !blocked.test(name) && !/^gemini-2\.(0|5)-/i.test(name));

      const scoreModel = (name) => {
        const verMatch = name.match(/gemini-(\d+)(?:\.(\d+))?/i);
        const major = verMatch ? Number(verMatch[1]) : 0;
        const minor = verMatch && verMatch[2] ? Number(verMatch[2]) : 0;
        const verScore = major * 100 + minor * 10;
        const isFlash = /flash/i.test(name);
        const isLite = /lite/i.test(name);
        const isPro = /pro/i.test(name);
        const isExperimental = /(preview|exp|thinking)/i.test(name);
        const isLatestAlias = /-latest$/i.test(name);
        let tier = 0;
        if (isFlash && isLite) tier = 3500;
        else if (isFlash && !isLite) tier = 3000;
        else if (isPro) tier = 2000;
        else tier = 1000;
        return tier + verScore + (isLatestAlias ? 5 : 0) - (isExperimental ? 150 : 0);
      };

      const sorted = [...new Set(valid)].sort((a, b) => scoreModel(b) - scoreModel(a));
      if (sorted.length) {
        this._discoveredCache = { key: apiKey, models: sorted, ts: now };
      }
      return sorted;
    } catch {
      return [];
    }
  }

  async _callGemini({ apiKey, model, systemInstruction, parts, jsonMode = false }) {
    const key = String(apiKey || '').trim();
    if (!key) throw new Error('Chưa nhập Gemini API Key! Hãy vào tab ⚙️ Cài đặt AI để dán API Key miễn phí từ Google AI Studio.');

    const reqModel = String(model || 'auto').trim();
    let candidates = [];
    const effectiveReq = /^gemini-2\.(0|5)-/i.test(reqModel) ? 'auto' : reqModel;
    if (!effectiveReq || effectiveReq === 'auto') {
      const discovered = await this._discoverAvailableModels(key);
      candidates = [this._lastWorkingModel, ...discovered.slice(0, 6), 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
    } else {
      candidates = [effectiveReq, this._lastWorkingModel, 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
    }
    candidates = candidates.filter((v, i, arr) => v && v !== 'auto' && arr.indexOf(v) === i);

    let lastErr = null;
    let triedDiscoveryFallback = (!reqModel || reqModel === 'auto');

    for (let i = 0; i < candidates.length; i++) {
      const m = candidates[i];
      const url = `${GEMINI_API_BASE}/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(key)}`;
      const body = {
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: jsonMode ? 0.1 : 0.3,
          maxOutputTokens: jsonMode ? 1500 : 1024,
          ...(jsonMode ? { responseMimeType: 'application/json' } : {})
        }
      };
      if (systemInstruction) {
        body.systemInstruction = { parts: [{ text: systemInstruction }] };
      }

      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 15000);
      let res;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: ac.signal
        });
      } catch (netErr) {
        clearTimeout(timer);
        if (netErr && netErr.name === 'AbortError') {
          lastErr = new Error('Kết nối tới Gemini quá chậm (quá 15 giây). Vui lòng thử lại sau ít giây.');
          continue;
        }
        throw new Error('Không có kết nối Internet để gọi Quản gia Mimi (AI). Các chức năng quản lý kho offline vẫn hoạt động bình thường!');
      } finally {
        clearTimeout(timer);
      }

      if (res.ok) {
        const json = await res.json();
        const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        if (!text) throw new Error('AI không trả về nội dung. Vui lòng thử lại.');
        this._lastWorkingModel = m;
        return { text, modelUsed: m };
      }

      const errText = await res.text();
      if (res.status === 503) {
        lastErr = new Error('Máy chủ Gemini đang tạm quá tải (503). Đã thử các model dự phòng nhưng đều đang bận, bạn đợi 5-10 giây rồi bấm lại nhé!');
      } else if (res.status === 429) {
        lastErr = new Error('Tạm hết lượt gọi miễn phí trong phút này (429). Bạn đợi khoảng 30 giây rồi hỏi lại Quản gia Mimi nhé!');
      } else if (!(res.status === 404 && lastErr)) {
        lastErr = new Error(`Gemini API lỗi (${res.status}): ${errText.slice(0, 300)}`);
      }
      // Nếu 404 (model cũ), 503 (quá tải tạm thời) hoặc 429 (bận/giới hạn model đó) -> tự nhảy sang model dự phòng tiếp theo
      if (res.status === 404 || res.status === 503 || res.status === 429) {
        if (!triedDiscoveryFallback) {
          triedDiscoveryFallback = true;
          const discovered = await this._discoverAvailableModels(key);
          for (const dm of discovered.slice(0, 6)) {
            if (!candidates.includes(dm)) candidates.push(dm);
          }
        }
        if (res.status === 503) {
          await new Promise((r) => setTimeout(r, 600));
        }
        continue;
      }
      // Lỗi key sai / không có quyền (400/401/403) dừng ngay
      break;
    }
    throw lastErr || new Error('Không thể kết nối Gemini API.');
  }

  async testConnection(cfgInput) {
    const cfg = cfgInput && cfgInput.apiKey ? cfgInput : this.loadConfig();
    const { text, modelUsed } = await this._callGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      parts: [{ text: 'Trả lời ngắn gọn đúng 1 câu tiếng Việt: Meo~ Quản gia Mimi đã kết nối thành công với kho NGHIA KWA!' }]
    });
    return { ok: true, modelUsed, reply: text.trim() };
  }

  _buildWarehouseContext(warehouseDB, activeWarehouseId, question = '') {
    const company = warehouseDB.getCompanyInfo();
    const master = warehouseDB.getMasterData(activeWarehouseId || null);
    const year = new Date().getFullYear();
    const dash = warehouseDB.getDashboardSummary(year, activeWarehouseId || null);
    const today = new Date().toISOString().slice(0, 10);
    const firstDayMonth = `${today.slice(0, 7)}-01`;
    const nxtMonth = warehouseDB.getNXTReport({ from_date: firstDayMonth, to_date: today, warehouse_id: activeWarehouseId || null });
    const recentVouchers = warehouseDB.getVouchers({ warehouse_id: activeWarehouseId || null, limit: 15 });

    const lowStock = nxtMonth.filter((r) => Number(r.min_stock) > 0 && Number(r.close_qty) < Number(r.min_stock)).slice(0, 25);
    const overStock = nxtMonth.filter((r) => Number(r.max_stock) > 0 && Number(r.close_qty) > Number(r.max_stock)).slice(0, 12);
    const activeItems = nxtMonth.filter((r) => Number(r.in_qty) !== 0 || Number(r.out_qty) !== 0 || Number(r.close_qty) !== 0);
    const slowMoving = nxtMonth
      .filter((r) => Number(r.close_qty) > 0 && Number(r.out_qty) === 0)
      .sort((a, b) => Number(b.close_amt || 0) - Number(a.close_amt || 0))
      .slice(0, 12);

    // Tìm thêm vật tư có tên/mã liên quan trực tiếp đến câu hỏi (có từ điển tiếng lóng ngành cấp nước)
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
    const waterSynonyms = {
      co: ['co', 'coude', 'cut'],
      cut: ['cut', 'coude', 'co'],
      coude: ['coude', 'co', 'cut'],
      noi: ['noi', 'manchon', 'mang'],
      manchon: ['manchon', 'noi'],
      te: ['te', 'tee'],
      tee: ['tee', 'te'],
      racco: ['racco', 'rac'],
      rac: ['rac', 'racco'],
      giam: ['giam', 'thu', 'con', 'reduction'],
      thu: ['thu', 'giam', 'con'],
      dh: ['dh', 'dhn', 'dong ho'],
      dhn: ['dhn', 'dong ho'],
      dong: ['dong', 'dhn'],
      bich: ['bich', 'flange'],
      dai: ['dai', 'khoi thuy'],
      bit: ['bit', 'bouchon', 'nap'],
      nut: ['nut', 'bit', 'bouchon'],
      pvc: ['pvc', 'upvc'],
      pe: ['pe', 'hdpe'],
      hdpe: ['hdpe', 'pe'],
      van: ['van', 'khoa']
    };
    const stopWords = new Set(['bao', 'nhieu', 'loai', 'trong', 'kho', 'con', 'khong', 'nao', 'nhung', 'cac', 'la', 'gi', 'cua', 'cho', 'xem', 'liet', 'ke', 'tim', 'kiem', 'ton', 'vat', 'tu', 'hang', 'hoa', 'ma', 'hien', 'tai', 'nay', 'thang', 'nam', 'toi', 'anh', 'chi', 'em', 'mimi', 'hoi', 'biet', 'voi', 'duoc', 'hay', 'can', 'mua', 'xuat', 'nhap', 'tinh', 'tien', 'gia', 'bao', 'nhieu', 'mo', 'lap', 'phieu', 'cao', 'lam', 'giup', 'di']);
    const rawTokens = norm(question).replace(/([a-z])(\d)/g, '$1 $2').split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
    const qTokens = rawTokens.filter((t) => !stopWords.has(t));
    // Giữ lại token số (VD: 90, 60, 34, 27, 21) để lọc đúng quy cách phi
    const tokenGroups = qTokens.map((t) => waterSynonyms[t] || [t]);

    const scoredProducts = tokenGroups.length
      ? master.products
          .map((p) => {
            const hay = norm(`${p.code} ${p.name} ${p.group_name || ''}`);
            let hits = 0;
            for (const alts of tokenGroups) {
              if (alts.some((alt) => hay.includes(alt))) hits += 1;
            }
            return { p, hits };
          })
          .filter((x) => x.hits > 0)
          .sort((a, b) => b.hits - a.hits)
      : [];
    const exactAll = tokenGroups.length > 1 ? scoredProducts.filter((x) => x.hits === tokenGroups.length) : [];
    const matchedAll = exactAll.length > 0 ? exactAll : scoredProducts;
    const matchedProducts = matchedAll.slice(0, 50).map((x) => x.p);

    // Thống kê tổng số mã theo từng nhóm hàng
    const groupMap = {};
    for (const p of master.products) {
      const g = p.group_name || 'Chưa phân nhóm';
      if (!groupMap[g]) groupMap[g] = { nhom: g, so_ma: 0, ma_con_ton: 0 };
      groupMap[g].so_ma += 1;
      if (Number(p.current_stock || 0) > 0) groupMap[g].ma_con_ton += 1;
    }

    const activeWh = master.warehouses.find((w) => w.id === activeWarehouseId);

    return JSON.stringify({
      ngay_hom_nay: today,
      don_vi: company.name,
      kho_dang_xem: activeWh ? `${activeWh.code} - ${activeWh.name}` : 'Tất cả các kho',
      tong_quan: {
        tong_so_ma_vat_tu: dash.kpi.total_products,
        tong_gia_tri_ton_kho_vnd: dash.kpi.total_inventory_value,
        so_ma_duoi_muc_toi_thieu: dash.kpi.low_stock_count,
        nhap_xuat_theo_thang: dash.monthly
      },
      danh_sach_doi_tuong: master.partners.map((p) => ({ ma: p.code, loai: p.type, ten: p.name })),
      vat_tu_duoi_toi_thieu: lowStock.map((r) => ({ ma: r.code, ten: r.name, dvt: r.unit_name, ton: r.close_qty, min: r.min_stock, max: r.max_stock })),
      vat_tu_vuot_toi_da: overStock.map((r) => ({ ma: r.code, ten: r.name, dvt: r.unit_name, ton: r.close_qty, max: r.max_stock })),
      phat_sinh_thang_nay: activeItems.slice(0, 25).map((r) => ({ ma: r.code, ten: r.name, dvt: r.unit_name, ton_dau: r.open_qty, nhap: r.in_qty, xuat: r.out_qty, ton_cuoi: r.close_qty, gia_tri_ton: r.close_amt })),
      vat_tu_ton_khong_xuat_thang_nay: slowMoving.map((r) => ({ ma: r.code, ten: r.name, dvt: r.unit_name, ton: r.close_qty, gia_tri: r.close_amt })),
      chung_tu_gan_day: recentVouchers.map((v) => ({ so_phieu: v.voucher_no, loai: v.voucher_type, ngay: v.voucher_date, doi_tuong: v.partner_name || '', dien_giai: v.note || '', tong_tien: v.total_amount })),
      thong_ke_theo_nhom: Object.values(groupMap),
      tong_so_ma_khop_tu_khoa: matchedAll.length,
      vat_tu_khop_tu_khoa_cau_hoi: matchedProducts.map((p) => ({ ma: p.code, ten: p.name, nhom: p.group_name || '', dvt: p.base_unit_name, gia_nhap: p.default_import_price, ton_hien_tai: p.current_stock }))
    });
  }

  _resolveActionPayload(rawAction, warehouseDB, activeWarehouseId) {
    if (!rawAction || typeof rawAction !== 'object' || !rawAction.type) return null;
    const type = String(rawAction.type).toUpperCase().trim();
    const out = { type, label: String(rawAction.label || '').trim() };

    if (type === 'OPEN_VOUCHER') {
      const vt = ['PX', 'PN', 'MH', 'CK', 'CM', 'KK'].includes(String(rawAction.voucher_type || '').toUpperCase())
        ? String(rawAction.voucher_type).toUpperCase()
        : 'PX';
      out.voucher_type = vt;
      out.note = String(rawAction.note || 'Lập nhanh bởi Quản gia Mimi').trim();
      const master = warehouseDB.getMasterData(activeWarehouseId || null);
      const prodByCode = new Map(master.products.map((p) => [String(p.code).toUpperCase(), p]));
      const partnerByCode = new Map(master.partners.map((p) => [String(p.code).toUpperCase(), p]));
      const mp = rawAction.partner_code ? partnerByCode.get(String(rawAction.partner_code).toUpperCase()) : null;
      out.partner_id = mp ? mp.id : '';
      out.partner_name = mp ? mp.name : '';
      out.items = [];
      for (const it of (Array.isArray(rawAction.items) ? rawAction.items : [])) {
        const qty = Number(it.qty || 0);
        if (qty <= 0) continue;
        const prod = it.product_code ? prodByCode.get(String(it.product_code).toUpperCase().trim()) : null;
        if (!prod) continue;
        out.items.push({
          product_id: prod.id,
          code: prod.code,
          name: prod.name,
          unit_id: prod.base_unit_id,
          unit_name: prod.base_unit_name,
          qty,
          unit_price: Number(it.unit_price) > 0 ? Number(it.unit_price) : Number(prod.default_import_price || 0)
        });
      }
      if (!out.label) {
        const vtNames = { PX: 'Phiếu Xuất kho', PN: 'Phiếu Nhập kho', MH: 'Phiếu Mua hàng', CK: 'Phiếu Chuyển kho', CM: 'Phiếu Chuyển mã', KK: 'Phiếu Kiểm kê' };
        out.label = out.items.length ? `Mở ${vtNames[vt]} (${out.items.length} vật tư)` : `Mở ${vtNames[vt]}`;
      }
      return out;
    }

    const simpleLabels = {
      OPEN_NXT_REPORT: 'Mở Báo cáo Tổng hợp Nhập – Xuất – Tồn',
      OPEN_LOW_STOCK: 'Mở Báo cáo Vật tư dưới mức tồn tối thiểu',
      OPEN_OVER_STOCK: 'Mở Báo cáo Vật tư vượt tồn tối đa',
      OPEN_VOUCHER_LIST: 'Mở Danh sách Chứng từ',
      OPEN_PRODUCTS: 'Mở Danh mục Hàng hóa / Vật tư',
      OPEN_PARTNERS: 'Mở Danh mục Đối tượng (NCC / Đội thi công)',
      OPEN_CLOUD_SYNC: 'Mở Đồng bộ đám mây (GitHub)',
      OPEN_SAFE_VAULT: 'Mở Kho Sao lưu An toàn',
      OPEN_QUICK_SEARCH: 'Mở Tìm nhanh vật tư & Thẻ kho',
      OPEN_BARCODE: 'Mở In tem mã vạch',
      OPEN_EXCEL_IMPORT: 'Mở Import Hàng hóa từ Excel',
      OPEN_COMPANY_INFO: 'Mở Thông tin Công ty'
    };
    if (!simpleLabels[type]) return null;
    if (!out.label) out.label = simpleLabels[type];
    if (rawAction.voucher_type) out.voucher_type = String(rawAction.voucher_type).toUpperCase();
    if (rawAction.partner_type) out.partner_type = String(rawAction.partner_type).toUpperCase();
    return out;
  }

  _tryLocalFastCommand(question) {
    const norm = String(question || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').trim();
    const hasDigit = /\d/.test(norm);
    // Chỉ chạy nhanh nội bộ cho các lệnh mở màn hình/báo cáo đơn giản không kèm số lượng vật tư cụ thể
    if (/(mo|xem).*bao cao.*(nxt|nhap xuat ton)/.test(norm) || /^bao cao (nxt|nhap xuat ton)/.test(norm)) {
      return { answer: 'Dạ, Quản gia Mimi mở ngay **Báo cáo Tổng hợp Nhập – Xuất – Tồn** cho bạn đây ạ!', action: { type: 'OPEN_NXT_REPORT', label: 'Mở Báo cáo Tổng hợp Nhập – Xuất – Tồn' } };
    }
    if (/(mo|xem).*(vat tu sap het|duoi.*toi thieu|ton toi thieu)/.test(norm)) {
      return { answer: 'Dạ, Quản gia Mimi mở ngay **Báo cáo vật tư dưới mức tồn tối thiểu** ạ!', action: { type: 'OPEN_LOW_STOCK', label: 'Mở Báo cáo Vật tư dưới mức tồn tối thiểu' } };
    }
    if (/(mo|xem).*(vuot.*toi da|ton toi da)/.test(norm)) {
      return { answer: 'Dạ, Quản gia Mimi mở ngay **Báo cáo vật tư vượt tồn tối đa** ạ!', action: { type: 'OPEN_OVER_STOCK', label: 'Mở Báo cáo Vật tư vượt tồn tối đa' } };
    }
    if (/(mo|vao).*(dong bo dam may|github sync|sao luu len dam may)/.test(norm)) {
      return { answer: 'Dạ, Quản gia Mimi mở **Đồng bộ đám mây (GitHub)** ngay ạ!', action: { type: 'OPEN_CLOUD_SYNC', label: 'Mở Đồng bộ đám mây (GitHub)' } };
    }
    if (/(mo|vao).*(kho sao luu an toan|sao luu an toan|safe vault)/.test(norm)) {
      return { answer: 'Dạ, Quản gia Mimi mở **Kho Sao lưu An toàn** ngay ạ!', action: { type: 'OPEN_SAFE_VAULT', label: 'Mở Kho Sao lưu An toàn' } };
    }
    if (/(mo|xem).*(danh muc hang hoa|danh muc vat tu)/.test(norm) && !hasDigit) {
      return { answer: 'Dạ, Quản gia Mimi mở **Danh mục Hàng hóa / Vật tư** ngay ạ!', action: { type: 'OPEN_PRODUCTS', label: 'Mở Danh mục Hàng hóa / Vật tư' } };
    }
    if (/(mo|xem).*(in tem|ma vach)/.test(norm)) {
      return { answer: 'Dạ, Quản gia Mimi mở **In tem mã vạch** ngay ạ!', action: { type: 'OPEN_BARCODE', label: 'Mở In tem mã vạch' } };
    }
    if (/(mo|nhap).*(excel|bang gia)/.test(norm) && !hasDigit) {
      return { answer: 'Dạ, Quản gia Mimi mở **Import Hàng hóa từ Excel** ngay ạ!', action: { type: 'OPEN_EXCEL_IMPORT', label: 'Mở Import Hàng hóa từ Excel' } };
    }
    if (!hasDigit && /^(mo|lap|tao).*(phieu xuat|xuat kho)/.test(norm)) {
      return { answer: 'Dạ, Quản gia Mimi mở ngay màn hình **Lập Phiếu Xuất kho (PX)** ạ!', action: { type: 'OPEN_VOUCHER', voucher_type: 'PX', items: [], label: 'Mở Phiếu Xuất kho' } };
    }
    if (!hasDigit && /^(mo|lap|tao).*(phieu nhap|nhap kho)/.test(norm)) {
      return { answer: 'Dạ, Quản gia Mimi mở ngay màn hình **Lập Phiếu Nhập kho (PN)** ạ!', action: { type: 'OPEN_VOUCHER', voucher_type: 'PN', items: [], label: 'Mở Phiếu Nhập kho' } };
    }
    return null;
  }

  async askWarehouseQuestion(warehouseDB, activeWarehouseId, question) {
    const fast = this._tryLocalFastCommand(question);
    if (fast) return { answer: fast.answer, modelUsed: 'Quản gia Mimi (Tức thì)', action: fast.action };
    const cfg = this.loadConfig();
    const ctx = this._buildWarehouseContext(warehouseDB, activeWarehouseId, question);
    const systemInstruction = [
      'Bạn là Quản gia Mimi — chú mèo thủ kho thông minh mặc vest, Trợ lý Kho AI của phần mềm NGHIA KWA (chuyên quản lý kho vật tư cấp nước). Xưng em hoặc Quản gia Mimi một cách thân thiện, lễ phép, chuyên nghiệp.',
      'Trả lời hoàn toàn bằng tiếng Việt rõ ràng, súc tích, thực tế cho thủ kho và quản lý.',
      'Từ điển ngành cấp nước: "co" / "cút" = Coude; "nối" = Manchon; "tê" = Tê/Tee; "rắc co" = Racco; "thu/giảm" = Côn/Giảm; "đh/đhn" = Đồng hồ nước; "bịt/nút" = Bịt/Bouchon.',
      'CHỈ sử dụng con số từ dữ liệu kho JSON được cung cấp; không bịa đặt số liệu. Khi người dùng hỏi tính tiền (VD: tính tiền 10 co PVC 90), hãy lấy đúng gia_nhap × số lượng và ghi rõ phép tính + tổng tiền kiểu Việt Nam (VD: 350.000 đ). Nếu có nhiều cỡ phi, liệt kê từng cỡ kèm thành tiền.',
      '',
      'KHẢ NĂNG ĐIỀU KHIỂN TIỆN ÍCH TRONG APP NGHIA KWA:',
      'Khi người dùng YÊU CẦU THỰC HIỆN HÀNH ĐỘNG (như: lập phiếu xuất/nhập/mua hàng/chuyển kho/chuyển mã/kiểm kê, mở báo cáo NXT, xem vật tư sắp hết, mở danh sách chứng từ, mở danh mục vật tư/đội thi công/NCC, mở đồng bộ đám mây, mở kho sao lưu an toàn, in tem mã vạch, nhập Excel, tìm nhanh vật tư, mở thông tin công ty), hãy trả lời ngắn gọn xác nhận rồi gắn ĐÚNG 1 thẻ lệnh JSON ở dòng cuối cùng theo định dạng:',
      '[[MIMI_ACTION: {"type":"..."}]]',
      'Danh sách các type hợp lệ:',
      '- OPEN_VOUCHER: {"type":"OPEN_VOUCHER","voucher_type":"PX|PN|MH|CK|CM|KK","partner_code":"mã đối tượng nếu có","note":"diễn giải","items":[{"product_code":"mã VT-... chính xác từ JSON","qty":số_dương,"unit_price":0}]}',
      '- OPEN_NXT_REPORT: {"type":"OPEN_NXT_REPORT"}',
      '- OPEN_LOW_STOCK: {"type":"OPEN_LOW_STOCK"}',
      '- OPEN_OVER_STOCK: {"type":"OPEN_OVER_STOCK"}',
      '- OPEN_VOUCHER_LIST: {"type":"OPEN_VOUCHER_LIST","voucher_type":""|"PX"|"PN"|"MH"|"CK"|"CM"|"KK"}',
      '- OPEN_PRODUCTS: {"type":"OPEN_PRODUCTS"}',
      '- OPEN_PARTNERS: {"type":"OPEN_PARTNERS","partner_type":"SUPPLIER"|"DEPARTMENT"}',
      '- OPEN_CLOUD_SYNC: {"type":"OPEN_CLOUD_SYNC"}',
      '- OPEN_SAFE_VAULT: {"type":"OPEN_SAFE_VAULT"}',
      '- OPEN_QUICK_SEARCH: {"type":"OPEN_QUICK_SEARCH"}',
      '- OPEN_BARCODE: {"type":"OPEN_BARCODE"}',
      '- OPEN_EXCEL_IMPORT: {"type":"OPEN_EXCEL_IMPORT"}',
      '- OPEN_COMPANY_INFO: {"type":"OPEN_COMPANY_INFO"}',
      'Chỉ gắn [[MIMI_ACTION: ...]] khi người dùng thực sự muốn mở chức năng hoặc lập phiếu; nếu chỉ hỏi thông tin/tính tiền thông thường thì KHÔNG gắn thẻ lệnh.'
    ].join('\n');

    const { text, modelUsed } = await this._callGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      systemInstruction,
      parts: [
        { text: `DỮ LIỆU KHO THỰC TẾ:\n${ctx}\n\nCÂU HỎI / YÊU CẦU CỦA NGƯỜI DÙNG:\n${question}` }
      ]
    });

    let answer = text.trim();
    let action = null;
    const match = answer.match(/\[\[MIMI_ACTION:\s*(\{[\s\S]*?\})\s*\]\]/i);
    if (match) {
      answer = answer.replace(match[0], '').trim();
      try {
        const parsedAct = JSON.parse(match[1]);
        action = this._resolveActionPayload(parsedAct, warehouseDB, activeWarehouseId);
      } catch {
        action = null;
      }
    }
    return { answer, modelUsed, action };
  }

  async parseVoucherFromInput(warehouseDB, activeWarehouseId, { voucherType = 'PX', textInput = '', imagePath = '' }) {
    const cfg = this.loadConfig();
    const master = warehouseDB.getMasterData(activeWarehouseId || null);

    // Gửi danh mục vật tư ngắn gọn để AI ghép chuẩn mã VT-...
    const catalogLines = master.products
      .map((p) => `${p.code} | ${p.name} | ${p.base_unit_name || ''} | ${p.default_import_price || 0}`)
      .join('\n');
    const partnerLines = master.partners
      .map((p) => `${p.code} | [${p.type}] ${p.name}`)
      .join('\n');

    const systemInstruction = [
      'Bạn là công cụ trích xuất chứng từ kho thông minh cho phần mềm NGHIA KWA.',
      'Nhiệm vụ: đọc tin nhắn Zalo hoặc ảnh phiếu giao hàng / hóa đơn giấy, sau đó ghép từng dòng vật tư vào đúng MÃ HÀNG (product_code) trong DANH MỤC KHO.',
      'Trả về DUY NHẤT JSON hợp lệ theo schema sau:',
      '{',
      '  "voucher_type": "PX" | "PN" | "MH",',
      '  "partner_code": "mã đối tượng khớp trong danh sách hoặc chuỗi rỗng",',
      '  "note": "diễn giải ngắn gọn (công trình / lý do / số hóa đơn)",',
      '  "items": [',
      '    { "product_code": "mã VT-... khớp nhất hoặc rỗng nếu không tìm thấy", "raw_name": "tên gốc người dùng ghi", "qty": số_lượng_dương, "unit_price": đơn_giá_nếu_có_hoặc_0 }',
      '  ]',
      '}',
      'Lưu ý: hiểu tiếng lóng ngành nước (co/cút = Coude, nối = Manchon, tê = Tê/Tee, rắc co = Racco, thu/giảm = Côn/Giảm, đh/đhn = Đồng hồ nước) và ưu tiên ghép đúng quy cách kích thước (VD: PVC 90 khác PE 90). Không tự bịa mã không có trong danh mục.'
    ].join('\n');

    const parts = [
      {
        text: `LOẠI PHIẾU MẶC ĐỊNH: ${voucherType}\n\nDANH SÁCH ĐỐI TƯỢNG (Mã | Tên):\n${partnerLines || '(Trống)'}\n\nDANH MỤC VẬT TƯ (Mã | Tên | ĐVT | Giá nhập):\n${catalogLines}\n\nNỘI DUNG TIN NHẮN / GHI CHÚ:\n${textInput || '(Xem trong ảnh đính kèm)'}`
      }
    ];

    if (imagePath && fs.existsSync(imagePath)) {
      const ext = path.extname(imagePath).toLowerCase();
      const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
      const mimeType = mimeMap[ext] || 'image/jpeg';
      const b64 = fs.readFileSync(imagePath).toString('base64');
      parts.push({ inlineData: { mimeType, data: b64 } });
    }

    const { text, modelUsed } = await this._callGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      systemInstruction,
      parts,
      jsonMode: true
    });

    let parsed;
    try {
      const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      parsed = JSON.parse(cleaned);
    } catch {
      throw new Error('AI trả về định dạng chưa chuẩn JSON. Hãy thử mô tả rõ hơn hoặc chụp ảnh rõ nét hơn.');
    }

    const prodByCode = new Map(master.products.map((p) => [String(p.code).toUpperCase(), p]));
    const partnerByCode = new Map(master.partners.map((p) => [String(p.code).toUpperCase(), p]));
    const matchedPartner = parsed.partner_code ? partnerByCode.get(String(parsed.partner_code).toUpperCase()) : null;

    const matched = [];
    const unmatched = [];
    for (const it of (parsed.items || [])) {
      const qty = Number(it.qty || 0);
      if (qty <= 0) continue;
      const codeKey = String(it.product_code || '').trim().toUpperCase();
      const prod = codeKey ? prodByCode.get(codeKey) : null;
      if (prod) {
        matched.push({
          product_id: prod.id,
          code: prod.code,
          name: prod.name,
          unit_id: prod.base_unit_id,
          unit_name: prod.base_unit_name,
          qty,
          unit_price: Number(it.unit_price) > 0 ? Number(it.unit_price) : Number(prod.default_import_price || 0),
          raw_name: it.raw_name || prod.name
        });
      } else {
        unmatched.push({ raw_name: it.raw_name || '(Không rõ)', qty, unit_price: Number(it.unit_price || 0) });
      }
    }

    return {
      modelUsed,
      voucher_type: ['PN', 'PX', 'MH'].includes(parsed.voucher_type) ? parsed.voucher_type : voucherType,
      partner_id: matchedPartner ? matchedPartner.id : '',
      partner_name: matchedPartner ? `${matchedPartner.code} - ${matchedPartner.name}` : '',
      note: String(parsed.note || '').trim(),
      matched,
      unmatched
    };
  }
}

module.exports = AiAssistantService;
