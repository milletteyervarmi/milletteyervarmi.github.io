// Ekrandan bağımsız hesaplar. Testleri: tests/logic.test.js

const DAY_NAMES = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
const SEVERITY = ["rahat", "zor", "sans"];
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const STALE_AFTER = 45 * MINUTE; // bundan eski okuma "şu an" sayılmaz

// Sunucu saatleri dilimsiz Türkiye saati olarak yollar. Ziyaretçi başka bir
// ülkede olsa da kütüphanenin saati geçerli, o yüzden UTC gibi taşıyoruz.
export const parseLocal = (text) => new Date(`${text}:00Z`);
export const istanbulNow = (now = Date.now()) => new Date(now + 180 * MINUTE);

export const stepsPerDay = (data) => (24 * 60) / data.step_minutes;
export const stepTime = (data, step) =>
  new Date(parseLocal(data.start).getTime() + step * data.step_minutes * MINUTE);

/** Bir anın adım cinsinden yeri; küsuratlı olabilir. */
export const position = (data, moment) =>
  (moment - parseLocal(data.start)) / (data.step_minutes * MINUTE);

export const clock = (date) => date.toISOString().slice(11, 16);

export function dayLabel(date, today) {
  const days = Math.floor(date / DAY) - Math.floor(today / DAY);
  if (days === 0) return "Bugün";
  return days === 1 ? "Yarın" : dayName(date);
}

export const dayName = (date) => DAY_NAMES[date.getUTCDay()];
export const shortDay = (date) =>
  ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"][date.getUTCDay()];

export function level(data, sensor, count) {
  const ratio = count / sensor.full;
  if (ratio < data.tight) return "rahat";
  return ratio < data.risky ? "zor" : "sans";
}

/** Salon bu saatte açık mı? closes 26 ise ertesi gün 02:00'ye kadar demektir. */
export function isOpen(data, sensor, date) {
  const closed = (moment) =>
    data.closures.some(([start, end]) => parseLocal(start) <= moment && moment < parseLocal(end));
  if (closed(date)) return false;
  const hour = date.getUTCHours() + date.getUTCMinutes() / 60;
  if (date.getUTCDay() === 1 && hour < 12) return false;
  if (hour >= sensor.opens && hour < sensor.closes) return true;
  const midnight = Math.floor(date / DAY) * DAY;
  return hour + 24 < sensor.closes && !closed(new Date(midnight - MINUTE)); // dünden sarkan saatler
}

/** Şu anki güvenilir sayı; yoksa null. */
export function liveCount(data, sensor, now) {
  if (sensor.problem || sensor.estimate == null || !data.read_at) return null;
  return now - parseLocal(data.read_at) <= STALE_AFTER ? sensor.estimate : null;
}

/** Bugün gerçekten ölçülmüş sayı; yoksa null. */
export const measured = (sensor, step) => sensor.today[step] ?? null;

/**
 * Ölçülen çizgiyi `here`e, şu anki noktaya bağla. Saat yarımı geçince yeni dosya
 * gelene kadar son adım boştur; o kısa boşluk atlanır, uzun kesinti atlanmaz.
 */
export function joinNow(points, nowAt, here) {
  const last = points.findLastIndex(Boolean);
  const end = last >= 0 && nowAt - last < 2.5 ? last + 1 : Math.ceil(nowAt);
  return [...points.slice(0, end), here];
}

/**
 * Normalde ne beklerdik? Dosyanın yazıldığı andan sonraki `expected` canlı sayıyla
 * düzeltilmiştir; o adımların düzeltilmemiş hali `usual`da, sırayla durur.
 */
export function usualAt(data, sensor, step, now) {
  if (liveCount(data, sensor, now) == null) return sensor.expected[step] ?? null;
  const slots = data.step_minutes / 15;
  const adjusted = Math.ceil(Math.floor(position(data, parseLocal(data.generated_at)) * slots) / slots);
  return (step < adjusted ? sensor.expected[step] : sensor.usual?.[step - adjusted]) ?? null;
}

/** Şimdinin adımı; gece yarısına az kala bile bugünün içinde kalır. */
export function currentStep(data, now) {
  const at = position(data, now);
  const perDay = stepsPerDay(data);
  return Math.min(Math.round(at), Math.floor(at / perDay) * perDay + perDay - 1);
}

/** Önceki haftalarda aynı gün ve saat nasıldı? Eskiden yeniye seviyeler. */
const beforeAt = (data, sensor, step) => [...(sensor.before[step] ?? "")].map((code) => SEVERITY[code]);

/** İki adım arasındaki bir anda, çizginin tam o noktadaki değeri. */
function expectedAt(data, sensor, at) {
  const before = Math.floor(at);
  const [a, b] = [sensor.expected[before], sensor.expected[before + 1]];
  if (a == null) return null;
  const sameDay = (before + 1) % stepsPerDay(data) !== 0;
  return b == null || !sameDay ? a : a + (b - a) * (at - before);
}

