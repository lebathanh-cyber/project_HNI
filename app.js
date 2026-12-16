const KPI_SHEET_ID = "14wFFyVgfW6vbG_4juvl-YWbFIOi3ZrtAHykG0iZPmt4";
const SCHEDULE_SHEET_ID = "1ct8owykbsFzzlvjBHAPk_I44tr9bSbGB5KI4d5jJixo";

const PROP_HIDDEN_KPI_TABS = "HIDDEN_KPI_TABS_V1";
const PROP_ADMIN_PASS_HASH = "ADMIN_PASS_SHA256_V1";

const DEFAULT_ADMIN_PASS_HASH = "8f4563d4a31020e61cd52a322be1ca03d145c3fe8d1cbab36d6f67d2a79bb546";
const KPI_RIGHT_MAX_COL = 20;
const EXCLUDED_KPI_COL_INDICES = new Set([15, 16, 17, 18]);
const KPI_LEVEL_COLUMN_NAME = "Mức";
const KPI_VALUE_COLUMN_NAME = "Tổng KPI";

// Cột V (index 21, 0-based) đến cột AM (index 38, 0-based)
const EXTRA_V_TO_AM_START_COL = 22; // 1-based column V = 22
const EXTRA_V_TO_AM_END_COL = 39;   // 1-based column AM = 39

const TEAM_MEMBERS = [
  { ms: "8218", line: "82", name: "Lê Bá Thành" },
  { ms: "8151", line: "81", name: "Lê Huyền Trang" },
  { ms: "8242", line: "82", name: "Nguyễn Trường Sinh" },
  { ms: "8263", line: "82", name: "Bùi Quang Linh" },
  { ms: "8127", line: "81", name: "Phạm Mai Anh" },
  { ms: "8206", line: "82", name: "Vũ Ngọc Tú" },
  { ms: "8207", line: "82", name: "Nguyễn Ngọc Thắng" },
  { ms: "8159", line: "81", name: "Lê Ngọc Anh" },
  { ms: "8102", line: "81", name: "Nguyễn Thị Thu Hòa" },
  { ms: "8101", line: "81", name: "Cao Thu Hương" },
  { ms: "8183", line: "81", name: "Nguyễn Huyền Diệp" },
  { ms: "8286", line: "82", name: "Phạm Trung Hiếu" },
  { ms: "8291", line: "82", name: "Phạm Văn Mạnh" },
  { ms: "8123", line: "81", name: "Nguyễn Thùy Dương" },
  { ms: "8252", line: "82", name: "Dương Đức Huy" },
  { ms: "8193", line: "81", name: "Diên Thùy Linh" },
  { ms: "8228", line: "82", name: "Đặng Huy Hoàng" }
];

const SHIFT_TAB_NAME = "Ca Trực Team";
const CACHE_TTL_SECONDS = 300;

function doGet(e) {
  const params = (e && e.parameter) || {};
  const action = String(params.action || "").trim();
  const callback = String(params.callback || "").trim();

  if (!action) {
    return HtmlService.createTemplateFromFile("Index")
      .evaluate()
      .setTitle("HNI Workers - Lê Bá Thành Leader HNI")
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag("viewport", "width=device-width, initial-scale=1");
  }

  let resultPayload;
  try {
    if (action === "getTabData") {
      const forceRefresh = params.forceRefresh === "1" || params.forceRefresh === "true";
      resultPayload = getTabData(String(params.tabName || ""), forceRefresh);
    } else if (action === "getInitialMeta") {
      resultPayload = getInitialMeta();
    } else if (action === "verifyAdminPasscode") {
      resultPayload = verifyAdminPasscode(String(params.passcode || ""));
    } else if (action === "saveHiddenKpiTabs") {
      let tabsArr = [];
      try {
        tabsArr = JSON.parse(String(params.hiddenTabs || "[]"));
      } catch (parseErr) {
        tabsArr = [];
      }
      resultPayload = saveHiddenKpiTabs(String(params.passcode || ""), tabsArr);
    } else {
      throw new Error("Action không hợp lệ: " + action);
    }
  } catch (err) {
    resultPayload = { __error: err && err.message ? err.message : String(err) };
  }

  const jsonStr = JSON.stringify(resultPayload);
  if (callback && /^[a-zA-Z0-9_.$]+$/.test(callback)) {
    return ContentService
      .createTextOutput(callback + "(" + jsonStr + ");")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  return ContentService
    .createTextOutput(jsonStr)
    .setMimeType(ContentService.MimeType.JSON);
}

function include(filename) {
  if (!filename || typeof filename !== "string") return "";
  try {
    return HtmlService.createHtmlOutputFromFile(filename).getContent();
  } catch (err) {
    return "<!-- Cannot include " + filename + ": " + err.message + " -->";
  }
}

function sha256Hex_(text) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(text || ""),
    Utilities.Charset.UTF_8
  );
  return digest
    .map(b => {
      const v = b < 0 ? b + 256 : b;
      return ("0" + v.toString(16)).slice(-2);
    })
    .join("");
}

