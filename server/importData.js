const fs = require('fs');
const path = require('path');
const pool = require('./db');

async function importGeoJSON() {
    try {
        // Đổi đường dẫn trỏ thẳng vào file export.geojson mới
        const filePath = path.join(__dirname, '../export.geojson');
        const rawData = fs.readFileSync(filePath, 'utf8');
        const geojson = JSON.parse(rawData);

        console.log(`Đang đọc ${geojson.features.length} đối tượng từ file export.geojson...`);

        // Làm sạch bảng cũ trước khi nạp mới
        await pool.query('TRUNCATE TABLE campus_features RESTART IDENTITY;');

        let count = 0;

        for (const feature of geojson.features) {
            const props = feature.properties || {};
            const geom = feature.geometry;

            if (!geom) continue;

            const name = (props.name || props.ref || '').trim();

            // Phân loại nhóm đối tượng
            let category = 'building';
            if (props.natural === 'water' || props.water) {
                category = 'water';
            } else if (props.leisure || props.landuse === 'grass' || props.natural === 'tree') {
                category = 'tree';
            } else if (props.highway) {
                category = 'road'; // Nhận diện tuyến đường
            } else if (props.building) {
                category = 'building';
            } else if (props.parking) {
                category = 'parking';
            } else {
                if (geom.type === 'LineString' || geom.type === 'MultiLineString') {
                    category = 'road';
                } else {
                    continue;
                }
            }

            const levels = parseInt(props['building:levels']) || (props.building ? 1 : 0);

            // Chèn vào Database PostgreSQL / PostGIS
            const insertQuery = `
                INSERT INTO campus_features (name, category, levels, geom)
                VALUES ($1, $2, $3, ST_SetSRID(ST_GeomFromGeoJSON($4), 4326))
            `;

            await pool.query(insertQuery, [
                name || null,
                category,
                levels,
                JSON.stringify(geom)
            ]);

            count++;
        }

        console.log(`✅ Thành công! Đã nạp ${count} đối tượng từ export.geojson vào database.`);
    } catch (err) {
        console.error("❌ Lỗi nạp dữ liệu:", err);
    } finally {
        await pool.end();
    }
}

importGeoJSON();