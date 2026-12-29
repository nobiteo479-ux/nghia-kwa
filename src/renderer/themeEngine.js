/* ==========================================================================
   NGHIA KWA — Theme Engine, Vietnamese Solar/Lunar Calendar,
   Synchronized Mimi Seasonal Outfits & Employee Avatar Manager
   ========================================================================== */
(function () {
  // ===== 1. BỘ CHUYỂN ĐỔI LỊCH DƯƠNG -> ÂM LỊCH VIỆT NAM (UTC+7, 100% OFFLINE) =====
  const PI = Math.PI;
  function INT(d) { return Math.floor(d); }
  function jdFromDate(dd, mm, yy) {
    const a = INT((14 - mm) / 12);
    const y = yy + 4800 - a;
    const m = mm + 12 * a - 3;
    let jd = dd + INT((153 * m + 2) / 5) + 365 * y + INT(y / 4) - INT(y / 100) + INT(y / 400) - 32045;
    if (jd < 2299161) {
      jd = dd + INT((153 * m + 2) / 5) + 365 * y + INT(y / 4) - 32083;
    }
    return jd;
  }
  function getNewMoonDay(k, timeZone) {
    const T = k / 1236.85;
    const T2 = T * T;
    const T3 = T2 * T;
    const dr = PI / 180;
    let Jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
    Jd1 = Jd1 + 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
    const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
    const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
    const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
    let C1 = (0.1734 - 0.000393 * T) * Math.sin(M * dr) + 0.0021 * Math.sin(2 * dr * M);
    C1 = C1 - 0.4068 * Math.sin(Mpr * dr) + 0.0161 * Math.sin(dr * 2 * Mpr);
    C1 = C1 - 0.0004 * Math.sin(dr * 3 * Mpr);
    C1 = C1 + 0.0104 * Math.sin(dr * 2 * F) - 0.0051 * Math.sin(dr * (M + Mpr));
    C1 = C1 - 0.0074 * Math.sin(dr * (M - Mpr)) + 0.0004 * Math.sin(dr * (2 * F + M));
    C1 = C1 - 0.0004 * Math.sin(dr * (2 * F - M)) - 0.0006 * Math.sin(dr * (2 * F + Mpr));
    C1 = C1 + 0.0010 * Math.sin(dr * (2 * F - Mpr)) + 0.0005 * Math.sin(dr * (2 * Mpr + M));
    const deltat = (T < -11)
      ? 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3
      : -0.000278 + 0.000265 * T + 0.000262 * T2;
    return INT(Jd1 + C1 - deltat + 0.5 + timeZone / 24);
  }
  function getSunLongitude(jdn, timeZone) {
    const T = (jdn - 2451545.5 - timeZone / 24) / 36525;
    const T2 = T * T;
    const dr = PI / 180;
    const M = 357.52910 + 35999.05030 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
    const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
    let DL = (1.914600 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
    DL = DL + (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) + 0.000290 * Math.sin(dr * 3 * M);
    let L = (L0 + DL) * dr;
    L = L - PI * 2 * INT(L / (PI * 2));
    return INT((L / PI) * 6);
  }
  function getLunarMonth11(yy, timeZone) {
    const off = jdFromDate(31, 12, yy) - 2415021;
    const k = INT(off / 29.530588853);
    let nm = getNewMoonDay(k, timeZone);
    const sunLong = getSunLongitude(nm, timeZone);
    if (sunLong >= 9) nm = getNewMoonDay(k - 1, timeZone);
    return nm;
  }
  function getLeapMonthOffset(a11, timeZone) {
    const k = INT((a11 - 2415021.076998695) / 29.530588853 + 0.5);
    let last = 0;
    let i = 1;
    let arc = getSunLongitude(getNewMoonDay(k + i, timeZone), timeZone);
    do {
      last = arc;
      i++;
      arc = getSunLongitude(getNewMoonDay(k + i, timeZone), timeZone);
    } while (arc !== last && i < 14);
    return i - 1;
  }
  function solarToLunarVN(dd, mm, yy) {
    const timeZone = 7;
    const dayNumber = jdFromDate(dd, mm, yy);
    const k = INT((dayNumber - 2415021.076998695) / 29.530588853);
    let monthStart = getNewMoonDay(k + 1, timeZone);
    if (monthStart > dayNumber) monthStart = getNewMoonDay(k, timeZone);
    let a11 = getLunarMonth11(yy, timeZone);
    let b11 = a11;
    let lunarYear;
    if (a11 >= monthStart) {
      lunarYear = yy;
      a11 = getLunarMonth11(yy - 1, timeZone);
    } else {
      lunarYear = yy + 1;
      b11 = getLunarMonth11(yy + 1, timeZone);
    }
    const lunarDay = dayNumber - monthStart + 1;
    const diff = INT((monthStart - a11) / 29);
    let lunarLeap = 0;
    let lunarMonth = diff + 11;
    if (b11 - a11 > 365) {
      const leapMonthDiff = getLeapMonthOffset(a11, timeZone);
      if (diff >= leapMonthDiff) {
        lunarMonth = diff + 10;
        if (diff === leapMonthDiff) lunarLeap = 1;
      }
    }
    if (lunarMonth > 12) lunarMonth -= 12;
    if (lunarMonth >= 11 && diff < 4) lunarYear -= 1;
    return { day: lunarDay, month: lunarMonth, year: lunarYear, leap: lunarLeap };
  }

  // ===== 2. DANH MỤC GIAO DIỆN HIỆN ĐẠI & NGÀY LỄ / MÙA VIỆT NAM =====
  const THEMES = {
    default: {
      id: 'default', name: 'Mặc định NGHIA KWA', badge: 'Chuẩn Doanh nghiệp',
      swatch: ['#0072bc', '#00548f', '#f4f6f9'],
      mimiOutfit: 'default', particles: null,
      desc: 'Xanh dương chuyên nghiệp, sáng rõ, dễ nhìn cả ngày'
    },
    tet: {
      id: 'tet', name: 'Tết Nguyên Đán', badge: 'Tết Cổ Truyền',
      swatch: ['#b91c1c', '#f59e0b', '#fffbeb'],
      mimiOutfit: 'tet', particles: ['🌸', '🌼', '🧧', '✨'],
      desc: 'Đỏ son – vàng mai tài lộc rực rỡ đón Xuân mới'
    },
    spring: {
      id: 'spring', name: 'Mùa Xuân Việt Nam', badge: 'Xuân Tươi Mát',
      swatch: ['#0f766e', '#ec4899', '#f0fdfa'],
      mimiOutfit: 'spring', particles: ['🌸', '🍃', '✨'],
      desc: 'Xanh ngọc dịu mắt điểm sắc hoa đào mùa Xuân'
    },
    summer: {
      id: 'summer', name: 'Mùa Hè Năng Động', badge: 'Hè Rực Rỡ',
      swatch: ['#0284c7', '#f59e0b', '#f0f9ff'],
      mimiOutfit: 'summer', particles: ['☀️', '💧', '✨'],
      desc: 'Xanh biển trong lành kết hợp nắng vàng năng lượng'
    },
    autumn: {
      id: 'autumn', name: 'Mùa Thu Hà Nội', badge: 'Thu Dịu Nhẹ',
      swatch: ['#b45309', '#d97706', '#fffbeb'],
      mimiOutfit: 'autumn', particles: ['🍂', '🍁', '✨'],
      desc: 'Tông hổ phách ấm áp, lá vàng rơi nhẹ nhàng'
    },
    winter: {
      id: 'winter', name: 'Mùa Đông Thanh Lịch', badge: 'Đông Ấm Áp',
      swatch: ['#1e3a8a', '#38bdf8', '#f1f5f9'],
      mimiOutfit: 'winter', particles: ['❄️', '✨'],
      desc: 'Xanh lam trầm tĩnh, thanh thoát, mát mắt'
    },
    midautumn: {
      id: 'midautumn', name: 'Tết Trung Thu', badge: 'Đêm Trăng Rằm',
      swatch: ['#4338ca', '#f59e0b', '#eef2ff'],
      mimiOutfit: 'midautumn', particles: ['🏮', '🌕', '⭐'],
      desc: 'Chàm đêm trăng vàng và ánh đèn ông sao ấm cúng'
    },
    christmas: {
      id: 'christmas', name: 'Giáng Sinh Noel', badge: 'Mùa Noel',
      swatch: ['#166534', '#dc2626', '#f0fdf4'],
      mimiOutfit: 'noel', particles: ['❄️', '🎄', '⭐'],
      desc: 'Xanh thông Giáng Sinh hòa cùng sắc đỏ ấm áp'
    },
    national: {
      id: 'national', name: 'Đại Lễ Việt Nam', badge: '30/4 · 2/9 · 10/3',
      swatch: ['#991b1b', '#eab308', '#fef2f2'],
      mimiOutfit: 'national', particles: ['⭐', '🇻🇳', '✨'],
      desc: 'Trang trọng hào hùng sắc cờ đỏ sao vàng'
    },
    dark_pro: {
      id: 'dark_pro', name: 'Tối Hiện Đại (Pro)', badge: 'Chống mỏi mắt',
      swatch: ['#0f172a', '#38bdf8', '#1e293b'],
      mimiOutfit: 'default', particles: null,
      desc: 'Giao diện tối sang trọng, dịu mắt khi làm việc buổi tối'
    }
  };

  function detectVnAutoContext(dateObj = new Date()) {
    const d = dateObj.getDate();
    const m = dateObj.getMonth() + 1;
    const y = dateObj.getFullYear();
    const lunar = solarToLunarVN(d, m, y);
    const ld = lunar.day;
    const lm = lunar.month;
    const lunarLabel = `${ld}/${lm} ÂL`;
    const solarLabel = `${d}/${m}/${y}`;

    // 1. Ưu tiên Ngày lễ Âm lịch & Dương lịch Việt Nam
    if ((lm === 12 && ld >= 26) || (lm === 1 && ld <= 10)) {
      return {
        themeId: 'tet', holidayName: 'Tết Nguyên Đán', badge: '🧧 Tết',
        mimiOutfit: 'tet', sprite: 'tet', fx: '🧧', lunar, lunarLabel, solarLabel,
        wishes: [
          'Chúc Mừng Năm Mới! Tiền vô như nước, vật tư xuất đều, kiểm kê chuẩn 100%, vạn sự như ý! 🧧🌸',
          'Chúc Mừng Năm Mới! An khang thịnh vượng — kho luôn đủ đầy tài lộc! 🧧🌸',
          'Xuân sang phát tài! Quản gia Mimi chúc Xí nghiệp năm mới vạn sự như ý! 🎆'
        ]
      };
    }
    if ((m === 12 && d >= 31) || (m === 1 && d <= 2)) {
      return {
        themeId: 'tet', holidayName: 'Tết Dương Lịch', badge: '🎆 Năm mới',
        mimiOutfit: 'tet', sprite: 'tet', fx: '🎆', lunar, lunarLabel, solarLabel,
        wishes: ['Chúc Mừng Năm Mới! Chúc bạn một năm làm việc thật suôn sẻ và thành công! 🎆✨']
      };
    }
    if (lm === 3 && ld >= 8 && ld <= 10) {
      return {
        themeId: 'national', holidayName: 'Giỗ Tổ Hùng Vương 10/3 ÂL', badge: '🇻🇳 10/3 ÂL',
        mimiOutfit: 'national', sprite: 'national', fx: '⭐', lunar, lunarLabel, solarLabel,
        wishes: ['Mừng Đại lễ Việt Nam! Chúc bạn và gia đình nghỉ lễ thật vui, nạp đầy năng lượng! 🇻🇳⭐',
          'Kính nhớ cội nguồn — Chúc ngày Giỗ Tổ Hùng Vương thật nhiều sức khỏe! 🇻🇳']
      };
    }
    if (lm === 8 && ld >= 11 && ld <= 16) {
      return {
        themeId: 'midautumn', holidayName: 'Tết Trung Thu 15/8 ÂL', badge: '🏮 Trung Thu',
        mimiOutfit: 'midautumn', sprite: 'midautumn', fx: '🏮', lunar, lunarLabel, solarLabel,
        wishes: ['Trung Thu rước đèn ông sao, ăn bánh nướng uống trà — chúc bạn đoàn viên ấm áp! 🏮🌕',
          'Chúc Tết Trung Thu ấm áp, đoàn viên — Quản gia Mimi rước đèn canh kho đây! 🏮🌕']
      };
    }
    if (m === 3 && d >= 7 && d <= 8) {
      return {
        themeId: 'spring', holidayName: 'Quốc tế Phụ nữ 8/3', badge: '💐 8/3',
        mimiOutfit: 'spring', sprite: 'idle', fx: '💐', lunar, lunarLabel, solarLabel,
        wishes: ['Chúc các chị em luôn xinh tươi rạng rỡ, công việc nhẹ nhàng, lúc nào cũng vui như hội! 💐✨',
          'Chúc mừng Ngày Quốc tế Phụ nữ 8/3 luôn xinh đẹp, rạng rỡ và hạnh phúc! 💐🌸']
      };
    }
    if ((m === 4 && d >= 29) || (m === 5 && d <= 2)) {
      return {
        themeId: 'national', holidayName: 'Lễ 30/4 – 1/5', badge: '🇻🇳 30/4–1/5',
        mimiOutfit: 'national', sprite: 'national', fx: '⭐', lunar, lunarLabel, solarLabel,
        wishes: ['Mừng Đại lễ Việt Nam! Chúc bạn và gia đình nghỉ lễ thật vui, nạp đầy năng lượng! 🇻🇳⭐',
          'Chào mừng Đại lễ 30/4 – 1/5! Chúc kỳ nghỉ lễ thật vui vẻ và bình an! 🇻🇳✨']
      };
    }
    if ((m === 8 && d >= 31) || (m === 9 && d <= 3)) {
      return {
        themeId: 'national', holidayName: 'Quốc Khánh 2/9', badge: '🇻🇳 2/9',
        mimiOutfit: 'national', sprite: 'national', fx: '⭐', lunar, lunarLabel, solarLabel,
        wishes: ['Mừng Đại lễ Việt Nam! Chúc bạn và gia đình nghỉ lễ thật vui, nạp đầy năng lượng! 🇻🇳⭐',
          'Chào mừng Quốc Khánh 2/9! Tự hào Việt Nam — Quản gia Mimi luôn sẵn sàng trực kho! 🇻🇳']
      };
    }
    if (m === 10 && d >= 19 && d <= 20) {
      return {
        themeId: 'autumn', holidayName: 'Phụ nữ Việt Nam 20/10', badge: '🌷 20/10',
        mimiOutfit: 'autumn', sprite: 'idle', fx: '🌷', lunar, lunarLabel, solarLabel,
        wishes: ['Chúc các chị em luôn xinh tươi rạng rỡ, công việc nhẹ nhàng, lúc nào cũng vui như hội! 💐✨',
          'Chúc mừng Ngày Phụ nữ Việt Nam 20/10 thật nhiều niềm vui và yêu thương! 🌷✨']
      };
    }
    if (m === 11 && d >= 19 && d <= 20) {
      return {
        themeId: 'autumn', holidayName: 'Nhà giáo Việt Nam 20/11', badge: '💐 20/11',
        mimiOutfit: 'autumn', sprite: 'idle', fx: '💐', lunar, lunarLabel, solarLabel,
        wishes: ['Chào mừng Ngày Nhà giáo Việt Nam 20/11 tràn đầy tri ân! 💐✨']
      };
    }
    if (m === 12 && d >= 20 && d <= 26) {
      return {
        themeId: 'christmas', holidayName: 'Giáng Sinh Noel', badge: '🎄 Noel',
        mimiOutfit: 'noel', sprite: 'noel', fx: '❄️', lunar, lunarLabel, solarLabel,
        wishes: ['Merry Christmas! Mimi hóa ông già Noel phát quà may mắn cho cả Xí nghiệp đây! 🎄❄️',
          'Giáng Sinh an lành! Merry Christmas — Quản gia Mimi tặng bạn thật nhiều niềm vui! 🎄❄️']
      };
    }

    // 2. Theo 4 mùa Việt Nam (theo Âm lịch)
    if (lm >= 1 && lm <= 3) {
      return {
        themeId: 'spring', holidayName: 'Mùa Xuân Việt Nam', badge: '🌸 Mùa Xuân',
        mimiOutfit: 'spring', sprite: 'idle', fx: '🌸', lunar, lunarLabel, solarLabel,
        wishes: ['Mùa Xuân dịu nhẹ — Quản gia Mimi chúc bạn một ngày làm việc thật nhiều cảm hứng! 🌸']
      };
    }
    if (lm >= 4 && lm <= 6) {
      return {
        themeId: 'summer', holidayName: 'Mùa Hè Việt Nam', badge: '☀️ Mùa Hè',
        mimiOutfit: 'summer', sprite: 'idle', fx: '☀️', lunar, lunarLabel, solarLabel,
        wishes: ['Nắng Hè rực rỡ — nhớ uống đủ nước khi làm việc nha! ☀️💧']
      };
    }
    if (lm >= 7 && lm <= 9) {
      return {
        themeId: 'autumn', holidayName: 'Mùa Thu Việt Nam', badge: '🍂 Mùa Thu',
        mimiOutfit: 'autumn', sprite: 'idle', fx: '🍂', lunar, lunarLabel, solarLabel,
        wishes: ['Mùa Thu mát mẻ — Quản gia Mimi trực kho cùng bạn đây ạ! 🍂✨']
      };
    }
    return {
      themeId: 'winter', holidayName: 'Mùa Đông Việt Nam', badge: '❄️ Mùa Đông',
      mimiOutfit: 'winter', sprite: 'idle', fx: '❄️', lunar, lunarLabel, solarLabel,
      wishes: ['Tiết trời cuối năm se lạnh — Quản gia Mimi luôn sẵn sàng hỗ trợ sổ kho! ❄️🐱']
    };
  }

  // ===== 3. PHỤ KIỆN TRANG PHỤC SVG ĐỒNG BỘ CHO MỌI CỬ CHỈ CỦA MÈO MIMI =====
  const MIMI_OUTFIT_SVGS = {
    default: '',
    tet: `<svg viewBox="0 0 120 120" class="mimi-outfit-svg" aria-hidden="true">
      <g class="outfit-hat">
        <ellipse cx="60" cy="24" rx="22" ry="7" fill="#dc2626" stroke="#fbbf24" stroke-width="2"/>
        <path d="M40 24 Q60 8 80 24 Z" fill="#b91c1c" stroke="#fbbf24" stroke-width="1.8"/>
        <circle cx="60" cy="18" r="4" fill="#fde047"/>
      </g>
      <g class="outfit-neck">
        <path d="M38 74 Q60 84 82 74 L78 82 Q60 91 42 82 Z" fill="#dc2626" stroke="#fde047" stroke-width="1.5"/>
        <rect x="86" y="64" width="16" height="22" rx="3" fill="#ef4444" stroke="#fde047" stroke-width="1.5" transform="rotate(12 94 75)"/>
        <circle cx="94" cy="75" r="3" fill="#fde047"/>
      </g>
    </svg>`,
    spring: `<svg viewBox="0 0 120 120" class="mimi-outfit-svg" aria-hidden="true">
      <g class="outfit-hat">
        <path d="M36 27 Q60 15 84 27" fill="none" stroke="#16a34a" stroke-width="3" stroke-linecap="round"/>
        <circle cx="44" cy="23" r="5" fill="#f472b6"/><circle cx="44" cy="23" r="1.8" fill="#fef08a"/>
        <circle cx="60" cy="19" r="5.5" fill="#fb7185"/><circle cx="60" cy="19" r="2" fill="#fef08a"/>
        <circle cx="76" cy="23" r="5" fill="#f472b6"/><circle cx="76" cy="23" r="1.8" fill="#fef08a"/>
      </g>
      <g class="outfit-neck">
        <path d="M40 76 Q60 84 80 76" fill="none" stroke="#ec4899" stroke-width="4" stroke-linecap="round"/>
        <circle cx="60" cy="82" r="4" fill="#fde047" stroke="#ec4899" stroke-width="1.2"/>
      </g>
    </svg>`,
    summer: `<svg viewBox="0 0 120 120" class="mimi-outfit-svg" aria-hidden="true">
      <g class="outfit-hat">
        <ellipse cx="60" cy="23" rx="28" ry="6" fill="#fcd34d" stroke="#d97706" stroke-width="1.5"/>
        <path d="M42 22 Q60 6 78 22 Z" fill="#fde68a" stroke="#d97706" stroke-width="1.5"/>
        <path d="M42 21 Q60 25 78 21" fill="none" stroke="#0284c7" stroke-width="3.5"/>
      </g>
      <g class="outfit-glasses">
        <rect x="38" y="42" width="18" height="11" rx="4" fill="#0f172a" fill-opacity="0.82" stroke="#38bdf8" stroke-width="1.6"/>
        <rect x="64" y="42" width="18" height="11" rx="4" fill="#0f172a" fill-opacity="0.82" stroke="#38bdf8" stroke-width="1.6"/>
        <line x1="56" y1="47" x2="64" y2="47" stroke="#38bdf8" stroke-width="2"/>
      </g>
    </svg>`,
    autumn: `<svg viewBox="0 0 120 120" class="mimi-outfit-svg" aria-hidden="true">
      <g class="outfit-hat">
        <path d="M42 24 Q60 11 78 24 Q60 28 42 24 Z" fill="#b45309" stroke="#fde68a" stroke-width="1.4"/>
        <circle cx="77" cy="21" r="4" fill="#f59e0b"/>
      </g>
      <g class="outfit-neck">
        <path d="M37 74 Q60 85 83 74 L80 83 Q60 93 40 83 Z" fill="#d97706" stroke="#fef3c7" stroke-width="1.2"/>
        <path d="M70 80 L76 96 L66 95 Z" fill="#b45309"/>
      </g>
    </svg>`,
    winter: `<svg viewBox="0 0 120 120" class="mimi-outfit-svg" aria-hidden="true">
      <g class="outfit-hat">
        <path d="M40 26 Q60 7 80 26 Z" fill="#1d4ed8" stroke="#e0f2fe" stroke-width="1.6"/>
        <rect x="38" y="23" width="44" height="6" rx="3" fill="#e0f2fe"/>
        <circle cx="60" cy="11" r="5" fill="#ffffff" stroke="#93c5fd" stroke-width="1.2"/>
      </g>
      <g class="outfit-neck">
        <path d="M37 74 Q60 85 83 74 L80 83 Q60 93 40 83 Z" fill="#2563eb" stroke="#e0f2fe" stroke-width="1.4"/>
        <path d="M68 81 L74 97 L64 96 Z" fill="#1d4ed8"/>
      </g>
    </svg>`,
    midautumn: `<svg viewBox="0 0 120 120" class="mimi-outfit-svg" aria-hidden="true">
      <g class="outfit-hat">
        <circle cx="94" cy="30" r="10" fill="#fde047" stroke="#f59e0b" stroke-width="1.6"/>
        <polygon points="94,22 96,28 102,28 97,32 99,38 94,34 89,38 91,32 86,28 92,28" fill="#dc2626"/>
        <line x1="94" y1="40" x2="94" y2="54" stroke="#f59e0b" stroke-width="1.6"/>
      </g>
      <g class="outfit-neck">
        <path d="M40 75 Q60 85 80 75 L77 83 Q60 91 43 83 Z" fill="#4338ca" stroke="#fde047" stroke-width="1.4"/>
        <circle cx="60" cy="83" r="3.5" fill="#fde047"/>
      </g>
    </svg>`,
    noel: `<svg viewBox="0 0 120 120" class="mimi-outfit-svg" aria-hidden="true">
      <g class="outfit-hat">
        <path d="M38 26 Q56 4 84 22 L76 27 Z" fill="#dc2626"/>
        <rect x="36" y="23" width="44" height="7" rx="3.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>
        <circle cx="85" cy="21" r="5.5" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>
      </g>
      <g class="outfit-neck">
        <path d="M37 74 Q60 85 83 74 L80 83 Q60 93 40 83 Z" fill="#dc2626" stroke="#ffffff" stroke-width="1.4"/>
        <path d="M68 80 L75 96 L65 96 Z" fill="#16a34a"/>
      </g>
    </svg>`,
    national: `<svg viewBox="0 0 120 120" class="mimi-outfit-svg" aria-hidden="true">
      <g class="outfit-hat">
        <path d="M38 25 Q60 17 82 25 L80 32 Q60 25 40 32 Z" fill="#dc2626"/>
        <polygon points="60,20 61.8,24.5 66.5,24.5 62.7,27.2 64.1,31.5 60,28.8 55.9,31.5 57.3,27.2 53.5,24.5 58.2,24.5" fill="#fde047"/>
      </g>
      <g class="outfit-neck">
        <path d="M40 75 Q60 84 80 75 L77 83 Q60 91 43 83 Z" fill="#dc2626" stroke="#fde047" stroke-width="1.4"/>
      </g>
    </svg>`
  };

  // ===== 4. BỘ 12 ICON AVATAR CHỦ ĐỀ KẾ TOÁN / THỦ KHO / CẤP NƯỚC =====
  const ACCOUNTING_AVATARS = [
    { id: 'acc_female', label: 'Nữ Kế toán', bg: '#fce7f3', fg: '#be185d', svg: '<circle cx="32" cy="24" r="10" fill="#be185d"/><path d="M16 52 C16 40 48 40 48 52" fill="#db2777"/><rect x="40" y="36" width="12" height="14" rx="2" fill="#fff" stroke="#be185d" stroke-width="2"/><line x1="43" y1="41" x2="49" y2="41" stroke="#be185d" stroke-width="2"/><line x1="43" y1="45" x2="49" y2="45" stroke="#be185d" stroke-width="2"/>' },
    { id: 'acc_male', label: 'Nam Thủ kho', bg: '#dbeafe', fg: '#1d4ed8', svg: '<circle cx="32" cy="24" r="10" fill="#1d4ed8"/><path d="M16 52 C16 40 48 40 48 52" fill="#2563eb"/><polygon points="32,39 28,48 32,52 36,48" fill="#fbbf24"/>' },
    { id: 'acc_calc', label: 'Máy tính Kế toán', bg: '#dcfce7', fg: '#15803d', svg: '<rect x="17" y="12" width="30" height="40" rx="5" fill="#16a34a"/><rect x="22" y="17" width="20" height="9" rx="2" fill="#dcfce7"/><circle cx="25" cy="33" r="2.5" fill="#fff"/><circle cx="32" cy="33" r="2.5" fill="#fff"/><circle cx="39" cy="33" r="2.5" fill="#fff"/><circle cx="25" cy="41" r="2.5" fill="#fff"/><circle cx="32" cy="41" r="2.5" fill="#fff"/><rect x="36.5" y="38.5" width="5" height="9" rx="2" fill="#fde047"/>' },
    { id: 'acc_ledger', label: 'Sổ cái Tài chính', bg: '#fef3c7', fg: '#b45309', svg: '<rect x="16" y="13" width="32" height="38" rx="4" fill="#d97706"/><rect x="21" y="18" width="22" height="28" rx="2" fill="#fffbeb"/><line x1="25" y1="25" x2="39" y2="25" stroke="#b45309" stroke-width="2.5"/><line x1="25" y1="31" x2="39" y2="31" stroke="#b45309" stroke-width="2.5"/><line x1="25" y1="37" x2="34" y2="37" stroke="#b45309" stroke-width="2.5"/>' },
    { id: 'acc_chart', label: 'Báo cáo Tăng trưởng', bg: '#e0e7ff', fg: '#4338ca', svg: '<rect x="16" y="34" width="7" height="16" rx="2" fill="#6366f1"/><rect x="28" y="25" width="7" height="25" rx="2" fill="#4f46e5"/><rect x="40" y="16" width="7" height="34" rx="2" fill="#3730a3"/><polyline points="16,28 28,20 44,12" fill="none" stroke="#f59e0b" stroke-width="3" stroke-linecap="round"/>' },
    { id: 'acc_water', label: 'Cấp nước KWA', bg: '#cffafe', fg: '#0e7490', svg: '<path d="M32 12 C32 12 17 29 17 39 A15 15 0 0 0 47 39 C47 29 32 12 32 12 Z" fill="#0284c7"/><path d="M25 38 A7 7 0 0 0 32 45" fill="none" stroke="#bae6fd" stroke-width="3" stroke-linecap="round"/>' },
    { id: 'acc_box', label: 'Kho Vật tư', bg: '#ffedd5', fg: '#c2410c', svg: '<polygon points="32,13 50,22 32,31 14,22" fill="#f97316"/><polygon points="14,22 32,31 32,50 14,41" fill="#ea580c"/><polygon points="50,22 32,31 32,50 50,41" fill="#c2410c"/>' },
    { id: 'acc_helmet', label: 'Kỹ sư Công trình', bg: '#fef9c3', fg: '#a16207', svg: '<path d="M14 38 A18 18 0 0 1 50 38 Z" fill="#eab308"/><rect x="11" y="37" width="42" height="6" rx="3" fill="#ca8a04"/><rect x="29" y="18" width="6" height="17" rx="2" fill="#fef08a"/>' },
    { id: 'acc_audit', label: 'Kiểm toán viên', bg: '#f3e8ff', fg: '#7e22ce', svg: '<circle cx="28" cy="28" r="12" fill="none" stroke="#7e22ce" stroke-width="4"/><line x1="37" y1="37" x2="49" y2="49" stroke="#7e22ce" stroke-width="5" stroke-linecap="round"/><polyline points="23,28 27,32 34,24" fill="none" stroke="#16a34a" stroke-width="3" stroke-linecap="round"/>' },
    { id: 'acc_shield', label: 'Quản trị Hệ thống', bg: '#e0f2fe', fg: '#0369a1', svg: '<path d="M32 12 L48 19 V32 C48 42 41 48 32 52 C23 48 16 42 16 32 V19 Z" fill="#0284c7"/><polyline points="25,32 30,37 40,26" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/>' },
    { id: 'acc_mimi', label: 'Mèo Kế toán Mimi', bg: '#ede9fe', fg: '#6d28d9', svg: '<polygon points="18,26 22,13 30,22" fill="#f59e0b"/><polygon points="46,26 42,13 34,22" fill="#f59e0b"/><circle cx="32" cy="34" r="15" fill="#fbbf24"/><circle cx="26" cy="32" r="2.5" fill="#1e293b"/><circle cx="38" cy="32" r="2.5" fill="#1e293b"/><polygon points="30,37 34,37 32,40" fill="#ec4899"/>' },
    { id: 'acc_star', label: 'Xuất sắc KWA', bg: '#fee2e2', fg: '#b91c1c', svg: '<polygon points="32,12 37.5,24.5 51,26 40.5,35 43.5,48.5 32,41.5 20.5,48.5 23.5,35 13,26 26.5,24.5" fill="#eab308" stroke="#b91c1c" stroke-width="2"/>' }
  ];

  function avatarToDataUrl(av) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="${av.bg}"/>${av.svg}</svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  }

  function getAvatarKey(username) {
    return `nghia_kwa_avatar_${String(username || 'guest').toLowerCase()}`;
  }
  function getUserAvatarUrl(username) {
    try {
      const saved = localStorage.getItem(getAvatarKey(username));
      if (!saved) return null;
      if (saved.startsWith('data:image/')) return saved;
      const found = ACCOUNTING_AVATARS.find((a) => a.id === saved);
      return found ? avatarToDataUrl(found) : null;
    } catch { return null; }
  }
  function setUserAvatarValue(username, val) {
    try {
      if (!val) localStorage.removeItem(getAvatarKey(username));
      else localStorage.setItem(getAvatarKey(username), val);
    } catch {}
  }

  // ===== 5. LƯU & ÁP DỤNG GIAO DIỆN + HIỆU ỨNG NỀN NHẸ =====
  function getSavedThemeMode() {
    try { return localStorage.getItem('nghia_kwa_theme_mode') || 'auto'; } catch { return 'auto'; }
  }
  function getParticlesEnabled() {
    try { return localStorage.getItem('nghia_kwa_theme_particles') !== '0'; } catch { return true; }
  }

  function resolveActiveTheme() {
    const mode = getSavedThemeMode();
    const autoCtx = detectVnAutoContext(new Date());
    if (mode === 'auto') {
      return {
        mode: 'auto',
        themeId: autoCtx.themeId,
        theme: THEMES[autoCtx.themeId] || THEMES.default,
        autoCtx
      };
    }
    const t = THEMES[mode] || THEMES.default;
    return {
      mode,
      themeId: t.id,
      theme: t,
      autoCtx
    };
  }

  function renderAmbientParticles(particles) {
    const sidebar = document.querySelector('.sidebar');
    let layer = document.getElementById('themeAmbientLayer');
    if (!sidebar) {
      if (layer) layer.innerHTML = '';
      return;
    }
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'themeAmbientLayer';
      layer.className = 'theme-ambient-layer';
      sidebar.insertBefore(layer, sidebar.firstChild);
    } else if (layer.parentElement !== sidebar) {
      sidebar.insertBefore(layer, sidebar.firstChild);
    }
    if (!getParticlesEnabled() || !particles || !particles.length) {
      layer.innerHTML = '';
      return;
    }
    const count = 8;
    const html = [];
    for (let i = 0; i < count; i++) {
      const ch = particles[i % particles.length];
      const left = 6 + ((i * 13) % 82);
      const dur = 9 + (i % 4) * 3;
      const delay = -(i * 1.7);
      const size = 12 + (i % 3) * 3;
      html.push(`<span class="ambient-flake" style="left:${left}%;animation-duration:${dur}s;animation-delay:${delay}s;font-size:${size}px">${ch}</span>`);
    }
    layer.innerHTML = html.join('');
  }

  function applyAppTheme(syncMimi = true) {
    const resolved = resolveActiveTheme();
    document.body.setAttribute('data-theme', resolved.themeId);
    renderAmbientParticles(resolved.theme.particles);
    if (syncMimi && typeof window.syncMimiWithActiveTheme === 'function') {
      window.syncMimiWithActiveTheme();
    }
    return resolved;
  }

  window.ThemeEngine = {
    THEMES,
    MIMI_OUTFIT_SVGS,
    ACCOUNTING_AVATARS,
    solarToLunarVN,
    detectVnAutoContext,
    getSavedThemeMode,
    getParticlesEnabled,
    resolveActiveTheme,
    applyAppTheme,
    avatarToDataUrl,
    getUserAvatarUrl,
    setUserAvatarValue
  };
})();
