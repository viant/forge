import StudioIcon from '../Icon.jsx';
import React from 'react';
import {Button} from '@blueprintjs/core';
import SharedButton from '../Button.jsx';
import {getWidget} from '../../runtime/widgetRegistry.jsx';
import {evaluatePlainVisibleWhen} from '../visibleWhen.js';
import {assertSafeAssignmentPath} from '../../utils/selector.js';
import {isPersistedCollectionIdentity} from '../../utils/collectionIdentity.js';
import {schemaFormAttributes, SCHEMA_FORM_FIELD_TRACKS_APPEARANCE} from '../../widgets/schemaFormLayout.js';
import '../../widgets/SchemaBasedForm.css';
import {registerControlActions,invalidateControlActionState,isLiveControlVisible,validateWidgetControlValue} from '../../core/ui/controlActions.js';

const fieldTracks = schemaFormAttributes({appearance: SCHEMA_FORM_FIELD_TRACKS_APPEARANCE});
const selectTrack = {'data-forge-widget': 'select', fill: true};

// Inline editing remains owned by the form; registered operations share these
// exact field/add/remove callbacks and never submit a replacement array directly.
export default function ArrayFields({value, onChange, fields=[], newRow={}, minRows=0, maxRows,
    addLabel='Add row', removeLabel='Remove row', rowLabel='Row', rowKey='id',
    rowReadOnlyWhen, removeWhen, deleteMarker, readOnly=false, disabled=false, timezone, wrapFields=false,
    context={}, item={}, className=''}) {
    const rows=Array.isArray(value)?value:[];
    if (deleteMarker) assertSafeAssignmentPath(deleteMarker);
    const liveRows=rows.flatMap((row, index)=>deleteMarker&&row?.[deleteMarker]===true?[]:[{row,index}]);
    const locked=readOnly||disabled||typeof onChange!=='function';
    const root=React.useRef(null),fieldNodes=React.useRef(new Map()),current=React.useRef(new Map());
    const baseId=item.id || 'arrayFields';
    const rowLocked=row=>locked||(!!rowReadOnlyWhen&&evaluatePlainVisibleWhen(rowReadOnlyWhen,context,row));
    const emit=(next,strict=false)=>(strict && onChange?.operate ? onChange.operate : onChange)?.(next);
    const changeField=(index,field,next,strict=false)=>{
        const row=rows[index];
        if(!row || deleteMarker&&row[deleteMarker]===true || rowLocked(row) || field.readOnlyWhen&&evaluatePlainVisibleWhen(field.readOnlyWhen,context,row))return false;
        const write=field.writeHandler?context.lookupHandler?.(field.writeHandler):null;
        const changed=write?write({value:next,row,field,context}):next;
        return emit(rows.map((entry,i)=>i===index?{...entry,[field.field]:changed}:entry),strict);
    };
    const addDisabled = locked || (maxRows != null && liveRows.length >= maxRows);
    const add=(strict=false)=>addDisabled?false:emit([...rows,structuredClone(newRow)],strict);
    const canRemoveRow=row=>!locked&&liveRows.length>minRows&&(!removeWhen||evaluatePlainVisibleWhen(removeWhen,context,row));
    const remove=(index,strict=false)=>{
        const row=rows[index];
        if (deleteMarker&&row?.[deleteMarker]===true || !canRemoveRow(row)) return false;
        const next=deleteMarker&&isPersistedCollectionIdentity(row?.[rowKey])
            ? rows.map((entry,i)=>i===index?{...entry,[deleteMarker]:true}:entry)
            : rows.filter((_,i)=>i!==index);
        return emit(next,strict);
    };
    const records=new Map();
    const rendered=liveRows.map(({row,index},ordinal)=>{
        const identity=row?.[rowKey]!==undefined && row?.[rowKey]!==0?String(row[rowKey]):`draft-${index}`;
        const controls=fields.map(field=>{
            const id=`${baseId}:${identity}:${field.field}`,Control=getWidget(field.type||'text');
            const read=field.readHandler?context.lookupHandler?.(field.readHandler):null;
            const boundValue=read?read({value:row?.[field.field],row,field,context}):row?.[field.field];
            const fieldLocked=rowLocked(row)||(!!field.readOnlyWhen&&evaluatePlainVisibleWhen(field.readOnlyWhen,context,row));
            const focus=()=>{const el=fieldNodes.current.get(id)?.querySelector?.('input,textarea,select,button');el?.focus?.();return !!el&&document.activeElement===el;};
            const passive={visible:()=>isLiveControlVisible(fieldNodes.current.get(id)),disabled:fieldLocked,readOnly:fieldLocked,value:boundValue,
                constraints:field.properties || {},sensitive:field.sensitive===true||/password/i.test(field.type||''),
                actions:{setValue:({value})=>changeField(index,field,value,true),focus}};
            records.set(id,{meta:{windowId:context?.identity?.windowId,dataSourceRef:context?.identity?.dataSourceRef,controlId:id,type:field.type||'text',dataField:field.field},
                read:()=>({...passive,visible:passive.visible()}),
                invoke:()=>({...passive,visible:passive.visible(),disabled:rowLocked(row)||field.readOnlyWhen&&evaluatePlainVisibleWhen(field.readOnlyWhen,context,row),readOnly:rowLocked(row)||field.readOnlyWhen&&evaluatePlainVisibleWhen(field.readOnlyWhen,context,row),
                    validate:next=>validateWidgetControlValue(next,{item:{type:field.type||'text'},props:field.properties || {}})})});
            return {field,id,Control,boundValue,fieldLocked,change:next=>changeField(index,field,next)};
        });
        const removeId=`${baseId}:${identity}:remove`,canRemove=canRemoveRow(row);
        records.set(removeId,{meta:{windowId:context?.identity?.windowId,dataSourceRef:context?.identity?.dataSourceRef,controlId:removeId,type:'button'},
            read:()=>({visible:canRemove&&isLiveControlVisible(root.current),disabled:!canRemove,readOnly:false,actions:{click:()=>remove(index,true)}})});
        return {row,index,ordinal,identity,controls,canRemove};
    });
    const addId=`${baseId}:add`;
    records.set(addId,{meta:{windowId:context?.identity?.windowId,dataSourceRef:context?.identity?.dataSourceRef,controlId:addId,type:'button'},
        read:()=>({visible:!locked&&isLiveControlVisible(root.current),disabled:addDisabled,readOnly:locked,actions:{click:()=>add(true)}})});
    current.current=records;
    const keys=[...records.keys()].join('|');
    React.useEffect(()=>{
        if(!context?.identity?.windowId)return;
        const cleanups=[...current.current.entries()].map(([id,record])=>registerControlActions(record.meta,()=>{
            const entry=current.current.get(id);return entry?.invoke?.() || entry?.read?.() || {visible:false,actions:{}};
        },()=>current.current.get(id)?.read?.() || {visible:false,actions:{}}));
        return ()=>cleanups.forEach(cleanup=>cleanup());
    },[context?.identity?.windowId,context?.identity?.dataSourceRef,keys]);
    React.useEffect(()=>{if(context?.identity?.windowId)invalidateControlActionState(context.identity.windowId);},[context?.identity?.windowId,locked,addDisabled]);
    const RowButton = wrapFields ? SharedButton : Button;
    return <div ref={root} className={`forge-array-fields ${className}`} data-forge-primitive="arrayFields" {...(wrapFields && fieldTracks)}>
        <div className="forge-array-fields__rows" data-forge-part={wrapFields ? 'control' : undefined}>
            {rendered.map(({row,index,ordinal,identity,controls,canRemove})=><div className="forge-array-fields__row" data-wrap-fields={wrapFields || undefined} key={row?.[rowKey]??`draft-${index}`}>
                <span className="forge-array-fields__number" aria-label={`${rowLabel} ${ordinal+1}`}>{ordinal+1}</span>
                {controls.map(({field,id,Control,boundValue,fieldLocked,change})=><div className="forge-array-fields__field" key={field.field} ref={node=>{if(node)fieldNodes.current.set(id,node);else fieldNodes.current.delete(id);}}>
                    <label>{field.label||field.field}</label>
                    <Control {...(wrapFields && field.type === 'select' && selectTrack)} {...field.properties} value={boundValue??null}
                        aria-label={`${field.label||field.field} ${ordinal+1}`} inputProps={{...field.properties?.inputProps,'aria-label':`${field.label||field.field} ${ordinal+1}`}} timezone={timezone}
                        readOnly={fieldLocked} disabled={fieldLocked} onChange={change} onValueChange={change}/>
                </div>)}
                {canRemove&&<RowButton className="forge-array-fields__remove" aria-label={`${removeLabel} ${ordinal+1}`} onClick={()=>remove(index)}
                    {...(wrapFields ? {variant:'ghost', icon:'lucide:x', hideLabel:true} : {minimal:true, icon:<StudioIcon name="cross" className="bp6-icon"/>})}/>}
            </div>)}
        </div>
        {!locked&&<RowButton className="forge-array-fields__add" disabled={addDisabled} onClick={()=>add()}
            {...(wrapFields ? {variant:'ghost', icon:'lucide:plus'} : {minimal:true, icon:<StudioIcon name="add" className="bp6-icon"/>})}>{addLabel}</RowButton>}
    </div>;
}
