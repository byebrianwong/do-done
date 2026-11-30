import { describe, it, expect } from "vitest";
import {
  buildSuggestionIndex,
  describeDateRule,
  emptySuggestionIndex,
  explainSuggestion,
  stemWord,
  suggestFacets,
  suggestionTokens,
  type SuggestionRow,
} from "./suggest.js";

const WORK = "proj-work";
const HOME = "proj-home";

/** Pad the history past MIN_HISTORY_ROWS with titles that share no tokens. */
function padding(n: number): SuggestionRow[] {
  return Array.from({ length: n }, (_, i) => ({
    title: `unrelated filler alpha${i}`,
    project_id: null,
    duration_minutes: null,
  }));
}

function history(...rows: SuggestionRow[]): SuggestionRow[] {
  return [...rows, ...padding(12)];
}

function task(
  title: string,
  project_id: string | null = null,
  duration_minutes: number | null = null
): SuggestionRow {
  return { title, project_id, duration_minutes };
}

describe("suggestionTokens", () => {
  it("drops function words, short words and bare numbers", () => {
    expect(suggestionTokens("Send the report to 2 clients")).toEqual([
      "send",
      "report",
      "clients",
    ]);
  });

  it("keeps the leading verb — it is the strongest signal, not noise", () => {
    expect(suggestionTokens("buy milk")).toEqual(["buy", "milk"]);
  });

  it("splits punctuation and shortcut syntax into their word halves", () => {
    expect(suggestionTokens("standup #work ~1h")).toEqual(["standup", "work"]);
  });

  it("de-duplicates, so a repeated word votes once", () => {
    expect(suggestionTokens("email vendor about email")).toEqual(["email", "vendor"]);
  });
});

describe("suggestFacets — project", () => {
  it("suggests the project a repeated word has always gone to", () => {
    const index = buildSuggestionIndex(
      history(
        task("standup notes", WORK),
        task("standup agenda", WORK),
        task("prep standup", WORK)
      )
    );
    const { project_id } = suggestFacets("standup follow-up", index);
    expect(project_id?.value).toBe(WORK);
    expect(project_id?.because).toContain("standup");
    expect(project_id?.confidence).toBe(1);
  });

  it("stays silent when the same word has gone both ways", () => {
    const index = buildSuggestionIndex(
      history(
        task("email mum", HOME),
        task("email dad", HOME),
        task("email client", WORK),
        task("email vendor", WORK)
      )
    );
    expect(suggestFacets("email someone", index).project_id).toBeNull();
  });

  it("lets a second word break a tie the first cannot", () => {
    const index = buildSuggestionIndex(
      history(
        task("email mum", HOME),
        task("email dad", HOME),
        task("email client", WORK),
        task("email vendor", WORK),
        task("call vendor", WORK),
        task("chase vendor", WORK)
      )
    );
    const { project_id } = suggestFacets("email vendor again", index);
    expect(project_id?.value).toBe(WORK);
    expect(project_id?.because).toEqual(["email", "vendor"]);
  });

  it("ignores a word seen only once — one coincidence is not evidence", () => {
    const index = buildSuggestionIndex(history(task("renew passport", HOME)));
    expect(suggestFacets("renew passport", index).project_id).toBeNull();
  });

  it("says nothing at all until there is a history to say it from", () => {
    const index = buildSuggestionIndex([
      task("standup notes", WORK),
      task("standup agenda", WORK),
    ]);
    expect(suggestFacets("standup", index).project_id).toBeNull();
    expect(suggestFacets("standup", emptySuggestionIndex()).project_id).toBeNull();
  });

  it("never suggests a project that no longer exists", () => {
    const index = buildSuggestionIndex(
      history(task("standup notes", WORK), task("standup agenda", WORK))
    );
    expect(suggestFacets("standup", index, { projectIds: [WORK] }).project_id?.value).toBe(
      WORK
    );
    expect(suggestFacets("standup", index, { projectIds: [HOME] }).project_id).toBeNull();
  });

  it("is not swayed by a project simply being the biggest", () => {
    // Work has far more tasks, but none of them carry the typed word.
    const index = buildSuggestionIndex(
      history(
        ...Array.from({ length: 20 }, (_, i) => task(`ship feature${i} review`, WORK)),
        task("water plants", HOME),
        task("water garden", HOME)
      )
    );
    expect(suggestFacets("water the herbs", index).project_id?.value).toBe(HOME);
  });
});

