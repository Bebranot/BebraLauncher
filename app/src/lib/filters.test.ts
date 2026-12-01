import { describe, expect, it, vi } from "vitest";
import type { ServerRow } from "./api";
import {
  DEFAULT_SORT,
  UNSPECIFIED,
  activeFilterCount,
  availableValues,
  debounce,
  emptyFilters,
  languageName,
  matchesFilters,
  matchesSearch,
  nextSort,
  normalizeRp,
  parseFilters,
  primaryLanguage,
  canonicalRegion,
  regionName,
  regionsOf,
  searchVariants,
  sortServers,
  spamAddresses,
  tagValuesOf,
} from "./filters";

const row = (over: Partial<ServerRow> = {}): ServerRow => ({
  address: "ss14s://a.test",
  name: "A",
  players: 10,
  soft_max_players: 50,
  tags: [],
  map: null,
  preset: null,
  run_level: null,
  round_start_time: null,
  panic_bunker: null,
  ...over,
});

describe("tags", () => {
  it("reads values of one kind, case-insensitively", () => {
    expect(tagValuesOf(["lang:RU", "region:eu_w", "lang:en-US"], "lang:")).toEqual(["ru", "en-us"]);
    expect(tagValuesOf([], "lang:")).toEqual([]);
  });

  it("the language filter looks at the part before the dash", () => {
    expect(primaryLanguage("ru-RU")).toBe("ru");
    expect(primaryLanguage("ru")).toBe("ru");
  });
});

describe("filters", () => {
  it("no filter lets everything through", () => {
    expect(matchesFilters(row(), emptyFilters())).toBe(true);
    expect(activeFilterCount(emptyFilters())).toBe(0);
  });

  it("a category matches any ticked value", () => {
    const f = { ...emptyFilters(), languages: ["ru", "de"] };
    expect(matchesFilters(row({ tags: ["lang:ru"] }), f)).toBe(true);
    expect(matchesFilters(row({ tags: ["lang:en", "lang:de"] }), f)).toBe(true);
    expect(matchesFilters(row({ tags: ["lang:en"] }), f)).toBe(false);
    expect(matchesFilters(row({ tags: ["lang:ru-RU"] }), f)).toBe(true);
  });

  it("'unspecified' matches servers without a tag of that kind, and only those", () => {
    const f = { ...emptyFilters(), regions: [UNSPECIFIED] };
    expect(matchesFilters(row({ tags: [] }), f)).toBe(true);
    expect(matchesFilters(row({ tags: ["region:eu_w"] }), f)).toBe(false);
    const both = { ...emptyFilters(), regions: [UNSPECIFIED, "eu_w"] };
    expect(matchesFilters(row({ tags: ["region:eu_w"] }), both)).toBe(true);
    expect(matchesFilters(row({ tags: [] }), both)).toBe(true);
    expect(matchesFilters(row({ tags: ["region:am_c"] }), both)).toBe(false);
  });

  it("categories combine with AND", () => {
    const f = { ...emptyFilters(), languages: ["ru"], rp: ["high"] };
    expect(matchesFilters(row({ tags: ["lang:ru", "rp:high"] }), f)).toBe(true);
    expect(matchesFilters(row({ tags: ["lang:ru", "rp:low"] }), f)).toBe(false);
  });

  it("18+: yes, no, or both (= no filter)", () => {
    const adult = row({ tags: ["18+"] });
    const normal = row({ tags: [] });
    expect(matchesFilters(adult, { ...emptyFilters(), age: ["yes"] })).toBe(true);
    expect(matchesFilters(normal, { ...emptyFilters(), age: ["yes"] })).toBe(false);
    expect(matchesFilters(adult, { ...emptyFilters(), age: ["no"] })).toBe(false);
    expect(matchesFilters(normal, { ...emptyFilters(), age: ["no"] })).toBe(true);
    expect(matchesFilters(adult, { ...emptyFilters(), age: ["yes", "no"] })).toBe(true);
    expect(activeFilterCount({ ...emptyFilters(), age: ["yes", "no"] })).toBe(0);
  });

  it("player counts", () => {
    const base = emptyFilters();
    expect(matchesFilters(row({ players: 0 }), { ...base, hideEmpty: true })).toBe(false);
    expect(matchesFilters(row({ players: 50 }), { ...base, hideFull: true })).toBe(false);
    expect(matchesFilters(row({ players: 49 }), { ...base, hideFull: true })).toBe(true);
    // a server with no limit is never "full"
    expect(
      matchesFilters(row({ players: 500, soft_max_players: 0 }), { ...base, hideFull: true }),
    ).toBe(true);
    expect(matchesFilters(row({ players: 5 }), { ...base, minPlayers: 6 })).toBe(false);
    expect(matchesFilters(row({ players: 6 }), { ...base, minPlayers: 6 })).toBe(true);
    expect(matchesFilters(row({ players: 7 }), { ...base, maxPlayers: 6 })).toBe(false);
    expect(matchesFilters(row({ players: 6 }), { ...base, maxPlayers: 6 })).toBe(true);
  });

  it("counts what is switched on", () => {
    expect(
      activeFilterCount({
        ...emptyFilters(),
        languages: ["ru", "en"],
        age: ["yes"],
        hideFull: true,
        minPlayers: 3,
      }),
    ).toBe(5);
  });

  it("filters kept from an earlier run are cleaned", () => {
    expect(parseFilters(null)).toEqual(emptyFilters());
    expect(parseFilters("junk")).toEqual(emptyFilters());
    const f = parseFilters({
      languages: ["ru", 5, null],
      age: ["yes", "maybe"],
      hideEmpty: "yes",
      minPlayers: -3,
      maxPlayers: 12.7,
    });
    expect(f.languages).toEqual(["ru"]);
    expect(f.age).toEqual(["yes"]);
    expect(f.hideEmpty).toBe(false);
    expect(f.minPlayers).toBeNull();
    expect(f.maxPlayers).toBe(12);
  });
});

