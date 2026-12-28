// Which levels were altered, and how a replay or a best time knows the board it was played on: by a fingerprint of what counts for
// playing, the rows and the options. server/api/lib/replay.php works out the same one.

// The boards that a level had before, the newest first. The build says so if one is missing here.
export const ALTERED = {
  first: ['f1257a4ec487341d'],
};

// FNV-1a with 64 bits, of a level as clean() leaves it.
export function fingerprint({ rows, options }) {
  let hash = 0xcbf29ce484222325n;
  for (const c of rows.join('') + (options ? '\n' + JSON.stringify(options) : '')) hash = BigInt.asUintN(64, (hash ^ BigInt(c.charCodeAt(0))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, '0');
}
