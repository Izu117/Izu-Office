import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { officeSnapshot } from "../src/office-snapshot.ts";
import { watchKeys } from "../src/office-rooms.ts";
import { boardRooms } from "../src/board-model.ts";
import { MOTION_KEY, resolveMotionOverride, savedMotionOverride, saveMotionOverride, searchForMotion } from "../src/motion-pref.ts";
import { isEditableTarget, keepFocusVisible, resolveShortcut } from "../src/shortcuts.ts";
import { MOTION_NOTE, createFlowMap } from "../src/flow-map.ts";

const NOW = Date.parse("2026-12-02T05:41:00Z");
const at = (ms) => new Date(ms).toISOString();
const quietRoles = () => ({ neon: { active: false }, claude: { active: false, workers: 0 }, codex: { active: false, workers: 0 } });
const snap = (patch = {}, observed = NOW) => {
  const projects = Object.fromEntries(watchKeys.map((id) => [id, { claude: { active: false }, agents: [], delegations: [], roles: quietRoles() }]));
  for (const [id, change] of Object.entries(patch)) Object.assign(projects[id], change);
  return officeSnapshot({ observedAt: at(observed), projects }, observed);
};
const LIVE = { hoc: { roles: { ...quietRoles(), claude: { active: true, workers: 1 } } } };
const source = (file) => readFileSync(new URL("../src/" + file, import.meta.url), "utf8");

// ---------- motion-pref.ts ----------
test("motion pref: ?motion= wins, then the saved opt-in, then off", () => {
  assert.equal(MOTION_KEY, "izu-office-motion");
  assert.equal(resolveMotionOverride("", null), false);
  assert.equal(resolveMotionOverride("", undefined), false);
  assert.equal(resolveMotionOverride("", "on"), true);
  for (const junk of ["off", "true", "1", "ON", ""]) assert.equal(resolveMotionOverride("", junk), false, junk);
  assert.equal(resolveMotionOverride("?motion=on", null), true);
  assert.equal(resolveMotionOverride("?view=map&motion=off", "on"), false);
  assert.equal(resolveMotionOverride("?motion=maybe", "on"), true, "an unknown value falls back to the saved choice");
  assert.equal(searchForMotion("?view=map", true), "?view=map", "an unpinned URL is left alone");
  assert.equal(searchForMotion("?view=map&motion=off", true), "?view=map&motion=on");
  assert.equal(searchForMotion("?motion=on", false), "?motion=off");
});

test("motion pref: an opt-in is saved, turning it off removes the key, and broken storage never throws", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const restore = () => { if (original) Object.defineProperty(globalThis, "localStorage", original); else delete globalThis.localStorage; };
  try {
    const store = new Map();
    const calls = [];
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { calls.push(["set", key, value]); store.set(key, String(value)); },
      removeItem: (key) => { calls.push(["remove", key]); store.delete(key); },
    } });
    assert.equal(savedMotionOverride(), null);
    saveMotionOverride(true);
    assert.equal(savedMotionOverride(), "on");
    saveMotionOverride(false);
    assert.equal(savedMotionOverride(), null);
    assert.deepEqual(calls, [["set", MOTION_KEY, "on"], ["remove", MOTION_KEY]]);

    const boom = () => { throw new Error("denied"); };
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: boom, setItem: boom, removeItem: boom } });
    assert.equal(savedMotionOverride(), null);
    assert.doesNotThrow(() => { saveMotionOverride(true); saveMotionOverride(false); });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get: boom });
    assert.equal(savedMotionOverride(), null);
    assert.doesNotThrow(() => saveMotionOverride(true));
  } finally {
    restore();
  }
});

// ---------- shortcuts.ts ----------
const IDS = boardRooms().map((room) => room.id);
const state = (patch = {}) => ({ composerOpen: false, projectIds: IDS, ...patch });
const el = (tagName, attrs = {}, parent = null, extra = {}) => ({ tagName, parent, getAttribute: (name) => (name in attrs ? attrs[name] : null), ...extra });

