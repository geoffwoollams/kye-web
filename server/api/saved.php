<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/replay.php';

// A saved replay, by the number in its link.
run('GET', static function (): void {
    need_replays();
    rate_limit('saved', client_address(), 600, 3600);
    $id = $_GET['id'] ?? null;
    $found = is_replay_id($id) ? row('SELECT replay FROM saved_replays WHERE id = ?', [$id]) : null;
    if ($found === null) {
        throw new Fail(404, 'not-found');
    }
    send(200, ['replay' => $found['replay']]);
});
