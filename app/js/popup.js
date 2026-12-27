// The pop-up book: every book opens on the library page, and each chapter stands up as a paper scene
// built from that book's own characters, places and scene summaries. Nothing here uses AI or leaves the device.
import { esc } from './app.js';
import { mentionsIn } from './codex.js';

const chaptersOf = p => p.acts.flatMap(a => a.chapters); // also in relations.js; the front page loads this file without the rest of the app

const W = 'stroke="#fff" stroke-width="3" stroke-linejoin="round" paint-order="stroke"'; // the white cut edge of the paper
const N = '#12283a';
const wins = (xs, y, w = 9, h = 11, c = '#fff3c4') => xs.map(x => `<path d="M${x} ${y}h${w}v${h}h-${w}z" fill="${c}"/>`).join('');

// Paper pieces for the scenery. [viewBox width, height, drawing]
const CUT = {
  moon: [100, 100, `<path d="M48 70h4v30h-4z" fill="#fff"/><circle cx="50" cy="42" r="30" fill="#ffd35c" ${W}/><circle cx="41" cy="36" r="5" fill="#f0bd3c"/><circle cx="58" cy="50" r="7" fill="#f0bd3c"/>`],
  sun: [100, 100, `<path d="M48 70h4v30h-4z" fill="#fff"/><path d="M50 2l7 13 14-7 1 15 16 1-8 13 12 9-14 7 5 15-15-1-3 15-13-8-12 9-5-14-15 3 3-15-14-6 11-10-9-13 16-2 0-15 15 6z" fill="#f08a4b" ${W}/><circle cx="50" cy="43" r="22" fill="#ffd35c"/>`],
  cloud: [160, 100, `<path d="M78 60h4v40h-4z" fill="#fff"/><path d="M20 62q-14-24 14-28q8-24 36-14q22-18 38 6q34-4 30 22q8 14-8 14z" fill="#50708c" ${W}/><path d="M34 62h100q12 0 8-12q-50 10-116 4z" fill="#3d5a75"/><path d="M42 70l-6 14M66 70l-6 14M96 70l-6 14M120 70l-6 14" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`],
  lighthouse: [90, 200, `<path d="M28 60h34l12 136H16z" fill="#fff" ${W}/><path d="M26 84h38l3 28H23zM21 140h48l3 28H18z" fill="#d8362a"/><path d="M52 60h10l12 136H56z" fill="${N}" opacity=".14"/><path d="M20 52h50v10H20z" fill="${N}"/><path d="M30 28h30v24H30z" fill="#ffd35c" stroke="${N}" stroke-width="3"/><path d="M24 28L45 8l21 20z" fill="#d8362a" ${W}/><path d="M39 176q6-12 12 0v20H39z" fill="${N}"/>`],
  houses: [230, 130, `<g ${W}><path d="M8 62l28-26 28 26v68H8z" fill="#f08a4b"/><path d="M64 48l30-28 30 28v82H64z" fill="#2f6f8f"/><path d="M124 66l26-24 26 24v64h-52z" fill="#ffd35c"/><path d="M176 56l24-24 24 24v74h-48z" fill="#d8362a"/></g><path d="M2 64l34-32 34 32-6 4-28-26-28 26zM58 50l36-34 36 34-6 4-30-28-30 28z" fill="${N}"/>${wins([20, 42], 72, 13, 15)}${wins([76, 100], 62, 13, 16)}${wins([134, 156], 76, 12, 14)}${wins([186, 205], 68, 11, 15)}<path d="M30 104h14v26H30zM87 98h15v32H87zM143 104h13v26h-13zM194 102h13v28h-13z" fill="${N}"/>`],
  boat: [130, 120, `<path d="M62 8h5v78h-5z" fill="#6b4226"/><path d="M70 14q38 26 38 60H70z" fill="#fff" stroke="${N}" stroke-width="1.5"/><path d="M59 24q-28 22-34 50h34z" fill="#ffd35c" ${W}/><path d="M8 82h114q-8 34-30 36H38Q16 116 8 82z" fill="#d8362a" ${W}/><path d="M10 88h110l-2 7H12z" fill="#fff"/>`],
  waves: [300, 50, `<path d="M0 50V24q15-22 32-6 6 8 18 4 14-22 32-6 6 8 18 4 14-22 32-6 6 8 18 4 14-22 32-6 6 8 18 4 14-22 32-6 6 8 18 4 14-22 32-4 8 8 18 6v28z" fill="#1f7f97" ${W}/><path d="M0 50V38q80 10 150 2t150 2v8z" fill="#17647a"/>`],
  window: [130, 150, `<path d="M61 110h8v40h-8z" fill="#fff"/><path d="M8 8h114v104H8z" fill="#6b4226" ${W}/><path d="M17 17h45v40H17zM68 17h45v40H68zM17 63h45v40H17zM68 63h45v40H68z" fill="#24496b"/><circle cx="94" cy="36" r="10" fill="#ffd35c"/>`],
  desk: [220, 100, `<path d="M14 34h192v12H14zM24 46h12v52H24zM184 46h12v52h-12zM128 46h56v34h-56z" fill="#8a5a34" ${W}/><path d="M150 62h12" stroke="#ffd35c" stroke-width="4"/><path d="M44 34V22h44v12zM50 22V12h36v10z" fill="#2f6f8f"/><path d="M50 12V4h30v8z" fill="#d8362a"/><path d="M146 34v-4h26v4zM157 30V14h4v16z" fill="${N}"/><path d="M144 16l8-14h14l8 14z" fill="#ffd35c"/>`],
  skyline: [240, 170, `<g ${W}><path d="M6 170V70h44v100z" fill="#3d6d8c"/><path d="M50 170V36l22-16 22 16v134z" fill="#24496b"/><path d="M94 170V84h46v86z" fill="#e07a5f"/><path d="M140 170V20h40v150z" fill="#2f6f8f"/><path d="M180 170V96h52v74z" fill="#5b4a7a"/></g>${[84, 106, 128, 150].map(y => wins([14, 32], y)).join('')}${[48, 70, 92, 114, 136].map(y => wins([58, 76], y)).join('')}${[98, 120, 142].map(y => wins([102, 121], y)).join('')}${[34, 56, 78, 100, 122, 144].map(y => wins([147, 164], y)).join('')}${[110, 134].map(y => wins([189, 211], y)).join('')}`],
  campus: [240, 150, `<g ${W}><path d="M10 64h220v86H10z" fill="#c8614a"/><path d="M74 60l46-34 46 34v90H74z" fill="#f3e3c3"/><path d="M106 26V8h28v18l-14-8z" fill="#c8614a"/></g><path d="M66 62l54-40 54 40z" fill="${N}"/><circle cx="120" cy="47" r="8" fill="#ffd35c"/><path d="M82 70h8v72h-8zM100 70h8v72h-8zM132 70h8v72h-8zM150 70h8v72h-8z" fill="#fff"/><path d="M112 104h16v46h-16z" fill="${N}"/>${wins([20, 42, 184, 206], 78, 14, 18)}${wins([20, 42, 184, 206], 112, 14, 18)}`],
  shelves: [170, 150, `<path d="M6 6h158v144H6z" fill="#8a5a34" ${W}/><path d="M14 14h142v36H14zM14 58h142v36H14zM14 102h142v38H14z" fill="#4f3019"/>${[50, 94, 140].map((y, r) => [18, 28, 41, 50, 62, 76, 86, 100, 110, 124, 134, 144].map((x, i) => `<path d="M${x} ${y}v-${22 + (i * 7 + r * 5) % 12}h8v${22 + (i * 7 + r * 5) % 12}z" fill="${['#d8362a', '#ffd35c', '#2f6f8f', '#f3e3c3', '#e07a5f', '#4d9078'][(i + r * 2) % 6]}"/>`).join('')).join('')}`],
  bar: [250, 150, `<g ${W}><path d="M24 8h202v70H24z" fill="#5b2333"/><path d="M8 88h234v62H8z" fill="#8a5a34"/></g><path d="M4 82h242v12H4z" fill="#5a3719"/><path d="M34 44h182v5H34z" fill="#3a1421"/>${[44, 62, 80, 98, 146, 164, 182, 200].map((x, i) => `<path d="M${x} 44V28h3v-8h5v8h3v16z" fill="${['#4d9078', '#ffd35c', '#d8362a', '#8fd3e0'][i % 4]}"/>`).join('')}<path d="M112 18h24l-12 13z" fill="none" stroke="#ff8fb1" stroke-width="3"/><path d="M124 31v9M116 41h16" stroke="#ff8fb1" stroke-width="3"/><path d="M30 104h54v36H30zM98 104h54v36H98zM166 104h54v36h-54z" fill="#6f4526"/>`],
  goal: [170, 110, `<path d="M14 110V20h142v90" fill="#fff" fill-opacity=".55"/><path d="M30 20v90M46 20v90M62 20v90M78 20v90M94 20v90M110 20v90M126 20v90M142 20v90M14 38h142M14 56h142M14 74h142M14 92h142" stroke="#8fa9b5" stroke-width="2"/><path d="M12 110V18h146v92" fill="none" stroke="#fff" stroke-width="14" stroke-linejoin="round"/><path d="M12 110V18h146v92" fill="none" stroke="#d8362a" stroke-width="8" stroke-linejoin="round"/>`],
  stands: [260, 110, `<path d="M6 110V20h248v90z" fill="#24496b" ${W}/>${[30, 54, 78].map((y, r) => Array.from({ length: 12 }, (_, i) => `<circle cx="${20 + i * 20 + (r % 2) * 6}" cy="${y}" r="7" fill="${['#ffd35c', '#d8362a', '#fff', '#8fd3e0', '#f08a4b'][(i + r) % 5]}"/>`).join('')).join('')}<path d="M6 90h248v20H6z" fill="#fff"/><path d="M6 96h248v5H6z" fill="#d8362a"/>`],
  trees: [220, 160, `<g ${W}><path d="M44 160v-26H8l24-34H16l22-32H26L50 24l24 44H62l22 32H68l24 34H56v26z" fill="#2f7a5b"/><path d="M164 160v-22h-32l22-32h-14l20-30h-12l22-42 22 42h-12l20 30h-14l22 32h-32v22z" fill="#245f4a"/><path d="M104 160v-30H78l32-66 32 66h-26v30z" fill="#4d9f6f"/></g>`],
  mountain: [240, 130, `<path d="M4 130L70 26l34 48 34-60 98 116z" fill="#5f7f95" ${W}/><path d="M70 26l18 26-12 8-10-8-12 6zM138 14l24 32-14 8-12-10-14 8z" fill="#fff"/><path d="M138 14l98 116h-70z" fill="#46647a" opacity=".6"/>`],
  castle: [230, 170, `<g ${W}><path d="M40 170V74h150v96z" fill="#9a8fb0"/><path d="M14 170V50h42v120zM174 170V50h42v120z" fill="#7d7199"/><path d="M92 170V34h46v136z" fill="#b3a9c7"/></g><path d="M8 52L35 10l27 42zM168 52l27-42 27 42zM86 36L115 2l29 34z" fill="#d8362a"/><path d="M100 170v-28q15-22 30 0v28z" fill="${N}"/>${wins([30, 190], 74, 10, 18)}${wins([110], 58, 10, 18)}${wins([66, 154], 98, 10, 16)}`],
  bed: [210, 110, `<g ${W}><path d="M8 110V10h20v100zM184 110V46h16v64z" fill="#8a5a34"/><path d="M24 58h162v36H24z" fill="#fff"/><path d="M74 48h112v46H74z" fill="#d8362a"/></g><path d="M74 48h112v12H74z" fill="#ff8f85"/><path d="M30 40h40q6 10 0 20H30z" fill="#ffd35c"/>`],
  sofa: [200, 100, `<g ${W}><path d="M28 14h144q10 0 10 12v44H18V26q0-12 10-12z" fill="#2f8f86"/><path d="M6 40q14-8 22 4v26h144V44q8-12 22-4v50H6z" fill="#24736c"/></g><path d="M30 60h68v14H30zM102 60h68v14h-68z" fill="#4db0a6"/><path d="M40 30h24v24H40z" fill="#ffd35c" transform="rotate(-8 52 42)"/><path d="M22 90h8v10h-8zM170 90h8v10h-8z" fill="${N}"/>`],
  car: [200, 90, `<path d="M8 72V48q0-8 14-9l24-3 24-24q4-4 12-4h50q8 0 13 6l20 22 22 5q10 3 10 13v18z" fill="#2f6f8f" ${W}/><path d="M58 36l18-18q2-2 6-2h18v20zM108 16h22q5 0 8 4l14 16h-44z" fill="#cdeaf2"/><path d="M182 48h12v9h-12z" fill="#ffd35c"/><circle cx="50" cy="72" r="16" fill="${N}"/><circle cx="50" cy="72" r="7" fill="#fff"/><circle cx="152" cy="72" r="16" fill="${N}"/><circle cx="152" cy="72" r="7" fill="#fff"/>`],
  party: [280, 130, `<path d="M8 130V8h6v122zM266 130V8h6v122z" fill="#8a5a34" ${W}/><path d="M11 14q130 62 258 0" fill="none" stroke="${N}" stroke-width="2.500"/>${[30, 62, 94, 126, 158, 190, 222, 250].map((x, i) => { const y = 14 + 31 * (1 - ((x - 140) / 129) ** 2); return `<path d="M${x - 11} ${y}h22l-11 26z" fill="${['#d8362a', '#ffd35c', '#2f8f86', '#ff8fb1'][i % 4]}" ${W}/>`; }).join('')}`],
  lamp: [60, 180, `<path d="M27 50h6v130h-6zM18 172h24v8H18z" fill="${N}" ${W}/><path d="M14 46l6-28h20l6 28z" fill="#ffd35c" stroke="${N}" stroke-width="3"/><path d="M16 18L30 6l14 12z" fill="${N}"/>`],
  heart: [90, 110, `<path d="M43 70h4v40h-4z" fill="#fff"/><path d="M45 82C4 54 4 10 27 10q13 0 18 14 5-14 18-14c23 0 23 44-18 72z" fill="#d8362a" ${W}/><path d="M20 26q3-9 11-8" fill="none" stroke="#ff9d94" stroke-width="5" stroke-linecap="round"/>`],
};

