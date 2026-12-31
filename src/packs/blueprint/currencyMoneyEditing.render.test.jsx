import React, {act, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import './index.jsx';
import {getWidget} from '../../runtime/widgetRegistry.jsx';

it.each([
    ['currency', {appearance: 'money', stepSize: 0.01}],
    ['number', {minorStepSize: 0.01}],
])('keeps an incomplete decimal visible while the bound %s value stays numeric', async (type, settings) => {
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
        const type = async value => {
            await act(async () => {
                input.focus();
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
                input.dispatchEvent(new Event('input', {bubbles: true}));
            });
        };
        await type('75.');
        expect(input.value).toBe('75.');
        expect(saveDraft).toHaveBeenLastCalledWith(75);
        await type(input.value + '25');
        expect(input.value).toBe('75.25');
        expect(saveDraft).toHaveBeenLastCalledWith(75.25);
        await act(async () => input.blur());
        expect(input.value).toBe('75.25');
        await type('');
        expect(input.value).toBe('');
        expect(saveDraft).toHaveBeenLastCalledWith(null);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        vi.unstubAllGlobals();
    }
});
