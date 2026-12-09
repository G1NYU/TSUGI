import { captureReadingQuote, type ReadingQuote } from './reading-note-anchor';

export function captureNoteSelection(root:HTMLElement,selection:Selection|null):ReadingQuote|undefined {
  if(!selection||selection.isCollapsed||selection.rangeCount!==1)return;
  const chosen=selection.getRangeAt(0);
  if(!root.contains(chosen.startContainer)||!root.contains(chosen.endContainer))return;
  const prefix=root.ownerDocument.createRange();
  prefix.selectNodeContents(root);
  prefix.setEnd(chosen.startContainer,chosen.startOffset);
  const before=prefix.toString().length;
  const count=chosen.toString().length;
  return captureReadingQuote(root.textContent??'',before,before+count);
}

export function noteTextRange(root:HTMLElement,from:number,to:number):Range|undefined {
  if(from<0||to<=from)return;
  const doc=root.ownerDocument,walker=doc.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  let at=0;
  let range:Range|undefined;
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    const size=node.textContent?.length??0;
    if(!range&&from<at+size){range=doc.createRange();range.setStart(node,from-at);}
    if(range&&to<=at+size){range.setEnd(node,to-at);return range;}
    at+=size;
  }
}
