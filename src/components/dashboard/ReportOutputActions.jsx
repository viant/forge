import React,{useState} from "react";
import {Callout, Menu, MenuItem, Tooltip} from "@blueprintjs/core";
import Icon from '../Icon.jsx';
import Typography from '../Typography.jsx';
import SoftSkeleton from '../SoftSkeleton.jsx';
import RegisteredPopover from '../RegisteredPopover.jsx';
import {anchoredPopoverProps,menuTriggerMinWidthModifier} from '../anchoredPopoverProps.js';
import Button from '../Button.jsx';
import SelectControl from '../SelectControl.jsx';
import './ReportOutputActions.css';
import NativeControlTarget from '../../runtime/NativeControlTarget.jsx';
import {buildRuntimeSections} from './reportSections.js';

// Keep authored table identities intact. Section labels disambiguate tables
// with the same caption without hiding exportable tables from other tabs.
export function reportExportTableOptions(tableBlocks = [], reportSpec) {
    const sections = buildRuntimeSections(reportSpec?.blocks || []);
    const owners = new Map();
    if (sections.length > 1) {
        for (const section of sections) {
            const label = section.navigationLabel || section.title;
            for (const block of section.items) {
                const names = owners.get(block.id) || [];
                if (!names.includes(label)) names.push(label);
                owners.set(block.id, names);
            }
        }
    }
    return tableBlocks.map(item => {
        const title = item.title || item.id;
        const section = owners.get(item.id)?.join(', ');
        return {value:item.id, label:section ? `${section} — ${title}` : title};
    });
}

// Shared by stored-resource viewers and workspace/authoring preview adapters.
export default function ReportOutputActions({scopeKey,output,disabled=false,tableBlocks,reportSpec,cancelable=false,workbookExport=false,context,toolbarEnd}) {
    const [table,setTable]=useState(null);
    const selected=tableBlocks?.length===1?tableBlocks[0].id:table?.scopeKey===scopeKey&&tableBlocks?.some(item=>item.id===table.id)?table.id:'';
    const blocked=disabled||!!output.busy;
    const preparingPrint=output.busy==='print';
    const previewActive=preparingPrint||!!output.printModel;
    const printBlocked=disabled||!!output.busy&&!preparingPrint;
    const togglePrint=()=>preparingPrint?output.cancelOutput():output.previewPrint();
    const printLabel=previewActive?'Close Print Preview':'Print Preview';
    const tableUnavailable=Array.isArray(tableBlocks)&&!selected;
    const exportOptionProps = anchoredPopoverProps({placement:'right-start',popoverClassName:'forge-dropdown-menu',modifiersCustom:[menuTriggerMinWidthModifier]});
    exportOptionProps.modifiers.flip.options = {...exportOptionProps.modifiers.flip.options,
        altAxis:false,fallbackPlacements:['left-start','bottom-start','top-start']};
    return <div className="forge-report-output" aria-label="Report output">
        <div className="forge-report-output__controls">
            {tableBlocks?.length>0&&<NativeControlTarget context={context} controlId="report-output:table" item={{type:'select'}} value={selected} options={reportExportTableOptions(tableBlocks,reportSpec)} disabled={blocked} actions={{setValue:({value})=>setTable({scopeKey,id:value})}}><SelectControl wrapperClassName="forge-report-output__table" aria-label="Export table" value={selected} disabled={blocked} onChange={event=>setTable({scopeKey,id:event.target.value})}><option value="">Select table</option>{reportExportTableOptions(tableBlocks,reportSpec).map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</SelectControl></NativeControlTarget>}
            <RegisteredPopover context={context} item={{id:'report-output:actions',type:'menu',label:'Actions'}} disabled={blocked} placement="bottom-start" renderContent={close=><Menu aria-label="Report actions">
                <MenuItem className="forge-toolbar-export-submenu" text="Export" labelElement={<Icon name="lucide:chevron-right"/>}
                    popoverProps={{...exportOptionProps,usePortal:false,enforceFocus:false,autoFocus:false,hoverCloseDelay:300,
                        targetProps:{role:'menuitem',tabIndex:0}}} submenuProps={{'aria-label':'Export formats'}}>
                    {['pdf','csv','xlsx'].map(format=>{const needsTable=format==='csv'||format==='xlsx'&&!workbookExport;
                        const exportDisabled=blocked||(needsTable&&tableUnavailable);
                        const exportReport=()=>{close();return output.exportReport(format,needsTable?selected||undefined:undefined);};
                        return <NativeControlTarget key={format} context={context} controlId={`report-output:${format}`} item={{type:'button'}} disabled={exportDisabled} actions={{click:exportReport}}><MenuItem tagName="button" text={format.toUpperCase()} aria-label={`Export ${format.toUpperCase()}`} disabled={exportDisabled} onClick={exportReport}/></NativeControlTarget>;
                    })}
                </MenuItem>

            </Menu>}><Button variant="secondary" disabled={blocked} aria-label="Report actions"><span>Actions</span><Icon name="lucide:chevron-down"/></Button></RegisteredPopover>
            {cancelable&&output.busy&&!preparingPrint&&<Button variant="ghost" icon="lucide:square" onClick={output.cancelOutput}>Cancel</Button>}
            <div className="forge-report-output__end">
                <NativeControlTarget context={context} controlId="report-output:print" item={{type:'button'}} disabled={printBlocked} actions={{click:togglePrint}}>
                    <Tooltip content={printLabel} placement="bottom"><Button variant="ghost" hideLabel icon={previewActive?'lucide:x':'lucide:eye'} aria-label={printLabel} aria-pressed={previewActive} disabled={printBlocked} onClick={togglePrint}/></Tooltip>
                </NativeControlTarget>
                {toolbarEnd}
            </div>
        </div>
        {output.busy&&!preparingPrint&&<div className="forge-report-output__progress" role="status" aria-live="polite"><Typography as="span" typeRole="small">Preparing {output.busy.toUpperCase()} export.</Typography><span aria-hidden="true"><SoftSkeleton lines={1}/></span></div>}
        {output.error&&<Callout role="alert" intent="danger" icon={<Icon name="lucide:circle-alert" className="bp6-icon"/>}>{output.error}</Callout>}
    </div>;
}
