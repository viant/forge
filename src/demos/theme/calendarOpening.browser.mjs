import assert from 'node:assert/strict';

// Observe native menu mounting, then sample after its own layout/rAF work and
// before the browser paints. The observer belongs only to this regression.
async function openingFrames(trigger, rapidReopen = false) {
    if (rapidReopen) await trigger.click();
    const pending = await trigger.evaluateHandle(button => {
        const target = button.closest('[role="combobox"]');
        const id = target.getAttribute('aria-controls');
        let cancel;
        const result = new Promise((resolve, reject) => {
            let collecting = false, stopped = false, frameId, wasEntered = false;
            const observer = new MutationObserver(collect);
            cancel = () => finish(null, {cancelled:true});
            const timeout = setTimeout(() => finish(new Error('Calendar menu did not stabilize')), 3000);
            function finish(error, proof) {
                if (stopped) return;
                stopped = true;
                observer.disconnect();
                clearTimeout(timeout);
                cancelAnimationFrame(frameId);
                if (error) reject(error); else resolve(proof);
            }
            function collect() {
                const menu = document.getElementById(id);
                if (collecting || !menu || target.getAttribute('aria-expanded') !== 'true') return;
                collecting = true;
                observer.disconnect();
                const frames = [];
                function sample() {
                    if (stopped) return;
                    try {
                        const selected = menu.querySelector('[aria-selected="true"]');
                        if (!menu.isConnected || !selected?.isConnected) throw new Error('Native calendar selection detached during opening');
                        const item = selected.getBoundingClientRect(), panel = menu.getBoundingClientRect();
                        let paintable = item.width > 0 && item.height > 0 && panel.width > 0 && panel.height > 0;
                        for (let node = menu; node; node = node.parentElement) {
                            const css = getComputedStyle(node);
                            if (css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) === 0) paintable = false;
                        }
                        const classes = menu.closest('.bp6-popover-transition-container').classList;
                        const entered = !classes.contains('bp6-popover-enter-active') && !classes.contains('bp6-popover-appear-active') &&
                            (classes.contains('bp6-popover-enter-done') || classes.contains('bp6-popover-appear-done'));
                        const frame = {selected:selected.textContent.trim(), active:menu.querySelector('.bp6-active')?.textContent.trim(),
                            scroll:menu.scrollTop, clientHeight:menu.clientHeight, scrollHeight:menu.scrollHeight, visible:paintable && item.top >= panel.top - 1 && item.bottom <= panel.bottom + 1 &&
                                item.left >= panel.left - 1 && item.right <= panel.right + 1 && item.top >= 0 && item.bottom <= innerHeight,
                            entered};
                        if (paintable && frames.length < 3) frames.push(frame);
                        // Include one frame after native onOpened has run, so a later
                        // transition-end scroll cannot hide behind early success.
                        if (paintable && entered && wasEntered && frames.length === 3) return finish(null, {frames, settled:frame});
                        wasEntered = entered;
                        frameId = requestAnimationFrame(sample);
                    } catch (error) { finish(error); }
                }
                frameId = requestAnimationFrame(sample);
            }
            observer.observe(document.body, {childList:true, subtree:true, attributes:true, attributeFilter:['aria-expanded']});
        });
        return {result, cancel:() => cancel()};
    });
    try {
        // Use the native pointer path: Blueprint intentionally ignores untrusted
        // programmatic button clicks while its Select is already open.
        await trigger.click();
        return await pending.evaluate(proof => proof.result);
    } finally {
        await pending.evaluate(proof => proof.cancel());
        await pending.dispose();
    }
}

