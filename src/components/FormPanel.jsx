import StudioIcon from './Icon.jsx';
import {useRegisteredControlActions} from '../runtime/useRegisteredControlActions.js';
import {isLiveControlVisible} from '../core/ui/controlActions.js';
import {useWorkspacePresentation} from '../core/context/WorkspacePresentation.jsx';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
    Tabs,
    Tab,
    Icon,
} from '@blueprintjs/core';
import Container from './Container';
import {useSignals} from '@preact/signals-react/runtime';
import {findBusSignal, getViewSignal} from "../core/index.js";
import {isContainerVisible, trackContainerVisibility, trackVisibleWhen, evaluatePlainVisibleWhen} from "./visibleWhen.js";
import {initialBusMessageState, mergeSelectedTab, nextBusMessage, resolveDataSourceFetchMode} from './FormPanelState';
import SectionTabRail from './SectionTabRail.jsx';
import {DocumentPresentationContext} from './documentPresentation.js';
import {useViewPartition} from './useViewPartition.js';

const FormPanel = ({context, container, children, sizingMode = 'fill', dataSourceFetchMode = 'always'}) => {
    useSignals();
    const operationRoot=useRef(null);
    const workspacePresentation = useWorkspacePresentation();
    const documentPresentation = React.useContext(DocumentPresentationContext);
    const containers = container.containers || [];
    containers.forEach((entry) => {trackContainerVisibility(entry, context);trackVisibleWhen(entry.disabledWhen, context);});
    const tabDisabled = tab => !!tab?.disabledWhen && evaluatePlainVisibleWhen(tab.disabledWhen, context);
    const visibleContainers = containers.filter((entry) => isContainerVisible(entry, context));
    const windowId = context?.identity?.windowId;
    const panelId = container?.id || visibleContainers[0]?.id || containers[0]?.id || 'root';
    const viewSignal = windowId ? getViewSignal(windowId) : null;
    const selectedTabSignal = useViewPartition(viewSignal, 'tabs', panelId);
    const savedTabId = String(selectedTabSignal.value || '').trim();
    const busMessages = windowId ? ((findBusSignal(windowId)?.value) || []) : [];
    const processedBusMessage = useRef(initialBusMessageState(busMessages));
    const [browserPrintMode, setBrowserPrintMode] = useState(false);
    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const start = () => setBrowserPrintMode(true);
        const finish = () => setBrowserPrintMode(false);
        window.addEventListener('beforeprint', start);
        window.addEventListener('afterprint', finish);
        return () => {
            window.removeEventListener('beforeprint', start);
            window.removeEventListener('afterprint', finish);
        };
    }, []);
    const resolveSelectedTabId = () => {
        if (savedTabId && visibleContainers.some((entry) => String(entry?.id || '').trim() === savedTabId)) {
            return savedTabId;
        }
        const configured = String(container?.tabs?.selectedTabId || container?.tabs?.defaultSelectedTabId || '').trim();
        if (configured && visibleContainers.some((entry) => String(entry?.id || '').trim() === configured)) {
            return configured;
        }
        return visibleContainers[0]?.id;
    };
    const selectedTabId = useMemo(resolveSelectedTabId, [savedTabId, panelId, container?.tabs?.selectedTabId, container?.tabs?.defaultSelectedTabId, visibleContainers]);
    const mountPolicy = String(container?.tabs?.mountPolicy || '').trim().toLowerCase();
    const keepVisitedTabPanelsMounted = mountPolicy === 'visited' || container?.tabs?.keepVisitedTabPanelsMounted === true;
    const renderAllTabPanels = mountPolicy === 'all';
    const [visitedTabIds, setVisitedTabIds] = useState([]);
    useEffect(() => {
        if (!keepVisitedTabPanelsMounted || !selectedTabId) return;
        setVisitedTabIds((previous) => previous.includes(selectedTabId) ? previous : [...previous, selectedTabId]);
    }, [keepVisitedTabPanelsMounted, selectedTabId]);
    const shouldRenderTabPanel = (tabId) => renderAllTabPanels
        || (!keepVisitedTabPanelsMounted ? String(tabId) === String(selectedTabId) : String(tabId) === String(selectedTabId) || visitedTabIds.includes(tabId));
    const handleTabChange = (newTabId) => {
        const target=visibleContainers.find(tab=>String(tab.id)===String(newTabId));
        if (!target || tabDisabled(target)) return false;
        if (viewSignal) {
            const previous = viewSignal.peek?.() || {};
            const next = mergeSelectedTab(previous, panelId, newTabId);
            if (next.changed) {
                viewSignal.value = next.value;
                const results=[];
                for (const execute of container.on || []) if (execute.event === 'onTabChange' && execute.handler) results.push(context.lookupHandler?.(execute.handler)?.({context,tabId:newTabId,execution:execute}));
                if(results.some(result=>result && typeof result.then==='function'))return Promise.all(results).then(values=>values.some(value=>value===false)?false:undefined);
                if(results.some(result=>result===false))return false;
            }
        }
    };

    useRegisteredControlActions({windowId,controlId:panelId,dataSourceRef:context?.identity?.dataSourceRef,type:'tabs'},()=>({
        visible:isLiveControlVisible(operationRoot.current),disabled:false,readOnly:false,actions:{selectTab:({tabId})=>{
            const tab=containers.find(tab=>String(tab.id)===String(tabId));
            if(!tab || !isContainerVisible(tab,context) || tabDisabled(tab))throw new Error('tab is hidden, disabled or unavailable');
            return handleTabChange(tabId);
        }}
    }),`${selectedTabId}:${visibleContainers.map(tab=>`${tab.id}:${tabDisabled(tab)}`).join(',')}`);

    // Listen for bus messages requesting tab switches
    useEffect(() => {
        if (!windowId) return;
        const messages = busMessages;
        const bus = nextBusMessage(messages, processedBusMessage.current);
        processedBusMessage.current = bus.state;
        if (!bus.changed) return;
        const last = bus.message;
        const targetPanelId = String(last?.containerId || '').trim();
        if (last?.type === 'selectTab' && last?.tabId && (!targetPanelId || targetPanelId === panelId)) {
            const target = visibleContainers.find(c => c.id === last.tabId);
            if (target && !tabDisabled(target)) {
                if (viewSignal) {
                    const previous = viewSignal.peek?.() || {};
                    const next = mergeSelectedTab(previous, panelId, last.tabId);
                    if (next.changed) viewSignal.value = next.value;
                }
            }
        }
    }, [windowId, busMessages, panelId, visibleContainers, viewSignal]);
    if (visibleContainers.length === 0) {
        return null;
    }
    const printMode = container?.tabs?.print?.expandAll === true && (
        browserPrintMode || String(context?.presentationMode || '').trim().toLowerCase() === 'print'
    );
    const tabAppearance = String(container?.tabs?.appearance || '').trim().toLowerCase();
    const compactTabs = container?.tabs?.compact === true;
    const fillSectionTabs = container?.tabs?.fill === true;
    const fillAvailableHeight = fillSectionTabs && sizingMode === 'fill';
    const childDataSourceFetchMode = resolveDataSourceFetchMode(
        container?.tabs?.dataSourceFetchMode,
        dataSourceFetchMode,
    );
    const tabsClassName = [
        'forge-form-panel-tabs',
        sizingMode === 'content' ? 'forge-form-panel-tabs--content' : '',
        tabAppearance ? `forge-form-panel-tabs--${tabAppearance}` : '',
        compactTabs ? 'forge-form-panel-tabs--compact' : '',
    ].filter(Boolean).join(' ');
    if (printMode) {
        return (
            <div className="forge-tabbed-container-print">
                {visibleContainers.map((tab) => (
                    <section key={tab.id} className="forge-tabbed-container-print-section">
                        {tab.title ? <h2>{tab.title}</h2> : null}
                    <Container context={context} container={tab} isActive={true} suppressTitle={true} dataSourceFetchMode={childDataSourceFetchMode} />
                    </section>
                ))}
            </div>
        );
    }
    if (tabAppearance === 'section') {
        const selected = visibleContainers.find((tab) => String(tab.id) === String(selectedTabId)) || visibleContainers[0];
        const selectedIndex = Math.max(0, visibleContainers.findIndex((tab) => String(tab.id) === String(selected?.id)));
        const tabDOMPrefix = `forge-tabs-${String(panelId).replace(/[^A-Za-z0-9_-]/g, '-')}`;
        const tabPanelDOMId = `${tabDOMPrefix}-panel-${selectedIndex}`;
        const renderedPanels = renderAllTabPanels ? visibleContainers : keepVisitedTabPanelsMounted
            ? visibleContainers.filter((tab) => shouldRenderTabPanel(tab.id))
            : [selected];
        return (
            <div ref={operationRoot} className={`form-panel forge-form-panel-section-tabs${compactTabs ? ' is-compact' : ''}${fillAvailableHeight ? ' is-fill' : ''}`}>
                <SectionTabRail
                    overflowBehavior={documentPresentation ? 'menu' : 'scroll'}
                    items={visibleContainers.map((tab,index) => ({id: tab.id, label: tab.title, icon: tab.icon, disabled:tabDisabled(tab), panelId:`${tabDOMPrefix}-panel-${index}`}))}
                    selectedId={selected?.id}
                    onChange={handleTabChange}
                    ariaLabel={container?.tabs?.ariaLabel || (workspacePresentation?.kind === 'report' ? 'Report sections' : 'Resource sections')}
                    showIcons={container?.tabs?.showIcons === true}
                    compact={compactTabs}
                    idPrefix={tabDOMPrefix}
                    panelId={tabPanelDOMId}
                />
                {renderedPanels.map((tab) => {
                    const tabIndex = Math.max(0, visibleContainers.findIndex((entry) => String(entry.id) === String(tab.id)));
                    const active = String(tab.id) === String(selected?.id);
                    return (
                        <div key={tab.id} id={`${tabDOMPrefix}-panel-${tabIndex}`}
                            className="forge-form-panel-section-tabs__panel" role="tabpanel"
                            aria-labelledby={`${tabDOMPrefix}-tab-${tabIndex}`}
                            hidden={!active} style={!active ? {display: 'none'} : undefined}>
                            <Container context={context} container={tab} sizingMode={fillAvailableHeight ? 'fill' : 'content'} isActive={active} suppressTitle dataSourceFetchMode={childDataSourceFetchMode} />
                        </div>
                    );
                })}
                {children}
            </div>
        );
    }
    return (
        <div ref={operationRoot} className={`form-panel${sizingMode === 'content' ? ' form-panel--content' : ''}`}>
            <Tabs id={`form-tabs-${visibleContainers[0]?.id || 'root'}`} className={tabsClassName} selectedTabId={selectedTabId} onChange={handleTabChange} renderActiveTabPanelOnly={mountPolicy ? mountPolicy === 'active' : !keepVisitedTabPanelsMounted} animate={false}>
                {visibleContainers.map((tab) => (
                    <Tab
                        key={tab.id}
                        id={tab.id}
                        disabled={tabDisabled(tab)}
                        panelClassName="forge-form-panel-tabs__panel"
                        title={tab.icon ? <span className="forge-form-panel-tab-title"><Icon icon={<StudioIcon name={tab.icon} className="bp6-icon" size={14}/>} size={14}/><span>{tab.title}</span></span> : tab.title}
                        panel={shouldRenderTabPanel(tab.id) ? (
                            <Container
                                context={context}
                                container={tab}
                                sizingMode={sizingMode}
                                isActive={selectedTabId === tab.id}
                                suppressTitle={true}
                                dataSourceFetchMode={childDataSourceFetchMode}
                            />
                        ) : null}
                    />
                ))}
                {children}
            </Tabs>
        </div>
    );
};

export default FormPanel;
