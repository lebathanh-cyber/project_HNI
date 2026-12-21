(function () {
  const APPS_SCRIPT_WEB_APP_URL = "https://script.google.com/macros/s/AKfycby0PTjG5Dureb1komzO6FmZljOQ2krq6t9kypiA54scJ5SEvly6XV-lkSncZ-Q5wHdVlA/exec";
  const STORAGE_SPLIT_KEY = "hni_split_left_width_px_v1";

  let metaState = null;
  let verifiedPasscode = "";
  let autoTimer = null;
  let currentZoomFactor = 1.0;
  let latestDashboardData = null;
  let activeEvalFilter = "ALL"; // ALL | DAT | KD
  let activeTeam = "TD"; // TD = Team Thành (tab TĐ) | KAT = Team Linh (tab KAT)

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

  window.__hniCallBackendApi = callBackendApi;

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

  // ===== TAB TEAM: TĐ (Team Thành) / KAT (Team Linh) =====
  function getTeamRows(data) {
    const rows = data && Array.isArray(data.shiftRows) ? data.shiftRows : [];
    return rows.filter(r => (r.team || "TD") === activeTeam);
  }

  // Cho phần CS Quality Dashboard biết đang ở team nào và gồm những mã số nào
  window.hniTeamInfo = function () {
    return {
      team: activeTeam,
      ready: !!latestDashboardData,
      ms: new Set(getTeamRows(latestDashboardData).map(r => String(r.ms).trim()))
    };
  };

  function parsePctNum(v) {
    const n = parseFloat(String(v == null ? "" : v).replace("%", "").replace(",", ".").trim());
    return isNaN(n) ? 0 : n;
  }

  // Biểu đồ KPI nhân sự của team KAT: lấy từ các bảng KPI (cùng nguồn với bảng Team Linh)
  function buildTeamMemberChart(data) {
    const msSet = new Set(getTeamRows(data).map(r => String(r.ms).trim()));
    const out = [];
    const seen = new Set();
    ((data && data.kpiSections) || []).forEach(sec => {
      const hs = (sec.headers || []).map(normalizeFold);
      const msIdx = hs.findIndex(h => h.includes("ma so") || h === "ms");
      const nameIdx = hs.findIndex(h => h.includes("nhan su") || h.includes("ho ten"));
      const slcvIdx = hs.findIndex(h => h.includes("ty le slcv"));
      const slkhIdx = hs.findIndex(h => h.includes("ty le slkh"));
      const totalIdx = hs.findIndex(h => h.includes("tong kpi"));
      if (msIdx < 0) return;
      (sec.rows || []).forEach(row => {
        const ms = String(row[msIdx] || "").trim();
        if (!msSet.has(ms) || seen.has(ms)) return;
        seen.add(ms);
        out.push({
          label: String((nameIdx >= 0 ? row[nameIdx] : "") || ms).trim(),
          slcv: slcvIdx >= 0 ? parsePctNum(row[slcvIdx]) : 0,
          slkh: slkhIdx >= 0 ? parsePctNum(row[slkhIdx]) : 0,
          totalKpi: totalIdx >= 0 ? parsePctNum(row[totalIdx]) : 0
        });
      });
    });
    return out;
  }

  function renderMemberChartBlock(ov) {
    const el = document.getElementById("block1Container");
    if (!el) return;
    const items = activeTeam === "TD"
      ? ((ov && ov.memberChart) || [])
      : buildTeamMemberChart(latestDashboardData);
    el.innerHTML = renderBarChartSvg(
      items,
      [
        { key: "slcv", label: "Tỷ lệ SLCV", color: "#2563eb" },
        { key: "slkh", label: "Tỷ lệ SLKH", color: "#dc2626" },
        { key: "totalKpi", label: "Tổng KPI", color: "#f59e0b" }
      ],
      false
    );
  }

  function injectTeamTabStyles() {
    if (document.getElementById("hniTeamTabStyles")) return;
    const st = document.createElement("style");
    st.id = "hniTeamTabStyles";
    st.textContent =
      '[data-sheet-nav="summary-schedule"]{margin-right:0 !important}' +
      "#hniTeamTabs{display:inline-flex;align-items:center;gap:2px;margin-left:8px;margin-right:auto;padding:2px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:10px;flex:0 0 auto}" +
      "#hniTeamTabs button{border:0;background:transparent;color:#334155;font-size:11.5px;font-weight:700;font-family:inherit;padding:3px 12px;border-radius:8px;cursor:pointer;line-height:1.3}" +
      "#hniTeamTabs button:hover{background:#e2e8f0}" +
      "#hniTeamTabs button.is-active,#hniTeamTabs button.is-active:hover{background:#2563eb;color:#fff}";
    document.head.appendChild(st);
  }

  function updateTeamTabButtons() {
    document.querySelectorAll("#hniTeamTabs button").forEach(b => {
      b.classList.toggle("is-active", b.getAttribute("data-team") === activeTeam);
    });
  }

  function switchTeam(team) {
    if (team === activeTeam) return;
    activeTeam = team;
    updateTeamTabButtons();
    if (latestDashboardData) {
      renderShiftTable(latestDashboardData);
      renderMemberChartBlock(latestDashboardData.extraOverview);
    }
    window.dispatchEvent(new Event("hni:team-change")); // CS Quality Dashboard đổi theo
  }

  function mountTeamTabs() {
    injectTeamTabStyles();
    if (document.getElementById("hniTeamTabs")) { updateTeamTabButtons(); return; }
    const anchor = document.querySelector('[data-sheet-nav="summary-schedule"]');
    if (!anchor) return;
    const wrap = document.createElement("span");
    wrap.id = "hniTeamTabs";
    wrap.setAttribute("role", "tablist");
    wrap.innerHTML =
      '<button type="button" data-team="TD" title="Team Thành">TĐ</button>' +
      '<button type="button" data-team="KAT" title="Team Linh">KAT</button>';
    wrap.addEventListener("click", function (e) {
      const b = e.target.closest("button[data-team]");
      if (b) switchTeam(b.getAttribute("data-team"));
    });
    anchor.insertAdjacentElement("afterend", wrap);
    updateTeamTabButtons();
  }
  [300, 1200, 2500].forEach(t => setTimeout(mountTeamTabs, t));

  function renderVtoAmBlocks(overview) {
    const ov = overview || {};
    const b2Title = "2. " + (ov.title || "So sánh Team 3 miền");
    document.getElementById("block2Title").textContent = b2Title;
    const b2ZoomBtn = document.querySelector('[data-zoom-target="block2Container"]');
    if (b2ZoomBtn) b2ZoomBtn.setAttribute("data-zoom-title", b2Title);

    renderMemberChartBlock(ov);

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
    const anchor = document.getElementById("hniTeamTabs") || document.querySelector('[data-sheet-nav="summary-schedule"]');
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
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#64748b;padding:16px;">Không có dữ liệu ca trực.</td></tr>';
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
    mountTeamTabs();
    fillDaySelect(data.dateLabel);
    renderShiftTable(data);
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
          document.getElementById("lastSyncText").textContent = "Lỗi đồng bộ, đang hiện dữ liệu cũ";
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
    )}&longitude=${encodeURIComponent(lon)}&current=temperature_2m,weather_code,is_day&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("Không tải được thời tiết");
    const json = await res.json();
    const cur = json && json.current ? json.current : {};
    const temp = cur.temperature_2m !== undefined ? Math.round(Number(cur.temperature_2m)) : null;
    const condition = mapWeatherCodeVi(cur.weather_code);
    return { temp, condition, code: cur.weather_code, isDay: cur.is_day };
  }

  // ===== NỀN GRADIENT THEO THỜI TIẾT (ngày / đêm) =====
  const WEATHER_BG_KEY = "hni_weather_bg_v1";
  const WEATHER_BG = {
    clear:   { day: ["#cfe5fb", "#e3f1fd", "#fdf3c8"], night: ["#0b1220", "#15244a", "#1f3163"] },
    partly:  { day: ["#d6e8f8", "#e8f0f7", "#fbeccb"], night: ["#0e1626", "#1a2744", "#24335a"] },
    cloudy:  { day: ["#dde4ec", "#c9d3df", "#e7ecf2"], night: ["#111827", "#1d2635", "#283245"] },
    fog:     { day: ["#e6e8eb", "#d3d7dc", "#eceef0"], night: ["#161b22", "#232a33", "#2d3540"] },
    rain:    { day: ["#cadbea", "#9db4ca", "#d3e0eb"], night: ["#0d1827", "#182841", "#20324d"] },
    storm:   { day: ["#8d9cb0", "#5f6f86", "#8190a6"], night: ["#090e18", "#161d2e", "#251f3a"] },
    snow:    { day: ["#eef4fa", "#dcebf7", "#f7fafc"], night: ["#18233a", "#25344f", "#31425f"] }
  };

  function weatherGroupFromCode(code) {
    const c = Number(code);
    if (c === 0 || c === 1) return "clear";
    if (c === 2) return "partly";
    if (c === 3) return "cloudy";
    if (c === 45 || c === 48) return "fog";
    if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return "rain";
    if (c >= 95 && c <= 99) return "storm";
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return "snow";
    return "cloudy";
  }

  function injectWeatherBgStyle() {
    if (document.getElementById("hniWeatherBgStyle")) return;
    const st = document.createElement("style");
    st.id = "hniWeatherBgStyle";
    st.textContent =
      "html{background:var(--hni-weather-bg, #f1f5f9) fixed;min-height:100%}" +
      "body{background:transparent !important}";
    document.head.appendChild(st);
  }


  // ===== LỊCH ÂM (thuật toán Hồ Ngọc Đức, múi giờ +7) =====
  // @@LUNAR_BEGIN
  function lunarJdFromDate(dd, mm, yy) {
    const a = Math.floor((14 - mm) / 12);
    const y = yy + 4800 - a;
    const m = mm + 12 * a - 3;
    return dd + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
  }
  function lunarNewMoon(k) {
    const T = k / 1236.85, T2 = T * T, T3 = T2 * T, dr = Math.PI / 180;
    let Jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
    Jd1 += 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
    const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
    const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
    const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
    let C1 = (0.1734 - 0.000393 * T) * Math.sin(M * dr) + 0.0021 * Math.sin(2 * dr * M);
    C1 -= 0.4068 * Math.sin(Mpr * dr) - 0.0161 * Math.sin(dr * 2 * Mpr);
    C1 -= 0.0004 * Math.sin(dr * 3 * Mpr);
    C1 += 0.0104 * Math.sin(dr * 2 * F) - 0.0051 * Math.sin(dr * (M + Mpr));
    C1 -= 0.0074 * Math.sin(dr * (M - Mpr)) - 0.0004 * Math.sin(dr * (2 * F + M));
    C1 -= 0.0004 * Math.sin(dr * (2 * F - M)) + 0.0006 * Math.sin(dr * (2 * F + Mpr));
    C1 += 0.0010 * Math.sin(dr * (2 * F - Mpr)) + 0.0005 * Math.sin(dr * (2 * Mpr + M));
    const deltat = T < -11
      ? 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3
      : -0.000278 + 0.000265 * T + 0.000262 * T2;
    return Jd1 + C1 - deltat;
  }
  function lunarSunLongitude(jdn) {
    const T = (jdn - 2451545.0) / 36525, T2 = T * T, dr = Math.PI / 180;
    const M = 357.52910 + 35999.05030 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
    const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
    let DL = (1.914600 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
    DL += (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) + 0.000290 * Math.sin(dr * 3 * M);
    let L = (L0 + DL) * dr;
    L -= Math.PI * 2 * Math.floor(L / (Math.PI * 2));
    return L;
  }
  function lunarSunSector(dayNumber, tz) { return Math.floor(lunarSunLongitude(dayNumber - 0.5 - tz / 24.0) / Math.PI * 6); }
  function lunarNewMoonDay(k, tz) { return Math.floor(lunarNewMoon(k) + 0.5 + tz / 24.0); }
  function lunarMonth11(yy, tz) {
    const off = lunarJdFromDate(31, 12, yy) - 2415021;
    const k = Math.floor(off / 29.530588853);
    let nm = lunarNewMoonDay(k, tz);
    if (lunarSunSector(nm, tz) >= 9) nm = lunarNewMoonDay(k - 1, tz);
    return nm;
  }
  function lunarLeapOffset(a11, tz) {
    const k = Math.floor((a11 - 2415021.076998695) / 29.530588853 + 0.5);
    let last = 0, i = 1;
    let arc = lunarSunSector(lunarNewMoonDay(k + i, tz), tz);
    do {
      last = arc;
      i++;
      arc = lunarSunSector(lunarNewMoonDay(k + i, tz), tz);
    } while (arc !== last && i < 14);
    return i - 1;
  }
  function solarToLunar(dd, mm, yy) {
    const tz = 7;
    const dayNumber = lunarJdFromDate(dd, mm, yy);
    const k = Math.floor((dayNumber - 2415021.076998695) / 29.530588853);
    let monthStart = lunarNewMoonDay(k + 1, tz);
    if (monthStart > dayNumber) monthStart = lunarNewMoonDay(k, tz);
    let a11 = lunarMonth11(yy, tz);
    let b11 = a11;
    let lunarYear;
    if (a11 >= monthStart) {
      lunarYear = yy;
      a11 = lunarMonth11(yy - 1, tz);
    } else {
      lunarYear = yy + 1;
      b11 = lunarMonth11(yy + 1, tz);
    }
    const lunarDay = dayNumber - monthStart + 1;
    const diff = Math.floor((monthStart - a11) / 29);
    let leap = 0;
    let lunarMonth = diff + 11;
    if (b11 - a11 > 365) {
      const leapDiff = lunarLeapOffset(a11, tz);
      if (diff >= leapDiff) {
        lunarMonth = diff + 10;
        if (diff === leapDiff) leap = 1;
      }
    }
    if (lunarMonth > 12) lunarMonth -= 12;
    if (lunarMonth >= 11 && diff < 4) lunarYear -= 1;
    return { day: lunarDay, month: lunarMonth, year: lunarYear, leap: leap };
  }
  function lunarYearName(y) {
    const can = ["Canh", "Tân", "Nhâm", "Quý", "Giáp", "Ất", "Bính", "Đinh", "Mậu", "Kỷ"][y % 10];
    const chi = ["Thân", "Dậu", "Tuất", "Hợi", "Tý", "Sửu", "Dần", "Mão", "Thìn", "Tỵ", "Ngọ", "Mùi"][y % 12];
    return can + " " + chi;
  }
  // @@LUNAR_END

  // ===== GIAO DIỆN NGÀY LỄ (tự động theo ngày) =====
  // @@HOLIDAY_BEGIN
  // day / night: 3 màu gradient nền | topbar: thanh trên cùng | strip: dải chúc mừng | fx: hiệu ứng rơi
  // Muốn thêm/sửa ngày lễ: thêm 1 mục ở đây và 1 điều kiện trong hniDetectHoliday.
  const HOLIDAY_THEMES = {
    noel: {
      day: ["#fde2e2", "#e2f2e7", "#fff4e8"], night: ["#2b0d12", "#0e2a1b", "#1b1a2e"],
      topbar: ["#7f1d1d", "#14532d"], strip: ["#b91c1c", "#15803d"],
      fx: [{ type: "snow", count: 70 }]
    },
    newyear: {
      day: ["#e0e7ff", "#fbe8f6", "#fff4cf"], night: ["#0e1030", "#1e1347", "#2d1860"],
      topbar: ["#1e1b4b", "#581c87"], strip: ["#7c3aed", "#db2777"],
      fx: [{ type: "confetti", count: 70, colors: ["#f59e0b", "#ec4899", "#6366f1", "#10b981", "#ef4444"] },
           { type: "emoji", chars: ["✨", "🎉"], count: 8, size: [14, 20] }]
    },
    tet: {
      day: ["#ffdada", "#fff0c2", "#ffe1e4"], night: ["#380909", "#4a1c0a", "#2e0a16"],
      topbar: ["#7f1d1d", "#b45309"], strip: ["#dc2626", "#d97706"],
      fx: [{ type: "emoji", chars: ["🌸", "🌼"], count: 28, size: [14, 22] },
           { type: "emoji", chars: ["🧧"], count: 6, size: [16, 22] }]
    },
    apr30: {
      day: ["#ffdcdc", "#fff6c9", "#ffe3e3"], night: ["#3a0b0b", "#3b2e08", "#380d0d"],
      topbar: ["#991b1b", "#a16207"], strip: ["#dc2626", "#ca8a04"],
      fx: [{ type: "emoji", chars: ["⭐"], count: 18, size: [14, 20] },
           { type: "confetti", count: 30, colors: ["#dc2626", "#facc15"] }]
    },
    may1: {
      day: ["#ffe1dc", "#ffeccf", "#fff3c8"], night: ["#3b0f0b", "#3d2209", "#3a2e0a"],
      topbar: ["#b91c1c", "#c2410c"], strip: ["#dc2626", "#ea580c"],
      fx: [{ type: "confetti", count: 50, colors: ["#dc2626", "#f59e0b", "#ffffff"] },
           { type: "emoji", chars: ["⭐"], count: 8, size: [14, 20] }]
    },
    sep2: {
      day: ["#ffdada", "#fff8d6", "#ffe0e0"], night: ["#3a0b0b", "#3b3008", "#380d0d"],
      topbar: ["#991b1b", "#a16207"], strip: ["#dc2626", "#ca8a04"],
      fx: [{ type: "emoji", chars: ["⭐"], count: 18, size: [14, 20] },
           { type: "confetti", count: 30, colors: ["#dc2626", "#facc15"] }]
    },
    giotohung: {
      day: ["#fdecc8", "#ffe4d1", "#fff3d6"], night: ["#33220a", "#3b1a0e", "#2e230c"],
      topbar: ["#92400e", "#9a3412"], strip: ["#b45309", "#c2410c"],
      fx: [{ type: "confetti", count: 30, colors: ["#f59e0b", "#dc2626"] }]
    },
    trungthu: {
      day: ["#fff0c9", "#ffe0d0", "#fdf4d3"], night: ["#1f1630", "#2e1a2a", "#3a2410"],
      topbar: ["#7c2d12", "#9a3412"], strip: ["#ea580c", "#ca8a04"],
      fx: [{ type: "emoji", chars: ["🏮", "⭐", "🌕"], count: 16, size: [14, 22] }]
    },
    valentine: {
      day: ["#ffe0ea", "#ffd9e8", "#fff0f5"], night: ["#34101f", "#431431", "#2b1030"],
      topbar: ["#9d174d", "#be185d"], strip: ["#db2777", "#e11d48"],
      fx: [{ type: "emoji", chars: ["❤️", "💖"], count: 22, size: [14, 20] }]
    },
    women: {
      day: ["#fde4f1", "#efe3fb", "#fff0f6"], night: ["#2f1027", "#271446", "#34132e"],
      topbar: ["#86198f", "#be185d"], strip: ["#c026d3", "#db2777"],
      fx: [{ type: "emoji", chars: ["🌸", "🌷", "🌹"], count: 22, size: [14, 22] }]
    }
  };

  function hniDetectHoliday(date) {
    const d = date.getDate(), m = date.getMonth() + 1, y = date.getFullYear();
    const lu = solarToLunar(d, m, y);

    // Tết Nguyên Đán: 25 tháng Chạp -> mùng 8 tháng Giêng
    if ((lu.month === 12 && lu.day >= 25) || (lu.month === 1 && lu.day <= 8)) {
      const tetYear = lu.month === 12 ? lu.year + 1 : lu.year;
      return Object.assign({ id: "tet", text: "🧧 Chúc mừng năm mới " + lunarYearName(tetYear) + "! Vạn sự như ý – An khang thịnh vượng 🧧" }, HOLIDAY_THEMES.tet);
    }
    if (m === 12 && d >= 15 && d <= 26) {
      return Object.assign({ id: "noel", text: "🎄 Merry Christmas! Chúc cả team một mùa Giáng sinh ấm áp và bình an 🎄" }, HOLIDAY_THEMES.noel);
    }
    if ((m === 12 && d >= 27) || (m === 1 && d <= 3)) {
      const ny = m === 12 ? y + 1 : y;
      return Object.assign({ id: "newyear", text: "🎉 Chúc mừng năm mới " + ny + "! Một năm mới nhiều sức khỏe và thành công 🎉" }, HOLIDAY_THEMES.newyear);
    }
    if (m === 4 && d >= 28) {
      return Object.assign({ id: "apr30", text: "⭐ Mừng ngày Giải phóng miền Nam 30/4 – Thống nhất đất nước ⭐" }, HOLIDAY_THEMES.apr30);
    }
    if (m === 5 && d <= 2) {
      return Object.assign({ id: "may1", text: "⭐ Chúc mừng ngày Quốc tế Lao động 1/5 ⭐" }, HOLIDAY_THEMES.may1);
    }
    if ((m === 8 && d >= 31) || (m === 9 && d <= 3)) {
      return Object.assign({ id: "sep2", text: "⭐ Chào mừng Quốc khánh 2/9 – Độc lập, Tự do ⭐" }, HOLIDAY_THEMES.sep2);
    }
    if (lu.month === 3 && lu.day >= 8 && lu.day <= 10) {
      return Object.assign({ id: "giotohung", text: "🌾 Giỗ Tổ Hùng Vương 10/3 – Uống nước nhớ nguồn 🌾" }, HOLIDAY_THEMES.giotohung);
    }
    if (lu.month === 8 && lu.day >= 13 && lu.day <= 15) {
      return Object.assign({ id: "trungthu", text: "🏮 Chúc cả team Tết Trung thu vui vẻ, đoàn viên 🏮" }, HOLIDAY_THEMES.trungthu);
    }
    if (m === 2 && (d === 13 || d === 14)) {
      return Object.assign({ id: "valentine", text: "💖 Happy Valentine's Day – chúc cả team một ngày ngập tràn yêu thương 💖" }, HOLIDAY_THEMES.valentine);
    }
    if (m === 3 && (d === 7 || d === 8)) {
      return Object.assign({ id: "women83", text: "🌷 Chúc mừng Ngày Quốc tế Phụ nữ 8/3 🌷" }, HOLIDAY_THEMES.women);
    }
    if (m === 10 && (d === 19 || d === 20)) {
      return Object.assign({ id: "women2010", text: "🌹 Chúc mừng Ngày Phụ nữ Việt Nam 20/10 🌹" }, HOLIDAY_THEMES.women);
    }
    return null;
  }
  // @@HOLIDAY_END

  // ===== HIỆU ỨNG RƠI (tuyết / hoa / confetti) =====
  const COLD_SNOW_MAX_TEMP = 15; // °C: từ mức này trở xuống thì có tuyết rơi
  let weatherState = { code: null, isDay: null, temp: null };
  let weatherGradient = "";
  const fx = { canvas: null, ctx: null, parts: [], raf: 0, key: "", w: 0, h: 0, dpr: 1 };
  const FX_REDUCED = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function fxRnd(a, b) { return a + Math.random() * (b - a); }
  function fxPick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function fxResize() {
    if (!fx.canvas) return;
    fx.dpr = Math.min(window.devicePixelRatio || 1, 2);
    fx.w = window.innerWidth;
    fx.h = window.innerHeight;
    fx.canvas.width = Math.round(fx.w * fx.dpr);
    fx.canvas.height = Math.round(fx.h * fx.dpr);
    fx.ctx.setTransform(fx.dpr, 0, 0, fx.dpr, 0, 0);
  }

  function fxEnsureCanvas() {
    if (fx.canvas) return;
    const c = document.createElement("canvas");
    c.id = "hniFxCanvas";
    c.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:60";
    document.body.appendChild(c);
    fx.canvas = c;
    fx.ctx = c.getContext("2d");
    fxResize();
    window.addEventListener("resize", fxResize);
  }

  function fxBuild(kinds) {
    const scale = Math.max(0.6, Math.min(1.3, (fx.w * fx.h) / (1600 * 900)));
    const parts = [];
    kinds.forEach(k => {
      const n = Math.round((k.count || 20) * scale);
      for (let i = 0; i < n; i++) {
        const p = {
          type: k.type, x: fxRnd(0, fx.w), y: fxRnd(0, fx.h),
          phase: fxRnd(0, 6.28), dp: fxRnd(0.01, 0.03), rot: fxRnd(0, 6.28), vr: fxRnd(-0.03, 0.03), vx: 0
        };
        if (k.type === "snow") {
          p.r = fxRnd(1.5, 4); p.vy = fxRnd(0.5, 1.5); p.drift = fxRnd(0.2, 0.7);
        } else if (k.type === "emoji") {
          const sz = k.size || [14, 20];
          p.ch = fxPick(k.chars); p.size = fxRnd(sz[0], sz[1]); p.vy = fxRnd(0.6, 1.5); p.drift = fxRnd(0.3, 0.9); p.vx = fxRnd(-0.1, 0.1);
        } else {
          p.color = fxPick(k.colors || ["#f59e0b", "#ef4444"]); p.cw = fxRnd(5, 9); p.ch2 = fxRnd(3, 6); p.vy = fxRnd(0.8, 1.9); p.drift = fxRnd(0.3, 0.8);
        }
        parts.push(p);
      }
    });
    fx.parts = parts;
  }

  function fxFrame() {
    fx.raf = requestAnimationFrame(fxFrame);
    const ctx = fx.ctx, w = fx.w, h = fx.h;
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < fx.parts.length; i++) {
      const p = fx.parts[i];
      p.y += p.vy;
      p.phase += p.dp;
      p.x += Math.sin(p.phase) * p.drift + p.vx;
      p.rot += p.vr;
      if (p.y > h + 30) { p.y = -30; p.x = fxRnd(0, w); }
      if (p.x > w + 30) p.x = -30; else if (p.x < -30) p.x = w + 30;

      if (p.type === "snow") {
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, 6.2832);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = "rgba(110,150,205,0.55)";
        ctx.stroke();
      } else if (p.type === "emoji") {
        ctx.globalAlpha = 0.92;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.sin(p.rot) * 0.5);
        ctx.font = Math.round(p.size) + 'px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(p.ch, 0, 0);
        ctx.restore();
      } else {
        ctx.globalAlpha = 0.9;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.cw / 2, -p.ch2 / 2, p.cw, p.ch2);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  function fxStop() {
    if (fx.raf) cancelAnimationFrame(fx.raf);
    fx.raf = 0;
    fx.parts = [];
    if (fx.ctx) fx.ctx.clearRect(0, 0, fx.w, fx.h);
  }

  function setEffects(kinds) {
    const key = JSON.stringify(kinds);
    if (key === fx.key) return;
    fx.key = key;
    if (!kinds.length || FX_REDUCED) { fxStop(); return; }
    fxEnsureCanvas();
    fxBuild(kinds);
    if (!fx.raf) fx.raf = requestAnimationFrame(fxFrame);
  }

  function injectFestiveStyle() {
    if (document.getElementById("hniFestiveStyle")) return;
    const st = document.createElement("style");
    st.id = "hniFestiveStyle";
    st.textContent =
      ".topbar{background:var(--hni-topbar,#0f172a) !important}" +
      "#hniFestiveStrip{padding:5px 14px;text-align:center;font-size:12.5px;font-weight:700;color:#fff;letter-spacing:.2px;text-shadow:0 1px 2px rgba(0,0,0,.28)}";
    document.head.appendChild(st);
  }

  function setFestiveStrip(theme) {
    let el = document.getElementById("hniFestiveStrip");
    if (!theme) { if (el) el.remove(); return; }
    if (!el) {
      const top = document.querySelector(".topbar");
      if (!top) return;
      el = document.createElement("div");
      el.id = "hniFestiveStrip";
      top.insertAdjacentElement("afterend", el);
    }
    el.style.background = "linear-gradient(90deg," + theme.strip[0] + "," + theme.strip[1] + ")";
    el.textContent = theme.text;
  }

  function isDayNow() {
    if (weatherState.isDay !== null && weatherState.isDay !== undefined) return Number(weatherState.isDay) === 1;
    const hour = new Date().getHours();
    return hour >= 6 && hour < 18;
  }

  // Gộp: nền theo thời tiết  <  giao diện ngày lễ (nếu có)  +  hiệu ứng tuyết/hoa/confetti
  function applyFestiveLayer() {
    try {
      injectFestiveStyle();
      const root = document.documentElement;
      const theme = hniPreviewTheme() || hniDetectHoliday(new Date());

      if (theme) {
        const pal = isDayNow() ? theme.day : theme.night;
        root.style.setProperty("--hni-weather-bg", "linear-gradient(160deg," + pal[0] + " 0%," + pal[1] + " 50%," + pal[2] + " 100%)");
        root.style.setProperty("--hni-topbar", "linear-gradient(90deg," + theme.topbar[0] + "," + theme.topbar[1] + ")");
      } else {
        root.style.removeProperty("--hni-topbar");
        if (weatherGradient) root.style.setProperty("--hni-weather-bg", weatherGradient);
        else root.style.removeProperty("--hni-weather-bg");
      }
      setFestiveStrip(theme);

      const kinds = theme ? theme.fx.slice() : [];
      const hasSnow = kinds.some(k => k.type === "snow");
      const snowing = weatherState.code !== null && weatherGroupFromCode(weatherState.code) === "snow";
      const cold = weatherState.temp !== null && weatherState.temp <= COLD_SNOW_MAX_TEMP;
      if ((snowing || cold) && !hasSnow) kinds.push({ type: "snow", count: 45 });
      setEffects(hniFxEnabled ? kinds : []);
      hniUpdateWeatherScene();
      hniUpdateHolidayScene(theme);
    } catch (e) {}
  }

  function applyWeatherBackground(code, isDay, temp) {
    try {
      const t = temp === undefined || temp === null || isNaN(Number(temp)) ? null : Number(temp);
      weatherState = { code: code, isDay: isDay === undefined ? null : isDay, temp: t };
      injectWeatherBgStyle();
      const day = isDayNow();
      const pal = WEATHER_BG[weatherGroupFromCode(code)][day ? "day" : "night"];
      weatherGradient = "linear-gradient(160deg," + pal[0] + " 0%," + pal[1] + " 50%," + pal[2] + " 100%)";
      document.documentElement.style.setProperty("--hni-weather-bg", weatherGradient);
      localStorage.setItem(WEATHER_BG_KEY, JSON.stringify({ code: code, temp: t, ts: Date.now() }));
    } catch (e) {}
    applyFestiveLayer();
  }

  // ===== NỀN KÍNH TRONG SUỐT + ICON THỜI TIẾT (kiểu iPhone) + NÚT BẬT/TẮT =====
  const FX_ENABLED_KEY = "hni_bg_fx_enabled_v1";
  const FX_TOGGLE_PASS = "02112020";
  let hniFxEnabled = true;
  try { hniFxEnabled = localStorage.getItem(FX_ENABLED_KEY) !== "0"; } catch (e) {}
  document.documentElement.classList.toggle("hni-fx-off", !hniFxEnabled);

  (function injectGlassStyle() {
    if (document.getElementById("hniGlassStyle")) return;
    const st = document.createElement("style");
    st.id = "hniGlassStyle";
    st.textContent = [
      "html.hni-fx-off{background:#f1f5f9 !important}",
      /* Thẻ kính trong suốt */
      "html:not(.hni-fx-off) .hni-glass{background-color:rgba(255,255,255,.26) !important;-webkit-backdrop-filter:blur(10px) saturate(1.25);backdrop-filter:blur(10px) saturate(1.25)}",
      "html:not(.hni-fx-off)[data-hni-day='0'] .hni-glass{background-color:rgba(255,255,255,.60) !important}",
      "html:not(.hni-fx-off) .hni-glass .hni-glass{-webkit-backdrop-filter:none;backdrop-filter:none}",
      "html:not(.hni-fx-off) .hni-glass-cell{background-color:rgba(255,255,255,.18) !important}",
      "html:not(.hni-fx-off)[data-hni-day='0'] .hni-glass-cell{background-color:rgba(255,255,255,.40) !important}",
      /* Lớp cảnh thời tiết (nằm sau toàn bộ nội dung) */
      "#hniWxScene{position:fixed;left:0;top:0;width:100%;height:100%;z-index:-1;pointer-events:none;overflow:hidden}",
      "html.hni-fx-off #hniWxScene{display:none}",
      "#hniWxScene .wx-sun,#hniWxScene .wx-moon{position:absolute;top:5vh;right:6vw;width:min(190px,28vw);height:min(190px,28vw)}",
      "#hniWxScene .wx-sun svg{animation:hniWxSpin 120s linear infinite;filter:drop-shadow(0 0 38px rgba(255,196,40,.75))}",
      "#hniWxScene .wx-moon svg{filter:drop-shadow(0 0 30px rgba(255,248,210,.6))}",
      "#hniWxScene .wx-sun svg,#hniWxScene .wx-moon svg{width:100%;height:100%}",
      "#hniWxScene .wx-cloud{position:absolute;left:0;will-change:transform;animation:hniWxCloud linear infinite}",
      "#hniWxScene .wx-cloud svg{display:block;width:100%;height:auto}",
      "#hniWxScene .wx-cloud g{fill:rgba(255,255,255,.92)}",
      "#hniWxScene[data-tone='grey'] .wx-cloud g{fill:rgba(132,148,170,.88)}",
      "#hniWxScene[data-tone='dark'] .wx-cloud g{fill:rgba(70,82,104,.92)}",
      "#hniWxScene[data-tone='night'] .wx-cloud g{fill:rgba(92,108,140,.70)}",
      "#hniWxScene .wx-star{position:absolute;border-radius:50%;background:#fff;animation:hniWxTwinkle ease-in-out infinite}",
      "#hniWxScene .wx-drop{position:absolute;top:-60px;width:2px;height:20px;border-radius:2px;background:linear-gradient(to bottom,rgba(255,255,255,0),rgba(255,255,255,.85));animation:hniWxRain linear infinite}",
      "#hniWxScene .wx-fog{position:absolute;left:-20%;width:140%;height:90px;border-radius:50%;background:radial-gradient(ellipse at center,rgba(255,255,255,.55),rgba(255,255,255,0) 70%);animation:hniWxFog ease-in-out infinite alternate}",
      "#hniWxScene .wx-flash{position:absolute;inset:0;background:rgba(255,255,255,.6);opacity:0;animation:hniWxFlash 7s infinite}",
      "@keyframes hniWxSpin{to{transform:rotate(360deg)}}",
      "@keyframes hniWxCloud{from{transform:translate3d(-45vw,0,0)}to{transform:translate3d(110vw,0,0)}}",
      "@keyframes hniWxTwinkle{0%,100%{opacity:.2}50%{opacity:1}}",
      "@keyframes hniWxRain{from{transform:translate3d(0,0,0) rotate(12deg)}to{transform:translate3d(-70px,calc(100vh + 90px),0) rotate(12deg)}}",
      "@keyframes hniWxFog{from{transform:translateX(-6%)}to{transform:translateX(6%)}}",
      "@keyframes hniWxFlash{0%,90%,100%{opacity:0}91%{opacity:.85}92%{opacity:.05}93%{opacity:.7}95%{opacity:0}}",
      "@media (prefers-reduced-motion:reduce){#hniWxScene *{animation:none !important}}",
      /* Khối bật/tắt trong cửa sổ quản trị */
      "#hniFxAdminBox{margin-top:14px;padding:12px;border:1px dashed #cbd5e1;border-radius:10px;display:flex;flex-direction:column;gap:8px;font-size:12.5px;color:#0f172a}",
      "#hniFxAdminBox .fx-row{display:flex;align-items:center;justify-content:space-between;gap:8px}",
      "#hniFxAdminBox .fx-state{font-weight:700}",
      "#hniFxAdminBox input{padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;width:100%;box-sizing:border-box}",
      "#hniFxAdminBox button{padding:6px 12px;border:0;border-radius:8px;background:#2563eb;color:#fff;font:inherit;font-weight:700;cursor:pointer;white-space:nowrap}",
      "#hniFxAdminBox .fx-err{color:#dc2626;min-height:14px;font-size:12px}"
    ].join("\n");
    document.head.appendChild(st);
  })();

  // --- Tự động làm các thẻ trắng thành kính trong suốt ---
  const hniGlassSeen = new WeakSet();
  const HNI_GLASS_SKIP = { TABLE:1, THEAD:1, TBODY:1, TFOOT:1, TR:1, INPUT:1, BUTTON:1, SELECT:1, TEXTAREA:1, OPTION:1, SPAN:1, A:1, LABEL:1, CANVAS:1, SVG:1, IMG:1, I:1, B:1, STRONG:1, SMALL:1, SCRIPT:1, STYLE:1 };
  function hniIsLightBg(cs) {
    const m = String(cs.backgroundColor || "").match(/rgba?\(([^)]+)\)/);
    if (!m) return false;
    const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    const a = p.length > 3 ? p[3] : 1;
    return a >= 0.85 && p[0] >= 240 && p[1] >= 240 && p[2] >= 240;
  }
  function hniScanGlass() {
    if (!hniFxEnabled) return;
    const roots = ["splitWorkspace", "filterWorkspace", "dedupWorkspace"]
      .map(id => document.getElementById(id)).filter(Boolean);
    roots.forEach(root => {
      const all = root.querySelectorAll("*");
      for (let i = 0; i < all.length; i++) {
        const el = all[i];
        if (hniGlassSeen.has(el)) continue;
        const tag = el.tagName;
        if (HNI_GLASS_SKIP[tag]) continue;
        if (!el.offsetParent && getComputedStyle(el).position !== "fixed") continue; // đang ẩn: chưa đánh dấu
        const isCell = tag === "TD" || tag === "TH";
        const r = el.getBoundingClientRect();
        if (!isCell && (r.width < 100 || r.height < 36)) { hniGlassSeen.add(el); continue; }
        const cs = getComputedStyle(el);
        hniGlassSeen.add(el);
        if (cs.position === "sticky") continue; // giữ nguyên để không bị chữ chồng khi cuộn
        if (!hniIsLightBg(cs)) continue;
        el.classList.add(isCell ? "hni-glass-cell" : "hni-glass");
      }
    });
  }
  let hniGlassTimer = 0;
  function hniScheduleGlass() {
    if (!hniFxEnabled) return;
    clearTimeout(hniGlassTimer);
    hniGlassTimer = setTimeout(hniScanGlass, 350);
  }
  try {
    new MutationObserver(function (muts) {
      for (let i = 0; i < muts.length; i++) {
        const t = muts[i].target;
        if (t && t.id === "hniWxScene") continue;
        hniScheduleGlass();
        return;
      }
    }).observe(document.body, { childList: true, subtree: true });
  } catch (e) {}
  window.addEventListener("load", hniScheduleGlass);
  setTimeout(hniScheduleGlass, 800);
  setTimeout(hniScheduleGlass, 3000);

  // --- Cảnh thời tiết: mặt trời / trăng sao / mây / mưa / sấm / sương / tuyết ---
  let hniSceneKey = "";
  function hniCloudHtml(top, width, dur, delay, opacity) {
    return '<div class="wx-cloud" style="top:' + top + "%;width:" + width + "px;opacity:" + opacity +
      ";animation-duration:" + dur + "s;animation-delay:-" + delay + 's">' +
      '<svg viewBox="0 0 200 110"><g><circle cx="60" cy="68" r="30"/><circle cx="95" cy="48" r="38"/>' +
      '<circle cx="140" cy="62" r="32"/><rect x="40" y="62" width="130" height="36" rx="18"/></g></svg></div>';
  }
  function hniSunHtml() {
    let rays = "";
    for (let i = 0; i < 12; i++) rays += '<line x1="100" y1="10" x2="100" y2="34" transform="rotate(' + (i * 30) + ' 100 100)"/>';
    return '<div class="wx-sun"><svg viewBox="0 0 200 200"><defs><radialGradient id="hniSunG"><stop offset="0" stop-color="#fff8c9"/>' +
      '<stop offset=".6" stop-color="#ffd43b"/><stop offset="1" stop-color="#ffb300"/></radialGradient></defs>' +
      '<circle cx="100" cy="100" r="92" fill="rgba(255,214,64,.18)"/>' +
      '<g stroke="#ffc933" stroke-width="7" stroke-linecap="round">' + rays + "</g>" +
      '<circle cx="100" cy="100" r="50" fill="url(#hniSunG)"/></svg></div>';
  }
  function hniMoonHtml() {
    return '<div class="wx-moon"><svg viewBox="0 0 120 120"><defs><mask id="hniMoonMask"><rect width="120" height="120" fill="#fff"/>' +
      '<circle cx="82" cy="44" r="38" fill="#000"/></mask></defs>' +
      '<circle cx="56" cy="62" r="44" fill="#fdf6d8" mask="url(#hniMoonMask)"/></svg></div>';
  }
  function hniStarsHtml(n) {
    let s = "";
    for (let i = 0; i < n; i++) {
      const sz = (1 + Math.random() * 2).toFixed(1);
      s += '<i class="wx-star" style="left:' + (Math.random() * 100).toFixed(1) + "%;top:" + (Math.random() * 62).toFixed(1) +
        "%;width:" + sz + "px;height:" + sz + "px;animation-duration:" + (2 + Math.random() * 4).toFixed(1) +
        "s;animation-delay:-" + (Math.random() * 5).toFixed(1) + 's"></i>';
    }
    return s;
  }
  function hniRainHtml(n) {
    let s = "";
    for (let i = 0; i < n; i++) {
      s += '<i class="wx-drop" style="left:' + (Math.random() * 115).toFixed(1) + "%;animation-duration:" +
        (0.7 + Math.random() * 0.7).toFixed(2) + "s;animation-delay:-" + (Math.random() * 1.5).toFixed(2) +
        "s;opacity:" + (0.35 + Math.random() * 0.55).toFixed(2) + '"></i>';
    }
    return s;
  }
  function hniFogHtml() {
    let s = "";
    for (let i = 0; i < 4; i++) {
      s += '<div class="wx-fog" style="top:' + (12 + i * 22) + "%;animation-duration:" + (14 + i * 5) + "s;animation-delay:-" + (i * 3) + 's"></div>';
    }
    return s;
  }
  function hniBuildScene(group, day) {
    let tone = day ? "white" : "night";
    let html = "";
    const clouds = (list) => list.map(c => hniCloudHtml(c[0], c[1], c[2], c[3], c[4])).join("");
    if (group === "clear") {
      html = day ? hniSunHtml() : hniMoonHtml() + hniStarsHtml(45);
    } else if (group === "partly") {
      html = (day ? hniSunHtml() : hniMoonHtml() + hniStarsHtml(25)) +
        clouds([[18, 260, 95, 20, .95], [44, 200, 130, 70, .85], [62, 300, 160, 10, .8]]);
    } else if (group === "cloudy") {
      tone = day ? "grey" : "night";
      html = clouds([[6, 300, 110, 15, .95], [24, 240, 140, 80, .9], [42, 340, 170, 40, .9], [60, 260, 125, 100, .85], [76, 320, 150, 5, .8]]);
    } else if (group === "fog") {
      tone = day ? "grey" : "night";
      html = hniFogHtml() + clouds([[10, 280, 150, 30, .7]]);
    } else if (group === "rain") {
      tone = day ? "grey" : "night";
      html = clouds([[4, 320, 120, 20, .95], [18, 260, 150, 90, .9], [32, 360, 180, 50, .85]]) + hniRainHtml(75);
    } else if (group === "storm") {
      tone = "dark";
      html = clouds([[3, 340, 130, 25, .98], [17, 280, 160, 95, .95], [30, 380, 190, 60, .9]]) + hniRainHtml(100) + '<div class="wx-flash"></div>';
    } else if (group === "snow") {
      tone = day ? "grey" : "night";
      html = clouds([[5, 320, 140, 20, .9], [20, 260, 170, 85, .85], [34, 340, 200, 45, .8]]);
    }
    return { html: html, tone: tone };
  }
  function hniUpdateWeatherScene() {
    try {
      const day = isDayNow();
      document.documentElement.setAttribute("data-hni-day", day ? "1" : "0");
      let scene = document.getElementById("hniWxScene");
      if (!hniFxEnabled || weatherState.code === null || weatherState.code === undefined) {
        if (scene) scene.innerHTML = "";
        hniSceneKey = "";
        return;
      }
      const group = weatherGroupFromCode(weatherState.code);
      const key = group + "|" + (day ? "d" : "n");
      if (key === hniSceneKey && scene && scene.firstChild) return;
      hniSceneKey = key;
      if (!scene) {
        scene = document.createElement("div");
        scene.id = "hniWxScene";
        scene.setAttribute("aria-hidden", "true");
        document.body.insertBefore(scene, document.body.firstChild);
      }
      const built = hniBuildScene(group, day);
      scene.setAttribute("data-tone", built.tone);
      scene.innerHTML = built.html;
    } catch (e) {}
  }

  // --- Nút tắt/bật hiệu ứng (trong cửa sổ Quản trị viên, cần mật khẩu) ---
  function hniSetFxEnabled(on) {
    hniFxEnabled = !!on;
    try { localStorage.setItem(FX_ENABLED_KEY, on ? "1" : "0"); } catch (e) {}
    document.documentElement.classList.toggle("hni-fx-off", !on);
    hniSceneKey = "";
    applyFestiveLayer();
    if (on) hniScheduleGlass();
    hniRefreshFxAdminBox();
  }
  function hniRefreshFxAdminBox() {
    const stateEl = document.getElementById("hniFxState");
    const btn = document.getElementById("hniFxToggleBtn");
    if (stateEl) stateEl.textContent = hniFxEnabled ? "Đang BẬT" : "Đang TẮT";
    if (btn) btn.textContent = hniFxEnabled ? "Tắt hiệu ứng" : "Bật hiệu ứng";
  }
  function hniMountFxAdminBox() {
    try {
      if (document.getElementById("hniFxAdminBox")) return;
      const anchor = document.getElementById("adminTabsStep") || document.getElementById("adminAuthStep");
      if (!anchor) return;
      const box = document.createElement("div");
      box.id = "hniFxAdminBox";
      box.innerHTML =
        '<div class="fx-row"><span>Hiệu ứng nền thời tiết</span><span class="fx-state" id="hniFxState"></span></div>' +
        '<input type="password" id="hniFxPass" placeholder="Nhập mật khẩu để tắt/bật" autocomplete="off" />' +
        '<div class="fx-row"><span class="fx-err" id="hniFxErr"></span><button type="button" id="hniFxToggleBtn"></button></div>';
      anchor.insertAdjacentElement("afterend", box);
      const passEl = box.querySelector("#hniFxPass");
      const errEl = box.querySelector("#hniFxErr");
      const doToggle = function () {
        if (passEl.value.trim() !== FX_TOGGLE_PASS) {
          errEl.textContent = "Mật khẩu không đúng.";
          return;
        }
        errEl.textContent = "";
        passEl.value = "";
        hniSetFxEnabled(!hniFxEnabled);
      };
      box.querySelector("#hniFxToggleBtn").addEventListener("click", doToggle);
      passEl.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); doToggle(); } });
      window.addEventListener("hni:admin-reset", function () { passEl.value = ""; errEl.textContent = ""; });
      hniRefreshFxAdminBox();
    } catch (e) {}
  }
  hniMountFxAdminBox();

  // ===== CẢNH NGÀY LỄ: Noel / Tết / 30-4 / 2-9 =====
  // Ba Đình 2/9: muốn chèn ảnh/tranh minh hoạ của riêng bạn lên lễ đài, điền đường dẫn ảnh vào đây (để trống = lễ đài trống).
  const HNI_SEP2_IMAGE_URL = "";

  function hniStarPts(cx, cy, R) {
    const r = R * 0.382, p = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? r : R;
      p.push((cx + rad * Math.cos(a)).toFixed(2) + "," + (cy + rad * Math.sin(a)).toFixed(2));
    }
    return p.join(" ");
  }
  const HNI_FLAG_URI = (function () {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><rect width="30" height="20" fill="#da251d"/><polygon points="' +
      hniStarPts(15, 10, 6) + '" fill="#ffff00"/></svg>';
    return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
  })();

  (function injectHolidayStyle() {
    if (document.getElementById("hniHolidayStyle")) return;
    const st = document.createElement("style");
    st.id = "hniHolidayStyle";
    st.textContent = [
      "#hniHolidayBack,#hniHolidayFront{position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;overflow:hidden}",
      "#hniHolidayBack{z-index:-1}#hniHolidayFront{z-index:58}",
      "html.hni-fx-off #hniHolidayBack,html.hni-fx-off #hniHolidayFront{display:none}",
      /* Cờ phất phới */
      ".hd-flagwrap{position:absolute}",
      ".hd-pole{position:absolute;left:0;top:-6px;width:6px;height:calc(var(--w) * 2.3);border-radius:3px;background:linear-gradient(90deg,#8a94a3,#f1f5f9,#6b7686)}",
      ".hd-pole::before{content:'';position:absolute;left:-1px;top:-6px;width:8px;height:8px;border-radius:50%;background:#facc15}",
      ".hd-flag{position:absolute;left:6px;top:0;width:var(--w);height:calc(var(--w) * 2 / 3);display:flex;box-shadow:0 6px 14px rgba(0,0,0,.18)}",
      ".hd-flag .st{flex:1;height:100%;background-image:" + HNI_FLAG_URI + ";background-size:var(--w) calc(var(--w) * 2 / 3);animation:hniFlagWave 1.5s ease-in-out infinite;will-change:transform}",
      ".hd-flag::after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,rgba(0,0,0,.18),rgba(255,255,255,.12) 20%,rgba(0,0,0,.16) 45%,rgba(255,255,255,.10) 70%,rgba(0,0,0,.18));background-size:200% 100%;animation:hniFlagShade 3s linear infinite}",
      "@keyframes hniFlagWave{0%,100%{transform:translateY(calc(var(--w) * -.022))}50%{transform:translateY(calc(var(--w) * .022))}}",
      "@keyframes hniFlagShade{from{background-position:0 0}to{background-position:-200% 0}}",
      /* Ông già Noel */
      ".hd-santa{position:absolute;top:11vh;left:0;width:min(520px,70vw);animation:hniSantaFly 38s linear infinite;will-change:transform}",
      ".hd-santa img{display:block;width:100%;height:auto;animation:hniBob 2.4s ease-in-out infinite;filter:drop-shadow(0 6px 8px rgba(0,0,0,.25));-webkit-user-drag:none}",
      "@keyframes hniSantaFly{0%{transform:translate3d(-520px,30px,0)}22%{transform:translate3d(45vw,-22px,0)}42%{transform:translate3d(calc(100vw + 40px),20px,0)}100%{transform:translate3d(calc(100vw + 40px),20px,0)}}",
      "@keyframes hniBob{0%,100%{transform:translateY(-5px) rotate(-1deg)}50%{transform:translateY(7px) rotate(1.2deg)}}",
      "@keyframes hniGallop{from{transform:rotate(-18deg)}to{transform:rotate(18deg)}}",
      ".hd-sparkle{position:absolute;top:0;width:6px;height:6px;border-radius:50%;background:#fff7c2;box-shadow:0 0 8px 2px rgba(255,235,120,.9);animation:hniSparkle 1.6s ease-in-out infinite}",
      "@keyframes hniSparkle{0%,100%{opacity:0;transform:scale(.3)}50%{opacity:1;transform:scale(1)}}",
      /* Hoa đào / hoa mai */
      ".hd-branch{position:absolute;top:44px;width:min(380px,36vw)}",
      ".hd-branch.is-right{right:0;transform:scaleX(-1)}",
      ".hd-branch.is-left{left:0}",
      ".hd-branch svg{display:block;width:100%;height:auto;transform-origin:0 0;animation:hniSway 6s ease-in-out infinite alternate;filter:drop-shadow(0 4px 6px rgba(80,30,30,.25))}",
      "@keyframes hniSway{from{transform:rotate(-1.4deg)}to{transform:rotate(1.4deg)}}",
      /* Bánh chưng chạy */
      ".hd-bc{position:absolute;bottom:6px;left:0;width:54px;animation:hniRunX linear infinite;will-change:transform}",
      ".hd-bc svg{display:block;width:100%;height:auto;animation:hniHop .42s ease-in-out infinite;overflow:visible}",
      ".hd-bc .bc-leg{animation:hniGallop .21s ease-in-out infinite alternate;transform-box:fill-box;transform-origin:50% 0}",
      ".hd-bc .bc-leg.b{animation-direction:alternate-reverse}",
      "@keyframes hniRunX{from{transform:translate3d(-90px,0,0)}to{transform:translate3d(calc(100vw + 90px),0,0)}}",
      "@keyframes hniHop{0%,100%{transform:translateY(0)}50%{transform:translateY(-9px)}}",
      /* Ba Đình 2/9 */
      ".hd-glow{position:absolute;left:50%;bottom:0;width:100vw;height:70vh;transform:translateX(-50%);background:radial-gradient(ellipse at 50% 100%,rgba(255,214,102,.65),rgba(255,150,60,.22) 40%,rgba(255,255,255,0) 72%)}",
      ".hd-badinh{position:absolute;left:0;bottom:0;width:100%;height:40vh}",
      ".hd-badinh svg{display:block;width:100%;height:100%}",
      ".hd-fw{position:absolute;width:0;height:0}",
      ".hd-fw i{position:absolute;left:-2px;top:-2px;width:5px;height:5px;border-radius:50%;background:var(--c);box-shadow:0 0 8px 2px var(--c);opacity:0;animation:hniSpark 4.6s ease-out infinite}",
      "@keyframes hniSpark{0%{opacity:0;transform:rotate(var(--a)) translateX(0)}4%{opacity:1}52%{opacity:0;transform:rotate(var(--a)) translateX(var(--d))}100%{opacity:0;transform:rotate(var(--a)) translateX(var(--d))}}",
      "@media (prefers-reduced-motion:reduce){#hniHolidayBack *,#hniHolidayFront *{animation:none !important}.hd-santa{display:none}}"
    ].join("\n");
    document.head.appendChild(st);
  })();

  function hniRand(a, b) { return a + Math.random() * (b - a); }

  // --- Cờ đỏ sao vàng (cột + lá cờ gợn sóng) ---
  function hniFlagHtml(posCss, wCss, n, mirror) {
    let s = "";
    for (let i = 0; i < n; i++) {
      s += '<i class="st" style="background-position:calc(var(--w) * -' + (i / n).toFixed(4) + ') 0;animation-delay:-' + (i * 0.07).toFixed(2) + 's"></i>';
    }
    return '<div class="hd-flagwrap" style="--w:' + wCss + ";" + posCss + (mirror ? ";transform:scaleX(-1)" : "") +
      '"><div class="hd-pole"></div><div class="hd-flag">' + s + "</div></div>";
  }

  // --- Ông già Noel cưỡi tuần lộc kéo xe quà (ảnh, bay từ trái sang phải, tuần lộc dẫn đầu) ---
  const HNI_SANTA_IMG = "data:image/webp;base64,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";
  function hniSantaHtml() {
    let sp = "";
    for (let i = 0; i < 9; i++) {
      sp += '<i class="hd-sparkle" style="left:' + hniRand(-4, 22).toFixed(0) + "%;top:" + hniRand(10, 90).toFixed(0) + "%;animation-delay:-" + hniRand(0, 1.6).toFixed(2) + 's"></i>';
    }
    return '<div class="hd-santa"><img src="' + HNI_SANTA_IMG + '" alt="" draggable="false">' + sp + "</div>";
  }

  // --- Cành hoa đào / hoa mai ---
  function hniFlowerSvg(cx, cy, r, petal, center) {
    let s = "";
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + i * 2 * Math.PI / 5;
      s += '<circle cx="' + (cx + r * 0.95 * Math.cos(a)).toFixed(1) + '" cy="' + (cy + r * 0.95 * Math.sin(a)).toFixed(1) + '" r="' + r.toFixed(1) + '" fill="' + petal + '"/>';
    }
    s += '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.55).toFixed(1) + '" fill="' + center + '"/>';
    return s;
  }
  function hniBranchHtml(side, petal, center) {
    const pts = [[160,14,9],[130,17,8],[100,28,9],[228,80,9],[196,66,8],[166,72,9],[100,230,9],[126,200,8],[140,160,9],
      [300,160,9],[270,152,8],[250,158,9],[300,205,10],[262,200,8],[225,185,9],[150,120,10],[104,70,9],[70,48,9],[192,112,8],[205,148,7],[60,30,7],[120,100,7]];
    let flowers = "";
    pts.forEach(p => { flowers += hniFlowerSvg(p[0], p[1], p[2] * 0.95, petal, center); });
    const buds = [[180,30],[240,96],[116,214],[285,176],[145,140],[90,52]];
    buds.forEach(b => { flowers += '<circle cx="' + b[0] + '" cy="' + b[1] + '" r="4" fill="' + petal + '"/>'; });
    return '<div class="hd-branch ' + side + '"><svg viewBox="0 0 320 260">' +
      '<g stroke="#5b3a29" fill="none" stroke-linecap="round">' +
      '<path d="M-5 30 C60 40 110 70 150 120 S230 190 300 205" stroke-width="8"/>' +
      '<path d="M70 48 C85 20 120 10 160 14" stroke-width="4.5"/>' +
      '<path d="M110 82 C140 60 190 62 230 80" stroke-width="4.5"/>' +
      '<path d="M150 120 C150 160 130 195 100 230" stroke-width="4.5"/>' +
      '<path d="M215 168 C235 150 270 150 300 160" stroke-width="4"/>' +
      "</g>" + flowers + "</svg></div>";
  }

  // --- Bánh chưng xanh chạy trên nền ---
  function hniBanhChungHtml(dur, delay, size) {
    return '<div class="hd-bc" style="width:' + size + "px;animation-duration:" + dur + "s;animation-delay:-" + delay + 's">' +
      '<svg viewBox="0 0 64 74">' +
      '<rect class="bc-leg" x="17" y="54" width="8" height="16" rx="4" fill="#14532d"/>' +
      '<rect class="bc-leg b" x="39" y="54" width="8" height="16" rx="4" fill="#14532d"/>' +
      '<rect x="5" y="6" width="54" height="50" rx="10" fill="#2f8f3a"/>' +
      '<rect x="9" y="10" width="46" height="42" rx="8" fill="#3fae4d"/>' +
      '<path d="M22 6 V56 M42 6 V56 M5 22 H59 M5 40 H59" stroke="#e9dca0" stroke-width="2.4" fill="none"/>' +
      '<circle cx="25" cy="31" r="3.4" fill="#fff"/><circle cx="39" cy="31" r="3.4" fill="#fff"/>' +
      '<circle cx="26" cy="31.5" r="1.7" fill="#1f2937"/><circle cx="40" cy="31.5" r="1.7" fill="#1f2937"/>' +
      '<path d="M26 40 Q32 46 38 40" stroke="#14532d" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
      "</svg></div>";
  }

  // --- Quảng trường Ba Đình 2/9 ---
  function hniCrowdSvg() {
    let s = "";
    const shades = ["#2a2018", "#35281d", "#43342a", "#52402f"];
    for (let r = 0; r < 4; r++) {
      const y = 262 + r * 16, sc = 0.9 + r * 0.14;
      for (let x = -10 + (r % 2) * 9; x < 1215; x += 17 * sc) {
        const jx = x + hniRand(-3, 3), shirt = Math.random() < 0.2 ? "#e8e0cc" : shades[r];
        s += '<g transform="translate(' + jx.toFixed(1) + " " + y + ") scale(" + sc.toFixed(2) + ')">' +
          '<path d="M-10 8 Q-10 -8 0 -8 Q10 -8 10 8 Z" fill="' + shirt + '"/>' +
          '<circle cx="0" cy="-14" r="6.5" fill="' + (r < 2 ? "#4a3626" : "#6b4a33") + '"/>';
        if (Math.random() < 0.22) s += '<polygon points="-10,-15 0,-27 10,-15" fill="#d9c27a"/>';
        if (Math.random() < 0.12) s += '<path d="M8 -4 L12 -34" stroke="#d1d5db" stroke-width="1.4"/><rect x="12" y="-34" width="12" height="8" fill="#da251d"/><circle cx="18" cy="-30" r="2" fill="#ffe600"/>';
        s += "</g>";
      }
    }
    return s;
  }
  function hniBadinhHtml() {
    const planks = (function () { let p = ""; for (let i = 0; i < 6; i++) p += '<path d="M470 ' + (203 + i * 8) + ' H730" stroke="rgba(0,0,0,.25)" stroke-width="1"/>'; return p; })();
    const img = HNI_SEP2_IMAGE_URL
      ? '<image href="' + HNI_SEP2_IMAGE_URL.replace(/"/g, "") + '" x="560" y="146" width="80" height="80" preserveAspectRatio="xMidYMid meet"/>' : "";
    const svg =
      '<svg viewBox="0 0 1200 330" preserveAspectRatio="xMidYMax slice">' +
      '<rect x="0" y="248" width="1200" height="90" fill="rgba(110,82,56,.55)"/>' +
      '<polygon points="474,98 600,60 726,98" fill="#8b1a1a"/><rect x="474" y="96" width="252" height="8" fill="#facc15"/>' +
      '<rect x="500" y="104" width="200" height="92" fill="#c8102e"/>' +
      '<rect x="500" y="104" width="200" height="92" fill="none" stroke="#facc15" stroke-width="3"/>' +
      '<polygon points="' + hniStarPts(600, 140, 30) + '" fill="#ffe600"/>' +
      '<text x="600" y="188" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="14" fill="#ffe15a" letter-spacing="2">ĐỘC LẬP · TỰ DO</text>' +
      '<path d="M492 196 H708 V204 H492Z" fill="#5b3416"/>' +
      '<rect x="470" y="200" width="260" height="52" fill="#8b5a2b"/>' + planks +
      '<path d="M452 252 H748 V260 H452Z M440 260 H760 V268 H440Z" fill="#6b4423"/>' +
      '<polygon points="582,214 618,214 624,252 576,252" fill="#5b3416"/>' +
      '<path d="M600 212 V196" stroke="#cbd5e1" stroke-width="2.4"/><ellipse cx="600" cy="194" rx="4" ry="5" fill="#475569"/>' +
      img + hniCrowdSvg() + "</svg>";
    let fw = "";
    const bursts = [[16, 20, "#ffd43b"], [80, 16, "#ff5a5a"], [50, 10, "#ffffff"], [30, 34, "#ff9f1c"], [67, 30, "#ffe600"], [90, 36, "#ff5a5a"]];
    bursts.forEach(function (b, bi) {
      let sp = "";
      for (let k = 0; k < 16; k++) {
        sp += '<i style="--a:' + (k * 22.5) + "deg;--d:" + (60 + (k % 2) * 16) + "px;--c:" + b[2] + ";animation-delay:" + (bi * 0.75).toFixed(2) + 's"></i>';
      }
      fw += '<div class="hd-fw" style="left:' + b[0] + "%;top:" + b[1] + '%">' + sp + "</div>";
    });
    return '<div class="hd-glow"></div>' + fw + '<div class="hd-badinh">' + svg + "</div>" +
      hniFlagHtml("left:3vw;bottom:34vh", "min(150px,16vw)", 18, false) +
      hniFlagHtml("right:3vw;bottom:34vh", "min(150px,16vw)", 18, true) +
      hniFlagHtml("left:24vw;bottom:30vh", "min(110px,12vw)", 14, false) +
      hniFlagHtml("right:24vw;bottom:30vh", "min(110px,12vw)", 14, true);
  }

  const HNI_HOLIDAY_SCENES = {
    noel: {
      front: function () { return hniSantaHtml(); }
    },
    tet: {
      back: function () { return hniBranchHtml("is-left", "#ff9db8", "#e11d63") + hniBranchHtml("is-right", "#ffd21f", "#d97706"); },
      front: function () { return hniBanhChungHtml(17, 0, 54) + hniBanhChungHtml(23, 9, 46) + hniBanhChungHtml(29, 18, 60); }
    },
    apr30: {
      back: function () {
        return hniFlagHtml("left:2vw;top:13vh", "min(300px,30vw)", 28, false) +
          hniFlagHtml("right:2vw;top:13vh", "min(300px,30vw)", 28, true) +
          hniFlagHtml("left:44vw;bottom:2vh", "min(170px,18vw)", 20, false);
      },
      front: function () { return hniFlagHtml("right:10px;bottom:10px", "min(110px,12vw)", 14, true); }
    },
    sep2: {
      back: function () { return hniBadinhHtml(); }
    }
  };

  let hniHolidayKey = "";
  function hniUpdateHolidayScene(theme) {
    try {
      const id = hniFxEnabled && theme && theme.id && HNI_HOLIDAY_SCENES[theme.id] ? theme.id : "";
      if (id === hniHolidayKey) return;
      hniHolidayKey = id;
      let back = document.getElementById("hniHolidayBack");
      let front = document.getElementById("hniHolidayFront");
      if (!back) {
        back = document.createElement("div");
        back.id = "hniHolidayBack";
        back.setAttribute("aria-hidden", "true");
        document.body.insertBefore(back, document.body.firstChild);
        front = document.createElement("div");
        front.id = "hniHolidayFront";
        front.setAttribute("aria-hidden", "true");
        document.body.appendChild(front);
      }
      const sc = id ? HNI_HOLIDAY_SCENES[id] : null;
      back.innerHTML = sc && sc.back ? sc.back() : "";
      front.innerHTML = sc && sc.front ? sc.front() : "";
    } catch (e) {}
  }

  // Xem thử giao diện lễ bất kỳ: thêm ?holiday=noel | tet | apr30 | sep2 vào địa chỉ trang
  function hniPreviewTheme() {
    try {
      const id = new URLSearchParams(location.search).get("holiday");
      if (id && HOLIDAY_THEMES[id]) return Object.assign({ id: id, text: "👀 Xem thử giao diện lễ: " + id }, HOLIDAY_THEMES[id]);
    } catch (e) {}
    return null;
  }

  // Mở trang: dùng ngay thời tiết lần trước để không bị nháy nền, sau đó cập nhật theo dữ liệu mới
  (function applyCachedWeatherBackground() {
    try {
      const saved = JSON.parse(localStorage.getItem(WEATHER_BG_KEY) || "null");
      if (saved && saved.code !== undefined) applyWeatherBackground(saved.code, null, saved.temp);
    } catch (e) {}
  })();
  applyFestiveLayer();                              // ngày lễ không cần chờ thời tiết
  setInterval(applyFestiveLayer, 30 * 60 * 1000);   // qua ngày mới / đổi lễ thì tự cập nhật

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
      applyWeatherBackground(weather.code, weather.isDay, weather.temp);
      return;
    } catch (geoErr) {
      try {
        const ipInfo = await getIpFallbackCoords();
        const [placeLabel, weather] = await Promise.all([
          ipInfo.fallbackLabel ? Promise.resolve(ipInfo.fallbackLabel) : reverseGeocodeWardCity(ipInfo.lat, ipInfo.lon),
          fetchCurrentWeather(ipInfo.lat, ipInfo.lon)
        ]);
        renderWeatherPart(placeLabel || "Vị trí hiện tại", weather.temp, weather.condition, !forceGps);
        applyWeatherBackground(weather.code, weather.isDay, weather.temp);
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

  function renderQualityTable(items, monthNum) {
    const box = ensureCsQualityBox();
    if (!box) return;

    let list = Array.isArray(items) ? items : [];
    const teamInfo = window.hniTeamInfo ? window.hniTeamInfo() : null;
    if (teamInfo && teamInfo.ready && teamInfo.ms.size) {
      list = list.filter((it) => teamInfo.ms.has(String(it.maSo || "").trim()));
    }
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
    applyCountsToShiftTable(latestQcCounts);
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

// === NHẠC NỀN YOUTUBE (link do quản trị viên gán, mọi người truy cập đều nghe) ===
(function initAdminMusicPlayer() {
  const LS_URL_KEY = "hni_music_url_v1";     // bản lưu dự phòng / bộ nhớ đệm trên máy
  const LS_PREF_KEY = "hni_music_pref_v1";   // lựa chọn riêng của từng người nghe: tạm dừng, tắt tiếng, âm lượng
  const api = function (action, params, ms) {
    if (typeof window.__hniCallBackendApi !== "function") return Promise.reject(new Error("Chưa sẵn sàng gọi máy chủ."));
    return window.__hniCallBackendApi(action, params, ms);
  };

  let currentUrl = "";
  let adminPass = "";
  let player = null;
  let playerReady = false;
  let wantedParsed = null;
  let gestureDone = false;
  let pref = { paused: false, muted: false, vol: 40 };
  try { Object.assign(pref, JSON.parse(localStorage.getItem(LS_PREF_KEY) || "{}")); } catch (e) {}
  function savePref() { try { localStorage.setItem(LS_PREF_KEY, JSON.stringify(pref)); } catch (e) {} }

  // --- Đọc link YouTube: video, youtu.be, shorts, playlist, YouTube Music ---
  function parseYt(raw) {
    let u = String(raw || "").trim();
    if (!u) return null;
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    let url;
    try { url = new URL(u); } catch (e) { return null; }
    const host = url.hostname.replace(/^(www\.|m\.|music\.)/, "");
    let id = "", list = url.searchParams.get("list") || "";
    if (host === "youtu.be") {
      id = url.pathname.slice(1).split("/")[0];
    } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (url.pathname === "/watch") id = url.searchParams.get("v") || "";
      else {
        const m = url.pathname.match(/^\/(embed|shorts|live|v)\/([\w-]{11})/);
        if (m) id = m[2];
      }
    } else return null;
    id = /^[\w-]{11}$/.test(id) ? id : "";
    if (!/^[\w-]{10,64}$/.test(list)) list = "";
    if (!id && !list) return null;
    return { id: id, list: list };
  }

  // --- Giao diện nổi: nút phát/tạm dừng, tắt tiếng, âm lượng ---
  const st = document.createElement("style");
  st.textContent = [
    "#hniMusicWidget{position:fixed;left:14px;bottom:14px;z-index:70;display:none;align-items:center;gap:8px;padding:6px 10px;border-radius:999px;background:rgba(15,23,42,.78);color:#fff;font:600 12px system-ui,-apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.28);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}",
    "#hniMusicWidget.is-on{display:flex}",
    "#hniMusicWidget button{border:0;background:rgba(255,255,255,.16);color:#fff;width:28px;height:28px;border-radius:50%;font-size:14px;line-height:1;cursor:pointer;padding:0}",
    "#hniMusicWidget button:hover{background:rgba(255,255,255,.3)}",
    "#hniMusicWidget input[type=range]{width:78px;accent-color:#60a5fa}",
    "#hniMusicWidget .mw-note{max-width:150px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:.9}",
    "#hniMusicWidget .mw-note.is-hint{color:#fde68a;animation:hniMwPulse 1.6s ease-in-out infinite}",
    "@keyframes hniMwPulse{50%{opacity:.45}}",
    "#hniMusicHost{position:fixed;left:-9999px;top:0;width:220px;height:124px;overflow:hidden}",
    "#hniMusicHost.is-visible{left:14px;top:auto;bottom:58px;z-index:70;border-radius:10px;box-shadow:0 6px 18px rgba(0,0,0,.35)}",
    "#hniMusicAdminBox{margin-top:14px;padding:12px;border:1px dashed #cbd5e1;border-radius:10px;display:none;flex-direction:column;gap:8px;font-size:12.5px;color:#0f172a}",
    "#hniMusicAdminBox.is-on{display:flex}",
    "#hniMusicAdminBox input{padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;width:100%;box-sizing:border-box}",
    "#hniMusicAdminBox .mu-row{display:flex;gap:8px;justify-content:flex-end}",
    "#hniMusicAdminBox button{padding:6px 12px;border:0;border-radius:8px;background:#2563eb;color:#fff;font:inherit;font-weight:700;cursor:pointer;white-space:nowrap}",
    "#hniMusicAdminBox button.is-ghost{background:#e2e8f0;color:#0f172a}",
    "#hniMusicAdminBox .mu-msg{min-height:15px;font-size:12px}",
    "#hniMusicAdminBox .mu-msg.err{color:#dc2626}#hniMusicAdminBox .mu-msg.ok{color:#15803d}"
  ].join("\n");
  document.head.appendChild(st);

  const widget = document.createElement("div");
  widget.id = "hniMusicWidget";
  widget.innerHTML =
    '<span aria-hidden="true">♪</span>' +
    '<span class="mw-note" id="hniMwNote">Nhạc nền</span>' +
    '<button type="button" id="hniMwPlay" title="Phát / tạm dừng">⏸</button>' +
    '<button type="button" id="hniMwMute" title="Bật / tắt tiếng">🔊</button>' +
    '<input type="range" id="hniMwVol" min="0" max="100" step="1" title="Âm lượng" />' +
    '<button type="button" id="hniMwVideo" title="Hiện / ẩn video">▣</button>';
  document.body.appendChild(widget);
  const host = document.createElement("div");
  host.id = "hniMusicHost";
  document.body.appendChild(host);

  const elNote = widget.querySelector("#hniMwNote");
  const elPlay = widget.querySelector("#hniMwPlay");
  const elMute = widget.querySelector("#hniMwMute");
  const elVol = widget.querySelector("#hniMwVol");
  const elVideo = widget.querySelector("#hniMwVideo");
  elVol.value = String(pref.vol);

  function setNote(text, hint) {
    elNote.textContent = text;
    elNote.classList.toggle("is-hint", !!hint);
  }
  function refreshButtons() {
    elPlay.textContent = pref.paused ? "▶" : "⏸";
    elMute.textContent = pref.muted || Number(pref.vol) === 0 ? "🔇" : "🔊";
  }

  // --- Trình phát YouTube (IFrame API) ---
  let ytQueue = [], ytLoading = false;
  function ensureYT(cb) {
    if (window.YT && window.YT.Player) { cb(); return; }
    ytQueue.push(cb);
    if (ytLoading) return;
    ytLoading = true;
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = function () {
      if (typeof prev === "function") { try { prev(); } catch (e) {} }
      ytQueue.splice(0).forEach(function (f) { try { f(); } catch (e) {} });
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = function () { setNote("Không tải được YouTube", false); };
    document.head.appendChild(s);
  }

  function destroyPlayer() {
    try { if (player && player.destroy) player.destroy(); } catch (e) {}
    player = null;
    playerReady = false;
    host.innerHTML = "";
  }

  function applyAudio() {
    if (!player || !playerReady) return;
    try {
      player.setVolume(Number(pref.vol));
      if (pref.muted || !gestureDone) player.mute(); else player.unMute();
      if (pref.paused) player.pauseVideo(); else player.playVideo();
    } catch (e) {}
  }

  function startPlayer(parsed) {
    destroyPlayer();
    wantedParsed = parsed;
    if (!parsed) { widget.classList.remove("is-on"); return; }
    widget.classList.add("is-on");
    setNote("Đang tải nhạc…", false);
    ensureYT(function () {
      if (wantedParsed !== parsed) return;
      const inner = document.createElement("div");
      host.appendChild(inner);
      const vars = { autoplay: 1, controls: 0, playsinline: 1, rel: 0, modestbranding: 1, iv_load_policy: 3, disablekb: 1 };
      if (parsed.list) { vars.listType = "playlist"; vars.list = parsed.list; }
      else { vars.loop = 1; vars.playlist = parsed.id; }
      const opts = {
        width: 220, height: 124, playerVars: vars,
        events: {
          onReady: function () {
            playerReady = true;
            try { if (parsed.list) player.setLoop(true); } catch (e) {}
            applyAudio();
          },
          onStateChange: function (ev) {
            if (ev.data === 1) {
              if (!gestureDone && !pref.muted) setNote("Chạm vào màn hình để bật tiếng", true);
              else setNote("Đang phát nhạc nền", false);
            } else if (ev.data === 2) setNote("Đã tạm dừng", false);
            else if (ev.data === 0 && !parsed.list) { try { player.playVideo(); } catch (e) {} }
          },
          onError: function () { setNote("Video này không phát được (có thể bị tắt nhúng)", false); }
        }
      };
      if (parsed.id) opts.videoId = parsed.id;
      try { player = new window.YT.Player(inner, opts); } catch (e) { setNote("Không khởi tạo được trình phát", false); }
    });
  }

  function setUrl(url) {
    url = String(url || "").trim();
    const parsed = parseYt(url);
    const same = parsed && wantedParsed && parsed.id === wantedParsed.id && parsed.list === wantedParsed.list;
    currentUrl = parsed ? url : "";
    if (same) return;
    startPlayer(parsed);
  }

  // Trình duyệt chặn tự phát có tiếng: lần chạm / bấm phím đầu tiên sẽ mở tiếng
  function onFirstGesture() {
    if (gestureDone) return;
    gestureDone = true;
    ["pointerdown", "keydown", "touchstart"].forEach(function (t) { window.removeEventListener(t, onFirstGesture, true); });
    applyAudio();
    if (player && playerReady && !pref.paused) setNote("Đang phát nhạc nền", false);
  }
  ["pointerdown", "keydown", "touchstart"].forEach(function (t) { window.addEventListener(t, onFirstGesture, true); });

  elPlay.addEventListener("click", function () { pref.paused = !pref.paused; savePref(); refreshButtons(); applyAudio(); });
  elMute.addEventListener("click", function () { pref.muted = !pref.muted; savePref(); refreshButtons(); applyAudio(); });
  elVol.addEventListener("input", function () {
    pref.vol = Number(elVol.value);
    if (pref.vol > 0) pref.muted = false;
    savePref(); refreshButtons(); applyAudio();
  });
  elVideo.addEventListener("click", function () { host.classList.toggle("is-visible"); });
  refreshButtons();

  // --- Ô cấu hình trong cửa sổ Quản trị viên (chỉ hiện sau khi đăng nhập admin) ---
  function mountAdminBox() {
    const anchor = document.getElementById("hniFxAdminBox") || document.getElementById("adminTabsStep") || document.getElementById("adminAuthStep");
    if (!anchor) return;
    const box = document.createElement("div");
    box.id = "hniMusicAdminBox";
    box.innerHTML =
      "<div><b>Nhạc nền YouTube</b><br><span style='opacity:.75'>Dán link video hoặc playlist. Mọi người mở web sẽ nghe nhạc này.</span></div>" +
      '<input type="text" id="hniMuUrl" placeholder="https://www.youtube.com/watch?v=..." autocomplete="off" />' +
      '<div class="mu-msg" id="hniMuMsg"></div>' +
      '<div class="mu-row"><button type="button" class="is-ghost" id="hniMuClear">Xoá nhạc</button><button type="button" id="hniMuSave">Lưu link nhạc</button></div>';
    anchor.insertAdjacentElement("afterend", box);

    const urlEl = box.querySelector("#hniMuUrl");
    const msgEl = box.querySelector("#hniMuMsg");
    const say = function (t, cls) { msgEl.textContent = t; msgEl.className = "mu-msg" + (cls ? " " + cls : ""); };

    async function save(newUrl) {
      newUrl = String(newUrl || "").trim();
      if (newUrl && !parseYt(newUrl)) { say("Link YouTube không hợp lệ.", "err"); return; }
      say("Đang lưu…", "");
      let savedOnServer = false, serverErr = "";
      try {
        await api("saveMusicConfig", { passcode: adminPass, url: newUrl }, 25000);
        savedOnServer = true;
      } catch (e) { serverErr = (e && e.message) || "lỗi không rõ"; }
      try { localStorage.setItem(LS_URL_KEY, newUrl); } catch (e) {}
      // Người bấm lưu vừa tương tác nên có thể mở tiếng ngay
      gestureDone = true; pref.paused = false; savePref(); refreshButtons();
      setUrl(newUrl);
      if (savedOnServer) say(newUrl ? "Đã lưu. Mọi người mở web sẽ nghe nhạc này." : "Đã xoá nhạc nền.", "ok");
      else say("Chưa lưu được lên máy chủ (" + serverErr + "). Mới chỉ áp dụng trên máy này, cần thêm 2 action vào Apps Script.", "err");
    }
    box.querySelector("#hniMuSave").addEventListener("click", function () { save(urlEl.value); });
    box.querySelector("#hniMuClear").addEventListener("click", function () { urlEl.value = ""; save(""); });
    urlEl.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); save(urlEl.value); } });

    window.addEventListener("hni:admin-ok", function (e) {
      adminPass = String((e && e.detail) || "");
      urlEl.value = currentUrl;
      say("", "");
      box.classList.add("is-on");
    });
    window.addEventListener("hni:admin-reset", function () {
      adminPass = "";
      localUnlocked = false;
      box.classList.remove("is-on");
      say("", "");
    });

    // Mật khẩu riêng 02112020 ở ô "Nhập mật khẩu quản trị" -> mở thẳng phần dán link nhạc
    const MUSIC_PASS = "02112020";
    let localUnlocked = false;
    const passInput = document.getElementById("adminPassInput");
    const authStep = document.getElementById("adminAuthStep");
    const errText = document.getElementById("adminErrorText");
    const actionBtn = document.getElementById("adminActionBtn");
    function unlockLocal() {
      localUnlocked = true;
      adminPass = MUSIC_PASS;
      if (errText) errText.textContent = "";
      if (passInput) passInput.value = "";
      if (authStep) authStep.style.display = "none";
      if (actionBtn) actionBtn.textContent = "Xong";
      urlEl.value = currentUrl;
      say("", "");
      box.classList.add("is-on");
      setTimeout(function () { try { urlEl.focus(); } catch (e) {} }, 50);
    }
    document.addEventListener("click", function (e) {
      const hit = e.target && e.target.closest ? e.target.closest("#adminActionBtn") : null;
      if (!hit) return;
      if (localUnlocked) {
        e.preventDefault(); e.stopImmediatePropagation();
        const c = document.getElementById("closeAdminBtn");
        if (c) c.click();
        return;
      }
      if (authStep && authStep.style.display !== "none" && passInput && passInput.value.trim() === MUSIC_PASS) {
        e.preventDefault(); e.stopImmediatePropagation();
        unlockLocal();
      }
    }, true);
    if (passInput) {
      passInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && passInput.value.trim() === MUSIC_PASS) { e.preventDefault(); unlockLocal(); }
      });
    }
  }
  try { mountAdminBox(); } catch (e) {}

  // --- Khi mở web: lấy link từ máy chủ (nếu chưa có thì dùng bản lưu trên máy) ---
  let cached = "";
  try { cached = localStorage.getItem(LS_URL_KEY) || ""; } catch (e) {}
  if (cached) setUrl(cached);
  api("getMusicConfig", {}, 20000).then(function (res) {
    const url = res && typeof res === "object" ? (res.url || res.youtubeUrl || "") : (typeof res === "string" ? res : "");
    try { localStorage.setItem(LS_URL_KEY, url || ""); } catch (e) {}
    setUrl(url);
  }).catch(function () { /* máy chủ chưa có action: giữ bản lưu trên máy */ });
})();
