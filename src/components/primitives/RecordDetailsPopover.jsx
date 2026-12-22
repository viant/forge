import StudioIcon from '../Icon.jsx';
import Popover from '../Popover.jsx';
import React from 'react';
import {Button} from '@blueprintjs/core';
import {resolveSelector} from '../../utils/selector.js';
import {formatDisplayValue} from '../../utils/formatValue.js';
import './RecordDetailsPopover.css';

const activeByOwner=new WeakMap();
export const pathLabel=entry=>typeof entry==='object'&&entry!==null?String(entry.label??''):String(entry??'');
export const pathValue=(entry,index)=>typeof entry==='object'&&entry!==null&&Object.hasOwn(entry,'value')?entry.value:index;
export default function RecordDetailsPopover({context,record,identity,label,trigger,fields=[],path=[],onPath,disabled=false,showClose=true}) {
  const triggerRef=React.useRef(null),owner=React.useRef({}),timer=React.useRef(null),content=React.useRef(null),focusRequested=React.useRef(false),restoringFocus=React.useRef(false);
  const key=context?.signals?.windowForm||context?.signals?.form||context||owner.current;
  const [open,setOpen]=React.useState(false);
  const pathItems=Array.isArray(path)?path:[];
  const cancel=()=>{if(timer.current!==null)clearTimeout(timer.current);timer.current=null;};
  const close=()=>{cancel();setOpen(false);if(activeByOwner.get(key)?.owner===owner.current)activeByOwner.delete(key);};
  const show=()=>{if(disabled)return;cancel();const previous=activeByOwner.get(key);if(previous&&previous.owner!==owner.current)previous.close();activeByOwner.set(key,{owner:owner.current,close});setOpen(true);};
  const leave=event=>{if(event.pointerType==='mouse'){cancel();timer.current=setTimeout(close,500);}};
  React.useEffect(()=>{close();return()=>{cancel();if(activeByOwner.get(key)?.owner===owner.current)activeByOwner.delete(key);};},[key,identity]);
  React.useEffect(()=>{if(disabled)close();},[disabled]);
  const moveFocus=node=>(node?.querySelector('button:not(:disabled)')||node)?.focus();
  const focusContent=()=>{focusRequested.current=!content.current;moveFocus(content.current);};
  const dismissFromKeyboard=()=>{
    close();
    if(showClose)return;
    restoringFocus.current=true;
    triggerRef.current?.focus();
    restoringFocus.current=false;
  };
  return <Popover popupKind="dialog" isOpen={open} onInteraction={next=>next?show():close()} placement="right" autoFocus={false} minimal
    enforceFocus={showClose?undefined:false} shouldReturnFocusOnClose={showClose}
    popoverClassName="forge-record-details-popover"
    content={<div ref={node=>{content.current=node;if(node&&focusRequested.current){focusRequested.current=false;moveFocus(node);}}} className="forge-record-details" tabIndex={showClose?undefined:-1} role="dialog" aria-hidden={!open} aria-label={`Details for ${label}`} onPointerEnter={cancel} onPointerLeave={leave} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dismissFromKeyboard();}}}>
      <header><strong>{label}</strong>{showClose?<Button small minimal icon={<StudioIcon name={"cross"} className="bp6-icon"/>} aria-label={`Close details for ${label}`} onClick={close}/>:null}</header>
      {pathItems.length?<nav aria-label={`Path for ${label}`} className="forge-record-details__path">{pathItems.map((entry,index)=><React.Fragment key={index}>{index?<span aria-hidden="true"> / </span>:null}{entry?.current||!onPath?<span>{pathLabel(entry)}</span>:<button type="button" disabled={!!entry?.disabled} onClick={()=>{close();onPath(pathValue(entry,index),index);}}>{pathLabel(entry)}</button>}</React.Fragment>)}</nav>:null}
      <dl>{fields.map(field=>{const value=resolveSelector(record,field.field);return <React.Fragment key={field.field}><dt>{field.label||field.field}</dt><dd>{value==null?(field.emptyText??'--'):formatDisplayValue(value,field.format||'text',undefined,{currency:field.currency})}</dd></React.Fragment>;})}</dl>
    </div>}>
    <button ref={triggerRef} type="button" className="forge-record-details-trigger" disabled={disabled} aria-label={`Details for ${label}`} aria-expanded={open}
      onPointerEnter={event=>{if(event.pointerType==='mouse')show();}} onPointerLeave={leave} onFocus={()=>{if(!restoringFocus.current)show();}}
      onBlur={event=>{if(!content.current?.contains(event.relatedTarget))close();}}
      onClick={event=>{event.stopPropagation();show();if(event.detail===0)focusContent();}}
      onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}else if(['Enter',' ','ArrowDown'].includes(event.key)){event.stopPropagation();if(event.key==='ArrowDown'){event.preventDefault();show();focusContent();}}}}>{trigger??'ⓘ'}</button>
  </Popover>;
}