// Where a chapter happens, worked out from its places and summaries. Scenery goes at the back:
// [piece, across the spread -1..1, down the page 0..1, width in page widths].
const PLACES = [
  [/\b(harbou?r|sea|ocean|beach|island|dock|boats?|ships?|coast|pier|lake|yacht|sail\w*|tide)\b/gi, '#8fcbd6', [['houses', .4, .2, 1], ['lighthouse', -.76, .34, .34], ['boat', -.3, .4, .46], ['waves', -.42, .98, 1.1]]],
  [/\b(ice|hockey|rink|arena|stadium|pitch|game day|locker room|puck|match|playoffs?)\b/gi, '#d5edf5', [['stands', 0, .14, 1.7], ['goal', .55, .42, .62]]],
  [/\b(bar|pub|club|nightclub|tavern|cocktails?|whiskey|bartender|casino|speakeasy)\b/gi, '#e9b99a', [['bar', -.12, .3, 1.35], ['lamp', .82, .34, .3]], 'indoors'],
  [/\b(campus|college|university|school|class(room)?|lecture|dorm|professor|semester|academy|frat\w*|sorority)\b/gi, '#bfe0a8', [['campus', -.1, .2, 1.4], ['trees', .74, .4, .5]]],
  [/\b(library|bookshop|bookstore|books?hel(f|ves)|archive|study)\b/gi, '#ecd0a6', [['shelves', -.5, .24, .8], ['shelves', .4, .24, .8], ['desk', 0, .52, .7]], 'indoors'],
  [/\b(office|desk|boardroom|company|ceo|meeting|accounts?|ledger|clerk|police|precinct)\b/gi, '#f3c98f', [['window', -.56, .16, .46], ['window', .5, .16, .46], ['desk', 0, .5, .95]], 'indoors'],
  [/\b(bed(room)?|hotel|motel|sheets|pillow|mattress|suite|inn)\b/gi, '#f4c1c4', [['window', -.62, .16, .44], ['bed', .2, .36, 1], ['lamp', -.84, .5, .24]], 'indoors'],
  [/\b(castle|palace|king(dom)?|queen|throne|manor|prince(ss)?|dragon|fae|knight|tower)\b/gi, '#cfe0a6', [['castle', .1, .24, 1.15], ['trees', -.72, .38, .55]]],
  [/\b(forest|woods?|cabin|mountains?|trail|camp(fire|ing)?|ranch|farm|pack|wolf|wolves|lodge|snow\w*)\b/gi, '#b5d99b', [['mountain', .1, .12, 1.3], ['trees', -.62, .34, .72], ['trees', .72, .42, .5]]],
  [/\b(car|truck|highway|road ?trip|garage|driv(e|es|ing)|motorcycles?|bike|racing)\b/gi, '#cfd3d6', [['skyline', .1, .14, 1.3], ['car', -.36, .5, .8]]],
  [/\b(party|wedding|ball|gala|birthday|dance|festival|engagement|reception|halloween|christmas)\b/gi, '#f6c6d3', [['party', 0, .2, 1.8], ['houses', .1, .12, .8]]],
  [/\b(city|street|downtown|apartment|penthouse|loft|alley|rooftop|new york|london|chicago)\b/gi, '#d8d3e6', [['skyline', -.06, .2, 1.5], ['lamp', .82, .44, .28]]],
  [/\b(house|home|kitchen|living room|sofa|couch|porch|mansion)\b/gi, '#f3d9a4', [['window', -.62, .16, .46], ['window', .62, .16, .46], ['sofa', 0, .4, .95]], 'indoors'],
];
const ANYWHERE = ['#bfe0a8', [['houses', .3, .2, 1.05], ['trees', -.62, .3, .7]]];

