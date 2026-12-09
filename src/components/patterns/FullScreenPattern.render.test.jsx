// Independently authored generic data. No product services or permissions.
// @vitest-environment jsdom
import React, {act, useLayoutEffect, useRef, useState} from 'react';
import {Dialog} from '@blueprintjs/core';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import FullScreenPattern from './FullScreenPattern.jsx';
import {ForgeThemeBoundary, ForgeThemeProvider} from '../ThemeBoundary.jsx';

let host, root;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = vi.fn(() => ({matches: false}));
  Element.prototype.getAnimations = () => [];
  Element.prototype.animate = () => ({id: ''});
  host = document.createElement('div'); document.body.append(host); root = createRoot(host); Element.prototype.scrollTo = vi.fn();
});
afterEach(async () => {await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks();});
const button = name => [...document.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === name || node.textContent === name);
function Example({theme = 'example-ocean', mode = 'light', busy = false, errors = 0, close = vi.fn(), save = vi.fn()}) {
  const [value, setValue] = useState('');
  const form = useRef(null), pattern = useRef(null), previousErrors = useRef(0);
  useLayoutEffect(() => {
    if (errors > previousErrors.current) {
      const first = form.current?.querySelector('[aria-invalid="true"]');
      if (first) pattern.current?.focusSection('details', first);
    }
    previousErrors.current = errors;
  }, [errors]);
  return <ForgeThemeProvider themeId={theme} mode={mode} componentSystem="shared"><ForgeThemeBoundary windowKey="example-form">
    <Dialog isOpen className="forge-fullscreen-dialog" onClose={busy ? undefined : close} canEscapeKeyClose={!busy} transitionDuration={0}>
    <FullScreenPattern as="form" rootRef={form} ref={pattern} title="New Example" closeLabel="Close new example" onClose={close} closeDisabled={busy}
      onSubmit={event => {event.preventDefault(); save(value);}}
      sections={[
        {id: 'details', title: 'Details', errorCount: errors, content: <input aria-label="Example name" aria-invalid={errors ? 'true' : undefined} value={value} onChange={event => setValue(event.target.value)}/>},
        {id: 'settings', title: 'Settings', content: <input aria-label="Example setting"/>},
        {id: 'execution', title: 'Execution', content: <textarea aria-label="Example instructions"/>},
      ]}
      footer={<><button type="button" onClick={close}>Cancel</button><button type="submit" disabled={busy}>Save Example</button></>}/>
    </Dialog>
  </ForgeThemeBoundary></ForgeThemeProvider>;
}
const mount = async props => act(async () => root.render(<Example {...props}/>));

