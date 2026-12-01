// Searching, filtering and sorting the server list. The rules are those of the official launcher:
// inside one category (language, region, roleplay level) a server must match any ticked value;
// ticking nothing means "don't care"; "unspecified" matches servers that carry no tag of that kind.

import type { ServerRow } from "./api";
import { nativeName, type Lang } from "./languages";

/** Value for "the server does not say" in the language, region and roleplay categories. */
export const UNSPECIFIED = "";

export interface FilterState {
  languages: string[];
  regions: string[];
  /** `none`, `low`, `med`, `high` or UNSPECIFIED. */
  rp: string[];
  /** `yes` (the server is 18+) or `no`. Both ticked is the same as none. */
  age: string[];
  hideEmpty: boolean;
  hideFull: boolean;
  /** Hide clones flooding the hub (see `spamAddresses`). On unless the player turns it off. */
  hideSpam: boolean;
  minPlayers: number | null;
  maxPlayers: number | null;
}

export function emptyFilters(): FilterState {
  return {
    languages: [],
    regions: [],
    rp: [],
    age: [],
    hideEmpty: false,
    hideFull: false,
    hideSpam: true,
    minPlayers: null,
    maxPlayers: null,
  };
}

/** Reads filters kept from an earlier run; anything unexpected becomes "no filter". */
export function parseFilters(value: unknown): FilterState {
  const result = emptyFilters();
  if (typeof value !== "object" || value === null) return result;
  const v = value as Record<string, unknown>;
  const strings = (x: unknown): string[] =>
    Array.isArray(x) ? x.filter((s): s is string => typeof s === "string").slice(0, 200) : [];
  const count = (x: unknown): number | null =>
    typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.floor(x) : null;
  result.languages = strings(v.languages);
  // Older runs could save a server's own region code (`ru`, `us`): file it under the launcher's
  // region, or the filter would match nothing and have no checkbox to untick (P1-32).
  result.regions = strings(v.regions).map((code) =>
    code === UNSPECIFIED ? UNSPECIFIED : (canonicalRegion(code) ?? code),
  );
  result.rp = strings(v.rp)
    .map(normalizeRp)
    .filter((x): x is RpLevel => x !== null);
  result.age = strings(v.age).filter((a) => a === "yes" || a === "no");
  result.hideEmpty = v.hideEmpty === true;
  result.hideFull = v.hideFull === true;
  // Saves from before this filter have no field: they get the default, which is on.
  result.hideSpam = v.hideSpam !== false;
  result.minPlayers = count(v.minPlayers);
  result.maxPlayers = count(v.maxPlayers);
  // A saved `min > max` would hide every server and the panel would look innocent.
  return normalizePlayerRange(result);
}

/**
 * Swaps the player limits when min is above max: the two boxes stay in a sensible order instead
 * of filtering everything out (P2-46).
 */
export function normalizePlayerRange(f: FilterState): FilterState {
  const { minPlayers, maxPlayers } = f;
  if (minPlayers !== null && maxPlayers !== null && minPlayers > maxPlayers) {
    return { ...f, minPlayers: maxPlayers, maxPlayers: minPlayers };
  }
  return f;
}

/**
 * Drops selected values that no server in the list offers any more (the hub changed) and keeps
 * the values that still exist. An empty list means "there is nothing to prune from".
 */
export function pruneFilters(f: FilterState, languages: string[], regions: string[]): FilterState {
  const known = (list: string[], available: string[]) =>
    list.filter((v) => v === UNSPECIFIED || available.includes(v));
  return {
    ...f,
    languages: known(f.languages, languages),
    regions: known(f.regions, regions),
  };
}

/**
 * How many filters are switched on. The spam filter is the default state, not a choice the
 * player made, so it is not counted: otherwise the button would always look "filtered".
 */