function getStoredAdminPassHash_() {
  const props = PropertiesService.getScriptProperties();
  const savedHash = props.getProperty(PROP_ADMIN_PASS_HASH);
  return savedHash && savedHash.trim() ? savedHash.trim().toLowerCase() : DEFAULT_ADMIN_PASS_HASH;
}

function isValidAdminPasscode_(passcode) {
  const input = String(passcode || "").trim();
  if (!input) return false;
  return sha256Hex_(input) === getStoredAdminPassHash_();
}

function setAdminPasscode(newPlainPassword) {
  const cleanPass = String(newPlainPassword || "").trim();
  if (cleanPass.length < 6) {
    throw new Error("Mật khẩu mới phải có ít nhất 6 ký tự.");
  }
  const newHash = sha256Hex_(cleanPass);
  PropertiesService.getScriptProperties().setProperty(PROP_ADMIN_PASS_HASH, newHash);
  return "Đã cập nhật hash mật khẩu quản trị thành công.";
}

function verifyAdminPasscode(passcode) {
  return isValidAdminPasscode_(passcode);
}

function getHiddenKpiTabs_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PROP_HIDDEN_KPI_TABS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch (e) {
    return [];
  }
}

function getInitialMeta() {
  const cache = CacheService.getScriptCache();
  const metaCacheKey = "hni_initial_meta_v1";
  const cachedMeta = cache.get(metaCacheKey);
  if (cachedMeta) {
    try {
      return JSON.parse(cachedMeta);
    } catch (e) {}
  }

  const ss = SpreadsheetApp.openById(KPI_SHEET_ID);
  const sheets = ss.getSheets();

  const allKpiTabs = sheets
    .map(s => s.getName())
    .filter(name => !name.startsWith("_"));

  const hiddenSet = new Set(getHiddenKpiTabs_().filter(name => allKpiTabs.includes(name)));
  const visibleKpiTabs = allKpiTabs.filter(name => !hiddenSet.has(name));

  const result = {
    sheetUrl: ss.getUrl(),
    scheduleUrl: "https://docs.google.com/spreadsheets/d/" + SCHEDULE_SHEET_ID + "/edit",
    shiftTab: SHIFT_TAB_NAME,
    allKpiTabs: allKpiTabs,
    hiddenKpiTabs: Array.from(hiddenSet),
    visibleKpiTabs: visibleKpiTabs,
    lastUpdated: Utilities.formatDate(new Date(), "GMT+7", "dd/MM/yyyy HH:mm:ss")
  };

  try {
    cache.put(metaCacheKey, JSON.stringify(result), CACHE_TTL_SECONDS);
  } catch (e) {}

  return result;
}

