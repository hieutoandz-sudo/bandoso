import { initMap } from './map.js';
import { 
    buildingLayer, 
    treeLayer, 
    treeLocVungLayer,
    treeHoaSuaLayer,
    treeSungLayer,
    treeOtherLayer,
    grassLayer, 
    roadLayer, 
    waterLayer, 
    parkingLayer,
    createTreeMarker,
    renderTreePopupContent,
    setupLayerControls,
    getTreeIconSvg,
    addTreeMarkerToLayer,
    removeTreeMarkerFromLayer
} from './styles.js';
import { initSearch } from './search.js';
import { initAiStudio } from './ai_ui.js';

// ==========================================
// 1. KHỞI TẠO BẢN ĐỒ VÀ BẢNG CHỌN LAYER
// ==========================================
const map = initMap();
setupLayerControls(map);

const featureList = [];
const treeMarkersMap = new Map(); // Lưu trữ Map ID -> Marker để quản lý xóa / cập nhật

// Layer chứa đường dẫn đường ngắn nhất nội bộ
const routesLayerGroup = L.layerGroup().addTo(map);
let destinationMarker = null;
let isRouteVisible = false;

// Nút Bật/Tắt đường dẫn đường độc lập
const btnToggleRoute = document.getElementById('btn-toggle-route');

// ==========================================
// 2. THUẬT TOÁN TÌM ĐƯỜNG NGẮN NHẤT NỘI BỘ TRƯỜNG
// ==========================================
const campusRoadSegments = [];

function getDist(p1, p2) {
    const R = 6371e3;
    const φ1 = p1[0] * Math.PI / 180, φ2 = p2[0] * Math.PI / 180;
    const Δφ = (p2[0] - p1[0]) * Math.PI / 180, Δλ = (p2[1] - p1[1]) * Math.PI / 180;
    const a = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Layer phát sáng cây đang chọn và vẽ đường nối đối chiếu cây lân cận
const treeHighlightLayer = L.layerGroup().addTo(map);

// Hàm tính hướng la bàn từ điểm 1 tới điểm 2 (Bắc, Đông, Nam, Tây...)
function getBearingText(lat1, lng1, lat2, lng2) {
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δλ = (lng2 - lng1) * Math.PI / 180;
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    const θ = Math.atan2(y, x);
    const brng = (θ * 180 / Math.PI + 360) % 360;
    
    const directions = ['Bắc (N)', 'Đông Bắc (NE)', 'Đông (E)', 'Đông Nam (SE)', 'Nam (S)', 'Tây Nam (SW)', 'Tây (W)', 'Tây Bắc (NW)'];
    const index = Math.round(brng / 45) % 8;
    return directions[index];
}

// Hàm làm nổi bật cây đang chọn và tìm các cây lân cận trong bán kính 25m
function highlightTreeAndFindNeighbors(selectedId, latlng) {
    treeHighlightLayer.clearLayers();

    const ptLat = typeof latlng.lat === 'number' ? latlng.lat : latlng[0];
    const ptLng = typeof latlng.lng === 'number' ? latlng.lng : latlng[1];

    // Vòng hào quang phát sáng quanh cây đang chọn (không bắt chuột để tránh cản click vào cây)
    L.circle([ptLat, ptLng], {
        radius: 3.5,
        color: '#f1c40f',
        weight: 3,
        fillColor: '#f39c12',
        fillOpacity: 0.25,
        interactive: false,
        className: 'tree-pulse-circle'
    }).addTo(treeHighlightLayer);

    const neighbors = [];
    treeMarkersMap.forEach((marker, id) => {
        if (id !== selectedId) {
            const nbLatLng = marker.getLatLng();
            const d = getDist([ptLat, ptLng], [nbLatLng.lat, nbLatLng.lng]);
            if (d <= 25) { // Bán kính 25m
                const dir = getBearingText(ptLat, ptLng, nbLatLng.lat, nbLatLng.lng);
                neighbors.push({
                    id,
                    name: marker.treeProperties?.name || `Cây #${id}`,
                    species: marker.treeProperties?.species,
                    latlng: nbLatLng,
                    distance: d,
                    bearingText: dir
                });
            }
        }
    });

    neighbors.sort((a, b) => a.distance - b.distance);

    // Vẽ đường nét đứt kèm nhãn khoảng cách nối tới 3 cây gần nhất
    neighbors.slice(0, 3).forEach(nb => {
        L.polyline([[ptLat, ptLng], nb.latlng], {
            color: '#e67e22',
            weight: 2,
            opacity: 0.85,
            dashArray: '4, 4',
            interactive: false
        }).addTo(treeHighlightLayer);

        const midPoint = [
            (ptLat + nb.latlng.lat) / 2,
            (ptLng + nb.latlng.lng) / 2
        ];
        L.tooltip({
            permanent: true,
            direction: 'center',
            className: 'distance-label'
        }).setLatLng(midPoint).setContent(`${nb.distance.toFixed(1)}m`).addTo(treeHighlightLayer);
    });

    return neighbors;
}

// Gắn sự kiện khi cây mở Popup: tìm cây lân cận và cập nhật nội dung
function attachTreeMarkerEvents(marker, props, latlng) {
    // Ngăn sự kiện click xuyên xuống bản đồ khi đang bật chế độ trồng cây
    marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
    });

    marker.on('popupopen', () => {
        const currentProps = marker.treeProperties || props;
        const neighbors = highlightTreeAndFindNeighbors(currentProps.id, latlng);
        const updatedHtml = renderTreePopupContent(currentProps, latlng, neighbors);
        marker.setPopupContent(updatedHtml);
    });

    marker.on('popupclose', () => {
        treeHighlightLayer.clearLayers();
    });
}

