import React, {act, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import './index.jsx';
import {getWidget} from '../../runtime/widgetRegistry.jsx';

it.each([
    ['currency', {appearance: 'money', stepSize: 0.01}, 75, 75.25],
    ['number', {minorStepSize: 0.01}, 75, 75.25],
    ['percentFraction2Input', {clampValueOnBlur: false}, 0.75, 0.7525],
])('keeps an incomplete decimal visible while the bound %s value stays numeric', async (type, settings, whole, decimal) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const Input = getWidget(type);
    const saveDraft = vi.fn();

    function Form() {
        const [amount, setAmount] = useState(null);
        return <Input {...settings} nullable value={amount} onValueChange={value => {
            setAmount(value);
            saveDraft(value);
        }}/>;
    }

    try {
        await act(async () => root.render(<Form/>));
        const input = host.querySelector('input');
        const typeValue = async value => {
            await act(async () => {
                input.focus();
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
                input.dispatchEvent(new Event('input', {bubbles: true}));
            });
        };
        await typeValue('75.');
        expect(input.value).toBe('75.');
        expect(saveDraft).toHaveBeenLastCalledWith(whole);
        await typeValue(input.value + '25');
        expect(input.value).toBe('75.25');
        expect(saveDraft).toHaveBeenLastCalledWith(decimal);
        await act(async () => input.blur());
        expect(input.value).toBe('75.25');
        await typeValue('');
        expect(input.value).toBe('');
        expect(saveDraft).toHaveBeenLastCalledWith(null);
        if (type === 'percentFraction2Input') {
            await typeValue('-');
            expect(input.value).toBe('-');
            expect(saveDraft).toHaveBeenLastCalledWith(null);
            await typeValue(input.value + '5');
            expect(input.value).toBe('-5');
            expect(saveDraft).toHaveBeenLastCalledWith(-0.05);
            await act(async () => input.blur());
            expect(input.value).toBe('-5.00');
        }
    } finally {
        await act(async () => root.unmount());
        host.remove();
        vi.unstubAllGlobals();
    }
});
