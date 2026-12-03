// Exercise the compiled AppShell, not a reconstruction of its flex row.
const report = document.querySelector("#report");
const runButton = document.querySelector("#run");
const frame = document.querySelector("iframe");
const editorSelector = 'textarea[aria-label="Message"]';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function until(read, message) {
  const end = performance.now() + 10_000;
  do {
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 30));
  } while (performance.now() < end);
  throw new Error(message);
}

async function ready() {
  const doc = await until(() => frame.contentDocument?.querySelector(editorSelector) && frame.contentDocument,
    "The production composer did not mount");
  await until(() => !doc.querySelector('[aria-label="Metis onboarding"]'), "The fixture onboarding did not close");
  await doc.fonts.ready;
  return doc;
}

function setDraft(editor, value) {
  const win = editor.ownerDocument.defaultView;
  Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value").set.call(editor, value);
  editor.dispatchEvent(new win.Event("input", { bubbles: true }));
}

function measure(editor) {
  const form = editor.closest("form");
  const add = form?.querySelector('button[aria-label="Add"]');
  const send = form?.querySelector('button[aria-label="Send"]');
  assert(add && send && !send.disabled, "The typed draft must share a usable form with Add and Send");
  const { x, width, height } = editor.getBoundingClientRect();
  const a = add.getBoundingClientRect(), s = send.getBoundingClientRect();
  assert(width > 100 && height > 0 && a.width > 0 && s.width > 0, "The composer and action controls must be visible");
  return { x, width, height, addX: a.x, addY: a.y, sendX: s.x, sendY: s.y };
}

function stableActionRow(before, after) {
  for (const key of ["x", "width", "addX", "addY", "sendX", "sendY"]) {
    assert(Math.abs(before[key] - after[key]) <= 1, key + " shifted from " + before[key] + " to " + after[key]);
  }
}

async function submissions() {
  const response = await fetch("/fixture/check");
  assert(response.ok, "Could not read fixture submission count");
  return (await response.json()).submissions;
}

async function check() {
  const doc = await ready();
  const editor = doc.querySelector(editorSelector);
  const win = doc.defaultView;
  assert(win.innerWidth === 390, "Expected the mobile composer at an actual 390px viewport");
  const beforeSubmissions = await submissions();
  const short = "QA width short.";
  const wrapped = short + " QA width second visible phrase; QA width third visible phrase.";
  assert(!wrapped.includes("\n"), "The fixture should reflow without explicit newlines");

  editor.focus();
  setDraft(editor, short);
  await until(() => editor.closest("form")?.querySelector('button[aria-label="Send"]:not(:disabled)'),
    "Typing did not enable Send");
  const before = measure(editor);
  const lineHeight = parseFloat(win.getComputedStyle(editor).lineHeight);
  assert(Number.isFinite(lineHeight) && lineHeight > 0, "Expected a measurable line height");

  setDraft(editor, wrapped);
  await until(() => editor.getBoundingClientRect().height >= before.height + lineHeight,
    "A draft without newlines did not wrap to another line");
  assert(doc.querySelector(editorSelector) === editor && doc.activeElement === editor, "Wrapping must keep the same focused input");
  assert(editor.value === wrapped, "Wrapping must keep the exact draft");
  assert(!editor.closest("form").querySelector('[aria-label="Exit full-screen composer"]'), "The draft must stay in the compact composer");
  const after = measure(editor);
  stableActionRow(before, after);

  setDraft(editor, short);
  await until(() => Math.abs(editor.getBoundingClientRect().height - before.height) <= 1,
    "Shortening the draft did not restore its original height");
  stableActionRow(before, measure(editor));
  assert(await submissions() === beforeSubmissions, "Draft reflow must not submit a run");
  return { viewport: win.innerWidth, before, wrapped: after };
}

runButton.addEventListener("click", async () => {
  runButton.disabled = true;
  report.textContent = "Running…";
  try {
    const result = await check();
    report.textContent = "COMPOSER_REFLOW_PASS\n" + JSON.stringify(result);
  } catch (error) {
    report.textContent = "COMPOSER_REFLOW_FAIL\n" + String(error);
  } finally {
    runButton.disabled = false;
  }
});