function saveHiddenKpiTabs(passcode, hiddenTabs) {
  if (!isValidAdminPasscode_(passcode)) {
    throw new Error("Mật khẩu quản trị không đúng.");
  }

  const ss = SpreadsheetApp.openById(KPI_SHEET_ID);
  const allKpiTabs = ss.getSheets()
    .map(s => s.getName())
    .filter(name => !name.startsWith("_"));

  const requested = Array.isArray(hiddenTabs) ? hiddenTabs.map(String) : [];
  const validHidden = allKpiTabs.filter(name => requested.includes(name));

  PropertiesService.getScriptProperties().setProperty(
    PROP_HIDDEN_KPI_TABS,
    JSON.stringify(validHidden)
  );

  try {
    CacheService.getScriptCache().remove("hni_initial_meta_v1");
  } catch (e) {}

  return getInitialMeta();
}

function warmupTodayShiftCache() {
  getInitialMeta();
  return getTodayTeamShiftAndKpi(true);
}

function getTabData(tabName, forceRefresh) {
  return getTodayTeamShiftAndKpi(!!forceRefresh);
}

function normalizeSlotCode_(raw) {
  const clean = String(raw || "").trim().toUpperCase().replace(/[^A-Z]/g, "");
  if (!clean) return "";
  if (clean === "S" || clean === "CAS" || clean === "SANG") return "S";
  if (clean === "HCS" || clean === "HC" || clean === "HCSANG" || clean === "HANHCHINHSANG") return "HCS";
  if (clean === "TR" || clean === "TRUA") return "TR";
  if (clean === "HCC" || clean === "HCCHIEU" || clean === "HANHCHINHCHIEU") return "HCC";
  if (clean === "T" || clean === "TOI") return "T";
  return "";
}

function locateDayColumnsForDate_(grid, dayNum) {
  let slotRowIdx = -1;
  let bestSlotRowMatches = 0;

  for (let r = 0; r < Math.min(grid.length, 10); r++) {
    let matches = 0;
    for (let c = 4; c < grid[r].length; c++) {
      if (normalizeSlotCode_(grid[r][c])) matches++;
    }
    if (matches > bestSlotRowMatches) {
      bestSlotRowMatches = matches;
      slotRowIdx = r;
    }
  }

  let dayRowIdx = -1;
  let dayStartCol = -1;

  if (slotRowIdx > 0) {
    for (let c = 4; c < grid[slotRowIdx - 1].length; c++) {
      const cell = String(grid[slotRowIdx - 1][c] || "").trim();
      if (/^\d{1,2}$/.test(cell) && String(Number(cell)) === dayNum) {
        dayRowIdx = slotRowIdx - 1;
        dayStartCol = c;
        break;
      }
    }
  }

  if (dayStartCol === -1) {
    for (let r = 0; r < Math.min(grid.length, 8); r++) {
      for (let c = 4; c < grid[r].length; c++) {
        const cell = String(grid[r][c] || "").trim();
        if (/^\d{1,2}$/.test(cell) && String(Number(cell)) === dayNum) {
          dayRowIdx = r;
          dayStartCol = c;
          break;
        }
      }
      if (dayStartCol !== -1) break;
    }
  }

  if (dayStartCol === -1) {
    throw new Error("Không tìm thấy cột ngày " + dayNum + " trên bảng lịch trực.");
  }

  if (slotRowIdx === -1) {
    for (let r = dayRowIdx; r < Math.min(grid.length, dayRowIdx + 5); r++) {
      let matches = 0;
      for (let c = dayStartCol; c < Math.min(grid[r].length, dayStartCol + 6); c++) {
        if (normalizeSlotCode_(grid[r][c])) matches++;
      }
      if (matches > 0) {
        slotRowIdx = r;
        break;
      }
    }
  }

  const dayCols = [];
  const maxScanCol = Math.min(grid[0].length - 1, dayStartCol + 4);

  for (let c = dayStartCol; c <= maxScanCol; c++) {
    if (c > dayStartCol) {
      const topVal = String(grid[dayRowIdx][c] || "").trim();
      if (/^\d{1,2}$/.test(topVal) && String(Number(topVal)) !== dayNum) {
        break;
      }
    }
    const code = slotRowIdx !== -1 ? normalizeSlotCode_(grid[slotRowIdx][c]) : "";
    dayCols.push({
      colIdx: c,
      slotCode: code
    });
  }

  const hcsEntry = dayCols.find(d => d.slotCode === "HCS");
  if (hcsEntry) {
    const hcsPos = dayCols.indexOf(hcsEntry);
    const relMap = {
      [hcsPos - 1]: "S",
      [hcsPos]: "HCS",
      [hcsPos + 1]: "TR",
      [hcsPos + 2]: "HCC",
      [hcsPos + 3]: "T"
    };
    dayCols.forEach((d, idx) => {
      if (!d.slotCode && relMap[idx]) d.slotCode = relMap[idx];
    });
  } else {
    const fallbackOrder = ["S", "HCS", "TR", "HCC", "T"];
    dayCols.forEach((d, idx) => {
      if (!d.slotCode && fallbackOrder[idx]) d.slotCode = fallbackOrder[idx];
    });
  }

  const slotCols = { S: -1, HCS: -1, TR: -1, HCC: -1, T: -1 };
  dayCols.forEach(d => {
    if (d.slotCode && slotCols[d.slotCode] === -1) {
      slotCols[d.slotCode] = d.colIdx;
    }
  });

  const dataStartRow = (slotRowIdx !== -1 ? slotRowIdx : dayRowIdx) + 1;
  return { slotCols, dayCols, dataStartRow };
}

