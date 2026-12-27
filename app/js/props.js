// The story things that spring out of the pop-up book: a sword, a heart, a football and so on.
// Which ones come out depends on the words in the chapter first, then on the book's genre. With neither to go on,
// the base is dark romance: a rose, a dagger, a heart.
const W = 'stroke="#f3e8df" stroke-width="3" stroke-linejoin="round" paint-order="stroke"'; // the white cut edge of the paper
const N = '#160c11';

// Every drawing fits a 100 by 100 square. [words that call for it, genres it suits, drawing]
export const PROPS = {
  sword: [/\b(swords?|blades?|knights?|duel\w*|battles?|warriors?|war|armou?r|fight(s|ing)?)\b/gi, /fantasy|romantasy|fae|adventure|historical/i,
    `<g transform="rotate(28 50 50)"><path d="M50 0l9 13v52H41V13z" fill="#dfe9ee" ${W}/><path d="M50 0l9 13v52h-9z" fill="#a9bcc7"/><path d="M26 63h48v9H26z" fill="#dda945" ${W}/><path d="M45 72h10v17H45z" fill="#7a3f22" ${W}/><circle cx="50" cy="93" r="6.500" fill="#dda945" ${W}/></g>`],
  heart: [/\b(kiss\w*|love[sd]?|lovers?|hearts?|crush|dating|romance|flirt\w*|falls? for)\b/gi, /romance|romcom|romantasy|erotica|slow burn|second chance|lovers|sunshine/i,
    `<path d="M50 92C-6 54 2 8 30 8q14 0 20 17Q56 8 70 8c28 0 36 46-20 84z" fill="#b9152f" ${W}/><path d="M17 32q3-12 14-11" fill="none" stroke="#e8697a" stroke-width="7" stroke-linecap="round"/>`],
  football: [/\b(football|quarterback|touchdowns?|linebacker|wide receiver|running back|end zone|super bowl)\b/gi, /sports/i,
    `<g transform="rotate(-28 50 50)"><path d="M2 50Q50-6 98 50 50 106 2 50z" fill="#9a4f2b" ${W}/><path d="M2 50q48 56 96 0-48 26-96 0z" fill="#7d3d1f"/><path d="M20 32q8 18 0 36M80 32q-8 18 0 36" fill="none" stroke="#fff" stroke-width="5"/><path d="M34 46h32M40 39v14M50 39v14M60 39v14" stroke="#fff" stroke-width="4" stroke-linecap="round"/></g>`],
  soccer: [/\b(soccer|striker|midfielder|free kick|world cup|premier league)\b/gi, null,
    `<circle cx="50" cy="50" r="42" fill="#fff" stroke="${N}" stroke-width="3"/><path d="M50 33l17 12-6 20H39l-6-20zM50 8l13 9-13 9-13-9zM90 38l-3 17-14-7 2-15zM10 38l3 17 14-7-2-15zM74 84l-16 7-1-15 13-6zM26 84l16 7 1-15-13-6z" fill="${N}"/>`],
  hockey: [/\b(hockey|puck|rink|goalie|power play|face-?off|skates?|skating|ice)\b/gi, null,
    `<path d="M80 2l11 5-36 74q-3 7-11 7H12q-6 0-6-7t6-7h28z" fill="#c98a4b" ${W}/><path d="M12 74h22l-7 14H12q-6 0-6-7t6-7z" fill="${N}"/><path d="M80 2l11 5-9 18-10-5z" fill="#b9152f"/><path d="M62 78q16-7 32 0v10q-16 8-32 0z" fill="${N}" ${W}/><ellipse cx="78" cy="78" rx="16" ry="5" fill="#33526b"/>`],
  basketball: [/\b(basketball|hoops|slam dunk|point guard|free throws?)\b/gi, null,
    `<circle cx="50" cy="50" r="43" fill="#ef7d32" ${W}/><path d="M50 7v86M7 50h86M20 19q26 31 0 62M80 19q-26 31 0 62" fill="none" stroke="${N}" stroke-width="3.500"/>`],
  baseball: [/\b(baseball|pitchers?|home run|shortstop|batter)\b/gi, null,
    `<circle cx="50" cy="50" r="42" fill="#fff" stroke="${N}" stroke-width="2.500"/><path d="M23 18q24 32 0 64M77 18q-24 32 0 64" fill="none" stroke="#b9152f" stroke-width="3.500"/><path d="M25 32l10-5M29 44l11-2M29 56l11 2M25 68l10 5M75 32l-10-5M71 44l-11-2M71 56l-11 2M75 68l-10 5" stroke="#b9152f" stroke-width="3.500" stroke-linecap="round"/>`],
  crown: [/\b(kings?|queens?|princes?|princess(es)?|thrones?|royal\w*|crown\w*|kingdom|palace|heir)\b/gi, /romantasy|fae|historical|dark romance|mafia/i,
    `<path d="M10 84L4 26l24 22L50 10l22 38 24-22-6 58z" fill="#dda945" ${W}/><path d="M9 74h82l-1 12H10z" fill="#b37d28"/><circle cx="50" cy="60" r="7" fill="#b9152f"/><circle cx="27" cy="63" r="5" fill="#463a5c"/><circle cx="73" cy="63" r="5" fill="#463a5c"/>`],
  rose: [/\b(roses?|flowers?|bouquet|gardens?|petals|thorns?|valentine'?s?)\b/gi, /dark romance|historical romance|slow burn|gothic/i,
    `<path d="M47 48h6v18l9-5-9 12v25h-6V84l-9 5 9-13z" fill="#2b4e3a" ${W}/><path d="M50 82q4-22 30-20-4 22-30 20zM50 72q-6-18-28-14 6 20 28 14z" fill="#3f6a4c" ${W}/><path d="M50 58C24 58 18 38 24 20l12 6L50 6l14 20 12-6c6 18 0 38-26 38z" fill="#b9152f" ${W}/><path d="M36 26q2 20 14 20t14-20q-6 9-14 9t-14-9z" fill="#7c0d1f"/>`],
  ring: [/\b(engage(d|ment)|weddings?|propos(e|es|ed|al)|marr(y|ied|iage)|fianc[eé]e?|vows|bride|groom)\b/gi, /fake dating|billionaire/i,
    `<circle cx="50" cy="64" r="28" fill="none" stroke="#fff" stroke-width="17"/><circle cx="50" cy="64" r="28" fill="none" stroke="#dda945" stroke-width="11"/><path d="M32 6h36l12 13-30 28-30-28z" fill="#8fd3e0" ${W}/><path d="M20 19h60L50 47z" fill="#4fb0c6"/><path d="M38 19l12 28 12-28L50 6z" fill="#cdeaf2"/>`],
  letter: [/\b(letters?|notes?|envelope|post ?card|diary|journal|emails?|invitations?)\b/gi, /contemporary|literary|women's|christian|epistolary/i,
    `<g transform="rotate(-8 50 50)"><path d="M6 22h88v60H6z" fill="#fff6e0" stroke="${N}" stroke-width="2.500"/><path d="M6 82l34-34h20l34 34z" fill="#f3e3c3"/><path d="M6 22l44 36 44-36z" fill="#ffe9b8" stroke="${N}" stroke-width="2.500" stroke-linejoin="round"/><circle cx="50" cy="54" r="10" fill="#b9152f"/></g>`],
  key: [/\b(keys?|locked|unlock\w*|secrets?|hidden|vault|attic|safe house)\b/gi, /mystery|suspense|gothic|forced proximity/i,
    `<g transform="rotate(35 50 50)"><path d="M45 40h10v56H45zM55 70h16v9H55zM55 84h12v9H55z" fill="#b37d28" ${W}/><circle cx="50" cy="24" r="21" fill="#dda945" ${W}/><circle cx="50" cy="24" r="9" fill="#f3e8df" ${W}/></g>`],
  magnifier: [/\b(clues?|detectives?|investigat\w*|murder\w*|evidence|proof|suspects?|cases?|police|missing)\b/gi, /mystery|crime|thriller/i,
    `<path d="M60 64l9-9 27 28q4 5-1 10t-10 1z" fill="#7a3f22" ${W}/><circle cx="40" cy="38" r="34" fill="${N}" ${W}/><circle cx="40" cy="38" r="25" fill="#cdeaf2"/><path d="M24 36q2-13 14-15" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/>`],
  dagger: [/\b(kni(fe|ves)|daggers?|stab\w*|blood\w*|kill\w*|assassins?|mafia|betray\w*|revenge|threat\w*)\b/gi, /thriller|crime|horror|mafia|dark romance|suspense/i,
    `<g transform="rotate(-30 50 50)"><path d="M50 100L39 78V42h22v36z" fill="#dfe9ee" ${W}/><path d="M50 100l11-22V42H50z" fill="#a9bcc7"/><path d="M27 34h46v9H27z" fill="#b37d28" ${W}/><path d="M43 8h14v26H43z" fill="${N}" ${W}/><circle cx="50" cy="7" r="7" fill="#b9152f" ${W}/></g>`],
  skull: [/\b(skulls?|death|dead|dies|died|graves?|funeral|bones?|villain|devil|sins?)\b/gi, /dark romance|horror|mafia/i,
    `<path d="M50 6c30 0 42 20 40 40-1 12-8 14-10 22v8H66v14H34V76H20v-8c-2-8-9-10-10-22C8 26 20 6 50 6z" fill="#f3e8df" stroke="${N}" stroke-width="2.500" stroke-linejoin="round"/><path d="M34 40q12-2 12 9t-12 11-13-9 13-11zM66 40q-12-2-12 9t12 11 13-9-13-11z" fill="${N}"/><path d="M50 58l6 11H44zM43 78v12M50 78v12M57 78v12" fill="${N}" stroke="${N}" stroke-width="2.500"/>`],
  candle: [/\b(candles?|candlelight|dark(ness)?|midnight|shadows?|chapel|church|ritual|cellar|basement)\b/gi, /dark romance|gothic|historical|horror/i,
    `<path d="M50 2q15 17 0 28-15-11 0-28z" fill="#e9b45c" ${W}/><path d="M50 14q6 8 0 14-6-6 0-14z" fill="#b9152f"/><path d="M36 34h28v48H36z" fill="#f3e8df" stroke="${N}" stroke-width="2"/><path d="M36 34h28v12q-4 8-7 0-3 16-8 2-4 9-7 0-4 5-6-1z" fill="#cdb9a8"/><path d="M18 80h64q-3 16-20 16H38q-17 0-20-16z" fill="#b37d28" ${W}/>`],
  chain: [/\b(chains?|cuffs?|handcuff\w*|captive|prison\w*|kidnap\w*|trapped|cages?|obsess\w*|possess\w*)\b/gi, /dark romance|mafia|crime/i,
    `<g transform="rotate(-32 50 50)" fill="none"><g stroke="#f3e8df" stroke-width="17"><path d="M10 38h22q12 0 12 12t-12 12H10Q-2 62-2 50t12-12zM68 38h22q12 0 12 12t-12 12H68q-12 0-12-12t12-12z"/></g><path d="M32 50h36" stroke="#f3e8df" stroke-width="16" stroke-linecap="round"/><path d="M10 38h22q12 0 12 12t-12 12H10Q-2 62-2 50t12-12zM68 38h22q12 0 12 12t-12 12H68q-12 0-12-12t12-12z" stroke="#7d747d" stroke-width="10"/><path d="M32 50h36" stroke="#a79ea6" stroke-width="9" stroke-linecap="round"/></g>`],
  ghost: [/\b(ghosts?|haunt\w*|spirits?|s[eé]ance|graveyard|undead)\b/gi, /horror|paranormal/i,
    `<path d="M14 94V46Q14 6 50 6t36 40v48l-12-10-12 10-12-10-12 10-12-10z" fill="#fff" stroke="${N}" stroke-width="2.500" stroke-linejoin="round"/><ellipse cx="38" cy="42" rx="5" ry="8" fill="${N}"/><ellipse cx="62" cy="42" rx="5" ry="8" fill="${N}"/><ellipse cx="50" cy="62" rx="6" ry="8" fill="${N}"/>`],
  wolf: [/\b(wolf|wolves|pack|shifters?|alpha|luna|omega|werewol\w+|howl\w*)\b/gi, /shifter|paranormal/i,
    `<path d="M12 4l22 20h32L88 4l4 48-18 18-24 26-24-26L8 52z" fill="#6d8496" ${W}/><path d="M50 40l24 30-24 26-24-26z" fill="#eef3f5"/><path d="M19 17l13 13-14 10zM81 17L68 30l14 10z" fill="${N}"/><path d="M27 46l14 4-4 7zM73 46l-14 4 4 7z" fill="#dda945"/><path d="M41 78h18l-9 10z" fill="${N}"/>`],
  rocket: [/\b(space(ship)?|rockets?|planets?|galaxy|aliens?|starships?|orbit|astronauts?|mars)\b/gi, /science fiction|dystopian/i,
    `<g transform="rotate(24 50 50)"><path d="M38 78h24L50 100z" fill="#dda945" ${W}/><path d="M30 50L12 72v14l20-8zM70 50l18 22v14l-20-8z" fill="#b9152f" ${W}/><path d="M50 0q24 24 20 80H30Q26 24 50 0z" fill="#fff" stroke="${N}" stroke-width="2"/><path d="M50 0q11 11 16 27H34Q39 11 50 0z" fill="#b9152f"/><circle cx="50" cy="44" r="10" fill="#4fb0c6" stroke="${N}" stroke-width="4"/></g>`],
  cowboy: [/\b(cowboys?|ranch\w*|saloon|sheriff|rodeo|horses?|outlaws?)\b/gi, /western/i,
    `<path d="M2 58q6-12 22-4l6-28q4-18 20-10 16-8 20 10l6 28q16-8 22 4-10 26-48 26T2 58z" fill="#a8683a" ${W}/><path d="M26 47q24 11 48 0l3 11q-27 12-54 0z" fill="#b9152f"/><path d="M2 58q10 26 48 26t48-26q-14 14-48 14T2 58z" fill="#83502a"/>`],
  potion: [/\b(magic\w*|spells?|witch\w*|potions?|curs(e|ed|es)|wizards?|sorcer\w+|poison\w*|enchant\w*)\b/gi, /fantasy|romantasy|paranormal|fae/i,
    `<path d="M38 18h24v22l26 38q8 18-12 18H24Q4 96 12 78l26-38z" fill="#e6f5f8" stroke="${N}" stroke-width="2.500" stroke-linejoin="round"/><path d="M27 60h46l12 19q6 13-9 13H24q-15 0-9-13z" fill="#5a2a6c"/><circle cx="38" cy="74" r="5" fill="#c39be0"/><circle cx="58" cy="80" r="7" fill="#c39be0"/><circle cx="54" cy="66" r="3" fill="#c39be0"/><path d="M36 4h28v15H36z" fill="#a8683a" ${W}/>`],
  cocktail: [/\b(bars?|drinks?|drunk|cocktails?|whiskey|wine|champagne|party|pub|club)\b/gi, /romcom|comedy/i,
    `<path d="M46 56h8v34h20v7H26v-7h20z" fill="#cdeaf2" ${W}/><path d="M4 12h92L50 62z" fill="#e6f5f8" stroke="${N}" stroke-width="2.500" stroke-linejoin="round"/><path d="M18 25h64L50 59z" fill="#c93a5a"/><path d="M70 2l-24 42" stroke="${N}" stroke-width="3"/><circle cx="62" cy="18" r="8" fill="#b9152f" ${W}/>`],
  coffee: [/\b(coffee|caf[eé]|latte|breakfast|bakery|barista|tea|diner)\b/gi, /small-town|cozy|women's|contemporary/i,
    `<path d="M70 48h12q14 0 12 15T74 78h-6v-9h6q9 0 10-7t-5-5h-9z" fill="#463a5c" ${W}/><path d="M12 40h62v36q0 18-18 18H30q-18 0-18-18z" fill="#463a5c" ${W}/><path d="M12 40h62v8H12z" fill="#5f3a22"/><path d="M30 30q-8-8 0-15t0-13M46 30q-8-8 0-15t0-13M62 30q-8-8 0-15t0-13" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>`],
  suitcase: [/\b(mov(es|ed|ing)|move-in|travel\w*|trips?|arriv\w+|airport|luggage|suitcases?|leav(es|ing)|road ?trip|vacation)\b/gi, /adventure|holiday/i,
    `<path d="M36 24V8h28v16" fill="none" stroke="#fff" stroke-width="13"/><path d="M36 24V8h28v16" fill="none" stroke="${N}" stroke-width="7"/><path d="M6 24h88v66H6z" fill="#7a3a2a" ${W}/><path d="M20 24h9v66h-9zM71 24h9v66h-9z" fill="#7a3f22"/><circle cx="50" cy="50" r="11" fill="#dda945"/><path d="M38 68h24v12H38z" fill="#cdeaf2"/>`],
  guitar: [/\b(guitars?|bands?|songs?|sings?|singer|concerts?|music\w*|rock ?star|on tour)\b/gi, null,
    `<g transform="rotate(32 50 50)"><path d="M45 6h10v50H45z" fill="#5f3a22" ${W}/><path d="M42-4h16v14H42z" fill="${N}" ${W}/><path d="M50 42q18-2 18 12 0 7 5 11 7 6 7 15 0 20-30 20T20 80q0-9 7-15 5-4 5-11 0-14 18-12z" fill="#b9152f" ${W}/><circle cx="50" cy="66" r="9" fill="${N}"/><path d="M40 84h20v5H40z" fill="${N}"/><path d="M47 6v78M53 6v78" stroke="#fff" stroke-width="1.200"/></g>`],
  snowflake: [/\b(snow\w*|blizzard|winter|christmas|frozen|ski\w*|holidays?)\b/gi, /holiday/i,
    `<g fill="none" stroke-linecap="round" stroke-linejoin="round">${[['#fff', 15], ['#2f8fb0', 8]].map(([c, w]) => `<g stroke="${c}" stroke-width="${w}">${[0, 60, 120].map(a => `<path transform="rotate(${a} 50 50)" d="M50 8v84M38 14l12 12 12-12M38 86l12-12 12 12"/>`).join('')}</g>`).join('')}</g>`],
  gem: [/\b(billion\w*|millions?|money|ceo|diamonds?|jewel\w*|heist|stolen|treasure|fortune|gold)\b/gi, /billionaire|adventure|crime/i,
    `<path d="M24 12h52l22 26-48 56L2 38z" fill="#4fb0c6" ${W}/><path d="M24 12l12 26H2zM76 12L64 38h34z" fill="#8fd3e0"/><path d="M36 38l14-26 14 26z" fill="#e6f5f8"/><path d="M36 38h28L50 94z" fill="#2f8fb0"/>`],
  mask: [/\b(masks?|masquerade|ball|gala|disguise\w*|theat(re|er)|stage|pretend\w*|fake|undercover)\b/gi, /comedy|fake dating|literary|dark romance/i,
    `<path d="M4 28q22-12 46 2 24-14 46-2 4 40-22 44-14 2-24-16-10 18-24 16Q0 68 4 28z" fill="#2b1a24" ${W}/><path d="M18 44q12-10 24 4-12 12-24-4zM82 44q-12-10-24 4 12 12 24-4z" fill="#fff"/><path d="M50 30l7 9-7 9-7-9z" fill="#dda945"/><path d="M50 26q-8-14 0-24 8 10 0 24zM42 26Q28 18 28 6q14 4 14 20zM58 26q14-8 14-20-14 4-14 20z" fill="#c93a5a" ${W}/>`],
  book: [/\b(books?|librar\w+|novels?|stud(y|ies|ying)|read(s|ing)?|exams?|class(es)?|professor)\b/gi, /literary|contemporary|historical|christian/i,
    `<g transform="rotate(-10 50 50)"><path d="M14 8h66q8 0 8 8v76H22q-8 0-8-8z" fill="#6b1b38" ${W}/><path d="M22 78h62v10H22q-4 0-4-5t4-5z" fill="#fffdf6"/><path d="M26 8v70" stroke="#4b1325" stroke-width="4"/><path d="M57 58c-20-14-17-30-7-30q5 0 7 7 2-7 7-7c10 0 13 16-7 30z" fill="#dda945"/></g>`],
};

const count = (re, s) => (s.match(re) || []).length;

/** The things that suit this writing, best first. `say` is what the writer planned, `prose` the pages themselves. */
export function propsFor(p, say, prose, n, turn = 0, lovely = false) {
  const names = Object.keys(PROPS);
  const score = k => count(PROPS[k][0], say) * 3 + Math.min(3, count(PROPS[k][0], prose)) + (k === 'heart' && lovely ? 4 : 0);
  const said = names.map(k => [k, score(k)]).filter(x => x[1]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
  const genre = [...(p?.genre?.genres || []), ...(p?.genre?.flavours || [])].join(', ');
  const suits = genre ? names.filter(k => PROPS[k][1]?.test(genre)) : [];
  // A sports book gets its own sport, going by the whole plan, not always a football.
  const ball = suits.indexOf('football');
  if (ball >= 0) {
    const plan = [...p.codex.map(e => e.description), ...p.acts.flatMap(a => a.chapters.flatMap(c => c.scenes.map(s => s.summary)))].filter(Boolean).join('\n');
    suits[ball] = ['football', 'hockey', 'soccer', 'basketball', 'baseball'].map(k => [k, count(PROPS[k][0], plan)]).sort((x, y) => y[1] - x[1])[0][0];
  }
  const at = suits.length ? turn % suits.length : 0; // start somewhere new each chapter, so they are not all the same
  return [...new Set([...said, ...suits.slice(at), ...suits.slice(0, at), 'rose', 'dagger', 'heart', 'crown', 'mask'])].slice(0, n);
}

/** One thing standing on a folded paper spring. */
export function onSpring(k, len = 80) {
  const folds = Math.max(2, Math.round(len / 16)), step = len / folds;
  const zig = Array.from({ length: folds + 1 }, (_, i) => `${i ? 'L' : 'M'}${i % 2 ? 60 : 40} ${(90 + i * step).toFixed(1)}`).join('');
  return `<svg viewBox="0 0 100 ${90 + len}" aria-hidden="true"><path d="${zig}" fill="none" stroke="${N}" stroke-opacity=".35" stroke-width="13" stroke-linejoin="round"/><path d="${zig}" fill="none" stroke="#d9c9be" stroke-width="9" stroke-linejoin="round"/>${PROPS[k][2]}</svg>`;
}
