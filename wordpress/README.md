# Plugin WordPress "SISCOM Duct Size"

Nhúng app vào trang hoặc bài viết WordPress bằng shortcode `[siscom_duct]` (iframe chế độ `?embed=1`).

## Đóng gói bản mới
1. `npm ci && npm run build`
2. Chép toàn bộ thư mục `dist/` vào `wordpress/siscom-duct/app/` (thư mục `app/` không lưu trong git).
3. Tăng `Version` và `SISCOM_DUCT_VERSION` trong `siscom-duct.php` (để trình duyệt tải bản mới).
4. Nén thư mục `wordpress/siscom-duct/` thành `siscom-duct-size.zip` (trong zip có thư mục `siscom-duct/` ở gốc).
5. WordPress > Plugin > Cài mới > Tải plugin lên > chọn zip > Thay thế bản hiện tại.

Hướng dẫn shortcode xem `siscom-duct/readme.txt`.
