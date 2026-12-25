import test from "node:test";
import assert from "node:assert/strict";
import { weeks, durations } from "../src/lib/web-design";
import { checks } from "../src/lib/web-design-checks";
test("every web design week has matching lesson timings and an assessment", () => {
  assert.equal(weeks.length, 8);
  assert.equal(checks.length, 8);
  assert.equal(checks.flat().length, 80);
  assert.equal(Object.keys(durations).length, 40);
  const seen = new Set<string>();
  weeks.forEach((week, i) => {
    assert.equal(
      Object.keys(durations).filter((k) => k.startsWith(i + 1 + ".")).length,
      week.count,
    );
    assert.ok(week.steps.length >= 3);
    assert.equal(checks[i].length, 10);
    for (const [prompt, a, b, c, correct, reason] of checks[i]) {
      assert(!seen.has(prompt));
      seen.add(prompt);
      assert.equal(new Set([a, b, c]).size, 3);
      assert.ok([0, 1, 2].includes(correct));
      assert.ok(reason.length > 30);
    }
  });
});