function findMemberRowInSchedule_(row, msToMember, nameToMember) {
  for (let c = 0; c < Math.min(row.length, 6); c++) {
    const val = String(row[c] || "").trim();
    if (!val) continue;
    if (msToMember[val]) return msToMember[val].ms;

    const norm = normalizeName_(val);
    if (nameToMember[norm]) return nameToMember[norm].ms;
  }
  return "";
}

function getTodayTeamShiftAndKpi(forceRefresh) {
  const now = new Date();
  const dayNum = String(Number(Utilities.formatDate(now, "GMT+7", "d")));
  const monthNum = String(Number(Utilities.formatDate(now, "GMT+7", "M")));
  const monthStr = Utilities.formatDate(now, "GMT+7", "MM");
  const yearStr = Utilities.formatDate(now, "GMT+7", "yyyy");
  const fullDateLabel = Utilities.formatDate(now, "GMT+7", "dd/MM/yyyy");

  const cache = CacheService.getScriptCache();
  const cacheKey = "dashboard_v22_" + yearStr + monthStr + "_" + dayNum;

  if (!forceRefresh) {
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);
  }

  const scheduleSS = SpreadsheetApp.openById(SCHEDULE_SHEET_ID);
  const targetTabPrefix = "Tháng " + monthStr + "/" + yearStr;
  let scheduleSheet = scheduleSS.getSheetByName(targetTabPrefix);
  if (!scheduleSheet) {
    scheduleSheet = scheduleSS.getSheets().find(s => s.getName().includes(monthStr + "/" + yearStr));
  }
  if (!scheduleSheet) {
    throw new Error("Không tìm thấy tab lịch trực '" + targetTabPrefix + "' trong file Lịch Trực.");
  }

  const lastRow = scheduleSheet.getLastRow();
  const lastCol = scheduleSheet.getLastColumn();
  if (lastRow < 5 || lastCol < 5) {
    throw new Error("Tab lịch trực " + scheduleSheet.getName() + " không đủ dữ liệu.");
  }

  const grid = scheduleSheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  const { slotCols, dayCols, dataStartRow } = locateDayColumnsForDate_(grid, dayNum);

  const msToMember = {};
  const nameToMember = {};
  TEAM_MEMBERS.forEach(m => {
    msToMember[m.ms] = m;
    nameToMember[normalizeName_(m.name)] = m;
  });

  const scheduleByMs = {};
  for (let r = dataStartRow; r < grid.length; r++) {
    const matchedMs = findMemberRowInSchedule_(grid[r], msToMember, nameToMember);
    if (!matchedMs) continue;

    const record = {
      S: slotCols.S >= 0 ? String(grid[r][slotCols.S] || "").trim() : "",
      HCS: slotCols.HCS >= 0 ? String(grid[r][slotCols.HCS] || "").trim() : "",
      TR: slotCols.TR >= 0 ? String(grid[r][slotCols.TR] || "").trim() : "",
      HCC: slotCols.HCC >= 0 ? String(grid[r][slotCols.HCC] || "").trim() : "",
      T: slotCols.T >= 0 ? String(grid[r][slotCols.T] || "").trim() : "",
      allVals: dayCols.map(dc => String(grid[r][dc.colIdx] || "").trim())
    };

    const hasVal = record.allVals.some(v => v !== "");
    if (!scheduleByMs[matchedMs] || hasVal) {
      scheduleByMs[matchedMs] = record;
    }
  }

  const hiddenTabsSet = new Set(getHiddenKpiTabs_());
  const kpiCurrentMonth = buildCurrentMonthKpiSections_(monthNum, monthStr, yearStr, hiddenTabsSet);

  const shiftRows = TEAM_MEMBERS.map(member => {
    const rawShift = scheduleByMs[member.ms];
    const shiftItems = formatShiftItems_(rawShift);
    const normName = normalizeName_(member.name);
    const levelText = kpiCurrentMonth.levelMap[member.ms] || kpiCurrentMonth.levelMap[normName] || "—";
    const kpiText = kpiCurrentMonth.kpiMap[member.ms] || kpiCurrentMonth.kpiMap[normName] || "—";

    return {
      ms: member.ms,
      line: member.line,
      name: member.name,
      level: levelText,
      shiftItems: shiftItems,
      kpi: kpiText
    };
  });

  const payload = {
    type: "dashboard_split",
    dateLabel: fullDateLabel,
    sheetTabUsed: scheduleSheet.getName(),
    kpiSourceSheet: kpiCurrentMonth.sourceSheet || ("Tháng " + monthNum + "/" + yearStr),
    kpiSections: kpiCurrentMonth.sections,
    shiftRows: shiftRows,
    extraOverview: kpiCurrentMonth.extraOverview,
    loadedAt: Utilities.formatDate(new Date(), "GMT+7", "dd/MM/yyyy HH:mm:ss")
  };

  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length < 95000) {
      cache.put(cacheKey, serialized, CACHE_TTL_SECONDS);
    }
  } catch (e) {}

  return payload;
}