const hash = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) >>> 0; return h; };
const pick = (list, n) => list[n % list.length];
export const COVERS = ['#c92f23', '#17607a', '#7a2f5c', '#b45309', '#2f6b4f', '#3b4a94'];
export const coverOf = p => pick(COVERS, hash(p.id));

// A paper person. Hair, skin, beard, glasses and so on follow the Codex notes when they say; the rest is
// chosen from the name, so somebody always looks like themselves.
export function person(e, i = hash(e.name)) { // i: their place in the cast, so no two people nearby wear the same coat
  const d = `${e.description || ''}`.toLowerCase(), h = hash(e.name);
  const has = re => re.test(d);
  const hair = has(/\b(red|ginger|auburn|copper)[\w -]{0,12}hair|redhead/) ? '#b5442a' : has(/\bblond|golden hair|platinum/) ? '#eec25c' : has(/\b(gr[ae]y|silver|white)[\w -]{0,12}hair/) ? '#c4c8cc'
    : has(/\b(black|raven|dark)[\w -]{0,12}hair/) ? '#1e1a1c' : has(/\b(pink)[\w -]{0,12}hair/) ? '#ef7fae' : has(/\b(blue)[\w -]{0,12}hair/) ? '#3f7fc4' : has(/\bbrown[\w -]{0,12}hair|brunette/) ? '#5f3a22' : pick(['#5f3a22', '#1e1a1c', '#8c4a26', '#3b2417'], h >>> 3);
  const skin = has(/\b(dark|black|ebony|deep brown)[\w -]{0,8}skin/) ? '#6f4630' : has(/\b(brown|olive|tan(ned)?|bronze)[\w -]{0,8}skin/) ? '#b57c55' : has(/\b(pale|fair|porcelain)\b/) ? '#f3cdb0' : pick(['#e9b48f', '#c98d68', '#8f5d3f', '#f0c4a2'], h >>> 5);
  const long = has(/\blong[\w -]{0,12}hair|\bshe\b|\bher\b|\bwoman\b|\bgirl\b|\bheroine\b/) && !has(/\bshort[\w -]{0,8}hair/);
  const coat = pick(['#ffc62e', '#d8362a', '#2f8f86', '#5b4a9a', '#e07a5f', '#2f6f8f', '#e0669a', '#4d9f6f'], i);
  const beard = has(/\bbeard|stubble|scruff/), specs = has(/\bglasses|spectacles/), hat = has(/\bhat\b|\bcap\b|beanie|stetson/), tatt = has(/tattoo|\bink(ed)?\b/);
  const first = (e.name || '?').trim().split(/\s+/)[0], tag = first.length > 9 ? first.slice(0, 8) + '…' : first;
  const tw = Math.max(34, tag.length * 9.6 + 12);
  return [90, 186, `<g transform="translate(5 34)">
    ${long ? `<path d="M22 30q-6 36 4 42h28q10-6 4-42z" fill="${hair}" ${W}/>` : ''}
    <g ${W}>${long ? `<path d="M25 112h12v38H20v-6zM43 112h12l5 32v6H43z" fill="${N}"/><path d="M40 46q19 1 21 19l5 57H14l5-57q2-18 21-19z" fill="${coat}"/>`
    : `<path d="M22 94h36l1 50 3 2v4H43l-3-40-3 40H18v-4l3-2z" fill="${N}"/><path d="M40 46q21 1 23 19l-3 35H20l-3-35q2-18 23-19z" fill="${coat}"/>`}</g>
    <path d="M19 66L8 98l8 3 8-22M61 66l11 32-8 3-8-22" fill="${coat}" stroke="${N}" stroke-opacity=".18" stroke-width="1.500"/><circle cx="12" cy="102" r="5" fill="${skin}"/><circle cx="68" cy="102" r="5" fill="${skin}"/>
    ${tatt ? `<path d="M10 90l5 2M12 84l5 2M70 90l-5 2M68 84l-5 2" stroke="${N}" stroke-width="2"/>` : ''}
    <path d="M32 47h16l-8 14z" fill="${pick(['#fff', '#f3e3c3', '#cdeaf2'], h >>> 2)}"/><path d="M40 62v${long ? 58 : 36}" stroke="${N}" stroke-opacity=".25" stroke-width="2"/>
    <circle cx="40" cy="31" r="14" fill="${skin}"/>
    <path d="${long ? 'M24 34q-3-24 16-24t16 24q-6-12-16-14-10 4-16 14z' : 'M25 29q-1-18 15-18t15 18q-5-8-15-8t-15 8z'}" fill="${hair}"/>
    ${beard ? `<path d="M27 33q1 15 13 15t13-15q-4 6-13 5-9 1-13-5z" fill="${hair}"/>` : ''}
    ${hat ? `<path d="M20 22q0-16 20-16t20 16z" fill="${N}"/><path d="M14 21h52v5H14z" fill="${N}"/>` : ''}
    ${e.role === 'villain' ? `<path d="M31 25l6 3M49 25l-6 3" stroke="${N}" stroke-width="2.200" stroke-linecap="round"/>` : ''}
    <circle cx="35" cy="32" r="1.800" fill="${N}"/><circle cx="45" cy="32" r="1.800" fill="${N}"/>
    ${specs ? `<g fill="none" stroke="${N}" stroke-width="1.700"><circle cx="34.500" cy="32" r="4.600"/><circle cx="45.500" cy="32" r="4.600"/></g>` : ''}
    <path d="${e.role === 'villain' ? 'M36 41q4-3 8 0' : 'M36 39q4 4 8 0'}" fill="none" stroke="${beard ? '#fff' : N}" stroke-width="1.900" stroke-linecap="round"/></g>
    <g><path d="M${45 - tw / 2} 2h${tw}v22h-${tw / 2 - 5}l-5 6-5-6h-${tw / 2 - 5}z" fill="#fff"/><text x="45" y="18.500" text-anchor="middle" font-family="Atkinson Hyperlegible,Verdana,sans-serif" font-weight="700" font-size="15" fill="${N}">${esc(tag)}</text></g>`];
}

