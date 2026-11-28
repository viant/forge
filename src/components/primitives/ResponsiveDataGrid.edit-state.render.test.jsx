// Native shared editing fixture; no application data or persistence transport.
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it} from 'vitest';
import {Context} from '../../core/context/Context.jsx';
import ResponsiveDataGrid from './ResponsiveDataGrid.jsx';
import {ForgeThemeProvider} from '../ThemeBoundary.jsx';
import {tableEditSpecimenActions} from '../../demos/theme/tableEditSpecimen.js';
import '../../packs/blueprint/index.jsx';

const on=[{event:'onValue',handler:'example.editValue'},{event:'onProperties',handler:'example.editProperties'},{event:'onChange',handler:'example.edit'}];
const columns=[{id:'name',name:'Name'},{id:'contact',name:'Contact',type:'editableText',on,readOnlyWhen:{source:'row',field:'readOnly',equals:true}}];
const profiles=['design-system-2','baseline'].flatMap(id=>['light','dark'].map(mode=>[id,mode]));
it.each(profiles)('preserves the authored list-page editing contract across resize: %s / %s',async(themeId,mode)=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const previousObserver=globalThis.ResizeObserver,observers=[];
 globalThis.ResizeObserver=class{constructor(callback){this.callback=callback;observers.push(this);}observe(target){this.target=target;}unobserve(){}disconnect(){this.target=null;}};
 const metadata={dataSource:{records:{autoFetch:false,selectionMode:'none'},savedRecords:{autoFetch:false},pendingEdits:{autoFetch:false}},actions:{import:context=>({example:tableEditSpecimenActions(context,columns)})}};
 const owner=Context('responsive-native-'+themeId+'-'+mode,metadata,'records',{});owner.init();
 const context=owner.Context('records'),saved=owner.Context('savedRecords'),draft=owner.Context('pendingEdits'),row={id:1,name:'Example',contact:'Original'},rows=[row,{id:2,name:'Protected',contact:'Protected',readOnly:true}];
 saved.handlers.dataSource.setCollection(rows);context.handlers.dataSource.setCollection(rows);draft.handlers.dataSource.setFormData({values:{pending:{}}});
 const container={id:'records',dataSourceRef:'records',responsiveDataGrid:{identityColumns:['name'],breakpoints:{phone:{columns:['name'],rowLayout:'table',readOnlyCards:true},narrow:{columns:['name','contact'],rowLayout:'table'}}},table:{fillRemainingWidth:true,selectionEnabled:false,columns,targetOverrides:{'theme:design-system-2':{presentation:'list-page'}}}};
 const host=document.createElement('div');document.body.appendChild(host);const root=createRoot(host);
 const displayed=()=>[host.textContent,...host.querySelectorAll('input')].map(value=>typeof value==='string'?value:value.value).join(' ');
 try{
  await act(async()=>root.render(<ForgeThemeProvider themeId={themeId} mode={mode}><ResponsiveDataGrid container={container} context={context} isActive/></ForgeThemeProvider>));
  await act(async()=>context.lookupHandler('example.edit')({context,row,col:columns[1],event:{target:{value:'Unsaved value'}}}));
  for(const width of [900,390,1280]){
   await act(async()=>{for(const observer of observers)if(observer.target?.classList?.contains('forge-responsive-grid'))observer.callback([{target:observer.target,contentRect:{width,height:500}}]);});
   const marker=host.querySelector('td[data-col="contact"] [data-edit-state="pending"]');
   if(themeId==='baseline'&&width===390)expect(marker).toBeNull();
   else{expect(marker).not.toBeNull();expect(displayed()).toContain('Unsaved value');}
   expect(draft.signals.form.peek().pending[1].contact).toBe('Unsaved value');
   expect(host.querySelector('button[aria-label="Edit Contact 2"]')).toBeNull();
  }
  await act(async()=>context.lookupHandler('example.revertEdits')({context}));
  expect(host.querySelector('[data-edit-state="pending"]')).toBeNull();expect(displayed()).toContain('Original');
 }finally{await act(async()=>root.unmount());owner.dispose();host.remove();globalThis.ResizeObserver=previousObserver;}
});
