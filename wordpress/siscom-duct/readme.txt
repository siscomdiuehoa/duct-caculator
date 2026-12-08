=== SISCOM Duct Size ===
Contributors: siscom
Requires at least: 5.8
Requires PHP: 7.4
Stable tag: 1.0.3

Nhúng phần mềm SISCOM Duct Size (tính diện tích, khối lượng và thiết kế phụ kiện ống gió 3D) vào trang hoặc bài viết WordPress.

== Cài đặt ==
1. Quản trị WordPress > Plugin > Cài mới > Tải plugin lên > chọn siscom-duct-size.zip > Cài đặt > Kích hoạt.
2. Tạo hoặc mở trang, chọn mẫu trang "Full Width" (Flatsome: Page Attributes > Template > Full Width).
3. Chèn shortcode [siscom_duct] (khối Shortcode, hoặc phần tử Text/HTML trong UX Builder).

== Shortcode ==
[siscom_duct] hoặc [siscom_duct_size] (hai shortcode giống nhau)
[siscom_duct height="calc(100vh - 140px)" min_height="720px" link="0"]

height     Chiều cao khung trên máy tính. Mặc định calc(100vh - 120px).
min_height Chiều cao tối thiểu. Mặc định 680px.
link       1 = hiện link "Mở toàn màn hình" dưới khung; 0 = ẩn.

Trên điện thoại khung tự giãn theo nội dung.

== Cập nhật ==
Tải bản zip mới lên như bước 1; WordPress hỏi "Thay thế bản hiện tại" thì chọn đồng ý.
