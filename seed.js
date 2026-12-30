// SalonDesk — dữ liệu demo cho prototype "nút nói đặt lịch" (bản White).
// Dịch vụ + giá + thợ mẫu theo dữ liệu demo quen thuộc của SalonDesk.
// File này dùng chung cho trình duyệt và bản test parser (Node).
(function (root, factory) {
  const data = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = data;
  root.SDSeed = data;
})(typeof self !== "undefined" ? self : this, function () {
  const services = [
    { id: "cat-toc",    name: "Cắt tóc",      price: 80000,  aliases: ["cắt tóc", "cắt"] },
    { id: "goi-dau",    name: "Gội đầu",      price: 50000,  aliases: ["gội đầu", "gội"] },
    { id: "uon-toc",    name: "Uốn tóc",      price: 600000, aliases: ["uốn tóc", "uốn", "làm xoăn"] },
    { id: "nhuom-toc",  name: "Nhuộm tóc",    price: 700000, aliases: ["nhuộm tóc", "nhuộm"] },
    { id: "ep-toc",     name: "Ép / Duỗi tóc", price: 500000, aliases: ["ép tóc", "duỗi tóc", "duỗi", "ép"] },
    { id: "hap-dau",    name: "Hấp dầu",      price: 150000, aliases: ["hấp dầu", "hấp"] },
    { id: "lam-mong",   name: "Làm móng",     price: 150000, aliases: ["làm móng", "làm nail", "nail", "móng"] },
    { id: "son-gel",    name: "Sơn gel",      price: 120000, aliases: ["sơn gel", "sơn móng", "gel"] },
    { id: "massage-mat", name: "Massage mặt", price: 200000, aliases: ["massage mặt", "massage", "mát xa mặt", "mát xa"] },
    { id: "trang-diem", name: "Trang điểm",   price: 300000, aliases: ["trang điểm", "makeup", "make up"] }
  ];
  const staff = [
    { id: "han",  name: "Hân",  role: "Thợ chính" },
    { id: "my",   name: "My",   role: "Thợ chính" },
    { id: "lan",  name: "Lan",  role: "Thợ nail" },
    { id: "tuan", name: "Tuấn", role: "Thợ tóc" },
    { id: "tram", name: "Trâm", role: "Thợ nail" }
  ];
  const shop = { name: "Tiệm An Nhiên", edition: "White" };
  return { services, staff, shop };
});
