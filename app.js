// SalonDesk — prototype "nút nói đặt lịch" (bản White).
// Nhận dạng: TinyASR WebAssembly, chạy 100% trên máy khách. Model tiếng Việt (35 MB)
// chỉ tải khi bấm micro lần đầu, có thanh tiến độ, sau đó cache lại (Cache Storage + SW).
"use strict";
const $ = (id) => document.getElementById(id);
const seed = window.SDSeed, Parser = window.SDParser;
const MODEL_FILE = "vi.tzf", MODEL_MB = 35.1;
const CACHE_NAME = "tinyasr-assets-v1";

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
      this.worker.postMessage({ type: "init", wasm, vad, para, mt: null, threads: 1, helper: "" },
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
async function decodeTo16k(blob) {
  const ab = await blob.arrayBuffer();
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  const decoded = await ctx.decodeAudioData(ab);
  const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
  const src = off.createBufferSource(); src.buffer = decoded;
  src.connect(off.destination); src.start();
  const rendered = await off.startRendering();
  ctx.close();
  return rendered.getChannelData(0);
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
function fillDraft(parsed) {
  draft.services = new Set(parsed.services.map((s) => s.id));
  draft.staff = parsed.staff ? parsed.staff.id : null;
  draft.anyStaff = parsed.anyStaff;
  renderServiceChips(null); renderStaffChips();
  if (parsed.dateISO) $("inDate").value = parsed.dateISO;
  if (parsed.time) $("inTime").value = parsed.time;
  if (parsed.customerName) $("inName").value = parsed.customerName;
  if (parsed.phone) $("inPhone").value = parsed.phone;
  refreshFlags(parsed);
}

/* ---------------- Luồng giọng nói ---------------- */
let recording = null;
function setStatus(t) { $("voiceStatus").textContent = t; }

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
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream);
  const chunks = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = async () => {
    stream.getTracks().forEach((t) => t.stop());
    $("micBtn").classList.remove("recording"); $("micLabel").textContent = "Bấm để nói";
    setStatus("Đang nghe lại và chép ra chữ…");
    try {
      const pcm = await decodeTo16k(new Blob(chunks, { type: rec.mimeType }));
      const { text, rtf } = await Engine.transcribe(pcm);
      showTranscript(text);
      fillDraft(Parser.parseBooking(text, seed, new Date()));
      setStatus(`Đã điền nháp xong (chép nhanh gấp ${(1 / Math.max(rtf, 0.001)).toFixed(0)} lần thời gian thật). Kiểm tra đơn bên dưới nhé!`);
    } catch (err) { setStatus("Có lỗi khi chép giọng nói: " + err.message); }
  };
  rec.start();
  recording = rec;
  $("micBtn").classList.add("recording"); $("micLabel").textContent = "Đang nghe… bấm để dừng";
  setStatus("Đang nghe… nói xong thì bấm nút lần nữa.");
}
function showTranscript(text) {
  $("transcriptBox").style.display = "block";
  $("transcriptText").textContent = text || "(chưa nghe rõ — thử nói lại gần máy hơn)";
}

$("micBtn").addEventListener("click", async () => {
  try {
    if (recording && recording.state === "recording") { recording.stop(); recording = null; return; }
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
    const { text } = await Engine.transcribe(pcm);
    showTranscript(text);
    fillDraft(Parser.parseBooking(text, seed, new Date()));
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
window.SDApp = { Engine, fillDraft, showTranscript, decodeTo16k, draft, ensureModel };
