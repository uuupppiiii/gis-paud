// ── KONFIGURASI WARNA & LABEL BENTUK PENDIDIKAN ──
const BENTUK_CFG = {
  KB:     { color: '#2563eb', label: 'KB',     desc: 'Kelompok Bermain' },
  TK:     { color: '#059669', label: 'TK',     desc: 'Taman Kanak-Kanak' },
  SPS:    { color: '#d97706', label: 'SPS',    desc: 'Satuan PAUD Sejenis' },
  PKBM:   { color: '#7c3aed', label: 'PKBM',   desc: 'Pusat Kegiatan Belajar Masyarakat' },
  KURSUS: { color: '#dc2626', label: 'KURSUS', desc: 'Lembaga Kursus & Pelatihan' },
  TPA:    { color: '#0891b2', label: 'TPA',    desc: 'Taman Penitipan Anak' },
  SKB:    { color: '#db2777', label: 'SKB',    desc: 'Sanggar Kegiatan Belajar' },
};
const BENTUK_ORDER = ['KB', 'TK', 'SPS', 'PKBM', 'KURSUS', 'TPA', 'SKB'];

// Helper sanitasi HTML untuk mencegah XSS
const esc = str => String(str ?? '').replace(/[&<>"']/g, m => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[m]));

// ── STATE GLOBAL ──
let SCHOOLS = [];
let KEC_GEO = null;
let kecamatanList = [];
let kecTotal = {};
let kecMax = 0;
let kecMin = 0;
let activeBentuk = new Set(BENTUK_ORDER);
let activeStatus = 'ALL';
let activeKec = '';
let searchQuery = '';
let filtered = [];
let listLimit = 80;
let selectedIdx = null;
let choroOn = true;
let markersOn = true;
let labelsOn = true;
let map, geojsonLayer, markerGroup, labelGroup, activeTileLayer, ciamisBounds;
let markerMap = {};
let _coordClickHandler = null;

// ── MUAT DATA & INISIALISASI ──
Promise.all([
  fetch('schools.json').then(r => { if (!r.ok) throw new Error('Gagal memuat schools.json'); return r.json(); }),
  fetch('kecamatan.geojson').then(r => { if (!r.ok) throw new Error('Gagal memuat kecamatan.geojson'); return r.json(); })
])
.then(([schoolsData, geoData]) => {
  SCHOOLS = schoolsData;
  KEC_GEO = geoData;
  initApp();
})
.catch(err => {
  console.error(err);
  alert('Terjadi kesalahan saat memuat data peta atau sekolah. Pastikan file schools.json dan kecamatan.geojson tersedia.');
});

function initApp() {
  // ── INISIALISASI PETA ──
  map = L.map('map', {
    center: [-7.313, 108.435],
    zoom: 11,
    zoomControl: true,
    preferCanvas: true,
  });

  // Event zoomend dipasang langsung di sini agar selalu sinkron
  map.on('zoomend', () => {
    if (labelsOn && map.getZoom() >= 14) {
      if (!map.hasLayer(labelGroup)) map.addLayer(labelGroup);
    } else {
      if (map.hasLayer(labelGroup)) map.removeLayer(labelGroup);
    }
  });

  const TILES = {
    osm:   L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap contributors', maxZoom: 19 }),
    sat:   L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { attribution: '© Esri World Imagery', maxZoom: 19 }),
    topo:  L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { attribution: '© OpenTopoMap', maxZoom: 17 }),
    clean: L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', { attribution: '© CartoDB Positron', maxZoom: 19 }),
  };

  activeTileLayer = TILES.osm.addTo(map);

  document.querySelectorAll('.bm-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.bm-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      map.removeLayer(activeTileLayer);
      activeTileLayer = TILES[btn.dataset.bm].addTo(map);
      if (geojsonLayer) geojsonLayer.bringToFront();
    });
  });

  // ── GEOJSON KECAMATAN (CHOROPLETH) ──
  const kecTooltip = document.getElementById('kec-tooltip');

  geojsonLayer = L.geoJSON(KEC_GEO, {
    style: kecStyle,
    onEachFeature(feature, layer) {
      const name = feature.properties.kecamatan;
      layer.on({
        mouseover(e) {
          if (!choroOn) return;
          e.target.setStyle({ weight: 2.5, color: '#0f2544', fillOpacity: 0.55 });
          e.target.bringToFront();
          const kecSchools = SCHOOLS.filter(s => s.kecamatan === name);
          const byBentuk = BENTUK_ORDER
            .map(b => ({ b, c: kecSchools.filter(s => s.bentuk === b).length }))
            .filter(x => x.c > 0)
            .map(x => `${x.b}: ${x.c}`)
            .join(' · ');
          kecTooltip.innerHTML = `
            <div class="kt-name">Kec. ${esc(name)}</div>
            <div class="kt-total">${kecSchools.length} Satuan Pendidikan</div>
            <div class="kt-breakdown">${esc(byBentuk) || 'Tidak ada data'}</div>
          `;
          kecTooltip.style.display = 'block';
        },
        mouseout(e) {
          geojsonLayer.resetStyle(e.target);
          kecTooltip.style.display = 'none';
        },
        click() {
          const kecSel = document.getElementById('kec-sel');
          kecSel.value = (activeKec === name) ? '' : name;
          activeKec = kecSel.value;
          applyFilters();
          if (activeKec) {
            map.fitBounds(layer.getBounds(), { padding: [36, 36] });
          }
        }
      });
    }
  }).addTo(map);

  ciamisBounds = geojsonLayer.getBounds();
  map.fitBounds(ciamisBounds, { padding: [20, 20] });

  document.getElementById('fit-btn').addEventListener('click', () => {
    map.fitBounds(ciamisBounds, { padding: [20, 20] });
  });

  // ── GROUP MARKER & LABEL ──
  markerGroup = L.layerGroup().addTo(map);
  labelGroup  = L.layerGroup();

  // ── POPULASI DROPDOWN & CHIPS ──
  refreshKecamatanUI();
  updateHeaderStats();

  const chipsWrap = document.getElementById('bentuk-chips');
  const legBentuk = document.getElementById('leg-bentuk');
  BENTUK_ORDER.forEach(b => {
    const cfg = BENTUK_CFG[b];
    const cnt = SCHOOLS.filter(s => s.bentuk === b).length;

    const chip = document.createElement('button');
    chip.className = 'chip';
    chip.dataset.b = b;
    chip.style.background = cfg.color + '18';
    chip.style.borderColor = cfg.color + '66';
    chip.style.color = cfg.color;
    chip.innerHTML = `<span class="chip-dot" style="background:${cfg.color}"></span>${cfg.label} <span style="opacity:.75">(${cnt})</span>`;
    chip.addEventListener('click', () => {
      if (activeBentuk.has(b)) {
        if (activeBentuk.size > 1) activeBentuk.delete(b);
      } else {
        activeBentuk.add(b);
      }
      syncChips();
      applyFilters();
    });
    chipsWrap.appendChild(chip);

    const lr = document.createElement('div');
    lr.className = 'leg-row';
    lr.dataset.legBentuk = b;
    lr.innerHTML = `<span class="leg-dot" style="background:${cfg.color}"></span><span>${cfg.label} (${cfg.desc.split(' ')[0]})</span><span class="leg-cnt">${cnt}</span>`;
    legBentuk.appendChild(lr);
  });

  // ── EVENT LISTENER FILTER ──
  document.getElementById('btn-all-bentuk').addEventListener('click', () => {
    activeBentuk = new Set(BENTUK_ORDER);
    syncChips();
    applyFilters();
  });

  document.querySelectorAll('.st-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.st-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeStatus = btn.dataset.st;
      applyFilters();
    });
  });

  document.getElementById('kec-sel').addEventListener('change', e => {
    activeKec = e.target.value;
    applyFilters();
    if (activeKec && geojsonLayer) {
      geojsonLayer.eachLayer(l => {
        if (l.feature.properties.kecamatan === activeKec) {
          map.fitBounds(l.getBounds(), { padding: [36, 36] });
        }
      });
    }
  });

  const searchInput = document.getElementById('search-input');
  const clearBtn = document.getElementById('clear-search');
  let searchTimer;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    clearBtn.style.display = searchInput.value ? 'block' : 'none';
    searchTimer = setTimeout(() => {
      searchQuery = searchInput.value.trim().toLowerCase();
      applyFilters();
    }, 180);
  });
  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    clearBtn.style.display = 'none';
    searchQuery = '';
    applyFilters();
  });

  document.getElementById('btn-reset').addEventListener('click', () => {
    activeBentuk = new Set(BENTUK_ORDER);
    activeStatus = 'ALL';
    activeKec = '';
    searchQuery = '';
    searchInput.value = '';
    clearBtn.style.display = 'none';
    document.getElementById('kec-sel').value = '';
    document.querySelectorAll('.st-btn').forEach(b => b.classList.toggle('active', b.dataset.st === 'ALL'));
    syncChips();
    applyFilters();
    map.fitBounds(ciamisBounds, { padding: [20, 20] });
  });

  // Toggles
  document.getElementById('chk-choro').addEventListener('change', e => {
    choroOn = e.target.checked;
    document.getElementById('leg-choro-sec').style.display = choroOn ? 'block' : 'none';
    if (choroOn) {
      if (!map.hasLayer(geojsonLayer)) map.addLayer(geojsonLayer);
      geojsonLayer.setStyle(kecStyle);
    } else {
      map.removeLayer(geojsonLayer);
    }
  });

  document.getElementById('chk-markers').addEventListener('change', e => {
    markersOn = e.target.checked;
    if (markersOn) map.addLayer(markerGroup);
    else map.removeLayer(markerGroup);
  });

  document.getElementById('chk-labels').addEventListener('change', e => {
    labelsOn = e.target.checked;
    if (labelsOn && map.getZoom() >= 14) map.addLayer(labelGroup);
    else map.removeLayer(labelGroup);
  });

  // Sidebar collapse
  const sb = document.getElementById('sidebar');
  const sbToggle = document.getElementById('sb-toggle');
  sbToggle.addEventListener('click', () => {
    sb.classList.toggle('collapsed');
    sbToggle.classList.toggle('collapsed');
    setTimeout(() => map.invalidateSize(), 260);
  });

  // ── RENDER AWAL ──
  applyFilters();
}

