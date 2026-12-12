'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const net = require('node:net');
const path = require('node:path');
const { chromium } = require('playwright');

const DEAL = 'danaFixture-CedarHollow-opp';
const CONTROLS = {
  'no-deal-tools-return': ['loc.scroller.scrollTop = loc.top;'],
  'no-destination': ['heading?.focus({ preventScroll: true });', 'heading?.scrollIntoView({ block: "start", inline: "nearest" });'],
  'no-repair-focus': ['if (event.button === 0 && field instanceof HTMLTextAreaElement && event.currentTarget.closest(".sc-card")?.contains(field))'],
  'no-deal-tools-focus': ['details.querySelector("summary")?.focus({ preventScroll: true });'],
};
const CONTROL_PATHS = { 'no-deal-tools-focus': '/src/pages/SellerCallWorkspace.tsx' };
const CONTROL = process.env.CONTROL;

async function main() {
  assert.ok(!CONTROL || Object.hasOwn(CONTROLS, CONTROL), `Unknown control: ${CONTROL}`);
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const server = spawn(process.execPath, [path.join(__dirname, 'harness/offer-sales-walk/server.cjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  const base = `http://127.0.0.1:${port}`;
  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.stdout.on('data', (data) => { if (String(data).includes('ready')) resolve(); });
      server.once('error', reject);
      server.once('exit', (code) => reject(new Error(`Fixture server exited ${code}`)));
    });
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 760 } });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    if (CONTROL) {
      await page.route((url) => url.pathname === (CONTROL_PATHS[CONTROL] || '/src/components/SellerConversation.tsx'), async (route) => {
        const response = await route.fetch();
        let source = await response.text();
        for (const line of CONTROLS[CONTROL]) {
          assert.equal(source.split(line).length, 2, `Control must match once: ${line}`);
          source = source.replace(line, CONTROL === 'no-repair-focus' ? 'if (false)' : '');
        }
        await route.fulfill({ response, body: source });
      });
    }
    await page.goto(`${base}/contacts/danaFixtureContact`);
    const callUrl = `${base}/contacts/danaFixtureContact/seller-call?deal=${DEAL}`;
    await page.goto(callUrl);
    const t = (id) => page.getByTestId(id);
    const card = t('sc-card');
    await card.waitFor();
    const getWrites = async () => (await fetch(`${base}/__walk/raw`).then((response) => response.json())).writes;
    const writesBefore = await getWrites();
    const scrollTop = () => page.locator('main').evaluate((main) => main.scrollTop);
    await t('sc-nav-opening').click();
    const startingQuestion = 'opening';

    async function expectDestination(label, selector) {
      const heading = page.locator(selector);
      await heading.waitFor();
      const position = await heading.evaluate((node) => {
        const main = node.closest('main');
        const box = main.getBoundingClientRect();
        const scrollPadding = parseFloat(getComputedStyle(main).scrollPaddingTop) || 0;
        const rect = node.getBoundingClientRect();
        return { focused: document.activeElement === node, top: rect.top, bottom: rect.bottom, viewportTop: box.top + scrollPadding, viewportBottom: box.bottom };
      });
      assert.ok(position.focused && Math.abs(position.top - position.viewportTop) <= 3 && position.bottom <= position.viewportBottom, `${label}: ${JSON.stringify(position)}`);
      console.log(`PASS  ${label}`);
    }

    const note = t('sc-field-opening-response');
    const longNote = 'Fictional seller note with additional context.\n'.repeat(24);
    await note.fill(longNote);
    await note.press('End');
    const editTop = await scrollTop();
    await note.press('!');
    assert.equal(await scrollTop(), editTop, 'Typing stays in place');
    const editedNote = await note.inputValue();
    assert.equal(editedNote.length, longNote.length + 1);
    console.log('PASS  Editing a long response keeps its scroll position');

    const details = t('sc-followups');
    const summary = details.locator('summary');
    await summary.scrollIntoViewIfNeeded();
    const detailsTop = await scrollTop();
    await summary.click();
    assert.equal(await details.getAttribute('open'), '');
    assert.equal(await scrollTop(), detailsTop, 'Expanding details stays in place');
    console.log('PASS  Expanding optional follow-ups keeps its scroll position');

    await t('sc-next').click();
    assert.notEqual(await card.getAttribute('data-question'), startingQuestion);
    await expectDestination('Next from the bottom places focus on the visible destination heading', '#sc-question-title');

    await t('sc-prev').click();
    assert.equal(await card.getAttribute('data-question'), startingQuestion);
    await expectDestination('Previous restores the question at its heading', '#sc-question-title');
    assert.equal(await note.inputValue(), editedNote);
    console.log('PASS  Returning preserves the long response');

    await note.evaluate((node) => { node.focus(); node.setSelectionRange(4, 11, 'backward'); });
    const toolReturn = await scrollTop();
    await t('seller-call-deal-tools-jump').click();
    // goToDealTools focuses the summary in a later animation frame: wait (bounded) for that exact node to receive focus.
    await page.getByTestId('seller-call-deal-tools-summary').evaluate((node, ms) => new Promise((resolve, reject) => {
      const deadline = performance.now() + ms;
      (function check() {
        if (document.activeElement === node) resolve();
        else if (performance.now() >= deadline) reject(new Error('Deal Tools did not receive focus'));
        else setTimeout(check, 10);
      })();
    }), 2000);
    assert.ok(Math.abs((await scrollTop()) - toolReturn) > 5, 'Deal Tools actually moved the viewport');
    await t('deal-previous-step-go').click();
    assert.equal(await card.getAttribute('data-question'), startingQuestion);
    const restored = await note.evaluate((node) => ({
      focused: document.activeElement === node, value: node.value, start: node.selectionStart, end: node.selectionEnd, direction: node.selectionDirection,
    }));
    assert.deepEqual(restored, { focused: true, value: editedNote, start: 4, end: 11, direction: 'backward' });
    assert.ok(Math.abs((await scrollTop()) - toolReturn) <= 5, 'Previous restores the temporary Deal Tools return scroll');
    console.log('PASS Previous from temporary Deal Tools restores scroll, field focus, draft and caret');

    await t('sc-activity-offer').click();
    await t('sc-inline-offer').waitFor();
    await expectDestination('Offer Strategy tab opens at its heading', '[data-testid="sc-activity-card"] h3');

    await t('sc-activity-talk').click();
    await expectDestination('Talk to Seller tab returns at the question heading', '#sc-question-title');

    await t('sc-nav-price').click();
    const price = t('sc-field-price-amount');
    const salesButton = t('price-see-sales');
    await price.fill('205000');
    await salesButton.scrollIntoViewIfNeeded();
    await price.evaluate((input) => {
      input.focus({ preventScroll: true });
      input.setSelectionRange(1, 4, 'backward');
    });
    const viewerTop = await scrollTop();
    await salesButton.click();
    await t('saved-sales').waitFor();
    await page.keyboard.press('Escape');
    await t('saved-sales').waitFor({ state: 'detached' });
    assert.equal(await card.getAttribute('data-question'), 'price');
    assert.equal(await scrollTop(), viewerTop);
    assert.deepEqual(await price.evaluate((input) => ({
      text: input.value,
      focused: document.activeElement === input,
      selection: [input.selectionStart, input.selectionEnd, input.selectionDirection],
    })), { text: '205000', focused: true, selection: [1, 4, 'backward'] });
    console.log('PASS  Closing the saved-sales viewer restores the same question, text, selection, focus and scroll');

    await price.fill('abc');
    await t('sc-next').click();
    await t('sc-step-msg').waitFor();
    assert.equal(await card.getAttribute('data-question'), 'price');
    assert.equal(await price.inputValue(), 'abc');
    console.log('PASS  Confirm & Next refuses an invalid price and keeps the question and draft');

    await t('sc-nav-condition').click();
    const repairsNote = t('sc-field-condition-overall');
    const repairsLink = t('sc-repairs-link');
    await repairsNote.fill(longNote);
    await repairsLink.scrollIntoViewIfNeeded();
    await repairsNote.evaluate((input) => {
      input.focus({ preventScroll: true });
      input.setSelectionRange(3, 9);
    });
    const repairsTop = await scrollTop();
    const [estimator] = await Promise.all([context.waitForEvent('page'), repairsLink.click()]);
    await estimator.waitForURL((url) => url.origin === base, { waitUntil: 'domcontentloaded' });
    await estimator.close();
    assert.equal(await card.getAttribute('data-question'), 'condition');
    assert.equal(await scrollTop(), repairsTop);
    assert.deepEqual(await repairsNote.evaluate((input) => ({
      text: input.value,
      focused: document.activeElement === input,
      selection: [input.selectionStart, input.selectionEnd],
    })), { text: longNote, focused: true, selection: [3, 9] });
    console.log('PASS  Returning from the repair estimator keeps the question, draft, selection, focus and scroll');

    assert.deepEqual(await getWrites(), writesBefore);
    console.log('PASS  Editing, expanding and moving between these screens sends no writes');

    await t('sc-nav-summary').click();
    const save = t('sc-save');
    await save.scrollIntoViewIfNeeded();
    const saveTop = await scrollTop();
    await save.click();
    const noteResult = t('sc-save-result-note');
    await noteResult.waitFor();
    assert.equal(await t('sc-save-item-note').getAttribute('data-result'), 'confirmed');
    assert.equal(await card.getAttribute('data-question'), 'summary');
    assert.equal(await scrollTop(), saveTop, 'Save with no advance stays in place');
    console.log('PASS  A confirmed non-advancing Save keeps the summary and scroll position');

    await t('sc-next').click();
    await t('sc-inline-condition').waitFor();
    await expectDestination('Next from the summary opens Property Condition at its heading', '[data-testid="sc-activity-card"] h3');

    await t('sc-nav-opening').click();
    const unsavedNote = editedNote + 'An unsaved follow-up.';
    await note.fill(unsavedNote);
    const backTop = await scrollTop();
    const prompted = page.waitForEvent('dialog').then(async (dialog) => {
      await dialog.dismiss();
      return dialog.type();
    });
    await page.evaluate(() => history.back());
    assert.equal(await prompted, 'beforeunload');
    assert.equal(page.url(), callUrl);
    assert.equal(await card.getAttribute('data-question'), startingQuestion);
    assert.equal(await note.inputValue(), unsavedNote);
    assert.equal(await scrollTop(), backTop);
    assert.ok(await note.evaluate((input) => document.activeElement === input));
    console.log('PASS  Cancelling browser Back keeps the unsaved response, focus and scroll');
  } finally {
    await browser?.close();
    server.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
