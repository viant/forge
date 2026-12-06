import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Section} from '@blueprintjs/core';

import GridLayoutRenderer from './GridLayoutRenderer.jsx';
import {ForgeThemeProvider} from './ThemeBoundary.jsx';
import AccessibleSection from './AccessibleSection.jsx';
import Container from './Container.jsx';
import '../packs/blueprint/index.jsx';
import {sectionAppearanceAttributes, sectionContentInsetAttributes} from './containerChrome.js';
import {registerWidget} from '../runtime/widgetRegistry.jsx';

function MultilineValue({id}) {
    return (
        <span id={id} data-alignment-fixture="multiline-value">
            <span>First strategy line</span>
            <br />
            <span>Second strategy line</span>
        </span>
    );
}

registerWidget('multiline-alignment-fixture', MultilineValue);

const html = renderToStaticMarkup(
    <GridLayoutRenderer
        context={{}}
        container={{layout: {kind: 'grid', columns: 1, labels: {mode: 'left'}}}}
        items={[{
            id: 'strategy',
            label: 'Strategy',
            scope: 'noop',
            widget: 'multiline-alignment-fixture',
        }]}
    />,
);

const container = html.match(/^<div\b[^>]*>/)?.[0];
const label = html.match(/<label\b[^>]*data-forge-part="label"[^>]*>/)?.[0];
const control = html.match(/<div\b[^>]*class="[^"]*forge-grid-control-cell[^"]*"[^>]*>/)?.[0];

assert.ok(container, html);
assert.ok(label, html);
assert.ok(control, html);
assert.match(container, /data-forge-label-mode="left"/);
assert.match(container, /data-forge-label-alignment="baseline"/);
assert.match(container, /data-forge-part="grid"/);
assert.doesNotMatch(container, /data-forge-layout-appearance=/);
assert.match(container, /align-items:baseline/);
assert.match(label, /align-items:baseline/);
assert.match(control, /align-items:baseline/);
assert.match(html, /data-alignment-fixture="multiline-value"/);
assert.match(html, /First strategy line<\/span><br\/><span>Second strategy line/);
assert.ok(html.indexOf('Strategy') < html.indexOf('First strategy line'), html);

for (const [themeId, mode] of [['design-system-2', 'light'], ['example-brand', 'dark']]) {
    const themedGrid = renderToStaticMarkup(
        <ForgeThemeProvider themeId={themeId} mode={mode} componentSystem="shared">
            <GridLayoutRenderer
                context={{}}
                container={{layout: {kind: 'grid', columns: 1, labels: {mode: 'top'}}}}
                items={[{id: 'example', label: 'Example', required: true, tooltip: 'An optional hint.'}]}
                renderControl={({accessibility}) => <input id={accessibility.controlId} />}
            />
        </ForgeThemeProvider>,
    );
    assert.match(themedGrid, /class="forge-field-label forge-grid-label"/);
    assert.match(themedGrid, /class="forge-field-label__required"/);
    assert.match(themedGrid, /aria-label="Help for Example"/);
    const controlId = themedGrid.match(/<label[^>]*for="([^"]+)"[^>]*class="forge-field-label__text"/)?.[1];
    assert.ok(controlId);
    assert.ok(themedGrid.includes(`<input id="${controlId}"`));
}

const fieldTracksHtml = renderToStaticMarkup(
    <GridLayoutRenderer
        context={{}}
        container={{
            layout: {
                kind: 'grid',
                appearance: 'field-tracks',
                columns: 2,
                labels: {mode: 'top', align: 'start'},
                collapseAt: 'phone',
            },
        }}
        items={[
            {id: 'firstName', label: 'First name', required: true, tooltip: 'Use your given name.'},
            {id: 'lastName', label: 'Last name'},
        ]}
        controlWrapperMode="control-only"
        renderControl={({sourceItem}) => <input id={sourceItem.id} />}
    />,
);

assert.match(fieldTracksHtml, /^<div\b[^>]*data-forge-part="grid"/);
assert.match(fieldTracksHtml, /class="forge-grid-collapse-phone"/);
assert.equal((fieldTracksHtml.match(/data-forge-part="label"/g) || []).length, 2);
assert.equal((fieldTracksHtml.match(/data-forge-part="control"/g) || []).length, 2);
assert.equal((fieldTracksHtml.match(/data-forge-field-id="firstName"/g) || []).length, 2);
assert.match(fieldTracksHtml, /data-forge-part="label"[^>]*data-forge-field-id="firstName"[^>]*class="forge-field-label forge-grid-label"/);
assert.match(fieldTracksHtml, /class="forge-field-label__required" aria-hidden="true"/);
assert.match(fieldTracksHtml, /aria-label="Help for First name"/);
const firstNameDOMId=fieldTracksHtml.match(/<label[^>]*for="([^"]+)"[^>]*class="forge-field-label__text">First name/)[1];
assert.match(fieldTracksHtml, new RegExp(`<input id="${firstNameDOMId}"`));
assert.doesNotMatch(fieldTracksHtml, /data-forge-layout-appearance="field-tracks"/);

