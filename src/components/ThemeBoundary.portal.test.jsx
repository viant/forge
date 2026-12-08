import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it} from 'vitest';
import {Classes, FocusStyleManager} from '@blueprintjs/core';
import {ForgeThemeProvider,ForgeThemeBoundary,useForgeTheme} from './ThemeBoundary.jsx';

it('uses the installed focus manager to distinguish pointer interaction from Tab navigation',()=>{
 const wasActive=FocusStyleManager.isActive();
 try {
  FocusStyleManager.onlyShowFocusOnTabs();
  document.documentElement.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));
  expect(document.documentElement.classList.contains(Classes.FOCUS_DISABLED)).toBe(true);
  document.documentElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true}));
  expect(document.documentElement.classList.contains(Classes.FOCUS_DISABLED)).toBe(false);
 } finally {if(!wasActive)FocusStyleManager.alwaysShowFocus();}
});

it('enables native keyboard-only focus only for the selected root Design System 2.0 theme and restores prior behavior',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const wasActive=FocusStyleManager.isActive();
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const view=themeId=><ForgeThemeProvider themeId={themeId}><ForgeThemeProvider><ForgeThemeBoundary><button>Action</button></ForgeThemeBoundary></ForgeThemeProvider></ForgeThemeProvider>;
 try {
  await act(async()=>root.render(view('baseline')));
  expect(FocusStyleManager.isActive()).toBe(wasActive);
  await act(async()=>root.render(view('design-system-2')));
  expect(FocusStyleManager.isActive()).toBe(true);
  host.querySelector('button').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));
  expect(document.documentElement.classList.contains(Classes.FOCUS_DISABLED)).toBe(true);
  await act(async()=>root.render(view('baseline')));
  expect(FocusStyleManager.isActive()).toBe(wasActive);
  if(!wasActive)expect(document.documentElement.classList.contains(Classes.FOCUS_DISABLED)).toBe(false);
 }finally{await act(async()=>root.unmount());host.remove();if(!wasActive)FocusStyleManager.alwaysShowFocus();}
});

it('inherits host portal ownership, permits explicit overrides and preserves caller mounts',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div'),parent=document.createElement('div'),override=document.createElement('div');
 document.body.append(host,parent,override);const root=createRoot(host);
 try {
  const view=mount=><ForgeThemeProvider portalContainer={parent}><ForgeThemeProvider portalContainer={mount}><ForgeThemeBoundary windowKey="sample"><span>Content</span></ForgeThemeBoundary></ForgeThemeProvider></ForgeThemeProvider>;
  await act(async()=>root.render(view(undefined)));
  const scope=parent.querySelector('[data-forge-theme-portal]');expect(scope).not.toBeNull();
  expect(scope.dataset.forgeWindowKey).toBe('sample');
  await act(async()=>root.render(view(override)));
  expect(override.querySelector('[data-forge-theme-portal]')).toBe(scope);
  expect(parent.querySelector('[data-forge-theme-portal]')).toBeNull();
  await act(async()=>root.render(view(undefined)));
  expect(parent.querySelector('[data-forge-theme-portal]')).toBe(scope);
  await act(async()=>root.unmount());
  expect(parent.isConnected).toBe(true);expect(override.isConnected).toBe(true);
  expect(parent.childElementCount).toBe(0);expect(override.childElementCount).toBe(0);
 }finally {host.remove();parent.remove();override.remove();}
});

it('keeps provider namespace markers aligned between each window and its portal',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 try {
  const render=namespace=><ForgeThemeProvider><ForgeThemeBoundary windowKey="records" resource={{providerIdentity:'studio',uri:`window://${namespace}/records`}}><span>Records</span></ForgeThemeBoundary></ForgeThemeProvider>;
  await act(async()=>root.render(render('first')));
  expect(host.querySelector('[data-forge-resource-namespace="first"]')).not.toBeNull();
  const portal=document.body.querySelector('[data-forge-theme-portal][data-forge-resource-provider="studio"]');
  expect(portal.dataset.forgeResourceNamespace).toBe('first');
  await act(async()=>root.render(render('second')));
  expect(portal.dataset.forgeResourceNamespace).toBe('second');
  expect(host.querySelector('[data-forge-resource-namespace="first"]')).toBeNull();
 } finally {await act(async()=>root.unmount());host.remove();}
});

it('scopes document presentation to its content and owned portal without changing the theme',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 try {
  const view=presentation=><ForgeThemeProvider themeId="example"><ForgeThemeBoundary windowKey="reading" presentation={presentation}><span>Document</span></ForgeThemeBoundary></ForgeThemeProvider>;
  await act(async()=>root.render(view('document')));
  const content=host.querySelector('.agently-workspace'),portal=document.body.querySelector('[data-forge-theme-portal][data-forge-window-key="reading"]');
  expect(content.dataset.forgeTheme).toBe('example');expect(content.dataset.forgePresentation).toBe('document');expect(portal.dataset.forgePresentation).toBe('document');
  await act(async()=>root.render(view(undefined)));
  expect(content.hasAttribute('data-forge-presentation')).toBe(false);expect(portal.hasAttribute('data-forge-presentation')).toBe(false);
 } finally {await act(async()=>root.unmount());host.remove();}
});

