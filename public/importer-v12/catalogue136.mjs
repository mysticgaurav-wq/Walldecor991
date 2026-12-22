const types=[
 ['Customized wallpaper',/\b(custom(?:ized)? wallpaper|wall mural)s?\b/],
 ['Wallpaper',/\bwall ?papers?\b|वॉलपेपर/],
 ['Wall panels',/\b((wall|fluted|wpc|louver|pvc) panels?|louvers?)\b|वॉल पैनल/],
 ['Blinds',/\b(blinds?|zebra shades?|roller shades?)\b|ब्लाइंड/],
 ['Flooring',/\b(flooring|lvt|spc floor|carpet tiles?)\b/],
 ['Glass film',/\b(glass|window|frosted) films?\b/],
 ['UV marble sheet',/\buv marble( sheets?)?\b/],
 ['Artificial grass',/\b(artificial grass|synthetic turf)\b/],
 ['Curtains',/\bcurtains?\b/]
];
export function classify(text,current,pattern){
 const value=text.toLowerCase().replace(/[-_.]+/g,' ');
 const hits=types.filter(([,re])=>re.test(value)).map(([name])=>name);
 if(hits.includes('Customized wallpaper')&&hits.includes('Wallpaper'))hits.splice(hits.indexOf('Wallpaper'),1);
 const category=hits.length===1?hits[0]:current;
 const patterns={
 Wallpaper:[['Botanical',/botanical|leaves|tropical|jungle/],['Floral',/floral|flower|rose|फूल/],['Kids & nursery',/kids|nursery|cartoon/],['Geometric',/geometric|hexagon/],['Textured',/linen|textured/],['Marble',/marble/]],
 'Wall panels':[['Fluted',/fluted/],['WPC',/\bwpc\b/],['PVC',/\bpvc\b/]],
 Blinds:[['Zebra',/zebra/],['Roller',/roller/],['Roman',/roman/],['Vertical',/vertical/]],
 Flooring:[['LVT',/\blvt\b/],['SPC',/\bspc\b/],['Vinyl',/vinyl/]],
 'Glass film':[['Frosted',/frosted/],['Reflective',/reflective/]]
 };
 const sub=(patterns[category]||[]).filter(([,re])=>re.test(value));
 return {category,ambiguous:hits.length>1,sub:hits.length>1?'':sub.length===1?sub[0][0]:pattern||''};
}
export function cropWarnings(r){
 if(!r.vision||!r.photoWidth||!r.photoHeight)return ['Check unreadable photo'];
 const ratio=r.photoWidth/r.photoHeight;
 return [r.vision.trim&&'Check white border',r.vision.white>.7&&'Mostly white',Math.min(r.photoWidth,r.photoHeight)<200&&'Low resolution',
 (ratio<.22||ratio>4.5)&&'Check narrow crop'].filter(Boolean);
}
