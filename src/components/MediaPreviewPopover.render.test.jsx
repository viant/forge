import React,{act}from'react';import{createRoot}from'react-dom/client';import{it,expect}from'vitest';
import MediaPreviewPopover from'./MediaPreviewPopover.jsx';import MediaPreview from'./MediaPreview.jsx';
import TableCell from'./table/basic/TableCell.jsx';import{ResponsiveCardRows}from'./primitives/ResponsiveDataGrid.jsx';
const value={kind:'imageCard',identity:'1',title:'<script>Headline</script>',description:'Caption one',caption:'Category',url:'https://example.test/one.png',href:'https://example.test/landing'};
const settle=()=>new Promise(r=>setTimeout(r,350));
it('renders escaped card content, safe optional links, dismissal and identity reset',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 try{
  await act(async()=>root.render(<MediaPreviewPopover value={value}/>));
  await act(async()=>{host.querySelector('button').click();await settle();});let dialog=document.querySelector('[role=dialog]');expect(dialog).not.toBeNull();expect(dialog.textContent).toContain('<script>Headline</script>');expect(dialog.querySelector('script')).toBeNull();expect(dialog.querySelector('a').getAttribute('href')).toBe(value.href);expect(dialog.querySelector('img').src).toBe(value.url);
  await act(async()=>host.querySelector('button').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));await act(settle);expect(document.querySelector('[role=dialog]')).toBeNull();
  await act(async()=>host.querySelector('button').click());await act(async()=>root.render(<MediaPreviewPopover value={{...value,identity:'2',title:'Second',url:'https://example.test/two.png'}}/>));await act(settle);expect(document.querySelector('[role=dialog]')).toBeNull();
  await act(async()=>{host.querySelector('button').click();await settle();});dialog=document.querySelector('[role=dialog]');expect(dialog.textContent).toContain('Second');expect(dialog.querySelector('img').src).toContain('two.png');
  await act(async()=>document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})));await act(settle);expect(document.querySelector('[role=dialog]')).toBeNull();
  await act(async()=>root.render(<MediaPreview value={{kind:'imageCard',title:'Text only',href:'javascript:alert(1)'}}/>));expect(host.textContent).toContain('Text only');expect(host.querySelector('img')).toBeNull();expect(host.querySelector('a')).toBeNull();
 }finally{await act(async()=>root.unmount());host.remove();}
});
it('keeps preview tabs and dismissal out of the parent row selection', async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 let selections=0;
 const source={kind:'vast',mediaType:'video',identity:'fixture',xml:'<VAST/>'};
 try{
  await act(async()=>root.render(<div onClick={()=>selections++}><MediaPreviewPopover value={source}/></div>));
  await act(async()=>host.querySelector('button').click());
  await act(settle);
  const dialog=document.querySelector('[role=dialog]');
  await act(async()=>dialog.querySelector('[data-section-id="source"]').click());
  expect(dialog.querySelector('pre').textContent).toBe(source.xml);
  await act(async()=>dialog.querySelector('header button').click());
  expect(selections).toBe(0);
 }finally{await act(async()=>root.unmount());host.remove();}
});
it('opens once on a native keyboard click and closes on Escape',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 try{
  await act(async()=>root.render(<MediaPreviewPopover value={value}/>));
  const button=host.querySelector('button');
  for(const key of ['Enter',' ']){
   // jsdom does not synthesize a native click for a keyboard event.
   await act(async()=>button.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true})));
   await act(async()=>button.click());
   expect(button.getAttribute('aria-expanded')).toBe('true');
   await act(async()=>button.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
   expect(button.getAttribute('aria-expanded')).toBe('false');
  }
 }finally{await act(async()=>root.unmount());host.remove();}
});
it('uses the same card popover in desktop and responsive rows, retaining non-card link navigation',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const col={id:'content',type:'mediaPreview',name:'Content',preview:{ariaLabel:'Card preview'},link:{kind:'window',windowKey:'record',text:'Preview',parameters:{RecordId:{source:'row',selector:'id',wrap:'array'}}}};let opened;const context={handlers:{dataSource:{isSelected:()=>false},window:{openTarget:x=>{opened=x.target;}}}};
 try{
  await act(async()=>root.render(<table><tbody><tr><TableCell context={context} cell={{value,displayedText:'Preview'}} cellSelection={{row:{id:1},col}}/></tr></tbody></table>));expect(host.querySelector('.forge-media-preview-trigger')).not.toBeNull();
  await act(async()=>root.render(<ResponsiveCardRows rows={[{id:1,content:value}]} columns={[col]} context={context}/>));expect(host.querySelector('.forge-media-preview-trigger')).not.toBeNull();
  const frame={kind:'frame',url:'https://example.test/document',identity:'frame'};
  await act(async()=>root.render(<table><tbody><tr><TableCell context={context} cell={{value:frame,displayedText:'Preview'}} cellSelection={{row:{id:2},col}}/></tr></tbody></table>));expect(host.querySelector('.forge-media-preview-trigger')).not.toBeNull();
  await act(async()=>root.render(<ResponsiveCardRows rows={[{id:2,content:frame}]} columns={[col]} context={context}/>));expect(host.querySelector('.forge-media-preview-trigger')).not.toBeNull();
  const manifest={kind:'vast',mediaType:'video',xml:'<VAST/>',identity:'media'};
  await act(async()=>root.render(<table><tbody><tr><TableCell context={context} cell={{value:manifest,displayedText:'Preview'}} cellSelection={{row:{id:3},col}}/></tr></tbody></table>));
  expect(host.querySelector('.forge-media-preview-trigger')).not.toBeNull();
  await act(async()=>root.render(<ResponsiveCardRows rows={[{id:3,content:manifest}]} columns={[col]} context={context}/>));
  expect(host.querySelector('.forge-media-preview-trigger')).not.toBeNull();
  await act(async()=>root.render(<table><tbody><tr><TableCell context={context} cell={{value:'http://example.test/banner.png',displayedText:'Preview'}} cellSelection={{row:{id:4},col}}/></tr></tbody></table>));await act(async()=>host.querySelector('button').click());expect(opened.windowKey).toBe('record');expect(opened.parameters.RecordId).toEqual([4]);
 }finally{await act(async()=>root.unmount());host.remove();}
});
it('retains ordinary image error recovery, audio/video controls and executable-URL rejection',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 try{
  await act(async()=>root.render(<MediaPreview value={{kind:'image',url:'https://example.test/old.png',alt:'Original'}}/>));expect(host.querySelector('img').alt).toBe('Original');
  await act(async()=>host.querySelector('img').dispatchEvent(new Event('error')));expect(host.textContent).toContain('Preview failed to load.');expect(host.querySelector('a').href).toContain('old.png');
  await act(async()=>root.render(<MediaPreview value={{kind:'image',url:'https://example.test/new.png'}}/>));expect(host.querySelector('img').src).toContain('new.png');
  for(const kind of['audio','video']){await act(async()=>root.render(<MediaPreview value={{kind,url:'https://example.test/media'}}/>));expect(host.querySelector(kind).controls).toBe(true);}
  await act(async()=>root.render(<MediaPreview value={{kind:'image',url:'javascript:alert(1)'}}/>));expect(host.querySelector('img')).toBeNull();expect(host.querySelector('a')).toBeNull();
 }finally{await act(async()=>root.unmount());host.remove();}
});

