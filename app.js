import {
  clock, currentStep, dayLabel, dayLevel, dayName, isOpen, istanbulNow, joinNow, liveCount, measured,
  nextOpening, parseLocal, placeLabel, position, reading, runs, shortDay, smoothPath, stepTime, stepsPerDay, usualAt,
} from "./logic.js";

// Hep kütüphaneden söz eder, okuyana seslenmez. Tahmin olduğunu üstteki küçük
// "Genellikle" söyler.
const WORDS = {
  canli: { rahat: "yer var", zor: "yer az", sans: "yer yok" },
  olculen: { rahat: "yer vardı", zor: "yer azdı", sans: "yer yoktu" },
  tahmin: { rahat: "yer var", zor: "yer az", sans: "yer yok" }, // canlıdan tek farkı üstteki "Genellikle"
};
const wordFor = (kind, from) => WORDS[from]?.[kind] ?? (kind === "kapali" ? "Kapalı" : "Bilinmiyor");
const SKY = { rahat: "#0d3b34", zor: "#4b350d", sans: "#571d2b", kapali: "#26313a", bilinmiyor: "#26313a" };
const HALLS = ["lisans", "lisansustu", "nadir"];
const REFRESH = 5 * 60_000;
const SLOP = 6; // parmak bu kadar pikselden az oynadıysa kaydırma değil dokunmadır
const DOUBLE_TAP = 300; // ms
const HEADROOM = 1.12; // grafiğin tepesi, dolu sınırının biraz üstü

const $ = (id) => document.getElementById(id);
let data = null;
let tab = read("bolum") === "salonlar" ? "salonlar" : "genel";
let hall = HALLS.includes(read("salon")) ? read("salon") : HALLS[0];
let picked = null; // seçilen adım; null: şimdi

