const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');

const AI_DIR = path.join(__dirname, '..', 'ai');
const RAW_IMAGES_DIR = path.join(AI_DIR, 'raw_images');
const ANNOTATIONS_DIR = path.join(AI_DIR, 'annotations');
const DATASET_DIR = path.join(AI_DIR, 'dataset');
const MODELS_DIR = path.join(AI_DIR, 'models');
const RUNS_DIR = path.join(AI_DIR, 'runs');

const DEFAULT_CLASSES = ['Lộc vừng', 'Hoa sữa', 'Cây sung', 'Cây xanh khác'];
const CLASS_ALIASES = {
    'lộc vừng': 'Lộc vừng',
    'loc vung': 'Lộc vừng',
    'cây lộc vừng': 'Lộc vừng',
    'hoa sữa': 'Hoa sữa',
    'hoa sua': 'Hoa sữa',
    'cây hoa sữa': 'Hoa sữa',
    'cây sung': 'Cây sung',
    'cay sung': 'Cây sung',
    'sung': 'Cây sung'
};

function ensureAiDirectories() {
    [
        AI_DIR,
        RAW_IMAGES_DIR,
        ANNOTATIONS_DIR,
        path.join(DATASET_DIR, 'images', 'train'),
        path.join(DATASET_DIR, 'images', 'val'),
        path.join(DATASET_DIR, 'labels', 'train'),
        path.join(DATASET_DIR, 'labels', 'val'),
        MODELS_DIR,
        RUNS_DIR
    ].forEach((dir) => {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    });
}

function normalizeSpeciesLabel(label) {
    if (!label) return 'Cây xanh khác';
    const lower = String(label).trim().toLowerCase();
    if (CLASS_ALIASES[lower]) return CLASS_ALIASES[lower];
    for (const [alias, canonical] of Object.entries(CLASS_ALIASES)) {
        if (lower.includes(alias)) return canonical;
    }
    return 'Cây xanh khác';
}

function getClassId(label) {
    const canonical = normalizeSpeciesLabel(label);
    const idx = DEFAULT_CLASSES.indexOf(canonical);
    return idx >= 0 ? idx : DEFAULT_CLASSES.length - 1;
}

function findPythonExecutable() {
    const candidates = [
        process.env.AI_PYTHON_PATH,
        path.join(AI_DIR, 'python-runtime', 'python.exe'),
        'C:\\Users\\admin\\AppData\\Local\\Programs\\Python\\Python39\\python.exe',
        'python3',
        'python'
    ].filter(Boolean);

    for (const cand of candidates) {
        if (cand.includes('\\') || cand.includes('/')) {
            if (fs.existsSync(cand)) return cand;
        }
    }
    return candidates[candidates.length - 1];
}

function runPythonAiScript(scriptName, args = []) {
    return new Promise((resolve, reject) => {
        const pyExe = findPythonExecutable();
        const scriptPath = path.join(AI_DIR, scriptName);
        if (!fs.existsSync(scriptPath)) {
            return reject(new Error(`Không tìm thấy script AI: ${scriptPath}`));
        }

        execFile(
            pyExe,
            ['-B', scriptPath, ...args],
            {
                cwd: AI_DIR,
                env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
                maxBuffer: 15 * 1024 * 1024
            },
            (err, stdout, stderr) => {
                const rawOut = (stdout || '').trim();
                const rawErr = (stderr || '').trim();
                if (err) {
                    // Cố gắng parse JSON lỗi nếu Python đã in JSON ra stderr
                    try {
                        const lastLine = rawErr.split(/\r?\n/).filter(Boolean).pop();
                        const parsedErr = JSON.parse(lastLine);
                        return reject(new Error(parsedErr.error || rawErr));
                    } catch (_) {
                        return reject(new Error(rawErr || rawOut || err.message));
                    }
                }

                try {
                    const lines = rawOut.split(/\r?\n/).filter(Boolean);
                    const lastJson = lines[lines.length - 1];
                    resolve(JSON.parse(lastJson));
                } catch (_) {
                    resolve({ success: true, raw: rawOut });
                }
            }
        );
    });
}

function spawnPythonAiScript(scriptName, args = [], onLog = () => {}) {
    return new Promise((resolve, reject) => {
        const pyExe = findPythonExecutable();
        const scriptPath = path.join(AI_DIR, scriptName);
        if (!fs.existsSync(scriptPath)) {
            return reject(new Error(`Không tìm thấy script AI: ${scriptPath}`));
        }

        const child = spawn(pyExe, ['-B', '-u', scriptPath, ...args], {
            cwd: AI_DIR,
            env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
        });

        let lastStdoutLine = '';
        let lastStderrLine = '';
        let stdoutBuf = '';
        let stderrBuf = '';

        const flushLines = (chunk, isErr) => {
            const text = chunk.toString('utf8');
            if (isErr) stderrBuf += text;
            else stdoutBuf += text;

            const buf = isErr ? stderrBuf : stdoutBuf;
            const parts = buf.split(/\r?\n/);
            const remainder = parts.pop();
            if (isErr) stderrBuf = remainder;
            else stdoutBuf = remainder;

            for (const rawLine of parts) {
                const line = rawLine.trim();
                if (!line) continue;
                if (isErr) lastStderrLine = line;
                else lastStdoutLine = line;
                onLog(line);
            }
        };

        child.stdout.on('data', (chunk) => flushLines(chunk, false));
        child.stderr.on('data', (chunk) => flushLines(chunk, true));
        child.on('error', (err) => reject(err));
        child.on('close', (code) => {
            if (stdoutBuf.trim()) {
                lastStdoutLine = stdoutBuf.trim();
                onLog(lastStdoutLine);
            }
            if (stderrBuf.trim()) {
                lastStderrLine = stderrBuf.trim();
                onLog(lastStderrLine);
            }

            if (code !== 0) {
                try {
                    const parsedErr = JSON.parse(lastStderrLine);
                    return reject(new Error(parsedErr.error || lastStderrLine));
                } catch (_) {
                    return reject(new Error(lastStderrLine || lastStdoutLine || `Script ${scriptName} thoát với mã ${code}`));
                }
            }

            try {
                resolve(JSON.parse(lastStdoutLine));
            } catch (_) {
                resolve({ success: true, raw: lastStdoutLine });
            }
        });
    });
}

function l2Normalize(vec) {
    const arr = vec.map(Number);
    let sumSq = 0;
    for (let i = 0; i < arr.length; i++) {
        sumSq += arr[i] * arr[i];
    }
    const norm = Math.sqrt(sumSq);
    if (norm < 1e-12) return arr;
    return arr.map((v) => Number((v / norm).toFixed(8)));
}

function cosineSimilarity(vecA, vecB) {
    if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length || vecA.length === 0) {
        return 0;
    }
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < vecA.length; i++) {
        const a = Number(vecA[i]);
        const b = Number(vecB[i]);
        dot += a * b;
        normA += a * a;
        normB += b * b;
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 1e-12 ? dot / denom : 0;
}