// ── FUNGSI SINKRONISASI KECAMATAN & STATISTIK ──
function refreshKecamatanUI() {
  const curVal = document.getElementById('kec-sel').value;
  kecamatanList = [...new Set(SCHOOLS.map(s => s.kecamatan).filter(Boolean))].sort();
  kecTotal = {};
  kecamatanList.forEach(k => { kecTotal[k] = SCHOOLS.filter(s => s.kecamatan === k).length; });
  kecMax = kecamatanList.length ? Math.max(...Object.values(kecTotal)) : 0;
  kecMin = kecamatanList.length ? Math.min(...Object.values(kecTotal)) : 0;

  // Update dropdown filter utama
  const kecSel = document.getElementById('kec-sel');
  kecSel.innerHTML = '<option value="">— Semua Kecamatan —</option>';
  kecamatanList.forEach(k => {
    const o = document.createElement('option');
    o.value = k; o.textContent = `${k} (${kecTotal[k]})`;
    kecSel.appendChild(o);
  });
  if (kecamatanList.includes(curVal)) {
    kecSel.value = curVal;
  } else {
    activeKec = '';
  }

  // Update legenda choropleth
  document.getElementById('choro-min').textContent = kecMin;
  document.getElementById('choro-max').textContent = kecMax;

  // Update dropdown pada form CRUD (Tambah & Ubah)
  populateKecSelect('t-kecamatan', true);
  populateKecSelect('u-kecamatan', false);

  // Render ulang warna Choropleth jika aktif
  if (choroOn && geojsonLayer) {
    geojsonLayer.setStyle(kecStyle);
  }
}