function findClosestNodeOnCampus(point) {
    let closestPt = null;
    let minDist = Infinity;

    // SỬA: Duyệt qua tất cả các điểm nút trung gian trên từng tuyến đường LineString
    campusRoadSegments.forEach(lineCoords => {
        lineCoords.forEach(node => {
            const d = getDist(point, node);
            if (d < minDist) {
                minDist = d;
                closestPt = node;
            }
        });
    });
    return closestPt;
}

function findShortestCampusPath(startPt, endPt) {
    if (!campusRoadSegments || campusRoadSegments.length === 0) return [startPt, endPt];

    const graph = new Map();
    const nodePool = []; // Kho chứa các nút giao chuẩn để hàn gắn khoảng cách hở

    // Hàm tự động gom các điểm nằm gần nhau (< 5 mét) thành một nút duy nhất
    const getOrAddNode = (pt) => {
        for (let existing of nodePool) {
            if (getDist(existing, pt) < 5.0) { // Dung sai 5 mét giúp nối các đoạn đường bị hở nhẹ
                return existing;
            }
        }
        nodePool.push(pt);
        return pt;
    };

    const getNodeKey = (p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;

    const addEdge = (u, v) => {
        const realU = getOrAddNode(u);
        const realV = getOrAddNode(v);
        const uKey = getNodeKey(realU);
        const vKey = getNodeKey(realV);
        if (uKey === vKey) return;

        const w = getDist(realU, realV);
        if (!graph.has(uKey)) graph.set(uKey, { point: realU, neighbors: [] });
        if (!graph.has(vKey)) graph.set(vKey, { point: realV, neighbors: [] });
        
        if (!graph.get(uKey).neighbors.some(n => n.key === vKey)) {
            graph.get(uKey).neighbors.push({ key: vKey, weight: w });
            graph.get(vKey).neighbors.push({ key: uKey, weight: w });
        }
    };

    // Xây dựng đồ thị và tự động hàn gắn các đầu mút đường
    campusRoadSegments.forEach(lineCoords => {
        for (let i = 0; i < lineCoords.length - 1; i++) {
            addEdge(lineCoords[i], lineCoords[i + 1]);
        }
    });

    // Tìm điểm neo bắt đầu và kết thúc CHẮC CHẮN nằm trong đồ thị
    let startNode = null, endNode = null;
    let minStartDist = Infinity, minEndDist = Infinity;

    graph.forEach((nodeObj) => {
        const dStart = getDist(startPt, nodeObj.point);
        if (dStart < minStartDist) {
            minStartDist = dStart;
            startNode = nodeObj.point;
        }
        const dEnd = getDist(endPt, nodeObj.point);
        if (dEnd < minEndDist) {
            minEndDist = dEnd;
            endNode = nodeObj.point;
        }
    });

    if (!startNode || !endNode) return [startPt, endPt];

    const startKey = getNodeKey(startNode);
    const endKey = getNodeKey(endNode);

    if (!graph.has(startKey) || !graph.has(endKey)) {
        return [startPt, endPt];
    }

    const distances = {};
    const previous = {};
    const unvisited = new Set(graph.keys());

    graph.forEach((_, key) => { distances[key] = Infinity; });
    distances[startKey] = 0;

    while (unvisited.size > 0) {
        let currentKey = null;
        let smallestDist = Infinity;
        unvisited.forEach(key => {
            if (distances[key] < smallestDist) {
                smallestDist = distances[key];
                currentKey = key;
            }
        });

        if (!currentKey || distances[currentKey] === Infinity || currentKey === endKey) break;
        unvisited.discard ? unvisited.discard(currentKey) : unvisited.delete(currentKey);

        const currNode = graph.get(currentKey);
        currNode.neighbors.forEach(neighbor => {
            if (unvisited.has(neighbor.key)) {
                const alt = distances[currentKey] + neighbor.weight;
                if (alt < distances[neighbor.key]) {
                    distances[neighbor.key] = alt;
                    previous[neighbor.key] = currentKey;
                }
            }
        });
    }

    const path = [];
    let step = endKey;
    while (step) {
        if (graph.has(step)) path.unshift(graph.get(step).point);
        step = previous[step];
    }

    // Nếu sau khi hàn gắn vẫn không tìm được đường, trả về mảng an toàn thay vì vẽ xuyên hồ
    if (path.length === 0 || distances[endKey] === Infinity) {
        console.warn("⚠️ Vẫn không tìm thấy đường đi liền mạch, hiển thị đường nối tối ưu.");
        return [startPt, startNode, endNode, endPt];
    }

    return [startPt, ...path, endPt];
}
function drawRouteToBuilding(startLatLng, endLatLng, destName = '') {
    routesLayerGroup.clearLayers();

    const shortestPath = findShortestCampusPath(startLatLng, endLatLng);
    const totalDist = calculateTotalDistance(shortestPath);
    const walkTime = Math.max(1, Math.round(totalDist / 70));

    const routePoly = L.polyline(shortestPath, {
        color: '#0288d1',
        weight: 5,
        opacity: 0.95,
        lineJoin: 'round' // Định dạng nét đứt cho đường đi
    }).addTo(routesLayerGroup);

    routePoly.bindPopup(`
        <div style="font-size: 13px;">
            <b style="color: #0288d1;">Đường ngắn nhất (Khuôn viên)</b><br>
            Đích đến: <b>${destName}</b><br>
            Khoảng cách: <b>${totalDist} m</b><br>
            Thời gian: <b>~${walkTime} phút đi bộ</b>
        </div>
    `).openPopup();

    map.fitBounds(routePoly.getBounds(), { padding: [50, 50] });

    isRouteVisible = true;
    if (btnToggleRoute) {
        btnToggleRoute.style.display = 'inline-block';
        btnToggleRoute.innerText = 'Tắt chỉ đường';
        btnToggleRoute.style.background = '#e67e22';
    }

    if (statusDisplay) {
        statusDisplay.innerHTML = `Trạng thái: <span class="status-highlight">Đã dẫn đường nội bộ</span> | Đích: <b>${destName}</b> | Quãng đường: <b>${totalDist} m</b> (~${walkTime} phút)`;
    }
}

// Bật/Tắt lớp hiển thị chỉ đường
if (btnToggleRoute) {
    btnToggleRoute.addEventListener('click', () => {
        if (isRouteVisible) {
            routesLayerGroup.clearLayers();
            if (destinationMarker) {
                map.removeLayer(destinationMarker);
            }
            isRouteVisible = false;
            btnToggleRoute.innerText = 'Bật lại chỉ đường';
            btnToggleRoute.style.background = '#27ae60';
            updateStatusBar("Đã tắt hiển thị chỉ đường");
        } else {
            if (btnToggleRoute.dataset.start && btnToggleRoute.dataset.end) {
                const start = JSON.parse(btnToggleRoute.dataset.start);
                const end = JSON.parse(btnToggleRoute.dataset.end);
                const name = btnToggleRoute.dataset.name || '';
                if (destinationMarker) destinationMarker.addTo(map);
                drawRouteToBuilding(start, end, name);
            }
        }
    });
}

window.routeTo = function(destLat, destLng, name) {
    const destLatLng = [destLat, destLng];
    const startLatLng = currentMarker ? [currentMarker.getLatLng().lat, currentMarker.getLatLng().lng] : [21.0048, 105.8431];

    if (destinationMarker) map.removeLayer(destinationMarker);
    destinationMarker = L.marker(destLatLng).addTo(map).bindPopup(`<b>Điểm đến: ${name}</b>`).openPopup();

    if (btnToggleRoute) {
        btnToggleRoute.dataset.start = JSON.stringify(startLatLng);
        btnToggleRoute.dataset.end = JSON.stringify(destLatLng);
        btnToggleRoute.dataset.name = name;
    }

    drawRouteToBuilding(startLatLng, destLatLng, name);
};

// ==========================================
// 3. TẢI DỮ LIỆU ĐỐI TƯỢNG TỪ BACKEND
// ==========================================
fetch('http://localhost:3000/api/features')
    .then(response => {
        if (!response.ok) throw new Error('Lỗi gọi API: ' + response.status);
        return response.json();
    })
    .then(data => {
        L.geoJSON(data, {
            style: function (feature) {
                const props = feature.properties || {};
                // Mặt nước / Hồ Tiền: Màu xanh da trời tươi sáng như hình mẫu
                if (props.category === 'water') {
                    return { 
                        fillColor: '#4fa3e3', 
                        weight: 1.5, 
                        color: '#3282c4', 
                        fillOpacity: 0.95 
                    };
                }
                // Thảm cỏ / Sân cỏ: Màu xanh lá cây tươi (Lawn green)
                if (props.category === 'grass' || (props.category === 'tree' && feature.geometry && feature.geometry.type !== 'Point')) {
                    return { 
                        fillColor: '#84d693', 
                        weight: 1.2, 
                        color: '#5cb96e', 
                        fillOpacity: 0.88 
                    };
                }
                // Tuyến đường nội bộ: Viền nét đứt màu nâu xám trên nền kem nhạt
                if (props.category === 'road') {
                    if (feature.geometry && (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')) {
                        return { 
                            fillColor: '#f5eed7', 
                            color: '#8d816a', 
                            weight: 1.2, 
                            dashArray: '5, 5', 
                            fillOpacity: 0.85 
                        };
                    }
                    return { 
                        color: '#8d816a', 
                        weight: 2, 
                        opacity: 0.75, 
                        dashArray: '5, 5' 
                    };
                }
                // Bãi để xe
                if (props.category === 'parking') {
                    return { 
                        fillColor: '#e67e22', 
                        color: '#d35400', 
                        weight: 1.5, 
                        fillOpacity: 0.65 
                    };
                }
                // Tòa nhà / Giảng đường: Màu xám xanh thẫm (Slate blue-grey) hiện đại
                return { 
                    fillColor: '#38495a', 
                    weight: 1.5, 
                    color: '#243342', 
                    fillOpacity: 0.95 
                };
            },
            pointToLayer: function (feature, latlng) {
                const props = feature.properties || {};
                if (props.category === 'tree') {
                    const marker = createTreeMarker(latlng, props);
                    if (props.id) {
                        treeMarkersMap.set(props.id, marker);
                    }
                    attachTreeMarkerEvents(marker, props, latlng);
                    return marker;
                }
                return L.marker(latlng);
            },
            onEachFeature: function (feature, layer) {
                const props = feature.properties || {};
                const name = (props.name || '').trim();

                // Nếu là đối tượng Cây xanh dạng Point
                if (feature.geometry && feature.geometry.type === 'Point' && props.category === 'tree') {
                    treeLayer.addLayer(layer);
                    return;
                }

                const isGrass = props.category === 'grass' || 
                                (props.category === 'tree' && feature.geometry && (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon'));

                // Gắn nhãn chữ cho Hồ Tiền và Tòa nhà
                if (name === 'Hồ Tiền') {
                    layer.bindTooltip('Hồ Tiền', {
                        permanent: true,
                        direction: 'center',
                        className: 'lake-label'
                    });
                } else if (name && props.category !== 'road' && props.category !== 'tree' && props.category !== 'grass' && !isGrass) {
                    featureList.push({ name: name, layer: layer });
                    layer.bindTooltip(name, {
                        permanent: true,
                        direction: 'center',
                        className: 'building-label'
                    });
                }

                let typeName = 'Khu vực';
                if (props.category === 'building') typeName = 'Tòa nhà / Giảng đường';
                else if (props.category === 'water') typeName = 'Hồ nước';
                else if (isGrass) typeName = 'Thảm cỏ / Sân cỏ';
                else if (props.category === 'tree') typeName = 'Cây xanh';
                else if (props.category === 'road') typeName = 'Tuyến đường nội bộ';
                else if (props.category === 'parking') typeName = 'Bãi để xe';
                

                let popupContent = `
                    <div style="font-size: 13px; min-width: 150px;">
                        <b style="font-size: 14px; color: #1b3a4b;">${name || 'Chưa đặt tên'}</b><br>
                        <span style="color: #666;">Phân loại:</span> ${typeName}
                        ${props.levels ? `<br><span style="color: #666;">Số tầng:</span> ${props.levels}` : ''}
                `;

                if (name && props.category === 'building') {
                    const center = layer.getBounds().getCenter();
                    popupContent += `
                        <div style="margin-top: 8px;">
                            <button onclick="window.routeTo(${center.lat}, ${center.lng}, '${name.replace(/'/g, "\\'")}')" 
                                    style="padding: 4px 8px; background: #0288d1; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 11.5px; font-weight: bold;">
                                📍 Chỉ đường tới đây
                            </button>
                        </div>
                    `;
                }

                popupContent += `</div>`;
                layer.bindPopup(popupContent);

                
            if (props.category === 'water') {
                waterLayer.addLayer(layer);

            } else if (isGrass) {
                grassLayer.addLayer(layer);

            } else if (props.category === 'tree') {
                treeLayer.addLayer(layer);

            } else if (props.category === 'road') {
                // Chỉ lấy dữ liệu đường nội bộ để tìm đường
                roadLayer.addLayer(layer);

                // Kiểm tra đây có phải đối tượng đường dạng LineString không
                if (layer instanceof L.Polyline && !(layer instanceof L.Polygon)) {

                    const collectRoadLines = (latlngs) => {
                        if (!Array.isArray(latlngs) || latlngs.length === 0) {
                            return;
                        }

                        // Nếu đây là một tuyến gồm các điểm LatLng
                        if (latlngs[0] && typeof latlngs[0].lat === 'number') {
                            const lineCoords = latlngs.map(point => [
                                point.lat,
                                point.lng
                            ]);

                            if (lineCoords.length >= 2) {
                                campusRoadSegments.push(lineCoords);
                            }

                            return;
                        }

                        // Nếu là MultiLineString, tiếp tục duyệt từng tuyến
                        latlngs.forEach(collectRoadLines);
                    };

                    collectRoadLines(layer.getLatLngs());
                }

            } else if (props.category === 'parking') {
                // Bãi xe chỉ dùng để hiển thị, không dùng tìm đường
                parkingLayer.addLayer(layer);

            } else {
                buildingLayer.addLayer(layer);
            }
            }
        });

        if (typeof initSearch === 'function') {
            initSearch(featureList, map);
        }
    })
    .catch(err => console.error("Không thể lấy dữ liệu từ Backend:", err));

// ==========================================
// 4. QUẢN LÝ CHU KỲ GPS & TỰ ĐỘNG ĐỊNH VỊ
// ==========================================
let watchId = null;
let currentTrack = JSON.parse(localStorage.getItem('hust_gps_track')) || [];
let savedCycles = JSON.parse(localStorage.getItem('hust_saved_cycles')) || [];
let currentCycleNumber = savedCycles.length + 1;

const trackPolyline = L.polyline(currentTrack, {
    color: '#e74c3c',
    weight: 4,
    opacity: 0.85,
    dashArray: '6, 8'
}).addTo(map);

const historyTrackGroup = L.layerGroup().addTo(map);

let currentMarker = null;
let accuracyCircle = null;

const btnToggleTrack = document.getElementById('btn-toggle-track');
const cycleSelect = document.getElementById('cycle-select');
const btnClearAll = document.getElementById('btn-clear-all');
const statusDisplay = document.getElementById('status-display');

function calculateTotalDistance(coords) {
    let dist = 0;
    for (let i = 1; i < coords.length; i++) {
        dist += getDist(coords[i-1], coords[i]);
    }
    return Math.round(dist);
}

function updateStatusBar(statusText, lat = null, lng = null, customDist = null) {
    if (!statusDisplay) return;
    const dist = customDist !== null ? customDist : calculateTotalDistance(currentTrack);
    const coordText = (lat && lng) ? `Vĩ độ: ${Number(lat).toFixed(7)} | Kinh độ: ${Number(lng).toFixed(7)}` : '--';
    statusDisplay.innerHTML = `Trạng thái: <span class="status-highlight">${statusText}</span> | Chu kỳ: #${currentCycleNumber} | Quãng đường: ${dist} m | <span id="coordinate-status" style="color: #ffeb3b; font-weight: bold; background: rgba(0,0,0,0.3); padding: 2px 8px; border-radius: 3px;">Tọa độ: ${coordText}</span>`;
}

function updateCycleDropdown() {
    if (!cycleSelect) return;
    cycleSelect.innerHTML = '<option value="current">-- Đang theo dõi / Hiện tại --</option>';
    savedCycles.forEach((c, idx) => {
        const opt = document.createElement('option');
        opt.value = idx;
        opt.textContent = `Chu kỳ #${idx + 1} (${c.distance}m - ${c.time})`;
        cycleSelect.appendChild(opt);
    });
}
updateCycleDropdown();

// Cập nhật vị trí hiện tại lên bản đồ
function renderCurrentLocation(lat, lng, accuracy) {
    const newLatLng = [lat, lng];
    if (!currentMarker) {
        currentMarker = L.circleMarker(newLatLng, {
            radius: 8,
            color: '#ffffff',
            fillColor: '#2980b9',
            fillOpacity: 1,
            weight: 2
        }).addTo(map).bindPopup("<b>Vị trí hiện tại của bạn</b>");
    } else {
        currentMarker.setLatLng(newLatLng);
    }

    if (!accuracyCircle) {
        accuracyCircle = L.circle(newLatLng, {
            radius: accuracy,
            color: '#3498db',
            fillColor: '#3498db',
            fillOpacity: 0.15,
            weight: 1
        }).addTo(map);
    } else {
        accuracyCircle.setLatLng(newLatLng);
        accuracyCircle.setRadius(accuracy);
    }
}

// TỰ ĐỘNG XÁC ĐỊNH VỊ TRÍ KHI VỪA VÀO TRANG WEB
if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            const lat = pos.coords.latitude;
            const lng = pos.coords.longitude;
            renderCurrentLocation(lat, lng, pos.coords.accuracy);
            map.panTo([lat, lng]);
            updateStatusBar("Đã nhận vị trí của bạn", lat, lng);
        },
        (err) => {
            console.warn("Không thể tự động lấy GPS:", err.message);
            updateStatusBar("Sẵn sàng (Chưa bật GPS)");
        },
        { enableHighAccuracy: true, timeout: 15000 }
    );
}

// Biến lưu thời điểm nhận tọa độ GPS gần nhất
let lastAcceptedTimestamp = null;

function handleNewPosition(position) {
    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    const accuracy = position.coords.accuracy;
    const newLatLng = [lat, lng];

    // 1. Bỏ qua tọa độ có độ chính xác quá thấp
    if (accuracy > 60) {
        console.warn("Bỏ qua tọa độ GPS không chính xác:", accuracy);
        return;
    }

    renderCurrentLocation(lat, lng, accuracy);

    const last = currentTrack[currentTrack.length - 1];

    if (last) {
        const distance = getDist(last, newLatLng);
        const currentTimestamp = position.timestamp;

        // 2. Bỏ qua các điểm quá gần nhau để hạn chế GPS rung
        if (distance < 2) {
            return;
        }

        // 3. Bỏ qua tọa độ có tốc độ di chuyển bất thường
        if (lastAcceptedTimestamp !== null) {
            const timeDiff = (currentTimestamp - lastAcceptedTimestamp) / 1000;

            if (timeDiff > 0) {
                const speed = distance / timeDiff;

                // 10 m/s tương đương 36 km/h
                if (speed > 10) {
                    console.warn("Bỏ qua tọa độ GPS bất thường:", speed);
                    return;
                }
            }
        }
    }

    // 4. Lưu tọa độ hợp lệ
    currentTrack.push(newLatLng);
    lastAcceptedTimestamp = position.timestamp;

    trackPolyline.setLatLngs(currentTrack);

    localStorage.setItem(
        'hust_gps_track',
        JSON.stringify(currentTrack)
    );

    map.panTo(newLatLng);

    updateStatusBar(
        "Đang ghi chu kỳ GPS...",
        lat,
        lng
    );
}

if (btnToggleTrack) {
    btnToggleTrack.addEventListener('click', () => {
        if (watchId === null) {
            if (!navigator.geolocation) {
                alert("Trình duyệt không hỗ trợ Geolocation.");
                return;
            }

            currentTrack = [];
            lastAcceptedTimestamp = null;

            trackPolyline.setLatLngs([]);

            historyTrackGroup.clearLayers();

            if (!map.hasLayer(trackPolyline)) {
                trackPolyline.addTo(map);
            }

            if (cycleSelect) {
                cycleSelect.value = 'current';
            }

            localStorage.removeItem('hust_gps_track');

            watchId = navigator.geolocation.watchPosition(
                handleNewPosition,
                (err) => {
                    console.warn("Lỗi GPS:", err.message);
                    updateStatusBar("Đang tìm tín hiệu GPS...");
                },
                { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 }
            );

            btnToggleTrack.innerText = 'Kết thúc chu kỳ';
            btnToggleTrack.className = 'btn-cycle-toggle stop';
            updateStatusBar("Đang ghi chu kỳ GPS...");
        } else {
            navigator.geolocation.clearWatch(watchId);
            watchId = null;

            if (currentTrack.length >= 2) {
                const dist = calculateTotalDistance(currentTrack);
                savedCycles.push({
                    coords: [...currentTrack],
                    distance: dist,
                    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                });
                localStorage.setItem('hust_saved_cycles', JSON.stringify(savedCycles));
                currentCycleNumber = savedCycles.length + 1;
                updateCycleDropdown();
            }

            btnToggleTrack.innerText = 'Bắt đầu chu kỳ';
            btnToggleTrack.className = 'btn-cycle-toggle start';
            updateStatusBar("Đã kết thúc chu kỳ");
        }
    });
}

// Nút Xóa tất cả: Chỉ xóa chu kỳ GPS và lịch sử chu kỳ
if (btnClearAll) {
    btnClearAll.addEventListener('click', () => {
        if (confirm("Bạn có chắc chắn muốn xóa tất cả các chu kỳ GPS đã lưu? (Không ảnh hưởng đến đường chỉ dẫn)")) {
            currentTrack = [];
            savedCycles = [];
            currentCycleNumber = 1;
            trackPolyline.setLatLngs([]);
            historyTrackGroup.clearLayers();

            localStorage.removeItem('hust_gps_track');
            localStorage.removeItem('hust_saved_cycles');

            updateCycleDropdown();
            updateStatusBar("Đã xóa dữ liệu các chu kỳ");
        }
    });
}

// Xem lại chu kỳ GPS đã lưu
if (cycleSelect) {
    cycleSelect.addEventListener('change', function () {
        const selectedValue = this.value;

        historyTrackGroup.clearLayers();

        if (selectedValue === 'current') {
            // Hiển thị chu kỳ hiện tại
            if (!map.hasLayer(trackPolyline)) {
                trackPolyline.addTo(map);
            }

            trackPolyline.setLatLngs(currentTrack);

            if (currentTrack.length > 1) {
                map.fitBounds(trackPolyline.getBounds(), {
                    padding: [40, 40]
                });
            }

            updateStatusBar("Đang xem chu kỳ hiện tại");
            return;
        }

        // Ẩn đường đi hiện tại
        if (map.hasLayer(trackPolyline)) {
            map.removeLayer(trackPolyline);
        }

        const cycle = savedCycles[Number(selectedValue)];

        if (!cycle || !cycle.coords || cycle.coords.length === 0) {
            return;
        }

        // Vẽ lại đường đi của chu kỳ được chọn
        const historyPolyline = L.polyline(cycle.coords, {
            color: '#e74c3c',
            weight: 4,
            opacity: 0.9,
            dashArray: '6, 8'
        }).addTo(historyTrackGroup);

        if (cycle.coords.length > 1) {
            map.fitBounds(historyPolyline.getBounds(), {
                padding: [40, 40]
            });
        }

        updateStatusBar(
            `Đang xem chu kỳ #${Number(selectedValue) + 1}`,
            null,
            null,
            cycle.distance
        );
    });
}

// ==========================================
// 6. QUẢN LÝ VẼ CÂY CON & LƯU TỌA ĐỘ VÀO DATABASE
// ==========================================
let isAddTreeMode = false;
const btnAddTree = document.getElementById('btn-add-tree');

if (btnAddTree) {
    btnAddTree.addEventListener('click', () => {
        isAddTreeMode = !isAddTreeMode;
        if (isAddTreeMode) {
            btnAddTree.classList.add('active');
            btnAddTree.innerText = '🌱 Đang trồng cây (Nhấp bản đồ)';
            map.getContainer().style.cursor = 'crosshair';
            updateStatusBar("Chế độ thêm cây đang BẬT: Nhấp vào vị trí bất kỳ trên bản đồ để trồng cây.");
        } else {
            btnAddTree.classList.remove('active');
            btnAddTree.innerText = '🌱 Thêm cây';
            map.getContainer().style.cursor = '';
            updateStatusBar("Đã tắt chế độ thêm cây.");
        }
    });
}

// Nút Xóa toàn bộ cây con trên bản đồ và database
const btnClearTrees = document.getElementById('btn-clear-trees');
if (btnClearTrees) {
    btnClearTrees.addEventListener('click', async () => {
        if (!confirm("Bạn có chắc chắn muốn xóa TẤT CẢ các cây xanh trên bản đồ và trong cơ sở dữ liệu?")) return;
        try {
            const res = await fetch('http://localhost:3000/api/trees', { method: 'DELETE' });
            if (!res.ok) throw new Error("Lỗi khi gửi yêu cầu xóa cây");
            const data = await res.json();

            // Xóa toàn bộ marker cây trên treeLayer
            treeMarkersMap.forEach((marker) => {
                treeLayer.removeLayer(marker);
            });
            treeMarkersMap.clear();

            updateStatusBar(`✅ Đã xóa sạch ${data.count || 0} cây xanh khỏi cơ sở dữ liệu`);
        } catch (err) {
            console.error("Lỗi xóa toàn bộ cây:", err);
            alert("Lỗi khi xóa toàn bộ cây: " + err.message);
        }
    });
}

// Hàm gửi POST lên Backend để lưu cây vào PostgreSQL & hiển thị tọa độ
async function addNewTree(lat, lng) {
    const fixedLat = Number(lat.toFixed(7));
    const fixedLng = Number(lng.toFixed(7));

    // 1. Cập nhật tức thì lên thanh trạng thái Header (chữ vàng nổi bật)
    updateStatusBar("Đang cắm cây & lấy tọa độ...", fixedLat, fixedLng);

    // 2. In ra Console trình duyệt bảng tọa độ chi tiết
    console.log("📍 TỌA ĐỘ VỪA NHẤP ĐÚP (WGS84 / EPSG:4326):", {
        Vĩ_độ_Latitude: fixedLat,
        Kinh_độ_Longitude: fixedLng
    });

    try {
        const response = await fetch('http://localhost:3000/api/trees', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                name: 'Cây xanh',
                lat: fixedLat,
                lng: fixedLng
            })
        });

        let newId = null;
        let newName = 'Cây xanh';
        let resData = null;

        if (response.ok) {
            resData = await response.json();
            const feature = resData.feature;
            newId = feature.properties.id;
            newName = feature.properties.name || `Cây xanh #${newId}`;
            updateStatusBar(`✅ Đã lưu ${newName}`, fixedLat, fixedLng);
        } else {
            const errBody = await response.json().catch(() => ({}));
            throw new Error(errBody.error || `Lỗi máy chủ (${response.status})`);
        }

        // Tạo marker cây xanh và MỞ POPUP HIỆN TỌA ĐỘ NGAY TẠI CHỖ
        const treeProps = (resData && resData.feature) ? resData.feature.properties : { id: newId, name: newName };
        const marker = createTreeMarker([fixedLat, fixedLng], treeProps);
        treeLayer.addLayer(marker);

        // Đảm bảo lớp của cây mới trồng đang được bật trên bản đồ để có thể bấm thao tác ngay
        if (marker._speciesLayer && !map.hasLayer(marker._speciesLayer)) {
            map.addLayer(marker._speciesLayer);
        }

        if (newId) {
            treeMarkersMap.set(newId, marker);
        }

        attachTreeMarkerEvents(marker, treeProps, [fixedLat, fixedLng]);
        marker.openPopup();
        console.log(`🌲 Đã cắm cây thành công: ${newName} tại [${fixedLat}, ${fixedLng}]`);

    } catch (err) {
        console.error("❌ Lỗi khi thêm cây:", err);
        alert("Không thể lưu cây mới vào cơ sở dữ liệu: " + err.message);
        updateStatusBar(`❌ Lỗi khi lưu cây mới`);
    }
}