async function initAiDatabaseSchema(pool) {
    ensureAiDirectories();

    // Mở rộng bảng campus_features để gắn trực tiếp vector đặc trưng lên đúng cây trên bản đồ
    await pool.query(`
        ALTER TABLE campus_features
        ADD COLUMN IF NOT EXISTS feature_vector DOUBLE PRECISION[],
        ADD COLUMN IF NOT EXISTS embedding_dim INTEGER,
        ADD COLUMN IF NOT EXISTS embedding_model VARCHAR(100),
        ADD COLUMN IF NOT EXISTS vector_updated_at TIMESTAMP;
    `);

    // Bảng lưu nhãn bounding box YOLO gán qua Web UI hoặc công cụ gán nhãn
    await pool.query(`
        CREATE TABLE IF NOT EXISTS tree_annotations (
            id SERIAL PRIMARY KEY,
            tree_id INTEGER REFERENCES campus_features(id) ON DELETE CASCADE,
            image_path TEXT NOT NULL,
            species_label VARCHAR(120) NOT NULL,
            bbox_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_at TIMESTAMP DEFAULT NOW()
        );
    `);

    // Bảng lưu lịch sử vector từng ảnh chụp của mỗi cây (nhiều góc chụp -> tính vector đại diện)
    await pool.query(`
        CREATE TABLE IF NOT EXISTS tree_embeddings (
            id SERIAL PRIMARY KEY,
            tree_id INTEGER REFERENCES campus_features(id) ON DELETE CASCADE,
            image_path TEXT,
            species_label VARCHAR(120),
            bbox_json JSONB,
            feature_vector DOUBLE PRECISION[] NOT NULL,
            embedding_dim INTEGER NOT NULL,
            model_name VARCHAR(100),
            created_at TIMESTAMP DEFAULT NOW()
        );
    `);

    console.log('✅ Đã khởi tạo Schema AI (Vector, Nhãn YOLO & Embeddings) trong PostgreSQL!');
}

function buildDatasetInNode(annotationsRows, treeRows) {
    ensureAiDirectories();

    ['images/train', 'images/val', 'labels/train', 'labels/val'].forEach((sub) => {
        const dir = path.join(DATASET_DIR, sub);
        fs.readdirSync(dir).forEach((f) => {
            const p = path.join(dir, f);
            if (fs.statSync(p).isFile()) fs.unlinkSync(p);
        });
    });

    const uploadsDir = path.join(__dirname, 'uploads');
    const resolveImg = (ref) => {
        if (!ref) return null;
        if (fs.existsSync(ref)) return ref;
        if (ref.startsWith('/uploads/')) {
            const cand = path.join(uploadsDir, ref.replace('/uploads/', ''));
            if (fs.existsSync(cand)) return cand;
        }
        const base = path.basename(ref);
        for (const d of [uploadsDir, RAW_IMAGES_DIR]) {
            const cand = path.join(d, base);
            if (fs.existsSync(cand)) return cand;
        }
        return null;
    };

    const items = [];
    const seenImgs = new Set();

    // 1. Từ các file .txt trong ai/annotations
    fs.readdirSync(ANNOTATIONS_DIR).forEach((file) => {
        if (!file.endsWith('.txt')) return;
        const stem = path.basename(file, '.txt');
        const txtContent = fs.readFileSync(path.join(ANNOTATIONS_DIR, file), 'utf8').trim();
        if (!txtContent) return;

        let imgPath = null;
        const metaFile = path.join(ANNOTATIONS_DIR, `${stem}.json`);
        if (fs.existsSync(metaFile)) {
            try {
                const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
                imgPath = resolveImg(meta.image_path);
            } catch (_) {}
        }
        if (!imgPath) {
            for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
                for (const d of [RAW_IMAGES_DIR, uploadsDir]) {
                    const cand = path.join(d, `${stem}${ext}`);
                    if (fs.existsSync(cand)) {
                        imgPath = cand;
                        break;
                    }
                }
                if (imgPath) break;
            }
        }
        if (imgPath) {
            items.push({ imgPath, lines: txtContent, tag: stem });
            seenImgs.add(path.resolve(imgPath));
        }
    });

    // 2. Từ bảng tree_annotations
    for (const ann of annotationsRows) {
        const imgPath = resolveImg(ann.image_path);
        if (!imgPath || seenImgs.has(path.resolve(imgPath))) continue;
        const boxes = Array.isArray(ann.bbox_json) ? ann.bbox_json : [];
        const lines = boxes.map((b) => {
            const clsId = getClassId(b.label || ann.species_label);
            return `${clsId} ${Number(b.x_center).toFixed(6)} ${Number(b.y_center).toFixed(6)} ${Number(b.width).toFixed(6)} ${Number(b.height).toFixed(6)}`;
        });
        if (lines.length === 0) {
            lines.push(`${getClassId(ann.species_label)} 0.500000 0.500000 0.900000 0.900000`);
        }
        items.push({ imgPath, lines: lines.join('\n'), tag: `ann_${ann.id}` });
        seenImgs.add(path.resolve(imgPath));
    }

    // 3. Từ ảnh cây trong campus_features chưa có annotation riêng
    for (const tr of treeRows) {
        const imgPath = resolveImg(tr.image_url);
        if (!imgPath || seenImgs.has(path.resolve(imgPath))) continue;
        const clsId = getClassId(tr.species);
        items.push({
            imgPath,
            lines: `${clsId} 0.500000 0.500000 0.880000 0.880000`,
            tag: `tree_${tr.id}`
        });
        seenImgs.add(path.resolve(imgPath));
    }

    const yamlPath = path.join(DATASET_DIR, 'data.yaml');
    const yamlContent = [
        `path: ${DATASET_DIR.replace(/\\/g, '/')}`,
        'train: images/train',
        'val: images/val',
        `nc: ${DEFAULT_CLASSES.length}`,
        'names:',
        ...DEFAULT_CLASSES.map((n, i) => `  ${i}: ${n}`)
    ].join('\n') + '\n';
    fs.writeFileSync(yamlPath, yamlContent, 'utf8');

    let trainCount = 0;
    let valCount = 0;

    if (items.length > 0) {
        const valTarget = items.length === 1 ? 1 : Math.max(1, Math.round(items.length * 0.2));
        const valItems = items.slice(0, valTarget);
        const trainItems = items.length === 1 ? items : items.slice(valTarget);

        const copySplit = (list, split) => {
            list.forEach((item, idx) => {
                const stem = `${item.tag}_${idx}`;
                const ext = path.extname(item.imgPath).toLowerCase() || '.jpg';
                fs.copyFileSync(item.imgPath, path.join(DATASET_DIR, 'images', split, `${stem}${ext}`));
                fs.writeFileSync(path.join(DATASET_DIR, 'labels', split, `${stem}.txt`), item.lines + '\n', 'utf8');
            });
        };

        copySplit(trainItems, 'train');
        copySplit(valItems, 'val');
        trainCount = trainItems.length;
        valCount = valItems.length;
    }

    return {
        success: true,
        total_images: items.length,
        train_count: trainCount,
        val_count: valCount,
        classes: DEFAULT_CLASSES,
        data_yaml: yamlPath
    };
}

