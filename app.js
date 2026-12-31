// SalonDesk — prototype "nút nói đặt lịch" (bản White).
// Nhận dạng: TinyASR WebAssembly, chạy 100% trên máy khách. Model tiếng Việt (35 MB)
// chỉ tải khi bấm micro lần đầu, có thanh tiến độ, sau đó cache lại (Cache Storage + SW).
"use strict";
const $ = (id) => document.getElementById(id);
const seed = window.SDSeed, Parser = window.SDParser;
/* Học từ khách sửa thẻ nháp (loại L, 31/12): khách đổi dịch vụ máy đoán sai thành
   đúng lúc xác nhận -> cặp (dạng nghe sai -> dịch vụ đúng) lưu vào từ điển riêng của
   tiệm, lần sau parser tự áp với cổng ngữ cảnh + diff + cờ chưa chắc. Prototype lưu
   localStorage trên máy khách; bản thật lưu server theo tiệm (BAO-CAO mục 15) —
   parser chỉ nhận danh sách qua seed.learnedFixes nên đổi nơi lưu không đổi logic. */
const LEARNED_KEY = "sd-voice-learned-fixes-v1";
function loadLearnedFixes() {
  try { return JSON.parse(localStorage.getItem(LEARNED_KEY) || "[]"); } catch (e) { return []; }
}
seed.learnedFixes = loadLearnedFixes();
function learnFromCorrection() {
  if (!lastParsed) return null;
  const guessed = lastParsed.services || [];
  const finalIds = [...draft.services];
  const removed = guessed.filter((g) => !finalIds.includes(g.id));
  const added = finalIds.filter((id) => !guessed.some((g) => g.id === id))
    .map((id) => seed.services.find((x) => x.id === id)).filter(Boolean);
  // Chỉ học khi tín hiệu rõ: đổi 1-1 (máy đoán A, khách sửa thành B), hoặc máy không
  // đoán được dịch vụ nào mà khách chọn đúng 1 và có cụm lạ máy đã gắn cờ.
  let heard = null, target = null;
  if (removed.length === 1 && added.length === 1) {
    const corr = (lastParsed.corrections || []).find((c) => c.to === removed[0].name);
    heard = corr ? corr.from : (removed[0].via !== "exact" ? removed[0].heardAs : null);
    target = added[0];
  } else if (!guessed.length && added.length === 1 && (lastParsed.unknownTerms || []).length) {
    heard = lastParsed.unknownTerms[0];
    target = added[0];
  }
  if (!heard || !target) return null;
  const entry = Parser.makeLearnedFix(heard, target, seed);
  if (!entry) return null;
  return saveLearnedEntry(entry);
}
function saveLearnedEntry(entry) {
  const list = loadLearnedFixes();
  const dup = list.find((x) => (x.type || "service") === (entry.type || "service") &&
    x.heard === entry.heard && x.serviceId === entry.serviceId && x.staffId === entry.staffId);
  if (dup) dup.count = (dup.count || 1) + 1; else list.push(entry);
  try { localStorage.setItem(LEARNED_KEY, JSON.stringify(list.slice(-200))); } catch (e) {}
  seed.learnedFixes = list;
  return entry;
}
/* Học tên thợ từ khách sửa thẻ (loại L cho thợ, ca Trâm/Chăm 31/12): máy đoán sai
   hoặc không nhận được tên trong vai trò thợ, khách tự chọn đúng thợ rồi chốt thẻ
   -> cặp (dạng nghe sai -> thợ đúng) vào từ điển riêng của tiệm. Không học khi máy
   đã chắc exact mà khách chỉ đổi ý chọn thợ khác, và không học từ chip đồng âm
   trong roster (My/Mi, Trâm/Chăm cùng có mặt) để lần sau máy không đoán thay khách. */