test("shortcuts: N, M, G and 1–6 map to actions in board order", () => {
  assert.equal(IDS.length, 6);
  for (const key of ["n", "N"]) assert.deepEqual(resolveShortcut({ key }, state()), { kind: "composer" });
  for (const key of ["m", "M"]) assert.deepEqual(resolveShortcut({ key }, state()), { kind: "toggle-view" });
  for (const key of ["g", "G"]) assert.deepEqual(resolveShortcut({ key }, state()), { kind: "next-gate" });
  IDS.forEach((projectId, i) => assert.deepEqual(resolveShortcut({ key: String(i + 1) }, state()), { kind: "select-project", projectId }));
  for (const key of ["0", "7", "9", "x", "Enter", " ", "Escape", "F1", "12"]) assert.equal(resolveShortcut({ key }, state()), null, key);
  assert.equal(resolveShortcut({ key: "4" }, state({ projectIds: IDS.slice(0, 3) })), null, "a missing project is not selected");
  assert.equal(resolveShortcut({ key: "n", target: el("BUTTON") }, state())?.kind, "composer", "a focused button still allows shortcuts");
});

test("shortcuts: modifiers, held keys, handled events and an open composer never trigger", () => {
  for (const patch of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { repeat: true }, { defaultPrevented: true }]) {
    for (const key of ["n", "m", "g", "1"]) assert.equal(resolveShortcut({ key, ...patch }, state()), null, JSON.stringify({ key, ...patch }));
  }
  for (const key of ["n", "m", "g", "1"]) assert.equal(resolveShortcut({ key }, state({ composerOpen: true })), null);
  assert.equal(resolveShortcut({ key: "N", shiftKey: true }, state())?.kind, "composer", "Shift alone is fine (capital letters)");
});

test("shortcuts: keys an IME is composing (Telex/VNI) never trigger", () => {
  for (const key of ["n", "N", "m", "g", "1"]) {
    assert.equal(resolveShortcut({ key, isComposing: true }, state()), null, key);
    assert.notEqual(resolveShortcut({ key, isComposing: false }, state()), null, `${key} outside composition`);
  }
  assert.equal(resolveShortcut({ key: "Process" }, state()), null);
  assert.equal(resolveShortcut({ key: "Process", isComposing: false }, state()), null, "Chromium may report Process before isComposing flips");
});

test("shortcuts: a view switch pulls focus out of the layout it is about to hide", () => {
  const box = (...inside) => ({ contains: (node) => inside.includes(node) });
  const button = () => { const calls = []; return { calls, focus: (options) => calls.push(options) }; };
  const svgNode = { id: "svg-node" };
  const target = button();
  assert.equal(keepFocusVisible(svgNode, [box(svgNode)], target), true);
  assert.deepEqual(target.calls, [{ preventScroll: true }]);
  const projectButton = { id: "project" };
  const fromNav = button();
  assert.equal(keepFocusVisible(projectButton, [box(), box(projectButton)], fromNav), true, "any outgoing container counts");
  assert.equal(fromNav.calls.length, 1);
  const untouched = button();
  assert.equal(keepFocusVisible({ id: "header" }, [box(svgNode)], untouched), false, "focus outside the hidden view stays put");
  assert.equal(keepFocusVisible(null, [box(svgNode)], untouched), false);
  assert.equal(keepFocusVisible(svgNode, [null, box(svgNode)], undefined), false);
  assert.equal(keepFocusVisible(svgNode, [null], untouched), false);
  assert.equal(untouched.calls.length, 0);

  const board = source("office-board.ts");
  const setView = board.slice(board.indexOf("function setView"), board.indexOf("for (const [id, button] of viewButtons)"));
  const rescue = setView.indexOf("keepFocusVisible(document.activeElement, layout.querySelectorAll(next === \"board\" ? \":scope > .flow-map\" : \":scope > nav, :scope > .board-center\"), viewButtons.get(next));");
  assert.ok(rescue > 0, "setView rescues focus from the outgoing containers named in flow-map.css");
  assert.ok(rescue < setView.indexOf("layout.dataset.view = next;"), "before the outgoing view is hidden");
  const css = source("flow-map.css");
  assert.ok(css.includes('.board-layout[data-view="board"] > .flow-map { display:none; }'));
  assert.ok(css.includes('.board-layout[data-view="map"] > nav, .board-layout[data-view="map"] > .board-center { display:none; }'));
});

