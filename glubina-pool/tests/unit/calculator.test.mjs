import assert from "node:assert/strict";
import { test } from "node:test";
import { calculatePoolCost, round10k } from "../../app/lib/calculator.ts";

const baseOptions = { length: 6, width: 3, heat: false, autoCl: false, autoBw: false };

test("selects the nearest price row at the slider limits and an exact match", () => {
  const cases = [
    { length: 3, width: 2, expected: [3, 2.4, 255450] },
    { length: 3, width: 4.5, expected: [2.9, 2.8, 183950] },
    { length: 12, width: 2, expected: [11, 3.6, 1345500] },
    { length: 12, width: 4.5, expected: [12, 4.35, 1618710] },
    { length: 8, width: 2.8, expected: [8, 2.8, 689000] },
  ];

  for (const { length, width, expected } of cases) {
    const { size } = calculatePoolCost({ ...baseOptions, length, width });
    assert.deepEqual([size.l, size.w, size.bowl], expected, `${length} × ${width}`);
  }
});

test("adds disinfection equipment once and gives backwash precedence", () => {
  const chlorine = calculatePoolCost({ ...baseOptions, autoCl: true });
  const backwash = calculatePoolCost({ ...baseOptions, autoBw: true });
  const both = calculatePoolCost({ ...baseOptions, autoCl: true, autoBw: true });

  assert.equal(chlorine.equipTotal, 146454 + 122500);
  assert.equal(chlorine.installTotal, 48800);
  assert.equal(chlorine.disinfection, true);
  assert.equal(backwash.equipTotal, 146454 + 192000 + 109900);
  assert.equal(backwash.installTotal, 61200);
  assert.equal(backwash.disinfection, true);
  assert.deepEqual(both, backwash);
});

test("adds heating equipment and applies the current discount to its installation only", () => {
  const heated = calculatePoolCost({ ...baseOptions, heat: true });

  assert.equal(heated.equipTotal, 146454 + 124932);
  // Installation before the discount: 50,500 + 18,125 = 68,625.
  assert.equal(heated.discount, 13725);
  assert.equal(heated.installTotal, 54900);
  assert.equal(heated.total, 525850 + 400000 + 271386 + 54900);
});

test("keeps the original base and all-options totals and rounds to the nearest 10,000", () => {
  const base = calculatePoolCost(baseOptions);
  assert.equal(base.discount, 10100);
  assert.equal(base.installTotal, 40400);
  assert.equal(base.total, 525850 + 400000 + 146454 + 40400);
  assert.equal(base.totalRounded, 1110000);

  const allOptions = calculatePoolCost({ ...baseOptions, heat: true, autoCl: true, autoBw: true });
  assert.equal(allOptions.discount, 18925);
  assert.equal(allOptions.total, 525850 + 400000 + 573286 + 75700);
  assert.equal(allOptions.totalRounded, 1570000);

  assert.equal(round10k(1249999), 1250000);
  assert.equal(round10k(1245000), 1250000);
  assert.equal(round10k(1244999), 1240000);
});
