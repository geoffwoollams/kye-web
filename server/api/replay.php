<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/replay.php';

// The replay of a finished level. The fastest ones of each level are kept, one for each player.
run('POST', static function (): void {
    if ((config()['replays'] ?? false) !== true) {
        throw new Fail(404, 'not-found');
    }
    need_own_page();
    rate_limit('replay', client_address(), 200, 3600);
    clean_up();

    $body = body();
    $pid = $body->pid ?? null;
    $text = $body->replay ?? null;
    $head = is_string($text) ? replay_head($text) : null;
    if ($head === null || !is_string($pid) || !preg_match('/^[0-9a-f]{32}$/D', $pid)) {
        throw new Fail(400, 'bad-request');
    }
    ['key' => $key, 'ms' => $ms] = $head;
    if (!$head['won'] || $head['cheated'] || !in_array($key, require __DIR__ . '/lib/levels.php', true)) {
        throw new Fail(400, 'bad-request');
    }
    // Only tells whether it is the same player as before.
    $player = substr(hash_hmac('sha256', 'replay|' . $pid, app_key(), true), 0, 16);

    $own = row('SELECT best_ms, hidden FROM replays WHERE level_key = ? AND player = ?', [$key, $player]);
    $faster = row('SELECT COUNT(*) AS n FROM replays WHERE level_key = ? AND player <> ? AND hidden = 0 AND best_ms <= ?', [$key, $player, $ms])['n'];
    if (($own !== null && ($own['hidden'] || $own['best_ms'] <= $ms)) || $faster >= REPLAYS_KEPT) {
        send(200, ['ok' => true]);
        return;
    }
    rate_limit('replay', 'everyone', 5000, 86400);
    transaction(static function () use ($key, $player, $ms, $text): void {
        query(
            'INSERT INTO replays (level_key, player, best_ms, created_at, replay) VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE created_at = IF(VALUES(best_ms) < best_ms, VALUES(created_at), created_at),
             replay = IF(VALUES(best_ms) < best_ms, VALUES(replay), replay), best_ms = LEAST(best_ms, VALUES(best_ms))',
            [$key, $player, $ms, time(), $text],
        );
        query(
            'DELETE FROM replays WHERE level_key = ? AND hidden = 0 AND id NOT IN
             (SELECT id FROM (SELECT id FROM replays WHERE level_key = ? AND hidden = 0 ORDER BY best_ms, id LIMIT ' . REPLAYS_KEPT . ') AS fastest)',
            [$key, $key],
        );
    });
    send(200, ['ok' => true]);
});
