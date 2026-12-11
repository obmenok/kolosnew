(function () {
  "use strict";

  var API = "https://api.kolospay.ru";
  var PLOT_KEY = "kolosnew-plot-v1";
  var NEWS_SEEN_KEY = "kolos-news-seen-id";
  var PIN_DISMISS_KEY = "kolos-pin-dismissed";
  var GOOGLE_MAP_URL = "https://www.google.com/maps/d/embed?mid=1Va23cJVcImyNFZfrASGqnYF-aqVdHzQ&ehbc=2E312F&noprof=1";
  var YANDEX_MAP_URL = "https://yandex.ru/map-widget/v1/?um=constructor%3A8c78e07a751d5a9e657860e397d28e92a92ff8ebc0fb8a8ba7be72ea7417b931&source=constructor";
  var FINANCE_SHEET_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vRkCRrOHBX2PvV2eAFaCvhRVxOJb7wPS50hK6XIDBlux0_NDQTrmzI4Z22r5yKpMncHvRF9qipVDnAe/pubhtml?gid=742271121&single=true&widget=true&headers=false";

  var DEFAULT_DETAILS = {
    recipient: "Некоммерческое садоводческое товарищество «Колос-1»",
    inn: "4346026874",
    kpp: "434501001",
    bank: "АО КБ «ХЛЫНОВ», г. Киров",
    bik: "043304711",
    account: "40703810400130000655",
    corr_account: "30101810100000000711"
  };

  var STATIC_PLOTS = window.PLOTS || [];
  var STATIC_BY_NO = {};
  STATIC_PLOTS.forEach(function (p) { STATIC_BY_NO[String(p.number)] = p; });

  var state = {
    tab: "home",
    paySub: "fee",       // fee | electricity | target
    mapSub: "scheme",    // scheme | yandex | google
    infoSub: "news",     // news | docs | about
    plotNo: "",
    site: null,
    siteErr: null,
    plotCache: {},
    plotLoading: false,
    plotErr: null,
    feeMode: "all",      // all | pick | advance
    pickedYears: {},
    qr: null,            // { amountKop, purpose, title, detail }
    bankYear: 0,
    bankCache: {},
    bankLoading: false,
    bankErr: null,
    bankMode: "cats",    // cats | months | ops
    bankOpFilter: "all", // all | exp | inc
    bankQ: "",
    bankLimit: 30,
    bankOpen: null,
    newsExpanded: {}
  };

  try {
    var saved = localStorage.getItem(PLOT_KEY);
    if (saved && STATIC_BY_NO[saved]) state.plotNo = saved;
  } catch (e) {}

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c];
    });
  };
  var NEWS_TAG_STYLE = {
    "Собрание": "background:#ede9fe;color:#5b21b6",
    "Электричество": "background:#fef3c7;color:#92400e",
    "Взносы": "background:#dcfce7;color:#166534",
    "Дороги": "background:#e0f2fe;color:#075985",
    "Работы": "background:#ffedd5;color:#9a3412",
    "Документы": "background:#f1f5f9;color:#334155"
  };
  var NEWS_CUSTOM_PALETTE = [
    "background:#e6f4ec;color:#1b5e3c",
    "background:#e0e7ff;color:#3730a3",
    "background:#fce7f3;color:#9d174d",
    "background:#ccfbf1;color:#115e59",
    "background:#f3e8ff;color:#6b21a8",
    "background:#ecfccb;color:#3f6212",
    "background:#ffe4e6;color:#9f1239",
    "background:#cffafe;color:#155e75"
  ];
  function newsTagChip(tag) {
    if (!tag) return "";
    var st = NEWS_TAG_STYLE[tag];
    if (!st) {
      var s = String(tag).trim().toLowerCase(), h = 5381;
      for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
      st = NEWS_CUSTOM_PALETTE[Math.abs(h) % NEWS_CUSTOM_PALETTE.length];
    }
    return '<span class="tag-chip" style="' + st + '">' + esc(tag) + "</span>";
  }
  function fmtNewsInline(line) {
    var safe = esc(line || ""), links = [];
    safe = safe.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, function (_, lbl, url) {
      var i = links.length;
      links.push('<a href="' + url + '" target="_blank" rel="noopener">' + lbl.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>") + "</a>");
      return "\x00L" + i + "\x00";
    });
    safe = safe.replace(/(https?:\/\/[^\s<>"']+)/g, function (url) {
      var trail = "";
      while (/[.,;:!?)}\]]$/.test(url)) { trail = url.slice(-1) + trail; url = url.slice(0, -1); }
      var i = links.length;
      links.push('<a href="' + url + '" target="_blank" rel="noopener">' + url + "</a>");
      return "\x00L" + i + "\x00" + trail;
    });
    safe = safe.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    return safe.replace(/\x00L(\d+)\x00/g, function (_, n) { return links[Number(n)] || ""; });
  }
  function fmtNewsBody(text) {
    var raw = String(text || "").replace(/\r\n?/g, "\n").trim();
    if (!raw) return "";
    var blocks = raw.split(/\n{2,}/), out = [];
    blocks.forEach(function (blk) {
      var lines = blk.split("\n"), pBuf = [], ulBuf = [];
      function flushP() { if (pBuf.length) { out.push("<p>" + pBuf.map(fmtNewsInline).join("<br>") + "</p>"); pBuf = []; } }
      function flushUl() { if (ulBuf.length) { out.push("<ul>" + ulBuf.map(function (x) { return "<li>" + fmtNewsInline(x) + "</li>"; }).join("") + "</ul>"); ulBuf = []; } }
      lines.forEach(function (ln) {
        var m = ln.match(/^\s*[-•*]\s+(.+)$/);
        if (m) { flushP(); ulBuf.push(m[1]); }
        else { flushUl(); pBuf.push(ln); }
      });
      flushP(); flushUl();
    });
    return out.join("");
  }
  function latestNewsId() {
    var anns = (state.site && state.site.announcements) || [];
    var mx = 0;
    anns.forEach(function (a) { if (a.id > mx) mx = a.id; });
    return mx;
  }
  function getSeenNewsId() {
    try { return Number(localStorage.getItem(NEWS_SEEN_KEY)) || 0; } catch (e) { return 0; }
  }
  function markNewsSeen() {
    var mx = latestNewsId();
    if (mx > 0) {
      try { localStorage.setItem(NEWS_SEEN_KEY, String(mx)); } catch (e) {}
    }
    updateNewsDot();
  }
  function updateNewsDot() {
    var hasNew = latestNewsId() > getSeenNewsId();
    document.querySelectorAll('#navTop button[data-tab="info"], #navBot button[data-tab="info"]').forEach(function (b) {
      b.classList.toggle("has-dot", hasNew);
    });
  }
  function getDismissedPins() {
    try { return JSON.parse(localStorage.getItem(PIN_DISMISS_KEY) || "{}") || {}; } catch (e) { return {}; }
  }
  function dismissPin(id) {
    var map = getDismissedPins();
    map[String(id)] = true;
    try { localStorage.setItem(PIN_DISMISS_KEY, JSON.stringify(map)); } catch (e) {}
  }
  function pinBannerHtml() {
    var anns = (state.site && state.site.announcements) || [];
    var dis = getDismissedPins();
    var pin = null;
    for (var i = 0; i < anns.length; i++) {
      if (anns[i].pinned && !dis[String(anns[i].id)]) { pin = anns[i]; break; }
    }
    if (!pin) return "";
    return '<div class="pin-banner">' +
      '<button type="button" class="pin-banner-go" id="openPinNews" data-id="' + pin.id + '">' +
        '<span class="chip warn">Важно</span>' +
        '<span class="pin-banner-t">' + esc(pin.title) + "</span>" +
        '<span class="small" style="white-space:nowrap">→</span>' +
      "</button>" +
      '<button type="button" class="pin-banner-x" id="dismissPinBtn" data-id="' + pin.id + '" title="Скрыть напоминание" aria-label="Скрыть">×</button>' +
    "</div>";
  }
  var rub = function (kop) {
    var v = Math.round(kop || 0) / 100;
    return v.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₽";
  };
  var rub0 = function (kop) {
    var r = Math.round(kop || 0);
    var v = r / 100;
    return v.toLocaleString("ru-RU", {
      minimumFractionDigits: r % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    }) + " ₽";
  };
  var ruDate = function (iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
    return m ? (m[3] + "." + m[2] + "." + m[1]) : (iso || "");
  };
  var fmtSize = function (b) {
    if (!b) return "";
    return b < 1024 ? b + " Б" : (b < 1048576 ? Math.round(b / 1024) + " КБ" : (b / 1048576).toFixed(1) + " МБ");
  };
  var MONTHS_GEN = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];
  var fmtMmdd = function (mmdd) {
    var m = /^(\d{2})-(\d{2})$/.exec(mmdd || "06-01");
    return m ? (Number(m[2]) + " " + MONTHS_GEN[Number(m[1]) - 1]) : "1 июня";
  };

  var toastTimer;
  function showToast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3200);
  }

  function copyText(txt, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { showToast(okMsg || "Скопировано"); })
        .catch(function () { showToast("Не удалось скопировать"); });
    } else {
      showToast("Копирование не поддерживается браузером");
    }
  }

  // ---------- QR (ГОСТ Р 56042-2014 ST00012, UTF-8 Byte) ----------
  function getPayDetails() {
    return (state.site && state.site.payment_details) || DEFAULT_DETAILS;
  }
  function buildSt00012(amountKop, purpose) {
    var d = getPayDetails();
    return [
      "ST00012",
      "Name=" + d.recipient,
      "PersonalAcc=" + d.account,
      "BankName=" + d.bank,
      "BIC=" + d.bik,
      "CorrespAcc=" + d.corr_account,
      "PayeeINN=" + d.inn,
      "KPP=" + d.kpp,
      "Sum=" + Math.round(amountKop),
      "Purpose=" + String(purpose || "").slice(0, 210)
    ].join("|");
  }
  function qrDataUri(text) {
    qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
    var qr = qrcode(0, "L");
    qr.addData(text, "Byte");
    qr.make();
    var n = qr.getModuleCount(), cell = 5, border = 3, size = (n + 2 * border) * cell;
    var c = document.createElement("canvas");
    c.width = c.height = size;
    var g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, size, size);
    g.fillStyle = "#000000";
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        if (qr.isDark(y, x)) g.fillRect((x + border) * cell, (y + border) * cell, cell, cell);
      }
    }
    return c.toDataURL("image/png");
  }

  // ---------- Загрузка данных с api.kolospay.ru ----------
  function loadSite() {
    return fetch(API + "/public/site").then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.error || "Ошибка загрузки");
      state.site = j;
      state.siteErr = null;
      if (state.tab === "info" && state.infoSub === "news") markNewsSeen();
      else updateNewsDot();
      render();
    }).catch(function (e) {
      state.siteErr = "Не удалось загрузить свежие данные СНТ. Показаны базовые реквизиты.";
      render();
    });
  }

  function loadBank(year) {
    var yr = Number(year) || state.bankYear || 0;
    if (yr && state.bankCache[yr]) {
      state.bankYear = yr;
      state.bankErr = null;
      render();
      return;
    }
    state.bankLoading = true;
    state.bankErr = null;
    render();
    var q = yr ? ("?year=" + encodeURIComponent(yr)) : "";
    fetch(API + "/public/bank" + q)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        state.bankLoading = false;
        if (!j.ok) throw new Error(j.error || "Ошибка загрузки");
        state.bankYear = j.year;
        state.bankCache[j.year] = j;
        state.bankErr = null;
        render();
      })
      .catch(function () {
        state.bankLoading = false;
        state.bankErr = "Не удалось загрузить движение по расчётному счёту.";
        render();
      });
  }

  function selectPlot(no) {
    no = String(no || "").trim();
    state.plotNo = STATIC_BY_NO[no] ? no : "";
    state.qr = null;
    state.feeMode = "all";
    state.pickedYears = {};
    try {
      if (state.plotNo) localStorage.setItem(PLOT_KEY, state.plotNo);
      else localStorage.removeItem(PLOT_KEY);
    } catch (e) {}
    if (!state.plotNo) { render(); return; }
    if (state.plotCache[state.plotNo]) { render(); return; }
    state.plotLoading = true;
    state.plotErr = null;
    render();
    fetch(API + "/public/plot?n=" + encodeURIComponent(state.plotNo))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        state.plotLoading = false;
        if (!j.ok) throw new Error(j.error || "Участок не найден");
        state.plotCache[state.plotNo] = j;
        state.plotErr = null;
        render();
      })
      .catch(function (e) {
        state.plotLoading = false;
        state.plotErr = "Не удалось загрузить данные по участку № " + state.plotNo + ". Попробуйте обновить позже.";
        render();
      });
  }

  function plotPickerHtml() {
    var opts = '<option value="">— выберите участок —</option>' + STATIC_PLOTS.map(function (p) {
      return '<option value="' + p.number + '"' + (String(p.number) === state.plotNo ? " selected" : "") + '>Участок № ' + p.number + "</option>";
    }).join("");
    return '<div class="card"><div class="picker">' +
      '<label for="plotSel">Номер участка:</label>' +
      '<select id="plotSel" class="field">' + opts + "</select>" +
      (state.plotNo ? '<button type="button" class="btn sm" id="plotReload">Обновить</button>' : "") +
    "</div></div>";
  }

  // ---------- Вкладка 1: Мой участок ----------
  function renderHome() {
    var h = plotPickerHtml();
    var pData = state.plotNo ? state.plotCache[state.plotNo] : null;
    var pStatic = state.plotNo ? STATIC_BY_NO[state.plotNo] : null;

    if (state.plotNo) {
      if (state.plotLoading) {
        h += '<div class="card"><div class="mut">Загружаю актуальные данные по участку № ' + esc(state.plotNo) + '…</div></div>';
      } else if (state.plotErr) {
        h += '<div class="card"><div style="color:var(--bad)">' + esc(state.plotErr) + '</div></div>';
      } else if (pData) {
        var pl = pData.plot;
        var totDebt = pData.total_debt_kop || 0;
        var penKop = (pData.penalties && pData.penalties.charter_active && pData.penalties.membership !== "individual") ? (pData.penalties.total_accrued_kop || 0) : 0;

        if (totDebt > 0) {
          h += '<div class="status-box bad"><div>' +
            '<div class="small" style="color:var(--bad);font-weight:600">Задолженность по участку № ' + pl.plot_no + "</div>" +
            '<div class="big-num bad">' + rub(totDebt) + "</div>" +
            (penKop > 0 ? '<div class="small" style="margin-top:4px;color:var(--bad)">+ уставные пени на сегодня: <b>' + rub(penKop) + "</b></div>" : "") +
            (pData.advance_kop > 0 ? '<div class="small" style="margin-top:4px">Есть незачтённый аванс: <b>' + rub0(pData.advance_kop) + "</b></div>" : "") +
            "</div><div class=\"row-btns\"><button type=\"button\" class=\"btn pri\" id=\"goPayDebt\">Оплатить по QR</button></div></div>";
        } else {
          h += '<div class="status-box ok"><div>' +
            '<div class="small" style="color:var(--ok);font-weight:600">Участок № ' + pl.plot_no + "</div>" +
            '<div class="big-num ok">Задолженности нет</div>' +
            (pData.advance_kop > 0 ? '<div class="small" style="margin-top:4px">Аванс / переплата: <b>' + rub0(pData.advance_kop) + "</b></div>" : "") +
            "</div><div class=\"row-btns\"><button type=\"button\" class=\"btn\" id=\"goPayAny\">Сформировать QR</button></div></div>";
        }

        h += pinBannerHtml();

        // Открытые начисления по годам + целевые сборы
        if (pData.open_fees.length || pData.open_targets.length || pData.open_other.length) {
          h += '<div class="card"><div class="card-h"><h3>Неоплаченные начисления</h3></div><div class="tbl-wrap"><table class="tbl"><tr><th>Начисление</th><th>Срок</th><th class="r">Остаток</th><th></th></tr>';
          pData.open_fees.forEach(function (f) {
            h += "<tr><td>Членский взнос за " + f.year + " г." + (f.paid_kop > 0 ? '<div class="small">оплачено ' + rub0(f.paid_kop) + " из " + rub0(f.amount_kop) + "</div>" : "") + "</td><td>" + (f.due_date ? "до " + ruDate(f.due_date) : "—") + '</td><td class="r" style="color:var(--bad);font-weight:600">' + rub(f.debt_kop) + '</td><td class="r"><button type="button" class="btn sm qPayFee">Оплатить</button></td></tr>';
          });
          pData.open_targets.forEach(function (t, idx) {
            h += "<tr><td>Целевой сбор: <b>" + esc(t.project_name) + "</b>" + (t.voluntary ? ' <span class="chip">добровольный</span>' : "") + "</td><td>" + (t.due_date ? "до " + ruDate(t.due_date) : "—") + '</td><td class="r" style="color:var(--bad);font-weight:600">' + rub(t.debt_kop) + '</td><td class="r"><button type="button" class="btn sm pri qPayTgt" data-i="' + idx + '">QR</button></td></tr>';
          });
          pData.open_other.forEach(function (o) {
            var lbl = o.kind === "electricity" ? ("Электроэнергия (" + o.year + (o.month ? "-" + ("0" + o.month).slice(-2) : "") + ")") : (o.kind === "penalty" ? "Пени (" + o.year + ")" : "Прочее (" + o.year + ")");
            h += "<tr><td>" + esc(lbl) + "</td><td>" + (o.due_date ? "до " + ruDate(o.due_date) : "—") + '</td><td class="r" style="color:var(--bad);font-weight:600">' + rub(o.debt_kop) + "</td><td></td></tr>";
          });
          h += "</table></div></div>";
        }

        // Электричество и показания
        h += '<div class="card"><div class="card-h"><h3>Электроэнергия</h3>' +
          (!pl.city ? '<button type="button" class="btn sm" id="goPayEl">Калькулятор и QR</button>' : "") + '</div><div class="kv">';
        if (pl.city) {
          h += '<div class="k">Подключение</div><div class="v">Напрямую от города (оплата по прямому договору)</div>';
        } else {
          h += '<div class="k">Последнее оплаченное</div><div class="v num">' + (pData.reading ? ('<b>' + pData.reading.v + " кВт·ч</b> от " + ruDate(pData.reading.d)) : "нет данных") + "</div>";
          if (pData.verified) {
            h += '<div class="k">Подтверждено фото</div><div class="v num">' + esc(pData.verified.v) + " кВт·ч от " + ruDate(pData.verified.d) + "</div>";
          }
          if (pl.meterOn) {
            h += '<div class="k">Счётчик</div><div class="v">Общий счётчик установлен на участке № ' + pl.meterOn + "</div>";
          } else if (pl.meterWith && pl.meterWith.length) {
            h += '<div class="k">Общий счётчик</div><div class="v">Совместно с участком № ' + pl.meterWith.join(", № ") + "</div>";
          }
          var elRate = (state.site && state.site.rates && state.site.rates.electricity_tariff) || 5.5;
          h += '<div class="k">Действующий тариф</div><div class="v num">' + String(elRate).replace(".", ",") + " ₽ / кВт·ч</div>";
        }
        h += "</div></div>";

        // Последние оплаты
        h += '<div class="card"><div class="card-h"><h3>Последние оплаты</h3>' +
          (pData.updated ? '<span class="small">данные на ' + ruDate(pData.updated) + "</span>" : "") + "</div>";
        if (pData.payments && pData.payments.length) {
          h += '<div class="tbl-wrap"><table class="tbl"><tr><th>Дата</th><th>Назначение</th><th class="r">Сумма</th></tr>' +
            pData.payments.map(function (x) {
              return '<tr><td class="num" style="white-space:nowrap">' + ruDate(x.d) + "</td><td><div>" + esc(x.c) + "</div>" +
                (x.info ? '<div class="small num">' + esc(x.info) + "</div>" : "") +
                '</td><td class="r" style="color:var(--ok);font-weight:600;white-space:nowrap">' + rub(x.a_kop) + "</td></tr>";
            }).join("") + "</table></div>";
        } else {
          h += '<div class="mut">Оплат в базе пока нет.</div>';
        }
        h += "</div>";

        // Сведения об участке, электроснабжение, Росреестр (права) и план участка
        var feeRate = (state.site && state.site.rates && state.site.rates.fee_per_m2) || 5;
        var powerText = pl.city
          ? "напрямую от городских сетей"
          : ({ kolos1: "от сети СНТ «Колос-1»", city: "напрямую от городских сетей", unknown: "уточняется" }[pl.power_source] || "уточняется");
        var elecNote = {
          1: "нет подключения",
          2: "подключён, счётчик в границах, не используется",
          3: "подключён, счётчик в границах, используется",
          4: "подключён, счётчик вынесен, не используется",
          5: "подключён, счётчик вынесен, используется"
        }[pl.electrification];
        if (elecNote && !pl.city) powerText += " (" + elecNote + ")";

        var rightsHtml = "";
        if (pStatic) {
          if (pStatic.rights == null) {
            rightsHtml = '<span class="mut">данные отсутствуют</span>';
          } else {
            var rList = pStatic.rights.filter(function (r) { return r.kind === "right"; });
            var eList = pStatic.rights.filter(function (r) { return r.kind === "encumbrance"; });
            if (!rList.length && !eList.length) {
              rightsHtml = '<span class="mut">записи о правах отсутствуют</span>';
            } else {
              rightsHtml = rList.length
                ? rList.map(function (r) {
                    return '<div>' + esc(r.type) + ' <span class="small num">№ ' + esc(r.number) + " от " + esc(r.date) + "</span></div>";
                  }).join("")
                : '<span class="mut">отсутствуют</span>';
            }
          }
        }
        var encList = (pStatic && Array.isArray(pStatic.rights))
          ? pStatic.rights.filter(function (r) { return r.kind === "encumbrance"; })
          : [];

        h += '<div class="card"><div class="card-h"><h3>Сведения об участке № ' + pl.plot_no + "</h3></div><div class=\"kv\">" +
          '<div class="k">Кадастровый №</div><div class="v num">' + esc(pl.cadastral || (pStatic && pStatic.cadastral) || "—") + "</div>" +
          '<div class="k">Площадь</div><div class="v num">' + pl.area + " м²</div>" +
          (pl.street1 ? '<div class="k">Улица</div><div class="v">' + esc(pl.street1) + (pl.street2 ? " / " + esc(pl.street2) : "") + "</div>" : "") +
          '<div class="k">Годовой взнос (' + feeRate + ' ₽/м²)</div><div class="v num">' + rub0(Math.round(pl.area * feeRate * 100)) + "</div>" +
          '<div class="k">Электроснабжение</div><div class="v">' + esc(powerText) + "</div>" +
          (pStatic && pStatic.cadastral_cost ? '<div class="k">Кадастровая стоимость</div><div class="v num">' + rub(Math.round(pStatic.cadastral_cost * 100)) + (pStatic.cost_date ? ' <span class="small">(на ' + esc(pStatic.cost_date) + ")</span>" : "") + "</div>" : "") +
          (pStatic && pStatic.address ? '<div class="k">Адрес (Росреестр)</div><div class="v">' + esc(pStatic.address) + "</div>" : "") +
          (pStatic && pStatic.use ? '<div class="k">Вид использования</div><div class="v">' + esc(pStatic.use) + "</div>" : "") +
          (rightsHtml ? '<div class="k">Сведения о правах</div><div class="v">' + rightsHtml + "</div>" : "") +
          (encList.length ? '<div class="k">Ограничения</div><div class="v">' + encList.map(function (r) {
            return '<div style="color:var(--warn)">' + esc(r.type) + ' <span class="small num">№ ' + esc(r.number) + " от " + esc(r.date) + "</span></div>";
          }).join("") + "</div>" : "") +
          "</div>";
        if (pStatic && pStatic.image) {
          var imgSrc = "static/img/plots/" + encodeURIComponent(pStatic.image);
          h += '<div style="margin-top:14px"><div class="small" style="margin-bottom:6px">План участка (нажмите, чтобы увеличить)</div>' +
            '<img src="' + imgSrc + '" alt="План участка № ' + pl.plot_no + '" class="plan-img" id="plotPlanImg"></div>';
        }
        h += "</div>";
      }
    } else {
      h += '<div class="card"><div class="card-h"><h3>Выберите номер своего участка</h3></div>' +
        '<div class="mut">После выбора вы увидите актуальные взносы и целевые сборы, последние оплаты, показания электросчётчика, план участка и сможете в один клик сформировать QR-код для оплаты. Номер сохранится в браузере.</div></div>';
      h += pinBannerHtml();
    }

    if (state.siteErr) h += '<div class="small" style="color:var(--warn);margin-top:8px">' + esc(state.siteErr) + "</div>";
    return h;
  }

  // ---------- Вкладка 2: Оплата (QR) ----------
  function renderPay() {
    var h = plotPickerHtml();
    if (!state.plotNo) {
      return h + '<div class="card"><div class="mut">Выберите номер участка выше, чтобы сформировать платёжный QR-код.</div></div>';
    }
    var pData = state.plotCache[state.plotNo];
    var pStatic = STATIC_BY_NO[state.plotNo];
    if (state.plotLoading) return h + '<div class="card"><div class="mut">Загружаю данные по участку…</div></div>';
    if (!pData) return h + '<div class="card"><div class="mut">' + esc(state.plotErr || "Нет данных по участку.") + "</div></div>";

    var tgtCnt = (pData.open_targets || []).length;
    h += '<div style="margin-bottom:14px"><div class="seg">' +
      '<button type="button" class="paySubBtn' + (state.paySub === "fee" ? " on" : "") + '" data-s="fee">Членский взнос</button>' +
      '<button type="button" class="paySubBtn' + (state.paySub === "electricity" ? " on" : "") + '" data-s="electricity">Электроэнергия</button>' +
      '<button type="button" class="paySubBtn' + (state.paySub === "target" ? " on" : "") + '" data-s="target">Целевые сборы' + (tgtCnt ? ' <span class="badge">' + tgtCnt + "</span>" : "") + "</button>" +
    "</div></div>";

    var rates = (state.site && state.site.rates) || { fee_per_m2: 5, electricity_tariff: 5.5, fee_due_mmdd: "06-01" };
    var pl = pData.plot;
    var curYr = new Date().getFullYear();
    var nextYr = new Date().getMonth() >= 10 ? curYr + 1 : curYr;

    if (state.paySub === "fee") {
      var fees = pData.open_fees || [];
      h += '<div class="card"><div class="card-h"><h3>Оплата членских взносов · участок № ' + pl.plot_no + "</h3></div>";
      if (fees.length > 0) {
        var totalFeeDebt = fees.reduce(function (s, f) { return s + f.debt_kop; }, 0);
        var yrsStr = fees.map(function (f) { return f.year; }).join(", ");
        if (fees.length === 1) {
          var f0 = fees[0];
          h += '<div class="mut" style="margin-bottom:12px">Открытый взнос за <b>' + f0.year + " г.</b>" + (f0.due_date ? " (срок до " + ruDate(f0.due_date) + ")" : "") + ': к оплате <b>' + rub(f0.debt_kop) + "</b>.</div>" +
            '<div class="row-btns"><button type="button" class="btn pri" id="mkFeeOne">Сформировать QR на ' + rub(f0.debt_kop) + "</button></div>";
        } else {
          h += '<div class="mut" style="margin-bottom:10px">Есть задолженность за несколько лет (' + yrsStr + '). Можно оплатить всё сразу либо отдельными годами, начиная с самого старого.</div>';
          h += '<div class="seg" style="margin-bottom:12px">' +
            '<button type="button" class="feeModeBtn' + (state.feeMode === "all" ? " on" : "") + '" data-m="all">Оплатить весь долг (' + rub0(totalFeeDebt) + ')</button>' +
            '<button type="button" class="feeModeBtn' + (state.feeMode === "pick" ? " on" : "") + '" data-m="pick">Выбрать годы по порядку</button>' +
          "</div>";
          if (state.feeMode === "all") {
            h += '<div class="small" style="margin-bottom:10px">Будут оплачены годы: <b>' + yrsStr + "</b> · итого <b>" + rub(totalFeeDebt) + "</b></div>" +
              '<button type="button" class="btn pri" id="mkFeeAll">Сформировать QR на ' + rub(totalFeeDebt) + "</button>";
          } else {
            // Выбор строго начиная со старого года (подряд)
            var selCount = 0;
            fees.forEach(function (f) { if (state.pickedYears[f.year]) selCount++; });
            if (selCount === 0) state.pickedYears[fees[0].year] = true;
            var selList = [], selSum = 0;
            fees.forEach(function (f, idx) {
              var checked = !!state.pickedYears[f.year];
              var prevChecked = idx === 0 || !!state.pickedYears[fees[idx - 1].year];
              var nextChecked = idx + 1 < fees.length && !!state.pickedYears[fees[idx + 1].year];
              var disabled = (!checked && !prevChecked) || (checked && nextChecked);
              if (checked) { selList.push(f); selSum += f.debt_kop; }
              h += '<label class="yr-opt' + (checked ? " sel" : "") + (disabled ? " dis" : "") + '">' +
                '<span style="display:flex;align-items:center;gap:10px"><input type="checkbox" class="feeYrCb" data-y="' + f.year + '"' + (checked ? " checked" : "") + (disabled ? " disabled" : "") + '>' +
                '<span><b>' + f.year + " год</b>" + (f.paid_kop > 0 ? ' <span class="small">(остаток)</span>' : "") + "</span></span>" +
                '<b class="num">' + rub(f.debt_kop) + "</b></label>";
            });
            h += '<div class="row-btns" style="margin-top:10px"><button type="button" class="btn pri" id="mkFeePick"' + (selSum > 0 ? "" : " disabled") + '>Сформировать QR на ' + rub(selSum) + "</button></div>";
          }
        }
        // Если есть уставные пени — отдельная кнопка
        if (pData.penalties && pData.penalties.charter_active && pData.penalties.membership !== "individual" && pData.penalties.total_accrued_kop > 0) {
          h += '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
            '<div><b>Пени за просрочку</b><div class="small">Начислено по п. 7.6 Устава на сегодня: ' + rub(pData.penalties.total_accrued_kop) + "</div></div>" +
            '<button type="button" class="btn sm" id="mkPenQr">QR на пени</button></div>';
        }
      } else {
        var stdKop = Math.round(pl.area * (rates.fee_per_m2 || 5) * 100);
        h += '<div class="mut" style="margin-bottom:12px">Открытой задолженности по членским взносам нет. Вы можете сформировать QR для оплаты взноса (или аванса) за <b>' + nextYr + ' год</b> по ставке ' + rates.fee_per_m2 + ' ₽/м² (' + pl.area + ' м² × ' + rates.fee_per_m2 + ' ₽ = <b>' + rub(stdKop) + '</b>).</div>' +
          '<div class="row-btns"><button type="button" class="btn pri" id="mkFeeNext">QR за ' + nextYr + " год (" + rub0(stdKop) + ")</button></div>";
      }
      // Произвольная сумма (если нужно доплатить вручную)
      h += '<details style="margin-top:14px"><summary>Оплатить другую сумму / аванс вручную</summary>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center">' +
          '<input id="manFeeYr" class="field" type="number" value="' + nextYr + '" style="width:96px" aria-label="Год">' +
          '<input id="manFeeAmt" class="field" type="number" inputmode="decimal" min="1" step="0.01" placeholder="Сумма, ₽" style="width:150px">' +
          '<button type="button" class="btn" id="mkFeeMan">Сформировать QR</button>' +
        "</div></details></div>";
    } else if (state.paySub === "electricity") {
      h += '<div class="card"><div class="card-h"><h3>Оплата электроэнергии · участок № ' + pl.plot_no + "</h3></div>";
      if (pl.city) {
        h += '<div class="mut">Участок № ' + pl.plot_no + " подключён к электросети напрямую от города. Оплата производится по вашему прямому лицевому счёту энергосбытовой компании.</div>";
      } else {
        var elTar = rates.electricity_tariff || 5.5;
        var lastVal = pData.reading ? pData.reading.v : "";
        h += (pl.meterOn ? '<div class="chip warn" style="margin-bottom:10px">Общий счётчик установлен на участке № ' + pl.meterOn + "</div>" : "") +
          '<div class="mut" style="margin-bottom:12px">Калькулятор только рассчитывает сумму и формирует QR-код (показания фиксируются в базе после поступления оплаты по банковской выписке). Тариф: <b>' + String(elTar).replace(".", ",") + " ₽/кВт·ч</b>.</div>" +
          '<div class="grid-2">' +
            '<div><label class="small" for="elT1" style="display:block;margin-bottom:4px">Предыдущее показание (Т1)' + (pData.reading ? " · от " + ruDate(pData.reading.d) : "") + '</label><input id="elT1" class="field" type="number" inputmode="decimal" step="any" value="' + esc(lastVal) + '" style="width:100%" placeholder="Например: 245"></div>' +
            '<div><label class="small" for="elT2" style="display:block;margin-bottom:4px">Текущее показание (Т2)</label><input id="elT2" class="field" type="number" inputmode="decimal" step="any" style="width:100%" placeholder="Введите текущее"></div>' +
          "</div>" +
          '<div id="elCalcInfo" class="mut" style="margin-top:10px"></div>' +
          '<div class="row-btns" style="margin-top:12px"><button type="button" class="btn pri" id="mkElQr">Сформировать QR на оплату света</button></div>';
      }
      h += "</div>";
    } else {
      var tgts = pData.open_targets || [];
      h += '<div class="card"><div class="card-h"><h3>Целевые сборы участка № ' + pl.plot_no + "</h3></div>";
      if (tgts.length) {
        h += '<div class="mut" style="margin-bottom:10px">В QR-код автоматически подставляется точный номер сбора (<code>#ID</code>), чтобы ваш платёж безошибочно зачислился именно на этот сбор.</div>';
        tgts.forEach(function (t, idx) {
          h += '<div class="yr-opt" style="cursor:default">' +
            '<div><b>' + esc(t.project_name) + '</b> <span class="chip">#' + t.project_id + "</span>" +
              (t.voluntary ? ' <span class="chip">добровольный</span>' : "") +
              '<div class="small">Начислено ' + rub0(t.amount_kop) + (t.paid_kop > 0 ? " · сдано " + rub0(t.paid_kop) : "") + (t.due_date ? " · срок до " + ruDate(t.due_date) : "") + "</div></div>" +
            '<div style="text-align:right"><div class="num" style="font-weight:700;color:var(--bad);margin-bottom:4px">' + rub(t.debt_kop) + '</div><button type="button" class="btn sm pri mkTgtQr" data-i="' + idx + '">Показать QR</button></div></div>';
        });
      } else {
        h += '<div class="mut">Открытых целевых сборов для участка № ' + pl.plot_no + ' сейчас нет. Общий список сборов и смет можно посмотреть во вкладке «Сборы и финансы».</div>';
      }
      h += "</div>";
    }

    // Блок готового QR-кода
    if (state.qr) {
      var d = getPayDetails();
      var payload = buildSt00012(state.qr.amountKop, state.qr.purpose);
      var uri = qrDataUri(payload);
      h += '<div class="card" id="qrResultCard" style="border-color:var(--pri-bd)"><div class="card-h"><h3>' + esc(state.qr.title) + '</h3><span class="chip ok">ГОСТ Р 56042-2014</span></div>' +
        '<div class="qr-card">' +
          '<div class="qr-img-box"><img src="' + uri + '" alt="QR-код для оплаты" id="qrImg"></div>' +
          '<div><div class="kv">' +
            '<div class="k">Сумма к оплате</div><div class="v big-num" style="font-size:22px">' + rub(state.qr.amountKop) + "</div>" +
            '<div class="k">Назначение платежа</div><div class="v">' + esc(state.qr.purpose) + "</div>" +
            (state.qr.detail ? '<div class="k">Расчёт</div><div class="v">' + esc(state.qr.detail) + "</div>" : "") +
            '<div class="k">Получатель</div><div class="v">' + esc(d.recipient) + " (ИНН " + esc(d.inn) + ")</div>" +
            '<div class="k">Счёт / БИК</div><div class="v num">' + esc(d.account) + " · БИК " + esc(d.bik) + "</div>" +
          "</div>" +
          '<div class="row-btns" style="margin-top:14px">' +
            '<a class="btn pri" id="qrSaveBtn" href="' + uri + '" download="kolos-qr-uch-' + pl.plot_no + '.png">Сохранить QR (PNG)</a>' +
            '<button type="button" class="btn" id="qrCopyBtn">Скопировать реквизиты</button>' +
          "</div>" +
          '<details style="margin-top:12px"><summary>Как оплатить по QR-коду в приложении банка</summary>' +
            '<ol class="small" style="margin:8px 0 0;padding-left:18px;line-height:1.6">' +
              "<li>Нажмите «Сохранить QR (PNG)» или сделайте скриншот экрана.</li>" +
              "<li>Откройте приложение вашего банка (Сбербанк, Т-Банк, ВТБ, Хлынов и др.) и выберите «Оплата по QR-коду».</li>" +
              "<li>Выберите загрузку из галереи / файла и укажите сохранённую картинку.</li>" +
              "<li>Проверьте получателя (СНТ «Колос-1»), сумму и назначение платежа и подтвердите оплату.</li>" +
            "</ol></details></div></div></div>";
    }

    return h;
  }

  // ---------- Вкладка 3: Схема и карты ----------
  function renderMap() {
    var src = state.mapSub === "yandex" ? YANDEX_MAP_URL : (state.mapSub === "google" ? GOOGLE_MAP_URL : "static/scheme.html");
    return '<div class="card">' +
      '<div class="card-h"><h3>Схема участков и карты проезда</h3>' +
        '<div class="seg">' +
          '<button type="button" class="mapSubBtn' + (state.mapSub === "scheme" ? " on" : "") + '" data-m="scheme">Схема</button>' +
          '<button type="button" class="mapSubBtn' + (state.mapSub === "yandex" ? " on" : "") + '" data-m="yandex">Яндекс Карты</button>' +
          '<button type="button" class="mapSubBtn' + (state.mapSub === "google" ? " on" : "") + '" data-m="google">Google Карты</button>' +
        "</div></div>" +
      '<iframe class="map-frame" src="' + src + '" loading="lazy" title="Схема и карта СНТ Колос-1"></iframe>' +
    "</div>";
  }

  // ---------- Вкладка 4: Сборы и финансы ----------
  function renderFin() {
    var h = "";
    var s = state.site;
    var bal = s && s.balance;
    var rates = (s && s.rates) || { fee_per_m2: 5, electricity_tariff: 5.5, fee_due_mmdd: "06-01" };
    var d = getPayDetails();

    h += '<div class="grid-2">' +
      '<div class="card"><div class="small">Остаток на расчётном счёте СНТ</div>' +
        '<div class="big-num" style="margin-top:6px">' + (bal ? rub(Math.round(bal.amount * 100)) : "—") + "</div>" +
        '<div class="small" style="margin-top:4px">' + (bal ? ("по данным банка на " + esc(ruDate(bal.ts.slice(0, 10))) + (bal.ts.length > 10 ? " " + esc(bal.ts.slice(11, 16)) : "")) : "Загружается…") + "</div>" +
        '<div style="margin-top:12px"><a class="btn sm" href="' + FINANCE_SHEET_URL + '" target="_blank" rel="noopener">Сводная таблица финансов ↗</a></div></div>' +
      '<div class="card"><div class="small">Действующие ставки и тарифы</div>' +
        '<div class="kv" style="margin-top:8px">' +
          '<div class="k">Членский взнос</div><div class="v num"><b>' + String(rates.fee_per_m2).replace(".", ",") + " ₽/м²</b> (500 ₽/сотка)</div>" +
          '<div class="k">Срок по проекту Устава</div><div class="v">ежегодно до ' + esc(fmtMmdd(rates.fee_due_mmdd)) + "</div>" +
          '<div class="k">Электроэнергия</div><div class="v num"><b>' + String(rates.electricity_tariff).replace(".", ",") + " ₽/кВт·ч</b></div>" +
        "</div></div></div>";

    var prjs = (s && s.projects) || [];
    h += '<div class="card"><div class="card-h"><h3>Целевые сборы и сметы</h3></div>';
    if (prjs.length) {
      var myPlotData = state.plotNo ? state.plotCache[state.plotNo] : null;
      var myOpenByPid = {};
      if (myPlotData && myPlotData.open_targets) {
        myPlotData.open_targets.forEach(function (t, i) { myOpenByPid[t.project_id] = { t: t, i: i }; });
      }
      prjs.forEach(function (p) {
        var pct = p.charged_kop > 0 ? Math.min(100, Math.round(p.paid_kop * 100 / p.charged_kop)) : 0;
        var mine = myOpenByPid[p.id];
        h += '<div style="padding:12px 0;border-bottom:1px solid var(--line)">' +
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">' +
            '<div><b>' + esc(p.name) + '</b> <span class="chip ' + (p.status === "closed" ? "ok" : "warn") + '">' + (p.status === "closed" ? "завершён" : "идёт сбор") + "</span>" +
              (p.voluntary ? ' <span class="chip">добровольный</span>' : "") +
              (p.deadline ? ' <span class="small">до ' + ruDate(p.deadline) + "</span>" : "") +
              (p.rationale ? '<div class="small" style="margin-top:3px">' + esc(p.rationale) + "</div>" : "") +
            "</div>" +
            (mine ? '<button type="button" class="btn sm pri finPayTgt" data-i="' + mine.i + '">Оплатить долю (' + rub0(mine.t.debt_kop) + ")</button>" : "") +
          "</div>" +
          '<div class="grid-3" style="margin-top:10px;font-size:14px">' +
            '<div><div class="small">Смета</div><b class="num">' + rub0(p.planned_kop) + "</b></div>" +
            '<div><div class="small">Собрано (' + p.paid_plots + "/" + p.plots_cnt + ' уч.)</div><b class="num" style="color:var(--ok)">' + rub0(p.paid_kop) + " (" + pct + "%)</b></div>" +
            '<div><div class="small">Потрачено по факту</div><b class="num">' + rub0(p.spent_kop) + "</b></div>" +
          "</div>" +
          (p.charged_kop > 0 ? '<div class="pbar"><div style="width:' + pct + '%"></div></div>' : "");
        if (p.items && p.items.length) {
          h += '<details style="margin-top:8px"><summary>Показать смету (' + p.items.length + ' поз.)</summary><div class="tbl-wrap"><table class="tbl">' +
            p.items.map(function (it) {
              return "<tr><td>" + esc(it.item) + (it.supplier ? '<div class="small">' + esc(it.supplier) + "</div>" : "") + '</td><td class="r">' + rub0(it.planned_kop) + "</td></tr>";
            }).join("") + "</table></div></details>";
        }
        h += "</div>";
      });
    } else {
      h += '<div class="mut">Активных целевых сборов сейчас нет.</div>';
    }
    h += "</div>";

    // Движение по расчётному счёту (строго bank, без наличных и без ПДн)
    var bData = state.bankYear ? state.bankCache[state.bankYear] : null;
    var MONTHS_RU = ["", "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
    h += '<div class="card"><div class="card-h"><h3>Движение по расчётному счёту</h3>';
    if (bData && bData.years && bData.years.length) {
      h += '<div class="seg">' + bData.years.map(function (y) {
        return '<button type="button" class="bkYrBtn' + (y === bData.year ? " on" : "") + '" data-y="' + y + '">' + y + "</button>";
      }).join("") + "</div>";
    }
    h += "</div>";
    if (state.bankLoading && !bData) {
      h += '<div class="mut">Загружаю данные по расчётному счёту…</div>';
    } else if (state.bankErr && !bData) {
      h += '<div class="mut" style="color:var(--bad)">' + esc(state.bankErr) + ' <button type="button" class="btn sm" id="bkRetry">Повторить</button></div>';
    } else if (bData) {
      h += '<div class="bk-kpi">' +
        '<div class="bk-kpi-box"><div class="small">Поступило (' + bData.year + ')</div><div class="v num" style="color:var(--ok)">+' + rub(bData.income_kop) + "</div></div>" +
        '<div class="bk-kpi-box"><div class="small">Расходы (' + bData.year + ')</div><div class="v num" style="color:var(--bad)">−' + rub(bData.expense_kop) + "</div></div>" +
      "</div>";
      h += '<div class="seg seg-3" style="margin-bottom:8px">' +
        '<button type="button" class="bkModeBtn' + (state.bankMode === "cats" ? " on" : "") + '" data-m="cats">По статьям</button>' +
        '<button type="button" class="bkModeBtn' + (state.bankMode === "months" ? " on" : "") + '" data-m="months">По месяцам</button>' +
        '<button type="button" class="bkModeBtn' + (state.bankMode === "ops" ? " on" : "") + '" data-m="ops">Операции</button>' +
      "</div>";

      if (state.bankMode === "cats") {
        var fmtPct = function (kop, total) {
          if (!kop || !total) return "0 %";
          var raw = kop * 100 / total;
          if (raw < 1) {
            var d = Math.max(0.1, Math.round(raw * 10) / 10);
            return d.toFixed(1).replace(".", ",") + " %";
          }
          return Math.round(raw) + " %";
        };
        var renderCatGroup = function (title, list, total, colColor) {
          if (!list || !list.length) return "";
          var out = '<div class="bk-sec-t"><span>' + title + "</span></div><div>";
          list.forEach(function (x) {
            out += '<div class="bk-op"><div class="bk-op-l">' +
              '<div class="bk-op-t">' + esc(x.name) + '</div>' +
              '<div class="small num">' + x.cnt + ' опер.</div>' +
              '</div><div class="bk-op-amt num" style="text-align:right">' +
              '<div style="color:' + colColor + '">' + rub(x.kop) + '</div>' +
              '<div class="small" style="font-weight:400">' + fmtPct(x.kop, total) + '</div></div></div>';
          });
          out += "</div>";
          return out;
        };
        h += renderCatGroup("Расходы по счёту", bData.by_cat_exp, bData.expense_kop, "var(--bad)");
        h += renderCatGroup("Поступления на счёт", bData.by_cat_inc, bData.income_kop, "var(--ok)");
      } else if (state.bankMode === "months") {
        var ms = bData.by_month || [];
        h += '<div class="small" style="margin:6px 0 4px">Нажмите на месяц, чтобы посмотреть основные расходы</div>' +
          '<div class="tbl-wrap"><table class="tbl"><tr><th>Месяц</th><th class="r">Приход</th><th class="r">Расход</th></tr>';
        ms.forEach(function (m, i) {
          var mm = parseInt(String(m.ym || "").slice(5, 7), 10) || 0;
          var label = (MONTHS_RU[mm] || m.ym) + " " + String(m.ym || "").slice(0, 4);
          var key = "m_" + i;
          var open = state.bankOpen === key;
          var topTxt = (m.top_exp && m.top_exp.length)
            ? ("Основные расходы: " + m.top_exp.map(function (t) { return t.name + " — " + rub0(t.kop); }).join("; "))
            : "Расходов в этом месяце не было";
          h += '<tr class="bk-click bkOpenRow" data-k="' + key + '"><td><div>' + esc(label) + '</div><div class="small num">' + m.cnt + ' опер.</div></td>' +
            '<td class="r num" style="white-space:nowrap;font-weight:600;color:' + (m.inc_kop > 0 ? "var(--ok)" : "var(--mut)") + '">' + (m.inc_kop > 0 ? ("+" + rub(m.inc_kop)) : "—") + "</td>" +
            '<td class="r num" style="white-space:nowrap;font-weight:600;color:' + (m.exp_kop > 0 ? "var(--bad)" : "var(--mut)") + '">' + (m.exp_kop > 0 ? ("−" + rub(m.exp_kop)) : "—") + "</td></tr>";
          if (open) {
            h += '<tr class="bk-det"><td colspan="3">' + esc(topTxt) + "</td></tr>";
          }
        });
        h += "</table></div>";
      } else {
        var qLow = state.bankQ.trim().toLowerCase();
        var flt = (bData.ops || []).filter(function (o) {
          if (state.bankOpFilter !== "all" && o.type !== state.bankOpFilter) return false;
          if (qLow) {
            var hay = (o.cat + " " + o.who + " " + o.info + " " + ruDate(o.d)).toLowerCase();
            if (hay.indexOf(qLow) < 0) return false;
          }
          return true;
        });
        h += '<div class="bk-ops-bar">' +
          '<div class="seg">' +
            '<button type="button" class="bkFltBtn' + (state.bankOpFilter === "all" ? " on" : "") + '" data-f="all">Все</button>' +
            '<button type="button" class="bkFltBtn' + (state.bankOpFilter === "exp" ? " on" : "") + '" data-f="exp">Расходы</button>' +
            '<button type="button" class="bkFltBtn' + (state.bankOpFilter === "inc" ? " on" : "") + '" data-f="inc">Приходы</button>' +
          "</div>" +
          '<input id="bkSearch" type="search" class="field" value="' + esc(state.bankQ) + '" placeholder="Поиск: ТБО, Энергосбыт, участок 10…">' +
        "</div>";
        if (flt.length) {
          h += '<div class="small" style="margin-bottom:6px">Найдено операций: ' + flt.length + "</div><div>";
          flt.slice(0, state.bankLimit).forEach(function (o) {
            h += '<div class="bk-op"><div class="bk-op-l">' +
              '<div class="bk-op-t">' + esc(o.cat) + "</div>" +
              '<div class="small">' + esc(o.who) + " · " + ruDate(o.d) + (o.info ? " · " + esc(o.info) : "") + "</div>" +
              '</div><div class="bk-op-amt num" style="color:' + (o.type === "inc" ? "var(--ok)" : "var(--bad)") + '">' +
              (o.type === "inc" ? "+" : "−") + rub(o.kop) + "</div></div>";
          });
          h += "</div>";
          if (flt.length > state.bankLimit) {
            h += '<div style="margin-top:10px;text-align:center"><button type="button" class="btn sm" id="bkMore">Показать ещё (' + Math.min(30, flt.length - state.bankLimit) + " из " + (flt.length - state.bankLimit) + ")</button></div>";
          }
        } else {
          h += '<div class="mut" style="padding:10px 0">По вашему фильтру операций не найдено.</div>';
        }
      }
      h += '<div class="small" style="margin-top:10px;padding-top:8px;border-top:1px solid var(--line)">Отражены операции по банковскому расчётному счёту СНТ «Колос-1» (без персональных данных).</div>';
    }
    h += "</div>";

    return h;
  }

  // ---------- Вкладка 5: Наш СНТ ----------
  function renderInfo() {
    var s = state.site || {};
    var docs = s.documents || [];
    var anns = s.announcements || [];
    var d = getPayDetails();
    var h = '<div class="card" style="padding:12px 14px"><div class="seg seg-3">' +
      '<button type="button" class="infoSubBtn' + (state.infoSub === "news" ? " on" : "") + '" data-s="news">Новости</button>' +
      '<button type="button" class="infoSubBtn' + (state.infoSub === "docs" ? " on" : "") + '" data-s="docs">Документы</button>' +
      '<button type="button" class="infoSubBtn' + (state.infoSub === "about" ? " on" : "") + '" data-s="about">Об СНТ</button>' +
    "</div></div>";

    if (state.infoSub === "news") {
      if (anns.length) {
        anns.forEach(function (a) {
          var isLong = String(a.body || "").length > 360 || String(a.body || "").split("\n").length > 7;
          var expanded = !!state.newsExpanded[a.id];
          h += '<article class="card news-card' + (a.pinned ? " pinned" : "") + '">' +
            '<div class="news-meta">' +
              (a.pinned ? '<span class="chip warn">Важно</span>' : "") +
              (a.tag ? newsTagChip(a.tag) : "") +
              '<span class="small num">' + ruDate(a.published_at) + "</span>" +
            "</div>" +
            '<h3 class="news-title">' + esc(a.title) + "</h3>" +
            '<div class="news-body' + (isLong && !expanded ? " clamped" : "") + '">' + fmtNewsBody(a.body) + "</div>" +
            (isLong ? '<button type="button" class="news-more" data-id="' + a.id + '">' + (expanded ? "Свернуть" : "Читать полностью") + "</button>" : "") +
            (a.image_url ? '<img src="' + esc(a.image_url) + '" alt="' + esc(a.title) + '" class="news-img" loading="lazy">' : "") +
          "</article>";
        });
      } else {
        h += '<div class="card"><div class="mut">Опубликованных новостей и объявлений пока нет.</div></div>';
      }
    } else if (state.infoSub === "docs") {
      h += '<div class="card"><div class="card-h"><h3>Документы СНТ</h3></div>';
      if (docs.length) {
        var byCat = {};
        docs.forEach(function (doc) { (byCat[doc.category || "Прочее"] = byCat[doc.category || "Прочее"] || []).push(doc); });
        Object.keys(byCat).forEach(function (cat) {
          h += '<div style="margin-top:10px"><div class="small" style="font-weight:700;text-transform:uppercase;letter-spacing:.03em;margin-bottom:4px">' + esc(cat) + "</div>";
          byCat[cat].forEach(function (doc) {
            h += '<div class="doc-row"><div><a href="' + esc(doc.url) + '" target="_blank" rel="noopener"><b>' + esc(doc.title) + "</b></a>" +
              '<div class="small">' + (doc.doc_date ? "от " + ruDate(doc.doc_date) : "") + (doc.file_size ? (doc.doc_date ? " · " : "") + fmtSize(doc.file_size) : "") + (doc.note ? " · " + esc(doc.note) : "") + "</div></div>" +
              '<a class="btn sm" href="' + esc(doc.url) + '" target="_blank" rel="noopener">Открыть ↗</a></div>';
          });
          h += "</div>";
        });
      } else {
        h += '<div class="mut">Документы (Устав, сметы, протоколы собраний) появятся здесь сразу после публикации в Кабинете казначея.</div>';
      }
      h += "</div>";
    } else {
      // Контакты правления
      h += '<div class="card"><div class="card-h"><h3>Контакты</h3></div><div class="kv">' +
        '<div class="k">Председатель</div><div class="v"><div>Гладышева Ольга Михайловна</div><div><a href="tel:+79229176134" style="white-space:nowrap">+7 (922) 917-61-34</a></div></div>' +
        '<div class="k">Казначей</div><div class="v"><a href="tel:+79128258878" style="white-space:nowrap">+7 (912) 825-88-78</a></div>' +
        '<div class="k">Электрик</div><div class="v"><a href="tel:+79229039121" style="white-space:nowrap">+7 (922) 903-91-21</a></div>' +
        '<div class="k">Официальная почта</div><div class="v"><a href="mailto:kolospay@yandex.ru">kolospay@yandex.ru</a></div>' +
        '<div class="k">Сообщество ВКонтакте</div><div class="v"><a href="https://vk.ru/kolos_1" target="_blank" rel="noopener">vk.ru/kolos_1 ↗</a></div>' +
        '<div class="k">Адрес</div><div class="v">610912, Кировская область, г.&nbsp;Киров, пос.&nbsp;Дороничи</div>' +
      "</div></div>";

      // Банковские реквизиты СНТ
      h += '<div class="card"><div class="card-h"><h3>Банковские реквизиты СНТ</h3><button type="button" class="btn sm" id="copyBankBtn">Скопировать</button></div><div class="kv">' +
        '<div class="k">Получатель</div><div class="v">' + esc(d.recipient) + "</div>" +
        '<div class="k">ИНН / КПП</div><div class="v num">' + esc(d.inn) + " / " + esc(d.kpp) + "</div>" +
        '<div class="k">Юридический адрес</div><div class="v">610912, г.&nbsp;Киров, пос.&nbsp;Дороничи</div>' +
        '<div class="k">Банк</div><div class="v">' + esc(d.bank) + "</div>" +
        '<div class="k">БИК</div><div class="v num">' + esc(d.bik) + "</div>" +
        '<div class="k">Расчётный счёт</div><div class="v num">' + esc(d.account) + "</div>" +
        '<div class="k">Корр. счёт</div><div class="v num">' + esc(d.corr_account) + "</div>" +
      "</div></div>";

      // Справочная информация об СНТ
      h += '<div class="card"><div class="card-h"><h3>Справочная информация об СНТ «Колос-1»</h3></div>' +
        '<div class="kv">' +
          '<div class="k">Всего участков</div><div class="v num">165</div>' +
          '<div class="k">Квартал № 1</div><div class="v num"><div>158 участков</div><div>площадь участков — 96 594 м²</div><div>территория общего пользования и дорог — 19 977 м²</div><div>общая площадь — 116 571 м²</div></div>' +
          '<div class="k">Квартал № 2</div><div class="v num"><div>7 участков</div><div>площадь участков — 7 278 м²</div></div>' +
          '<div class="k">Общая длина улиц</div><div class="v num">3 760 м</div>' +
        "</div>" +
        '<details style="margin-top:10px"><summary>Протяжённость улиц по списку (12 улиц)</summary>' +
          '<div class="tbl-wrap" style="margin-top:6px"><table class="tbl">' +
            [["ул. Центральная","490 м"],["ул. Вишневая","90 м"],["ул. Трудовая","165 м"],["ул. Садовая","180 м"],
             ["ул. Цветочная","205 м"],["ул. Прудная","215 м"],["ул. Лесная","155 м"],["ул. Озерная","195 м"],
             ["ул. Барская","450 м"],["пер. Барский","445 м"],["ул. Янтарная","1 010 м"],["ул. Малая Барская","160 м"]]
            .map(function (r) { return "<tr><td>" + r[0] + '</td><td class="r">' + r[1] + "</td></tr>"; }).join("") +
          "</table></div></details>" +
        '<div class="small" style="margin-top:12px;padding-top:10px;border-top:1px solid var(--line)">Разработка схемы участков и портала — Буяков Сергей. Замечания и предложения: <a href="mailto:bs26@ya.ru">bs26@ya.ru</a></div>' +
      "</div>";
    }

    return h;
  }

  // ---------- Общий рендер и обработчики ----------
  function setTab(t) {
    state.tab = t;
    document.querySelectorAll("#navTop button, #navBot button").forEach(function (b) {
      b.classList.toggle("on", b.getAttribute("data-tab") === t);
    });
    try { history.replaceState(null, "", "#" + t); } catch (e) {}
    if (t === "fin" && !state.bankYear && !state.bankLoading) loadBank(0);
    if (t === "info" && state.infoSub === "news") markNewsSeen();
    render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function makeTargetQr(t) {
    var pl = state.plotCache[state.plotNo].plot;
    state.tab = "pay";
    state.paySub = "target";
    state.qr = {
      amountKop: t.debt_kop,
      purpose: ("ЦЕЛЕВОЙ ВЗНОС (#" + t.project_id + " " + String(t.project_name || "").toUpperCase() + ") УЧАСТОК № " + pl.plot_no).slice(0, 210),
      title: "QR на целевой сбор: " + t.project_name,
      detail: "Участок № " + pl.plot_no + (t.due_date ? " · срок до " + ruDate(t.due_date) : "")
    };
    setTab("pay");
    setTimeout(function () { var c = $("qrResultCard"); if (c) c.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
  }

  function render() {
    var app = $("app");
    if (state.tab === "home") app.innerHTML = renderHome();
    else if (state.tab === "pay") app.innerHTML = renderPay();
    else if (state.tab === "map") app.innerHTML = renderMap();
    else if (state.tab === "fin") app.innerHTML = renderFin();
    else app.innerHTML = renderInfo();

    // Общие контролы
    if ($("plotSel")) $("plotSel").onchange = function () { selectPlot(this.value); };
    if ($("plotReload")) $("plotReload").onclick = function () { delete state.plotCache[state.plotNo]; selectPlot(state.plotNo); };

    // Home handlers
    if ($("goPayDebt")) $("goPayDebt").onclick = function () { state.paySub = "fee"; setTab("pay"); };
    if ($("goPayAny")) $("goPayAny").onclick = function () { state.paySub = "fee"; setTab("pay"); };
    if ($("goPayEl")) $("goPayEl").onclick = function () { state.paySub = "electricity"; setTab("pay"); };
    if ($("openPinNews")) $("openPinNews").onclick = function () {
      state.newsExpanded[Number(this.dataset.id)] = true;
      state.infoSub = "news";
      setTab("info");
    };
    if ($("dismissPinBtn")) $("dismissPinBtn").onclick = function () {
      dismissPin(Number(this.dataset.id));
      render();
    };
    if ($("plotPlanImg")) $("plotPlanImg").onclick = function () {
      $("planDialogTitle").textContent = "План участка № " + state.plotNo;
      $("planDialogImg").src = this.src;
      $("planDialog").showModal();
    };
    document.querySelectorAll(".news-more").forEach(function (b) {
      b.onclick = function () {
        var id = Number(b.dataset.id);
        state.newsExpanded[id] = !state.newsExpanded[id];
        render();
      };
    });
    document.querySelectorAll(".news-img").forEach(function (im) {
      im.onclick = function () {
        $("planDialogTitle").textContent = im.alt || "Фотография";
        $("planDialogImg").src = im.src;
        $("planDialog").showModal();
      };
    });
    document.querySelectorAll(".qPayFee").forEach(function (b) { b.onclick = function () { state.paySub = "fee"; setTab("pay"); }; });
    document.querySelectorAll(".qPayTgt").forEach(function (b) {
      b.onclick = function () {
        var pData = state.plotCache[state.plotNo];
        if (pData && pData.open_targets[Number(b.dataset.i)]) makeTargetQr(pData.open_targets[Number(b.dataset.i)]);
      };
    });

    // Pay handlers
    document.querySelectorAll(".paySubBtn").forEach(function (b) {
      b.onclick = function () { state.paySub = b.dataset.s; state.qr = null; render(); };
    });
    document.querySelectorAll(".feeModeBtn").forEach(function (b) {
      b.onclick = function () { state.feeMode = b.dataset.m; state.qr = null; render(); };
    });
    document.querySelectorAll(".feeYrCb").forEach(function (cb) {
      cb.onchange = function () {
        if (cb.checked) state.pickedYears[Number(cb.dataset.y)] = true;
        else delete state.pickedYears[Number(cb.dataset.y)];
        state.qr = null;
        render();
      };
    });

    var pData = state.plotNo ? state.plotCache[state.plotNo] : null;
    var curYr = new Date().getFullYear();
    function feePurpose(plotNo, yrs) {
      yrs = yrs.slice().sort(function (a, b) { return a - b; });
      if (yrs.length === 1 && yrs[0] === curYr) return "ЧЛЕНСКИЙ ВЗНОС " + yrs[0] + " УЧАСТОК № " + plotNo;
      if (yrs.length === 1 && yrs[0] > curYr) return "ЧЛЕНСКИЙ ВЗНОС (АВАНС ЗА " + yrs[0] + ") УЧАСТОК № " + plotNo;
      return "ЧЛЕНСКИЙ ВЗНОС (ПРОШЛЫЕ ПЕРИОДЫ " + yrs.join(", ") + ") УЧАСТОК № " + plotNo;
    }

    if ($("mkFeeOne") && pData) $("mkFeeOne").onclick = function () {
      var f = pData.open_fees[0];
      state.qr = { amountKop: f.debt_kop, purpose: feePurpose(pData.plot.plot_no, [f.year]), title: "Членский взнос за " + f.year + " год", detail: "Участок № " + pData.plot.plot_no };
      render();
    };
    if ($("mkFeeAll") && pData) $("mkFeeAll").onclick = function () {
      var yrs = pData.open_fees.map(function (f) { return f.year; });
      var sum = pData.open_fees.reduce(function (s, f) { return s + f.debt_kop; }, 0);
      state.qr = { amountKop: sum, purpose: feePurpose(pData.plot.plot_no, yrs), title: "Членские взносы за " + yrs.join(", ") + " гг.", detail: "Полное погашение задолженности по взносам" };
      render();
    };
    if ($("mkFeePick") && pData) $("mkFeePick").onclick = function () {
      var sel = pData.open_fees.filter(function (f) { return state.pickedYears[f.year]; });
      if (!sel.length) return;
      var yrs = sel.map(function (f) { return f.year; });
      var sum = sel.reduce(function (s, f) { return s + f.debt_kop; }, 0);
      state.qr = { amountKop: sum, purpose: feePurpose(pData.plot.plot_no, yrs), title: "Членские взносы за " + yrs.join(", ") + " гг.", detail: "Выбранные годы по порядку" };
      render();
    };
    if ($("mkPenQr") && pData) $("mkPenQr").onclick = function () {
      var yrs = pData.open_fees.map(function (f) { return f.year; });
      state.qr = {
        amountKop: pData.penalties.total_accrued_kop,
        purpose: "ПЕНИ ЗА ПРОСРОЧКУ, УЧАСТОК №" + pData.plot.plot_no + (yrs.length ? " ЗА " + yrs.join(", ") : ""),
        title: "Оплата пеней за просрочку",
        detail: "По п. 7.6 Устава на сегодня"
      };
      render();
    };
    if ($("mkFeeNext") && pData) $("mkFeeNext").onclick = function () {
      var rates = (state.site && state.site.rates) || { fee_per_m2: 5 };
      var nextYr = new Date().getMonth() >= 10 ? curYr + 1 : curYr;
      var kop = Math.round(pData.plot.area * (rates.fee_per_m2 || 5) * 100);
      state.qr = {
        amountKop: kop,
        purpose: feePurpose(pData.plot.plot_no, [nextYr]),
        title: "Членский взнос за " + nextYr + " год",
        detail: pData.plot.area + " м² × " + (rates.fee_per_m2 || 5) + " ₽/м²"
      };
      render();
    };
    if ($("mkFeeMan") && pData) $("mkFeeMan").onclick = function () {
      var yr = Number($("manFeeYr").value) || curYr;
      var amt = parseFloat(String($("manFeeAmt").value || "").replace(",", "."));
      if (!(amt > 0)) { showToast("Введите сумму больше нуля"); return; }
      state.qr = { amountKop: Math.round(amt * 100), purpose: feePurpose(pData.plot.plot_no, [yr]), title: "Членский взнос за " + yr + " год", detail: "Произвольная сумма" };
      render();
    };

    // Electricity live calculator
    if ($("elT1") && $("elT2") && pData) {
      var elTar = (state.site && state.site.rates && state.site.rates.electricity_tariff) || 5.5;
      function updEl() {
        var t1 = parseFloat(String($("elT1").value || "").replace(",", "."));
        var t2 = parseFloat(String($("elT2").value || "").replace(",", "."));
        if (!isFinite(t1) || !isFinite(t2)) { $("elCalcInfo").textContent = "Введите предыдущее и текущее показания счётчика."; return; }
        if (t2 <= t1) { $("elCalcInfo").innerHTML = '<span style="color:var(--bad)">Текущее показание должно быть больше предыдущего.</span>'; return; }
        var kwh = Math.round((t2 - t1) * 100) / 100;
        var kop = Math.round(kwh * elTar * 100);
        $("elCalcInfo").innerHTML = "Расход: <b>" + kwh + " кВт·ч</b> × " + String(elTar).replace(".", ",") + " ₽ = <b style=\"color:var(--ink)\">" + rub(kop) + "</b>";
      }
      $("elT1").oninput = updEl;
      $("elT2").oninput = updEl;
      updEl();
      $("mkElQr").onclick = function () {
        var t1 = parseFloat(String($("elT1").value || "").replace(",", "."));
        var t2 = parseFloat(String($("elT2").value || "").replace(",", "."));
        if (!isFinite(t1) || !isFinite(t2) || t2 <= t1) { showToast("Проверьте показания счётчика"); return; }
        var kwh = Math.round((t2 - t1) * 100) / 100;
        var kop = Math.round(kwh * elTar * 100);
        state.qr = {
          amountKop: kop,
          purpose: "ЭЛЕКТРОЭНЕРГИЯ, УЧАСТОК №" + pData.plot.plot_no + ", Т1=" + t1 + ", Т2=" + t2,
          title: "Оплата электроэнергии",
          detail: t1 + " → " + t2 + " (" + kwh + " кВт·ч × " + String(elTar).replace(".", ",") + " ₽)"
        };
        render();
      };
    }

    document.querySelectorAll(".mkTgtQr, .finPayTgt").forEach(function (b) {
      b.onclick = function () {
        if (pData && pData.open_targets[Number(b.dataset.i)]) makeTargetQr(pData.open_targets[Number(b.dataset.i)]);
      };
    });

    if ($("qrCopyBtn") && state.qr) $("qrCopyBtn").onclick = function () {
      var d = getPayDetails();
      copyText([
        "Получатель: " + d.recipient,
        "ИНН / КПП: " + d.inn + " / " + d.kpp,
        "Банк: " + d.bank,
        "БИК: " + d.bik,
        "Р/с: " + d.account,
        "К/с: " + d.corr_account,
        "Сумма: " + rub(state.qr.amountKop),
        "Назначение: " + state.qr.purpose
      ].join("\n"), "Реквизиты и назначение скопированы");
    };

    // Map & Info handlers
    document.querySelectorAll(".mapSubBtn").forEach(function (b) {
      b.onclick = function () { state.mapSub = b.dataset.m; render(); };
    });
    document.querySelectorAll(".infoSubBtn").forEach(function (b) {
      b.onclick = function () {
        state.infoSub = b.dataset.s;
        if (state.infoSub === "news") markNewsSeen();
        render();
      };
    });

    // Finance handlers
    if ($("bkRetry")) $("bkRetry").onclick = function () { loadBank(state.bankYear); };
    document.querySelectorAll(".bkYrBtn").forEach(function (b) {
      b.onclick = function () {
        state.bankOpen = null;
        state.bankLimit = 30;
        loadBank(Number(b.dataset.y));
      };
    });
    document.querySelectorAll(".bkModeBtn").forEach(function (b) {
      b.onclick = function () { state.bankMode = b.dataset.m; state.bankOpen = null; render(); };
    });
    document.querySelectorAll(".bkOpenRow").forEach(function (b) {
      b.onclick = function () { state.bankOpen = state.bankOpen === b.dataset.k ? null : b.dataset.k; render(); };
    });
    document.querySelectorAll(".bkFltBtn").forEach(function (b) {
      b.onclick = function () { state.bankOpFilter = b.dataset.f; state.bankLimit = 30; render(); };
    });
    if ($("bkSearch")) $("bkSearch").oninput = function () {
      state.bankQ = this.value;
      state.bankLimit = 30;
      render();
      var el = $("bkSearch");
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    };
    if ($("bkMore")) $("bkMore").onclick = function () { state.bankLimit += 30; render(); };
    if ($("copyBankBtn")) $("copyBankBtn").onclick = function () {
      var d = getPayDetails();
      copyText([
        d.recipient,
        "ИНН " + d.inn + " / КПП " + d.kpp,
        "Банк: " + d.bank + ", БИК " + d.bik,
        "Р/с: " + d.account,
        "К/с: " + d.corr_account
      ].join("\n"), "Реквизиты СНТ скопированы");
    };
  }

  // Навигация и модалка плана
  document.querySelectorAll("#navTop button, #navBot button").forEach(function (b) {
    b.onclick = function () { setTab(b.getAttribute("data-tab")); };
  });
  $("brandLink").onclick = function (e) { e.preventDefault(); setTab("home"); };
  $("planDialogClose").onclick = function () { $("planDialog").close(); };
  $("planDialog").onclick = function (e) { if (e.target === this) this.close(); };

  // Лаконичные векторные иконки погоды под светлый фон (по кодам OpenWeatherMap 01..50 d/n)
  function weatherSvg(code) {
    var c = String(code || "03d");
    var k = c.slice(0, 2), night = c.slice(2) === "n";
    var cloud = '<path d="M6.5 18h11a3.5 3.5 0 0 0 .5-6.96A5 5 0 0 0 8.2 9.4 3.8 3.8 0 0 0 6.5 18Z" fill="#e2e8f0" stroke="#475569"/>';
    var cloudUp = '<path d="M6.5 14.5h11a3.2 3.2 0 0 0 .45-6.36A4.7 4.7 0 0 0 8.4 6.7 3.5 3.5 0 0 0 6.5 14.5Z" fill="#e2e8f0" stroke="#475569"/>';
    var sunSmall = '<circle cx="16.5" cy="7.5" r="3" fill="#fef3c7" stroke="#d97706"/>' +
      '<path d="M16.5 2.5v1M21.5 7.5h-1M20 4l-.7.7M13 4l.7.7" stroke="#d97706"/>';
    var moonSmall = '<path d="M18.6 9.8a4 4 0 0 1-4.8-4.8 4 4 0 1 0 4.8 4.8Z" fill="#e2e8f0" stroke="#475569"/>';
    var inner = "";
    if (k === "01") {
      inner = night
        ? '<path d="M18.5 14.8A6.5 6.5 0 0 1 9.2 5.5a6.5 6.5 0 1 0 9.3 9.3Z" fill="#e2e8f0" stroke="#475569"/>'
        : '<circle cx="12" cy="12" r="4" fill="#fef3c7" stroke="#d97706"/>' +
          '<path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" stroke="#d97706"/>';
    } else if (k === "02") {
      inner = (night ? moonSmall : sunSmall) + cloud;
    } else if (k === "03") {
      inner = cloud;
    } else if (k === "04") {
      inner = '<path d="M10.5 13h8a2.8 2.8 0 0 0 .35-5.58 4 4 0 0 0-7.7-.8" fill="#cbd5e1" stroke="#64748b"/>' +
        '<path d="M5.5 18.5h10a3.2 3.2 0 0 0 .45-6.36 4.5 4.5 0 0 0-8.65-1.2 3.4 3.4 0 0 0-1.8 7.56Z" fill="#e2e8f0" stroke="#475569"/>';
    } else if (k === "09") {
      inner = cloudUp + '<path d="M8.5 17.5l-1 3M12.5 17.5l-1 3M16.5 17.5l-1 3" stroke="#0284c7"/>';
    } else if (k === "10") {
      inner = (night ? moonSmall : sunSmall) + cloudUp + '<path d="M9.5 17.5l-1 3M14.5 17.5l-1 3" stroke="#0284c7"/>';
    } else if (k === "11") {
      inner = cloudUp + '<path d="M13 14.5l-2 3.5h2.5l-1.5 3.5" stroke="#d97706"/>';
    } else if (k === "13") {
      inner = cloudUp + '<path d="M8.5 17.5v3M7.2 18.3l2.6 1.4M9.8 18.3l-2.6 1.4M15.5 17.5v3M14.2 18.3l2.6 1.4M16.8 18.3l-2.6 1.4" stroke="#0284c7" stroke-width="1.5"/>';
    } else if (k === "50") {
      inner = '<path d="M4 9h14M6 13h14M4 17h12" stroke="#64748b"/>';
    } else {
      inner = cloud;
    }
    return '<svg viewBox="0 0 24 24">' + inner + "</svg>";
  }

  // Погода в Кирове / Дороничах
  if (window.Weather) {
    Weather.load().then(function (w) {
      if (!w) return;
      $("weather-temp").textContent = w.temperature + " °C";
      $("weather-icon").innerHTML = weatherSvg(w.code);
      $("weather").hidden = false;
    }).catch(function () {});
  }

  // Начальная вкладка из hash + старт загрузки
  var hash = (location.hash || "").slice(1);
  if (["home", "pay", "map", "fin", "info"].indexOf(hash) >= 0) state.tab = hash;
  document.querySelectorAll("#navTop button, #navBot button").forEach(function (b) {
    b.classList.toggle("on", b.getAttribute("data-tab") === state.tab);
  });

  render();
  loadSite();
  if (state.tab === "fin") loadBank(0);
  if (state.plotNo) selectPlot(state.plotNo);
})();
