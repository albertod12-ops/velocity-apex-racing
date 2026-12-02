// input.js — Keyboard and mouse input for Apex Foundry.
//
// Keyboard drives the car; the mouse drives every menu and can also drive
// the car (hold left button = throttle toward the cursor, right = brake).
// All state is polled each frame, never event-driven, so a held key and a
// held button behave identically.

export function createInput(canvas) {
  const keys = new Set();
  const pressed = new Set(); // edge-triggered: keys that went down this frame
  const state = {
    keys,
    pressed,
    mouseX: 0, mouseY: 0,
    mouseDown: false, mouseRight: false,
    clicked: null, // {x, y} consumed by the menu each frame
    anyKey: false,
  };
  const code = (e) => e.code;

  window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    if (!e.repeat) {
      state.anyKey = true;
      pressed.add(code(e)); // a tap between two frames still registers
    }
    keys.add(code(e));
  });
  window.addEventListener('keyup', (e) => keys.delete(code(e)));
  window.addEventListener('blur', () => keys.clear());

  canvas.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    state.mouseX = (e.clientX - r.left) * (canvas.width / r.width);
    state.mouseY = (e.clientY - r.top) * (canvas.height / r.height);
  });
  canvas.addEventListener('mousedown', (e) => {
    if (e.button === 0) { state.mouseDown = true; state.clicked = { x: state.mouseX, y: state.mouseY }; }
    if (e.button === 2) state.mouseRight = true;
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) state.mouseDown = false;
    if (e.button === 2) state.mouseRight = false;
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  return state;
}

export function isDown(input, ...codes) {
  return codes.some((c) => input.keys.has(c));
}

// Driving input for one frame: keyboard first, mouse-drive as a fallback
// when no driving key is held and the left button is down.
export function readDrivingInput(input, car, canvasW, canvasH, camera) {
  const up = isDown(input, 'KeyW', 'ArrowUp') ? 1 : 0;
  const down = isDown(input, 'KeyS', 'ArrowDown') ? 1 : 0;
  const left = isDown(input, 'KeyA', 'ArrowLeft') ? 1 : 0;
  const right = isDown(input, 'KeyD', 'ArrowRight') ? 1 : 0;
  const brake = isDown(input, 'Space') ? 1 : 0;
  const boost = isDown(input, 'ShiftLeft', 'ShiftRight') ? 1 : 0;
  if (up || down || left || right) return { up, down, left, right, brake, boost };

  // Mouse-drive: steer toward the cursor, throttle while held.
  if (input.mouseDown && camera) {
    const wx = camera.x + (input.mouseX - canvasW / 2) / camera.scale;
    const wy = camera.y + (input.mouseY - canvasH / 2) / camera.scale;
    const want = Math.atan2(wy - car.y, wx - car.x);
    let diff = want - car.angle;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    return {
      up: 1, down: 0,
      left: diff < -0.12 ? 1 : 0,
      right: diff > 0.12 ? 1 : 0,
      brake: input.mouseRight ? 1 : 0,
      boost: 0,
    };
  }
  return { up: 0, down: input.mouseRight ? 1 : 0, left: 0, right: 0, brake: input.mouseRight ? 1 : 0, boost: 0 };
}

export function pressed(input, ...codes) {
  // Edge-triggered check: true on the frame the key went down, even for a
  // tap shorter than one frame (Playwright press, fast human tap).
  return codes.some((c) => input.pressed.has(c));
}

export function endFrame(input) {
  input._prev = new Set(input.keys);
  input.pressed.clear();
  input.clicked = null;
  input.anyKey = false;
}
