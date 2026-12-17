const L = window.L;

// ======================================
// 1. GIỚI HẠN KHUÔN VIÊN ĐẠI HỌC BÁCH KHOA
// ======================================
export const hustBounds = L.latLngBounds(
    [21.0085, 105.8400], // Tây Bắc (mở rộng lên phía bắc và sang phía tây)
    [21.0012, 105.8475]  // Đông Nam (mở rộng sâu xuống phía nam qua Hồ Tiền, D6, D8, Sân vận động)
);

// ======================================
// 2. KHỞI TẠO BẢN ĐỒ
// ======================================
export function initMap() {
    const map = L.map('map', {
        center: [21.0044, 105.8433],
        zoom: 18.5,
        minZoom: 16,
        maxZoom: 20,

        maxBounds: hustBounds,
        maxBoundsViscosity: 0.65, // Độ mềm khi kéo tới rìa (0.65 cho cảm giác kéo mượt mà, không bị kẹt cứng)

        zoomControl: true,

        // Tắt double click zoom để dùng double click tương tác tọa độ
        doubleClickZoom: false
    });

    return map;
}
