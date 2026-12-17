const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const pool = require('./db');
const { initAiDatabaseSchema, registerAiRoutes } = require('./ai_service');

const app = express();
const PORT = 3000;

// Thư mục lưu ảnh cây chụp thực tế
const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

app.use(cors());
// Hỗ trợ upload ảnh Base64 dung lượng tới 25MB
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Phục vụ tĩnh thư mục uploads ảnh
app.use('/uploads', express.static(UPLOADS_DIR));

// Hàm hỗ trợ lưu ảnh Base64 thành file
function saveBase64Image(base64Data, treeId) {
    if (!base64Data || typeof base64Data !== 'string') return null;
    const matches = base64Data.match(/^data:image\/([A-Za-z-+\/]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
        if (base64Data.startsWith('/uploads/') || base64Data.startsWith('http')) {
            return base64Data;
        }
        return null;
    }
    const ext = matches[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    const buffer = Buffer.from(matches[2], 'base64');
    const filename = `tree_${treeId}_${Date.now()}.${ext}`;
    const filepath = path.join(UPLOADS_DIR, filename);
    fs.writeFileSync(filepath, buffer);
    return `/uploads/${filename}`;
}

// Trang kiểm tra trạng thái Backend
app.get('/', (req, res) => {
    res.send(`
        <h1>Backend bản đồ số Bách Khoa đang hoạt động!</h1>
        <p>Trạng thái: Online</p>
        <a href="/api/features">Xem dữ liệu GeoJSON</a> | 
        <a href="/api/trees">Xem danh sách cây xanh</a>
    `);
});

// API lấy dữ liệu toàn bộ bản đồ GeoJSON (tòa nhà, đường, cây, hồ, bãi xe...)
app.get('/api/features', async (req, res) => {
    try {
        const query = `
            SELECT jsonb_build_object(
                'type', 'FeatureCollection',
                'features', COALESCE(
                    jsonb_agg(
                        jsonb_build_object(
                            'type', 'Feature',
                            'id', id,
                            'properties', jsonb_build_object(
                                'id', id,
                                'name', name,
                                'category', category,
                                'levels', levels,
                                'image_url', CASE WHEN category = 'tree' THEN NULL ELSE image_url END,
                                'species', species,
                                'code', code,
                                'description', description,
                                'has_vector', (feature_vector IS NOT NULL),
                                'embedding_dim', embedding_dim,
                                'embedding_model', embedding_model,
                                'vector_updated_at', vector_updated_at
                            ),
                            'geometry', ST_AsGeoJSON(geom)::jsonb
                        )
                    ),
                    '[]'::jsonb
                )
            ) AS geojson
            FROM campus_features;
        `;

        const result = await pool.query(query);
        res.json(result.rows[0].geojson);
    } catch (error) {
        console.error('❌ Lỗi truy vấn Database:', error);
        res.status(500).json({
            error: 'Lỗi truy vấn cơ sở dữ liệu'
        });
    }
});

// API lấy riêng danh sách các điểm cây xanh (Point)
app.get('/api/trees', async (req, res) => {
    try {
        const query = `
            SELECT id, name, category, levels, NULL::text AS image_url, species, code, description,
                   (feature_vector IS NOT NULL) AS has_vector,
                   embedding_dim, embedding_model, vector_updated_at,
                   ST_Y(geom) AS latitude,
                   ST_X(geom) AS longitude,
                   ST_AsGeoJSON(geom)::jsonb AS geometry
            FROM campus_features
            WHERE category = 'tree' AND ST_GeometryType(geom) = 'ST_Point'
            ORDER BY id ASC;
        `;
        const result = await pool.query(query);
        res.json(result.rows);
    } catch (error) {
        console.error('❌ Lỗi lấy danh sách cây xanh:', error);
        res.status(500).json({ error: 'Lỗi truy vấn danh sách cây' });
    }
});

// API thêm cây xanh mới vào Database
app.post('/api/trees', async (req, res) => {
    try {
        const { name, lat, lng, latitude, longitude, species, code, description } = req.body;
        const finalLat = parseFloat(lat ?? latitude);
        const finalLng = parseFloat(lng ?? longitude);

        if (isNaN(finalLat) || isNaN(finalLng)) {
            return res.status(400).json({ error: 'Tọa độ không hợp lệ (lat, lng)' });
        }

        const treeName = (name && name.trim()) || 'Cây xanh';

        // PostGIS: ST_Point(longitude, latitude) - X là kinh độ, Y là vĩ độ, SRID 4326 (WGS84)
        const insertQuery = `
            INSERT INTO campus_features (name, category, levels, species, code, description, geom)
            VALUES ($1, 'tree', 0, $2, $3, $4, ST_SetSRID(ST_Point($5, $6), 4326))
            RETURNING id, name, category, levels, image_url, species, code, description, ST_AsGeoJSON(geom)::jsonb AS geometry;
        `;

        const result = await pool.query(insertQuery, [
            treeName,
            species || 'Chưa xác định',
            code || null,
            description || '',
            finalLng,
            finalLat
        ]);
        const row = result.rows[0];

        const feature = {
            type: 'Feature',
            id: row.id,
            properties: {
                id: row.id,
                name: row.name,
                category: row.category,
                levels: row.levels,
                image_url: null,
                species: row.species,
                code: row.code,
                description: row.description
            },
            geometry: row.geometry
        };

        console.log(`🌲 Đã thêm cây mới: ID ${row.id} - ${treeName} - [${finalLat}, ${finalLng}]`);

        res.status(201).json({
            success: true,
            message: 'Đã lưu cây vào cơ sở dữ liệu thành công',
            feature
        });
    } catch (error) {
        console.error('❌ Lỗi thêm cây vào Database:', error);
        res.status(500).json({ error: 'Lỗi máy chủ khi lưu cây' });
    }
});

// API cập nhật metadata cây; ảnh tham chiếu được xử lý ở pipeline AI thành vector.
app.put('/api/trees/:id', async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) {
            return res.status(400).json({ error: 'ID không hợp lệ' });
        }

        const { name, species, code, description } = req.body;

        const updateQuery = `
            UPDATE campus_features
            SET name = COALESCE($1, name),
                species = COALESCE($2, species),
                code = COALESCE($3, code),
                description = COALESCE($4, description)
            WHERE id = $5 AND category = 'tree'
            RETURNING id, name, category, levels, image_url, species, code, description, ST_AsGeoJSON(geom)::jsonb AS geometry;
        `;

        const result = await pool.query(updateQuery, [
            name !== undefined ? name : null,
            species !== undefined ? species : null,
            code !== undefined ? code : null,
            description !== undefined ? description : null,
            id
        ]);

        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Không tìm thấy cây để cập nhật' });
        }

        const row = result.rows[0];
        console.log(`✏️ Đã cập nhật cây ID ${id}: ${row.name} (Ảnh: ${row.image_url ? 'Có' : 'Không'})`);

        res.json({
            success: true,
            message: 'Cập nhật thông tin cây thành công',
            tree: {
                id: row.id,
                name: row.name,
                category: row.category,
                image_url: null,
                species: row.species,
                code: row.code,
                description: row.description,
                geometry: row.geometry
            }
        });
    } catch (error) {
        console.error('❌ Lỗi cập nhật cây:', error);
        res.status(500).json({ error: 'Lỗi máy chủ khi cập nhật cây' });
    }
});