describe("suggestFacets — estimate", () => {
  it("suggests the duration that kind of task has taken", () => {
    const index = buildSuggestionIndex(
      history(
        task("weekly review", WORK, 60),
        task("monthly review", WORK, 60),
        task("quarterly review", WORK, 60)
      )
    );
    expect(suggestFacets("annual review", index).duration_minutes?.value).toBe(60);
  });

  it("stays silent when the same word has taken wildly different times", () => {
    const index = buildSuggestionIndex(
      history(
        task("write blog post", null, 240),
        task("write standup note", null, 15),
        task("write invoice", null, 30),
        task("write brief", null, 120)
      )
    );
    expect(suggestFacets("write something", index).duration_minutes).toBeNull();
  });

  it("is independent of the project suggestion", () => {
    // The word is decisive about the project and says nothing about duration.
    const index = buildSuggestionIndex(
      history(task("standup notes", WORK), task("standup agenda", WORK))
    );
    const out = suggestFacets("standup", index);
    expect(out.project_id?.value).toBe(WORK);
    expect(out.duration_minutes).toBeNull();
  });
});

describe("suggestFacets — the asymmetry it is tuned on", () => {
  it("returns nothing for an empty or wordless title", () => {
    const index = buildSuggestionIndex(
      history(task("standup notes", WORK), task("standup agenda", WORK))
    );
    expect(suggestFacets("", index).project_id).toBeNull();
    expect(suggestFacets("   ", index).project_id).toBeNull();
    expect(suggestFacets("42 !!", index).project_id).toBeNull();
  });

  it("tolerates rows with empty titles and no facets at all", () => {
    const index = buildSuggestionIndex(history(task(""), task("   "), task("ok")));
    expect(() => suggestFacets("anything", index)).not.toThrow();
  });
});

/** A row with the newer fields. Created at noon local time on `created`. */
function dated(
  title: string,
  fields: Partial<SuggestionRow> & { created?: string } = {}
): SuggestionRow {
  const { created, ...rest } = fields;
  return {
    title,
    project_id: null,
    duration_minutes: null,
    priority: "p4",
    scheduled_date: null,
    created_at: created ? new Date(`${created}T12:00:00`).toISOString() : null,
    ...rest,
  };
}

const NOW = new Date("2026-11-29T12:00:00");
// 2026-11-29 is a Sunday.
const TODAY = "2026-11-29";

describe("stemWord", () => {
  it("puts the forms of one word on one key", () => {
    expect(stemWord("emails")).toBe(stemWord("email"));
    expect(stemWord("emailed")).toBe(stemWord("email"));
    expect(stemWord("emailing")).toBe(stemWord("email"));
    expect(stemWord("groceries")).toBe(stemWord("grocery"));
    expect(stemWord("boxes")).toBe(stemWord("box"));
    expect(stemWord("planned")).toBe(stemWord("plan"));
    expect(stemWord("making")).toBe(stemWord("make"));
  });

  it("leaves short words and -ss words alone", () => {
    expect(stemWord("gym")).toBe("gym");
    expect(stemWord("class")).toBe("class");
  });
});

