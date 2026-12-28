// The game as a single file has everything in itself. SITE is then the address of the game on the web, else ''. EVENTS: where the
// single file reports to, or '' for nowhere.
export const site = typeof SITE === 'undefined' ? '' : SITE;
export const events = typeof EVENTS === 'undefined' ? '' : EVENTS;

// file: an address, or in the single file what is in it.
export const get = file => (site ? Promise.resolve(new Response(file)) : fetch(file));
export const worker = file => new Worker(site ? URL.createObjectURL(new Blob([file], { type: 'text/javascript' })) : file);

// Where links to levels and replays lead.
export const home = () => site || location.origin + location.pathname;
