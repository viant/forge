import React,{act,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it} from 'vitest';
import {FocusStyleManager} from '@blueprintjs/core';
import {ForgeThemeProvider,ForgeThemeBoundary} from './ThemeBoundary.jsx';
it.each(['light','dark'])('retains shared behavior, the draft and owned portal while brands change in %s',async mode=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 let mounts=0;
 function Content(){useEffect(()=>{mounts++;},[]);return <input aria-label="Retained draft" defaultValue="Initial"/>;}
 const view=themeId=><ForgeThemeProvider themeId={themeId} mode={mode} componentSystem="shared"><ForgeThemeProvider><ForgeThemeBoundary windowKey="brand-neutral"><Content/></ForgeThemeBoundary></ForgeThemeProvider></ForgeThemeProvider>;
 try{
  await act(async()=>root.render(view('first-brand')));
  const input=host.querySelector('input'),scope=document.body.querySelector('[data-forge-theme-portal][data-forge-window-key="brand-neutral"]');
  input.value='Keep this draft';
  for(const theme of ['second-brand','third-brand','first-brand']){
   await act(async()=>root.render(view(theme)));
   expect(host.querySelector('input')).toBe(input);expect(input.value).toBe('Keep this draft');expect(mounts).toBe(1);
   expect(document.body.querySelector('[data-forge-theme-portal][data-forge-window-key="brand-neutral"]')).toBe(scope);
   expect(scope.dataset.forgeComponentSystem).toBe('shared');expect(scope.dataset.forgeTheme).toBe(theme);expect(scope.dataset.forgeColorMode).toBe(mode);
  }
 }finally{await act(async()=>root.unmount());host.remove();}
});


it.each(['light','dark'])('keeps the draft and portal while unmarked legacy packages enter and leave the shared system in %s',async mode=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const wasActive=FocusStyleManager.isActive();
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 let mounts=0;
 function Content(){useEffect(()=>{mounts++;},[]);return <input aria-label="Legacy draft" defaultValue="Initial"/>;}
 const view=selection=><ForgeThemeProvider {...selection} mode={mode}><ForgeThemeProvider><ForgeThemeBoundary windowKey="legacy-compatibility"><Content/></ForgeThemeBoundary></ForgeThemeProvider></ForgeThemeProvider>;
 const cases=[
  [{themeId:'baseline'},'legacy'],
  [{themeId:'first-brand',componentSystem:'shared'},'shared'],
  [{themeId:'older-brand'},'legacy'],
  [{themeId:'design-system-2'},'shared'],
  [{themeId:''},'legacy'],
  [{themeId:'baseline'},'legacy'],
 ];
 try{
  await act(async()=>root.render(view(cases[0][0])));
  const input=host.querySelector('input');input.value='Keep legacy draft';
  const scope=document.body.querySelector('[data-forge-theme-portal][data-forge-window-key="legacy-compatibility"]');
  for(const [selection,system] of cases){
   await act(async()=>root.render(view(selection)));
   expect(host.querySelector('input')).toBe(input);expect(input.value).toBe('Keep legacy draft');expect(mounts).toBe(1);
   expect(document.body.querySelector('[data-forge-theme-portal][data-forge-window-key="legacy-compatibility"]')).toBe(scope);
   expect(scope.dataset.forgeComponentSystem).toBe(system);
   expect(scope.dataset.forgeTheme).toBe(selection.themeId||undefined);
   expect(scope.dataset.forgeColorMode).toBe(selection.themeId?mode:undefined);
   expect(FocusStyleManager.isActive()).toBe(system==='shared'?true:wasActive);
  }
 }finally{await act(async()=>root.unmount());host.remove();if(!wasActive)FocusStyleManager.alwaysShowFocus();}
});