function updateHeaderStats() {
  document.getElementById('stat-total').textContent = SCHOOLS.length.toLocaleString('id');
  document.getElementById('stat-coord').textContent = SCHOOLS.filter(s => s.lat && s.lng).length.toLocaleString('id');
  document.getElementById('stat-kec').textContent = kecamatanList.length;
}

// ── HELPER WARNA CHOROPLETH ──
function choroColor(count) {
  if (!count || kecMax === kecMin) return '#eff6ff';
  const t = Math.max(0, Math.min(1, (count - kecMin) / (kecMax - kecMin)));
  const stops = [
    [219, 234, 254],
    [96,  165, 250],
    [29,  78,  216],
    [30,  58,  138],
  ];
  const idx = t * (stops.length - 1);
  const lo = Math.floor(idx), hi = Math.min(stops.length - 1, lo + 1);
  const f = idx - lo;
  const r = Math.round(stops[lo][0] + f * (stops[hi][0] - stops[lo][0]));
  const g = Math.round(stops[lo][1] + f * (stops[hi][1] - stops[lo][1]));
  const b = Math.round(stops[lo][2] + f * (stops[hi][2] - stops[lo][2]));
  return `rgb(${r},${g},${b})`;
}

function kecStyle(feature) {
  const name = feature.properties.kecamatan;
  const cnt = kecTotal[name] || 0;
  const isSelected = activeKec && activeKec === name;
  return {
    fillColor: choroColor(cnt),
    fillOpacity: choroOn ? (isSelected ? 0.55 : 0.36) : 0,
    color: isSelected ? '#0f2544' : '#3b82f6',
    weight: isSelected ? 2.8 : 1.2,
    opacity: choroOn ? 0.75 : 0,
  };
}

// ── HELPER ICON & POPUP ──
function makeIcon(bentuk, isSelected = false) {
  const cfg = BENTUK_CFG[bentuk] || { color: '#64748b' };
  const sz = isSelected ? 17 : 12;
  return L.divIcon({
    className: '',
    html: `<div class="school-pin" style="width:${sz}px;height:${sz}px;background:${cfg.color};${isSelected ? 'transform:scale(1.35);box-shadow:0 0 0 3px #fff,0 0 0 5px ' + cfg.color : ''}"></div>`,
    iconSize: [sz, sz],
    iconAnchor: [sz / 2, sz / 2],
    popupAnchor: [0, -sz / 2 - 2],
  });
}

