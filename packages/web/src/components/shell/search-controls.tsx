import type { ComponentProps } from 'react';
import { FiArrowRight, FiSearch, FiX } from 'react-icons/fi';

type FieldProps = ComponentProps<'input'> & { fieldClass?: string };

/** A compact live search/filter with the same frame and focus treatment as the screening bar. */
export function CompactSearch({fieldClass, ...input}:FieldProps) {
  return <label className={fieldClass} data-tsugi-search="compact">
    <FiSearch aria-hidden/>
    <input {...input}/>
  </label>;
}

type ActionProps = Omit<ComponentProps<'button'>, 'children'|'aria-label'> & {
  label: string;
  action?: 'submit' | 'dismiss';
};

/** Shared icon actions. No simulated submit or dismiss controls on live filters. */
export function SearchAction({label, action='submit', ...button}:ActionProps) {
  return <button type={action==='submit'?'submit':'button'} {...button} data-tsugi-search-action={action} aria-label={label} title={label}>
    {action==='submit'?<FiArrowRight aria-hidden/>:<FiX aria-hidden/>}
  </button>;
}