describe("suggestFacets — matching", () => {
  it("matches a word in another form", () => {
    const index = buildSuggestionIndex(
      history(task("buy groceries", HOME), task("groceries for party", HOME))
    );
    expect(suggestFacets("grocery run", index).project_id?.value).toBe(HOME);
  });

  it("shows the words as typed, not their stems", () => {
    const index = buildSuggestionIndex(
      history(task("invoices for march", WORK), task("chase invoices", WORK))
    );
    expect(suggestFacets("send invoice", index).project_id?.because).toEqual([
      "invoice",
    ]);
  });

  it("lets a word pair decide when the single words are split", () => {
    // "pay" and "rent" each go both ways; "pay rent" has only gone Home.
    const index = buildSuggestionIndex(
      history(
        task("pay rent", HOME),
        task("pay rent december", HOME),
        task("pay contractor", WORK),
        task("pay invoice", WORK),
        task("rent projector", WORK),
        task("rent van", WORK)
      )
    );
    const out = suggestFacets("pay rent", index);
    expect(out.project_id?.value).toBe(HOME);
    expect(out.project_id?.because).toEqual(["pay", "rent"]);
  });

  it("weights recent filings above old ones", () => {
    // Two years ago these went to the old job three times; this month they
    // went to the new one twice. Unweighted, that is a 3–2 split and no answer.
    const index = buildSuggestionIndex(
      history(
        dated("standup notes", { project_id: "old-job", created: "2024-11-01" }),
        dated("standup agenda", { project_id: "old-job", created: "2024-11-02" }),
        dated("standup notes", { project_id: "old-job", created: "2024-11-03" }),
        dated("standup notes", { project_id: WORK, created: "2026-11-20" }),
        dated("standup agenda", { project_id: WORK, created: "2026-11-21" })
      ),
      NOW
    );
    expect(suggestFacets("standup notes", index).project_id?.value).toBe(WORK);
  });
});

describe("suggestFacets — estimate as an ordered value", () => {
  it("suggests the median when the evidence sits within one step of it", () => {
    // Split between 1h and 2h: no single value has 60%, but they agree.
    const index = buildSuggestionIndex(
      history(
        task("draft proposal", WORK, 60),
        task("draft report", WORK, 120),
        task("draft brief", WORK, 120),
        task("draft memo", WORK, 60),
        task("draft plan", WORK, 120)
      )
    );
    expect(suggestFacets("draft outline", index).duration_minutes?.value).toBe(120);
  });
});

describe("suggestFacets — priority", () => {
  it("suggests the rank tasks with these words were given", () => {
    const index = buildSuggestionIndex(
      history(
        dated("file taxes", { priority: "p1" }),
        dated("taxes paperwork", { priority: "p1" }),
        dated("taxes receipts", { priority: "p1" })
      )
    );
    const { priority } = suggestFacets("taxes estimate", index);
    expect(priority?.value).toBe("p1");
    expect(priority?.because).toEqual(["taxes"]);
  });

  it("never suggests P4, and lets P4 vote against a guess", () => {
    // Mostly left untriaged: the word says nothing about priority.
    const index = buildSuggestionIndex(
      history(
        dated("water plants", { priority: "p4" }),
        dated("water garden", { priority: "p4" }),
        dated("water lawn", { priority: "p4" }),
        dated("water herbs", { priority: "p2" })
      )
    );
    expect(suggestFacets("water ferns", index).priority).toBeNull();
  });

  it("reads urgency words when the history is silent about the title", () => {
    expect(suggestFacets("urgent: fix login", emptySuggestionIndex()).priority).toEqual({
      value: "p1",
      confidence: 1,
      because: ["urgent"],
      source: "wording",
    });
    const index = buildSuggestionIndex(history());
    expect(suggestFacets("important call", index).priority?.value).toBe("p2");
  });

  it("lets an urgency word beat the history of the other words", () => {
    const index = buildSuggestionIndex(
      history(
        dated("renew passport", { priority: "p2" }),
        dated("renew lease", { priority: "p2" })
      )
    );
    expect(suggestFacets("renew insurance", index).priority?.value).toBe("p2");
    expect(suggestFacets("urgent: renew insurance", index).priority).toEqual({
      value: "p1",
      confidence: 1,
      because: ["urgent"],
      source: "wording",
    });
  });

  it("lets the user's own history with an urgency word overrule it", () => {
    // This user writes "urgent" and leaves those tasks at P4.
    const index = buildSuggestionIndex(
      history(
        dated("urgent email", { priority: "p4" }),
        dated("urgent reply", { priority: "p4" })
      )
    );
    expect(suggestFacets("urgent thing", index).priority).toBeNull();
  });
});