function makePopup(s, idx) {
  const cfg = BENTUK_CFG[s.bentuk] || { color: '#64748b', desc: s.bentuk };
  const gmapsUrl = `https://www.google.com/maps?q=${s.lat},${s.lng}`;
  return `
    <div>
      <div class="pop-hdr" style="background:linear-gradient(135deg,${cfg.color},${cfg.color}cc)">
        <div class="pop-bentuk">${esc(s.bentuk)} · ${esc(cfg.desc)}</div>
        <div class="pop-nama">${esc(s.nama)}</div>
      </div>
      <div class="pop-body">
        <div class="pop-row"><span class="pop-lbl">NPSN</span><span class="pop-val">${esc(s.npsn) || '—'}</span></div>
        <div class="pop-row"><span class="pop-lbl">Status</span><span class="pop-val">${esc(s.status)}</span></div>
        <div class="pop-row"><span class="pop-lbl">Kecamatan</span><span class="pop-val">Kec. ${esc(s.kecamatan)}</span></div>
        ${s.desa ? `<div class="pop-row"><span class="pop-lbl">Desa/Kel.</span><span class="pop-val">${esc(s.desa)}</span></div>` : ''}
        ${s.alamat ? `<div class="pop-row"><span class="pop-lbl">Alamat</span><span class="pop-val">${esc(s.alamat)}</span></div>` : ''}
        ${s.lat && s.lng ? `<div class="pop-row"><span class="pop-lbl">Koordinat</span><span class="pop-val" style="font-family:monospace;font-size:11px">${s.lat.toFixed(6)}, ${s.lng.toFixed(6)}</span></div>` : ''}
        ${s.lat && s.lng ? `<a class="pop-gmaps" href="${gmapsUrl}" target="_blank" rel="noopener">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
          Buka di Google Maps
        </a>` : ''}
        <div class="pop-crud-row">
          <button class="pop-edit-btn" onclick="openEditFor(${idx})">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            Ubah Data
          </button>
          <button class="pop-del-btn" onclick="openDeleteFor(${idx})">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
            Hapus
          </button>
        </div>
      </div>
    </div>
  `;
}

// ── SYNC CHIPS ──
function syncChips() {
  document.querySelectorAll('.chip').forEach(c => {
    c.classList.toggle('inactive', !activeBentuk.has(c.dataset.b));
  });
}

// ── FILTER & RENDER ──
function applyFilters() {
  listLimit = 80;
  filtered = SCHOOLS.map((s, idx) => ({ s, idx })).filter(({ s }) => {
    if (!activeBentuk.has(s.bentuk)) return false;
    if (activeStatus !== 'ALL' && s.status !== activeStatus) return false;
    if (activeKec && s.kecamatan !== activeKec) return false;
    if (searchQuery) {
      const hay = `${s.nama} ${s.npsn} ${s.desa} ${s.alamat} ${s.kecamatan}`.toLowerCase();
      if (!hay.includes(searchQuery)) return false;
    }
    return true;
  });

  const isFiltered = activeBentuk.size < BENTUK_ORDER.length || activeStatus !== 'ALL' || activeKec || searchQuery;
  document.getElementById('btn-reset').style.display = isFiltered ? 'inline' : 'none';
  document.getElementById('res-count').textContent = filtered.length.toLocaleString('id');

  if (geojsonLayer) geojsonLayer.setStyle(kecStyle);
  renderMarkers();
  renderList();
}

function renderMarkers() {
  markerGroup.clearLayers();
  labelGroup.clearLayers();
  markerMap = {};

  filtered.forEach(({ s, idx }) => {
    if (!s.lat || !s.lng) return;
    const isSel = selectedIdx === idx;
    const m = L.marker([s.lat, s.lng], { icon: makeIcon(s.bentuk, isSel) });
    m.bindPopup(() => makePopup(s, idx), { maxWidth: 280 });
    m.on('click', () => selectSchool(idx, false));
    markerGroup.addLayer(m);
    markerMap[idx] = m;

    const lbl = L.marker([s.lat, s.lng], {
      icon: L.divIcon({
        className: '',
        html: `<div class="school-pin-label">${esc(s.nama)}</div>`,
        iconAnchor: [-9, 8],
      }),
      interactive: false,
    });
    labelGroup.addLayer(lbl);
  });

  if (labelsOn && map.getZoom() >= 14) {
    if (!map.hasLayer(labelGroup)) map.addLayer(labelGroup);
  }
}