function isOffToken_(val) {
  const u = String(val || "").trim().toUpperCase();
  if (!u) return false;
  return (
    u === "OFF" ||
    u === "NKL" ||
    u === "P" ||
    /^P(\b|[\s(\-\/])/.test(u) ||
    u === "PHÉP" ||
    u === "PHEP" ||
    u === "NGHỈ" ||
    u === "NGHI"
  );
}

function getDisplayPrefixForSlot_(slotCode) {
  switch (slotCode) {
    case "S": return "S";
    case "HCS": return "hcs";
    case "HCC": return "hcc";
    case "TR": return "trưa";
    case "T": return "T";
    default: return slotCode;
  }
}

function formatShiftItems_(record) {
  if (!record) return [];

  const order = ["S", "HCS", "HCC", "TR", "T"];
  const items = [];

  for (let i = 0; i < order.length; i++) {
    const code = order[i];
    const val = String(record[code] || "").trim();
    if (!val) continue;
    if (isOffToken_(val)) {
      const upperVal = val.toUpperCase();
      if (upperVal === "P" || /^P(\b|[\s(\-\/])/.test(upperVal)) {
        return [{ type: "p", text: "P" }];
      }
      const label = upperVal === "PHEP" ? "PHÉP" : (upperVal === "NGHI" ? "NGHỈ" : upperVal);
      return [{ type: "off", text: label }];
    }
    items.push({
      type: code.toLowerCase(),
      text: getDisplayPrefixForSlot_(code) + ": " + val
    });
  }

  return items;
}

function isCurrentMonthKpiSheet_(sheetName, monthNum, monthStr, yearStr) {
  const clean = String(sheetName || "").trim().toLowerCase();
  if (!clean || clean.startsWith("_")) return false;

  const patterns = [
    new RegExp("(^|\\b|[^a-z0-9])t" + monthNum + "(\\b|[^0-9]|$)", "i"),
    new RegExp("(^|\\b|[^a-z0-9])t" + monthStr + "(\\b|[^0-9]|$)", "i"),
    new RegExp("tháng\\s*0?" + monthNum + "(\\b|[^0-9]|$)", "i"),
    new RegExp("(^|[^0-9])0?" + monthNum + "\\s*/\\s*" + yearStr + "(\\b|[^0-9]|$)", "i")
  ];

  return patterns.some(rx => rx.test(clean));
}

function findColumnIndexByNameOrLetter_(headers, target) {
  const cleanTarget = String(target || "").trim().toLowerCase();
  if (!cleanTarget) return -1;

  if (/^[a-z]{1,2}$/i.test(cleanTarget)) {
    let idx = 0;
    for (let i = 0; i < cleanTarget.length; i++) {
      idx = idx * 26 + (cleanTarget.charCodeAt(i) - 96);
    }
    return idx - 1;
  }

  const exactIdx = headers.findIndex(h => String(h || "").trim().toLowerCase() === cleanTarget);
  if (exactIdx !== -1) return exactIdx;

  return headers.findIndex(h => String(h || "").trim().toLowerCase().includes(cleanTarget));
}

function filterAndFormatKpiRow_(rawRow, isHeaderRow) {
  const result = [];
  for (let c = 0; c < rawRow.length; c++) {
    if (EXCLUDED_KPI_COL_INDICES.has(c)) continue;
    let val = String(rawRow[c] || "").trim();
    if (isHeaderRow && c === 19 && !val) {
      val = "Hạng";
    }
    result.push(val);
  }
  return result;
}

function parsePercentNum_(val) {
  if (val === null || val === undefined) return 0;
  const s = String(val).replace("%", "").replace(",", ".").trim();
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function extractVtoAmOverviewFromGrid_(fullGrid, maxR, maxC) {
  if (maxR < 2 || maxC < EXTRA_V_TO_AM_START_COL) {
    return {
      title: "So sánh Team 3 miền",
      headers: [],
      rows: [],
      memberChart: [],
      teamChart: []
    };
  }

  const endColIdx = Math.min(maxC, EXTRA_V_TO_AM_END_COL);
  const subGrid = fullGrid.map(row => row.slice(EXTRA_V_TO_AM_START_COL - 1, endColIdx));

  let tableHeaders = [];
  const tableRows = [];

  for (let r = 0; r < subGrid.length; r++) {
    const nonEmpty = subGrid[r].map(c => String(c || "").trim()).filter(Boolean);
    if (nonEmpty.length >= 4 && nonEmpty.some(c => /^team$/i.test(c))) {
      let lastNonEmptyCol = subGrid[r].length - 1;
      while (lastNonEmptyCol >= 0 && !String(subGrid[r][lastNonEmptyCol] || "").trim()) {
        lastNonEmptyCol--;
      }
      tableHeaders = subGrid[r].slice(0, lastNonEmptyCol + 1).map(h => String(h || "").trim());

      for (let k = r + 1; k < subGrid.length; k++) {
        const rowSlice = subGrid[k].slice(0, lastNonEmptyCol + 1).map(v => String(v || "").trim());
        const hasAny = rowSlice.some(v => v !== "");
        if (!hasAny) {
          if (tableRows.length > 0) break;
          continue;
        }
        const firstVal = rowSlice[0] || "";
        if (!firstVal || /^(biểu đồ|chart|tỷ lệ slcv)/i.test(firstVal)) {
          if (tableRows.length > 0) break;
          continue;
        }
        tableRows.push(rowSlice);
      }
      break;
    }
  }

  const teamChart = tableRows.map(r => ({
    label: r[0] || "",
    slcv: parsePercentNum_(r[1]),
    slkh: parsePercentNum_(r[2]),
    dat: parsePercentNum_(r[3]),
    evalText: r[4] || "",
    rank: r[5] || ""
  })).filter(item => item.label);

  const memberChart = [];
  const mainMaxCol = Math.min(maxC, KPI_RIGHT_MAX_COL);
  const mainData = fullGrid.map(row => row.slice(0, mainMaxCol));
  let hIdx = mainData.findIndex(r => r.some(c => /^(mã số|ms|stt)$/i.test(String(c || "").trim())));
  if (hIdx === -1) hIdx = 0;

  const mh = mainData[hIdx].map(x => String(x || "").trim().toLowerCase());
  const nameIdx = mh.findIndex(x => x.includes("nhân sự") || x.includes("họ tên"));
  const msIdx = mh.findIndex(x => x.includes("mã số") || x === "ms");
  const slcvIdx = mh.findIndex(x => x.includes("tỷ lệ slcv"));
  const slkhIdx = mh.findIndex(x => x.includes("tỷ lệ slkh"));
  const totalKpiIdx = mh.findIndex(x => x.includes("tổng kpi"));

  for (let r = hIdx + 1; r < mainData.length; r++) {
    const row = mainData[r];
    const msVal = msIdx >= 0 ? String(row[msIdx] || "").trim() : "";
    const nameVal = nameIdx >= 0 ? String(row[nameIdx] || "").trim() : "";
    if (!/^\d{3,6}$/.test(msVal) && !nameVal) continue;
    if (/^(tỷ lệ %|tổng|tổng cộng)$/i.test(String(row[3] || "").trim())) break;

    memberChart.push({
      label: nameVal || msVal,
      slcv: slcvIdx >= 0 ? parsePercentNum_(row[slcvIdx]) : 0,
      slkh: slkhIdx >= 0 ? parsePercentNum_(row[slkhIdx]) : 0,
      totalKpi: totalKpiIdx >= 0 ? parsePercentNum_(row[totalKpiIdx]) : 0
    });
  }

  return {
    title: "So sánh Team 3 miền",
    headers: tableHeaders,
    rows: tableRows,
    memberChart: memberChart,
    teamChart: teamChart
  };
}

function buildCurrentMonthKpiSections_(monthNum, monthStr, yearStr, hiddenTabsSet) {
  const levelMap = {};
  const kpiMap = {};
  const sections = [];
  const sourceSheets = [];
  let extraOverview = {
    title: "So sánh Team 3 miền",
    headers: [],
    rows: [],
    memberChart: [],
    teamChart: []
  };

  const targetMsSet = new Set(TEAM_MEMBERS.map(m => m.ms));
  const targetNameSet = new Set(TEAM_MEMBERS.map(m => normalizeName_(m.name)));

  try {
    const kpiSS = SpreadsheetApp.openById(KPI_SHEET_ID);
    const matchedSheets = kpiSS.getSheets().filter(s => {
      const name = s.getName();
      return !hiddenTabsSet.has(name) && isCurrentMonthKpiSheet_(name, monthNum, monthStr, yearStr);
    });

    matchedSheets.forEach((sheet, sheetIndex) => {
      const sheetName = sheet.getName();
      sourceSheets.push(sheetName);

      const lastRow = sheet.getLastRow();
      const maxC = sheet.getLastColumn();
      const readColCount = sheetIndex === 0 ? Math.min(maxC, EXTRA_V_TO_AM_END_COL) : Math.min(maxC, KPI_RIGHT_MAX_COL);
      if (lastRow < 1 || readColCount < 1) return;

      const fullGrid = sheet.getRange(1, 1, lastRow, readColCount).getDisplayValues();

      if (sheetIndex === 0) {
        extraOverview = extractVtoAmOverviewFromGrid_(fullGrid, lastRow, maxC);
      }

      const colCount = Math.min(readColCount, KPI_RIGHT_MAX_COL);
      const data = fullGrid.map(row => row.slice(0, colCount));

      let headerRowIdx = data.findIndex(r =>
        r.some(c => /^(mã số|ms|stt)$/i.test(String(c || "").trim()))
      );
      if (headerRowIdx === -1) headerRowIdx = 0;

      const rawHeaders = data[headerRowIdx];
      const normHeaders = rawHeaders.map(h => String(h || "").trim());
      const levelColIdx = findColumnIndexByNameOrLetter_(normHeaders, KPI_LEVEL_COLUMN_NAME);
      const kpiColIdx = findColumnIndexByNameOrLetter_(normHeaders, KPI_VALUE_COLUMN_NAME);
      const formattedHeaders = filterAndFormatKpiRow_(rawHeaders, true);

      let currentTeamName = sheetName;
      let currentRows = [];

      const flushTeam = () => {
        if (currentRows.length > 0) {
          sections.push({
            sheetName: sheetName,
            teamName: currentTeamName,
            headers: formattedHeaders,
            rows: currentRows
          });
          currentRows = [];
        }
      };

      for (let r = headerRowIdx + 1; r < data.length; r++) {
        const row = data[r];
        const nonEmptyCells = row.map(c => String(c || "").trim()).filter(Boolean);
        if (nonEmptyCells.length === 0) continue;

        const firstCell = String(row[0] || "").trim();
        const secondCell = String(row[1] || "").trim();
        const fourthCell = String(row[3] || "").trim();

        const isSummaryRow = /^(tỷ lệ %|tổng|tổng cộng)$/i.test(fourthCell) && !/^\d+$/.test(secondCell);

        const isTeamHeader =
          !isSummaryRow &&
          (/^team\b/i.test(firstCell) ||
            /^team\b/i.test(secondCell) ||
            (!firstCell && !secondCell && nonEmptyCells.length <= 2 && !/^\d+$/.test(nonEmptyCells[0])));

        if (isTeamHeader) {
          flushTeam();
          currentTeamName = /^team\b/i.test(firstCell)
            ? firstCell
            : (/^team\b/i.test(secondCell) ? secondCell : nonEmptyCells.join(" - "));
          continue;
        }

        const formattedRow = filterAndFormatKpiRow_(row, false);

        const headerMatchCount = formattedRow.filter((cell, idx) => {
          const c = String(cell || "").trim().toLowerCase();
          const h = String((formattedHeaders && formattedHeaders[idx]) || "").trim().toLowerCase();
          return c && (c === h || /^(stt|mã số|ms|line|nhân sự|họ tên|mức|slcv|slkh|giảm trừ|qa|tổng kpi|đánh giá|hạng)$/i.test(c));
        }).length;

        const isRepeatedHeaderRow =
          (!/^\d+$/.test(String(formattedRow[0] || "").trim()) && /^stt$/i.test(String(formattedRow[0] || "").trim())) ||
          headerMatchCount >= 4;

        if (isRepeatedHeaderRow) {
          continue;
        }

        currentRows.push(formattedRow);

        if (isSummaryRow) {
          flushTeam();
          continue;
        }

        let matchedKey = "";
        for (let c = 0; c < row.length; c++) {
          const val = String(row[c] || "").trim();
          if (targetMsSet.has(val)) {
            matchedKey = val;
            break;
          }
          const norm = normalizeName_(val);
          if (targetNameSet.has(norm)) {
            matchedKey = norm;
            break;
          }
        }

        if (matchedKey) {
          if (levelColIdx >= 0 && levelColIdx < row.length) {
            const lvl = String(row[levelColIdx] || "").trim();
            if (lvl && !levelMap[matchedKey]) levelMap[matchedKey] = lvl;
          }
          if (kpiColIdx >= 0 && kpiColIdx < row.length) {
            const kpiVal = String(row[kpiColIdx] || "").trim();
            if (kpiVal && !kpiMap[matchedKey]) kpiMap[matchedKey] = kpiVal;
          }
        }
      }

      flushTeam();
    });
  } catch (e) {
    Logger.log("Lỗi đọc KPI tháng hiện tại cột A-T / V-AM: " + e.message);
  }

  return {
    levelMap,
    kpiMap,
    sections,
    extraOverview,
    sourceSheet: sourceSheets.join(", ")
  };
}

function normalizeName_(str) {
  return String(str || "")
    .replace(/\(.*?\)/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}
