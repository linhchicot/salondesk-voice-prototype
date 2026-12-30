# SalonDesk — Prototype "nút nói đặt lịch" (bản White)

Prototype thử nghiệm độc lập cho tính năng đặt lịch bằng giọng nói của SalonDesk:
bấm micro -> TinyASR (WebAssembly) chép tiếng Việt ngay trên máy khách ->
parser tiếng Việt điền đơn nháp -> khách kiểm tra/sửa -> bấm xác nhận.

- Model tiếng Việt vi.tzf.gz (35,1 MiB, TinyASR của Telegram, Apache-2.0) chỉ tải
  khi bấm micro lần đầu, có thanh tiến độ, sau đó cache (Cache Storage + Service Worker).
- Audio không rời khỏi máy khách. Lịch hẹn ở bản prototype chỉ lưu localStorage.
- Đây KHÔNG phải bản demo chính thức của SalonDesk (demo.white.mybug.dev giữ nguyên).
