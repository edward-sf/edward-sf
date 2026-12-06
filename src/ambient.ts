import type { AmbientEffect, Point } from "./types.js";

export function getBaseMotionCss(): string {
  return [
    ".pose,.type-line,.vapor{opacity:0}",
    ".p0{animation:press0 3s steps(1,end) infinite}",
    "@keyframes press0{0%{opacity:0}3%{opacity:1}7%{opacity:0}19%{opacity:1}24%{opacity:0}48%{opacity:1}54%{opacity:0}72%{opacity:1}76%{opacity:0}100%{opacity:0}}",
    ".p1{animation:press1 3s steps(1,end) infinite}",
    "@keyframes press1{0%{opacity:0}10%{opacity:1}16%{opacity:0}27%{opacity:1}30%{opacity:0}44%{opacity:1}48%{opacity:0}79%{opacity:1}84%{opacity:0}100%{opacity:0}}",
    ".p2{animation:press2 3s steps(1,end) infinite}",
    "@keyframes press2{0%{opacity:0}30%{opacity:1}36%{opacity:0}54%{opacity:1}59%{opacity:0}100%{opacity:0}}",
    ".p3{animation:press3 3s steps(1,end) infinite}",
    "@keyframes press3{0%{opacity:0}16%{opacity:1}19%{opacity:0}36%{opacity:1}40%{opacity:0}67%{opacity:1}72%{opacity:0}84%{opacity:1}88%{opacity:0}100%{opacity:0}}",
    ".eyelid{animation:blink 15s steps(1,end) infinite}",
    "@keyframes blink{0%{opacity:0}22%{opacity:1}23.2%{opacity:0}66.5%{opacity:1}67.8%{opacity:0}69.7%{opacity:1}70.7%{opacity:0}100%{opacity:0}}",
    ".breath1{animation:soft-breath 5s steps(1,end) infinite}",
    "@keyframes soft-breath{0%{opacity:0}17%{opacity:1}35%{opacity:0}61%{opacity:1}81%{opacity:0}100%{opacity:0}}",
    ".breath2{animation:full-breath 5s steps(1,end) infinite}",
    "@keyframes full-breath{0%{opacity:0}35%{opacity:1}61%{opacity:0}100%{opacity:0}}",
    ".line1{animation:line-one 20s steps(1,end) infinite}",
    "@keyframes line-one{0%{opacity:0}14%{opacity:1}89%{opacity:0}100%{opacity:0}}",
    ".line2{animation:line-two 20s steps(1,end) infinite}",
    "@keyframes line-two{0%{opacity:0}23%{opacity:1}82%{opacity:0}100%{opacity:0}}",
    ".line3{animation:line-three 20s steps(1,end) infinite}",
    "@keyframes line-three{0%{opacity:0}40%{opacity:1}75%{opacity:0}100%{opacity:0}}",
    ".caret{animation:blink-caret 1.5s steps(1,end) infinite}",
    "@keyframes blink-caret{0%{opacity:1}50%{opacity:0}92%{opacity:1}100%{opacity:1}}",
    ".carriage{opacity:1;animation:write 20s steps(1,end) infinite}",
    "@keyframes write{0%,89%,100%{transform:translate(0,0)}14%,82%{transform:translate(12px,0)}23%,75%{transform:translate(25px,0)}40%{transform:translate(40px,0)}}",
    ".vapor{animation:vapor 6s linear infinite}.v2{animation-delay:-3s}",
    "@keyframes vapor{0%,8%{opacity:0;transform:translate(0,3px)}25%{opacity:.25;transform:translate(-1px,-1px)}44%,56%{opacity:.42;transform:translate(1px,-6px)}78%{opacity:.22;transform:translate(2px,-12px)}94%,100%{opacity:0;transform:translate(0,-17px)}}",
    "@media(prefers-reduced-motion:reduce){svg *{animation:none!important}.caret{opacity:1}.birds,.vapor,.pose,.type-line,.mica,.snow,.leaves,.petals,.fireflies{opacity:0}}",
  ].join("\n");
}

