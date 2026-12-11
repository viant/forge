// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {it,expect,vi} from 'vitest';
import SearchableDropdown from './SearchableDropdown.jsx';
import {TextInput} from '../packs/blueprint/index.jsx';
import {ForgeThemeProvider} from './ThemeBoundary.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT=true;
HTMLElement.prototype.scrollIntoView ||= function(){};
async function mount(content){const host=document.createElement('div');document.body.append(host);const root=createRoot(host);await act(async()=>root.render(content));return{host,close:async()=>{await act(async()=>root.unmount());host.remove();}};}
async function click(node){expect(node).toBeTruthy();await act(async()=>node.dispatchEvent(new MouseEvent('click',{bubbles:true})));}
it.each([['baseline','light'],['design-system-2','dark'],['example-theme','dark']])('retains absent and custom option icons in %s %s',async(themeId,mode)=>{
 const changed=vi.fn();
 const items=[{value:'none',label:'No icon option'},{value:'custom',label:'Custom icon option',icon:<span aria-hidden="true" data-testid="native-custom-icon">M</span>}];
 const fixture=await mount(<ForgeThemeProvider themeId={themeId} mode={mode} componentSystem="shared"><SearchableDropdown inline label="Choose item" items={items} onChange={changed}/></ForgeThemeProvider>);
 try{
  await click([...fixture.host.querySelectorAll('button')].find(node=>node.textContent.includes('Choose item')));
  const option=label=>[...document.querySelectorAll('[role="option"]')].find(node=>node.textContent.includes(label));
  await vi.waitFor(()=>expect(option('No icon option')).toBeTruthy());
  expect(option('No icon option').querySelector('.bp6-menu-item-icon')).toBeNull();
  const custom=option('Custom icon option');expect(custom.querySelector('[data-testid="native-custom-icon"]')).toBeTruthy();
  await click(custom.querySelector('[data-testid="native-custom-icon"]'));await vi.waitFor(()=>expect(changed).toHaveBeenCalledTimes(1));expect(changed.mock.calls[0][0]).toBe(items[1]);
 }finally{await fixture.close();}
});
it('retains native left adornments and custom input icons without conflicting props',async()=>{
 const warning=vi.spyOn(console,'warn').mockImplementation(()=>{}),error=vi.spyOn(console,'error').mockImplementation(()=>{});let fixture;
 try{
  fixture=await mount(<><TextInput aria-label="Prefixed field" value="Value" leftElement={<span data-testid="native-prefix">Prefix</span>}/><TextInput aria-label="Custom icon field" value="Value" leftIcon={<span data-testid="native-field-icon">M</span>}/></>);
  expect(fixture.host.querySelector('[data-testid="native-prefix"]')).toBeTruthy();expect(fixture.host.querySelector('[data-testid="native-field-icon"]')).toBeTruthy();
  expect(fixture.host.querySelector('svg.forge-icon')).toBeNull();
  const messages=[...warning.mock.calls,...error.mock.calls].flat().join(' ');expect(messages).not.toContain('mutually exclusive');
 }finally{if(fixture)await fixture.close();warning.mockRestore();error.mockRestore();}
});