describe("search", () => {
  it("looks at name, address, tags, map and mode", () => {
    const s = row({
      name: "Space Station",
      address: "ss14s://station.example",
      tags: ["lang:ru"],
      map: "Box",
      preset: "Nukeops",
    });
    for (const q of ["space", "EXAMPLE", "lang:ru", "box", "nuke", "  station  ", "space box", "station nuke ru"]) {
      expect(matchesSearch(s, q), q).toBe(true);
    }
    expect(matchesSearch(s, "kitchen")).toBe(false);
    expect(matchesSearch(s, "   ")).toBe(true);
    expect(matchesSearch(s, "инженер", "Мейн: Инженер")).toBe(true);
    expect(matchesSearch(s, "капитан", "Мейн: Инженер")).toBe(false);
  });

  it("supports fuzzy transliteration RU <-> EN and 'ё' folding", () => {
    const s1 = row({ name: "Corvax Solaris", address: "ss14s://corvax.net" });
    expect(matchesSearch(s1, "корвакс")).toBe(true);
    expect(matchesSearch(s1, "соларис")).toBe(true);

    const s2 = row({ name: "Бебра Станция", address: "ss14s://bebra.space" });
    expect(matchesSearch(s2, "bebra")).toBe(true);

    const s3 = row({ name: "Зелёный Чай", address: "ss14s://tea.org" });
    expect(matchesSearch(s3, "зеленый")).toBe(true);
    expect(matchesSearch(s3, "зелёный")).toBe(true);
  });
});