const STARS_SVG = `<g class="stars"><rect x="565" y="207" width="1.3" height="1.3" fill="#fce3bc" opacity="0.87"/><g class="mica"><rect x="563" y="207" width="6" height="1" fill="#f4dec3"/><rect x="565" y="205" width="1" height="6" fill="#f4dec3"/></g><rect x="486" y="96" width="1.3" height="1.3" fill="#fce3bc" opacity="0.52"/><rect x="341" y="226" width="1.3" height="1.3" fill="#b8cce1" opacity="0.71"/><rect x="316" y="211" width="1.3" height="1.3" fill="#fce3bc" opacity="0.42"/><rect x="291" y="214" width="1.3" height="1.3" fill="#b8cce1" opacity="0.53"/><rect x="82" y="141" width="1.3" height="1.3" fill="#b8cce1" opacity="0.67"/><rect x="185" y="179" width="1.3" height="1.3" fill="#fce3bc" opacity="0.81"/><rect x="528" y="204" width="1.3" height="1.3" fill="#b8cce1" opacity="0.59"/><rect x="591" y="203" width="2" height="2" fill="#b8cce1" opacity="0.79"/><rect x="671" y="136" width="1.3" height="1.3" fill="#b8cce1" opacity="0.74"/><rect x="699" y="196" width="2" height="2" fill="#b8cce1" opacity="0.49"/><rect x="573" y="171" width="1.3" height="1.3" fill="#b8cce1" opacity="0.72"/><rect x="452" y="198" width="1.3" height="1.3" fill="#b8cce1" opacity="0.48"/><rect x="352" y="73" width="1.3" height="1.3" fill="#b8cce1" opacity="0.67"/><rect x="404" y="228" width="2" height="2" fill="#fce3bc" opacity="0.70"/><rect x="600" y="175" width="1.3" height="1.3" fill="#b8cce1" opacity="0.89"/><rect x="502" y="197" width="1.3" height="1.3" fill="#b8cce1" opacity="0.85"/><rect x="499" y="138" width="1.3" height="1.3" fill="#fce3bc" opacity="0.76"/><rect x="532" y="79" width="1.3" height="1.3" fill="#b8cce1" opacity="0.76"/><g class="mica mica2"><rect x="530" y="79" width="6" height="1" fill="#f4dec3"/><rect x="532" y="77" width="1" height="6" fill="#f4dec3"/></g><rect x="474" y="106" width="2" height="2" fill="#b8cce1" opacity="0.68"/><rect x="634" y="112" width="1.3" height="1.3" fill="#b8cce1" opacity="0.69"/><rect x="323" y="225" width="1.3" height="1.3" fill="#b8cce1" opacity="0.79"/><rect x="123" y="79" width="2" height="2" fill="#b8cce1" opacity="0.59"/><rect x="543" y="143" width="2" height="2" fill="#fce3bc" opacity="0.54"/><rect x="271" y="222" width="1.3" height="1.3" fill="#b8cce1" opacity="0.76"/><rect x="167" y="62" width="1.3" height="1.3" fill="#fce3bc" opacity="0.83"/><rect x="216" y="99" width="1.3" height="1.3" fill="#b8cce1" opacity="0.50"/><rect x="520" y="96" width="2" height="2" fill="#b8cce1" opacity="0.83"/><rect x="309" y="213" width="1.3" height="1.3" fill="#b8cce1" opacity="0.67"/><rect x="679" y="205" width="1.3" height="1.3" fill="#b8cce1" opacity="0.47"/><rect x="270" y="216" width="1.3" height="1.3" fill="#b8cce1" opacity="0.49"/><rect x="712" y="97" width="2" height="2" fill="#b8cce1" opacity="0.84"/><rect x="195" y="196" width="2" height="2" fill="#fce3bc" opacity="0.43"/><rect x="579" y="73" width="1.3" height="1.3" fill="#b8cce1" opacity="0.59"/><rect x="179" y="215" width="1.3" height="1.3" fill="#b8cce1" opacity="0.53"/><rect x="345" y="223" width="2" height="2" fill="#b8cce1" opacity="0.64"/><rect x="390" y="168" width="2" height="2" fill="#b8cce1" opacity="0.42"/><g class="mica"><rect x="388" y="168" width="6" height="1" fill="#f4dec3"/><rect x="390" y="166" width="1" height="6" fill="#f4dec3"/></g><rect x="326" y="168" width="1.3" height="1.3" fill="#b8cce1" opacity="0.63"/><rect x="301" y="121" width="1.3" height="1.3" fill="#b8cce1" opacity="0.57"/><rect x="94" y="76" width="1.3" height="1.3" fill="#b8cce1" opacity="0.69"/><rect x="140" y="203" width="1.3" height="1.3" fill="#b8cce1" opacity="0.74"/><rect x="627" y="155" width="1.3" height="1.3" fill="#fce3bc" opacity="0.72"/><rect x="383" y="69" width="2" height="2" fill="#b8cce1" opacity="0.66"/><rect x="686" y="219" width="1.3" height="1.3" fill="#b8cce1" opacity="0.48"/><rect x="496" y="135" width="1.3" height="1.3" fill="#b8cce1" opacity="0.88"/><rect x="247" y="195" width="2" height="2" fill="#fce3bc" opacity="0.84"/><rect x="352" y="85" width="2" height="2" fill="#b8cce1" opacity="0.55"/><rect x="533" y="145" width="1.3" height="1.3" fill="#b8cce1" opacity="0.84"/><rect x="263" y="83" width="1.3" height="1.3" fill="#b8cce1" opacity="0.67"/><rect x="262" y="186" width="1.3" height="1.3" fill="#b8cce1" opacity="0.75"/><rect x="346" y="208" width="1.3" height="1.3" fill="#fce3bc" opacity="0.75"/><rect x="582" y="187" width="1.3" height="1.3" fill="#b8cce1" opacity="0.42"/><rect x="251" y="154" width="1.3" height="1.3" fill="#fce3bc" opacity="0.72"/><rect x="360" y="140" width="1.3" height="1.3" fill="#fce3bc" opacity="0.45"/><rect x="712" y="71" width="2" height="2" fill="#fce3bc" opacity="0.60"/><g class="mica mica2"><rect x="710" y="71" width="6" height="1" fill="#f4dec3"/><rect x="712" y="69" width="1" height="6" fill="#f4dec3"/></g><rect x="439" y="84" width="1.3" height="1.3" fill="#fce3bc" opacity="0.86"/><rect x="648" y="73" width="1.3" height="1.3" fill="#b8cce1" opacity="0.68"/><rect x="411" y="164" width="1.3" height="1.3" fill="#fce3bc" opacity="0.77"/><rect x="304" y="184" width="1.3" height="1.3" fill="#b8cce1" opacity="0.59"/><rect x="707" y="189" width="1.3" height="1.3" fill="#b8cce1" opacity="0.77"/><rect x="143" y="65" width="2" height="2" fill="#fce3bc" opacity="0.47"/><rect x="254" y="142" width="2" height="2" fill="#b8cce1" opacity="0.64"/><rect x="530" y="187" width="1.3" height="1.3" fill="#b8cce1" opacity="0.56"/><rect x="372" y="141" width="1.3" height="1.3" fill="#b8cce1" opacity="0.58"/><rect x="513" y="80" width="1.3" height="1.3" fill="#b8cce1" opacity="0.64"/><rect x="378" y="223" width="1.3" height="1.3" fill="#b8cce1" opacity="0.71"/><rect x="350" y="143" width="1.3" height="1.3" fill="#b8cce1" opacity="0.72"/><rect x="655" y="224" width="1.3" height="1.3" fill="#fce3bc" opacity="0.44"/><rect x="668" y="111" width="2" height="2" fill="#b8cce1" opacity="0.60"/><rect x="603" y="68" width="1.3" height="1.3" fill="#b8cce1" opacity="0.74"/><rect x="251" y="74" width="2" height="2" fill="#fce3bc" opacity="0.63"/><rect x="668" y="154" width="1.3" height="1.3" fill="#b8cce1" opacity="0.50"/><rect x="169" y="169" width="1.3" height="1.3" fill="#fce3bc" opacity="0.68"/><g class="mica"><rect x="167" y="169" width="6" height="1" fill="#f4dec3"/><rect x="169" y="167" width="1" height="6" fill="#f4dec3"/></g><rect x="393" y="110" width="1.3" height="1.3" fill="#fce3bc" opacity="0.72"/><rect x="77" y="129" width="2" height="2" fill="#b8cce1" opacity="0.74"/><rect x="422" y="91" width="1.3" height="1.3" fill="#fce3bc" opacity="0.48"/><rect x="392" y="190" width="1.3" height="1.3" fill="#fce3bc" opacity="0.68"/><rect x="144" y="125" width="1.3" height="1.3" fill="#b8cce1" opacity="0.83"/><rect x="85" y="87" width="1.3" height="1.3" fill="#b8cce1" opacity="0.46"/><rect x="707" y="68" width="1.3" height="1.3" fill="#b8cce1" opacity="0.88"/><rect x="621" y="206" width="2" height="2" fill="#b8cce1" opacity="0.79"/><rect x="374" y="162" width="1.3" height="1.3" fill="#fce3bc" opacity="0.47"/><rect x="679" y="165" width="1.3" height="1.3" fill="#b8cce1" opacity="0.42"/><rect x="338" y="154" width="2" height="2" fill="#b8cce1" opacity="0.54"/><g class="moon"><path fill="#a8bacf" d="M437 97h4v2h-3v3h-3v4h-2v6h1v4h2v3h3v2h4v2h5v-1h4v-1h3v-2h3v-2h2v4h-2v4h-4v3h-4v2h-6v1h-6v-1h-5v-2h-4v-3h-3v-4h-2v-5h-1v-6h1v-5h2v-4h3v-3h4z"/><path fill="#f6e4bb" d="M437 98h2v2h-3v3h-2v4h-2v6h1v4h2v3h3v2h4v2h7v-1h3v-1h3v-1h2v2h-3v3h-4v2h-6v1h-5v-1h-5v-2h-3v-3h-3v-4h-2v-5h-1v-5h2v-5h2v-3h4v-2z"/></g></g>`;

