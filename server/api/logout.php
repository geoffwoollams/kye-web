<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';

run('POST', static function (): void {
    $session = post_session();
    $everywhere = body(true)->everywhere ?? false;
    if (!is_bool($everywhere)) {
        throw new Fail(400, 'bad-request');
    }
    if ($everywhere) {
        query('DELETE FROM sessions WHERE user_id = ?', [$session['user_id']]);
    } else {
        query('DELETE FROM sessions WHERE token_hash = ?', [$session['token_hash']]);
    }
    forget_session_cookie();
    send(200, ['ok' => true]);
});