/**
 * Seçilen anda ne diyeceğiz? `step` null ise "şimdi".
 * from: "canli" (şu anki sayı), "olculen" (geçmişteki sayı) ya da "tahmin".
 */
export function reading(data, sensor, step, now) {
  const date = step == null ? now : stepTime(data, step);
  if (!isOpen(data, sensor, date)) return { kind: "kapali" };
  const known = step == null ? liveCount(data, sensor, now) : measured(sensor, step);
  const past = step != null && step < position(data, now);
  const count = known ?? (past ? usualAt(data, sensor, step, now) : expectedAt(data, sensor, step ?? position(data, now)));
  if (count == null) return { kind: "bilinmiyor" };
  const from = known == null ? "tahmin" : step == null ? "canli" : "olculen";
  const kind = level(data, sensor, count);
  const at = step ?? currentStep(data, now);
  const saturdays = sensor.saturdays?.includes(at) ?? false;
  return { kind, count, from, before: beforeAt(data, sensor, at), saturdays };
}

/** Kapalıyken: yeniden ne zaman açılıyor? Eldeki günlerde açılmıyorsa null. */
export function nextOpening(data, sensor, from) {
  for (let step = Math.ceil(from); step < sensor.expected.length; step++) {
    if (isOpen(data, sensor, stepTime(data, step))) return step;
  }
  return null;
}

/** Günün en kalabalık anı hangi seviyede? */
export function dayLevel(data, sensor, day) {
  const perDay = stepsPerDay(data);
  let worst = -1;
  let open = false;
  for (let step = day * perDay; step < (day + 1) * perDay; step++) {
    if (!isOpen(data, sensor, stepTime(data, step))) continue;
    open = true;
    const count = measured(sensor, step) ?? sensor.expected[step];
    if (count == null) continue;
    worst = Math.max(worst, SEVERITY.indexOf(level(data, sensor, count)));
  }
  return SEVERITY[worst] ?? (open ? "bilinmiyor" : "kapali");
}

/** Noktalardan geçen yumuşak SVG yolu. */
export function smoothPath(points) {
  if (!points.length) return "";
  const at = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
  const f = (n) => n.toFixed(1);
  let path = `M${f(points[0][0])} ${f(points[0][1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    // Eğri iki noktanın arasından taşmasın; sayım olmayan bir tepe çizmeyelim.
    const hold = (y) => Math.min(Math.max(y, Math.min(b[1], c[1])), Math.max(b[1], c[1]));
    path += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(hold(b[1] + (c[1] - a[1]) / 6))}`
      + ` ${f(c[0] - (d[0] - b[0]) / 6)} ${f(hold(c[1] - (d[1] - b[1]) / 6))} ${f(c[0])} ${f(c[1])}`;
  }
  return path;
}

/** Boşlukları atlayıp kesintisiz parçalara böl. */
export function runs(points) {
  const result = [[]];
  for (const point of points) {
    if (point) result.at(-1).push(point);
    else if (result.at(-1).length) result.push([]);
  }
  return result.filter((run) => run.length);
}

/**
 * Noktanın yanındaki yazı nereye konsun? Çizgilere değmeyen en yakın boşluk.
 * `lines`: [x, y] noktalarından çizgiler. Dönen y, yazının taban çizgisi.
 */
export function placeLabel(dot, size, lines, bounds) {
  const segments = lines.flatMap((line) => line.slice(1).map((end, i) => [line[i], end]));
  const touches = (left, y) => segments.some(([[x1, y1], [x2, y2]]) => {
    const [from, to] = [Math.max(x1, left - 4), Math.min(x2, left + size.width + 4)];
    if (from > to) return false;
    const at = (x) => (x2 === x1 ? y1 : y1 + ((y2 - y1) * (x - x1)) / (x2 - x1));
    const [high, low] = [Math.min(at(from), at(to)), Math.max(at(from), at(to))];
    return low > y - size.height - 5 && high < y + 8;
  });
  const last = bounds.width - 4 - size.width;
  const sides = [dot.x + 14, dot.x - 14 - size.width];
  const fitting = sides.filter((left) => left >= 4 && left <= last);
  // Yanlarda yer yoksa kenara yaslanır, noktanın üstüne ya da altına taşabilir.
  const pushed = sides.filter((left) => !fitting.includes(left)).map((left) => Math.max(4, Math.min(last, left)));
  const shifts = [-14, 28, -30, 44, -46, 60, -62, -78, -94];
  const spots = [fitting, pushed].flatMap((lefts) => shifts.flatMap((shift) => lefts.map((left) => [left, dot.y + shift])))
    .filter(([, y]) => y >= size.height + 4 && y <= bounds.height - 8);
  const [left, y] = spots.find(([l, h]) => !touches(l, h)) ?? spots[0] ?? [dot.x + 14, size.height + 4];
  return { left, y };
}
