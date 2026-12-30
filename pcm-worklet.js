// AudioWorklet thu PCM thô cho prototype đặt lịch bằng giọng nói (TUNING 30/12).
// Chỉ chuyển từng khối mẫu Float32 của kênh 0 về luồng chính, không xử lý gì thêm —
// việc resample về 16 kHz + chuẩn hoá nằm ở app.js (prepPcm / pcmTo16k).
class SdPcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("sd-pcm-capture", SdPcmCapture);
