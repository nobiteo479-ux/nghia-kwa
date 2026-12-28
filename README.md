# NGHIA KWA v2.0 — Phần mềm Quản lý Kho Desktop (Offline + GitHub Sync + Auto-Update)

Ứng dụng quản lý kho chạy 100% offline trên Windows, thiết kế giao diện 3 vùng (**Nhập liệu – Bảng kê – Báo cáo**) lấy cảm hứng từ phần mềm Adaline, sử dụng **Electron + SQLite (WAL, 64MB cache)**, tích hợp **đồng bộ dữ liệu lên GitHub Private Repo** và **tự động cập nhật phiên bản mới qua GitHub Releases**.

## 1. Tính năng nổi bật

- **Tài khoản nhân viên & Đa kho linh hoạt:** Nhân viên tự tạo tài khoản, chọn dùng kho hiện có hoặc tạo kho mới ngay; mật khẩu băm `scrypt`; đổi kho nhanh trên thanh tiêu đề; Admin quản lý phân quyền xem giá vốn & khóa tài khoản (`admin` / `admin123`).
- **5 kiểu mẫu in có xem trước:** A4 Chuẩn Kế toán (TT133 — tự đọc số tiền bằng chữ), A5 gọn, Phiếu Giao nhận Đội Kỹ thuật (ẩn giá), Bill nhiệt K80 (80mm), Tem nhãn mã vạch & in Báo cáo NXT / Thẻ kho.
- **Tăng tốc thao tác:** Phím tắt `F2` Nhập kho, `F3` Xuất kho, `F4` Chuyển kho, `F5` Tổng hợp NXT, `Ctrl+K` Tìm nhanh vật tư, quét Barcode cộng dồn `+1`, nhân bản phiếu cũ (Copy) 1 click.
- **Đồng bộ dữ liệu lên GitHub Private Repo:** Nén `.gz`, tùy chọn mã hóa `AES-256-GCM`, lưu 2 tầng `latest/` và `snapshots/YYYY-MM/`.
- **Tự động cập nhật phần mềm qua GitHub Releases:** Tích hợp `electron-updater` + workflow `.github/workflows/release.yml` tự build `.exe` trên mây khi đẩy tag.

## 2. Chạy thử trên Windows (VS Code)

```bash
cd nghia-kwa
npm install
npm run rebuild
npm start
```

## 3. Thiết lập Tự động Cập nhật qua GitHub Releases

1. Tạo một repository **Public** trên GitHub cho mã nguồn phần mềm (ví dụ: `nghia-kwa`) — tách riêng với repo **Private** dùng để sao lưu dữ liệu kho.
2. Mở `package.json`, sửa `YOUR_GITHUB_USERNAME` và `nghia-kwa` trong mục `build.publish` thành tên tài khoản và tên repo của bạn.
3. Đẩy mã nguồn lên GitHub. Mỗi khi muốn phát hành bản cập nhật mới cho toàn bộ máy nhân viên, chỉ cần chạy:

```bash
npm version patch
git push && git push --tags
```

GitHub Actions (`.github/workflows/release.yml`) sẽ tự động build file cài đặt Windows `.exe` + `latest.yml` và đăng lên **GitHub Releases**. Lần mở phần mềm tiếp theo (hoặc khi bấm **Hệ Thống → Kiểm tra cập nhật phần mềm**), máy nhân viên sẽ tự tải bản mới và cập nhật mà giữ nguyên 100% dữ liệu kho.

## Thông tin phát triển

- **Người phát triển:** Nguyễn Trọng Nghĩa
- **Năm phát hành:** 2027