function learnStaffFromCorrection() {
  if (!lastParsed || !draft.staff || draft.anyStaff) return null;
  if (lastParsed.choices && lastParsed.choices.staff) return null;
  const parsedId = lastParsed.staff && lastParsed.staff.id;
  if (parsedId === draft.staff) return null;
  if (parsedId && !(lastParsed.uncertain || []).includes("staff")) return null;
  const heard = (lastParsed.staffHeardCandidate && lastParsed.staffHeardCandidate.heard) ||
    (lastParsed.staff && lastParsed.staff.heardAs);
  const target = seed.staff.find((x) => x.id === draft.staff);
  if (!heard || !target) return null;
  const entry = Parser.makeLearnedStaffFix(heard, target, seed);
  if (!entry) return null;
  return saveLearnedEntry(entry);
}
const MODEL_FILE = "vi.tzf", MODEL_MB = 35.1;
const CACHE_NAME = "tinyasr-assets-v3";
// 31/12 pilot9: model đã thay bằng bản blend9 B3 (soup4 65% + soup7 35%) — dọn cache asset đời trước
// để máy khách không tiếp tục dùng model cũ theo URL cũ.
if (window.caches) { try { caches.keys().then((ks) => ks.forEach((k) => { if (k.startsWith("tinyasr-assets-") && k !== CACHE_NAME) caches.delete(k); })).catch(() => {}); } catch (e) {} }
/* TUNING 30/12 — KẾT QUẢ ĐO (tests/bench-asr.mjs + tests/wer.py, chi tiết BAO-CAO.md mục 7):
   Trên 4 file có đáp án tuyệt đối (115 từ), WER gộp: beam1 = 2.6% (tốt nhất), beam4 = 6.9%,
   beam8 = 6.9%. Beam lớn KHÔNG giúp bản web này — nó còn đổi dạng số ("250.000 đồng" thay vì
   chữ viết) và không sửa được các lỗi gần âm (sơn gheo, petention...). Giọng thật của Boss
   (RMS 0.043, nhỏ tiếng) thì mọi beam đều nát khi có nhiễu — gốc lỗi nằm ở tầng thu âm/model,
   không phải beam. Vì vậy DEFAULT_BEAM = 1 (greedy, nhanh nhất, RTF 0.25). ?beam=N vẫn ghi đè để đo.
   - PREP: đệm im lặng 300ms làm WER TỆ đi (2.6% -> 5.2%: đệm làm lệch VAD, "9" thành "chín",
     SĐT bị gộp token) nên padMs = 0. Chuẩn hoá RMS giữ lại: 0 ca hại trên 15+ lượt đo, transcript
     y hệt trên file chuẩn, và là bảo hiểm cho ca micro điện thoại nhỏ tiếng (RMS 0.043 như giọng
     Boss) mà bench file chuẩn không mô phỏng được. Thu âm đã đổi sang PCM thô WebAudio (bỏ
     MediaRecorder/opus: opus tốn +0.8đ WER, riêng file giọng Boss 5.3% -> 10.5%). */
const DEFAULT_BEAM = 1;
const BEAM = (() => { const b = parseInt(new URLSearchParams(location.search).get("beam") || "", 10); return Number.isFinite(b) && b >= 0 ? b : DEFAULT_BEAM; })();
const PREP = { padMs: 0, normalize: true, targetRms: 0.08, maxGain: 10 };