export function activeFilterCount(f: FilterState): number {
  return (
    f.languages.length +
    f.regions.length +
    f.rp.length +
    (f.age.length === 1 ? 1 : 0) +
    (f.hideEmpty ? 1 : 0) +
    (f.hideFull ? 1 : 0) +
    (f.minPlayers !== null ? 1 : 0) +
    (f.maxPlayers !== null ? 1 : 0)
  );
}

/** Values of the tags that start with `prefix`, e.g. `lang:` gives `["ru", "en"]`. */
export function tagValuesOf(tags: string[], prefix: string): string[] {
  return tags
    .filter((t) => t.toLowerCase().startsWith(prefix))
    .map((t) => t.slice(prefix.length).toLowerCase());
}

/** `ru-RU` is Russian: only the part before the dash counts for the language filter. */
export function primaryLanguage(tag: string): string {
  const dash = tag.indexOf("-");
  return dash === -1 ? tag : tag.slice(0, dash);
}

function categoryMatches(selected: string[], values: string[]): boolean {
  if (selected.length === 0) return true;
  if (values.length === 0) return selected.includes(UNSPECIFIED);
  return values.some((v) => selected.includes(v));
}

export function isFull(s: ServerRow): boolean {
  return s.soft_max_players > 0 && s.players >= s.soft_max_players;
}

/** The roleplay levels the filter panel knows (P1-32). */
export type RpLevel = "none" | "low" | "med" | "high";

/**
 * The filter value for a `rp:` tag. Servers write `medium`, `mid` or `med` for the same thing;
 * anything unknown is no value at all, so ticking never hides such a server behind a filter the
 * panel does not show.
 */
export function normalizeRp(value: string): RpLevel | null {
  switch (value.trim().toLowerCase()) {
    case "none":
      return "none";
    case "low":
      return "low";
    case "med":
    case "mid":
    case "medium":
      return "med";
    case "high":
      return "high";
    default:
      return null;
  }
}

/** The `rp:` values of a server, normalized to the four the panel offers. */
function rpLevelsOf(tags: string[]): string[] {
  const found = new Set<string>();
  for (const raw of tagValuesOf(tags, "rp:")) {
    const level = normalizeRp(raw);
    if (level) found.add(level);
  }
  return [...found];
}

export function matchesFilters(
  s: ServerRow,
  f: FilterState,
  spam?: ReadonlySet<string>,
): boolean {
  if (f.hideSpam && spam?.has(s.address)) return false;
  if (f.age.length === 1) {
    const is18 = s.tags.some((tag) => tag.trim().toLowerCase() === "18+");
    if ((f.age[0] === "yes") !== is18) return false;
  }
  const languages = tagValuesOf(s.tags, "lang:").map(primaryLanguage);
  if (!categoryMatches(f.languages, languages)) return false;
  if (!categoryMatches(f.regions, regionsOf(s.tags))) return false;
  if (!categoryMatches(f.rp, rpLevelsOf(s.tags))) return false;

  if (f.hideEmpty && s.players === 0) return false;
  if (f.hideFull && isFull(s)) return false;
  if (f.minPlayers !== null && s.players < f.minPlayers) return false;
  if (f.maxPlayers !== null && s.players > f.maxPlayers) return false;
  return true;
}

// ---------------------------------------------------------------- spam

/** How many look-alike servers it takes to call them a flood. Two can be a coincidence. */
export const SPAM_CLUSTER_SIZE = 3;