test("shortcuts: N is consumed on keydown and the composer opens on keyup, so no stray \"n\" reaches its textarea", () => {
  const board = source("office-board.ts");
  const keydownAt = board.indexOf('document.addEventListener("keydown"');
  const keyupAt = board.indexOf('document.addEventListener("keyup"');
  const blurAt = board.indexOf('window.addEventListener("blur"');
  assert.ok(keydownAt > 0 && keydownAt < keyupAt && keyupAt < blurAt);
  const keydown = board.slice(keydownAt, keyupAt);
  const keyup = board.slice(keyupAt, blurAt);
  const blur = board.slice(blurAt, board.indexOf("// Live run/gate badge"));
  assert.match(board, /let pendingComposerKey: string \| null = null;/);
  const prevent = keydown.indexOf("event.preventDefault();");
  assert.ok(prevent > 0);
  assert.ok(prevent < keydown.indexOf('if (action.kind === "composer") pendingComposerKey = event.key.toLowerCase();'), "keydown only arms the composer, after consuming N");
  assert.doesNotMatch(keydown, /composer\.open\(|setTimeout/, "the composer never opens during keydown, nor on a timer");
  assert.ok(prevent < keydown.indexOf("setView("), "and before the view switch moves focus");
  assert.equal(keydown.match(/event\.preventDefault\(\)/g).length, 1);
  assert.match(keyup, /if \(pendingComposerKey === null \|\| event\.key\.toLowerCase\(\) !== pendingComposerKey\) return;\r?\n  pendingComposerKey = null;/, "only the armed key's release opens it, once");
  assert.match(keyup, /if \(document\.querySelector\("\.neon-composer\[open\]"\) === null\) composer\.open\(selected\);/);
  assert.equal(keyup.match(/composer\.open\(/g).length, 1);
  assert.match(blur, /pendingComposerKey = null;/, "losing focus mid-press drops the armed key");
  assert.doesNotMatch(blur, /composer\.open\(/);
});

test("shortcuts: typing in a field or an editable region never triggers", () => {
  for (const tag of ["INPUT", "TEXTAREA", "SELECT", "input", "textarea"]) {
    assert.equal(isEditableTarget(el(tag)), true, tag);
    assert.equal(resolveShortcut({ key: "n", target: el(tag) }, state()), null, tag);
  }
  assert.equal(isEditableTarget(el("DIV", {}, null, { isContentEditable: true })), true);
  for (const value of ["", "true", "plaintext-only", "TRUE"]) assert.equal(isEditableTarget(el("DIV", { contenteditable: value })), true, value);
  const region = el("DIV", { contenteditable: "true" });
  const nested = el("SPAN", {}, el("P", {}, region));
  assert.equal(isEditableTarget(nested), true, "inside an editable region");
  assert.equal(isEditableTarget(el("SPAN", {}, el("DIV", { contenteditable: "false" }, region))), false, "an explicit false island is not editable");
  const real = { tagName: "SPAN", getAttribute: () => null, parentElement: { tagName: "DIV", getAttribute: (n) => (n === "contenteditable" ? "" : null), parentElement: null } };
  assert.equal(isEditableTarget(real), true, "walks parentElement in a real DOM");
  for (const target of [null, undefined, "INPUT", 3, {}, el("BUTTON"), el("DIV", { contenteditable: "false" }), el("DIV", {}, null, { isContentEditable: false })]) {
    assert.equal(isEditableTarget(target), false, String(target?.tagName ?? target));
  }
  const loop = el("DIV");
  loop.parent = loop;
  assert.equal(isEditableTarget(loop), false, "a cyclic parent chain terminates");
});

// ---------- flow-map.ts: restored opt-in ----------
function fakeDom() {
  const make = (tag, ns = null) => ({
    tag, ns, attrs: {}, children: [], parent: null, listeners: {}, _text: "",
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
    removeAttribute(name) { delete this.attrs[name]; },
    append(...kids) { for (const kid of kids) { kid.parent = this; this.children.push(kid); } },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    get textContent() { return this.children.length ? this.children.map((kid) => kid.textContent).join("") : this._text; },
    set textContent(value) { this.children = []; this._text = String(value); },
    set innerHTML(_) { throw new Error("markup assignment"); },
  });
  const query = { matches: true, listeners: [], addEventListener(type, fn) { if (type === "change") this.listeners.push(fn); } };
  const doc = {
    hidden: false,
    listeners: {},
    defaultView: { matchMedia: () => query },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    createElement: (tag) => make(tag),
    createElementNS: (ns, tag) => make(tag, ns),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), parent: null }),
  };
  const find = (pred, root) => { const out = []; const walk = (n) => { if (pred(n)) out.push(n); for (const kid of n.children ?? []) walk(kid); }; walk(root); return out; };
  return { doc, query, find };
}
const parts = (map, find) => ({
  svg: find((n) => n.tag === "svg", map.root)[0],
  toggle: find((n) => n.attrs?.class === "flow-motion-toggle", map.root)[0],
  note: find((n) => n.attrs?.class === "flow-motion-note", map.root)[0],
  controls: find((n) => n.attrs?.class === "flow-motion-controls", map.root)[0],
});