/* ---------------- TinyASR engine (worker) ---------------- */
const Engine = {
  worker: null, ready: false, modelLoaded: false,
  pending: null, // {resolve, reject, words:[]}
  async fetchCached(url, onProgress) {
    let cache = null;
    try { cache = await caches.open(CACHE_NAME); const hit = await cache.match(url); if (hit) return hit.arrayBuffer(); } catch (e) {}
    const r = await fetch(url);
    if (!r.ok) throw new Error(url + ": " + r.status);
    const total = +r.headers.get("content-length") || 0;
    let buf;
    if (onProgress && r.body && total) {
      const rd = r.body.getReader(), parts = []; let got = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress(got, total); }
      buf = await new Blob(parts).arrayBuffer();
    } else buf = await r.arrayBuffer();
    if (cache) { try { await cache.put(url, new Response(buf.slice(0), { headers: { "Content-Type": "application/octet-stream" } })); } catch (e) {} }
    return buf;
  },
  async gunzip(buf) {
    const ds = new DecompressionStream("gzip");
    return await new Response(new Blob([buf]).stream().pipeThrough(ds)).arrayBuffer();
  },
  async init(onProgress) {
    if (this.ready) return;
    const getWasm = async (name) => {
      try {
        const b = await this.fetchCached(name + "-relaxed.wasm");
        if (await WebAssembly.validate(new Uint8Array(b.slice(0)))) return b;
      } catch (e) {}
      return this.fetchCached(name + ".wasm");
    };
    const [wasm, vadGz, paraGz] = await Promise.all([
      getWasm("tinyasr"),
      this.fetchCached("models/silero_vad.onnx.gz"),
      this.fetchCached("models/tinypar.tpar.gz").catch(() => null)
    ]);
    const [vad, para] = [await this.gunzip(vadGz), paraGz ? await this.gunzip(paraGz) : null];
    this.worker = new Worker("asr-worker.js");
    this.worker.onmessage = (ev) => this.onMsg(ev.data);
    await new Promise((resolve, reject) => {
      this._initResolve = resolve;
      this.worker.postMessage({ type: "init", wasm, vad, para, mt: null, threads: 1, helper: "", beam: BEAM },
        [wasm, vad].concat(para ? [para] : []));
      setTimeout(() => reject(new Error("Quá thời gian khởi động bộ nghe")), 30000);
    });
    this.ready = true;
    // Tải model tiếng Việt (có tiến độ)
    const gz = await this.fetchCached("models/" + MODEL_FILE + ".gz", onProgress);
    const buf = await this.gunzip(gz);
    await new Promise((resolve) => {
      this._modelResolve = resolve;
      this.worker.postMessage({ type: "model", file: MODEL_FILE, buf }, [buf]);
    });
    this.modelLoaded = true;
  },
  onMsg(m) {
    if (m.type === "ready") { this._initResolve && this._initResolve(); }
    else if (m.type === "loaded") { this._modelResolve && this._modelResolve(); }
    else if (m.type === "events" && this.pending) {
      for (const e of m.ev) if (e.type === "commit") this.pending.words.push(...e.words);
    }
    else if (m.type === "progress" && this.pending) { this.pending.onProgress && this.pending.onProgress(m.done); }
    else if (m.type === "filedone" && this.pending) {
      const p = this.pending; this.pending = null;
      const text = p.words.map((w, i) => (i && !w.join ? " " : "") + w.text).join("").replace(/\s*\n\s*/g, " ").trim();
      p.resolve({ text, rtf: m.rtf, lang: m.lang });
    }
    else if (m.type === "error" && this.pending) { const p = this.pending; this.pending = null; p.reject(new Error(m.text)); }
  },
  transcribe(float32) {
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject, words: [], onProgress: null };
      const x = float32.slice(0);
      this.worker.postMessage({ type: "file", file: MODEL_FILE, lang: "vi", x }, [x.buffer]);
    });
  }
};

/* ---------------- Âm thanh: về 16 kHz mono ---------------- */
async function bufferTo16k(decoded) {
  const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
  const src = off.createBufferSource(); src.buffer = decoded;
  src.connect(off.destination); src.start();
  const rendered = await off.startRendering();
  return rendered.getChannelData(0);
}
async function decodeTo16k(blob) {
  const ab = await blob.arrayBuffer();
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  try {
    const decoded = await ctx.decodeAudioData(ab);
    return await bufferTo16k(decoded);
  } finally { ctx.close(); }
}
// PCM thô (Float32, sampleRate bất kỳ) -> 16 kHz mono, qua cùng bộ resample như decodeTo16k.
async function pcmTo16k(pcm, sampleRate) {
  if (sampleRate === 16000) return pcm;
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  try {
    const buf = ctx.createBuffer(1, pcm.length, sampleRate);
    buf.copyToChannel(pcm, 0);
    return await bufferTo16k(buf);
  } finally { ctx.close(); }
}

/* Tiền xử lý PCM 16 kHz trước khi đưa vào bộ nghe (TUNING 30/12):
   - khử DC (trừ trung bình) — micro điện thoại hay lệch DC, làm VAD/đặc trưng lệch theo.
   - chuẩn hoá RMS về targetRms (giới hạn hệ số khuếch đại, chống clip ở 0,95) — giọng nói
     xa/gần micro cho mức âm rất khác nhau; bản cũ đưa thẳng vào model.
   - đệm im lặng padMs ở hai đầu — tránh cụt chữ đầu/cuối khi khách bấm nói rồi nói ngay. */
