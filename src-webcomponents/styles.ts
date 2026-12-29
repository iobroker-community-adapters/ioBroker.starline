export const STYLES = `
:host { display: block; width: 100%; height: 100%; container-type: size; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.root { display: flex; flex-direction: column; gap: 6px; width: 100%; height: 100%; padding: 8px; overflow: hidden; }
.head { display: flex; align-items: center; gap: 8px; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: bold; }
.arm { display: flex; align-items: center; gap: 4px; color: var(--iob-text-secondary); white-space: nowrap; }
.arm svg { width: 1.2em; height: 1.2em; }
.arm.armed { color: var(--iob-success); }
.arm.disarmed { color: var(--iob-warning); }
.picture { position: relative; flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; }
.picture img { width: 100%; height: 100%; object-fit: contain; border-radius: var(--iob-border-radius); }
.picture img.cover { object-fit: cover; }
.picture > svg { width: 100%; height: 100%; max-width: 260px; color: var(--iob-text-secondary); }
.offline .picture img, .offline .picture > svg { opacity: 0.45; }
.badges { position: absolute; left: 0; bottom: 0; display: flex; flex-wrap: wrap; gap: 4px; }
.badge { padding: 2px 8px; border-radius: 10px; background: var(--iob-warning); color: #000; font-size: 0.8em; }
.badge.alarm { background: var(--iob-error); color: #fff; }
.badge.info { background: var(--iob-paper); color: var(--iob-text); border: 1px solid var(--iob-divider); }
.values { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; font-size: 0.85em; }
.values span span { color: var(--iob-text-secondary); }
.message { font-size: 0.85em; overflow-wrap: anywhere; }
.message.error { color: var(--iob-error); }
.buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.controls button { flex: 1; padding: 6px 4px; font-size: 0.85em; }
button { padding: 6px 12px; border: 1px solid var(--iob-primary); border-radius: var(--iob-border-radius); background: transparent;
    color: var(--iob-primary); font: inherit; cursor: pointer; }
button.main { background: var(--iob-primary); color: var(--iob-primary-contrast); }
button:disabled { opacity: 0.5; cursor: default; }
.edit button { pointer-events: none; }
.choose { margin: auto; text-align: center; color: var(--iob-text-secondary); }
@container (max-height: 190px) { .values { display: none; } }
@container (max-height: 110px) { .picture { display: none; } }
`;

export const DIALOG_STYLES = `
p { margin: 0 0 16px; }
.buttons { display: flex; justify-content: flex-end; gap: 8px; }
button { padding: 8px 16px; border: 1px solid var(--iob-primary); border-radius: var(--iob-border-radius); background: transparent;
    color: var(--iob-primary); font: inherit; cursor: pointer; }
button.main { background: var(--iob-primary); color: var(--iob-primary-contrast); }
`;

const lock = (shackle: string): string =>
    `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${shackle}" fill="none" stroke="currentColor" stroke-width="2"/>` +
    '<path d="M6 9h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z" fill="currentColor"/></svg>';

export const LOCKED = lock('M8 10V6a4 4 0 0 1 8 0v4');
export const UNLOCKED = lock('M8 10V6a4 4 0 0 1 7.5-2');

/** Shown until the user chooses a picture */
export const CAR =
    '<svg viewBox="0 0 200 90" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round">' +
    '<path d="M28 66H14q-5 0-5-6V48q0-7 8-9l32-6 24-17q5-4 12-4h38q8 0 13 5l18 17 28 5q10 2 10 11v10q0 6-6 6h-10"/>' +
    '<path d="M64 66h74M62 33l16-11q3-2 7-2h15v13zM110 20h11q5 0 8 3l11 10h-30z"/>' +
    '<circle cx="46" cy="66" r="16"/><circle cx="156" cy="66" r="16"/>' +
    '<circle cx="46" cy="66" r="5"/><circle cx="156" cy="66" r="5"/></svg>';
