<?php
declare(strict_types=1);

namespace Kye;

const SIGN_IN_COOKIE = '__Secure-kye_o';
const SIGN_IN_SECONDS = 600;
const CLOCK_SKEW = 120;

const PROVIDERS = [
    'google' => [
        'authorize' => 'https://accounts.google.com/o/oauth2/v2/auth',
        'token' => 'https://oauth2.googleapis.com/token',
        'keys' => 'https://www.googleapis.com/oauth2/v3/certs',
        'scope' => 'openid profile email',
        'extra' => ['prompt' => 'select_account'],
    ],
    'microsoft' => [
        'authorize' => 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
        'token' => 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
        'keys' => 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
        'scope' => 'openid profile email',
        'extra' => ['prompt' => 'select_account', 'response_mode' => 'query'],
    ],
    'discord' => [
        'authorize' => 'https://discord.com/oauth2/authorize',
        'token' => 'https://discord.com/api/oauth2/token',
        'user' => 'https://discord.com/api/v10/users/@me',
        'scope' => 'identify email',
        'extra' => [],
    ],
];

/** The sign-in did not work out; the reason goes to the log only. */
final class SignInFailed extends \Exception
{
}

/** Names of the providers that are configured. */
function provider_ids(): array
{
    return array_values(array_filter(
        array_keys(PROVIDERS),
        static fn(string $id): bool => (string) (config()['providers'][$id]['client_id'] ?? '') !== '',
    ));
}

function provider(string $id): array
{
    return array_replace(PROVIDERS[$id], config()['providers'][$id]);
}

function callback_url(): string
{
    return origin() . config()['base'] . 'api/callback.php';
}

/** One HTTP request to a provider: checked certificate, no redirects, limited in time and size. Gives the JSON of a 200. */
function fetch_json(string $url, ?array $form = null, array $headers = []): array
{
    if (!str_starts_with($url, 'https://') && !(config()['insecure_test'] === true && str_starts_with($url, 'http://'))) {
        throw new SignInFailed('address');
    }
    $headers[] = 'Accept: application/json';
    $headers[] = 'Connection: close';
    if ($form !== null) {
        $headers[] = 'Content-Type: application/x-www-form-urlencoded';
    }
    $deadline = microtime(true) + 5;
    $stream = @fopen($url, 'rb', false, stream_context_create([
        'http' => [
            'method' => $form === null ? 'GET' : 'POST',
            'header' => $headers,
            'content' => $form === null ? '' : http_build_query($form),
            'user_agent' => 'DiscordBot (' . origin() . ', 1.0)',
            'protocol_version' => 1.1,
            'follow_location' => 0,
            'ignore_errors' => true,
            'timeout' => 5.0,
        ],
        'ssl' => [
            'verify_peer' => true,
            'verify_peer_name' => true,
            'allow_self_signed' => false,
            'crypto_method' => STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT,
        ],
    ]));
    if ($stream === false) {
        throw new SignInFailed('no-connection');
    }
    try {
        $status = stream_get_meta_data($stream)['wrapper_data'][0] ?? '';
        if (!is_string($status) || !preg_match('~^HTTP/1\.[01] 200\b~', $status)) {
            throw new SignInFailed('status');
        }
        $text = '';
        while (!feof($stream)) {
            $left = $deadline - microtime(true);
            if ($left <= 0) {
                throw new SignInFailed('timeout');
            }
            stream_set_timeout($stream, (int) $left, (int) (fmod($left, 1) * 1e6));
            $part = fread($stream, 16384);
            if ($part === false || stream_get_meta_data($stream)['timed_out']) {
                throw new SignInFailed('timeout');
            }
            $text .= $part;
            if (strlen($text) > 262144) {
                throw new SignInFailed('too-large');
            }
        }
    } finally {
        fclose($stream);
    }
    $data = json_decode($text, true, 16);
    if (!is_array($data)) {
        throw new SignInFailed('not-json');
    }
    return $data;
}

/** Exchanges the code and gives [subject, name, email] of who signed in. */
function who_signed_in(string $id, string $code, string $verifier, string $nonce): array
{
    $provider = provider($id);
    $tokens = fetch_json($provider['token'], [
        'grant_type' => 'authorization_code',
        'code' => $code,
        'redirect_uri' => callback_url(),
        'client_id' => $provider['client_id'],
        'client_secret' => $provider['client_secret'] ?? '',
        'code_verifier' => $verifier,
    ]);
    if ($id === 'discord') {
        $access = $tokens['access_token'] ?? null;
        if (!is_string($access) || !preg_match('~^[\x21-\x7e]{1,4096}$~D', $access)) {
            throw new SignInFailed('access-token');
        }
        $user = fetch_json($provider['user'], null, ['Authorization: Bearer ' . $access]);
        $subject = $user['id'] ?? null;
        $name = $user['global_name'] ?? $user['username'] ?? null;
        $email = $user['email'] ?? null;
    } else {
        $claims = id_token_claims($id, $tokens['id_token'] ?? null, $nonce);
        $subject = $claims['sub'] ?? null;
        $name = $claims['name'] ?? null;
        $email = $claims['email'] ?? null;
    }
    if (!is_string($subject) || !preg_match('/^[\x21-\x7e]{1,200}$/D', $subject)) {
        throw new SignInFailed('subject');
    }
    if ($id === 'microsoft') {
        // A subject is only unique together with its issuer, and here each tenant is one.
        $subject = strtolower($claims['tid']) . '.' . $subject;
    }
    return [$subject, clean_name($name), clean_email($email)];
}

