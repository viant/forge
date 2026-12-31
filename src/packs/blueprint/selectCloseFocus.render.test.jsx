import React, {act} from 'react';
import {Classes} from '@blueprintjs/core';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import './index.jsx';
import {getWidget} from '../../runtime/widgetRegistry.jsx';
import {preserveSelectExternalFocus} from './selectCloseFocus.js';
import {inheritFieldTrackSelectTokens} from './selectPortalTokens.js';
it('preserves another field focused before Blueprint restores its trigger',()=>{
 const host=document.createElement('div');host.innerHTML='<button>Choose</button><div tabindex="0"></div><input/>';document.body.append(host);const [trigger,popup,input]=host.children;popup.focus();const frames=[()=>trigger.focus()];preserveSelectExternalFocus(popup,trigger,fn=>frames.push(fn));input.focus();frames.forEach(fn=>fn());expect(document.activeElement).toBe(input);host.remove();
});
it.each([null, Classes.OVERLAY_START_FOCUS_TRAP, Classes.OVERLAY_END_FOCUS_TRAP])('returns to the selector even if a dialog briefly focuses %s', trapClass => {
 const host = document.createElement('div');
 host.innerHTML = '<button>Choose</button><div tabindex="0"></div><div tabindex="-1"></div>';
 document.body.append(host);
 const [trigger, popup, trap] = host.children;
 try {
  popup.focus();
  const frames = [() => trigger.focus()];
  preserveSelectExternalFocus(popup, trigger, fn => frames.push(fn));
  if (trapClass) {
   trap.className = trapClass;
   trap.focus();
  }
  frames.forEach(fn => fn());
  expect(document.activeElement).toBe(trigger);
 } finally {host.remove();}
});

it('inherits semantic field tokens onto only its detached dropdown portal',()=>{
 const portal=document.createElement('div');portal.className='forge-field-track-select-portal';
 const otherPortal=document.createElement('div');otherPortal.className='forge-field-track-select-portal';
 const popup=document.createElement('div');portal.append(popup);
 const trigger=document.createElement('button');
 trigger.style.setProperty('--forge-font-family','IBM Plex Sans Variable');
 trigger.style.setProperty('--forge-text','#1a1d24');
 trigger.style.setProperty('--forge-selected-background','#eef2ff');
 trigger.style.setProperty('--forge-interaction-color','#2d5bff');
 trigger.style.fontFamily='IBM Plex Sans Variable';
 trigger.style.fontSize='14px';
 inheritFieldTrackSelectTokens(popup,trigger);
 expect(portal.style.getPropertyValue('--forge-font-family')).toBe('IBM Plex Sans Variable');
 expect(portal.style.getPropertyValue('--forge-text')).toBe('#1a1d24');
 expect(portal.style.getPropertyValue('--forge-selected-background')).toBe('#eef2ff');
 expect(portal.style.getPropertyValue('--forge-interaction-color')).toBe('#2d5bff');
 expect(portal.style.fontFamily).toBe(trigger.style.fontFamily);
 expect(portal.style.fontSize).toBe('14px');
 expect(portal.style.getPropertyValue('--forge-surface-raised')).toBe('');
 expect(otherPortal.style.getPropertyValue('--forge-selected-background')).toBe('');
});

it('keeps authored open and lazy-options callbacks when a field-track dropdown opens',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const onOpening=vi.fn(node=>expect(node.closest('.forge-field-track-select-portal').style.getPropertyValue('--forge-selected-background')).toBe('#eef2ff'));
 const onOptionsRequest=vi.fn();
 const SelectWidget=getWidget('select');
 try {
  await act(async()=>root.render(<SelectWidget
   options={[{value:'awareness',label:'Awareness'}]}
   data-forge-field-track-control="true"
   onOptionsRequest={onOptionsRequest}
   popoverProps={{onOpening,transitionDuration:0}}
  />));
  const button=host.querySelector('button');
  button.style.setProperty('--forge-selected-background','#eef2ff');
  await act(async()=>button.click());
  expect(onOpening).toHaveBeenCalledTimes(1);
  expect(onOptionsRequest).toHaveBeenCalledWith('open');
  expect(document.body.querySelector('.forge-field-track-select-portal')).not.toBeNull();
 } finally {await act(async()=>root.unmount());host.remove();}
});

