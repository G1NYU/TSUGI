import React from 'react';

// Mouse hover is local CSS feedback. Keyboard navigation may still select the
// hero by exact identity, without moving a shared outline or stealing focus.
export function AnimePosterFocus({children,onPreview,onFocusCapture,...props}:React.ComponentPropsWithoutRef<'div'>&{
  onPreview?(id:string):void;
}){
  return <div {...props} className={['tsugi-anime-poster-focus',props.className].filter(Boolean).join(' ')}
    onFocusCapture={event=>{
      onFocusCapture?.(event);
      const target=event.target;
      if(!(target instanceof HTMLElement)||!target.matches('button[data-ui="poster-card"]:focus-visible:not(:disabled)'))return;
      const id=target.closest<HTMLElement>('[data-anime-feature-id]')?.dataset.animeFeatureId;
      if(id)onPreview?.(id);
    }}>{children}</div>;
}