/** Only shown to the player as how to reach them; it says nothing about who they are. */
function clean_email(mixed $email): string
{
    return is_string($email) && strlen($email) <= 254 && filter_var($email, FILTER_VALIDATE_EMAIL) !== false ? $email : '';
}

function clean_name(mixed $name): string
{
    $name = is_string($name) ? mb_scrub(substr($name, 0, 1000), 'UTF-8') : '';
    $name = trim((string) preg_replace('/[\p{C}\p{Z}\s]+/u', ' ', $name));
    $name = trim(mb_substr($name, 0, 64, 'UTF-8'));
    return $name === '' ? 'Player' : $name;
}

/** Checks an ID token's signature and claims. */
function id_token_claims(string $id, mixed $token, string $nonce): array
{
    if (!is_string($token) || strlen($token) > 16384 || substr_count($token, '.') !== 2) {
        throw new SignInFailed('id-token');
    }
    [$head64, $claims64, $signature64] = explode('.', $token);
    $head = json_decode(b64url_decode($head64) ?? '', true, 8);
    $claims = json_decode(b64url_decode($claims64) ?? '', true, 8);
    $signature = b64url_decode($signature64);
    if (!is_array($head) || !is_array($claims) || $signature === null) {
        throw new SignInFailed('id-token');
    }
    if (($head['alg'] ?? null) !== 'RS256' || !is_string($head['kid'] ?? null) || isset($head['crit'])) {
        throw new SignInFailed('algorithm');
    }

    $iss = $claims['iss'] ?? null;
    if ($id === 'google') {
        $issuerOk = in_array($iss, ['https://accounts.google.com', 'accounts.google.com'], true);
    } else {
        $tid = $claims['tid'] ?? null;
        $issuerOk = is_string($tid)
            && preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/Di', $tid) === 1
            && $iss === "https://login.microsoftonline.com/$tid/v2.0";
    }
    if (!$issuerOk) {
        throw new SignInFailed('issuer');
    }

    $key = signing_key($id, $head['kid']);
    // Microsoft names in some keys the issuer they are for.
    if (isset($key['issuer']) && $id === 'microsoft'
        && (!is_string($key['issuer']) || str_replace('{tenantid}', $claims['tid'], $key['issuer']) !== $iss)) {
        throw new SignInFailed('key-issuer');
    }
    $public = openssl_pkey_get_public(jwk_to_pem($key));
    if ($public === false || (openssl_pkey_get_details($public)['bits'] ?? 0) < 2048
        || openssl_verify("$head64.$claims64", $signature, $public, OPENSSL_ALGO_SHA256) !== 1) {
        throw new SignInFailed('signature');
    }

    $client = provider($id)['client_id'];
    $aud = $claims['aud'] ?? null;
    $azp = $claims['azp'] ?? null;
    if (is_array($aud) ? (!in_array($client, $aud, true) || (count($aud) > 1 && $azp === null)) : $aud !== $client) {
        throw new SignInFailed('audience');
    }
    if ($azp !== null && $azp !== $client) {
        throw new SignInFailed('authorized-party');
    }
    $now = time();
    $exp = $claims['exp'] ?? null;
    $iat = $claims['iat'] ?? null;
    $nbf = $claims['nbf'] ?? 0;
    if (!is_int($exp) || $exp <= $now - CLOCK_SKEW) {
        throw new SignInFailed('expired');
    }
    if (!is_int($iat) || $iat > $now + CLOCK_SKEW || $iat < $now - 3600 || !is_int($nbf) || $nbf > $now + CLOCK_SKEW) {
        throw new SignInFailed('issued-at');
    }
    if (!is_string($claims['nonce'] ?? null) || !hash_equals($nonce, $claims['nonce'])) {
        throw new SignInFailed('nonce');
    }
    return $claims;
}