function prepPcm(pcm, opts) {
  const o = Object.assign({ padMs: 0, normalize: false, targetRms: 0.08, maxGain: 10 }, opts || {});
  let x = pcm;
  let mean = 0; for (let i = 0; i < x.length; i++) mean += x[i];
  mean = x.length ? mean / x.length : 0;
  let out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] - mean;
  if (o.normalize) {
    let sq = 0; for (let i = 0; i < out.length; i++) sq += out[i] * out[i];
    const rms = Math.sqrt(sq / Math.max(1, out.length));
    if (rms > 1e-5) {
      let g = Math.min(o.targetRms / rms, o.maxGain);
      if (g > 1.01 || g < 0.99) {
        for (let i = 0; i < out.length; i++) {
          let v = out[i] * g;
          out[i] = v > 0.95 ? 0.95 : v < -0.95 ? -0.95 : v;
        }
      }
    }
  }
  if (o.padMs > 0) {
    const pad = Math.round(16000 * o.padMs / 1000);
    const padded = new Float32Array(out.length + pad * 2);
    padded.set(out, pad);
    out = padded;
  }
  return out;
}

/* ---------------- Trạng thái đơn nháp ---------------- */
const draft = { services: new Set(), staff: null, anyStaff: false };
const fmtVND = (n) => n.toLocaleString("vi-VN") + "đ";

function renderServiceChips(unsureIds) {
  const box = $("svcChips"); box.innerHTML = "";
  for (const s of seed.services) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip" + (draft.services.has(s.id) ? " on" : "") + (unsureIds && unsureIds.has(s.id) && draft.services.has(s.id) ? " unsure" : "");
    b.innerHTML = `${s.name}<small>${fmtVND(s.price)}</small>`;
    b.onclick = () => { draft.services.has(s.id) ? draft.services.delete(s.id) : draft.services.add(s.id); renderServiceChips(null); refreshFlags(); };
    box.appendChild(b);
  }
  let total = 0; for (const id of draft.services) { const s = seed.services.find((x) => x.id === id); if (s) total += s.price; }
  $("totalLine").textContent = draft.services.size ? `Tạm tính: ${fmtVND(total)}` : "";
}
function renderStaffChips() {
  const box = $("staffChips"); box.innerHTML = "";
  const mk = (label, val, any) => {
    const b = document.createElement("button");
    b.type = "button";
    const on = any ? draft.anyStaff : draft.staff === val;
    b.className = "chip" + (on ? " on" : ""); b.textContent = label;
    b.onclick = () => { if (any) { draft.anyStaff = true; draft.staff = null; } else { draft.staff = val; draft.anyStaff = false; } renderStaffChips(); refreshFlags(); };
    box.appendChild(b);
  };
  for (const st of seed.staff) mk(st.name, st.id, false);
  mk("Thợ nào cũng được", null, true);
}
function refreshFlags(parsed) {
  const unsureSvc = parsed ? new Set(parsed.uncertain.filter((u) => u.startsWith("service:")).map((u) => u.slice(8))) : null;
  if (unsureSvc) renderServiceChips(unsureSvc);
  $("flagService").hidden = draft.services.size > 0;
  $("unsureService").hidden = !(unsureSvc && unsureSvc.size && draft.services.size);
  $("flagStaff").hidden = !!(draft.staff || draft.anyStaff);
  $("flagDate").hidden = !!$("inDate").value;
  $("flagTime").hidden = !!$("inTime").value;
  $("flagName").hidden = !!$("inName").value.trim();
  $("inDate").classList.toggle("missing", !$("inDate").value);
  $("inTime").classList.toggle("missing", !$("inTime").value);
  $("inName").classList.toggle("missing", !$("inName").value.trim());
}
let lastParsed = null;
/* Lớp hiệu chỉnh (parser.js) sửa gì thì phải KHOE ra: danh sách diff "chữ gốc -> chữ sửa"
   ngay dưới hộp transcript, để người xác nhận thấy máy đã động vào chỗ nào (nguyên tắc
   cứng của Boss: máy chỉ điền nháp, người là chốt cuối). */
function renderFixes(parsed) {
  const box = $("fixBox"), ul = $("fixList");
  ul.innerHTML = "";
  box.hidden = !parsed.corrections.length;
  for (const c of parsed.corrections) {
    const li = document.createElement("li");
    li.textContent = `“${c.from}” → “${c.to}”`;
    ul.appendChild(li);
  }
}
/* Tên đồng âm chính tả (Vi/Vy, My/Mi) KHÔNG đoán: hiện chip cho người dùng chạm chọn.
   Chỉ khi roster/sổ khách có đúng một biến thể, hoặc khách đọc "y dài/i ngắn", parser
   mới tự điền — các đường đó nằm trong parser.js (luật A1/A2/A3). */