// Nhấp chuột vào bản đồ khi đang bật chế độ thêm cây
map.on('click', (e) => {
    if (!isAddTreeMode) return;
    // Nếu người dùng nhấp trực tiếp vào biểu tượng cây, popup hoặc bảng điều khiển thì không trồng đè cây mới
    const target = e.originalEvent && e.originalEvent.target;
    if (target && target.closest && target.closest('.custom-tree-icon, .leaflet-popup, .leaflet-control')) {
        return;
    }
    addNewTree(e.latlng.lat, e.latlng.lng);
});

// ==========================================
// CON TRỎ CHỈ HIỂN THỊ TỌA ĐỘ KHI NHẤP ĐÚP (KHÔNG THÊM CÂY)
// ==========================================
let coordPointerMarker = null;

const coordPointerIcon = L.divIcon({
    html: `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 32" width="26" height="34" style="display:block; filter: drop-shadow(0 2px 5px rgba(0,0,0,0.45));">
            <path d="M12 0 C5.37 0 0 5.37 0 12 C0 20 12 32 12 32 C12 32 24 20 24 12 C24 5.37 18.63 0 12 0 Z" fill="#e74c3c" stroke="#b71c1c" stroke-width="1.2"/>
            <circle cx="12" cy="11" r="5" fill="#ffffff"/>
            <circle cx="12" cy="11" r="2.5" fill="#e74c3c"/>
        </svg>
    `,
    className: 'coord-pointer-icon',
    iconSize: [26, 34],
    iconAnchor: [13, 34],
    popupAnchor: [0, -34]
});

