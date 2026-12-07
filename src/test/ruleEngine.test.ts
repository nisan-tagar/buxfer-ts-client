import { BuxferRule, BuxferTransaction, RuleFilter } from "../interface";
import { applyRules, stripDescriptionActions } from "../rules/ruleEngine";

const TAG = "matched";

function mockTrx(date: string, amount = -11.43): BuxferTransaction {
  return {
    id: 207071073,
    accountId: 123456,
    date,
    amount,
    description: "mock expense",
    status: "cleared",
    type: "expense",
  };
}

function ruleWithFilter(filter: RuleFilter): BuxferRule {
  return {
    id: "1",
    filters: [filter],
    actions: [{ type: "add_tags", value: TAG }],
  };
}

function isMatched(tx: BuxferTransaction, filter: RuleFilter): boolean {
  return applyRules([tx], [ruleWithFilter(filter)]).length === 1;
}

describe("ruleEngine", () => {
  describe("date filters", () => {
    const cases: [string, RuleFilter["operator"], string, boolean][] = [
      // Same year — the month and day must decide the outcome
      ["2024-04-26", "gt", "2024-03-01", true],
      ["2024-04-26", "gt", "2024-05-01", false],
      ["2024-04-26", "lt", "2024-05-01", true],
      ["2024-04-26", "lt", "2024-03-01", false],
      // Same month — the day must decide the outcome
      ["2024-04-26", "gt", "2024-04-25", true],
      ["2024-04-26", "lt", "2024-04-27", true],
      // Boundaries are exclusive
      ["2024-04-26", "gt", "2024-04-26", false],
      ["2024-04-26", "lt", "2024-04-26", false],
      // Different years
      ["2024-04-26", "gt", "2023-12-31", true],
      ["2024-04-26", "lt", "2023-12-31", false],
      // Buxfer's alternative date notation
      ["2024-04-26", "gt", "25 apr 2024", true],
      ["2024-04-26", "lt", "25 apr 2024", false],
      ["2024-04-26", "gt", "26 apr 2024", false],
    ];

    it.each(cases)(
      "transaction dated %s with filter 'date %s %s' should match: %s",
      (trxDate, operator, value, expected) => {
        const matched = isMatched(mockTrx(trxDate), {
          field: "date",
          operator,
          value,
        });
        expect(matched).toBe(expected);
      },
    );

    it("should not match when the filter date can not be parsed", () => {
      const filter: RuleFilter = {
        field: "date",
        operator: "gt",
        value: "not a date",
      };
      expect(isMatched(mockTrx("2024-04-26"), filter)).toBe(false);
    });
  });

  describe("amount filters", () => {
    const cases: [number, RuleFilter["operator"], string, boolean][] = [
      [-11.43, "gt", "10", true],
      [-11.43, "gt", "12", false],
      [-11.43, "lt", "12", true],
      [-11.43, "lte", "11.43", true],
      [-11.43, "gte", "11.44", false],
    ];

    it.each(cases)(
      "transaction of %s with filter 'amount %s %s' should match: %s",
      (amount, operator, value, expected) => {
        const matched = isMatched(mockTrx("2024-04-26", amount), {
          field: "amount",
          operator,
          value,
        });
        expect(matched).toBe(expected);
      },
    );
  });

  describe("stripDescriptionActions", () => {
    it("strips the two description-editing actions and drops rules left empty", () => {
      const { rules, stripped } = stripDescriptionActions([
        {
          id: "1",
          filters: [],
          actions: [
            { type: "add_tags", value: "a" },
            { type: "set_description", value: "x" },
          ],
        },
        {
          id: "2",
          filters: [],
          actions: [{ type: "remove_words_from_description", value: "y" }],
        },
      ]);
      expect(rules).toEqual([
        { id: "1", filters: [], actions: [{ type: "add_tags", value: "a" }] },
      ]);
      expect(stripped).toBe(2);
    });
  });
});
