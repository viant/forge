import React from 'react';
import Dialog from '../Dialog.jsx';
import Button from '../Button.jsx';
import Typography from '../Typography.jsx';
import PrettyJson from '../PrettyJson.jsx';
import './fullContentDialog.css';

const JsonViewer = ({content}) => {
  let parsed;
  try {parsed = JSON.parse(content);} catch {return <Typography as="p" typeRole="body" className="forge-full-content-dialog__text">{content}</Typography>;}
  const handleCopy = () => navigator.clipboard.writeText(JSON.stringify(parsed,null,2));
  return <div className="forge-full-content-dialog__json">
    <div className="forge-full-content-dialog__tools"><Button variant="ghost" icon="lucide:copy" onClick={handleCopy}>Copy JSON</Button></div>
    <Typography as="div" typeRole="code"><PrettyJson value={parsed} readOnly maxHeight={400} style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',backgroundColor:'transparent'}}/></Typography>
  </div>;
};

export default function FullContentDialog({isOpen,onClose,content}) {
  return <Dialog isOpen={isOpen} onClose={onClose} title="Full cell content" className="forge-full-content-dialog" style={{width:'min(720px,calc(100vw - 32px))'}}>
    <div className="bp6-dialog-body"><JsonViewer content={content}/></div>
    <div className="bp6-dialog-footer"><div className="bp6-dialog-footer-actions"><Button variant="ghost" onClick={onClose}>Close</Button></div></div>
  </Dialog>;
}
