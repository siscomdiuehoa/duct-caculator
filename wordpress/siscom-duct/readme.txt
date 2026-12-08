=== SISCOM Duct – Thiết kế phụ kiện ống gió ===
Contributors: siscom
Requires at least: 5.8
Requires PHP: 7.4
Stable tag: 1.0.2

Nhúng phần mềm thiết kế phụ kiện ống gió 3D SISCOM Duct vào trang WordPress.

== Cài đặt ==
1. Quản trị WordPress > Plugin > Cài mới > Tải plugin lên > chọn siscom-duct.zip > Cài đặt > Kích hoạt.
2. Tạo hoặc mở trang, chọn mẫu trang "Full Width" (Flatsome: Page Attributes > Template > Full Width).
3. Chèn shortcode [siscom_duct] (khối Shortcode, hoặc phần tử Text/HTML trong UX Builder).

== Shortcode ==
[siscom_duct]
[siscom_duct height="calc(100vh - 140px)" min_height="720px" link="0"]

height     Chiều cao khung trên máy tính. Mặc định calc(100vh - 120px).
min_height Chiều cao tối thiểu. Mặc định 680px.
link       1 = hiện link "Mở toàn màn hình" dưới khung; 0 = ẩn.

Trên điện thoại khung tự giãn theo nội dung.

== Cập nhật ==
Tải bản zip mới lên như bước 1; WordPress hỏi "Thay thế bản hiện tại" thì chọn đồng ý.
