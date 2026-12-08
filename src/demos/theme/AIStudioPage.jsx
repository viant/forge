import React, {useState} from 'react';
import Typography from '../../components/Typography.jsx';
import Button from '../../components/Button.jsx';
import {TextInput} from '../../packs/blueprint/index.jsx';
import FormGroup from '../../packs/blueprint/ForgeFormGroup.jsx';
import CatalogExample from './CatalogExamples.jsx';
import NamedWindowSourceEditor from '../../window-editor/NamedWindowSourceEditor.jsx';
import {findComponent} from './componentCatalog.js';

// Documentation composition only. Every example below mounts its existing
// library implementation; no AI Studio-specific component or behavior is added.
const examples = [
    ['text-input', 'Fields', 'Use the shared field with a visible label, helper text and native validation.'],
    ['searchable-dropdown', 'Searchable choices', 'Workspace selection reuses SearchableDropdown. Search stays inside the menu and preserves the current workspace until a choice is accepted.'],
    ['selector', 'Choices', 'Reuse the shared single select. The page keeps its current options and change callback.'],
    ['table', 'Tables', 'Use the native shared table: semantic headers, 56px rows, native loading and error states, and scrolling within the available body. Keep the page’s existing columns, paging and actions.'],
    ['tab-list', 'Editor tabs', 'Keep the native tab and panel relationships, keyboard behavior and phone overflow.'],
    ['data-state', 'Loading, empty and unavailable data', 'Use the native datasource boundary. Retry calls the existing data reader.'],
    ['toolbar', 'Page actions', 'Compose existing actions and utilities. Page metadata supplies their order and availability.'],
    ['button', 'Footer actions', 'Reuse Ghost for a quiet action and Primary for the commit action. The page retains its save lifecycle.'],
];

export default function AIStudioPage() {
    const [name,setName]=useState('Example workspace');
    const [notice,setNotice]=useState('');
    return <article className="catalog-detail catalog-ai-studio">
        <header className="catalog-detail-header">
            <Typography as="h1" typeRole="title">AI Studio</Typography>
            <p>Review the existing shared components used by AI Studio. These are local examples with sample data.</p>
        </header>
        <section className="catalog-doc-section">
            <Typography as="h2" typeRole="heading">Page layout and footers</Typography>
            <p>Page headers, content and completion actions share the same semantic inline gutter. Phone layouts use the existing compact gutter. A footer stays in the page layout, with its native actions reachable while the content scrolls.</p>
            <p>Reuse ResourceHeader, the metadata-driven Toolbar, and the existing resource and list layouts. A new public component API is not needed for this adoption.</p>
        </section>
        <section className="catalog-doc-section">
            <Typography as="h2" typeRole="heading">Source files</Typography>
            <p>The native source tree and code viewer share the current text, supporting-text, border and focus roles. Selecting a file keeps its native keyboard behavior in every appearance.</p>
            <div className="catalog-preview catalog-preview--detail">
                <NamedWindowSourceEditor readOnly title="Workspace source" sourceManifest={{binding:{windowKey:'workspace'},files:{
                    'extension/forge/windows/workspace.yaml':'windowKey: workspace\nview:\n  content:\n    id: overview\n',
                    'extension/forge/datasources/projects.yaml':'id: projects\ncardinality: collection\n',
                    'extension/forge/windows/shared/overview.js':'export function overview() { return "Workspace overview"; }\n',
                }}}/>
            </div>
        </section>
        {examples.map(([id,title,description]) => {
            const spec=findComponent(id);
            return spec && <section className="catalog-doc-section" key={id}>
                <Typography as="h2" typeRole="heading">{title}</Typography>
                <p>{description}</p>
                <div className="catalog-preview catalog-preview--detail">{id==='text-input'?
                    <FormGroup label="Workspace name" labelFor="studio-example-name" helperText="A clear name for this sample workspace.">
                        <TextInput id="studio-example-name" value={name} onChange={setName}/>
                    </FormGroup>:id==='button'?<>
                        <div className="catalog-row" role="group" aria-label="Sample footer actions">
                            <Button variant="ghost" onClick={()=>{setName('Example workspace');setNotice('Sample edits cleared.');}}>Cancel</Button>
                            <Button variant="primary" onClick={()=>setNotice('Sample draft saved. No service was called.')}>Save draft</Button>
                        </div>
                        {notice&&<p role="status">{notice}</p>}
                    </>:<CatalogExample spec={spec}/>}</div>
                <a href={`#components/${id}`}>Review {spec.name.toLowerCase()} states and guidance</a>
            </section>;
        })}
    </article>;
}