function renderList() {
  const listEl = document.getElementById('school-list');
  const slice = filtered.slice(0, listLimit);

  if (slice.length === 0) {
    listEl.innerHTML = `<div class="list-more" style="padding:28px 12px">Tidak ada satuan pendidikan yang sesuai filter.</div>`;
    return;
  }

  listEl.innerHTML = slice.map(({ s, idx }) => {
    const cfg = BENTUK_CFG[s.bentuk] || { color: '#64748b' };
    const isAct = selectedIdx === idx;
    return `
      <div class="school-item${isAct ? ' active' : ''}" data-idx="${idx}">
        <div class="si-top">
          <div class="si-name">${esc(s.nama)}</div>
          <span class="si-badge" style="background:${cfg.color}">${esc(s.bentuk)}</span>
        </div>
        <div class="si-meta">
          <span class="si-st ${s.status === 'NEGERI' ? 'negeri' : 'swasta'}">${esc(s.status)}</span>
          <span>·</span>
          <span>Kec. ${esc(s.kecamatan)}</span>
          ${s.desa ? `<span>· ${esc(s.desa)}</span>` : ''}
          ${(!s.lat || !s.lng) ? `<span class="no-coord-tag">Tanpa Koordinat</span>` : ''}
        </div>
      </div>
    `;
  }).join('') + (filtered.length > listLimit
    ? `<div class="list-more"><button id="btn-more">Tampilkan lebih banyak (${(filtered.length - listLimit).toLocaleString('id')} lagi)</button></div>`
    : '');

  listEl.querySelectorAll('.school-item').forEach(el => {
    el.addEventListener('click', () => selectSchool(+el.dataset.idx, true));
  });

  const btnMore = document.getElementById('btn-more');
  if (btnMore) {
    btnMore.addEventListener('click', () => {
      listLimit += 80;
      renderList();
    });
  }
}

function selectSchool(idx, flyTo = true) {
  if (selectedIdx !== null && markerMap[selectedIdx]) {
    const prev = SCHOOLS[selectedIdx];
    if (prev) markerMap[selectedIdx].setIcon(makeIcon(prev.bentuk, false));
  }

  selectedIdx = idx;
  const s = SCHOOLS[idx];
  if (!s) return;

  document.querySelectorAll('.school-item').forEach(el => {
    el.classList.toggle('active', +el.dataset.idx === idx);
  });

  if (s.lat && s.lng && markerMap[idx]) {
    markerMap[idx].setIcon(makeIcon(s.bentuk, true));
    if (flyTo) {
      map.flyTo([s.lat, s.lng], Math.max(map.getZoom(), 15), { duration: 0.7 });
      setTimeout(() => markerMap[idx] && markerMap[idx].openPopup(), 720);
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════
//  FITUR KELOLA DATA (TAMBAH · UBAH · HAPUS · SIMPAN)
// ═══════════════════════════════════════════════════════════════════════
let _added = 0, _edited = 0, _deleted = 0;
let _pickingFor = null;

// Peringatan sebelum menutup/me-refresh halaman jika ada perubahan belum diunduh
window.addEventListener('beforeunload', e => {
  if (_added > 0 || _edited > 0 || _deleted > 0) {
    e.preventDefault();
    e.returnValue = '';
  }
});

function populateKecSelect(selectId, allowCustom = false) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">— Pilih Kecamatan —</option>';
  kecamatanList.forEach(k => {
    const o = document.createElement('option');
    o.value = k; o.textContent = k;
    sel.appendChild(o);
  });
  if (allowCustom) {
    const o = document.createElement('option');
    o.value = '__CUSTOM__'; o.textContent = '+ Kecamatan Baru…';
    sel.appendChild(o);
  }
  if (current && Array.from(sel.options).some(opt => opt.value === current)) {
    sel.value = current;
  }
}

function openDataPanel(tab = 'tambah') {
  populateKecSelect('t-kecamatan', true);
  populateKecSelect('u-kecamatan', false);

  const tKec = document.getElementById('t-kecamatan');
  if (!tKec.dataset.bound) {
    tKec.dataset.bound = '1';
    tKec.addEventListener('change', () => {
      document.getElementById('t-kec-custom-wrap').style.display =
        tKec.value === '__CUSTOM__' ? 'block' : 'none';
    });
  }

  document.getElementById('data-drawer').classList.add('open');
  document.getElementById('data-drawer').setAttribute('aria-hidden', 'false');
  document.getElementById('hdr-data-btn').classList.add('active');
  switchDataTab(tab);
}

function closeDataPanel() {
  cancelCoordPick();
  document.getElementById('data-drawer').classList.remove('open');
  document.getElementById('data-drawer').setAttribute('aria-hidden', 'true');
  document.getElementById('hdr-data-btn').classList.remove('active');
}

function switchDataTab(tab) {
  cancelCoordPick();
  document.querySelectorAll('.dd-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  ['tambah', 'ubah', 'hapus', 'export'].forEach(t => {
    document.getElementById('tab-' + t).style.display = t === tab ? 'block' : 'none';
  });
  if (tab === 'export') updateExportStats();
  if (tab === 'ubah' && !document.getElementById('u-search').value) {
    searchForEdit('');
  }
  if (tab === 'hapus' && !document.getElementById('h-search').value) {
    searchForDelete('');
  }
}

function showMsg(elId, text, ok = true) {
  const el = document.getElementById(elId);
  el.textContent = text;
  el.className = 'dd-msg ' + (ok ? 'ok' : 'err');
  el.style.display = 'block';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = 'none'; }, 5000);
}

