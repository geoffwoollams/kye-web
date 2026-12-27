<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/signin.php';

/** Finishes the sign-in that this request belongs to and says how it went. $about: what more the game is told. */
function finish(string &$about): string
{
    $state = $_GET['state'] ?? null;
    $browser = $_COOKIE[SIGN_IN_COOKIE] ?? null;
    if (!is_token($state) || !is_token($browser)) {
        throw new SignInFailed('state');
    }
    // Taking the row out and reading it are one step, so a state works once.
    $begun = row(
        'DELETE FROM sign_ins WHERE state_hash = ? AND browser_hash = ? AND expires_at > ?
         RETURNING provider, nonce, verifier, link_user_id',
        [hash('sha256', $state, true), hash('sha256', $browser, true), time()],
    );
    if ($begun === null) {
        throw new SignInFailed('state');
    }
    $about = '&by=' . $begun['provider'] . ($begun['link_user_id'] === null ? '' : '&link=1');
    set_cookie(SIGN_IN_COOKIE, '', 0, config()['base'] . 'api/');

    if (isset($_GET['error'])) {
        return $_GET['error'] === 'access_denied' ? 'cancelled' : throw new SignInFailed('provider-error');
    }
    $code = $_GET['code'] ?? null;
    if (!is_string($code) || $code === '' || strlen($code) > 4096 || !in_array($begun['provider'], provider_ids(), true)) {
        throw new SignInFailed('code');
    }
    $userId = $begun['link_user_id'];
    if ($userId !== null && (session()['user_id'] ?? null) !== $userId) {
        throw new SignInFailed('link-session');
    }

    [$subject, $name, $email] = who_signed_in($begun['provider'], $code, $begun['verifier'], $begun['nonce']);
    if ($userId === null) {
        $userId = sign_in($begun['provider'], $subject, $name, $email, $new);
        $about .= $new ? '&new=1' : '';
    } else {
        $result = link_identity($userId, $begun['provider'], $subject, $name, $email);
        if ($result !== 'ok') {
            return $result;
        }
    }
    start_session($userId);
    return 'ok';
}

run('GET', static function (): void {
    $game = origin() . config()['base'];
    rate_limit('callback', client_address(), 60, 600);
    $about = '';
    try {
        $result = finish($about);
    } catch (SignInFailed $e) {
        error_log('kye: sign-in failed: ' . $e->getMessage());
        $result = 'failed';
    }
    redirect($game . '#signin=' . $result . $about);
}, true);