test("flow map: without options the reduced-motion default stays static and the toggle reports nothing", () => {
  const { doc, find } = fakeDom();
  const map = createFlowMap(() => {}, doc);
  const { svg, toggle, note, controls } = parts(map, find);
  map.render("connected", snap(LIVE), NOW, "hoc");
  assert.equal(svg.attrs["data-motion"], "off");
  assert.equal(svg.attrs["data-motion-override"], undefined);
  assert.equal(toggle.attrs["aria-pressed"], "false");
  assert.equal(toggle.textContent, "Bật tia sáng");
  assert.equal(note.textContent, MOTION_NOTE);
  assert.equal(controls.attrs.hidden, undefined);
  assert.doesNotThrow(() => toggle.listeners.click());
  assert.equal(svg.attrs["data-motion"], "on");
});

test("flow map: a restored opt-in starts lit, and each toggle reports its new value", () => {
  const { doc, find } = fakeDom();
  const changes = [];
  const map = createFlowMap(() => {}, doc, undefined, undefined, { initialMotionOverride: true, onMotionOverrideChange: (on) => changes.push(on) });
  const { svg, toggle, note } = parts(map, find);
  assert.equal(toggle.attrs["aria-pressed"], "true");
  assert.equal(toggle.textContent, "Tắt tia sáng");
  assert.equal(note.textContent, "Đang bật tia sáng trong trang");
  assert.equal(svg.attrs["data-motion"], "off", "nothing moves before the first connected render");
  map.render("connected", snap(LIVE), NOW, "hoc");
  assert.equal(svg.attrs["data-motion"], "on");
  assert.equal(svg.attrs["data-motion-override"], "true");
  assert.deepEqual(changes, [], "restoring is not a change");
  toggle.listeners.click();
  assert.deepEqual(changes, [false]);
  assert.equal(svg.attrs["data-motion"], "off");
  assert.equal(svg.attrs["data-motion-override"], undefined);
  assert.equal(toggle.textContent, "Bật tia sáng");
  assert.equal(note.textContent, MOTION_NOTE);
  toggle.listeners.click();
  assert.deepEqual(changes, [false, true]);
  assert.equal(svg.attrs["data-motion"], "on");
});

