// Run with node scripts/test-array-fields-browser.mjs. Independently authored,
// synthetic local form. Bundle once in memory, without a preview server.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {buildSync} from 'esbuild';
import {chromium} from 'playwright';

const fixture = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import '@blueprintjs/core/lib/css/blueprint.css';
import './src/packs/blueprint/index.jsx';
import {ForgeThemeProvider, ForgeThemeBoundary} from './src/components/ThemeBoundary.jsx';
import WidgetRenderer from './src/runtime/WidgetRenderer.jsx';
import './src/components/Container.css';

const date = {type: 'date', properties: {valueMode: 'civil', dateFnsFormat: 'MM/dd/yyyy'}};
const money = {type: 'currency', properties: {appearance: 'money', currency: 'USD', fill: true, stepSize: 0.01}};
const item = {
    id: 'periods', widget: 'arrayFields', scope: 'local', wrapper: 'none',
    properties: {
        wrapFields: true, minRows: 1, maxRows: 2,
        newRow: {start: '2025-04-01', end: '2025-04-30', unit: 'day', rate: 25.25, limit: 757.5},
        fields: [
            {field: 'start', label: 'Start date', ...date},
            {field: 'end', label: 'End date', ...date},
            {field: 'unit', label: 'Unit', type: 'select', properties: {options: [
                {value: 'week', label: 'Weekly'}, {value: 'day', label: 'Daily'}
            ]}},
            {field: 'rate', label: 'Unit price', ...money},
            {field: 'limit', label: 'Maximum amount', ...money}
        ]
    }
};
function Form() {
    const state = React.useState({periods: [
        {id: 1, start: '2025-03-01', end: '2025-03-31', unit: 'week', rate: 120.75, limit: 500.25}
    ]});
    const amount = React.useState({amount: 135.75});
    return <>
        <WidgetRenderer state={state} item={item} container={{layout: {columns: 1}}}/>
        <div className="forge-grid-control-cell" style={{display: 'flex'}}>
            <WidgetRenderer state={amount} item={{id: 'amount', scope: 'local', widget: 'currency', properties: money.properties}}
                container={{layout: {columns: 1}}}/>
        </div>
    </>;
}
createRoot(document.querySelector('main')).render(
    <ForgeThemeProvider themeId="sample" componentSystem="shared" mode={document.body.dataset.mode}>
        <ForgeThemeBoundary><Form/></ForgeThemeBoundary>
    </ForgeThemeProvider>
);
`;
const {outputFiles} = buildSync({
    stdin: {contents: fixture, resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'jsx'},
    define: {'process.env.NODE_ENV': '"production"'},
    loader: {'.js': 'jsx', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl', '.svg': 'dataurl', '.eot': 'dataurl'},
    outfile: 'form.js', bundle: true, minify: true, write: false,
});

// Measure the visible control. A numeric wrapper can fill its track while
// the inner input group clips the value or the currency code.
function measure(row) {
    const box = node => node?.getBoundingClientRect().toJSON();
    const fits = node => node.clientWidth > 0 && node.clientHeight > 0 &&
        node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1;
    const fields = [...row.querySelectorAll('.forge-array-fields__field')].map(field => {
        const label = field.querySelector('label');
        const input = field.querySelector('input');
        const control = field.querySelector('.bp6-input-group, button');
        const code = field.querySelector('.forge-inline-input-fixed-code');
        const text = input || control.querySelector('.bp6-button-text');
        return {
            label: label.textContent, value: input?.value ?? text.textContent,
            currency: code?.textContent, caption: box(label), control: box(control),
            fits: [label, text, control].every(fits) && (!code || (fits(code) && box(text).right <= box(code).left))
        };
    });
    return {fields, row: box(row), number: box(row.querySelector('.forge-array-fields__number')),
        remove: box(row.querySelector('.forge-array-fields__remove'))};
}

function checkRow({fields, row, number, remove}, expected, columns, description) {
    assert.deepEqual(fields.map(f => f.label), ['Start date', 'End date', 'Unit', 'Unit price', 'Maximum amount'], description);
    assert.deepEqual(fields.map(f => f.value), expected, description);
    assert.deepEqual(fields.slice(3).map(f => f.currency), ['USD', 'USD'], description);
    const first = fields[0].control;
    const near = (a, b) => Math.abs(a - b) <= 1;
    fields.forEach(({label, caption, control, fits}, i) => {
        const name = description + ' ' + label;
        const column = fields[i % columns].control;
        const line = fields[i - i % columns].control;
        assert.ok(fits, name + ' clips text');
        assert.ok(near(caption.left, control.left) && near(caption.right, control.right) &&
            caption.bottom <= control.top, name + ' label alignment');
        assert.ok(near(control.width, first.width) && near(control.left, column.left), name + ' column alignment');
        assert.ok(near(control.top, line.top) && near(control.bottom, line.bottom), name + ' line alignment');
        if (i % columns) assert.ok(control.left >= fields[i - 1].control.right, name + ' overlaps previous column');
        if (i >= columns) assert.ok(caption.top >= fields[i - columns].control.bottom, name + ' overlaps previous line');
    });
    assert.ok(number.left >= row.left && number.right <= first.left && near(number.bottom, first.bottom),
        description + ' row number gutter');
    if (remove) {
        assert.ok(remove.left >= fields[columns - 1].control.right && remove.right <= row.right &&
            near(remove.bottom, first.bottom), description + ' remove button gutter');
    }
    return fields.map(f => [f.control.left, f.control.right]);
}

const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL});
try {
    const errors = [];
    for (const mode of ['light', 'dark']) {
        const page = await browser.newPage();
        page.on('pageerror', error => errors.push(error.message));
        await page.setContent(`<!doctype html><body data-mode="${mode}"><main></main></body>`);
        await page.addStyleTag({content: outputFiles.find(file => file.path.endsWith('.css')).text});
        // Constrain the form to part of the viewport, like a panel with a sidebar.
        await page.addStyleTag({content: `
            .forge-grid-control-cell {
                --forge-type-body-size: ${mode === 'dark' ? 15 : 13}px;
                --forge-type-body-family: Georgia, serif;
            }
            main {
                width: 75%; --forge-control-height: 40px; --forge-control-padding-inline: 12px;
                --forge-control-border: ButtonBorder; --forge-control-bg: Field; --forge-control-text: FieldText;
            }
            [data-mode="dark"] {color-scheme: dark; font-family: Georgia, serif;}
        `});
        await page.addScriptTag({content: outputFiles.find(file => file.path.endsWith('.js')).text});
        const rows = page.locator('.forge-array-fields__row');
        const add = page.getByRole('button', {name: 'Add row'});
        const price = rows.first().locator('.forge-adorned-input input').first();
        await price.fill('135.75');
        await page.evaluate(() => document.fonts.ready);
        const edited = ['03/01/2025', '03/31/2025', 'Weekly', '135.75', '500.25'];
        const added = ['04/01/2025', '04/30/2025', 'Daily', '25.25', '757.5'];
        for (const [width, columns] of [[1440, 3], [1024, 3], [768, 2], [390, 1]]) {
            const description = `${mode} ${width}px`;
            await price.focus();
            await page.setViewportSize({width, height: 1000});
            const field = await page.locator('.forge-grid-control-cell').evaluate(cell => {
                const input = cell.querySelector('input');
                const code = cell.querySelector('.forge-inline-input-fixed-code');
                const style = getComputedStyle(input);
                return {
                    track: cell.clientWidth, control: input.closest('.bp6-input-group').offsetWidth,
                    usable: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
                    sizes: [style.fontSize, getComputedStyle(code).fontSize],
                    families: [style.fontFamily, getComputedStyle(code).fontFamily]
                };
            });
            assert.equal(field.control, field.track, description + ' money fills the grid cell');
            assert.ok(field.usable >= 60, description + ' money has room for the decimal draft');
            const size = mode === 'dark' ? '15px' : '13px';
            assert.deepEqual(field.sizes, [size, size], description + ' amount and code use body size');
            assert.deepEqual(field.families, ['Georgia, serif', 'Georgia, serif'], description + ' amount and code use body family');
            const amount = page.locator('.forge-grid-control-cell input');
            const nextAmount = await amount.inputValue() === '246.81' ? '392.64' : '246.81';
            await amount.fill('');
            await amount.pressSequentially(nextAmount);
            assert.equal(await amount.inputValue(), nextAmount, description + ' grid amount preserves typing order');
            await price.focus();
            assert.ok(await price.evaluate(node => node === document.activeElement), description);
            assert.equal(await amount.inputValue(), nextAmount, description + ' grid amount survives blur');
            const single = await rows.first().evaluate(measure);
            assert.equal(single.remove, undefined, description);
            const edges = checkRow(single, edited, columns, description + ' single row');
            await add.click();
            assert.equal(await rows.count(), 2, description);
            assert.ok(await add.isDisabled(), description);
            for (const [index, expected] of [edited, added].entries()) {
                const current = await rows.nth(index).evaluate(measure);
                assert.ok(current.remove, description);
                const name = `${description} row ${index + 1} of 2`;
                assert.deepEqual(checkRow(current, expected, columns, name), edges, name + ' shifted after add');
            }
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), description);
            await page.getByRole('button', {name: 'Remove row 2'}).click();
            assert.equal(await rows.count(), 1, description);
            assert.equal(await price.inputValue(), '135.75', description);
            assert.ok(await add.isEnabled(), description);
        }
        await page.close();
    }
    assert.deepEqual(errors, []);
    console.log('Array fields retain aligned, readable controls and edited values in light and dark modes.');
} finally {
    await browser.close();
}
