<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/signin.php';

run('GET', static function (): void {
    // Browsers shorten the life of cookies made by scripts, so the guest's progress is sent back as it came.
    if (preg_match('/(?:^|;\s*)kye_p=([A-Za-z0-9_.-]{1,3900})(?:;|$)/D', (string) ($_SERVER['HTTP_COOKIE'] ?? ''), $found)) {
        set_cookie('kye_p', $found[1], 400 * 86400, config()['base'], false);
    }

    $session = session();
    $user = null;
    if ($session !== null) {
        $identities = identities($session['user_id']);
        // The id only says whether it is the same player as before.
        $user = ['id' => substr(b64url(hash_hmac('sha256', 'player|' . $session['user_id'], app_key(), true)), 0, 22), 'name' => $identities[0]['name'] ?? 'Player',
            'contact' => array_values(array_filter(array_column($identities, 'email')))[0] ?? '', 'providers' => array_column($identities, 'provider')]
            + ((string) config()['events'] === '' ? [] : ['mark' => account_mark($session['user_id'])]);
    } elseif (isset($_COOKIE[SESSION_COOKIE])) {
        forget_session_cookie();
    }
    send(200, [
        'user' => $user,
        'providers' => provider_ids(),
        'csrf' => $session['csrf'] ?? null,
        'events' => (string) config()['events'],
        'replays' => (config()['replays'] ?? false) === true,
    ]);
});