function birdSprite(tx: number, ty: number, scale: number): string {
  return `<g transform="translate(${tx} ${ty}) scale(${scale})"><path fill="#4c4153" d="M0 0h4v-1h3v1h-2v2H1v1h-3V2h-3v-1h5z"/><g class="wings-up"><path fill="#594959" d="M-11 -7h4v2h3v2h4v2h2v2h-4v-2h-4v-3h-3v-2h-2zM2 0v-3h3v-2h3v-1h3v2H8v2H6v3z"/></g><g class="wings-down"><path fill="#594959" d="M-8 -1h6v1h4v2h-4v2h-2v1h-3V3h3V1h-4zM2 0h3v1h2v2h4v2H7V4H4V3H2z"/></g></g>`;
}

const BIRDS_SVG = `<g class="birds">${birdSprite(82, 190, 1)}${birdSprite(58, 198, 0.82)}${birdSprite(35, 183, 0.72)}${birdSprite(14, 193, 0.68)}</g>`;

const EFFECT_DEF: Record<AmbientEffect, { css: string; svg: string }> = {
  stars: {
    css: [
      ".stars{opacity:1}",
      ".moon{animation:moon-arc 180s ease-in-out infinite}",
      "@keyframes moon-arc{0%,100%{transform:translate(-8px,10px)}50%{transform:translate(0,0)}}",
      ".mica{opacity:0;animation:glimmer 12s ease-in-out infinite}.mica2{animation-delay:-6s}",
      "@keyframes glimmer{0%,12%,88%,100%{opacity:0}42%,58%{opacity:.65}}",
    ].join("\n"),
    svg: STARS_SVG,
  },
  birds: {
    css: [
      ".birds{opacity:0;animation:fly 90s linear infinite}",
      "@keyframes fly{0%,6%{transform:translate(-115px,0);opacity:0}7%{transform:translate(-110px,0);opacity:1}32%{transform:translate(690px,-41px);opacity:1}33%,100%{transform:translate(710px,-41px);opacity:0}}",
      ".wings-up{animation:upstroke 1s steps(1,end) infinite}",
      "@keyframes upstroke{0%{opacity:1}42%{opacity:0}86%{opacity:1}100%{opacity:1}}",
      ".wings-down{animation:downstroke 1s steps(1,end) infinite}",
      "@keyframes downstroke{0%{opacity:0}42%{opacity:1}86%{opacity:0}100%{opacity:0}}",
    ].join("\n"),
    svg: BIRDS_SVG,
  },
  snow: {
    css: [
      ".flake{opacity:0;animation:snowfall 14s linear infinite}",
      ".f2{animation-delay:-4.5s;animation-duration:17s}.f3{animation-delay:-9s;animation-duration:12s}",
      "@keyframes snowfall{0%{opacity:0;transform:translate(0,-20px)}12%{opacity:.75}88%{opacity:.65}100%{opacity:0;transform:translate(28px,430px)}}",
    ].join("\n"),
    svg: `<g class="snow">${[95, 165, 240, 325, 410, 495, 575, 650]
      .map((x, i) => {
        const cls = i % 3 === 1 ? "flake f2" : i % 3 === 2 ? "flake f3" : "flake";
        const y = 75 + (i % 4) * 35;
        const r = i % 2 === 0 ? 1.8 : 1.3;
        return `<circle class="${cls}" cx="${x}" cy="${y}" r="${r}" fill="#eef5fc"/>`;
      })
      .join("")}</g>`,
  },
  leaves: {
    css: [
      ".leaf{opacity:0;animation:leaf-drift 18s linear infinite}",
      ".l2{animation-delay:-6s;animation-duration:21s}.l3{animation-delay:-12s;animation-duration:16s}",
      "@keyframes leaf-drift{0%{opacity:0;transform:translate(0,-10px)}10%{opacity:.8}50%{transform:translate(48px,195px)}90%{opacity:.7}100%{opacity:0;transform:translate(88px,390px)}}",
    ].join("\n"),
    svg: `<g class="leaves">${[
      [110, 90, "#d97a3a", "leaf"],
      [250, 75, "#c45b2c", "leaf l2"],
      [390, 95, "#e09f44", "leaf l3"],
      [520, 80, "#cf6b32", "leaf l2"],
      [620, 110, "#b84f24", "leaf"],
    ]
      .map(
        ([x, y, fill, cls]) =>
          `<path class="${cls}" fill="${fill}" d="M${x} ${y}l4-2 2 3-4 2z"/>`
      )
      .join("")}</g>`,
  },
  petals: {
    css: [
      ".petal{opacity:0;animation:petal-drift 16s linear infinite}",
      ".pt2{animation-delay:-5.5s;animation-duration:19s}.pt3{animation-delay:-11s;animation-duration:14s}",
      "@keyframes petal-drift{0%{opacity:0;transform:translate(0,-12px)}12%{opacity:.78}55%{transform:translate(56px,180px)}90%{opacity:.65}100%{opacity:0;transform:translate(105px,370px)}}",
    ].join("\n"),
    svg: `<g class="petals">${[
      [120, 85, "petal"],
      [230, 105, "petal pt2"],
      [360, 80, "petal pt3"],
      [485, 95, "petal pt2"],
      [605, 115, "petal"],
    ]
      .map(
        ([x, y, cls]) =>
          `<ellipse class="${cls}" cx="${x}" cy="${y}" rx="2.5" ry="1.4" fill="#f7c7d6"/>`
      )
      .join("")}</g>`,
  },
  fireflies: {
    css: [
      ".firefly{opacity:0;animation:firefly-glow 9s ease-in-out infinite}",
      ".ff2{animation-delay:-3s;animation-duration:11s}.ff3{animation-delay:-6s;animation-duration:8s}",
      "@keyframes firefly-glow{0%,100%{opacity:0;transform:translate(0,0)}35%,55%{opacity:.85;transform:translate(8px,-10px)}75%{opacity:.25;transform:translate(-4px,-16px)}}",
    ].join("\n"),
    svg: `<g class="fireflies">${[
      [145, 345, "firefly"],
      [245, 375, "firefly ff2"],
      [395, 355, "firefly ff3"],
      [495, 385, "firefly ff2"],
      [585, 360, "firefly"],
    ]
      .map(
        ([x, y, cls]) =>
          `<circle class="${cls}" cx="${x}" cy="${y}" r="1.8" fill="#f8e38c"/>`
      )
      .join("")}</g>`,
  },
  clouds: {
    css: [
      ".cloud-wisp{opacity:.22;animation:cloud-glide 120s linear infinite}",
      ".cw2{animation-delay:-60s}",
      "@keyframes cloud-glide{0%{transform:translate(-140px,0)}100%{transform:translate(760px,0)}}",
    ].join("\n"),
    svg: `<g class="clouds"><path class="cloud-wisp" fill="#fff7ea" d="M60 128h46a8 8 0 0 0 0-16h-10a12 12 0 0 0-22-4 10 10 0 0 0-14 20z"/><path class="cloud-wisp cw2" fill="#fff7ea" d="M220 156h38a7 7 0 0 0 0-14h-8a10 10 0 0 0-18-3 8 8 0 0 0-12 17z"/></g>`,
  },
};

