(function () {
  "use strict";

  const RAW_PAYLOAD = window.STUDENT_MOBILITY_DATA;
  if (!RAW_PAYLOAD) {
    alert("資料檔 js/data.js 載入失敗。\nCould not load the data file js/data.js.");
    return;
  }

  // Register World GeoJSON
  if (window.echarts && window.WORLD_GEOJSON) {
    echarts.registerMap("world", window.WORLD_GEOJSON);
  }

  const STORAGE_KEY_CUSTOM = "student_mobility_custom_v1";
  const STORAGE_KEY_LANGUAGE = "student_mobility_language";

  // Application State
  const state = {
    language: "zh-Hant",
    theme: "light",
    direction: "outbound", // 'outbound' | 'inbound'
    country: "TWN",
    studentType: "all", // 'all' | 'degree' | 'nonDegree'
    year: 2024,
    minYear: RAW_PAYLOAD.yearRange ? RAW_PAYLOAD.yearRange[0] : 2016,
    maxYear: RAW_PAYLOAD.yearRange ? RAW_PAYLOAD.yearRange[1] : 2025,
    arcLimit: 20,
    mapZoomPreset: "world",
    rankSearch: "",
    regionFilter: "ALL",
    carryForward2025: false,
    trendMode: "line", // 'line' | 'area' | 'region'
    focusedPartner: null, // ISO3 or null
    playingTimer: null,
    customMode: null, // null | 'merge' | 'replace'
    customRows: []
  };

  const QUICK_COUNTRIES = [
    "TWN", "VNM", "IDN", "MYS", "JPN", "KOR",
    "CHN", "IND", "THA", "PHL", "USA", "DEU"
  ];

  const REGION_CAMERAS = {
    world: { center: [15, 18], zoom: 1.18 },
    asia: { center: [112, 22], zoom: 2.7 },
    europe: { center: [14, 50], zoom: 3.4 },
    americas: { center: [-82, 16], zoom: 1.95 }
  };

  const CHART_PALETTE = [
    "#0066ff", "#00a3ff", "#ff8a00", "#059669",
    "#6366f1", "#e11d48", "#0d9488", "#8b5cf6"
  ];

  const ENGLISH_REGIONS = {
    "亞洲": "Asia", "北美洲": "North America", "歐洲": "Europe", "大洋洲": "Oceania",
    "中南美洲": "Latin America", "非洲": "Africa", "其他": "Other"
  };

  const ENGLISH_SOURCES = [
    "UNESCO UIS (International tertiary degree student mobility)",
    "IIE Open Doors 2026 (U.S. degree and non-degree students, including OPT)",
    "Taiwan Ministry of Education, Department of Statistics (international students at tertiary institutions)",
    "Taiwan Ministry of Education, Department of International and Cross-strait Education (students from Taiwan studying abroad)",
    "UNESCO UIS + JASSO (degree students and Japanese language students in Japan)",
    "Previously imported local data",
    "Education ministries, embassies, and public statistics on study in China"
  ];

  const ENGLISH_DETAIL_LABELS = new Map([
    ["學士", "Undergraduate"], ["碩博", "Graduate"], ["短期非學位", "Short-term non-degree"],
    ["OPT實習", "OPT"], ["外國學位生", "International degree students"],
    ["僑生(含港澳)", "Overseas Chinese students (including Hong Kong and Macao)"],
    ["交換生", "Exchange students"], ["短期研習", "Short-term study"], ["選讀", "Visiting students"],
    ["華語中心", "Mandarin language centers"], ["海青", "Overseas youth training"],
    ["技職專班", "Vocational programs"], ["日本語教育機関(語言生)", "Japanese language institutions"],
    ["陸生學位生", "Degree students from mainland China"], ["研修生", "Research and training students"],
    ["境外專班", "Special programs for international students"], ["教育部駐外機構留學統計", "Ministry of Education overseas office statistics"]
  ]);

  // Runtime Dictionaries & Indexes
  let countries = {};
  let sources = [];
  let byOrigin = {};
  let byDest = {};
  let nameLookup = {}; // lower-case name/alias -> ISO3
  let mapNameToIso = {}; // GeoJSON feature name -> ISO3

  // ECharts Instances
  let mapChart = null;
  let destTrendChart = null;
  let degreeChart = null;
  let preserveMapRoam = false;

  function t(chinese, english) {
    return state.language === "en" ? english : chinese;
  }

  function bindLanguage() {
    const select = document.getElementById("languageSelect");
    const localizedText = Array.from(document.querySelectorAll("[data-en]"), (element) => ({
      element, chinese: element.textContent, english: element.dataset.en
    }));
    const localizedAttributes = ["title", "aria-label", "placeholder", "alt", "content"].flatMap((attribute) =>
      Array.from(document.querySelectorAll(`[data-en-${attribute}]`), (element) => ({
        element, attribute, chinese: element.getAttribute(attribute), english: element.getAttribute(`data-en-${attribute}`)
      }))
    );
    const languageOnly = document.querySelectorAll("[data-language-only]");

    function syncLanguage() {
      document.documentElement.lang = state.language;
      select.value = state.language;
      localizedText.forEach(({ element, chinese, english }) => { element.textContent = t(chinese, english); });
      localizedAttributes.forEach(({ element, attribute, chinese, english }) => {
        element.setAttribute(attribute, t(chinese, english));
      });
      languageOnly.forEach((element) => { element.hidden = element.dataset.languageOnly !== state.language; });
      syncThemeLabel();
      syncTimelineButton();
    }

    select.addEventListener("change", () => {
      state.language = select.value;
      try { localStorage.setItem(STORAGE_KEY_LANGUAGE, state.language); } catch (_) {}
      syncLanguage();
      syncCountryPickerUI();
      preserveMapRoam = true;
      renderAll();
    });

    syncLanguage();
  }

  function syncThemeLabel() {
    const isDark = state.theme === "dark";
    document.getElementById("themeIcon").textContent = isDark ? "☀️" : "🌙";
    document.getElementById("themeLabel").textContent = isDark ? t("淺色模式", "Light mode") : t("深色模式", "Dark mode");
  }

  function syncTimelineButton() {
    const button = document.getElementById("btnPlayTimeline");
    const label = state.playingTimer ? t("暫停播放", "Pause timeline") : t("播放歷年變化", "Play timeline");
    button.textContent = state.playingTimer ? "⏸" : "▶";
    button.title = label;
    button.setAttribute("aria-label", label);
  }

  // Helpers
  function fmtNum(n) {
    return Number(n || 0).toLocaleString("en-US");
  }

  function fmtPct(part, total) {
    if (!total || total <= 0) return "0.0%";
    return ((part / total) * 100).toFixed(1) + "%";
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getMetric(flow, studentType) {
    if (!flow) return 0;
    if (studentType === "degree") return flow.deg;
    if (studentType === "nonDegree") return flow.nonDeg;
    return flow.deg + flow.nonDeg;
  }

  function countryLabel(iso) {
    const c = countries[iso];
    return (c && t(c.zh, c.en)) || iso;
  }

  function regionLabel(region) {
    return t(region, ENGLISH_REGIONS[region] || region);
  }

  function sourceLabel(index) {
    return t(sources[index], ENGLISH_SOURCES[index] || sources[index]) || "";
  }

  function detailLabel(detail) {
    if (state.language !== "en") return detail;
    return detail.split(" / ").map((part) => {
      if (ENGLISH_DETAIL_LABELS.has(part)) return ENGLISH_DETAIL_LABELS.get(part);
      return part.replace(/^([^:：]+)[:：]/, (match, name) => {
        const label = ENGLISH_DETAIL_LABELS.get(name.trim());
        return label ? label + ": " : match;
      });
    }).join(" / ");
  }

  function normSearch(s) {
    return String(s || "")
      .trim()
      .toLowerCase()
      .replace(/臺/g, "台");
  }

  function matchesCountryQuery(iso, c, rawQuery) {
    const q = normSearch(rawQuery);
    if (!q) return true;
    const aliasExtras =
      (iso === "AUS" ? " 澳洲" : "") +
      (iso === "KOR" ? " 韓國 南韓" : "") +
      (iso === "CHN" ? " 中國 大陸" : "") +
      (iso === "MYS" ? " 大馬" : "") +
      (iso === "TWN" ? " 台灣 臺灣 中華民國" : "") +
      (iso === "ARE" ? " 阿聯 阿聯酋 uae" : "") +
      (iso === "GBR" ? " uk 英國" : "") +
      (iso === "USA" ? " us usa 美國" : "");
    const hay = normSearch(
      iso + " " + (c.zh || "") + " " + (c.en || "") + " " + (c.region || "") + " " + (ENGLISH_REGIONS[c.region] || "") + aliasExtras
    );
    return hay.includes(q);
  }

  // Build Country Alias Lookup & Flow Indexes
  function rebuildDataset() {
    countries = JSON.parse(JSON.stringify(RAW_PAYLOAD.countries));
    sources = RAW_PAYLOAD.sources.slice();

    nameLookup = {};
    mapNameToIso = {};

    Object.keys(countries).forEach((iso) => {
      const c = countries[iso];
      nameLookup[iso.toLowerCase()] = iso;
      if (c.zh) nameLookup[c.zh.toLowerCase()] = iso;
      if (c.en) nameLookup[c.en.toLowerCase()] = iso;
      if (c.mapName) {
        nameLookup[c.mapName.toLowerCase()] = iso;
        if (!mapNameToIso[c.mapName]) {
          mapNameToIso[c.mapName] = iso;
        }
      }
    });

    // Common aliases for the country search field
    const extraAliases = {
      "台灣": "TWN", "臺灣": "TWN", "中華民國": "TWN", "taiwan": "TWN", "roc": "TWN",
      "中國": "CHN", "中國大陸": "CHN", "大陸地區": "CHN", "大陸": "CHN", "prc": "CHN",
      "韓國": "KOR", "南韓": "KOR", "大韓民國": "KOR", "korea": "KOR", "south korea": "KOR", "rok": "KOR",
      "美國": "USA", "美利堅合眾國": "USA", "us": "USA", "u.s.": "USA", "u.s.a.": "USA", "united states of america": "USA",
      "英國": "GBR", "uk": "GBR", "u.k.": "GBR", "great britain": "GBR",
      "澳洲": "AUS", "澳大利亞": "AUS",
      "日本國": "JPN", "越南": "VNM", "viet nam": "VNM",
      "印尼": "IDN", "印度尼西亞": "IDN",
      "馬來西亞": "MYS", "大馬": "MYS",
      "荷蘭": "NLD", "捷克": "CZE", "俄羅斯": "RUS", "俄國": "RUS",
      "阿聯": "ARE", "阿聯酋": "ARE", "uae": "ARE",
      "香港": "HKG", "中國香港": "HKG", "澳門": "MAC", "中國澳門": "MAC", "macau": "MAC"
    };
    Object.keys(extraAliases).forEach((k) => {
      nameLookup[k.toLowerCase()] = extraAliases[k];
    });

    // Merge base flows + custom rows
    const flowMap = new Map();
    let minY = 2016;
    let maxY = 2025;

    if (state.customMode !== "replace") {
      const rawFlows = RAW_PAYLOAD.flows;
      for (let i = 0; i < rawFlows.length; i++) {
        const t = rawFlows[i];
        const key = t[0] + "|" + t[1] + "|" + t[2];
        flowMap.set(key, {
          o: t[0],
          d: t[1],
          y: t[2],
          deg: t[3],
          nonDeg: t[4],
          src: t[5],
          det: t[6] || ""
        });
      }
    }

    if (state.customRows && state.customRows.length > 0) {
      state.customRows.forEach((cr) => {
        if (!countries[cr.o]) {
          countries[cr.o] = { iso3: cr.o, zh: cr.oName || cr.o, en: cr.o, region: "其他", mapName: cr.o, coords: [0, 20] };
        }
        if (!countries[cr.d]) {
          countries[cr.d] = { iso3: cr.d, zh: cr.dName || cr.d, en: cr.d, region: "其他", mapName: cr.d, coords: [0, 20] };
        }
        if (cr.y < minY) minY = cr.y;
        if (cr.y > maxY) maxY = cr.y;
        const key = cr.o + "|" + cr.d + "|" + cr.y;
        flowMap.set(key, {
          o: cr.o,
          d: cr.d,
          y: cr.y,
          deg: cr.deg,
          nonDeg: cr.nonDeg,
          src: 5,
          det: cr.det || (cr.srcText ? "來源: " + cr.srcText : "使用者匯入資料")
        });
      });
    }

    state.minYear = minY;
    state.maxYear = maxY;
    const slider = document.getElementById("yearSlider");
    slider.min = String(minY);
    slider.max = String(maxY);
    if (state.year < minY) state.year = minY;
    if (state.year > maxY) state.year = maxY;
    slider.value = String(state.year);

    byOrigin = {};
    byDest = {};
    flowMap.forEach((f) => {
      if (!byOrigin[f.o]) byOrigin[f.o] = [];
      byOrigin[f.o].push(f);
      if (!byDest[f.d]) byDest[f.d] = [];
      byDest[f.d].push(f);
    });

  }

  function resolveCountryIso(inputStr) {
    if (!inputStr) return null;
    const s = String(inputStr).trim();
    if (!s) return null;
    const low = s.toLowerCase();
    if (nameLookup[low]) return nameLookup[low];
    // Try partial match
    const keys = Object.keys(countries);
    for (let i = 0; i < keys.length; i++) {
      const c = countries[keys[i]];
      if ((c.zh && s.includes(c.zh)) || (c.zh && c.zh.includes(s))) {
        return c.iso3;
      }
      if (c.en && c.en.toLowerCase() === low) {
        return c.iso3;
      }
    }
    if (/^[A-Za-z]{3}$/.test(s)) return s.toUpperCase();
    return null;
  }

  // Get flows for currently selected country & direction
  function getActiveCountryFlows() {
    const list = state.direction === "outbound"
      ? (byOrigin[state.country] || [])
      : (byDest[state.country] || []);
    return list;
  }

  function getPartnerIso(flow) {
    return state.direction === "outbound" ? flow.d : flow.o;
  }

  // Render Quick Chips & Country Input
  function syncCountryPickerUI() {
    const c = countries[state.country];
    const input = document.getElementById("countrySearchInput");
    const badge = document.getElementById("selectedCountryBadge");
    if (c) {
      input.value = t(`${c.zh} (${c.en})`, c.en);
      badge.textContent = c.iso3 + "・" + regionLabel(c.region);
    }

    const count = Object.keys(countries).length;
    document.getElementById("totalCountriesHint").textContent = t(`共 ${count} 國／地區可查`, `${count} countries / territories`);

    document.getElementById("countryPickerLabel").textContent =
      state.direction === "outbound"
        ? t("2. 選擇學生來源國家／地區", "2. Select an origin country or territory")
        : t("2. 選擇留學目的國家／地區", "2. Select a destination country or territory");

    const chipsWrap = document.getElementById("quickCountryChips");
    chipsWrap.innerHTML = '<span class="quick-label">' + t("熱門快速查詢：", "Quick country selection") + '</span>';
    QUICK_COUNTRIES.forEach((iso) => {
      if (!countries[iso]) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (state.country === iso ? " active" : "");
      btn.textContent = countryLabel(iso);
      btn.addEventListener("click", () => {
        selectMainCountry(iso);
      });
      chipsWrap.appendChild(btn);
    });

    // Custom data badge
    const customStatus = document.getElementById("customDataStatus");
    if (state.customRows && state.customRows.length > 0) {
      customStatus.style.display = "block";
      const count = fmtNum(state.customRows.length);
      document.getElementById("customDataText").textContent = state.customMode === "replace"
        ? t(`自訂獨立模式：${count} 筆`, `Local data only (${count} records)`)
        : t(`已合併自訂資料：${count} 筆`, `Includes ${count} local records`);
    } else {
      customStatus.style.display = "none";
    }
  }

  function populateCountryDropdown(query) {
    const dd = document.getElementById("countryDropdown");
    const q = (query || "").trim().toLowerCase();

    // Sort countries by current year outbound/inbound volume desc
    const list = Object.keys(countries).map((iso) => {
      const c = countries[iso];
      const arr = state.direction === "outbound" ? (byOrigin[iso] || []) : (byDest[iso] || []);
      let vol = 0;
      for (let i = 0; i < arr.length; i++) {
        if (arr[i].y === state.year) vol += getMetric(arr[i], state.studentType);
      }
      return { iso, c, vol };
    });

    const filtered = list.filter((item) => matchesCountryQuery(item.iso, item.c, q));

    filtered.sort((a, b) => {
      if (a.iso === "TWN" && !q) return -1;
      if (b.iso === "TWN" && !q) return 1;
      return b.vol - a.vol;
    });

    dd.innerHTML = "";
    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "country-option";
      empty.textContent = t("找不到符合的國家／地區", "No matching countries or territories");
      dd.appendChild(empty);
      return;
    }

    filtered.slice(0, 80).forEach((item) => {
      const div = document.createElement("div");
      div.className = "country-option" + (item.iso === state.country ? " selected" : "");
      div.innerHTML =
        '<div><strong>' + escapeHtml(countryLabel(item.iso)) + '</strong> <span class="country-option-sub">' +
        escapeHtml(t(`${item.c.en} (${item.iso})`, item.iso) + "・" + regionLabel(item.c.region)) + "</span></div>" +
        '<div class="country-option-sub">' + (item.vol > 0 ? t(`${fmtNum(item.vol)} 人`, `${fmtNum(item.vol)} students`) :
          t("無當年度紀錄", "No records for this year")) + "</div>";
      div.addEventListener("mousedown", (e) => {
        e.preventDefault();
        dd.classList.remove("open");
        selectMainCountry(item.iso);
      });
      dd.appendChild(div);
    });
  }

  function selectMainCountry(iso) {
    if (!countries[iso]) return;
    state.country = iso;
    state.focusedPartner = null;
    preserveMapRoam = false;
    syncCountryPickerUI();
    renderAll();
  }

  function togglePartnerFocus(partnerIso) {
    if (!partnerIso || partnerIso === state.country) return;
    if (state.focusedPartner === partnerIso) {
      state.focusedPartner = null;
    } else {
      state.focusedPartner = partnerIso;
    }
    preserveMapRoam = true;
    renderAll();
  }

  // Update KPI Cards & Titles
  function renderKPIs(yearFlows, prevYearFlows) {
    const cName = countryLabel(state.country);
    const isOut = state.direction === "outbound";
    document.getElementById("yearDisplay").textContent = String(state.year);
    document.getElementById("yearNoteLabel").textContent =
      state.year === 2025
        ? t("部分國家尚在統計更新中", "Some 2025 figures are pending")
        : `${state.minYear}–${state.maxYear}`;

    document.getElementById("kpiTotalTitle").textContent = isOut
      ? t(`${cName} 出國留學總人數`, `Students from ${cName} studying abroad`)
      : t(`${cName} 接收境外學生總人數`, `International students in ${cName}`);
    document.getElementById("kpiYearTag").textContent = String(state.year);
    document.getElementById("kpiTopTitle").textContent = isOut
      ? t("🏆 首要留學目的國", "🏆 Top destination")
      : t("🏆 首要學生來源國", "🏆 Top origin");

    let sumDeg = 0;
    let sumNonDeg = 0;
    yearFlows.forEach((f) => {
      sumDeg += f.deg;
      sumNonDeg += f.nonDeg;
    });
    const sumAll = sumDeg + sumNonDeg;
    const activeTotal =
      state.studentType === "degree" ? sumDeg :
      state.studentType === "nonDegree" ? sumNonDeg : sumAll;

    let prevTotal = 0;
    prevYearFlows.forEach((f) => {
      prevTotal += getMetric(f, state.studentType);
    });

    document.getElementById("kpiTotalVal").textContent = fmtNum(activeTotal);
    const totalSubEl = document.getElementById("kpiTotalSub");
    if (yearFlows.some((f) => f._carriedYear && getMetric(f, state.studentType) > 0)) {
      totalSubEl.textContent = t("含沿用的 2024 年資料。歷年趨勢與匯出採原始統計。", "Includes figures carried forward from 2024. Trends and exports use reported figures.");
    } else if (prevTotal > 0 && activeTotal > 0) {
      const diff = activeTotal - prevTotal;
      const pct = ((diff / prevTotal) * 100).toFixed(1);
      const cls = diff >= 0 ? "delta-up" : "delta-down";
      const sign = diff >= 0 ? "▲ +" : "▼ ";
      const previousYear = state.year - 1;
      totalSubEl.innerHTML = t(`較 ${previousYear} 年 `, `vs. ${previousYear} `) + '<span class="' + cls + '">' +
        sign + fmtNum(diff) + t(" 人 (", " students (") + (diff >= 0 ? "+" : "") + pct + "%)</span>";
    } else if (activeTotal === 0 && state.year === 2025) {
      totalSubEl.innerHTML = t("2025 年多數國家尚未發布完整普查，建議拉動時間軸至 <strong>2024</strong>", "Most countries have yet to publish complete 2025 figures. Try <strong>2024</strong>.");
    } else {
      totalSubEl.textContent = state.studentType === "all"
        ? t("涵蓋學位生與已通報之非學位生總計", "Degree students and reported non-degree students")
        : (state.studentType === "degree" ? t("目前篩選：僅顯示學位生", "Showing degree students only") : t("目前篩選：僅顯示非學位生", "Showing non-degree students only"));
    }

    document.getElementById("kpiDegVal").textContent = fmtNum(sumDeg);
    document.getElementById("kpiDegPct").textContent = fmtPct(sumDeg, sumAll);

    document.getElementById("kpiNonDegVal").textContent = fmtNum(sumNonDeg);
    document.getElementById("kpiNonDegPct").textContent = fmtPct(sumNonDeg, sumAll);
    document.getElementById("kpiNonDegSub").textContent =
      sumNonDeg > 0
        ? t("含交換生、語言／華語中心、短期研習或 OPT", "Includes exchange, language study, short courses, or OPT")
        : t("此流向無通報非學位生資料", "No non-degree figures were reported for this flow");

    // Top partner
    const sorted = yearFlows
      .map((f) => ({ f, val: getMetric(f, state.studentType), partner: getPartnerIso(f) }))
      .filter((x) => x.val > 0)
      .sort((a, b) => b.val - a.val);

    document.getElementById("kpiPartnerCount").textContent = t(`涵蓋 ${sorted.length} 國`, `${sorted.length} ${sorted.length === 1 ? "partner" : "partners"}`);
    if (sorted.length > 0) {
      const top = sorted[0];
      document.getElementById("kpiTopVal").textContent =
        countryLabel(top.partner) + " (" + fmtNum(top.val) + ")";
      const share = fmtPct(top.val, activeTotal);
      const next = sorted[1];
      document.getElementById("kpiTopSub").textContent = t(`佔當年度總數 ${share}`, `${share} of the yearly total`) +
        (next ? t("・次要：", " · Next: ") + countryLabel(next.partner) + " (" + fmtNum(next.val) + ")" : "");
    } else {
      document.getElementById("kpiTopVal").textContent = t("暫無資料", "No data");
      document.getElementById("kpiTopSub").textContent = t("可調整年份或學生類別篩選", "Try a different year or student type");
    }

    // Bilateral Banner
    const banner = document.getElementById("bilateralBanner");
    const btnClear2 = document.getElementById("btnClearPartner2");
    if (state.focusedPartner && countries[state.focusedPartner]) {
      const pName = countryLabel(state.focusedPartner);
      const arrowTxt = isOut ? (cName + " → " + pName) : (pName + " → " + cName);
      document.getElementById("bilateralBannerText").textContent = t("🔍 雙邊焦點：", "🔍 Bilateral view: ") + arrowTxt;
      document.getElementById("btnSwitchToPartner").textContent = t(`改查「${pName}」`, `Switch to ${pName}`);
      banner.classList.add("visible");
      btnClear2.style.display = "inline-flex";
    } else {
      banner.classList.remove("visible");
      btnClear2.style.display = "none";
    }
  }

  // Render Interactive World Flow Map
  function renderMap(yearFlows) {
    if (!mapChart) {
      const mapEl = document.getElementById("worldMapChart");
      // Prevent mouse wheel from zooming map so wheel smoothly scrolls the page
      mapEl.addEventListener(
        "wheel",
        (e) => {
          e.stopImmediatePropagation();
        },
        { capture: true, passive: true }
      );
      mapChart = echarts.init(mapEl);
      mapChart.on("click", (params) => {
        let clickedIso = null;
        if (params.data && params.data.partnerIso) {
          clickedIso = params.data.partnerIso;
        } else if (params.name && mapNameToIso[params.name]) {
          clickedIso = mapNameToIso[params.name];
        }
        if (clickedIso && clickedIso !== state.country) {
          togglePartnerFocus(clickedIso);
        }
      });
    }

    const isDark = state.theme === "dark";
    const isOut = state.direction === "outbound";
    const mainC = countries[state.country];
    if (!mainC) return;
    const mainName = countryLabel(state.country);

    document.getElementById("mapCardTitle").textContent = isOut
      ? t(`🌍 ${mainName}學生赴世界各國留學流向地圖（${state.year}）`, `🌍 Study destinations for students from ${mainName} (${state.year})`)
      : t(`🌍 世界各國學生來${mainName}留學來源地圖（${state.year}）`, `🌍 Where international students in ${mainName} come from (${state.year})`);

    const validItems = yearFlows
      .map((f) => ({
        flow: f,
        partnerIso: getPartnerIso(f),
        val: getMetric(f, state.studentType)
      }))
      .filter((x) => x.val > 0 && countries[x.partnerIso])
      .sort((a, b) => b.val - a.val);

    const maxVal = validItems.length > 0 ? validItems[0].val : 100;

    // Choropleth data
    const mapPolyData = validItems.map((item) => {
      const pc = countries[item.partnerIso];
      return {
        name: pc.mapName,
        value: item.val,
        partnerIso: item.partnerIso,
        flow: item.flow
      };
    });

    // Top N Arcs
    const arcItems = validItems.slice(0, state.arcLimit);
    if (state.focusedPartner) {
      const hasFocus = arcItems.some((x) => x.partnerIso === state.focusedPartner);
      if (!hasFocus) {
        const found = validItems.find((x) => x.partnerIso === state.focusedPartner);
        if (found) arcItems.push(found);
      }
    }

    const degColor = isDark ? "#38bdf8" : "#0066ff";
    const nonDegColor = isDark ? "#f59e0b" : "#ff8a00";

    const linesData = arcItems.map((item) => {
      const pc = countries[item.partnerIso];
      const fromCoords = isOut ? mainC.coords : pc.coords;
      const toCoords = isOut ? pc.coords : mainC.coords;
      const totalBoth = item.flow.deg + item.flow.nonDeg;
      const hasRichNonDeg = totalBoth > 0 && item.flow.nonDeg / totalBoth >= 0.22;
      const isFocused = state.focusedPartner === item.partnerIso;
      const ratio = Math.log10(item.val + 1) / Math.log10(maxVal + 10);
      const width = isFocused ? 3.8 : Math.max(1.2, ratio * 4.5);

      return {
        fromName: isOut ? mainName : countryLabel(item.partnerIso),
        toName: isOut ? countryLabel(item.partnerIso) : mainName,
        coords: [fromCoords, toCoords],
        value: item.val,
        partnerIso: item.partnerIso,
        flow: item.flow,
        lineStyle: {
          width: width,
          color: isFocused ? "#059669" : (hasRichNonDeg ? nonDegColor : degColor),
          opacity: state.focusedPartner ? (isFocused ? 0.96 : 0.18) : (isDark ? 0.72 : 0.8),
          curveness: fromCoords[0] < toCoords[0] ? 0.22 : -0.22
        }
      };
    });

    // Scatter beacons
    const scatterData = validItems.slice(0, Math.max(45, state.arcLimit)).map((item) => {
      const pc = countries[item.partnerIso];
      const totalBoth = item.flow.deg + item.flow.nonDeg;
      const hasRichNonDeg = totalBoth > 0 && item.flow.nonDeg / totalBoth >= 0.22;
      const isFocused = state.focusedPartner === item.partnerIso;
      const ratio = Math.log10(item.val + 1) / Math.log10(maxVal + 10);

      return {
        name: countryLabel(item.partnerIso),
        value: [pc.coords[0], pc.coords[1], item.val],
        partnerIso: item.partnerIso,
        flow: item.flow,
        symbolSize: isFocused ? 18 : Math.max(6, Math.round(ratio * 19)),
        itemStyle: {
          color: isFocused ? "#059669" : (hasRichNonDeg ? nonDegColor : degColor),
          shadowBlur: 10,
          shadowColor: hasRichNonDeg ? "rgba(255,138,0,0.45)" : "rgba(0,102,255,0.45)"
        }
      };
    });

    const originPinData = [
      {
        name: mainName,
        value: [mainC.coords[0], mainC.coords[1], 0],
        partnerIso: mainC.iso3,
        symbolSize: 15,
        itemStyle: {
          color: "#f43f5e",
          borderColor: "#ffffff",
          borderWidth: 2
        }
      }
    ];

    // Keep current camera zoom/center if preserveMapRoam is true
    let cam = REGION_CAMERAS[state.mapZoomPreset] || REGION_CAMERAS.world;
    if (preserveMapRoam && mapChart.getOption() && mapChart.getOption().geo && mapChart.getOption().geo[0]) {
      const g0 = mapChart.getOption().geo[0];
      if (g0.center && g0.zoom) {
        cam = { center: g0.center, zoom: g0.zoom };
      }
    }

    const landColor = isDark ? "#162033" : "#ffffff";
    const borderColor = isDark ? "#283650" : "#b8d0eb";
    const hoverColor = isDark ? "#2b3f66" : "#d6e8ff";

    const option = {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "item",
        backgroundColor: isDark ? "rgba(15, 23, 42, 0.95)" : "rgba(255, 255, 255, 0.97)",
        borderColor: isDark ? "rgba(99, 102, 241, 0.45)" : "rgba(79, 70, 229, 0.3)",
        textStyle: { color: isDark ? "#f1f5f9" : "#0f172a", fontSize: 12 },
        formatter: (params) => {
          if (params.seriesId === "selected-country") {
            return "<strong>📍 " + escapeHtml(t(`${mainC.zh} (${mainC.en})`, mainName)) + "</strong><br/>" +
              t("目前查詢主體國家", "Selected country");
          }
          const flow = params.data && params.data.flow;
          if (!flow) {
            const iso = mapNameToIso[params.name];
            const name = iso ? countryLabel(iso) : params.name;
            return "<strong>" + escapeHtml(name) + "</strong><br/>" +
              t(`${state.year} 年無通報紀錄（點擊可鎖定查看歷年）`, `No records for ${state.year}. Select to view other years.`);
          }
          const tot = flow.deg + flow.nonDeg;
          let html =
            '<div style="min-width:210px;">' +
            '<div style="font-weight:800;font-size:13px;margin-bottom:4px;">' +
            escapeHtml(countryLabel(flow.o)) + " → " + escapeHtml(countryLabel(flow.d)) + " (" + flow.y + ")</div>" +
            '<div style="margin-bottom:4px;">' + t("總人數：", "Total students: ") + '<strong style="font-size:14px;">' + fmtNum(tot) + "</strong></div>" +
            '<div style="color:' + degColor + ';font-weight:600;">' + t("🎓 學位生：", "🎓 Degree: ") + fmtNum(flow.deg) + " (" + fmtPct(flow.deg, tot) + ")</div>" +
            '<div style="color:' + nonDegColor + ';font-weight:600;">' + t("🌏 非學位生：", "🌏 Non-degree: ") + fmtNum(flow.nonDeg) + " (" + fmtPct(flow.nonDeg, tot) + ")</div>";
          if (flow._carriedYear) {
            html += "<div>" + t(`沿用 ${flow._carriedYear} 年資料`, `Uses ${flow._carriedYear} data`) + "</div>";
          }
          if (flow.det) {
            html += '<div style="margin-top:5px;padding-top:4px;border-top:1px solid rgba(148,163,184,0.25);font-size:11px;color:#64748b;">' +
              t("明細：", "Details: ") + escapeHtml(detailLabel(flow.det)) + "</div>";
          }
          html += '<div style="margin-top:3px;font-size:11px;color:' + degColor + ';">' + t("資料來源：", "Source: ") +
            escapeHtml(sourceLabel(flow.src) || t("公開統計", "Public statistics")) + "</div></div>";
          return html;
        }
      },
      visualMap: {
        show: false,
        min: 0,
        max: Math.max(100, maxVal * 0.65),
        inRange: {
          color: isDark
            ? ["#1a2942", "#1e3a6e", "#2563eb", "#4f46e5"]
            : ["#e6f0ff", "#b3d4ff", "#4d94ff", "#0066ff"]
        },
        seriesIndex: [0]
      },
      geo: {
        map: "world",
        roam: "move",
        center: cam.center,
        zoom: cam.zoom,
        scaleLimit: { min: 1.0, max: 14 },
        itemStyle: {
          areaColor: landColor,
          borderColor: borderColor,
          borderWidth: 0.7
        },
        emphasis: {
          label: { show: false },
          itemStyle: { areaColor: hoverColor }
        },
        regions: [
          {
            name: mainC.mapName,
            itemStyle: {
              areaColor: isDark ? "rgba(244, 63, 94, 0.36)" : "rgba(244, 63, 94, 0.25)",
              borderColor: "#f43f5e",
              borderWidth: 1.4
            }
          }
        ]
      },
      series: [
        {
          name: t("各國人數分佈", "Student counts by country"),
          type: "map",
          geoIndex: 0,
          data: mapPolyData
        },
        {
          name: t("跨國流向弧線", "International student routes"),
          type: "lines",
          coordinateSystem: "geo",
          zlevel: 2,
          effect: {
            show: true,
            period: 4.5,
            trailLength: 0.25,
            symbol: "arrow",
            symbolSize: 5
          },
          lineStyle: {
            opacity: 0.7,
            curveness: 0.2
          },
          data: linesData
        },
        {
          name: t("留學節點", "Partner countries"),
          type: "effectScatter",
          coordinateSystem: "geo",
          zlevel: 3,
          rippleEffect: {
            brushType: "stroke",
            scale: 2.6
          },
          label: {
            show: true,
            position: "right",
            fontSize: 11,
            fontWeight: 700,
            color: isDark ? "#e2e8f0" : "#0b1f3a",
            textBorderColor: isDark ? "transparent" : "#ffffff",
            textBorderWidth: isDark ? 0 : 2.5,
            formatter: (p) => {
              // Show labels for top 10 or focused partner
              if (p.dataIndex < 10 || (p.data && p.data.partnerIso === state.focusedPartner)) {
                return p.name;
              }
              return "";
            }
          },
          data: scatterData
        },
        {
          id: "selected-country",
          name: t("主查詢國", "Selected country"),
          type: "scatter",
          coordinateSystem: "geo",
          zlevel: 4,
          symbol: "pin",
          label: {
            show: true,
            position: "top",
            formatter: () => mainName,
            fontWeight: 800,
            fontSize: 12,
            color: "#f43f5e"
          },
          data: originPinData
        }
      ]
    };

    mapChart.setOption(option, true);
  }

  // Render Partner Country Ranking List
  function renderRankingList(yearFlows, prevYearFlows) {
    const isOut = state.direction === "outbound";
    const cName = countryLabel(state.country);

    document.getElementById("rankCardTitle").textContent = isOut
      ? t(`📊 ${cName}學生前往各國排行（${state.year}）`, `📊 Top study destinations for ${cName} (${state.year})`)
      : t(`📊 來${cName}留學各來源國排行（${state.year}）`, `📊 Top student origins for ${cName} (${state.year})`);

    const prevMap = {};
    prevYearFlows.forEach((f) => {
      prevMap[getPartnerIso(f)] = getMetric(f, state.studentType);
    });

    let activeTotal = 0;
    yearFlows.forEach((f) => {
      activeTotal += getMetric(f, state.studentType);
    });

    const q = state.rankSearch.trim().toLowerCase();
    const rows = yearFlows
      .map((f) => {
        const pIso = getPartnerIso(f);
        const pc = countries[pIso] || { iso3: pIso, zh: pIso, en: pIso, region: "其他" };
        const val = getMetric(f, state.studentType);
        return { f, pIso, pc, val };
      })
      .filter((item) => {
        if (item.val <= 0) return false;
        if (state.regionFilter !== "ALL" && item.pc.region !== state.regionFilter) return false;
        if (q) {
          return matchesCountryQuery(item.pIso, item.pc, q);
        }
        return true;
      })
      .sort((a, b) => b.val - a.val);

    const maxRowVal = rows.length > 0 ? rows[0].val : 1;
    const container = document.getElementById("rankingList");
    container.innerHTML = "";

    if (rows.length === 0) {
      container.innerHTML =
        '<div style="padding:36px 16px;text-align:center;color:var(--text-secondary);font-size:0.86rem;">' +
        t("目前篩選條件下無相符的留學紀錄。<br/>您可切換年份（如 2024）或調整篩選條件。",
          "No student records match these filters.<br/>Try a different year (such as 2024) or change the filters.") + "</div>";
      return;
    }

    rows.forEach((item, idx) => {
      const div = document.createElement("div");
      const isSelected = state.focusedPartner === item.pIso;
      div.className = "rank-row" + (isSelected ? " selected" : "");

      const totBoth = item.f.deg + item.f.nonDeg;
      const barScale = (item.val / maxRowVal) * 100;
      const degWidth = state.studentType === "nonDegree"
        ? 0
        : (state.studentType === "degree" ? barScale : (totBoth > 0 ? (item.f.deg / totBoth) * barScale : 0));
      const nonDegWidth = state.studentType === "degree"
        ? 0
        : (state.studentType === "nonDegree" ? barScale : (totBoth > 0 ? (item.f.nonDeg / totBoth) * barScale : 0));

      const prevV = prevMap[item.pIso] || 0;
      let yoyHtml = "";
      if (prevV > 0 && !item.f._carriedYear) {
        const diff = item.val - prevV;
        const pct = ((diff / prevV) * 100).toFixed(1);
        yoyHtml = diff >= 0
          ? '<span class="delta-up">▲ +' + pct + "%</span>"
          : '<span class="delta-down">▼ ' + pct + "%</span>";
      }

      const shortSrc = sourceLabel(item.f.src).split(" (")[0];
      const detail = item.f.det ? escapeHtml(detailLabel(item.f.det)) : "";
      const secondaryName = t(item.pc.en, item.pIso);
      const fallbackBadge = item.f._carriedYear
        ? ' <span class="region-tag" style="color:var(--accent-nondegree);">' + t("沿用 ", "From ") + item.f._carriedYear + "</span>"
        : "";

      div.innerHTML =
        '<div class="rank-top">' +
          '<div class="rank-country">' +
            '<span class="rank-num">' + (idx + 1) + "</span>" +
            "<span>" + escapeHtml(countryLabel(item.pIso)) + ' <small style="color:var(--text-muted);font-weight:500;">' + escapeHtml(secondaryName) + "</small></span>" +
            '<span class="region-tag">' + escapeHtml(regionLabel(item.pc.region)) + "</span>" + fallbackBadge +
          "</div>" +
          '<div class="rank-count">' + fmtNum(item.val) + ' <small style="font-weight:500;font-size:0.74rem;color:var(--text-secondary);">(' + fmtPct(item.val, activeTotal) + ")</small></div>" +
        "</div>" +
        '<div class="rank-bar-track">' +
          '<div class="rank-bar-deg" style="width:' + degWidth.toFixed(1) + '%"></div>' +
          '<div class="rank-bar-nondeg" style="width:' + nonDegWidth.toFixed(1) + '%"></div>' +
        "</div>" +
        '<div class="rank-meta">' +
          '<span>' + t("🎓 學位: ", "🎓 Degree: ") + '<strong>' + fmtNum(item.f.deg) + '</strong> ・ ' +
            t("🌏 非學位: ", "🌏 Non-degree: ") + '<strong>' + fmtNum(item.f.nonDeg) + "</strong></span>" +
          '<span>' + yoyHtml + ' <span class="source-tag">' + escapeHtml(shortSrc) + "</span></span>" +
        "</div>" +
        (detail ? '<div class="rank-detail-note" title="' + detail + '">' + t("細項：", "Details: ") + detail + "</div>" : "");

      div.addEventListener("click", () => {
        togglePartnerFocus(item.pIso);
      });
      container.appendChild(div);
    });
  }

  // Render Historical Trend Charts (2016 - 2025)
  function renderTrendCharts(allCountryFlows) {
    if (!destTrendChart) {
      destTrendChart = echarts.init(document.getElementById("destTrendChart"));
    }
    if (!degreeChart) {
      degreeChart = echarts.init(document.getElementById("degreeStructureChart"));
    }

    const isDark = state.theme === "dark";
    const textColor = isDark ? "#cbd5e1" : "#334155";
    const gridBorder = isDark ? "rgba(148,163,184,0.13)" : "rgba(15,23,42,0.08)";
    const years = [];
    for (let y = state.minYear; y <= state.maxYear; y++) years.push(y);

    const isOut = state.direction === "outbound";
    const cName = countryLabel(state.country);

    // 1. Left Chart: Top 8 Partner Countries OR Continent Breakdown over Years
    const range = `${state.minYear}–${state.maxYear}`;
    const byRegion = state.trendMode === "region";
    const trendTitle = isOut
      ? t(byRegion ? `${cName}出國留學各洲別歷年分佈` : `${cName}歷年主要留學目的國趨勢`,
          byRegion ? `Outbound students from ${cName} by region` : `Top study destinations for ${cName} over time`)
      : t(byRegion ? `${cName}來境學生各洲別歷年分佈` : `${cName}歷年主要學生來源國趨勢`,
          byRegion ? `International students in ${cName} by region` : `Top student origins for ${cName} over time`);
    document.getElementById("trendLeftTitle").textContent = "📈 " + trendTitle + (byRegion ? "" : t(`（${range}）`, ` (${range})`));
    document.getElementById("trendLeftSub").textContent = byRegion
      ? t("比較各洲的歷年學生人數", "Compare annual student totals by region")
      : t("比較前 8 大主要流向國家之歷年消長軌跡", "Compare trends for the eight largest partner countries");

    let leftSeries = [];
    if (state.trendMode === "region") {
      const regions = ["亞洲", "北美洲", "歐洲", "大洋洲", "中南美洲", "非洲"];
      const regMatrix = {};
      regions.forEach((r) => {
        regMatrix[r] = {};
        years.forEach((y) => { regMatrix[r][y] = 0; });
      });
      allCountryFlows.forEach((f) => {
        const pIso = getPartnerIso(f);
        const reg = (countries[pIso] && countries[pIso].region) || "亞洲";
        if (regMatrix[reg] && regMatrix[reg][f.y] !== undefined) {
          regMatrix[reg][f.y] += getMetric(f, state.studentType);
        }
      });
      leftSeries = regions.map((reg, idx) => ({
        name: regionLabel(reg),
        type: "bar",
        stack: "regionTotal",
        emphasis: { focus: "series" },
        itemStyle: { color: CHART_PALETTE[idx % CHART_PALETTE.length] },
        data: years.map((y) => regMatrix[reg][y])
      }));
    } else {
      // Rank top 8 partners across all years (or prioritizing current year + cumulative)
      const partnerScores = {};
      const partnerYearVal = {};
      allCountryFlows.forEach((f) => {
        const pIso = getPartnerIso(f);
        if (state.regionFilter !== "ALL" && countries[pIso] && countries[pIso].region !== state.regionFilter) {
          return;
        }
        const v = getMetric(f, state.studentType);
        if (v <= 0) return;
        partnerScores[pIso] = (partnerScores[pIso] || 0) + v + (f.y === state.year ? v * 3 : 0);
        if (!partnerYearVal[pIso]) partnerYearVal[pIso] = {};
        partnerYearVal[pIso][f.y] = v;
      });

      const topPartners = Object.keys(partnerScores)
        .sort((a, b) => partnerScores[b] - partnerScores[a])
        .slice(0, 8);

      if (state.focusedPartner && partnerYearVal[state.focusedPartner] && !topPartners.includes(state.focusedPartner)) {
        topPartners.pop();
        topPartners.unshift(state.focusedPartner);
      }

      const isArea = state.trendMode === "area";
      leftSeries = topPartners.map((pIso, idx) => {
        const isFocus = state.focusedPartner === pIso;
        return {
          name: countryLabel(pIso),
          type: "line",
          smooth: 0.25,
          symbol: "circle",
          symbolSize: isFocus ? 9 : 6,
          stack: isArea ? "totalStack" : undefined,
          areaStyle: isArea ? { opacity: 0.28 } : undefined,
          lineStyle: {
            width: isFocus ? 4 : (state.focusedPartner ? 1.5 : 2.6),
            opacity: state.focusedPartner && !isFocus ? 0.35 : 1
          },
          itemStyle: { color: CHART_PALETTE[idx % CHART_PALETTE.length] },
          emphasis: { focus: "series" },
          data: years.map((y) => partnerYearVal[pIso][y] || null)
        };
      });
    }

    destTrendChart.setOption({
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        backgroundColor: isDark ? "rgba(15, 23, 42, 0.95)" : "rgba(255, 255, 255, 0.97)",
        borderColor: gridBorder,
        textStyle: { color: isDark ? "#f1f5f9" : "#0f172a", fontSize: 12 }
      },
      legend: {
        top: 2,
        textStyle: { color: textColor, fontSize: 11 },
        type: "scroll"
      },
      grid: { left: 56, right: 20, top: 38, bottom: 28 },
      xAxis: {
        type: "category",
        data: years.map(String),
        axisLabel: { color: textColor },
        axisLine: { lineStyle: { color: gridBorder } }
      },
      yAxis: {
        type: "value",
        axisLabel: {
          color: textColor,
          formatter: (v) => (v >= 1000 ? (v / 1000).toFixed(0) + "k" : v)
        },
        splitLine: { lineStyle: { color: gridBorder } }
      },
      series: leftSeries
    }, true);

    // 2. Right Chart: Degree vs Non-Degree Historical Structure (Overall OR Focused Bilateral)
    const targetFlows = state.focusedPartner
      ? allCountryFlows.filter((f) => getPartnerIso(f) === state.focusedPartner)
      : allCountryFlows;

    if (state.focusedPartner) {
      const pName = countryLabel(state.focusedPartner);
      const pairLabel = isOut ? (cName + " → " + pName) : (pName + " → " + cName);
      document.getElementById("trendRightTitle").textContent =
        t("🎓 雙邊歷年結構：", "🎓 Bilateral student trends: ") + pairLabel;
      document.getElementById("trendRightSub").textContent =
        t("移動滑鼠至長條圖可檢視該年度細分類明細與官方資料來源", "Hover over a bar to see that year's breakdown and source.");
    } else {
      document.getElementById("trendRightTitle").textContent =
        t(`🎓 ${cName}${isOut ? "出國留學" : "來境學生"}：歷年學位 vs 非學位結構`,
          `🎓 ${cName}: ${isOut ? "outbound" : "inbound"} degree and non-degree trends`);
      document.getElementById("trendRightSub").textContent =
        t("點擊地圖或右上排行任一國家，可切換檢視「單一國家雙邊歷年明細」", "Select a country on the map or in the ranking to see bilateral trends.");
    }

    const degByY = {};
    const nonDegByY = {};
    const detailByY = {};
    years.forEach((y) => {
      degByY[y] = 0;
      nonDegByY[y] = 0;
      detailByY[y] = [];
    });

    targetFlows.forEach((f) => {
      if (degByY[f.y] !== undefined) {
        degByY[f.y] += f.deg;
        nonDegByY[f.y] += f.nonDeg;
        if (state.focusedPartner && f.det) {
          detailByY[f.y].push(detailLabel(f.det) + " [" + sourceLabel(f.src).split(" (")[0] + "]");
        }
      }
    });

    const degArr = years.map((y) => degByY[y]);
    const nonDegArr = years.map((y) => nonDegByY[y]);
    const nonDegShareArr = years.map((y) => {
      const t = degByY[y] + nonDegByY[y];
      return t > 0 ? Number(((nonDegByY[y] / t) * 100).toFixed(1)) : 0;
    });

    degreeChart.setOption({
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: isDark ? "rgba(15, 23, 42, 0.95)" : "rgba(255, 255, 255, 0.97)",
        borderColor: gridBorder,
        textStyle: { color: isDark ? "#f1f5f9" : "#0f172a", fontSize: 12 },
        formatter: (params) => {
          const yr = Number(params[0].axisValue);
          const d = degByY[yr] || 0;
          const nd = nonDegByY[yr] || 0;
          const tot = d + nd;
          let html =
            "<strong>" + t(`${yr} 年`, yr) + "</strong><br/>" +
            t("總人數：", "Total students: ") + "<strong>" + fmtNum(tot) + "</strong><br/>" +
            '<span style="color:#38bdf8;">' + t("● 學位生：", "● Degree: ") + fmtNum(d) + " (" + fmtPct(d, tot) + ")</span><br/>" +
            '<span style="color:#f59e0b;">' + t("● 非學位生：", "● Non-degree: ") + fmtNum(nd) + " (" + fmtPct(nd, tot) + ")</span>";
          if (detailByY[yr] && detailByY[yr].length > 0) {
            html += '<div style="margin-top:5px;padding-top:4px;border-top:1px solid rgba(148,163,184,0.25);font-size:11px;color:#94a3b8;max-width:290px;white-space:normal;">' +
              detailByY[yr].map(escapeHtml).join("<br/>") + "</div>";
          }
          return html;
        }
      },
      legend: {
        top: 2,
        textStyle: { color: textColor, fontSize: 11 }
      },
      grid: { left: 54, right: 46, top: 38, bottom: 28 },
      xAxis: {
        type: "category",
        data: years.map(String),
        axisLabel: { color: textColor },
        axisLine: { lineStyle: { color: gridBorder } }
      },
      yAxis: [
        {
          type: "value",
          name: t("人數", "Students"),
          nameTextStyle: { color: textColor, fontSize: 11 },
          axisLabel: {
            color: textColor,
            formatter: (v) => (v >= 1000 ? (v / 1000).toFixed(0) + "k" : v)
          },
          splitLine: { lineStyle: { color: gridBorder } }
        },
        {
          type: "value",
          name: t("非學位%", "Non-degree %"),
          min: 0,
          max: 100,
          nameTextStyle: { color: textColor, fontSize: 11 },
          axisLabel: { color: textColor, formatter: "{value}%" },
          splitLine: { show: false }
        }
      ],
      series: [
        {
          name: t("學位生", "Degree students"),
          type: "bar",
          stack: "struct",
          barMaxWidth: 26,
          itemStyle: { color: isDark ? "#38bdf8" : "#0066ff", borderRadius: [0, 0, 0, 0] },
          data: degArr
        },
        {
          name: t("非學位生", "Non-degree students"),
          type: "bar",
          stack: "struct",
          barMaxWidth: 26,
          itemStyle: { color: isDark ? "#f59e0b" : "#ff8a00", borderRadius: [4, 4, 0, 0] },
          data: nonDegArr
        },
        {
          name: t("非學位生佔比 (%)", "Non-degree share (%)"),
          type: "line",
          yAxisIndex: 1,
          smooth: 0.25,
          symbol: "circle",
          symbolSize: 6,
          itemStyle: { color: "#10b981" },
          lineStyle: { width: 2, type: "dashed" },
          data: nonDegShareArr
        }
      ]
    }, true);
  }

  // Master Render
  function renderAll() {
    const allFlows = getActiveCountryFlows();
    let yearFlows = allFlows.filter((f) => f.y === state.year);
    const prevFlows = allFlows.filter((f) => f.y === state.year - 1);

    const carryWrap = document.getElementById("carryForwardWrap");
    if (carryWrap) {
      carryWrap.style.display = state.year === 2025 ? "inline-flex" : "none";
    }

    if (state.year === 2025 && state.carryForward2025) {
      const seenPartners = new Set(yearFlows.map((f) => getPartnerIso(f)));
      prevFlows.forEach((pf) => {
        const pIso = getPartnerIso(pf);
        if (!seenPartners.has(pIso)) {
          seenPartners.add(pIso);
          yearFlows.push(Object.assign({}, pf, { y: 2025, _carriedYear: 2024 }));
        }
      });
    }

    renderKPIs(yearFlows, prevFlows);
    renderMap(yearFlows);
    renderRankingList(yearFlows, prevFlows);
    renderTrendCharts(allFlows);
  }

  // Export Current Country Multi-Year CSV
  function exportCurrentQueryCsv() {
    const allFlows = getActiveCountryFlows()
      .slice()
      .sort((a, b) => b.y - a.y || (b.deg + b.nonDeg) - (a.deg + a.nonDeg));

    if (allFlows.length === 0) {
      alert(t("目前所選國家無可匯出之資料。", "There is no data to export for the selected country."));
      return;
    }

    const lines = [
      t("年份,來源國代碼,來源國名稱,目的國代碼,目的國名稱,目的洲別,學位生人數,非學位生人數,總人數,細分類說明,資料來源",
        "Year,Origin code,Origin country,Destination code,Destination country,Destination region,Degree students,Non-degree students,Total students,Details,Source")
    ];
    const quote = (value) => '"' + String(value).replace(/"/g, '""') + '"';
    const csvValue = (value) => /[",\r\n]/.test(value) ? quote(value) : value;

    allFlows.forEach((f) => {
      const region = countries[f.d]?.region || "";
      const tot = f.deg + f.nonDeg;
      lines.push([
        f.y,
        f.o,
        csvValue(countryLabel(f.o)),
        f.d,
        csvValue(countryLabel(f.d)),
        csvValue(regionLabel(region)),
        f.deg,
        f.nonDeg,
        tot,
        quote(detailLabel(f.det || "")),
        quote(sourceLabel(f.src))
      ].join(","));
    });

    const csvContent = "\uFEFF" + lines.join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const dirLabel = state.direction === "outbound" ? t("出國留學流向", "outbound") : t("來境學生來源", "inbound");
    a.href = url;
    a.download = `${countryLabel(state.country)}_${dirLabel}_${t("歷年統計明細", "student_mobility")}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Interface controls
  function bindEvents() {
    // Theme toggle
    document.getElementById("btnThemeToggle").addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", state.theme);
      syncThemeLabel();
      preserveMapRoam = true;
      renderAll();
    });

    // Direction toggle
    document.querySelectorAll("#directionToggle button").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#directionToggle button").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.direction = btn.getAttribute("data-dir");
        state.focusedPartner = null;
        preserveMapRoam = true;
        syncCountryPickerUI();
        renderAll();
      });
    });

    // Country Search Input & Dropdown
    const searchInput = document.getElementById("countrySearchInput");
    const dd = document.getElementById("countryDropdown");

    searchInput.addEventListener("focus", () => {
      searchInput.select();
      populateCountryDropdown("");
      dd.classList.add("open");
    });

    searchInput.addEventListener("input", () => {
      populateCountryDropdown(searchInput.value);
      dd.classList.add("open");
    });

    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const iso = resolveCountryIso(searchInput.value);
        if (iso && countries[iso]) {
          dd.classList.remove("open");
          searchInput.blur();
          selectMainCountry(iso);
        }
      } else if (e.key === "Escape") {
        dd.classList.remove("open");
        syncCountryPickerUI();
        searchInput.blur();
      }
    });

    searchInput.addEventListener("blur", () => {
      setTimeout(() => {
        dd.classList.remove("open");
        syncCountryPickerUI();
      }, 150);
    });

    // Student Type Toggle
    document.querySelectorAll("#studentTypeToggle button").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#studentTypeToggle button").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.studentType = btn.getAttribute("data-type");
        preserveMapRoam = true;
        renderAll();
      });
    });

    // Year Slider & Play Animation
    const yearSlider = document.getElementById("yearSlider");
    yearSlider.addEventListener("input", () => {
      state.year = parseInt(yearSlider.value, 10);
      preserveMapRoam = true;
      renderAll();
    });

    const playBtn = document.getElementById("btnPlayTimeline");
    playBtn.addEventListener("click", () => {
      if (state.playingTimer) {
        clearInterval(state.playingTimer);
        state.playingTimer = null;
        syncTimelineButton();
        return;
      }
      if (state.year >= state.maxYear) {
        state.year = state.minYear;
      }
      state.playingTimer = setInterval(() => {
        if (state.year < state.maxYear) {
          state.year++;
        } else {
          clearInterval(state.playingTimer);
          state.playingTimer = null;
          syncTimelineButton();
          return;
        }
        yearSlider.value = String(state.year);
        preserveMapRoam = true;
        renderAll();
      }, 1150);
      syncTimelineButton();
    });

    // Map Controls (Arc Limit & Camera Zoom Presets)
    document.getElementById("arcLimitSelect").addEventListener("change", (e) => {
      state.arcLimit = parseInt(e.target.value, 10);
      preserveMapRoam = true;
      renderMap(getActiveCountryFlows().filter((f) => f.y === state.year));
    });

    document.querySelectorAll("[data-zoom]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-zoom]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.mapZoomPreset = btn.getAttribute("data-zoom");
        preserveMapRoam = false;
        renderMap(getActiveCountryFlows().filter((f) => f.y === state.year));
      });
    });

    function adjustMapZoom(factor) {
      if (!mapChart) return;
      const opt = mapChart.getOption();
      if (!opt || !opt.geo || !opt.geo[0]) return;
      const curZoom = opt.geo[0].zoom || 1.18;
      const curCenter = opt.geo[0].center || [15, 18];
      const nextZoom = Math.min(14, Math.max(1.0, Number((curZoom * factor).toFixed(2))));
      mapChart.setOption({
        geo: [{ zoom: nextZoom, center: curCenter }]
      });
    }

    document.getElementById("btnMapZoomIn").addEventListener("click", () => adjustMapZoom(1.35));
    document.getElementById("btnMapZoomOut").addEventListener("click", () => adjustMapZoom(1 / 1.35));
    document.getElementById("btnMapZoomReset").addEventListener("click", () => {
      preserveMapRoam = false;
      renderMap(getActiveCountryFlows().filter((f) => f.y === state.year));
    });

    // Bilateral Focus Clear / Switch
    document.getElementById("btnClearPartner").addEventListener("click", () => {
      state.focusedPartner = null;
      preserveMapRoam = true;
      renderAll();
    });
    document.getElementById("btnClearPartner2").addEventListener("click", () => {
      state.focusedPartner = null;
      preserveMapRoam = true;
      renderAll();
    });
    document.getElementById("btnSwitchToPartner").addEventListener("click", () => {
      if (state.focusedPartner) {
        selectMainCountry(state.focusedPartner);
      }
    });

    // Ranking Search & Continent Filter
    document.getElementById("rankFilterInput").addEventListener("input", (e) => {
      state.rankSearch = e.target.value;
      preserveMapRoam = true;
      renderAll();
    });

    document.getElementById("regionFilterSelect").addEventListener("change", (e) => {
      state.regionFilter = e.target.value;
      preserveMapRoam = true;
      renderAll();
    });

    const carryCb = document.getElementById("carryForwardCheckbox");
    if (carryCb) {
      carryCb.addEventListener("change", (e) => {
        state.carryForward2025 = e.target.checked;
        preserveMapRoam = true;
        renderAll();
      });
    }

    // Trend Mode Toggle
    document.querySelectorAll("#trendModeButtons button").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#trendModeButtons button").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.trendMode = btn.getAttribute("data-tmode");
        renderTrendCharts(getActiveCountryFlows());
      });
    });

    // Export CSV
    document.getElementById("btnExportCsv").addEventListener("click", exportCurrentQueryCsv);

    // Existing browser-local data can still be reset.
    document.getElementById("btnResetCustomData").addEventListener("click", () => {
      state.customMode = null;
      state.customRows = [];
      try { localStorage.removeItem(STORAGE_KEY_CUSTOM); } catch (_) {}
      rebuildDataset();
      syncCountryPickerUI();
      renderAll();
    });

    // Responsive chart resize
    window.addEventListener("resize", () => {
      if (mapChart) mapChart.resize();
      if (destTrendChart) destTrendChart.resize();
      if (degreeChart) degreeChart.resize();
    });
  }

  // Initialization
  function init() {
    try {
      if (localStorage.getItem(STORAGE_KEY_LANGUAGE) === "en") state.language = "en";
    } catch (_) {}
    try {
      const saved = localStorage.getItem(STORAGE_KEY_CUSTOM);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && Array.isArray(parsed.rows) && parsed.rows.length > 0) {
          state.customMode = parsed.mode || "merge";
          state.customRows = parsed.rows;
        }
      }
    } catch (_) {}

    rebuildDataset();
    bindLanguage();
    bindEvents();
    syncCountryPickerUI();
    renderAll();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