function updateChangeBadge() {
  const total = _added + _edited + _deleted;
  const badge = document.getElementById('hdr-change-badge');
  badge.textContent = total;
  badge.style.display = total > 0 ? 'inline-block' : 'none';
}

function updateExportStats() {
  document.getElementById('exp-total').textContent = SCHOOLS.length.toLocaleString('id');
  document.getElementById('exp-added').textContent = _added;
  document.getElementById('exp-edited').textContent = _edited;
  document.getElementById('exp-deleted').textContent = _deleted;
}

function syncAfterDataChange() {
  refreshKecamatanUI();
  updateHeaderStats();

  BENTUK_ORDER.forEach(b => {
    const cnt = SCHOOLS.filter(s => s.bentuk === b).length;
    const chip = document.querySelector(`.chip[data-b="${b}"] span:last-child`);
    if (chip) chip.textContent = `(${cnt})`;
    const legCnt = document.querySelector(`.leg-row[data-leg-bentuk="${b}"] .leg-cnt`);
    if (legCnt) legCnt.textContent = cnt;
  });

  applyFilters();
  updateChangeBadge();
  updateExportStats();
}

// ── PICK KOORDINAT DARI PETA ──
function pickCoordFromMap(prefix) {
  if (_pickingFor === prefix) { cancelCoordPick(); return; }
  cancelCoordPick();
  _pickingFor = prefix;

  const btn = document.getElementById(prefix + '-pick-btn');
  if (btn) {
    btn.classList.add('picking');
    btn.textContent = 'Klik di Peta…';
  }
  document.getElementById('pick-banner').style.display = 'flex';
  map.getContainer().style.cursor = 'crosshair';

  _coordClickHandler = function(e) {
    const lat = +e.latlng.lat.toFixed(6);
    const lng = +e.latlng.lng.toFixed(6);
    document.getElementById(prefix + '-lat').value = lat;
    document.getElementById(prefix + '-lng').value = lng;
    cancelCoordPick();
  };
  map.once('click', _coordClickHandler);
}