describe("sorting", () => {
  const a = row({ address: "a", name: "Alpha", players: 5 });
  const b = row({ address: "b", name: "Bravo", players: 30 });
  const c = row({ address: "c", name: "Charlie", players: 30 });
  const names = (list: ServerRow[]) => list.map((s) => s.name);

  it("the default is by players, busiest first, ties by name", () => {
    expect(names(sortServers([a, c, b], DEFAULT_SORT))).toEqual(["Bravo", "Charlie", "Alpha"]);
  });

  it("by name both ways", () => {
    expect(names(sortServers([c, a, b], { key: "name", desc: false }))).toEqual([
      "Alpha",
      "Bravo",
      "Charlie",
    ]);
    expect(names(sortServers([c, a, b], { key: "name", desc: true }))).toEqual([
      "Charlie",
      "Bravo",
      "Alpha",
    ]);
  });

  it("does not change the list it was given", () => {
    const input = [c, a, b];
    sortServers(input, { key: "name", desc: false });
    expect(names(input)).toEqual(["Charlie", "Alpha", "Bravo"]);
  });

  it("ping: unknown goes last in both directions", () => {
    const pings = { a: 80, b: 200 };
    expect(names(sortServers([c, b, a], { key: "ping", desc: false }, pings))).toEqual([
      "Alpha",
      "Bravo",
      "Charlie",
    ]);
    expect(names(sortServers([c, b, a], { key: "ping", desc: true }, pings))).toEqual([
      "Bravo",
      "Alpha",
      "Charlie",
    ]);
  });

  it("round time: longest round first; servers without a round last", () => {
    const long = row({ address: "l", name: "Long", run_level: 1, round_start_time: "2026-10-03T08:00:00Z" });
    const short = row({ address: "s", name: "Short", run_level: 1, round_start_time: "2026-10-03T11:00:00Z" });
    const lobby = row({ address: "x", name: "Lobby", run_level: 0 });
    expect(names(sortServers([lobby, short, long], { key: "time", desc: true }))).toEqual([
      "Long",
      "Short",
      "Lobby",
    ]);
  });

  it("a header click flips the same column and starts others sensibly", () => {
    expect(nextSort({ key: "players", desc: true }, "players")).toEqual({ key: "players", desc: false });
    expect(nextSort({ key: "players", desc: true }, "name")).toEqual({ key: "name", desc: false });
    expect(nextSort({ key: "name", desc: false }, "time")).toEqual({ key: "time", desc: true });
  });
});

describe("names", () => {
  it("regions in both languages, unknown codes as they are", () => {
    expect(regionName("eu_w", "ru")).toBe("Западная Европа");
    expect(regionName("eu_w", "en")).toBe("Western Europe");
    expect(regionName("mars", "en")).toBe("mars");
  });

  it("languages by their own names where the runtime knows them", () => {
    expect(languageName("ru")).toBe("Русский");
    expect(languageName("RU-ru")).toBe("Русский");
    expect(languageName("de")).toBe("Deutsch");
    expect(languageName("not a code!")).toBe("not a code!");
  });

  it("files codes of the servers' own under the launcher's regions", () => {
    expect(canonicalRegion("ru")).toBe("eu_e");
    expect(canonicalRegion("UA")).toBe("eu_e");
    expect(canonicalRegion("es")).toBe("eu_w");
    expect(canonicalRegion("eu")).toBe("eu_w");
    expect(canonicalRegion("na")).toBe("am_n_e");
    expect(canonicalRegion("us_w")).toBe("am_n_w");
    expect(canonicalRegion("eu_e")).toBe("eu_e");
    expect(canonicalRegion("mars")).toBeNull();
    expect(regionsOf(["region:ru", "region:eu_e", "region:mars"])).toEqual(["eu_e"]);
  });

  it("the region list holds no bare codes, and the filter finds such servers", () => {
    const servers = [row({ tags: ["region:ru"] }), row({ tags: ["region:es"] }), row({ tags: ["region:eu_e"] })];
    expect(availableValues(servers, "region:")).toEqual(["eu_e", "eu_w"]);
    const f = { ...emptyFilters(), regions: ["eu_e"] };
    expect(servers.filter((s) => matchesFilters(s, f))).toHaveLength(2);
  });

  it("lists the available values, most common first, one count per server", () => {
    const servers = [
      row({ tags: ["lang:ru", "lang:ru-RU"] }),
      row({ tags: ["lang:ru"] }),
      row({ tags: ["lang:en"] }),
      row({ tags: [] }),
    ];
    expect(availableValues(servers, "lang:", true)).toEqual(["ru", "en"]);
    expect(availableValues(servers, "region:")).toEqual([]);
  });
});

describe("tag filters (P1-32)", () => {
  it("normalizes rp: values to the four the panel offers", () => {
    expect(normalizeRp("none")).toBe("none");
    expect(normalizeRp("Low")).toBe("low");
    expect(normalizeRp("medium")).toBe("med");
    expect(normalizeRp("mid")).toBe("med");
    expect(normalizeRp("HIGH")).toBe("high");
    expect(normalizeRp("chaotic")).toBeNull();
  });

  it("a filter made from a tag shows that very server", () => {
    const servers = [
      row({ tags: ["region:ru", "rp:medium"] }),
      row({ tags: ["region:es", "rp:low"] }),
      row({ tags: ["region:eu_e", "rp:high"] }),
    ];
    // Clicking `region:ru` and `rp:medium` puts the canonical values into the filter.
    const f = { ...emptyFilters(), regions: [canonicalRegion("ru")!], rp: [normalizeRp("medium")!] };
    expect(f.regions).toEqual(["eu_e"]);
    expect(f.rp).toEqual(["med"]);
    expect(matchesFilters(servers[0], f)).toBe(true);
    expect(matchesFilters(servers[1], f)).toBe(false);
    expect(matchesFilters(servers[2], f)).toBe(false);
  });

  it("filters saved by an older run are canonicalized too", () => {
    const f = parseFilters({ regions: ["ru", "us", "", "mars"], rp: ["medium", "chaotic"] });
    expect(f.regions).toEqual(["eu_e", "am_n_e", UNSPECIFIED, "mars"]);
    expect(f.rp).toEqual(["med"]);
  });
});

