import StudioIcon from '../Icon.jsx';
import React from 'react';
import {Button} from '@blueprintjs/core';
import SharedButton from '../Button.jsx';
import {resolveSelector} from '../../utils/selector.js';
import {hasContainerClass} from '../containerClasses.js';
import {evaluatePlainVisibleWhen} from '../visibleWhen.js';
import {usePredicateSignals} from './usePredicateSignals.js';
import RecordDetailsPopover from './RecordDetailsPopover.jsx';
import './GroupedSelection.css';

const dragType = 'application/x-forge-grouped-selection';
const display = value => Array.isArray(value) ? value.join(' / ') : String(value ?? '');
const same = (left,right) => left === right;
const moveKey = ({sectionId,groupId,itemId}) => JSON.stringify([sectionId,groupId,itemId]);

// Controlled grouped editing. The owning action applies domain rules and writes
// the model; this primitive emits identities and never persists records itself.
export default function GroupedSelection({container,context}) {
  const compact=hasContainerClass(container,'forge-compact-selection');
  const root=React.useRef(null);
  const restoreFocus=React.useRef(null);
  const [picked,setPicked]=React.useState(null);
  const instructions=React.useId();
  const spec=container.groupedSelection||{},ref=spec.dataSourceRef||container.dataSourceRef;
  const scoped=!ref||context.identity?.dataSourceRef===ref?context:context.Context?.(ref);
  usePredicateSignals(scoped);
  const owner=React.useId();
  const form=spec.scope==='windowForm'?scoped?.signals?.windowForm?.value:scoped?.signals?.form?.value||scoped?.handlers?.dataSource?.getFormData?.();
  const model=resolveSelector(form||{},spec.field)||{};
  const handler=spec.onAction&&scoped?.lookupHandler?.(spec.onAction);
  const readonly=()=>spec.readOnly===true||!!(spec.readOnlyWhen&&evaluatePlainVisibleWhen(spec.readOnlyWhen,scoped));
  const disabled=readonly()||typeof handler!=='function';
  const groupID=group=>resolveSelector(group,spec.groupIdentityField||'id');
  const itemID=item=>resolveSelector(item,spec.itemIdentityField||'id');
  const itemLabel=item=>display(resolveSelector(item,spec.itemLabelField||'name'))||display(itemID(item));
  const items=group=>resolveSelector(group,spec.itemsField||'items')||[];
  const sections=(spec.sections||[]).map(section=>({...section,groups:resolveSelector(model,section.groupsField||section.id)||[]}));
  const active=resolveSelector(model,spec.activeGroupField||'activeGroup');
  const groupTargets=sections.flatMap(section=>section.groups
    .filter(group=>groupID(group)!=null&&!resolveSelector(group,spec.collapsedField||'collapsed'))
    .map(group=>({section:section.id,id:groupID(group),group})));
  React.useLayoutEffect(()=>{
    const pending=restoreFocus.current;
    if(!pending)return;
    const document=root.current?.ownerDocument;
    if(disabled||!document||(!same(document.activeElement,pending.origin)&&
       (pending.origin.isConnected||document.activeElement!==document.body))){
      restoreFocus.current=null;
      return;
    }
    const grips=Array.from(root.current.querySelectorAll('[data-move-key]'));
    const target=grips.find(button=>button.dataset.moveKey===pending.targetKey);
    if(!target||target.closest('[hidden]'))return;
    if(pending.sourceKey===pending.targetKey){
      const row=target.closest('[data-item-id]');
      if(Array.from(row.parentElement.children).indexOf(row)!==pending.index)return;
    }else if(grips.some(button=>button.dataset.moveKey===pending.sourceKey)){
      return;
    }
    restoreFocus.current=null;
    target.focus();
  },[model,disabled]);
  React.useEffect(()=>{if(disabled)setPicked(null);},[disabled]);
  const invoke=(operation,payload,mutates=true)=>{
    if(typeof handler!=='function'||(mutates&&readonly()))return false;
    return handler({context:scoped,operation,...payload});
  };
  const move=(selection,toSectionId,toGroupId,index,origin)=>{
    const source=sections.find(section=>section.id===selection.sectionId)?.groups.find(group=>same(groupID(group),selection.groupId));
    if(disabled||!source||!items(source).some(item=>same(itemID(item),selection.itemId)))return false;
    const pending=origin?{origin,index,sourceKey:moveKey(selection),
      targetKey:moveKey({sectionId:toSectionId,groupId:toGroupId,itemId:selection.itemId})}:null;
    restoreFocus.current=pending;
    const clear=()=>{if(restoreFocus.current===pending)restoreFocus.current=null;};
    const result=invoke('moveItem',{...selection,toSectionId,toGroupId,index});
    if(result===false)clear();
    else if(result?.then)result.then(value=>{if(value===false)clear();},clear);
    return result;
  };
  const chooseDestination=(sectionId,groupId,index,origin)=>{
    if(!picked)return;
    move(picked,sectionId,groupId,index,origin);
    setPicked(null);
  };
  const selectGrip=(selection,name,index,origin)=>{
    if(!picked){setPicked({...selection,name});return;}
    if(moveKey(picked)===moveKey(selection)){setPicked(null);return;}
    chooseDestination(selection.sectionId,selection.groupId,index,origin);
  };
  const startDrag=(event,selection)=>{
    if(disabled||readonly()||!event.dataTransfer){event.preventDefault();return;}
    setPicked(null);
    event.dataTransfer.setData(dragType,JSON.stringify({owner,...selection}));
    event.dataTransfer.effectAllowed='move';
  };
  const keyboardMove=(event,selection,index,count)=>{
    if(disabled||(event.key!=='ArrowUp'&&event.key!=='ArrowDown'))return;
    event.preventDefault();
    const step=event.key==='ArrowUp'?-1:1;
    const groupIndex=groupTargets.findIndex(target=>target.section===selection.sectionId&&same(target.id,selection.groupId));
    const target=groupTargets[event.altKey?groupIndex+step:groupIndex];
    const position=event.altKey&&target?items(target.group).length:index+step;
    if(!target||(!event.altKey&&(position<0||position>=count)))return;
    setPicked(null);
    move(selection,target.section,target.id,position,event.currentTarget);
  };
  const drop=(event,toSectionId,toGroupId,index)=>{
    event.preventDefault();event.stopPropagation();
    if(disabled||toGroupId===null||toGroupId===undefined)return;
    let dragged;try{dragged=JSON.parse(event.dataTransfer.getData(dragType));}catch{return;}
    if(dragged?.owner!==owner)return;
    move({sectionId:dragged.sectionId,groupId:dragged.groupId,itemId:dragged.itemId},toSectionId,toGroupId,index);
  };
  const batchLabel=section=>section.groups.every(group=>resolveSelector(group,spec.collapsedField||'collapsed'))?'Expand all':'Collapse all';
  return <div ref={root} className={compact?'forge-grouped-selection forge-grouped-selection--compact':'forge-grouped-selection'} data-forge-primitive="groupedSelection"
    onKeyDown={event=>{if(picked&&event.key==='Escape'){event.preventDefault();event.stopPropagation();setPicked(null);}}}>
    {compact&&<span className="forge-grouped-selection__sr-only" id={instructions}>Drag to reorder or activate this grip, then choose another grip or group. Up and Down reorder. Alt with Up or Down moves between expanded groups.</span>}
    {picked&&<p className="forge-grouped-selection__move-status" role="status">Choose where to place {picked.name}. Select its grip again to cancel.</p>}
    {sections.map(section=><section key={section.id} className="forge-grouped-selection__section" aria-label={section.label||section.id}>
      <header className="forge-grouped-selection__section-header">
        <div className="forge-grouped-selection__section-title">
          <h3>{section.label||section.id}</h3>
          {compact&&section.groups.length>1&&<SharedButton variant="link" size="compact" disabled={!handler}
            aria-label={`${batchLabel(section)} groups in ${section.label||section.id}`}
            onClick={()=>invoke('toggleSection',{sectionId:section.id},false)}>{batchLabel(section)}</SharedButton>}
        </div>
        {compact?<SharedButton variant="link" size="compact" disabled={disabled} aria-label={`Add group to ${section.label||section.id}`} onClick={()=>invoke('addGroup',{sectionId:section.id})}>{section.addLabel||spec.addGroupLabel||'Add group'}</SharedButton>
          :<Button small minimal icon={<StudioIcon name="add" className="bp6-icon"/>} disabled={disabled} aria-label={`Add group to ${section.label||section.id}`} onClick={()=>invoke('addGroup',{sectionId:section.id})}>{section.addLabel||spec.addGroupLabel||'Add group'}</Button>}
      </header>
      {section.groups.map((group,groupIndex)=>{
        const id=groupID(group),label=display(resolveSelector(group,spec.groupLabelField||'label'))||`Group ${groupIndex+1}`;
        const collapsed=!!resolveSelector(group,spec.collapsedField||'collapsed');
        const selected=active?.section===section.id&&same(active?.id,id);
        const rows=items(group),valid=id!==null&&id!==undefined;
        return <article key={String(id??groupIndex)} className={`forge-grouped-selection__group${selected?' is-active':''}`} aria-label={`${section.label||section.id} ${label}`}
          onDragOver={event=>{if(!disabled)event.preventDefault();}} onDrop={event=>drop(event,section.id,id,rows.length)}>
          <header className="forge-grouped-selection__group-header">
            <button type="button" className="forge-grouped-selection__activate" aria-pressed={selected} disabled={!valid||typeof handler!=='function'} onClick={event=>picked?chooseDestination(section.id,id,rows.length,event.currentTarget):invoke('activateGroup',{sectionId:section.id,groupId:id},false)}>{label}</button>
            {!compact&&<span className="forge-grouped-selection__count">{rows.length}</span>}
            {compact&&spec.allowRemoveGroups!==false&&<SharedButton variant="ghost" size="compact" icon="lucide:trash-2" hideLabel aria-label={`Remove ${label}`} disabled={disabled||!valid} onClick={()=>invoke('removeGroup',{sectionId:section.id,groupId:id})}/>}
            {compact?<SharedButton variant="ghost" size="compact" icon={collapsed?'lucide:chevron-down':'lucide:chevron-up'} hideLabel aria-label={`${collapsed?'Expand':'Collapse'} ${label}`} aria-expanded={!collapsed} disabled={!valid||!handler} onClick={()=>invoke('collapseGroup',{sectionId:section.id,groupId:id,collapsed:!collapsed},false)}/>
              :<Button small minimal icon={<StudioIcon name={collapsed?'chevron-down':'chevron-up'} className="bp6-icon"/>} aria-label={`${collapsed?'Expand':'Collapse'} ${label}`} aria-expanded={!collapsed} disabled={!valid||!handler} onClick={()=>invoke('collapseGroup',{sectionId:section.id,groupId:id,collapsed:!collapsed},false)}/>}
            {!compact&&spec.allowRemoveGroups!==false&&<Button small minimal icon={<StudioIcon name="cross" className="bp6-icon"/>} aria-label={`Remove ${label}`} disabled={disabled||!valid} onClick={()=>invoke('removeGroup',{sectionId:section.id,groupId:id})}/>}
          </header>
          <div className="forge-grouped-selection__items" hidden={collapsed}>
            {!rows.length?<p className="forge-grouped-selection__empty">{spec.emptyMessage||'Select items to add to this group.'}</p>:null}
            {rows.map((item,index)=>{
              const key=itemID(item),name=itemLabel(item),validItem=key!==null&&key!==undefined;
              const description=spec.itemDescriptionField?display(resolveSelector(item,spec.itemDescriptionField)):'';
              const selection={sectionId:section.id,groupId:id,itemId:key};
              const canMove=!disabled&&valid&&validItem;
              const details=(spec.detailFields||[]).length
                ? <RecordDetailsPopover showClose={!compact} context={scoped} record={item} identity={key} label={name}
                    trigger={compact?<StudioIcon name="lucide:info" size={12}/>:undefined} fields={spec.detailFields}
                    path={resolveSelector(item,spec.detailPathField||'detailPath')||[]}
                    onPath={(pathValue,pathIndex)=>invoke('activatePath',{...selection,pathValue,pathIndex},false)}/>
                : null;
              return <div key={String(key??index)} className="forge-grouped-selection__item" draggable={!compact&&canMove} data-item-id={key}
                onDragStart={compact?undefined:event=>{if(canMove)startDrag(event,selection);else event.preventDefault();}}
                onDragOver={event=>{if(!disabled)event.preventDefault();}} onDrop={event=>drop(event,section.id,id,index)}>
                {compact&&canMove&&<SharedButton className="forge-grouped-selection__grip" variant="ghost" size="compact" icon="lucide:grip-vertical" hideLabel draggable
                  aria-label={`Move ${name}`} aria-describedby={instructions}
                  aria-pressed={!!picked&&moveKey(picked)===moveKey(selection)} data-move-key={moveKey(selection)}
                  onClick={event=>selectGrip(selection,name,index,event.currentTarget)}
                  onDragStart={event=>startDrag(event,selection)} onKeyDown={event=>keyboardMove(event,selection,index,rows.length)}/>}
                <div className="forge-grouped-selection__item-content">
                  <div className="forge-grouped-selection__item-title"><span className="forge-grouped-selection__item-label">{name}</span>{compact&&details}</div>
                  {description?<span className="forge-grouped-selection__description">{description}</span>:null}
                </div>
                <div className="forge-grouped-selection__item-actions">
                  {!compact&&<>{details}
                  <label className="forge-grouped-selection__move-label"><span className="forge-grouped-selection__sr-only">Move {name} to group</span>
                    <select aria-label={`Move ${name} to group`} value={JSON.stringify([section.id,id])} disabled={disabled||!valid||!validItem} onChange={event=>{
                      const [toSectionId,toGroupId]=JSON.parse(event.currentTarget.value);
                      const target=sections.find(entry=>entry.id===toSectionId)?.groups.find(entry=>same(groupID(entry),toGroupId));
                      if(target)invoke('moveItem',{sectionId:section.id,groupId:id,itemId:key,toSectionId,toGroupId,index:items(target).length});
                    }}>{sections.flatMap(targetSection=>targetSection.groups.map((target,targetIndex)=><option key={JSON.stringify([targetSection.id,groupID(target)])} value={JSON.stringify([targetSection.id,groupID(target)])}>{targetSection.label||targetSection.id} — {display(resolveSelector(target,spec.groupLabelField||'label'))||`Group ${targetIndex+1}`}</option>))}</select>
                  </label>
                  <Button small minimal icon={<StudioIcon name={"arrow-up"} className="bp6-icon"/>} aria-label={`Move ${name} up`} disabled={disabled||!valid||!validItem||index===0} onClick={()=>invoke('moveItem',{sectionId:section.id,groupId:id,itemId:key,toSectionId:section.id,toGroupId:id,index:index-1})}/>
                  <Button small minimal icon={<StudioIcon name={"arrow-down"} className="bp6-icon"/>} aria-label={`Move ${name} down`} disabled={disabled||!valid||!validItem||index===rows.length-1} onClick={()=>invoke('moveItem',{sectionId:section.id,groupId:id,itemId:key,toSectionId:section.id,toGroupId:id,index:index+1})}/>
                  </>}
                  <Button small minimal icon={<StudioIcon name={"cross"} className="bp6-icon"/>} aria-label={`Remove ${name}`} disabled={disabled||!valid||!validItem} onClick={()=>invoke('removeItem',{sectionId:section.id,groupId:id,itemId:key})}/>
                </div>
              </div>;
            })}
          </div>
        </article>;
      })}
    </section>)}
  </div>;
}
