<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/signin.php';

run('POST', static function (): void {
    $userId = post_session()['user_id'];
    rate_limit('unlink', "user $userId", 30, 600);
    $provider = body()->provider ?? null;
    if (!is_string($provider) || !isset(PROVIDERS[$provider])) {
        throw new Fail(400, 'provider');
    }
    transaction(static function () use ($userId, $provider): void {
        lock_user($userId);
        $linked = array_column(identities($userId), 'provider');
        if (!in_array($provider, $linked, true)) {
            throw new Fail(404, 'not-linked');
        }
        if (count($linked) < 2) {
            throw new Fail(409, 'last-provider');
        }
        query('DELETE FROM identities WHERE user_id = ? AND provider = ?', [$userId, $provider]);
    });
    send(200, ['ok' => true]);
});
