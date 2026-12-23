import test from "node:test";
import assert from "node:assert/strict";
import { createRepeatGuard } from "../js/repeat.js";

test("an item held in front of the camera counts once", () => {
  const take = createRepeatGuard(2000);
  assert.equal(take("A", 0), true);
  for (let t = 120; t < 10000; t += 120) assert.equal(take("A", t), false);
  assert.equal(take("A", 11500), false, "a short gap, such as a blurred moment, is not a new item");
});

test("it counts again after being taken away, and other items count at once", () => {
  const take = createRepeatGuard(2000);
  assert.equal(take("A", 0), true);
  assert.equal(take("B", 200), true);
  assert.equal(take("A", 400), false);
  assert.equal(take("A", 2500), true);
});

test("a number read from the printed digits is never added twice in a row", () => {
  const take = createRepeatGuard(2000);
  assert.equal(take("A", 0, "digits"), true);
  assert.equal(take("A", 9000, "digits"), false, "digit reading is slow, so a gap proves nothing");
  assert.equal(take("B", 9500, "digits"), true);
  assert.equal(take("A", 20000, "digits"), true);
});
