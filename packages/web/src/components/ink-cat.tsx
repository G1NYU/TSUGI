import React from 'react';
import './ink-cat.css';

/** The maintainer-approved floating-notes rig. Static vector art, no user markup. */
export const InkCat = React.memo(React.forwardRef<SVGSVGElement, {reading?: boolean}>(function InkCat({reading = false}, ref) {
  return <svg ref={ref} className="tsugi-ink-cat" data-mascot-art="cat" data-cat={reading ? 'reader' : 'listener'} data-idle={reading ? 'false' : 'true'} data-celebrate="false" viewBox="0 0 250 280" aria-hidden="true" focusable="false">
<g className="tail"><path d="M166 248Q199 256 205 231Q208 218 197 213" fill="none" stroke="#070708" strokeWidth="12" strokeLinecap="round"/></g><path d="M100 165Q105 181 92 206Q74 235 66 259Q117 267 176 259Q170 232 154 206Q142 185 144 165Z" fill="#070708"/>
<g className="head">
 <g className="ear-left"><path d="M65 105C63 81 68 55 80 32Q89 9 95 12Q101 11 109 35L120 79 113 108Z" fill="#070708"/></g>
 <g className="ear-right"><path d="M134 85C142 55 153 27 161 16Q167 9 173 18C185 40 191 68 187 104L145 109Z" fill="#070708"/></g>
 <path d="M66 82Q77 71 98 76L113 74Q125 74 137 76Q169 72 182 84Q189 98 186 118Q192 140 181 154Q166 169 143 173Q125 177 107 173Q81 169 70 154Q61 141 65 124Q62 100 66 82Z" fill="#070708"/>
 <path d="M68 139Q56 142 43 143M69 146Q55 151 43 157M73 151Q61 158 51 171M183 138Q199 138 211 140M181 145Q198 149 212 155M177 151Q191 157 204 169" stroke="#070708" strokeWidth="2.1" strokeLinecap="round" fill="none"/>
 <g className="eyes-open">
  <path d="M83 117C83 105 91 96 101 96C113 95 120 103 120 115C120 128 113 136 101 136C90 136 82 128 83 117Z" fill="#ecebe5"/>
  <path d="M143 117C143 105 151 96 160 96C170 96 176 104 176 116C176 129 168 136 159 136C149 136 143 129 143 117Z" fill="#ecebe5"/>
  <g className="eye-gaze"><ellipse cx="109" cy="116" rx="4.3" ry="7.6" fill="#070708"/><ellipse cx="156" cy="116" rx="4.1" ry="7.5" fill="#070708"/></g>
 </g>
 <path className="eyes-rest" d="M86 118Q101 125 116 118M145 118Q160 124 173 118" fill="none" stroke="#ecebe5" strokeWidth="2.8" strokeLinecap="round"/>
 <path className="eyes-satisfied" d="M88 118Q101 107 114 118M147 118Q160 108 172 118" fill="none" stroke="#ecebe5" strokeWidth="3" strokeLinecap="round"/>
 <path d="M128 133h6" stroke="#ecebe5" strokeWidth="2.7" strokeLinecap="round"/>

</g>
    {reading && <g className="book">
{/* The cat sees the pages. The viewer sees two cover panels and the spine. */}
<path d="M49 182Q79 177 102 184Q119 189 125 202Q131 189 148 184Q176 178 201 182L202 204Q175 201 150 211L125 221 100 211Q75 202 48 204Z" fill="#e2d9c4"/>
<path className="page" d="M125 204Q137 181 161 173Q172 169 184 173L185 188Q152 190 125 210Z" fill="#ece6d5" stroke="#b6ab98" strokeWidth=".7"/>
<path d="M54 190Q91 190 125 209Q159 190 196 190M55 195Q92 195 125 214Q158 195 195 195" fill="none" stroke="#b5a68e" strokeWidth="1" strokeLinecap="round"/>
<path d="M44 195Q44 191 49 192Q91 194 122 210L122 269Q88 253 52 251Q46 251 46 245Z" fill="#8e5547" stroke="#412e29" strokeWidth="1.1" strokeLinejoin="round"/>
<path d="M128 210Q160 194 201 192Q206 191 206 195L204 245Q204 251 198 251Q162 253 128 269Z" fill="#a96b54" stroke="#412e29" strokeWidth="1.1" strokeLinejoin="round"/>
<path d="M122 210Q125 212 128 210L128 269Q125 273 122 269Z" fill="#6b4038"/>
<path d="M52 201Q88 202 114 216M136 216Q162 202 198 201" stroke="#d9ad90" strokeOpacity=".32" fill="none" strokeWidth="1"/>
{/* Two paws wrap the outer edges of the closed-facing covers. */}
<path d="M47 220Q35 218 35 228Q35 239 45 241L54 239Q59 237 57 232Q61 228 56 223Z" fill="#070708"/>
<path d="M45 228L54 229M45 234L53 235" stroke="#424247" strokeWidth=".85" strokeLinecap="round"/>
<g className="forepaw"><path d="M203 220Q215 218 215 228Q215 239 205 241L196 239Q191 237 193 232Q189 228 194 223Z" fill="#070708"/><path d="M205 228L196 229M205 234L197 235" stroke="#424247" strokeWidth=".85" strokeLinecap="round"/></g></g>}
<g className="music-notes" aria-hidden="true" pointerEvents="none" fill="#eeece7" opacity="0">
  <g className="floating-note" data-x="36" data-y="100" data-offset="0"><ellipse cx="0" cy="8" rx="4.4" ry="3.2" transform="rotate(-22 0 8)"/><path d="M4 8V-8Q10-6 10-1Q7-3 4-2" stroke="#eeece7" strokeWidth="1.7" strokeLinejoin="round"/></g>
  <g className="floating-note" data-x="216" data-y="105" data-offset=".36"><ellipse cx="0" cy="8" rx="3.9" ry="2.9" transform="rotate(-22 0 8)"/><ellipse cx="11" cy="5" rx="3.9" ry="2.9" transform="rotate(-22 11 5)"/><path d="M3.3 7V-7L14.3-10V4M3.3-5L14.3-8" fill="none" stroke="#eeece7" strokeWidth="2" strokeLinejoin="round"/></g>
  <g className="floating-note" data-x="203" data-y="54" data-offset=".69"><ellipse cx="0" cy="6" rx="3.4" ry="2.5" transform="rotate(-22 0 6)"/><path d="M3 6V-6Q8-4 8 0L3-1" stroke="#eeece7" strokeWidth="1.3" strokeLinejoin="round"/></g>
</g>
  </svg>;
}));