describe("search performance helpers (P1-38)", () => {
  it("makes the variants of a term once and reuses the list", () => {
    const first = searchVariants("корвакс");
    expect(searchVariants("корвакс")).toBe(first);
    expect(first).toContain("korvaks");
  });

  it("finds the same rows as before", () => {
    const s = row({ name: "Corvax Solaris", address: "ss14s://corvax.net" });
    expect(matchesSearch(s, "корвакс")).toBe(true);
    expect(matchesSearch(s, "nope")).toBe(false);
  });

  it("calls the debounced function once with the last arguments", () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      const run = debounce((value: string) => calls.push(value), 150);
      run("a");
      run("ab");
      run("abc");
      expect(calls).toEqual([]);
      vi.advanceTimersByTime(149);
      expect(calls).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(calls).toEqual(["abc"]);

      run("x");
      run.cancel();
      vi.advanceTimersByTime(500);
      expect(calls).toEqual(["abc"]);

      run("y");
      run.flush();
      expect(calls).toEqual(["abc", "y"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("spam clones", () => {
  const clone = (i: number, over: Partial<ServerRow> = {}) =>
    row({
      address: `ss14://spam${i}.test:${1200 + i}`,
      name: `🧙 ✨ WIZARDLAUNCHER — OPEN BETA ${i}!!! ✨`,
      players: 600,
      soft_max_players: 1000,
      map: "NSS Top",
      ...over,
    });

  it("a flood with the same numbers and the same name word is spam", () => {
    const list = [clone(1), clone(2), clone(3), row({ address: "ss14://real.test", players: 600 })];
    const spam = spamAddresses(list);
    expect([...spam].sort()).toEqual(list.slice(0, 3).map((s) => s.address).sort());
    const f = emptyFilters();
    expect(f.hideSpam).toBe(true);
    expect(matchesFilters(list[0], f, spam)).toBe(false);
    expect(matchesFilters(list[3], f, spam)).toBe(true);
    expect(matchesFilters(list[0], { ...f, hideSpam: false }, spam)).toBe(true);
  });

  it("clones on one host count even with different names", () => {
    const list = [1, 2, 3].map((i) =>
      clone(i, { address: `ss14://flood.test:${1200 + i}`, name: `Server ${"xyz".repeat(i)}` }),
    );
    expect(spamAddresses(list).size).toBe(3);
  });

  it("two look-alikes, empty servers and different numbers are left alone", () => {
    expect(spamAddresses([clone(1), clone(2)]).size).toBe(0);
    expect(spamAddresses([1, 2, 3, 4].map((i) => clone(i, { players: 0 }))).size).toBe(0);
    expect(spamAddresses([1, 2, 3].map((i) => clone(i, { players: 600 + i }))).size).toBe(0);
  });

  it("same numbers by chance on unrelated servers are not spam", () => {
    const list = ["alpha", "bravo", "charlie"].map((n) =>
      row({ address: `ss14://${n}.test`, name: `${n}station`, players: 5, map: "Box", preset: "Extended" }),
    );
    expect(spamAddresses(list).size).toBe(0);
  });

  it("favourites are never hidden", () => {
    const list = [clone(1), clone(2), clone(3)];
    const spam = spamAddresses(list, new Set([list[0].address]));
    expect(spam.has(list[0].address)).toBe(false);
    expect(spam.size).toBe(2);
  });

  it("is on by default, kept off when saved off, and not counted as a chosen filter", () => {
    expect(parseFilters({}).hideSpam).toBe(true);
    expect(parseFilters({ hideSpam: false }).hideSpam).toBe(false);
    expect(activeFilterCount(emptyFilters())).toBe(0);
  });
});