export function renderAmbientWindowLayer(effects: readonly AmbientEffect[]): {
  css: string;
  svg: string;
} {
  const unique = [...new Set(effects)];
  const cssParts: string[] = [];
  const svgParts: string[] = [];
  for (const effect of unique) {
    const def = EFFECT_DEF[effect];
    if (def) {
      cssParts.push(def.css);
      svgParts.push(def.svg);
    }
  }
  return { css: cssParts.join("\n"), svg: svgParts.join("") };
}

export function renderInteriorMotionLayer(
  monitorMatrix: string,
  steamOrigin: Point,
  steamEnabled: boolean
): string {
  const monitorSvg = `<g transform="${monitorMatrix}"><g class="type-line line1"><rect x="0" y="0" width="10" height="1.8" fill="#d1bc83"/></g><g class="type-line line2"><rect x="13" y="0" width="10" height="1.8" fill="#a2bd9b"/></g><g class="type-line line3"><rect x="26" y="0" width="12" height="1.8" fill="#dc9f73"/></g><g class="carriage"><g class="caret"><rect x="1" y="-0.5" width="2.6" height="3.4" fill="#e4d2a5"/></g></g></g>`;
  if (!steamEnabled) {
    return monitorSvg;
  }
  const { x, y } = steamOrigin;
  const steamSvg = `<g fill="none" stroke-linecap="square"><path class="vapor" stroke="#fae2bf" stroke-width="2.2" d="M${x} ${y}v-3l-3-3v-4l4-4v-4l-2-2"/><path class="vapor v2" stroke="#fce3c3" stroke-width="1.7" d="M${x + 10} ${y}v-4l2-3v-3l-4-3v-4l3-4"/></g>`;
  return `${monitorSvg}${steamSvg}`;
}
