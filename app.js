(function () {
  const APPS_SCRIPT_WEB_APP_URL = "https://script.google.com/macros/s/AKfycby0PTjG5Dureb1komzO6FmZljOQ2krq6t9kypiA54scJ5SEvly6XV-lkSncZ-Q5wHdVlA/exec";
  const STORAGE_SPLIT_KEY = "hni_split_left_width_px_v1";

  let metaState = null;
  let verifiedPasscode = "";
  let autoTimer = null;
  let currentZoomFactor = 1.0;
  let latestDashboardData = null;
  let activeEvalFilter = "ALL"; // ALL | DAT | KD

  // --- Gọi API Apps Script qua JSONP (tương thích Vercel / trình duyệt) ---
  function callBackendApi(action, params, timeoutMs) {
    const limitMs = timeoutMs || 45000;

    return new Promise(function (resolve, reject) {
      if (!APPS_SCRIPT_WEB_APP_URL || APPS_SCRIPT_WEB_APP_URL.indexOf("https://script.google.com/") !== 0) {
        reject(new Error("Chưa cấu hình APPS_SCRIPT_WEB_APP_URL hợp lệ trong file app.js."));
        return;
      }

      const cbName = "__hni_cb_" + Date.now() + "_" + Math.floor(Math.random() * 100000);
      const url = new URL(APPS_SCRIPT_WEB_APP_URL);
      url.searchParams.set("action", action);
      url.searchParams.set("callback", cbName);

      if (params && typeof params === "object") {
        Object.keys(params).forEach(function (key) {
          if (params[key] !== undefined && params[key] !== null) {
            url.searchParams.set(key, String(params[key]));
          }
        });
      }

      let finished = false;
      const script = document.createElement("script");
      const timer = setTimeout(function () {
        if (finished) return;
        finished = true;
        cleanup();
        reject(new Error("Quá thời gian chờ (" + Math.round(limitMs / 1000) + "s) từ Google Apps Script."));
      }, limitMs);

      function cleanup() {
        clearTimeout(timer);
        if (script.parentNode) script.parentNode.removeChild(script);
        try {
          delete window[cbName];
        } catch (e) {
          window[cbName] = undefined;
        }
      }

      window[cbName] = function (res) {
        if (finished) return;
        finished = true;
        cleanup();
        if (res && res.__error) {
          reject(new Error(res.__error));
        } else {
          resolve(res);
        }
      };

      script.src = url.toString();
      script.async = true;
      script.onerror = function () {
        if (finished) return;
        finished = true;
        cleanup();
        reject(new Error("Không tải được script phản hồi từ Apps Script (kiểm tra quyền Who has access: Anyone)."));
      };

      document.head.appendChild(script);
    });
  }

  // --- Navigation: Dashboard | Lọc dữ liệu | Lọc trùng ---
  const tabDashboardBtn = document.getElementById("tabDashboardBtn");
  const toolsDropdownWrap = document.getElementById("toolsDropdownWrap");
  const toolsDropdownBtn = document.getElementById("toolsDropdownBtn");
  const toolsMenu = document.getElementById("toolsMenu");
  const openFilterToolMenuItem = document.getElementById("openFilterToolMenuItem");
  const openDedupToolMenuItem = document.getElementById("openDedupToolMenuItem");
  const splitWorkspace = document.getElementById("splitWorkspace");
  const filterWorkspace = document.getElementById("filterWorkspace");
  const dedupWorkspace = document.getElementById("dedupWorkspace");

  function switchMainView(viewName) {
    splitWorkspace.style.display = "none";
    filterWorkspace.classList.remove("active");
    dedupWorkspace.classList.remove("active");
    tabDashboardBtn.classList.remove("active");
    toolsDropdownBtn.classList.remove("active");
    openFilterToolMenuItem.classList.remove("active");
    openDedupToolMenuItem.classList.remove("active");

    if (viewName === "filter") {
      toolsDropdownBtn.classList.add("active");
      openFilterToolMenuItem.classList.add("active");
      filterWorkspace.classList.add("active");
    } else if (viewName === "dedup") {
      toolsDropdownBtn.classList.add("active");
      openDedupToolMenuItem.classList.add("active");
      dedupWorkspace.classList.add("active");
    } else {
      tabDashboardBtn.classList.add("active");
      splitWorkspace.style.display = "";
      applySavedSplitWidth();
    }
    toolsMenu.classList.remove("open");
    toolsDropdownBtn.setAttribute("aria-expanded", "false");
  }

  tabDashboardBtn.addEventListener("click", function () {
    switchMainView("dashboard");
  });

  toolsDropdownBtn.addEventListener("click", function (e) {
    e.stopPropagation();
    const isOpen = toolsMenu.classList.toggle("open");
    toolsDropdownBtn.setAttribute("aria-expanded", String(isOpen));
  });

  document.addEventListener("click", function (e) {
    if (!toolsDropdownWrap.contains(e.target)) {
      toolsMenu.classList.remove("open");
      toolsDropdownBtn.setAttribute("aria-expanded", "false");
    }
  });

  openFilterToolMenuItem.addEventListener("click", function () {
    switchMainView("filter");
  });

  openDedupToolMenuItem.addEventListener("click", function () {
    switchMainView("dedup");
  });

  // --- Split Resizer ---
  const leftPane = document.getElementById("leftPane");
  const rightPane = document.getElementById("rightPane");
  const resizer = document.getElementById("splitResizer");
  const resetSplitBtn = document.getElementById("resetSplitBtn");

  const MIN_LEFT = 300;
  const MIN_RIGHT = 320;
  const RESIZER_SIZE = 18;

  function applySavedSplitWidth() {
    if (!splitWorkspace || !leftPane || !resizer) return;
    if (document.body.classList.contains("is-resizing")) return;
    if (window.innerWidth <= 960) {
      leftPane.style.width = "";
      return;
    }
    const saved = Number(localStorage.getItem(STORAGE_SPLIT_KEY));
    const totalW = splitWorkspace.clientWidth;
    if (saved && totalW > MIN_LEFT + MIN_RIGHT + RESIZER_SIZE) {
      const clamped = Math.max(MIN_LEFT, Math.min(saved, totalW - MIN_RIGHT - RESIZER_SIZE));
      leftPane.style.width = clamped + "px";
    }
  }

  function setEqualSplit() {
    if (!splitWorkspace || !leftPane || window.innerWidth <= 960) return;
    const half = Math.max(MIN_LEFT, Math.floor((splitWorkspace.clientWidth - RESIZER_SIZE) * 0.5));
    leftPane.style.width = half + "px";
    localStorage.setItem(STORAGE_SPLIT_KEY, String(half));
  }

  if (resizer && splitWorkspace && leftPane && rightPane) {
    let isDragging = false;
    let startX = 0;
    let startLeftWidth = 0;
    let nextLeft = 0;
    let frameId = 0;

    function paintWidth() {
      frameId = 0;
      leftPane.style.width = nextLeft + "px";
    }

    resizer.addEventListener("pointerdown", function (e) {
      if (window.innerWidth <= 960) return;
      isDragging = true;
      startX = e.clientX;
      startLeftWidth = leftPane.getBoundingClientRect().width;
      nextLeft = startLeftWidth;
      leftPane.style.transition = "none";
      resizer.classList.add("dragging");
      document.body.classList.add("is-resizing");
      resizer.setPointerCapture(e.pointerId);
    });

    resizer.addEventListener("pointermove", function (e) {
      if (!isDragging) return;
      const totalW = splitWorkspace.clientWidth;
      const deltaX = e.clientX - startX;
      const maxLeft = Math.max(MIN_LEFT, totalW - MIN_RIGHT - RESIZER_SIZE);
      nextLeft = Math.max(MIN_LEFT, Math.min(startLeftWidth + deltaX, maxLeft));
      if (!frameId) frameId = requestAnimationFrame(paintWidth);
    });

    function stopDragging(e) {
      if (!isDragging) return;
      isDragging = false;
      if (frameId) cancelAnimationFrame(frameId);
      paintWidth();
      leftPane.style.transition = "";
      resizer.classList.remove("dragging");
      document.body.classList.remove("is-resizing");
      if (e && resizer.hasPointerCapture && resizer.hasPointerCapture(e.pointerId)) {
        resizer.releasePointerCapture(e.pointerId);
      }
      const curW = Math.round(leftPane.getBoundingClientRect().width);
      if (curW >= MIN_LEFT) {
        localStorage.setItem(STORAGE_SPLIT_KEY, String(curW));
      }
    }

    resizer.addEventListener("pointerup", stopDragging);
    resizer.addEventListener("pointercancel", stopDragging);
    resizer.addEventListener("dblclick", setEqualSplit);
  }

  if (resetSplitBtn) resetSplitBtn.addEventListener("click", setEqualSplit);
  window.addEventListener("resize", applySavedSplitWidth);
  applySavedSplitWidth();

  // --- Zoom Modal ---
  const zoomModal = document.getElementById("zoomModal");
  const zoomModalTitle = document.getElementById("zoomModalTitle");
  const zoomModalContent = document.getElementById("zoomModalContent");
  const zoomScaleLabel = document.getElementById("zoomScaleLabel");

  function applyZoomFactor() {
    zoomModalContent.style.transform = "scale(" + currentZoomFactor.toFixed(2) + ")";
    zoomScaleLabel.textContent = Math.round(currentZoomFactor * 100) + "%";
  }

  function openZoomModal(targetId, titleText) {
    const srcEl = document.getElementById(targetId);
    if (!srcEl) return;
    zoomModalTitle.textContent = titleText || "Xem chi tiết";
    zoomModalContent.innerHTML = srcEl.innerHTML;
    currentZoomFactor = 1.0;
    applyZoomFactor();
    zoomModal.classList.add("open");
  }

  function closeZoomModal() {
    zoomModal.classList.remove("open");
  }

  document.querySelectorAll(".icon-action-btn[data-zoom-target]").forEach(btn => {
    btn.addEventListener("click", function () {
      openZoomModal(btn.getAttribute("data-zoom-target"), btn.getAttribute("data-zoom-title"));
    });
  });

  document.getElementById("zoomInBtn").addEventListener("click", function () {
    currentZoomFactor = Math.min(2.2, currentZoomFactor + 0.15);
    applyZoomFactor();
  });

  document.getElementById("zoomOutBtn").addEventListener("click", function () {
    currentZoomFactor = Math.max(0.7, currentZoomFactor - 0.15);
    applyZoomFactor();
  });

  document.getElementById("closeZoomBtn").addEventListener("click", closeZoomModal);
  zoomModal.addEventListener("click", function (e) {
    if (e.target === zoomModal) closeZoomModal();
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && zoomModal.classList.contains("open")) {
      closeZoomModal();
    }
  });

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normalizeFold(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .trim();
  }

  function normalizeEvalToken(val) {
    const norm = String(val || "").trim().toUpperCase().replace(/\s+/g, "");
    if (norm === "ĐẠT" || norm === "DAT") return "DAT";
    if (norm === "KĐ" || norm === "KD") return "KD";
    return "";
  }

  function copyTextToClipboard(txt) {
    if (!txt) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).catch(() => {});
    } else {
      const ta = document.createElement("textarea");
      ta.value = txt;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
  }

  function renderEvalCell(cellVal, isEvalCol) {
    const clean = String(cellVal || "").trim();
    if (!clean) return "<td></td>";

    const kind = normalizeEvalToken(clean);
    if (isEvalCol || kind) {
      if (kind === "KD") {
        return '<td><span class="eval-badge eval-kd">' + escapeHtml(clean) + "</span></td>";
      }
      if (kind === "DAT") {
        return '<td><span class="eval-badge eval-dat">' + escapeHtml(clean) + "</span></td>";
      }
    }
    return "<td>" + escapeHtml(clean) + "</td>";
  }

  function renderBarChartSvg(items, seriesList, compactMode) {
    if (!Array.isArray(items) || !items.length) {
      return '<div style="text-align:center;color:#64748b;padding:14px;font-size:12px;">Không có dữ liệu biểu đồ.</div>';
    }

    const maxRaw = items.reduce((acc, it) => {
      seriesList.forEach(s => {
        const v = Number(it[s.key] || 0);
        if (v > acc) acc = v;
      });
      return acc;
    }, 0);

    const maxY = Math.max(20, Math.ceil((maxRaw * 1.15) / 10) * 10);
    const padTop = 10;
    const padBottom = compactMode ? 68 : 80;
    const plotH = compactMode ? 115 : 120;
    const chartH = padTop + plotH + padBottom;
    const padLeft = 32;
    const padRight = compactMode ? 48 : 78;

    const barW = compactMode ? 6 : 7.5;
    const gapInside = 1.5;
    const perGroupBarSpan = seriesList.length * barW + (seriesList.length - 1) * gapInside;
    const minGroupW = perGroupBarSpan + (compactMode ? 22 : 24);
    const totalW = Math.max(compactMode ? 420 : 680, padLeft + padRight + items.length * minGroupW);
    const actualGroupW = (totalW - padLeft - padRight) / items.length;

    const legendHtml = '<div class="chart-legend">' +
      seriesList.map(s =>
        '<span class="legend-item"><span class="legend-dot" style="background:' + s.color + ';"></span>' +
        escapeHtml(s.label) + "</span>"
      ).join("") +
      "</div>";

    let gridLines = "";
    for (let t = 0; t <= 4; t++) {
      const val = Math.round((maxY / 4) * t);
      const y = padTop + plotH - (val / maxY) * plotH;
      gridLines += '<line x1="' + padLeft + '" y1="' + y + '" x2="' + (totalW - padRight) + '" y2="' + y + '" stroke="#e2e8f0" stroke-width="1" />';
      gridLines += '<text x="' + (padLeft - 4) + '" y="' + (y + 3) + '" text-anchor="end" font-size="8.5" fill="#64748b">' + val + "%</text>";
    }

    const baseAxisY = padTop + plotH;
    const angleDeg = compactMode ? 28 : 34;
    const fontSize = 8.5;

    let barsHtml = "";
    items.forEach((it, idx) => {
      const groupCenterX = padLeft + idx * actualGroupW + actualGroupW / 2;
      const gx = groupCenterX - perGroupBarSpan / 2;

      seriesList.forEach((s, sIdx) => {
        const val = Number(it[s.key] || 0);
        const h = Math.max(0, (val / maxY) * plotH);
        const bx = gx + sIdx * (barW + gapInside);
        const by = baseAxisY - h;
        barsHtml += '<rect x="' + bx + '" y="' + by + '" width="' + barW + '" height="' + h + '" fill="' + s.color + '" rx="1.5"><title>' +
          escapeHtml(it.label + " - " + s.label + ": " + val.toFixed(1) + "%") + "</title></rect>";
      });

      const fullLabel = String(it.label || "").trim();
      const labelX = groupCenterX - 2;
      const labelY = baseAxisY + 8;
      barsHtml += '<text x="' + labelX + '" y="' + labelY + '" text-anchor="start" font-size="' + fontSize + '" fill="#1e293b" transform="rotate(' + angleDeg + ' ' + labelX + ' ' + labelY + ')">' +
        escapeHtml(fullLabel) + "</text>";
    });

    const svg = '<svg viewBox="0 0 ' + totalW + ' ' + chartH + '" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">' +
      gridLines + barsHtml + "</svg>";

    return legendHtml + '<div class="chart-fit-wrap">' + svg + "</div>";
  }

  function renderVtoAmBlocks(overview) {
    const ov = overview || {};
    const b2Title = "2. " + (ov.title || "So sánh Team 3 miền");
    document.getElementById("block2Title").textContent = b2Title;
    const b2ZoomBtn = document.querySelector('[data-zoom-target="block2Container"]');
    if (b2ZoomBtn) b2ZoomBtn.setAttribute("data-zoom-title", b2Title);

    document.getElementById("block1Container").innerHTML = renderBarChartSvg(
      ov.memberChart || [],
      [
        { key: "slcv", label: "Tỷ lệ SLCV", color: "#2563eb" },
        { key: "slkh", label: "Tỷ lệ SLKH", color: "#dc2626" },
        { key: "totalKpi", label: "Tổng KPI", color: "#f59e0b" }
      ],
      false
    );

    const headers = ov.headers || [];
    const rows = ov.rows || [];
    const b2El = document.getElementById("block2Container");

    if (!headers.length || !rows.length) {
      b2El.innerHTML = '<div style="text-align:center;color:#64748b;padding:14px;font-size:12px;">Chưa có dữ liệu bảng V → AM.</div>';
    } else {
      const evalIdx = headers.findIndex(h => {
        const u = String(h || "").trim().toUpperCase();
        return u.includes("ĐÁNH GIÁ") || u.includes("DANH GIA");
      });

      const ths = headers.map(h => "<th>" + escapeHtml(h) + "</th>").join("");
      const trs = rows.map(r => {
        const tds = r.map((val, cIdx) => renderEvalCell(val, cIdx === evalIdx)).join("");
        return "<tr>" + tds + "</tr>";
      }).join("");

      b2El.innerHTML = '<table class="compact-team-table"><thead><tr>' + ths + "</tr></thead><tbody>" + trs + "</tbody></table>";
    }

    document.getElementById("block3Container").innerHTML = renderBarChartSvg(
      ov.teamChart || [],
      [
        { key: "slcv", label: "Tỷ lệ SLCV", color: "#2563eb" },
        { key: "slkh", label: "Tỷ lệ SLKH", color: "#dc2626" },
        { key: "dat", label: "Tỷ lệ đạt", color: "#f59e0b" }
      ],
      true
    );
  }

  function showErrorState(msg) {
    const safeMsg = escapeHtml(msg || "Không tải được dữ liệu từ Google Apps Script.");
    document.getElementById("lastSyncText").textContent = "Lỗi tải dữ liệu";
    document.getElementById("metaSubtitle").textContent = safeMsg;
    document.getElementById("shiftTableBody").innerHTML =
      '<tr><td colspan="5"><div class="err-box">' + safeMsg + "</div></td></tr>";
    document.getElementById("kpiSectionsContainer").innerHTML =
      '<div class="err-box">' + safeMsg + "</div>";
    document.getElementById("block1Container").innerHTML = '<div class="err-box">' + safeMsg + "</div>";
    document.getElementById("block2Container").innerHTML = '<div class="err-box">' + safeMsg + "</div>";
    document.getElementById("block3Container").innerHTML = '<div class="err-box">' + safeMsg + "</div>";
  }

  const staffQuickSearchInput = document.getElementById("staffQuickSearchInput");
  const kpiFilterButtons = Array.from(document.querySelectorAll(".kpi-filter-btn"));

  // --- Bộ lọc ngày cho bảng lịch làm ---
  let selectedDay = 0;     // 0 = hôm nay
  let monthShifts = null;  // ca cả tháng, tải sẵn
  let dayRequestId = 0;
  let dayError = "";

  let calInfo = null; // { today, month, year }

  // --- Tab nhóm cho bảng Tổng hợp: Tổng đài / KAT ---
  const TEAM_TABS = [
    { id: "tongdai", label: "Tổng đài" },
    { id: "kat", label: "KAT" }
  ];
  let selectedTeam = "tongdai";
  try {
    const savedTeam = localStorage.getItem("hni_team_v1");
    if (TEAM_TABS.some(t => t.id === savedTeam)) selectedTeam = savedTeam;
  } catch (e) {}

  function injectTeamTabStyles() {
    if (document.getElementById("hniTeamTabStyles")) return;
    const st = document.createElement("style");
    st.id = "hniTeamTabStyles";
    st.textContent =
      "#shiftTeamTabs{display:inline-flex;gap:6px;margin-left:8px;margin-right:auto;vertical-align:middle}" +
      "#shiftTeamTabs + #shiftDayBtn{margin-left:0}" +
      "#shiftTeamTabs button{padding:4px 12px;font:600 12px inherit;font-family:inherit;line-height:1.25;color:#1e293b;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px rgba(15,23,42,.05);transition:background-color .15s,color .15s,border-color .15s}" +
      "#shiftTeamTabs button:hover{border-color:#2563eb;color:#2563eb}" +
      "#shiftTeamTabs button.active,#shiftTeamTabs button.active:hover{background:#2563eb;border-color:#2563eb;color:#fff}";
    document.head.appendChild(st);
  }

  // Đặt 2 nút ngay trước nút chọn ngày (khoảng trống bên phải "Lịch làm")
  function ensureTeamTabs() {
    let box = document.getElementById("shiftTeamTabs");
    if (!box) {
      const dayBtn = document.getElementById("shiftDayBtn");
      if (!dayBtn) return; // chưa có nút ngày, lần render sau sẽ gắn
      injectTeamTabStyles();
      box = document.createElement("div");
      box.id = "shiftTeamTabs";
      box.setAttribute("role", "group");
      box.setAttribute("aria-label", "Chọn nhóm nhân sự");
      box.innerHTML = TEAM_TABS.map(t =>
        '<button type="button" data-team="' + t.id + '">' + escapeHtml(t.label) + "</button>"
      ).join("");
      dayBtn.insertAdjacentElement("beforebegin", box);

      // Nút "Lịch làm" bỏ margin-right:auto để 2 nút nằm sát bên cạnh
      const sheetBtn = document.querySelector('[data-sheet-nav="summary-schedule"]');
      if (sheetBtn) sheetBtn.style.marginRight = "0";

      box.addEventListener("click", function (e) {
        const btn = e.target.closest("button[data-team]");
        if (!btn || btn.dataset.team === selectedTeam) return;
        selectedTeam = btn.dataset.team;
        try { localStorage.setItem("hni_team_v1", selectedTeam); } catch (err) {}
        renderShiftTable(latestDashboardData);
        renderMemberChart(latestDashboardData);
        window.dispatchEvent(new Event("hni:team-change"));
      });
    }
    Array.from(box.querySelectorAll("button[data-team]")).forEach(b => {
      const on = b.dataset.team === selectedTeam;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  // Cho CS Quality Dashboard biết tab nào đang chọn
  window.hniGetTeamMsList = function () {
    return latestDashboardData ? getTeamRows(latestDashboardData).map(r => String(r.ms || "").trim()) : [];
  };

  // Biểu đồ 1 chạy theo tab đang chọn
  function getMemberChartItems(data) {
    if (selectedTeam === "tongdai") {
      return (data.extraOverview && data.extraOverview.memberChart) || [];
    }
    const sections = Array.isArray(data.kpiSections) ? data.kpiSections : [];
    const sec = sections.find(x => /kat/i.test(String(x.teamName || "")));
    if (!sec || !Array.isArray(sec.headers) || !Array.isArray(sec.rows)) return [];
    const h = sec.headers.map(x => String(x || "").trim().toLowerCase());
    const iMs = h.findIndex(x => x.includes("mã số") || x === "ms");
    const iName = h.findIndex(x => x.includes("nhân sự") || x.includes("họ tên"));
    const iSlcv = h.findIndex(x => x.includes("tỷ lệ slcv"));
    const iSlkh = h.findIndex(x => x.includes("tỷ lệ slkh"));
    const iKpi = h.findIndex(x => x.includes("tổng kpi"));
    const pct = v => {
      const n = parseFloat(String(v == null ? "" : v).replace("%", "").replace(",", ".").trim());
      return isNaN(n) ? 0 : n;
    };
    return sec.rows
      .filter(r => iMs >= 0 && /^\d{3,6}$/.test(String(r[iMs] || "").trim()))
      .map(r => ({
        label: String((iName >= 0 ? r[iName] : "") || r[iMs] || "").trim(),
        slcv: iSlcv >= 0 ? pct(r[iSlcv]) : 0,
        slkh: iSlkh >= 0 ? pct(r[iSlkh]) : 0,
        totalKpi: iKpi >= 0 ? pct(r[iKpi]) : 0
      }));
  }

  function renderMemberChart(data) {
    if (!data) return;
    const el = document.getElementById("block1Container");
    if (!el) return;
    el.innerHTML = renderBarChartSvg(
      getMemberChartItems(data),
      [
        { key: "slcv", label: "Tỷ lệ SLCV", color: "#2563eb" },
        { key: "slkh", label: "Tỷ lệ SLKH", color: "#dc2626" },
        { key: "totalKpi", label: "Tổng KPI", color: "#f59e0b" }
      ],
      false
    );
  }

  // Lấy danh sách nhân sự theo tab đang chọn
  function getTeamRows(data) {
    if (Array.isArray(data.groups)) {
      const g = data.groups.find(x => x.id === selectedTeam);
      return g && Array.isArray(g.rows) ? g.rows : [];
    }
    // Dữ liệu cũ (chưa có groups)
    if (selectedTeam === "tongdai") return Array.isArray(data.shiftRows) ? data.shiftRows : [];
    return buildTeamRowsFromKpi(data, /kat/i);
  }

  // Dự phòng: dựng danh sách từ bảng KPI của team (chưa có ca trực)
  function buildTeamRowsFromKpi(data, teamRegex) {
    const sections = Array.isArray(data.kpiSections) ? data.kpiSections : [];
    const sec = sections.find(x => teamRegex.test(String(x.teamName || "")));
    if (!sec || !Array.isArray(sec.headers) || !Array.isArray(sec.rows)) return [];
    const h = sec.headers.map(x => String(x || "").trim().toLowerCase());
    const iMs = h.findIndex(x => x.includes("mã số") || x === "ms");
    const iName = h.findIndex(x => x.includes("nhân sự") || x.includes("họ tên"));
    const iLevel = h.findIndex(x => x === "mức");
    const iKpi = h.findIndex(x => x.includes("tổng kpi"));
    if (iMs < 0 || iName < 0) return [];
    return sec.rows
      .filter(r => /^\d{3,6}$/.test(String(r[iMs] || "").trim()))
      .map(r => ({
        ms: String(r[iMs]).trim(),
        name: String(r[iName] || "").trim(),
        level: iLevel >= 0 ? String(r[iLevel] || "").trim() : "—",
        kpi: iKpi >= 0 ? String(r[iKpi] || "").trim() : "—",
        shiftItems: []
      }));
  }

  function pad2(n) { return ("0" + n).slice(-2); }

  function injectCalendarStyles() {
    if (document.getElementById("hniCalStyles")) return;
    const st = document.createElement("style");
    st.id = "hniCalStyles";
    st.textContent =
      "#shiftDayBtn{margin-left:auto;margin-right:10px;padding:4px 12px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#0f172a;font:600 12px inherit;font-family:inherit;cursor:pointer}" +
      "#shiftCalendar{position:fixed;z-index:9999;width:300px;box-sizing:border-box;padding:12px;background:#fff;color:#000;border:1px solid #cbd5e1;border-radius:10px;box-shadow:0 10px 28px rgba(15,23,42,.18)}" +
      "#shiftCalendar[hidden]{display:none}" +
      "#shiftCalendar .cal-title{font-weight:700;font-size:14px;margin:2px 4px 10px}" +
      "#shiftCalendar .cal-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;text-align:center;font-size:13px}" +
      "#shiftCalendar .cal-grid>*{height:36px;line-height:36px;padding:0}" +
      "#shiftCalendar button{border:0;border-radius:50%;background:none;color:#000;font:inherit;cursor:pointer}" +
      "#shiftCalendar button:hover:enabled{background:#e2e8f0}" +
      "#shiftCalendar button:disabled{color:#a0a8b4;cursor:default}" +
      "#shiftCalendar button.is-today{box-shadow:inset 0 0 0 1px #2563eb}" +
      "#shiftCalendar button.is-selected,#shiftCalendar button.is-selected:hover{background:#2563eb;color:#fff}";
    document.head.appendChild(st);
  }

  function renderCalendar() {
    const pop = document.getElementById("shiftCalendar");
    if (!pop || !calInfo) return;
    const { today, month, year } = calInfo;
    const names = ["Một", "Hai", "Ba", "Tư", "Năm", "Sáu", "Bảy", "Tám", "Chín", "Mười", "Mười Một", "Mười Hai"];
    const lead = (new Date(year, month - 1, 1).getDay() + 6) % 7; // tuần bắt đầu từ Thứ 2
    const count = new Date(year, month, 0).getDate();
    let html = '<div class="cal-title">Tháng ' + names[month - 1] + " " + year + '</div><div class="cal-grid">';
    ["H", "B", "T", "N", "S", "B", "C"].forEach(w => { html += "<strong>" + w + "</strong>"; });
    for (let i = 0; i < Math.ceil((lead + count) / 7) * 7; i++) {
      const date = new Date(year, month - 1, i - lead + 1);
      const d = date.getDate();
      if (date.getMonth() !== month - 1) {
        html += '<button type="button" disabled>' + d + "</button>";
        continue;
      }
      const cls = (d === today ? "is-today " : "") + (d === (selectedDay || today) ? "is-selected" : "");
      html += '<button type="button" class="' + cls + '" data-day="' + d + '">' + d + "</button>";
    }
    pop.innerHTML = html + "</div>";
  }

  function updateDayButton() {
    const btn = document.getElementById("shiftDayBtn");
    if (!btn || !calInfo) return;
    const day = selectedDay || calInfo.today;
    const weekday = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"][new Date(calInfo.year, calInfo.month - 1, day).getDay()];
    btn.textContent = "📅 " + weekday + ", " + pad2(day) + "/" + pad2(calInfo.month) + (selectedDay ? "" : " (hôm nay)");
  }

  function getDayButton() {
    let btn = document.getElementById("shiftDayBtn");
    if (btn) return btn;
    const anchor = document.querySelector('[data-sheet-nav="summary-schedule"]');
    if (!anchor) return null;
    injectCalendarStyles();
    btn = document.createElement("button");
    btn.id = "shiftDayBtn";
    btn.type = "button";
    anchor.insertAdjacentElement("afterend", btn);

    const pop = document.createElement("div");
    pop.id = "shiftCalendar";
    pop.hidden = true;
    document.body.appendChild(pop);

    btn.addEventListener("click", function () {
      pop.hidden = !pop.hidden;
      if (pop.hidden) return;
      renderCalendar();
      const rect = btn.getBoundingClientRect();
      pop.style.top = rect.bottom + 6 + "px";
      pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 308)) + "px";
    });
    pop.addEventListener("click", function (e) {
      const cell = e.target.closest("button[data-day]");
      if (!cell) return;
      const day = Number(cell.dataset.day);
      selectedDay = day === calInfo.today ? 0 : day;
      pop.hidden = true;
      updateDayButton();
      renderShiftTable(latestDashboardData);
      if (selectedDay && !getDayShifts()) loadMonthShifts(false);
    });
    document.addEventListener("click", function (e) {
      if (!pop.contains(e.target) && e.target !== btn) pop.hidden = true;
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape") pop.hidden = true; });
    window.addEventListener("scroll", () => { pop.hidden = true; }, true);
    window.addEventListener("resize", () => { pop.hidden = true; });
    return btn;
  }

  function fillDaySelect(dateLabel) {
    const parts = String(dateLabel || "").split("/").map(Number);
    if (!getDayButton() || parts.length !== 3) return;
    // Sang tháng mới thì quay về hôm nay
    if (calInfo && (calInfo.month !== parts[1] || calInfo.year !== parts[2])) selectedDay = 0;
    calInfo = { today: parts[0], month: parts[1], year: parts[2] };
    if (selectedDay === calInfo.today) selectedDay = 0;
    updateDayButton();
    renderCalendar();
  }

  // Lấy nhanh qua Vercel; onData có thể chạy 2 lần (bản đệm, rồi bản mới)
  function fetchFast(action, forceRefresh, onData) {
    const direct = () => callBackendApi(action, { forceRefresh: forceRefresh ? "1" : "0" }, 45000).then(onData);
    if (forceRefresh) return direct();
    return fetch("/api/data?action=" + action)
      .then(r => { if (!r.ok) throw new Error("proxy " + r.status); return r.json(); })
      .then(data => {
        onData(data);
        // Bản đệm cũ hơn 3 phút thì lấy thêm bản mới, lỗi thì giữ bản đang có
        if (Date.now() - data.fetchedAt > 180000) return direct().catch(() => {});
      }, direct);
  }

  function getDayShifts() {
    const label = String((latestDashboardData && latestDashboardData.dateLabel) || "").slice(3);
    if (!monthShifts || monthShifts.monthLabel !== label) return null;
    return monthShifts.days[selectedDay] || null;
  }

  function loadMonthShifts(forceRefresh) {
    const requestId = ++dayRequestId;
    dayError = "";
    fetchFast("getShiftMonth", forceRefresh, res => {
        if (requestId !== dayRequestId) return;
        monthShifts = res;
        try { localStorage.setItem("hni_month_v1", JSON.stringify(res)); } catch (e) {}
        if (selectedDay) renderShiftTable(latestDashboardData);
      })
      .catch(err => {
        if (requestId !== dayRequestId) return;
        dayError = err && err.message ? err.message : String(err);
        if (selectedDay) renderShiftTable(latestDashboardData);
      });
  }

  function renderShiftTable(data) {
    if (!data) return;
    ensureTeamTabs();
    const allShiftRows = getTeamRows(data);
    document.getElementById("shiftCountLabel").textContent = allShiftRows.length + " nhân sự";

    const tbody = document.getElementById("shiftTableBody");
    const dayShifts = selectedDay ? getDayShifts() : null;
    const waiting = selectedDay && !dayShifts;
    if (waiting) {
      const msg = dayError ? "Không tải được lịch: " + dayError
        : (monthShifts ? "Chưa có lịch cho ngày này." : "Đang tải lịch làm...");
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#64748b;padding:16px;">' + escapeHtml(msg) + "</td></tr>";
    } else if (!allShiftRows.length) {
      const emptyMsg = !Array.isArray(data.groups) && selectedTeam !== "tongdai"
        ? "Đang cập nhật dữ liệu nhóm này..." : "Không có dữ liệu ca trực.";
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#64748b;padding:16px;">' + escapeHtml(emptyMsg) + "</td></tr>";
    } else {
      tbody.innerHTML = allShiftRows.map(r => {
        const badges = ((selectedDay ? dayShifts[r.ms] : r.shiftItems) || [])
          .map(item => {
            const rawText = String(item && item.text ? item.text : "").trim();
            const upperText = rawText.toUpperCase();
            let shiftType = String(item && item.type ? item.type : "hcs").toLowerCase();

            if (
              shiftType === "p" ||
              upperText === "P" ||
              /^P(\b|[\s(\-\/])/.test(upperText) ||
              upperText === "PHÉP" ||
              upperText === "PHEP"
            ) {
              shiftType = "p";
            }

            const cls = "shift-badge shift-" + escapeHtml(shiftType);
            return '<span class="' + cls + '">' + escapeHtml(rawText) + "</span>";
          })
          .join("");

        return (
          "<tr>" +
            '<td><span class="pill-ms">' + escapeHtml(r.ms) + "</span></td>" +
            '<td style="font-weight:600;">' + escapeHtml(r.name) + "</td>" +
            '<td><span class="pill-level">' + escapeHtml(r.level || "—") + "</span></td>" +
            '<td><div class="shift-list">' + badges + "</div></td>" +
            '<td>' + renderKpiPill(r.kpi) + "</td>" +
          "</tr>"
        );
      }).join("");
    }
  }

  // Màu cột KPI: < 100% => đỏ #610000, >= 100% => xanh #3E5F44
  function renderKpiPill(kpiRaw) {
    const text = String(kpiRaw == null ? "" : kpiRaw).trim();
    let numStr = text.replace("%", "").trim();
    if (numStr.indexOf(",") >= 0) numStr = numStr.replace(/\./g, "").replace(",", ".");
    const num = parseFloat(numStr);
    if (!text || !/\d/.test(text) || isNaN(num)) {
      return '<span class="pill-kpi">' + escapeHtml(text || "—") + "</span>";
    }
    const bg = num >= 100 ? "#3E5F44" : "#610000";
    return (
      '<span class="pill-kpi" style="background:' + bg + ";color:#fff;border-color:" + bg + ';">' +
      escapeHtml(text) +
      "</span>"
    );
  }

  function rowMatchesEvalFilter(cells, evalColIdx, filterMode) {
    if (filterMode === "ALL") return true;
    if (evalColIdx >= 0 && evalColIdx < cells.length) {
      return normalizeEvalToken(cells[evalColIdx]) === filterMode;
    }
    return cells.some(c => normalizeEvalToken(c) === filterMode);
  }

  function applyStaffQuickFilter(data) {
    if (!data) return;
    const qRaw = staffQuickSearchInput ? staffQuickSearchInput.value : "";
    const qFold = normalizeFold(qRaw);
    const isFiltering = !!qFold || activeEvalFilter !== "ALL";

    const sections = Array.isArray(data.kpiSections) ? data.kpiSections : [];
    const kpiContainer = document.getElementById("kpiSectionsContainer");

    if (!sections.length) {
      kpiContainer.innerHTML = '<div style="text-align:center;color:#64748b;padding:18px;">Chưa có bảng KPI nào hiển thị cho tháng hiện tại.</div>';
      return;
    }

    const renderedCards = [];

    sections.forEach(sec => {
      const headers = Array.isArray(sec.headers) ? sec.headers : [];
      const headerKeys = headers.map(h => normalizeFold(h));
      const findCol = label => headerKeys.findIndex(h => h.includes(normalizeFold(label)));
      const nameIdx = findCol("Nhân sự");
      const msIdx = findCol("Mã số");
      const evalColIdx = findCol("Đánh giá");

      // Bảng của team HNI đang được trả về với tên "TT DVKH T.." -> đổi thành tên team
      let teamTitle = String(sec.teamName || sec.sheetName || "Team").trim();
      if (/^TT\s*DVKH(\s*T\d{1,2})?$/i.test(teamTitle)) {
        teamTitle = "Team HNI Thành";
      }

      let matchedStaffCount = 0;
      const filteredRows = (sec.rows || []).filter(rowArr => {
        const cells = rowArr || [];
        if (!isFiltering) return true;

        const isSummaryRow = cells.some(c => /^tỷ lệ\s*%$/i.test(String(c || "").trim()));
        if (isSummaryRow) return false;

        const nameOrMsMatch = !qFold || (() => {
          const targetText = nameIdx >= 0
            ? String(cells[nameIdx] || "") + " " + (msIdx >= 0 ? String(cells[msIdx] || "") : "")
            : cells.join(" ");
          return normalizeFold(targetText).includes(qFold);
        })();

        const isMatch = nameOrMsMatch && rowMatchesEvalFilter(cells, evalColIdx, activeEvalFilter);
        if (isMatch) matchedStaffCount++;
        return isMatch;
      });

      if (isFiltering && matchedStaffCount === 0) return;

      const ths = headers.map(h => "<th>" + escapeHtml(h) + "</th>").join("");
      const trs = filteredRows.map(rowArr => {
        const cells = rowArr || [];
        const isSummaryRow = !isFiltering && cells.some(c => /^tỷ lệ\s*%$/i.test(String(c || "").trim()));
        const tds = cells.map((cellVal, idx) => renderEvalCell(cellVal, idx === evalColIdx)).join("");
        return '<tr class="' + (isSummaryRow ? "kpi-summary-row" : "") + '">' + tds + "</tr>";
      }).join("");

      renderedCards.push(
        '<div class="kpi-team-card">' +
          '<div class="team-sub-header">' +
            "<span>" + escapeHtml(teamTitle) + "</span>" +
          "</div>" +
          '<div class="table-wrap">' +
            "<table>" +
              "<thead><tr>" + ths + "</tr></thead>" +
              "<tbody>" + trs + "</tbody>" +
            "</table>" +
          "</div>" +
        "</div>"
      );
    });

    if (!renderedCards.length) {
      kpiContainer.innerHTML = '<div style="text-align:center;color:#64748b;padding:18px;">Không tìm thấy nhân sự phù hợp.</div>';
    } else {
      kpiContainer.innerHTML = renderedCards.join("");
    }
  }

  kpiFilterButtons.forEach(btn => {
    btn.addEventListener("click", function () {
      activeEvalFilter = btn.getAttribute("data-eval-filter") || "ALL";
      kpiFilterButtons.forEach(b => b.classList.toggle("active", b === btn));
      applyStaffQuickFilter(latestDashboardData);
    });
  });

  function renderDashboard(data) {
    if (!data) {
      showErrorState("Dữ liệu trả về rỗng (null).");
      return;
    }

    latestDashboardData = data;
    window.hniKpiSections = Array.isArray(data.kpiSections) ? data.kpiSections : [];

    document.getElementById("metaSubtitle").textContent =
      "Lịch trực ngày " + (data.dateLabel || "") +
      " (" + (data.sheetTabUsed || "") + ")" +
      " • KPI " + (data.kpiSourceSheet || "") +
      " • Tự động cập nhật 10p";

    document.getElementById("lastSyncText").textContent =
      "Cập nhật lúc: " + (data.loadedAt || "");

    renderVtoAmBlocks(data.extraOverview);
    fillDaySelect(data.dateLabel);
    renderShiftTable(data);
    renderMemberChart(data);
    applyStaffQuickFilter(data);
    window.dispatchEvent(new Event("hni:kpi-data"));
  }

  if (staffQuickSearchInput) {
    staffQuickSearchInput.addEventListener("input", function () {
      applyStaffQuickFilter(latestDashboardData);
    });
  }

  let loadRequestId = 0;

  function loadData(forceRefresh) {
    loadMonthShifts(forceRefresh);
    document.getElementById("lastSyncText").textContent = "Đang đồng bộ...";
    const requestId = ++loadRequestId;
    fetchFast("getTabData", forceRefresh, data => {
        if (requestId !== loadRequestId) return;
        renderDashboard(data);
        try { localStorage.setItem("hni_dash_v1", JSON.stringify(data)); } catch (e) {}
      })
      .catch(err => {
        // Đã có dữ liệu trên màn hình thì giữ nguyên
        if (latestDashboardData) {
          const errMsg = String(err && err.message ? err.message : err).slice(0, 90);
          document.getElementById("lastSyncText").textContent = "Lỗi đồng bộ (" + errMsg + "), đang hiện dữ liệu cũ";
        } else {
          showErrorState(err && err.message ? err.message : String(err));
        }
      });
  }

  // Mở trang: hiện ngay dữ liệu lần trước (cùng ngày) trong lúc chờ đồng bộ
  function showSavedDashboard() {
    try {
      if (!monthShifts) monthShifts = JSON.parse(localStorage.getItem("hni_month_v1") || "null");
      const saved = JSON.parse(localStorage.getItem("hni_dash_v1") || "null");
      const today = new Date().toLocaleDateString("en-GB", { timeZone: "Asia/Ho_Chi_Minh" });
      if (!saved || saved.dateLabel !== today || latestDashboardData) return;
      renderDashboard(saved);
      document.getElementById("lastSyncText").textContent = "Đang đồng bộ...";
    } catch (e) {}
  }

  function loadMeta() {
    callBackendApi("getInitialMeta", {}, 30000)
      .then(meta => { metaState = meta; })
      .catch(() => {});
  }

  // --- Tool 1: Lọc dữ liệu ---
  let importedRecords = [];
  let pastedRecords = [];
  let activeDataSource = "paste";
  let latestExtractedCodes = [];
  let latestFilteredRows = [];

  const whatToFilterInput = document.getElementById("whatToFilterInput");
  const detectedIntentHint = document.getElementById("detectedIntentHint");
  const logFileInput = document.getElementById("logFileInput");
  const rawLogInput = document.getElementById("rawLogInput");
  const toolFileStatus = document.getElementById("toolFileStatus");
  const toolPasteStatus = document.getElementById("toolPasteStatus");
  const importSourceBox = document.getElementById("importSourceBox");
  const pasteSourceBox = document.getElementById("pasteSourceBox");
  const extractedCodeListBox = document.getElementById("extractedCodeListBox");
  const copyCodesIconBtn = document.getElementById("copyCodesIconBtn");
  const downloadCodesBtn = document.getElementById("downloadCodesBtn");

  function highlightActiveSource() {
    importSourceBox.classList.toggle("active-source", activeDataSource === "file");
    pasteSourceBox.classList.toggle("active-source", activeDataSource === "paste");
  }

  function parseDelimitedText(text) {
    const lines = String(text || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lines.length) return [];
    const rows = [];
    lines.forEach((line, idx) => {
      const tabCols = line.split("\t");
      if (tabCols.length >= 4) {
        if (idx === 0 && /nhân viên/i.test(tabCols[0]) && /chi tiết/i.test(tabCols[3])) return;
        rows.push({
          staff: tabCols[0].trim(),
          feature: tabCols[1].trim(),
          time: tabCols[2].trim(),
          detail: tabCols.slice(3).join(" ").trim()
        });
      } else {
        const m = line.match(/^\[([^\]]+)\]\s*(.*)$/);
        rows.push({
          staff: "",
          feature: m ? m[1].trim() : "",
          time: "",
          detail: m ? m[2].trim() : line
        });
      }
    });
    return rows;
  }

  if (logFileInput) {
    logFileInput.addEventListener("change", function (e) {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const nameLower = file.name.toLowerCase();

      const finishFileLoad = (rows) => {
        importedRecords = rows;
        activeDataSource = "file";
        highlightActiveSource();
        toolFileStatus.textContent = file.name + " (" + rows.length + " dòng)";
        runFilterTool();
      };

      if (nameLower.endsWith(".txt") || nameLower.endsWith(".csv")) {
        const reader = new FileReader();
        reader.onload = function (ev) {
          const content = String(ev.target.result || "");
          if (typeof XLSX !== "undefined" && nameLower.endsWith(".csv")) {
            const wb = XLSX.read(content, { type: "string" });
            const ws = wb.Sheets[wb.SheetNames[0]];
            const jsonRows = XLSX.utils.sheet_to_json(ws, { defval: "" });
            if (jsonRows.length && ("Chi tiết" in jsonRows[0] || "Tính năng" in jsonRows[0])) {
              finishFileLoad(jsonRows.map(r => ({
                staff: String(r["Nhân viên"] || "").trim(),
                feature: String(r["Tính năng"] || "").trim(),
                time: String(r["Thời gian"] || "").trim(),
                detail: String(r["Chi tiết"] || "").trim()
              })));
              return;
            }
          }
          finishFileLoad(parseDelimitedText(content));
        };
        reader.readAsText(file, "UTF-8");
      } else if (typeof XLSX !== "undefined") {
        const reader = new FileReader();
        reader.onload = function (ev) {
          const data = new Uint8Array(ev.target.result);
          const wb = XLSX.read(data, { type: "array" });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const jsonRows = XLSX.utils.sheet_to_json(ws, { defval: "" });
          const rows = jsonRows.map(r => {
            const keys = Object.keys(r);
            const detailVal = r["Chi tiết"] || r[keys[3]] || Object.values(r).join(" ");
            return {
              staff: String(r["Nhân viên"] || r[keys[0]] || "").trim(),
              feature: String(r["Tính năng"] || r[keys[1]] || wb.SheetNames[0]).trim(),
              time: String(r["Thời gian"] || r[keys[2]] || "").trim(),
              detail: String(detailVal || "").trim()
            };
          }).filter(r => r.detail);
          finishFileLoad(rows);
        };
        reader.readAsArrayBuffer(file);
      }
    });
  }

  if (rawLogInput) {
    rawLogInput.addEventListener("input", function () {
      pastedRecords = parseDelimitedText(rawLogInput.value);
      if (pastedRecords.length) {
        activeDataSource = "paste";
        highlightActiveSource();
        toolPasteStatus.textContent = pastedRecords.length + " dòng";
      } else {
        toolPasteStatus.textContent = "";
        if (importedRecords.length) {
          activeDataSource = "file";
          highlightActiveSource();
        }
      }
      runFilterTool();
    });
  }

  function detectFilterPlan(queryRaw) {
    const q = String(queryRaw || "").trim();
    const lower = q.toLowerCase();

    if (!q) return { type: "none", label: "", rawQuery: "" };
    if (/mã\s*hàng|hàng\s*hóa|sản\s*phẩm|barcode|\bsp\b/i.test(lower)) {
      return { type: "product", label: "Mã hàng hóa", rawQuery: q };
    }
    if (/khách\s*hàng|\bkh\b/i.test(lower)) {
      return { type: "customer", label: "Khách hàng", rawQuery: q };
    }
    if (/số\s*tài\s*khoản|tài\s*khoản|\bstk\b|ngân\s*hàng/i.test(lower)) {
      return { type: "bank", label: "Số tài khoản", rawQuery: q };
    }
    if (/kiểm\s*kho|phiếu\s*kiểm|\bkk\b/i.test(lower)) {
      return { type: "stocktake", label: "Phiếu kiểm kho", rawQuery: q };
    }
    if (/điện\s*thoại|\bsđt\b|số\s*dt/i.test(lower)) {
      return { type: "phone", label: "Số điện thoại", rawQuery: q };
    }
    return { type: "custom", label: q, rawQuery: q };
  }

  function extractByPlan(text, plan) {
    if (!plan || plan.type === "none") return [];
    const cleanText = String(text || "");
    const found = [];
    const addMatch = (val) => {
      const v = String(val || "").trim().replace(/[,;:\s]+$/, "");
      if (v && !found.includes(v)) found.push(v);
    };

    let m;
    if (plan.type === "product") {
      const maRegex = /(?:^|[\s\-\:])Mã:\s*([A-Za-z0-9._-]+)/gi;
      while ((m = maRegex.exec(cleanText)) !== null) {
        if (!/^KH\d+/i.test(m[1])) addMatch(m[1]);
      }
      const spRegex = /\b(SP\d+|c\d+)\b/gi;
      while ((m = spRegex.exec(cleanText)) !== null) {
        addMatch(m[1]);
      }
    } else if (plan.type === "customer") {
      const tenKhRegex = /Mã:\s*(KH\d+)\s*,\s*Tên:\s*([^M]+?)(?=\s+Mã:|$)/gi;
      while ((m = tenKhRegex.exec(cleanText)) !== null) {
        addMatch(`${m[1].toUpperCase()} - ${m[2].trim()}`);
      }
      const khRegex = /\b(KH\d+)\b/gi;
      while ((m = khRegex.exec(cleanText)) !== null) {
        const code = m[1].toUpperCase();
        if (!found.some(item => item.startsWith(code))) addMatch(code);
      }
    } else if (plan.type === "bank") {
      const stkRegex = /Số tài khoản:\s*([0-9A-Za-z\-]+)/gi;
      while ((m = stkRegex.exec(cleanText)) !== null) {
        addMatch(m[1]);
      }
    } else if (plan.type === "stocktake") {
      const kkRegex = /\b(KK\d+)\b/gi;
      while ((m = kkRegex.exec(cleanText)) !== null) {
        addMatch(m[1].toUpperCase());
      }
    } else if (plan.type === "phone") {
      const phoneRegex = /\b(0\d{8,10})\b/g;
      while ((m = phoneRegex.exec(cleanText)) !== null) {
        addMatch(m[1]);
      }
    } else if (plan.type === "custom" && plan.rawQuery) {
      const terms = plan.rawQuery.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
      terms.forEach(term => {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (/:\s*$/.test(term)) {
          const valRe = new RegExp(escaped + "\\s*([^,\\s]+)", "gi");
          while ((m = valRe.exec(cleanText)) !== null) addMatch(m[1]);
        } else {
          const tokenRe = new RegExp("([A-Za-z0-9._À-ỹ-]*" + escaped + "[A-Za-z0-9._À-ỹ-]*)", "gi");
          while ((m = tokenRe.exec(cleanText)) !== null) addMatch(m[1]);
          if (!found.length && cleanText.toLowerCase().includes(term.toLowerCase())) {
            addMatch(term);
          }
        }
      });
    }

    return found;
  }

  function runFilterTool() {
    const plan = detectFilterPlan(whatToFilterInput.value);
    detectedIntentHint.textContent = plan.label ? ("Đang lọc: " + plan.label) : "";

    let sourceRows = [];
    if (activeDataSource === "file" && importedRecords.length) {
      sourceRows = importedRecords;
    } else if (pastedRecords.length) {
      sourceRows = pastedRecords;
    } else if (importedRecords.length) {
      sourceRows = importedRecords;
    }

    const codesSet = new Set();
    const filteredRows = [];

    if (plan.type !== "none" && sourceRows.length) {
      sourceRows.forEach(r => {
        const matches = extractByPlan(r.detail, plan);
        if (matches.length) {
          matches.forEach(c => codesSet.add(c));
          filteredRows.push({ ...r, matches });
        }
      });
    }

    latestExtractedCodes = Array.from(codesSet);
    latestFilteredRows = filteredRows;

    document.getElementById("extractedCodeCount").textContent = String(latestExtractedCodes.length);
    document.getElementById("toolResultStats").textContent = filteredRows.length
      ? (filteredRows.length + " / " + sourceRows.length)
      : "";

    if (!latestExtractedCodes.length) {
      extractedCodeListBox.innerHTML = "";
    } else {
      extractedCodeListBox.innerHTML = latestExtractedCodes.map((code, idx) =>
        '<div class="code-line-item" data-code="' + escapeHtml(code) + '" title="Bấm để copy">' +
          "<span>" + escapeHtml(code) + "</span>" +
          '<span class="code-line-idx">#' + (idx + 1) + "</span>" +
        "</div>"
      ).join("");

      extractedCodeListBox.querySelectorAll(".code-line-item").forEach(item => {
        item.addEventListener("click", function () {
          const codeVal = item.getAttribute("data-code") || "";
          copyTextToClipboard(codeVal);
          item.classList.add("copied-line");
          const idxSpan = item.querySelector(".code-line-idx");
          const prevIdx = idxSpan ? idxSpan.textContent : "";
          if (idxSpan) idxSpan.textContent = "Copied";
          setTimeout(() => {
            item.classList.remove("copied-line");
            if (idxSpan) idxSpan.textContent = prevIdx;
          }, 1100);
        });
      });
    }

    const tbodyEl = document.getElementById("toolResultTableBody");
    if (!filteredRows.length) {
      tbodyEl.innerHTML = "";
    } else {
      tbodyEl.innerHTML = filteredRows.map((r, idx) =>
        "<tr>" +
          "<td>" + (idx + 1) + "</td>" +
          "<td>" + escapeHtml(r.time || "") + "</td>" +
          "<td>" + escapeHtml(r.staff || "") + "</td>" +
          "<td>" + escapeHtml(r.feature || "") + "</td>" +
          '<td class="wrap-cell">' + r.matches.map(m => '<span class="pill-ms" style="margin:2px 2px 0 0;">' + escapeHtml(m) + "</span>").join(" ") + "</td>" +
          '<td class="wrap-cell">' + escapeHtml(r.detail) + "</td>" +
        "</tr>"
      ).join("");
    }
  }

  whatToFilterInput.addEventListener("input", runFilterTool);
  document.getElementById("runFilterBtn").addEventListener("click", runFilterTool);
  document.getElementById("clearFilterBtn").addEventListener("click", function () {
    whatToFilterInput.value = "";
    logFileInput.value = "";
    rawLogInput.value = "";
    importedRecords = [];
    pastedRecords = [];
    toolFileStatus.textContent = "";
    toolPasteStatus.textContent = "";
    runFilterTool();
  });

  copyCodesIconBtn.addEventListener("click", function () {
    if (!latestExtractedCodes.length) return;
    copyTextToClipboard(latestExtractedCodes.join("\n"));
    copyCodesIconBtn.classList.add("copied");
    setTimeout(() => { copyCodesIconBtn.classList.remove("copied"); }, 1200);
  });

  downloadCodesBtn.addEventListener("click", function () {
    if (!latestExtractedCodes.length) return;
    const lines = ["Ma"];
    latestExtractedCodes.forEach(c => {
      lines.push('"' + String(c).replace(/"/g, '""') + '"');
    });
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Danh_Sach_Ma.csv";
    a.click();
    URL.revokeObjectURL(url);
  });

  // --- Tool 2: Lọc trùng ---
  const dedupCol1Input = document.getElementById("dedupCol1Input");
  const dedupCol2Input = document.getElementById("dedupCol2Input");
  const dedupCol1Count = document.getElementById("dedupCol1Count");
  const dedupCol2Count = document.getElementById("dedupCol2Count");
  const dedupPairStats = document.getElementById("dedupPairStats");
  const dedupResultCount = document.getElementById("dedupResultCount");
  const dedupResCol1Count = document.getElementById("dedupResCol1Count");
  const dedupResCol2Count = document.getElementById("dedupResCol2Count");
  const dedupResCol1List = document.getElementById("dedupResCol1List");
  const dedupResCol2List = document.getElementById("dedupResCol2List");
  const copyDedupBtn = document.getElementById("copyDedupBtn");
  const downloadDedupBtn = document.getElementById("downloadDedupBtn");
  let latestCol1Only = [];
  let latestCol2Only = [];

  function parseColumnLines(rawText) {
    return String(rawText || "")
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
  }

  function renderResultColumnItems(containerEl, items) {
    if (!items.length) {
      containerEl.innerHTML = "";
      return;
    }
    containerEl.innerHTML = items.map(val =>
      '<div class="dedup-item-row" data-val="' + escapeHtml(val) + '" title="Bấm để copy">' +
        '<span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace; overflow:hidden; text-overflow:ellipsis;">' + escapeHtml(val) + "</span>" +
      "</div>"
    ).join("");

    containerEl.querySelectorAll(".dedup-item-row").forEach(row => {
      row.addEventListener("click", function () {
        const v = row.getAttribute("data-val") || "";
        copyTextToClipboard(v);
        row.classList.add("copied-line");
        setTimeout(() => row.classList.remove("copied-line"), 900);
      });
    });
  }

  function runDedupTool() {
    const col1Lines = parseColumnLines(dedupCol1Input.value);
    const col2Lines = parseColumnLines(dedupCol2Input.value);

    dedupCol1Count.textContent = col1Lines.length + " dòng";
    dedupCol2Count.textContent = col2Lines.length + " dòng";

    const set1 = new Set(col1Lines.map(x => x.toLowerCase()));
    const set2 = new Set(col2Lines.map(x => x.toLowerCase()));

    const seen1 = new Set();
    const col1Only = [];
    col1Lines.forEach(val => {
      const key = val.toLowerCase();
      if (!set2.has(key) && !seen1.has(key)) {
        seen1.add(key);
        col1Only.push(val);
      }
    });

    const seen2 = new Set();
    const col2Only = [];
    col2Lines.forEach(val => {
      const key = val.toLowerCase();
      if (!set1.has(key) && !seen2.has(key)) {
        seen2.add(key);
        col2Only.push(val);
      }
    });

    latestCol1Only = col1Only;
    latestCol2Only = col2Only;

    const totalUnique = col1Only.length + col2Only.length;
    dedupResultCount.textContent = String(totalUnique);
    dedupResCol1Count.textContent = String(col1Only.length);
    dedupResCol2Count.textContent = String(col2Only.length);

    dedupPairStats.textContent = (col1Lines.length || col2Lines.length)
      ? `Không trùng: ${col1Only.length} ở Cột 1 • ${col2Only.length} ở Cột 2`
      : "";

    renderResultColumnItems(dedupResCol1List, col1Only);
    renderResultColumnItems(dedupResCol2List, col2Only);
  }

  dedupCol1Input.addEventListener("input", runDedupTool);
  dedupCol2Input.addEventListener("input", runDedupTool);

  document.getElementById("clearDedupBtn").addEventListener("click", function () {
    dedupCol1Input.value = "";
    dedupCol2Input.value = "";
    runDedupTool();
  });

  copyDedupBtn.addEventListener("click", function () {
    const maxLen = Math.max(latestCol1Only.length, latestCol2Only.length);
    if (!maxLen) return;
    const rowsOut = ["Cột 1\tCột 2"];
    for (let i = 0; i < maxLen; i++) {
      rowsOut.push((latestCol1Only[i] || "") + "\t" + (latestCol2Only[i] || ""));
    }
    copyTextToClipboard(rowsOut.join("\n"));
    copyDedupBtn.classList.add("copied");
    setTimeout(() => copyDedupBtn.classList.remove("copied"), 1200);
  });

  downloadDedupBtn.addEventListener("click", function () {
    const maxLen = Math.max(latestCol1Only.length, latestCol2Only.length);
    if (!maxLen) return;
    const esc = v => '"' + String(v || "").replace(/"/g, '""') + '"';
    const lines = ["Cot 1,Cot 2"];
    for (let i = 0; i < maxLen; i++) {
      lines.push([esc(latestCol1Only[i] || ""), esc(latestCol2Only[i] || "")].join(","));
    }
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Ket_Qua_Loc_Trung.csv";
    a.click();
    URL.revokeObjectURL(url);
  });

  // --- Admin Modal ---
  const modal = document.getElementById("adminModal");
  const openAdminBtn = document.getElementById("openAdminBtn");
  const closeAdminBtn = document.getElementById("closeAdminBtn");
  const cancelAdminBtn = document.getElementById("cancelAdminBtn");
  const adminActionBtn = document.getElementById("adminActionBtn");
  const adminPassInput = document.getElementById("adminPassInput");
  const adminErrorText = document.getElementById("adminErrorText");
  const adminAuthStep = document.getElementById("adminAuthStep");
  const adminTabsStep = document.getElementById("adminTabsStep");
  const adminTabChecklist = document.getElementById("adminTabChecklist");

  function openModal() {
    verifiedPasscode = "";
    window.dispatchEvent(new Event("hni:admin-reset"));
    adminPassInput.value = "";
    adminErrorText.textContent = "";
    adminAuthStep.style.display = "flex";
    adminTabsStep.style.display = "none";
    adminActionBtn.textContent = "Xác nhận";
    modal.classList.add("open");
    loadMeta();
  }

  function closeModal() {
    modal.classList.remove("open");
  }

  function renderChecklist() {
    const allTabs = (metaState && metaState.allKpiTabs) || [];
    const hiddenSet = new Set((metaState && metaState.hiddenKpiTabs) || []);
    adminTabChecklist.innerHTML = allTabs.map(tab => {
      const checked = !hiddenSet.has(tab) ? "checked" : "";
      return (
        '<label style="display:flex;align-items:center;gap:8px;font-size:12px;cursor:pointer;">' +
          '<input type="checkbox" class="kpi-tab-cb" value="' + escapeHtml(tab) + '" ' + checked + " />" +
          "<span>" + escapeHtml(tab) + "</span>" +
        "</label>"
      );
    }).join("");
  }

  openAdminBtn.addEventListener("click", openModal);
  closeAdminBtn.addEventListener("click", closeModal);
  cancelAdminBtn.addEventListener("click", closeModal);

  adminActionBtn.addEventListener("click", function () {
    if (!verifiedPasscode) {
      const pass = adminPassInput.value.trim();
      if (!pass) {
        adminErrorText.textContent = "Vui lòng nhập mật khẩu.";
        return;
      }
      callBackendApi("verifyAdminPasscode", { passcode: pass }, 20000)
        .then(ok => {
          if (!ok) {
            adminErrorText.textContent = "Mật khẩu không đúng.";
            return;
          }
          verifiedPasscode = pass;
          adminErrorText.textContent = "";
          adminAuthStep.style.display = "none";
          adminTabsStep.style.display = "flex";
          adminActionBtn.textContent = "Lưu cấu hình";
          renderChecklist();
          window.dispatchEvent(new CustomEvent("hni:admin-ok", { detail: pass }));
        })
        .catch(err => {
          adminErrorText.textContent = err.message || "Lỗi xác thực.";
        });
    } else {
      const checkedVals = new Set(
        Array.from(document.querySelectorAll(".kpi-tab-cb:checked")).map(el => el.value)
      );
      const allTabs = (metaState && metaState.allKpiTabs) || [];
      const toHide = allTabs.filter(t => !checkedVals.has(t));

      callBackendApi("saveHiddenKpiTabs", {
        passcode: verifiedPasscode,
        hiddenTabs: JSON.stringify(toHide)
      }, 25000)
        .then(updatedMeta => {
          metaState = updatedMeta;
          closeModal();
          loadData(true);
        })
        .catch(err => {
          adminErrorText.textContent = err.message || "Không lưu được cấu hình.";
        });
    }
  });

  document.getElementById("refreshBtn").addEventListener("click", () => loadData(true));

  const autoCheck = document.getElementById("autoRefreshCheck");
  function setupAutoTimer() {
    if (autoTimer) clearInterval(autoTimer);
    if (autoCheck.checked) {
      autoTimer = setInterval(() => loadData(false), 10 * 60 * 1000);
    }
  }
  autoCheck.addEventListener("change", setupAutoTimer);

  runFilterTool();
  runDedupTool();
  loadMeta();
  loadData(false);
  setTimeout(showSavedDashboard, 0);
  setupAutoTimer();
})();

(function initSheetQuickLinksWidget() {
  const DEFAULT_SCHEDULE_URL =
    "https://docs.google.com/spreadsheets/d/1ct8owykbsFzzlvjBHAPk_I44tr9bSbGB5KI4d5jJixo/edit";
  const DEFAULT_KPI_URL =
    "https://docs.google.com/spreadsheets/d/14wFFyVgfW6vbG_4juvl-YWbFIOi3ZrtAHykG0iZPmt4/edit";

  let currentScheduleUrl = DEFAULT_SCHEDULE_URL;
  let currentKpiUrl = DEFAULT_KPI_URL;

  function injectStyles() {
    if (document.getElementById("hni-single-sheet-btn-style")) return;
    const style = document.createElement("style");
    style.id = "hni-single-sheet-btn-style";
    style.textContent = `
      .hni-solo-sheet-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 4px 11px;
        font-size: 12px;
        font-weight: 600;
        line-height: 1.25;
        color: #1e293b;
        background: #f8fafc;
        border: 1px solid #cbd5e1;
        border-radius: 10px;
        text-decoration: none;
        white-space: nowrap;
        vertical-align: middle;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
        transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
      }
      .hni-solo-sheet-btn:hover {
        background: #2563eb;
        border-color: #2563eb;
        color: #ffffff;
      }
      .hni-solo-btn--summary {
        margin-left: 8px;
        margin-right: auto;
      }
      .hni-solo-btn--kpi {
        margin-left: auto;
        margin-right: 6px;
      }
    `;
    document.head.appendChild(style);
  }

  function createSingleButton({ role, slotId, text, href, extraClass }) {
    const btn = document.createElement("a");
    btn.className = "hni-solo-sheet-btn " + (extraClass || "");
    btn.setAttribute("data-sheet-nav", slotId);
    btn.setAttribute("data-role", role);
    btn.href = href;
    btn.target = "_blank";
    btn.rel = "noopener noreferrer";
    btn.textContent = text;
    return btn;
  }

  function findHeadingElementByText(exactText) {
    const target = exactText.trim().toLowerCase();
    const candidates = document.querySelectorAll("h1, h2, h3, h4, strong, span, div");
    for (const el of candidates) {
      if (el.children.length > 0) continue;
      if ((el.textContent || "").trim().toLowerCase() === target) {
        return el;
      }
    }
    return null;
  }

  function findKpiTitleElement() {
    const candidates = document.querySelectorAll("h1, h2, h3, h4, strong, span, div");
    for (const el of candidates) {
      if (el.children.length > 0) continue;
      const t = (el.textContent || "").trim();
      if (/^KPI\s+TT\s+DVKH(\s+T\d{1,2})?$/i.test(t)) {
        return el;
      }
    }
    return null;
  }

  function findKpiFilterGroup(kpiTitleEl) {
    let curr = kpiTitleEl ? kpiTitleEl.parentElement : null;
    for (let i = 0; i < 4 && curr; i++) {
      const buttons = Array.from(curr.querySelectorAll("button"));
      const filterBtn = buttons.find((b) => {
        const t = (b.textContent || "").trim();
        return t === "Tất cả" || t === "Đạt" || t === "KĐ";
      });
      if (filterBtn && filterBtn.parentElement) {
        return filterBtn.parentElement;
      }
      curr = curr.parentElement;
    }
    return null;
  }

  function cleanupLegacyGroups() {
    document.querySelectorAll(".hni-sheet-link-group").forEach((el) => el.remove());
  }

  function mountButtons() {
    injectStyles();
    cleanupLegacyGroups();

    if (!document.querySelector('[data-sheet-nav="summary-schedule"]')) {
      const summaryTitle = findHeadingElementByText("Tổng hợp");
      if (summaryTitle) {
        const btnSchedule = createSingleButton({
          role: "schedule-link",
          slotId: "summary-schedule",
          text: "Lịch làm",
          href: currentScheduleUrl,
          extraClass: "hni-solo-btn--summary"
        });
        summaryTitle.insertAdjacentElement("afterend", btnSchedule);
      }
    }

    if (!document.querySelector('[data-sheet-nav="kpi-sheet"]')) {
      const kpiTitle = findKpiTitleElement();
      const filterGroup = findKpiFilterGroup(kpiTitle);
      const btnKpi = createSingleButton({
        role: "kpi-link",
        slotId: "kpi-sheet",
        text: "Bảng KPI",
        href: currentKpiUrl,
        extraClass: "hni-solo-btn--kpi"
      });

      if (filterGroup) {
        filterGroup.insertAdjacentElement("beforebegin", btnKpi);
      } else if (kpiTitle && kpiTitle.parentElement) {
        kpiTitle.parentElement.appendChild(btnKpi);
      }
    }

    refreshButtonHrefs();
  }

  function refreshButtonHrefs() {
    document.querySelectorAll('[data-role="schedule-link"]').forEach((el) => {
      el.setAttribute("href", currentScheduleUrl);
    });
    document.querySelectorAll('[data-role="kpi-link"]').forEach((el) => {
      el.setAttribute("href", currentKpiUrl);
    });
  }

  window.updateHniSheetLinks = function (metaOrData) {
    if (metaOrData && typeof metaOrData === "object") {
      if (metaOrData.scheduleUrl) currentScheduleUrl = String(metaOrData.scheduleUrl);
      if (metaOrData.sheetUrl) currentKpiUrl = String(metaOrData.sheetUrl);
    }
    mountButtons();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountButtons);
  } else {
    mountButtons();
  }

  const observer = new MutationObserver(() => {
    if (
      !document.querySelector('[data-sheet-nav="summary-schedule"]') ||
      !document.querySelector('[data-sheet-nav="kpi-sheet"]')
    ) {
      mountButtons();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();

// === THỜI TIẾT ===
(function initHeaderLocationWeatherClockWidget() {
  const WEATHER_REFRESH_MS = 15 * 60 * 1000;

  function injectHeaderBarStyles() {
    if (document.getElementById("hni-header-weather-clock-style")) return;
    const style = document.createElement("style");
    style.id = "hni-header-weather-clock-style";
    style.textContent = `
      .hni-header-info-shell {
        display: inline-flex;
        align-items: center;
        margin-left: 16px;
        margin-right: auto;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #f8fafc;
        overflow: hidden;
        backdrop-filter: blur(4px);
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.15);
        max-width: 100%;
      }
      .hni-header-weather-part {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 6px 13px;
        font-size: 12px;
        line-height: 1.25;
        white-space: nowrap;
        min-width: 0;
      }
      .hni-header-weather-loc {
        font-weight: 600;
        color: #ffffff;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .hni-header-weather-sep {
        color: rgba(248, 250, 252, 0.4);
      }
      .hni-header-weather-cond {
        font-weight: 500;
        color: #e2e8f0;
      }
      .hni-header-weather-btn {
        background: transparent;
        border: none;
        color: #93c5fd;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        padding: 0 2px;
        text-decoration: underline;
      }
      .hni-header-weather-btn:hover {
        color: #ffffff;
      }
      .hni-header-shell-divider {
        width: 1px;
        align-self: stretch;
        background: rgba(255, 255, 255, 0.18);
        flex-shrink: 0;
      }
      .hni-header-clock-part {
        display: inline-flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 4px 14px;
        line-height: 1.15;
        white-space: nowrap;
        background: rgba(255, 255, 255, 0.03);
        flex-shrink: 0;
      }
      .hni-header-clock-date {
        font-size: 10.5px;
        font-weight: 500;
        color: #cbd5e1;
        letter-spacing: 0.2px;
      }
      .hni-header-clock-time {
        font-size: 12.5px;
        font-weight: 700;
        color: #ffffff;
        font-variant-numeric: tabular-nums;
        letter-spacing: 0.5px;
        margin-top: 1px;
      }
      @media (max-width: 960px) {
        .hni-header-info-shell {
          margin-left: 8px;
        }
        .hni-header-weather-part {
          font-size: 11px;
          padding: 5px 10px;
          gap: 5px;
        }
        .hni-header-clock-part {
          padding: 3px 10px;
        }
        .hni-header-clock-date {
          font-size: 10px;
        }
        .hni-header-clock-time {
          font-size: 11.5px;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function findTopHeaderParts() {
    const brandTitle = Array.from(document.querySelectorAll("h1, h2, h3, div, span, a")).find(
      (el) => (el.textContent || "").trim() === "HNI Workers" && el.offsetHeight > 0 && el.offsetHeight < 80
    );
    if (!brandTitle) return null;

    let topBar = brandTitle.parentElement;
    for (let i = 0; i < 5 && topBar; i++) {
      const hasRightControls = Array.from(topBar.querySelectorAll("button")).some((b) =>
        /quyền quản trị|đặt lại/i.test((b.textContent || "").trim())
      );
      if (hasRightControls) {
        const children = Array.from(topBar.children);
        const leftChild = children.find((c) => c.contains(brandTitle));
        const rightChild = children.find((c) =>
          Array.from(c.querySelectorAll("button")).some((b) =>
            /quyền quản trị|đặt lại/i.test((b.textContent || "").trim())
          )
        );
        if (leftChild && rightChild && leftChild !== rightChild) {
          return { topBar, leftChild, rightChild };
        }
      }
      topBar = topBar.parentElement;
    }
    return null;
  }

  function ensureInfoShell() {
    injectHeaderBarStyles();

    const oldPill = document.getElementById("hniHeaderWeatherPill");
    if (oldPill) oldPill.remove();

    let shell = document.getElementById("hniHeaderInfoShell");
    const parts = findTopHeaderParts();
    if (!parts) return shell;

    const { topBar, leftChild, rightChild } = parts;
    topBar.style.display = "flex";
    topBar.style.alignItems = "center";
    topBar.style.justifyContent = "flex-start";
    rightChild.style.marginLeft = "auto";

    if (!shell) {
      shell = document.createElement("div");
      shell.id = "hniHeaderInfoShell";
      shell.className = "hni-header-info-shell";
      shell.innerHTML = `
        <div class="hni-header-weather-part" id="hniHeaderWeatherPart">
          <span class="hni-header-weather-loc">Đang xác định vị trí...</span>
        </div>
        <span class="hni-header-shell-divider" aria-hidden="true"></span>
        <div class="hni-header-clock-part" id="hniHeaderClockPart">
          <span class="hni-header-clock-date" id="hniClockDate">--/--/----</span>
          <span class="hni-header-clock-time" id="hniClockTime">--:--:--</span>
        </div>
      `;
    }

    if (shell.parentElement !== topBar || shell.previousElementSibling !== leftChild) {
      leftChild.insertAdjacentElement("afterend", shell);
    }

    return shell;
  }

  function updateDigitalClock() {
    ensureInfoShell();
    const dateEl = document.getElementById("hniClockDate");
    const timeEl = document.getElementById("hniClockTime");
    if (!dateEl || !timeEl) return;

    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");

    const day = pad(now.getDate());
    const month = pad(now.getMonth() + 1);
    const year = now.getFullYear();

    const hours = pad(now.getHours());
    const minutes = pad(now.getMinutes());
    const seconds = pad(now.getSeconds());

    dateEl.textContent = `${day}/${month}/${year}`;
    timeEl.textContent = `${hours}:${minutes}:${seconds}`;
  }

  function mapWeatherCodeVi(code) {
    const c = Number(code);
    if (c === 0) return "Trời quang, nắng";
    if (c === 1) return "Ít mây, nắng nhẹ";
    if (c === 2) return "Nắng xen mây";
    if (c === 3) return "Nhiều mây";
    if (c === 45 || c === 48) return "Sương mù";
    if (c >= 51 && c <= 55) return "Mưa phùn";
    if (c >= 56 && c <= 57) return "Mưa phùn lạnh";
    if (c === 61) return "Mưa nhẹ";
    if (c === 63) return "Mưa vừa";
    if (c === 65) return "Mưa to";
    if (c >= 66 && c <= 67) return "Mưa lạnh";
    if (c >= 80 && c <= 82) return "Mưa rào";
    if (c === 95) return "Mưa dông";
    if (c === 96 || c === 99) return "Mưa dông kèm mưa đá";
    return "Thời tiết ổn định";
  }

  function cleanWardName(rawWard) {
    if (!rawWard) return "";
    return String(rawWard).trim();
  }

  function cleanCityName(rawCity, rawState) {
    const val = String(rawCity || rawState || "").trim();
    if (!val) return "";
    return val
      .replace(/^Thành phố\s+/i, "")
      .replace(/^Tỉnh\s+/i, "")
      .trim();
  }

  async function reverseGeocodeWardCity(lat, lon) {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        lat
      )}&lon=${encodeURIComponent(lon)}&zoom=16&addressdetails=1&accept-language=vi`;
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      if (res.ok) {
        const data = await res.json();
        const addr = data && data.address ? data.address : {};
        const ward = cleanWardName(
          addr.suburb || addr.quarter || addr.neighbourhood || addr.ward || addr.village || addr.hamlet
        );
        const city = cleanCityName(addr.city || addr.town || addr.municipality || addr.state);
        const parts = [ward, city].filter(Boolean);
        if (parts.length > 0) return parts.join(", ");
      }
    } catch (e) {}

    try {
      const bdcUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
        lat
      )}&longitude=${encodeURIComponent(lon)}&localityLanguage=vi`;
      const res2 = await fetch(bdcUrl);
      if (res2.ok) {
        const d2 = await res2.json();
        const ward2 = cleanWardName(d2.locality || "");
        const city2 = cleanCityName(d2.city || d2.principalSubdivision || "");
        const parts2 = [ward2, city2].filter(Boolean);
        if (parts2.length > 0) return parts2.join(", ");
      }
    } catch (e) {}

    return `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
  }

  async function fetchCurrentWeather(lat, lon) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(
      lat
    )}&longitude=${encodeURIComponent(lon)}&current=temperature_2m,weather_code&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("Không tải được thời tiết");
    const json = await res.json();
    const cur = json && json.current ? json.current : {};
    const temp = cur.temperature_2m !== undefined ? Math.round(Number(cur.temperature_2m)) : null;
    const condition = mapWeatherCodeVi(cur.weather_code);
    return { temp, condition };
  }

  function getBrowserCoords() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("Trình duyệt không hỗ trợ định vị"));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          resolve({
            lat: pos.coords.latitude,
            lon: pos.coords.longitude
          });
        },
        (err) => reject(err),
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 10 * 60 * 1000 }
      );
    });
  }

  async function getIpFallbackCoords() {
    const res = await fetch("https://api.bigdatacloud.net/data/ip-geolocation");
    if (!res.ok) throw new Error("Không lấy được vị trí IP");
    const d = await res.json();
    const loc = d && d.location ? d.location : {};
    if (typeof loc.latitude !== "number" || typeof loc.longitude !== "number") {
      throw new Error("Thiếu tọa độ IP");
    }
    const ward = cleanWardName(
      (loc.localityInfo &&
        loc.localityInfo.informative &&
        loc.localityInfo.informative.slice(-1)[0] &&
        loc.localityInfo.informative.slice(-1)[0].name) ||
        ""
    );
    const city = cleanCityName(loc.city || d.countryName || "");
    return {
      lat: loc.latitude,
      lon: loc.longitude,
      fallbackLabel: [ward, city].filter(Boolean).join(", ")
    };
  }

  function renderWeatherPart(locationText, temp, conditionText, showRetry) {
    ensureInfoShell();
    const weatherPartEl = document.getElementById("hniHeaderWeatherPart");
    if (!weatherPartEl) return;

    const tempPart = temp !== null && !Number.isNaN(temp) ? `${temp}°C` : "";
    const weatherInfo = [tempPart, conditionText].filter(Boolean).join(" · ");
    const retryHtml = showRetry
      ? `<button type="button" class="hni-header-weather-btn" id="hniRetryGeoBtn">Bật GPS</button>`
      : "";

    weatherPartEl.innerHTML = `
      <span class="hni-header-weather-loc" title="${locationText}">${locationText}</span>
      ${weatherInfo ? `<span class="hni-header-weather-sep">|</span><span class="hni-header-weather-cond">${weatherInfo}</span>` : ""}
      ${retryHtml}
    `;

    const retryBtn = document.getElementById("hniRetryGeoBtn");
    if (retryBtn) {
      retryBtn.addEventListener("click", () => updateLocationAndWeather(true));
    }
  }

  async function updateLocationAndWeather(forceGps) {
    ensureInfoShell();

    try {
      const coords = await getBrowserCoords();
      const [placeLabel, weather] = await Promise.all([
        reverseGeocodeWardCity(coords.lat, coords.lon),
        fetchCurrentWeather(coords.lat, coords.lon)
      ]);
      renderWeatherPart(placeLabel, weather.temp, weather.condition, false);
      return;
    } catch (geoErr) {
      try {
        const ipInfo = await getIpFallbackCoords();
        const [placeLabel, weather] = await Promise.all([
          ipInfo.fallbackLabel ? Promise.resolve(ipInfo.fallbackLabel) : reverseGeocodeWardCity(ipInfo.lat, ipInfo.lon),
          fetchCurrentWeather(ipInfo.lat, ipInfo.lon)
        ]);
        renderWeatherPart(placeLabel || "Vị trí hiện tại", weather.temp, weather.condition, !forceGps);
      } catch (ipErr) {
        renderWeatherPart("Chưa lấy được vị trí", null, "", true);
      }
    }
  }

  function boot() {
    ensureInfoShell();
    updateDigitalClock();
    setInterval(updateDigitalClock, 1000);

    updateLocationAndWeather(false);
    setInterval(() => updateLocationAndWeather(false), WEATHER_REFRESH_MS);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  const observer = new MutationObserver(() => {
    ensureInfoShell();
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();

// === BỎ KÍNH LÚP & RESIZE CÂN ĐỐI 3 MỤC (GIỮ NGUYÊN BẢNG KPI BÊN PHẢI) ===
(function initBalancedPanelsWithoutZoom() {
  function injectPanelStyles() {
    if (document.getElementById("hni-balanced-panels-style")) return;
    const style = document.createElement("style");
    style.id = "hni-balanced-panels-style";
    style.textContent = `
      [data-hni-zoom-hidden="true"] {
        display: none !important;
      }

      /* Mục 1: 1. Biểu đồ KPI Nhân sự */
      [data-hni-panel="kpi-chart"] {
        box-sizing: border-box !important;
        min-height: 325px !important;
      }
      [data-hni-panel="kpi-chart"] canvas,
      [data-hni-panel="kpi-chart"] svg {
        max-width: 100% !important;
        width: 100% !important;
        min-height: 250px !important;
      }

      /* Hàng chứa Mục 2 & Mục 3 bên trong cột trái */
      .hni-left-subrow {
        display: grid !important;
        grid-template-columns: minmax(340px, 1.02fr) minmax(320px, 1fr) !important;
        gap: 12px !important;
        align-items: stretch !important;
        width: 100% !important;
      }

      @media (max-width: 1280px) {
        .hni-left-subrow {
          grid-template-columns: 1fr !important;
        }
      }

      /* Mục 2: 2. So sánh Team 3 miền */
      [data-hni-panel="region-table"] {
        box-sizing: border-box !important;
        min-height: 330px !important;
        min-width: 0 !important;
      }
      [data-hni-panel="region-table"] table {
        width: 100% !important;
        table-layout: auto !important;
        border-collapse: collapse !important;
      }
      [data-hni-panel="region-table"] th,
      [data-hni-panel="region-table"] td {
        padding: 5px 7px !important;
        font-size: 11.5px !important;
        white-space: nowrap !important;
      }

      /* Mục 3: 3. Biểu đồ So sánh Team */
      [data-hni-panel="team-chart"] {
        box-sizing: border-box !important;
        min-height: 330px !important;
        min-width: 0 !important;
      }
      [data-hni-panel="team-chart"] canvas,
      [data-hni-panel="team-chart"] svg {
        max-width: 100% !important;
        width: 100% !important;
        min-height: 255px !important;
      }
    `;
    document.head.appendChild(style);
  }

  function findExactCardByTitle(titleText) {
    const els = Array.from(document.querySelectorAll("h1, h2, h3, h4, strong, span, div"));
    const heading = els.find(
      (el) =>
        el.children.length === 0 &&
        (el.textContent || "").trim() === titleText &&
        el.offsetHeight > 0
    );
    if (!heading) return null;

    const otherTitles = ["1. Biểu đồ KPI Nhân sự", "2. So sánh Team 3 miền", "3. Biểu đồ So sánh Team", "KPI TT DVKH"].filter(
      (t) => t !== titleText
    );

    let curr = heading.parentElement;
    let bestMatch = heading.parentElement;
    for (let i = 0; i < 4 && curr; i++) {
      const txt = curr.innerText || "";
      const leaksOtherSection = otherTitles.some((t) => txt.includes(t));
      if (leaksOtherSection) break;
      if (curr.querySelector("canvas, svg, table")) {
        bestMatch = curr;
      }
      curr = curr.parentElement;
    }
    return bestMatch;
  }

  function hideZoomButtonsInCard(card) {
    if (!card) return;
    card.querySelectorAll("button, a, [role='button'], span, div").forEach((el) => {
      if (el === card) return;
      const rect = el.getBoundingClientRect();
      const hasSvg = Boolean(el.querySelector("svg"));
      const label = ((el.getAttribute("aria-label") || "") + " " + (el.title || "")).toLowerCase();
      const text = (el.textContent || "").trim();

      const isMagnifier =
        (hasSvg && rect.width > 0 && rect.width <= 44 && rect.height > 0 && rect.height <= 44 && !text) ||
        /zoom|kính lúp|phóng to/i.test(label) ||
        text === "🔍";

      if (isMagnifier) {
        el.setAttribute("data-hni-zoom-hidden", "true");
      }
    });
  }

  function applyLayoutBalance() {
    if (document.body.classList.contains("is-resizing")) return;
    injectPanelStyles();

    const kpiChartCard = findExactCardByTitle("1. Biểu đồ KPI Nhân sự");
    const regionTableCard = findExactCardByTitle("2. So sánh Team 3 miền");
    const teamChartCard = findExactCardByTitle("3. Biểu đồ So sánh Team");

    if (kpiChartCard) {
      kpiChartCard.setAttribute("data-hni-panel", "kpi-chart");
      hideZoomButtonsInCard(kpiChartCard);
    }

    if (regionTableCard) {
      regionTableCard.setAttribute("data-hni-panel", "region-table");
      hideZoomButtonsInCard(regionTableCard);
      regionTableCard.querySelectorAll("*").forEach((sub) => {
        const s = window.getComputedStyle(sub);
        if (s.overflowX === "auto" || s.overflowX === "scroll") {
          sub.style.setProperty("overflow-x", "visible", "important");
        }
      });
    }

    if (teamChartCard) {
      teamChartCard.setAttribute("data-hni-panel", "team-chart");
      hideZoomButtonsInCard(teamChartCard);
    }

    if (
      regionTableCard &&
      teamChartCard &&
      regionTableCard.parentElement === teamChartCard.parentElement &&
      !(teamChartCard.parentElement.innerText || "").includes("KPI TT DVKH")
    ) {
      teamChartCard.parentElement.classList.add("hni-left-subrow");
    }

    document.querySelectorAll("[role='dialog']").forEach((dlg) => {
      const txt = dlg.innerText || "";
      if (/1\. Biểu đồ KPI Nhân sự|2\. So sánh Team 3 miền|3\. Biểu đồ So sánh Team/.test(txt)) {
        dlg.style.setProperty("display", "none", "important");
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      applyLayoutBalance();
      setTimeout(() => window.dispatchEvent(new Event("resize")), 250);
    });
  } else {
    applyLayoutBalance();
    setTimeout(() => window.dispatchEvent(new Event("resize")), 250);
  }

  let timer = null;
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(applyLayoutBalance, 80);
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();

// === THANH TỔNG QUAN % KPI CÁC TEAM (2 HÀNG + 1 HÀNG TÊN TEAM NGAY DƯỚI "TT DVKH T12") ===
(function initTeamKpiQuickBar() {
  const BAR_ID = "hniTeamKpiQuickBar";
  const STYLE_ID = "hni-team-kpi-quickbar-style";
  const WRAPPER_ID = "hniKpiStackWrapper";
  const SUB_TEAM_ROW_ID = "hniSubTeamNameRow";


  const TABLE_STRUCT_TAGS = new Set(["TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "COLGROUP", "COL"]);

  let isScrollingProgrammatically = false;
  let lastRenderSignature = "";
  let isApplyingDom = false;

  function getCurrentMonthTag() {
    return "T" + (new Date().getMonth() + 1);
  }

  function injectQuickBarStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #${WRAPPER_ID} {
        display: flex !important;
        flex-direction: column !important;
        align-items: stretch !important;
        gap: 8px !important;
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
        margin-bottom: 8px !important;
      }
      .hni-kpi-top-header-row {
        display: flex !important;
        flex-direction: row !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 12px !important;
        flex-wrap: nowrap !important;
        width: 100% !important;
        box-sizing: border-box !important;
      }
      .hni-kpi-top-left {
        display: inline-flex !important;
        align-items: center !important;
        gap: 12px !important;
        min-width: 0 !important;
        flex: 1 1 auto !important;
      }
      .hni-kpi-title-nowrap {
        white-space: nowrap !important;
        flex-shrink: 0 !important;
        font-weight: 700 !important;
        margin-right: 4px !important;
      }
      .hni-kpi-top-left input {
        max-width: 220px !important;
        min-width: 150px !important;
        width: 100% !important;
      }
      .hni-kpi-top-right {
        display: inline-flex !important;
        align-items: center !important;
        gap: 6px !important;
        flex-shrink: 0 !important;
        margin-left: auto !important;
      }
      #${BAR_ID} {
        display: flex !important;
        flex-direction: row !important;
        align-items: stretch !important;
        justify-content: space-between !important;
        gap: 6px !important;
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .hni-team-chip {
        flex: 1 1 0;
        min-width: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 3px;
        padding: 6px 4px;
        border-radius: 9px;
        border: 1px solid #cbd5e1;
        background: #ffffff;
        color: #1e293b;
        font-size: 11.5px;
        line-height: 1.2;
        cursor: pointer;
        user-select: none;
        transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
      }
      .hni-team-chip:hover {
        background: #eff6ff;
        border-color: #2563eb;
        color: #1d4ed8;
      }
      .hni-team-chip.is-active {
        background: #2563eb;
        border-color: #2563eb;
        color: #ffffff;
      }
      .hni-team-chip-name {
        width: 100%;
        text-align: center;
        font-weight: 600;
        font-size: 11px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .hni-team-chip-pct {
        font-weight: 700;
        font-size: 12px;
        padding: 1.5px 7px;
        border-radius: 7px;
        background: rgba(37, 99, 235, 0.1);
        color: #1d4ed8;
        white-space: nowrap;
      }
      .hni-team-chip.is-active .hni-team-chip-pct {
        background: rgba(255, 255, 255, 0.22);
        color: #ffffff;
      }
      #${SUB_TEAM_ROW_ID} {
        display: block !important;
        width: 100% !important;
        box-sizing: border-box !important;
        margin: 6px 0 4px 0 !important;
        padding: 4px 8px !important;
        font-size: 13.5px !important;
        font-weight: 700 !important;
        color: #0f172a !important;
        background: #f8fafc !important;
        border-left: 3px solid #2563eb !important;
        border-radius: 4px !important;
        line-height: 1.35 !important;
      }
      .hni-team-target-highlight {
        outline: 2px solid #2563eb !important;
        outline-offset: 2px;
        border-radius: 8px;
      }
    `;
    document.head.appendChild(style);
  }

  function findKpiTitleAndHeaderRow() {
    const kpiTitle = Array.from(document.querySelectorAll("h1, h2, h3, h4, strong, span, div")).find((el) => {
      if (el.children.length > 0) return false;
      const t = (el.textContent || "").trim();
      return /^KPI\s+TT\s+DVKH(\s+T\d{1,2})?$/i.test(t);
    });
    if (!kpiTitle) return { kpiTitle: null, headerRow: null };

    const desiredTitle = "KPI TT DVKH " + getCurrentMonthTag();
    if ((kpiTitle.textContent || "").trim() !== desiredTitle) {
      kpiTitle.textContent = desiredTitle;
    }
    kpiTitle.classList.add("hni-kpi-title-nowrap");

    let headerRow = kpiTitle.parentElement;
    for (let i = 0; i < 4 && headerRow; i++) {
      const hasSearch = Boolean(headerRow.querySelector("input"));
      const hasFilterBtn = Array.from(headerRow.querySelectorAll("button")).some((b) =>
        /^(tất cả|đạt|kđ)$/i.test((b.textContent || "").trim())
      );
      if (hasSearch && hasFilterBtn) {
        return { kpiTitle, headerRow };
      }
      headerRow = headerRow.parentElement;
    }

    return { kpiTitle, headerRow: kpiTitle.parentElement };
  }

  function setupTwoRowHeader(headerRow, kpiTitle, bar) {
    if (!headerRow || !headerRow.parentElement) return;

    const searchInput = headerRow.querySelector("input");
    const filterBtn = Array.from(headerRow.querySelectorAll("button")).find((b) =>
      /^(tất cả|đạt|kđ)$/i.test((b.textContent || "").trim())
    );
    if (!kpiTitle || !searchInput || !filterBtn) return;

    const parent = headerRow.parentElement;
    let stack = document.getElementById(WRAPPER_ID);
    if (!stack) {
      stack = document.createElement("div");
      stack.id = WRAPPER_ID;
      parent.insertBefore(stack, headerRow);
    } else if (parent !== stack && stack.parentElement !== parent) {
      parent.insertBefore(stack, headerRow);
    }

    if (headerRow.parentElement !== stack) {
      stack.appendChild(headerRow);
    }

    headerRow.classList.add("hni-kpi-top-header-row");

    let leftGroup = headerRow.querySelector(":scope > .hni-kpi-top-left");
    if (!leftGroup) {
      leftGroup = document.createElement("div");
      leftGroup.className = "hni-kpi-top-left";
      headerRow.insertBefore(leftGroup, headerRow.firstChild);
    }
    if (kpiTitle.parentElement !== leftGroup) {
      leftGroup.appendChild(kpiTitle);
    }
    const searchWrap =
      searchInput.parentElement && searchInput.parentElement !== headerRow && searchInput.parentElement !== leftGroup
        ? searchInput.parentElement
        : searchInput;
    if (searchWrap && searchWrap.parentElement !== leftGroup) {
      leftGroup.appendChild(searchWrap);
    }

    const kpiSheetBtn = headerRow.querySelector('[data-sheet-nav="kpi-sheet"]');
    const filterGroup = filterBtn.parentElement && filterBtn.parentElement !== headerRow ? filterBtn.parentElement : filterBtn;

    let rightGroup = headerRow.querySelector(":scope > .hni-kpi-top-right");
    if (!rightGroup) {
      rightGroup = document.createElement("div");
      rightGroup.className = "hni-kpi-top-right";
      headerRow.appendChild(rightGroup);
    }
    if (kpiSheetBtn && kpiSheetBtn.parentElement !== rightGroup) {
      rightGroup.appendChild(kpiSheetBtn);
    }
    if (filterGroup && filterGroup.parentElement !== rightGroup) {
      rightGroup.appendChild(filterGroup);
    }

    if (bar && bar.parentElement !== stack) {
      stack.appendChild(bar);
    }
  }

  function findFirstKpiTable() {
    const tables = Array.from(document.querySelectorAll("table"));
    return (
      tables.find((tbl) => {
        const rect = tbl.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        const txt = (tbl.innerText || "").toUpperCase();
        return txt.includes("MÃ SỐ") && txt.includes("NHÂN SỰ") && txt.includes("TỔNG KPI");
      }) || null
    );
  }

  function findBannerContainerAboveTable(firstTable) {
    if (!firstTable) return null;
    const tableRect = firstTable.getBoundingClientRect();

    const bannerLeaf = Array.from(document.querySelectorAll("div, span, p, h1, h2, h3, h4, strong, b, td, th")).find(
      (el) => {
        if (el.id === WRAPPER_ID || el.id === BAR_ID || el.id === SUB_TEAM_ROW_ID) return false;
        if (el.closest("#" + WRAPPER_ID) || el.closest("#" + BAR_ID)) return false;
        if (el.contains(firstTable) || el.children.length > 0) return false;
        const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (!/^TT\s*DVKH(\s*T\d{1,2})?$/i.test(txt) || txt.length > 25) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom <= tableRect.top + 24 && tableRect.top - r.bottom <= 180;
      }
    );

    if (!bannerLeaf) return null;

    let curr = bannerLeaf;
    while (curr && curr.parentElement && curr.parentElement !== document.body) {
      const parent = curr.parentElement;
      if (
        !TABLE_STRUCT_TAGS.has(curr.tagName) &&
        !TABLE_STRUCT_TAGS.has(parent.tagName) &&
        !curr.contains(firstTable) &&
        parent.contains(firstTable)
      ) {
        return curr;
      }
      curr = parent;
    }
    return null;
  }

  function syncRowBelowTtDvkh(items) {
    const firstTable = findFirstKpiTable();
    if (!firstTable || !firstTable.parentElement) return null;

    const hniItem = items.find((x) => /hni/i.test(x.name));
    const teamTitleText = hniItem ? hniItem.name : "Team HNI Thành";

    let subRow = document.getElementById(SUB_TEAM_ROW_ID);
    if (!subRow) {
      subRow = document.createElement("div");
      subRow.id = SUB_TEAM_ROW_ID;
    }
    if (subRow.textContent !== teamTitleText) {
      subRow.textContent = teamTitleText;
    }

    const bannerBlock = findBannerContainerAboveTable(firstTable);
    if (bannerBlock && bannerBlock.parentElement) {
      if (subRow.parentElement !== bannerBlock.parentElement || subRow.previousElementSibling !== bannerBlock) {
        bannerBlock.insertAdjacentElement("afterend", subRow);
      }
      return subRow;
    }

    let tableAnchor = firstTable;
    while (tableAnchor.parentElement && TABLE_STRUCT_TAGS.has(tableAnchor.parentElement.tagName)) {
      tableAnchor = tableAnchor.parentElement;
    }
    if (tableAnchor.parentElement) {
      if (subRow.parentElement !== tableAnchor.parentElement || subRow.nextElementSibling !== tableAnchor) {
        tableAnchor.parentElement.insertBefore(subRow, tableAnchor);
      }
    }

    return subRow;
  }

  function parsePercentValue(rawText) {
    if (!rawText) return null;
    const match = String(rawText).replace(",", ".").match(/-?\d+(?:\.\d+)?\s*%/);
    if (!match) return null;
    const num = parseFloat(match[0].replace("%", "").trim());
    return Number.isFinite(num) ? num : null;
  }

  function formatPercentText(pctNum) {
    if (typeof pctNum === "number" && Number.isFinite(pctNum)) {
      return pctNum.toFixed(2).replace(".", ",") + "%";
    }
    return "—";
  }

  function collectTeamKpiItems() {
    const clean = (v) => String(v || "").normalize("NFC").replace(/\s+/g, " ").trim().toUpperCase();

    return (window.hniKpiSections || [])
      .map((sec) => {
        let name = String(sec.teamName || sec.sheetName || "Team").trim();
        if (/^TT\s*DVKH(\s*T\d{1,2})?$/i.test(name)) name = "Team HNI Thành";

        const kpiIdx = (sec.headers || []).findIndex((h) => clean(h) === clean("Tổng KPI"));
        const summaryRow = (sec.rows || []).find((row) =>
          (row || []).some((c) => /^TỶ LỆ\s*%$/.test(clean(c)))
        );
        const pct = kpiIdx >= 0 && summaryRow ? parsePercentValue(summaryRow[kpiIdx]) : null;

        return { name, pct };
      })
      .sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  }

  function findTeamTargetElement(teamName) {
    const cleanTarget = teamName.trim().toLowerCase();

    if (cleanTarget.includes("hni")) {
      const subRow = document.getElementById(SUB_TEAM_ROW_ID);
      if (subRow) return subRow;
    }

    const allEls = Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, strong, div, span, p, td, th"));
    const matches = allEls.filter((el) => {
      if (el.closest("#" + BAR_ID) || el.closest("#" + WRAPPER_ID) || el.id === SUB_TEAM_ROW_ID) return false;
      if (el.offsetHeight <= 0 || el.offsetWidth <= 0) return false;
      const txt = (el.textContent || "").trim().toLowerCase();
      if (!txt) return false;
      const isExactOrPrefix =
        txt === cleanTarget || txt.startsWith(cleanTarget + " ") || txt.startsWith(cleanTarget + " -");
      if (!isExactOrPrefix) return false;
      const inRegionCompare = Boolean(el.closest("table")) && (el.closest("table").innerText || "").includes("RANK");
      return !inRegionCompare;
    });

    const leafOrHeading =
      matches.find((el) => el.children.length === 0 && el.tagName !== "TD") || matches[0] || null;

    if (leafOrHeading) {
      let box = leafOrHeading.parentElement;
      for (let i = 0; i < 3 && box; i++) {
        if (box.querySelector("table") && box.getBoundingClientRect().height >= 90) {
          return box;
        }
        box = box.parentElement;
      }
      return leafOrHeading;
    }

    return null;
  }

  function findScrollableContainer(el) {
    let curr = el ? el.parentElement : null;
    while (curr && curr !== document.body && curr !== document.documentElement) {
      const st = window.getComputedStyle(curr);
      const overflowY = st.overflowY;
      if ((overflowY === "auto" || overflowY === "scroll") && curr.scrollHeight > curr.clientHeight + 30) {
        return curr;
      }
      curr = curr.parentElement;
    }
    return null;
  }

  function scrollToTeamSection(teamName, chipEl) {
    document.querySelectorAll("#" + BAR_ID + " .hni-team-chip").forEach((c) => c.classList.remove("is-active"));
    if (chipEl) chipEl.classList.add("is-active");

    const target = findTeamTargetElement(teamName);
    if (!target) return;

    isScrollingProgrammatically = true;
    const scroller = findScrollableContainer(target);

    if (scroller) {
      const scrollerRect = scroller.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const targetTop = scroller.scrollTop + (targetRect.top - scrollerRect.top) - 10;
      scroller.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    } else {
      const y = target.getBoundingClientRect().top + window.scrollY - 80;
      window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
    }

    target.classList.add("hni-team-target-highlight");
    setTimeout(() => {
      target.classList.remove("hni-team-target-highlight");
      isScrollingProgrammatically = false;
    }, 900);
  }

  function renderTeamKpiQuickBar() {
    if (isScrollingProgrammatically || isApplyingDom) return;
    isApplyingDom = true;
    try {
      injectQuickBarStyles();

      const { kpiTitle, headerRow } = findKpiTitleAndHeaderRow();
      if (!headerRow || !headerRow.parentElement) return;

      const items = collectTeamKpiItems();
      const signature = items.map((x) => x.name + ":" + formatPercentText(x.pct)).join("|");
      let bar = document.getElementById(BAR_ID);

      if (!bar) {
        bar = document.createElement("div");
        bar.id = BAR_ID;
        bar.setAttribute("role", "navigation");
        bar.setAttribute("aria-label", "KPI tổng quan các team");
        lastRenderSignature = "";
      }

      setupTwoRowHeader(headerRow, kpiTitle, bar);

      if (items.length > 0 && (signature !== lastRenderSignature || bar.children.length !== items.length)) {
        lastRenderSignature = signature;
        const activeName = (bar.querySelector(".hni-team-chip.is-active .hni-team-chip-name")?.textContent || "").trim();

        bar.innerHTML = "";
        items.forEach((item) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "hni-team-chip" + (activeName === item.name ? " is-active" : "");
          chip.title = item.name + " — " + formatPercentText(item.pct);

          const nameSpan = document.createElement("span");
          nameSpan.className = "hni-team-chip-name";
          nameSpan.textContent = item.name;

          const pctSpan = document.createElement("span");
          pctSpan.className = "hni-team-chip-pct";
          pctSpan.textContent = formatPercentText(item.pct);

          chip.appendChild(nameSpan);
          chip.appendChild(pctSpan);
          chip.addEventListener("click", () => scrollToTeamSection(item.name, chip));
          bar.appendChild(chip);
        });
      }

    } catch (err) {
      console.warn("Thanh KPI team:", err);
    } finally {
      isApplyingDom = false;
    }
  }

  function scheduleInitialSync() {
    renderTeamKpiQuickBar();
    setTimeout(renderTeamKpiQuickBar, 400);
    setTimeout(renderTeamKpiQuickBar, 1200);
    setTimeout(renderTeamKpiQuickBar, 2500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scheduleInitialSync);
  } else {
    scheduleInitialSync();
  }

  window.addEventListener("hni:kpi-data", renderTeamKpiQuickBar);

  let debounceTimer = null;
  const observer = new MutationObserver((mutations) => {
    if (isApplyingDom || isScrollingProgrammatically) return;
    const isSelfChange = mutations.every((m) => {
      const t = m.target;
      if (!(t instanceof Element)) return false;
      return (
        Boolean(t.closest("#" + WRAPPER_ID)) ||
        t.id === SUB_TEAM_ROW_ID ||
        t.classList.contains("hni-team-target-highlight")
      );
    });
    if (isSelfChange) return;

    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(renderTeamKpiQuickBar, 250);
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class"]
  });
})();

// === NÚT NHỎ QUAY LẠI ĐẦU TRANG (GÓC DƯỚI PHẢI) ===
(function initBackToTopButton() {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "↑";
  btn.title = "Về đầu trang";
  btn.setAttribute("aria-label", "Về đầu trang");
  btn.style.cssText =
    "position:fixed;right:20px;bottom:16px;width:32px;height:32px;padding:0;border:0;border-radius:50%;" +
    "background:#2563eb;color:#fff;font-size:17px;line-height:32px;cursor:pointer;z-index:900;" +
    "box-shadow:0 2px 8px rgba(0,0,0,.25);display:none;";
  document.body.appendChild(btn);

  // Trang có thể cuộn cả cửa sổ hoặc cuộn riêng từng cột, nên theo dõi tất cả
  const scrolled = new Set();

  document.addEventListener("scroll", (e) => {
    const el = e.target === document ? document.scrollingElement || document.documentElement : e.target;
    if (el.scrollTop > 200) scrolled.add(el);
    else scrolled.delete(el);
    btn.style.display = scrolled.size ? "block" : "none";
  }, true);

  btn.addEventListener("click", () => {
    scrolled.forEach((el) => el.scrollTo({ top: 0, behavior: "smooth" }));
  });
})();

// === CS QUALITY DASHBOARD & CLICK SỐ LỖI ĐỂ CUỘN TỚI NHÂN SỰ ===
(function initCsQualityDashboardWidget() {
  const QC_ERRORS_WEB_APP_URL = "https://script.google.com/macros/s/AKfycby0PTjG5Dureb1komzO6FmZljOQ2krq6t9kypiA54scJ5SEvly6XV-lkSncZ-Q5wHdVlA/exec";
  const BOX_ID = "csQualityDashboardBox";
  const STYLE_ID = "cs-quality-dashboard-style";
  // Đổi "center" -> "start" nếu muốn đưa khung lên sát đầu màn hình
  const SCROLL_ALIGN = "center";

  let latestQcCounts = {};
  let latestQcItems = [];
  let latestMonth = new Date().getMonth() + 1;
  let qcState = "loading"; // loading | ok | error

  function esc(v) {
    return String(v || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #${BOX_ID} {
        margin-top: 12px;
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 10px;
        padding: 12px;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
        box-sizing: border-box;
        width: 100%;
        scroll-margin-top: 72px;
      }
      .csqd-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid #e2e8f0;
        flex-wrap: wrap;
      }
      .csqd-title {
        font-size: 14px;
        font-weight: 700;
        color: #0f172a;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .csqd-meta {
        font-size: 11.5px;
        color: #475569;
        background: #f1f5f9;
        padding: 3px 8px;
        border-radius: 999px;
        font-weight: 600;
      }
      .csqd-table-wrap {
        width: 100%;
        max-height: 360px;
        overflow: auto;
        border: 1px solid #e2e8f0;
        border-radius: 8px;
      }
      .csqd-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12px;
      }
      .csqd-table th {
        position: sticky;
        top: 0;
        background: #f8fafc;
        color: #1e293b;
        font-weight: 700;
        text-align: left;
        padding: 7px 8px;
        border-bottom: 1px solid #cbd5e1;
        white-space: nowrap;
        z-index: 1;
      }
      .csqd-table td {
        padding: 7px 8px;
        border-bottom: 1px solid #f1f5f9;
        vertical-align: top;
        color: #1e293b;
        scroll-margin-top: 72px;
      }
      .csqd-table td.csqd-err-content {
        white-space: pre-line;
        min-width: 220px;
        line-height: 1.4;
      }
      .csqd-row-highlight td {
        background: #fef3c7 !important;
        transition: background-color 0.25s ease;
      }
      .csqd-click-btn {
        border: 0;
        background: #fee2e2;
        color: #b91c1c;
        font-weight: 700;
        font-size: 12px;
        padding: 2px 8px;
        border-radius: 999px;
        cursor: pointer;
        line-height: 1.3;
      }
      .csqd-click-btn:hover {
        background: #fca5a5;
        color: #7f1d1d;
      }
    `;
    document.head.appendChild(style);
  }

  function findLeftTargetContainer() {
    const subRow = document.querySelector(".hni-left-subrow");
    if (subRow && subRow.parentElement) {
      return { parent: subRow.parentElement, insertAfter: subRow };
    }
    const leftPane = document.getElementById("leftPane");
    if (leftPane) {
      return { parent: leftPane, insertAfter: null };
    }
    return null;
  }

  function ensureCsQualityBox() {
    injectStyles();
    const loc = findLeftTargetContainer();
    if (!loc || !loc.parent) return null;

    let box = document.getElementById(BOX_ID);
    if (!box) {
      box = document.createElement("section");
      box.id = BOX_ID;
      box.setAttribute("aria-label", "CS Quality Dashboard");
      box.innerHTML = `
        <div class="csqd-header">
          <div class="csqd-title">CS Quality Dashboard</div>
          <div class="csqd-meta" id="csqdMonthMeta">Tháng ${latestMonth} • 0 lỗi</div>
        </div>
        <div class="csqd-table-wrap">
          <table class="csqd-table">
            <thead>
              <tr>
                <th style="width:46px;text-align:center;">STT</th>
                <th style="width:74px;">Mã số</th>
                <th style="width:140px;">Nhân sự</th>
                <th style="width:120px;">Ticket</th>
                <th>Nội dung lỗi (Đánh giá)</th>
              </tr>
            </thead>
            <tbody id="csqdTableBody">
              <tr><td colspan="5" style="text-align:center;color:#64748b;padding:14px;">Đang tải dữ liệu lỗi QC theo tháng...</td></tr>
            </tbody>
          </table>
        </div>
      `;
    }

    if (loc.insertAfter) {
      if (box.parentElement !== loc.parent || box.previousElementSibling !== loc.insertAfter) {
        loc.insertAfter.insertAdjacentElement("afterend", box);
      }
    } else if (box.parentElement !== loc.parent) {
      loc.parent.appendChild(box);
    }

    return box;
  }

  function findScrollParent(el) {
    let curr = el ? el.parentElement : null;
    while (curr && curr !== document.body && curr !== document.documentElement) {
      const st = window.getComputedStyle(curr);
      if ((st.overflowY === "auto" || st.overflowY === "scroll") && curr.scrollHeight > curr.clientHeight + 20) {
        return curr;
      }
      curr = curr.parentElement;
    }
    return null;
  }

  function alignElementInViewport(el, alignMode) {
    if (!el) return;
    const scroller = findScrollParent(el);
    if (scroller) {
      const sRect = scroller.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const offsetInScroller = scroller.scrollTop + (eRect.top - sRect.top);
      let targetTop;
      if (alignMode === "start") {
        targetTop = offsetInScroller - 12;
      } else {
        targetTop = offsetInScroller - (scroller.clientHeight - eRect.height) / 2;
      }
      scroller.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    } else {
      el.scrollIntoView({ behavior: "smooth", block: alignMode === "start" ? "start" : "center" });
    }
  }

  function scrollToStaffInQualityDashboard(maSo) {
    const cleanMs = String(maSo || "").trim();
    if (!cleanMs) return;

    const box = ensureCsQualityBox();
    if (!box) return;

    const rows = Array.from(box.querySelectorAll("tbody tr[data-ms]"));
    const targetRow = rows.find((r) => (r.getAttribute("data-ms") || "").trim() === cleanMs);

    rows.forEach((r) => r.classList.remove("csqd-row-highlight"));

    if (targetRow) {
      targetRow.classList.add("csqd-row-highlight");
      const wrap = box.querySelector(".csqd-table-wrap");
      if (wrap) {
        const centerInsideWrap = targetRow.offsetTop - (wrap.clientHeight - targetRow.offsetHeight) / 2;
        wrap.scrollTo({ top: Math.max(0, centerInsideWrap), behavior: "smooth" });
      }
      alignElementInViewport(targetRow, SCROLL_ALIGN);
      setTimeout(() => targetRow.classList.remove("csqd-row-highlight"), 2500);
    } else {
      alignElementInViewport(box, SCROLL_ALIGN);
    }
  }

  // Chỉ giữ lỗi của nhân sự thuộc tab đang chọn (Tổng đài / KAT)
  function filterItemsByTeam(items) {
    const getMs = window.hniGetTeamMsList;
    if (typeof getMs !== "function") return items;
    const msList = getMs();
    if (!Array.isArray(msList) || !msList.length) return items;
    const set = new Set(msList);
    return items.filter(it => set.has(String(it.maSo || "").trim()));
  }

  function renderQualityTable(items, monthNum) {
    const box = ensureCsQualityBox();
    if (!box) return;

    const list = filterItemsByTeam(Array.isArray(items) ? items : []);
    const metaEl = document.getElementById("csqdMonthMeta");
    const tbody = document.getElementById("csqdTableBody");

    if (metaEl) {
      metaEl.textContent = `Tháng ${monthNum || latestMonth} • ${list.length} lỗi`;
    }

    if (!tbody) return;

    if (qcState !== "ok") {
      if (metaEl) metaEl.textContent = `Tháng ${monthNum || latestMonth}`;
      const msg = qcState === "error" ? "Không tải được dữ liệu QC. Vui lòng kiểm tra quyền truy cập Web App." : "Đang tải dữ liệu lỗi QC theo tháng...";
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#64748b;padding:14px;">${msg}</td></tr>`;
      return;
    }

    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#64748b;padding:14px;">Không có lỗi QC trong tháng ${monthNum || latestMonth}.</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map((item, idx) => {
      const ms = String(item.maSo || "").trim();
      return `
        <tr data-ms="${esc(ms)}">
          <td style="text-align:center;font-weight:600;">${idx + 1}</td>
          <td><span class="pill-ms">${esc(ms)}</span></td>
          <td style="font-weight:600;">${esc(item.nhanSu || "—")}</td>
          <td>${esc(item.ticket || "—")}</td>
          <td class="csqd-err-content">${esc(item.noiDungLoi || "")}</td>
        </tr>
      `;
    }).join("");
  }

  function ensureQcHeaderColumn() {
    const tbody = document.getElementById("shiftTableBody");
    const table = tbody && tbody.closest("table");
    const headerRow = table && table.querySelector("thead tr");
    if (!headerRow || headerRow.querySelector('th[data-qc-err-col="1"]')) return;

    const ths = Array.from(headerRow.children);
    const kpiTh = ths.find((th) => /^kpi$/i.test((th.textContent || "").trim()));
    const th = document.createElement("th");
    th.setAttribute("data-qc-err-col", "1");
    th.style.textAlign = "center";
    th.textContent = "QC";

    if (kpiTh) headerRow.insertBefore(th, kpiTh);
    else headerRow.appendChild(th);
  }

  function applyCountsToShiftTable(countsObj) {
    ensureQcHeaderColumn();
    const tbody = document.getElementById("shiftTableBody");
    if (!tbody) return;

    Array.from(tbody.querySelectorAll("tr")).forEach((tr) => {
      const tds = Array.from(tr.children);
      if (tds.length < 5) return;

      const ms = (tds[0].textContent || "").trim();
      const count = Number((countsObj && countsObj[ms]) || 0);

      let cell = tr.querySelector('td[data-qc-err-cell="1"]');
      if (!cell) {
        cell = document.createElement("td");
        cell.setAttribute("data-qc-err-cell", "1");
        cell.style.textAlign = "center";
        const kpiTd = tds[tds.length - 1];
        tr.insertBefore(cell, kpiTd);
      }

      if (qcState !== "ok") {
        const mark = qcState === "error" ? "!" : "…";
        const tip = qcState === "error" ? "Không tải được dữ liệu QC" : "Đang tải dữ liệu QC";
        cell.innerHTML = `<span style="color:#94a3b8;font-weight:600;" title="${tip}">${mark}</span>`;
      } else if (count > 0) {
        cell.innerHTML = `<button type="button" class="csqd-click-btn" data-jump-ms="${esc(ms)}" title="Bấm để xem chi tiết lỗi tại CS Quality Dashboard">${count}</button>`;
        const btn = cell.querySelector("button[data-jump-ms]");
        if (btn && !btn.dataset.bound) {
          btn.dataset.bound = "1";
          btn.addEventListener("click", function (ev) {
            ev.stopPropagation();
            scrollToStaffInQualityDashboard(ms);
          });
        }
      } else {
        cell.innerHTML = `<span style="color:#94a3b8;font-weight:600;">0</span>`;
      }
    });
  }

  function markQcFailed() {
    // Giữ số liệu cũ nếu trước đó đã tải thành công
    if (qcState !== "ok") qcState = "error";
    applyCountsToShiftTable(latestQcCounts);
    renderQualityTable(latestQcItems, latestMonth);
  }

  function fetchQcData() {
    ensureCsQualityBox();
    applyCountsToShiftTable(latestQcCounts);
    renderQualityTable(latestQcItems, latestMonth);

    if (!QC_ERRORS_WEB_APP_URL || !QC_ERRORS_WEB_APP_URL.startsWith("https://script.google.com/")) {
      return;
    }

    const currentMonth = new Date().getMonth() + 1;
    latestMonth = currentMonth;

    const cbName = "__csqd_cb_" + Date.now() + "_" + Math.floor(Math.random() * 10000);
    const url = new URL(QC_ERRORS_WEB_APP_URL);
    url.searchParams.set("action", "getQcSummary");
    url.searchParams.set("month", String(currentMonth));
    url.searchParams.set("callback", cbName);

    let finished = false;
    const script = document.createElement("script");
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      cleanup();
      markQcFailed();
    }, 45000);

    function cleanup() {
      clearTimeout(timer);
      if (script.parentNode) script.parentNode.removeChild(script);
      try { delete window[cbName]; } catch (e) { window[cbName] = undefined; }
    }

    window[cbName] = function (res) {
      if (finished) return;
      finished = true;
      cleanup();

      if (!res || !res.qcErrorCountsByMonth || !res.qcErrorCountsByMonth.counts) {
        markQcFailed();
        return;
      }
      qcState = "ok";

      if (res.qcErrorCountsByMonth.counts) {
        latestQcCounts = res.qcErrorCountsByMonth.counts;
      }
      if (res && res.qcErrorRowsByMonth && Array.isArray(res.qcErrorRowsByMonth.items)) {
        latestQcItems = res.qcErrorRowsByMonth.items;
        latestMonth = Number(res.qcErrorRowsByMonth.month) || currentMonth;
      }

      applyCountsToShiftTable(latestQcCounts);
      renderQualityTable(latestQcItems, latestMonth);
    };

    script.src = url.toString();
    script.async = true;
    script.onerror = function () {
      if (finished) return;
      finished = true;
      cleanup();
      markQcFailed();
    };

    try {
      document.head.appendChild(script);
    } catch (e) {
      cleanup();
    }
  }

  window.addEventListener("hni:kpi-data", fetchQcData);
  window.addEventListener("hni:team-change", function () {
    renderQualityTable(latestQcItems, latestMonth);
  });
  const observer = new MutationObserver(() => {
    applyCountsToShiftTable(latestQcCounts);
    ensureCsQualityBox();
  });
  const tbodyEl = document.getElementById("shiftTableBody");
  if (tbodyEl) observer.observe(tbodyEl, { childList: true });

  setTimeout(fetchQcData, 300);
})();

// === GIAO DIỆN ĐIỆN THOẠI ===
(function initMobileLayout() {
  const STYLE_ID = "hni-mobile-layout-style";
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    @media (max-width: 768px) {
      .split-resizer, #resetSplitBtn { display: none !important; }

      /* --- Thanh tiêu đề bảng Tổng hợp: tự xuống dòng, không bóp chữ --- */
      #leftPane > .card:first-child > .card-header {
        flex-wrap: wrap !important;
        gap: 6px 8px !important;
        align-items: center !important;
      }
      #leftPane > .card:first-child > .card-header > span:first-child { white-space: nowrap; }
      #leftPane .hni-solo-btn--summary { margin: 0 !important; }
      #shiftTeamTabs { margin: 0 !important; order: 5; }
      #shiftDayBtn {
        order: 6;
        margin: 0 0 0 auto !important;
        white-space: nowrap !important;
        font-size: 11.5px !important;
        padding: 4px 10px !important;
      }
      #shiftCountLabel { order: 7; white-space: nowrap; flex-basis: 100%; text-align: right; }

      /* --- Bảng Tổng hợp gọn hơn để thấy đủ cột KPI --- */
      #shiftTableBody td, #leftPane thead th {
        padding: 6px 4px !important;
        font-size: 11.5px !important;
      }
      #shiftTableBody td:nth-child(2) { min-width: 78px; }
      #shiftTableBody .pill-ms,
      #shiftTableBody .pill-level,
      #shiftTableBody .pill-kpi { font-size: 10.5px !important; padding: 2px 6px !important; }
      #shiftTableBody .shift-list { display: flex; flex-wrap: wrap; gap: 3px; }
      #shiftTableBody .shift-badge { font-size: 10px !important; padding: 1px 5px !important; white-space: nowrap; }

      /* --- Khung KPI: tiêu đề, ô tìm kiếm, nút lọc --- */
      .kpi-header-bar, .hni-kpi-top-header-row { flex-wrap: wrap !important; gap: 8px !important; }
      .kpi-header-left, .hni-kpi-top-left { flex: 1 1 100% !important; flex-wrap: wrap !important; gap: 8px !important; }
      .hni-kpi-top-left input, .staff-search-pill { min-width: 0 !important; max-width: none !important; width: 100% !important; }
      .hni-kpi-top-right { margin-left: 0 !important; width: 100% !important; justify-content: flex-end !important; flex-wrap: wrap !important; }
      .hni-solo-btn--kpi { margin: 0 6px 0 0 !important; }

      /* --- Thanh chọn team: vuốt ngang thay vì ép 8 ô vào 1 hàng --- */
      #hniTeamKpiQuickBar {
        overflow-x: auto !important;
        justify-content: flex-start !important;
        -webkit-overflow-scrolling: touch;
        padding-bottom: 4px !important;
      }
      .hni-team-chip { flex: 0 0 104px !important; min-width: 104px !important; }

      /* --- CS Quality Dashboard: mỗi lỗi là 1 thẻ --- */
      .csqd-table-wrap { max-height: none !important; overflow: visible !important; border: 0 !important; }
      .csqd-table, .csqd-table tbody { display: block; width: 100%; }
      .csqd-table thead { display: none; }
      .csqd-table tr {
        display: grid;
        grid-template-columns: 22px auto 1fr;
        gap: 4px 8px;
        align-items: center;
        padding: 8px 6px;
        border-bottom: 1px solid #e2e8f0;
      }
      .csqd-table td { padding: 0 !important; border: 0 !important; min-width: 0 !important; }
      .csqd-table td:nth-child(1) { grid-column: 1; }
      .csqd-table td:nth-child(2) { grid-column: 2; }
      .csqd-table td:nth-child(3) { grid-column: 3; }
      .csqd-table td:nth-child(4) { grid-column: 1 / -1; color: #64748b; font-size: 11.5px; }
      .csqd-table td:nth-child(5) { grid-column: 1 / -1; word-break: break-word; }
      .csqd-table tr td[colspan] { grid-column: 1 / -1 !important; text-align: center; }
    }
  `;
  document.head.appendChild(style);
})();
