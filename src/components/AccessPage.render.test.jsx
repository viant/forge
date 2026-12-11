import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, expect, test, vi} from 'vitest';
import AccessPage from './AccessPage.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root, host;
afterEach(async () => {if(root)await act(async()=>root.unmount());host?.remove();});
async function mount(element) {
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
  await act(async()=>root.render(element));return host;
}
test('retains the host action callback and an icon-free primary label', async()=>{
  const onAction=vi.fn();await mount(<AccessPage title="Sign in" description="Continue your work." actionLabel="Sign in" onAction={onAction}/>);
  const button=host.querySelector('button');button.focus();
  expect(document.activeElement).toBe(button);
  await act(async()=>button.click());expect(onAction).toHaveBeenCalledTimes(1);
  expect(button.dataset.forgeVariant).toBe('primary');expect(button.querySelector('.forge-icon')).toBeNull();
});
test('keeps native link destination and host brand content intact', async()=>{
  await mount(<AccessPage brand={<strong>Example</strong>} title="Sign in" action={<a href="/existing-login?return=%2Fwork">Sign in</a>}/>);
  expect(host.querySelector('a').getAttribute('href')).toBe('/existing-login?return=%2Fwork');
  expect(host.querySelector('.forge-access-page__brand').textContent).toBe('Example');
  expect(host.querySelector('button')).toBeNull();
});
test('exposes status and error details without changing host actions', async()=>{
  await mount(<AccessPage title="Completing sign-in" busy note="Checking your session."/>);
  expect(host.querySelector('[role="status"]').textContent).toBe('Checking your session.');
  expect(host.querySelector('button')).toBeNull();
  await act(async()=>root.render(<AccessPage title="Could not sign in" error="Please try again."/>));
  expect(host.querySelector('[role="alert"]').textContent).toBe('Please try again.');
});
test('labels simultaneous pages independently', async()=>{
  await mount(<><AccessPage title="First"/><AccessPage title="Second"/></>);
  const sections=[...host.querySelectorAll('section')];
  expect(new Set(sections.map(x=>x.getAttribute('aria-labelledby'))).size).toBe(2);
  for(const section of sections)expect(document.getElementById(section.getAttribute('aria-labelledby'))).toBe(section.querySelector('h1'));
});
