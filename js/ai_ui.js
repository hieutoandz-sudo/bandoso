/**
 * Giao diện AI Studio: Gán nhãn YOLO, quản lý Train/ONNX, gắn Vector lên bản đồ & Nhận diện cây.
 */
const API_BASE = 'http://localhost:3000';

export function initAiStudio({ map, treeMarkersMap, renderTreePopupContent, highlightTreeAndFindNeighbors, updateStatusBar }) {
    let drawnBoxes = [];
    let loadedImg = null;
    let loadedImageDataUrl = null;
    let loadedImageServerPath = null;
    let isDrawing = false;
    let startX = 0;
    let startY = 0;
    let curX = 0;
    let curY = 0;
    let recognizeImageBase64 = null;
    let nextRecognizeMode = 'single';
    let cameraStream = null;
    let videoObjectUrl = null;
    let isVideoFileActive = false;
    let cameraScanTimer = null;
    let cameraRequestBusy = false;
    let cameraMode = 'single';
    let cameraFacingMode = 'environment';
    let cameraDeviceIds = [];
    let cameraDeviceIndex = -1;
    let cameraMirrored = false;
    let recognizeRequestBusy = false;

    const cameraVideo = document.getElementById('ai-camera-video');
    const cameraOverlay = document.getElementById('ai-camera-overlay');
    const cameraStage = document.getElementById('ai-camera-stage');
    const cameraEmpty = document.getElementById('ai-camera-empty');
    const cameraLiveInfo = document.getElementById('ai-camera-live-info');
    const cameraStatus = document.getElementById('ai-camera-status');
    const cameraResults = document.getElementById('ai-camera-results');
    const cameraStartButton = document.getElementById('ai-camera-start');
    const videoFileInput = document.getElementById('ai-video-file');
    const cameraSwitchButton = document.getElementById('ai-camera-switch');
    const cameraFlipButton = document.getElementById('ai-camera-flip');
    const cameraStopButton = document.getElementById('ai-camera-stop');
    const cameraPanoramaButton = document.getElementById('ai-camera-panorama');
    const scanModeSelect = document.getElementById('ai-scan-mode');
    const scanContinuousCheckbox = document.getElementById('ai-scan-continuous');
    const recognizePanoramaButton = document.getElementById('ai-recognize-panorama-submit');

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, (char) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[char]);
    }

    function setCameraStatus(message, kind = '') {
        if (!cameraStatus) return;
        cameraStatus.textContent = message || '';
        cameraStatus.className = `ai-camera-status${kind ? ` ${kind}` : ''}`;
    }

    function pauseCameraScan() {
        if (cameraScanTimer) {
            clearInterval(cameraScanTimer);
            cameraScanTimer = null;
        }
    }

    function hasActiveVideoSource() {
        return Boolean(cameraStream || (isVideoFileActive && cameraVideo && cameraVideo.src));
    }

    function getSelectedScanMode() {
        return scanModeSelect && scanModeSelect.value === 'panorama' ? 'panorama' : 'single';
    }

    function isContinuousScanEnabled() {
        return !scanContinuousCheckbox || scanContinuousCheckbox.checked;
    }

    function startContinuousScanLoop() {
        pauseCameraScan();
        if (!hasActiveVideoSource() || !isContinuousScanEnabled()) return;
        if (isVideoFileActive && cameraVideo && (cameraVideo.paused || cameraVideo.ended)) return;
        cameraScanTimer = setInterval(() => {
            if (!hasActiveVideoSource()) {
                pauseCameraScan();
                return;
            }
            if (isVideoFileActive && cameraVideo && (cameraVideo.paused || cameraVideo.ended)) {
                return;
            }
            scanCameraFrame(getSelectedScanMode());
        }, 1000);
    }

    function stopAiCamera() {
        pauseCameraScan();
        if (cameraStream) {
            cameraStream.getTracks().forEach((track) => track.stop());
            cameraStream = null;
        }
        isVideoFileActive = false;
        if (videoObjectUrl) {
            URL.revokeObjectURL(videoObjectUrl);
            videoObjectUrl = null;
        }
        if (cameraVideo) {
            cameraVideo.pause();
            cameraVideo.srcObject = null;
            cameraVideo.removeAttribute('src');
            cameraVideo.load();
            cameraVideo.controls = false;
            cameraVideo.style.transform = '';
        }
        if (videoFileInput) videoFileInput.value = '';
        if (cameraStage) cameraStage.classList.remove('has-video-controls');
        cameraMirrored = false;
        if (cameraStartButton) cameraStartButton.disabled = false;
        if (cameraSwitchButton) cameraSwitchButton.disabled = true;
        if (cameraFlipButton) {
            cameraFlipButton.disabled = true;
            cameraFlipButton.textContent = '🪞 Lật gương';
        }
        if (cameraStopButton) cameraStopButton.disabled = true;
        if (cameraPanoramaButton) cameraPanoramaButton.style.display = 'none';
        cameraMode = 'single';
        if (cameraEmpty) {
            cameraEmpty.textContent = 'Bật camera hoặc chọn video quay sẵn rồi hướng vào thân và tán cây.';
            cameraEmpty.style.display = 'flex';
        }
        if (cameraLiveInfo) cameraLiveInfo.style.display = 'none';
        if (cameraOverlay) {
            const ctx = cameraOverlay.getContext('2d');
            ctx.clearRect(0, 0, cameraOverlay.width, cameraOverlay.height);
        }
    }

    function captureCameraFrame() {
        if (!cameraVideo || !cameraVideo.videoWidth || !cameraVideo.videoHeight) return null;
        const maxWidth = 1280;
        const scale = Math.min(1, maxWidth / cameraVideo.videoWidth);
        const width = Math.max(1, Math.round(cameraVideo.videoWidth * scale));
        const height = Math.max(1, Math.round(cameraVideo.videoHeight * scale));
        const captureCanvas = document.createElement('canvas');
        captureCanvas.width = width;
        captureCanvas.height = height;
        const captureCtx = captureCanvas.getContext('2d');
        if (cameraMirrored) {
            captureCtx.translate(width, 0);
            captureCtx.scale(-1, 1);
        }
        captureCtx.drawImage(cameraVideo, 0, 0, width, height);
        return captureCanvas.toDataURL('image/jpeg', 0.78);
    }

    function drawCameraDetections(items, color = '#22c55e') {
        if (!cameraOverlay || !cameraVideo) return;
        const ctx = cameraOverlay.getContext('2d');
        const width = cameraVideo.videoWidth || cameraOverlay.width;
        const height = cameraVideo.videoHeight || cameraOverlay.height;
        cameraOverlay.width = width;
        cameraOverlay.height = height;
        ctx.clearRect(0, 0, width, height);
        for (const item of items || []) {
            const box = item.bbox || item.detection?.bbox;
            if (!box) continue;
            const x = box.x * width;
            const y = box.y * height;
            const w = box.width * width;
            const h = box.height * height;
            const match = item.match || item.matches?.[0] || null;
            const label = match
                ? `${match.code ? `${match.code} ` : ''}${match.name || `Cây #${match.id}`} · ${match.similarity_percent ?? match.confidence_percent ?? 0}%`
                : `${item.detection?.species_label || 'Cây'} · chưa khớp`;
            ctx.strokeStyle = color;
            ctx.lineWidth = Math.max(3, width / 360);
            ctx.strokeRect(x, y, w, h);
            ctx.font = `600 ${Math.max(13, width / 55)}px Arial`;
            const labelWidth = Math.min(w, ctx.measureText(label).width + 14);
            const labelY = Math.max(0, y - 28);
            ctx.fillStyle = 'rgba(2, 6, 23, 0.88)';
            ctx.fillRect(x, labelY, labelWidth, 26);
            ctx.fillStyle = color === '#f59e0b' ? '#fef3c7' : '#dcfce7';
            ctx.fillText(label, x + 7, labelY + 18, Math.max(20, labelWidth - 10));
        }
    }

    function formatCoordinate(match) {
        if (!Number.isFinite(Number(match.latitude)) || !Number.isFinite(Number(match.longitude))) return 'Chưa có tọa độ';
        return `${Number(match.latitude).toFixed(6)}, ${Number(match.longitude).toFixed(6)}`;
    }

    function buildCameraMatchCard(match, title = '', allowMapJump = true) {
        if (!match) return '';
        const id = Number(match.id);
        const similarity = match.similarity_percent ?? match.confidence_percent ?? 0;
        const groupScore = match.group_score_percent;
        return `
            <div class="ai-match-card">
                <div>
                    ${title ? `<b>${escapeHtml(title)}</b><br>` : ''}
                    <b>${match.code ? `[${escapeHtml(match.code)}] ` : ''}${escapeHtml(match.name || `Cây #${id}`)}</b>
                    <div style="font-size:11.5px; color:#475569;">Loài: ${escapeHtml(match.species || 'Chưa rõ')} | ${allowMapJump ? `Tọa độ: ${escapeHtml(formatCoordinate(match))}` : 'Tọa độ chưa xác nhận'}</div>
                </div>
                <div style="text-align:right; flex-shrink:0;">
                    <span class="ai-sim-badge">${escapeHtml(similarity)}% tương đồng</span><br>
                    ${groupScore != null && title.toLowerCase().includes('mục tiêu') ? `<span class="ai-sim-badge">Điểm nhóm ${escapeHtml(groupScore)}%</span><br>` : ''}
                    ${allowMapJump && Number.isFinite(id) ? `<button onclick="window.focusRecognizedTree(${id})" class="btn-ai-jump">📍 Xem trên bản đồ</button>` : ''}
                </div>
            </div>`;
    }

    function showCameraRecognition(data) {
        if (!data) return;
        const info = cameraLiveInfo;
        if (data.needs_tree_detector) {
            pauseCameraScan();
            cameraMode = 'paused';
            drawCameraDetections([]);
            if (info) { info.innerHTML = ''; info.style.display = 'none'; }
            if (cameraResults) cameraResults.innerHTML = `<div class="ai-camera-status warning">${escapeHtml(data.prompt || 'Cần cài mô hình phát hiện cây trước khi nhận diện.')}</div>`;
            setCameraStatus(data.prompt || 'Chưa có mô hình YOLO để kiểm tra ảnh có cây.', 'warning');
            if (cameraPanoramaButton) cameraPanoramaButton.style.display = 'none';
            return;
        }
        if (data.needs_vectors || data.total_vectorized_trees === 0) {
            pauseCameraScan();
            cameraMode = 'paused';
            drawCameraDetections([]);
            if (info) {
                info.innerHTML = '';
                info.style.display = 'none';
            }
            if (cameraResults) cameraResults.innerHTML = '<div class="ai-camera-status warning">Chưa có vector cây để đối chiếu. Hãy mã hóa vector cho cây trong tab “Train / ONNX & Vector”.</div>';
            setCameraStatus(data.prompt || 'Chưa có vector cây để đối chiếu.', 'warning');
            if (cameraPanoramaButton) cameraPanoramaButton.style.display = 'none';
            return;
        }
        if (data.mode !== 'panorama' && !data.detection && !data.used_full_image) {
            drawCameraDetections([]);
            if (info) {
                info.innerHTML = '';
                info.style.display = 'none';
            }
            if (cameraResults) cameraResults.innerHTML = '';
            setCameraStatus(data.prompt || 'AI chưa phát hiện được cây rõ ràng. Hãy hướng camera vào thân và tán cây, đủ sáng rồi giữ yên một chút.', 'warning');
            return;
        }
        const detections = data.mode === 'panorama'
            ? (data.detections || [])
            : (data.detection ? [{ detection: data.detection, matches: data.matches || [] }] : []);
        const isAmbiguous = data.needs_wide_view || data.ambiguous_panorama;
        const overlayItems = data.mode === 'single' && data.needs_wide_view
            ? [{ detection: data.detection }]
            : (data.mode === 'panorama' && data.ambiguous_panorama
                ? detections.map((item) => ({ bbox: item.bbox, detection: item.detection }))
                : detections);
        drawCameraDetections(overlayItems, isAmbiguous ? '#f59e0b' : '#22c55e');

        if (info) {
            let summary = '';
            if (data.mode === 'panorama') {
                const fallbackNote = data.used_region_fallback
                    ? '<b>Chưa có YOLO: ảnh được chia 3 dải, cây mục tiêu cần ở giữa.</b><br>'
                    : '';
                summary = data.ambiguous_panorama
                    ? `${fallbackNote}<b>Chưa xác nhận kết quả.</b><br>Điểm nhóm ${escapeHtml(data.group_score_percent ?? 0)}%; cần đạt ít nhất 80%.`
                    : fallbackNote + detections.map((item, index) => {
                        const match = item.match || item.matches?.[0];
                        const role = item.role === 'target' ? 'Cây mục tiêu' : `Cây kề ${index}`;
                        return match ? `${role}: ${escapeHtml(match.name || `#${match.id}`)} · ${escapeHtml(formatCoordinate(match))}` : `${role}: chưa có kết quả`;
                    }).join('<br>');
            } else if (data.matches?.[0]) {
                const match = data.matches[0];
                if (data.needs_wide_view && data.multiple_candidates_above_threshold) {
                    summary = `<b>Có ${escapeHtml(data.above_threshold_count || 2)} cây cùng đạt ngưỡng cao.</b><br>Hãy quay 3 cây liền kề (cây cần tìm ở giữa) để AI chọn nhóm cao nhất.`;
                } else if (data.needs_wide_view && data.in_uncertain_band) {
                    summary = `<b>Ứng viên đạt ${escapeHtml(match.similarity_percent ?? match.confidence_percent ?? 0)}% (80%–90%, chưa hơn 90%).</b><br>Hãy quay toàn cảnh 3 cây liền kề để chọn nhóm cao nhất.`;
                } else if (data.needs_wide_view) {
                    summary = '<b>Chưa xác nhận cây.</b><br>Điểm ứng viên cao nhất dưới 80%. Hãy quay toàn cảnh 3 cây liền kề.';
                } else {
                    summary = `<b>${escapeHtml(match.code ? `[${match.code}] ` : '')}${escapeHtml(match.name || `Cây #${match.id}`)}</b> · ${escapeHtml(match.species || 'Chưa rõ')}<br>Tọa độ bản đồ: ${escapeHtml(formatCoordinate(match))} · ${escapeHtml(match.similarity_percent ?? match.confidence_percent ?? 0)}% tương đồng`;
                }
            }
            info.innerHTML = summary;
            info.style.display = summary ? 'block' : 'none';
        }

        if (data.mode === 'panorama') {
            if (data.needs_three_trees) {
                pauseCameraScan();
                setCameraStatus(data.prompt || 'Hãy đưa đủ 3 cây vào khung hình rồi chụp lại.', 'warning');
                if (cameraPanoramaButton) {
                    cameraPanoramaButton.textContent = '📸 Chụp lại toàn cảnh';
                    cameraPanoramaButton.style.display = 'inline-block';
                }
                return;
            }
            const cards = detections.map((item, index) => {
                const isTarget = item.role === 'target' || index === 0;
                const title = data.ambiguous_panorama
                    ? (isTarget ? 'Ứng viên cây mục tiêu · chưa xác nhận' : `Ứng viên cây kề ${index} · chưa xác nhận`)
                    : (isTarget ? 'Cây mục tiêu' : `Cây kề ${index}`);
                return buildCameraMatchCard(item.match || item.matches?.[0], title, !data.ambiguous_panorama);
            }).join('');
            if (cameraResults) cameraResults.innerHTML = cards || '<div>Chưa có cây nào khớp với vector đã lưu.</div>';
            if (data.ambiguous_panorama) {
                setCameraStatus(data.prompt || 'Chưa tìm được nhóm 3 cây liền kề trên bản đồ. Hãy lia chậm và chụp lại.', 'warning');
                if (cameraPanoramaButton) {
                    cameraPanoramaButton.textContent = '📸 Chụp lại toàn cảnh';
                    cameraPanoramaButton.style.display = 'inline-block';
                }
            } else {
                const marginNote = data.assignment_margin != null
                    ? ` (hơn nhóm thứ 2 là ${(data.assignment_margin * 100).toFixed(1)}%)`
                    : '';
                setCameraStatus(data.used_region_fallback
                    ? `Đã chọn nhóm 3 cây liền kề cao nhất (${data.group_score_percent ?? 0}%)${marginNote}. Đã so sánh ba dải ảnh; cây mục tiêu ở giữa.`
                    : `Đã chọn nhóm 3 cây liền kề cao nhất (${data.group_score_percent ?? 0}%)${marginNote}. Đã xác nhận cây mục tiêu cùng hai cây kề bên.`, '');
                if (cameraPanoramaButton) cameraPanoramaButton.style.display = 'none';
            }
            return;
        }

        const matches = data.matches || [];
        if (cameraResults) {
            if (data.needs_wide_view) {
                const candidateList = Array.isArray(data.above_threshold_matches) && data.above_threshold_matches.length
                    ? data.above_threshold_matches
                    : matches.slice(0, 1);
                const tiedListHtml = candidateList.length
                    ? `<div style="margin-top:6px; font-size:12px;">Ứng viên gợi ý: ${candidateList.map((item) => `<b>${escapeHtml(item.code ? `[${item.code}] ` : '')}${escapeHtml(item.name || `#${item.id}`)}</b> (${escapeHtml(item.similarity_percent ?? item.confidence_percent ?? 0)}%)`).join(', ')}</div>`
                    : '';
                cameraResults.innerHTML = `<div class="ai-camera-status warning">${escapeHtml(data.prompt || 'Chưa có duy nhất 1 cây vượt 90%. Hãy quay toàn cảnh 3 cây liền kề.')}${tiedListHtml}</div>`;
            } else {
                cameraResults.innerHTML = matches.slice(0, 1).map((match) => buildCameraMatchCard(match, 'Cây khớp > 90% (duy nhất)')).join('');
            }
        }
        if (data.needs_wide_view) {
            const keepScanning = isContinuousScanEnabled() && hasActiveVideoSource() && (!isVideoFileActive || !cameraVideo?.paused);
            if (!keepScanning) {
                pauseCameraScan();
            }
            cameraMode = getSelectedScanMode();
            setCameraStatus(data.prompt || 'Chưa có duy nhất 1 cây vượt 90%. Hãy quay toàn cảnh 3 cây liền kề rồi chọn nhóm cao nhất.', 'warning');
            if (cameraPanoramaButton) {
                cameraPanoramaButton.textContent = '🌳 Quay / Chụp 3 cây liền kề';
                cameraPanoramaButton.style.display = 'inline-block';
            }
        } else if (matches.length) {
            const top = matches[0];
            if (cameraPanoramaButton && getSelectedScanMode() !== 'panorama') {
                cameraPanoramaButton.style.display = 'none';
            }
            setCameraStatus(`Đã khớp duy nhất > 90%: ${top.name || `cây #${top.id}`} (${top.similarity_percent ?? top.confidence_percent ?? 0}% tương đồng).`, '');
        } else {
            setCameraStatus(data.prompt || 'Chưa có vector phù hợp. Hãy hướng camera gần hơn vào cây hoặc nạp vector cây trên bản đồ.', 'warning');
        }
    }

    async function scanCameraFrame(mode = getSelectedScanMode()) {
        if (cameraRequestBusy || !hasActiveVideoSource()) return;
        const image = captureCameraFrame();
        if (!image) return;
        cameraRequestBusy = true;
        cameraMode = mode;
        setCameraStatus(mode === 'panorama' ? 'Đang phát hiện và so khớp 3 cây liền kề trong khung hình...' : 'Đang nhận diện cây theo thời gian thực...');
        try {
            const res = await fetch(`${API_BASE}/api/ai/recognize`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image, top_k: 5, mode })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Lỗi nhận diện video/camera');
            showCameraRecognition(data);
        } catch (err) {
            pauseCameraScan();
            cameraMode = 'paused';
            setCameraStatus(`Không gọi được API nhận diện: ${err.message}`, 'error');
        } finally {
            cameraRequestBusy = false;
        }
    }

    async function refreshCameraDevices() {
        if (!navigator.mediaDevices?.enumerateDevices) return [];
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const videoInputs = devices.filter((d) => d.kind === 'videoinput');
            cameraDeviceIds = videoInputs.map((d) => d.deviceId).filter(Boolean);
            const currentTrack = cameraStream?.getVideoTracks?.()[0];
            const currentId = currentTrack?.getSettings?.()?.deviceId;
            if (currentId) {
                const idx = cameraDeviceIds.indexOf(currentId);
                if (idx >= 0) cameraDeviceIndex = idx;
            }
            return videoInputs;
        } catch (_) {
            return [];
        }
    }

    async function openCameraStream(preferredDeviceId = null) {
        if (cameraStream) {
            cameraStream.getTracks().forEach((track) => track.stop());
            cameraStream = null;
        }
        const videoConstraints = preferredDeviceId
            ? { deviceId: { exact: preferredDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: { ideal: cameraFacingMode }, width: { ideal: 1280 }, height: { ideal: 720 } };
        try {
            cameraStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraints });
        } catch (_) {
            cameraStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        }
        cameraVideo.srcObject = cameraStream;
        await cameraVideo.play();
        if (cameraVideo.readyState < 1) {
            await new Promise((resolve) => cameraVideo.addEventListener('loadedmetadata', resolve, { once: true }));
        }
        if (cameraStage && cameraVideo.videoWidth && cameraVideo.videoHeight) {
            cameraStage.style.aspectRatio = `${cameraVideo.videoWidth} / ${cameraVideo.videoHeight}`;
        }
        await refreshCameraDevices();
    }

    async function startAiCamera() {
        if (!cameraVideo) return;
        if (!navigator.mediaDevices?.getUserMedia) {
            setCameraStatus('Trình duyệt này không hỗ trợ camera trực tiếp. Hãy mở trang qua localhost/HTTPS hoặc dùng nút "Test bằng video quay".', 'error');
            return;
        }
        stopAiCamera();
        try {
            cameraStartButton.disabled = true;
            setCameraStatus('Đang xin quyền mở camera...');
            await openCameraStream();
            if (cameraEmpty) cameraEmpty.style.display = 'none';
            if (cameraSwitchButton) cameraSwitchButton.disabled = false;
            if (cameraFlipButton) cameraFlipButton.disabled = false;
            if (cameraStopButton) cameraStopButton.disabled = false;
            cameraMode = getSelectedScanMode();
            setCameraStatus('Camera đang chạy. AI tự động lấy khung hình mỗi giây để so khớp vector.');
            await scanCameraFrame(cameraMode);
            startContinuousScanLoop();
        } catch (err) {
            stopAiCamera();
            cameraStartButton.disabled = false;
            const reason = err.name === 'NotAllowedError' ? 'Bạn chưa cấp quyền camera cho trang.' : err.message;
            setCameraStatus(`Không mở được camera: ${reason}`, 'error');
        }
    }

    async function handleVideoFileTest(event) {
        const file = event.target?.files?.[0];
        if (!file || !cameraVideo) return;
        stopAiCamera();
        try {
            isVideoFileActive = true;
            videoObjectUrl = URL.createObjectURL(file);
            cameraVideo.controls = true;
            cameraVideo.muted = true;
            cameraVideo.playsInline = true;
            cameraVideo.src = videoObjectUrl;
            if (cameraStage) cameraStage.classList.add('has-video-controls');

            await new Promise((resolve, reject) => {
                const onLoaded = () => { cleanup(); resolve(); };
                const onError = () => { cleanup(); reject(new Error('Trình duyệt không giải mã được định dạng video này (hãy dùng MP4 H.264 hoặc WebM).')); };
                const cleanup = () => {
                    cameraVideo.removeEventListener('loadeddata', onLoaded);
                    cameraVideo.removeEventListener('error', onError);
                };
                cameraVideo.addEventListener('loadeddata', onLoaded, { once: true });
                cameraVideo.addEventListener('error', onError, { once: true });
            });

            if (cameraStage && cameraVideo.videoWidth && cameraVideo.videoHeight) {
                cameraStage.style.aspectRatio = `${cameraVideo.videoWidth} / ${cameraVideo.videoHeight}`;
            }
            if (cameraEmpty) cameraEmpty.style.display = 'none';
            if (cameraStartButton) cameraStartButton.disabled = false;
            if (cameraSwitchButton) cameraSwitchButton.disabled = true;
            if (cameraFlipButton) cameraFlipButton.disabled = false;
            if (cameraStopButton) cameraStopButton.disabled = false;

            await cameraVideo.play();
            cameraMode = getSelectedScanMode();
            setCameraStatus(`🎞️ Đang phát "${file.name}" và quét AI theo thời gian thực...`);
            await scanCameraFrame(cameraMode);
            startContinuousScanLoop();
        } catch (err) {
            stopAiCamera();
            setCameraStatus(`Không phát được video test: ${err.message}`, 'error');
        }
    }

    async function switchAiCamera() {
        if (!cameraStream) return;
        pauseCameraScan();
        const videoInputs = await refreshCameraDevices();
        if (videoInputs.length > 1) {
            cameraDeviceIndex = (cameraDeviceIndex + 1) % cameraDeviceIds.length;
            const nextId = cameraDeviceIds[cameraDeviceIndex];
            const nextLabel = videoInputs[cameraDeviceIndex]?.label || `Camera ${cameraDeviceIndex + 1}`;
            try {
                await openCameraStream(nextId);
                setCameraStatus(`Đã chuyển sang: ${nextLabel}`);
            } catch (err) {
                setCameraStatus(`Không chuyển được camera (${err.message}).`, 'warning');
            }
        } else {
            // Trên điện thoại không liệt kê riêng hoặc chỉ có facingMode
            const prevFacing = cameraFacingMode;
            cameraFacingMode = cameraFacingMode === 'environment' ? 'user' : 'environment';
            try {
                const testStream = await navigator.mediaDevices.getUserMedia({
                    audio: false,
                    video: { facingMode: { exact: cameraFacingMode }, width: { ideal: 1280 }, height: { ideal: 720 } }
                });
                cameraStream.getTracks().forEach((track) => track.stop());
                cameraStream = testStream;
                cameraVideo.srcObject = cameraStream;
                await cameraVideo.play();
                setCameraStatus(`Đã chuyển sang camera ${cameraFacingMode === 'environment' ? 'sau' : 'trước'}.`);
            } catch (_) {
                cameraFacingMode = prevFacing;
                const camName = videoInputs[0]?.label || 'webcam mặc định';
                setCameraStatus(`Thiết bị hiện chỉ có 1 camera (${camName}). Để quay ra ngoài bằng laptop, hãy cắm thêm webcam USB / kết nối camera điện thoại, hoặc dùng nút "Lật gương".`, 'warning');
            }
        }
        if (hasActiveVideoSource()) {
            await scanCameraFrame(getSelectedScanMode());
            startContinuousScanLoop();
        }
    }

    function toggleFlipCamera() {
        if (!cameraVideo) return;
        cameraMirrored = !cameraMirrored;
        cameraVideo.style.transform = cameraMirrored ? 'scaleX(-1)' : '';
        if (cameraFlipButton) {
            cameraFlipButton.textContent = cameraMirrored ? '🪞 Đang lật gương' : '🪞 Lật gương';
        }
    }

    const modal = document.getElementById('ai-modal');
    const canvas = document.getElementById('ai-label-canvas');
    const ctx = canvas ? canvas.getContext('2d') : null;
    const treeSelect = document.getElementById('ai-label-tree-select');
    const classSelect = document.getElementById('ai-label-class');
    const treeImagesInput = document.getElementById('ai-tree-images');
    const treeImagesCount = document.getElementById('ai-tree-images-count');
    const batchUploadStatus = document.getElementById('ai-batch-upload-status');
    const batchUploadButton = document.getElementById('ai-tree-images-submit');
    const savedImagesList = document.getElementById('ai-tree-images-saved');
    const savedImagesRefresh = document.getElementById('ai-tree-images-refresh');
    const savedImagesDeleteAll = document.getElementById('ai-tree-images-delete-all');
    if (treeSelect) treeSelect.addEventListener('change', () => window.refreshSavedTreeImages());
    if (savedImagesRefresh) savedImagesRefresh.addEventListener('click', () => window.refreshSavedTreeImages());
    if (savedImagesDeleteAll) savedImagesDeleteAll.addEventListener('click', () => window.deleteSavedTreeImages(null, true));

    if (treeImagesInput) {
        treeImagesInput.addEventListener('change', () => {
            const count = treeImagesInput.files ? treeImagesInput.files.length : 0;
            if (treeImagesCount) treeImagesCount.textContent = count ? count + ' ảnh đã chọn' : 'Chưa chọn ảnh';
            if (batchUploadStatus) batchUploadStatus.textContent = '';
        });
    }

    function populateTreeSelect(selectedId = null) {
        if (!treeSelect) return;
        treeSelect.innerHTML = '<option value="">-- Chọn cây trên bản đồ --</option>';
        const sorted = Array.from(treeMarkersMap.entries()).sort((a, b) => a[0] - b[0]);
        for (const [id, marker] of sorted) {
            const p = marker.treeProperties || {};
            const opt = document.createElement('option');
            opt.value = String(id);
            const vecTag = p.has_vector ? '🧠' : '⚪';
            opt.textContent = `${vecTag} #${id} ${p.code ? `[${p.code}] ` : ''}${p.name || 'Cây xanh'} (${p.species || 'Chưa rõ'})`;
            if (selectedId && Number(selectedId) === Number(id)) {
                opt.selected = true;
            }
            treeSelect.appendChild(opt);
        }
    }

