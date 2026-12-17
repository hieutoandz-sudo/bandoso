const L = window.L;

export const buildingLayer = L.layerGroup();
export const treeLayer = L.layerGroup(); // Master Layer (chứa tất cả cây)
export const treeLocVungLayer = L.layerGroup(); // Cây Lộc vừng
export const treeHoaSuaLayer = L.layerGroup();  // Cây Hoa sữa
export const treeSungLayer = L.layerGroup();    // Cây Sung
export const treeOtherLayer = L.layerGroup();   // Cây xanh khác
export const grassLayer = L.layerGroup();
export const roadLayer = L.layerGroup();
export const waterLayer = L.layerGroup();
export const parkingLayer = L.layerGroup();

export const campusBackgroundLayer = L.layerGroup();

const hustCampusPolygonCoords = [
    [21.0078, 105.8413],
    [21.0078, 105.8460],
    [21.0020, 105.8460],
    [21.0020, 105.8413]
];

// Nền khuôn viên màu kem nhạt (Beige/Cream) trang nhã như bản vẽ kiến trúc
const campusBgPolygon = L.polygon(hustCampusPolygonCoords, {
    color: '#d4c9b2',
    weight: 1.5,
    fillColor: '#f6eed8',
    fillOpacity: 0.75,
    interactive: false // Tắt bắt chuột để nhấp đúp xuyên xuống bản đồ
});

campusBackgroundLayer.addLayer(campusBgPolygon);

// Biểu tượng tán cây hình đám mây xanh viền lượn sóng (chuẩn mẫu kiến trúc cho cây chung)
export const treeIconSvg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" width="22" height="22" style="display:block; filter: drop-shadow(0 1px 2px rgba(0,0,0,0.35));">
  <g>
    <!-- Các múi tán cây lượn sóng xung quanh -->
    <circle cx="18" cy="9" r="7.5" fill="#1b8538" stroke="#115e26" stroke-width="0.8"/>
    <circle cx="26" cy="14" r="7.5" fill="#187d34" stroke="#115e26" stroke-width="0.8"/>
    <circle cx="27" cy="23" r="7.5" fill="#14722f" stroke="#0e5421" stroke-width="0.8"/>
    <circle cx="18" cy="27" r="7.5" fill="#11682a" stroke="#0e5421" stroke-width="0.8"/>
    <circle cx="9" cy="23" r="7.5" fill="#14722f" stroke="#0e5421" stroke-width="0.8"/>
    <circle cx="10" cy="14" r="7.5" fill="#187d34" stroke="#115e26" stroke-width="0.8"/>
    <!-- Tâm tán cây -->
    <circle cx="18" cy="18" r="9.5" fill="#229b46"/>
    <!-- Họa tiết vân lá và ánh sáng -->
    <circle cx="15" cy="14" r="4.5" fill="#4ade80" opacity="0.85"/>
    <circle cx="21" cy="15" r="3.5" fill="#4ade80" opacity="0.7"/>
    <circle cx="17" cy="21" r="4.5" fill="#115e26" opacity="0.6"/>
    <circle cx="22" cy="21" r="3" fill="#0e5421" opacity="0.6"/>
    <circle cx="18" cy="12" r="2.5" fill="#86efac" opacity="0.75"/>
  </g>
</svg>
`;

// Biểu tượng Cây Lộc Vừng (Tán xanh sẫm với chuỗi hoa đỏ rủ đặc trưng)
export const locVungIconSvg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" width="22" height="22" style="display:block; filter: drop-shadow(0 1px 2px rgba(0,0,0,0.35));">
  <g>
    <circle cx="18" cy="9" r="7.5" fill="#15803d" stroke="#0e5421" stroke-width="0.8"/>
    <circle cx="26" cy="14" r="7.5" fill="#16a34a" stroke="#0e5421" stroke-width="0.8"/>
    <circle cx="27" cy="22" r="7.5" fill="#15803d" stroke="#0e5421" stroke-width="0.8"/>
    <circle cx="18" cy="26" r="7.5" fill="#11682a" stroke="#0e5421" stroke-width="0.8"/>
    <circle cx="9" cy="22" r="7.5" fill="#15803d" stroke="#0e5421" stroke-width="0.8"/>
    <circle cx="10" cy="14" r="7.5" fill="#16a34a" stroke="#0e5421" stroke-width="0.8"/>
    <circle cx="18" cy="17" r="9.5" fill="#22c55e"/>
    <circle cx="15" cy="14" r="3.5" fill="#86efac" opacity="0.85"/>
    <!-- Chuỗi hoa lộc vừng đỏ rực rủ dài -->
    <path d="M13 18 Q11 26 10 33" stroke="#e11d48" stroke-width="1.8" fill="none" stroke-linecap="round"/>
    <circle cx="10" cy="33" r="1.6" fill="#e11d48"/>
    <circle cx="11.2" cy="28" r="1.4" fill="#f43f5e"/>
    <circle cx="12.5" cy="23" r="1.3" fill="#fb7185"/>

    <path d="M23 18 Q25 26 26 33" stroke="#e11d48" stroke-width="1.8" fill="none" stroke-linecap="round"/>
    <circle cx="26" cy="33" r="1.6" fill="#e11d48"/>
    <circle cx="24.8" cy="28" r="1.4" fill="#f43f5e"/>
    <circle cx="23.5" cy="23" r="1.3" fill="#fb7185"/>
  </g>
</svg>
`;

