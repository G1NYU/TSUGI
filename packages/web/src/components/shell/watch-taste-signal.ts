export type TasteSignal = 'standby' | 'ready' | 'asking' | 'answer';

export function tasteSignalColor(signal: TasteSignal) {
  return {standby:'#8ea5c6',ready:'#adc8eb',asking:'#7db6ff',answer:'#d5e5fc'}[signal];
}
