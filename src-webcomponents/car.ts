const spokes = Array.from(
    { length: 5 },
    (_, i) => `<path d="M-5-8 -8-29Q0-32 8-29L5-8z" transform="rotate(${i * 72})" fill="url(#rim)"/>`,
).join('');

/**
 * A wheel.
 *
 * @param x position of its center
 */
const wheel = (x: number): string =>
    `<g transform="translate(${x} 196)"><circle r="45" fill="#15181c"/><circle r="42" fill="none" stroke="#2b3037" stroke-width="2"/>` +
    `<circle r="33" fill="#3a4048"/><circle r="22" fill="#59616b"/>${spokes}` +
    '<circle r="32" fill="none" stroke="url(#rim)" stroke-width="4"/><circle r="9" fill="url(#rim)"/><circle r="4" fill="#4a525c"/></g>';

/** Shown until the user chooses a picture; own drawing, so it needs no license and no request */
export const CAR =
    '<svg viewBox="24 20 596 232" aria-hidden="true"><defs>' +
    '<linearGradient id="body" x2="0" y2="1"><stop offset="0" stop-color="#7cc4f2"/><stop offset=".3" stop-color="#2f8fd3"/>' +
    '<stop offset=".62" stop-color="#176bab"/><stop offset="1" stop-color="#0c3f6b"/></linearGradient>' +
    '<linearGradient id="glass" x2=".35" y2="1"><stop offset="0" stop-color="#5d7386"/><stop offset=".5" stop-color="#26333f"/>' +
    '<stop offset="1" stop-color="#121a21"/></linearGradient>' +
    '<linearGradient id="rim" x2="1" y2="1"><stop offset="0" stop-color="#f4f7f9"/><stop offset="1" stop-color="#9aa6b1"/></linearGradient>' +
    '<linearGradient id="lamp" x2="1"><stop offset="0" stop-color="#cfe9ff"/><stop offset="1" stop-color="#fff"/></linearGradient>' +
    '<radialGradient id="ground"><stop offset="0" stop-color="#000" stop-opacity=".5"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>' +
    '</defs>' +
    '<ellipse cx="322" cy="238" rx="296" ry="13" fill="url(#ground)"/>' +
    // wheel houses and underbody
    '<path d="M100 160h446v46H100z" fill="#0b0f13"/>' +
    // body
    '<path d="M60 208Q46 206 44 190L41 152Q40 122 56 112Q84 102 122 96Q170 58 214 46Q262 34 318 36Q364 38 394 56Q428 76 456 98' +
    'Q528 104 570 120Q596 130 600 156L603 184Q604 204 588 208L550 210A54 54 0 0 0 442 210L204 212A54 54 0 0 0 96 210z" fill="url(#body)"/>' +
    // light on the shoulder and shadow below
    '<path d="M50 126Q200 108 330 110T590 136Q470 120 330 121T48 140z" fill="#fff" opacity=".28"/>' +
    '<path d="M206 196Q330 188 440 194L442 210 204 212z" fill="#06243f" opacity=".55"/>' +
    // windows
    '<path d="M142 99Q184 66 220 57Q262 48 314 49Q356 50 382 64Q412 81 434 101Q300 96 142 99z" fill="url(#glass)" stroke="#0a1016" stroke-width="3"/>' +
    '<path d="M288 48h12l4 50h-13z" fill="#0f151b"/><path d="M196 65l8-4 2 37h-9z" fill="#0f151b"/>' +
    '<path d="M318 53h26l34 44h-30zM232 58h18l22 39h-20z" fill="#fff" opacity=".13"/>' +
    // doors, handles, mirror
    '<g fill="none" stroke="#08365f" stroke-width="2" opacity=".75"><path d="M296 99q6 50 2 100M198 99q-6 24 6 52M436 102q10 40-4 72"/></g>' +
    '<path d="M218 122h30M318 122h30" stroke="#d5efff" stroke-width="5" stroke-linecap="round" opacity=".85"/>' +
    '<path d="M400 86q22-2 26 10l-2 8h-20q-8-8-4-18z" fill="#1f7bbf" stroke="#0a3558" stroke-width="1.5"/>' +
    // front and rear
    '<path d="M540 124Q576 128 592 146L556 142Q542 136 540 124z" fill="url(#lamp)" stroke="#0a3558" stroke-width="1.5"/>' +
    '<path d="M44 124Q54 114 82 112L78 128 43 136z" fill="#e5312f" stroke="#7d1010" stroke-width="1.5"/>' +
    '<path d="M560 172h41l1 14h-36z" fill="#0b1117" opacity=".85"/><path d="M42 178h40l-4 12H44z" fill="#0b1117" opacity=".5"/>' +
    `${wheel(150)}${wheel(496)}</svg>`;
