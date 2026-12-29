<?php
declare(strict_types=1);

namespace Kye;

const SESSION_COOKIE = '__Secure-kye_s';
const SESSION_SECONDS = 180 * 86400;

/** The request's session: user_id, token_hash, csrf. The database is only asked when there is a cookie for it. */
function session(): ?array
{
    $token = $_COOKIE[SESSION_COOKIE] ?? null;
    if (!is_token($token)) {
        return null;
    }
    $now = time();
    $hash = hash('sha256', $token, true);
    $row = row('SELECT user_id, renewed_at FROM sessions WHERE token_hash = ? AND expires_at > ?', [$hash, $now]);
    if ($row === null) {
        return null;
    }
    if ($row['renewed_at'] <= $now - 86400) {
        query(
            'UPDATE sessions SET renewed_at = ?, expires_at = ? WHERE token_hash = ?',
            [$now, $now + SESSION_SECONDS, $hash],
        );
        set_cookie(SESSION_COOKIE, $token, SESSION_SECONDS, config()['base']);
    }
    return [
        'user_id' => $row['user_id'],
        'token_hash' => $hash,
        'csrf' => b64url(hash_hmac('sha256', 'csrf|' . $token, app_key(), true)),
    ];
}

/** What events carry to say whose they are: the account's number, and a proof that it comes from here. */
function account_mark(int $userId): string
{
    return $userId . '.' . substr(b64url(hash_hmac('sha256', 'events|' . $userId, app_key(), true)), 0, 22);
}

function need_session(): array
{
    return session() ?? throw new Fail(401, 'signed-out');
}

/** Starts a session with a new token, in place of the one the browser had. */
function start_session(int $userId): void
{
    $old = $_COOKIE[SESSION_COOKIE] ?? null;
    if (is_token($old)) {
        query('DELETE FROM sessions WHERE token_hash = ?', [hash('sha256', $old, true)]);
    }
    $token = random_token();
    $now = time();
    query(
        'INSERT INTO sessions (token_hash, user_id, created_at, renewed_at, expires_at) VALUES (?, ?, ?, ?, ?)',
        [hash('sha256', $token, true), $userId, $now, $now, $now + SESSION_SECONDS],
    );
    set_cookie(SESSION_COOKIE, $token, SESSION_SECONDS, config()['base']);
}

function forget_session_cookie(): void
{
    set_cookie(SESSION_COOKIE, '', 0, config()['base']);
}

/** Holds the player's row until the transaction ends, so that changes to one player happen one after another. */
function lock_user(int $userId): array
{
    return row('SELECT created_at, last_key, last_at FROM users WHERE id = ? FOR UPDATE', [$userId])
        ?? throw new Fail(401, 'signed-out');
}

/** The player's sign-ins, the first one first; its name is the player's name. */
function identities(int $userId): array
{
    return query(
        'SELECT provider, subject, name, email, created_at FROM identities WHERE user_id = ? ORDER BY created_at, provider',
        [$userId],
    )->fetchAll();
}