// Hàm đóng con trỏ tọa độ
window.removeCoordPointer = function() {
    if (coordPointerMarker) {
        map.removeLayer(coordPointerMarker);
        coordPointerMarker = null;
        updateStatusBar("Đã đóng con trỏ tọa độ");
    }
};

// Hàm hiển thị con trỏ đo tọa độ khi nhấp đúp (CHỈ HIỂN THỊ TỌA ĐỘ, KHÔNG THÊM CÂY)
function showCoordinatePointer(lat, lng) {
    const fixedLat = Number(lat.toFixed(7));
    const fixedLng = Number(lng.toFixed(7));

    // 1. Cập nhật dòng trạng thái Header
    updateStatusBar("Điểm đo tọa độ", fixedLat, fixedLng);

    // 2. In ra Console trình duyệt
    console.log("📍 TỌA ĐỘ VỪA NHẤP ĐÚP (WGS84 / EPSG:4326):", {
        Vĩ_độ_Latitude: fixedLat,
        Kinh_độ_Longitude: fixedLng
    });

    const popupContent = `
        <div style="font-size: 13px; min-width: 195px; padding: 2px;">
            <b style="color: #c0392b; font-size: 14px;">📍 Con trỏ tọa độ</b><br>
            <hr style="margin: 6px 0; border: none; border-top: 1px solid #eee;">
            <div style="margin-bottom: 6px; line-height: 1.5; color: #444;">
                Hệ tọa độ: <b>WGS84 (EPSG:4326)</b><br>
                Vĩ độ (Lat): <b style="color: #111;">${fixedLat}</b><br>
                Kinh độ (Lng): <b style="color: #111;">${fixedLng}</b>
            </div>
            <div style="display: flex; gap: 6px; margin-top: 8px;">
                <button onclick="navigator.clipboard.writeText('${fixedLat}, ${fixedLng}'); this.innerText='Đã sao chép!';" 
                        style="flex: 1; padding: 5px 8px; background: #2980b9; color: white; border: none; border-radius: 3px; cursor: pointer; font-size: 11px; font-weight: bold;">
                    📋 Sao chép
                </button>
                <button onclick="window.removeCoordPointer()" 
                        style="padding: 5px 8px; background: #7f8c8d; color: white; border: none; border-radius: 3px; cursor: pointer; font-size: 11px;">
                    ✖️ Đóng
                </button>
            </div>
        </div>
    `;

    if (!coordPointerMarker) {
        coordPointerMarker = L.marker([fixedLat, fixedLng], { icon: coordPointerIcon }).addTo(map);
    } else {
        coordPointerMarker.setLatLng([fixedLat, fixedLng]);
    }

    coordPointerMarker.bindPopup(popupContent).openPopup();
}

