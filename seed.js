// SalonDesk — dữ liệu demo cho prototype "nút nói đặt lịch" (bản White).
// Dịch vụ + giá + thợ mẫu theo dữ liệu demo quen thuộc của SalonDesk.
// File này dùng chung cho trình duyệt và bản test parser (Node).
//
// TỪ ĐIỂN CHUYÊN NGÀNH SALON (Boss chốt 30/12/2026): danh sách khép kín dưới đây là
// nơi DUY NHẤT lớp hiệu chỉnh được sửa về. Mỗi dịch vụ kèm biến thể khách thật hay
// nói: nói tắt, nói lái, giọng Nam/Bắc, từ Anh chêm. Tiệm thật thay bằng menu của tiệm.
(function (root, factory) {
  const data = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = data;
  root.SDSeed = data;
})(typeof self !== "undefined" ? self : this, function () {
  const services = [
    // ---- Nhóm TÓC ----
    { id: "cat-toc",    name: "Cắt tóc",      price: 80000,  aliases: ["cắt tóc", "cắt", "hớt tóc", "sửa tóc", "sửa lại tóc", "cắt sửa tóc"] },
    { id: "goi-dau",    name: "Gội đầu",      price: 50000,  aliases: ["gội đầu", "gội", "gội shampoo", "shampoo"] },
    { id: "goi-duong-sinh", name: "Gội dưỡng sinh", price: 199000, aliases: ["gội dưỡng sinh", "gội đầu dưỡng sinh", "dưỡng sinh"] },
    { id: "uon-toc",    name: "Uốn tóc",      price: 600000, aliases: ["uốn tóc", "uốn", "làm xoăn", "uốn lạnh", "uốn nóng", "uốn sóng lơi", "sóng lơi"] },
    { id: "nhuom-toc",  name: "Nhuộm tóc",    price: 700000, aliases: ["nhuộm tóc", "nhuộm", "nhuộm màu", "phủ toner", "toner"] },
    { id: "ep-toc",     name: "Ép / Duỗi tóc", price: 500000, aliases: ["ép tóc", "duỗi tóc", "ép duỗi", "duỗi", "ép"] },
    { id: "hap-dau",    name: "Hấp dầu",      price: 150000, aliases: ["hấp dầu", "hấp tóc", "hấp"] },
    { id: "phuc-hoi-toc", name: "Phục hồi tóc", price: 300000, aliases: ["phục hồi tóc", "phục hồi", "hồi phục tóc", "chữa tóc", "hấp protein", "protein"] },
    { id: "tay-toc",    name: "Tẩy tóc",      price: 300000, aliases: ["tẩy tóc"] },
    { id: "highlight",  name: "Highlight",    price: 500000, aliases: ["highlight", "hight light", "móc lai", "móc light", "gẩy light", "gảy lai", "nhuộm highlight"] },
    { id: "balayage",   name: "Nhuộm balayage", price: 900000, aliases: ["balayage", "nhuộm balayage"] },
    { id: "ombre",      name: "Nhuộm ombre",  price: 700000, aliases: ["ombre", "nhuộm ombre"] },
    { id: "cat-layer",  name: "Cắt layer",    price: 150000, aliases: ["cắt layer", "layer"] },
    { id: "keratin",    name: "Phục hồi keratin", price: 800000, aliases: ["keratin", "phục hồi keratin", "bọc keratin"] },
    { id: "noi-toc",    name: "Nối tóc",      price: 1500000, aliases: ["nối tóc", "nối extension", "extension tóc"] },
    { id: "tao-kieu",   name: "Tạo kiểu tóc", price: 200000, aliases: ["tạo kiểu", "tạo kiểu tóc", "styling tóc", "styling"] },
    // ---- Nhóm MÓNG / NAIL ----
    { id: "lam-mong",   name: "Làm móng",     price: 150000, aliases: ["làm móng", "làm nail", "nail", "làm lại móng", "làm lại bộ móng", "làm bộ móng", "bộ móng", "làm móng tay", "làm móng chân"] },
    { id: "son-gel",    name: "Sơn gel",      price: 120000, aliases: ["sơn gel", "sơn móng", "sơn móng gel", "gel"] },
    { id: "son-thuong", name: "Sơn thường",   price: 80000,  aliases: ["sơn thường"] },
    { id: "dap-bot",    name: "Đắp bột",      price: 250000, aliases: ["đắp bột", "làm bột", "móng bột"] },
    { id: "dap-gel",    name: "Đắp gel",      price: 280000, aliases: ["đắp gel", "móng gel cứng"] },
    { id: "up-mong",    name: "Úp móng",      price: 200000, aliases: ["úp móng", "móng úp", "móng giả", "gắn móng giả"] },
    { id: "ve-mong",    name: "Vẽ móng",      price: 50000,  aliases: ["vẽ móng"] },
    { id: "dinh-da",    name: "Đính đá",      price: 50000,  aliases: ["đính đá", "gắn đá"] },
    { id: "pha-gel",    name: "Phá gel",      price: 30000,  aliases: ["phá gel", "tháo gel", "phá móng", "tháo móng"] },
    { id: "dap-acrylic", name: "Đắp acrylic", price: 300000, aliases: ["đắp acrylic", "móng acrylic", "acrylic"] },
    { id: "dip-powder", name: "Dip powder",   price: 250000, aliases: ["dip powder", "nhúng bột", "móng nhúng"] },
    { id: "son-french", name: "Sơn french",   price: 150000, aliases: ["sơn french", "french"] },
    { id: "cat-eye",    name: "Sơn cat eye",  price: 180000, aliases: ["sơn cat eye", "cat eye", "mắt mèo"] },
    { id: "manicure",   name: "Manicure",     price: 150000, aliases: ["manicure"] },
    { id: "pedicure",   name: "Pedicure",     price: 180000, aliases: ["pedicure"] },
    // ---- Nhóm MI ----
    { id: "noi-mi",     name: "Nối mi",       price: 250000, aliases: ["nối mi", "nối mi classic", "mi classic", "classic", "miclassic"] },
    { id: "noi-mi-volume", name: "Nối mi volume", price: 350000, aliases: ["nối mi volume", "mi volume", "nối volume"] },
    { id: "noi-mi-katun", name: "Nối mi katun", price: 300000, aliases: ["nối mi katun", "mi katun", "katun"] },
    { id: "uon-mi",     name: "Uốn mi",       price: 150000, aliases: ["uốn mi", "nâng mi", "uốn mi collagen"] },
    { id: "thao-mi",    name: "Tháo mi",      price: 30000,  aliases: ["tháo mi", "gỡ mi"] },
    // ---- Nhóm PHUN XĂM ----
    { id: "phun-moi",   name: "Phun môi",     price: 1500000, aliases: ["phun môi", "xăm môi", "phun xăm môi", "phun môi collagen"] },
    { id: "phun-may",   name: "Phun mày",     price: 1200000, aliases: ["phun mày", "phun lông mày", "xăm mày", "phun mày tán bột"] },
    { id: "dieu-khac",  name: "Điêu khắc mày", price: 1800000, aliases: ["điêu khắc", "điêu khắc mày", "khắc mày", "khắc sợi"] },
    { id: "hairstroke", name: "Hairstroke",   price: 2000000, aliases: ["hairstroke", "hair stroke", "heirstroke", "sợi hairstroke"] },
    { id: "phun-mi",    name: "Phun mí",      price: 800000,  aliases: ["phun mí", "phun mí mắt", "xăm mí"] },
    // ---- Nhóm DA / SPA ----
    { id: "massage-mat", name: "Massage mặt", price: 200000, aliases: ["massage mặt", "massage", "mát xa mặt", "mát xa"] },
    { id: "massage-body", name: "Massage body", price: 300000, aliases: ["massage body", "mát xa body", "mát xa toàn thân", "massage toàn thân", "body"] },
    { id: "cham-soc-da", name: "Chăm sóc da", price: 250000, aliases: ["chăm sóc da", "facial"] },
    { id: "tri-lieu",   name: "Trị liệu da",  price: 400000, aliases: ["trị liệu da", "trị liệu", "trị mụn", "điều trị da"] },
    { id: "lay-nhan-mun", name: "Lấy nhân mụn", price: 250000, aliases: ["lấy nhân mụn", "lấy mụn", "nặn mụn"] },
    { id: "triet-long", name: "Triệt lông",   price: 200000, aliases: ["triệt lông", "wax lông", "waxing", "wax"] },
    { id: "tam-trang",  name: "Tắm trắng",    price: 350000, aliases: ["tắm trắng", "tắm dưỡng trắng"] },
    { id: "peeling",    name: "Peeling da",   price: 500000, aliases: ["peeling da", "peeling", "peel da"] },
    { id: "detox-da",   name: "Detox da",     price: 400000, aliases: ["detox da", "detox"] },
    { id: "tay-da-chet", name: "Tẩy da chết", price: 250000, aliases: ["tẩy da chết", "tẩy scrub", "scrub"] },
    { id: "dap-mat-na", name: "Đắp mặt nạ",   price: 200000, aliases: ["đắp mặt nạ", "mặt nạ vitamin", "mặt nạ"] },
    // ---- Khác ----
    { id: "trang-diem", name: "Trang điểm",   price: 300000, aliases: ["trang điểm", "makeup", "make up", "đánh mặt"] }
  ];
  const staff = [
    { id: "han",  name: "Hân",  role: "Thợ chính" },
    { id: "my",   name: "My",   role: "Thợ chính" },
    { id: "lan",  name: "Lan",  role: "Thợ nail" },
    { id: "tuan", name: "Tuấn", role: "Thợ tóc" },
    { id: "tram", name: "Trâm", role: "Thợ nail" }
  ];
  // Sổ khách cũ (demo) — phục vụ luật A3: bắt được SĐT khớp sổ thì tên lấy từ HỒ SƠ,
  // không lấy từ giọng nói (giọng nói không phân biệt được Vi/Vy).
  const customers = [
    { name: "Vy", phone: "0903123456" },
    { name: "Lan Anh", phone: "0912345678" }
  ];
  const shop = { name: "Tiệm An Nhiên", edition: "White" };
  return { services, staff, customers, shop };
});