window.refreshSavedTreeImages = async function(treeIdOverride) {
        if (!savedImagesList) return;
        const treeId = treeIdOverride || (treeSelect && treeSelect.value ? parseInt(treeSelect.value, 10) : null);
        if (!treeId) {
            savedImagesList.innerHTML = '<div class="ai-empty-images">Chọn một cây trên bản đồ để xem ảnh đã lưu.</div>';
            if (savedImagesDeleteAll) savedImagesDeleteAll.disabled = true;
            return;
        }
        savedImagesList.innerHTML = '<div class="ai-empty-images">Đang tải danh sách ảnh...</div>';
        try {
            const response = await fetch(API_BASE + '/api/ai/trees/' + treeId + '/images');
            const data = await response.json().catch(() => ({ error: 'Máy chủ trả phản hồi không hợp lệ' }));
            if (!response.ok) throw new Error(data.error || 'Không tải được danh sách ảnh');
            const images = Array.isArray(data.images) ? data.images : [];
            if (savedImagesDeleteAll) savedImagesDeleteAll.disabled = images.length === 0;
            if (!images.length) {
                savedImagesList.innerHTML = '<div class="ai-empty-images">Cây này chưa có ảnh đã nạp.</div>';
                return;
            }
            savedImagesList.innerHTML = images.map((item) => {
                const ref = String(item.image_path || '');
                const imageUrl = /^https?:\/\//i.test(ref)
                    ? ref
                    : API_BASE + (ref.startsWith('/') ? ref : '/' + ref);
                const species = escapeHtml(item.species_label || 'Chưa gán loài');
                const status = item.has_vector ? 'Đã có vector' : 'Chưa có vector';
                const encodeButton = item.has_vector ? '' :
                    '<button type="button" class="ai-encode-image" data-encode-image="' +
                    Number(item.id) + '">Mã hóa vector</button>';
                return '<article class="ai-saved-image">' +
                    '<img src="' + escapeHtml(imageUrl) + '" alt="' + species + '" loading="lazy">' +
                    '<div class="ai-saved-image-meta"><strong>' + species + '</strong>' +
                    '<span>' + status + '</span></div>' +
                    '<div class="ai-image-actions">' + encodeButton +
                    '<button type="button" class="ai-delete-image" data-delete-image="' +
                    Number(item.id) + '">Xóa ảnh này</button></div></article>';
            }).join('');
            savedImagesList.querySelectorAll('[data-encode-image]').forEach((button) => {
                button.addEventListener('click', () => {
                    window.encodeSavedTreeImage(Number(button.dataset.encodeImage));
                });
            });
            savedImagesList.querySelectorAll('[data-delete-image]').forEach((button) => {
                button.addEventListener('click', () => {
                    window.deleteSavedTreeImages(Number(button.dataset.deleteImage), false);
                });
            });
        } catch (error) {
            savedImagesList.innerHTML =
                '<div class="ai-empty-images ai-image-error">Không tải được ảnh đã lưu: ' +
                escapeHtml(error.message) + '</div>';
        }
    };

    window.encodeSavedTreeImage = async function(annotationId) {
        const treeId = treeSelect && treeSelect.value ? parseInt(treeSelect.value, 10) : null;
        if (!treeId) {
            alert('Hãy chọn cây cần mã hóa vector.');
            return;
        }
        if (batchUploadStatus) batchUploadStatus.textContent = 'Đang mã hóa lại ảnh nguồn thành vector...';
        try {
            const response = await fetch(
                API_BASE + '/api/ai/trees/' + treeId + '/images/' + Number(annotationId) + '/encode',
                { method: 'POST' }
            );
            const data = await response.json().catch(() => ({ error: 'Máy chủ trả phản hồi không hợp lệ' }));
            if (!response.ok) throw new Error(data.error || 'Không mã hóa được ảnh nguồn');
            if (!data.vectorized) throw new Error('Encoder chưa tạo được vector từ ảnh này.');

            const marker = treeMarkersMap.get(treeId);
            if (marker) {
                marker.treeProperties = {
                    ...marker.treeProperties,
                    image_url: null,
                    has_vector: Boolean(data.tree?.has_vector),
                    embedding_dim: data.tree?.embedding_dim,
                    embedding_model: data.tree?.embedding_model
                };
                const latlng = marker.getLatLng();
                const neighbors = highlightTreeAndFindNeighbors(treeId, latlng);
                marker.setPopupContent(renderTreePopupContent(marker.treeProperties, latlng, neighbors));
            }
            if (batchUploadStatus) batchUploadStatus.textContent = 'Đã mã hóa ảnh thành vector cho cây #' + treeId + '.';
            updateStatusBar('✅ Đã tạo vector từ ảnh đã lưu cho cây #' + treeId);
            await window.refreshSavedTreeImages(treeId);
            refreshAiStatus();
        } catch (error) {
            if (batchUploadStatus) batchUploadStatus.textContent = 'Chưa mã hóa được vector: ' + error.message;
            updateStatusBar('⚠️ Chưa mã hóa được vector: ' + error.message);
        }
    };

    window.deleteSavedTreeImages = async function(annotationId, deleteAll) {
        const treeId = treeSelect && treeSelect.value ? parseInt(treeSelect.value, 10) : null;
        if (!treeId) {
            alert('Hãy chọn cây cần xóa ảnh.');
            return;
        }
        const prompt = deleteAll
            ? 'Xóa toàn bộ ảnh đã nạp và nhãn của cây #' + treeId + '?'
            : 'Xóa ảnh đã lưu này cùng nhãn và vector tương ứng?';
        if (!window.confirm(prompt)) return;

        try {
            const endpoint = API_BASE + '/api/ai/trees/' + treeId + '/images' +
                (deleteAll ? '' : '/' + Number(annotationId));
            const response = await fetch(endpoint, { method: 'DELETE' });
            const data = await response.json().catch(() => ({ error: 'Máy chủ trả phản hồi không hợp lệ' }));
            if (!response.ok) throw new Error(data.error || 'Không xóa được ảnh');
            const marker = treeMarkersMap.get(treeId);
            if (marker && data.tree) {
                marker.treeProperties = {
                    ...marker.treeProperties,
                    ...data.tree,
                    has_vector: Boolean(data.tree.has_vector)
                };
                const latlng = marker.getLatLng();
                const neighbors = highlightTreeAndFindNeighbors(treeId, latlng);
                marker.setPopupContent(renderTreePopupContent(marker.treeProperties, latlng, neighbors));
            }
            await window.refreshSavedTreeImages(treeId);
            const message = 'Đã xóa ' + data.deleted_count + ' ảnh của cây #' + treeId +
                (data.dataset_error ? '. Chưa cập nhật được bộ dữ liệu: ' + data.dataset_error : '.');
            updateStatusBar('✅ ' + message);
            if (batchUploadStatus) batchUploadStatus.textContent = message;
            refreshAiStatus();
        } catch (error) {
            const message = 'Không xóa được ảnh: ' + error.message;
            if (batchUploadStatus) batchUploadStatus.textContent = message;
            updateStatusBar('⚠️ ' + message);
        }
    };

        function redrawCanvas() {
        if (!canvas || !ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        if (!loadedImg) {
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = '#64748b';
            ctx.font = '13px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('Chọn ảnh cây từ máy hoặc từ cây trên bản đồ để khoanh vùng gán nhãn YOLO', canvas.width / 2, canvas.height / 2);
            return;
        }

        ctx.drawImage(loadedImg, 0, 0, canvas.width, canvas.height);

        for (const box of drawnBoxes) {
            const x = (box.x_center - box.width / 2) * canvas.width;
            const y = (box.y_center - box.height / 2) * canvas.height;
            const w = box.width * canvas.width;
            const h = box.height * canvas.height;

            ctx.strokeStyle = '#16a34a';
            ctx.lineWidth = 2.5;
            ctx.strokeRect(x, y, w, h);

            ctx.fillStyle = 'rgba(22, 163, 74, 0.85)';
            const textW = ctx.measureText(box.label).width + 12;
            ctx.fillRect(x, Math.max(0, y - 20), textW, 20);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 12px sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(box.label, x + 6, Math.max(14, y - 5));
        }

        if (isDrawing) {
            const rx = Math.min(startX, curX);
            const ry = Math.min(startY, curY);
            const rw = Math.abs(curX - startX);
            const rh = Math.abs(curY - startY);
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 4]);
            ctx.strokeRect(rx, ry, rw, rh);
            ctx.setLineDash([]);
        }
    }

    function loadImageToCanvas(src, serverPath = null) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            loadedImg = img;
            loadedImageServerPath = serverPath;
            drawnBoxes = [];
            const maxW = 540;
            const maxH = 320;
            const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
            canvas.width = Math.max(240, Math.round(img.width * ratio));
            canvas.height = Math.max(180, Math.round(img.height * ratio));
            redrawCanvas();
        };
        img.onerror = () => {
            alert('Không tải được ảnh vào khung gán nhãn.');
        };
        img.src = src;
    }

    if (canvas) {
        const getCanvasCoords = (evt) => {
            const rect = canvas.getBoundingClientRect();
            return {
                x: ((evt.clientX - rect.left) / rect.width) * canvas.width,
                y: ((evt.clientY - rect.top) / rect.height) * canvas.height
            };
        };

        canvas.addEventListener('mousedown', (e) => {
            if (!loadedImg) return;
            const pt = getCanvasCoords(e);
            isDrawing = true;
            startX = pt.x;
            startY = pt.y;
            curX = pt.x;
            curY = pt.y;
        });

        canvas.addEventListener('mousemove', (e) => {
            if (!isDrawing) return;
            const pt = getCanvasCoords(e);
            curX = pt.x;
            curY = pt.y;
            redrawCanvas();
        });

        canvas.addEventListener('mouseup', (e) => {
            if (!isDrawing) return;
            isDrawing = false;
            const pt = getCanvasCoords(e);
            curX = pt.x;
            curY = pt.y;
            const w = Math.abs(curX - startX);
            const h = Math.abs(curY - startY);
            if (w >= 10 && h >= 10) {
                const xMin = Math.min(startX, curX);
                const yMin = Math.min(startY, curY);
                drawnBoxes.push({
                    label: classSelect ? classSelect.value : 'Lộc vừng',
                    x_center: (xMin + w / 2) / canvas.width,
                    y_center: (yMin + h / 2) / canvas.height,
                    width: w / canvas.width,
                    height: h / canvas.height
                });
            }
            redrawCanvas();
        });
    }

    async function refreshAiStatus() {
        const container = document.getElementById('ai-status-cards');
        if (!container) return;
        try {
            const res = await fetch(`${API_BASE}/api/ai/status`);
            const st = await res.json();
            container.innerHTML = `
                <div class="ai-stat-card"><span>🌳 Cây trên bản đồ</span><b>${st.total_trees || 0}</b></div>
                <div class="ai-stat-card"><span>📷 Cây có ảnh nguồn AI</span><b>${st.trees_with_images || 0}</b></div>
                <div class="ai-stat-card"><span>🏷️ Nhãn YOLO</span><b>${st.annotations_db_count || 0} DB / ${st.annotations_file_count || 0} .txt</b></div>
                <div class="ai-stat-card"><span>📦 Dataset Train/Val</span><b>${st.dataset_train_count || 0} / ${st.dataset_val_count || 0}</b></div>
                <div class="ai-stat-card"><span>🔥 Model YOLO (.pt)</span><b>${st.has_pt_model ? '✅ Đã có' : '⏳ Chưa train'}</b></div>
                <div class="ai-stat-card"><span>⚡ Encoder Vector ONNX</span><b>${st.has_encoder_onnx ? '✅ Sẵn sàng' : '⏳ Chưa tạo'}</b></div>
                <div class="ai-stat-card"><span>🌿 Detector YOLO ONNX</span><b>${st.has_yolo_onnx ? '✅ Sẵn sàng' : '⏳ Chưa train/export'}</b></div>
                <div class="ai-stat-card highlight"><span>🧠 Cây đã gắn Vector</span><b>${st.vectorized_trees || 0} / ${st.total_trees || 0}</b></div>
                <div class="ai-stat-card"><span>📐 Chiều Vector</span><b>${st.encoder_meta?.embedding_dim ? st.encoder_meta.embedding_dim + 'D' : '--'}</b></div>
            `;
        } catch (err) {
            container.innerHTML = `<div style="color:#c0392b;">Không kết nối được Backend AI: ${err.message}</div>`;
        }
    }

    window.switchAiTab = function(tabName) {
        if (tabName !== 'recognize') stopAiCamera();
        document.querySelectorAll('.ai-tab-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.tab === tabName);
        });
        document.querySelectorAll('.ai-tab-panel').forEach((panel) => {
            panel.style.display = panel.id === `ai-tab-${tabName}` ? 'block' : 'none';
        });
        if (tabName === 'pipeline') {
            refreshAiStatus();
            refreshTrainPipelineStatus();
        }
    };

    window.openAiModal = function(treeId = null) {
        if (!modal) return;
        populateTreeSelect(treeId);
        modal.style.display = 'flex';
        window.switchAiTab('label');
        redrawCanvas();
        refreshAiStatus();
        window.refreshSavedTreeImages(treeId);

        if (treeId) {
            window.onAiTreeSelectChange();
        }
    };

    window.openAiModalForTree = function(treeId) {
        window.openAiModal(treeId);
    };

    window.closeAiModal = function() {
        stopAiCamera();
        if (trainPollTimer) {
            clearInterval(trainPollTimer);
            trainPollTimer = null;
        }
        if (modal) modal.style.display = 'none';
    };

    window.onAiTreeSelectChange = function() {
        if (!treeSelect) return;
        const tid = parseInt(treeSelect.value, 10);
        if (!tid) {
            window.refreshSavedTreeImages();
            return;
        }
        window.refreshSavedTreeImages(tid);
        const marker = treeMarkersMap.get(tid);
        if (!marker) return;
        const props = marker.treeProperties || {};
        if (classSelect && props.species) {
            const sp = props.species.toLowerCase();
            if (sp.includes('lộc vừng')) classSelect.value = 'Lộc vừng';
            else if (sp.includes('hoa sữa')) classSelect.value = 'Hoa sữa';
            else if (sp.includes('sung')) classSelect.value = 'Cây sung';
            else classSelect.value = 'Cây xanh khác';
        }
        if (props.image_url) {
            const fullUrl = props.image_url.startsWith('http') ? props.image_url : `${API_BASE}${props.image_url}`;
            loadedImageDataUrl = null;
            loadImageToCanvas(fullUrl, props.image_url);
        }
    };

    window.handleAiLabelFileSelect = function(e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (evt) => {
            loadedImageDataUrl = evt.target.result;
            loadImageToCanvas(loadedImageDataUrl, null);
        };
        reader.readAsDataURL(file);
    };

    window.clearAiCanvasBoxes = function() {
        drawnBoxes = [];
        redrawCanvas();
    };

    async function compressReferenceImage(file) {
        const objectUrl = URL.createObjectURL(file);
        try {
            const image = await new Promise((resolve, reject) => {
                const img = new Image();
                img.onload = () => resolve(img);
                img.onerror = () => reject(new Error('Không đọc được ảnh ' + file.name));
                img.src = objectUrl;
            });
            const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
            const width = Math.max(1, Math.round(image.width * scale));
            const height = Math.max(1, Math.round(image.height * scale));
            const imageCanvas = document.createElement('canvas');
            imageCanvas.width = width;
            imageCanvas.height = height;
            const imageContext = imageCanvas.getContext('2d');
            imageContext.fillStyle = '#ffffff';
            imageContext.fillRect(0, 0, width, height);
            imageContext.drawImage(image, 0, 0, width, height);
            return imageCanvas.toDataURL('image/jpeg', 0.86);
        } finally {
            URL.revokeObjectURL(objectUrl);
        }
    }

    window.uploadTreeReferenceImages = async function() {
        const treeId = treeSelect && treeSelect.value ? parseInt(treeSelect.value, 10) : null;
        const files = treeImagesInput && treeImagesInput.files ? Array.from(treeImagesInput.files) : [];
        if (!treeId) {
            alert('Hãy chọn đúng cây trên bản đồ trước khi nạp ảnh.');
            return;
        }
        if (!files.length) {
            alert('Hãy chọn một hoặc nhiều ảnh của cây này.');
            return;
        }
        if (files.length > 100) {
            alert('Mỗi lần nạp tối đa 100 ảnh để xử lý ổn định.');
            return;
        }

        const speciesLabel = classSelect ? classSelect.value : 'Cây xanh khác';
        let saved = 0;
        let vectorized = 0;
        const uploadFailures = [];
        const vectorFailures = [];
        if (batchUploadButton) batchUploadButton.disabled = true;
        if (treeImagesInput) treeImagesInput.disabled = true;

        try {
            for (let index = 0; index < files.length; index++) {
                const file = files[index];
                if (batchUploadStatus) {
                    batchUploadStatus.textContent =
                        'Đang nạp ảnh ' + (index + 1) + '/' + files.length + ': ' + file.name;
                }
                try {
                    const image = await compressReferenceImage(file);
                    const response = await fetch(
                        API_BASE + '/api/ai/trees/' + treeId + '/images',
                        {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ image: image, species_label: speciesLabel })
                        }
                    );
                    const data = await response.json().catch(() => ({
                        error: 'Máy chủ trả lỗi HTTP ' + response.status
                    }));
                    if (!response.ok) throw new Error(data.error || ('Lỗi ở ảnh ' + file.name));

                    saved++;
                    if (data.vectorized) vectorized++;
                    else if (data.vector_error) vectorFailures.push(file.name + ': ' + data.vector_error);

                    const marker = treeMarkersMap.get(treeId);
                    if (marker) {
                        marker.treeProperties = {
                            ...marker.treeProperties,
                            image_url: null,
                            reference_image_count: data.reference_image_count,
                            has_vector: Boolean(data.has_vector || marker.treeProperties?.has_vector),
                            embedding_dim: data.tree?.embedding_dim || marker.treeProperties?.embedding_dim,
                            embedding_model: data.tree?.embedding_model || marker.treeProperties?.embedding_model
                        };
                        const latlng = marker.getLatLng();
                        const neighbors = highlightTreeAndFindNeighbors(treeId, latlng);
                        marker.setPopupContent(renderTreePopupContent(marker.treeProperties, latlng, neighbors));
                    }
                } catch (error) {
                    uploadFailures.push(file.name + ': ' + (error.message || 'Lỗi upload'));
                }
            }

            let datasetNote = '';
            if (saved > 0) {
                try {
                    const buildResponse = await fetch(API_BASE + '/api/ai/dataset/build', { method: 'POST' });
                    const buildData = await buildResponse.json();
                    if (!buildResponse.ok) throw new Error(buildData.error || 'Lỗi xuất dataset');
                    datasetNote = ' Bộ dữ liệu đã cập nhật: ' + buildData.total_images + ' ảnh.';
                } catch (error) {
                    datasetNote = ' Chưa cập nhật được bộ dữ liệu: ' + error.message;
                }
            }

            let message = 'Đã xử lý ' + saved + '/' + files.length +
                ' ảnh nguồn riêng cho cây #' + treeId + '; đã mã hóa ' + vectorized + '/' + saved +
                ' vector gắn vào dữ liệu bản đồ.' + datasetNote;
            if (uploadFailures.length) {
                message += ' Ảnh lỗi: ' + uploadFailures.slice(0, 4).join(' | ') +
                    (uploadFailures.length > 4 ? ' | ...' : '');
            }
            if (vectorFailures.length) {
                message += ' Ảnh đã lưu nhưng chưa có vector: ' + vectorFailures.slice(0, 3).join(' | ') +
                    (vectorFailures.length > 3 ? ' | ...' : '');
            }
            if (batchUploadStatus) batchUploadStatus.textContent = message;
            updateStatusBar((uploadFailures.length ? '⚠️ ' : '✅ ') + message);
            if (treeImagesCount) treeImagesCount.textContent = 'Đã lưu ' + saved + '/' + files.length + ' ảnh';
            await window.refreshSavedTreeImages(treeId);
            refreshAiStatus();

            const autoTrainAfterUpload = document.getElementById('ai-auto-train-after-upload');
            if (autoTrainAfterUpload && autoTrainAfterUpload.checked && saved > 0) {
                window.switchAiTab('pipeline');
                window.startAutoTrainPipeline();
            }
        } catch (error) {
            if (batchUploadStatus) {
                batchUploadStatus.textContent = 'Không hoàn tất được lượt nạp ảnh: ' + error.message;
            }
            updateStatusBar('⚠️ Nạp ảnh cây bị gián đoạn: ' + error.message);
            refreshAiStatus();
        } finally {
            if (batchUploadButton) batchUploadButton.disabled = false;
            if (treeImagesInput) treeImagesInput.disabled = false;
        }
    };

    window.saveAiYoloAnnotation = async function() {
        const treeId = treeSelect && treeSelect.value ? parseInt(treeSelect.value, 10) : null;
        const speciesLabel = classSelect ? classSelect.value : 'Cây xanh khác';
        if (!loadedImageDataUrl && !loadedImageServerPath) {
            alert('Vui lòng chọn ảnh cây trước khi lưu nhãn YOLO!');
            return;
        }
        try {
            updateStatusBar('Đang lưu nhãn YOLO...');
            const res = await fetch(`${API_BASE}/api/ai/annotations`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    tree_id: treeId,
                    species_label: speciesLabel,
                    image: loadedImageDataUrl,
                    image_path: loadedImageServerPath,
                    boxes: drawnBoxes
                })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Lỗi lưu nhãn');

            alert(`✅ ${data.message}\nFile nhãn: ${data.yolo_file}`);
            updateStatusBar(`✅ Đã lưu nhãn YOLO (${data.yolo_file})`);
            refreshAiStatus();
        } catch (err) {
            alert('❌ Không thể lưu nhãn YOLO: ' + err.message);
        }
    };

    window.encodeSelectedTreeVector = async function() {
        const treeId = treeSelect && treeSelect.value ? parseInt(treeSelect.value, 10) : null;
        if (!treeId) {
            alert('Vui lòng chọn đúng cây trên bản đồ để mã hóa và gắn vector!');
            return;
        }
        try {
            updateStatusBar(`Đang mã hóa ONNX & gắn vector vào cây #${treeId}...`);
            const res = await fetch(`${API_BASE}/api/ai/trees/${treeId}/vector`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image_path: loadedImageServerPath || undefined })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Lỗi mã hóa ONNX');

            const marker = treeMarkersMap.get(treeId);
            if (marker) {
                marker.treeProperties = {
                    ...marker.treeProperties,
                    has_vector: true,
                    embedding_dim: data.results?.[0]?.dim || data.tree?.embedding_dim
                };
                const latlng = marker.getLatLng();
                const neighbors = highlightTreeAndFindNeighbors(treeId, latlng);
                marker.setPopupContent(renderTreePopupContent(marker.treeProperties, latlng, neighbors));
            }
            alert(`✅ Đã gắn vector đặc trưng vào cây #${treeId} trên bản đồ số!`);
            refreshAiStatus();
        } catch (err) {
            alert('⚠️ Chưa mã hóa được bằng ONNX: ' + err.message);
        }
    };

    let trainPollTimer = null;

    function renderTrainPipelineJob(job) {
        const btn = document.getElementById('ai-btn-auto-train');
        const badge = document.getElementById('ai-train-stage-badge');
        const logBox = document.getElementById('ai-train-log-box');
        const stageLabels = {
            idle: 'Sẵn sàng',
            dataset: '1/4 Xuất Dataset...',
            train: '2/4 Đang train YOLO (.pt)...',
            export: '3/4 Xuất ONNX...',
            encode: '4/4 Mã hóa vector...',
            done: 'Hoàn tất ✅',
            error: 'Lỗi ❌'
        };

        if (badge) {
            badge.textContent = `${stageLabels[job.stage] || job.stage}${job.elapsed_seconds ? ` (${job.elapsed_seconds}s)` : ''}`;
            badge.className = 'ai-train-badge' + (job.running ? ' running' : (job.stage === 'done' ? ' done' : (job.stage === 'error' ? ' error' : '')));
        }
        if (btn) {
            btn.disabled = Boolean(job.running);
            btn.textContent = job.running ? '⏳ Đang chạy Auto-Train YOLO...' : '🚀 Chạy Auto-Train YOLO & ONNX';
        }
        if (logBox && Array.isArray(job.logs) && job.logs.length > 0) {
            logBox.style.display = 'block';
            logBox.textContent = job.logs.join('\n');
            logBox.scrollTop = logBox.scrollHeight;
        }
    }

    async function refreshTrainPipelineStatus() {
        try {
            const res = await fetch(`${API_BASE}/api/ai/train-pipeline/status`);
            if (!res.ok) return;
            const job = await res.json();
            renderTrainPipelineJob(job);

            if (job.running) {
                if (!trainPollTimer) {
                    trainPollTimer = setInterval(refreshTrainPipelineStatus, 1500);
                }
            } else if (trainPollTimer) {
                clearInterval(trainPollTimer);
                trainPollTimer = null;
                refreshAiStatus();
                if (job.stage === 'done') {
                    updateStatusBar('✅ Đã tự động train YOLO, xuất ONNX và mã hóa lại toàn bộ vector cây!');
                } else if (job.stage === 'error') {
                    updateStatusBar('⚠️ Auto-Train YOLO gặp lỗi: ' + (job.error || ''));
                }
            }
        } catch (_) {}
    }

    window.startAutoTrainPipeline = async function() {
        const epochsEl = document.getElementById('ai-train-epochs');
        const baseModelEl = document.getElementById('ai-train-base-model');
        const logEl = document.getElementById('ai-pipeline-log');
        const epochs = epochsEl ? (parseInt(epochsEl.value, 10) || 30) : 30;
        const baseModel = baseModelEl ? baseModelEl.value : 'yolo11n.pt';

        try {
            if (logEl) logEl.textContent = '🚀 Đang khởi động pipeline tự động Train YOLO -> ONNX -> Vector...';
            const res = await fetch(`${API_BASE}/api/ai/train-pipeline`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ epochs, base_model: baseModel })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Không khởi động được tiến trình train');
            if (data.job) renderTrainPipelineJob(data.job);
            if (!trainPollTimer) {
                trainPollTimer = setInterval(refreshTrainPipelineStatus, 1500);
            }
        } catch (err) {
            if (logEl) logEl.textContent = `❌ ${err.message}`;
        }
    };

    window.buildYoloDataset = async function() {
        const logEl = document.getElementById('ai-pipeline-log');
        try {
            const res = await fetch(`${API_BASE}/api/ai/dataset/build`, { method: 'POST' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Lỗi xuất dataset');
            if (logEl) {
                logEl.textContent = `✅ Đã xuất Dataset YOLO: ${data.total_images} ảnh (Train: ${data.train_count}, Val: ${data.val_count}) -> ${data.data_yaml}`;
            }
            refreshAiStatus();
        } catch (err) {
            if (logEl) logEl.textContent = `❌ Lỗi: ${err.message}`;
        }
    };

    window.exportLightVectorEncoder = async function() {
        const logEl = document.getElementById('ai-pipeline-log');
        try {
            if (logEl) logEl.textContent = '⏳ Đang tạo encoder vector nhẹ trên CPU...';
            const response = await fetch(`${API_BASE}/api/ai/export-light-encoder`, { method: 'POST' });
            const data = await response.json().catch(() => ({ error: 'Máy chủ trả phản hồi không hợp lệ' }));
            if (!response.ok) throw new Error(data.error || 'Không tạo được encoder vector');
            if (logEl) logEl.textContent = data.detector_enabled
                ? `✅ Encoder sẵn sàng: ${data.embedding_dim} chiều (${data.model_name}); YOLO sẽ cắt vùng cây trước khi mã hóa.`
                : `✅ Đã tạo encoder ${data.embedding_dim} chiều; hiện có thể mã hóa toàn ảnh. Thêm YOLO ONNX để tự cắt cây và lọc ảnh không có cây.`;
            updateStatusBar(data.detector_enabled
                ? `✅ Đã tạo encoder vector ${data.embedding_dim}D và bật YOLO phát hiện cây`
                : `✅ Đã tạo encoder vector ${data.embedding_dim}D; đang dùng chế độ so vector toàn ảnh`);
            refreshAiStatus();
        } catch (error) {
            if (logEl) logEl.textContent = `❌ Không tạo được encoder: ${error.message}`;
        }
    };

    window.encodeAllTreesVector = async function() {
        const logEl = document.getElementById('ai-pipeline-log');
        try {
            if (logEl) logEl.textContent = '⏳ Đang chạy ONNX để mã hóa toàn bộ ảnh cây sang vector...';
            const res = await fetch(`${API_BASE}/api/ai/encode-all`, { method: 'POST' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Lỗi mã hóa vector');

            if (Array.isArray(data.results)) {
                data.results.forEach((r) => {
                    const marker = treeMarkersMap.get(r.tree_id);
                    if (marker) {
                        marker.treeProperties = {
                            ...marker.treeProperties,
                            has_vector: true,
                            embedding_dim: r.dim,
                            embedding_model: data.model_name
                        };
                    }
                });
            }
            if (logEl) {
                logEl.textContent = data.encoded_count
                    ? `✅ Đã mã hóa ${data.encoded_count} ảnh cây bằng ONNX và gắn vector vào đúng cây trên bản đồ!`
                    : '⚠️ Chưa mã hóa được ảnh nào. Kiểm tra danh sách ảnh tham chiếu, encoder ONNX và kết nối cơ sở dữ liệu.';
            }
            refreshAiStatus();
        } catch (err) {
            if (logEl) logEl.textContent = `⚠️ ${err.message}`;
        }
    };

    window.handleAiRecognizeFile = function(e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const selectedMode = nextRecognizeMode;
        nextRecognizeMode = 'single';
        const outEl = document.getElementById('ai-recognize-results');
        const previewWrap = document.getElementById('ai-recognize-preview-wrap');
        const infoEl = document.getElementById('ai-recognize-image-info');
        const frameEl = document.getElementById('ai-recognize-image-frame');
        const reader = new FileReader();
        reader.onload = (evt) => {
            recognizeImageBase64 = evt.target.result;
            const prev = document.getElementById('ai-recognize-preview');
            if (prev) prev.src = recognizeImageBase64;
            if (previewWrap) previewWrap.style.display = 'inline-block';
            if (infoEl) infoEl.style.display = 'none';
            if (frameEl) frameEl.style.display = 'none';
            if (outEl) outEl.innerHTML = '';
            if (recognizePanoramaButton) recognizePanoramaButton.style.display = 'none';
            if (selectedMode === 'panorama') window.runAiRecognizeTree('panorama');
        };
        reader.onerror = () => {
            recognizeImageBase64 = null;
            if (outEl) outEl.innerHTML = '<div class="ai-camera-status warning">Không đọc được tệp ảnh đã chọn.</div>';
        };
        reader.readAsDataURL(file);
    };

    window.choosePanoramaRecognitionImage = function() {
        const input = document.getElementById('ai-recognize-file');
        if (!input) return;
        nextRecognizeMode = 'panorama';
        input.value = '';
        input.oncancel = () => { nextRecognizeMode = 'single'; };
        input.click();
    };

    function showStaticRecognitionOverlay(data) {
        const infoEl = document.getElementById('ai-recognize-image-info');
        const frameEl = document.getElementById('ai-recognize-image-frame');
        if (!infoEl) return;
        const matches = Array.isArray(data.matches) ? data.matches : [];
        const top = matches[0];

        if (data.needs_tree_detector || data.no_tree_detected) {
            if (frameEl) frameEl.style.display = 'none';
            infoEl.className = 'ai-recognize-image-info warning';
            infoEl.innerHTML = `<b>Chưa xác nhận được ảnh có cây.</b><br>${escapeHtml(data.prompt || 'Cần phát hiện cây trước khi so vector.')}`;
            infoEl.style.display = 'block';
            return;
        }

        if (data.mode === 'panorama') {
            if (frameEl) frameEl.style.display = 'none';
            const target = data.detections?.find((item) => item.role === 'target') || data.detections?.[0];
            const targetMatch = target?.match || target?.matches?.[0];
            const regionNote = data.used_region_fallback
                ? '<br>Chưa có YOLO: ảnh được chia thành 3 dải, cây mục tiêu được lấy ở dải giữa.'
                : '';
            if (data.ambiguous_panorama || data.needs_three_trees || !targetMatch) {
                infoEl.className = 'ai-recognize-image-info warning';
                infoEl.innerHTML = `<b>Chưa đủ tin cậy để xác nhận cây.</b><br>${escapeHtml(data.prompt || 'Hãy chụp lại toàn cảnh rõ ít nhất 3 cây.')}${regionNote}`;
            } else {
                infoEl.className = 'ai-recognize-image-info success';
                infoEl.innerHTML = `<b>${escapeHtml(targetMatch.code ? `[${targetMatch.code}] ` : '')}${escapeHtml(targetMatch.name || `Cây #${targetMatch.id}`)}</b>` +
                    ` · ${escapeHtml(targetMatch.species || 'Chưa rõ')}<br>Tọa độ: ${escapeHtml(formatCoordinate(targetMatch))}` +
                    ` · Điểm nhóm ${escapeHtml(data.group_score_percent ?? 0)}%${regionNote}`;
            }
            infoEl.style.display = 'block';
            return;
        }

        if (data.needs_wide_view) {
            if (frameEl) frameEl.style.display = 'none';
            infoEl.className = 'ai-recognize-image-info warning';
            const headline = data.multiple_candidates_above_threshold
                ? `Có ${escapeHtml(data.above_threshold_count || 2)} cây cùng đạt ngưỡng cao.`
                : (data.in_uncertain_band
                    ? `Ứng viên đạt ${escapeHtml(top?.similarity_percent ?? top?.confidence_percent ?? 0)}% (trong khoảng 80%–90%, chưa hơn 90%).`
                    : 'Chưa xác nhận cây này.');
            infoEl.innerHTML = `<b>${headline}</b><br>${escapeHtml(data.prompt || 'Hãy chụp toàn cảnh 3 cây liền kề để AI chọn nhóm cao nhất.')}`;
            infoEl.style.display = 'block';
            return;
        }

        if (data.detection?.bbox && frameEl) {
            const bbox = data.detection.bbox;
            frameEl.style.left = `${Math.max(0, bbox.x * 100)}%`;
            frameEl.style.top = `${Math.max(0, bbox.y * 100)}%`;
            frameEl.style.width = `${Math.min(100, bbox.width * 100)}%`;
            frameEl.style.height = `${Math.min(100, bbox.height * 100)}%`;
            frameEl.style.display = 'block';
        } else if (frameEl) {
            frameEl.style.display = 'none';
        }

        if (!top) {
            infoEl.className = 'ai-recognize-image-info warning';
            infoEl.innerHTML = `<b>Chưa tìm thấy cây đã mã hóa.</b><br>${escapeHtml(data.prompt || 'Nạp ảnh tham chiếu và tạo vector cho cây trên bản đồ trước.')}`;
            infoEl.style.display = 'block';
            return;
        }

        const similarity = top.similarity_percent ?? top.confidence_percent ?? 0;
        const warning = Boolean(data.needs_wide_view);
        infoEl.className = `ai-recognize-image-info ${warning ? 'warning' : 'success'}`;
        infoEl.innerHTML = `<b>${escapeHtml(top.code ? `[${top.code}] ` : '')}${escapeHtml(top.name || `Cây #${top.id}`)}</b>` +
            ` · ${escapeHtml(top.species || 'Chưa rõ')}<br>Tọa độ: ${escapeHtml(formatCoordinate(top))}` +
            ` · ${escapeHtml(similarity)}% tương đồng` +
            (warning ? '<br>Có nhiều ứng viên gần giống. Hãy chụp toàn cảnh 3 cây.' : '');
        infoEl.style.display = 'block';
    }

    window.runAiRecognizeTree = async function(mode = 'single') {
        const outEl = document.getElementById('ai-recognize-results');
        const button = document.getElementById('ai-recognize-submit');
        if (!recognizeImageBase64) {
            alert('Vui lòng chọn hoặc chụp ảnh 1 cái cây để nhận diện!');
            return;
        }
        if (recognizeRequestBusy) return;
        recognizeRequestBusy = true;
        if (button) {
            button.disabled = true;
            button.textContent = '⏳ Đang nhận diện...';
        }
        try {
            if (outEl) outEl.innerHTML = '<div class="ai-camera-status">Đang mã hóa ảnh và đối chiếu vector cây...</div>';
            const res = await fetch(`${API_BASE}/api/ai/recognize`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image: recognizeImageBase64, top_k: 5, mode })
            });
            const data = await res.json().catch(() => ({ error: 'Máy chủ trả phản hồi không hợp lệ' }));
            if (!res.ok) throw new Error(data.error || 'Lỗi nhận diện');
            if (data.success === false) throw new Error(data.error || 'AI không hoàn tất nhận diện ảnh');

            showStaticRecognitionOverlay(data);

            if (recognizePanoramaButton) {
                recognizePanoramaButton.style.display = !data.needs_tree_detector && !data.needs_vectors &&
                    (data.needs_wide_view || data.needs_three_trees || data.ambiguous_panorama)
                    ? 'inline-block'
                    : 'none';
            }

            if (data.mode === 'panorama') {
                const detections = Array.isArray(data.detections) ? data.detections : [];
                if (data.needs_tree_detector || data.needs_three_trees || !detections.length) {
                    outEl.innerHTML = `<div class="ai-camera-status warning">${escapeHtml(data.prompt || 'Chưa nhận diện đủ 3 cây.')}</div>`;
                    return;
                }
                const titleFor = (item, index) => {
                    const isTarget = item.role === 'target' || index === 0;
                    return data.ambiguous_panorama
                        ? (isTarget ? 'Ứng viên cây mục tiêu · chưa xác nhận' : `Ứng viên cây kề ${index} · chưa xác nhận`)
                        : (isTarget ? 'Cây mục tiêu' : `Cây kề ${index}`);
                };
                const promptHtml = data.ambiguous_panorama
                    ? `<div class="ai-camera-status warning">${escapeHtml(data.prompt || 'Chưa tìm được nhóm 3 cây liền kề trên bản đồ.')}</div>`
                    : `<div class="ai-camera-status">✅ Đã chọn nhóm 3 cây liền kề cao nhất (Điểm nhóm: <b>${escapeHtml(data.group_score_percent ?? 0)}%</b>${data.assignment_margin != null ? `, hơn nhóm thứ 2 là ${(data.assignment_margin * 100).toFixed(1)}%` : ''}).</div>`;
                outEl.innerHTML = promptHtml + detections.map((item, index) =>
                    buildCameraMatchCard(item.match || item.matches?.[0], titleFor(item, index), !data.ambiguous_panorama)
                ).join('');
                return;
            }

            if (!data.matches || data.matches.length === 0) {
                if (recognizePanoramaButton && data.needs_tree_detector) recognizePanoramaButton.style.display = 'none';
                outEl.innerHTML = `<div class="ai-camera-status warning">${escapeHtml(data.prompt || 'Chưa có cây nào trên bản đồ được gắn vector cùng chiều để đối chiếu.')}</div>`;
                return;
            }

            if (data.needs_wide_view) {
                const candidateList = Array.isArray(data.above_threshold_matches) && data.above_threshold_matches.length
                    ? data.above_threshold_matches
                    : data.matches.slice(0, 1);
                const tiedListHtml = candidateList.length
                    ? `<div style="margin-top:6px; font-size:12px;">Ứng viên gợi ý: ${candidateList.map((item) => `<b>${escapeHtml(item.code ? `[${item.code}] ` : '')}${escapeHtml(item.name || `#${item.id}`)}</b> (${escapeHtml(item.similarity_percent ?? item.confidence_percent ?? 0)}%)`).join(', ')}</div>`
                    : '';
                outEl.innerHTML = `<div class="ai-camera-status warning">${escapeHtml(data.prompt || 'Hãy quay 3 cây liền kề để AI chọn nhóm cao nhất.')}${tiedListHtml}</div>`;
                return;
            }

            const detHtml = data.detection
                ? `<div style="margin-bottom:8px; font-size:12px; color:#15803d;">🎯 YOLO ONNX phát hiện: <b>${escapeHtml(data.detection.species_label)}</b> (${(data.detection.confidence * 100).toFixed(1)}%)</div>`
                : '';
            outEl.innerHTML = detHtml + buildCameraMatchCard(data.matches[0], 'Cây khớp > 90% (duy nhất)');
        } catch (err) {
            const infoEl = document.getElementById('ai-recognize-image-info');
            if (infoEl) {
                infoEl.className = 'ai-recognize-image-info error';
                infoEl.textContent = 'Nhận diện lỗi: ' + err.message;
                infoEl.style.display = 'block';
            }
            if (outEl) outEl.innerHTML = `<div class="ai-camera-status warning">⚠️ ${escapeHtml(err.message)}</div>`;
        } finally {
            recognizeRequestBusy = false;
            if (button) {
                button.disabled = false;
                button.textContent = '🔍 Nhận diện ảnh';
            }
        }
    };

    window.focusRecognizedTree = function(treeId) {
        const marker = treeMarkersMap.get(treeId);
        if (!marker) return;
        window.closeAiModal();
        if (marker._speciesLayer && !map.hasLayer(marker._speciesLayer)) {
            map.addLayer(marker._speciesLayer);
        }
        map.setView(marker.getLatLng(), 19.5);
        marker.openPopup();
    };

    if (cameraStartButton) cameraStartButton.addEventListener('click', startAiCamera);
    if (videoFileInput) videoFileInput.addEventListener('change', handleVideoFileTest);
    if (cameraSwitchButton) cameraSwitchButton.addEventListener('click', switchAiCamera);
    if (cameraFlipButton) cameraFlipButton.addEventListener('click', toggleFlipCamera);
    if (cameraStopButton) cameraStopButton.addEventListener('click', stopAiCamera);
    if (scanModeSelect) scanModeSelect.addEventListener('change', async () => {
        if (!hasActiveVideoSource()) return;
        await scanCameraFrame(getSelectedScanMode());
        startContinuousScanLoop();
    });
    if (scanContinuousCheckbox) scanContinuousCheckbox.addEventListener('change', () => {
        if (isContinuousScanEnabled()) {
            startContinuousScanLoop();
        } else {
            pauseCameraScan();
        }
    });
    if (cameraVideo) {
        cameraVideo.addEventListener('play', () => {
            if (isVideoFileActive) startContinuousScanLoop();
        });
        cameraVideo.addEventListener('pause', () => {
            if (isVideoFileActive) pauseCameraScan();
        });
        cameraVideo.addEventListener('ended', () => {
            if (isVideoFileActive) {
                pauseCameraScan();
                setCameraStatus('Video test đã phát xong. Bạn có thể tua lại đoạn bất kỳ hoặc nhấn phát lại để quét tiếp.');
            }
        });
        cameraVideo.addEventListener('seeked', () => {
            if (isVideoFileActive && cameraVideo.paused && !cameraRequestBusy) {
                scanCameraFrame(getSelectedScanMode());
            }
        });
    }
    if (cameraPanoramaButton) cameraPanoramaButton.addEventListener('click', async () => {
        if (!hasActiveVideoSource()) {
            setCameraStatus('Hãy bật camera hoặc chọn video quay sẵn trước khi quét toàn cảnh.', 'warning');
            return;
        }
        pauseCameraScan();
        cameraMode = 'panorama';
        if (cameraResults) cameraResults.innerHTML = '';
        setCameraStatus('Đang chụp khung hình hiện tại để quét nhóm 3 cây liền kề...');
        await scanCameraFrame('panorama');
        if (isContinuousScanEnabled() && getSelectedScanMode() === 'panorama') {
            startContinuousScanLoop();
        }
    });
}