// Biểu tượng Cây Sung (Tán sum suê có chùm quả sung tròn cam đỏ ở gốc tán)
export const sungIconSvg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" width="22" height="22" style="display:block; filter: drop-shadow(0 1px 2px rgba(0,0,0,0.35));">
  <g>
    <circle cx="18" cy="9" r="7.5" fill="#047857" stroke="#064e3b" stroke-width="0.8"/>
    <circle cx="26" cy="14" r="7.5" fill="#059669" stroke="#064e3b" stroke-width="0.8"/>
    <circle cx="27" cy="23" r="7.5" fill="#047857" stroke="#064e3b" stroke-width="0.8"/>
    <circle cx="18" cy="27" r="7.5" fill="#065f46" stroke="#064e3b" stroke-width="0.8"/>
    <circle cx="9" cy="23" r="7.5" fill="#047857" stroke="#064e3b" stroke-width="0.8"/>
    <circle cx="10" cy="14" r="7.5" fill="#059669" stroke="#064e3b" stroke-width="0.8"/>
    <circle cx="18" cy="18" r="9.5" fill="#10b981"/>
    <!-- Chùm quả sung sum suê -->
    <circle cx="15.5" cy="17.5" r="2.6" fill="#ea580c" stroke="#9a3412" stroke-width="0.6"/>
    <circle cx="20.5" cy="18" r="2.4" fill="#f97316" stroke="#9a3412" stroke-width="0.6"/>
    <circle cx="18" cy="21.5" r="2.5" fill="#c2410c" stroke="#7c2d12" stroke-width="0.6"/>
    <circle cx="17" cy="13" r="2.5" fill="#6ee7b7" opacity="0.85"/>
  </g>
</svg>
`;

// Biểu tượng Cây Hoa sữa (Tán lá xanh tươi điểm các chùm hoa trắng sữa thơm ngát)
export const hoaSuaIconSvg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" width="22" height="22" style="display:block; filter: drop-shadow(0 1px 2px rgba(0,0,0,0.35));">
  <g>
    <circle cx="18" cy="9" r="7.5" fill="#15803d" stroke="#14532d" stroke-width="0.8"/>
    <circle cx="26" cy="14" r="7.5" fill="#16a34a" stroke="#14532d" stroke-width="0.8"/>
    <circle cx="27" cy="23" r="7.5" fill="#15803d" stroke="#14532d" stroke-width="0.8"/>
    <circle cx="18" cy="27" r="7.5" fill="#166534" stroke="#14532d" stroke-width="0.8"/>
    <circle cx="9" cy="23" r="7.5" fill="#15803d" stroke="#14532d" stroke-width="0.8"/>
    <circle cx="10" cy="14" r="7.5" fill="#16a34a" stroke="#14532d" stroke-width="0.8"/>
    <circle cx="18" cy="18" r="9.5" fill="#22c55e"/>
    <!-- Các chùm hoa sữa trắng ngà đặc trưng -->
    <circle cx="14" cy="13" r="3" fill="#fefce8" stroke="#fde047" stroke-width="0.6"/>
    <circle cx="22.5" cy="14" r="2.8" fill="#ffffff" stroke="#fde047" stroke-width="0.6"/>
    <circle cx="18" cy="21.5" r="3.2" fill="#fef9c3" stroke="#eab308" stroke-width="0.6"/>
    <circle cx="12" cy="21" r="2.2" fill="#ffffff" opacity="0.95"/>
    <circle cx="24" cy="21.5" r="2.1" fill="#fefce8" opacity="0.95"/>
  </g>
</svg>
`;

// Lấy SVG phù hợp với loài cây
export function getTreeIconSvg(species) {
    if (!species) return treeIconSvg;
    const s = species.toLowerCase().trim();
    if (s.includes('lộc vừng') || s.includes('loc vung')) {
        return locVungIconSvg;
    }
    if (s.includes('hoa sữa') || s.includes('hoa sua')) {
        return hoaSuaIconSvg;
    }
    if (s.includes('sung')) {
        return sungIconSvg;
    }
    return treeIconSvg;
}

