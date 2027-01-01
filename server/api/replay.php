<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/replay.php';

// The replay of a finished level. The fastest ones of each level are kept, one for each player, and those of the boards it had before
// apart from the present ones. Those that were not checked yet are kept apart as well.
run('POST', static function (): void {
    need_replays();
    need_own_page();
    rate_limit('replay', client_address(), 200, 3600);
    clean_up();

    $body = body();
    $player = player_code($body->pid ?? null);
    $text = $body->replay ?? null;
    $head = is_string($text) ? replay_head($text) : null;
    if ($head === null) {
        throw new Fail(400, 'bad-request');
    }
    ['key' => $key, 'board' => $board, 'ms' => $ms] = $head;
    // Kye takes a step for each diamond at least.
    if (!$head['won'] || $head['cheated'] || $head['steps'] < $head['diamonds'] || !in_array($board, (require __DIR__ . '/lib/boards.php')[$key] ?? [], true)) {
        throw new Fail(400, 'bad-request');
    }

    // Nothing here can tell whether the game went as the replay says: tools/replays.mjs plays those that came in and marks them.
    // Until then a replay only competes with the others that were not checked, so that a made-up one never pushes out a real one.
    $own = row('SELECT MIN(best_ms) AS best_ms, MAX(hidden) AS hidden FROM replays WHERE level_key = ? AND board = ? AND player = ?', [$key, $board, $player]);
    $faster = row(
        'SELECT COALESCE(SUM(verified = 1), 0) AS checked, COALESCE(SUM(verified = 0), 0) AS others FROM replays
         WHERE level_key = ? AND board = ? AND player <> ? AND hidden = 0 AND best_ms <= ?',
        [$key, $board, $player, $ms],
    );
    if ($own['hidden'] || ($own['best_ms'] !== null && $own['best_ms'] <= $ms) || max((int) $faster['checked'], (int) $faster['others']) >= REPLAYS_KEPT) {
        send(200, ['ok' => true]);
        return;
    }
    rate_limit('replay', 'everyone', 5000, 86400);
    transaction(static function () use ($key, $board, $player, $ms, $text): void {
        // Beside one of the same player that was checked, which stays until this one is.
        query(
            'INSERT INTO replays (level_key, board, player, best_ms, created_at, replay) VALUES (?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE created_at = IF(VALUES(best_ms) < best_ms, VALUES(created_at), created_at),
             replay = IF(VALUES(best_ms) < best_ms, VALUES(replay), replay), best_ms = LEAST(best_ms, VALUES(best_ms))',
            [$key, $board, $player, $ms, time(), $text],
        );
        foreach ([0, 1] as $verified) {
            query(
                'DELETE FROM replays WHERE level_key = ? AND board = ? AND hidden = 0 AND verified = ? AND id NOT IN
                 (SELECT id FROM (SELECT id FROM replays WHERE level_key = ? AND board = ? AND hidden = 0 AND verified = ? ORDER BY best_ms, id LIMIT ' . REPLAYS_KEPT . ') AS fastest)',
                [$key, $board, $verified, $key, $board, $verified],
            );
        }
    });
    send(200, ['ok' => true]);
});
