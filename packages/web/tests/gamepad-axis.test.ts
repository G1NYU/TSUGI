import {describe,it,expect} from 'vitest';
import {stickArrow} from '../src/lib/input/gamepad-axis';
describe('analogue navigation',()=>{
  it('chooses a single dominant axis and rejects noise',()=>{
    expect(stickArrow(.75,.79)).toBe('ArrowDown');
    expect(stickArrow(-.9,.75)).toBe('ArrowLeft');
    expect(stickArrow(.2,.2)).toBeUndefined();
    expect(stickArrow(NaN,.8)).toBeUndefined();
  });
  it('holds a diagonal until another axis deliberately takes over',()=>{
    expect(stickArrow(.64,.62,'ArrowDown')).toBe('ArrowDown');
    expect(stickArrow(.9,.4,'ArrowDown')).toBe('ArrowRight');
    expect(stickArrow(.34,0,'ArrowRight')).toBeUndefined();
  });
});