// Phân loại loài cây về layer group tương ứng
export function getTreeSpeciesLayer(species) {
    if (!species) return treeOtherLayer;
    const s = species.toLowerCase().trim();
    if (s.includes('lộc vừng') || s.includes('loc vung')) {
        return treeLocVungLayer;
    }
    if (s.includes('hoa sữa') || s.includes('hoa sua')) {
        return treeHoaSuaLayer;
    }
    if (s.includes('sung')) {
        return treeSungLayer;
    }
    return treeOtherLayer;
}

// Thêm marker cây vào đúng layer của loài cây đó
export function addTreeMarkerToLayer(marker, species) {
    const sp = species !== undefined ? species : (marker.treeProperties && marker.treeProperties.species);
    const targetLayer = getTreeSpeciesLayer(sp);
    targetLayer.addLayer(marker);
    marker._speciesLayer = targetLayer;
}

// Xóa marker cây khỏi layer của nó
export function removeTreeMarkerFromLayer(marker) {
    if (marker._speciesLayer) {
        marker._speciesLayer.removeLayer(marker);
        marker._speciesLayer = null;
    }
    treeLocVungLayer.removeLayer(marker);
    treeHoaSuaLayer.removeLayer(marker);
    treeSungLayer.removeLayer(marker);
    treeOtherLayer.removeLayer(marker);
}

// Ghi đè các hàm của treeLayer để tương thích ngược 100%
treeLayer.addLayer = function(marker) {
    addTreeMarkerToLayer(marker);
    return this;
};
treeLayer.removeLayer = function(marker) {
    removeTreeMarkerFromLayer(marker);
    return this;
};
treeLayer.clearLayers = function() {
    treeLocVungLayer.clearLayers();
    treeHoaSuaLayer.clearLayers();
    treeSungLayer.clearLayers();
    treeOtherLayer.clearLayers();
    return this;
};

export function renderTreePopupContent(props, latlng, nearbyTrees = []) {
    const id = props.id;
    const name = props.name || (id ? `Cây xanh #${id}` : 'Cây xanh');
    const code = props.code ? `<span class="tree-badge-code">${props.code}</span> ` : '';
    const species = props.species || 'Chưa xác định loài';
    const desc = props.description ? `<div class="tree-desc-box"><b>Nhận diện thực tế:</b> ${props.description}</div>` : '';
    
    // Xử lý ảnh cây thực tế
    let imgHtml = '';
    if (props.image_url) {
        const fullImgUrl = props.image_url.startsWith('http') ? props.image_url : `http://localhost:3000${props.image_url}`;
        imgHtml = `
            <div class="tree-photo-container" onclick="window.viewFullImage('${fullImgUrl}', '${name.replace(/'/g, "\\'")}')">
                <img src="${fullImgUrl}" alt="${name}" class="tree-photo-thumb" title="Nhấp để xem ảnh lớn"/>
                <span class="tree-photo-tag">📷 Ảnh thực tế</span>
            </div>
        `;
    } else {
        imgHtml = `
            <div class="tree-no-photo" onclick="window.openEditTreeModal(${id})">
                <span>📷 Chưa có ảnh thực tế (Nhấp để chụp/tải ảnh)</span>
            </div>
        `;
    }

    const lat = typeof latlng.lat === 'number' ? latlng.lat : latlng[0];
    const lng = typeof latlng.lng === 'number' ? latlng.lng : latlng[1];

    // Cây lân cận để đối chiếu phân biệt
    let nearbyHtml = '';
    if (nearbyTrees && nearbyTrees.length > 0) {
        nearbyHtml = `
            <div class="nearby-trees-box">
                <div class="nearby-trees-title">📍 Cây lân cận để đối chiếu:</div>
                ${nearbyTrees.slice(0, 3).map(nb => `
                    <div class="nearby-tree-item">
                        • <b>${nb.name || ('Cây #' + nb.id)}</b>: cách <b>${nb.distance.toFixed(1)}m</b> (hướng <i>${nb.bearingText}</i>)
                    </div>
                `).join('')}
            </div>
        `;
    }

    const vectorBadgeHtml = props.has_vector
        ? `<div class="tree-vector-badge active">🧠 Vector AI: Đã gắn (${props.embedding_dim || 'ONNX'}D)</div>`
        : `<div class="tree-vector-badge">⚪ Vector AI: Chưa mã hóa</div>`;

    return `
        <div class="tree-card-popup">
            <div class="tree-card-header">
                ${code}<b class="tree-card-title">🌳 ${name}</b>
            </div>
            ${imgHtml}
            <div class="tree-card-info">
                <div><b>Loài cây:</b> <span class="tree-species">${species}</span></div>
                <div><b>Tọa độ:</b> ${Number(lat).toFixed(7)}, ${Number(lng).toFixed(7)}</div>
                ${vectorBadgeHtml}
            </div>
            ${desc}
            ${nearbyHtml}
            <div class="tree-card-actions">
                ${id ? `
                    <button onclick="window.openEditTreeModal(${id})" class="btn-tree-edit" title="Thêm ảnh hoặc sửa đặc điểm nhận dạng">
                        📷 Sửa / Ảnh
                    </button>
                    <button onclick="window.openAiModalForTree(${id})" class="btn-tree-ai" title="Gán nhãn YOLO & gắn Vector AI">
                        🤖 AI
                    </button>
                    <button onclick="window.deleteTree(${id})" class="btn-tree-del" title="Xóa cây này">
                        🗑️
                    </button>
                ` : ''}
            </div>
        </div>
    `;
}