export async function verifyCalendarOpening(page) {
    await verifyAdjacentCalendars(page);
    const field = page.getByRole('combobox', {name:'Date', exact:true});
    const initial = await field.inputValue();
    await field.fill('12/12/2038');
    await field.press('Tab');
    await field.click();
    const committed = await field.inputValue();
    // The supported minimum DateInput regenerates its aria-controls id on render.
    // Bind to its native visible calendar anatomy, rather than retaining that id.
    const calendar = page.locator('.bp6-date-input-popover .bp6-datepicker:visible');
    const year = calendar.getByRole('button', {name:'Year:', exact:true});
    const month = calendar.getByRole('button', {name:'Month:', exact:true});
    const expectFrames = (proof, value) => {
        const frames = [...proof.frames, proof.settled];
        assert.ok(proof.frames.length === 3 && frames.every(frame => frame.selected === value && frame.active === value && frame.visible),
            'Calendar selection must be visible in the first painted frames: ' + JSON.stringify(frames));
        assert.equal(new Set(frames.map(frame => frame.scroll)).size, 1, 'Opening must not animate or jump the list scroll');
    };
    const initialYear = await openingFrames(year);
    expectFrames(initialYear, '2038');
    const yearMenu = page.getByRole('listbox', {name:'Year:', exact:true});
    await year.press('ArrowDown');
    assert.equal(await yearMenu.locator('[aria-selected="true"]').textContent(), '2038');
    assert.equal(await yearMenu.locator('.bp6-active').textContent(), '2039');
    const reopenedYear = await openingFrames(year, true);
    expectFrames(reopenedYear, '2038');
    await yearMenu.getByRole('option', {name:'2038', exact:true}).click();
    await yearMenu.waitFor({state:'detached'});
    const december = await openingFrames(month);
    expectFrames(december, 'December');
    const monthMenu = page.getByRole('listbox', {name:'Month:', exact:true});
    await monthMenu.getByRole('option', {name:'January', exact:true}).click();
    await monthMenu.waitFor({state:'detached'});
    const january = await openingFrames(month);
    expectFrames(january, 'January');
    await monthMenu.getByRole('option', {name:'December', exact:true}).click();
    await monthMenu.waitFor({state:'detached'});
    assert.equal(await field.inputValue(), committed, 'Header browsing preserves the committed input value');
    await field.fill(initial);
    await page.getByRole('heading', {name:'Workspace design system', exact:true}).click();
    await calendar.waitFor({state:'hidden'});
    assert.equal(await field.inputValue(), initial, 'The regression restores its synthetic input');
    console.log(JSON.stringify({calendarOpening:{year:initialYear.settled,reopenedYear:reopenedYear.settled,december:december.settled,january:january.settled}}));
}

async function verifyAdjacentCalendars(page) {
    const start = page.getByRole('combobox', {name:'Start 1', exact:true});
    const end = page.getByRole('combobox', {name:'End 1', exact:true});
    const calendar = page.locator('.bp6-date-input-popover .bp6-datepicker:visible');
    const add = page.getByRole('button', {name:'Add interval', exact:true});
    await start.fill('01/01/2030');
    await start.press('Tab');
    await calendar.locator(':focus').waitFor({timeout:3000});
    // WebDriver can move focus directly to a second input without a pointer
    // dismissal. Native Tab into either calendar must still work.
    await end.fill('01/07/2030');
    await end.press('Tab');
    await page.locator('input[aria-label="Start 1"][aria-expanded="false"]').waitFor({timeout:3000});
    assert.equal(await end.getAttribute('aria-expanded'), 'true');
    await calendar.nth(1).waitFor({state:'hidden',timeout:3000});
    assert.equal(await calendar.count(), 1);
    assert.equal(await start.inputValue(), '01/01/2030');
    assert.equal(await end.inputValue(), '01/07/2030');
    assert.equal(await page.getByRole('combobox',{name:'Disabled date',exact:true}).isDisabled(),true);
    if (page.viewportSize().width < 500) await add.focus();
    await add.click({timeout:3000});
    await page.getByRole('combobox',{name:'Start 2',exact:true}).waitFor();
    await page.getByRole('button',{name:'Remove interval 2',exact:true}).click();
    await calendar.waitFor({state:'hidden'});
    await start.click();
    await calendar.waitFor();
    await page.locator('input[data-forge-control-id="customer"]').focus();
    await calendar.waitFor({state:'hidden',timeout:3000});
    await start.focus();
    await start.press('Tab');
    await calendar.locator(':focus').waitFor({timeout:3000});
    await add.focus();
    await calendar.waitFor({state:'hidden',timeout:3000});
    assert.equal(await add.evaluate(button => button === document.activeElement), true);
    await start.fill('01/03/2030');
    await start.press('Enter');
    await calendar.waitFor({state:'hidden',timeout:3000});
    assert.equal(await start.inputValue(), '01/03/2030');

    const range = page.getByRole('button', {name:'Review dates',exact:true});
    await range.click();
    const from = page.getByLabel('Custom start date',{exact:true});
    const to = page.getByLabel('Custom end date',{exact:true});
    // Legacy profiles use native date controls for custom ranges.
    if (await from.getAttribute('role') === 'combobox') {
        await from.focus();
        await from.press('Tab');
        await calendar.locator(':focus').waitFor({timeout:3000});
        await to.focus();
        await page.locator('input[aria-label="Custom start date"][aria-expanded="false"]').waitFor({timeout:3000});
        assert.equal(await to.getAttribute('aria-expanded'),'true');
        await calendar.nth(1).waitFor({state:'hidden',timeout:3000});
        assert.equal(await calendar.count(),1);
        await to.press('Escape');
        await calendar.waitFor({state:'hidden',timeout:3000});
        assert.equal(await from.isVisible(),true);
    }
    await range.click();
    await from.waitFor({state:'hidden'});
}