it('single-select uses the native start-aligned frame, protects long labels and preserves authored alignment',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);
 const root=createRoot(host),SelectWidget=getWidget('select');
 const options=[{value:'long',label:'A deliberately long workspace label remains the selected value'}];
 try{
  await act(async()=>root.render(<SelectWidget value="long" options={options}/>));
  expect(host.querySelector('button').classList.contains('bp6-align-left')).toBe(true);
  expect(host.querySelector('.bp6-button-text').textContent).toBe(options[0].label);
  expect(host.querySelector('.bp6-button-text').classList.contains('bp6-text-overflow-ellipsis')).toBe(true);
  await act(async()=>root.render(<SelectWidget value="long" options={options} alignText="end"/>));
  expect(host.querySelector('button').classList.contains('bp6-align-right')).toBe(true);
 }finally{await act(async()=>root.unmount());host.remove();}
});


// Independently authored neutral choices exercise the real Blueprint QueryList.
import {ForgeThemeProvider, ForgeThemeBoundary} from '../../components/ThemeBoundary.jsx';
import Dialog from '../../components/Dialog.jsx';
import SearchableDropdown from '../../components/SearchableDropdown.jsx';

const scrollChoices = count => Array.from({length:count}, (_,index) => ({value:String(index),label:`Choice ${String(index).padStart(3,'0')}`}));
const settleSelect = () => act(async () => {await new Promise(resolve => setTimeout(resolve,340));});
it.each(['before typing', 'between keystrokes'])('preserves a negative percentage when a select restores focus %s', async timing => {
 const host = document.body.appendChild(document.createElement('div'));
 const root = createRoot(host);
 const Choice = getWidget('select'), Percentage = getWidget('percentFraction2Input');
 const save = vi.fn();
 function Form() {
  const [amount, setAmount] = React.useState(null);
  return <>
   <Choice value="0" options={scrollChoices(2)} data-forge-field-track-control="true"/>
   <Percentage nullable value={amount} clampValueOnBlur={false} onValueChange={next => {
    save(next);
    setAmount(next);
   }}/>
  </>;
 }
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
 try {
  await act(async () => root.render(<Form/>));
  const trigger = host.querySelector('button'), input = host.querySelector('input');
  await act(async () => {trigger.focus(); trigger.click();});
  await settleSelect();
  const option = document.querySelectorAll('[role="option"] .bp6-menu-item')[1];
  // Hold just the closing frame so both widgets run their actual focus handlers.
  const frames = [];
  vi.stubGlobal('requestAnimationFrame', fn => frames.push(fn));
  await act(async () => {option.focus(); option.click();});
  const insert = text => act(async () => {
   input.focus();
   input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
   input.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data: text}));
  });
  const closeFrame = () => act(async () => frames.splice(0).forEach(fn => fn(performance.now())));
  expect(frames.length).toBeGreaterThan(0);
  if (timing === 'before typing') await closeFrame();
  await insert('-');
  expect(input.value).toBe('-');
  expect(save).toHaveBeenLastCalledWith(null);
  if (timing === 'between keystrokes') await closeFrame();
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('-');
  await insert('5');
  expect(input.value).toBe('-5');
  expect(save).toHaveBeenLastCalledWith(-0.05);
  // Returning to the same trigger deliberately must commit the blur formatting.
  await act(async () => trigger.focus());
  expect(document.activeElement).toBe(trigger);
  expect(input.value).toBe('-5.00');
 } finally {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
 }
});
it.each([
 ['light', 'select', {}, 'true'],
 ['dark', 'select', {}, 'true'],
 ['light', 'dismiss', {}],
 ['dark', 'dismiss', {shouldReturnFocusOnClose: false}],
 ['light', 'select', {shouldReturnFocusOnClose: true}],
])('respects focus moved during the closing transition (%s, %s, %j)', async (mode, action, popoverProps, fieldTrack) => {
 globalThis.IS_REACT_ACT_ENVIRONMENT = true;
 const host = document.createElement('div');
 document.body.append(host);
 const root = createRoot(host), Widget = getWidget('select');
 const onChange = vi.fn(), onClosed = vi.fn();
 try {
  await act(async () => root.render(
   <ForgeThemeProvider themeId="sample-brand" mode={mode} componentSystem="shared"><ForgeThemeBoundary>
    <Widget value="0" options={scrollChoices(2)} data-forge-field-track-control={fieldTrack}
     onChange={onChange} popoverProps={{...popoverProps, onClosed}}/>
    <input aria-label="Next field"/>
   </ForgeThemeBoundary></ForgeThemeProvider>
  ));
  const trigger = host.querySelector('button'), input = host.querySelector('[aria-label="Next field"]');
  await act(async () => {trigger.focus(); trigger.click();});
  const option = document.querySelectorAll('[role="option"] .bp6-menu-item')[1];
  if (action === 'select') {
   await act(async () => {option.focus(); option.click();});
   expect(onChange).toHaveBeenCalledWith('1');
  } else {
   await act(async () => input.dispatchEvent(new MouseEvent('mousedown', {bubbles: true})));
   expect(onChange).not.toHaveBeenCalled();
  }
  // Move after Select's own frame, while Overlay2 is still exiting.
  await act(async () => new Promise(resolve => requestAnimationFrame(resolve)));
  expect(onClosed).not.toHaveBeenCalled();
  await act(async () => input.focus());
  await settleSelect();
  expect(onClosed).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(popoverProps.shouldReturnFocusOnClose ? trigger : input);
 } finally {await act(async () => root.unmount()); host.remove();}
});
it.each([
 ['light', 'ArrowDown'],
 ['dark', 'pointer'],
])('dismisses the nested select before its dialog (%s, %s)', async (mode, action) => {
 globalThis.IS_REACT_ACT_ENVIRONMENT = true;
 const host = document.createElement('div');
 document.body.append(host);
 const root = createRoot(host), Widget = getWidget('select');
 const onChange = vi.fn(), onClose = vi.fn(), onOpened = vi.fn();
 const press = key => act(async () => {
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
 });
 const render = disabled => act(async () => root.render(
   <ForgeThemeProvider themeId="sample-brand" mode={mode} componentSystem="shared">
    <Dialog isOpen onClose={onClose} title="Choose" transitionDuration={0}>
     <Widget value="0" options={scrollChoices(2)} aria-label="Choice" onChange={onChange} filterable={false}
      disabled={disabled} popoverProps={{onOpened}}/>
    </Dialog>
   </ForgeThemeProvider>
  ));
 try {
  await render(true);
  await settleSelect();
  const trigger = document.querySelector('[aria-label="Choice"]');
  expect(trigger.disabled).toBe(true);
  await act(async () => trigger.click());
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  await render(false);
  await act(async () => trigger.focus());
  if (action === 'pointer') {
   await act(async () => trigger.click());
   await settleSelect();
   expect(onOpened).toHaveBeenCalledOnce();
  } else {
   await press(action);
   expect(onOpened).not.toHaveBeenCalled();
  }
  expect(document.querySelector('[role="listbox"]')).not.toBeNull();
  await press('Escape');
  expect(onClose).not.toHaveBeenCalled();
  await settleSelect();
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(onChange).not.toHaveBeenCalled();
  await press('Escape');
  expect(onClose).toHaveBeenCalledOnce();
 } finally {await act(async () => root.unmount()); host.remove();}
});
function menuGeometry(menu) {
 menu.style.padding='8px';
 Object.defineProperties(menu,{clientHeight:{configurable:true,value:240},offsetTop:{configurable:true,value:0}});
 [...menu.children].forEach((row,index)=>Object.defineProperties(row,{offsetTop:{configurable:true,value:index*40},offsetHeight:{configurable:true,value:40}}));
}
for (const kind of ['widget','searchable']) {
 it(`${kind} keeps manual list scroll across fresh option objects and appended pages`,async()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  const Widget=getWidget('select');
  const render=options=><ForgeThemeProvider themeId="sample-brand" componentSystem="shared"><ForgeThemeBoundary>
   {kind==='widget'?<Widget value="30" options={options} filterable aria-label="Choice" popoverProps={{transitionDuration:0}}/>:
    <SearchableDropdown label="Choice" value="30" items={options}><button>Choice</button></SearchableDropdown>}
  </ForgeThemeBoundary></ForgeThemeProvider>;
  try {
   await act(async()=>root.render(render(scrollChoices(80))));
   await act(async()=>host.querySelector('button').click());await settleSelect();
   const menu=document.querySelector('[role="listbox"]');expect(menu).not.toBeNull();menuGeometry(menu);menu.scrollTop=2400;
   await act(async()=>root.render(render(scrollChoices(80))));await settleSelect();
   expect(document.querySelector('[role="listbox"]')).toBe(menu);expect(menu.scrollTop).toBe(2400);
   menuGeometry(menu);menu.scrollTop=2600;
   await act(async()=>root.render(render(scrollChoices(100))));await settleSelect();
   expect(document.querySelector('[role="listbox"]')).toBe(menu);expect(menu.scrollTop).toBe(2600);
  } finally {await act(async()=>root.unmount());host.remove();}
 });
 it(`${kind} reopens with the committed option active instead of the first option`,async()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const Widget=getWidget('select');
  try {
   const options=scrollChoices(80);
   await act(async()=>root.render(<ForgeThemeProvider themeId="sample-brand" componentSystem="shared"><ForgeThemeBoundary>
    {kind==='widget'?<Widget value="30" options={options} filterable aria-label="Choice" popoverProps={{transitionDuration:0}}/>:
     <SearchableDropdown label="Choice" value="30" items={options}><button>Choice</button></SearchableDropdown>}
   </ForgeThemeBoundary></ForgeThemeProvider>));
   const trigger=host.querySelector('button');await act(async()=>trigger.click());await settleSelect();
   expect(document.querySelector('[role="listbox"] .bp6-active')?.textContent).toContain('Choice 030');
   await act(async()=>trigger.click());await settleSelect();
   await act(async()=>trigger.click());await settleSelect();
   expect(document.querySelector('[role="listbox"] .bp6-active')?.textContent).toContain('Choice 030');
  } finally {await act(async()=>root.unmount());host.remove();}
 });
}