test("flow map: a restored opt-in still parks on stopMotion, a hidden tab and stale or unavailable data", () => {
  const { doc, query, find } = fakeDom();
  const changes = [];
  const map = createFlowMap(() => {}, doc, undefined, undefined, { initialMotionOverride: true, onMotionOverrideChange: (on) => changes.push(on) });
  const { svg } = parts(map, find);
  map.render("connected", snap(LIVE), NOW, "hoc");
  assert.equal(svg.attrs["data-motion"], "on");
  map.stopMotion();
  assert.equal(svg.attrs["data-motion"], "off");
  assert.equal(svg.attrs["data-motion-override"], "true", "parking keeps the choice");
  for (const fn of query.listeners) fn({ matches: true });
  assert.equal(svg.attrs["data-motion"], "off");
  map.render("connected", snap(LIVE), NOW + 3000, "hoc");
  assert.equal(svg.attrs["data-motion"], "on");
  doc.hidden = true;
  doc.listeners.visibilitychange();
  assert.equal(svg.attrs["data-motion"], "off");
  doc.hidden = false;
  doc.listeners.visibilitychange();
  assert.equal(svg.attrs["data-motion"], "on");
  for (const connection of ["stale", "unavailable"]) {
    map.render(connection, snap(LIVE), NOW + 6000, "hoc");
    assert.equal(svg.attrs["data-motion"], "off", connection);
    assert.equal(svg.attrs["data-motion-override"], "true");
  }
  const [demo] = find((n) => n.attrs?.class === "flow-demo", map.root);
  demo.listeners.click();
  assert.equal(svg.attrs["data-motion"], "on", "the preview is current data");
  assert.deepEqual(changes, [], "parking never rewrites the saved choice");
});

// ---------- source hygiene ----------
test("sources: storage stays in theme.ts / motion-pref.ts, and the page wires both features once", () => {
  const board = source("office-board.ts");
  const map = source("flow-map.ts");
  const shortcuts = source("shortcuts.ts");
  for (const text of [board, map, shortcuts]) assert.doesNotMatch(text, /localStorage|sessionStorage/);
  assert.equal(board.match(/\.innerHTML\s*=/g).length, 1);
  assert.doesNotMatch(map + shortcuts, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.doesNotMatch(shortcuts, /document\.|window\.|addEventListener/, "the resolver is pure");
  assert.match(source("motion-pref.ts"), /removeItem\(MOTION_KEY\)/);
  assert.equal(board.match(/document\.addEventListener\("keydown"/g)?.length, 1, "one global keydown handler");
  assert.match(board, /initialMotionOverride: resolveMotionOverride\(location\.search, savedMotionOverride\(\)\)/);
  assert.match(board, /saveMotionOverride\(on\)/);
  assert.match(board, /resolveShortcut\(event, \{ composerOpen, projectIds \}\)/);
  assert.match(board, /if \(action\.kind === "next-gate" && !gotoNextGate\(\)\) return;/, "an inert G is not consumed");
  assert.match(board, /function gotoNextGate\(\): boolean \{\r?\n  if \(!gatePillEnabled\(feed\.connection, pendingGateProjects\(projects, feed\.snapshot\)\.length\)\) return false;/);
  for (const hint of ['title="Soạn lệnh Neon (N)"', 'title="Chuyển Bảng / Sơ đồ (M)"', 'title="Nhảy tới dự án có cổng chờ (G)"']) assert.ok(board.includes(hint), hint);
  const css = source("office-board.css");
  assert.equal(css.includes("transition"), false);
  assert.equal(css.match(/animation\s*:/g).length, 1);
});
