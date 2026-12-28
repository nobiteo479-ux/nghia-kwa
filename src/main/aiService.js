const fs = require('fs');
const path = require('path');

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

class AiAssistantService {
  constructor(configPath, safeStorage) {
    this.configPath = configPath;
    this.safeStorage = safeStorage;
    this._discoveredCache = { key: '', models: [], ts: 0 };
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
        .filter((name) => name.startsWith('gemini-') && !blocked.test(name));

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
        if (isFlash && !isLite) tier = 3000;
        else if (isFlash && isLite) tier = 2500;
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
    if (!reqModel || reqModel === 'auto') {
      const discovered = await this._discoverAvailableModels(key);
      candidates = [...discovered.slice(0, 6), 'gemini-3.8-flash', 'gemini-2.5-flash'];
    } else {
      candidates = [reqModel, 'gemini-3.8-flash'];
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
          temperature: jsonMode ? 0.1 : 0.35,
          ...(jsonMode ? { responseMimeType: 'application/json' } : {})
        }
      };
      if (systemInstruction) {
        body.systemInstruction = { parts: [{ text: systemInstruction }] };
      }

      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 25000);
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
          lastErr = new Error('Kết nối tới Gemini quá chậm (quá 25 giây). Vui lòng thử lại sau ít giây.');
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
        return { text, modelUsed: m };
      }

      const errText = await res.text();
      if (res.status === 503) {
        lastErr = new Error('Máy chủ Gemini đang tạm quá tải (503). Đã thử các model dự phòng nhưng đều đang bận, bạn đợi 5-10 giây rồi bấm lại nhé!');
      } else if (res.status === 429) {
        lastErr = new Error('Tạm hết lượt gọi miễn phí trong phút này (429). Bạn đợi khoảng 30 giây rồi hỏi lại Quản gia Mimi nhé!');
      } else {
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
    const recentVouchers = warehouseDB.getVouchers({ warehouse_id: activeWarehouseId || null, limit: 25 });

    const lowStock = nxtMonth.filter((r) => Number(r.min_stock) > 0 && Number(r.close_qty) < Number(r.min_stock)).slice(0, 25);
    const overStock = nxtMonth.filter((r) => Number(r.max_stock) > 0 && Number(r.close_qty) > Number(r.max_stock)).slice(0, 20);
    const activeItems = nxtMonth.filter((r) => Number(r.in_qty) !== 0 || Number(r.out_qty) !== 0 || Number(r.close_qty) !== 0);
    const slowMoving = nxtMonth
      .filter((r) => Number(r.close_qty) > 0 && Number(r.out_qty) === 0)
      .sort((a, b) => Number(b.close_amt || 0) - Number(a.close_amt || 0))
      .slice(0, 20);

    // Tìm thêm vật tư có tên/mã liên quan trực tiếp đến câu hỏi (lọc từ hỏi thừa, ưu tiên khớp đủ từ khóa)
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
    const stopWords = new Set(['co', 'bao', 'nhieu', 'loai', 'trong', 'kho', 'con', 'khong', 'nao', 'nhung', 'cac', 'la', 'gi', 'cua', 'cho', 'xem', 'liet', 'ke', 'tim', 'kiem', 'ton', 'vat', 'tu', 'hang', 'hoa', 'ma', 'hien', 'tai', 'nay', 'thang', 'nam', 'nay', 'toi', 'anh', 'chi', 'em', 'mimi', 'hoi', 'biet', 'voi', 'duoc', 'hay', 'can', 'mua', 'xuat', 'nhap']);
    const rawTokens = norm(question).replace(/([a-z])(\d)/g, '$1 $2').split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
    const qTokens = rawTokens.filter((t) => !stopWords.has(t));
    const scoredProducts = qTokens.length
      ? master.products
          .map((p) => {
            const hay = norm(`${p.code} ${p.name} ${p.group_name || ''}`);
            const hits = qTokens.filter((t) => hay.includes(t)).length;
            return { p, hits };
          })
          .filter((x) => x.hits > 0)
          .sort((a, b) => b.hits - a.hits)
      : [];
    const exactAll = qTokens.length > 1 ? scoredProducts.filter((x) => x.hits === qTokens.length) : [];
    const matchedAll = exactAll.length > 0 ? exactAll : scoredProducts;
    const matchedProducts = matchedAll.slice(0, 120).map((x) => x.p);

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
      vat_tu_duoi_toi_thieu: lowStock.map((r) => ({ ma: r.code, ten: r.name, dvt: r.unit_name, ton: r.close_qty, min: r.min_stock, max: r.max_stock })),
      vat_tu_vuot_toi_da: overStock.map((r) => ({ ma: r.code, ten: r.name, dvt: r.unit_name, ton: r.close_qty, max: r.max_stock })),
      phat_sinh_thang_nay: activeItems.slice(0, 40).map((r) => ({ ma: r.code, ten: r.name, dvt: r.unit_name, ton_dau: r.open_qty, nhap: r.in_qty, xuat: r.out_qty, ton_cuoi: r.close_qty, gia_tri_ton: r.close_amt })),
      vat_tu_ton_khong_xuat_thang_nay: slowMoving.map((r) => ({ ma: r.code, ten: r.name, dvt: r.unit_name, ton: r.close_qty, gia_tri: r.close_amt })),
      chung_tu_gan_day: recentVouchers.map((v) => ({ so_phieu: v.voucher_no, loai: v.voucher_type, ngay: v.voucher_date, doi_tuong: v.partner_name || '', dien_giai: v.note || '', tong_tien: v.total_amount })),
      thong_ke_theo_nhom: Object.values(groupMap),
      tong_so_ma_khop_tu_khoa: matchedAll.length,
      vat_tu_khop_tu_khoa_cau_hoi: matchedProducts.map((p) => ({ ma: p.code, ten: p.name, nhom: p.group_name || '', dvt: p.base_unit_name, gia_nhap: p.default_import_price, ton_hien_tai: p.current_stock }))
    });
  }

  async askWarehouseQuestion(warehouseDB, activeWarehouseId, question) {
    const cfg = this.loadConfig();
    const ctx = this._buildWarehouseContext(warehouseDB, activeWarehouseId, question);
    const systemInstruction = [
      'Bạn là Quản gia Mimi — chú mèo thủ kho thông minh mặc vest, Trợ lý Kho AI của phần mềm NGHIA KWA (chuyên quản lý kho vật tư cấp nước). Xưng em hoặc Quản gia Mimi một cách thân thiện, lễ phép, chuyên nghiệp.',
      'Trả lời hoàn toàn bằng tiếng Việt rõ ràng, súc tích, thực tế cho thủ kho và quản lý.',
      'CHỈ sử dụng con số từ dữ liệu kho JSON được cung cấp; không bịa đặt số liệu. Nếu kho chưa có phát sinh, nói rõ là chưa có.',
      'Định dạng số tiền kiểu Việt Nam (VD: 1.250.000 đ) và trình bày gạch đầu dòng gọn gàng.'
    ].join('\n');

    const { text, modelUsed } = await this._callGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      systemInstruction,
      parts: [
        { text: `DỮ LIỆU KHO THỰC TẾ:\n${ctx}\n\nCÂU HỎI CỦA NGƯỜI DÙNG:\n${question}` }
      ]
    });
    return { answer: text.trim(), modelUsed };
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
      'Lưu ý: ưu tiên ghép đúng quy cách kích thước (VD: PVC 90 khác PE 90, Coude khác Ống). Không tự bịa mã không có trong danh mục.'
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
