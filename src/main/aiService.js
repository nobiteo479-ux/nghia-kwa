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

  async _callGemini({ apiKey, model, systemInstruction, parts, jsonMode = false, maxOutputTokens = null, timeoutMs = 15000 }) {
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
          maxOutputTokens: maxOutputTokens || (jsonMode ? 1500 : 1024),
          ...(jsonMode ? { responseMimeType: 'application/json' } : {})
        }
      };
      if (systemInstruction) {
        body.systemInstruction = { parts: [{ text: systemInstruction }] };
      }

      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), Number(timeoutMs) || 15000);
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
          lastErr = new Error(`Kết nối tới Gemini quá chậm (quá ${Math.round((Number(timeoutMs) || 15000) / 1000)} giây). Vui lòng thử lại sau ít giây.`);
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

  _normVN(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  }

  _fmtMoney(n) {
    return Math.round(Number(n || 0)).toLocaleString('vi-VN') + ' đ';
  }

  _fmtQty(n) {
    const v = Number(n || 0);
    return Number.isInteger(v) ? v.toLocaleString('vi-VN') : v.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  }

  _searchProductsLocal(products, phrase) {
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
      bich: ['bich', 'flange'],
      dai: ['dai', 'khoi thuy'],
      bit: ['bit', 'bouchon', 'nap'],
      nut: ['nut', 'bit', 'bouchon'],
      pvc: ['pvc', 'upvc'],
      pe: ['pe', 'hdpe'],
      hdpe: ['hdpe', 'pe'],
      van: ['van', 'khoa']
    };
    const stopWords = new Set([
      'bao', 'nhieu', 'loai', 'trong', 'kho', 'con', 'khong', 'nao', 'nhung', 'cac', 'la', 'gi', 'cua',
      'cho', 'xem', 'liet', 'ke', 'tim', 'kiem', 'ton', 'vat', 'tu', 'hang', 'hoa', 'ma', 'hien', 'tai',
      'nay', 'toi', 'anh', 'chi', 'em', 'mimi', 'hoi', 'biet', 'voi', 'duoc', 'hay', 'can', 'mua',
      'xuat', 'nhap', 'tinh', 'tien', 'gia', 'mo', 'lap', 'phieu', 'lam', 'giup', 'di', 'dem', 'kiem',
      'tra', 'tong', 'cong', 'het', 'cai', 'cay', 'met', 'bo', 'chiec', 'cuon', 'hop', 'kg', 'lit', 'binh', 'may', 'nhanh'
    ]);
    const preClean = String(phrase || '').replace(/có\s+(?:bao\s+nhiêu|mấy|những|tổng\s+cộng|còn|không)/gi, ' ');
    const rawTokens = this._normVN(preClean)
      .replace(/([a-z])(\d)/g, '$1 $2')
      .replace(/(\d)([a-z])/g, '$1 $2')
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);
    const qTokens = rawTokens.filter((t) => !stopWords.has(t));
    if (!qTokens.length) return [];

    const tokenGroups = qTokens.map((t) => waterSynonyms[t] || [t]);
    const scored = [];
    for (const p of products) {
      const hay = this._normVN(`${p.code} ${p.name} ${p.group_name || ''}`);
      const hayWords = hay.replace(/([a-z])(\d)/g, '$1 $2').split(/[^a-z0-9]+/);
      let hits = 0;
      let exactWordHits = 0;
      for (const alts of tokenGroups) {
        const matchedWord = alts.some((alt) => hayWords.includes(alt) || (alt.includes(' ') && hay.includes(alt)));
        const matchedSub = matchedWord || alts.some((alt) => hay.includes(alt));
        if (matchedSub) hits += 1;
        if (matchedWord) exactWordHits += 1;
      }
      if (hits > 0) {
        scored.push({ p, hits, exactWordHits, nameLen: p.name.length });
      }
    }
    scored.sort((a, b) => (b.hits - a.hits) || (b.exactWordHits - a.exactWordHits) || (a.nameLen - b.nameLen));
    const allHit = scored.filter((x) => x.hits === tokenGroups.length);
    return (allHit.length ? allHit : scored).map((x) => x.p);
  }

  _parseQtyItemSegments(question) {
    // Tách các đoạn như "10 co PVC 90, 5 ống PVC 60" hoặc "10 co 90 và 5 nối 60"
    const cleaned = String(question || '')
      .replace(/tính tiền|tính giá|báo giá|bao nhiêu tiền|giúp anh|giúp em|giúp tôi|cho anh|cho em|trong kho|mimi ơi|quản gia mimi|mimi/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const parts = cleaned.split(/(?:,|;|\+|\s+và\s+|\s+với\s+|\s+va\s+|\s+voi\s+)/i).map((s) => s.trim()).filter(Boolean);
    const segs = [];
    for (const part of parts) {
      // Khớp số lượng đứng đầu (có thể có chữ "xuất", "nhập", "lấy" phía trước)
      const m = part.match(/(?:^|(?:xuất\s+kho|nhập\s+kho|xuat\s+kho|nhap\s+kho|xuất|nhập|xuat|nhap|mua|lấy|lay|cho)\s+)(\d+(?:[.,]\d+)?)\s+(?:(?:cai|cay|met|bo|chiec|cuon|hop|kg|lit|binh|cái|cây|mét|bộ|chiếc|cuộn|hộp|bình)\s+)?(.+)$/i);
      if (m) {
        const qty = Number(m[1].replace(',', '.'));
        const itemText = m[2].replace(/\s+(?:cho|từ|tu|của|cua)\s+.+$/i, '').trim();
        if (qty > 0 && itemText.length >= 2) {
          segs.push({ qty, itemText });
        }
      }
    }
    return segs;
  }

  _getPeriodRange(norm) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    const d = now.getDate();
    const today = `${y}-${pad(m)}-${pad(d)}`;
    if (/hom nay/.test(norm)) {
      return { label: `hôm nay (${pad(d)}/${pad(m)}/${y})`, from: today, to: today };
    }
    if (/thang truoc/.test(norm)) {
      const pm = m === 1 ? 12 : m - 1;
      const py = m === 1 ? y - 1 : y;
      const lastDay = new Date(py, pm, 0).getDate();
      return { label: `tháng ${pm}/${py}`, from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(lastDay)}` };
    }
    if (/nam nay|ca nam/.test(norm)) {
      return { label: `năm ${y}`, from: `${y}-01-01`, to: today };
    }
    return { label: `tháng ${m}/${y}`, from: `${y}-${pad(m)}-01`, to: today };
  }

  _tryLocalFastCommand(question, warehouseDB, activeWarehouseId) {
    const norm = this._normVN(question).trim();
    const hasDigit = /\d/.test(norm);

    // 0. Thực đơn hướng dẫn các lệnh Quản gia Mimi làm được tức thì
    if (/(mimi lam duoc gi|huong dan hoi|lenh cua mimi|giup do|help)/.test(norm)) {
      return {
        answer: [
          'Meo~ **Quản gia Mimi** có thể xử lý **tức thì (0 giây, chạy cả khi mất mạng)** toàn bộ các lệnh sau:',
          '• **Tính tiền & VAT**: *"Tính tiền 10 co PVC 90 và 5 ống PVC 60"*, *"Tính tiền 10 co 90 có VAT 8%"*',
          '• **Kiểm tra đủ hàng**: *"Kho có đủ 50 ống PVC 90 không?"*',
          '• **Quy đổi mét ↔ cây**: *"100 mét ống PVC 90 cần bao nhiêu cây?"*',
          '• **Tra đơn giá nhanh**: *"Giá van đồng 34 bao nhiêu?"*',
          '• **Kiểm đếm & tra tồn**: *"Có bao nhiêu loại ống PVC trong kho?"*, *"Tổng tồn kho"*, *"Vật tư nào sắp hết?"*',
          '• **Dự trù kinh phí mua hàng**: *"Cần mua thêm bao nhiêu tiền để đủ tồn kho?"*',
          '• **Tổng hợp nhập – xuất theo kỳ**: *"Hôm nay xuất bao nhiêu tiền?"*, *"Tháng này nhập xuất bao nhiêu?"*, *"Tháng trước xuất bao nhiêu?"*',
          '• **Top vật tư & hàng tồn lâu**: *"Top vật tư xuất nhiều nhất"*, *"Hàng tồn giá trị cao nhất"*, *"Hàng tồn chậm luân chuyển"*',
          '• **Thống kê Đội thi công / NCC**: *"Đội nào lấy vật tư nhiều nhất?"*, *"Mua của nhà cung cấp nào nhiều nhất?"*',
          '• **Lập phiếu & mở màn hình**: *"Xuất 5 ống PVC 60 cho Đội Thi Công"*, *"Mở báo cáo NXT"*, *"Mở đồng bộ đám mây"*, *"Mở kho sao lưu an toàn"*'
        ].join('\n'),
        action: null
      };
    }

    // 1. Lệnh mở nhanh các màn hình / báo cáo (0 giây)
    if (/(mo|xem).*bao cao.*(nxt|nhap xuat ton)/.test(norm) || /^bao cao (nxt|nhap xuat ton)/.test(norm)) {
      return { answer: 'Dạ, Quản gia Mimi mở ngay **Báo cáo Tổng hợp Nhập – Xuất – Tồn** cho bạn đây ạ!', action: { type: 'OPEN_NXT_REPORT', label: 'Mở Báo cáo Tổng hợp Nhập – Xuất – Tồn' } };
    }
    if (/(mo|xem).*(vat tu sap het|duoi.*toi thieu|ton toi thieu)/.test(norm) && !/(liet ke|nhung|nao)/.test(norm)) {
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

    if (!warehouseDB) return null;

    // 2. QUY ĐỔI MÉT <-> CÂY ỐNG TỨC THÌ (VD: "100 mét ống PVC 90 cần bao nhiêu cây?")
    const meterMatch = norm.match(/(\d+(?:[.,]\d+)?)\s*(?:m\b|met\b).*(?:bao nhieu cay|can may cay|quy doi|doi ra cay)/);
    if (meterMatch) {
      const meters = Number(meterMatch[1].replace(',', '.'));
      const master = warehouseDB.getMasterData(activeWarehouseId || null);
      const matches = this._searchProductsLocal(master.products, question);
      const p = matches[0] || null;
      let metersPerPipe = 4; // Tiêu chuẩn ống nhựa cấp nước 4m/cây
      if (p && Array.isArray(master.conversions)) {
        const conv = master.conversions.find((c) => c.product_id === p.id && Number(c.conversion_rate) > 1);
        if (conv) metersPerPipe = Number(conv.conversion_rate);
      }
      const exactPipes = meters / metersPerPipe;
      const ceilPipes = Math.ceil(exactPipes);
      if (p) {
        const price = Number(p.default_import_price || 0);
        const enough = Number(p.current_stock || 0) >= ceilPipes;
        return {
          answer: `Meo~ Quy đổi nhanh cho **${p.code} — ${p.name}** (${metersPerPipe}m/cây):\n• **${this._fmtQty(meters)} mét** = **${this._fmtQty(exactPipes)} cây** → Cần lấy **${ceilPipes} cây** (dư ${this._fmtQty(ceilPipes * metersPerPipe - meters)}m)\n• Tồn hiện tại: **${this._fmtQty(p.current_stock)} ${p.base_unit_name || ''}** → ${enough ? '✅ **ĐỦ hàng xuất**' : `⚠️ **THIẾU ${this._fmtQty(ceilPipes - Number(p.current_stock || 0))} cây**`}\n• Ước tính thành tiền (${ceilPipes} cây × ${this._fmtMoney(price)}): **${this._fmtMoney(ceilPipes * price)}**`,
          action: {
            type: 'OPEN_VOUCHER', voucher_type: 'PX', partner_id: '', note: `Xuất ${meters}m (${ceilPipes} cây) ${p.name}`,
            items: [{ product_id: p.id, code: p.code, name: p.name, unit_id: p.base_unit_id, unit_name: p.base_unit_name, qty: ceilPipes, unit_price: price }],
            label: `Lập Phiếu Xuất ${ceilPipes} cây ${p.code}`
          },
          autoExecute: false
        };
      }
      return {
        answer: `Meo~ Theo chuẩn ống nước **${metersPerPipe}m/cây**: **${this._fmtQty(meters)} mét** = **${this._fmtQty(exactPipes)} cây** → cần lấy **${ceilPipes} cây** ạ!`,
        action: null
      };
    }

    // 3. KIỂM TRA ĐỦ HÀNG XUẤT KHO KHÔNG (VD: "Kho có đủ 50 ống PVC 90 không?")
    const enoughMatch = norm.match(/(?:co du|du hang|du de xuat|du cho)\s+(\d+(?:[.,]\d+)?)\s+(?:(?:cai|cay|met|bo|chiec|cuon|hop|kg|lit)\s+)?(.+?)(?:\s+khong|\?|$)/);
    if (enoughMatch) {
      const reqQty = Number(enoughMatch[1].replace(',', '.'));
      const itemQuery = enoughMatch[2].trim();
      const master = warehouseDB.getMasterData(activeWarehouseId || null);
      const matches = this._searchProductsLocal(master.products, itemQuery);
      if (matches.length) {
        const lines = matches.slice(0, 8).map((p) => {
          const st = Number(p.current_stock || 0);
          const diff = st - reqQty;
          const badge = diff >= 0
            ? `✅ **ĐỦ** *(xuất xong còn dư ${this._fmtQty(diff)})*`
            : `❌ **KHÔNG ĐỦ** *(thiếu ${this._fmtQty(Math.abs(diff))})*`;
          return `• **${p.code}** — ${p.name}: Tồn **${this._fmtQty(st)} ${p.base_unit_name || ''}** / Cần **${this._fmtQty(reqQty)}** → ${badge}`;
        });
        return {
          answer: `Meo~ Quản gia Mimi kiểm tra tồn kho tức thì cho số lượng **${this._fmtQty(reqQty)}**:\n\n${lines.join('\n')}`,
          action: null
        };
      }
    }

    // 4. DỰ TRÙ KINH PHÍ MUA BỔ SUNG VẬT TƯ SẮP HẾT
    if (/(du tru|mua bo sung|can mua them bao nhieu tien|kinh phi mua|de xuat mua hang|mua them hang sap het)/.test(norm)) {
      const master = warehouseDB.getMasterData(activeWarehouseId || null);
      const low = master.products.filter((p) => Number(p.min_stock || 0) > 0 && Number(p.current_stock || 0) < Number(p.min_stock || 0));
      if (!low.length) {
        return { answer: 'Meo~ Hiện **không có vật tư nào** dưới mức tồn tối thiểu nên chưa cần dự trù mua bổ sung ạ! ✅', action: null };
      }
      let totalBudget = 0;
      const items = [];
      const lines = [];
      for (const p of low) {
        const target = Number(p.max_stock || 0) > Number(p.min_stock || 0) ? Number(p.max_stock) : Number(p.min_stock);
        const need = Math.max(1, Math.ceil(target - Number(p.current_stock || 0)));
        const price = Number(p.default_import_price || 0);
        const amt = need * price;
        totalBudget += amt;
        items.push({ product_id: p.id, code: p.code, name: p.name, unit_id: p.base_unit_id, unit_name: p.base_unit_name, qty: need, unit_price: price });
        if (lines.length < 20) {
          lines.push(`• **${p.code}** — ${p.name}: Tồn ${this._fmtQty(p.current_stock)} → Cần mua **${this._fmtQty(need)} ${p.base_unit_name || ''}** × ${this._fmtMoney(price)} = **${this._fmtMoney(amt)}**`);
        }
      }
      return {
        answer: `Meo~ **Dự trù kinh phí mua bổ sung (${low.length} mã sắp hết):**\n\n${lines.join('\n')}${low.length > 20 ? `\n*(...và ${low.length - 20} mã khác)*` : ''}\n\n💰 **TỔNG KINH PHÍ DỰ TRÙ:** **${this._fmtMoney(totalBudget)}**`,
        action: { type: 'OPEN_VOUCHER', voucher_type: 'MH', partner_id: '', note: 'Dự trù mua bổ sung vật tư dưới tồn tối thiểu', items, label: `Lập Phiếu Mua hàng (${items.length} mã)` },
        autoExecute: false
      };
    }

    // 5. TÍNH TIỀN VẬT TƯ TỨC THÌ (Hỗ trợ 1 món, nhiều món, VAT 8%/10%) & LẬP PHIẾU NHANH
    const isPriceCalc = /(tinh tien|tinh gia|bao gia|bao nhieu tien|het bao nhieu|thanh tien)/.test(norm);
    const isQuickVoucherCmd = hasDigit && /^(xuat|nhap|mua|lap phieu xuat|lap phieu nhap|tao phieu xuat|tao phieu nhap)/.test(norm);

    if (isPriceCalc || isQuickVoucherCmd) {
      const vatMatch = norm.match(/(?:vat|thue)\s*(\d+(?:[.,]\d+)?)\s*%?/);
      const vatRate = vatMatch ? Number(vatMatch[1].replace(',', '.')) : (/co vat|cong thue/.test(norm) ? 10 : 0);
      const cleanForParse = question.replace(/(?:có|cộng|thêm)?\s*(?:vat|thuế)\s*\d*\s*%?/gi, ' ');

      const master = warehouseDB.getMasterData(activeWarehouseId || null);
      const segs = this._parseQtyItemSegments(cleanForParse);
      if (segs.length) {
        const lines = [];
        const exactItemsForVoucher = [];
        let grandTotal = 0;
        let allExact = true;

        for (const seg of segs) {
          const matches = this._searchProductsLocal(master.products, seg.itemText);
          if (!matches.length) {
            allExact = false;
            lines.push(`• **${seg.itemText}** (SL: ${this._fmtQty(seg.qty)}): Không tìm thấy mã phù hợp trong danh mục kho.`);
          } else if (matches.length === 1) {
            const p = matches[0];
            const price = Number(p.default_import_price || 0);
            const sub = seg.qty * price;
            grandTotal += sub;
            exactItemsForVoucher.push({
              product_id: p.id, code: p.code, name: p.name,
              unit_id: p.base_unit_id, unit_name: p.base_unit_name,
              qty: seg.qty, unit_price: price
            });
            lines.push(`• **${p.code} — ${p.name}**: ${this._fmtQty(seg.qty)} ${p.base_unit_name || ''} × ${this._fmtMoney(price)} = **${this._fmtMoney(sub)}** *(Tồn: ${this._fmtQty(p.current_stock)})*`);
          } else {
            allExact = false;
            const top = matches.slice(0, 12);
            lines.push(`• **"${seg.itemText}"** có **${matches.length} cỡ/loại** trong kho (tính cho SL **${this._fmtQty(seg.qty)}**):`);
            for (const p of top) {
              const price = Number(p.default_import_price || 0);
              lines.push(`   - **${p.code}** | ${p.name}: ${this._fmtQty(seg.qty)} × ${this._fmtMoney(price)} = **${this._fmtMoney(seg.qty * price)}** *(Tồn: ${this._fmtQty(p.current_stock)} ${p.base_unit_name || ''})*`);
            }
            if (matches.length > top.length) {
              lines.push(`   *(...và còn ${matches.length - top.length} cỡ khác — ghi thêm số phi như "10 co PVC 90" để tính đúng 1 món nhé!)*`);
            }
          }
        }

        if (isQuickVoucherCmd && exactItemsForVoucher.length) {
          const vt = /^nhap|phieu nhap/.test(norm) ? 'PN' : (/^mua/.test(norm) ? 'MH' : 'PX');
          const vtName = vt === 'PN' ? 'Phiếu Nhập kho' : (vt === 'MH' ? 'Phiếu Mua hàng' : 'Phiếu Xuất kho');
          const matchedPartner = master.partners.find((pt) => norm.includes(this._normVN(pt.name)));
          const totalMsg = allExact ? `\n\n💰 **Tổng giá trị tạm tính:** **${this._fmtMoney(grandTotal)}**` : '';
          return {
            answer: `Meo~ Quản gia Mimi đã ghép nhanh **${exactItemsForVoucher.length} vật tư** và mở sẵn **${vtName}** ạ:\n\n${lines.join('\n')}${totalMsg}`,
            action: {
              type: 'OPEN_VOUCHER', voucher_type: vt,
              partner_id: matchedPartner ? matchedPartner.id : '',
              partner_name: matchedPartner ? matchedPartner.name : '',
              note: 'Lập nhanh bởi Quản gia Mimi',
              items: exactItemsForVoucher,
              label: `Mở ${vtName} (${exactItemsForVoucher.length} vật tư)`
            }
          };
        }

        let totalLine = '';
        if (allExact && exactItemsForVoucher.length > 0) {
          if (vatRate > 0) {
            const vatAmt = grandTotal * (vatRate / 100);
            totalLine = `\n\n• Tiền hàng: **${this._fmtMoney(grandTotal)}**\n• Thuế VAT (${vatRate}%): **${this._fmtMoney(vatAmt)}**\n💰 **TỔNG THANH TOÁN:** **${this._fmtMoney(grandTotal + vatAmt)}**`;
          } else {
            totalLine = `\n\n💰 **TỔNG THÀNH TIỀN:** **${this._fmtMoney(grandTotal)}**`;
          }
        }
        const quickAct = (allExact && exactItemsForVoucher.length > 0)
          ? {
              type: 'OPEN_VOUCHER', voucher_type: 'PX', partner_id: '',
              note: 'Xuất nhanh từ bảng tính tiền Quản gia Mimi',
              items: exactItemsForVoucher,
              label: `Lập Phiếu Xuất với ${exactItemsForVoucher.length} món này`
            }
          : null;
        return {
          answer: `Meo~ Quản gia Mimi tính nhanh tức thì theo đơn giá nhập trong kho:\n\n${lines.join('\n')}${totalLine}`,
          action: quickAct,
          autoExecute: false
        };
      }
    }

    // 6. BÁO CÁO NHẬP - XUẤT NHANH THEO KỲ (Hôm nay / Tháng này / Tháng trước / Năm nay)
    if (/(hom nay|thang nay|thang truoc|nam nay|ca nam).*(nhap|xuat|tong hop|bao nhieu tien|tinh hinh)/.test(norm) && !/(top|nhieu nhat|cham luan chuyen|doi|nha cung cap)/.test(norm)) {
      const period = this._getPeriodRange(norm);
      const nxt = warehouseDB.getNXTReport({ from_date: period.from, to_date: period.to, warehouse_id: activeWarehouseId || null });
      const vouchers = warehouseDB.getVouchers({ from_date: period.from, to_date: period.to, warehouse_id: activeWarehouseId || null, limit: 500 });
      const inAmt = nxt.reduce((s, r) => s + Number(r.in_amt || 0), 0);
      const outAmt = nxt.reduce((s, r) => s + Number(r.out_amt || 0), 0);
      const closeAmt = nxt.reduce((s, r) => s + Number(r.close_amt || 0), 0);
      const pnCnt = vouchers.filter((v) => v.voucher_type === 'PN' || v.voucher_type === 'MH').length;
      const pxCnt = vouchers.filter((v) => v.voucher_type === 'PX').length;
      return {
        answer: `Meo~ **Tóm tắt Nhập – Xuất – Tồn ${period.label}:**\n• **Tổng Nhập kho:** **${this._fmtMoney(inAmt)}** *(${pnCnt} phiếu nhập/mua)*\n• **Tổng Xuất kho:** **${this._fmtMoney(outAmt)}** *(${pxCnt} phiếu xuất)*\n• **Giá trị tồn cuối kỳ:** **${this._fmtMoney(closeAmt)}**\n• **Tổng số chứng từ phát sinh:** **${vouchers.length} phiếu**`,
        action: { type: 'OPEN_NXT_REPORT', label: 'Mở chi tiết Báo cáo NXT' },
        autoExecute: false
      };
    }

    // 7. TOP VẬT TƯ XUẤT NHIỀU NHẤT / TỒN GIÁ TRỊ CAO / CHẬM LUÂN CHUYỂN
    if (/(cham luan chuyen|chua xuat|ton lau|khong xuat)/.test(norm)) {
      const period = this._getPeriodRange(norm);
      const nxt = warehouseDB.getNXTReport({ from_date: period.from, to_date: period.to, warehouse_id: activeWarehouseId || null });
      const slow = nxt.filter((r) => Number(r.close_qty) > 0 && Number(r.out_qty) === 0).sort((a, b) => Number(b.close_amt) - Number(a.close_amt));
      if (!slow.length) {
        return { answer: `Meo~ Trong ${period.label} không có vật tư tồn kho nào bị chậm luân chuyển ạ! ✅`, action: null };
      }
      const totalSlow = slow.reduce((s, r) => s + Number(r.close_amt || 0), 0);
      const lines = slow.slice(0, 15).map((r, i) => `${i + 1}. **${r.code}** — ${r.name}: Tồn **${this._fmtQty(r.close_qty)} ${r.unit_name}** *(Giá trị: **${this._fmtMoney(r.close_amt)}**)*`);
      return {
        answer: `Meo~ **Hàng tồn chậm luân chuyển (${period.label})** — tổng **${slow.length} mã** (${this._fmtMoney(totalSlow)}):\n\n${lines.join('\n')}`,
        action: null
      };
    }

    if (/(top|nhieu nhat|cao nhat).*(xuat|vat tu|ton)/.test(norm) || /(xuat nhieu nhat|ton nhieu tien nhat|ton cao nhat)/.test(norm)) {
      const period = this._getPeriodRange(norm);
      const nxt = warehouseDB.getNXTReport({ from_date: period.from, to_date: period.to, warehouse_id: activeWarehouseId || null });
      const byStock = /(ton nhieu|ton cao|gia tri cao)/.test(norm);
      if (byStock) {
        const top = nxt.filter((r) => Number(r.close_amt) > 0).sort((a, b) => Number(b.close_amt) - Number(a.close_amt)).slice(0, 10);
        if (!top.length) return { answer: 'Meo~ Hiện kho chưa có tồn kho có giá trị ạ.', action: null };
        const lines = top.map((r, i) => `${i + 1}. **${r.code}** — ${r.name}: Tồn **${this._fmtQty(r.close_qty)} ${r.unit_name}** = **${this._fmtMoney(r.close_amt)}**`);
        return { answer: `Meo~ **Top 10 vật tư tồn giá trị cao nhất hiện tại:**\n\n${lines.join('\n')}`, action: null };
      } else {
        const top = nxt.filter((r) => Number(r.out_qty) > 0).sort((a, b) => Number(b.out_amt) - Number(a.out_amt)).slice(0, 10);
        if (!top.length) return { answer: `Meo~ Trong ${period.label} chưa có phát sinh xuất kho nào ạ.`, action: null };
        const lines = top.map((r, i) => `${i + 1}. **${r.code}** — ${r.name}: Đã xuất **${this._fmtQty(r.out_qty)} ${r.unit_name}** *(Trị giá: **${this._fmtMoney(r.out_amt)}**)*`);
        return { answer: `Meo~ **Top vật tư xuất nhiều nhất ${period.label}:**\n\n${lines.join('\n')}`, action: null };
      }
    }

    // 8. THỐNG KÊ THEO ĐỘI THI CÔNG / NHÀ CUNG CẤP
    if (/(doi nao|bo phan nao|nha cung cap nao|ncc nao|xuat cho doi|mua cua ncc)/.test(norm)) {
      const period = this._getPeriodRange(norm);
      const isSupplier = /(nha cung cap|ncc|mua cua)/.test(norm);
      const vType = isSupplier ? 'PN' : 'PX';
      const vouchers = warehouseDB.getVouchers({ voucher_type: vType, from_date: period.from, to_date: period.to, warehouse_id: activeWarehouseId || null, limit: 500 });
      if (!vouchers.length) {
        return { answer: `Meo~ Trong ${period.label} chưa có chứng từ ${isSupplier ? 'nhập từ Nhà cung cấp' : 'xuất cho Đội thi công'} nào ạ.`, action: null };
      }
      const byPartner = {};
      for (const v of vouchers) {
        const name = v.partner_name || '(Chưa chọn đối tượng)';
        if (!byPartner[name]) byPartner[name] = { name, count: 0, total: 0 };
        byPartner[name].count += 1;
        byPartner[name].total += Number(v.total_amount || 0);
      }
      const ranked = Object.values(byPartner).sort((a, b) => b.total - a.total);
      const lines = ranked.slice(0, 10).map((r, i) => `${i + 1}. **${r.name}**: **${this._fmtMoney(r.total)}** *(${r.count} phiếu)*`);
      return {
        answer: `Meo~ **Thống kê ${isSupplier ? 'nhập hàng theo Nhà cung cấp' : 'xuất vật tư theo Đội / Bộ phận'} (${period.label}):**\n\n${lines.join('\n')}`,
        action: { type: 'OPEN_VOUCHER_LIST', voucher_type: vType, label: `Mở danh sách phiếu ${vType}` },
        autoExecute: false
      };
    }

    // 9. CHỨNG TỪ GẦN ĐÂY / HÔM NAY CÓ MẤY PHIẾU
    if (/(chung tu gan day|xuat kho gan day|phieu gan day|phieu gan nhat|hom nay co may phieu)/.test(norm)) {
      const isToday = /hom nay/.test(norm);
      const period = this._getPeriodRange(norm);
      const vType = /xuat kho/.test(norm) ? 'PX' : (/nhap kho/.test(norm) ? 'PN' : undefined);
      const vouchers = warehouseDB.getVouchers({
        voucher_type: vType,
        from_date: isToday ? period.from : undefined,
        to_date: isToday ? period.to : undefined,
        warehouse_id: activeWarehouseId || null,
        limit: 10
      });
      if (!vouchers.length) {
        return { answer: `Meo~ ${isToday ? 'Hôm nay' : 'Hiện tại'} chưa có chứng từ nào phát sinh ạ.`, action: null };
      }
      const total = vouchers.reduce((s, v) => s + Number(v.total_amount || 0), 0);
      const lines = vouchers.map((v) => `• **${v.voucher_no}** (${v.voucher_date}) — ${v.partner_name || 'Nội bộ'}: **${this._fmtMoney(v.total_amount)}** ${v.note ? `*(${v.note})*` : ''}`);
      return {
        answer: `Meo~ **${vouchers.length} chứng từ ${isToday ? 'hôm nay' : 'gần đây nhất'}** (Tổng: **${this._fmtMoney(total)}**):\n\n${lines.join('\n')}`,
        action: { type: 'OPEN_VOUCHER_LIST', voucher_type: vType || '', label: 'Mở Danh sách Chứng từ' },
        autoExecute: false
      };
    }

    // 10. VẬT TƯ SẮP HẾT / TỔNG TỒN KHO / TRA ĐƠN GIÁ / KIỂM ĐẾM THEO TỪ KHÓA
    if (/(vat tu nao.*sap het|sap het|duoi.*toi thieu|can mua bo sung)/.test(norm)) {
      const master = warehouseDB.getMasterData(activeWarehouseId || null);
      const low = master.products.filter((p) => Number(p.min_stock || 0) > 0 && Number(p.current_stock || 0) < Number(p.min_stock || 0));
      if (!low.length) {
        return { answer: 'Meo~ Tin vui! Hiện tại **không có vật tư nào** dưới mức tồn tối thiểu trong kho ạ! ✅', action: null };
      }
      const list = low.slice(0, 20).map((p) => `• **${p.code}** — ${p.name}: Tồn **${this._fmtQty(p.current_stock)}** / Tối thiểu ${this._fmtQty(p.min_stock)} ${p.base_unit_name || ''}`).join('\n');
      return {
        answer: `Meo~ Hiện có **${low.length} mã vật tư** đang dưới mức tồn tối thiểu:\n\n${list}${low.length > 20 ? `\n*(...và ${low.length - 20} mã khác)*` : ''}`,
        action: { type: 'OPEN_LOW_STOCK', label: 'Mở Báo cáo Vật tư sắp hết' },
        autoExecute: false
      };
    }

    if (/(tong ton kho|tong gia tri ton|kho co bao nhieu ma|thong ke kho|kiem dem toan bo)/.test(norm)) {
      const master = warehouseDB.getMasterData(activeWarehouseId || null);
      const year = new Date().getFullYear();
      const dash = warehouseDB.getDashboardSummary(year, activeWarehouseId || null);
      const groupCounts = {};
      for (const p of master.products) {
        const g = p.group_name || 'Chưa phân nhóm';
        groupCounts[g] = (groupCounts[g] || 0) + 1;
      }
      const grpLines = Object.entries(groupCounts).map(([g, c]) => `• **${g}**: ${c} mã`).join('\n');
      return {
        answer: `Meo~ Quản gia Mimi báo cáo nhanh tức thì:\n• **Tổng số mã vật tư:** **${dash.kpi.total_products} mã**\n• **Tổng giá trị tồn kho:** **${this._fmtMoney(dash.kpi.total_inventory_value)}**\n• **Vật tư dưới tồn tối thiểu:** **${dash.kpi.low_stock_count} mã**\n\n**Phân theo nhóm hàng:**\n${grpLines}`,
        action: null
      };
    }

    if (/(gia.*bao nhieu|don gia|bao gia)/.test(norm)) {
      const master = warehouseDB.getMasterData(activeWarehouseId || null);
      const matches = this._searchProductsLocal(master.products, question);
      if (matches.length) {
        const lines = matches.slice(0, 15).map((p) => `• **${p.code}** — ${p.name}: **${this._fmtMoney(p.default_import_price)}** / ${p.base_unit_name || ''} *(Tồn: ${this._fmtQty(p.current_stock)})*`);
        return {
          answer: `Meo~ Bảng đơn giá nhập hiện tại trong kho (**${matches.length} mã khớp**):\n\n${lines.join('\n')}${matches.length > 15 ? `\n*(...và ${matches.length - 15} mã khác)*` : ''}`,
          action: null
        };
      }
    }

    if (/(co bao nhieu|bao nhieu loai|ton.*con bao nhieu|con bao nhieu|kiem dem|kiem tra ton|tra ton|ton kho)/.test(norm)) {
      const master = warehouseDB.getMasterData(activeWarehouseId || null);
      const matches = this._searchProductsLocal(master.products, question);
      if (matches.length) {
        const totalQty = matches.reduce((s, p) => s + Number(p.current_stock || 0), 0);
        const totalVal = matches.reduce((s, p) => s + Number(p.current_stock || 0) * Number(p.default_import_price || 0), 0);
        const inStockCount = matches.filter((p) => Number(p.current_stock || 0) > 0).length;
        const showList = matches.slice(0, 25).map((p) => `• **${p.code}** | ${p.name}: Tồn **${this._fmtQty(p.current_stock)} ${p.base_unit_name || ''}** *(Đơn giá: ${this._fmtMoney(p.default_import_price)})*`).join('\n');
        const moreNote = matches.length > 25 ? `\n*(...và còn ${matches.length - 25} mã khác — thêm số phi để lọc gọn hơn nhé!)*` : '';
        return {
          answer: `Meo~ Quản gia Mimi kiểm đếm nhanh tức thì trong kho:\n• Tìm thấy chính xác **${matches.length} loại/mã vật tư** *(trong đó ${inStockCount} mã đang còn tồn)*\n• Tổng số lượng tồn: **${this._fmtQty(totalQty)}** | Ước tính giá trị: **${this._fmtMoney(totalVal)}**\n\n${showList}${moreNote}`,
          action: null
        };
      }
    }

    return null;
  }

  async askWarehouseQuestion(warehouseDB, activeWarehouseId, question) {
    const fast = this._tryLocalFastCommand(question, warehouseDB, activeWarehouseId);
    if (fast) return { answer: fast.answer, modelUsed: 'Quản gia Mimi (Tính nhanh offline)', action: fast.action || null, autoExecute: fast.autoExecute !== false };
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

  async parseStockCountFromImages(warehouseDB, activeWarehouseId, { imagePaths = [], imageBase64List = [], textHint = '' } = {}) {
    const cfg = this.loadConfig();
    const master = warehouseDB.getMasterData(activeWarehouseId || null);

    const validPaths = (Array.isArray(imagePaths) ? imagePaths : []).filter((p) => p && fs.existsSync(p));
    const validB64 = (Array.isArray(imageBase64List) ? imageBase64List : []).filter((x) => x && x.data);
    const totalImages = validPaths.length + validB64.length;
    if (totalImages === 0) {
      throw new Error('Vui lòng chọn ít nhất 1 ảnh chụp giấy kiểm kê (hoặc dán ảnh từ Zalo bằng Ctrl+V)!');
    }
    if (totalImages > 8) {
      throw new Error('Mỗi lần quét tối đa 8 ảnh để AI đọc chính xác nhất. Hãy chia thành nhiều đợt quét nhé!');
    }

    const catalogLines = master.products
      .map((p) => `${p.code} | ${p.name} | ${p.base_unit_name || ''} | tồn_sổ:${Number(p.current_stock || 0)}`)
      .join('\n');

    const systemInstruction = [
      'Bạn là chuyên gia OCR đọc chữ viết tay & số kiểm kê kho vật tư ngành cấp nước cho phần mềm NGHIA KWA.',
      'Nhiệm vụ: Đọc TẤT CẢ các dòng vật tư và SỐ LƯỢNG KIỂM ĐẾM THỰC TẾ ghi bằng tay (hoặc đánh máy + viết tay số bên cạnh) trong các ảnh đính kèm, rồi đối chiếu vào đúng MÃ HÀNG (product_code) trong DANH MỤC KHO.',
      'Quy tắc quan trọng:',
      '1. Nhận diện chính xác cả chữ viết tay lẫn số viết tay (kể cả số 0 khi hết hàng, số thập phân như 12.5 hoặc 12,5 -> chuẩn hóa thành 12.5).',
      '2. Nếu trên giấy có số bị gạch bỏ và viết lại số mới bên cạnh -> lấy SỐ MỚI CUỐI CÙNG và ghi chú "đã gạch sửa".',
      '3. Nếu ảnh là bảng in sẵn có cột "Tồn sổ sách" và cột "Thực tế" viết tay -> CHỈ lấy số ở cột viết tay thực tế (nếu người dùng đánh dấu tick ✓ hoặc dấu = thì hiểu là bằng tồn sổ sách).',
      '4. Hiểu từ viết tắt ngành cấp nước: co/cút = Coude, nối = Manchon, tê = Tê/Tee, rắc co = Racco, thu/giảm = Côn/Giảm, đh/đhn = Đồng hồ nước, pvc = uPVC, pe = HDPE, ưu tiên đúng đường kính/phi (21, 27, 34, 42, 49, 60, 90, 114, 168, 220...).',
      '5. KHÔNG tự bịa mã không có trong danh mục. Nếu không chắc mã nào khớp, để product_code là chuỗi rỗng "" và vẫn giữ raw_name + actual_qty.',
      '6. Đánh giá độ tin cậy từng dòng: "HIGH" (rõ nét), "MEDIUM" (hơi mờ hoặc viết tắt), "LOW" (chữ/số khó đọc, cần thủ kho kiểm tra lại).',
      'Trả về DUY NHẤT JSON hợp lệ theo schema:',
      '{',
      '  "items": [',
      '    { "product_code": "VT-...", "raw_name": "chữ/tên ghi trên giấy", "actual_qty": 12, "confidence": "HIGH", "note": "" }',
      '  ]',
      '}'
    ].join('\n');

    const parts = [
      {
        text: `DANH MỤC VẬT TƯ TRONG KHO (Mã | Tên | ĐVT | Tồn sổ):\n${catalogLines}\n\nGHI CHÚ CỦA THỦ KHO (nếu có):\n${String(textHint || '').trim() || '(Không có - hãy đọc trực tiếp từ ảnh kiểm kê)'}`
      }
    ];

    const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
    for (const imgPath of validPaths) {
      const ext = path.extname(imgPath).toLowerCase();
      const mimeType = mimeMap[ext] || 'image/jpeg';
      const b64 = fs.readFileSync(imgPath).toString('base64');
      parts.push({ inlineData: { mimeType, data: b64 } });
    }
    for (const imgObj of validB64) {
      const cleanData = String(imgObj.data).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
      parts.push({ inlineData: { mimeType: imgObj.mimeType || 'image/png', data: cleanData } });
    }

    const { text, modelUsed } = await this._callGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      systemInstruction,
      parts,
      jsonMode: true,
      maxOutputTokens: 4096,
      timeoutMs: 45000
    });

    let parsed;
    try {
      const cleaned = String(text || '').replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      parsed = JSON.parse(cleaned);
    } catch {
      throw new Error('AI đọc ảnh trả về định dạng chưa chuẩn JSON. Hãy thử chụp ảnh rõ nét hơn hoặc chia ít trang hơn nhé!');
    }

    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
    const prodByCode = new Map(master.products.map((p) => [String(p.code).toUpperCase(), p]));
    const prodByNormName = new Map(master.products.map((p) => [norm(p.name), p]));

    const matched = [];
    const unmatched = [];
    for (const it of (Array.isArray(parsed.items) ? parsed.items : [])) {
      const rawQtyStr = String(it.actual_qty ?? '').replace(',', '.').trim();
      const qty = Number(rawQtyStr);
      if (rawQtyStr === '' || !Number.isFinite(qty) || qty < 0) continue;

      const codeKey = String(it.product_code || '').trim().toUpperCase();
      let prod = codeKey ? prodByCode.get(codeKey) : null;
      if (!prod && it.raw_name) {
        prod = prodByNormName.get(norm(it.raw_name)) || null;
      }

      const conf = ['HIGH', 'MEDIUM', 'LOW'].includes(String(it.confidence || '').toUpperCase())
        ? String(it.confidence).toUpperCase()
        : 'MEDIUM';

      if (prod) {
        matched.push({
          product_id: Number(prod.id),
          code: prod.code,
          name: prod.name,
          unit_name: prod.base_unit_name || '',
          book_qty: Number(prod.current_stock || 0),
          actual_qty: qty,
          raw_name: String(it.raw_name || prod.name).trim(),
          confidence: conf,
          note: String(it.note || '').trim()
        });
      } else {
        unmatched.push({
          raw_name: String(it.raw_name || '(Không rõ tên)').trim(),
          actual_qty: qty,
          confidence: conf,
          note: String(it.note || '').trim()
        });
      }
    }

    return {
      modelUsed,
      imageCount: totalImages,
      matched,
      unmatched
    };
  }

  async analyzeExcelColumns({ sheetName = 'Sheet1', columns = [] } = {}) {
    const cfg = this.loadConfig();
    if (!cfg || !cfg.apiKey) {
      return { used: false, reason: 'Chưa cấu hình Gemini API Key' };
    }
    if (!Array.isArray(columns) || columns.length === 0) {
      return { used: false, reason: 'Không có cột dữ liệu để phân tích' };
    }

    const systemInstruction = `Bạn là chuyên gia phân tích file Excel kho vật tư ngành cấp nước (Việt Nam).
Nhiệm vụ: Ánh xạ từng cột Excel sang đúng mã trường của phần mềm kho NGHIA KWA dựa trên tên tiêu đề và 3 giá trị mẫu.
Các mã trường hợp lệ duy nhất:
- "stt": Số thứ tự dòng
- "code": Mã hàng / Mã vật tư / Mã SKU
- "name": Tên hàng hóa / Tên vật tư / Mô tả sản phẩm
- "unit": Đơn vị tính (Cái, Bộ, Cuộn, Cây, Mét, Kg...)
- "group": Nhóm hàng hóa / Loại vật tư
- "min": Tồn kho tối thiểu (Min)
- "max": Tồn kho tối đa (Max)
- "importPrice": Đơn giá nhập / Đơn giá vốn của 1 đơn vị
- "newImportPrice": Đơn giá mới nhập
- "exportPrice": Đơn giá bán (chưa thuế)
- "exportPriceVat": Đơn giá bán (đã có thuế GTGT/VAT)
- "openQty": Số lượng tồn đầu kỳ
- "openAmt": Giá trị (thành tiền) tồn đầu kỳ
- "inQty": Số lượng nhập trong kỳ
- "inAmt": Giá trị (thành tiền) nhập trong kỳ
- "outQty": Số lượng xuất trong kỳ
- "outAmt": Giá trị (thành tiền) xuất trong kỳ
- "closeQty": Số lượng tồn cuối kỳ / Tồn kho sổ sách
- "closeAmt": Giá trị (thành tiền) tồn cuối kỳ
- "actualQty": Số lượng thực tế còn lại / Kiểm kê thực tế
- "actualAmt": Giá trị vật tư thực tế còn lại trong kho
- "note": Ghi chú / Quy cách / Xuất xứ / Hãng SX / Thông tin phụ khác muốn lưu kèm vật tư
- "ignore": Cột không liên quan hoặc trống

QUAN TRỌNG:
- Phân biệt rõ "Giá trị nhập/xuất/cuối/thực tế" (tổng tiền -> inAmt/outAmt/closeAmt/actualAmt) với "Đơn giá" (giá 1 đơn vị -> importPrice/exportPrice).
- Mỗi mã trường chính (trừ "note" và "ignore") chỉ nên gán cho tối đa 1 cột phù hợp nhất.
- Trả về DUY NHẤT JSON chuẩn:
{"fileType": "Mô tả ngắn loại file bằng tiếng Việt (VD: Báo cáo Nhập Xuất Tồn)", "mappings": {"0": "stt", "1": "code", ...}}`;

    const payloadText = JSON.stringify({ sheetName, columns }, null, 0);
    const { text, modelUsed } = await this._callGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      systemInstruction,
      parts: [{ text: `Phân tích các cột Excel sau và trả về JSON ánh xạ:
${payloadText}` }],
      jsonMode: true,
    });

    const cleaned = String(text || '').replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    return {
      used: true,
      modelUsed,
      fileType: String(parsed.fileType || '').trim(),
      mappings: parsed.mappings && typeof parsed.mappings === 'object' ? parsed.mappings : {},
    };
  }
}

module.exports = AiAssistantService;