for (const mode of ['light','dark']) {
 it(`keeps pointer hover separate from selection and native arrow activity (${mode})`,async()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const Widget=getWidget('select');
  document.documentElement.classList.add('bp6-focus-disabled');
  const onChange=vi.fn();
  try {
   await act(async()=>root.render(<ForgeThemeProvider themeId="sample-brand" mode={mode} componentSystem="shared"><ForgeThemeBoundary><Widget value="30" options={scrollChoices(80)} filterable aria-label="Choice" onChange={onChange} popoverProps={{transitionDuration:0}}/></ForgeThemeBoundary></ForgeThemeProvider>));
   await act(async()=>host.querySelector('button').click());await settleSelect();
   const menu=document.querySelector('[role="listbox"]');expect(menu.querySelector('.bp6-active')).toBeNull();
   expect(menu.querySelector('[aria-selected="true"]')?.textContent).toContain('Choice 030');
   const search=document.querySelector('[role="searchbox"]');
   await act(async()=>search.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})));await settleSelect();
   expect(menu.querySelector('.bp6-active')?.textContent).toContain('Choice 031');
   expect(menu.querySelector('[aria-selected="true"]')?.textContent).toContain('Choice 030');
   await act(async()=>{search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));search.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',bubbles:true}));});
   expect(onChange).toHaveBeenCalledWith('31');
  } finally {await act(async()=>root.unmount());host.remove();document.documentElement.classList.remove('bp6-focus-disabled');}
 });
}


