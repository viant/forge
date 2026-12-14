// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it} from 'vitest';
import {signal} from '@preact/signals-react';
import WidgetRenderer from '../../runtime/WidgetRenderer.jsx';
import {ForgeThemeProvider} from '../../components/ThemeBoundary.jsx';
import './index.jsx';

let serial = 0;
it.each([['design-system-2', 'light'], ['design-system-2', 'dark'], ['sample-brand', 'dark']])(
    'keeps saved labels on the native currency and whole-value mapping path (%s, %s)', async (themeId, mode) => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const windowId = `saved-label-currency-${++serial}`;
        const host = document.createElement('div');
        document.body.append(host);
        const root = createRoot(host);
        const items = [
                    {id: 'savedAmount', type: 'label', scope: 'collection', dataField: 'amount', format: 'currency2',
                        properties: {as: 'span', currencySelector: 'recordCurrency', currencySource: 'windowForm'}},
                    {id: 'defaultAmount', type: 'label', scope: 'collection', dataField: 'amount', format: 'currency2',
                        properties: {as: 'span'}},
                    {id: 'invalidCurrency', type: 'label', scope: 'collection', dataField: 'amount', format: 'currency2',
                        properties: {as: 'span', currency: 'invalid'}},
                    {id: 'mappedValues', type: 'label', scope: 'collection', dataField: 'values', format: 'raw',
                        valueMap: {'A,B': 'Combined', A: 'Alpha', B: 'Beta'}, properties: {as: 'span'}},
        ];
        const context = {
            identity: {windowId, dataSourceRef: 'record'},
            signals: {collection: signal([{amount: 12.5, values: ['A', 'B']}]),
                form: signal({amount: 99, currency: 'USD'}), windowForm: signal({recordCurrency: 'EUR'})},
        };
        const flush = async action => act(async () => {
            action?.();
            for (let i = 0; i < 30; i++) await Promise.resolve();
        });
        try {
            await flush(() => root.render(<ForgeThemeProvider themeId={themeId} componentSystem="shared" mode={mode}>
                {items.map(item => <section key={item.id} data-fixture-field={item.id}>
                    <WidgetRenderer item={item} context={context}/>
                </section>)}
            </ForgeThemeProvider>));
            const text = id => {
                const element = host.querySelector(`[data-fixture-field="${id}"]`);
                expect(element, host.innerHTML).toBeTruthy();
                return element.textContent;
            };
            expect(text('savedAmount')).toBe('€12.50');
            expect(text('defaultAmount')).toBe('$12.50');
            expect(text('invalidCurrency')).toBe('$12.50');
            expect(text('mappedValues')).toBe('Combined');
        } finally {
            await flush(() => root.unmount());
            host.remove();
        }
    },
);