it('keeps every section in one native form and navigates without hiding a draft', async () => {
  await mount();
  expect(document.querySelectorAll('[data-fullscreen-section]')).toHaveLength(3);
  expect(document.querySelectorAll('.forge-fullscreen-form')).toHaveLength(1);
  const input = document.querySelector('input[aria-label="Example name"]');
  await act(async () => {Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Retained draft'); input.dispatchEvent(new Event('input', {bubbles: true}));});
  await act(async () => button('3. Execution').click());
  expect(document.activeElement.getAttribute('aria-label')).toBe('Example instructions');
  expect(button('3. Execution').getAttribute('aria-current')).toBe('location');
  expect(document.querySelector('input[aria-label="Example name"]')).toBe(input);
  expect(input.value).toBe('Retained draft');
  expect(document.querySelectorAll('[aria-current="location"]')).toHaveLength(1);
});

it('follows field focus and passive scroll without moving keyboard focus', async () => {
  await mount();
  const field = document.querySelector('textarea');
  await act(async () => field.focus());
  expect(button('3. Execution').getAttribute('aria-current')).toBe('location');
  const viewport = document.querySelector('.forge-fullscreen-body');
  Object.defineProperties(viewport, {scrollHeight: {value: 2000}, clientHeight: {value: 800}});
  viewport.getBoundingClientRect = () => ({top: 0});
  [...document.querySelectorAll('[data-fullscreen-section]')].forEach((node, index) => {node.getBoundingClientRect = () => ({top: index * 600});});
  await act(async () => viewport.dispatchEvent(new Event('scroll')));
  expect(button('1. Details').getAttribute('aria-current')).toBe('location');
  expect(document.activeElement).toBe(field);
});

it('selects the last section at the native scroll boundary', async () => {
  await mount();
  const viewport = document.querySelector('.forge-fullscreen-body');
  Object.defineProperties(viewport, {scrollHeight: {value: 1800}, clientHeight: {value: 800}, scrollTop: {value: 1000, writable: true}});
  await act(async () => viewport.dispatchEvent(new Event('scroll')));
  expect(button('3. Execution').getAttribute('aria-current')).toBe('location');
});

it('presents owner errors, focuses the invalid control and does not refocus when errors clear', async () => {
  await mount(); await mount({errors: 1});
  expect(button('1. Details, 1 field needs attention').getAttribute('data-invalid')).toBe('true');
  expect(document.activeElement.getAttribute('aria-label')).toBe('Example name');
  const other = document.querySelector('textarea');
  await act(async () => other.focus()); await mount({errors: 0});
  expect(document.activeElement).toBe(other);
  expect(document.querySelectorAll('[data-invalid="true"]')).toHaveLength(0);
  expect([...document.querySelectorAll('.forge-fullscreen-destination-copy')].map(node => node.textContent)).toEqual(['Details', 'Settings', 'Execution']);
});

it('scrolls far enough to reveal the focused invalid field in a long section', async () => {
  await mount();
  const viewport = document.querySelector('.forge-fullscreen-body');
  const section = document.querySelector('[data-fullscreen-section="details"]');
  const field = section.querySelector('input');
  Object.defineProperties(viewport, {scrollHeight: {value: 1400}, clientHeight: {value: 320}});
  viewport.style.scrollPaddingTop = '24px';
  viewport.style.scrollPaddingBottom = '16px';
  viewport.getBoundingClientRect = () => ({top: 40, bottom: 360});
  section.getBoundingClientRect = () => ({top: 90});
  field.getBoundingClientRect = () => ({top: 675, bottom: 715});
  await mount({errors: 1});
  expect(document.activeElement).toBe(field);
  expect(viewport.scrollTo).toHaveBeenLastCalledWith({top: 371, behavior: 'instant'});
});

it('preserves native submission and guarded dismissal', async () => {
  const close = vi.fn(), save = vi.fn();
  await mount({close, save});
  await act(async () => button('Save Example').click()); expect(save).toHaveBeenCalledTimes(1);
  await mount({close, save, busy: true});
  expect(button('Close new example').disabled).toBe(true);
  expect(button('Save Example').disabled).toBe(true);
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', keyCode: 27, bubbles: true})));
  expect(close).not.toHaveBeenCalled();
});

it('retains the same fields and actions across light, dark and a contrasting shared brand', async () => {
  await mount();
  const field = document.querySelector('input');
  await act(async () => {Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Same draft'); field.dispatchEvent(new Event('input', {bubbles: true}));});
  for (const props of [{mode: 'dark'}, {theme: 'example-amber', mode: 'dark'}, {theme: 'example-amber', mode: 'light'}]) {
    await mount(props);
    expect(document.querySelector('input')).toBe(field);
    expect(field.value).toBe('Same draft');
    expect(document.querySelector('[data-forge-theme-portal]').getAttribute('data-forge-component-system')).toBe('shared');
    expect(document.querySelectorAll('[data-fullscreen-section]')).toHaveLength(3);
    expect(button('Save Example').disabled).toBe(false);
  }
});

it('returns keyboard focus through the native controlled Dialog lifecycle', async () => {
  function Lifecycle() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>Open Example</button><Dialog isOpen={open} className="forge-fullscreen-dialog" transitionDuration={0} onClose={() => setOpen(false)}>
      <FullScreenPattern title="Example" onClose={() => setOpen(false)} sections={[{id:'details',title:'Details',content:<input aria-label="Native field"/>}]}
      footer={<button onClick={() => setOpen(false)} type="button">Cancel</button>}/></Dialog></>;
  }
  await act(async () => root.render(<Lifecycle/>));
  const opener=button('Open Example');
  await act(async () => {opener.focus(); opener.click();});
  await act(async () => {await new Promise(resolve => setTimeout(resolve,350));});
  await act(async () => button('Cancel').click());
  await act(async () => {await new Promise(resolve => setTimeout(resolve,350));});
  expect(document.activeElement).toBe(opener);
});


it('preserves explicit no-brand content while omitted artwork retains the library default', async()=>{
  await act(async()=>root.render(<FullScreenPattern title="Example" brand={null}/>));
  expect(document.querySelector('.forge-fullscreen-brand')).toBe(null);
  expect(document.querySelector('.forge-fullscreen-brand-slot')).toBe(null);
  await act(async()=>root.render(<FullScreenPattern title="Example"/>));
  expect(document.querySelector('.forge-fullscreen-brand')).not.toBe(null);
  await act(async()=>root.render(<FullScreenPattern title="Example" brand={<span>Example brand</span>}/>));
  expect(document.querySelector('.forge-fullscreen-brand')).toBe(null);
  expect(document.querySelector('.forge-fullscreen-brand-slot').textContent).toBe('Example brand');
});