it('multi-select has no false pointer highlight and retains native arrow movement',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const Widget=getWidget('multiSelect');
 document.documentElement.classList.add('bp6-focus-disabled');
 try {
  await act(async()=>root.render(<ForgeThemeProvider themeId="sample-brand" componentSystem="shared"><ForgeThemeBoundary><Widget value={[]} options={scrollChoices(12)} aria-label="Choices" popoverProps={{transitionDuration:0}}/></ForgeThemeBoundary></ForgeThemeProvider>));
  const trigger=host.querySelector('[aria-label="Choices"]');expect(trigger).not.toBeNull();
  await act(async()=>trigger.click());await settleSelect();
  const menu=document.querySelector('[role="listbox"]');expect(menu).not.toBeNull();expect(menu.querySelector('.bp6-active')).toBeNull();
  await act(async()=>menu.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})));await settleSelect();
  expect(menu.querySelector('.bp6-active')?.textContent).toContain('Choice');
 } finally {await act(async()=>root.unmount());host.remove();document.documentElement.classList.remove('bp6-focus-disabled');}
});


it.each(['outside', 'escape'])('multi-select preserves the next input during delayed dismissal via %s', async method => {
 globalThis.IS_REACT_ACT_ENVIRONMENT = true;
 const host = document.createElement('div');
 document.body.append(host);
 const root = createRoot(host), Widget = getWidget('multiSelect');
 try {
  await act(async () => root.render(
   <ForgeThemeProvider themeId="sample-brand" componentSystem="shared"><ForgeThemeBoundary>
    <input aria-label="Prior field"/>
    <Widget value={[]} options={scrollChoices(3)} aria-label="Choose multiple"/>
    <input aria-label="Next field"/>
   </ForgeThemeBoundary></ForgeThemeProvider>
  ));
  const trigger = host.querySelector('[aria-label="Choose multiple"]');
  const next = host.querySelector('[aria-label="Next field"]');
  const prior = host.querySelector('[aria-label="Prior field"]');
  await act(async () => { prior.focus(); trigger.click(); });
  await settleSelect();
  const filter = document.querySelector('.forge-multi-select-popover input:not([type=hidden])');
  expect(filter).toBeTruthy();
  if (method === 'outside') {
   await act(async () => {
    next.dispatchEvent(new MouseEvent('mousedown', {bubbles:true}));
    next.focus();
    next.click();
   });
  } else {
   await act(async () => filter.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', code:'Escape', keyCode:27, bubbles:true})));
  }
  await act(async () => new Promise(resolve => requestAnimationFrame(resolve)));
  await settleSelect();
  expect(document.querySelector('.forge-multi-select-popover')).toBeNull();
  expect(document.activeElement === (method === 'outside' ? next : prior)).toBe(true);
 } finally {
  await act(async () => root.unmount());
  host.remove();
 }
});

for (const widget of ['select','multiSelect']) {
 it(`${widget} shows decorative Skeleton options only while its existing request is pending`,async()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const Widget=getWidget(widget);
  const render=(status,options)=><ForgeThemeProvider themeId="sample-brand" componentSystem="shared"><ForgeThemeBoundary><Widget value={widget==='select'?'2':[]} options={options} optionsFetchStatus={status} filterable aria-label="Loading choices" popoverProps={{transitionDuration:0}}/></ForgeThemeBoundary></ForgeThemeProvider>;
  try {
   await act(async()=>root.render(render('loading',[])));
   await act(async()=>host.querySelector('[aria-label="Loading choices"]').click());await settleSelect();
   const menu=document.querySelector('[role="listbox"]');expect(menu).not.toBeNull();
   expect(menu.getAttribute('aria-busy')).toBe('true');
   expect(menu.querySelectorAll('.forge-select-loading-row[aria-hidden="true"]')).toHaveLength(3);
   expect(menu.querySelectorAll('.soft-skeleton-line')).toHaveLength(3);
   expect(menu.querySelector('[role="option"]')).toBeNull();
   expect(document.querySelector('[role="status"]').textContent).toBe('Loading options…');
   await act(async()=>root.render(render(undefined,scrollChoices(6))));await settleSelect();
   expect(document.querySelector('[role="listbox"]')).toBe(menu);
   expect(menu.hasAttribute('aria-busy')).toBe(false);
   expect(menu.querySelector('.soft-skeleton')).toBeNull();
   expect(menu.textContent).toContain('Choice 002');
   expect(document.querySelector('[role="status"]')).toBeNull();
   await act(async()=>root.render(render('error',[])));
   expect(menu.querySelector('.soft-skeleton')).toBeNull();
   expect(menu.textContent).toContain('Options could not be loaded');
   await act(async()=>root.render(render(undefined,[])));
   expect(menu.querySelector('.soft-skeleton')).toBeNull();
   expect(menu.textContent).not.toContain('Loading options');
  } finally {await act(async()=>root.unmount());host.remove();}
 });
 it(`${widget} keeps loaded options, scroll and search focus while another page loads`,async()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const Widget=getWidget(widget);
  const onScroll=vi.fn(),onChange=vi.fn();
  const getAnimations=Element.prototype.getAnimations,animate=Element.prototype.animate;
  Element.prototype.getAnimations=()=>[];Element.prototype.animate=()=>({});
  const render=(status,count)=><ForgeThemeProvider themeId="sample-brand" componentSystem="shared"><ForgeThemeBoundary><Widget value={widget==='select'?'2':[]} options={scrollChoices(count)} optionsFetchStatus={status} filterable aria-label="Loading choices" onChange={onChange} menuProps={{onScroll}} popoverProps={{transitionDuration:0}}/></ForgeThemeBoundary></ForgeThemeProvider>;
  try {
   await act(async()=>root.render(render(undefined,40)));
   await act(async()=>host.querySelector('[aria-label="Loading choices"]').click());await settleSelect();
   const menu=document.querySelector('[role="listbox"]'),search=document.querySelector('input[role="searchbox"],.bp6-multi-select-popover input');
   if(search)await act(async()=>search.focus());await settleSelect();const focused=document.activeElement;menuGeometry(menu);menu.scrollTop=1000;
   await act(async()=>root.render(render('loading',40)));
   expect(document.querySelector('[role="listbox"]')).toBe(menu);expect(menu.scrollTop).toBe(1000);expect(document.activeElement).toBe(focused);
   expect(menu.textContent).toContain('Choice 039');expect(menu.querySelector('.soft-skeleton')).toBeNull();
   const more=menu.nextElementSibling;expect(more.classList.contains('forge-select-loading-more')).toBe(true);
   expect(more.getAttribute('aria-hidden')).toBe('true');expect(more.querySelectorAll('.soft-skeleton-line')).toHaveLength(1);
   expect(menu.children).toHaveLength(40);
   await act(async()=>menu.dispatchEvent(new Event('scroll')));expect(onScroll).toHaveBeenCalledTimes(1);
   menuGeometry(menu);
   await act(async()=>root.render(render(undefined,60)));await settleSelect();
   expect(document.querySelector('[role="listbox"]')).toBe(menu);expect(menu.scrollTop).toBe(1000);expect(document.activeElement).toBe(focused);
   expect(document.querySelector('.forge-select-loading-more')).toBeNull();expect(menu.querySelector('.soft-skeleton')).toBeNull();expect(menu.textContent).toContain('Choice 059');expect(onChange).not.toHaveBeenCalled();
  } finally {await act(async()=>root.unmount());host.remove();Element.prototype.getAnimations=getAnimations;Element.prototype.animate=animate;}
 });
}