function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key, value) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}
const sensorOf = (id) => data.sensors.find((sensor) => sensor.id === id);
const shown = () => sensorOf(tab === "genel" ? "genel" : hall);
const today = () => Math.floor(position(data, istanbulNow()) / stepsPerDay(data));
const pickedDay = () => (picked == null ? today() : Math.floor(picked / stepsPerDay(data)));

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}
function svg(tag, attributes, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function momentText() {
  if (picked == null) return "Şimdi";
  const date = stepTime(data, picked);
  return `${dayLabel(date, istanbulNow())} ${clock(date)}`;
}

/** Genelde binanın tamamı, salonda o salon. */
const crowdOf = (view, now) => (tab === "genel" ? reading(data, sensorOf("toplam"), picked, now) : view);

/** Sayılan olduğu gibi yazılır. Tahmin kişi kişi bilinemez; salonda 10'a, binada 50'ye yuvarlanır. */
function people({ count, from }) {
  const step = from !== "tahmin" ? 1 : tab === "genel" ? 50 : 10;
  const text = `${Math.max(step === 1 ? 0 : step, Math.round(count / step) * step).toLocaleString("tr-TR")} kişi`;
  return from === "tahmin" ? `~${text}` : text;
}

function renderReading() {
  const now = istanbulNow();
  const sensor = shown();
  const view = reading(data, sensor, picked, now);
  document.documentElement.dataset.level = view.kind;
  document.querySelector("meta[name=theme-color]").content = SKY[view.kind];

  const usual = view.from === "tahmin" ? "Genellikle " : "";
  $("moment").textContent = momentText();
  $("usual").textContent = usual;
  $("back").hidden = picked == null;
  $("source").hidden = picked != null || !["canli", "tahmin"].includes(view.from);
  $("source").dataset.from = view.from ?? "";
  $("source").textContent = view.from === "canli" ? "Canlı veri" : "Tahmini veri";
  const word = wordFor(view.kind, view.from);
  $("word").textContent = word;
  $("word").dataset.from = view.from ?? "";

  const numbers = [];
  const crowd = crowdOf(view, now);
  const said = view.count == null || crowd.count == null ? "" : people(crowd).replace("~", "yaklaşık ");
  let detail = said;
  if (view.before?.length) {
    // Liselerin kapalı olduğu gün, önceki cumartesilere bakılarak tahmin edilir.
    const day = view.saturdays ? "cumartesi"
      : dayName(picked == null ? now : stepTime(data, picked)).toLocaleLowerCase("tr");
    numbers.push(el("span", { className: "before" }, ...view.before.map((kind) => {
      const dot = el("i");
      dot.dataset.level = kind;
      return dot;
    })), el("span", {}, `önceki ${day}${/[aıou][^aıoueiöü]*$/.test(day) ? "lar" : "ler"}`));
    detail = [said, ...view.before.map((kind) => wordFor(kind, "olculen"))].filter(Boolean).join(", ");
  } else if (view.kind === "kapali") {
    const opens = nextOpening(data, sensor, picked ?? position(data, now));
    if (opens != null) {
      const date = stepTime(data, opens);
      const label = dayLabel(date, now);
      numbers.push(el("span", {}, "Açılış ", el("b", {}, clock(date)), label === "Bugün" ? "" : ` ${label}`));
    }
  }
  $("numbers").replaceChildren(...numbers);

  const parts = [...numbers.map((part) => part.textContent), detail].filter(Boolean);
  const spoken = `${momentText()}: ${usual}${word}. ${parts.join(", ")}`;
  $("chart").setAttribute("aria-valuetext", spoken);
  speak(spoken);
}

// Ekran okuyucuya sonucu, seçim durulunca söyle. Kaydırıcının değeri zaten okunur.
let speaking = 0;
function speak(text) {
  clearTimeout(speaking);
  speaking = setTimeout(() => {
    if (document.activeElement !== $("chart") && $("spoken").textContent !== text) {
      $("spoken").textContent = text;
    }
  }, 700);
}

function renderChart() {
  const box = $("chart");
  const { clientWidth: width, clientHeight: height } = box;
  if (!width || !height) return;
  const sensor = shown();
  const now = istanbulNow();
  const perDay = stepsPerDay(data);
  const first = pickedDay() * perDay;
  const nowAt = position(data, now) - first; // bugün değilse eksi
  const isToday = pickedDay() === today();
  const base = height - 2;
  const x = (step) => (step / perDay) * width;
  // Kalabalık sınırı aşan günde tepe, o günün zirvesine kadar yükselir.
  const ofDay = (list) => list.slice(first, first + perDay);
  const peak = Math.max(...ofDay(sensor.expected), ...ofDay(sensor.today), 0) * 1.04;
  const top = Math.max(sensor.full * HEADROOM, peak);
  const y = (count) => base - Math.min(1, count / top) * (base - 10);
  const open = (step) => isOpen(data, sensor, stepTime(data, first + step));

  // Çizgi sağ kenara, gece yarısına kadar gitsin. Orada günün son değeri durur:
  // ertesi günün ilk değeri kapalı bir saate denk gelebilir.
  const inDay = (step) => Math.min(step, perDay - 1);
  const points = (pick, from = 0, to = perDay + 1) => Array.from({ length: perDay + 1 }, (_, step) => {
    const count = step >= from && step < to && open(inDay(step)) ? pick(first + inDay(step)) : null;
    return count == null ? null : [x(step), y(count)];
  });
  // Bir çizginin tam "şimdi"deki noktası, iki yanındaki adımların arasından.
  const atNow = (pick) => {
    const [before, after] = [pick(first + Math.floor(nowAt)), pick(first + inDay(Math.ceil(nowAt)))];
    if (before == null || after == null || !open(Math.floor(nowAt))) return null;
    return [x(nowAt), y(before + (after - before) * (nowAt % 1))];
  };
  const line = (run, name) => svg("path", { d: smoothPath(run), class: name });
  const area = (run, name) =>
    svg("path", { d: `${smoothPath(run)}L${run.at(-1)[0]} ${base}L${run[0][0]} ${base}Z`, class: name });

  const live = isToday ? liveCount(data, sensor, now) : null;
  let real = isToday ? points((step) => measured(sensor, step), 0, nowAt) : [];
  const ahead = points((step) => sensor.expected[step], isToday ? nowAt : 0);
  // Gri çizgi: canlı sayı hiç karışmasa ne beklerdik.
  const usual = (step) => usualAt(data, sensor, step, now);
  const past = isToday ? points(usual, 0, nowAt) : [];
  const pastNow = isToday ? atNow(usual) : null;
  if (pastNow) past.splice(Math.ceil(nowAt), 0, pastNow);
  if (live != null && open(Math.floor(nowAt))) {
    const here = [x(nowAt), y(live)];
    real = joinNow(real, nowAt, here);
    ahead.splice(Math.ceil(nowAt), 0, here); // tahmin, ölçümün bittiği yerden başlasın
  } else if (isToday) {
    // Canlı sayı yoksa geçmiş ve gelecek, tahminin şimdiki noktasında buluşsun.
    if (pastNow) ahead.splice(Math.ceil(nowAt), 0, pastNow);
  }

  const stops = [[0, "--rahat"], [data.tight - 0.04, "--rahat"], [data.tight + 0.04, "--zor"],
    [data.risky - 0.04, "--zor"], [data.risky + 0.04, "--sans"]];
  const ramp = svg("linearGradient",
    { id: "ramp", gradientUnits: "userSpaceOnUse", x1: 0, x2: 0, y1: base, y2: y(top) },
    ...stops.map(([share, color]) =>
      svg("stop", { offset: (share * sensor.full) / top, class: color.slice(2) })));

  // Aralık yarım saatlik parçalar hâlinde öğrenildiği için basamaklı; göze yumuşat.
  const soft = (edge) => (step) => {
    const near = [-3, -2, -1, 0, 1, 2, 3].map((k) => step + k)
      .filter((s) => s >= first && s < first + perDay && edge[s] != null);
    if (edge[step] == null) return null;
    const gap = near.reduce((sum, s) => sum + edge[s] - sensor.expected[s], 0) / near.length;
    return Math.max(0, sensor.expected[step] + gap);
  };
  const high = points(soft(sensor.high), isToday ? nowAt : 0);
  const low = points(soft(sensor.low), isToday ? nowAt : 0);
  if (live != null && open(Math.floor(nowAt))) {
    for (const edge of [high, low]) edge.splice(Math.ceil(nowAt), 0, [x(nowAt), y(live)]);
  } else if (isToday) {
    for (const [side, edge] of [[high, sensor.high], [low, sensor.low]]) {
      const here = atNow(soft(edge));
      if (here) side.splice(Math.ceil(nowAt), 0, here);
    }
  }
  const lows = runs(low);
  const range = runs(high).map((run, i) =>
    svg("path", { class: "range", d: `${smoothPath(run)}L${smoothPath([...lows[i]].reverse()).slice(1)}Z` }));

  const parts = [
    svg("defs", {}, ramp),
    ...range,
    ...runs(past).map((run) => line(run, "past")),
    ...runs(ahead).flatMap((run) => [area(run, "hint"), line(run, "ahead")]),
    ...runs(real).flatMap((run) => [area(run, "fill"), line(run, "real")]),
  ];

  const at = picked == null ? nowAt : picked - first;
  const view = reading(data, sensor, picked, now);
  parts.push(svg("line", { class: "cursor", x1: x(at), x2: x(at), y1: 0, y2: base }));
  if (view.count != null) {
    const spot = { cx: x(at), cy: y(view.count) };
    if (view.from === "canli") parts.push(svg("circle", { ...spot, r: 7, class: "pulse" }));
    parts.push(svg("circle", { ...spot, r: 7, class: view.from === "tahmin" ? "dot guess" : "dot" }));
    // Kişi sayısı noktanın yanında, boş bir yerde durur.
    const crowd = crowdOf(view, now);
    if (crowd.count != null) {
      const text = people(crowd);
      const letter = matchMedia("(min-width: 700px) and (min-height: 501px)").matches ? 8.8 : 7.8;
      const size = { width: text.length * letter, height: 12 };
      const { left, y: line } = placeLabel({ x: spot.cx, y: spot.cy }, size,
        [past, ahead, real].flatMap(runs), { width, height: base });
      const onLeft = left + size.width / 2 < spot.cx;
      parts.push(svg("text", { x: onLeft ? left + size.width : left, y: line,
        "text-anchor": onLeft ? "end" : "start", class: "crowd" }, text));
    }
  }
  box.replaceChildren(svg("svg", { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: "none", "aria-hidden": "true" }, ...parts));
  box.setAttribute("aria-valuemax", perDay - 1);
  box.setAttribute("aria-valuenow", Math.min(perDay - 1, Math.round(at)));
}

function renderDays() {
  const perDay = stepsPerDay(data);
  const first = today();
  const count = Math.max(0, shown().expected.length / perDay - first);
  const holder = $("days");
  while (holder.childElementCount > count) holder.lastElementChild.remove();
  while (holder.childElementCount < count) {
    const button = el("button", { type: "button" }, el("span"), el("i"));
    button.addEventListener("click", () => pickDay(Number(button.dataset.day)));
    holder.append(button);
  }
  [...holder.children].forEach((button, i) => {
    const day = first + i;
    const date = stepTime(data, day * perDay);
    button.dataset.day = day;
    const crowd = dayLevel(data, shown(), day);
    button.dataset.level = crowd;
    button.firstElementChild.textContent = i ? shortDay(date) : "Bugün";
    button.setAttribute("aria-label", `${dayLabel(date, istanbulNow())}, ${wordFor(crowd, "tahmin")}`);
    button.setAttribute("aria-pressed", day === pickedDay());
  });
}

function renderTabs() {
  document.documentElement.dataset.tab = tab;
  for (const button of document.querySelectorAll("nav button")) {
    if (button.dataset.tab === tab) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  for (const button of $("halls").children) button.setAttribute("aria-pressed", button.dataset.hall === shown().id);
}

function render() {
  if (!data) return;
  const past = picked != null && picked < today() * stepsPerDay(data);
  if (past || picked >= shown().expected.length) picked = null;
  renderTabs();
  renderDays();
  renderReading();
  renderChart();
}

function show(nextTab, nextHall = hall) {
  tab = nextTab;
  hall = nextHall;
  write("bolum", tab);
  write("salon", hall);
  render();
}

function pickDay(day) {
  const perDay = stepsPerDay(data);
  if (day === today()) {
    picked = null;
  } else {
    // Aynı saatte kal; o saat kapalıysa öğleden sonraya geç.
    const hour = (picked ?? currentStep(data, istanbulNow())) % perDay;
    picked = day * perDay + hour;
    if (!isOpen(data, shown(), stepTime(data, picked))) picked = day * perDay + (14 / 24) * perDay;
  }
  render();
}

function pickAt(step) {
  const perDay = stepsPerDay(data);
  const day = pickedDay();
  const nowAt = position(data, istanbulNow());
  const target = day * perDay + Math.max(0, Math.min(perDay - 1, Math.round(step)));
  const next = day === today() && Math.abs(target - nowAt) <= 0.5 ? null : target;
  if (next === picked) return;
  picked = next;
  render();
}

function listen() {
  const chart = $("chart");
  const under = (event) => {
    const box = chart.getBoundingClientRect();
    return ((event.clientX - box.left) / box.width) * stepsPerDay(data);
  };
  // Fare gösterdiği yere gider. Parmak noktayı tutmaz, bulunduğu yerden iter: grafiğin
  // neresinden kaydırılırsa kaydırılsın nokta o kadar yol alır. Çift dokununca oraya gider.
  let grip = null; // süren hareket: { id, mouse, x, at, moved }
  let tap = null; // son kısa dokunuş: { x, time }
  chart.addEventListener("pointerdown", (event) => {
    if (!data || grip) return;
    chart.setPointerCapture(event.pointerId);
    const mouse = event.pointerType === "mouse";
    const twice = tap && event.timeStamp - tap.time < DOUBLE_TAP && Math.abs(event.clientX - tap.x) < 30;
    tap = null;
    const jump = mouse || twice;
    const at = jump ? under(event) : (picked ?? position(data, istanbulNow())) % stepsPerDay(data);
    grip = { id: event.pointerId, mouse, x: event.clientX, at, moved: jump };
    if (jump) pickAt(at);
  });
  chart.addEventListener("pointermove", (event) => {
    if (grip?.id !== event.pointerId) return;
    if (grip.mouse) { pickAt(under(event)); return; }
    if (!grip.moved) {
      const way = event.clientX - grip.x;
      if (Math.abs(way) < SLOP) return;
      grip.moved = true;
      grip.x += Math.sign(way) * SLOP;
    }
    const perDay = stepsPerDay(data);
    const by = ((event.clientX - grip.x) / chart.clientWidth) * perDay;
    grip.x = event.clientX;
    // Kenarda biriken yol sayılmaz; geri dönünce nokta hemen kıpırdar.
    grip.at = Math.max(0, Math.min(perDay - 1, grip.at + by));
    pickAt(grip.at);
  });
  for (const end of ["pointerup", "pointercancel"]) {
    chart.addEventListener(end, (event) => {
      if (grip?.id !== event.pointerId) return;
      if (end === "pointerup" && !grip.moved) tap = { x: event.clientX, time: event.timeStamp };
      grip = null;
    });
  }
  chart.addEventListener("keydown", (event) => {
    if (!data) return;
    const perDay = stepsPerDay(data);
    const here = (picked ?? currentStep(data, istanbulNow())) % perDay;
    const target = {
      ArrowLeft: here - 1, ArrowDown: here - 1, ArrowRight: here + 1, ArrowUp: here + 1,
      PageDown: here - 4, PageUp: here + 4, Home: 0, End: perDay - 1,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    // "Şimdi"den bir adım ötesi yine şimdiye yuvarlanmasın.
    const before = picked;
    pickAt(target);
    if (picked === before) pickAt(target + Math.sign(target - here));
  });
  for (const button of document.querySelectorAll("nav button")) {
    button.addEventListener("click", () => show(button.dataset.tab));
  }
  $("back").addEventListener("click", () => { picked = null; render(); chart.focus({ preventScroll: true }); });
  $("info").addEventListener("click", () => {
    $("broken").hidden = !data || !shown().problem;
    $("about").showModal();
    $("about").focus(); // yoksa tarayıcı ilk linki seçili açıyor
  });
  $("about").addEventListener("click", (event) => { if (event.target === $("about")) $("about").close(); });
  new ResizeObserver(() => data && renderChart()).observe(chart);
  // Önce eldekini şimdiye göre çiz; ağ yavaşsa eski sayı "canlı" diye kalmasın.
  const refresh = () => { if (!document.hidden) { render(); load(); } };
  document.addEventListener("visibilitychange", refresh);
  setInterval(refresh, REFRESH);
}

function buildHalls() {
  // "Genel" burada yalnız geniş ekranda görünür; telefonda alttaki sekmede.
  $("halls").replaceChildren(...["genel", ...HALLS].map((id) => {
    const button = el("button", { type: "button" }, id === "genel" ? "Genel" : sensorOf(id).name);
    button.dataset.hall = id;
    button.addEventListener("click", () => (id === "genel" ? show("genel") : show("salonlar", id)));
    return button;
  }));
}

async function load() {
  try {
    const response = await fetch("/data/live.json", { cache: "no-cache", signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const fresh = await response.json();
    // Yeni dosya yeni günden başlayabilir; seçili anı koru.
    if (data && picked != null) picked = Math.round(position(fresh, stepTime(data, picked)));
    data = fresh;
    if (!$("halls").childElementCount) buildHalls();
  } catch (error) {
    console.error(error);
    if (!data) $("word").textContent = "Bağlantı yok";
  }
  render();
}

// Çerez ve kimlik yok: "bugün ilk geliş mi" bilgisi tarayıcıda durur, sunucu
// yalnızca sayar. GitHub Pages sayamadığı için oradan gelenleri evdeki sunucu
// sayar; ona ulaşılamazsa sayfa etkilenmez. Caddyfile ve pages.py buna izin verir.
const COUNTER = location.hostname.endsWith(".github.io") ? "https://millet.gurcan.keenetic.name" : "";
function countVisit() {
  const day = istanbulNow().toISOString().slice(0, 10);
  const send = (path) => fetch(COUNTER + path, { method: "POST", mode: "no-cors", keepalive: true }).catch(() => {});
  send("/say/ziyaret");
  if (read("son-gelis") !== day && write("son-gelis", day)) send("/say/kisi");
}

listen();
load();
countVisit();
navigator.serviceWorker?.register("/sw.js").catch(console.error);
