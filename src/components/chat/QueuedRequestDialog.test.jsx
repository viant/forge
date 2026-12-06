// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import QueuedRequestDialog from './QueuedRequestDialog.jsx';
import {editQueuedTurn} from '../chatQueueActions.js';
it('edits through the existing queue callback and keeps cancellation separate',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const turn={id:'queued-one',preview:'Sample'},service={editQueuedTurn:vi.fn()},cancel=vi.fn();
 function Example(){const [content,setContent]=React.useState('Sample');return <QueuedRequestDialog request={{turn,content}} onChange={setContent} onCancel={cancel} onSave={()=>editQueuedTurn({chatService:service,context:{},conversationID:'sample-chat',turn,promptFn:()=>content})}/>;}
 try{
  await act(async()=>root.render(<Example/>));expect(document.querySelector('[role=dialog]').classList.contains('forge-dialog')).toBe(true);
  const input=document.querySelector('textarea');await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,' Updated request ');input.dispatchEvent(new Event('input',{bubbles:true}));});
  const button=label=>[...document.querySelectorAll('button')].find(n=>n.textContent===label);
  await act(async()=>button('Save changes').click());expect(service.editQueuedTurn).toHaveBeenCalledExactlyOnceWith({context:{},conversationID:'sample-chat',turnID:'queued-one',content:'Updated request'});
  await act(async()=>button('Cancel').click());expect(cancel).toHaveBeenCalledOnce();expect(service.editQueuedTurn).toHaveBeenCalledOnce();
 }finally{await act(async()=>root.unmount());host.remove();}
});
