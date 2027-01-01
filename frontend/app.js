(function () {
  'use strict';

  const VW = 1280;
  const VH = 720;
  const STORAGE_KEY = 'reality_os_spatial_memory_v2';
  const BACKEND_URL_KEY = 'reality_os_backend_url';

  const SPATIAL_ZONES = [
    { zone_id: 1, zone_name: 'Desk-Left',   x_min: 40,  y_min: 300, x_max: 540,  y_max: 700 },
    { zone_id: 2, zone_name: 'Desk-Center', x_min: 541, y_min: 300, x_max: 775,  y_max: 700 },
    { zone_id: 3, zone_name: 'Desk-Right',  x_min: 776, y_min: 300, x_max: 995,  y_max: 700 },
    { zone_id: 4, zone_name: 'Side-Table',  x_min: 996, y_min: 300, x_max: 1260, y_max: 700 },
    { zone_id: 5, zone_name: 'Bookshelf',   x_min: 40,  y_min: 20,  x_max: 1260, y_max: 299 }
  ];

  const SYNONYM_MAP = {
    phone: 'Smartphone', smartphone: 'Smartphone', mobile: 'Smartphone', cell: 'Smartphone',
    laptop: 'Laptop', macbook: 'Laptop', computer: 'Laptop', pc: 'Laptop',
    notebook: 'Notebook', book: 'Notebook', diary: 'Notebook',
    bottle: 'Water Bottle', water: 'Water Bottle', flask: 'Water Bottle',
    keys: 'Keys', key: 'Keys', keychain: 'Keys',
    mug: 'Coffee Mug', cup: 'Coffee Mug', coffee: 'Coffee Mug'
  };

  const INITIAL_SIM_ITEMS = [
    { id: 'ID-01', label: 'Laptop',       x: 145, y: 245, w: 200, h: 180, conf: 0.95, visible: true },
    { id: 'ID-02', label: 'Notebook',     x: 348, y: 412, w: 150, h: 120, conf: 0.92, visible: true },
    { id: 'ID-03', label: 'Water Bottle', x: 653, y: 217, w: 60,  h: 200, conf: 0.94, visible: true },
    { id: 'ID-04', label: 'Keys',         x: 635, y: 479, w: 80,  h: 60,  conf: 0.88, visible: true },
    { id: 'ID-05', label: 'Coffee Mug',   x: 849, y: 446, w: 80,  h: 100, conf: 0.93, visible: true },
    { id: 'ID-06', label: 'Smartphone',   x: 1071,y: 513, w: 96,  h: 100, conf: 0.91, visible: true }
  ];

  const state = {
    apiBase: '',
    backendOnline: false,
    activeTab: 'dashboard',
    mode: 'simulator',
    playing: true,
    frameIdx: 0,
    fps: 15.0,
    lastFrameTime: performance.now(),
    lastSyncTime: 0,
    highlightLabel: null,
    highlightUntil: 0,
    simItems: JSON.parse(JSON.stringify(INITIAL_SIM_ITEMS)),
    manualPhoneOverride: null,
    draggingId: null,
    dragOffset: { x: 0, y: 0 },
    db: { objects: {}, history: [], queryLogs: [], zones: SPATIAL_ZONES },
    trails: {},
    cameraStream: null,
    facingMode: 'environment',
    cocoModel: null,
    cocoLoading: false,
    uploadedMedia: null,
    uploadedType: null,
    logs: []
  };

  const hudCanvas = document.getElementById('hud-canvas');
  const hudCtx = hudCanvas.getContext('2d');
  const fullCanvas = document.getElementById('fullhud-canvas');
  const fullCtx = fullCanvas.getContext('2d');
  const videoEl = document.getElementById('video-feed');

  hudCanvas.width = VW;
  hudCanvas.height = VH;
  fullCanvas.width = VW;
  fullCanvas.height = VH;

  function logMsg(msg) {
    const ts = new Date().toLocaleTimeString('en-US', { hour12: false });
    state.logs.push(`[${ts}] ${msg}`);
    if (state.logs.length > 200) state.logs.shift();
    const pre = document.getElementById('exec-log-pre');
    if (pre) {
      pre.textContent = state.logs.join('\n');
      pre.scrollTop = pre.scrollHeight;
    }
  }

  function showToast(msg) {
    const toast = document.getElementById('toast');
    document.getElementById('toast-msg').textContent = msg;
    toast.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toast.classList.add('hidden'), 3200);
  }

  document.getElementById('toast-close').addEventListener('click', () => {
    document.getElementById('toast').classList.add('hidden');
  });

  function apiUrl(path) {
    const base = (state.apiBase || '').replace(/\/+$/, '');
    return `${base}${path}`;
  }

  async function checkBackend() {
    const pill = document.getElementById('btn-backend-pill');
    const qBadge = document.getElementById('query-engine-badge');
    try {
      const resp = await fetch(apiUrl('/api/health'), { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      state.backendOnline = true;
      pill.textContent = `SQLITE LIVE (${data.database || 'spatial_memory.db'})`;
      pill.className = 'px-2 py-1 rounded-md text-[10px] sm:text-xs font-mono-hud bg-emerald-500/15 text-emerald-300 border border-emerald-500/40';
      qBadge.textContent = 'SQLITE /api/query (LIVE)';
      qBadge.className = 'text-[10px] font-mono-hud text-emerald-400';
      logMsg(`[BACKEND] Connected to ${data.engine} (${data.database})`);
      await fetchBackendTables();
    } catch (_) {
      state.backendOnline = false;
      pill.textContent = 'OFFLINE MODE (SET SERVER)';
      pill.className = 'px-2 py-1 rounded-md text-[10px] sm:text-xs font-mono-hud bg-amber-500/15 text-amber-300 border border-amber-500/40';
      qBadge.textContent = 'LOCAL MEMORY FALLBACK';
      qBadge.className = 'text-[10px] font-mono-hud text-amber-400';
      logMsg('[BACKEND] Running in local offline mode. Click the DB pill to connect a FastAPI server.');
    }
  }

  async function fetchBackendTables() {
    if (!state.backendOnline) return;
    try {
      const [oRes, hRes, zRes, lRes] = await Promise.all([
        fetch(apiUrl('/api/objects')),
        fetch(apiUrl('/api/history?limit=40')),
        fetch(apiUrl('/api/zones')),
        fetch(apiUrl('/api/logs?limit=30'))
      ]);
      const [oData, hData, zData, lData] = await Promise.all([
        oRes.json(), hRes.json(), zRes.json(), lRes.json()
      ]);
      state.db.objects = {};
      for (const obj of (oData.objects || [])) {
        state.db.objects[obj.track_id] = {
          ...obj,
          conf: obj.confidence ?? obj.conf ?? 0.9
        };
      }
      state.db.history = (hData.history || []).map(h => ({
        frame_idx: h.frame_idx,
        track_id: h.track_id,
        label: h.label,
        cx: h.centroid_x,
        cy: h.centroid_y,
        zone_name: h.zone_name
      }));
      if (zData.zones && zData.zones.length) state.db.zones = zData.zones;
      state.db.queryLogs = lData.query_logs || [];
      renderUIStats();
      renderMemoryTables();
    } catch (err) {
      logMsg(`[SYNC WARN] Could not refresh SQLite tables: ${err.message}`);
    }
  }

  async function syncFrameToBackend(detections, frameIdx) {
    if (!state.backendOnline) return;
    const now = performance.now();
    if (now - state.lastSyncTime < 450) return;
    state.lastSyncTime = now;
    try {
      const resp = await fetch(apiUrl('/api/frame/sync'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          frame_idx: frameIdx,
          detections: detections.map(d => ({
            id: d.id || null,
            label: d.label,
            x: d.x,
            y: d.y,
            w: d.w,
            h: d.h,
            conf: d.conf ?? 0.9
          }))
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.objects) {
          state.db.objects = {};
          for (const obj of data.objects) {
            state.db.objects[obj.track_id] = {
              ...obj,
              conf: obj.confidence ?? 0.9
            };
          }
        }
      }
    } catch (_) { /* keep local state running smoothly */ }
  }

  function saveLocalDB() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        objects: state.db.objects,
        history: state.db.history.slice(-100),
        queryLogs: state.db.queryLogs.slice(0, 30)
      }));
    } catch (_) {}
  }

  function loadLocalDB() {
    try {
      const savedUrl = localStorage.getItem(BACKEND_URL_KEY);
      if (savedUrl) state.apiBase = savedUrl;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.objects) {
          state.db.objects = parsed.objects;
          state.db.history = parsed.history || [];
          state.db.queryLogs = parsed.queryLogs || [];
        }
      }
    } catch (_) {}
  }

  function mapZone(cx, cy) {
    for (const z of state.db.zones) {
      if (cx >= z.x_min && cx <= z.x_max && cy >= z.y_min && cy <= z.y_max) {
        return z.zone_name;
      }
    }
    return 'Desk-Center';
  }

  function updateLocalMemory(detections, frameIdx) {
    const matched = new Set();
    for (const det of detections) {
      const cx = Math.round(det.x + det.w / 2);
      const cy = Math.round(det.y + det.h / 2);
      const zone = mapZone(cx, cy);
      let trackId = det.id || null;
      if (!trackId) {
        let bestDist = 95;
        for (const [tid, rec] of Object.entries(state.db.objects)) {
          if (rec.label === det.label && !matched.has(tid)) {
            const d = Math.hypot(cx - rec.last_x, cy - rec.last_y);
            if (d < bestDist) { bestDist = d; trackId = tid; }
          }
        }
        if (!trackId) {
          for (const [tid, rec] of Object.entries(state.db.objects)) {
            if (rec.label === det.label && !matched.has(tid)) { trackId = tid; break; }
          }
        }
        if (!trackId) {
          trackId = 'ID-' + String(Object.keys(state.db.objects).length + 1).padStart(2, '0');
        }
      }
      matched.add(trackId);
      state.db.objects[trackId] = {
        track_id: trackId,
        label: det.label,
        last_x: cx,
        last_y: cy,
        bbox_x: Math.round(det.x),
        bbox_y: Math.round(det.y),
        bbox_w: Math.round(det.w),
        bbox_h: Math.round(det.h),
        zone_name: zone,
        conf: det.conf ?? 0.9,
        last_frame: frameIdx,
        status: 'ACTIVE'
      };
      if (!state.trails[trackId]) state.trails[trackId] = [];
      state.trails[trackId].push({ x: cx, y: cy });
      if (state.trails[trackId].length > 35) state.trails[trackId].shift();
      if (frameIdx % 5 === 0) {
        state.db.history.unshift({ frame_idx: frameIdx, track_id: trackId, label: det.label, cx, cy, zone_name: zone });
        if (state.db.history.length > 200) state.db.history.pop();
      }
    }
    for (const [tid, rec] of Object.entries(state.db.objects)) {
      if (!matched.has(tid) && rec.status === 'ACTIVE') {
        rec.status = 'LAST_SEEN';
        logMsg(`[MEMORY] ${rec.label} (${tid}) -> LAST_SEEN at ${rec.zone_name} (${rec.last_x}, ${rec.last_y}) @ F${rec.last_frame}`);
      }
    }
    if (frameIdx % 10 === 0) saveLocalDB();
  }

  async function executeSpatialQuery(queryText) {
    if (state.backendOnline) {
      try {
        const resp = await fetch(apiUrl(`/api/query?q=${encodeURIComponent(queryText)}`));
        if (resp.ok) {
          const data = await resp.json();
          showQueryResult(queryText, data.response_text, data.latency_ms, data.matched_label);
          logMsg(`[SQLITE QUERY] "${queryText}" -> ${data.matched_label} (${data.latency_ms} ms)`);
          await fetchBackendTables();
          return;
        }
      } catch (_) {}
    }

    const t0 = performance.now();
    const cleaned = queryText.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    let targetLabel = null;
    for (const tok of tokens) {
      if (SYNONYM_MAP[tok]) { targetLabel = SYNONYM_MAP[tok]; break; }
    }
    const recs = Object.values(state.db.objects);
    const matched = targetLabel
      ? recs.find(r => r.label.toLowerCase() === targetLabel.toLowerCase())
      : recs.find(r => cleaned.includes(r.label.toLowerCase()));

    const latencyMs = Math.max(0.15, +(performance.now() - t0).toFixed(2));
    let responseText = `No spatial record found matching "${queryText}".`;
    if (matched) {
      const confPct = Math.round((matched.conf ?? 0.9) * 100);
      responseText = matched.status === 'ACTIVE'
        ? `${matched.label} (Track ${matched.track_id}) is currently ACTIVE in zone ${matched.zone_name} at (${matched.last_x}, ${matched.last_y}) on Frame ${matched.last_frame} (${confPct}% confidence).`
        : `${matched.label} (Track ${matched.track_id}) was last seen (now occluded/removed) in zone ${matched.zone_name} at (${matched.last_x}, ${matched.last_y}) on Frame ${matched.last_frame} (${confPct}% confidence).`;
    }
    state.db.queryLogs.unshift({
      query_text: queryText,
      matched_label: matched ? matched.label : 'NONE',
      response_text: responseText,
      latency_ms: latencyMs
    });
    saveLocalDB();
    showQueryResult(queryText, responseText, latencyMs, matched ? matched.label : null);
    renderMemoryTables();
  }

  function showQueryResult(queryText, responseText, latencyMs, matchedLabel) {
    const box = document.getElementById('query-result-box');
    box.classList.remove('hidden');
    document.getElementById('qr-title').textContent = `Query: "${queryText}"`;
    document.getElementById('qr-latency').textContent = `Latency: ${latencyMs} ms`;
    document.getElementById('qr-text').textContent = responseText;
    if (matchedLabel && matchedLabel !== 'NONE') {
      state.highlightLabel = matchedLabel;
      state.highlightUntil = performance.now() + 8000;
    }
  }

  function drawStudyRoomBackground(ctx) {
    const wallGrad = ctx.createLinearGradient(0, 0, 0, 340);
    wallGrad.addColorStop(0, '#182232');
    wallGrad.addColorStop(1, '#263449');
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, VW, 340);

    ctx.fillStyle = '#334863';
    ctx.fillRect(45, 25, 270, 220);
    const winGrad = ctx.createLinearGradient(55, 35, 305, 235);
    winGrad.addColorStop(0, '#7dd3fc');
    winGrad.addColorStop(1, '#bae6fd');
    ctx.fillStyle = winGrad;
    ctx.fillRect(58, 38, 244, 194);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 6;
    ctx.strokeRect(58, 38, 244, 194);
    ctx.beginPath();
    ctx.moveTo(180, 38); ctx.lineTo(180, 232);
    ctx.moveTo(58, 135); ctx.lineTo(302, 135);
    ctx.stroke();

    ctx.fillStyle = '#2d1e14';
    ctx.fillRect(880, 20, 370, 270);
    ctx.strokeStyle = '#4a3222';
    ctx.lineWidth = 4;
    ctx.strokeRect(880, 20, 370, 270);
    for (const sy of [105, 195]) {
      ctx.fillStyle = '#4a3222';
      ctx.fillRect(884, sy, 362, 10);
    }
    const bookColors = ['#0284c7', '#be123c', '#0f766e', '#b45309', '#4338ca', '#334155'];
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = bookColors[i % bookColors.length];
      ctx.fillRect(900 + i * 26, 42 + (i % 3) * 6, 20, 62 - (i % 3) * 6);
      ctx.fillRect(905 + i * 25, 132 + (i % 2) * 8, 18, 62 - (i % 2) * 8);
    }

    const deskGrad = ctx.createLinearGradient(0, 320, 0, VH);
    deskGrad.addColorStop(0, '#5c3c24');
    deskGrad.addColorStop(1, '#3b2414');
    ctx.fillStyle = deskGrad;
    ctx.fillRect(30, 320, 965, 390);
    ctx.strokeStyle = '#7c5334';
    ctx.lineWidth = 3;
    ctx.strokeRect(30, 320, 965, 390);

    ctx.fillStyle = '#111827';
    ctx.fillRect(110, 375, 430, 260);
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 2;
    ctx.strokeRect(110, 375, 430, 260);

    const sideGrad = ctx.createLinearGradient(996, 360, 1260, VH);
    sideGrad.addColorStop(0, '#4f331f');
    sideGrad.addColorStop(1, '#2f1c0f');
    ctx.fillStyle = sideGrad;
    ctx.fillRect(1006, 365, 250, 340);
    ctx.strokeStyle = '#6d472c';
    ctx.lineWidth = 3;
    ctx.strokeRect(1006, 365, 250, 340);
  }

  function drawSimItem(ctx, item) {
    const { x, y, w, h, label } = item;
    ctx.save();
    if (label === 'Laptop') {
      ctx.fillStyle = '#334155'; ctx.fillRect(x, y, w, h * 0.56);
      ctx.fillStyle = '#0f172a'; ctx.fillRect(x + 8, y + 8, w - 16, h * 0.56 - 16);
      ctx.fillStyle = '#475569'; ctx.fillRect(x - 6, y + h * 0.56, w + 12, h * 0.44);
      ctx.fillStyle = '#1e293b'; ctx.fillRect(x + 10, y + h * 0.62, w - 20, h * 0.24);
    } else if (label === 'Notebook') {
      ctx.fillStyle = '#14532d'; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#166534'; ctx.fillRect(x + 12, y + 6, w - 18, h - 12);
      ctx.fillStyle = '#e2e8f0'; ctx.fillRect(x + 28, y + 20, 60, 12);
    } else if (label === 'Water Bottle') {
      ctx.fillStyle = '#0369a1'; ctx.fillRect(x + 6, y + 24, w - 12, h - 24);
      ctx.fillStyle = '#0284c7'; ctx.fillRect(x + 10, y + 36, w - 20, h - 46);
      ctx.fillStyle = '#0f172a'; ctx.fillRect(x + 14, y, w - 28, 24);
    } else if (label === 'Keys') {
      ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(x + 22, y + 26, 14, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#94a3b8'; ctx.fillRect(x + 34, y + 22, 36, 9); ctx.fillRect(x + 26, y + 32, 32, 8);
    } else if (label === 'Coffee Mug') {
      ctx.fillStyle = '#9f1239'; ctx.fillRect(x, y + 14, w - 16, h - 14);
      ctx.strokeStyle = '#9f1239'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.arc(x + w - 16, y + h * 0.52, 16, -Math.PI / 2, Math.PI / 2); ctx.stroke();
      ctx.fillStyle = '#3e2723'; ctx.fillRect(x + 6, y + 18, w - 28, 12);
    } else if (label === 'Smartphone') {
      ctx.fillStyle = '#0f172a'; ctx.fillRect(x + 10, y, w - 20, h);
      ctx.strokeStyle = '#475569'; ctx.lineWidth = 3; ctx.strokeRect(x + 10, y, w - 20, h);
      ctx.fillStyle = '#1e293b'; ctx.fillRect(x + 16, y + 10, w - 32, h - 20);
      ctx.fillStyle = '#38bdf8'; ctx.fillRect(x + w / 2 - 12, y + 24, 24, 4);
    }
    ctx.restore();
  }

  function drawCornerBrackets(ctx, x, y, w, h, color, len = 18) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y + len); ctx.lineTo(x, y); ctx.lineTo(x + len, y);
    ctx.moveTo(x + w - len, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + len);
    ctx.moveTo(x, y + h - len); ctx.lineTo(x, y + h); ctx.lineTo(x + len, y + h);
    ctx.moveTo(x + w - len, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y + h - len);
    ctx.stroke();
  }

  function renderHUDOverlay(ctx, frameIdx) {
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.22)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.5;
    for (const zx of [540, 775, 996]) {
      ctx.beginPath(); ctx.moveTo(zx, 300); ctx.lineTo(zx, 700); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(40, 300); ctx.lineTo(1260, 300); ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(0, 229, 255, 0.65)';
    ctx.fillText('ZONE: DESK-LEFT', 55, 686);
    ctx.fillText('ZONE: DESK-CENTER', 555, 686);
    ctx.fillText('ZONE: DESK-RIGHT', 790, 686);
    ctx.fillText('ZONE: SIDE-TABLE', 1012, 686);
    ctx.fillText('ZONE: BOOKSHELF', 55, 42);

    ctx.fillStyle = 'rgba(6, 11, 20, 0.78)';
    ctx.fillRect(0, 0, VW, 34);
    ctx.fillStyle = '#00e5ff';
    ctx.font = '700 14px "JetBrains Mono", monospace';
    const modeTag = state.backendOnline ? 'SQLITE LIVE' : 'LOCAL ENGINE';
    ctx.fillText(`REALITY OS v2.0 // ${modeTag}  |  1280x720  |  FRAME ${String(frameIdx).padStart(3, '0')}`, 18, 22);

    const now = performance.now();
    const highlightActive = state.highlightLabel && now < state.highlightUntil;

    for (const rec of Object.values(state.db.objects)) {
      const isHighlighted = highlightActive && rec.label.toLowerCase() === state.highlightLabel.toLowerCase();
      const isLastSeen = rec.status === 'LAST_SEEN';
      const primaryColor = isLastSeen ? '#ffb300' : (isHighlighted ? '#00e676' : '#00e5ff');
      const fillTint = isLastSeen ? 'rgba(255, 179, 0, 0.14)' : 'rgba(0, 229, 255, 0.08)';

      const trail = state.trails[rec.track_id] || [];
      if (trail.length > 1 && !isLastSeen) {
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.5)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(trail[0].x, trail[0].y);
        for (let i = 1; i < trail.length; i++) ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();
      }

      ctx.fillStyle = fillTint;
      ctx.fillRect(rec.bbox_x, rec.bbox_y, rec.bbox_w, rec.bbox_h);
      drawCornerBrackets(ctx, rec.bbox_x, rec.bbox_y, rec.bbox_w, rec.bbox_h, primaryColor, isHighlighted ? 24 : 16);

      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(rec.last_x, rec.last_y, isHighlighted ? 10 : 6, 0, Math.PI * 2);
      ctx.stroke();

      const tag = isLastSeen
        ? `[LAST SEEN F${rec.last_frame}] ${rec.label} [${rec.zone_name}]`
        : `${rec.track_id} ${rec.label} (${Math.round((rec.conf ?? 0.9) * 100)}%) [${rec.zone_name}]`;

      ctx.font = '600 13px "JetBrains Mono", monospace';
      const tw = ctx.measureText(tag).width + 14;
      const ty = Math.max(40, rec.bbox_y - 26);
      ctx.fillStyle = 'rgba(6, 11, 20, 0.88)';
      ctx.fillRect(rec.bbox_x, ty, tw, 22);
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(rec.bbox_x, ty, tw, 22);
      ctx.fillStyle = primaryColor;
      ctx.fillText(tag, rec.bbox_x + 7, ty + 15);
    }
    ctx.restore();
  }

  async function startLiveCamera() {
    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: state.facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      state.cameraStream = stream;
      videoEl.srcObject = stream;
      await videoEl.play();
      showToast('Live camera active');
      if (!state.cocoModel && !state.cocoLoading) {
        state.cocoLoading = true;
        document.getElementById('ai-badge').textContent = 'Detector: Loading AI...';
        loadCocoSSD();
      }
    } catch (err) {
      logMsg(`[CAMERA ERROR] ${err.message}`);
      showToast('Camera unavailable — switched to Room Simulator');
      switchMode('simulator');
    }
  }

  function stopCamera() {
    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach(t => t.stop());
      state.cameraStream = null;
    }
  }

  function loadCocoSSD() {
    const s1 = document.createElement('script');
    s1.src = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js';
    s1.onload = () => {
      const s2 = document.createElement('script');
      s2.src = 'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js';
      s2.onload = async () => {
        try {
          if (window.cocoSsd) {
            state.cocoModel = await window.cocoSsd.load();
            document.getElementById('ai-badge').textContent = 'Detector: COCO-SSD AI';
          }
        } catch (_) {
          document.getElementById('ai-badge').textContent = 'Detector: Color Fallback';
        }
        state.cocoLoading = false;
      };
      document.head.appendChild(s2);
    };
    document.head.appendChild(s1);
  }

  function mapCocoClass(cls) {
    const m = { 'cell phone': 'Smartphone', laptop: 'Laptop', book: 'Notebook', bottle: 'Water Bottle', cup: 'Coffee Mug', scissors: 'Keys' };
    return m[cls] || (cls.charAt(0).toUpperCase() + cls.slice(1));
  }

  let lastCocoRun = 0;
  let cachedCameraDets = [];

  function renderUIStats() {
    const recs = Object.values(state.db.objects);
    const activeCount = recs.filter(r => r.status === 'ACTIVE').length;
    const lastSeenCount = recs.filter(r => r.status === 'LAST_SEEN').length;

    document.getElementById('kpi-tracked').textContent = recs.length;
    document.getElementById('kpi-active').textContent = activeCount;
    document.getElementById('kpi-lastseen').textContent = lastSeenCount;
    document.getElementById('kpi-zones').textContent = state.db.zones.length;
    document.getElementById('kpi-entities-badge').textContent = `${recs.length} TRACKED ENTITIES`;
    document.getElementById('hdr-fps').textContent = state.fps.toFixed(1);
    document.getElementById('lbl-frame').textContent = String(state.frameIdx).padStart(3, '0');
    document.getElementById('frame-slider').value = Math.min(179, state.frameIdx);

    const tbody = document.getElementById('objects-tbody');
    tbody.innerHTML = recs.map(r => {
      const badge = r.status === 'ACTIVE'
        ? '<span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">ACTIVE</span>'
        : '<span class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">LAST_SEEN</span>';
      return `<tr class="hover:bg-cyan-500/10 cursor-pointer transition obj-row" data-label="${r.label}">
        <td class="py-2 px-2.5 text-cyan-300">${r.track_id}</td>
        <td class="py-2 px-2.5 font-semibold text-slate-100">${r.label}</td>
        <td class="py-2 px-2.5 text-slate-300">${r.zone_name}</td>
        <td class="py-2 px-2.5 text-slate-400">(${r.last_x}, ${r.last_y})</td>
        <td class="py-2 px-2.5">${badge}</td>
      </tr>`;
    }).join('');

    tbody.querySelectorAll('.obj-row').forEach(row => {
      row.addEventListener('click', () => {
        const lbl = row.getAttribute('data-label');
        const q = `Where is my ${lbl.toLowerCase()}?`;
        document.getElementById('query-input').value = q;
        executeSpatialQuery(q);
      });
    });

    const zoneDiv = document.getElementById('zone-occupancy-list');
    zoneDiv.innerHTML = state.db.zones.map(z => {
      const items = recs.filter(r => r.zone_name === z.zone_name);
      const text = items.length
        ? items.map(i => `${i.label} (${i.track_id}${i.status === 'LAST_SEEN' ? ' [LAST SEEN F' + i.last_frame + ']' : ''})`).join(', ')
        : '<span class="text-slate-500">Background Monitored</span>';
      return `<div class="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 py-1 border-b border-slate-800/70 last:border-0">
        <span class="text-cyan-400 w-32 shrink-0">${z.zone_name.toUpperCase()}</span>
        <span class="text-slate-200">${text}</span>
      </div>`;
    }).join('');
  }

  function renderMemoryTables() {
    const recs = Object.values(state.db.objects);
    document.getElementById('db-objects-count').textContent = `${recs.length} rows`;
    document.getElementById('db-objects-body').innerHTML = recs.map(r => `<tr>
      <td class="p-2 text-cyan-300">${r.track_id}</td>
      <td class="p-2 text-slate-100">${r.label}</td>
      <td class="p-2 text-slate-300">${r.zone_name}</td>
      <td class="p-2 text-slate-400">(${r.last_x}, ${r.last_y})</td>
      <td class="p-2 text-slate-400">${r.last_frame}</td>
      <td class="p-2 ${r.status === 'ACTIVE' ? 'text-emerald-400' : 'text-amber-400'}">${r.status}</td>
    </tr>`).join('');

    const hist = state.db.history.slice(0, 30);
    document.getElementById('db-history-count').textContent = `${state.db.history.length} rows`;
    document.getElementById('db-history-body').innerHTML = hist.map(h => `<tr>
      <td class="p-2 text-slate-400">${h.frame_idx}</td>
      <td class="p-2 text-cyan-300">${h.track_id}</td>
      <td class="p-2 text-slate-200">${h.label}</td>
      <td class="p-2 text-slate-400">(${h.cx}, ${h.cy})</td>
      <td class="p-2 text-slate-300">${h.zone_name}</td>
    </tr>`).join('');

    document.getElementById('db-zones-body').innerHTML = state.db.zones.map(z => `<tr>
      <td class="p-2 text-cyan-300">${z.zone_id}</td>
      <td class="p-2 text-slate-100">${z.zone_name}</td>
      <td class="p-2 text-slate-400">${z.x_min}..${z.x_max}</td>
      <td class="p-2 text-slate-400">${z.y_min}..${z.y_max}</td>
    </tr>`).join('');

    document.getElementById('db-qlog-count').textContent = `${state.db.queryLogs.length} queries`;
    document.getElementById('db-qlog-body').innerHTML = state.db.queryLogs.map(q => `<tr>
      <td class="p-2 text-slate-200">${q.query_text}</td>
      <td class="p-2 text-amber-300">${q.matched_label}</td>
      <td class="p-2 text-emerald-400">${q.latency_ms} ms</td>
    </tr>`).join('');
  }

  function renderSimToggleButtons() {
    const container = document.getElementById('item-toggle-buttons');
    container.innerHTML = state.simItems.map(item => {
      const cls = item.visible
        ? 'bg-cyan-500/20 text-cyan-200 border-cyan-500/50'
        : 'bg-amber-500/15 text-amber-300 border-amber-500/40 line-through';
      return `<button type="button" data-id="${item.id}" class="sim-item-btn px-2.5 py-1.5 rounded-lg text-[11px] font-mono-hud border ${cls} transition">${item.label}</button>`;
    }).join('');
    container.querySelectorAll('.sim-item-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = state.simItems.find(i => i.id === btn.getAttribute('data-id'));
        if (target) {
          target.visible = !target.visible;
          if (target.id === 'ID-06') state.manualPhoneOverride = target.visible;
          renderSimToggleButtons();
          showToast(`${target.label} ${target.visible ? 'restored (ACTIVE)' : 'hidden (LAST_SEEN)'}`);
        }
      });
    });
  }

  function stepPipeline() {
    const now = performance.now();
    const dt = Math.max(1, now - state.lastFrameTime);
    state.lastFrameTime = now;
    state.fps = Math.min(60, Math.round((1000 / dt) * 10) / 10);

    if (state.mode === 'simulator') {
      if (state.playing) {
        state.frameIdx = (state.frameIdx + 1) % 180;
        if (state.frameIdx === 0 && state.manualPhoneOverride === null) {
          const phone = state.simItems.find(i => i.id === 'ID-06');
          if (phone) phone.visible = true;
          renderSimToggleButtons();
        }
        if (state.frameIdx === 126 && state.manualPhoneOverride === null) {
          const phone = state.simItems.find(i => i.id === 'ID-06');
          if (phone) phone.visible = false;
          renderSimToggleButtons();
        }
      }
      drawStudyRoomBackground(hudCtx);
      const dets = [];
      for (const item of state.simItems) {
        if (item.visible) {
          const jx = state.playing ? Math.sin(state.frameIdx * 0.25 + item.x) * 1.5 : 0;
          const jy = state.playing ? Math.cos(state.frameIdx * 0.2 + item.y) * 1.2 : 0;
          const drawn = { ...item, x: item.x + jx, y: item.y + jy };
          drawSimItem(hudCtx, drawn);
          dets.push(drawn);
        }
      }
      updateLocalMemory(dets, state.frameIdx);
      syncFrameToBackend(dets, state.frameIdx);
      renderHUDOverlay(hudCtx, state.frameIdx);
    } else if (state.mode === 'camera' && videoEl.readyState >= 2) {
      state.frameIdx++;
      hudCtx.drawImage(videoEl, 0, 0, VW, VH);
      if (state.cocoModel && now - lastCocoRun > 180) {
        lastCocoRun = now;
        state.cocoModel.detect(videoEl).then(preds => {
          const sx = VW / (videoEl.videoWidth || VW);
          const sy = VH / (videoEl.videoHeight || VH);
          cachedCameraDets = preds.filter(p => p.score >= 0.45).map(p => ({
            label: mapCocoClass(p.class),
            x: p.bbox[0] * sx, y: p.bbox[1] * sy, w: p.bbox[2] * sx, h: p.bbox[3] * sy, conf: p.score
          }));
        }).catch(() => {});
      }
      updateLocalMemory(cachedCameraDets, state.frameIdx);
      syncFrameToBackend(cachedCameraDets, state.frameIdx);
      renderHUDOverlay(hudCtx, state.frameIdx);
    } else if (state.mode === 'upload' && state.uploadedMedia) {
      state.frameIdx++;
      hudCtx.drawImage(state.uploadedMedia, 0, 0, VW, VH);
      if (state.cocoModel && now - lastCocoRun > 250) {
        lastCocoRun = now;
        state.cocoModel.detect(hudCtx.canvas).then(preds => {
          cachedCameraDets = preds.filter(p => p.score >= 0.45).map(p => ({
            label: mapCocoClass(p.class), x: p.bbox[0], y: p.bbox[1], w: p.bbox[2], h: p.bbox[3], conf: p.score
          }));
        }).catch(() => {});
      }
      updateLocalMemory(cachedCameraDets, state.frameIdx);
      syncFrameToBackend(cachedCameraDets, state.frameIdx);
      renderHUDOverlay(hudCtx, state.frameIdx);
    }

    if (state.activeTab === 'fullhud') fullCtx.drawImage(hudCanvas, 0, 0, VW, VH);
    if (state.frameIdx % 4 === 0 || !state.playing) {
      renderUIStats();
      if (state.activeTab === 'memory') renderMemoryTables();
    }
  }

  // Drag & Drop on Simulator Canvas
  function getCanvasCoords(evt) {
    const rect = hudCanvas.getBoundingClientRect();
    const cx = evt.touches ? evt.touches[0].clientX : evt.clientX;
    const cy = evt.touches ? evt.touches[0].clientY : evt.clientY;
    return { x: ((cx - rect.left) / rect.width) * VW, y: ((cy - rect.top) / rect.height) * VH };
  }

  function onPointerDown(evt) {
    if (state.mode !== 'simulator') return;
    const pt = getCanvasCoords(evt);
    for (let i = state.simItems.length - 1; i >= 0; i--) {
      const item = state.simItems[i];
      if (item.visible && pt.x >= item.x && pt.x <= item.x + item.w && pt.y >= item.y && pt.y <= item.y + item.h) {
        state.draggingId = item.id;
        state.dragOffset = { x: pt.x - item.x, y: pt.y - item.y };
        evt.preventDefault();
        break;
      }
    }
  }

  function onPointerMove(evt) {
    if (!state.draggingId) return;
    const pt = getCanvasCoords(evt);
    const item = state.simItems.find(i => i.id === state.draggingId);
    if (item) {
      item.x = Math.max(40, Math.min(VW - item.w - 20, pt.x - state.dragOffset.x));
      item.y = Math.max(30, Math.min(VH - item.h - 20, pt.y - state.dragOffset.y));
      evt.preventDefault();
    }
  }

  function onPointerUp() { state.draggingId = null; }

  hudCanvas.addEventListener('mousedown', onPointerDown);
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('mouseup', onPointerUp);
  hudCanvas.addEventListener('touchstart', onPointerDown, { passive: false });
  window.addEventListener('touchmove', onPointerMove, { passive: false });
  window.addEventListener('touchend', onPointerUp);

  function switchMode(newMode) {
    state.mode = newMode;
    const btnSim = document.getElementById('btn-mode-sim');
    const btnCam = document.getElementById('btn-mode-cam');
    const simCtrl = document.getElementById('sim-controls');
    const camCtrl = document.getElementById('cam-controls');
    const simToggles = document.getElementById('sim-object-toggles');
    const pillSrc = document.getElementById('pill-source');

    if (newMode === 'simulator') {
      stopCamera();
      btnSim.className = 'min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold font-mono-hud bg-cyan-500 text-slate-950 transition';
      btnCam.className = 'min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold font-mono-hud bg-slate-800 text-slate-200 border border-slate-700 transition';
      simCtrl.classList.remove('hidden'); simCtrl.classList.add('flex');
      camCtrl.classList.add('hidden'); camCtrl.classList.remove('flex');
      simToggles.classList.remove('hidden');
      pillSrc.textContent = 'SIMULATOR';
    } else if (newMode === 'camera') {
      btnCam.className = 'min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold font-mono-hud bg-cyan-500 text-slate-950 transition';
      btnSim.className = 'min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold font-mono-hud bg-slate-800 text-slate-200 border border-slate-700 transition';
      simCtrl.classList.add('hidden');
      camCtrl.classList.remove('hidden'); camCtrl.classList.add('flex');
      simToggles.classList.add('hidden');
      pillSrc.textContent = 'LIVE CAMERA';
      state.db.objects = {};
      state.trails = {};
      startLiveCamera();
    } else if (newMode === 'upload') {
      stopCamera();
      simCtrl.classList.add('hidden');
      camCtrl.classList.add('hidden');
      simToggles.classList.add('hidden');
      pillSrc.textContent = 'UPLOADED MEDIA';
      if (!state.cocoModel && !state.cocoLoading) { state.cocoLoading = true; loadCocoSSD(); }
    }
  }

  document.getElementById('btn-mode-sim').addEventListener('click', () => switchMode('simulator'));
  document.getElementById('btn-mode-cam').addEventListener('click', () => switchMode('camera'));
  document.getElementById('btn-switch-cam').addEventListener('click', () => {
    state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
    startLiveCamera();
  });
  document.getElementById('btn-play-pause').addEventListener('click', () => {
    state.playing = !state.playing;
    document.getElementById('btn-play-pause').textContent = state.playing ? 'Pause' : 'Play';
  });
  document.getElementById('btn-reset-sim').addEventListener('click', () => {
    state.frameIdx = 0;
    state.manualPhoneOverride = null;
    state.simItems = JSON.parse(JSON.stringify(INITIAL_SIM_ITEMS));
    renderSimToggleButtons();
  });
  document.getElementById('frame-slider').addEventListener('input', (e) => {
    state.frameIdx = parseInt(e.target.value, 10) || 0;
    const phone = state.simItems.find(i => i.id === 'ID-06');
    if (phone && state.manualPhoneOverride === null) {
      phone.visible = state.frameIdx <= 125;
      renderSimToggleButtons();
    }
  });

  // Backend 180-frame OpenCV benchmark button
  document.getElementById('btn-run-benchmark').addEventListener('click', async () => {
    if (!state.backendOnline) {
      showToast('Connect FastAPI backend to run OpenCV 180F benchmark');
      return;
    }
    showToast('Running 180-frame OpenCV + SQLite pipeline...');
    try {
      const resp = await fetch(apiUrl('/api/simulator/run'), { method: 'POST' });
      const data = await resp.json();
      logMsg(`[OPENCV BENCHMARK] Processed ${data.frames_processed} frames in ${data.elapsed_seconds}s (${data.avg_fps} FPS) -> ${data.active_count} ACTIVE, ${data.last_seen_count} LAST_SEEN`);
      showToast(`180F OpenCV done at ${data.avg_fps} FPS!`);
      await fetchBackendTables();
    } catch (err) {
      showToast(`Benchmark failed: ${err.message}`);
    }
  });

  // Backend URL settings modal
  document.getElementById('btn-backend-pill').addEventListener('click', () => {
    document.getElementById('backend-url-input').value = state.apiBase || '';
    document.getElementById('server-modal').classList.remove('hidden');
  });
  document.getElementById('btn-close-server-modal').addEventListener('click', () => {
    document.getElementById('server-modal').classList.add('hidden');
  });
  document.getElementById('btn-clear-backend-url').addEventListener('click', () => {
    state.apiBase = '';
    try { localStorage.removeItem(BACKEND_URL_KEY); } catch (_) {}
    document.getElementById('server-modal').classList.add('hidden');
    checkBackend();
  });
  document.getElementById('btn-save-backend-url').addEventListener('click', () => {
    const val = document.getElementById('backend-url-input').value.trim().replace(/\/+$/, '');
    state.apiBase = val;
    try { localStorage.setItem(BACKEND_URL_KEY, val); } catch (_) {}
    document.getElementById('server-modal').classList.add('hidden');
    checkBackend();
  });

  document.getElementById('file-upload').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    if (file.type.startsWith('image/')) {
      const img = new Image();
      img.onload = () => { state.uploadedMedia = img; state.uploadedType = 'image'; switchMode('upload'); };
      img.src = url;
    } else if (file.type.startsWith('video/')) {
      const v = document.createElement('video');
      v.src = url; v.loop = true; v.muted = true; v.playsInline = true;
      v.onloadeddata = () => { v.play(); state.uploadedMedia = v; state.uploadedType = 'video'; switchMode('upload'); };
    }
  });

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-tab');
      state.activeTab = tab;
      document.querySelectorAll('.tab-btn').forEach(b => {
        const active = b.getAttribute('data-tab') === tab;
        b.className = active
          ? 'tab-btn px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors bg-cyan-500/20 text-cyan-300 border border-cyan-400/50'
          : 'tab-btn px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors bg-slate-900/80 text-slate-400 border border-slate-800 hover:text-slate-200';
      });
      ['dashboard', 'memory', 'fullhud', 'logs'].forEach(v => {
        document.getElementById(`view-${v}`).classList.toggle('hidden', v !== tab);
      });
      if (tab === 'memory') {
        if (state.backendOnline) fetchBackendTables();
        else renderMemoryTables();
      }
    });
  });

  document.getElementById('query-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = document.getElementById('query-input').value.trim();
    if (q) executeSpatialQuery(q);
  });

  document.querySelectorAll('.quick-q').forEach(btn => {
    btn.addEventListener('click', () => {
      const q = btn.getAttribute('data-q');
      document.getElementById('query-input').value = q;
      executeSpatialQuery(q);
    });
  });

  document.getElementById('btn-fullhud-locate-phone').addEventListener('click', () => executeSpatialQuery('Where is my phone?'));
  document.getElementById('btn-refresh-db').addEventListener('click', () => fetchBackendTables());

  document.getElementById('btn-export-db').addEventListener('click', async () => {
    let payload = state.db;
    if (state.backendOnline) {
      try {
        const r = await fetch(apiUrl('/api/export'));
        if (r.ok) payload = await r.json();
      } catch (_) {}
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'spatial_memory_export.json';
    a.click();
    showToast('Exported spatial_memory_export.json');
  });

  document.getElementById('btn-clear-db').addEventListener('click', async () => {
    if (state.backendOnline) {
      await fetch(apiUrl('/api/reset'), { method: 'POST' }).catch(() => {});
    }
    state.db.objects = {};
    state.db.history = [];
    state.db.queryLogs = [];
    state.trails = {};
    saveLocalDB();
    renderMemoryTables();
    showToast('Spatial memory DB reset');
  });

  document.getElementById('btn-clear-logs').addEventListener('click', () => {
    state.logs = [];
    document.getElementById('exec-log-pre').textContent = '';
  });

  window.addEventListener('load', () => {
    loadLocalDB();
    renderSimToggleButtons();
    checkBackend();
    setInterval(stepPipeline, 66);
  });
})();
