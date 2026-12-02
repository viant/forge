import assert from 'node:assert/strict';

// Observe native menu mounting, then sample after its own layout/rAF work and
// before the browser paints. The observer belongs only to this regression.
async function openingFrames(trigger, rapidReopen = false) {
    return trigger.evaluate(async (button, rapid) => {
        const target = button.closest('[role="combobox"]');
        const id = target.getAttribute('aria-controls');
        return new Promise((resolve, reject) => {
            let collecting = false, stopped = false, frameId, wasEntered = false;
            const observer = new MutationObserver(collect);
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
                            scroll:menu.scrollTop, visible:paintable && item.top >= panel.top - 1 && item.bottom <= panel.bottom + 1 &&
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
            (async () => {
                if (rapid) { button.click(); await Promise.resolve(); }
                button.click();
            })().catch(error => finish(error));
        });
    }, rapidReopen);
}

export async function verifyCalendarOpening(page) {
    const field = page.getByRole('combobox', {name:'Date', exact:true});
    const initial = await field.inputValue();
    await field.fill('12/12/2038');
    await field.press('Tab');
    await field.click();
    const committed = await field.inputValue();
    const calendar = page.locator('#' + await field.getAttribute('aria-controls'));
    const year = calendar.getByRole('button', {name:'Year:', exact:true});
    const month = calendar.getByRole('button', {name:'Month:', exact:true});
    const expectFrames = (proof, value) => {
        const frames = [...proof.frames, proof.settled];
        assert.ok(proof.frames.length === 3 && frames.every(frame => frame.selected === value && frame.active === value && frame.visible),
            'Calendar selection must be visible in the first painted frames: ' + JSON.stringify(frames));
        assert.equal(new Set(frames.map(frame => frame.scroll)).size, 1, 'Opening must not animate or jump the list scroll');
    };
    expectFrames(await openingFrames(year), '2038');
    const yearMenu = page.getByRole('listbox', {name:'Year:', exact:true});
    await year.press('ArrowDown');
    assert.equal(await yearMenu.locator('[aria-selected="true"]').textContent(), '2038');
    assert.equal(await yearMenu.locator('.bp6-active').textContent(), '2039');
    expectFrames(await openingFrames(year, true), '2038');
    await yearMenu.getByRole('option', {name:'2038', exact:true}).click();
    await yearMenu.waitFor({state:'detached'});
    expectFrames(await openingFrames(month), 'December');
    const monthMenu = page.getByRole('listbox', {name:'Month:', exact:true});
    await monthMenu.getByRole('option', {name:'January', exact:true}).click();
    await monthMenu.waitFor({state:'detached'});
    expectFrames(await openingFrames(month), 'January');
    await monthMenu.getByRole('option', {name:'December', exact:true}).click();
    await monthMenu.waitFor({state:'detached'});
    assert.equal(await field.inputValue(), committed, 'Header browsing preserves the committed input value');
    await field.fill(initial);
    await field.press('Escape');
    await calendar.waitFor({state:'hidden'});
    assert.equal(await field.inputValue(), initial, 'The regression restores its synthetic input');
}