/** `ss14://Host.example:1212/x` -> `host.example`. */
function hostOf(address: string): string {
  const rest = address.replace(/^[a-z0-9+.-]*:\/\//i, "");
  const end = rest.search(/[:/?#]/);
  return (end === -1 ? rest : rest.slice(0, end)).toLowerCase();
}

/** The first real word of a name, so "🧙 ✨ WIZARDLAUNCHER — ..." and "WIZARDLAUNCHER — ..." match. */
function nameWord(name: string | null): string | null {
  if (!name) return null;
  const words = normalizeSearch(name).match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.find((w) => w.length >= 4) ?? null;
}

/**
 * Addresses of servers that flood the list with copies of one advert: the hub shows them as
 * a dozen "servers" in different languages with the very same online, slots, map and mode.
 *
 * Live servers never report identical numbers for long, so the fingerprint is the counts plus
 * map and mode, and only populated rows count (empty servers on the same map are ordinary).
 * A shared fingerprint alone could still be chance, so the clones must also share a host or the
 * first word of their name. `keep` are addresses the player chose (favourites): never hidden.
 */
export function spamAddresses(servers: ServerRow[], keep?: ReadonlySet<string>): Set<string> {
  const groups = new Map<string, ServerRow[]>();
  for (const s of servers) {
    if (s.players <= 0) continue;
    const key = `${s.players}|${s.soft_max_players}|${(s.map ?? "").trim().toLowerCase()}|${(s.preset ?? "").trim().toLowerCase()}`;
    const group = groups.get(key);
    if (group) group.push(s);
    else groups.set(key, [s]);
  }

  const spam = new Set<string>();
  for (const group of groups.values()) {
    if (group.length < SPAM_CLUSTER_SIZE) continue;
    const byHost = new Map<string, number>();
    const byWord = new Map<string, number>();
    for (const s of group) {
      const h = hostOf(s.address);
      byHost.set(h, (byHost.get(h) ?? 0) + 1);
      const w = nameWord(s.name);
      if (w) byWord.set(w, (byWord.get(w) ?? 0) + 1);
    }
    for (const s of group) {
      const w = nameWord(s.name);
      const clone =
        (byHost.get(hostOf(s.address)) ?? 0) >= SPAM_CLUSTER_SIZE ||
        (w !== null && (byWord.get(w) ?? 0) >= SPAM_CLUSTER_SIZE);
      if (clone && !keep?.has(s.address)) spam.add(s.address);
    }
  }
  return spam;
}

/** Free-text search over what the player sees of a server. Supports multi-term queries. */
export function normalizeSearch(str: string): string {
  // `für` and `fur` must find each other: strip the diacritics after decomposing (P2-47).
  return str
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/ё/g, "е");
}

// Transliteration tables, once for the whole run: they used to be rebuilt for every term of
// every server on each keystroke (P1-38).
const RU_TO_EN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh",
  з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o",
  п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts",
  ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

const EN_TO_RU: Record<string, string> = {
  a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф", g: "г", h: "х",
  i: "и", j: "дж", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п",
  q: "к", r: "р", s: "с", t: "т", u: "у", v: "в", w: "в",
  y: "й", z: "з",
};

/** Terms repeat on every keystroke and for every server: their variants are made once. */
const variantCache = new Map<string, string[]>();
const VARIANT_CACHE_LIMIT = 512;

export function searchVariants(term: string): string[] {
  const cached = variantCache.get(term);
  if (cached) return cached;

  const variants = new Set<string>();
  variants.add(term);

  // RU -> EN
  const enDirect = term.split("").map((c) => RU_TO_EN[c] ?? c).join("");
  variants.add(enDirect);
  variants.add(enDirect.replace(/k/g, "c"));

  const enX = term.replace(/кс/g, "x").split("").map((c) => RU_TO_EN[c] ?? c).join("");
  variants.add(enX);
  variants.add(enX.replace(/k/g, "c"));

  // EN -> RU
  const ruBase = term
    .replace(/shch/g, "щ")
    .replace(/ch/g, "ч")
    .replace(/sh/g, "ш")
    .replace(/zh/g, "ж")
    .replace(/kh/g, "х")
    .replace(/ts/g, "ц")
    .replace(/yu/g, "ю")
    .replace(/ya/g, "я")
    .replace(/ye/g, "е")
    .replace(/x/g, "кс");

  const ruDirect = ruBase.split("").map((c) => EN_TO_RU[c] ?? c).join("");
  variants.add(ruDirect);

  const result = Array.from(variants).filter((v) => v.length > 0);
  if (variantCache.size >= VARIANT_CACHE_LIMIT) variantCache.clear();
  variantCache.set(term, result);
  return result;
}

/** The searchable text of a row, normalized once per row and note (P1-38). */
const hayCache = new WeakMap<ServerRow, { note: string; hay: string }>();

function searchableText(s: ServerRow, note?: string | null, extra?: string | null): string {
  const n = `${note ?? ""}\u0000${extra ?? ""}`;
  const cached = hayCache.get(s);
  if (cached && cached.note === n) return cached.hay;
  const hay = normalizeSearch(
    `${s.name ?? ""} ${s.address} ${s.tags.join(" ")} ${s.map ?? ""} ${s.preset ?? ""} ${note ?? ""} ${extra ?? ""}`,
  );
  hayCache.set(s, { note: n, hay });
  return hay;
}

/** `extra` is a name the player gave the server (a favourite's custom name), searched too (P2-47). */
export function matchesSearch(
  s: ServerRow,
  query: string,
  note?: string | null,
  extra?: string | null,
): boolean {
  const q = normalizeSearch(query.trim());
  if (!q) return true;
  const hay = searchableText(s, note, extra);
  const terms = q.split(/\s+/).filter(Boolean);
  return terms.every((term) => {
    const vars = searchVariants(term);
    return vars.some((v) => hay.includes(v));
  });
}

/** A delayed call: the last arguments win. Typing in the search box calls the filter once (P1-38). */
export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  ms: number,
): ((...args: A) => void) & { cancel(): void; flush(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting: A | null = null;

  const run = () => {
    timer = null;
    const args = waiting;
    waiting = null;
    if (args) fn(...args);
  };

  const wrapped = (...args: A) => {
    waiting = args;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
  wrapped.cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    waiting = null;
  };
  wrapped.flush = () => {
    if (timer !== null) clearTimeout(timer);
    run();
  };
  return wrapped;
}

// ---------------------------------------------------------------- sorting

export type SortKey = "name" | "mode" | "map" | "ping" | "time" | "players";

export interface Sort {
  key: SortKey;
  desc: boolean;
}

export const DEFAULT_SORT: Sort = { key: "players", desc: true };

export function titleOf(s: ServerRow): string {
  return s.name?.trim() || s.address;
}

/** The sort a header click leads to: the same column flips direction, a new one starts sensibly. */
export function nextSort(current: Sort, key: SortKey): Sort {
  if (current.key === key) return { key, desc: !current.desc };
  // Numbers are most useful biggest first, words from A.
  return { key, desc: key === "players" || key === "time" };
}

const collator = new Intl.Collator(undefined, { sensitivity: "base" });

/** Returns a sorted copy. `pings` maps an address to its milliseconds (missing = unknown). */
export function sortServers(
  list: ServerRow[],
  sort: Sort,
  pings: Record<string, number | null | undefined> = {},
): ServerRow[] {
  const text = (a: string | null, b: string | null) => collator.compare(a ?? "", b ?? "");
  const startOf = (s: ServerRow) =>
    s.run_level === 1 && s.round_start_time ? Date.parse(s.round_start_time) || null : null;

  const compare = (a: ServerRow, b: ServerRow): number => {
    switch (sort.key) {
      case "name":
        return text(titleOf(a), titleOf(b));
      case "mode":
        return text(a.preset, b.preset);
      case "map":
        return text(a.map, b.map);
      case "players":
        return a.players - b.players;
      case "ping": {
        // Unknown pings go last whichever way it is sorted.
        const pa = pings[a.address];
        const pb = pings[b.address];
        if (pa == null && pb == null) return 0;
        if (pa == null) return sort.desc ? -1 : 1;
        if (pb == null) return sort.desc ? 1 : -1;
        return pa - pb;
      }
      case "time": {
        // A longer round has an earlier start; servers without a running round go last.
        const sa = startOf(a);
        const sb = startOf(b);
        if (sa === null && sb === null) return 0;
        if (sa === null) return sort.desc ? -1 : 1;
        if (sb === null) return sort.desc ? 1 : -1;
        return sb - sa;
      }
    }
  };

  return [...list].sort((a, b) => {
    const c = compare(a, b);
    if (c !== 0) return sort.desc ? -c : c;
    // The same value: busier servers first, then by name, so the order is stable.
    return b.players - a.players || text(titleOf(a), titleOf(b));
  });
}

// ---------------------------------------------------------------- names

const REGIONS: Record<string, Record<Lang, string>> = {
  af_c: { ru: "Центральная Африка", en: "Central Africa", uk: "Центральна Африка", de: "Zentralafrika" },
  af_n: { ru: "Северная Африка", en: "North Africa", uk: "Північна Африка", de: "Nordafrika" },
  af_s: { ru: "Южная Африка", en: "South Africa", uk: "Південна Африка", de: "Südafrika" },
  ata: { ru: "Антарктида", en: "Antarctica", uk: "Антарктида", de: "Antarktis" },
  as_e: { ru: "Восточная Азия", en: "East Asia", uk: "Східна Азія", de: "Ostasien" },
  as_n: { ru: "Северная Азия", en: "North Asia", uk: "Північна Азія", de: "Nordasien" },
  as_se: { ru: "Юго-Восточная Азия", en: "Southeast Asia", uk: "Південно-Східна Азія", de: "Südostasien" },
  am_c: { ru: "Центральная Америка", en: "Central America", uk: "Центральна Америка", de: "Mittelamerika" },
  eu_e: { ru: "Восточная Европа", en: "Eastern Europe", uk: "Східна Європа", de: "Osteuropa" },
  eu_w: { ru: "Западная Европа", en: "Western Europe", uk: "Західна Європа", de: "Westeuropa" },
  grl: { ru: "Гренландия", en: "Greenland", uk: "Гренландія", de: "Grönland" },
  ind: { ru: "Индия", en: "India", uk: "Індія", de: "Indien" },
  me: { ru: "Ближний Восток", en: "Middle East", uk: "Близький Схід", de: "Naher Osten" },
  luna: { ru: "Луна", en: "The Moon", uk: "Місяць", de: "Der Mond" },
  am_n_c: { ru: "Северная Америка: центр", en: "North America: Central", uk: "Північна Америка: центр", de: "Nordamerika: Mitte" },
  am_n_e: { ru: "Северная Америка: восток", en: "North America: East", uk: "Північна Америка: схід", de: "Nordamerika: Osten" },
  am_n_w: { ru: "Северная Америка: запад", en: "North America: West", uk: "Північна Америка: захід", de: "Nordamerika: Westen" },
  oce: { ru: "Океания", en: "Oceania", uk: "Океанія", de: "Ozeanien" },
  am_s_e: { ru: "Южная Америка: восток", en: "South America: East", uk: "Південна Америка: схід", de: "Südamerika: Osten" },
  am_s_s: { ru: "Южная Америка: юг", en: "South America: South", uk: "Південна Америка: південь", de: "Südamerika: Süden" },
  am_s_w: { ru: "Южная Америка: запад", en: "South America: West", uk: "Південна Америка: захід", de: "Südamerika: Westen" },
};

/**
 * Servers sometimes write their own region codes (`ru`, `ua`, `es`, `na`, `us_e`, ...) instead of
 * the launcher's list. Each such code is filed under the list's region it belongs to, so the
 * filter never shows a bare two-letter code. A plain `eu`/`na` does not say which half: the
 * western one for Europe and the east coast for North America are taken.
 */
const REGION_ALIASES: Record<string, string> = {
  // Europe
  eu: "eu_w", gb: "eu_w", uk: "eu_w", ie: "eu_w", fr: "eu_w", de: "eu_w", nl: "eu_w", be: "eu_w",
  lu: "eu_w", ch: "eu_w", at: "eu_w", es: "eu_w", pt: "eu_w", it: "eu_w", se: "eu_w", no: "eu_w",
  dk: "eu_w", fi: "eu_w", is: "eu_w", gr: "eu_w",
  ru: "eu_e", ua: "eu_e", by: "eu_e", pl: "eu_e", cz: "eu_e", sk: "eu_e", hu: "eu_e", ro: "eu_e",
  bg: "eu_e", rs: "eu_e", hr: "eu_e", lt: "eu_e", lv: "eu_e", ee: "eu_e", md: "eu_e", kz: "eu_e",
  ge: "eu_e", am: "eu_e", az: "eu_e",
  // North America
  na: "am_n_e", us: "am_n_e", usa: "am_n_e", ca: "am_n_e", us_e: "am_n_e", us_c: "am_n_c",
  us_w: "am_n_w", ca_e: "am_n_e", ca_w: "am_n_w", mx: "am_c",
  // South America
  sa: "am_s_e", br: "am_s_e", ar: "am_s_s", cl: "am_s_s", pe: "am_s_w", co: "am_s_w",
  // Asia, Oceania, Africa
  as: "as_e", asia: "as_e", cn: "as_e", jp: "as_e", kr: "as_e", tw: "as_e", hk: "as_e",
  sg: "as_se", th: "as_se", vn: "as_se", id: "as_se", my: "as_se", ph: "as_se",
  in: "ind", tr: "me", ae: "me", il: "me", sa_ar: "me",
  au: "oce", nz: "oce", af: "af_s", za: "af_s", eg: "af_n",
};

/** The launcher's region for a region code from a server's tag, or null if there is none. */
export function canonicalRegion(code: string): string | null {
  const c = code.trim().toLowerCase().replace(/-/g, "_");
  if (Object.hasOwn(REGIONS, c)) return c;
  // `__proto__`, `constructor` and the like are not regions (P2-45).
  return Object.hasOwn(REGION_ALIASES, c) ? REGION_ALIASES[c] : null;
}

/** The distinct launcher regions a server's tags put it in (codes nobody knows count for none). */
export function regionsOf(tags: string[]): string[] {
  const found = new Set<string>();
  for (const raw of tagValuesOf(tags, "region:")) {
    const region = canonicalRegion(raw);
    if (region) found.add(region);
  }
  return [...found];
}

/** The name of a region code in the given language; unknown codes are shown as they are. */
export function regionName(code: string, lang: Lang): string {
  return Object.hasOwn(REGIONS, code) ? REGIONS[code][lang] : code;
}

/** The dictionary key of a roleplay level; `null` for anything the panel does not offer. */
export function rpKey(level: string): "filters.rpNone" | "filters.rpLow" | "filters.rpMed" | "filters.rpHigh" | null {
  switch (level) {
    case "none":
      return "filters.rpNone";
    case "low":
      return "filters.rpLow";
    case "med":
      return "filters.rpMed";
    case "high":
      return "filters.rpHigh";
    default:
      return null;
  }
}

/** A language by its own name ("Русский"), never as a code; unknown codes as they are. */
export function languageName(code: string): string {
  return nativeName(code);
}

/** What a server tag says to a person: `lang:ru-RU` is "Русский", `region:eu_w` a region name. */
export function tagLabel(tag: string, lang: Lang): string {
  const lower = tag.toLowerCase();
  if (lower.startsWith("lang:")) return nativeName(tag.slice(5));
  if (lower.startsWith("region:")) {
    const code = lower.slice(7);
    return regionName(canonicalRegion(code) ?? code, lang);
  }
  return tag;
}

/** The distinct values of a tag kind over the servers, in a stable order (most common first). */
export function availableValues(servers: ServerRow[], prefix: string, primary = false): string[] {
  const counts = new Map<string, number>();
  for (const s of servers) {
    const seen = new Set<string>();
    const raws = prefix === "region:" ? regionsOf(s.tags) : tagValuesOf(s.tags, prefix);
    for (const raw of raws) {
      const v = primary ? primaryLanguage(raw) : raw;
      if (!seen.has(v)) {
        seen.add(v);
        counts.set(v, (counts.get(v) ?? 0) + 1);
      }
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([v]) => v);
}
