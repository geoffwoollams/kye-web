<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/replay.php';

// Somebody plays a level that isn't built in. That is counted if it is kept here, apart for the one whose it is.
run('POST', static function (): void {
    need_own_page();
    rate_limit('played', client_address(), 600, 3600);

    $body = body();
    $player = player_code($body->pid ?? null);
    $hash = $body->hash ?? null;
    if (!is_string($hash) || !preg_match('/^[0-9a-f]{64}$/D', $hash)) {
        throw new Fail(400, 'bad-request');
    }
    $userId = session()['user_id'] ?? 0;
    foreach (query('SELECT id, user_id, player FROM user_levels WHERE hash = UNHEX(?) ORDER BY id LIMIT 20', [$hash])->fetchAll() as $level) {
        $own = $level['user_id'] === null ? $level['player'] === $player : $level['user_id'] === $userId;
        if (!$own && in_array($userId, config()['not_counted'] ?? [], true)) {
            continue;
        }
        query(
            'INSERT INTO level_plays (level_id, player, own, plays, last_at) VALUES (?, ?, ?, 1, ?) ON DUPLICATE KEY UPDATE plays = plays + 1, last_at = VALUES(last_at)',
            [$level['id'], $player, (int) $own, time()],
        );
    }
    send(200, ['ok' => true]);
});
