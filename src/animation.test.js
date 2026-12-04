import test from "node:test";
import assert from "node:assert/strict";
import { parseStoryboard } from "./animation.js";

test("validates and normalizes a storyboard", () => {
  const storyboard = parseStoryboard({
    title: "Meme moment",
    scenes: [{
      start: 0,
      end: 4,
      background: "#123456",
      caption: "No way",
      elements: [{
        type: "text", text: "PLOT TWIST", x: 50, y: 45, size: 72,
        color: "#ffffff", effect: "glitch",
      }],
    }],
  }, 4);
  assert.equal(storyboard.scenes[0].elements[0].effect, "glitch");
  assert.equal(storyboard.duration, 4);
});

test("rejects executable or unsupported element types", () => {
  assert.throws(() => parseStoryboard({
    title: "bad",
    scenes: [{ start: 0, end: 2, elements: [{ type: "script", text: "no" }] }],
  }, 2), /unsupported type/i);
});

test("limits the number of scenes", () => {
  assert.throws(() => parseStoryboard({
    title: "too many",
    scenes: Array.from({ length: 17 }, (_, start) => ({
      start, end: start + 1, elements: [],
    })),
  }, 17), /between 1 and 16 scenes/i);
});