function renderChoices(parsed) {
  const nw = $("nameChoiceWrap"), nb = $("nameChoices");
  nb.innerHTML = "";
  const nc = (parsed.choices && parsed.choices.customerName) || null;
  nw.hidden = !nc;
  if (nc) for (const v of nc) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip" + ($("inName").value === v ? " on" : ""); b.textContent = v;
    b.onclick = () => { $("inName").value = v; renderChoices(parsed); refreshFlags(null); };
    nb.appendChild(b);
  }
  const sw = $("staffChoiceWrap"), sb = $("staffChoices");
  sb.innerHTML = "";
  const sc = (parsed.choices && parsed.choices.staff) || null;
  sw.hidden = !sc;
  $("unsureStaff").hidden = !sc;
  if (sc) for (const nm of sc) {
    const st = seed.staff.find((s) => s.name === nm);
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip"; b.textContent = nm;
    b.onclick = () => { if (st) { draft.staff = st.id; draft.anyStaff = false; } sw.hidden = true; $("unsureStaff").hidden = true; renderStaffChips(); refreshFlags(null); };
    sb.appendChild(b);
  }
}
function fillDraft(parsed) {
  lastParsed = parsed;
  draft.services = new Set(parsed.services.map((s) => s.id));
  draft.staff = parsed.staff ? parsed.staff.id : null;
  draft.anyStaff = parsed.anyStaff;
  renderServiceChips(null); renderStaffChips();
  if (parsed.dateISO) $("inDate").value = parsed.dateISO;
  if (parsed.time) $("inTime").value = parsed.time;
  if (parsed.customerName) $("inName").value = parsed.customerName;
  if (parsed.phone) $("inPhone").value = parsed.phone;
  renderFixes(parsed);
  renderChoices(parsed);
  $("moneyLine").textContent = parsed.money
    ? `Số tiền máy nghe được trong câu nói: ${fmtVND(parsed.money.amount)}${/lóng/.test(parsed.money.via) ? " (khách đọc bằng tiếng lóng — kiểm tra giúp)" : ""}`
    : "";
  const notes = [];
  if (parsed.bookedForOther) notes.push("Đơn này đặt hộ cho người khác.");
  if (parsed.extraPerson) notes.push(`Có thêm người đi cùng: ${parsed.extraPerson} — tiệm sẽ ghi chú để chuẩn bị.`);
  if (parsed.askAvailability) notes.push("Câu này giống đang HỎI trống lịch hơn là đặt luôn — kiểm tra giúp.");
  if (parsed.reschedule) notes.push("Câu này giống HỦY/DỜI lịch hẹn cũ — kiểm tra giúp, đừng tạo đơn mới trùng.");
  if (parsed.unknownTerms && parsed.unknownTerms.length) notes.push(`Có dịch vụ tiệm chưa có trong thực đơn (${parsed.unknownTerms.join(", ")}) — máy giữ nguyên lời khách, không tự bịa.`);
  if (parsed.nameFromBook) notes.push("Tên lấy từ sổ khách cũ theo số điện thoại, không lấy từ giọng nói.");
  $("noteLine").textContent = notes.join(" ");
  refreshFlags(parsed);
}

/* Mức âm đầu vào: RMS của PCM THÔ (trước chuẩn hoá). File giọng Boss đo RMS 0,043 —
   nhỏ tiếng; ca ồn/nói nhỏ mà máy vẫn im lặng điền nháp như chắc chắn là lừa người dùng.
   Dưới ngưỡng này thẻ nháp phải hiện dòng nhắc kiểm tra lại (Boss chốt 30/12). */
function rmsOf(pcm) {
  let sq = 0; for (let i = 0; i < pcm.length; i++) sq += pcm[i] * pcm[i];
  return Math.sqrt(sq / Math.max(1, pcm.length));
}
const LOW_RMS = 0.05;
function noteLowVolume(pcm) {
  if (rmsOf(pcm) >= LOW_RMS) return;
  const el = $("noteLine");
  const msg = "Chỗ ồn nghe chưa rõ (tiếng hơi nhỏ hoặc xung quanh ồn) — bạn kiểm lại giúp tiệm nhé.";
  el.textContent = el.textContent ? msg + " " + el.textContent : msg;
}

