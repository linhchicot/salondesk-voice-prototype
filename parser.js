// SalonDesk — parser tiếng Việt cho đặt lịch bằng giọng nói (prototype).
// Đầu vào: transcript từ TinyASR. Đầu ra: các ô của đơn nháp + cờ thiếu/chưa chắc.
// Nguyên tắc: máy chỉ điền nháp, NGƯỜI xác nhận mới lưu. Ô bắt được kiểu gần đúng
// (fuzzy, ví dụ "uống tóc" -> "uốn tóc") bị đánh dấu "chưa chắc" để khách kiểm tra.
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) module.exports = factory();
  else root.SDParser = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Bỏ dấu tiếng Việt để so khớp (đ -> d). "uốn"->"uon", "uống"->"uong" (chênh 1 ký tự -> fuzzy lo).
  function fold(s) {
    return (s || "")
      .toLowerCase()
      .replace(/đ/g, "d").replace(/Đ/g, "d")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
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

  // ---- Số tiếng Việt (0..99, đủ cho giờ/phút) ----
  const DIGIT = { khong: 0, mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9 };
  // Đọc một cụm số tại vị trí i trong mảng token; trả {value, len} hoặc null.
  function readNumber(tk, i) {
    if (i >= tk.length) return null;
    const t = tk[i];
    if (/^\d+$/.test(t)) return { value: parseInt(t, 10), len: 1 };
    if (t === "muoi") { // mười [lăm/năm|X]
      let v = 10, len = 1;
      const n = tk[i + 1];
      if (n === "lam" || n === "nam") { v = 15; len = 2; }
      else if (DIGIT[n] !== undefined && n !== "khong") { v = 10 + DIGIT[n]; len = 2; }
      return { value: v, len };
    }
    if (DIGIT[t] !== undefined) {
      let v = DIGIT[t], len = 1;
      if (tk[i + 1] === "muoi") { // X mươi [Y | mốt | lăm]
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
    // Ngày theo giờ Việt Nam (demo Asia/Ho_Chi_Minh), dạng {y, m, d, weekday} weekday: 0=CN..6=T7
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

  function parseDate(folded, now) {
    const t = todayInShop(now);
    const tk = tokens(folded);
    const has = (seq) => folded.includes(seq);
    // ngày mốt / ngày kia phải bắt trước số "mốt/một"
    if (has("ngay mot")) return { ...addDays(t, 2), via: "ngày mốt" };
    if (has("ngay kia")) return { ...addDays(t, 3), via: "ngày kia" };
    if (has("hom nay")) return { ...t, via: "hôm nay" };
    if (has("ngay mai") || tk.includes("mai")) return { ...addDays(t, 1), via: "ngày mai" };
    // thứ trong tuần
    const WD = { "thu hai": 1, "thu ba": 2, "thu tu": 3, "thu nam": 4, "thu sau": 5, "thu bay": 6, "chu nhat": 0 };
    for (const [k, wd] of Object.entries(WD)) {
      if (has(k)) {
        let delta = (wd - t.weekday + 7) % 7;
        if (has("tuan sau")) delta = delta === 0 ? 7 : delta + 7;
        return { ...addDays(t, delta), via: k + (has("tuan sau") ? " tuần sau" : "") };
      }
    }
    // "chiều nay / sáng nay / tối nay" (không kèm thứ) -> hôm nay; để sau luật thứ-trong-tuần
    // vì "thứ sáu tuần này" cũng chứa token "nay".
    if (tk.includes("nay")) return { ...t, via: "nay (hôm nay)" };
    // ngày cụ thể: "ngay 15" hoặc "15 thang 12"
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
    return null;
  }

  // ---- Giờ ----
  function parseTime(folded) {
    const tk = tokens(folded);
    const buoi = tk.includes("chieu") ? "chieu" : tk.includes("toi") ? "toi" : tk.includes("trua") ? "trua" : tk.includes("sang") ? "sang" : tk.includes("dem") ? "toi" : null;
    for (let i = 0; i < tk.length; i++) {
      if (tk[i] !== "gio") continue;
      const hNum = readNumber(tk, i - 1 >= 0 ? i - 1 : i); // số đứng ngay trước "giờ"
      // readNumber đọc tại vị trí bắt đầu cụm số; cụm số có thể dài 1-3 token kết thúc ngay trước "gio"
      let hour = null;
      for (let start = Math.max(0, i - 3); start < i; start++) {
        const r = readNumber(tk, start);
        if (r && start + r.len === i) { hour = r.value; break; }
      }
      if (hour === null) continue;
      let minute = 0, j = i + 1, uncertain = false;
      if (tk[j] === "ruoi") { minute = 30; j++; }
      else if (tk[j] === "kem") {
        const r = readNumber(tk, j + 1);
        if (r) { minute = 60 - r.value; hour -= 1; j += 1 + r.len; }
      } else {
        const r = readNumber(tk, j);
        if (r && r.value !== hour) { minute = r.value; j += r.len; if (tk[j] === "phut") j++; }
        else if (tk[j] === "phut") { j++; }
      }
      if (buoi === "chieu" || buoi === "toi") { if (hour < 12) hour += 12; }
      else if (buoi === "sang" && hour === 12) hour = 0;
      else if (buoi === "trua" && hour < 11 && hour > 0) hour += 12;
      if (hour < 0 || hour > 23 || minute > 59) return null;
      return { time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, buoi, uncertain };
    }
    return null;
  }

  // ---- Dịch vụ / thợ: khớp chính xác trên bản bỏ dấu, rồi fuzzy ----
  function matchPhrase(tk, phraseTk) {
    // khớp chính xác dãy token
    outer: for (let i = 0; i + phraseTk.length <= tk.length; i++) {
      for (let k = 0; k < phraseTk.length; k++) if (tk[i + k] !== phraseTk[k]) continue outer;
      return { at: i, fuzzy: false };
    }
    // fuzzy: chỉ cho cụm >= 2 token; ít nhất 1 token khớp tuyệt đối, mỗi token lệch <= 2,
    // tổng lệch <= 2. Bắt được "uong toc"->"uon toc" (uống tóc) và "son gheo"->"son gel"
    // (lệch thật đo từ TinyASR) mà vẫn chặn "dep toi"->"ep toc" (không token nào khớp tuyệt đối).
    if (phraseTk.length < 2) return null;
    for (let i = 0; i + phraseTk.length <= tk.length; i++) {
      let edits = 0, exact = 0, ok = true;
      for (let k = 0; k < phraseTk.length; k++) {
        const a = tk[i + k], b = phraseTk[k];
        if (a === b) { exact++; continue; }
        const d = levenshtein(a, b);
        if (d > 2) { ok = false; break; }
        edits += d;
        if (edits > 2) { ok = false; break; }
      }
      if (ok && edits >= 1 && exact >= 1) return { at: i, fuzzy: true };
    }
    return null;
  }

  function parseBooking(transcript, seed, now) {
    now = now || new Date();
    const folded = fold(transcript);
    const tk = tokens(folded);
    const out = {
      transcript, services: [], staff: null, anyStaff: false,
      dateISO: null, dateLabel: null, time: null,
      customerName: null, phone: null, missing: [], uncertain: []
    };
    // Dịch vụ
    const used = new Set();
    for (const svc of seed.services) {
      let best = null;
      for (const alias of svc.aliases) {
        const m = matchPhrase(tk, tokens(fold(alias)));
        if (m && (!best || (best.fuzzy && !m.fuzzy))) best = { ...m, alias };
        if (best && !best.fuzzy) break;
      }
      if (best && !used.has(svc.id)) {
        used.add(svc.id);
        out.services.push({ id: svc.id, name: svc.name, price: svc.price, via: best.fuzzy ? "fuzzy" : "exact", heardAs: best.alias });
        if (best.fuzzy) out.uncertain.push("service:" + svc.id);
      }
    }
    // Thợ
    if (/tho nao cung duoc|ai (lam )?cung duoc|tho nao cung ok/.test(folded)) out.anyStaff = true;
    if (!out.anyStaff) {
      for (const st of seed.staff) {
        const nameF = fold(st.name);
        for (let idx = tk.indexOf(nameF); idx >= 0 && !out.staff; idx = tk.indexOf(nameF, idx + 1)) {
          // tránh bắt nhầm tên thợ khi nó là tên khách ("em là Lan") — nếu đứng sau "la/ten" thì là khách
          const prev = tk[idx - 1], next = tk[idx + 1];
          if (prev === "la" || prev === "ten") continue;
          // tránh bắt nhầm ngữ cảnh số đếm ("hai trăm nghìn") — "tram" là thợ Trâm nhưng cũng là "trăm"
          if ((prev && (DIGIT[prev] !== undefined || /^\d+$/.test(prev))) || ["muoi", "nghin", "trieu", "dong"].includes(next)) continue;
          // tên thợ phải có ngữ cảnh thợ: đứng sau bé/chị/anh/em/thợ, hoặc đứng trước "làm"
          const HONOR = ["be", "chi", "anh", "em", "tho", "ban"];
          if (!HONOR.includes(prev) && next !== "lam") continue;
          out.staff = { id: st.id, name: st.name, via: "exact" };
          break;
        }
      }
    }
    // Ngày / giờ
    const d = parseDate(folded, now);
    if (d) { out.dateISO = iso(d); out.dateLabel = labelVN(d); }
    const tm = parseTime(folded);
    if (tm) { out.time = tm.time; if (tm.uncertain) out.uncertain.push("time"); }
    // Tên khách (dùng bản gốc để giữ hoa/thường + dấu)
    const nameMatch = (transcript || "").match(/(?:em|anh|chị|mình|tôi)\s+(?:là|tên(?:\s+là)?)\s+([A-ZÀ-Ỹ][a-zà-ỹ]+(?:\s+[A-ZÀ-Ỹ][a-zà-ỹ]+){0,2})/i);
    if (nameMatch) out.customerName = nameMatch[1].trim();
    // SĐT: dạng số trong transcript
    const digits = (transcript || "").replace(/[^\d]/g, " ");
    const phoneNum = digits.match(/\b0\d{9}\b/) || (transcript || "").replace(/\s+/g, "").match(/0\d{9}/);
    if (phoneNum) out.phone = phoneNum[0];
    else {
      // SĐT đọc bằng chữ: dãy từ số dài >= 9
      const DIGWORD = { khong: "0", mot: "1", hai: "2", ba: "3", bon: "4", tu: "4", nam: "5", sau: "6", bay: "7", tam: "8", chin: "9" };
      let run = [];
      const flush = () => { if (run.length >= 9) out.phone = run.join(""); run = []; };
      for (const t of tk) { if (DIGWORD[t] !== undefined) run.push(DIGWORD[t]); else flush(); if (out.phone) break; }
      flush();
      if (out.phone && !(out.phone.length === 10 && out.phone.startsWith("0"))) out.phone = null;
    }
    // Ô thiếu
    if (!out.services.length) out.missing.push("service");
    if (!out.staff && !out.anyStaff) out.missing.push("staff");
    if (!out.dateISO) out.missing.push("date");
    if (!out.time) out.missing.push("time");
    if (!out.customerName) out.missing.push("customerName");
    if (!out.phone) out.missing.push("phone");
    return out;
  }

  return { fold, parseBooking, _internals: { readNumber, parseDate, parseTime, levenshtein } };
});
