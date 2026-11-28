import assert from "node:assert/strict";
import test from "node:test";
import { formatDate } from "../src/lib/client";
import { describeMood } from "../src/lib/diary-mood";

test("older diary descriptions share filter tags and retain their final mood", () => {
  assert.deepEqual(describeMood("从焦虑转为格外平静，温暖的钢琴慢慢加入"), {
    primary: "平静", tags: ["焦虑", "平静", "温暖"], intensity: "强烈",
  });
  assert.deepEqual(describeMood("宁静、放松、治愈"), { primary: "平静", tags: ["平静"], intensity: null });
  assert.deepEqual(describeMood("有点怀旧"), { primary: "怀念", tags: ["怀念"], intensity: "轻微" });
  assert.equal(describeMood("弦乐和鸟鸣").primary, "未分类");
});

test("a diary date includes the year when it differs from the current year", () => {
  const today = new Date(2026, 0, 1, 12);
  assert.match(formatDate(new Date(2025, 11, 31, 12).toISOString(), today), /2025/);
  assert.doesNotMatch(formatDate(today.toISOString(), today), /2026/);
});
