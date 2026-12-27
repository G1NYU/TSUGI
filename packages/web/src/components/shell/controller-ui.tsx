import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { LuDelete, LuGamepad2 } from 'react-icons/lu';
import controllerImage from '@/assets/design/controller/xbox-layout.png';
import { ACTION_IDS, actionText, keysOf } from '@/lib/input';
import { settings, useSetting } from '@/lib/settings';
import './controller-ui.css';

const KEYS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890'];

export function ControllerSearchKeyboard({ onKey, onCancel, onDone }: {
  onKey(key: string): void;
  onCancel(): void;
  onDone(): void;
}) {
  return <section className="tsugi-controller-keyboard" data-ui="watch-controller-keyboard" aria-label={t`On-screen keyboard`}>
    <div className="tsugi-controller-keys" dir="ltr">
      {KEYS.map(key => <button type="button" key={key} data-controller-key={key} data-focus="own" onClick={()=>onKey(key)}>{key}</button>)}
    </div>
    <div className="tsugi-controller-keyboard-actions">
      <button type="button" data-focus="own" onClick={onCancel}><Trans>Cancel</Trans></button>
      <button type="button" data-focus="own" onClick={()=>onKey(' ')}><Trans>Space</Trans></button>
      <button type="button" data-focus="own" aria-label={t`Backspace`} onClick={()=>onKey('Backspace')}><LuDelete aria-hidden/></button>
      <button type="button" data-focus="own" data-primary="" onClick={onDone}><Trans>Done</Trans></button>
    </div>
  </section>;
}

/** Each anchor is the centre of a visible control in the exact front image. */
function ControllerIllustration({summary}:{summary(input:string):string}) {
  /* eslint-disable lingui/no-unlocalized-strings -- physical button names and SVG path data */
  const leaders=[
    {label:t`Menu`,key:'GamepadMenu',side:'left',y:42,path:'M685 149L650 70L360 42H226'},
    {label:t`LS click`,key:'GamepadLS',side:'left',y:145,path:'M444 147L340 145H226'},
    {label:t`View`,key:'GamepadView',side:'left',y:199,path:'M578 149L540 199H226'},
    {label:t`D-pad / left stick`,key:'directions',side:'left',y:360,path:'M535 271L488 360H226'},
    {label:'X',key:'GamepadX',side:'right',y:35,path:'M770 150V20H950L1039 35'},
    {label:'Y',key:'GamepadY',side:'right',y:138,path:'M820 100L900 138H1039'},
    {label:'B',key:'GamepadB',side:'right',y:238,path:'M869 149L935 238H1039'},
    {label:'A',key:'GamepadA',side:'right',y:338,path:'M820 199L940 338H1039'},
    {label:t`RS click`,key:'GamepadRS',side:'right',y:463,path:'M730 261V463H1039'},
  ];
  /* eslint-enable lingui/no-unlocalized-strings */
  return <div className="tsugi-controller-figure">
    <img src={controllerImage} width={760} height={543} alt="" aria-hidden="true"/>
    <svg viewBox="0 0 1265 543" className="tsugi-controller-leaders" aria-hidden="true">
      {leaders.map(leader=><path key={leader.key} d={leader.path}/>)}
    </svg>
    {leaders.map(leader=><div key={leader.key} aria-hidden="true" data-controller-callout={leader.key} className="tsugi-controller-callout" data-side={leader.side} style={{top:`${leader.y/543*100}%`}}>
      <kbd>{leader.label}</kbd><span>{summary(leader.key)}</span>
    </div>)}
  </div>;
}

export function ControllerSettingsGuide() {
  const [overrides] = useSetting(settings.controls.shortcuts);
  const groups = [
    { label: t`D-pad / left stick`, keys:[['ArrowUp','↑'],['ArrowDown','↓'],['ArrowLeft','←'],['ArrowRight','→']] },
    { label: t`Face buttons`, keys:[['GamepadA','A'],['GamepadB','B'],['GamepadX','X'],['GamepadY','Y']] },
    { label: t`Centre buttons`, keys:[['GamepadView',t`View`],['GamepadMenu',t`Menu`],['GamepadLS',t`LS click`],['GamepadRS',t`RS click`]] },
    { label: t`Shoulders & triggers`, keys:[['GamepadLB','LB'],['GamepadRB','RB'],['GamepadLT','LT'],['GamepadRT','RT']] },
  ];
  function assigned(input:string) {
    return ACTION_IDS.flatMap(id=>keysOf(id,overrides).includes(input)?[actionText(id).label]:[]);
  }
  function summary(input:string) {
    if(input==='directions')return ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].map(key=>assigned(key)[0]??'–').join(' · ');
    // eslint-disable-next-line lingui/no-unlocalized-strings -- canonical input token
    const tap=assigned(input),hold=assigned('Hold+'+input);
    const all=[...tap,...hold.map(label=>t`Hold: ${label}`)];
    return all.length?all[0]+(all.length>1?` +${all.length-1}`:''):t`Not assigned`;
  }
  return <section data-ui="controller-settings" className="tsugi-controller-guide tsugi-settings-section">
    <h3 className="tsugi-settings-section-header"><LuGamepad2 aria-hidden/><Trans>Xbox-layout controller</Trans></h3>
    <p><Trans>Connect a compatible controller and press a button to begin. These are your current shortcut bindings on this device. Actions depend on the screen you are using.</Trans></p>
    <ControllerIllustration summary={summary}/>
    <div className="tsugi-controller-shoulders" aria-hidden="true">
      {groups[3].keys.map(([input,button])=><div key={input} data-controller-shoulder={input}>
        <kbd>{button}</kbd><span>{summary(input)}</span>
      </div>)}
    </div>
    {groups.map(({label,keys})=><section className="tsugi-controller-mapping" key={label} aria-label={label}>
      <h4>{label}</h4>
      <dl>{keys.map(([input,button])=>{
        const tap=assigned(input);
        // Directional inputs are shared by the D-pad and the left stick.
        // eslint-disable-next-line lingui/no-unlocalized-strings -- canonical input token
        const hold=input.startsWith('Gamepad')?assigned(`Hold+${input}`):[];
        return <div key={input} data-controller-binding={input}>
          <dt><kbd>{button}</kbd></dt>
          <dd>
            {tap.length>0&&<div>{tap.join(' · ')}</div>}
            {hold.length>0&&<div className="tsugi-controller-hold"><Trans>Hold:</Trans> {hold.join(' · ')}</div>}
            {!tap.length&&!hold.length&&<span className="tsugi-controller-unassigned"><Trans>Not assigned</Trans></span>}
          </dd>
        </div>;
      })}</dl>
    </section>)}
    <p><Trans>Change bindings in Movies &amp; TV settings, under Shortcuts.</Trans></p>
  </section>;
}
