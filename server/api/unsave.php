<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/replay.php';

// A player deletes a saved replay. It goes when nobody else has saved the same one.
run('POST', static function (): void {
    need_replays();
    need_own_page();
    rate_limit('unsave', client_address(), 300, 3600);

    $body = body();
    $player = player_code($body->pid ?? null);
    $id = $body->id ?? null;
    if (!is_replay_id($id)) {
        throw new Fail(400, 'bad-request');
    }
    transaction(static function () use ($id, $player): void {
        $hash = row('SELECT hash FROM saved_replays WHERE id = ? FOR UPDATE', [$id])['hash'] ?? null;
        if ($hash === null || query('DELETE FROM saved_by WHERE replay_id = ? AND player = ?', [$id, $player])->rowCount() === 0) {
            return;
        }
        if (row('SELECT 1 AS n FROM saved_by WHERE replay_id = ? LIMIT 1', [$id]) === null) {
            query('DELETE FROM saved_replays WHERE id = ?', [$id]);
            query('DELETE FROM replay_views WHERE hash = ?', [$hash]);
        }
    });
    send(200, ['ok' => true]);
});