const RABBIT = [120, 190, `<g ${W}><path d="M46 74C28 50 28 6 42 4c13-1 17 36 14 64zM74 74c18-24 18-68 4-70-13-1-17 36-14 64z" fill="#fff" stroke="${N}" stroke-width="1.500"/><path d="M30 190q-6-66 30-68t30 68z" fill="#fff"/></g>
  <path d="M46 64C36 46 36 18 42 17c6 0 8 26 8 45zM74 64c10-18 10-46 4-47-6 0-8 26-8 45z" fill="#f4a3a0"/><circle cx="60" cy="96" r="33" fill="#fff" stroke="${N}" stroke-width="1.500"/>
  <circle cx="47" cy="92" r="5" fill="${N}"/><circle cx="73" cy="92" r="5" fill="${N}"/><circle cx="49" cy="90" r="1.600" fill="#fff"/><circle cx="75" cy="90" r="1.600" fill="#fff"/><path d="M54 103h12l-6 6z" fill="#d8362a"/><path d="M60 109q-7 9-13 2M60 109q7 9 13 2" fill="none" stroke="${N}" stroke-width="2" stroke-linecap="round"/>
  <path d="M36 134L10 108M84 134l26-26" stroke="#fff" stroke-width="15" stroke-linecap="round"/><path d="M44 130l16 9 16-9v20l-16-9-16 9z" fill="#d8362a"/><circle cx="60" cy="139" r="5" fill="#a82319"/>`];