function cancelCoordPick() {
  if (!_pickingFor) return;
  const btn = document.getElementById(_pickingFor + '-pick-btn');
  if (btn) {
    btn.classList.remove('picking');
    btn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg> Pilih di Peta`;
  }
  document.getElementById('pick-banner').style.display = 'none';
  if (map) {
    map.getContainer().style.cursor = '';
    if (_coordClickHandler) {
      map.off('click', _coordClickHandler);
      _coordClickHandler = null;
    }
  }
  _pickingFor = null;
}

// Helper parsing koordinat aman
function parseCoord(rawVal) {
  const str = String(rawVal ?? '').replace(',', '.').trim();
  if (str === '') return null;
  const num = parseFloat(str);
  return isNaN(num) ? NaN : num;
}

// ── 1. TAMBAH DATA ──
function resetTambahForm() {
  ['t-nama', 't-npsn', 't-desa', 't-alamat', 't-lat', 't-lng', 't-kec-custom'].forEach(id => {
    document.getElementById(id).value = '';
  });
  document.getElementById('t-bentuk').value = 'KB';
  document.getElementById('t-status').value = 'SWASTA';
  document.getElementById('t-kecamatan').value = '';
  document.getElementById('t-kec-custom-wrap').style.display = 'none';
  document.getElementById('t-msg').style.display = 'none';
}

function tambahData() {
  const nama   = document.getElementById('t-nama').value.trim().toUpperCase();
  const npsn   = document.getElementById('t-npsn').value.trim();
  const bentuk = document.getElementById('t-bentuk').value;
  const status = document.getElementById('t-status').value;
  let kec      = document.getElementById('t-kecamatan').value;
  if (kec === '__CUSTOM__') kec = document.getElementById('t-kec-custom').value.trim();
  const desa   = document.getElementById('t-desa').value.trim();
  const alamat = document.getElementById('t-alamat').value.trim();
  const lat    = parseCoord(document.getElementById('t-lat').value);
  const lng    = parseCoord(document.getElementById('t-lng').value);

  if (!nama) return showMsg('t-msg', 'Nama satuan pendidikan wajib diisi.', false);
  if (!npsn) return showMsg('t-msg', 'NPSN wajib diisi.', false);
  if (!kec)  return showMsg('t-msg', 'Kecamatan wajib dipilih atau diisi.', false);
  if (SCHOOLS.some(s => s.npsn && s.npsn === npsn)) {
    return showMsg('t-msg', `NPSN ${npsn} sudah terdaftar di database.`, false);
  }
  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    return showMsg('t-msg', 'Format koordinat tidak valid. Gunakan angka desimal.', false);
  }
  if (lat !== null && (lat < -11 || lat > 6)) {
    return showMsg('t-msg', 'Nilai Latitude di luar wilayah Indonesia (-11 s.d. 6).', false);
  }
  if (lng !== null && (lng < 95 || lng > 141)) {
    return showMsg('t-msg', 'Nilai Longitude di luar wilayah Indonesia (95 s.d. 141).', false);
  }
  if ((lat !== null && lng === null) || (lat === null && lng !== null)) {
    return showMsg('t-msg', 'Latitude dan Longitude harus diisi keduanya atau dikosongkan keduanya.', false);
  }

  const newSchool = { nama, npsn, bentuk, status, kecamatan: kec, desa, alamat, lat, lng };
  SCHOOLS.unshift(newSchool);
  _added++;

  selectedIdx = 0;
  syncAfterDataChange();
  resetTambahForm();
  showMsg('t-msg', `✓ "${nama}" berhasil ditambahkan ke peta!`, true);

  if (lat && lng) {
    map.flyTo([lat, lng], 15, { duration: 0.7 });
    setTimeout(() => markerMap[0] && markerMap[0].openPopup(), 750);
  }
}

// ── 2. UBAH DATA ──
function searchForEdit(q) {
  const listEl = document.getElementById('u-results');
  const term = q.trim().toLowerCase();
  const matches = SCHOOLS.map((s, idx) => ({ s, idx }))
    .filter(({ s }) => !term || `${s.nama} ${s.npsn} ${s.kecamatan}`.toLowerCase().includes(term))
    .slice(0, 25);

  if (!matches.length) {
    listEl.innerHTML = `<div style="font-size:11px;color:var(--muted);padding:8px;text-align:center">Tidak ditemukan sekolah yang cocok.</div>`;
    return;
  }

  listEl.innerHTML = matches.map(({ s, idx }) => {
    const cfg = BENTUK_CFG[s.bentuk] || { color: '#64748b' };
    return `
      <div class="epl-item" onclick="loadEditForm(${idx})">
        <div>
          <div class="epl-name">${esc(s.nama)}</div>
          <div class="epl-sub">NPSN: ${esc(s.npsn) || '—'} · Kec. ${esc(s.kecamatan)}</div>
        </div>
        <span class="epl-tag" style="background:${cfg.color}">${esc(s.bentuk)}</span>
      </div>
    `;
  }).join('');
}

function openEditFor(idx) {
  openDataPanel('ubah');
  loadEditForm(idx);
}

function loadEditForm(idx) {
  const s = SCHOOLS[idx];
  if (!s) return;
  populateKecSelect('u-kecamatan', false);

  const uKec = document.getElementById('u-kecamatan');
  if (s.kecamatan && !Array.from(uKec.options).some(o => o.value === s.kecamatan)) {
    const opt = document.createElement('option');
    opt.value = s.kecamatan; opt.textContent = s.kecamatan;
    uKec.appendChild(opt);
  }

  document.getElementById('u-idx').value = idx;
  document.getElementById('u-editing-badge').textContent = `Mengubah: ${s.nama} (${s.npsn || 'tanpa NPSN'})`;
  document.getElementById('u-nama').value      = s.nama || '';
  document.getElementById('u-npsn').value      = s.npsn || '';
  document.getElementById('u-bentuk').value    = s.bentuk || 'KB';
  document.getElementById('u-status').value    = s.status || 'SWASTA';
  uKec.value                                   = s.kecamatan || '';
  document.getElementById('u-desa').value      = s.desa || '';
  document.getElementById('u-alamat').value    = s.alamat || '';
  document.getElementById('u-lat').value       = s.lat ?? '';
  document.getElementById('u-lng').value       = s.lng ?? '';
  document.getElementById('u-msg').style.display = 'none';
  document.getElementById('u-form-wrap').style.display = 'block';
  document.getElementById('u-results').style.display = 'none';
}

function batalEdit() {
  cancelCoordPick();
  document.getElementById('u-form-wrap').style.display = 'none';
  document.getElementById('u-results').style.display = 'flex';
}

function simpanEdit() {
  const idx    = parseInt(document.getElementById('u-idx').value, 10);
  const s      = SCHOOLS[idx];
  if (!s) return;

  const nama   = document.getElementById('u-nama').value.trim().toUpperCase();
  const npsn   = document.getElementById('u-npsn').value.trim();
  const bentuk = document.getElementById('u-bentuk').value;
  const status = document.getElementById('u-status').value;
  const kec    = document.getElementById('u-kecamatan').value;
  const desa   = document.getElementById('u-desa').value.trim();
  const alamat = document.getElementById('u-alamat').value.trim();
  const lat    = parseCoord(document.getElementById('u-lat').value);
  const lng    = parseCoord(document.getElementById('u-lng').value);

  if (!nama) return showMsg('u-msg', 'Nama satuan pendidikan wajib diisi.', false);
  if (!npsn) return showMsg('u-msg', 'NPSN wajib diisi.', false);
  if (!kec)  return showMsg('u-msg', 'Kecamatan wajib dipilih.', false);
  if (SCHOOLS.some((item, i) => i !== idx && item.npsn && item.npsn === npsn)) {
    return showMsg('u-msg', `NPSN ${npsn} sudah digunakan oleh sekolah lain.`, false);
  }
  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    return showMsg('u-msg', 'Format koordinat tidak valid. Gunakan angka desimal.', false);
  }
  if ((lat !== null && lng === null) || (lat === null && lng !== null)) {
    return showMsg('u-msg', 'Latitude dan Longitude harus diisi keduanya atau dikosongkan keduanya.', false);
  }

  SCHOOLS[idx] = { nama, npsn, bentuk, status, kecamatan: kec, desa, alamat, lat, lng };
  _edited++;

  selectedIdx = idx;
  syncAfterDataChange();
  batalEdit();
  searchForEdit(document.getElementById('u-search').value);
  showMsg('u-msg', `✓ Perubahan pada "${nama}" berhasil disimpan!`, true);

  if (lat && lng) {
    map.flyTo([lat, lng], Math.max(map.getZoom(), 15), { duration: 0.7 });
    setTimeout(() => markerMap[idx] && markerMap[idx].openPopup(), 750);
  }
}

// ── 3. HAPUS DATA ──
function searchForDelete(q) {
  const listEl = document.getElementById('h-results');
  const term = q.trim().toLowerCase();
  const matches = SCHOOLS.map((s, idx) => ({ s, idx }))
    .filter(({ s }) => !term || `${s.nama} ${s.npsn} ${s.kecamatan}`.toLowerCase().includes(term))
    .slice(0, 25);

  if (!matches.length) {
    listEl.innerHTML = `<div style="font-size:11px;color:var(--muted);padding:8px;text-align:center">Tidak ditemukan sekolah yang cocok.</div>`;
    return;
  }

  listEl.innerHTML = matches.map(({ s, idx }) => {
    const cfg = BENTUK_CFG[s.bentuk] || { color: '#64748b' };
    return `
      <div class="epl-item del-hover" onclick="promptDelete(${idx})">
        <div>
          <div class="epl-name">${esc(s.nama)}</div>
          <div class="epl-sub">NPSN: ${esc(s.npsn) || '—'} · Kec. ${esc(s.kecamatan)}</div>
        </div>
        <span class="epl-tag" style="background:${cfg.color}">${esc(s.bentuk)}</span>
      </div>
    `;
  }).join('');
}

function openDeleteFor(idx) {
  openDataPanel('hapus');
  promptDelete(idx);
}

function promptDelete(idx) {
  const s = SCHOOLS[idx];
  if (!s) return;
  document.getElementById('h-idx').value = idx;
  document.getElementById('h-confirm-info').innerHTML = `
    <strong>${esc(s.nama)}</strong><br>
    NPSN: ${esc(s.npsn) || '—'} · Bentuk: ${esc(s.bentuk)} · Status: ${esc(s.status)}<br>
    Kec. ${esc(s.kecamatan)}${s.desa ? ', Desa ' + esc(s.desa) : ''}
  `;
  document.getElementById('h-confirm-box').style.display = 'block';
  document.getElementById('h-msg').style.display = 'none';
}

function batalHapus() {
  document.getElementById('h-confirm-box').style.display = 'none';
}

function konfirmasiHapus() {
  const idx = parseInt(document.getElementById('h-idx').value, 10);
  const s = SCHOOLS[idx];
  if (!s) return;

  const deletedName = s.nama;
  SCHOOLS.splice(idx, 1);
  _deleted++;

  if (selectedIdx === idx) selectedIdx = null;
  else if (selectedIdx > idx) selectedIdx--;

  map.closePopup();
  batalHapus();
  syncAfterDataChange();
  searchForDelete(document.getElementById('h-search').value);
  showMsg('h-msg', `✓ "${deletedName}" telah dihapus dari peta.`, true);
}

// ── 4. UNDUH / EXPORT ──
function exportJSON() {
  const blob = new Blob([JSON.stringify(SCHOOLS, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'schools.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportCSV(onlyFiltered = false) {
  const rows = onlyFiltered ? filtered.map(x => x.s) : SCHOOLS;
  const headers = ['nama', 'npsn', 'bentuk', 'status', 'kecamatan', 'desa', 'alamat', 'lat', 'lng'];
  const escapeCsv = v => {
    const str = v == null ? '' : String(v).replace(/"/g, '""');
    return /[",

]/.test(str) ? `"${str}"` : str;
  };
  const csv = [
    headers.join(','),
    ...rows.map(s => headers.map(h => escapeCsv(s[h])).join(','))
  ].join('\n');

  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = onlyFiltered ? 'data-paud-pnf-ciamis-filter.csv' : 'data-paud-pnf-ciamis-semua.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