// API xóa 1 cây xanh cụ thể khỏi Database
app.delete('/api/trees/:id', async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) {
            return res.status(400).json({ error: 'ID không hợp lệ' });
        }

        const deleteQuery = `
            DELETE FROM campus_features
            WHERE id = $1 AND category = 'tree'
            RETURNING id, name, image_url;
        `;

        const result = await pool.query(deleteQuery, [id]);
        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Không tìm thấy cây xanh với ID này' });
        }

        const row = result.rows[0];
        // Nếu có ảnh trên đĩa, xóa file ảnh
        if (row.image_url && row.image_url.startsWith('/uploads/')) {
            const filePath = path.join(__dirname, row.image_url);
            if (fs.existsSync(filePath)) {
                try { fs.unlinkSync(filePath); } catch (e) {}
            }
        }

        console.log(`🗑️ Đã xóa cây ID ${id} khỏi Database`);

        res.json({
            success: true,
            message: `Đã xóa cây #${id} thành công`,
            id
        });
    } catch (error) {
        console.error('❌ Lỗi xóa cây khỏi Database:', error);
        res.status(500).json({ error: 'Lỗi máy chủ khi xóa cây' });
    }
});

// API xóa toàn bộ cây con (Point) khỏi Database
app.delete('/api/trees', async (req, res) => {
    try {
        const deleteQuery = `
            DELETE FROM campus_features
            WHERE category = 'tree' AND ST_GeometryType(geom) = 'ST_Point'
            RETURNING id, image_url;
        `;

        const result = await pool.query(deleteQuery);
        // Xóa các file ảnh tương ứng
        result.rows.forEach(r => {
            if (r.image_url && r.image_url.startsWith('/uploads/')) {
                const filePath = path.join(__dirname, r.image_url);
                if (fs.existsSync(filePath)) {
                    try { fs.unlinkSync(filePath); } catch (e) {}
                }
            }
        });

        console.log(`🗑️ Đã xóa sạch ${result.rowCount} cây con khỏi Database`);

        res.json({
            success: true,
            message: `Đã xóa sạch ${result.rowCount} cây con khỏi cơ sở dữ liệu`,
            count: result.rowCount
        });
    } catch (error) {
        console.error('❌ Lỗi xóa toàn bộ cây khỏi Database:', error);
        res.status(500).json({ error: 'Lỗi máy chủ khi xóa cây' });
    }
});

// Đăng ký các API AI (Gán nhãn YOLO, Export dataset, ONNX Vector & Nhận diện cây)
registerAiRoutes(app, pool, saveBase64Image);

// Kiểm tra database trước khi khởi động server
async function startServer() {
    try {
        await pool.query('SELECT 1');
        console.log('✅ Kết nối PostgreSQL thành công!');
        await initAiDatabaseSchema(pool);

        app.listen(PORT, () => {
            console.log(`🚀 Backend đang chạy: http://localhost:${PORT}`);
        });
    } catch (error) {
        console.error('❌ Không thể kết nối Database:', error.code || error.message || error);
        process.exit(1);
    }
}

startServer();