export const LOGO = `<svg class="logo" viewBox="0 0 100 100" aria-hidden="true"><path d="M0 0h100v100H0z" fill="#a9dbe3"/><path d="M38 60C24 40 24 10 35 8c10-1 13 24 12 44zM62 60c14-20 14-50 3-52-10-1-13 24-12 44z" fill="#fff"/><path d="M39 50c-7-12-8-30-4-32 4 0 6 16 6 30zM61 50c7-12 8-30 4-32-4 0-6 16-6 30z" fill="#f4a3a0"/><path d="M28 64c0-15 10-22 22-22s22 7 22 22v14H28z" fill="#fff"/><circle cx="41" cy="58" r="3.6" fill="${N}"/><circle cx="59" cy="58" r="3.6" fill="${N}"/><path d="M46 65h8l-4 4z" fill="#d8362a"/><path d="M6 64l44 13 44-13v22L50 97 6 86z" fill="#d8362a"/><path d="M11 61q24-1 39 12 15-13 39-12v19q-24-1-39 11-15-12-39-11z" fill="#fff"/><path d="M50 73v18" stroke="${N}" stroke-width="2.500"/><path d="M19 69q13 1 22 7M81 69q-13 1-22 7" fill="none" stroke="#a9c3cc" stroke-width="3" stroke-linecap="round"/></svg>`;

