// SalonDesk — parser + LỚP HIỆU CHỈNH theo ngữ cảnh khép kín của tiệm (prototype).
// Đầu vào: transcript từ TinyASR. Đầu ra: các ô của đơn nháp + cờ thiếu/chưa chắc +
// danh sách hiệu chỉnh (diff chữ gốc -> chữ sửa) để khách thấy máy đã sửa gì.
//
// NGUYÊN TẮC CỨNG của lớp hiệu chỉnh (Boss chốt 30/12/2026):
//  1. Chỉ sửa VỀ các mục có trong danh sách khép kín của tiệm: dịch vụ + giá, tên thợ
//     (roster), sổ khách cũ, mẫu ngữ pháp giờ/ngày/số tiền/SĐT tiếng Việt. Ngoài danh
//     sách thì GIỮ NGUYÊN transcript + gắn cờ "nghe chưa chắc", tuyệt đối không bịa.
//  2. Tên đồng âm chính tả (Vi/Vy, My/Mi, Ly/Li...) là thông tin KHÔNG có trong audio —
//     không bao giờ đoán: hiện chip chọn biến thể, trừ khi roster/sổ khách chỉ có đúng
//     một biến thể khớp, hoặc khách đọc gợi ý "y dài / i ngắn".
//  3. Mọi chỗ đã sửa đều ghi vào `corrections` để giao diện hiện diff; NGƯỜI xác nhận
//     vẫn là chốt cuối, máy chỉ điền nháp.
// Phân loại lỗi A–J (đặc tả của Boss) được ghi ở từng hàm: A tên đồng âm, B dịch vụ gần
// âm, C thợ theo vị trí, D giờ/ngày, E tiền đọc bằng chữ, F SĐT, G từ ngành, H câu cụt,
// I từ vay Anh, J lỗi đường âm thanh (thuộc tầng pipeline ASR, không xử ở đây).
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) module.exports = factory();
  else root.SDParser = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Bỏ dấu tiếng Việt để so khớp (đ -> d). "uốn"->"uon", "uống"->"uong".
  function fold(s) {
    return (s || "")
      .toLowerCase()
      .replace(/đ/g, "d").replace(/Đ/g, "d")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  const tokens = (s) => (s ? s.split(" ") : []);

  function levenshtein(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  // Gập "âm nghe" cho khớp dịch vụ (loại B): các nhầm lẫn ASR đã gặp trên thực tế —
  // uo->o (nhuộm "nhuom" nghe thành "nhon"), đuôi -m -> -n (m/n lẫn nhau ở cuối âm tiết).
  // Chỉ dùng trong tầng khớp dịch vụ thứ 3 (sau exact và fuzzy thường), luôn gắn cờ.
  function soundFoldTok(t) { return t.replace(/uo/g, "o").replace(/m$/, "n"); }

  // Khóa âm của một cái tên: i/y là đồng âm tuyệt đối -> gập y->i để so khớp theo ÂM,
  // chính tả lấy từ danh sách khép kín chứ không lấy từ âm thanh (loại A/C).
  function nameSound(name) { return fold(name).replace(/y/g, "i"); }

  // ---- Khóa âm tên GIỮ DẤU THANH + nhập âm miền Tây/Nam (Boss 30/12: giọng miền Tây,
  // Sóc Trăng) ---- fold() bỏ hết dấu nên Tính/Tình/Tịnh trùng nhau hết. Khóa ở đây chỉ
  // bỏ dấu MŨ/MÓC của nguyên âm (ă/â/ê/ô/ơ/ư -> a/e/o/u) nhưng GIỮ dấu thanh, để ứng
  // viên gần âm bắt buộc CÙNG thanh điệu (Tính ~ Tuấn cùng sắc; Tình khác thanh -> loại).
  const TONE_MARKS = ["̀", "́", "̃", "̉", "̣"]; // huyền, sắc, ngã, hỏi, nặng
  function nameUnits(s) {
    const nfd = (s || "").toLowerCase().replace(/đ/g, "d").normalize("NFD")
      .replace(/[̛̂̆]/g, ""); // bỏ circumflex/breve/horn, giữ dấu thanh
    const units = [];
    for (const ch of nfd) {
      if (/[a-z]/.test(ch)) units.push({ b: ch, tone: "" });
      else if (TONE_MARKS.includes(ch) && units.length) units[units.length - 1].tone = ch;
    }
    return units;
  }
  const spellKey = (s) => nameUnits(s).map((u) => u.b + u.tone).join("");
  const toneSig = (s) => { const u = nameUnits(s).find((x) => x.tone); return u ? u.tone : ""; };
  // Nhập âm miền Tây/Nam áp lên khóa âm: đầu gi-/r- -> d; cuối -ng/-nh -> -n; -ch/-c -> -t.
  // Hỏi~ngã: hai thanh này miền Tây nhập làm một — xử lý ở tầng ứng viên bằng cách cho
  // phép ngã<->hỏi khi sinh chip (xem nameAlternatives), KHÔNG gập cứng vì sẽ sinh nhiễu.
  function southUnits(s) {
    const us = nameUnits(s).map((u) => ({ b: u.b === "y" ? "i" : u.b, tone: u.tone }));
    if (us.length > 2 && us[0].b === "g" && us[1].b === "i") { us[0].b = "d"; us.splice(1, 1); }
    else if (us.length && us[0].b === "r") us[0].b = "d";
    const L = us.length;
    if (L >= 2) {
      const a = us[L - 2].b, b = us[L - 1].b;
      if (a === "n" && (b === "g" || b === "h")) us.pop();
      else if (a === "c" && b === "h") { us[L - 2].b = "t"; us.pop(); }
      else if (b === "c") us[L - 1].b = "t";
    }
    return us;
  }
  const southKey = (s) => southUnits(s).map((u) => u.b + u.tone).join("");

  // Danh sách TÊN NGƯỜI VIỆT PHỔ BIẾN cho ô tên khách (Boss 30/12): người đặt lịch salon
  // CHỦ YẾU LÀ NỮ nên phủ kỹ tên nữ + biến thể đồng âm của chúng trước, tên nam đủ dùng.
  // Chỉ dùng để SINH CHIP ứng viên gần âm — máy không bao giờ tự thay tên khách bằng tên
  // trong danh sách này (người dùng chạm chọn mới tính).
  const VN_NAMES = [
    // ---- Tên NỮ (phủ kỹ) ----
    "Vy", "Vi", "My", "Mi", "Ly", "Li", "Hân", "Trâm", "Ngọc", "Linh", "Thảo", "Tiên",
    "Nhi", "Quỳnh", "Phương", "Trang", "Duyên", "Hà", "Hoa", "Hồng", "Hường", "Huệ",
    "Hạnh", "Huyền", "Yến", "Yên", "Ý", "Ánh", "An", "Anh", "Bích", "Chi", "Châu",
    "Cúc", "Đào", "Diệp", "Diệu", "Dung", "Diễm", "Giang", "Hằng", "Hiền", "Hoài",
    "Khanh", "Khánh", "Kim", "Kiều", "Lam", "Lan", "Liên", "Liễu", "Loan", "Mai",
    "Mẫn", "Mơ", "Mỹ", "Nga", "Ngân", "Nghi", "Nguyệt", "Nhã", "Nhàn", "Nhiên",
    "Như", "Nhung", "Ninh", "Oanh", "Phượng", "Quyên", "Sen", "Sương", "Tâm",
    "Thanh", "Thi", "Thu", "Thủy", "Thúy", "Thùy", "Thư", "Thương", "Tịnh", "Trà",
    "Trinh", "Trúc", "Tú", "Tuyết", "Uyên", "Uyển", "Vân", "Xuân", "Xuyến", "Băng",
    "Cát", "Điệp", "Đoan", "Gấm", "Hảo", "Khuê", "Lài", "Lệ", "Mến", "Nhu", "Nương",
    "Phấn", "Phụng", "Soan", "Son", "Trân", "Tình", "Tĩnh", "Na", "Ni", "Ny",
    // ---- Tên NAM + trung tính (đủ dùng) ----
    "Tuấn", "Tính", "Tín", "Trình", "Tùng", "Toàn", "Tuân", "Toán", "Sang", "Sơn",
    "Hùng", "Dũng", "Đức", "Đạt", "Đăng", "Duy", "Dương", "Đại", "Hải", "Hào",
    "Hậu", "Hiếu", "Hoàng", "Huy", "Hừng", "Khoa", "Khải", "Khang", "Khôi", "Kiên",
    "Kiệt", "Lâm", "Long", "Lộc", "Lợi", "Luân", "Mạnh", "Minh", "Nam", "Nghĩa",
    "Nhân", "Nhật", "Nhựt", "Phát", "Phong", "Phú", "Phúc", "Phước", "Quân",
    "Quang", "Quốc", "Quý", "Sĩ", "Tài", "Tân", "Thái", "Thắng", "Thành", "Thiện",
    "Thịnh", "Thông", "Thuận", "Tiến", "Trí", "Triết", "Trọng", "Trung", "Trường",
    "Văn", "Việt", "Vinh", "Vũ", "Vướng", "Ân", "Bảo", "Bình", "Chung", "Công",
    "Cường", "Danh", "Đông", "Gia", "Hòa", "Hoàn", "Hữu", "Kỳ", "Lân", "Lưu",
    "Lý", "Ngọc", "Nguyên", "Phi", "Thạch", "Thiên", "Triệu", "Giàu", "Rạng"
  ];
  // Tên đệm + tên phổ biến (combo 2 âm tiết) — dùng nhận diện exact, không sinh chip.
  const VN_NAME_COMBOS = [
    "Lan Anh", "Ngọc Anh", "Phương Anh", "Tuấn Anh", "Minh Anh", "Hoàng Anh", "Đức Anh",
    "Thanh Tùng", "Thanh Tuấn", "Thanh Tâm", "Thanh Thảo", "Thanh Huyền", "Thanh Nga", "Thanh Mai",
    "Ngọc Trâm", "Bích Trâm", "Minh Tuấn", "Anh Tuấn", "Văn Tuấn",
    "Gia Huy", "Đức Huy", "Quang Huy", "Hoàng Huy", "Nhật Huy",
    "Gia Bảo", "Bảo Ngọc", "Ngọc Linh", "Phương Linh", "Khánh Linh",
    "Thảo Nguyên", "Thảo Vy", "Tường Vy", "Khánh Vy", "Mỹ Linh", "Mỹ Tâm",
    "Hồng Nhung", "Hồng Ngọc", "Kim Ngân", "Thu Ngân", "Minh Ngọc",
    "Bảo Châu", "Minh Châu", "Ngọc Châu", "Tuấn Kiệt", "Anh Thư", "Minh Thư",
    "Bảo Trân", "Ngọc Trân", "Gia Hân", "Ngọc Hân", "Bảo Hân",
    "Minh Khang", "An Khang", "Đăng Khôi", "Anh Khôi", "Minh Khôi",
    "Thiên Ân", "Gia Ân", "Minh Triết", "Anh Dũng", "Tiến Dũng", "Ngọc Mai", "Hoàng Mai"
  ];
  const VN_COMBO_KEYS = new Set(VN_NAME_COMBOS.map((n) => n.split(" ").map(spellKey).join(" ")));

  // Ứng viên gần âm cho MỘT token tên đã nghe: cùng chữ đầu, cùng thanh điệu (riêng cặp
  // hỏi/ngã miền Tây được nới: thanh hỏi cho phép ứng viên thanh ngã và ngược lại), khóa
  // âm miền Tây lệch tối đa 0 (tên <= 2 chữ cái) / 2 (3 chữ cái) / 1 (dài hơn). Trả tối
  // đa 3 ứng viên, KHÔNG gồm chính chữ đã nghe. Đây là nguồn sinh chip [Tính | Tuấn].
  function nameAlternatives(heard) {
    const hSpell = spellKey(heard), hSouth = southKey(heard), hTone = toneSig(heard);
    const hUnits = southUnits(heard);
    if (!hUnits.length) return [];
    const maxDist = hUnits.length <= 2 ? 0 : hUnits.length === 3 ? 2 : 1;
    const first = hUnits[0].b;
    const lastL = hUnits[hUnits.length - 1].b;
    const toneOk = (t) => t === hTone ||
      (hTone === "̉" && t === "̃") || (hTone === "̃" && t === "̉"); // hỏi ~ ngã (miền Tây)
    const scored = [];
    for (let i = 0; i < VN_NAMES.length; i++) {
      const nm = VN_NAMES[i];
      if (spellKey(nm) === hSpell) continue;
      if (!toneOk(toneSig(nm))) continue;
      const su = southUnits(nm);
      // Cùng chữ đầu + cùng chữ cái cuối (sau nhập âm): chặn ứng viên lệch hẳn sang họ âm
      // khác (Tính -> Tú bị loại vì đuôi u != n; Tuấn giữ vì cùng đuôi n).
      if (!su.length || su[0].b !== first || su[su.length - 1].b !== lastL) continue;
      const d = levenshtein(southKey(nm), hSouth);
      if (d <= maxDist) scored.push({ nm, d, i });
    }
    scored.sort((a, b) => a.d - b.d || a.i - b.i);
    return scored.slice(0, 3).map((x) => x.nm);
  }

  // ---- Số tiếng Việt (0..99, đủ cho giờ/phút) ----
  const DIGIT = { khong: 0, mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9 };
  function readNumber(tk, i) {
    if (i >= tk.length || i < 0) return null;
    const t = tk[i];
    if (/^\d+$/.test(t)) return { value: parseInt(t, 10), len: 1 };
    if (t === "muoi") {
      let v = 10, len = 1;
      const n = tk[i + 1];
      if (n === "lam" || n === "nam") { v = 15; len = 2; }
      else if (DIGIT[n] !== undefined && n !== "khong") { v = 10 + DIGIT[n]; len = 2; }
      return { value: v, len };
    }
    if (DIGIT[t] !== undefined) {
      let v = DIGIT[t], len = 1;
      if (tk[i + 1] === "muoi") {
        v = v * 10; len = 2;
        const n = tk[i + 2];
        if (n === "mot") { v += 1; len = 3; }
        else if (n === "lam") { v += 5; len = 3; }
        else if (DIGIT[n] !== undefined && n !== "khong") { v += DIGIT[n]; len = 3; }
      }
      return { value: v, len };
    }
    return null;
  }

  // ---- Ngày ----
  function todayInShop(now) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short"
    }).formatToParts(now);
    const g = (t) => parts.find((p) => p.type === t).value;
    const wdMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return { y: +g("year"), m: +g("month"), d: +g("day"), weekday: wdMap[g("weekday")] };
  }
  function addDays(base, n) {
    const dt = new Date(Date.UTC(base.y, base.m - 1, base.d + n));
    return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), weekday: dt.getUTCDay() };
  }
  const iso = (p) => `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
  const labelVN = (p) => {
    const wd = ["Chủ nhật", "Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy"][p.weekday];
    return `${wd}, ${String(p.d).padStart(2, "0")}/${String(p.m).padStart(2, "0")}/${p.y}`;
  };

  function parseDate(folded, tk, now, out) {
    const t = todayInShop(now);
    const has = (seq) => folded.includes(seq);
    if (has("ngay mot")) return { ...addDays(t, 2), via: "ngày mốt" };
    if (has("ngay kia")) return { ...addDays(t, 3), via: "ngày kia" };
    if (has("hom nay")) return { ...t, via: "hôm nay" };
    if (has("ngay mai") || tk.includes("mai")) return { ...addDays(t, 1), via: "ngày mai" };
    const WD = { "thu hai": 1, "thu ba": 2, "thu tu": 3, "thu nam": 4, "thu sau": 5, "thu bay": 6, "chu nhat": 0 };
    for (const [k, wd] of Object.entries(WD)) {
      if (has(k)) {
        let delta = (wd - t.weekday + 7) % 7;
        if (has("tuan sau")) delta = delta === 0 ? 7 : delta + 7;
        return { ...addDays(t, delta), via: k + (has("tuan sau") ? " tuần sau" : "") };
      }
    }
    if (tk.includes("nay")) return { ...t, via: "nay (hôm nay)" };
    let m = folded.match(/(\d{1,2}) thang (\d{1,2})/);
    if (m) {
      let y = t.y, mo = +m[2], d = +m[1];
      if (mo < t.m || (mo === t.m && d < t.d)) y += 1;
      const dt = new Date(Date.UTC(y, mo - 1, d));
      return { y, m: mo, d, weekday: dt.getUTCDay(), via: "ngày cụ thể" };
    }
    m = folded.match(/ngay (\d{1,2})(?!\d)/);
    if (m) {
      let { y, m: mo } = t; const d = +m[1];
      if (d < t.d) { mo += 1; if (mo > 12) { mo = 1; y += 1; } }
      const dt = new Date(Date.UTC(y, mo - 1, d));
      return { y, m: mo, d, weekday: dt.getUTCDay(), via: "ngày cụ thể" };
    }
    // "mốt" đứng một mình (loại D, có rào): chỉ nhận khi câu đã có giờ và token "mot"
    // không đóng vai số ("một giờ" / "một trăm"...). "mot" là bản gập của cả một/mốt nên
    // phải thật hẹp: token trước không phải từ số/tiền, token sau không phải "gio".
    for (let i = 0; i < tk.length; i++) {
      if (tk[i] !== "mot") continue;
      const prev = tk[i - 1], next = tk[i + 1];
      if (next === "gio" || next === "tram" || next === "trieu" || next === "chuc") continue;
      if (prev && (DIGIT[prev] !== undefined || /^\d+$/.test(prev))) continue;
      if (out && out._timeParsed) { out.uncertain.push("date"); return { ...addDays(t, 2), via: "mốt (đoán theo ngữ cảnh)" }; }
    }
    return null;
  }

  // ---- Giờ (loại D: ngữ pháp khép kín + sửa âm theo ràng buộc) ----
  const HOUR_WORDS = ["mot", "hai", "ba", "bon", "tu", "nam", "lam", "sau", "bay", "tam", "chin", "muoi"];
  const NOT_HOUR = new Set(["cho", "em", "anh", "chi", "be", "lam", "va", "thi", "la", "nao", "cung",
    "duoc", "muon", "di", "qua", "nha", "co", "se", "da", "roi", "nhe", "nha", "voi", "minh", "tao"]);
  function parseTime(tk, corrections) {
    const buoi = tk.includes("chieu") ? "chieu" : tk.includes("toi") ? "toi" : tk.includes("trua") ? "trua" : tk.includes("sang") ? "sang" : tk.includes("dem") ? "toi" : null;
    const finish = (hour, minute) => {
      if (buoi === "chieu" || buoi === "toi") { if (hour < 12) hour += 12; }
      else if (buoi === "sang" && hour === 12) hour = 0;
      else if (buoi === "trua" && hour < 11 && hour > 0) hour += 12;
      if (hour < 0 || hour > 23 || minute > 59) return null;
      return { time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, buoi };
    };
    for (let i = 0; i < tk.length; i++) {
      if (tk[i] !== "gio") continue;
      let hour = null, hourAt = -1;
      for (let start = Math.max(0, i - 3); start < i; start++) {
        const r = readNumber(tk, start);
        if (r && start + r.len === i) { hour = r.value; hourAt = start; break; }
      }
      if (hour === null) {
        // Sửa theo ràng buộc ngữ pháp: ngay trước "giờ" phải là số giờ hợp lệ. Token ở đó
        // không hợp lệ -> chọn từ giờ hợp lệ gần âm nhất (lev <= 2, duy nhất) rồi sửa + ghi diff.
        // Ca thật của Boss: "lúc pha giờ" -> "ba giờ" (pha->ba, lev 2).
        for (let k = i - 1; k >= Math.max(0, i - 2) && hour === null; k--) {
          const cand = tk[k];
          if (!cand || NOT_HOUR.has(cand) || /^\d+$/.test(cand)) continue;
          // Ứng viên gần nhất (lev <= 2); hoà điểm thì lọc tiếp bằng chữ cuối trùng nhau
          // ("pha" hoà "ba"/"hai" ở lev 2 — chữ cuối 'a' chọn "ba", đúng ca thật của Boss).
          // Vẫn hoà nữa thì KHÔNG sửa (thà thiếu còn hơn sửa oan).
          let bestD = 3, pool = [];
          for (const hw of HOUR_WORDS) {
            const d = levenshtein(cand, hw);
            if (d < bestD) { bestD = d; pool = [hw]; }
            else if (d === bestD) pool.push(hw);
          }
          if (pool.length > 1) {
            const byLast = pool.filter((hw) => hw[hw.length - 1] === cand[cand.length - 1]);
            if (byLast.length) pool = byLast;
          }
          const best = pool.length === 1 ? pool[0] : null;
          if (best && bestD <= 2) {
            const r = readNumber([best], 0);
            if (r && r.value >= 1 && r.value <= 12) {
              corrections.push({ field: "time", from: cand + " giờ", to: best + " giờ", rule: "D" });
              hour = r.value; hourAt = k;
              tk[k] = best; // sửa ngay trên bản làm việc để các lớp sau nhất quán
            }
          }
        }
      }
      if (hour === null) continue;
      let minute = 0, j = i + 1;
      if (tk[j] === "ruoi") { minute = 30; j++; }
      else if (tk[j] === "kem") {
        const r = readNumber(tk, j + 1);
        if (r) { minute = 60 - r.value; hour -= 1; j += 1 + r.len; }
      } else {
        const r = readNumber(tk, j);
        // Phút đọc bằng CHỮ chỉ nhận khi: có chữ "phút" đi kèm, hoặc là số hai thành phần
        // ("mười lăm"), hoặc là số Ả Rập. Chặn ca "3 giờ làm móng" — "làm" bị readNumber
        // đọc thành "lăm" = 5 phút oan (ca thật khi test lóng salon).
        const wordMinuteOk = r && (/^\d+$/.test(tk[j]) || tk[j + r.len] === "phut" || r.len >= 2 || tk[j] === "muoi");
        if (r && r.value !== hour && wordMinuteOk) { minute = r.value; j += r.len; if (tk[j] === "phut") j++; }
        else if (tk[j] === "phut") { j++; }
      }
      const f = finish(hour, minute);
      if (f) return f;
    }
    // Dạng cụt "3 rưỡi" / "ba rưỡi" không có chữ "giờ" (loại D/H): số giờ hợp lệ + "ruoi".
    for (let i = 0; i + 1 < tk.length; i++) {
      if (tk[i + 1] !== "ruoi") continue;
      const r = readNumber(tk, i);
      if (r && r.len === 1 && r.value >= 1 && r.value <= 12) {
        const f = finish(r.value, 30);
        if (f) return { ...f, via: "số + rưỡi" };
      }
    }
    return null;
  }

  // ---- Tiền đọc bằng chữ (loại E): Bắc + Nam + LÓNG SALON, ra số VND ----
  // Lóng salon (Boss chốt 30/12): "lít" = 100.000, "xị" = 10.000, "củ"/"chai" = 1.000.000,
  // "250k" = 250.000. Lóng luôn gắn cờ "nghe chưa chắc" ở tầng trên (via có chữ "lóng")
  // vì đồng âm với chữ thường ("củ" gừng, "lít" nước) — có số đứng ngay trước mới nhận.
  const SLANG_UNIT = { lit: 100000, xi: 10000, cu: 1000000, chai: 1000000 };
  function parseMoney(tk) {
    // Nhiều biểu thức tiền trong một câu -> lấy biểu thức XUẤT HIỆN ĐẦU TIÊN.
    const posK = tk.findIndex((t) => /^\d+k$/.test(t));
    let posSlang = -1;
    for (let i = 1; i < tk.length; i++) {
      if (SLANG_UNIT[tk[i]] !== undefined) { const r = readNumber(tk, i - 1); if (r && r.len === 1 && r.value >= 1) { posSlang = i; break; } }
    }
    const posStd = tk.findIndex((t) => ["trieu", "tram", "chuc", "nghin", "ngan"].includes(t));
    // Dạng số VND nguyên văn ASR hay xuất ("500.000" -> token "500 000"): chỉ nhận khi
    // quanh đó có ngữ cảnh tiền/cọc/giá, tránh bắt SĐT/ngày/giờ thành tiền.
    let posNum = -1, numAmount = null;
    const MONEY_CTX = ["coc", "tong", "het", "gia", "tien", "chuyen", "khoan", "thanh", "toan", "phi"];
    for (let i = 0; i < tk.length; i++) {
      let amount = null;
      if (/^\d{1,3}$/.test(tk[i]) && /^\d{3}$/.test(tk[i + 1] || "")) amount = +tk[i] * 1000 + +tk[i + 1];
      else if (/^\d{5,}$/.test(tk[i])) amount = +tk[i];
      if (amount === null || amount < 10000) continue;
      const window = tk.slice(Math.max(0, i - 4), i + 6);
      if (!window.some((w) => MONEY_CTX.includes(w))) continue;
      posNum = i; numAmount = amount; break;
    }
    const firstPos = Math.min(...[posK, posSlang, posStd, posNum].filter((p) => p >= 0));
    // Dạng "250k" (số dính chữ k) — rất phổ biến khi khách đọc giá salon.
    if (posK >= 0 && posK === firstPos) return { amount: +tk[posK].match(/^(\d+)k$/)[1] * 1000, via: "số + k" };
    if (posNum >= 0 && posNum === firstPos) return { amount: numAmount, via: "số VND" };
    // Lóng salon: bắt buộc có số (chữ hoặc số) đứng ngay trước đơn vị; "rưỡi" cộng nửa đơn vị.
    if (posSlang >= 0 && posSlang === firstPos) {
      const i = posSlang, r = readNumber(tk, i - 1);
      let v = r.value * SLANG_UNIT[tk[i]];
      if (tk[i + 1] === "ruoi") v += SLANG_UNIT[tk[i]] / 2;
      return { amount: v, via: "lóng salon" };
    }
    const hasKw = tk.some((t) => ["trieu", "tram", "chuc", "nghin", "ngan"].includes(t));
    if (!hasKw) return null;
    for (let i = 0; i < tk.length; i++) {
      if (tk[i] === "trieu") {
        let a = null;
        for (let s = Math.max(0, i - 3); s < i; s++) { const r = readNumber(tk, s); if (r && s + r.len === i) { a = r.value; break; } }
        if (a === null && tk[i + 1] !== "ruoi") continue; // "triệu" trơ không số -> không đoán
        if (a === null) a = 1; // "triệu rưỡi" kiểu nói tắt
        let v = a * 1000000, j = i + 1;
        const rB = readNumber(tk, j);
        if (rB) {
          if (tk[j + rB.len] === "tram") { v += rB.value * 100000; j += rB.len + 1; if (tk[j] === "ruoi") { v += 50000; j++; } }
          else if (rB.value >= 1 && rB.value <= 9) { v += rB.value * 100000; j += rB.len; } // "một triệu hai"
        } else if (tk[j] === "ruoi") { v += 500000; j++; }
        return { amount: v, via: "triệu" };
      }
      if (tk[i] === "tram") {
        let a = null;
        for (let s = Math.max(0, i - 3); s < i; s++) { const r = readNumber(tk, s); if (r && s + r.len === i) { a = r.value; break; } }
        // "trăm" trơ không có số trước CHỈ nhận khi là "trăm rưỡi"; ngoài ra rất dễ là
        // tên người "Trâm" (gập dấu trùng hệt) — ca thật: "em tên Trâm Anh" từng ra 100.000 oan.
        if (a === null && tk[i + 1] !== "ruoi") continue;
        if (a === null) a = 1; // "trăm rưỡi" = 150.000
        let v = a * 100000, j = i + 1;
        if (tk[j] === "ruoi") { v += 50000; j++; return { amount: v, via: "trăm rưỡi" }; }
        const rB = readNumber(tk, j);
        if (rB && tk[j + rB.len] === "nghin" || rB && tk[j + rB.len] === "ngan") { v = (a * 100 + rB.value) * 1000; return { amount: v, via: "trăm + nghìn" }; }
        if (rB && rB.value < 100 && !["gio", "tuoi"].includes(tk[j + rB.len])) { /* "hai trăm năm mươi" chưa có đơn vị -> chưa chắc */ return null; }
        return { amount: v, via: "trăm" };
      }
      if (tk[i] === "chuc") {
        let a = null;
        for (let s = Math.max(0, i - 2); s < i; s++) { const r = readNumber(tk, s); if (r && s + r.len === i) { a = r.value; break; } }
        if (a === null) continue; // "chúc" (lời chúc) gập thành "chuc" — không số trước thì bỏ
        return { amount: a * 10000, via: "chục" };
      }
      if (tk[i] === "nghin" || tk[i] === "ngan") {
        // Số đứng trước "nghìn" mà không có trăm/triệu: "250 nghìn", "năm mươi nghìn".
        for (let s = Math.max(0, i - 3); s < i; s++) { const r = readNumber(tk, s); if (r && s + r.len === i) return { amount: r.value * 1000, via: "nghìn" }; }
      }
    }
    return null;
  }

  // ---- Dịch vụ: exact -> fuzzy -> soundfold (loại B), đồng nghĩa ngành (loại G) ----
  function sfEditsAt(tk, phraseTk, at) {
    let e = 0;
    for (let k = 0; k < phraseTk.length; k++) e += levenshtein(soundFoldTok(tk[at + k]), soundFoldTok(phraseTk[k]));
    return e;
  }
  function matchPhrase(tk, phraseTk) {
    outer: for (let i = 0; i + phraseTk.length <= tk.length; i++) {
      for (let k = 0; k < phraseTk.length; k++) if (tk[i + k] !== phraseTk[k]) continue outer;
      return { at: i, fuzzy: false, sfEdits: 0, rawEdits: 0 };
    }
    if (phraseTk.length < 2) return null;
    // Token neo exact phải có nghĩa ngành: hư từ gập dấu trùng token dịch vụ ("đã"->"da"
    // trùng "đá") không được làm neo duy nhất — "Lan đã ký" từng bị bắt thành Đính đá.
    const AMBIG_ANCHOR = new Set(["da", "la", "ma", "di", "cho", "voi", "va", "thi", "se",
      "dang", "roi", "nua", "nha", "nhe", "em", "anh", "chi", "be", "mai", "nay", "gio"]);
    for (let i = 0; i + phraseTk.length <= tk.length; i++) {
      let edits = 0, exact = 0, strongExact = 0, ok = true;
      for (let k = 0; k < phraseTk.length; k++) {
        const a = tk[i + k], b = phraseTk[k];
        if (a === b) { exact++; if (!AMBIG_ANCHOR.has(a)) strongExact++; continue; }
        const d = levenshtein(a, b);
        // Token khác nhau phải "gần âm thật": lev <= 1, hoặc lev 2 nhưng cùng chữ đầu.
        // Chặn ca "cấy mi" -> "xăm mí" (chỉ trùng chữ 'a' + token 'mi' yếu) và "làm nha" -> "làm da".
        // Hư từ/từ ngày-giờ không bao giờ là token bị nghe sai của dịch vụ: chặn
        // "mặt mai" -> "mắt mèo" (cat eye) và "cho tóc" -> "cắt tóc" (đo thật 31/12).
        const FUZZY_BLOCK = ["nha", "nhe", "cho", "mai", "nay", "chieu", "sang", "toi", "dem", "gio", "em", "anh", "chi", "be", "voi", "va", "thi", "la", "duoc", "khong", "hom", "ngay"];
        if (d > 2 || (d === 2 && a[0] !== b[0]) || FUZZY_BLOCK.includes(a)) { ok = false; break; }
        edits += d;
        if (edits > 2) { ok = false; break; }
      }
      if (ok && edits >= 1 && exact >= 1 && strongExact >= 1) return { at: i, fuzzy: true, tier: "fuzzy", sfEdits: sfEditsAt(tk, phraseTk, i), rawEdits: edits };
    }
    // Tầng 3: gập âm nghe (soundfold) — bắt nhuộm->nhọn: lev thường = 3, nhưng sau
    // soundfold hai bên bằng nhau ("nhon" == "nhon"). Chấp nhận khi: sau gập, mỗi token
    // lệch <= 1 (tổng <= 1), ít nhất 1 token khớp NGUYÊN VĂN, và ít nhất 1 token thật sự
    // khác nguyên văn (đúng ca nghe nhầm, không phải khớp exact trá hình).
    const sfHeard = tk.map(soundFoldTok), sfPhrase = phraseTk.map(soundFoldTok);
    for (let i = 0; i + sfPhrase.length <= sfHeard.length; i++) {
      let edits = 0, rawExact = 0, strongExact = 0, rawDiff = 0, ok = true;
      for (let k = 0; k < sfPhrase.length; k++) {
        if (tk[i + k] === phraseTk[k]) { rawExact++; if (!AMBIG_ANCHOR.has(tk[i + k])) strongExact++; }
        else rawDiff++;
        const a = sfHeard[i + k], b = sfPhrase[k];
        if (a === b) continue;
        const d = levenshtein(a, b);
        if (d > 1) { ok = false; break; }
        edits += d;
        if (edits > 1) { ok = false; break; }
      }
      // Chấp nhận khi sau gập LỆCH 0 (ca nhuộm->nhọn), hoặc lệch 1 nhưng mọi token nghe
      // được đều dài >= 4 — chặn ca "em mi" -> "uốn mi" (gập m->n biến "em" thành gần "uon").
      if (ok && rawDiff >= 1 && rawExact >= 1 && strongExact >= 1 && (edits === 0 || phraseTk.every((_, k) => tk[i + k].length >= 4))) {
        let rawEdits = 0;
        for (let k = 0; k < phraseTk.length; k++) rawEdits += levenshtein(tk[i + k], phraseTk[k]);
        return { at: i, fuzzy: true, tier: "soundfold", sfEdits: edits, rawEdits };
      }
    }
    return null;
  }
  // Loại G hoạt động qua hai đường: (1) bảng aliases của từng dịch vụ trong seed chính là
  // bảng đồng nghĩa ngành (nói tắt/nói lái/từ Anh chêm -> tên chuẩn của tiệm); (2) từ ngành
  // quen thuộc nhưng tiệm KHÔNG có trong menu -> giữ nguyên + cờ, cấm bịa dịch vụ.
  const INDUSTRY_UNKNOWN = ["phun xam", "xoa xam", "cay mi", "tiem filler", "filler", "botox", "nang mui", "cat mi", "cham cuu", "ban laser", "laser"];

  // Từ vay tiếng Anh trong ngành (loại I): nhận như thực thể riêng; dạng ASR bẻ cong đã biết.
  const LOANWORDS = ["extension", "combo", "voucher", "booking", "spa", "highlight", "balayage", "ombre",
    "layer", "keratin", "protein", "collagen", "nail", "gel", "acrylic", "french", "facial", "peeling",
    "detox", "vitamin", "makeup", "classic", "volume", "katun", "hairstroke", "filler", "botox",
    "serum", "toner", "laser", "scrub", "manicure", "pedicure", "shampoo", "styling", "wax",
    "massage", "cat eye", "dip powder", "bill"];
  const LOANWORD_MANGLED = { petention: "extension", petensen: "extension" };

  // BẢNG PHIÊN ÂM ASR -> TỪ CHUẨN (loại I, vá 31/12/2026 sau ca Boss nói "highlight"
  // máy ghi "hai lai"). Mọi dạng "nghe sai" dưới đây ĐO THẬT: TTS giọng Việt (Hoài My +
  // Nam Minh) đọc câu đặt lịch chứa từ, chạy qua đúng pipeline web TinyASR blend9 B3
  // (tests/gen-loanword-tts.py + tests/harvest-loanwords.mjs, kết quả
  // tests/loanword-harvest.json) — không đoán chay.
  // CỔNG NGỮ CẢNH BẮT BUỘC: chỉ sửa khi câu có dấu hiệu đặt lịch/dịch vụ (ctx riêng của
  // từng dòng, hoặc cổng mặc định), hoặc cả câu chỉ là cụm đó (khách gọi tên dịch vụ).
  // Ngoài cổng -> giữ nguyên chữ đã nghe (vd "em quát bạn" không thành wax, "thuyền neo
  // bến" không thành nail). Sửa xong vẫn gắn cờ "nghe chưa chắc" + hiện diff.
  // [cụm ASR ghi (đã gập dấu), cụm chuẩn, từ ngữ cảnh bắt buộc (null = cổng mặc định),
  //  tùy chọn {prev/next: token kề bắt buộc, prevNumber, display, field, rule, uncertain, flag}]
  // Token kề là cổng cứng cho từ tiếng Việt thật dễ sửa oan (biên/build/phủ/ghé): có từ
  // ngữ cảnh ở đâu đó trong câu vẫn chưa đủ, vị trí cú pháp phải khớp.
  const PHONETIC_FIX = [
    ["hai lai", "highlight", ["lam", "nhuom", "toc", "moc", "gay", "dat", "lich"]],
    ["hai like", "highlight", ["lam", "nhuom", "toc", "moc", "gay", "dat", "lich"]],
    ["ballet at", "balayage", ["nhuom", "toc", "lam"]],
    ["balayat", "balayage", ["nhuom", "toc", "lam"]],
    ["om bo", "ombre", ["nhuom", "mau", "toc"]],
    ["ong bo", "ombre", ["nhuom", "mau", "toc"]],
    ["omber", "ombre", ["nhuom", "mau"]],
    ["co ra tin", "keratin", ["phuc", "hoi", "toc", "hap"]],
    ["kratin", "keratin", ["phuc", "hoi", "toc"]],
    ["neo", "nail", ["lam", "son", "mong"]],
    // "ghé" (ghé tiệm) gập dấu trùng "ghe" (ASR nghe gel): chỉ sửa khi đứng NGAY SAU
    // "sơn" — cổng "có chữ sơn đâu đó trong câu" từng sửa oan "em ghé làm móng, sơn ghe".
    ["ghe", "gel", [], { prev: ["son"] }],
    ["gieo", "gel", [], { prev: ["son"] }],
    ["atrid", "acrylic", ["dap", "mong"]],
    ["acrit", "acrylic", ["dap", "mong"]],
    ["jeep powder", "dip powder", ["lam", "mong", "son"]],
    ["phren", "french", ["son", "mong"]],
    ["cat ai", "cat eye", ["son", "mong", "mau"]],
    ["but kinh", "booking", ["lich", "dat"]],
    ["quat", "wax", ["long", "tay", "chan", "nach"]],
    ["fasio", "facial", ["lam", "da", "mat"]],
    ["pelin", "peeling", ["da", "gia", "lam"]],
    ["de tot", "detox", ["da", "mat"]],
    ["struct", "scrub", ["tay", "toan", "than", "da"]],
    ["met ap", "makeup", ["du", "tiec", "trang", "diem", "lam"]],
    ["stensino", "extension", ["noi", "toc"]],
    ["extensino", "extension", ["noi", "toc"]],
    ["petention", "extension", ["noi", "toc", "web", "doc"]],
    ["petensen", "extension", ["noi", "toc", "web", "doc"]],
    ["vao cho", "voucher", ["giam", "gia"]],
    ["ca tun", "katun", ["noi", "mi"]],
    ["ca tuan", "katun", ["noi", "mi"]],
    ["hasterco", "hairstroke", ["may", "chan"]],
    ["hai si co", "hairstroke", ["may", "chan"]],
    ["mani co", "manicure", ["lam", "mong", "pedicure", "pediser"]],
    ["pediser", "pedicure", ["lam", "mong", "chan", "mani"]],
    ["tediser", "pedicure", ["lam", "mong", "chan"]],
    ["sampo", "shampoo", ["goi", "duong", "am", "toc", "dau"]],
    ["steling", "styling", ["toc", "tiec", "lam"]],
    ["steeling", "styling", ["toc", "tiec", "lam"]],
    ["to no", "toner", ["phu", "nhuom", "mau"]],
    // Alias còn thiếu lộ ra từ thí nghiệm Jev 31/12 (eval salon sạch + ồn 5dB, dạng nghe
    // sai đo thật trong hyps.json): nút thắt là từ điển, không phải Jev chấm. Chỉ đưa vào
    // luật ca có cổng ngữ cảnh/vị trí đủ chặt để giữ chuẩn 0 sửa sai; ca nhập nhằng thật
    // ("thợ Hưng" vs Hân, "vội thôi" vs gội thôi, "không vui" vs phun môi) để lại cho
    // chip/Jev/model, TUYỆT ĐỐI không sửa mù "muốn"->"uốn" hay "muộn"->"uốn".
    ["uong song loi", "uon song loi", ["muon", "lam", "toc", "nhuom", "dat", "lich", "qua"],
      { display: "uốn sóng lơi", field: "service", rule: "B", uncertain: "service:uon-toc" }],
    ["lay nhan muon", "lay nhan mun", ["qua", "mai", "dat", "lich", "dap", "mat", "da", "lam"],
      { display: "lấy nhân mụn", field: "service", rule: "B", uncertain: "service:lay-nhan-mun" }],
    ["coi duong sinh", "goi duong sinh", ["dat", "lich", "suat", "gio", "toi", "qua", "lam"],
      { display: "gội dưỡng sinh", field: "service", rule: "B", uncertain: "service:goi-duong-sinh" }],
    ["uon ni collagen", "uon mi collagen", ["noi", "lam", "buoi", "mai", "dat", "lich", "gio"],
      { display: "uốn mi collagen", field: "service", rule: "B", uncertain: "service:uon-mi" }],
    ["uon ni", "uon mi", ["collagen", "noi", "lam", "buoi", "mai", "dat", "lich"],
      { display: "uốn mi", field: "service", rule: "B", uncertain: "service:uon-mi" }],
    ["noi micollun", "noi mi volume", ["uon", "collagen", "lam", "buoi", "dat", "lich"],
      { display: "nối mi volume", field: "service", rule: "B", uncertain: "service:noi-mi-volume" }],
    ["son giuong", "son thuong", ["mong", "cha", "got", "tong", "tien", "mat"],
      { display: "sơn thường", field: "service", rule: "B", uncertain: "service:son-thuong" }],
    ["tuyen toc", "uon toc", ["be", "tuoi", "giam", "gia"],
      { display: "uốn tóc", field: "service", rule: "B", uncertain: "service:uon-toc" }],
    // bill: "biên" là từ Việt thật (biên bản/biên chế) nên bắt buộc cú pháp "tổng biên của";
    // "build" bắt buộc "build của ..." + ngữ cảnh tiền mặt/chuyển khoản/lít.
    ["bien", "bill", ["tong", "chuyen", "khoan", "tien", "thanh", "toan", "het"],
      { prev: ["tong"], next: ["cua"] }],
    ["build", "bill", ["lit", "tien", "mat", "chuyen", "khoan"],
      { next: ["cua"] }],
    // "năm phủ trọn gói" = năm củ: bắt buộc số đứng ngay trước + "trọn/gói" ngay sau,
    // "phủ toner/phủ xanh" không bao giờ qua cổng này.
    ["phu", "cu", ["tron", "goi", "gia", "tien", "het"],
      { prevNumber: true, next: ["tron", "goi"], display: "củ", field: "money", rule: "E", uncertain: "money" }],
    // "giờ sang" chỉ là "dời sang" khi câu đang hủy/chuyển lịch; câu thường giữ nguyên.
    ["gio sang", "doi sang", ["huy", "chuyen", "doi"],
      { display: "dời sang", field: "schedule", rule: "D", uncertain: "schedule", flag: "reschedule" }],
    ["tim minh", "tiem minh", ["chuyen", "khoan", "tien", "mat", "bill", "build"],
      { display: "tiệm mình", field: "context", rule: "G", uncertain: "context" }],
    // Bộ chăm/trâm/trăm/châm (Boss 31/12): nhập ch/tr miền Nam — chỉ sửa khi cụm đi kèm
    // khóa ngữ cảnh ("sóc da" = dịch vụ, "cứu" = châm cứu ngoài menu), không sửa chéo
    // giữa 4 từ. "năm trăm" (tiền) và "cài trâm" (vật dụng) xử ở tầng tiền/thợ/dịch vụ.
    ["tram soc da", "cham soc da", null],
    ["tram cuu", "cham cuu", null]
  ];
  const BOOKING_CTX = ["dat", "lich", "gio", "mai", "chieu", "sang", "toi", "lam", "muon", "qua", "hen"];

  // ================= LỚP TỰ THÍCH ỨNG THEO MENU (loại K) + HỌC TỪ KHÁCH SỬA (loại L) ====
  // Boss hỏi 31/12: "nếu tao đổi dịch vụ hoặc tên dịch vụ thì sao" — bảng PHONETIC_FIX
  // thu hoạch tay không theo kịp menu. Lớp K SINH dạng nghe-sai từ chính menu hiện tại
  // mỗi lần menu đổi (không sửa code tay): nhập âm tiếng Việt (ch/tr, s/x, d/gi/r,
  // -n/-ng, -t/-c, -ch/-t, -nh/-n, -m/-n, uo/o, ai/ay; hỏi/ngã + thanh điệu đã được
  // fold() gập mất dấu nên tự khớp) + phiên âm từ Anh trong tên (highlight->hai lai,
  // setting->se ting, body->bo dy). Kiểm soát nổ tổ hợp: mỗi biến thể chỉ đổi ĐÚNG MỘT
  // token của cụm chuẩn (ngoại lệ cụm uom->on đo thật: nhuộm->nhọn), trần 60 biến
  // thể/dịch vụ, bỏ biến thể trùng tên chuẩn của dịch vụ khác, trùng bảng tay, hoặc
  // nhập nhằng giữa >=2 dịch vụ. Ưu tiên áp: bảng tay (đo thật) > học từ khách (L) >
  // sinh tự động (K). Mọi biến thể đều có cổng ngữ cảnh + diff + cờ chưa chắc như chuẩn
  // cũ; biến thể sinh tự động KHÔNG khóa span khi trượt cổng (nó là phỏng đoán, không
  // được chặn tầng fuzzy như bảng tay).
  // Từ tiếng Việt thật tần suất cao (đã gập dấu): biến thể 1 token rơi vào đây thì bỏ
  // (vd "tram" trăm/trâm, "song" sông, "loi" lỗi) — thà thiếu còn hơn sửa oan.
  const COMMON_TOKENS = new Set(("anh chi em be co chu bac di mo ban minh toi tao no ho nguoi khach tho " +
    "la co khong duoc roi nua nha nhe ne oi ha hen thi ma va voi cung cho de o tai trong ngoai tren duoi truoc sau " +
    "di den qua ve ra vao len xuong lam an uong ngu choi mua ban hoc noi nghe xem biet thay muon can phai se da dang " +
    "hom nay mai kia ngay tuan thang nam gio phut sang trua chieu toi dem luc khi " +
    "mot hai ba bon tu nam sau bay tam chin muoi tram nghin trieu dong tien gia het tong " +
    "nha cua duong pho cho truong benh vien cong ty phong ban ghe giuong cua so " +
    "tot xau dep lon nho dai ngan cao thap nhanh cham som muon tre gia moi cu " +
    "song loi xin cam on loi tram cham soc da mat toc tay chan dau lung bung " +
    "rau ca thit com banh nuoc tra ca phe sua bia ruou cho meo ga vit heo bo " +
    "cai nay do kia ay nao gi sao the vay cung rat qua lam hon nhat chi con van " +
    "hang hang hoa cho bua tiec cuoi sinh nhat tet le nghi phep " +
    // Từ ngữ pháp giờ/ngày/tiền của chính parser: biến thể 1 token không bao giờ được
    // nuốt chúng (ca thật: alias "duỗi" sinh "rưỡi" -> mọi câu "ba giờ rưỡi" thành Ép tóc).
    "ruoi kem phut giay dong lit xi chai chuc nghin trieu muoi mot dat lich hen uong an com").split(" "));
  // Từ điển phát âm Anh->Việt cho từ ngành quen (không phụ thuộc menu: tiệm thêm dịch
  // vụ chứa các từ này là có sẵn dạng phiên âm). Dạng đã đo thật nằm ở PHONETIC_FIX và
  // thắng khi trùng; ở đây chỉ bổ sung dạng còn lại + từ chưa thu hoạch.
  const EN_RESPELL = {
    highlight: ["hai lai", "hai like", "hai lait"], balayage: ["ba la ya", "balayat", "ballet at"],
    ombre: ["om bo", "ong bo", "omber", "om bre"], layer: ["lay o", "le o", "lay er"],
    keratin: ["ke ra tin", "co ra tin", "kratin"], protein: ["pro tin", "po tin"],
    collagen: ["co la gen", "colagen", "co la zen"], nail: ["neo", "nai o"], gel: ["ghe", "gieo", "gen"],
    acrylic: ["a cri lic", "atrid", "acrit"], french: ["phren", "ph ren"], facial: ["phay so", "fasio"],
    peeling: ["pi ling", "pelin"], detox: ["de tot", "di tot"], vitamin: ["vi ta min", "vitamin"],
    makeup: ["met ap", "may cap"], extension: ["ex ten son", "stensino", "extensino"],
    voucher: ["vao cho", "vau cho"], booking: ["but kinh", "bu kinh"],
    hairstroke: ["hai si co", "hasterco", "he troc"], manicure: ["mani co", "ma ni cu"],
    pedicure: ["pediser", "pe di cu"], shampoo: ["sam po", "sampo"], styling: ["steling", "steeling", "tai ling"],
    toner: ["to no", "to ner"], scrub: ["struct", "sc rap"], spa: ["s pa", "xpa"],
    massage: ["ma xa", "mat xa"], combo: ["com bo", "compo"], classic: ["cla sic", "clasic"],
    volume: ["vo lum", "volum"], katun: ["ca tun", "ca tuan"], filler: ["phi lo", "filer"],
    botox: ["bo toc", "boto"], serum: ["se rum", "serum"], laser: ["lay zo", "la ze"],
    bill: ["bien", "build"], wax: ["quat", "wac"], setting: ["se ting", "set ting", "xet ting"],
    body: ["bo dy", "bo di"], perm: ["pom", "pem"], bob: ["bop"], pixie: ["pic xi", "pixi"],
    mullet: ["mu let", "mullet"], wolf: ["wop", "uop"], curtain: ["co tin", "curtin"],
    bangs: ["bang"], frenchie: ["phren chi"], ombrehair: ["om bo he"], keratinx: ["ke ra tin"]
  };
  function isEnglishTok(t) {
    if (EN_RESPELL[t]) return true;
    if (/[fjwz]/.test(t)) return true;
    if (/(ing|tion|sion|ck|sh|igh|ea|ee|oo|ou|ow)/.test(t)) return true;
    if (/^(st|sp|sk|sm|sn|sw|bl|cl|fl|gl|pl|sl|br|cr|dr|fr|gr|pr)/.test(t)) return true;
    if (/[^aeiouy]y$/.test(t) && !/(ay|uy|oy)$/.test(t)) return true; // body, copy
    if (/(er|or)$/.test(t) && t.length >= 4 && !/^(duong|huong|suong|tuong|luong|thuong|phuong|cuong|guong|muong)$/.test(t)) return true;
    return false;
  }
  // Phiên âm Anh tổng quát cho từ CHƯA có trong từ điển phát âm: luật grapheme -> âm
  // Việt + tách âm tiết. Trả tối đa 3 dạng. Đây là đường cho tên dịch vụ bịa mới
  // (vd "perm"->pom, "pixie"->pic xi) mà không cần ai thu hoạch tay trước.
  function genericRespell(t) {
    let s = t.toLowerCase();
    s = s.replace(/igh/g, "ai").replace(/tion/g, "sin").replace(/sion/g, "sin")
      .replace(/ck/g, "c").replace(/sh/g, "s").replace(/ph/g, "ph").replace(/th/g, "th")
      .replace(/ea/g, "i").replace(/ee/g, "i").replace(/oo/g, "u").replace(/ou/g, "au")
      .replace(/ow/g, "au").replace(/ey/g, "ay").replace(/x/g, "c").replace(/w/g, "qu")
      .replace(/j/g, "gi").replace(/f/g, "ph").replace(/z/g, "d").replace(/v/g, "v")
      .replace(/(.)\1+/g, "$1"); // tt->t, ll->l...
    const variants = new Set();
    const yToI = s.replace(/([^aeiou])y$/, "$1i").replace(/er$/, "o").replace(/or$/, "o");
    for (const base of [s, yToI]) {
      // Tách âm tiết: chèn khoảng trắng trước cụm phụ âm đứng trước nguyên âm (trừ đầu).
      const syl = base.replace(/([aeiouy])([^aeiouy]+)(?=[aeiouy])/g, (m, v, c) =>
        v + " " + (c.length > 1 ? c.slice(0, -1) + " " + c.slice(-1) : c)).replace(/\s+/g, " ").trim();
      // Dạng trên tách thừa khi phụ âm cuối âm tiết + đầu âm tiết sau (set-ting): gộp
      // lại token 1 ký tự vào token sau (se ting thay vì se t ing).
      const merged = syl.split(" ").reduce((acc, w) => {
        if (acc.length && acc[acc.length - 1].length === 1) acc[acc.length - 1] += w;
        else acc.push(w);
        return acc;
      }, []).join(" ");
      variants.add(merged);
      variants.add(base);
    }
    return [...variants].filter((v) => v && v !== t).slice(0, 3);
  }
  function englishRespell(t) {
    const known = EN_RESPELL[t] || [];
    const generic = genericRespell(t);
    return [...new Set([...known, ...generic])].slice(0, 4);
  }
  // Biến thể nhập âm của MỘT token đã gập dấu. Mỗi luật một biến thể, kèm tên luật.
  function tokenVariants(t) {
    const out = [];
    const add = (v, rule) => { if (v && v !== t && v.length >= 2) out.push({ v, rule }); };
    if (t.startsWith("ch")) add("tr" + t.slice(2), "ch/tr");
    if (t.startsWith("tr")) add("ch" + t.slice(2), "tr/ch");
    if (/^s[^h]/.test(t)) add("x" + t.slice(1), "s/x");
    if (t.startsWith("x")) add("s" + t.slice(1), "x/s");
    if (t.startsWith("gi") && t.length > 2 && /[aeiouy]/.test(t[2] || "")) {
      add("d" + t.slice(2), "gi/d"); add("r" + t.slice(2), "gi/r");
    } else if (t.startsWith("d")) { add("r" + t.slice(1), "d/r"); add("gi" + t.slice(1), "d/gi"); }
    if (t.startsWith("r")) { add("d" + t.slice(1), "r/d"); add("gi" + t.slice(1), "r/gi"); }
    if (/ng$/.test(t)) add(t.slice(0, -2) + "n", "-ng/-n");
    else if (/n$/.test(t)) add(t + "g", "-n/-ng");
    if (/ch$/.test(t)) { add(t.slice(0, -2) + "t", "-ch/-t"); add(t.slice(0, -2) + "c", "-ch/-c"); }
    else if (/t$/.test(t)) add(t.slice(0, -1) + "c", "-t/-c");
    else if (/c$/.test(t)) add(t.slice(0, -1) + "t", "-c/-t");
    if (/nh$/.test(t)) add(t.slice(0, -2) + "n", "-nh/-n");
    if (/m$/.test(t)) { add(t.slice(0, -1) + "n", "-m/-n"); add(t.slice(0, -1) + "ng", "-m/-ng"); }
    if (t.includes("uom")) add(t.replace("uom", "on"), "uom/on"); // nhuộm->nhọn (đo thật)
    else if (t.includes("uo")) add(t.replace("uo", "o"), "uo/o");
    if (/ai$/.test(t)) add(t.slice(0, -2) + "ay", "ai/ay");
    if (/ay$/.test(t)) add(t.slice(0, -2) + "ai", "ay/ai");
    if (t.startsWith("ph")) add("p" + t.slice(2), "ph/p");
    if (t.startsWith("kh")) add("k" + t.slice(2), "kh/k");
    return out;
  }
  const svcPhrases = (svc) => {
    const raw = [svc.name, ...(svc.aliases || [])];
    const seen = new Set(), phrases = [];
    for (const p of raw) {
      const f = fold(p);
      if (!f || seen.has(f) || /\d/.test(f)) continue;
      seen.add(f);
      phrases.push({ raw: p, folded: f, tk: tokens(f) });
    }
    return phrases;
  };
  // Sinh toàn bộ từ điển tự động từ menu. Trả entries cùng khuôn PHONETIC_FIX.
  function buildAutoDictionary(seed) {
    const services = (seed && seed.services) || [];
    const canonPhrases = new Set();
    for (const svc of services) for (const p of svcPhrases(svc)) canonPhrases.add(p.folded);
    const manualHeard = new Set(PHONETIC_FIX.map(([h]) => h));
    const staffFolded = new Set(((seed && seed.staff) || []).map((s) => fold(s.name)));
    const byHeard = new Map(); // heard -> Map(serviceId -> entry)
    for (const svc of services) {
      const mine = [];
      for (const phrase of svcPhrases(svc)) {
        if (phrase.tk.length > 5) continue;
        for (let pos = 0; pos < phrase.tk.length; pos++) {
          const tok = phrase.tk[pos];
          const pushVariant = (heardTk, via) => {
            const heard = heardTk.join(" ");
            if (!heard || heard === phrase.folded) return;
            if (canonPhrases.has(heard) || manualHeard.has(heard)) return;
            if (heardTk.length === 1 && (heardTk[0].length < 4 || COMMON_TOKENS.has(heardTk[0]) || staffFolded.has(heardTk[0]))) return;
            if (heardTk.every((w) => COMMON_TOKENS.has(w))) return;
            // Neo ngữ cảnh trong cụm: token không đổi, đủ dài, không phải từ thường —
            // cụm tự nó đã là bằng chứng (vd "nhon soi" còn "soi"). Không neo thì
            // bắt buộc ngữ cảnh đặt lịch ngoài cụm như bảng tay.
            const anchor = phrase.tk.some((w, k) => k !== pos && w.length >= 3 && !COMMON_TOKENS.has(w));
            mine.push({
              heard, heardTk, canon: phrase.folded, canonTk: phrase.tk,
              ctx: BOOKING_CTX,
              opts: { display: phrase.raw, field: "service", rule: "K", uncertain: "service:" + svc.id, auto: true, anchor },
              serviceId: svc.id, via, phraseLen: phrase.tk.length
            });
          };
          if (isEnglishTok(tok)) {
            for (const resp of englishRespell(tok))
              pushVariant([...phrase.tk.slice(0, pos), ...tokens(resp), ...phrase.tk.slice(pos + 1)], "anh:" + tok);
          }
          const tvs = tokenVariants(tok);
          for (const { v, rule } of tvs) {
            const heardTk = [...phrase.tk];
            heardTk[pos] = v;
            pushVariant(heardTk, rule);
          }
          // Ghép ĐẦU + ĐUÔI trên cùng một token (ca đo thật 31/12: "nối mi chùm" ASR
          // ghi "nối mi trùng" = ch->tr và -m->-ng cùng lúc). Chỉ ghép 1 luật đầu +
          // 1 luật đuôi, trần 8/token, và chỉ trong cụm >=2 token để còn neo ngữ cảnh.
          if (phrase.tk.length >= 2) {
            const INITIAL = ["ch/tr", "tr/ch", "s/x", "x/s", "gi/d", "gi/r", "d/r", "d/gi", "r/d", "r/gi", "ph/p", "kh/k"];
            const FINAL = ["-ng/-n", "-n/-ng", "-t/-c", "-c/-t", "-ch/-t", "-ch/-c", "-nh/-n", "-m/-n", "-m/-ng"];
            let combos = 0;
            for (const a of tvs.filter((x) => INITIAL.includes(x.rule))) {
              for (const b of tokenVariants(a.v).filter((x) => FINAL.includes(x.rule))) {
                if (++combos > 8) break;
                const heardTk = [...phrase.tk];
                heardTk[pos] = b.v;
                pushVariant(heardTk, a.rule + "+" + b.rule);
              }
              if (combos > 8) break;
            }
          }
        }
      }
      // Ưu tiên cụm dài + dạng Anh, trần 60/dịch vụ chống nổ tổ hợp.
      mine.sort((a, b) => (b.phraseLen - a.phraseLen) || (b.heard.length - a.heard.length));
      const seenMine = new Set();
      for (const e of mine) {
        if (seenMine.has(e.heard)) continue;
        seenMine.add(e.heard);
        if (seenMine.size > 60) break;
        if (!byHeard.has(e.heard)) byHeard.set(e.heard, new Map());
        if (!byHeard.get(e.heard).has(svc.id)) byHeard.get(e.heard).set(svc.id, e);
      }
    }
    // Nhập nhằng giữa >=2 dịch vụ -> bỏ hẳn (không đoán). Cùng dịch vụ nhiều alias
    // sinh trùng một dạng thì giữ một.
    const entries = [];
    for (const [, perSvc] of byHeard) if (perSvc.size === 1) entries.push([...perSvc.values()][0]);
    return entries;
  }
  // Cache theo chữ ký menu: menu đổi (thêm/đổi tên/xóa) là sinh lại, không cần restart.
  let _autoCache = { sig: null, entries: [] };
  function autoDictionary(seed) {
    const sig = JSON.stringify(((seed && seed.services) || []).map((s) => [s.id, s.name, s.aliases || []]));
    if (_autoCache.sig !== sig) _autoCache = { sig, entries: buildAutoDictionary(seed) };
    return _autoCache.entries;
  }
  // Học từ khách sửa thẻ nháp (loại L): khách đổi dịch vụ máy đoán sai thành đúng ->
  // cặp (dạng nghe sai -> dịch vụ đúng) vào từ điển riêng của tiệm. Kiểm duyệt tại
  // cửa: dạng nghe sai phải đủ đặc trưng, không trùng tên chuẩn dịch vụ khác, không
  // phải cụm từ thường. Prototype lưu localStorage (app.js); bản thật lưu server theo
  // tiệm (thiết kế ở BAO-CAO mục 15) — parser chỉ nhận danh sách qua seed.learnedFixes.
  function makeLearnedFix(heard, svc, seed) {
    const heardF = fold(heard || "");
    if (!svc || !heardF) return null;
    const heardTk = tokens(heardF);
    if (heardTk.length === 1 && (heardTk[0].length < 4 || COMMON_TOKENS.has(heardTk[0]))) return null;
    if (heardTk.every((w) => COMMON_TOKENS.has(w))) return null;
    const canon = fold(svc.name);
    if (heardF === canon) return null;
    for (const other of (seed && seed.services) || [])
      if (other.id !== svc.id && svcPhrases(other).some((p) => p.folded === heardF)) return null;
    if (PHONETIC_FIX.some(([h]) => h === heardF)) return null; // bảng tay đã phủ
    return { heard: heardF, canon, serviceId: svc.id, display: svc.name, count: 1, source: "learned" };
  }
  function learnedEntries(seed, opts) {
    const list = (opts && opts.learnedFixes) || (seed && seed.learnedFixes) || [];
    const manualHeard = new Set(PHONETIC_FIX.map(([h]) => h));
    const out = [];
    for (const lf of list) {
      if (!lf || lf.type === "staff" || !lf.heard || !lf.canon || manualHeard.has(lf.heard)) continue;
      const svc = ((seed && seed.services) || []).find((s) => s.id === lf.serviceId);
      if (!svc) continue; // dịch vụ đã bị xóa khỏi menu -> bài học tự hết hạn
      out.push({
        heard: lf.heard, heardTk: tokens(lf.heard), canon: lf.canon, canonTk: tokens(lf.canon),
        ctx: BOOKING_CTX,
        opts: { display: lf.display || svc.name, field: "service", rule: "L", uncertain: "service:" + svc.id, learned: true },
        serviceId: svc.id, via: "learned"
      });
    }
    return out;
  }

  // ================= NHẬN DIỆN THỢ THEO ROSTER (C + K/L cho tên người) =================
  // Ca thật Boss 31/12: roster có "Trâm" nhưng nói giọng miền Tây, ASR ghi "chăm/châm"
  // thì tầng thợ cũ chỉ khớp đúng tên gập dấu nên kiếm không ra. Vá cùng triết lý lớp
  // K/L của dịch vụ: roster đổi/thêm thợ là tự sinh biến thể nghe-sai (nhập ch/tr,
  // s/x, d/gi/r, trượt thanh điệu do fold gập, -n/-ng, -t/-c, -m/-n/-ng...), khách sửa
  // thẻ thì học cặp nghe-sai -> thợ đúng của riêng tiệm. Ưu tiên: tên/alias tay trong
  // roster > học từ khách (L) > sinh tự động (K). Biến thể/bài học CHỈ áp trong vai
  // trò thợ rõ ràng (bé/chị/anh X làm, X làm cho em, đặt lịch với X, chọn X, thợ X,
  // X ơi, nói lẻ tên) + luôn diff + cờ chưa chắc; "chăm sóc da", "năm trăm",
  // "cài trâm", "châm cứu" bị khóa bởi span dịch vụ/vật dụng/y tế + cổng tiền.
  const VN_NAME_FOLDED = new Set(VN_NAMES.map((n) => fold(n)));
  const staffPhrases = (st) => {
    const raw = [st.name, ...(st.aliases || [])];
    const seen = new Set(), phrases = [];
    for (const p of raw) {
      const f = fold(p);
      if (!f || seen.has(f) || /\d/.test(f)) continue;
      seen.add(f);
      phrases.push({ raw: p, folded: f, tk: tokens(f), isName: p === st.name });
    }
    return phrases;
  };
  const phraseSoundKey = (tk) => tk.map((t) => t.replace(/y/g, "i")).join(" ");
  function makeLearnedStaffFix(heard, staff, seed) {
    const heardF = fold(heard || "");
    if (!staff || !heardF || /\d/.test(heardF)) return null;
    const heardTk = tokens(heardF);
    if (heardTk.length > 3) return null;
    // Dạng nghe sai của tên người có thể là từ thường ("chăm") — bài học của tiệm +
    // cổng vai trò thợ là đủ an toàn; chỉ chặn hư từ/xưng hô/thời gian/tiền thuần túy.
    const HARD = new Set(["be", "chi", "anh", "em", "co", "chu", "tho", "lam", "dat", "lich",
      "mai", "hom", "nay", "chieu", "sang", "toi", "gio", "ruoi", "tram", "nghin", "trieu", "dong", "oi", "nha", "nhe"]);
    if (heardTk.every((w) => HARD.has(w))) return null;
    if (heardTk.length === 1 && heardTk[0].length < 2) return null;
    if (heardF === fold(staff.name)) return null;
    for (const other of (seed && seed.staff) || []) {
      if (other.id === staff.id) continue;
      // Không học đè lên tên/alias chuẩn của thợ khác: roster tay thắng bài học.
      if (staffPhrases(other).some((p) => phraseSoundKey(p.tk) === phraseSoundKey(heardTk))) return null;
    }
    for (const svc of (seed && seed.services) || [])
      if (svcPhrases(svc).some((p) => p.folded === heardF)) return null;
    return { type: "staff", heard: heardF, canon: fold(staff.name), staffId: staff.id,
      display: staff.name, count: 1, source: "learned" };
  }
  function buildStaffDictionary(seed, opts) {
    opts = opts || {};
    const staff = (seed && seed.staff) || [];
    const entries = [];
    const exactSound = new Map(); // soundKey -> Set(staffId)
    for (const st of staff) for (const p of staffPhrases(st)) {
      const k = phraseSoundKey(p.tk);
      if (!exactSound.has(k)) exactSound.set(k, new Set());
      exactSound.get(k).add(st.id);
      entries.push({ heard: p.folded, heardTk: p.tk, staff: st, prio: 0,
        kind: p.isName ? "exact" : "alias", via: p.isName ? "exact" : "alias", display: st.name });
    }
    // Học từ khách sửa thẻ (L): thợ bị xóa khỏi roster thì bài học tự hết hạn.
    const learnedList = [
      ...((opts.learnedStaffFixes) || []),
      ...((seed && seed.learnedStaffFixes) || []),
      ...(((opts.learnedFixes) || (seed && seed.learnedFixes) || []).filter((x) => x && (x.type === "staff" || x.staffId)))
    ];
    const seenLearned = new Set();
    for (const lf of learnedList) {
      if (!lf || !lf.heard || !lf.staffId) continue;
      const st = staff.find((s) => s.id === lf.staffId);
      if (!st) continue;
      const heardTk = tokens(fold(lf.heard));
      const key = heardTk.join(" ") + "->" + st.id;
      if (seenLearned.has(key)) continue;
      seenLearned.add(key);
      // Bài học không được đè tên chuẩn của thợ khác (roster tay thắng).
      const exactOwners = exactSound.get(phraseSoundKey(heardTk));
      if (exactOwners && [...exactOwners].some((id) => id !== st.id)) continue;
      entries.push({ heard: heardTk.join(" "), heardTk, staff: st, prio: 1,
        kind: "learned", via: "learned", display: st.name });
    }
    if (opts.autoFix === false || opts.autoStaffFix === false) return entries;
    // Sinh tự động (K) từ roster hiện tại.
    const INITIAL_RULES = new Set(["ch/tr", "tr/ch", "s/x", "x/s", "gi/d", "gi/r", "d/r", "d/gi", "r/d", "r/gi"]);
    const FINAL_RULES = new Set(["-ng/-n", "-n/-ng", "-t/-c", "-c/-t", "-ch/-t", "-ch/-c", "-nh/-n", "-m/-n", "-m/-ng"]);
    for (const st of staff) {
      const mine = [];
      for (const phrase of staffPhrases(st)) {
        if (phrase.tk.length > 3) continue;
        for (let pos = 0; pos < phrase.tk.length; pos++) {
          const tok = phrase.tk[pos];
          if (phrase.tk.length === 1 && tok.length <= 2) continue; // My/Mi/Ly: chỉ khớp âm i/y
          const pushVariant = (heardTk, rule) => {
            const heard = heardTk.join(" ");
            if (!heard || heard === phrase.folded) return;
            // Biến thể trùng tên chuẩn thợ khác vẫn GIỮ để tầng chọn phát hiện nhập
            // nhằng nhập âm (roster có cả Trâm+Chăm -> chip), không tự áp vượt exact.
            if (phrase.tk.length === 1) {
              const h = heardTk[0];
              const initialOnly = INITIAL_RULES.has(rule);
              // Biến thể đuôi/vần rơi vào tên người thật khác hoặc từ thường thì bỏ:
              // "Trang" không tự thành Trâm, "Trân" không tự thành Trâm. Riêng nhập
              // âm đầu miền Nam (ch/tr...) là ca Boss báo nên giữ, cổng vai trò thợ gác.
              if (!initialOnly && (COMMON_TOKENS.has(h) || VN_NAME_FOLDED.has(h))) return;
              if (h.length < 3) return;
            }
            mine.push({ heard, heardTk, staff: st, prio: 2, kind: "auto",
              via: "auto:" + rule, display: st.name });
          };
          const tvs = tokenVariants(tok);
          for (const { v, rule } of tvs) {
            const heardTk = [...phrase.tk];
            heardTk[pos] = v;
            pushVariant(heardTk, rule);
          }
          // Ghép nhập âm đầu + đuôi cùng token (vd Trâm -> Chăng): chỉ khi dạng nghe
          // không phải tên/từ thường, và vẫn phải qua cổng vai trò thợ mạnh.
          let combos = 0;
          for (const a of tvs.filter((x) => INITIAL_RULES.has(x.rule))) {
            for (const b of tokenVariants(a.v).filter((x) => FINAL_RULES.has(x.rule))) {
              if (++combos > 8) break;
              const heardTk = [...phrase.tk];
              heardTk[pos] = b.v;
              pushVariant(heardTk, a.rule + "+" + b.rule);
            }
            if (combos > 8) break;
          }
        }
      }
      const seenMine = new Set();
      for (const e of mine) {
        const k = phraseSoundKey(e.heardTk);
        if (seenMine.has(k)) continue;
        seenMine.add(k);
        if (seenMine.size > 40) break;
        entries.push(e);
      }
    }
    return entries;
  }

  function parseBooking(transcript, seed, now, opts) {
    opts = opts || {};
    now = now || new Date();
    let folded = fold(transcript);
    const tk = tokens(folded);
    const rawTk = (transcript || "").trim().split(/\s+/);
    const heardAt = (i) => {
      const w = (rawTk.length === tk.length ? rawTk[i] : tk[i]) || tk[i] || "";
      return w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    };
    const out = {
      transcript, services: [], staff: null, anyStaff: false,
      dateISO: null, dateLabel: null, time: null,
      customerName: null, phone: null, money: null,
      missing: [], uncertain: [], corrections: [],
      choices: {}, unknownTerms: [], loanwords: [], nameFromBook: false, nameKnown: false,
      extraPerson: null, askAvailability: false, bookedForOther: false, reschedule: false
    };
    const correct = (field, from, to, rule) => {
      if (!out.corrections.some((c) => c.field === field && c.from === from && c.to === to))
        out.corrections.push({ field, from, to, rule });
    };

    // Giờ trước (loại D) — parseTime có thể sửa token giờ trên bản làm việc (vd pha->ba).
    const tm = parseTime(tk, out.corrections);
    if (tm) { out.time = tm.time; out._timeParsed = true; if (out.corrections.some((c) => c.field === "time")) out.uncertain.push("time"); }
    // Ngày (loại D) — "mốt" cần biết đã có giờ hay chưa nên chạy sau giờ.
    const d = parseDate(folded, tk, now, out);
    if (d) { out.dateISO = iso(d); out.dateLabel = labelVN(d); }

    // Lớp phiên âm từ Anh (loại I): thay cụm ASR ghi sai bằng từ chuẩn TRƯỚC khi khớp
    // dịch vụ, nhưng chỉ khi qua cổng ngữ cảnh. Cụm dài xét trước ("hai si co" trước
    // "hai lai" không liên quan nhưng nguyên tắc chung). Sau thay, folded đồng bộ lại.
    // Cụm khớp dạng nghe sai nhưng KHÔNG qua cổng bị khóa span: tầng fuzzy dịch vụ không
    // được đi cửa sau qua cổng (vd "lấy nhân muộn" thiếu ngữ cảnh vẫn bị fuzzy bắt).
    const gatedBlockedSpans = [];
    {
      // Thứ tự ưu tiên: bảng tay đo thật (0) > học từ khách sửa (1) > sinh tự động
      // theo menu (2); trong cùng tầng, cụm dài xét trước. Dạng nghe sai đã có ở
      // tầng cao hơn thì tầng dưới không được tạo bản sao với cổng lỏng hơn.
      const manualEntries = PHONETIC_FIX
        .map(([heard, canon, ctx, o]) => ({ heardTk: tokens(heard), canonTk: tokens(canon), canon, ctx, opts: o || {}, prio: 0 }));
      const seenHeard = new Set(manualEntries.map((e) => e.heardTk.join(" ")));
      const learned = learnedEntries(seed, opts).filter((e) => !seenHeard.has(e.heard));
      learned.forEach((e) => { e.prio = 1; seenHeard.add(e.heard); });
      const auto = (opts.autoFix === false ? [] : autoDictionary(seed))
        .filter((e) => !seenHeard.has(e.heard))
        .map((e) => ({ ...e, prio: 2 }));
      const entries = [...manualEntries, ...learned, ...auto]
        .sort((a, b) => (a.prio - b.prio) || (b.heardTk.length - a.heardTk.length));
      for (let i = 0; i < tk.length; i++) {
        let applied = false, gateFailedSpan = null;
        for (const e of entries) {
          const n = e.heardTk.length;
          if (i + n > tk.length) continue;
          if (!e.heardTk.every((w, k) => tk[i + k] === w)) continue;
          if (e.heardTk.join(" ") === e.canon) continue; // đã chuẩn, không ghi diff thừa
          const whole = i === 0 && n === tk.length;
          const window = tk.filter((_, k) => k < i || k >= i + n);
          const gateWords = e.ctx || BOOKING_CTX;
          // Biến thể tự động có neo trong cụm (token chuẩn không đổi, đặc trưng) thì
          // cụm tự nó là ngữ cảnh; còn lại vẫn phải có dấu hiệu đặt lịch ngoài cụm.
          const ctxOk = !gateWords.length || whole || e.opts.anchor ||
            window.some((w) => gateWords.includes(w));
          // Cổng vị trí kề là cứng: cả câu chỉ là cụm đó cũng không qua được nếu thiếu
          // token kề bắt buộc (vd nói lẻ "ghé"/"biên"/"phủ" không tự thành gel/bill/củ).
          const prevOk = !e.opts.prev || e.opts.prev.includes(tk[i - 1]);
          const nextOk = !e.opts.next || e.opts.next.includes(tk[i + n]);
          const prevNumberOk = !e.opts.prevNumber ||
            DIGIT[tk[i - 1]] !== undefined || /^\d+$/.test(tk[i - 1] || "");
          if (!ctxOk || !prevOk || !nextOk || !prevNumberOk) {
            // Chỉ bảng tay + bài học từ khách mới khóa span khi trượt cổng; biến thể
            // sinh tự động là phỏng đoán, không được chặn tầng fuzzy.
            if (!e.opts.auto && (!gateFailedSpan || n > gateFailedSpan[1] - gateFailedSpan[0]))
              gateFailedSpan = [i, i + n, e.heardTk.join(" ")];
            continue;
          }
          const from = rawTk.length === tk.length
            ? e.heardTk.map((_, k) => heardAt(i + k)).join(" ")
            : e.heardTk.join(" ");
          const display = e.opts.display || e.canon;
          const rawAligned = rawTk.length === tk.length;
          tk.splice(i, n, ...e.canonTk);
          if (rawAligned) rawTk.splice(i, n, ...display.split(" "));
          correct(e.opts.field || "loanword", from, display, e.opts.rule || "I");
          const uncertainKey = e.opts.uncertain || "loanword";
          if (!out.uncertain.includes(uncertainKey)) out.uncertain.push(uncertainKey);
          if (e.opts.flag) out[e.opts.flag] = true;
          if (LOANWORDS.includes(e.canon) && !out.loanwords.includes(e.canon)) out.loanwords.push(e.canon);
          i += e.canonTk.length - 1;
          applied = true;
          break;
        }
        if (!applied && gateFailedSpan) gatedBlockedSpans.push(gateFailedSpan);
      }
      folded = tk.join(" ");
    }
    // Cụm bị khóa ngữ cảnh vật dụng/y tế: "cài trâm" (cài tóc) và "châm cứu" không được
    // để tầng dịch vụ fuzzy/thợ giành mất (ca thật: "cài trâm tóc" từng bị bắt thành
    // "Tẩy tóc"). "liệu trình" cũng khóa: eval Jev 31/12 bắt oan "tay liệu" (trong
    // "quát lông tay, liệu trình mười buổi") thành Trị liệu da. Dịch vụ khớp exact đúng
    // cụm này (nếu tiệm có) thì vẫn được nhận.
    const blockedSpans = [...gatedBlockedSpans];
    for (const phrase of [["cai", "tram"], ["cham", "cuu"], ["lieu", "trinh"]]) {
      for (let i = 0; i + phrase.length <= tk.length; i++)
        if (phrase.every((w, k) => tk[i + k] === w)) blockedSpans.push([i, i + phrase.length, phrase.join(" ")]);
    }
    const inBlocked = (at, len, alias) =>
      blockedSpans.some(([s, e, p]) => at < e && s < at + len && fold(alias) !== p);

    // Dịch vụ (B + G): gom ứng viên của mọi dịch vụ rồi mới chốt theo điểm khớp, để một
    // cụm nghe được không bị hai dịch vụ giành nhau. Thứ tự ưu tiên: exact > soundfold
    // lệch ít > fuzzy lệch ít. Ca thật: "nhọn tóc" — Uốn thắng fuzzy thường (lev 2) nhưng
    // Nhuộm thắng soundfold (lệch 0 sau gập) -> chốt Nhuộm, đúng ý người nói.
    const used = new Set();
    const cands = [];
    for (const svc of seed.services) {
      let best = null;
      // Tên dịch vụ luôn là alias ngầm: tiệm thêm/đổi tên dịch vụ mà chưa khai alias
      // thì khách nói đúng tên mới vẫn khớp exact (điều kiện để lớp K có đất diễn).
      const aliasList = svcPhrases(svc).map((p) => p.raw);
      for (const alias of aliasList) {
        const m = matchPhrase(tk, tokens(fold(alias)));
        if (!m || inBlocked(m.at, tokens(fold(alias)).length, alias)) continue;
        const cand = { ...m, alias, len: tokens(fold(alias)).length, svc };
        // Exact cụm DÀI thắng exact cụm ngắn của cùng dịch vụ ("nhuộm balayage" phải
        // giành span khỏi "nhuộm" của Nhuộm tóc, tránh đếm 2 dịch vụ 2 giá).
        if (!best ||
          (best.fuzzy && !cand.fuzzy) ||
          (!best.fuzzy && !cand.fuzzy && cand.len > best.len) ||
          (best.fuzzy && cand.fuzzy && (cand.sfEdits < best.sfEdits ||
            (cand.sfEdits === best.sfEdits && cand.rawEdits < best.rawEdits)))) best = cand;
      }
      if (best) cands.push(best);
    }
    // Cụm DÀI thắng cụm ngắn khi cùng exact ("nối mi volume" thắng "nối mi", "uốn mi" thắng "uốn").
    cands.sort((a, b) => (a.fuzzy - b.fuzzy) || (b.len - a.len) || (a.sfEdits - b.sfEdits) || (a.rawEdits - b.rawEdits));
    const claimed = [];
    for (const c of cands) {
      if (used.has(c.svc.id)) continue;
      if (claimed.some(([s, e]) => c.at < e && s < c.at + c.len)) continue;
      claimed.push([c.at, c.at + c.len]);
      used.add(c.svc.id);
      const heardPhrase = tokens(fold(c.alias)).map((_, k) => heardAt(c.at + k)).join(" ");
      out.services.push({ id: c.svc.id, name: c.svc.name, price: c.svc.price, via: c.fuzzy ? (c.tier || "fuzzy") : "exact", heardAs: c.alias });
      if (c.fuzzy) {
        out.uncertain.push("service:" + c.svc.id);
        correct("service", heardPhrase, c.svc.name, "B");
      }
    }
    out.services.sort((a, b) => seed.services.indexOf(seed.services.find((s) => s.id === a.id)) - seed.services.indexOf(seed.services.find((s) => s.id === b.id)));
    // Từ ngành không có trong tiệm (G): giữ nguyên + cờ. Một từ chỉ bị coi là "không có"
    // khi nó không khớp bất kỳ alias/tên nào của dịch vụ đã bắt được.
    for (const term of INDUSTRY_UNKNOWN) {
      if (folded.includes(term) && !out.services.some((s) => fold(s.name) === term || s.heardAs === term)) out.unknownTerms.push(term);
    }
    // Bỏ từ lạ bị chứa trong từ lạ dài hơn ("filler" trong "tiem filler") — một cờ là đủ.
    out.unknownTerms = out.unknownTerms.filter((t) => !out.unknownTerms.some((o) => o !== t && o.includes(t)));
    if (out.unknownTerms.length) out.uncertain.push("unknownTerm");

    // Thợ (C + A + K/L): khớp theo roster khép kín. Tên/alias tay thắng bài học khách
    // sửa, bài học thắng biến thể tự sinh; biến thể/bài học chỉ áp ở vai trò thợ rõ.
    if (/tho nao cung duoc|ai (lam )?cung duoc|tho nao cung ok/.test(folded)) out.anyStaff = true;
    out.staffHeardCandidate = null;
    if (!out.anyStaff) {
      const HONOR = ["be", "chi", "anh", "em", "tho", "ban", "co", "chu"];
      const BLOCK = new Set(["lam", "cat", "goi", "son", "uon", "nhuom", "ep", "hap", "massage", "mong", "gel", "toc", "dau"]);
      const SVC_VERB = new Set(["noi", "uon", "cay", "phun", "xam", "thao", "dap", "son", "lam", "cat", "goi", "nhuom", "ep", "hap", "tay", "triet", "tam", "ve", "gan"]);
      const inSvcSpan = (idx, len) => claimed.some(([s, e]) => idx < e && s < idx + len);
      const inBlockedSpan = (idx, len) => blockedSpans.some(([s, e]) => idx < e && s < idx + len);
      const isNumberTok = (t) => t !== undefined && (DIGIT[t] !== undefined || /^\d+$/.test(t));
      // Cụm thời gian/tiền gập dấu trùng tên người: tuần->Tuấn, lần->Lan, mai, trăm->Trâm.
      const isTemporalOrMoneyPhrase = (idx, len) => {
        const t = tk[idx], next = tk[idx + len], prev = tk[idx - 1];
        if (len === 1 && t === "tuan" && (["sau", "truoc", "nay"].includes(next) || prev === "trong")) return true;
        if (len === 1 && t === "lan" && ["sau", "truoc", "nay", "dau", "cuoi"].includes(next)) return true;
        if (len === 1 && t === "mai" && (["ngay", "chieu", "sang", "toi", "dem"].includes(prev) ||
          ["em", "anh", "chi", "qua", "lam", "minh"].includes(next))) return true;
        if (isNumberTok(prev) || prev === "muoi") return true; // năm trăm / mười Trâm(?)
        if (["nghin", "ngan", "trieu", "dong"].includes(next) && (isNumberTok(prev) || t === "tram")) return true;
        return false;
      };
      const staffContext = (idx, len) => {
        const prev = tk[idx - 1], prev2 = tk[idx - 2], prev3 = tk[idx - 3], prev4 = tk[idx - 4];
        const next = tk[idx + len], next2 = tk[idx + len + 1];
        if (inSvcSpan(idx, len) || inBlockedSpan(idx, len)) return { blocked: true };
        if (BLOCK.has(tk[idx])) return { blocked: true };
        if (prev === "cai") return { blocked: true }; // cài trâm/chăm = vật dụng
        if (len === 1 && ((tk[idx] === "cham" && ["chi", "soc", "cuu"].includes(next)) ||
            (tk[idx] === "tram" && ["soc", "cuu"].includes(next)))) return { blocked: true };
        if ((prev === "la" || prev === "ten" || prev === "khach") && prev2 !== "tho") return { blocked: true };
        if (isTemporalOrMoneyPhrase(idx, len)) return { blocked: true };
        const companion = HONOR.includes(prev) && ["voi", "va", "cung"].includes(prev2) &&
          next !== "lam" && !(prev3 === "lich" && ["dat", "hen"].includes(prev4));
        if (companion) return { blocked: true, companion: true };
        const lone = idx === 0 && len === tk.length;
        const datLichVoi = prev === "voi" &&
          (["dat", "hen", "lich", "lam", "qua", "book"].includes(prev2) ||
            (prev2 === "lich" && ["dat", "hen"].includes(prev3)) ||
            [prev2, prev3, prev4].includes("lich"));
        // Xưng hô + tên chỉ mạnh khi mẫu câu là vai thợ thật: "bé/chị Chăm làm/ơi/
        // chiều mai" qua; "em chăm chỉ" không qua (em là người nói, chăm là động từ).
        const honorStrong = (["be", "chi", "anh", "co", "chu", "tho", "ban"].includes(prev) &&
            (next === undefined || ["lam", "oi", "nha", "nhe", "ne", "chieu", "sang", "toi", "mai", "hom", "ngay", "gio"].includes(next) ||
              /^\d+$/.test(next || ""))) ||
          (prev === "em" && ["lam", "oi"].includes(next));
        const strong = lone || honorStrong || prev === "tho" ||
          (prev === "vien" && prev2 === "nhan") ||
          ["chon", "nho", "goi"].includes(prev) || datLichVoi ||
          (["cho", "de", "muon", "can"].includes(prev) && next === "lam") ||
          next === "lam" || next === "oi" ||
          (next === "phu" && next2 === "trach") || next === "nhan" ||
          (prev === "lich" && ["dat", "hen"].includes(prev2));
        // Tân ngữ động từ dịch vụ ("nối mi") không phải thợ, trừ khi chính nó đứng
        // trước "làm" ở vai chủ thể ("Trâm làm") hoặc có xưng hô/thợ đứng trước.
        if (SVC_VERB.has(prev) && !HONOR.includes(prev) && next !== "lam") return { blocked: true };
        return { strong, lone, fragment: !strong };
      };
      const dict = buildStaffDictionary(seed, opts);
      const matches = [];
      const maxLen = Math.max(1, ...dict.map((e) => e.heardTk.length));
      for (let idx = 0; idx < tk.length; idx++) {
        for (let len = Math.min(maxLen, tk.length - idx); len >= 1; len--) {
          const spanTk = tk.slice(idx, idx + len);
          const spanKey = phraseSoundKey(spanTk);
          const ctx = staffContext(idx, len);
          if (ctx.blocked) continue;
          for (const e of dict) {
            if (e.heardTk.length !== len || phraseSoundKey(e.heardTk) !== spanKey) continue;
            // Exact/alias tay được phép câu cụt (fragment) như cũ; bài học/biến thể
            // tự sinh bắt buộc vai trò thợ mạnh hoặc nói lẻ tên.
            if (e.prio > 0 && !ctx.strong) continue;
            matches.push({ ...e, idx, len, strong: !!ctx.strong, lone: !!ctx.lone,
              heardRaw: spanTk.map((_, k) => heardAt(idx + k)).join(" ") });
          }
        }
      }
      matches.sort((a, b) => (a.prio - b.prio) || (b.strong - a.strong) ||
        (b.len - a.len) || (a.idx - b.idx));
      if (matches.length) {
        const top = matches[0];
        const sameSpan = matches.filter((m) => m.prio === top.prio && m.strong === top.strong &&
          m.idx === top.idx && m.len === top.len);
        let uniqStaff = [...new Map(sameSpan.map((m) => [m.staff.id, m])).values()];
        // Roster có cả hai tên chỉ khác nhập âm đầu (Trâm/Chăm, Xuyến/Suyến): ASR ghi
        // một chính tả nhưng giọng Nam hai tên nghe như một -> chip, không tự chốt.
        if (top.prio === 0 && uniqStaff.length === 1) {
          const spanKey = phraseSoundKey(tk.slice(top.idx, top.idx + top.len));
          const autoAlt = dict.filter((m) => m.heardTk.length === top.len &&
            phraseSoundKey(m.heardTk) === spanKey &&
            m.kind === "auto" && m.staff.id !== top.staff.id &&
            /^auto:(ch\/tr|tr\/ch|s\/x|x\/s|gi\/d|gi\/r|d\/r|d\/gi|r\/d|r\/gi)$/.test(m.via));
          if (autoAlt.length) uniqStaff = [top, ...new Map(autoAlt.map((m) => [m.staff.id, m])).values()];
        }
        if (uniqStaff.length > 1) {
          // Đồng âm trong roster (My/Mi, Trâm/Chăm cùng có mặt): không đoán, hiện chip.
          out.choices.staff = uniqStaff.map((m) => m.staff.name);
          out.uncertain.push("staff");
          out.staffHeardCandidate = { heard: top.heardRaw, idx: top.idx, via: "choice" };
        } else {
          const m = uniqStaff[0];
          const canonFolded = fold(m.staff.name);
          const heardFolded = tk.slice(m.idx, m.idx + m.len).join(" ");
          out.staff = { id: m.staff.id, name: m.staff.name,
            via: m.kind === "exact" && !m.strong ? "fragment" : m.via, heardAs: m.heardRaw };
          if (heardFolded !== canonFolded) {
            const rule = m.kind === "learned" ? "L" : m.kind === "auto" ? "K" : "C";
            correct("staff", m.heardRaw, m.staff.name, rule);
            out.uncertain.push("staff");
            if (m.kind === "exact") out.staff.via = "soundmatch";
            out.staffHeardCandidate = { heard: m.heardRaw, idx: m.idx, via: m.kind };
          } else if (!m.strong) {
            out.uncertain.push("staff"); // câu cụt exact: giữ cờ như hành vi cũ
          }
        }
      }
      // Ứng viên tên thợ máy chưa nhận được: để app học khi khách tự chọn đúng thợ
      // lúc chốt thẻ (loại L cho thợ). Chỉ quét mẫu vai trò thợ mạnh, tránh học rác.
      if (!out.staff && !out.choices.staff) {
        const CAND_STOP = new Set([...BLOCK, ...HONOR, "oi", "nha", "nhe", "ne", "mai", "hom", "nay",
          "chieu", "sang", "toi", "dem", "ngay", "gio", "ruoi", "lich", "dat", "hen", "qua", "di",
          "cho", "voi", "va", "cung", "la", "ten", "khach", "cai", "khong", "duoc", "roi", "nua",
          "muon", "can", "chon", "nho", "goi", "de", "se", "da", "dang", "thi", "ma", "o", "tai",
          "tram", "nghin", "trieu", "dong", ...Object.keys(DIGIT), "muoi"]);
        outer:
        for (let idx = 0; idx < tk.length; idx++) {
          const ctx = staffContext(idx, 1);
          if (ctx.blocked || !ctx.strong || CAND_STOP.has(tk[idx]) || isNumberTok(tk[idx])) continue;
          // Mẫu mạnh phải có neo thật: xưng hô/thợ/chọn/nhờ/gọi/đặt-với đứng trước,
          // hoặc token đứng ngay trước "làm/ơi". Tránh nuốt từ thường đầu câu.
          const prev = tk[idx - 1], next = tk[idx + 1];
          const anchored = HONOR.includes(prev) || ["chon", "nho", "goi", "voi"].includes(prev) ||
            next === "lam" || next === "oi";
          if (!anchored) continue;
          let len = 1;
          const rawNext = rawTk[idx + 1] || "";
          if (idx + 1 < tk.length && /^[A-ZÀ-Ỹ]/.test(rawNext) && !CAND_STOP.has(tk[idx + 1]) &&
              !inSvcSpan(idx + 1, 1) && tk[idx + 2] === "lam") len = 2;
          out.staffHeardCandidate = {
            heard: tk.slice(idx, idx + len).map((_, k) => heardAt(idx + k)).join(" "),
            idx, via: "unmatched"
          };
          break outer;
        }
      }
    }

    // Tên khách (loại A): lấy theo mẫu "X là/tên ..." — giữ nguyên chính tả máy nghe,
    // KHÔNG tự sửa i/y; chỉ xử lý qua sổ khách (A3), gợi ý đọc (A2) hoặc chip chọn (A1).
    // Xưng hô (chị/em/cô/bé/chú/bác...) KHÔNG bao giờ là tên riêng — nằm trong NAME_BLOCK
    // để câu "em là chị của nó" không bắt "chị" thành tên khách (đặc thù salon, Boss 30/12).
    const NAME_BLOCK = new Set(["muon", "di", "lam", "co", "khong", "la", "nguoi", "khach", "tho", "nay", "kia", "mai", "mot", "hai", "ba",
      "chi", "em", "anh", "co", "be", "chu", "bac", "di", "mo", "cua", "cho", "voi", "cung", "roi", "nua", "nha", "nhe"]);
    const capName = (s) => s.trim().replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
    // Tên nói thường bị dính tiểu từ cuối câu ("Vy nha", "Na nè") — cắt bỏ trước khi dùng.
    const stripTail = (s) => {
      const p = s.trim().split(/\s+/);
      while (p.length > 1 && ["nha", "nhe", "ne", "ha", "hen", "lam", "roi", "nua", "a", "oi"].includes(fold(p[p.length - 1]))) p.pop();
      return p.join(" ");
    };
    // TRÍCH TÊN THEO TOKEN CÓ BIÊN DỪNG (vá ca thật Boss 20:35 30/12: "Tao là tính chiều
    // nay..." bị nuốt thành tên "Tính Chiều Nay"): quét token sau mẫu "<xưng hô> là/tên",
    // gom tối đa 3 token và DỪNG NGAY ở biên cụm từ — token thuộc từ điển thời gian, dịch
    // vụ (mọi token trong aliases của seed), động từ hành động, hư từ, xưng hô, số, từ đệm
    // ồn (ừm/ờ...) đều là biên. Riêng "mai" là biên CHỈ khi token sau nó không phải từ
    // thời gian ("Thanh Mai chiều..." giữ được tên 2 chữ; "Vy mai em..." dừng đúng ở Vy).
    // Token đầu tiên dùng danh sách chặn riêng (xưng hô/vai trò/số) nhưng vẫn cho qua các
    // token dịch vụ — "Cát" là tên người dù trùng âm "cắt".
    let nameTokCount = 0;
    const SVC_TOKENS = new Set();
    for (const s of seed.services) {
      for (const a of s.aliases) for (const w of tokens(fold(a))) SVC_TOKENS.add(w);
      for (const w of tokens(fold(s.name))) SVC_TOKENS.add(w);
    }
    const NAME_PRONOUN = new Set(["em", "anh", "chi", "minh", "toi", "tao", "ban"]);
    const NAME_HARD0 = new Set(["chi", "em", "be", "co", "chu", "bac", "di", "mo", "nguoi", "khach", "tho", "la", "ten",
      "muon", "lam", "dat", "cua", "cho", "voi", "cung", "va", "thi", "se", "da", "o", "tai", "luc", "khi", "nay", "kia", "hom", "ngay", "so",
      "um", "uh", "hum", "u", ...Object.keys(DIGIT), "muoi"]);
    const NAME_STOP = new Set(["sang", "trua", "chieu", "toi", "dem", "hom", "ngay", "tuan", "gio", "ruoi", "kem", "phut", "thang", "thu", "nhat", "luc",
      "lam", "dat", "muon", "qua", "di", "vao", "ghe",
      "cho", "voi", "cung", "va", "thi", "se", "da", "dang", "roi", "nua", "nha", "nhe", "ne", "oi", "cua", "la", "ten", "o", "tai", "khi", "ma", "nho", "so",
      "em", "be", "co", "chu", "bac", "tao", "minh", "toi", "ban", "nguoi", "khach", "tho",
      "um", "uh", "hum", "u", "nay", "mot", ...Object.keys(DIGIT), "muoi"]);
    const TIMEY_NEXT = new Set(["sang", "trua", "chieu", "toi", "dem", "hom", "ngay", "gio", "tuan"]);
    const isHintStart = (k) => (tk[k] === "y" || tk[k] === "i") && ["dai", "ngan", "grec"].includes(tk[k + 1] || "");
    for (let i = 0; i + 1 < tk.length && !out.customerName; i++) {
      if (!NAME_PRONOUN.has(tk[i])) continue;
      let j = i + 1;
      if (tk[j] === "ten") { j++; if (tk[j] === "la") j++; }
      else if (tk[j] === "la") j++;
      else continue;
      const idxs = [];
      for (let k = j; k < tk.length && idxs.length < 3; k++) {
        const t = tk[k];
        if (isHintStart(k)) break; // cụm "y dài / i ngắn" là gợi ý chính tả, không phải tên
        if (!idxs.length) { if (NAME_HARD0.has(t)) break; }
        else if (t === "mai") { if (!TIMEY_NEXT.has(tk[k + 1] || "")) break; }
        else if (NAME_STOP.has(t) || SVC_TOKENS.has(t)) break;
        idxs.push(k);
      }
      if (idxs.length) {
        out.customerName = capName(stripTail(idxs.map((k) => heardAt(k)).join(" ")));
        nameTokCount = idxs.length;
      }
    }
    // Đặt hộ người thứ ba (mẫu câu salon): "làm móng cho bé Na", "đặt cho chị Lan" —
    // người ĐƯỢC làm là khách của đơn. Quét theo token cho chắc: sau "cho" phải có xưng hô,
    // sau tên mà là "làm" thì đó là THỢ ("cho em bé Hân làm" = Hân làm), không lấy.
    if (!out.customerName) {
      const HONOR_TK = ["em", "be", "chi", "anh", "co", "chu"];
      for (let i = 0; i < tk.length && !out.customerName; i++) {
        if (tk[i] !== "cho") continue;
        let j = i + 1;
        while (j < tk.length && HONOR_TK.includes(tk[j])) j++;
        if (j === i + 1) continue;
        const candIdx = [];
        // "làm cho em chiều mai" là thời gian, không phải đặt hộ cho khách tên "Chiều":
        // token thời gian/dịch vụ là biên dừng, kể cả ở vị trí tên đầu tiên.
        while (j < tk.length && candIdx.length < 2 && !NAME_BLOCK.has(tk[j]) && tk[j] !== "lam" &&
               !NAME_STOP.has(tk[j]) && !(candIdx.length && SVC_TOKENS.has(tk[j]))) { candIdx.push(j); j++; }
        if (!candIdx.length || tk[j] === "lam") continue;
        out.customerName = capName(candIdx.map((k) => heardAt(k)).join(" "));
        nameTokCount = candIdx.length;
        out.bookedForOther = true;
      }
    }
    // Người đi cùng (đặt cho 2 người): "… với chị Lan" — ghi riêng + cờ, không gộp vào tên khách.
    const extra = (transcript || "").match(/(?:và|với|cùng)\s+(?:chị|anh|bé|em|cô|chú)\s+([A-Za-zÀ-ỹ]+(?:\s+[A-Za-zÀ-ỹ]+)?)/i);
    if (extra && !NAME_BLOCK.has(fold(extra[1].split(" ")[0]))) {
      const nm = capName(stripTail(extra[1]));
      if (nm !== out.customerName) { out.extraPerson = nm; out.uncertain.push("extraPerson"); }
    }
    // Hỏi trống lịch (mẫu câu salon): "mai còn trống lịch không" — không phải đặt đơn mới.
    if (/trong lich|con trong|con slot|het lich|con cho trong/.test(folded)) out.askAvailability = true;
    // SĐT trước để A3 dùng được (loại F).
    const digits = (transcript || "").replace(/[^\d]/g, " ");
    const phoneNum = digits.match(/\b0\d{9}\b/) || (transcript || "").replace(/\s+/g, "").match(/0\d{9}/);
    if (phoneNum) out.phone = phoneNum[0];
    else {
      const DIGWORD = { khong: "0", mot: "1", hai: "2", ba: "3", bon: "4", tu: "4", nam: "5", sau: "6", bay: "7", tam: "8", chin: "9" };
      let run = [];
      const flush = () => { if (run.length >= 9) out.phone = run.join(""); run = []; };
      for (const t of tk) { if (DIGWORD[t] !== undefined) run.push(DIGWORD[t]); else flush(); if (out.phone) break; }
      flush();
      if (out.phone && !(out.phone.length === 10 && out.phone.startsWith("0"))) out.phone = null;
    }
    // A3: khớp SĐT với sổ khách -> tên lấy từ hồ sơ.
    if (out.phone && seed.customers) {
      const book = seed.customers.find((c) => c.phone === out.phone);
      if (book && out.customerName !== book.name) {
        if (out.customerName) correct("customerName", out.customerName, book.name, "A3");
        out.customerName = book.name;
        out.nameFromBook = true;
      }
    }
    // A2 + A1 (VÁ 30/12): chip biến thể/chọn tên CHỈ áp cho tên ĐƠN đúng 1 token có cặp
    // biến thể thật trong bảng tên. Bản cũ áp máy móc lên âm tiết cuối của bất kỳ cụm nào
    // bị trích sai -> sinh cặp vô nghĩa "Tính Chiều Nay | Tính Chiều Nai" (áp i/y lên từ
    // chỉ thời gian "nay"). Tên nhiều token: chỉ nhận diện exact theo bảng combo, không
    // sinh chip. Gợi ý "y dài / i ngắn" (A2) vẫn thắng mọi chip.
    if (out.customerName && !out.nameFromBook) {
      const hintY = /\by\s+(dai|grec)\b/.test(folded), hintI = /\bi\s+ngan\b/.test(folded);
      if (nameTokCount === 1) {
        const single = out.customerName;
        const variant = /i$/i.test(single) ? single.slice(0, -1) + "y" : /y$/i.test(single) ? single.slice(0, -1) + "i" : null;
        const wantY = /y$/i.test(single);
        if ((hintY || hintI) && variant && variant.toLowerCase() !== single.toLowerCase()) {
          if ((hintY && !wantY) || (hintI && wantY)) {
            correct("customerName", single, variant, "A2");
            out.customerName = variant;
          }
          // Gợi ý khớp sẵn cách viết máy nghe -> giữ nguyên, không chip, không sửa.
        } else if (!hintY && !hintI) {
          // Chip ứng viên gần âm theo khóa âm miền Tây (gồm cả biến thể i/y khi có thật
          // trong bảng tên: Vi->Vy, Ly->Li) + tên phổ biến gần âm (Tính->Tuấn). Máy chỉ
          // GỢI Ý, không tự thay: chữ đã nghe luôn đứng đầu chip.
          const alts = nameAlternatives(single);
          if (alts.length) {
            out.choices.customerName = [single, ...alts];
            out.uncertain.push("customerName");
          }
        }
      } else if (nameTokCount > 1) {
        const comboKey = out.customerName.split(" ").map(spellKey).join(" ");
        if (VN_COMBO_KEYS.has(comboKey)) out.nameKnown = true;
      }
    }

    // Tiền (loại E): tiền lóng salon đọc ra số nhưng LUÔN gắn cờ để người xác nhận.
    // Có từ khoá tiền mà không đọc ra số -> cờ "money" (chỉ khi gần đó có con số thật,
    // tránh ca tên "Trâm" trùng âm "trăm" bị gắn cờ oan).
    out.money = parseMoney(tk);
    if (out.money && /lóng/.test(out.money.via) && !out.uncertain.includes("money")) out.uncertain.push("money");
    if (!out.money) {
      // Chỉ gắn cờ khi từ khoá tiền đứng đúng cú pháp số tiền (số ngay trước, hoặc
      // "trăm rưỡi/trăm nghìn"). Quét 3 token trước từng gắn cờ oan cho "mười giờ bé
      // Trâm làm" vì "trâm" gập dấu trùng "trăm" và "mười" nằm trong cửa sổ.
      const kwIdx = tk.findIndex((t, i) => ["trieu", "tram", "chuc"].includes(t) &&
        (DIGIT[tk[i - 1]] !== undefined || /^\d+$/.test(tk[i - 1] || "") || tk[i - 1] === "muoi" ||
          (t === "tram" && ["ruoi", "nghin", "ngan"].includes(tk[i + 1]))));
      if (kwIdx >= 0) out.uncertain.push("money");
    }

    // Từ vay (loại I)
    for (const w of Object.keys(LOANWORD_MANGLED)) {
      if (tk.includes(w)) { out.loanwords.push(LOANWORD_MANGLED[w]); correct("loanword", w, LOANWORD_MANGLED[w], "I"); }
    }
    for (const w of LOANWORDS) if (tk.includes(w) && !out.loanwords.includes(w)) out.loanwords.push(w);

    // Ô thiếu
    if (!out.services.length) out.missing.push("service");
    if (!out.staff && !out.anyStaff && !out.choices.staff) out.missing.push("staff");
    if (!out.dateISO) out.missing.push("date");
    if (!out.time) out.missing.push("time");
    if (!out.customerName) out.missing.push("customerName");
    if (!out.phone) out.missing.push("phone");
    delete out._timeParsed;
    return out;
  }

  return { fold, parseBooking, buildAutoDictionary, makeLearnedFix,
    buildStaffDictionary, makeLearnedStaffFix,
    _internals: { readNumber, parseDate, parseTime, parseMoney, levenshtein, nameSound, spellKey, southKey, toneSig, nameAlternatives, VN_NAMES, tokenVariants, englishRespell, genericRespell, isEnglishTok } };
});