function registerAiRoutes(app, pool, saveBase64Image) {
    ensureAiDirectories();

    // 1. Trạng thái tổng thể của pipeline AI & số lượng cây đã gắn vector
    app.get('/api/ai/status', async (req, res) => {
        try {
            const statsRes = await pool.query(`
                SELECT
                    COUNT(*) FILTER (WHERE category = 'tree' AND ST_GeometryType(geom) = 'ST_Point')::int AS total_trees,
                    (SELECT COUNT(DISTINCT tree_id)::int FROM tree_annotations WHERE tree_id IS NOT NULL) AS trees_with_images,
                    COUNT(*) FILTER (WHERE category = 'tree' AND ST_GeometryType(geom) = 'ST_Point' AND feature_vector IS NOT NULL)::int AS vectorized_trees
                FROM campus_features;
            `);
            const annRes = await pool.query(`SELECT COUNT(*)::int AS count FROM tree_annotations;`);
            const embRes = await pool.query(`SELECT COUNT(*)::int AS count FROM tree_embeddings;`);

            const txtCount = fs.existsSync(ANNOTATIONS_DIR)
                ? fs.readdirSync(ANNOTATIONS_DIR).filter((f) => f.endsWith('.txt')).length
                : 0;
            const trainDir = path.join(DATASET_DIR, 'images', 'train');
            const valDir = path.join(DATASET_DIR, 'images', 'val');

            const ptPath = path.join(MODELS_DIR, 'tree_yolo_best.pt');
            const yoloOnnxPath = path.join(MODELS_DIR, 'tree_yolo.onnx');
            const encOnnxPath = path.join(MODELS_DIR, 'tree_encoder.onnx');
            const metaPath = path.join(MODELS_DIR, 'tree_encoder_meta.json');

            let encoderMeta = null;
            if (fs.existsSync(metaPath)) {
                try {
                    encoderMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
                } catch (_) {}
            }

            res.json({
                ...statsRes.rows[0],
                annotations_db_count: annRes.rows[0].count,
                annotations_file_count: txtCount,
                embeddings_count: embRes.rows[0].count,
                dataset_train_count: fs.existsSync(trainDir) ? fs.readdirSync(trainDir).length : 0,
                dataset_val_count: fs.existsSync(valDir) ? fs.readdirSync(valDir).length : 0,
                has_data_yaml: fs.existsSync(path.join(DATASET_DIR, 'data.yaml')),
                has_pt_model: fs.existsSync(ptPath),
                has_yolo_onnx: fs.existsSync(yoloOnnxPath),
                has_encoder_onnx: fs.existsSync(encOnnxPath),
                encoder_meta: encoderMeta,
                classes: DEFAULT_CLASSES
            });
        } catch (err) {
            console.error('❌ Lỗi /api/ai/status:', err);
            res.status(500).json({ error: 'Lỗi kiểm tra trạng thái AI' });
        }
    });

    // 2. Lấy danh sách nhãn YOLO đã gán
    app.get('/api/ai/annotations', async (req, res) => {
        try {
            const result = await pool.query(`
                SELECT a.id, a.tree_id, a.image_path, a.species_label, a.bbox_json, a.created_at,
                       f.name AS tree_name, f.code AS tree_code, f.species AS tree_species
                FROM tree_annotations a
                LEFT JOIN campus_features f ON f.id = a.tree_id
                ORDER BY a.id DESC
                LIMIT 100;
            `);
            res.json(result.rows);
        } catch (err) {
            console.error('❌ Lỗi lấy danh sách nhãn:', err);
            res.status(500).json({ error: 'Lỗi lấy danh sách nhãn YOLO' });
        }
    });

    // 3. Lưu nhãn bounding box YOLO mới từ Web UI -> ghi cả file .txt lẫn PostgreSQL
    app.post('/api/ai/annotations', async (req, res) => {
        try {
            const { tree_id, species_label, image, image_path, boxes } = req.body;
            const parsedTreeId = tree_id ? parseInt(tree_id, 10) : null;
            const canonicalSpecies = normalizeSpeciesLabel(species_label);

            let finalImagePath = image_path || null;
            if (image && typeof image === 'string' && image.startsWith('data:image/')) {
                finalImagePath = saveBase64Image(image, parsedTreeId || 'raw');
            }
            if (!finalImagePath) {
                return res.status(400).json({ error: 'Thiếu ảnh để gán nhãn YOLO' });
            }

            const validBoxes = Array.isArray(boxes) && boxes.length > 0
                ? boxes.map((b) => ({
                    label: normalizeSpeciesLabel(b.label || canonicalSpecies),
                    x_center: Math.max(0, Math.min(1, Number(b.x_center))),
                    y_center: Math.max(0, Math.min(1, Number(b.y_center))),
                    width: Math.max(0.01, Math.min(1, Number(b.width))),
                    height: Math.max(0.01, Math.min(1, Number(b.height)))
                }))
                : [{ label: canonicalSpecies, x_center: 0.5, y_center: 0.5, width: 0.9, height: 0.9 }];

            const dbRes = await pool.query(
                `
                INSERT INTO tree_annotations (tree_id, image_path, species_label, bbox_json)
                VALUES ($1, $2, $3, $4::jsonb)
                RETURNING *;
                `,
                [parsedTreeId, finalImagePath, canonicalSpecies, JSON.stringify(validBoxes)]
            );
            const row = dbRes.rows[0];

            // Ghi trực tiếp file nhãn chuẩn YOLO (.txt) vào ai/annotations/
            const stem = `ann_${row.id}_tree_${parsedTreeId || 0}`;
            const yoloLines = validBoxes.map((b) => {
                const clsId = getClassId(b.label);
                return `${clsId} ${b.x_center.toFixed(6)} ${b.y_center.toFixed(6)} ${b.width.toFixed(6)} ${b.height.toFixed(6)}`;
            });
            fs.writeFileSync(path.join(ANNOTATIONS_DIR, `${stem}.txt`), yoloLines.join('\n') + '\n', 'utf8');
            fs.writeFileSync(
                path.join(ANNOTATIONS_DIR, `${stem}.json`),
                JSON.stringify({ annotation_id: row.id, tree_id: parsedTreeId, image_path: finalImagePath, boxes: validBoxes }, null, 2),
                'utf8'
            );

            // Ảnh và nhãn được lưu riêng cho dữ liệu AI, không gắn ảnh vào feature bản đồ.
            if (parsedTreeId && finalImagePath.startsWith('/uploads/')) {
                await pool.query(
                    `
                    UPDATE campus_features
                    SET species = CASE WHEN species IS NULL OR species = 'Chưa xác định' THEN $2 ELSE species END
                    WHERE id = $3 AND category = 'tree';
                    `,
                    [canonicalSpecies, parsedTreeId]
                );
            }

            res.status(201).json({
                success: true,
                message: `Đã lưu nhãn YOLO (${yoloLines.length} bounding box) thành công`,
                annotation: row,
                yolo_file: `ai/annotations/${stem}.txt`
            });
        } catch (err) {
            console.error('❌ Lỗi lưu nhãn YOLO:', err);
            res.status(500).json({ error: 'Lỗi máy chủ khi lưu nhãn YOLO' });
        }
    });

    // Nạp nhiều ảnh tham chiếu: gán nhãn loài/khung tự động và gắn vector cho đúng cây đã chọn.
    app.post('/api/ai/trees/:id/images', async (req, res) => {
        const id = parseInt(req.params.id, 10);
        const image = req.body && req.body.image;
        const speciesLabelInput = req.body && req.body.species_label;
        if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'ID cây không hợp lệ' });
        const match = typeof image === 'string'
            ? image.match(/^data:image\/(jpeg|png|webp|bmp);base64,([A-Za-z0-9+/=]+)$/i)
            : null;
        if (!match) return res.status(400).json({ error: 'Ảnh phải là JPEG, PNG, WebP hoặc BMP hợp lệ' });
        if (Math.floor(match[2].length * 3 / 4) > 18 * 1024 * 1024) {
            return res.status(413).json({ error: 'Ảnh vẫn quá lớn sau nén; hãy chọn ảnh khác' });
        }

        try {
            const treeRes = await pool.query(
                `SELECT id, name, code, species, embedding_dim, embedding_model FROM campus_features WHERE id = $1 AND category = 'tree' AND ST_GeometryType(geom) = 'ST_Point';`,
                [id]
            );
            if (!treeRes.rowCount) return res.status(404).json({ error: 'Không tìm thấy cây dạng điểm trên bản đồ' });

            const tree = treeRes.rows[0];
            const speciesLabel = normalizeSpeciesLabel(speciesLabelInput || tree.species);
            const imagePath = saveBase64Image(image, id);
            if (!imagePath || !imagePath.startsWith('/uploads/')) {
                return res.status(400).json({ error: 'Không lưu được ảnh vào thư mục uploads' });
            }

            const boxes = [{ label: speciesLabel, x_center: 0.5, y_center: 0.5, width: 0.88, height: 0.88 }];
            const annotationRes = await pool.query(
                'INSERT INTO tree_annotations (tree_id, image_path, species_label, bbox_json) VALUES ($1, $2, $3, $4::jsonb) RETURNING id;',
                [id, imagePath, speciesLabel, JSON.stringify(boxes)]
            );
            const annotationId = annotationRes.rows[0].id;
            const stem = 'ann_' + annotationId + '_tree_' + id;
            const yoloLine = getClassId(speciesLabel) + ' 0.500000 0.500000 0.880000 0.880000';
            fs.writeFileSync(path.join(ANNOTATIONS_DIR, stem + '.txt'), yoloLine + '\n', 'utf8');
            fs.writeFileSync(path.join(ANNOTATIONS_DIR, stem + '.json'), JSON.stringify({
                annotation_id: annotationId, tree_id: id, image_path: imagePath, boxes
            }, null, 2), 'utf8');

            await pool.query(
                `UPDATE campus_features SET species = CASE WHEN species IS NULL OR species IN ('', 'Chưa xác định', 'Chưa rõ') THEN $1 ELSE species END WHERE id = $2 AND category = 'tree';`,
                [speciesLabel, id]
            );

            let vectorResult = null;
            let vectorError = null;
            try {
                vectorResult = await runPythonAiScript('4_encode_and_sync_db.py', [
                    '--tree-id', String(id), '--image', imagePath
                ]);
            } catch (error) {
                vectorError = error.message || 'Không thể chạy encoder';
            }

            const countRes = await pool.query(
                'SELECT COUNT(*)::int AS count FROM tree_annotations WHERE tree_id = $1;',
                [id]
            );
            const currentTree = await pool.query(
                `SELECT id, name, code, species, embedding_dim, embedding_model, (feature_vector IS NOT NULL) AS has_vector FROM campus_features WHERE id = $1 AND category = 'tree';`,
                [id]
            );
            const vectorized = Boolean(vectorResult && vectorResult.success && vectorResult.encoded_count > 0);
            return res.status(201).json({
                success: true,
                annotation_id: annotationId,
                image_path: imagePath,
                reference_image_count: countRes.rows[0].count,
                vectorized,
                vector_error: vectorError,
                has_vector: currentTree.rows[0]?.has_vector || false,
                tree: currentTree.rows[0] || tree
            });
        } catch (error) {
            console.error('❌ Lỗi tự gán nhãn/nạp ảnh cây #' + id + ':', error);
            return res.status(500).json({ error: error.message || 'Không thể nạp ảnh cây' });
        }
    });

    // Danh sách ảnh đã nạp cho cây đang chọn.
    app.get('/api/ai/trees/:id/images', async (req, res) => {
        const id = parseInt(req.params.id, 10);
        if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'ID cây không hợp lệ' });
        try {
            const tree = await pool.query(
                "SELECT id FROM campus_features WHERE id = $1 AND category = 'tree';",
                [id]
            );
            if (!tree.rowCount) return res.status(404).json({ error: 'Không tìm thấy cây' });
            const annotations = await pool.query(
                'SELECT id, image_path, species_label, created_at FROM tree_annotations WHERE tree_id = $1 ORDER BY id DESC;',
                [id]
            );
            const embeddings = await pool.query(
                'SELECT image_path FROM tree_embeddings WHERE tree_id = $1;',
                [id]
            );
            const vectorImages = new Set(embeddings.rows.map((row) => path.basename(row.image_path || '')));
            return res.json({
                tree_id: id,
                images: annotations.rows.map((row) => ({
                    ...row,
                    has_vector: vectorImages.has(path.basename(row.image_path || ''))
                }))
            });
        } catch (error) {
            console.error('❌ Lỗi đọc ảnh đã nạp của cây:', error);
            return res.status(500).json({ error: error.message || 'Không đọc được danh sách ảnh' });
        }
    });

    // Mã hóa lại ảnh nguồn đã lưu để khôi phục vector sau khi cài encoder/model.
    app.post('/api/ai/trees/:id/images/:annotationId/encode', async (req, res) => {
        const treeId = parseInt(req.params.id, 10);
        const annotationId = parseInt(req.params.annotationId, 10);
        if (!Number.isInteger(treeId) || treeId < 1 || !Number.isInteger(annotationId) || annotationId < 1) {
            return res.status(400).json({ error: 'ID cây hoặc ảnh không hợp lệ' });
        }

        try {
            const annotation = await pool.query(
                'SELECT image_path FROM tree_annotations WHERE id = $1 AND tree_id = $2;',
                [annotationId, treeId]
            );
            if (!annotation.rowCount) return res.status(404).json({ error: 'Không tìm thấy ảnh nguồn của cây này' });

            const result = await runPythonAiScript('4_encode_and_sync_db.py', [
                '--tree-id', String(treeId), '--image', annotation.rows[0].image_path
            ]);
            const tree = await pool.query(
                `SELECT id, name, code, species, embedding_dim, embedding_model,
                        (feature_vector IS NOT NULL) AS has_vector
                 FROM campus_features WHERE id = $1 AND category = 'tree';`,
                [treeId]
            );
            return res.json({
                success: true,
                vectorized: Boolean(result.success && result.encoded_count > 0),
                result,
                tree: tree.rows[0] || null
            });
        } catch (error) {
            console.error('❌ Lỗi mã hóa lại ảnh nguồn cây #' + treeId + ':', error);
            return res.status(500).json({ error: error.message || 'Không mã hóa lại được ảnh nguồn' });
        }
    });

    async function removeTreeImageAnnotations(treeId, annotationIds) {
        const client = await pool.connect();
        let annotations = [];
        let treeImage = null;
        let vectorCountBefore = 0;
        try {
            await client.query('BEGIN');
            const treeResult = await client.query(
                "SELECT id, image_url FROM campus_features WHERE id = $1 AND category = 'tree' FOR UPDATE;",
                [treeId]
            );
            if (!treeResult.rowCount) {
                await client.query('ROLLBACK');
                return { tree_not_found: true };
            }
            treeImage = treeResult.rows[0];

            const params = [treeId];
            let selectSql = 'SELECT id, image_path FROM tree_annotations WHERE tree_id = $1';
            if (Array.isArray(annotationIds)) {
                selectSql += ' AND id = ANY($2::int[])';
                params.push(annotationIds);
            }
            selectSql += ' ORDER BY id FOR UPDATE';
            const selected = await client.query(selectSql, params);
            annotations = selected.rows;
            if (Array.isArray(annotationIds) && !annotations.length) {
                await client.query('ROLLBACK');
                return { not_found: true };
            }

            const vectorCountResult = await client.query(
                'SELECT COUNT(*)::int AS count FROM tree_embeddings WHERE tree_id = $1;',
                [treeId]
            );
            vectorCountBefore = vectorCountResult.rows[0].count;
            if (annotations.length) {
                await client.query(
                    'DELETE FROM tree_annotations WHERE tree_id = $1 AND id = ANY($2::int[]);',
                    [treeId, annotations.map((row) => row.id)]
                );
            }

            for (const row of annotations) {
                const imagePath = row.image_path || '';
                const baseName = path.basename(imagePath);
                if (!baseName) continue;
                const stillUsed = await client.query(
                    'SELECT 1 FROM tree_annotations WHERE tree_id = $1 AND RIGHT(image_path, LENGTH($2)) = $2 LIMIT 1;',
                    [treeId, baseName]
                );
                if (!stillUsed.rowCount) {
                    await client.query(
                        'DELETE FROM tree_embeddings WHERE tree_id = $1 AND (image_path = $2 OR RIGHT(image_path, LENGTH($3)) = $3);',
                        [treeId, imagePath, baseName]
                    );
                }
            }

            const removedNames = new Set(annotations.map((row) => path.basename(row.image_path || '')));
            if (treeImage.image_url && removedNames.has(path.basename(treeImage.image_url))) {
                await client.query(
                    'UPDATE campus_features SET image_url = $1 WHERE id = $2 AND category = \'tree\';',
                    [null, treeId]
                );
            }

            if (vectorCountBefore > 0) {
                const latest = await client.query(
                    'SELECT embedding_dim, model_name FROM tree_embeddings WHERE tree_id = $1 ORDER BY id DESC LIMIT 1;',
                    [treeId]
                );
                if (latest.rowCount) {
                    const dim = latest.rows[0].embedding_dim;
                    const model = latest.rows[0].model_name;
                    const vectorResult = await client.query(
                        'SELECT feature_vector FROM tree_embeddings WHERE tree_id = $1 AND embedding_dim = $2 AND model_name IS NOT DISTINCT FROM $3;',
                        [treeId, dim, model]
                    );
                    const vectors = vectorResult.rows
                        .map((row) => Array.isArray(row.feature_vector) ? row.feature_vector.map(Number) : [])
                        .filter((vector) => vector.length === dim);
                    if (vectors.length) {
                        const centroid = new Array(dim).fill(0);
                        for (const vector of vectors) {
                            for (let i = 0; i < dim; i++) centroid[i] += vector[i];
                        }
                        for (let i = 0; i < dim; i++) centroid[i] /= vectors.length;
                        const norm = Math.sqrt(centroid.reduce((sum, value) => sum + value * value, 0));
                        const finalVector = norm > 1e-12 ? centroid.map((value) => Number((value / norm).toFixed(8))) : centroid;
                        await client.query(
                            'UPDATE campus_features SET feature_vector = $1, embedding_dim = $2, embedding_model = $3, vector_updated_at = NOW() WHERE id = $4 AND category = \'tree\';',
                            [finalVector, dim, model, treeId]
                        );
                    } else {
                        await client.query(
                            'UPDATE campus_features SET feature_vector = NULL, embedding_dim = NULL, embedding_model = NULL, vector_updated_at = NULL WHERE id = $1 AND category = \'tree\';',
                            [treeId]
                        );
                    }
                } else {
                    await client.query(
                        'UPDATE campus_features SET feature_vector = NULL, embedding_dim = NULL, embedding_model = NULL, vector_updated_at = NULL WHERE id = $1 AND category = \'tree\';',
                        [treeId]
                    );
                }
            }
            await client.query('COMMIT');
        } catch (error) {
            try { await client.query('ROLLBACK'); } catch (_) {}
            throw error;
        } finally {
            client.release();
        }

        for (const row of annotations) {
            const stem = 'ann_' + row.id + '_tree_' + treeId;
            for (const ext of ['txt', 'json']) {
                const labelFile = path.join(ANNOTATIONS_DIR, stem + '.' + ext);
                if (fs.existsSync(labelFile)) {
                    try { fs.unlinkSync(labelFile); } catch (_) {}
                }
            }
        }

        const references = await pool.query(
            'SELECT image_path AS ref FROM tree_annotations UNION ALL SELECT image_url AS ref FROM campus_features WHERE image_url IS NOT NULL;'
        );
        const referencedNames = new Set(references.rows.map((row) => path.basename(row.ref || '')));
        const uploadsDir = path.resolve(__dirname, 'uploads');
        const uniqueImages = new Map(annotations.map((row) => [row.image_path, row.image_path]));
        for (const imagePath of uniqueImages.values()) {
            if (!imagePath || !imagePath.startsWith('/uploads/')) continue;
            const baseName = path.basename(imagePath);
            if (!baseName || referencedNames.has(baseName)) continue;
            const fullPath = path.resolve(uploadsDir, baseName);
            if (!fullPath.startsWith(uploadsDir + path.sep)) continue;
            if (fs.existsSync(fullPath)) {
                try { fs.unlinkSync(fullPath); } catch (_) {}
            }
        }

        let datasetError = null;
        if (annotations.length) {
            try {
                const allAnnotations = await pool.query(
                    'SELECT id, tree_id, image_path, species_label, bbox_json FROM tree_annotations ORDER BY id ASC;'
                );
                const allTrees = await pool.query(
                    "SELECT id, species, image_url FROM campus_features WHERE category = 'tree' AND ST_GeometryType(geom) = 'ST_Point' AND image_url IS NOT NULL AND image_url <> '';"
                );
                buildDatasetInNode(allAnnotations.rows, allTrees.rows);
            } catch (error) {
                datasetError = error.message || 'Không thể cập nhật bộ dữ liệu';
            }
        }

        const updatedTree = await pool.query(
            "SELECT id, name, code, species, embedding_dim, embedding_model, (feature_vector IS NOT NULL) AS has_vector FROM campus_features WHERE id = $1 AND category = 'tree';",
            [treeId]
        );
        return {
            deleted_count: annotations.length,
            tree: updatedTree.rows[0] || null,
            dataset_error: datasetError
        };
    }

    app.delete('/api/ai/trees/:id/images/:annotationId', async (req, res) => {
        const id = parseInt(req.params.id, 10);
        const annotationId = parseInt(req.params.annotationId, 10);
        if (!Number.isInteger(id) || id < 1 || !Number.isInteger(annotationId) || annotationId < 1) {
            return res.status(400).json({ error: 'ID cây hoặc ảnh không hợp lệ' });
        }
        try {
            const result = await removeTreeImageAnnotations(id, [annotationId]);
            if (result.tree_not_found) return res.status(404).json({ error: 'Không tìm thấy cây' });
            if (result.not_found) return res.status(404).json({ error: 'Ảnh này không thuộc cây đã chọn' });
            return res.json(result);
        } catch (error) {
            console.error('❌ Lỗi xóa ảnh cây:', error);
            return res.status(500).json({ error: error.message || 'Không xóa được ảnh cây' });
        }
    });

    app.delete('/api/ai/trees/:id/images', async (req, res) => {
        const id = parseInt(req.params.id, 10);
        if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'ID cây không hợp lệ' });
        try {
            const result = await removeTreeImageAnnotations(id, null);
            if (result.tree_not_found) return res.status(404).json({ error: 'Không tìm thấy cây' });
            return res.json(result);
        } catch (error) {
            console.error('❌ Lỗi xóa ảnh cây:', error);
            return res.status(500).json({ error: error.message || 'Không xóa được ảnh cây' });
        }
    });

        // 4. Xuất toàn bộ ảnh + nhãn sang bộ dữ liệu YOLO (ai/dataset/)
    app.post('/api/ai/dataset/build', async (req, res) => {
        try {
            const annRes = await pool.query(`SELECT id, tree_id, image_path, species_label, bbox_json FROM tree_annotations ORDER BY id ASC;`);
            const treeRes = await pool.query(`
                SELECT id, species, image_url
                FROM campus_features
                WHERE category = 'tree' AND ST_GeometryType(geom) = 'ST_Point' AND image_url IS NOT NULL AND image_url <> '';
            `);
            const summary = buildDatasetInNode(annRes.rows, treeRes.rows);
            res.json(summary);
        } catch (err) {
            console.error('❌ Lỗi xuất Dataset YOLO:', err);
            res.status(500).json({ error: 'Lỗi xuất Dataset YOLO: ' + err.message });
        }
    });

    // Tạo encoder nhẹ có sẵn để có thể tạo vector ngay cả khi chưa train YOLO riêng.
    app.post('/api/ai/export-light-encoder', async (req, res) => {
        try {
            const result = await runPythonAiScript('6_export_light_encoder.py');
            res.json(result);
        } catch (error) {
            console.error('❌ Lỗi xuất encoder nhẹ:', error);
            res.status(500).json({ error: error.message || 'Không xuất được encoder vector' });
        }
    });

    // 5. Xem vector đang gắn trên 1 cây cụ thể
    app.get('/api/ai/trees/:id/vector', async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (isNaN(id)) return res.status(400).json({ error: 'ID cây không hợp lệ' });

            const treeRes = await pool.query(
                `
                SELECT id, name, code, species, image_url, embedding_dim, embedding_model, vector_updated_at,
                       feature_vector, ST_Y(geom) AS latitude, ST_X(geom) AS longitude
                FROM campus_features
                WHERE id = $1 AND category = 'tree';
                `,
                [id]
            );
            if (treeRes.rowCount === 0) return res.status(404).json({ error: 'Không tìm thấy cây' });

            const embHistory = await pool.query(
                `SELECT id, image_path, species_label, embedding_dim, model_name, created_at FROM tree_embeddings WHERE tree_id = $1 ORDER BY id DESC;`,
                [id]
            );

            res.json({
                tree: treeRes.rows[0],
                embeddings_history: embHistory.rows
            });
        } catch (err) {
            console.error('❌ Lỗi đọc vector cây:', err);
            res.status(500).json({ error: 'Lỗi đọc vector cây' });
        }
    });

    // 6. Gắn vector trực tiếp vào đúng cây trên bản đồ số (từ vector gửi lên hoặc tự chạy ONNX từ ảnh cây)
    app.post('/api/ai/trees/:id/vector', async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (isNaN(id)) return res.status(400).json({ error: 'ID cây không hợp lệ' });

            const { vector, model_name, image_path, species_label, bbox } = req.body;

            // Nhánh A: Chạy ONNX từ ảnh cây nếu client không gửi mảng vector sẵn
            if (!Array.isArray(vector) || vector.length === 0) {
                let targetImage = image_path;
                if (!targetImage) {
                    const tRes = await pool.query(`SELECT image_url FROM campus_features WHERE id = $1 AND category = 'tree';`, [id]);
                    if (tRes.rowCount === 0) return res.status(404).json({ error: 'Không tìm thấy cây' });
                    targetImage = tRes.rows[0].image_url;
                }
                if (!targetImage) {
                    return res.status(400).json({ error: 'Cây này chưa có ảnh để mã hóa sang vector' });
                }

                const pyOut = await runPythonAiScript('4_encode_and_sync_db.py', ['--tree-id', String(id), '--image', targetImage]);
                return res.json(pyOut);
            }

            // Nhánh B: Nhận vector trực tiếp và gắn vào cây trong PostgreSQL (lưu lịch sử + tính trung bình centroid)
            const normalized = l2Normalize(vector);
            const dim = normalized.length;
            const finalModel = model_name || 'onnx_tree_encoder';

            await pool.query(
                `
                INSERT INTO tree_embeddings (tree_id, image_path, species_label, bbox_json, feature_vector, embedding_dim, model_name)
                VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7);
                `,
                [id, image_path || null, species_label || null, bbox ? JSON.stringify(bbox) : null, normalized, dim, finalModel]
            );

            // Tính centroid các vector cùng chiều của cây này
            const allVecs = await pool.query(
                `SELECT feature_vector FROM tree_embeddings WHERE tree_id = $1 AND embedding_dim = $2 AND model_name = $3;`,
                [id, dim, finalModel]
            );
            const centroid = new Array(dim).fill(0);
            for (const r of allVecs.rows) {
                for (let i = 0; i < dim; i++) centroid[i] += Number(r.feature_vector[i]);
            }
            for (let i = 0; i < dim; i++) centroid[i] /= allVecs.rows.length;
            const finalCentroid = l2Normalize(centroid);

            const updateRes = await pool.query(
                `
                UPDATE campus_features
                SET feature_vector = $1,
                    embedding_dim = $2,
                    embedding_model = $3,
                    vector_updated_at = NOW()
                WHERE id = $4 AND category = 'tree'
                RETURNING id, name, code, species, embedding_dim, embedding_model, vector_updated_at;
                `,
                [finalCentroid, dim, finalModel, id]
            );

            if (updateRes.rowCount === 0) {
                return res.status(404).json({ error: 'Không tìm thấy cây để gắn vector' });
            }

            res.json({
                success: true,
                message: `Đã gắn vector ${dim}D vào cây #${id} trên bản đồ số`,
                tree: updateRes.rows[0]
            });
        } catch (err) {
            console.error('❌ Lỗi gắn vector cho cây:', err);
            res.status(500).json({ error: err.message || 'Lỗi máy chủ khi gắn vector cho cây' });
        }
    });

    // 7. Mã hóa toàn bộ ảnh cây bằng ONNX và gắn vector lên bản đồ số
    app.post('/api/ai/encode-all', async (req, res) => {
        try {
            const pyOut = await runPythonAiScript('4_encode_and_sync_db.py', ['--all']);
            res.json(pyOut);
        } catch (err) {
            console.error('❌ Lỗi encode-all ONNX:', err);
            res.status(500).json({ error: err.message || 'Không thể chạy encoder ONNX' });
        }
    });

    // 7b. Pipeline tự động: Xuất Dataset -> Train YOLO (.pt) -> Xuất ONNX -> Mã hóa & Gắn Vector lên bản đồ
    const trainingJob = {
        running: false,
        stage: 'idle',
        started_at: null,
        finished_at: null,
        epochs: 30,
        base_model: 'yolo11n.pt',
        logs: [],
        error: null,
        summary: null
    };

    const appendTrainLog = (msg) => {
        const line = `[${new Date().toLocaleTimeString('vi-VN')}] ${msg}`;
        trainingJob.logs.push(line);
        if (trainingJob.logs.length > 120) {
            trainingJob.logs = trainingJob.logs.slice(-120);
        }
    };

    app.get('/api/ai/train-pipeline/status', (req, res) => {
        const elapsedSeconds = trainingJob.started_at
            ? Math.round(((trainingJob.finished_at || Date.now()) - trainingJob.started_at) / 1000)
            : 0;
        res.json({
            ...trainingJob,
            elapsed_seconds: elapsedSeconds
        });
    });

    app.post('/api/ai/train-pipeline', async (req, res) => {
        if (trainingJob.running) {
            return res.status(409).json({
                error: 'Đang có tiến trình tự động train YOLO chạy ngầm. Vui lòng đợi hoàn tất.',
                job: trainingJob
            });
        }

        const epochs = Math.max(1, Math.min(300, parseInt(req.body?.epochs, 10) || 30));
        const batch = Math.max(1, Math.min(64, parseInt(req.body?.batch, 10) || 8));
        const allowedModels = new Set(['yolo11n.pt', 'yolov8n.pt', 'yolo11s.pt', 'yolov8s.pt']);
        const baseModel = allowedModels.has(req.body?.base_model) ? req.body.base_model : 'yolo11n.pt';

        trainingJob.running = true;
        trainingJob.stage = 'dataset';
        trainingJob.started_at = Date.now();
        trainingJob.finished_at = null;
        trainingJob.epochs = epochs;
        trainingJob.base_model = baseModel;
        trainingJob.logs = [];
        trainingJob.error = null;
        trainingJob.summary = null;

        appendTrainLog(`Bắt đầu Pipeline tự động (epochs=${epochs}, batch=${batch}, model=${baseModel})...`);

        // Chạy tuần tự 4 bước ở chế độ nền
        (async () => {
            try {
                // Bước 1: Xuất dataset YOLO
                trainingJob.stage = 'dataset';
                appendTrainLog('📦 Bước 1/4: Đang xuất Dataset YOLO từ ảnh & nhãn đã lưu...');
                const annRes = await pool.query(`SELECT id, tree_id, image_path, species_label, bbox_json FROM tree_annotations ORDER BY id ASC;`);
                const treeRes = await pool.query(`
                    SELECT id, species, image_url
                    FROM campus_features
                    WHERE category = 'tree' AND ST_GeometryType(geom) = 'ST_Point' AND image_url IS NOT NULL AND image_url <> '';
                `);
                const dsSummary = buildDatasetInNode(annRes.rows, treeRes.rows);
                if (!dsSummary.total_images || dsSummary.train_count === 0) {
                    throw new Error('Chưa có ảnh cây nào được gắn nhãn. Hãy nạp ảnh cho cây trước khi train YOLO.');
                }
                appendTrainLog(`✅ Dataset sẵn sàng: ${dsSummary.total_images} ảnh (Train: ${dsSummary.train_count}, Val: ${dsSummary.val_count})`);

                // Bước 2: Train YOLO (.pt)
                trainingJob.stage = 'train';
                appendTrainLog(`🔥 Bước 2/4: Đang huấn luyện YOLO (${baseModel}, ${epochs} epochs)...`);
                const trainOut = await spawnPythonAiScript(
                    '2_train_yolo.py',
                    ['--base-model', baseModel, '--epochs', String(epochs), '--batch', String(batch)],
                    (line) => appendTrainLog(line)
                );
                appendTrainLog('✅ Đã hoàn tất huấn luyện trọng số .pt');

                // Bước 3: Xuất .pt -> .onnx (Detector + Encoder)
                trainingJob.stage = 'export';
                appendTrainLog('⚡ Bước 3/4: Đang xuất .pt sang ONNX (tree_yolo.onnx + tree_encoder.onnx)...');
                const exportOut = await spawnPythonAiScript('3_export_onnx.py', [], (line) => appendTrainLog(line));
                appendTrainLog(`✅ Đã xuất ONNX (${exportOut.model_name || 'ONNX'}, ${exportOut.embedding_dim || '?'}D, detector_enabled=true)`);

                // Bước 4: Mã hóa lại toàn bộ ảnh cây bằng ONNX mới & gắn Vector vào bản đồ
                trainingJob.stage = 'encode';
                appendTrainLog('🧠 Bước 4/4: Đang dùng YOLO ONNX cắt cây, mã hóa vector & gắn vào bản đồ số...');
                const encodeOut = await spawnPythonAiScript('4_encode_and_sync_db.py', ['--all'], (line) => appendTrainLog(line));
                appendTrainLog(`✅ Đã mã hóa xong ${encodeOut.encoded_count || 0} ảnh (bỏ qua ${encodeOut.skipped_count || 0} ảnh không thấy cây).`);

                trainingJob.stage = 'done';
                trainingJob.summary = {
                    dataset: dsSummary,
                    train: trainOut,
                    export: exportOut,
                    encode: encodeOut
                };
            } catch (err) {
                trainingJob.stage = 'error';
                trainingJob.error = err.message || 'Lỗi khi chạy pipeline tự động train YOLO';
                appendTrainLog('❌ LỖI: ' + trainingJob.error);
                console.error('❌ Lỗi pipeline tự động train YOLO:', err);
            } finally {
                trainingJob.running = false;
                trainingJob.finished_at = Date.now();
            }
        })();

        res.status(202).json({
            success: true,
            message: 'Đã bắt đầu pipeline tự động Xuất Dataset -> Train YOLO -> Xuất ONNX -> Gắn Vector.',
            job: trainingJob
        });
    });

    // 8. Nhận diện cây từ ảnh chụp mới hoặc vector truy vấn bằng Cosine Similarity
    app.post('/api/ai/recognize', async (req, res) => {
        const { image, vector, top_k = 5, mode = 'single' } = req.body;
        let tempImgPath = null;

        try {
            // Nếu client gửi trực tiếp vector để đối chiếu trên bản đồ số
            if (Array.isArray(vector) && vector.length > 0) {
                const qVec = l2Normalize(vector);
                const dbTrees = await pool.query(
                    `
                    SELECT id, name, code, species, description,
                           ST_Y(geom) AS latitude, ST_X(geom) AS longitude,
                           feature_vector, embedding_model
                    FROM campus_features
                    WHERE category = 'tree'
                      AND ST_GeometryType(geom) = 'ST_Point'
                      AND feature_vector IS NOT NULL
                      AND embedding_dim = $1;
                    `,
                    [qVec.length]
                );

                const matches = dbTrees.rows.map((r) => {
                    const sim = cosineSimilarity(qVec, r.feature_vector);
                    const pct = Number((Math.max(0, Math.min(1, sim)) * 100).toFixed(2));
                    return {
                        id: r.id,
                        name: r.name,
                        code: r.code,
                        species: r.species,
                        description: r.description,
                        latitude: Number(r.latitude),
                        longitude: Number(r.longitude),
                        similarity: Number(sim.toFixed(4)),
                        similarity_percent: pct,
                        confidence_percent: pct,
                        embedding_model: r.embedding_model
                    };
                }).sort((a, b) => b.similarity - a.similarity);

                const above90 = matches.filter((m) => m.similarity > 0.90);
                const aboveThreshold = matches.filter((m) => m.similarity >= 0.80);
                const uniqueAbove90 = above90.length === 1;
                const multipleAbove90 = above90.length > 1;
                const multipleAbove = aboveThreshold.length > 1 || multipleAbove90;
                const topSim = matches.length ? matches[0].similarity : 0;
                const inUncertainBand = matches.length > 0 && !uniqueAbove90 && topSim >= 0.80;
                const lowSim = !matches.length || topSim < 0.80;
                const needsWideView = matches.length > 0 && !uniqueAbove90;

                let prompt = null;
                if (multipleAbove90) {
                    prompt = `Có ${above90.length} cây cùng đạt hơn 90%. Hãy quay toàn cảnh 3 cây liền kề để AI chọn nhóm cao nhất.`;
                } else if (inUncertainBand && aboveThreshold.length > 1) {
                    prompt = `Có ${aboveThreshold.length} cây cùng đạt trong khoảng 80%–90%. Hãy quay toàn cảnh 3 cây liền kề để AI chọn nhóm cao nhất.`;
                } else if (inUncertainBand) {
                    prompt = `Ứng viên cao nhất đạt ${matches[0].similarity_percent}% (khoảng 80%–90%, chưa hơn 90%). Hãy quay toàn cảnh 3 cây liền kề để AI chọn nhóm cao nhất.`;
                } else if (lowSim) {
                    prompt = 'Điểm ứng viên cao nhất dưới 80%. Hãy quay toàn cảnh 3 cây liền kề để đối chiếu nhóm cao nhất.';
                }

                return res.json({
                    success: true,
                    query_dim: qVec.length,
                    total_vectorized_trees: matches.length,
                    above_90_count: above90.length,
                    above_threshold_count: aboveThreshold.length,
                    above_threshold_matches: aboveThreshold.slice(0, top_k),
                    multiple_candidates_above_threshold: multipleAbove,
                    in_uncertain_band: inUncertainBand,
                    needs_wide_view: needsWideView,
                    direct_threshold: 0.90,
                    accept_threshold: 0.80,
                    prompt,
                    matches: matches.slice(0, top_k)
                });
            }

            // Nếu client gửi ảnh base64 -> lưu tạm -> gọi 5_recognize_tree.py chạy ONNX
            if (!image || typeof image !== 'string') {
                return res.status(400).json({ error: 'Vui lòng cung cấp ảnh hoặc vector để nhận diện cây' });
            }

            const matchesBase64 = image.match(/^data:image\/([A-Za-z-+\/]+);base64,(.+)$/);
            if (!matchesBase64) {
                return res.status(400).json({ error: 'Định dạng ảnh Base64 không hợp lệ' });
            }

            const ext = matchesBase64[1].replace('jpeg', 'jpg');
            // Store query frames outside the web root so Live Server cannot reload the app mid-request.
            tempImgPath = path.join(os.tmpdir(), `bandoso_tmp_query_${Date.now()}.${ext}`);
            fs.writeFileSync(tempImgPath, Buffer.from(matchesBase64[2], 'base64'));

            const recognizeMode = mode === 'panorama' ? 'panorama' : 'single';
            const safeTopK = Math.max(1, Math.min(10, parseInt(top_k, 10) || 5));
            const pyOut = await runPythonAiScript('5_recognize_tree.py', [
                '--image', tempImgPath,
                '--top-k', String(safeTopK),
                '--mode', recognizeMode
            ]);
            res.json(pyOut);
        } catch (err) {
            console.error('❌ Lỗi nhận diện cây AI:', err);
            res.status(500).json({ error: err.message || 'Lỗi nhận diện cây bằng ONNX' });
        } finally {
            if (tempImgPath && fs.existsSync(tempImgPath)) {
                try { fs.unlinkSync(tempImgPath); } catch (_) {}
            }
        }
    });
}

module.exports = {
    initAiDatabaseSchema,
    registerAiRoutes,
    cosineSimilarity,
    l2Normalize
};