/* ---------------- Luồng giọng nói ---------------- */
function setStatus(t) { $("voiceStatus").textContent = t; }

/* Thu âm PCM THÔ bằng WebAudio (TUNING 30/12): bản cũ dùng MediaRecorder (webm/opus nén,
   bitrate mặc định) rồi mới giải nén — mất chi tiết giọng ngay từ cửa vào. Đường mới lấy
   mẫu Float32 trực tiếp từ micro, tắt DSP của trình duyệt (echo/noise/AGC tự động hay bóp
   méo giọng nói gần) và tự chuẩn hoá mức âm ở prepPcm. Dự phòng: ScriptProcessor khi không
   có AudioWorklet, cuối cùng mới quay về MediaRecorder. */
async function startPcmCapture() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
  });
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  const src = ctx.createMediaStreamSource(stream);
  const mute = ctx.createGain(); mute.gain.value = 0;
  src.connect(mute); mute.connect(ctx.destination);
  const chunks = []; let total = 0;
  const push = (d) => { const c = new Float32Array(d); chunks.push(c); total += c.length; };
  let node = null, mode = "worklet";
  try {
    await ctx.audioWorklet.addModule("pcm-worklet.js");
    node = new AudioWorkletNode(ctx, "sd-pcm-capture");
    node.port.onmessage = (e) => push(e.data);
    src.connect(node);
  } catch (e) {
    mode = "script";
    node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = (ev) => push(ev.inputBuffer.getChannelData(0));
    src.connect(node); node.connect(mute);
  }
  return {
    mode,
    async stop() {
      stream.getTracks().forEach((t) => t.stop());
      try { node.disconnect(); } catch (e) {}
      const sr = ctx.sampleRate;
      try { await ctx.close(); } catch (e) {}
      const all = new Float32Array(total);
      let off = 0; for (const c of chunks) { all.set(c, off); off += c.length; }
      return pcmTo16k(all, sr);
    }
  };
}
async function startMediaRecorderCapture() { // dự phòng cuối khi WebAudio không dùng được
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream);
  const chunks = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  const done = new Promise((r) => { rec.onstop = r; });
  rec.start();
  return {
    mode: "mediarecorder",
    async stop() {
      rec.stop(); await done;
      stream.getTracks().forEach((t) => t.stop());
      return decodeTo16k(new Blob(chunks, { type: rec.mimeType }));
    }
  };
}
let capture = null;

async function ensureModel() {
  if (Engine.modelLoaded) return;
  $("dlWrap").style.display = "block";
  $("micBtn").disabled = true;
  setStatus("Lần đầu dùng giọng nói: đang tải bộ nghe tiếng Việt (35 MB, chỉ tải một lần)…");
  try {
    await Engine.init((got, total) => {
      const pct = Math.round((got / total) * 100);
      $("dlBar").value = pct;
      $("dlText").textContent = `Đang tải bộ nghe tiếng Việt… ${pct}% (${(got / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB)`;
    });
    $("dlText").textContent = "Đã tải xong — từ giờ dùng offline, không cần mạng.";
    setTimeout(() => { $("dlWrap").style.display = "none"; }, 1200);
  } finally { $("micBtn").disabled = false; }
}

async function startRecording() {
  try { capture = await startPcmCapture(); }
  catch (e) { capture = await startMediaRecorderCapture(); }
  $("micBtn").classList.add("recording"); $("micLabel").textContent = "Đang nghe… bấm để dừng";
  setStatus("Đang nghe… nói xong thì bấm nút lần nữa.");
}
async function stopRecording() {
  const cap = capture; capture = null;
  $("micBtn").classList.remove("recording"); $("micLabel").textContent = "Bấm để nói";
  setStatus("Đang nghe lại và chép ra chữ…");
  try {
    const pcm = await cap.stop();
    const { text, rtf } = await Engine.transcribe(prepPcm(pcm, PREP));
    showTranscript(text);
    fillDraft(Parser.parseBooking(text, seed, new Date()));
    noteLowVolume(pcm);
    setStatus(`Đã điền nháp xong (chép nhanh gấp ${(1 / Math.max(rtf, 0.001)).toFixed(0)} lần thời gian thật). Kiểm tra đơn bên dưới nhé!`);
  } catch (err) { setStatus("Có lỗi khi chép giọng nói: " + err.message); }
}
function showTranscript(text) {
  $("transcriptBox").style.display = "block";
  $("transcriptText").textContent = text || "(chưa nghe rõ — thử nói lại gần máy hơn)";
}

