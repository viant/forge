// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, expect, it, vi} from 'vitest';
import TableEditReview from './TableEditReview.jsx';
import {ForgeThemeProvider, ForgeThemeBoundary} from './ThemeBoundary.jsx';

let root, host;
afterEach(async () => {if (root) await act(async () => root.unmount()); host?.remove(); root = null; host = null; vi.useRealTimers();});
async function render(props = {}, mode = 'light') {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    if (!host) {host = document.createElement('div'); document.body.append(host); root = createRoot(host);}
    await act(async () => root.render(<ForgeThemeProvider themeId="design-system-2" mode={mode}><ForgeThemeBoundary><TableEditReview {...props}/></ForgeThemeBoundary></ForgeThemeProvider>));
    return {status: host.querySelector('[role="status"]'), buttons: [...host.querySelectorAll('button')]};
}

it.each(['light', 'dark'])('forwards existing operations without owning or resolving the draft (%s)', async mode => {
    const onRevert = vi.fn(), onApply = vi.fn();
    const {status, buttons} = await render({changeCount: 3, onRevert, onApply}, mode);
    expect(status.textContent).toBe('3 unsaved changes');
    expect(host.querySelector('[role="region"]').getAttribute('aria-label')).toBe('Review table changes');
    expect(buttons.map(b => b.dataset.forgeVariant)).toEqual(['ghost', 'primary']);
    await act(async () => buttons[0].click());
    expect(onRevert).toHaveBeenCalledTimes(1); expect(onApply).not.toHaveBeenCalled();
    await act(async () => buttons[1].click());
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(status.textContent).toBe('3 unsaved changes');
    await render({changeCount: 0, onRevert, onApply}, mode);
    expect(host.querySelector('.forge-table-edit-review')).toBeNull();
});

it.each(['light', 'dark'])('announces one changed cell and leaves availability with the producer (%s)', async mode => {
    const message = 'Correct the highlighted field.';
    const {status, buttons} = await render({changeCount: 1, validationMessage: message, applyDisabled: true}, mode);
    expect(status.textContent).toBe(`1 unsaved change${message}`);
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(buttons[0].disabled).toBe(false); expect(buttons[1].disabled).toBe(true);
    expect(document.getElementById(buttons[1].getAttribute('aria-describedby')).textContent).toBe(message);
    const next = await render({changeCount: 1, validationMessage: message, revertDisabled: true}, mode);
    expect(next.buttons[0].disabled).toBe(true); expect(next.buttons[1].disabled).toBe(false);
});

it.each(['light', 'dark'])('retains the count and blocks both disabled native actions (%s)', async mode => {
    const onRevert = vi.fn(), onApply = vi.fn();
    const {status, buttons} = await render({changeCount: 2, onRevert, onApply, revertDisabled: true, applyDisabled: true}, mode);
    await act(async () => buttons.forEach(b => b.click()));
    expect(status.textContent).toBe('2 unsaved changes');
    expect(buttons.every(b => b.disabled)).toBe(true);
    expect(onRevert).not.toHaveBeenCalled(); expect(onApply).not.toHaveBeenCalled();
});

it('renders no live announcement or keyboard controls when there are no changes', async () => {
    await render({changeCount: 0});
    expect(host.querySelector('[role="region"], [role="status"], button')).toBeNull();
});


it.each(['light', 'dark'])('keeps the same review frame through the producer lifecycle and dismisses success after four seconds (%s)', async mode => {
    vi.useFakeTimers();
    await render({changeCount: 3}, mode);
    const frame = host.querySelector('[data-forge-component="table-edit-review"]');
    await render({changeCount: 3, phase: 'pending'}, mode);
    expect(host.querySelector('[data-forge-component="table-edit-review"]')).toBe(frame);
    expect(frame.querySelector('.bp6-visually-hidden[role="status"]').textContent).toBe('Applying Changes');
    const pendingButtons = [...frame.querySelectorAll('button')];
    expect(pendingButtons[0].textContent).toBe('Revert all');
    expect(pendingButtons[1].textContent).toBe('Apply changes');
    expect(pendingButtons.every(button => button.disabled && !button.hasAttribute('aria-hidden'))).toBe(true);
    expect(pendingButtons[1].getAttribute('aria-busy')).toBe('true');
    expect(pendingButtons[1].querySelector('.forge-button__busy')).not.toBeNull();
    expect(frame.querySelector('.forge-table-edit-review__feedback--pending')).toBeNull();
    await render({changeCount: 0, phase: 'succeeded'}, mode);
    expect(host.querySelector('[data-forge-component="table-edit-review"]')).toBe(frame);
    expect(frame.querySelector('.bp6-visually-hidden[role="status"]').textContent).toBe('Changes Applied Successfully');
    expect(frame.querySelector('.lucide-check')).not.toBeNull();
    expect(frame.querySelectorAll('button')).toHaveLength(0);
    expect(frame.querySelector('.forge-table-edit-review__status')).toBeNull();
    await act(async () => vi.advanceTimersByTime(3999));
    expect(host.querySelector('[data-forge-component="table-edit-review"]')).toBe(frame);
    await act(async () => vi.advanceTimersByTime(1));
    expect(host.querySelector('[data-forge-component="table-edit-review"]')).toBeNull();
});

it('returns to the remaining inline draft after a confirmed separate save', async () => {
    vi.useFakeTimers();
    await render({changeCount: 2, phase: 'succeeded'});
    expect(host.querySelector('button')).toBeNull();
    await act(async () => vi.advanceTimersByTime(4000));
    expect(host.querySelector('[data-edit-phase="idle"]').textContent).toContain('2 unsaved changes');
    expect(host.querySelectorAll('button')).toHaveLength(2);
});

it('cancels stale success dismissal when another native phase or draft replaces it', async () => {
    vi.useFakeTimers();
    await render({changeCount: 0, phase: 'succeeded'});
    await act(async () => vi.advanceTimersByTime(3000));
    await render({changeCount: 2, phase: 'pending'});
    await act(async () => vi.advanceTimersByTime(5000));
    expect(host.querySelector('[data-edit-phase="pending"]')).not.toBeNull();
    await render({changeCount: 2, phase: 'idle', applyDisabled: true, validationMessage: 'The operation failed. Review the field.'});
    expect(host.querySelector('[data-edit-phase="idle"]')).not.toBeNull();
    expect(host.querySelector('.forge-table-edit-review__status').textContent).toContain('2 unsaved changes');
    expect(host.querySelector('.forge-table-edit-review__status').textContent).toContain('The operation failed.');
    await act(async () => vi.advanceTimersByTime(5000));
    expect(host.querySelector('[data-edit-phase="idle"]')).not.toBeNull();
});

it('does not infer success from an operation callback or its elapsed time', async () => {
    vi.useFakeTimers();
    const onApply = vi.fn(() => Promise.resolve({status: 'failed'}));
    const {buttons} = await render({changeCount: 2, onApply});
    await act(async () => buttons[1].click());
    await act(async () => vi.advanceTimersByTime(6000));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-edit-phase="idle"]')).not.toBeNull();
    expect(host.querySelector('.bp6-visually-hidden[role="status"]').textContent).toBe('');
});