export function createTreeMarker(latlng, properties = {}) {
    const svgHtml = getTreeIconSvg(properties.species);
    const icon = L.divIcon({
        html: svgHtml,
        className: 'custom-tree-icon',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
        popupAnchor: [0, -11]
    });

    const marker = L.marker(latlng, { icon: icon });
    marker.treeProperties = properties;

    const popupContent = renderTreePopupContent(properties, latlng);
    marker.bindPopup(popupContent, { minWidth: 220, maxWidth: 300 });
    return marker;
}

export function setupLayerControls(map) {
    campusBackgroundLayer.addTo(map);
    waterLayer.addTo(map);
    grassLayer.addTo(map);

    // Mặc định hiển thị tất cả các lớp cây
    treeLocVungLayer.addTo(map);
    treeHoaSuaLayer.addTo(map);
    treeSungLayer.addTo(map);
    treeOtherLayer.addTo(map);
    treeLayer.addTo(map);

    roadLayer.addTo(map);
    buildingLayer.addTo(map);
    parkingLayer.addTo(map);

    const overlays = {
        "Nền khuôn viên Bách Khoa": campusBackgroundLayer,
        "Tòa nhà / Giảng đường (Building)": buildingLayer,
        "🅿️ Bãi để xe (Parking)": parkingLayer,
        "🌱 Thảm cỏ / Sân cỏ (Grass)": grassLayer,
        "<span class='tree-master-label'>🌳 Tất cả cây xanh</span>": treeLayer,
        "<span class='tree-sublayer-label'>🌸 Cây Lộc vừng</span>": treeLocVungLayer,
        "<span class='tree-sublayer-label'>🌼 Cây Hoa sữa</span>": treeHoaSuaLayer,
        "<span class='tree-sublayer-label'>🍈 Cây Sung</span>": treeSungLayer,
        "<span class='tree-sublayer-label'>🍃 Cây xanh khác</span>": treeOtherLayer,
        "Đường nội bộ (Road)": roadLayer,
        "Mặt nước / Hồ (Water)": waterLayer
    };

    const layerControl = L.control.layers(null, overlays, { position: 'topright', collapsed: false }).addTo(map);

    // Đồng bộ thông minh giữa Lớp Tổng "🌳 Tất cả cây xanh" và các lớp cây cụ thể
    let isSyncing = false;
    const treeSubLayers = [treeLocVungLayer, treeHoaSuaLayer, treeSungLayer, treeOtherLayer];

    map.on('overlayadd', function(e) {
        if (isSyncing) return;
        if (e.layer === treeLayer) {
            isSyncing = true;
            treeSubLayers.forEach(l => {
                if (!map.hasLayer(l)) map.addLayer(l);
            });
            isSyncing = false;
        } else if (treeSubLayers.includes(e.layer)) {
            isSyncing = true;
            if (!map.hasLayer(treeLayer)) map.addLayer(treeLayer);
            isSyncing = false;
        }
    });

    map.on('overlayremove', function(e) {
        if (isSyncing) return;
        if (e.layer === treeLayer) {
            isSyncing = true;
            treeSubLayers.forEach(l => {
                if (map.hasLayer(l)) map.removeLayer(l);
            });
            isSyncing = false;
        } else if (treeSubLayers.includes(e.layer)) {
            const anyActive = treeSubLayers.some(l => map.hasLayer(l));
            if (!anyActive && map.hasLayer(treeLayer)) {
                isSyncing = true;
                map.removeLayer(treeLayer);
                isSyncing = false;
            }
        }
    });

    return layerControl;
}