// Nhấp đúp (Double-click): CHỈ TẠO CON TRỎ ĐO TỌA ĐỘ, KHÔNG THÊM CÂY
map.on('dblclick', (e) => {
    showCoordinatePointer(e.latlng.lat, e.latlng.lng);
});

// Hàm xóa cây khỏi database và bản đồ
window.deleteTree = async function(id) {
    if (!confirm(`Bạn có chắc muốn xóa cây xanh #${id} khỏi cơ sở dữ liệu?`)) return;

    try {
        const response = await fetch(`http://localhost:3000/api/trees/${id}`, {
            method: 'DELETE'
        });

        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || `Lỗi HTTP ${response.status}`);
        }

        const marker = treeMarkersMap.get(id);
        if (marker) {
            treeLayer.removeLayer(marker);
            treeMarkersMap.delete(id);
        }

        updateStatusBar(`✅ Đã xóa cây #${id} khỏi cơ sở dữ liệu`);
    } catch (err) {
        console.error("❌ Lỗi xóa cây:", err);
        alert("Lỗi khi xóa cây: " + err.message);
    }
};

// ==================================================================
// QUẢN LÝ THÔNG TIN ĐỊNH DANH CÂY
// ==================================================================
let currentEditTreeId = null;

// Mở modal chỉnh sửa thông tin cây
window.openEditTreeModal = function(id) {
    const marker = treeMarkersMap.get(id);
    if (!marker) return;

    currentEditTreeId = id;
    const props = marker.treeProperties || {};
    document.getElementById('edit-tree-id').value = id;
    document.getElementById('edit-tree-name').value = props.name || '';
    document.getElementById('edit-tree-code').value = props.code || '';
    document.getElementById('edit-tree-species').value = props.species || 'Chưa xác định';
    document.getElementById('edit-tree-desc').value = props.description || '';

    document.getElementById('tree-modal').style.display = 'flex';
};