const svg = ([w, h, body]) => `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true">${body}</svg>`;

/** What stands up for one chapter: the ground colour, scenery, and who is there. */
export function sceneFor(p, chapter) {
  const scenes = chapter?.scenes || [];
  const text = [chapter?.title, ...scenes.flatMap(s => [s.title, s.summary])].filter(Boolean).join('\n');
  const prose = scenes.map(s => (s.html || '').replace(/<[^>]+>/g, ' ')).join(' ').slice(0, 6000);
  const found = mentionsIn(p.codex, text + '\n' + prose);
  const where = found.filter(e => e.type === 'location').map(e => `${e.name} ${e.description || ''}`).join(' ');
  const count = (re, s) => (s.match(re) || []).length;
  let best = null, top = 0;
  for (const [re, ground, back, indoors] of PLACES) {
    const n = count(re, text) * 3 + count(re, where) * 2 + Math.min(4, count(re, prose));
    if (n > top) { top = n; best = [ground, back, indoors]; }
  }
  const [ground, back, indoors] = best || ANYWHERE;
  const extra = [];
  const all = text + ' ' + prose;
  if (indoors) { /* no sky */ }
  else if (/\b(storm|rain\w*|thunder)\b/i.test(all)) extra.push(['cloud', -.3, .06, .5]);
  else if (/\b(night|midnight|moon\w*|dark)\b/i.test(all)) extra.push(['moon', -.28, .05, .38]);
  else extra.push(['sun', -.28, .05, .38]);
  if (scenes.some(s => s.spicy || s.romance || s.slow) || /\bkiss\w*\b/i.test(text)) extra.push(['heart', .3, .62, .26]);
  const povs = new Set(scenes.map(s => s.pov));
  const people = p.codex.filter(e => e.type === 'character' && (povs.has(e.id) || found.includes(e)))
    .sort((a, b) => povs.has(b.id) - povs.has(a.id)).slice(0, 6);
  return { ground, back: [...extra, ...back], people };
}

const at = (x, y, w, i, inner, attrs = '') => `<div class="pop" ${attrs} style="left:calc(var(--w)*${x});top:calc(var(--h)*${y});width:calc(var(--w)*${w});--d:${(.07 * i).toFixed(2)}s">${inner}</div>`;

function spread(p, chapter) {
  const s = sceneFor(p, chapter);
  const n = s.people.length, size = n > 4 ? .3 : .36;
  const cast = p.codex.filter(e => e.type === 'character');
  let i = 0;
  return `<div class="pb-ground" style="background:${s.ground}"></div>
    ${s.back.map(([k, x, y, w]) => at(x, y, w, i++, svg(CUT[k]))).join('')}
    ${s.people.map((e, k) => { const x = n === 1 ? .25 : -.74 + 1.48 * k / (n - 1); return at(x.toFixed(2), k % 2 ? .88 : .74, size, i++, svg(person(e, cast.indexOf(e))), `data-who="${esc(e.id)}"`); }).join('')}`;
}

const open = new Map(); // book id -> chapter it is open at, until the app closes

