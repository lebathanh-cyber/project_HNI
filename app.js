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
    const source = kpiPeriodData || data;
    ((source && source.kpiSections) || []).slice()
      .sort((a, b) => Number(/^team/i.test(b.teamName || "")) - Number(/^team/i.test(a.teamName || "")))
      .forEach(sec => {
      const hs = (sec.headers || []).map(normalizeFold);
      const msIdx = hs.findIndex(h => h.includes("ma so") || h === "ms");
      const nameIdx = hs.findIndex(h => h.includes("nhan su") || h.includes("nhan vien") || h.includes("ho ten"));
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
    const shown = kpiPeriodData ? kpiPeriodData.extraOverview : ov;
    const ready = (shown && shown.memberChart) || [];
    const items = activeTeam === "TD" && ready.length
      ? ready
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
    const ov = (kpiPeriodData ? kpiPeriodData.extraOverview : overview) || {};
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
  let selected = null;     // { day, month, year }; null = hôm nay
  let viewMonth = null;    // tháng đang xem trên lịch: { month, year }
  let monthShifts = null;  // ca tháng hiện tại, tải sẵn
  const otherMonths = {};  // ca các tháng khác, theo "MM/YYYY"
  const monthErrors = {};  // lỗi tải, theo "MM/YYYY"

  let calInfo = null; // { today, month, year }

  function pad2(n) { return ("0" + n).slice(-2); }
  function monthKey(month, year) { return pad2(month) + "/" + year; }
  function currentKey() { return calInfo ? monthKey(calInfo.month, calInfo.year) : ""; }

  function injectCalendarStyles() {
    if (document.getElementById("hniCalStyles")) return;
    const st = document.createElement("style");
    st.id = "hniCalStyles";
    st.textContent =
      "#shiftDayBtn{margin-left:auto;margin-right:10px;padding:4px 12px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#0f172a;font:600 12px inherit;font-family:inherit;cursor:pointer}" +
      "#shiftCalendar{position:fixed;z-index:9999;width:300px;box-sizing:border-box;padding:12px;background:#fff;color:#000;border:1px solid #cbd5e1;border-radius:10px;box-shadow:0 10px 28px rgba(15,23,42,.18)}" +
      "#shiftCalendar[hidden]{display:none}" +
      "#shiftCalendar .cal-head{display:flex;align-items:center;gap:2px;margin-bottom:8px}" +
      "#shiftCalendar .cal-title{flex:1;text-align:center;font-weight:700;font-size:14px}" +
      "#shiftCalendar .cal-head button{width:30px;height:30px;font-size:18px}" +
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
    const { month, year } = viewMonth || calInfo;
    const names = ["Một", "Hai", "Ba", "Tư", "Năm", "Sáu", "Bảy", "Tám", "Chín", "Mười", "Mười Một", "Mười Hai"];
    const lead = (new Date(year, month - 1, 1).getDay() + 6) % 7; // tuần bắt đầu từ Thứ 2
    const count = new Date(year, month, 0).getDate();
    const nav = (step, icon, label) =>
      '<button type="button" data-step="' + step + '" title="' + label + '" aria-label="' + label + '">' + icon + "</button>";
    let html = '<div class="cal-head">' + nav(-12, "«", "Năm trước") + nav(-1, "‹", "Tháng trước") +
      '<div class="cal-title">Tháng ' + names[month - 1] + " " + year + "</div>" +
      nav(1, "›", "Tháng sau") + nav(12, "»", "Năm sau") + '</div><div class="cal-grid">';
    ["H", "B", "T", "N", "S", "B", "C"].forEach(w => { html += "<strong>" + w + "</strong>"; });
    const sel = selected || { day: calInfo.today, month: calInfo.month, year: calInfo.year };
    const isCurrent = month === calInfo.month && year === calInfo.year;
    const isSelMonth = month === sel.month && year === sel.year;
    for (let i = 0; i < Math.ceil((lead + count) / 7) * 7; i++) {
      const date = new Date(year, month - 1, i - lead + 1);
      const d = date.getDate();
      if (date.getMonth() !== month - 1) {
        html += '<button type="button" disabled>' + d + "</button>";
        continue;
      }
      const cls = (isCurrent && d === calInfo.today ? "is-today " : "") + (isSelMonth && d === sel.day ? "is-selected" : "");
      html += '<button type="button" class="' + cls + '" data-day="' + d + '">' + d + "</button>";
    }
    pop.innerHTML = html + "</div>";
  }

  function updateDayButton() {
    const btn = document.getElementById("shiftDayBtn");
    if (!btn || !calInfo) return;
    const sel = selected || { day: calInfo.today, month: calInfo.month, year: calInfo.year };
    const weekday = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"][new Date(sel.year, sel.month - 1, sel.day).getDay()];
    btn.textContent = "📅 " + weekday + ", " + pad2(sel.day) + "/" + pad2(sel.month) +
      (sel.year !== calInfo.year ? "/" + sel.year : "") + (selected ? "" : " (hôm nay)");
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
      const base = selected || calInfo;
      viewMonth = { month: base.month, year: base.year };
      renderCalendar();
      const rect = btn.getBoundingClientRect();
      pop.style.top = rect.bottom + 6 + "px";
      pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 308)) + "px";
    });
    pop.addEventListener("click", function (e) {
      // Vẽ lại lịch sẽ gỡ nút vừa bấm khỏi trang, chặn để lịch không tự đóng
      e.stopPropagation();
      const navBtn = e.target.closest("button[data-step]");
      if (navBtn) {
        const d = new Date(viewMonth.year, viewMonth.month - 1 + Number(navBtn.dataset.step), 1);
        viewMonth = { month: d.getMonth() + 1, year: d.getFullYear() };
        renderCalendar();
        return;
      }
      const cell = e.target.closest("button[data-day]");
      if (!cell) return;
      const day = Number(cell.dataset.day);
      const { month, year } = viewMonth;
      const isToday = day === calInfo.today && month === calInfo.month && year === calInfo.year;
      selected = isToday ? null : { day, month, year };
      pop.hidden = true;
      updateDayButton();
      if (selected && !getDayShifts()) {
        delete monthErrors[monthKey(month, year)];
        loadMonthShifts(false, month, year);
      }
      renderShiftTable(latestDashboardData);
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
    if (calInfo && (calInfo.month !== parts[1] || calInfo.year !== parts[2])) selected = null;
    calInfo = { today: parts[0], month: parts[1], year: parts[2] };
    if (selected && selected.day === calInfo.today && selected.month === calInfo.month && selected.year === calInfo.year) selected = null;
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

  function getMonthData(key) {
    if (monthShifts && monthShifts.monthLabel === key) return monthShifts;
    return otherMonths[key] || null;
  }

  function getDayShifts() {
    if (!selected) return null;
    const data = getMonthData(monthKey(selected.month, selected.year));
    return (data && data.days[selected.day]) || null;
  }

  // Không truyền month/year = tải tháng hiện tại
  function loadMonthShifts(forceRefresh, month, year) {
    const key = month ? monthKey(month, year) : currentKey();
    const isCurrent = !month || key === currentKey();
    delete monthErrors[key];
    const onData = res => {
      if (isCurrent) {
        monthShifts = res;
        try { localStorage.setItem("hni_month_v1", JSON.stringify(res)); } catch (e) {}
      } else if (res && res.monthLabel === key) {
        otherMonths[key] = res;
      } else {
        monthErrors[key] = "Máy chủ chưa trả về lịch tháng " + key + ".";
      }
      if (selected) renderShiftTable(latestDashboardData);
    };
    // Bộ đệm /api/data chỉ có tháng hiện tại, tháng khác gọi thẳng Apps Script
    const request = isCurrent
      ? fetchFast("getShiftMonth", forceRefresh, onData)
      : callBackendApi("getShiftMonth", { month, year, forceRefresh: forceRefresh ? "1" : "0" }, 150000).then(onData);
    request.catch(err => {
      monthErrors[key] = err && err.message ? err.message : String(err);
      if (selected) renderShiftTable(latestDashboardData);
    });
  }

  // Level và KPI theo mã số, lấy từ bảng KPI của tháng đang chọn
  function periodKpiByMs() {
    const map = {};
    ((kpiPeriodData && kpiPeriodData.kpiSections) || []).slice()
      .sort((a, b) => Number(/^team/i.test(b.teamName || "")) - Number(/^team/i.test(a.teamName || "")))
      .forEach(sec => {
        const hs = (sec.headers || []).map(normalizeFold);
        const msIdx = hs.findIndex(h => h.includes("ma so") || h === "ms");
        const levelIdx = hs.findIndex(h => h === "muc");
        const kpiIdx = hs.findIndex(h => h.includes("tong kpi"));
        if (msIdx < 0) return;
        (sec.rows || []).forEach(row => {
          const ms = String(row[msIdx] || "").trim();
          if (ms && !map[ms]) map[ms] = { level: row[levelIdx], kpi: row[kpiIdx] };
        });
      });
    return map;
  }

  // ===== KHUNG TỔNG QUAN: quân số theo kênh và danh sách trực Miss =====
  function renderOverviewPanel(data) {
    const pane = document.getElementById("leftPane");
    if (!pane || !data || !Array.isArray(data.shiftRows)) return;
    let box = document.getElementById("hniOverview");
    if (!box) {
      box = document.createElement("div");
      box.id = "hniOverview";
      box.className = "card";
      pane.insertBefore(box, pane.firstChild);
    }

    const dayShifts = selected ? getDayShifts() : null;
    const head = '<div class="card-header"><span>Tổng quan ' +
      (selected ? "ngày " + pad2(selected.day) + "/" + pad2(selected.month) : "hôm nay") + "</span></div>";
    if (selected && !dayShifts) {
      box.innerHTML = head + '<div style="padding:10px 14px;font-size:12px;color:#64748b;">Chưa có dữ liệu lịch ngày này.</div>';
      return;
    }

    const channels = [["Call", v => /^x$/i.test(v)], ["Chat", v => /^fc/i.test(v)], ["Ticket", v => /^(tk|ticket)$/i.test(v)]];
    const count = { hcs: [[], [], []], hcc: [[], [], []] };
    const miss = { "81": [], "82": [], "88": [] };
    const slotName = { hcs: "hcs", hcc: "hcc", t: "T" };

    data.shiftRows.forEach(r => {
      const items = (selected ? dayShifts[r.ms] : r.shiftItems) || [];
      items.forEach(it => {
        if (!slotName[it.type]) return;
        const value = String(it.text || "").replace(/^[^:]*:\s*/, "").trim();
        if (count[it.type]) channels.forEach((c, i) => { if (c[1](value)) count[it.type][i].push(r.name); });
        if (it.missKat || /miss/i.test(value)) {
          const line = it.missKat ? "88" : String(r.line);
          const from = it.missKat && String(r.line) !== "88" ? " (line " + r.line + " trực hộ)" : "";
          if (miss[line]) miss[line].push(r.name + " – ca " + slotName[it.type] + from);
        }
      });
    });

    const cell = 'style="padding:5px 10px;border-bottom:1px solid #e2e8f0;text-align:center;"';
    const left = 'style="padding:5px 10px;border-bottom:1px solid #e2e8f0;text-align:left;vertical-align:top;"';
    let html = head + '<table style="width:100%;border-collapse:collapse;font-size:12px;"><tr><th ' + left + ">Ca</th>" +
      channels.map(c => "<th " + cell + ">" + c[0] + "</th>").join("") + "</tr>";
    ["hcs", "hcc"].forEach(slot => {
      html += "<tr><td " + left + "><b>" + slot + "</b></td>" + count[slot].map(names =>
        "<td " + cell + ' title="' + escapeHtml(names.join(", ")) + '"><b>' + names.length + "</b></td>").join("") + "</tr>";
    });
    html += '</table><div style="padding:8px 10px;font-size:12px;"><b>Trực Miss (hcs, hcc, T)</b>';
    Object.keys(miss).sort().forEach(line => {
      html += '<div style="margin-top:4px;"><b>Line ' + line + ":</b> " +
        (miss[line].length ? miss[line].map(escapeHtml).join("; ") : '<span style="color:#94a3b8;">không có</span>') + "</div>";
    });
    box.innerHTML = html + "</div>";
  }

  function renderShiftTable(data) {
    if (!data) return;
    renderOverviewPanel(data);
    const periodMap = kpiPeriodData ? periodKpiByMs() : null;
    const allShiftRows = getTeamRows(data);
    document.getElementById("shiftCountLabel").textContent = allShiftRows.length + " nhân sự";

    const tbody = document.getElementById("shiftTableBody");
    const dayShifts = selected ? getDayShifts() : null;
    const waiting = selected && !dayShifts;
    if (waiting) {
      const key = monthKey(selected.month, selected.year);
      const msg = monthErrors[key] ? "Không tải được lịch: " + monthErrors[key]
        : (getMonthData(key) ? "Chưa có lịch cho ngày này." : "Đang tải lịch làm...");
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#64748b;padding:16px;">' + escapeHtml(msg) + "</td></tr>";
    } else if (!allShiftRows.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#64748b;padding:16px;">Không có dữ liệu ca trực.</td></tr>';
    } else {
      tbody.innerHTML = allShiftRows.map(r => {
        const badges = ((selected ? dayShifts[r.ms] : r.shiftItems) || [])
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
            '<td><span class="pill-level">' + escapeHtml((periodMap ? (periodMap[r.ms] || {}).level : r.level) || "—") + "</span></td>" +
            '<td><div class="shift-list">' + badges + "</div></td>" +
            '<td>' + renderKpiPill(periodMap ? (periodMap[r.ms] || {}).kpi : r.kpi) + "</td>" +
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
    data = kpiPeriodData || data;
    if (!data) return;
    const qRaw = staffQuickSearchInput ? staffQuickSearchInput.value : "";
    const qFold = normalizeFold(qRaw);
    const isFiltering = !!qFold || activeEvalFilter !== "ALL";

    const sections = Array.isArray(data.kpiSections) ? data.kpiSections : [];
    const kpiContainer = document.getElementById("kpiSectionsContainer");

    if (!sections.length) {
      kpiContainer.innerHTML = '<div style="text-align:center;color:#64748b;padding:18px;">' + escapeHtml(data.message || "Chưa có bảng KPI nào hiển thị cho tháng hiện tại.") + '</div>';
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
    window.hniKpiSections = (kpiPeriodData || data).kpiSections || [];
    // Đang xem tháng hiện tại thì ô chọn đi theo ngày của dữ liệu (kể cả khi qua tháng mới)
    const parts = String(data.dateLabel || "").split("/");
    const monthSelect = document.getElementById("kpiMonthSelect");
    const yearSelect = document.getElementById("kpiYearSelect");
    if (!kpiPeriodData && parts.length === 3 && monthSelect && yearSelect) {
      if (!Array.from(yearSelect.options).some(o => o.value === parts[2])) {
        yearSelect.add(new Option("Năm " + parts[2], parts[2]));
      }
      monthSelect.value = String(Number(parts[1]));
      yearSelect.value = parts[2];
    }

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
    showPreviousMonthIfEmpty(data);
  }

  if (staffQuickSearchInput) {
    staffQuickSearchInput.addEventListener("input", function () {
      applyStaffQuickFilter(latestDashboardData);
    });
  }

  let loadRequestId = 0;

  // --- Bộ lọc KPI theo tháng/năm (kpiPeriodData = null nghĩa là tháng hiện tại) ---
  let kpiPeriodData = null;
  let kpiPeriodRequestId = 0;
  let autoPickedPeriod = false; // web tự chọn tháng trước (ngày mùng 1)
  const kpiPeriodCache = {}; // các tháng đã xem trong phiên này

  function showKpiPeriod() {
    const view = kpiPeriodData || latestDashboardData;
    if (!view) return;
    window.hniKpiSections = view.kpiSections || [];
    window.hniKpiPeriodSel = kpiPeriodData ? { month: kpiPeriodData.month, year: kpiPeriodData.year } : null;
    renderVtoAmBlocks(view.extraOverview);
    applyStaffQuickFilter(view);
    renderShiftTable(latestDashboardData);
    window.dispatchEvent(new Event("hni:kpi-data"));
  }

  function loadKpiPeriod(month, year, forceRefresh) {
    const requestId = ++kpiPeriodRequestId;
    const now = new Date();
    if (month === now.getMonth() + 1 && year === now.getFullYear()) {
      kpiPeriodData = null;
      showKpiPeriod();
      return;
    }
    const label = "tháng " + month + "/" + year;
    const show = (res, message) => {
      kpiPeriodData = {
        month: month,
        year: year,
        kpiSections: (res && res.kpiSections) || [],
        extraOverview: (res && res.extraOverview) || {},
        message: message
      };
      showKpiPeriod();
    };
    const cached = kpiPeriodCache[label];
    show(cached || null, cached ? "Không có bảng KPI " + label + "." : "Đang tải KPI " + label + "...");
    callBackendApi("getKpiMonth", { month: month, year: year, forceRefresh: forceRefresh ? "1" : "0" }, 90000)
      .then(res => {
        if (requestId !== kpiPeriodRequestId) return;
        if (!res || res.__error || !Array.isArray(res.kpiSections)) {
          throw new Error((res && res.__error) || "Dữ liệu trả về không hợp lệ.");
        }
        kpiPeriodCache[label] = res;
        show(res, "Không có bảng KPI " + label + ".");
      })
      .catch(err => {
        if (requestId !== kpiPeriodRequestId) return;
        if (cached) return; // giữ bản đang hiện
        show(null, "Không tải được KPI " + label + ": " + (err && err.message ? err.message : err));
      });
  }

  // Đầu tháng chưa có bảng KPI thì tự hiện tháng trước (chỉ làm một lần khi mở web)
  let autoPeriodChecked = false;
  function showPreviousMonthIfEmpty(data) {
    if (autoPeriodChecked) return;
    autoPeriodChecked = true;
    if (kpiPeriodData || (data.kpiSections || []).length) return;

    const parts = String(data.dateLabel || "").split("/");
    if (Number(parts[0]) !== 1) return; // chỉ trong ngày mùng 1
    let month = Number(parts[1]) - 1;
    let year = Number(parts[2]);
    if (month === 0) { month = 12; year--; }
    const monthSelect = document.getElementById("kpiMonthSelect");
    const yearSelect = document.getElementById("kpiYearSelect");
    if (!(month >= 1 && year >= 2026) || !monthSelect || !yearSelect) return;

    monthSelect.value = String(month);
    yearSelect.value = String(year);
    autoPickedPeriod = true;
    loadKpiPeriod(month, year);
  }

  document.addEventListener("kpi-period-change", e => {
    autoPickedPeriod = false; // người dùng tự chọn tháng
    loadKpiPeriod(e.detail.month, e.detail.year);
  });

  let retryTimer = null;

  // attempt: số lần đã tự thử lại sau khi đồng bộ lỗi
  function loadData(forceRefresh, attempt) {
    const tried = attempt || 0;
    clearTimeout(retryTimer);
    // Đang xem tháng đã qua thì tải lại cả bảng KPI của tháng đó
    // Tự đồng bộ chỉ tải lại tháng trước trong ngày mùng 1; bấm "Làm mới" thì tải lại tháng đang xem
    if (kpiPeriodData && !tried) {
      const now = new Date();
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const isPrevMonth = kpiPeriodData.month === prev.getMonth() + 1 && kpiPeriodData.year === prev.getFullYear();
      if (autoPickedPeriod && now.getDate() !== 1) {
        // Web mở từ mùng 1 sang ngày khác: quay về tháng hiện tại
        autoPickedPeriod = false;
        loadKpiPeriod(now.getMonth() + 1, now.getFullYear());
      } else if (forceRefresh || (now.getDate() === 1 && isPrevMonth)) {
        loadKpiPeriod(kpiPeriodData.month, kpiPeriodData.year, forceRefresh);
      }
    }
    loadMonthShifts(forceRefresh);
    document.getElementById("lastSyncText").textContent = "Đang đồng bộ...";
    const requestId = ++loadRequestId;
    fetchFast("getTabData", forceRefresh, data => {
        if (requestId !== loadRequestId) return;
        renderDashboard(data);
        try { localStorage.setItem("hni_dash_v1", JSON.stringify(data)); } catch (e) {}
      })
      .catch(err => {
        if (requestId !== loadRequestId) return;
        // Tự thử lại tối đa 2 lần, sau 20 giây và 60 giây
        const delay = [20000, 60000][tried];
        if (delay) {
          document.getElementById("lastSyncText").textContent = "Đang thử đồng bộ lại...";
          retryTimer = setTimeout(() => loadData(false, tried + 1), delay);
          return;
        }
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

  // Luôn tự đồng bộ 10 phút 1 lần
  autoTimer = setInterval(() => loadData(false), 10 * 60 * 1000);

  runFilterTool();
  runDedupTool();
  loadMeta();
  loadData(false);
  setTimeout(showSavedDashboard, 0);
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
    fx.dpr = 1;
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
    const now = performance.now();
    if (now - (fx.last || 0) < 30) return;
    const step = Math.min((now - (fx.last || now - 33)) / 16.7, 3);
    fx.last = now;
    const ctx = fx.ctx, w = fx.w, h = fx.h;
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < fx.parts.length; i++) {
      const p = fx.parts[i];
      p.y += p.vy * step;
      p.phase += p.dp * step;
      p.x += (Math.sin(p.phase) * p.drift + p.vx) * step;
      p.rot += p.vr * step;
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
      /* Độ đục của khung: số càng nhỏ càng trong */
      ":root{--hni-glass-a:.20}",
      "html[data-hni-day='0']{--hni-glass-a:.50}",
      "html:not(.hni-fx-off) .hni-glass,html:not(.hni-fx-off) .hni-glass-cell{background-color:rgba(255,255,255,var(--hni-glass-a)) !important}",
      /* Lớp bên trong để trong suốt, tránh chồng nhiều lớp trắng */
      "html:not(.hni-fx-off) .hni-glass .hni-glass,html:not(.hni-fx-off) .hni-glass .hni-glass-cell,html:not(.hni-fx-off) .hni-glass table,html:not(.hni-fx-off) .hni-glass tbody tr,html:not(.hni-fx-off) .hni-glass tbody td{background-color:transparent !important}",
      /* Tô sáng dòng đang rê chuột */
      "html body #splitWorkspace tbody tr:hover > td,html body #filterWorkspace tbody tr:hover > td,html body #dedupWorkspace tbody tr:hover > td{background-color:rgba(255,228,120,.88) !important;color:#0f172a}",
      "html body #splitWorkspace tbody tr:hover > td:first-child,html body #filterWorkspace tbody tr:hover > td:first-child,html body #dedupWorkspace tbody tr:hover > td:first-child{box-shadow:inset 4px 0 0 #d97706}",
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
      ".hd-santa{position:absolute;top:11vh;left:0;width:min(364px,49vw);animation:hniSantaFly 38s linear infinite;will-change:transform}",
      ".hd-santa svg{display:block;width:100%;height:auto;overflow:visible;animation:hniBob 2.4s ease-in-out infinite}",
      ".hd-santa .lg{transform-box:fill-box;transform-origin:50% 0;animation:hniGallop .45s ease-in-out infinite alternate}",
      ".hd-santa .lg.b{animation-direction:alternate-reverse}",
      "@keyframes hniSantaFly{0%{transform:translate3d(-390px,30px,0)}22%{transform:translate3d(45vw,-22px,0)}42%{transform:translate3d(calc(100vw + 40px),20px,0)}100%{transform:translate3d(calc(100vw + 40px),20px,0)}}",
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

  // --- Ông già Noel (SVG 2D phẳng): xe bên trái, 9 tuần lộc bên phải, bay từ trái sang phải ---
  function hniDeerSvg(x, y, far, lead) {
    const body = far ? "#8a5230" : "#b06c3b", leg = far ? "#6b3f25" : "#8a5230";
    const legs = function (cls, d) { return '<path class="' + cls + '" d="' + d + '" stroke="' + leg + '" stroke-width="5" stroke-linecap="round" fill="none"/>'; };
    return '<g transform="translate(' + x + ' ' + y + ')">' +
      legs("lg a", "M14 40 L4 62M42 40 L54 60") + legs("lg b", "M20 40 L22 64M36 40 L34 64") +
      '<ellipse cx="28" cy="34" rx="22" ry="12" fill="' + body + '"/><path d="M6 30 L0 24 L10 27Z" fill="#f3e3cc"/>' +
      '<path d="M40 32 L49 11 L60 15 L49 39Z" fill="' + body + '"/>' +
      '<path d="M52 8 L46 -10M49 0 L40 -5M55 7 L60 -11M58 -2 L67 -6" stroke="#e8c48a" stroke-width="3" stroke-linecap="round" fill="none"/>' +
      '<ellipse cx="58" cy="14" rx="12" ry="8" fill="' + body + '"/><circle cx="59" cy="12" r="1.8" fill="#1f1410"/>' +
      '<circle cx="70" cy="15" r="' + (lead ? 5 : 3) + '" fill="' + (lead ? "#ff2a2a" : "#3a2418") + '"/>' +
      '<path d="M43 24 L52 38" stroke="#c81e2c" stroke-width="4"/><circle cx="49" cy="35" r="3" fill="#ffd23f"/></g>';
  }
  function hniSantaHtml() {
    // 4 cặp + 1 con dẫn đầu mũi đỏ = 9 con
    let back = "", front = "";
    for (let i = 0; i < 4; i++) {
      back += hniDeerSvg(262 + i * 92, 62, true);
      front += hniDeerSvg(238 + i * 92, 94, false);
    }
    const svg = '<svg viewBox="0 0 700 190">' +
      '<path d="M150 128 Q400 140 660 100" stroke="#d62839" stroke-width="3" fill="none"/>' +
      back + front + hniDeerSvg(614, 76, false, true) +
      // túi quà + hộp quà phía sau
      '<path d="M34 112 Q10 62 46 52 L40 36 L66 42 L60 54 Q100 66 82 112Z" fill="#2f8f4e"/><path d="M42 52 L64 55" stroke="#ffd23f" stroke-width="6"/>' +
      '<rect x="18" y="86" width="26" height="26" fill="#2b7bd6"/><path d="M31 86V112M18 98H44" stroke="#ffd23f" stroke-width="4"/>' +
      // ông già Noel
      '<path d="M82 120 Q80 70 108 68 Q138 70 138 120Z" fill="#d62839"/><rect x="82" y="102" width="55" height="9" fill="#2a1a14"/><rect x="104" y="101" width="12" height="11" fill="#ffd23f"/>' +
      '<path d="M100 80 Q76 76 62 52" stroke="#d62839" stroke-width="13" stroke-linecap="round" fill="none"/><circle cx="62" cy="51" r="8" fill="#fff"/>' +
      '<circle cx="112" cy="52" r="17" fill="#f6c7a3"/><path d="M95 56 Q94 88 114 88 Q136 86 130 56 Q113 68 95 56Z" fill="#fff"/>' +
      '<path d="M95 45 Q104 12 132 24 L140 40 L129 45Z" fill="#d62839"/><rect x="93" y="39" width="39" height="9" rx="4" fill="#fff"/><circle cx="141" cy="42" r="7" fill="#fff"/>' +
      '<circle cx="118" cy="52" r="2.4" fill="#1f1410"/><circle cx="127" cy="59" r="4" fill="#e8897a"/>' +
      '<path d="M122 82 L156 100" stroke="#d62839" stroke-width="11" stroke-linecap="round"/><circle cx="157" cy="101" r="7" fill="#2a1a14"/>' +
      // xe trượt tuyết
      '<path d="M14 108 H148 Q170 106 168 82 Q190 90 184 122 Q176 150 144 150 H48 Q18 146 14 108Z" fill="#a3142a" stroke="#ffd23f" stroke-width="5"/>' +
      '<path d="M50 150V166M138 150V166M20 166H168 Q198 164 194 140" stroke="#ffd23f" stroke-width="6" stroke-linecap="round" fill="none"/></svg>';
    let sp = "";
    for (let i = 0; i < 5; i++) {
      sp += '<i class="hd-sparkle" style="left:' + hniRand(-6, 4).toFixed(0) + "%;top:" + hniRand(30, 90).toFixed(0) + "%;animation-delay:-" + hniRand(0, 1.6).toFixed(2) + 's"></i>';
    }
    return '<div class="hd-santa">' + svg + sp + "</div>";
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
    const picked = document.getElementById("kpiMonthSelect");
    return "T" + (picked && picked.value ? picked.value : new Date().getMonth() + 1);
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

      if (!items.length) {
        bar.innerHTML = "";
        lastRenderSignature = "";
      }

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

  // Lỗi QC của tháng đang chọn ở bộ lọc KPI (cột QC bên lịch làm vẫn là tháng hiện tại)
  const periodQcCache = {};

  function getPeriodQc(period) {
    const key = period.month + "_" + period.year;
    let entry = periodQcCache[key];
    if (entry && Date.now() - entry.at < 10 * 60 * 1000) return entry;

    entry = periodQcCache[key] = { at: Date.now(), state: entry ? entry.state : "loading", items: entry ? entry.items : [] };
    const cbName = "__csqd_p_" + Date.now() + "_" + key;
    const url = new URL(QC_ERRORS_WEB_APP_URL);
    url.searchParams.set("action", "getQcSummary");
    url.searchParams.set("month", String(period.month));
    url.searchParams.set("year", String(period.year));
    url.searchParams.set("callback", cbName);

    const script = document.createElement("script");
    const done = res => {
      clearTimeout(timer);
      script.remove();
      delete window[cbName];
      const rows = res && res.qcErrorRowsByMonth && res.qcErrorRowsByMonth.items;
      if (Array.isArray(rows)) {
        entry.items = rows;
        entry.state = "ok";
      } else if (entry.state !== "ok") {
        entry.state = "error";
      }
      renderQualityTable(latestQcItems, latestMonth);
    };
    const timer = setTimeout(done, 45000);
    window[cbName] = done;
    script.onerror = () => done(null);
    script.src = url.toString();
    document.head.appendChild(script);
    return entry;
  }

  function renderQualityTable(items, monthNum) {
    const period = window.hniKpiPeriodSel;
    let state = qcState;
    if (period) {
      const entry = getPeriodQc(period);
      items = entry.items;
      monthNum = period.month;
      state = entry.state;
    }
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

    if (state !== "ok") {
      if (metaEl) metaEl.textContent = `Tháng ${monthNum || latestMonth}`;
      const msg = state === "error" ? "Không tải được dữ liệu QC. Vui lòng kiểm tra quyền truy cập Web App." : "Đang tải dữ liệu lỗi QC theo tháng...";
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