describe("suggestFacets — scheduled day", () => {
  it("suggests today for tasks that are scheduled the day they are written", () => {
    const index = buildSuggestionIndex(
      history(
        dated("call pharmacy", { created: "2026-11-02", scheduled_date: "2026-11-02" }),
        dated("call plumber", { created: "2026-11-10", scheduled_date: "2026-11-10" }),
        dated("call bank", { created: "2026-11-18", scheduled_date: "2026-11-18" })
      ),
      NOW
    );
    const { scheduled_date } = suggestFacets("call dentist", index, { today: TODAY });
    expect(scheduled_date?.value).toBe(TODAY);
    expect(scheduled_date?.rule).toEqual({ kind: "lead", days: 0 });
    expect(scheduled_date?.because).toEqual(["call"]);
  });

  it("suggests the next matching weekday for tasks that land on one", () => {
    // Written on different days, always scheduled for a Tuesday.
    const index = buildSuggestionIndex(
      history(
        dated("trash out", { created: "2026-11-01", scheduled_date: "2026-11-03" }),
        dated("trash bins", { created: "2026-11-05", scheduled_date: "2026-11-10" }),
        dated("trash night", { created: "2026-11-16", scheduled_date: "2026-11-17" })
      ),
      NOW
    );
    const { scheduled_date } = suggestFacets("trash", index, { today: TODAY });
    expect(scheduled_date?.value).toBe("2026-12-01");
    expect(scheduled_date?.rule).toEqual({ kind: "weekday", weekday: 2 });
  });

  it("stays silent when tasks with these words usually go undated", () => {
    const index = buildSuggestionIndex(
      history(
        dated("read book", { created: "2026-11-02", scheduled_date: "2026-11-02" }),
        dated("read article", { created: "2026-11-03" }),
        dated("read paper", { created: "2026-11-04" }),
        dated("read essay", { created: "2026-11-05" })
      ),
      NOW
    );
    expect(suggestFacets("read novel", index, { today: TODAY }).scheduled_date).toBeNull();
  });

  it("needs a stronger majority than the other facets", () => {
    // 2 of 3 same-day: 67%, under the 70% bar for dates.
    const index = buildSuggestionIndex(
      history(
        dated("email lawyer", { created: "2026-11-02", scheduled_date: "2026-11-02" }),
        dated("email accountant", { created: "2026-11-03", scheduled_date: "2026-11-03" }),
        dated("email landlord", { created: "2026-11-04" })
      ),
      NOW
    );
    expect(suggestFacets("email agent", index, { today: TODAY }).scheduled_date).toBeNull();
  });

  it("explains a suggestion by where it came from", () => {
    expect(
      explainSuggestion({
        value: "2026-12-01",
        confidence: 1,
        because: ["trash"],
        source: "history",
        rule: { kind: "weekday", weekday: 2 },
      })
    ).toBe("From “trash” in past tasks, usually on a Tuesday");
    expect(
      explainSuggestion({ value: "p1", confidence: 1, because: ["asap"], source: "wording" })
    ).toBe("“asap” in the title");
  });

  it("describes the rule in words", () => {
    expect(describeDateRule({ kind: "lead", days: 0 })).toBe("usually the same day");
    expect(describeDateRule({ kind: "lead", days: 1 })).toBe("usually the next day");
    expect(describeDateRule({ kind: "lead", days: 3 })).toBe("usually 3 days later");
    expect(describeDateRule({ kind: "weekday", weekday: 2 })).toBe("usually on a Tuesday");
  });
});