/** The book itself. The public front page uses it too. Call mountPopup on the same place once it is on the page. */
export function popupBook(p) {
  const cover = p ? coverOf(p) : COVERS[0];
  return `<section class="pb" aria-label="Pop-up book">
    <div class="pb-stage" id="pb-stage">
      <div class="pb-table"></div>
      <div class="pb-book" id="pb-book" style="--cover:${cover}">
        <div class="pb-board"></div><div class="pb-block"></div><div class="pb-edge"></div>
        <div class="pb-leaf pb-turn" id="pb-turn"><div class="f"></div><div class="b"></div></div>
        <div class="pb-leaf pb-cover"><div class="f">${LOGO}<b>${esc(p ? p.title : 'Your first book')}</b></div><div class="b"></div></div>
        <div id="pb-pops"></div>
      </div>
      <div class="pb-confetti" id="pb-confetti" aria-hidden="true"></div>
    </div>
    <div class="pb-cap" id="pb-cap" aria-live="polite"></div>
    <div class="pb-act" id="pb-act"></div>
  </section>`;
}

const wait = ms => new Promise(r => setTimeout(r, ms));

export function mountPopup(root, p, { openNow = false, demo = false } = {}) {
  const $ = s => root.querySelector(s);
  const book = $('#pb-book'), stage = $('#pb-stage'), pops = $('#pb-pops');
  const chapters = p ? chaptersOf(p) : [];
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let now = -1, busy = false;
  const last = Math.max(0, chapters.length - 1);

  function words(note = '') {
    const c = chapters[now];
    const cap = $('#pb-cap'), act = $('#pb-act');
    if (now < 0) {
      cap.innerHTML = p ? '' : '<p>Tap it to see what is inside.</p>';
      act.innerHTML = `<button class="btn btn-gold" data-pb="next">Open the book</button>`;
      return;
    }
    if (!p) {
      cap.innerHTML = `<h2 class="display">Tell me who is in it</h2><p>Name your characters and say roughly what happens. Each chapter you plan will stand up in here, with your people in it.</p>`;
      act.innerHTML = `<button class="btn btn-outline" data-pb="close">Close the book</button><button class="btn btn-gold" data-act="new-book">Start a new book</button>`;
      return;
    }
    const people = sceneFor(p, c).people;
    const line = note || esc((c?.scenes || []).map(s => s.summary).find(s => (s || '').trim())?.slice(0, 180) || '') || 'Nothing planned here yet. Say what happens on the Plan page and it will appear in the book.';
    const target = c?.scenes.find(s => !s.words) || c?.scenes[0];
    cap.innerHTML = `<h2 class="display">${esc(c?.title || p.title)}</h2><p>${line}</p>
      ${people.length ? `<div class="pb-people">${people.map(e => `<button class="link-btn" data-pb-who="${esc(e.id)}">${esc(e.name)}</button>`).join('')}</div>` : ''}`;
    act.innerHTML = `<button class="btn btn-outline" data-pb="prev">${now ? 'Back' : 'Close'}</button>
      ${chapters.length > 3 ? `<select class="field sm" data-pb="jump" aria-label="Go to chapter">${chapters.map((x, i) => `<option value="${i}" ${i === now ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select>` : ''}
      ${demo ? '' : target ? `<a class="btn btn-gold" href="#/b/${p.id}/write/${target.id}">Write this chapter</a>` : `<a class="btn btn-gold" href="#/b/${p.id}/plan">Open the plan</a>`}
      ${now < last ? `<button class="btn ${demo ? 'btn-gold' : 'btn-outline'}" data-pb="next">Next chapter</button>` : ''}`;
  }

  // Paper hearts, stars and letters thrown out of the book.
  function confetti(x = 50, y = 62) {
    if (calm) return;
    const box = $('#pb-confetti');
    const shapes = ['<path d="M10 18C-2 9 1 1 6 1q3 0 4 4 1-4 4-4c5 0 8 8-4 17z"/>', '<path d="M10 0l3 7 7 .600-5.500 5 1.700 7.400-6.200-4-6.200 4 1.700-7.400L0 7.600 7 7z"/>', '<text y="17" font-size="20" font-weight="700" font-family="Sansita Swashed,Georgia,serif">B</text>', '<path d="M2 4h16v12H2z"/>'];
    const colours = ['#d8362a', '#ffd35c', '#fff', '#ff8fb1', '#2f6f8f', '#f08a4b'];
    for (let i = 0; i < 26; i++) {
      const el = document.createElement('span');
      el.innerHTML = `<svg viewBox="0 0 20 20" width="${14 + i % 4 * 4}" fill="${colours[i % 6]}">${shapes[i % 4]}</svg>`;
      el.style.left = x + '%'; el.style.top = y + '%';
      box.append(el);
      const a = (-165 + 150 * (i / 25)) * Math.PI / 180, r = 130 + (i * 53) % 130;
      const dx = Math.cos(a) * r, dy = Math.sin(a) * r, spin = (i % 2 ? 1 : -1) * (180 + i * 20);
      el.animate([{ transform: 'translate(-50%,-50%) scale(.2)', opacity: 1 }, { transform: `translate(${dx}px,${dy}px) rotate(${spin}deg)`, opacity: 1, offset: .45, easing: 'ease-in' }, { transform: `translate(${dx * 1.25}px,${dy + 230}px) rotate(${spin * 2}deg)`, opacity: 0 }],
        { duration: 1500 + (i % 5) * 160, easing: 'cubic-bezier(.1,.7,.3,1)' }).onfinish = () => el.remove();
    }
  }

  const redraw = () => { pops.innerHTML = p ? spread(p, chapters[now])
    + at(sceneFor(p, chapters[now]).people.length % 2 ? .24 : 0, .3, .26, 9, svg(RABBIT), 'data-rabbit') : `<div class="pb-ground" style="background:#bfe0a8"></div>` + [['sun', -.4, .08, .4], ['houses', .4, .2, 1], ['trees', -.66, .32, .7]].map((x, i) => at(x[1], x[2], x[3], i, svg(CUT[x[0]]))).join('') + at(0, .78, .62, 4, svg(RABBIT), 'data-rabbit');
    pops.offsetWidth; };

  async function to(i) {
    if (busy) return;
    busy = true;
    const from = now; now = i;
    if (p) { if (i < 0) open.delete(p.id); else open.set(p.id, i); }
    words();
    if (from >= 0) { book.classList.remove('up'); await wait(calm ? 0 : 360); }
    if (i < 0) { book.classList.remove('open'); await wait(calm ? 0 : 700); }
    else if (from < 0) {
      // The trick: the rabbit bursts out first, then ducks down and the chapter stands up behind it.
      pops.innerHTML = calm ? '' : at(0, .62, .8, 0, svg(RABBIT), 'data-rabbit');
      book.classList.add('open');
      await wait(calm ? 0 : 800);
      if (!root.isConnected || !book.isConnected) return;
      if (!calm) { book.classList.add('up'); confetti(); await wait(p ? 1250 : 700); if (p) { book.classList.remove('up'); await wait(330); } }
      if (p || calm) { redraw(); book.classList.add('up'); } else redraw();
    } else {
      const t = $('#pb-turn');
      if (!calm) {
        t.style.transition = 'none'; t.classList.toggle('go', i < from); t.style.opacity = 1; t.offsetWidth; t.style.transition = '';
        t.classList.toggle('go', i > from); await wait(850);
        if (!book.isConnected) return;
        t.style.transition = 'none'; t.style.opacity = ''; t.classList.remove('go'); t.offsetWidth;
      }
      redraw(); book.classList.add('up');
    }
    await wait(calm ? 0 : 350);
    busy = false;
  }

  function hop(el) { el.classList.remove('hop'); el.offsetWidth; el.classList.add('hop'); }
  function meet(id) {
    const e = p?.codex.find(x => x.id === id), el = [...pops.querySelectorAll('[data-who]')].find(x => x.dataset.who === id);
    if (el) hop(el);
    if (e) words(`<b>${esc(e.name)}.</b> ${esc((e.description || 'No notes about them yet.').slice(0, 170))}${demo ? '' : ` <a href="#/b/${p.id}/codex/${e.id}">Open in the Codex</a>`}`);
  }

  // Drag to look around; a tap opens the book, makes a character hop, or sets the rabbit off.
  let start = null, turn = -6, base = -6, moved = false;
  const aim = d => { turn = Math.max(-50, Math.min(50, d)); book.style.setProperty('--turn', turn + 'deg'); };
  aim(-6);
  stage.onpointerdown = e => { start = e.clientX; base = turn; moved = false; };
  stage.onpointermove = e => {
    if (start === null) return;
    const d = e.clientX - start;
    if (!moved && Math.abs(d) > 6) { moved = true; stage.setPointerCapture(e.pointerId); book.classList.add('drag'); }
    if (moved) aim(base - d * .25);
  };
  stage.onpointerup = stage.onpointercancel = () => { start = null; book.classList.remove('drag'); };
  stage.onpointerleave = () => { if (!moved) start = null; };
  stage.onclick = e => {
    if (moved) { moved = false; return; }
    if (now < 0) { to(0); return; }
    const pop = e.target.closest('.pop');
    if (pop?.dataset.who) meet(pop.dataset.who);
    else if (pop && 'rabbit' in pop.dataset) { hop(pop); const b = stage.getBoundingClientRect(); confetti((e.clientX - b.left) / b.width * 100, (e.clientY - b.top) / b.height * 100); }
    else if (pop) hop(pop);
  };
  $('.pb').addEventListener('click', e => {
    const who = e.target.closest('[data-pb-who]');
    if (who) { meet(who.dataset.pbWho); return; }
    const b = e.target.closest('button[data-pb]')?.dataset.pb;
    if (b === 'next') to(now + 1); else if (b === 'prev') to(now - 1); else if (b === 'close') to(-1);
  });
  $('.pb').addEventListener('change', e => { if (e.target.dataset.pb === 'jump') to(Number(e.target.value)); });

  const was = p && open.get(p.id);
  if (was !== undefined && was !== false && chapters[was] && !openNow) { // back on this page: show it as it was left
    now = was; words(); book.classList.add('open'); redraw(); book.classList.add('up');
  } else { words(); if (openNow) setTimeout(() => { if (book.isConnected) to(0); }, 250); }
}
