import test from "node:test";
import assert from "node:assert/strict";
import {wheelMode, wheelGesture} from "../frontend/dist/pure/wheel.js";

const event = (timeStamp, deltaY, deltaX = 0, ctrlKey = false, deltaMode = 0) =>
  ({ timeStamp, deltaY, deltaX, ctrlKey, deltaMode });

test("auto locks a swipe through acceleration and reclassifies after a pause", () => {
  const gesture = wheelGesture();
  assert.equal(wheelMode("invalid"), "auto");
  assert.equal(gesture("auto", event(0, 2.5)), "pan");
  assert.equal(gesture("auto", event(14, 120)), "pan");
  assert.equal(gesture("auto", event(300, 120)), "zoom");
  assert.equal(gesture("auto", event(600, 120, 2)), "pan");
  assert.equal(gesture("auto", event(900, 3, 0, false, 1)), "zoom");
});
test("manual modes override the burst and pinch zooms in all modes", () => {
  const gesture = wheelGesture();
  assert.equal(gesture("trackpad", event(1, -300)), "pan");
  assert.equal(gesture("mouse", event(2, 2.5)), "zoom");
  for (const mode of ["auto", "mouse", "trackpad"])
    assert.equal(gesture(mode, event(3, -2, 0, true)), "zoom");
});
