import Button from '../components/Button.jsx';
import FormGroup from '../packs/blueprint/ForgeFormGroup.jsx';
import SelectControl from '../components/SelectControl.jsx';
import {TextInput} from '../packs/blueprint/index.jsx';
import {useForgeTheme} from '../components/ThemeBoundary.jsx';
import React, {useEffect, useRef, useState} from 'react';
import CodeMirror from '@uiw/react-codemirror';
import {yaml} from '@codemirror/lang-yaml';
import {javascript} from '@codemirror/lang-javascript';
import {css} from '@codemirror/lang-css';
import SourceAssetTree from './SourceAssetTree.jsx';
import {EditorView} from '@codemirror/view';
import {readDocument} from './windowDocument';

function windowFile(manifest){
  const prefix=`extension/forge/windows/${manifest.binding.windowKey}`;
  return [`${prefix}/main.yaml`,`${prefix}.yaml`,`${prefix}/shared/main.yaml`].find(name=>Object.hasOwn(manifest.files,name))||Object.keys(manifest.files).find(name=>name.startsWith(`${prefix}/`)&&name.endsWith('/main.yaml'))||Object.keys(manifest.files)[0];
}

// The host invokes CompileWindowSource (the original server-side loader), and
// persists sourceManifest beside definition. No browser file/resource fetching
// or embedded script substitute is introduced here.
export default function NamedWindowSourceEditor({sourceManifest,compileSourceManifest,onSourceManifestChange,onChange,onStateChange,readOnly=false,title='Window source'}) {
  const appearance=useForgeTheme();
  const [draft,setDraft]=useState(sourceManifest);
  const [selected,setSelected]=useState(()=>windowFile(sourceManifest));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [newFile,setNewFile]=useState('');
  const latest=useRef(sourceManifest); latest.current=sourceManifest;
  const callback=useRef(onStateChange);callback.current=onStateChange;
  const pending=JSON.stringify(draft)!==JSON.stringify(sourceManifest);
  useEffect(()=>{setDraft(sourceManifest);setSelected(previous=>Object.hasOwn(sourceManifest.files,previous)?previous:windowFile(sourceManifest));setError('');},[sourceManifest]);
  useEffect(()=>{callback.current?.({validSource:!error,pendingEdits:pending?1:0,readOnly,canCommit:!readOnly&&!pending&&!busy&&!error,canonicalStatus:busy?'loading':error?'error':'ready',errors:error?[error]:[]});},[pending,busy,error,readOnly]);
  const apply=async()=>{
    if(readOnly||busy||!pending)return;
    const base=sourceManifest;setBusy(true);setError('');
    try {
      if(typeof compileSourceManifest!=='function')throw new Error('This host must supply the native named-source compiler.');
      const compiled=await compileSourceManifest(draft);
      if(latest.current!==base)throw new Error('Source changed during compilation. Discard this draft and reload.');
      const definition=typeof compiled.definition==='string'?compiled.definition:JSON.stringify(compiled.definition);
      const parsed=readDocument(definition);
      if(parsed.errors.length)throw new Error('Compiler did not return a complete window definition.');
      // Source text is not reconstructed from runtime metadata. Preserve the
      // original named files exactly and emit a full compiled definition.
      onSourceManifestChange?.(draft);
      onChange?.(parsed.document.toString({lineWidth:0}));
      setDraft(draft);
    } catch(error) {setError(error?.message||'Source compilation failed.');}
    finally {setBusy(false);}
  };
  const addFile=()=>{
    if(readOnly||busy)return;
    const name=newFile.trim();
    if(!name.startsWith('extension/forge/')||name.includes('\\')||name.split('/').some(part=>!part||part==='.'||part==='..')||!/\.(yaml|yml|js|css)$/.test(name)){
      setError('Enter a relative YAML, JavaScript or CSS path under extension/forge/.');return;
    }
    if(Object.hasOwn(draft.files,name)){setError('That source file already exists. Select it to edit.');return;}
    setDraft(previous=>({...previous,files:{...previous.files,[name]:''}}));
    setSelected(name);setNewFile('');setError('');
  };
  return <section className="fwe-source" aria-label="Named window source">
    <h2>{title}</h2>
    <label className="fwe-source-compat-select">Source file <SelectControl tabIndex={-1} aria-label="Source file" value={selected} disabled={busy} onChange={event=>setSelected(event.target.value)}>{Object.keys(draft.files).sort().map(name=><option key={name} value={name}>{name}</option>)}</SelectControl></label>
    {!readOnly&&<div className="fwe-authoring-actions"><FormGroup label="New source file"><TextInput aria-label="New source file" value={newFile} disabled={busy} placeholder="extension/forge/datasources/customers.yaml" onChange={nextValue=>setNewFile(nextValue)}/></FormGroup><Button variant="primary" disabled={busy||!newFile.trim()} onClick={addFile}>Add source file</Button></div>}
    <div className="fwe-source-layout"><SourceAssetTree files={draft.files} selectedPath={selected} onSelect={setSelected} disabled={busy}/>
    <div className="fwe-source-document"><p className="fwe-source-document__path">{selected}</p>
    <CodeMirror theme={appearance?.mode==='dark'?'dark':'light'} className="fwe-source-code-editor forge-editor" value={draft.files[selected]||''} readOnly={readOnly||busy} editable={!readOnly&&!busy} height="100%" extensions={[...(/\.ya?ml$/.test(selected)?[yaml()]:/\.js$/.test(selected)?[javascript()]:/\.css$/.test(selected)?[css()]:[]),EditorView.lineWrapping,EditorView.contentAttributes.of({'aria-label':'Named source file'})]} onChange={text=>{if(readOnly||busy)return;setError('');setDraft(previous=>({...previous,files:{...previous.files,[selected]:text}}));}}/>
    </div></div>
    <div className="fwe-authoring-actions"><Button variant="ghost" disabled={readOnly||busy||!pending} onClick={apply}>{busy?'Compiling source…':'Apply source changes'}</Button><Button variant="ghost" disabled={busy||!pending} onClick={()=>{setDraft(sourceManifest);setSelected(previous=>Object.hasOwn(sourceManifest.files,previous)?previous:windowFile(sourceManifest));setNewFile('');setError('');}}>Discard source draft</Button></div>
    {error&&<p role="alert">{error}</p>}
    <p>Named YAML and JavaScript files are compiled by the original workspace loader. Imports and script references remain in their source files.</p>
  </section>;
}