$("micBtn").addEventListener("click", async () => {
  try {
    if (capture) { await stopRecording(); return; }
    await ensureModel();
    await startRecording();
  } catch (err) {
    setStatus("Chưa dùng được micro: " + err.message + " — bạn vẫn gõ tay ở đơn bên dưới được nhé.");
  }
});
$("fileIn").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    await ensureModel();
    setStatus("Đang chép file ghi âm…");
    const pcm = await decodeTo16k(f);
    const { text } = await Engine.transcribe(prepPcm(pcm, PREP));
    showTranscript(text);
    fillDraft(Parser.parseBooking(text, seed, new Date()));
    noteLowVolume(pcm);
    setStatus("Đã điền nháp từ file ghi âm. Kiểm tra đơn bên dưới nhé!");
  } catch (err) { setStatus("Có lỗi với file ghi âm: " + err.message); }
});

/* ---------------- Xác nhận ---------------- */
$("confirmBtn").addEventListener("click", () => {
  const miss = [];
  if (!draft.services.size) miss.push("dịch vụ");
  if (!$("inDate").value) miss.push("ngày");
  if (!$("inTime").value) miss.push("giờ");
  if (!$("inName").value.trim()) miss.push("tên của bạn");
  refreshFlags(null);
  if (miss.length) { $("formMsg").textContent = "Còn thiếu: " + miss.join(", ") + ". Bạn bổ sung giúp tiệm nhé."; return; }
  $("formMsg").textContent = "";
  learnFromCorrection(); // khách vừa chốt thẻ nháp = sự thật để học (loại L dịch vụ)
  learnStaffFromCorrection(); // ...và loại L cho tên thợ (ca Trâm/Chăm)
  const svcs = [...draft.services].map((id) => seed.services.find((s) => s.id === id));
  const staffName = draft.anyStaff ? "Thợ nào cũng được" : (seed.staff.find((s) => s.id === draft.staff) || {}).name || "Chưa chọn";
  const total = svcs.reduce((a, s) => a + s.price, 0);
  const d = new Date($("inDate").value + "T12:00:00");
  const rec = {
    services: svcs.map((s) => s.name), staff: staffName,
    date: $("inDate").value, time: $("inTime").value,
    name: $("inName").value.trim(), phone: $("inPhone").value.trim(), total, at: new Date().toISOString()
  };
  try {
    const arr = JSON.parse(localStorage.getItem("sd-voice-bookings") || "[]");
    arr.push(rec); localStorage.setItem("sd-voice-bookings", JSON.stringify(arr));
  } catch (e) {}
  $("successDetail").innerHTML =
    `<b>Dịch vụ:</b> ${rec.services.join(", ")}<br><b>Thợ:</b> ${rec.staff}<br>` +
    `<b>Thời gian:</b> ${d.toLocaleDateString("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" })} lúc ${rec.time}<br>` +
    `<b>Khách:</b> ${rec.name}${rec.phone ? " — " + rec.phone : ""}<br><b>Tạm tính:</b> ${fmtVND(total)}`;
  $("draftCard").style.display = "none";
  $("voiceCard").style.display = "none";
  $("successCard").style.display = "block";
  window.scrollTo({ top: 0, behavior: "smooth" });
});
$("againBtn").addEventListener("click", () => location.reload());
for (const id of ["inDate", "inTime", "inName"]) $(id).addEventListener("input", () => refreshFlags(null));

/* Khởi tạo */
renderServiceChips(null); renderStaffChips(); refreshFlags(null);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

/* Cho bản test tự động (headless) gọi được */
window.SDApp = { Engine, fillDraft, showTranscript, decodeTo16k, pcmTo16k, prepPcm, PREP, BEAM, draft, ensureModel, rmsOf, noteLowVolume, LOW_RMS, learnFromCorrection, learnStaffFromCorrection, loadLearnedFixes, LEARNED_KEY };