// Đóng modal chỉnh sửa
window.closeTreeModal = function() {
    document.getElementById('tree-modal').style.display = 'none';
    currentEditTreeId = null;
};

// Lưu metadata cây; ảnh tham chiếu được nạp trong AI để tạo vector riêng.
window.saveTreeDetails = async function() {
    if (!currentEditTreeId) return;

    const id = currentEditTreeId;
    const name = document.getElementById('edit-tree-name').value.trim();
    const code = document.getElementById('edit-tree-code').value.trim();
    const species = document.getElementById('edit-tree-species').value;
    const description = document.getElementById('edit-tree-desc').value.trim();

    const payload = {
        name: name || undefined,
        code: code || undefined,
        species: species,
        description: description
    };

    updateStatusBar(`Đang lưu thông tin cây #${id}...`);

    try {
        const res = await fetch(`http://localhost:3000/api/trees/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!res.ok) throw new Error(`Lỗi cập nhật: ${res.status}`);

        const data = await res.json();
        const updated = data.tree;

        const marker = treeMarkersMap.get(id);
        if (marker) {
            marker.treeProperties = {
                ...marker.treeProperties,
                name: updated.name,
                code: updated.code,
                species: updated.species,
                description: updated.description,
                image_url: null
            };

            // Di chuyển marker sang layer loài cây mới tương ứng
            removeTreeMarkerFromLayer(marker);
            addTreeMarkerToLayer(marker, updated.species);

            // Cập nhật biểu tượng theo đúng loài cây
            const newSvg = getTreeIconSvg(updated.species);
            marker.setIcon(L.divIcon({
                html: newSvg,
                className: 'custom-tree-icon',
                iconSize: [22, 22],
                iconAnchor: [11, 11],
                popupAnchor: [0, -11]
            }));

            const latlng = marker.getLatLng();
            const neighbors = highlightTreeAndFindNeighbors(id, latlng);
            marker.setPopupContent(renderTreePopupContent(marker.treeProperties, latlng, neighbors));
            marker.openPopup();
        }

        window.closeTreeModal();
        updateStatusBar(`✅ Đã lưu thông tin cây #${id}`);
    } catch (err) {
        console.error("Lỗi lưu thông tin cây:", err);
        alert("Không thể lưu thông tin cây: " + err.message);
    }
};

// Mở xem ảnh lớn (Lightbox)
window.viewFullImage = function(url, caption) {
    const lightbox = document.getElementById('image-lightbox');
    const img = document.getElementById('lightbox-img');
    const cap = document.getElementById('lightbox-caption');

    img.src = url;
    cap.textContent = caption || '';
    lightbox.style.display = 'flex';
};

// ==========================================
// 5. TÌM KIẾM ĐỊA ĐIỂM
// ==========================================
const searchInput = document.getElementById('search-input');
const searchBtn = document.getElementById('search-btn');
const searchResults = document.getElementById('search-results');

function performSearch() {
    if (!searchInput || !searchResults) return;
    const keyword = searchInput.value.trim().toLowerCase();
    searchResults.innerHTML = '';

    if (!keyword) {
        searchResults.style.display = 'none';
        return;
    }

    const matched = featureList.filter(item => 
        item.name.toLowerCase().includes(keyword)
    );

    if (matched.length === 0) {
        searchResults.innerHTML = '<li style="color: #888; cursor: default;">Không tìm thấy địa điểm...</li>';
        searchResults.style.display = 'block';
        return;
    }

    matched.slice(0, 7).forEach(item => {
        const li = document.createElement('li');
        li.textContent = item.name;
        li.addEventListener('click', () => {
            searchResults.style.display = 'none';
            searchInput.value = item.name;

            if (item.layer) {
                let destLatLng;
                if (typeof item.layer.getBounds === 'function') {
                    const center = item.layer.getBounds().getCenter();
                    destLatLng = [center.lat, center.lng];
                } else if (typeof item.layer.getLatLng === 'function') {
                    const pt = item.layer.getLatLng();
                    destLatLng = [pt.lat, pt.lng];
                }

                if (destLatLng) {
                    const startLatLng = currentMarker ? [currentMarker.getLatLng().lat, currentMarker.getLatLng().lng] : [21.0048, 105.8431];

                    if (destinationMarker) map.removeLayer(destinationMarker);
                    destinationMarker = L.marker(destLatLng).addTo(map).bindPopup(`<b>Điểm đến: ${item.name}</b>`).openPopup();

                    if (btnToggleRoute) {
                        btnToggleRoute.dataset.start = JSON.stringify(startLatLng);
                        btnToggleRoute.dataset.end = JSON.stringify(destLatLng);
                        btnToggleRoute.dataset.name = item.name;
                    }

                    drawRouteToBuilding(startLatLng, destLatLng, item.name);
                }
            }
        });
        searchResults.appendChild(li);
    });

    searchResults.style.display = 'block';
}

if (searchInput) searchInput.addEventListener('input', performSearch);
if (searchBtn) searchBtn.addEventListener('click', performSearch);

document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-box') && searchResults) {
        searchResults.style.display = 'none';
    }
});

initAiStudio({
    map,
    treeMarkersMap,
    renderTreePopupContent,
    highlightTreeAndFindNeighbors,
    updateStatusBar
});

updateStatusBar("Đang khởi động...");
