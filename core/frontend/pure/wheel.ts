export type WheelMode = "auto" | "trackpad" | "mouse";
export function wheelMode(value: unknown): WheelMode {
  return value === "trackpad" || value === "mouse" ? value : "auto";
}

// Browser wheel events have no reliable device ID. Classify a burst once so
// accelerating or decelerating a swipe cannot switch between pan and zoom.
export function wheelGesture() {
  let last = -Infinity;
  let pan = false;
  let previous: WheelMode | undefined;
  return (mode: WheelMode, e: { timeStamp: number; deltaMode: number; deltaX: number; deltaY: number; ctrlKey: boolean }) => {
    if (e.ctrlKey) {
      last = -Infinity;
      return "zoom";
    }
    if (previous !== mode || e.timeStamp < last || e.timeStamp - last > 160) {
      const step = Math.abs(e.deltaY);
      const coarseWheel = step >= 80 && step % 10 === 0;
      pan = mode === "trackpad" || (mode === "auto" && e.deltaMode === 0 && (e.deltaX !== 0 || !coarseWheel));
    }
    previous = mode;
    last = e.timeStamp;
    return pan ? "pan" : "zoom";
  };
}