/** The provider's key with this id. Keys are kept for a day; an unknown id gets them anew, at most every 5 minutes. */
function signing_key(string $id, string $kid): array
{
    $find = static function (?array $cached) use ($kid): ?array {
        foreach ($cached === null ? [] : json_decode($cached['body'], true) as $key) {
            if ($key['kid'] === $kid) {
                return $key;
            }
        }
        return null;
    };
    $read = static fn(): ?array => row('SELECT body, fetched_at FROM signing_keys WHERE provider = ?', [$id]);

    $cached = $read();
    $key = $find($cached);
    if ($key !== null && $cached['fetched_at'] > time() - 86400) {
        return $key;
    }
    $lock = "kye_keys_$id";
    if (row('SELECT GET_LOCK(?, 8) AS got', [$lock])['got'] !== 1) {
        throw new SignInFailed('keys-busy');
    }
    try {
        $cached = $read();
        $key = $find($cached);
        $age = $cached === null ? PHP_INT_MAX : time() - $cached['fetched_at'];
        if ($age < ($key === null ? 300 : 86400)) {
            return $key ?? throw new SignInFailed('unknown-key');
        }
        $keys = [];
        $given = fetch_json(provider($id)['keys'])['keys'] ?? null;
        foreach (is_array($given) ? $given : [] as $k) {
            if (is_array($k) && ($k['kty'] ?? null) === 'RSA' && ($k['use'] ?? 'sig') === 'sig' && ($k['alg'] ?? 'RS256') === 'RS256'
                && is_string($k['kid'] ?? null) && is_string($k['n'] ?? null) && is_string($k['e'] ?? null)) {
                $keys[] = array_intersect_key($k, ['kid' => 1, 'n' => 1, 'e' => 1, 'issuer' => 1]);
            }
        }
        if ($keys === []) {
            throw new SignInFailed('no-keys');
        }
        $cached = ['body' => json_encode($keys, JSON_THROW_ON_ERROR), 'fetched_at' => time()];
        query('REPLACE INTO signing_keys (provider, body, fetched_at) VALUES (?, ?, ?)', [$id, ...array_values($cached)]);
        return $find($cached) ?? throw new SignInFailed('unknown-key');
    } finally {
        query('DO RELEASE_LOCK(?)', [$lock]);
    }
}

function jwk_to_pem(array $key): string
{
    $der = static function (int $tag, string $body): string {
        $length = strlen($body);
        if ($length < 128) {
            return chr($tag) . chr($length) . $body;
        }
        $bytes = ltrim(pack('N', $length), "\0");
        return chr($tag) . chr(0x80 | strlen($bytes)) . $bytes . $body;
    };
    $number = static function (string $text) use ($der): string {
        $bytes = ltrim(b64url_decode($text) ?? '', "\0");
        if ($bytes === '') {
            throw new SignInFailed('key');
        }
        return $der(0x02, (ord($bytes[0]) & 0x80 ? "\0" : '') . $bytes);
    };
    $rsa = $der(0x30, $number($key['n']) . $number($key['e']));
    // 1.2.840.113549.1.1.1 (rsaEncryption) with no parameters.
    $info = $der(0x30, hex2bin('300d06092a864886f70d0101010500') . $der(0x03, "\0" . $rsa));
    return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($info), 64, "\n") . "-----END PUBLIC KEY-----\n";
}

/** The player this identity belongs to, made when there is none yet. $new: whether it was made. */
function sign_in(string $provider, string $subject, string $name, string $email, ?bool &$new = null): int
{
    return transaction(static function () use ($provider, $subject, $name, $email, &$new): int {
        $new = false;
        $known = row('SELECT user_id FROM identities WHERE provider = ? AND subject = ?', [$provider, $subject]);
        if ($known !== null) {
            query('UPDATE identities SET name = ?, email = ? WHERE provider = ? AND subject = ?', [$name, $email, $provider, $subject]);
            return $known['user_id'];
        }
        query('INSERT INTO users (created_at) VALUES (?)', [time()]);
        $userId = (int) db()->lastInsertId();
        add_identity($userId, $provider, $subject, $name, $email);
        $new = true;
        return $userId;
    });
}

/** Adds an identity to a player: ok, taken (it is another player's) or failed (there is one of this provider already). */
function link_identity(int $userId, string $provider, string $subject, string $name, string $email): string
{
    return transaction(static function () use ($userId, $provider, $subject, $name, $email): string {
        lock_user($userId);
        $known = row('SELECT user_id FROM identities WHERE provider = ? AND subject = ?', [$provider, $subject]);
        if ($known !== null) {
            return $known['user_id'] === $userId ? 'ok' : 'taken';
        }
        if (in_array($provider, array_column(identities($userId), 'provider'), true)) {
            return 'failed';
        }
        add_identity($userId, $provider, $subject, $name, $email);
        return 'ok';
    });
}

function add_identity(int $userId, string $provider, string $subject, string $name, string $email): void
{
    query(
        'INSERT INTO identities (provider, subject, user_id, name, email, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [$provider, $subject, $userId, $name, $email, time()],
    );
}
