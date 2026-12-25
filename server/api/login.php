<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/signin.php';

run('GET', static function (): void {
    $id = $_GET['provider'] ?? null;
    if (!is_string($id) || !in_array($id, provider_ids(), true)) {
        throw new Fail(400, 'provider');
    }
    $callback = callback_url();
    $link = ($_GET['link'] ?? null) === '1';
    if ($link && ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') {
        throw new Fail(403, 'origin');
    }
    rate_limit('login', client_address(), 60, 600);
    $userId = $link ? need_session()['user_id'] : null;
    clean_up();

    $state = random_token();
    $browser = random_token();
    $nonce = random_token();
    $verifier = random_token();
    query(
        'INSERT INTO sign_ins (state_hash, browser_hash, provider, nonce, verifier, link_user_id, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
            hash('sha256', $state, true), hash('sha256', $browser, true),
            $id, $nonce, $verifier, $userId, time() + SIGN_IN_SECONDS,
        ],
    );
    set_cookie(SIGN_IN_COOKIE, $browser, SIGN_IN_SECONDS, config()['base'] . 'api/');

    $provider = provider($id);
    redirect($provider['authorize'] . '?' . http_build_query([
        'response_type' => 'code',
        'client_id' => $provider['client_id'],
        'redirect_uri' => $callback,
        'scope' => $provider['scope'],
        'state' => $state,
        'code_challenge' => b64url(hash('sha256', $verifier, true)),
        'code_challenge_method' => 'S256',
    ] + ($id === 'discord' ? [] : ['nonce' => $nonce]) + $provider['extra']));
}, true);