function requiredTextMarkup(value, mode = 'top') {
    const formData = {name: value};
    const context = {
        signals: {form: {value: formData, peek: () => formData}},
        handlers: {dataSource: {getFormData: () => formData, setFormField: () => {}}},
    };
    return renderToStaticMarkup(
        <GridLayoutRenderer
            context={context}
            container={{layout: {kind: 'grid', columns: 1, labels: {mode}}}}
            items={[{
                id: 'siteListName',
                label: 'Site List Name',
                type: 'text',
                scope: 'form',
                dataField: 'name',
                properties: {required: true, maxLength: 255},
            }]}
        />,
    );
}

const emptyRequiredTextHtml = requiredTextMarkup('');
const filledRequiredTextHtml = requiredTextMarkup('Example item');
const wrappedRequiredTextHtml = requiredTextMarkup('', 'none');
assert.doesNotMatch(wrappedRequiredTextHtml, /class="forge-grid-control-cell forge-required-input"/);
assert.match(wrappedRequiredTextHtml, /class="bp6-form-group forge-required-input/);
const emptyRequiredTextInput = emptyRequiredTextHtml.match(/<input\b[^>]*id="forge-control-[^"]+"[^>]*>/)?.[0];
const filledRequiredTextInput = filledRequiredTextHtml.match(/<input\b[^>]*id="forge-control-[^"]+"[^>]*>/)?.[0];
assert.ok(emptyRequiredTextInput, emptyRequiredTextHtml);
assert.ok(filledRequiredTextInput, filledRequiredTextHtml);
assert.match(emptyRequiredTextHtml, /forge-required-input/);
assert.match(emptyRequiredTextInput, /aria-invalid="false"/);
assert.match(filledRequiredTextInput, /aria-invalid="false"/);
assert.match(filledRequiredTextInput, /value="Example item"/);
assert.match(filledRequiredTextHtml, /Site List Name[\s\S]*?<span aria-hidden="true">\s*\*<\/span>/);

const dividedSectionsHtml = renderToStaticMarkup(
    <GridLayoutRenderer
        context={{}}
        container={{layout: {kind: 'grid', appearance: ' DIVIDED-SECTIONS ', columns: 2, labels: {mode: 'none'}}}}
        entries={[
            {id: 'first', section: {appearance: 'quiet'}},
            {id: 'second', section: {appearance: 'quiet'}},
        ]}
        renderEntry={({entry, css, layoutItemProps}) => (
            <section {...layoutItemProps} data-entry-id={entry.id} style={css.ctrl}>{entry.id}</section>
        )}
    />,
);

assert.match(dividedSectionsHtml, /^<div\b[^>]*data-forge-part="grid"/);
assert.match(dividedSectionsHtml, /^<div\b[^>]*data-forge-layout-appearance="divided-sections"/);
assert.equal((dividedSectionsHtml.match(/data-forge-part="grid-item"/g) || []).length, 2);
assert.equal((dividedSectionsHtml.match(/data-forge-grid-item-section-appearance="quiet"/g) || []).length, 2);
assert.ok(dividedSectionsHtml.indexOf('data-entry-id="first"') < dividedSectionsHtml.indexOf('data-entry-id="second"'));

const defaultSectionHtml = renderToStaticMarkup(
    <Section data-forge-part="container-section" title="Default section">Body</Section>,
);
assert.doesNotMatch(defaultSectionHtml, /data-forge-section-appearance=/);

const primarySectionHtml = renderToStaticMarkup(
    <Section
        {...sectionAppearanceAttributes({appearance: ' PRIMARY '})}
        {...sectionContentInsetAttributes({contentInset: ' FLUSH '})}
        data-forge-part="container-section"
        title="Primary section"
    >
        Body
    </Section>,
);
assert.match(primarySectionHtml, /data-forge-section-appearance="primary"/);
assert.match(primarySectionHtml, /data-forge-section-content-inset="flush"/);

const quietSectionHtml = renderToStaticMarkup(
    <AccessibleSection
        {...sectionAppearanceAttributes({appearance: 'quiet'})}
        collapsible
        collapseProps={{defaultIsOpen: true}}
        data-forge-part="container-section"
        title="Quiet section"
    >
        Body
    </AccessibleSection>,
);
assert.match(quietSectionHtml, /data-forge-section-appearance="quiet"/);
assert.match(quietSectionHtml, /aria-expanded="true"/);

const signal = (value) => ({value, peek: () => value});
const integrationContext = {
    metadata: {dataSource: {fixture: {id: 'fixture', cardinality: 'many'}}},
    identity: {dataSourceRef: 'fixture'},
    signals: {message: signal([])},
    handlers: {dataSource: {}},
    Context() {
        return this;
    },
    lookupHandler: () => () => true,
};
const integrationItem = (id) => ({
    id,
    label: id,
    scope: 'noop',
    widget: 'multiline-alignment-fixture',
});
const containerIntegrationHtml = renderToStaticMarkup(
    <Container
        context={integrationContext}
        isActive
        sizingMode="content"
        container={{
            id: 'surface-contract-root',
            title: 'Surface contract root',
            section: {appearance: ' PRIMARY ', contentInset: ' FLUSH '},
            layout: {
                kind: 'grid',
                appearance: ' DIVIDED-SECTIONS ',
                columns: 3,
                labels: {mode: 'none'},
            },
            containers: [
                {
                    id: 'valid-child',
                    title: 'Valid child',
                    section: {appearance: ' QUIET ', contentInset: 'flush'},
                    items: [integrationItem('valid-child-value')],
                },
                {
                    id: 'invalid-child',
                    title: 'Invalid child',
                    section: {
                        appearance: 'card',
                        contentInset: 'compact',
                        properties: {className: 'invalid-section-fixture'},
                    },
                    items: [integrationItem('invalid-child-value')],
                },
                {
                    id: 'default-child',
                    title: 'Default child',
                    section: {properties: {className: 'default-section-fixture'}},
                    items: [integrationItem('default-child-value')],
                },
            ],
        }}
    />,
);

assert.match(containerIntegrationHtml, /data-forge-section-appearance="primary"/);
assert.match(containerIntegrationHtml, /data-forge-section-content-inset="flush"/);
assert.match(containerIntegrationHtml, /data-forge-layout-appearance="divided-sections"/);
assert.equal((containerIntegrationHtml.match(/data-forge-part="grid-item"/g) || []).length, 3);
assert.equal((containerIntegrationHtml.match(/data-forge-grid-item-section-appearance="quiet"/g) || []).length, 1);
assert.match(containerIntegrationHtml, /data-forge-section-appearance="quiet"/);
assert.equal((containerIntegrationHtml.match(/data-forge-section-content-inset="flush"/g) || []).length, 2);

const invalidSectionTag = containerIntegrationHtml.match(
    /<div\b[^>]*class="[^"]*invalid-section-fixture[^"]*"[^>]*>/,
)?.[0];
const defaultSectionTag = containerIntegrationHtml.match(
    /<div\b[^>]*class="[^"]*default-section-fixture[^"]*"[^>]*>/,
)?.[0];
assert.ok(invalidSectionTag, containerIntegrationHtml);
assert.ok(defaultSectionTag, containerIntegrationHtml);
assert.doesNotMatch(invalidSectionTag, /data-forge-section-(?:appearance|content-inset)=/);
assert.doesNotMatch(defaultSectionTag, /data-forge-section-(?:appearance|content-inset)=/);

console.log('grid and Section hierarchy render contracts passed');

const responsiveCards = renderToStaticMarkup(<GridLayoutRenderer context={{}} container={{layout: {kind: 'grid', minColumnWidth: '280px', labels: {mode: 'none'}, gap: '8px'}}} entries={[{id: 'one'}, {id: 'two'}]} renderEntry={({entry, css}) => <section style={css.ctrl}>{entry.id}</section>}/>);
assert.match(responsiveCards, /repeat\(auto-fit, minmax\(min\(100%, 280px\), 1fr\)\)/);
assert.doesNotMatch(responsiveCards, /grid-column:|grid-row:/);
const staticSection = renderToStaticMarkup(<AccessibleSection title="General" collapsible={false}>Fields</AccessibleSection>);
assert.match(staticSection, /data-forge-part="section-header"/);
assert.match(staticSection, /data-forge-part="section-title"/);
assert.match(staticSection, /data-forge-part="section-content"/);
assert.doesNotMatch(staticSection, /aria-expanded|collapse section/);
