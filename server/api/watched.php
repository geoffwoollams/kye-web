<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/replay.php';

// Somebody watches a replay. That is counted if the replay is one of those that are kept here.
run('POST', static function (): void {
    need_replays();
    need_own_page();
    rate_limit('watched', client_address(), 300, 3600);

    $body = body();
    $viewer = player_code($body->pid ?? null);
    $hash = $body->hash ?? null;
    $key = $body->key ?? null;
    if (!is_string($hash) || !preg_match('/^[0-9a-f]{64}$/D', $hash) || !is_string($key) || !preg_match('/^[\x20-\x7e]{0,64}$/D', $key)) {
        throw new Fail(400, 'bad-request');
    }
    $known = row('SELECT 1 AS n FROM saved_replays WHERE hash = UNHEX(?)', [$hash])
        ?? row('SELECT 1 AS n FROM replays WHERE level_key = ? AND hidden = 0 AND SHA2(replay, 256) = ? LIMIT 1', [$key, $hash]);
    if ($known !== null && !in_array(session()['user_id'] ?? 0, config()['not_counted'] ?? [], true)) {
        query(
            'INSERT INTO replay_views (hash, viewer, views, last_at) VALUES (UNHEX(?), ?, 1, ?) ON DUPLICATE KEY UPDATE views = views + 1, last_at = VALUES(last_at)',
            [$hash, $viewer, time()],
        );
    }
    send(200, ['ok' => true]);
});
