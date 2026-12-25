export const WIDTH = 30, HEIGHT = 20;

// Level text: name, hint, message, then 20 rows of 30 characters, top row first.
export function parseLevel(text) {
  const lines = text.split(/\r\n|\r|\n/);
  const rows = [];
  for (let y = 0; y < HEIGHT; y++) rows.push((lines[3 + y] || '').slice(0, WIDTH).padEnd(WIDTH));
  return { name: (lines[0] || '').trim(), hint: (lines[1] || '').trim(), message: (lines[2] || '').trim(), rows };
}

export const levelText = l => [l.name, l.hint, l.message, ...l.rows].join('\n') + '\n';

export const countDiamonds = l => l.rows.join('').split('*').length - 1;
