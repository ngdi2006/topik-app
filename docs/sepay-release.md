# SePay VA – 25/12/2026

Nhánh này dựa trên main 2f8c238a9. Website dùng bản Vercel 6cDnVygbtJv6Cwguq7S8cijxpMCZ ngày 04/12 chứa cửa hàng sách chưa có trong main. Khi đưa cửa hàng đó vào Git, kiểm tra hai thay đổi ở sepay-existing-book-shop.patch để ẩn QR cũ và giữ lịch sử đơn. Hai thay đổi này đã được đưa vào bản dựng Production cùng mã thanh toán. Không đưa nguyên nhánh này lên thay website khi chưa đồng bộ phần cửa hàng.

Cần cấu hình SEPAY_RECEIVER=business, SEPAY_BUSINESS_VA, SEPAY_WEBHOOK_SECRET phía máy chủ. Endpoint POST /api/payment/webhook nhận JSON HMAC-SHA256. Khi kiểm tra cần đối chiếu cả Nhật ký SePay và quyền đã cấp. Gửi thử có ID 0 được xác nhận đã nhận nhưng không cấp quyền.
