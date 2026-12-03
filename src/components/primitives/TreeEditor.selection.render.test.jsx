// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it} from 'vitest';
import TreeEditor from './TreeEditor.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('enforces provider sides, applies shown actions and preserves hidden draft selections', async () => {
  const nodes = [
    {id: 'parent', name: 'Shown category', include: true, exclude: true, children: [
      {id: 'ordinary', name: 'Shown child', include: true, exclude: true},
      {id: 'opposite', name: 'Shown excluded child', include: false, exclude: true},
    ]},
    {id: 'navigation', name: 'Navigation group', include: false, exclude: false, children: [
      {id: 'visible', name: 'Shown standalone match', include: true, exclude: false},
    ]},
    {id: 'hidden', name: 'Earlier choice', include: true, exclude: true},
  ];
  const initial = {targeting: {included: ['hidden'], excluded: []}, unrelated: true};
  let form = initial;
  const updates = [];
  const context = {signals: {collection: {value: nodes}}, handlers: {dataSource: {
    getFormData: () => form,
    setEditedFormData: ({values}) => {form = values; updates.push(values);},
  }}};
  const spec = {
    selectionMode: 'includeExclude', selectedField: 'targeting.included', excludedField: 'targeting.excluded',
    selectionPolicy: {
      includeWhen: {source: 'row', field: 'include', equals: true},
      excludeWhen: {source: 'row', field: 'exclude', equals: true},
      bindDraft: true, shownActions: true,
    },
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const button = label => [...host.querySelectorAll('button')].find(item => item.textContent.trim() === label);
  const checkbox = label => [...host.querySelectorAll('label')]
    .find(item => item.textContent.trim() === label)?.querySelector('input');
  const click = async element => act(async () => element.click());
  const search = async value => act(async () => {
    const input = host.querySelector('[aria-label="Search tree options"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });
  try {
    await act(async () => root.render(<TreeEditor container={{treeEditor: spec}} context={context}/>));
    expect(button('Select All Shown').disabled).toBe(true);
    expect(checkbox('Shown excluded child').disabled).toBe(true);
    expect(checkbox('Exclude Shown excluded child').disabled).toBe(false);
    expect(checkbox('Navigation group').disabled).toBe(true);
    await click(checkbox('Shown category'));
    expect(form.targeting).toEqual({included: ['hidden', 'parent'], excluded: ['opposite']});

    await search('Shown');
    await click(button('Clear All Shown'));
    expect(form.targeting).toEqual({included: ['hidden'], excluded: []});
    expect(button('Clear All Shown').disabled).toBe(true);
    await click(button('Select All Shown'));
    expect(form.targeting).toEqual({included: ['hidden', 'parent', 'visible'], excluded: ['opposite']});
    expect(form.unrelated).toBe(true);

    await search('standalone match');
    await click(button('Clear All Shown'));
    expect(form.targeting).toEqual({included: ['hidden', 'parent'], excluded: ['opposite']});
    await click(button('Reset'));
    expect(form).toEqual(initial);
    expect(updates).toHaveLength(5);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