it('inherits global theme selection through nested providers and preserves explicit reset',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 try{
  const view=themeId=><ForgeThemeProvider themeId="shared" mode="dark"><ForgeThemeProvider themeId={themeId}><ForgeThemeBoundary windowKey="nested"><span>Nested</span></ForgeThemeBoundary></ForgeThemeProvider></ForgeThemeProvider>;
  await act(async()=>root.render(view(undefined)));
  const content=host.querySelector('.agently-workspace'),portal=document.body.querySelector('[data-forge-theme-portal][data-forge-window-key="nested"]');
  expect(content.dataset.forgeTheme).toBe('shared');expect(content.dataset.forgeColorMode).toBe('dark');expect(portal.dataset.forgeTheme).toBe('shared');
  await act(async()=>root.render(view('')));expect(content.hasAttribute('data-forge-theme')).toBe(false);expect(portal.hasAttribute('data-forge-theme')).toBe(false);
 }finally{await act(async()=>root.unmount());host.remove();}
});


it('uses native calendar options without an optional caption and preserves bounds and change events',async()=>{
 const {default:CalendarDropdown}=await import('../packs/blueprint/CalendarDropdown.jsx');
 const {vi}=await import('vitest');
 const calls=[],host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 function NativeMonth(){const [value,setValue]=React.useState(10);return <CalendarDropdown name="months" aria-label="Month" value={value} onChange={event=>{calls.push(event.target.value);setValue(Number(event.target.value));}}><option value={0} disabled>January</option><option value={10}>November</option><option value={11}>December</option></CalendarDropdown>;}
 try {
  await act(async()=>root.render(<ForgeThemeProvider themeId="sample-brand" componentSystem="shared"><ForgeThemeBoundary><NativeMonth/></ForgeThemeBoundary></ForgeThemeProvider>));
  const trigger=host.querySelector('button');expect(trigger.textContent).toBe('November');
  await act(async()=>trigger.click());
  const list=document.querySelector('[role=listbox][aria-label=Month]');expect(list).not.toBeNull();
  const items=[...list.querySelectorAll('.bp6-menu-item')];
  expect(items[0].getAttribute('aria-disabled')).toBe('true');
  await act(async()=>items[0].click());expect(calls).toEqual([]);
  await act(async()=>items[2].click());expect(calls).toEqual(['11']);expect(trigger.textContent).toBe('December');
  await vi.waitFor(()=>expect(document.querySelector('[role=listbox][aria-label=Month]')).toBeNull());
 }finally{await act(async()=>root.unmount());host.remove();}
});


it('opens calendar choices at the current value again after external navigation and preserves native keyboard movement',async()=>{
 const {default:CalendarDropdown}=await import('../packs/blueprint/CalendarDropdown.jsx');
 const {vi}=await import('vitest');
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),calls=[];
 let changeYear;
 function NativeYear(){const [value,setValue]=React.useState(2026);changeYear=setValue;return <CalendarDropdown name="years" aria-label="Year" value={value} onChange={event=>{calls.push(event.target.value);setValue(Number(event.target.value));}}>{Array.from({length:71},(_,i)=><option key={1976+i} value={1976+i}>{1976+i}</option>)}</CalendarDropdown>;}
 const active=()=>document.querySelector('[role=listbox][aria-label=Year] .bp6-active')?.textContent;
 const key=async(trigger,type,value)=>act(async()=>trigger.dispatchEvent(new KeyboardEvent(type,{key:value,bubbles:true})));
 try {
  await act(async()=>root.render(<ForgeThemeProvider themeId="sample-brand" componentSystem="shared"><ForgeThemeBoundary><NativeYear/></ForgeThemeBoundary></ForgeThemeProvider>));
  const trigger=host.querySelector('button');
  await act(async()=>trigger.click());await vi.waitFor(()=>expect(active()).toBe('2026'));
  await key(trigger,'keydown','ArrowDown');await vi.waitFor(()=>expect(active()).toBe('2027'));
  expect(document.querySelector('[role=listbox][aria-label=Year] [aria-selected=true]').textContent).toBe('2026');expect(calls).toEqual([]);
  await act(async()=>document.querySelector('[role=listbox][aria-label=Year] [aria-selected=true] .bp6-menu-item').click());await vi.waitFor(()=>expect(document.querySelector('[role=listbox][aria-label=Year]')).toBeNull());
  await act(async()=>changeYear(2038));expect(trigger.textContent).toBe('2038');
  await act(async()=>trigger.click());await vi.waitFor(()=>expect(active()).toBe('2038'));
  await key(trigger,'keydown','ArrowUp');await vi.waitFor(()=>expect(active()).toBe('2037'));
  await key(trigger,'keydown','Enter');await key(trigger,'keyup','Enter');
  await vi.waitFor(()=>expect(calls).toEqual(['2026','2037']));expect(trigger.textContent).toBe('2037');
  await vi.waitFor(()=>expect(document.querySelector('[role=listbox][aria-label=Year]')).toBeNull());
  await act(async()=>trigger.click());await vi.waitFor(()=>expect(active()).toBe('2037'));
 }finally{await act(async()=>root.unmount());host.remove();}
});

it('inherits registered font descriptors through a light paper boundary and honors explicit replacement/removal',async()=>{
 const fonts=[{family:'Sample Sans'}],replacement=[{family:'Alternate Sans'}],seen=[];
 function Read(){seen.push(useForgeTheme());return <span>Paper</span>;}
 const host=document.createElement('div'),root=createRoot(host);
 const view=childFonts=><ForgeThemeProvider themeId="synthetic" mode="dark" fonts={fonts}><ForgeThemeProvider mode="light" fonts={childFonts}><Read/></ForgeThemeProvider></ForgeThemeProvider>;
 try{
  await act(async()=>root.render(view(undefined)));expect(seen.at(-1)).toMatchObject({themeId:'synthetic',mode:'light',fonts});expect(seen.at(-1).fonts).toBe(fonts);
  await act(async()=>root.render(view(replacement)));expect(seen.at(-1).fonts).toBe(replacement);
  await act(async()=>root.render(view([])));expect(seen.at(-1).fonts).toEqual([]);
 }finally{await act(async()=>root.unmount());}
});
