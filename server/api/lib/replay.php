<?php
declare(strict_types=1);

namespace Kye;

const REPLAYS_KEPT = 10; // of each board: so many that were checked, and as many that were not yet
const LEVELS_KEPT = 200; // in an account, or from one browser without an account

// What stands at the beginning of a replay (src/replay.js describes the format), or null if it isn't one.
function replay_head(string $text): ?array
{
    if (!preg_match('/^[A-Za-z0-9_-]{40,60000}$/D', $text)) {
        return null;
    }
    $bytes = (string) base64_decode(strtr($text, '-_', '+/'), true);
    $at = 6;
    $number = static function () use ($bytes, &$at): int {
        $value = 0;
        for ($shift = 0; $shift < 42; $shift += 7) {
            $byte = ord($bytes[$at++] ?? "\0");
            $value |= ($byte & 127) << $shift;
            if ($byte < 128) {
                return $value;
            }
        }
        return -1;
    };
    $steps = $number();
    $number(); // when it was played
    $part = static function () use ($bytes, &$at, $number): string {
        $length = $number();
        $part = $length >= 0 ? substr($bytes, $at, $length) : '';
        $at += max(0, $length);
        return $part;
    };
    $part(); // the version of the game
    $key = $part();
    $level = $part();
    // Input has to follow.
    if (($bytes[0] ?? '') !== "\x01" || $steps < 1 || $steps > 0x7fffff || $level === '' || $at >= strlen($bytes)) {
        return null;
    }
    // The input has to last as long as the game did.
    $run = 0;
    while ($run < $steps) {
        if ($at >= strlen($bytes)) {
            return null;
        }
        $at += ord($bytes[$at]) & 32 ? 3 : 1;
        $more = $number();
        if ($more < 1) {
            return null;
        }
        $run += $more;
    }
    $flags = ord($bytes[1]); // 4: Autoplay had a part in it, which is one of the cheats
    return ['key' => $key, 'board' => level_board($level), 'steps' => $steps, 'diamonds' => substr_count(level_cells($level)[0] ?? '', '*'), 'ms' => max(1, (int) round($steps * 1000 / 60)), 'won' => ($flags & 1) !== 0, 'cheated' => ($flags & 6) !== 0];
}

/** The 600 cells of the board of a level and the line with its options, if it has one. Nothing: it can't be read. */
function level_cells(string $level): ?array
{
    // The texts and perhaps the options, one line each, then the board with repeats as (128 + times, item).
    if (!in_array($level[0] ?? '', ["\x01", "\x02"], true)) {
        return null;
    }
    $lines = explode("\n", $level, 3 + ord($level[0]));
    if (count($lines) !== 3 + ord($level[0])) {
        return null;
    }
    $packed = array_pop($lines);
    $board = '';
    for ($i = 0; $i < strlen($packed) && strlen($board) < 600; $i++) {
        $byte = ord($packed[$i]);
        $board .= $byte < 128 ? $packed[$i] : str_repeat($packed[++$i] ?? '', $byte - 128);
    }
    return strlen($board) === 600 ? [$board, $lines[3] ?? null] : null;
}

/** The fingerprint of the board of a level, as src/boards.js works it out from the same level. Empty: it can't be read. */
function level_board(string $level): string
{
    $cells = level_cells($level);
    return $cells === null ? '' : hash('fnv1a64', $cells[0] . ($cells[1] !== null ? "\n" . $cells[1] : ''));
}

/** Whose replay it is. Only tells whether it is the same player as before. */
function player_code(mixed $pid): string
{
    if (!is_string($pid) || !preg_match('/^[0-9a-f]{32}$/D', $pid)) {
        throw new Fail(400, 'bad-request');
    }
    return substr(hash_hmac('sha256', 'replay|' . $pid, app_key(), true), 0, 16);
}

/** The number of a saved replay, as it stands in links. */
function is_replay_id(mixed $id): bool
{
    return is_string($id) && preg_match('/^[A-Za-z0-9]{10}$/D', $id) === 1;
}

function need_replays(): void
{
    if ((config()['replays'] ?? false) !== true) {
        throw new Fail(404, 'not-found');
    }
}

/** The name of a level as it stands in links (src/share.js describes the format). Empty: it is none, or has no name. */
function level_name(string $text): string
{
    if (!preg_match('/^[A-Za-z0-9_-]{10,8000}$/D', $text)) {
        return '';
    }
    $level = (string) base64_decode(strtr($text, '-_', '+/'), true);
    if ($level === '' || level_board($level) === '') {
        return '';
    }
    // No control characters, nor those that change the direction of the text around them.
    $name = preg_replace('/\p{C}+/u', ' ', substr(explode("\n", $level, 2)[0], 1)) ?? '';
    return trim(mb_substr($name, 0, 300, 'UTF-8'));
}
