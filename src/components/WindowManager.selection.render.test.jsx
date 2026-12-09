import React, {act, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, expect, it} from 'vitest';
import WindowManager from './WindowManager.jsx';
import {activeWindows, addWindow, selectedTabId, selectedWindowId} from '../core/index.js';

afterEach(()=>{activeWindows.value=[];selectedTabId.value=null;selectedWindowId.value=null;});
it.each([false,true])('uses native controlled panel selection without changing default global selection (controlled=%s)',async controlled=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const first=addWindow('First',null,'first',null,true),second=addWindow('Second',null,'second',null,true),outside=addWindow('Other',null,'other',null,true);
 if(!controlled){selectedTabId.value=second.windowId;selectedWindowId.value=second.windowId;}
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 function App(){const [selectedId,setSelected]=useState(second.windowId);return <WindowManager
  windowFilter={entry=>entry.windowId!==outside.windowId} workspaceRuntime={controlled?{selectedId,onSelect:setSelected}:{}}
  renderWindowContent={({window})=><p>{window.windowTitle} content</p>}/>;}
 try{await act(async()=>root.render(<App/>));
  const tabs=()=>Array.from(host.querySelectorAll('[role=tab]'));
  expect(tabs().find(tab=>tab.textContent==='Second').getAttribute('aria-selected')).toBe('true');
  await act(async()=>tabs().find(tab=>tab.textContent==='First').click());
  expect(tabs().find(tab=>tab.textContent==='First').getAttribute('aria-selected')).toBe('true');
  expect(selectedTabId.peek()).toBe(controlled?outside.windowId:first.windowId);
  expect(selectedWindowId.peek()).toBe(controlled?outside.windowId:first.windowId);
 }finally{await act(async()=>root.unmount());host.remove();}
});
