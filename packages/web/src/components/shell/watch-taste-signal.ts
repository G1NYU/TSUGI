export type TasteSignal = 'standby' | 'ready' | 'asking' | 'answer';

export function tasteSignalColor(signal: TasteSignal) {
  return signal === 'standby' ? '#ef6a76' : '#83d7a4';
}
