// Tennis: is it good to play, when to restring, and the headlines.
const MAX_SESSIONS = 10, MAX_DAYS = 60;   // restring after 10 days of tennis or 60 days, whichever comes first
const FULL = { maxWidth: "infinity", maxHeight: "infinity" }, LEFT = { textAlign: "leading", maxWidth: "infinity", frameAlign: "leading" };
const INK = "#FFFFFF", GRAY = "#FFFFFFC4", BALL = "#DDF247", PALE = "#FFFFFF47", P = (light, dark) => ({ light, dark });
const GROUND = P("#124A86", "#0C2F57");
const HOUR = 3600000, DAY = 86400000, WAIT = DAY, OLD = 2 * WAIT + HOUR;
const dayAt = (year, month, day) => Date.UTC(year, month - 1, day) / DAY;
const FORMATS = new Map(), formatOf = (locale, options) => { const key = locale + JSON.stringify(options); if (!FORMATS.has(key)) FORMATS.set(key, new Intl.DateTimeFormat(locale, options)); return FORMATS.get(key); };
const dayOf = (when, zone) => {
  if (typeof when === "string" && /^\d{4}-\d{2}-\d{2}([T ][\d:.]+)?$/.test(when)) return dayAt(+when.slice(0, 4), +when.slice(5, 7), +when.slice(8, 10));
  if (typeof when === "number" && Math.abs(when) < 1e7) return when;
  const date = new Date(typeof when === "number" && when >= 1e9 && when < 4e9 ? when * 1000 : when ?? NaN), p = {};
  if (isNaN(date)) return NaN;
  for (const { type, value } of formatOf("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date)) p[type] = +value;
  return dayAt(p.year, p.month, p.day);
};
const sayDay = (day, locale, options = { weekday: "short", month: "short", day: "numeric" }) => formatOf(locale, { ...options, timeZone: "UTC" }).format(new Date(day * DAY));
const count = (n, one, many = one + "s") => n + " " + (+n === 1 ? one : many);
const midnights = (now, n = 3) => Array.from({ length: n }, (_, i) => { const d = new Date(now); return { at: new Date(d.getFullYear(), d.getMonth(), d.getDate() + i + 1).getTime() + 1000, state: {} }; });

const t = (s, font, weight = "regular", o = {}) => Text(String(s), { font, weight, color: INK, lineLimit: 1, ...o });
const second = (s, font = 13, o = {}) => t(s, font, "regular", { color: GRAY, ...o });

// THE FEED: dates only, from the calendar. A date with no value is "0000-00-00".
const goodDay = v => { const d = typeof v === "string" && !v.startsWith("0000") ? dayOf(v) : NaN; return isNaN(d) ? 0 : d; };

// WEATHER, from the hours of the forecast: [ms, celsius, rain %, wind km/h, WMO code, daylight]
const kindOf = c => (c <= 1 ? "clear" : c === 2 ? "partly" : c === 3 ? "cloud" : c <= 48 ? "fog" : c <= 57 ? "drizzle" : c <= 67 ? "rain" : c <= 77 ? "snow" : c <= 82 ? "rain" : c <= 86 ? "snow" : "storm");
const GLYPH = { clear: "sun", partly: "cloud-sun", cloud: "cloud", fog: "cloud-fog", drizzle: "cloud-rain", rain: "cloud-rain", snow: "cloud-snow", storm: "cloud-lightning" };
const SAY = { clear: "Clear", partly: "Partly cloudy", cloud: "Cloudy", fog: "Fog", drizzle: "Drizzle", rain: "Rain", snow: "Snow", storm: "Storm" };
const verdictOf = h => (h[2] >= 40 || h[4] >= 51 ? "Too wet" : h[3] >= 28 ? "Too windy" : h[1] >= 36 ? "Too hot" : h[1] <= 4 ? "Too cold" : h[5] ? "Good to play" : "Dry, dark out");
const good = h => verdictOf(h) === "Good to play";
const sky = (h, font) => { const k = kindOf(h[4]), night = !h[5] && k === "clear"; return Icon(night ? "moon" : GLYPH[k], { font, style: "fill", color: night || k !== "clear" ? INK : BALL, label: SAY[k] }); };
const degrees = (ctx, h) => (ctx.units.temperature === "fahrenheit" ? Math.round(h[1] * 1.8 + 32) + "°F" : Math.round(h[1]) + "°C");
const wind = (ctx, h) => (ctx.units.system === "metric" ? Math.round(h[3]) + " km/h" : Math.round(h[3] / 1.609) + " mph");
const clock = (ctx, ms) => formatOf(ctx.locale, { hour: "numeric", hour12: ctx.units.hours !== 24, timeZone: ctx.timeZone }).format(new Date(ms));
const hoursOf = ctx => (ctx.state.hours || []).filter(h => h[0] > ctx.now - HOUR);
const windowOf = (ctx, hours) => {
  const a = hours.findIndex(good);
  if (a < 0) return "No good hours ahead";
  let b = a; while (b + 1 < hours.length && good(hours[b + 1])) b++;
  const end = clock(ctx, hours[b][0] + HOUR);
  if (a === 0) return "Good until " + end;
  return (dayOf(hours[a][0], ctx.timeZone) > dayOf(ctx.now, ctx.timeZone) ? sayDay(dayOf(hours[a][0], ctx.timeZone), ctx.locale, { weekday: "short" }) + " " : "Best ") + clock(ctx, hours[a][0]) + " to " + end;
};

// RESTRING: the last one is the newer of the calendar's and the tap's.
const strings = ctx => {
  const s = ctx.state, today = dayOf(ctx.now, ctx.timeZone), last = Math.max(s.calRestrung || 0, s.tapped || 0);
  const undo = s.tapped === today, old = s.at > 0 && ctx.now - s.at >= OLD;
  const booked = s.booked >= today ? "Booked " + sayDay(s.booked, ctx.locale, { month: "short", day: "numeric" }) : "";
  if (!last) return { worn: 0, undo, old, title: booked || "No restring yet", short: booked || "No restring yet", line: "10 plays or 60 days" };
  const played = (s.sessions || []).filter(d => d > last && d <= today).length, days = today - last;
  const share = Math.max(played / MAX_SESSIONS, days / MAX_DAYS), due = share >= 1;
  const by = sayDay(last + MAX_DAYS, ctx.locale, { month: "short", day: "numeric" });
  return { worn: due ? MAX_SESSIONS : Math.min(MAX_SESSIONS - 1, Math.round(share * MAX_SESSIONS)), due, undo, old, title: booked || (due ? "Restring now" : "Restring by " + by), short: booked || (due ? "Restring now" : "Restring " + by),
    line: due ? count(played, "play") + ", " + count(days, "day") : played + " of " + MAX_SESSIONS + " plays" };
};
// The racket's head: 10 main strings, the worn ones in the ball's yellow.
const racket = (h, worn) => {
  const w = Math.round(h * 0.8), at = i => (i + 1) / (MAX_SESSIONS + 1), half = v => Math.sqrt(1 - (2 * v - 1) ** 2) / 2;
  const mains = ids => ids.flatMap(i => [["M", at(i), 0.5 - half(at(i))], ["L", at(i), 0.5 + half(at(i))]]);
  const ids = Array.from({ length: MAX_SESSIONS }, (_, i) => i), rows = [0.14, 0.26, 0.38, 0.5, 0.62, 0.74, 0.86], thin = h > 60 ? 2 : 1.5;
  const box = { width: w, height: h };
  return ZStack({ ...box, label: "String wear" },
    Path({ d: rows.flatMap(y => [["M", 0.5 - half(y), y], ["L", 0.5 + half(y), y]]), stroke: PALE, lineWidth: 1, ...box }),
    worn < MAX_SESSIONS ? Path({ d: mains(ids.slice(worn)), stroke: "#FFFFFF80", lineWidth: thin, ...box }) : null,
    worn > 0 ? Path({ d: mains(ids.slice(0, worn)), stroke: BALL, lineWidth: thin + 1, ...box }) : null,
    Ellipse({ stroke: INK, lineWidth: h > 60 ? 4 : 3, ...box }));
};
const age = (s, z) => HStack({ spacing: 4, maxWidth: "infinity" }, second("Checked", z), Text({ date: s.at, style: "relative", font: z, color: GRAY, lineLimit: 1, ...LEFT }));
const restringRow = (ctx, h, z = 15) => { const r = strings(ctx);
  return HStack({ spacing: 12, height: h, maxWidth: "infinity" }, racket(h, r.worn),
    VStack({ align: "leading", spacing: z > 13 ? 6 : 4, ...LEFT }, t(r.title, z, "semibold", { color: r.due ? BALL : INK, minScale: 0.85, ...LEFT }), r.old ? age(ctx.state, 13) : second(r.line, 13, { minScale: 0.85, ...LEFT })),
    Button({ action: "restrung" }, t(r.undo ? "Undo" : "Restrung", 13, "semibold", { color: "#0C2F57", background: BALL, width: 84, height: 32, clip: "capsule", margin: { trailing: -4 } }))); };
const refresh = () => Button({ action: "refresh" }, Icon("arrow-clockwise", { label: "Refresh", font: 17, color: GRAY, width: 32, height: 32, frameAlign: "trailing" }));
const news = (ctx, title, rowH, z, lines) => { const list = ctx.state.news || [];
  if (!list.length) return VStack({ align: "leading", spacing: 4, ...FULL, frameAlign: "topLeading" }, HStack({ height: 32, maxWidth: "infinity" }, t(title, z, "semibold", LEFT), refresh()), second("No headlines now", 13, LEFT));
  return ZStack({ align: "topTrailing", ...FULL }, List({ id: "news", spacing: 0 }, Header({ height: 32, padding: { trailing: 32 } }, t(title, z, "semibold", { minScale: 0.85, ...LEFT })),
    list.map(n => Link(n.url, VStack({ align: "leading", spacing: 4, height: rowH, maxWidth: "infinity", frameAlign: "leading" }, t(n.title, 13, "regular", { lineLimit: lines, ...LEFT }))))), refresh()); };
const weather = (ctx, big) => { const hours = hoursOf(ctx), h = hours[0];
  if (h && big < 60) return HStack({ spacing: 12, height: big, maxWidth: "infinity" }, t(degrees(ctx, h), 34, "bold", { accentable: true, contentTransition: "numericText", fixedSize: true }),
    VStack({ align: "leading", spacing: 6, ...LEFT }, HStack({ spacing: 6 }, t(verdictOf(h), 15, "semibold", { color: good(h) ? BALL : INK }), sky(h, 17)), second(windowOf(ctx, hours), 13, LEFT)),
    VStack({ align: "trailing", spacing: 6 }, second(wind(ctx, h), 13, { height: 20 }), second(h[2] + "% rain", 13)));
  if (!h) return HStack({ spacing: 16, height: big, maxWidth: "infinity" }, Icon("tennis-ball", { font: big < 60 ? 34 : 48, style: "duotone", color: INK, fill: BALL }), VStack({ align: "leading", spacing: 4, ...LEFT }, t("No weather", 20, "bold", LEFT), second("Needs your location", 15, LEFT)));
  return HStack({ spacing: 16, height: big, maxWidth: "infinity" }, VStack({ align: "leading", spacing: 2 }, t(degrees(ctx, h), 48, "bold", { accentable: true, contentTransition: "numericText", fixedSize: true })),
    VStack({ align: "leading", spacing: 6, ...LEFT }, HStack({ spacing: 6 }, t(verdictOf(h), 17, "bold", { color: good(h) ? BALL : INK }), sky(h, 17)), second(windowOf(ctx, hours), 15, { minScale: 0.87, ...LEFT }), second("Wind " + wind(ctx, h) + ", rain " + h[2] + "%", 15, { minScale: 0.87, ...LEFT }))); };
// The next hours, every second one: when, sky, degrees, wind.
const ahead = (ctx, h, n) => { const list = hoursOf(ctx).filter((_, i) => i % 2 === 1).slice(0, n);
  if (!list.length) return second("The next hours show here", 13, { height: h, ...LEFT });
  return HStack({ spacing: 0, height: h, maxWidth: "infinity" }, list.map(x => VStack({ spacing: 3, maxWidth: "infinity" }, second(clock(ctx, x[0]), 13), sky(x, 17), t(degrees(ctx, x), 13, "semibold"), second(wind(ctx, x), 13)))); };

const plain = v => v.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
const field = (item, name) => plain((item.match(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">")) || [])[1] || "");
const get = async (url, name) => { const r = await fetch(url); if (!r.ok) throw new Error("HTTP " + r.status + " for " + name + ": " + (await r.text()).slice(0, 200)); return r; };
const readNews = async zone => (await (await get("https://www.espn.com/espn/rss/tennis/news", "headlines")).text()).split("<item>").slice(1)
  .map(i => ({ title: field(i, "title"), url: field(i, "link"), day: dayOf(new Date(field(i, "pubDate").replace("EST", "-0500").replace("EDT", "-0400")), zone) || 0 }))
  .filter(n => n.title && n.url.startsWith("https://www.espn.com/")).sort((a, b) => b.day - a.day).slice(0, 12);
const readHours = async p => {
  const d = await (await get("https://api.open-meteo.com/v1/forecast?latitude=" + p.latitude.toFixed(2) + "&longitude=" + p.longitude.toFixed(2) + "&hourly=temperature_2m,precipitation_probability,wind_speed_10m,weather_code,is_day&forecast_days=3&timeformat=unixtime&timezone=auto", "weather")).json(), h = d?.hourly;
  if (!Array.isArray(h?.time) || !Array.isArray(h.temperature_2m)) throw new Error("weather: no hours");
  return h.time.map((s, i) => [s * 1000, h.temperature_2m[i], h.precipitation_probability?.[i] ?? 0, h.wind_speed_10m?.[i] ?? 0, h.weather_code?.[i] ?? 3, h.is_day?.[i] ?? 1]).filter(x => typeof x[1] === "number" && x[0] > Date.now() - 2 * HOUR).slice(0, 36);
};

widget = {
  layout: 2,
  initialState: { at: 0, calRestrung: 0, booked: 0, sessions: [], tapped: 0, before: 0, hours: [], news: [] },
  refreshMinutes: 60,
  async load(ctx) {
    const s = ctx.state, d = storage.get("data", null), at = d && typeof d.at === "string" ? Date.parse(d.at) : NaN;
    s.at = isNaN(at) ? 0 : at;
    s.calRestrung = goodDay(d?.restrung);
    s.booked = goodDay(d?.booked);
    s.sessions = [...new Set((Array.isArray(d?.sessions) ? d.sessions : []).map(goodDay).filter(Boolean))].slice(-150);
    let place = null, noPlace = null;
    try { place = await location.current({ maxAge: 1800 }); } catch (e) { noPlace = e; }
    const [n, w] = await Promise.allSettled([readNews(ctx.timeZone), place ? readHours(place) : Promise.reject(noPlace)]);
    if (n.status === "fulfilled") s.news = n.value;
    if (w.status === "fulfilled") s.hours = w.value; else if (noPlace) s.hours = [];
    if (n.status === "rejected" && w.status === "rejected") throw noPlace || w.reason;
  },
  timeline(ctx) {
    const next = Math.ceil((ctx.now + 1) / HOUR) * HOUR, list = [0, 1, 2, 3, 5, 7].map(i => ({ at: next + i * HOUR, state: {} })).concat(midnights(ctx.now, 2));
    if (ctx.state.at) list.push({ at: Math.max(ctx.state.at + OLD, ctx.now + 60000), state: {} });
    return list.sort((a, b) => a.at - b.at);
  },
  actions: {
    // Restrung today, or take that back.
    async restrung(ctx) { const s = ctx.state, today = dayOf(ctx.now, ctx.timeZone); if (s.tapped === today) { s.tapped = s.before; s.before = 0; } else { s.before = s.tapped; s.tapped = today; } },
    async refresh(ctx) { return widget.load(ctx); },
  },
  leftOut: { small: ["refresh", "restrung"] },
  render(ctx) {
    const f = ctx.family, H = ctx.height, root = { containerBackground: { linear: [GROUND, GROUND] }, tint: BALL, color: INK, padding: 4, spacing: 0, align: "leading", ...FULL };
    if (f === "small") { const h = hoursOf(ctx)[0], r = strings(ctx), rowH = H - 40 - 20 - 34;
      // Page 1 is the strings, the next pages are the headlines.
      const first = HStack({ spacing: 12, height: rowH, maxWidth: "infinity" }, racket(56, r.worn), r.old ? VStack({ align: "leading", spacing: 4, ...LEFT }, t("Calendar age", 13, "semibold", { lineLimit: 2, ...LEFT }), Text({ date: ctx.state.at, style: "relative", font: 13, color: GRAY, lineLimit: 2, ...LEFT })) : t(r.short, 13, "semibold", { lineLimit: 3, color: r.due ? BALL : INK, ...LEFT }));
      return VStack(root, HStack({ height: 20, maxWidth: "infinity" }, t(h ? verdictOf(h) : "No weather", 15, "semibold", { color: h && good(h) ? BALL : INK, ...LEFT })),
        List({ id: "small", spacing: 0 }, Header({ height: 34 }, t(h ? degrees(ctx, h) : "Tennis", h ? 28 : 20, "bold", { accentable: true, minScale: 0.7, contentTransition: "numericText", ...LEFT })),
          [first].concat((ctx.state.news || []).map(n => Link(n.url, t(n.title, 13, "regular", { lineLimit: 5, minScale: 0.82, height: rowH, ...LEFT })))))); }
    if (f === "medium") { const h = hoursOf(ctx)[0];
      return VStack({ ...root, padding: { horizontal: 4, bottom: 4 } }, HStack({ align: "top", spacing: 16, height: H - 76 + 4, maxWidth: "infinity" },
        VStack({ align: "leading", spacing: 4, width: 108, padding: { top: 4 } }, h ? HStack({ spacing: 6, height: 34 }, t(degrees(ctx, h), 28, "bold", { accentable: true, minScale: 0.8, contentTransition: "numericText", ...LEFT })) : t("Tennis", 28, "bold", { height: 34, ...LEFT }), t(h ? verdictOf(h) : "No weather", 15, "semibold", { color: h && good(h) ? BALL : INK, ...LEFT }), second(h ? wind(ctx, h) + ", " + h[2] + "% rain" : "Needs location", 13, { minScale: 0.85, padding: { top: 4 }, ...LEFT })),
        news(ctx, "News", H - 104, 13, 3)), Spacer({ minLength: 0 }), restringRow(ctx, 36, 13)); }
    if (f === "extraWide") return HStack({ ...root, align: "top", spacing: 32, padding: { horizontal: 4 } },
      VStack({ align: "leading", spacing: 0, ...FULL, padding: { vertical: 4 } }, weather(ctx, 72), Spacer({ minLength: 0 }), ahead(ctx, 84, 5), Spacer({ minLength: 0 }), restringRow(ctx, 110)), news(ctx, "Tennis news", (H - 68) / 5, 17, 2));
    const xl = f === "extraLarge", top = xl ? 72 + 12 + 78 + 12 + 64 + 8 : 42 + 10 + 40 + 6;
    return VStack({ ...root, padding: { horizontal: 4, top: 4 } }, weather(ctx, xl ? 72 : 42), Spacer({ height: xl ? 12 : 10 }), xl ? [ahead(ctx, 78, 5), Spacer({ height: 12 })] : null, restringRow(ctx, xl ? 64 : 40), Spacer({ height: xl ? 8 : 6 }),
      news(ctx, "Tennis news", Math.floor((H - 36 - top - 32) / (xl ? 5 : 4)), 17, 2));
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => { const h = hoursOf(ctx)[0]; return h ? VStack({ spacing: 0 }, sky(h, 17), t(degrees(ctx, h), 15, "semibold", { minScale: 0.6 })) : Icon("tennis-ball", { font: 28, label: "Tennis" }); },
    rectangular: ctx => { const hours = hoursOf(ctx), h = hours[0]; return VStack({ align: "leading", spacing: 0, ...LEFT }, t(h ? degrees(ctx, h) + " " + verdictOf(h) : "Tennis", 15, "semibold", { minScale: 0.8, ...LEFT }), t(h ? windowOf(ctx, hours) : "No weather", 15, "regular", { minScale: 0.7, ...LEFT }), t(strings(ctx).title, 15, "regular", { color: "secondary", minScale: 0.8, ...LEFT })); },
    inline: ctx => { const h = hoursOf(ctx)[0]; return Text(h ? degrees(ctx, h) + " " + verdictOf(h) : strings(ctx).title); },
  },
};