it('renders frame source choices, resets record identity, and dismisses from the toolbar',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const value={kind:'frame',identity:'42',url:'https://example.test/render?id=42',title:'Document preview',width:350,height:280,sources:[{label:'HTTPS',url:'https://example.test/render?id=42'},{label:'HTTP',url:'http://example.test/render?id=42'},{label:'SOURCE',url:'view-source:http://example.test/render?id=42'}]};
 try{
  await act(async()=>root.render(<MediaPreviewPopover value={value}/>));
  await act(async()=>{host.querySelector('button').click();await settle();});
  let dialog=document.querySelector('[role=dialog]');
  expect(dialog.querySelector('iframe').getAttribute('src')).toBe(value.url);
  expect(dialog.querySelector('iframe').title).toBe('Document preview');
  expect(dialog.querySelector('iframe').getAttribute('width')).toBe('350');
  const select=dialog.querySelector('select');
  await act(async()=>{select.value=value.sources[2].url;select.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(dialog.querySelector('iframe').getAttribute('src')).toBe(value.sources[2].url);
  expect(dialog.querySelector('a').getAttribute('href')).toBe(value.sources[2].url);
  expect(dialog.querySelector('[style]')).toBeNull();
  await act(async()=>dialog.querySelector('button').click());await act(settle);
  expect(document.querySelector('[role=dialog]')).toBeNull();
  await act(async()=>root.render(<MediaPreview value={value}/>));
  await act(async()=>{host.querySelector('select').value=value.sources[1].url;host.querySelector('select').dispatchEvent(new Event('change',{bubbles:true}));});
  await act(async()=>root.render(<MediaPreview value={{...value,identity:'43',url:'https://example.test/render?id=43'}}/>));
  expect(host.querySelector('iframe').getAttribute('src')).toBe('https://example.test/render?id=43');
  await act(async()=>root.render(<MediaPreview value={{kind:'frame',url:'javascript:alert(1)'}}/>));
  expect(host.querySelector('iframe')).toBeNull();expect(host.querySelector('a')).toBeNull();
 }finally{await act(async()=>root.unmount());host.remove();}
});
