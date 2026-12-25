<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';

run('POST', static function (): void {
    $userId = post_session()['user_id'];
    rate_limit('delete', "user $userId", 10, 3600);
    rate_limit('delete', client_address(), 30, 3600);
    if ((body()->confirm ?? null) !== 'delete') {
        throw new Fail(400, 'confirm');
    }
    // Everything of a player hangs on this row.
    query('DELETE FROM users WHERE id = ?', [$userId]);
    forget_session_cookie();
    send(200, ['ok' => true]);
});
