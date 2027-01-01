<?php
// Plays the browser against the whole server. Argument: main, paused or stopped (the state of the database).
declare(strict_types=1);

const SITE = 'https://example.com';
const API = SITE . '/game/api/';
const PROVIDER = 'http://provider:8080';
const S = '__Secure-kye_s';
const O = '__Secure-kye_o';

$count = 0;
$failed = 0;

function check(string $what, bool $ok, mixed $shown = null): void
{
    global $count, $failed;
    $count++;
    $shown = $shown instanceof Answer ? [$shown->status, $shown->body] : $shown;
    echo $ok ? 'pass' : 'FAIL', "  $what", $ok || $shown === null ? '' : '  ' . substr(json_encode($shown, JSON_INVALID_UTF8_SUBSTITUTE), 0, 600), "\n";
    $failed += $ok ? 0 : 1;
}

final class Answer
{
    public int $status = 0;
    public array $headers = [];
    public string $body = '';

    public function json(): mixed
    {
        return json_decode($this->body, true);
    }

    public function header(string $name): ?string
    {
        return $this->headers[$name][0] ?? null;
    }

    /** The Set-Cookie line of this cookie. */
    public function cookie(string $name): ?string
    {
        foreach ($this->headers['set-cookie'] ?? [] as $line) {
            if (str_starts_with($line, "$name=")) {
                return $line;
            }
        }
        return null;
    }
}

final class Browser
{
    /** name => [value, path] */
    public array $cookies = [];
    public ?string $csrf = null;

    public function handle(string $method, string $url, ?string $body = null, array $headers = []): array
    {
        $path = parse_url($url, PHP_URL_PATH) ?: '/';
        $cookies = [];
        foreach ($this->cookies as $name => [$value, $scope]) {
            if (str_starts_with($path, $scope)) {
                $cookies[] = "$name=$value";
            }
        }
        if ($cookies !== [] && str_starts_with($url, SITE)) {
            $headers[] = 'Cookie: ' . implode('; ', $cookies);
        }
        $answer = new Answer();
        $curl = curl_init($url);
        curl_setopt_array($curl, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_SSL_VERIFYPEER => false,
            CURLOPT_SSL_VERIFYHOST => 0,
            CURLOPT_TIMEOUT => 100,
            CURLOPT_PATH_AS_IS => true,
            // Very long headers do not fit in curl's HTTP/2.
            CURLOPT_HTTP_VERSION => strlen(implode($headers)) > 8000 ? CURL_HTTP_VERSION_1_1 : CURL_HTTP_VERSION_NONE,
            CURLOPT_HTTPHEADER => [...$headers, 'Expect:'],
            CURLOPT_NOBODY => $method === 'HEAD',
            CURLOPT_HEADERFUNCTION => static function ($curl, string $line) use ($answer): int {
                if (str_contains($line, ':')) {
                    [$name, $value] = explode(':', $line, 2);
                    $answer->headers[strtolower($name)][] = trim($value);
                }
                return strlen($line);
            },
        ]);
        if ($body !== null) {
            curl_setopt($curl, CURLOPT_POSTFIELDS, $body);
        }
        return [$curl, $answer];
    }

    public function take(CurlHandle $curl, Answer $answer): Answer
    {
        $answer->status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        foreach ($answer->headers['set-cookie'] ?? [] as $line) {
            if (preg_match('/^([^=]+)=([^;]*).*?path=([^;]+)/i', $line, $m)) {
                if ($m[2] === '' || preg_match('/max-age=0/i', $line)) {
                    unset($this->cookies[$m[1]]);
                } else {
                    $this->cookies[$m[1]] = [$m[2], $m[3]];
                }
            }
        }
        return $answer;
    }

    public function request(string $method, string $url, ?string $body = null, array $headers = []): Answer
    {
        [$curl, $answer] = $this->handle($method, $url, $body, $headers);
        $body = curl_exec($curl);
        $answer->body = $body === false ? 'no answer: ' . curl_error($curl) : $body;
        return $this->take($curl, $answer);
    }

    public function get(string $path, array $headers = []): Answer
    {
        return $this->request('GET', API . $path, null, $headers);
    }

    public function postHeaders(): array
    {
        return ['Content-Type: application/json', 'X-CSRF: ' . $this->csrf, 'Origin: ' . SITE, 'Sec-Fetch-Site: same-origin'];
    }

    public function post(string $path, mixed $data, ?array $headers = null): Answer
    {
        return $this->request('POST', API . $path, is_string($data) ? $data : json_encode($data), $headers ?? $this->postHeaders());
    }

    public function session(): array
    {
        $data = $this->get('session.php')->json() ?? [];
        $this->csrf = $data['csrf'] ?? null;
        return $data;
    }

    /** Goes to the provider and gives the address it sends the browser back to. */
    public function begin(string $provider, string $user = 'someone', string $mode = '', bool $link = false, array $more = []): string
    {
        $login = $this->get("login.php?provider=$provider" . ($link ? '&link=1' : ''));
        $to = $login->header('location') ?? '';
        if ($login->status !== 302 || !str_starts_with($to, PROVIDER . "/$provider/authorize?")) {
            return 'login: ' . $login->status . ' ' . $login->body;
        }
        $answer = $this->request('GET', $to . '&' . http_build_query(['test_user' => $user, 'test_mode' => $mode] + $more));
        return $answer->header('location') ?? 'provider: ' . $answer->body;
    }

    /** A whole sign-in; gives how it ended. $last: where it led to. */
    public function signIn(string $provider, string $user = 'someone', string $mode = '', bool $link = false, array $more = [], ?string &$last = null): string
    {
        $back = $this->begin($provider, $user, $mode, $link, $more);
        if (!str_starts_with($back, SITE)) {
            return $back;
        }
        $answer = $this->request('GET', $back);
        $last = $answer->header('location');
        return ending($answer);
    }
}

/** The player of an answer without the id, which has to be there and to stay the same for a name. */
function who(array $session): ?array
{
    static $ids = [];
    $user = $session['user'] ?? null;
    if ($user === null || !preg_match('/^[\w-]{22}$/D', $user['id'] ?? '') || ($ids[$user['id']] ??= $user['name']) === '') {
        return null;
    }
    unset($user['id'], $user['contact'], $user['mark']);
    return $user;
}

function ending(Answer $a): string
{
    $to = $a->header('location') ?? '';
    return $a->status === 302 && preg_match('~^https://example\.com/game/#signin=(\w+)((?:&by=(?:google|microsoft|discord)(?:&(?:new|link)=1)?)?)$~D', $to, $m) ? $m[1] : "$a->status $to $a->body";
}

function sql(string $sql, array $values = []): array
{
    static $db = null;
    $db ??= new PDO('mysql:host=db;dbname=kye;charset=utf8mb4', 'root', getenv('ROOT_PASSWORD'), [PDO::ATTR_EMULATE_PREPARES => false]);
    $s = $db->prepare($sql);
    $s->execute($values);
    return $s->columnCount() ? $s->fetchAll(PDO::FETCH_NUM) : [];
}

function number(string $sql, array $values = []): int
{
    return (int) sql($sql, $values)[0][0];
}

function fresh_limits(): void
{
    sql('DELETE FROM rate_limits');
}

function keys_mode(string $mode): void
{
    file_get_contents(PROVIDER . '/control?keys=' . $mode);
}

/** The reason of the last refused sign-in. */
function reason(): string
{
    preg_match_all('/kye: sign-in failed: (\S+)/', (string) @file_get_contents('/log/php.log'), $m);
    return end($m[1]) ?: '';
}

function is_error(Answer $a, int $status, string $error): bool
{
    return $a->status === $status && $a->json() === ['error' => $error];
}

if ($argv[1] !== 'main') {
    $b = new Browser();
    $a = $b->get('session.php');
    check("$argv[1]: session.php for a guest", $a->status === 200 && $a->json()['user'] === null && count($a->json()['providers']) === 3, $a);
    $b->cookies[S] = [str_repeat('a', 43), '/game/'];
    $b->cookies[O] = [str_repeat('a', 43), '/game/api/'];
    $b->csrf = 'x';
    foreach (['session.php', 'login.php?provider=google', 'callback.php?code=x&state=' . str_repeat('a', 43), 'export.php'] as $path) {
        $start = microtime(true);
        $a = $b->get($path);
        check("$argv[1]: GET $path", is_error($a, 503, 'unavailable') && microtime(true) - $start < 60, $a);
    }
    foreach (['sync.php', 'logout.php', 'unlink.php', 'delete.php', 'report.php', 'replay.php'] as $path) {
        $a = $b->post($path, ['message' => 'x', 'levels' => new stdClass()]);
        check("$argv[1]: POST $path", is_error($a, 503, 'unavailable'), $a);
    }
    echo "$count checks, $failed failed\n";
    exit($failed ? 1 : 0);
}

$levels = require '/srv/game/api/lib/levels.php';

echo "# Guest\n";
$b = new Browser();
$a = $b->get('session.php');
check('a guest has no user', $a->status === 200 && $a->json() === ['user' => null, 'providers' => ['google', 'microsoft', 'discord'], 'csrf' => null, 'events' => '/events', 'replays' => true], $a);
check('a guest gets no cookie', !isset($a->headers['set-cookie']));
check('headers of an answer', $a->header('cache-control') === 'no-store' && $a->header('x-content-type-options') === 'nosniff'
    && str_starts_with((string) $a->header('content-security-policy'), "default-src 'none'") && $a->header('referrer-policy') === 'no-referrer'
    && $a->header('content-type') === 'application/json' && $a->header('x-powered-by') === null && $a->header('strict-transport-security') !== null, $a->headers);
foreach (['login.php?provider=x', 'login.php?provider=google&link=1'] as $path) {
    $a = $b->get($path, ['Accept: text/html,*/*']);
    check("a link that fails leads to the game: $path", ending($a) === 'failed', $a);
}
$value = 'v1.' . str_repeat('aB-_', 900);
$line = (string) $b->get('session.php', ["Cookie: other=1; kye_p=$value; more=2"])->cookie('kye_p');
check('the progress cookie comes back unchanged', str_starts_with($line, "kye_p=$value;"), $line);
check('the progress cookie is for scripts, 400 days, secure', !stripos($line, 'httponly') && stripos($line, '; secure')
    && stripos($line, '; samesite=lax') && stripos($line, '; path=/game/;') && stripos($line, '; max-age=34560000'), $line);
foreach (['a%41', 'a b', 'a"b', '', str_repeat('a', 3901), 'a<b', "a\u{e9}"] as $bad) {
    check('no progress cookie for ' . json_encode(substr($bad, 0, 8)), (new Browser())->get('session.php', ["Cookie: kye_p=$bad"])->cookie('kye_p') === null);
}

echo "# Signing in\n";
$login = $b->get('login.php?provider=google');
$line = (string) $login->cookie(O);
check('the sign-in cookie is bound to the browser', $login->status === 302 && stripos($line, '; httponly') && stripos($line, '; secure')
    && stripos($line, '; samesite=lax') && stripos($line, '; path=/game/api/;') && stripos($line, '; max-age=600'), $line);
parse_str((string) parse_url((string) $login->header('location'), PHP_URL_QUERY), $q);
check('only the least is asked for', $q['scope'] === 'openid profile email' && $q['code_challenge_method'] === 'S256' && isset($q['nonce'], $q['state']));
foreach (['google', 'microsoft', 'discord'] as $provider) {
    $b = new Browser();
    $back = $b->begin($provider, "first-$provider");
    $a = $b->request('GET', $back);
    check("$provider: sign-in", ending($a) === 'ok', ending($a) . ' ' . reason());
    check("$provider: a new account is called new", str_ends_with($a->header('location') ?? '', "#signin=ok&by=$provider&new=1"), $a);
    $line = (string) $a->cookie(S);
    check("$provider: session cookie", preg_match('/^__Secure-kye_s=[\w-]{43};/', $line) && stripos($line, '; httponly') && stripos($line, '; secure')
        && stripos($line, '; samesite=lax') && stripos($line, '; path=/game/;') && stripos($line, '; max-age=15552000'), $line);
    check("$provider: the sign-in cookie is gone", !isset($b->cookies[O]));
    $s = $b->session();
    check("$provider: name and provider", who($s) === ['name' => "Name of first-$provider", 'providers' => [$provider]] && is_string($s['csrf']), $s);
    check("$provider: how to reach the player", $s['user']['contact'] === "first-$provider@example.com", $s);
    check("$provider: the token itself is not stored", number('SELECT COUNT(*) FROM sessions WHERE token_hash = ?', [hash('sha256', $b->cookies[S][0], true)]) === 1);
    check("$provider: the same state again", ending($b->request('GET', $back)) === 'failed');
}
$subject = sql("SELECT subject FROM identities WHERE provider = 'microsoft'")[0][0];
check('a Microsoft subject carries its tenant', $subject === '11111111-2222-3333-4444-555555555555.first-microsoft', $subject);
$b = new Browser();
check('the same subject of another tenant is somebody else', $b->signIn('microsoft', 'first-microsoft', '', false, ['test_tenant' => '99999999-2222-3333-4444-555555555555']) === 'ok'
    && number("SELECT COUNT(DISTINCT user_id) FROM identities WHERE provider = 'microsoft'") === 2);
foreach (['short_issuer', 'aud_array', 'aud_two_azp'] as $mode) {
    check("google: $mode is fine", ($r = (new Browser())->signIn('google', 'first-google', $mode)) === 'ok', $r . ' ' . reason());
}
$b = new Browser();
$b->signIn('google', 'first-google', '', false, [], $last);
check('and it is not called new', str_ends_with($last ?? '', '#signin=ok&by=google'), $last);
check('signing in again is the same player', number("SELECT COUNT(*) FROM identities WHERE provider = 'google'") === 1);
$b = new Browser();
$b->signIn('google', 'first-google', '', false, ['test_name' => "New\0 <i>name</i>\n" . str_repeat('x', 100)]);
$name = $b->session()['user']['name'];
check('the name follows the provider, cleaned', str_starts_with($name, 'New <i>name</i> xx') && mb_strlen($name) === 64, $name);
$b = new Browser();
$b->signIn('discord', 'plain', 'no_global_name');
check('no email address is no problem', $b->session()['user']['contact'] === '');
check('discord: the user name if there is no other', $b->session()['user']['name'] === 'user-plain');
check('no provider token is stored', number("SELECT COUNT(*) FROM signing_keys WHERE body LIKE '%never-store-this%'") === 0);

echo "# Providers that misbehave\n";
$users = number('SELECT COUNT(*) FROM users');
$sessions = number('SELECT COUNT(*) FROM sessions');
$modes = [
    'wrong_nonce' => 'nonce', 'no_nonce' => 'nonce', 'wrong_aud' => 'audience', 'aud_array_other' => 'audience', 'aud_two' => 'audience',
    'wrong_azp' => 'authorized-party', 'expired' => 'expired', 'exp_text' => 'expired', 'future_iat' => 'issued-at', 'old_iat' => 'issued-at',
    'wrong_issuer' => 'issuer', 'no_sub' => 'subject', 'sub_number' => 'subject', 'unknown_kid' => 'unknown-key', 'no_kid' => 'algorithm',
    'alg_none' => 'algorithm', 'alg_none_case' => 'algorithm', 'hs256' => 'algorithm', 'crit' => 'algorithm', 'hs256_as_rs256' => 'signature',
    'no_signature' => 'signature', 'other_key' => 'signature', 'bad_signature' => 'signature', 'changed_claims' => 'signature',
    'two_parts' => 'id-token', 'no_id_token' => 'id-token', 'token_error' => 'status', 'token_garbage' => 'not-json', 'token_types' => 'id-token',
    'token_huge' => 'too-large', 'token_redirect' => 'status', 'token_slow' => 'no-connection|timeout|status', 'token_drip' => 'timeout', 'server_error' => 'provider-error',
];
$expect = static function (string $provider, string $mode, string $why): void {
    $b = new Browser();
    $r = $b->signIn($provider, 'victim', $mode);
    check("$provider: $mode is refused", $r === 'failed' && preg_match("/^($why)$/D", reason()) && !isset($b->cookies[S]), "$r " . reason());
};
foreach ($modes as $mode => $why) {
    fresh_limits();
    $expect('google', $mode, $why);
}
foreach (['wrong_nonce' => 'nonce', 'wrong_aud' => 'audience', 'expired' => 'expired', 'bad_signature' => 'signature', 'alg_none' => 'algorithm',
    'wrong_issuer' => 'issuer', 'other_tenant' => 'issuer', 'bad_tenant' => 'issuer'] as $mode => $why) {
    $expect('microsoft', $mode, $why);
}
fresh_limits();
foreach (['token_error' => 'status', 'token_types' => 'access-token', 'token_huge' => 'too-large', 'token_redirect' => 'status', 'me_error' => 'status',
    'me_no_id' => 'subject', 'me_id_number' => 'subject', 'me_id_array' => 'subject'] as $mode => $why) {
    $expect('discord', $mode, $why);
}
check('cancelling', (new Browser())->signIn('google', 'x', 'access_denied') === 'cancelled');
check('none of this made a player or a session', number('SELECT COUNT(*) FROM users') === $users && number('SELECT COUNT(*) FROM sessions') === $sessions);

echo "# Signing keys\n";
fresh_limits();
keys_mode('rotated');
check('a new key is not looked for again at once', (new Browser())->signIn('google', 'first-google', 'rotated') === 'failed' && file_get_contents(PROVIDER . '/hits') === '0');
sql("UPDATE signing_keys SET fetched_at = fetched_at - 400");
check('a new key is found later', ($r = (new Browser())->signIn('google', 'first-google', 'rotated')) === 'ok', "$r " . reason());
(new Browser())->signIn('google', 'first-google', 'rotated');
check('and then kept', file_get_contents(PROVIDER . '/hits') === '1');
foreach (['huge' => 'too-large', 'redirect' => 'status', 'garbage' => 'no-keys', 'odd' => 'key'] as $mode => $why) {
    sql('DELETE FROM signing_keys');
    keys_mode($mode);
    $expect('google', "keys $mode", $why);
}
check('redirects are not followed', file_get_contents(PROVIDER . '/hits') !== false && !str_contains((string) file_get_contents(PROVIDER . '/hits'), 'e'));
sql('DELETE FROM signing_keys');
keys_mode('other_issuer');
$expect('microsoft', 'a key for another issuer', 'key-issuer');
sql('DELETE FROM signing_keys');
keys_mode('');

echo "# State\n";
$one = new Browser();
$back = $one->begin('google', 'first-google');
$two = new Browser();
check('another browser without a cookie', ending($two->request('GET', $back)) === 'failed');
$two->begin('google', 'first-google');
check('another browser with its own sign-in', ending($two->request('GET', $back)) === 'failed' && !isset($two->cookies[S]));
check('the right browser still can', ending($one->request('GET', $back)) === 'ok');
$back = $one->begin('google', 'first-google');
sql('UPDATE sign_ins SET expires_at = UNIX_TIMESTAMP() - 1');
check('too late', ending($one->request('GET', $back)) === 'failed' && reason() === 'state');
$back = $one->begin('google', 'first-google');
check('a made-up code', ending($one->request('GET', preg_replace('/code=\w+/', 'code=abc', $back))) === 'failed');
check('a request cannot choose where to go', ending($one->request('GET', $back . '&redirect_uri=https://evil.example&next=//evil.example')) === 'failed');
check('one without anything', ending($one->get('callback.php')) === 'failed');

echo "# Sessions\n";
fresh_limits();
$b = new Browser();
$fixed = str_repeat('F', 43);
$b->cookies[S] = [$fixed, '/game/'];
$b->signIn('google', 'first-google');
check('a planted session is not used', $b->cookies[S][0] !== $fixed);
$before = $b->cookies[S][0];
$b->signIn('google', 'first-google');
$old = new Browser();
$old->cookies[S] = [$before, '/game/'];
check('every sign-in has a new session, the old one ends', $b->cookies[S][0] !== $before && $old->session()['user'] === null && !isset($old->cookies[S]));
$hash = hash('sha256', $b->cookies[S][0], true);
check('the cookie is not sent every time', $b->get('session.php')->cookie(S) === null);
sql('UPDATE sessions SET renewed_at = renewed_at - 90000, expires_at = expires_at - 90000 WHERE token_hash = ?', [$hash]);
$line = (string) $b->get('session.php')->cookie(S);
check('it is renewed after a day', str_starts_with($line, S . '=' . $b->cookies[S][0]) && stripos($line, 'max-age=15552000')
    && number('SELECT expires_at - UNIX_TIMESTAMP() FROM sessions WHERE token_hash = ?', [$hash]) > 15552000 - 100, $line);
sql('UPDATE sessions SET expires_at = UNIX_TIMESTAMP() - 1 WHERE token_hash = ?', [$hash]);
check('it ends', $b->session()['user'] === null);

echo "# CSRF and origin\n";
$b = new Browser();
$b->signIn('google', 'first-google');
$b->session();
$other = new Browser();
$other->signIn('discord', 'first-discord');
$other->session();
$good = $b->postHeaders();
foreach (['sync.php' => ['levels' => new stdClass()], 'logout.php' => [], 'unlink.php' => ['provider' => 'google'], 'delete.php' => ['confirm' => 'delete']] as $path => $data) {
    $data = json_encode((object) $data);
    $json = 'Content-Type: application/json';
    $token = $good[1];
    check("$path: no token", is_error($b->post($path, $data, [$json]), 403, 'csrf'));
    check("$path: wrong token", is_error($b->post($path, $data, [$json, 'X-CSRF: ' . $other->csrf]), 403, 'csrf'));
    check("$path: other origin", is_error($b->post($path, $data, [$json, $token, 'Origin: https://evil.example']), 403, 'origin'));
    check("$path: origin null", is_error($b->post($path, $data, [$json, $token, 'Origin: null']), 403, 'origin'));
    check("$path: similar origin", is_error($b->post($path, $data, [$json, $token, 'Origin: https://example.com.evil.example']), 403, 'origin'));
    check("$path: cross-site", is_error($b->post($path, $data, [$json, $token, 'Sec-Fetch-Site: cross-site']), 403, 'origin'));
    check("$path: a form", is_error($b->post($path, $data, ['Content-Type: text/plain', $token]), 415, 'content-type'));
    check("$path: signed out", is_error((new Browser())->post($path, $data, $good), 401, 'signed-out'));
}
check('linking from another site', is_error($b->get('login.php?provider=discord&link=1', ['Sec-Fetch-Site: cross-site']), 403, 'origin'));
check('and still signed in', $b->session()['user'] !== null);

echo "# Progress\n";
fresh_limits();
$phone = new Browser();
$phone->signIn('google', 'first-google');
$phone->session();
$a = $b->post('sync.php', ['levels' => new stdClass(), 'last' => null]);
check('nothing yet', $a->status === 200 && $a->body === '{"levels":{},"skipped":[],"cheated":[],"last":null}', $a);
$now = (int) (microtime(true) * 1000);
$a = $b->post('sync.php', ['levels' => ['first' => 5000, 'second' => 7000, '2' => 900, 'no such level' => 5], 'last' => ['key' => 'second', 'at' => $now - 5000]]);
check('stored; unknown levels are skipped', $a->json() == ['levels' => ['2' => 900, 'first' => 5000, 'second' => 7000], 'skipped' => [], 'cheated' => [], 'last' => ['key' => 'second', 'at' => $now - 5000]], $a->body);
$a = $phone->post('sync.php', ['levels' => ['first' => 6000, 'second' => 6500, 'zoo' => 1], 'last' => ['key' => 'first', 'at' => $now - 9000]]);
$merged = $a->json();
ksort($merged['levels']);
check('merged with another device', $merged == ['levels' => ['2' => 900, 'first' => 5000, 'second' => 6500, 'zoo' => 1], 'skipped' => [], 'cheated' => [], 'last' => ['key' => 'second', 'at' => $now - 5000]], $a->body);
check('a retry changes nothing', $phone->post('sync.php', ['levels' => ['zoo' => 1]])->json()['levels'] == $merged['levels']);
$a = $phone->post('sync.php', ['levels' => new stdClass(), 'last' => ['key' => 'zoo', 'at' => PHP_INT_MAX]])->json()['last'];
check('a date in the future becomes now', $a['key'] === 'zoo' && $a['at'] >= $now && $a['at'] < $now + 600000, $a);
$a = $phone->post('sync.php', ['levels' => new stdClass(), 'last' => ['key' => 'nope', 'at' => $now]]);
check('an unknown last level is skipped', $a->status === 200 && $a->json()['last']['key'] === 'zoo');
// The time on the present board of an altered level is beside the fastest on any board, which is all that an earlier version of the game knows.
['first' => $boards] = require '/srv/game/api/lib/boards.php';
$a = $b->post('sync.php', ['levels' => ["first@$boards[0]" => 8000, "first@$boards[1]" => 5000, 'first@0123456789abcdef' => 5, 'second@c9e062854f11e6be' => 5, 'nonsense@' . $boards[0] => 5]])->json()['levels'];
check('a time for each board', array_diff_key($a, $merged['levels']) == ["first@$boards[0]" => 8000, "first@$boards[1]" => 5000] && $a['first'] === 5000, $a);
$a = $phone->post('sync.php', ['levels' => ['first' => 1000]])->json()['levels'];
check('an earlier version of the game does not bring the old time back', $a["first@$boards[0]"] === 8000 && $a['first'] === 1000, $a);
$a = $b->get('export.php')->json()['levels'];
check('the download has the time on the present board', $a['first']['best_ms'] === 8000 && $a['first']['on_any_board']['best_ms'] === 1000 && array_keys($a) == ['2', 'first', 'second', 'zoo'], $a);
sql("DELETE FROM progress WHERE level_key LIKE 'first@%'");
sql("UPDATE progress SET best_ms = 5000 WHERE level_key = 'first'");
check('another player sees none of it', $other->post('sync.php', ['levels' => new stdClass()])->body === '{"levels":{},"skipped":[],"cheated":[],"last":null}');
$a = $other->post('sync.php', ['levels' => new stdClass(), 'skipped' => ['zoo', 'nonsense', 'zoo', 'first']]);
check('skipped levels are kept, once each', $a->status === 200 && $a->json()['skipped'] === ['zoo', 'first'], $a->body);
$a = $other->post('sync.php', ['levels' => new stdClass(), 'skipped' => ['second', 'zoo']]);
$same = $a->json()['skipped'];
sort($same);
check('another device adds to them', $same === ['first', 'second', 'zoo'], $a->body);
check('a page without skips gets and removes none', count($other->post('sync.php', ['levels' => new stdClass()])->json()['skipped']) === 3);
foreach (['zoo', [1], [['zoo']], ['a' => 'zoo'], array_fill(0, 600, 'zoo')] as $wrong) {
    check('no skips from ' . substr(json_encode($wrong), 0, 20), is_error($other->post('sync.php', ['levels' => new stdClass(), 'skipped' => $wrong]), 400, 'bad-request'));
}
check('the download has them', array_keys($other->get('export.php')->json()['skipped']) === ['first', 'second', 'zoo']);
$a = $other->post('sync.php', ['levels' => new stdClass(), 'cheated' => ['zoo', 'nonsense', 'zoo', 'first']]);
check('levels passed with cheats are kept, once each', $a->status === 200 && $a->json()['cheated'] === ['zoo', 'first'], $a->body);
check('a page without them gets and removes none', count($other->post('sync.php', ['levels' => new stdClass()])->json()['cheated']) === 2);
foreach (['zoo', [1], [['zoo']], ['a' => 'zoo'], array_fill(0, 600, 'zoo')] as $wrong) {
    check('no cheats from ' . substr(json_encode($wrong), 0, 20), is_error($other->post('sync.php', ['levels' => new stdClass(), 'cheated' => $wrong]), 400, 'bad-request'));
}
$a = $other->post('sync.php', ['levels' => ['zoo' => 5000], 'cheated' => ['zoo', 'second']]);
check('one with a time is none of them any more', $a->json()['cheated'] === ['first', 'second'], $a->body);
check('nor when another device still says so', $other->post('sync.php', ['levels' => new stdClass(), 'cheated' => ['zoo']])->json()['cheated'] === ['first', 'second']);
check('the download has those too', array_keys($other->get('export.php')->json()['cheated']) === ['first', 'second']);

echo "# Levels of players\n";
// As in links: 1 or 2, the texts, then the board; a run of the same item is (128 + times, item).
$a_level = static fn(string $name, string $item = '*', string $start = "\x01"): string => rtrim(strtr(base64_encode("$start$name\nhint\nend\n" . ($start === "\x02" ? "{\"time\":9}\n" : '') . 'K' . $item . str_repeat("\xff ", 4) . "\xda "), '+/', '-_'), '=');
$one = $a_level('One');
check('no levels yet', ($a = $b->post('levels.php', new stdClass()))->body === '{"levels":[]}', $a);
$a = $b->post('levels.php', ['save' => $one]);
$first = $a->json()['levels'][0]['id'] ?? 0;
check('a level is saved', $a->status === 200 && $a->json() === ['levels' => [['share' => false, 'id' => $first, 'text' => $one]]], $a);
$two = $a_level("Zw\u{f6}lf <b>\u{202e}", '5', "\x02");
$a = $b->post('levels.php', ['save' => $two]);
check('and another, with options', array_column($a->json()['levels'], 'text') === [$two, $one], $a);
check('its name is read from it', sql("SELECT name FROM user_levels WHERE id <> $first") === [["Zw\u{f6}lf <b>"]], sql('SELECT name FROM user_levels'));
check('another player sees none of them', $other->post('levels.php', new stdClass())->body === '{"levels":[]}');
$other->post('levels.php', ['delete' => $first]);
$a = $other->post('levels.php', ['save' => $a_level('Taken'), 'id' => $first]);
check('nor changes or deletes one', count($a->json()['levels']) === 1 && $a->json()['levels'][0]['id'] !== $first && array_column($b->post('levels.php', new stdClass())->json()['levels'], 'id')[1] === $first, $a);
foreach (['text' => 'nonsense!', 'no level' => 'AAAAAAAAAAAAAAAA', 'a list' => [$one], 'no name' => $a_level(''), 'too long' => str_repeat('A', 8001), 'a number' => 5, 'cut off' => substr($one, 0, -4)] as $what => $wrong) {
    check("not saved: $what", is_error($a = $b->post('levels.php', ['save' => $wrong]), 400, 'bad-request'), $a);
}
check('a strange number is refused', is_error($b->post('levels.php', ['delete' => "$first"]), 400, 'bad-request') && is_error($b->post('levels.php', ['save' => $one, 'id' => [1]]), 400, 'bad-request'));
check('sharing is yes or no', is_error($b->post('levels.php', ['save' => $one, 'share' => 1]), 400, 'bad-request'));
check('levels need a session', is_error((new Browser())->post('levels.php', '{}', ['Content-Type: application/json', 'Origin: ' . SITE]), 401, 'signed-out'));
check('and the right page', is_error($b->post('levels.php', '{}', ['Content-Type: application/json', 'Origin: ' . SITE]), 403, 'csrf'));
$plays = static fn(): array => sql("SELECT own, plays FROM level_plays WHERE level_id = $first ORDER BY own, plays");
$play = static fn(Browser $by, int $who, string $level) => $by->post('played.php', ['pid' => md5((string) $who), 'hash' => hash('sha256', $level)], ['Content-Type: application/json', 'Origin: ' . SITE]);
$stranger = new Browser();
$play($stranger, 1, $one); $play($stranger, 1, $one); $play($other, 2, $one); $a = $play($b, 3, $one);
check('plays are counted for each player, those of its maker apart', $a->json() === ['ok' => true] && $plays() === [[0, 1], [0, 2], [1, 1]], [$a, $plays()]);
$rows = number('SELECT COUNT(*) FROM level_plays');
check('a level that nobody saved is not counted', $play($stranger, 1, $a_level('Unknown'))->json() === ['ok' => true] && number('SELECT COUNT(*) FROM level_plays') === $rows);
foreach ([['pid' => 'x', 'hash' => str_repeat('a', 64)], ['pid' => md5('1'), 'hash' => 'x'], ['pid' => md5('1')], ['pid' => md5('1'), 'hash' => [1]]] as $i => $data) {
    check("play $i is refused", is_error($a = $stranger->post('played.php', $data, ['Content-Type: application/json', 'Origin: ' . SITE]), 400, 'bad-request'), $a);
}
foreach (['levels.php', 'played.php', 'share.php'] as $path) {
    check("$path from another site is refused", is_error($a = $b->post($path, '{}', ['Content-Type: application/json', 'Origin: https://evil.example']), 403, 'origin'), $a);
    check("$path is a POST", $b->get($path)->status === 405);
}
$changed = $a_level('One', 'e');
$a = $b->post('levels.php', ['save' => $changed, 'share' => true, 'id' => $first]);
check('a level is replaced and keeps its plays', count($a->json()['levels']) === 2 && in_array(['share' => true, 'id' => $first, 'text' => $changed], $a->json()['levels'], true) && count($plays()) === 3, $a);
$a = $b->get('export.php')->json()['own_levels'];
check('the download has the levels', array_column($a, 'name') === ['One', "Zw\u{f6}lf <b>"] && array_column($a, 'community') === [true, false] && str_ends_with($a[0]['link'], '/game/#level=' . $changed), $a);
$a = $b->post('levels.php', ['delete' => $first]);
check('a level is deleted with its plays', array_column($a->json()['levels'], 'text') === [$two] && $plays() === [], $a);
// Without an account.
$give = static fn(int $who, mixed $level) => $stranger->post('share.php', ['pid' => md5((string) $who), 'level' => $level], ['Content-Type: application/json', 'Origin: ' . SITE]);
$given = static fn(): array => sql('SELECT name, level, share FROM user_levels WHERE user_id IS NULL ORDER BY id');
$third = $a_level('Third');
$a = $give(1, $third);
check('a level without an account is kept to be shared', $a->json() === ['ok' => true] && $given() === [['Third', $third, 1]], [$a, $given()]);
$give(1, $a_level('Third', 'e')); $give(2, $third); $give(1, $a_level('Fourth'));
check('the same name from the same browser replaces it', $given() === [['Third', $a_level('Third', 'e'), 1], ['Third', $third, 1], ['Fourth', $a_level('Fourth'), 1]], $given());
check('no account has it', array_column($b->post('levels.php', new stdClass())->json()['levels'], 'text') === [$two]);
$play($stranger, 2, $third); $play($stranger, 5, $third);
check('its plays are counted, those of its maker apart', sql('SELECT own, plays FROM level_plays p JOIN user_levels l ON l.id = p.level_id WHERE l.user_id IS NULL ORDER BY own') === [[0, 1], [1, 1]]);
foreach ([$a_level(''), 'nonsense!', [1], null] as $i => $wrong) {
    check("wrong level $i is not shared", is_error($a = $give(1, $wrong), 400, 'bad-request'), $a);
}
check('nor one from nobody', is_error($stranger->post('share.php', ['pid' => 'x', 'level' => $third], ['Content-Type: application/json', 'Origin: ' . SITE]), 400, 'bad-request'));
sql('DELETE FROM user_levels WHERE user_id IS NULL');
fresh_limits();
$user = number('SELECT user_id FROM user_levels WHERE level = ?', [$two]);
sql("INSERT INTO user_levels (user_id, name, level, hash, share, created_at, updated_at) SELECT $user, 'x', 'x', REPEAT('x', 32), 0, 1, 1 FROM seq_1_to_199");
check('an account holds 200 of them', is_error($a = $b->post('levels.php', ['save' => $one]), 409, 'full'), $a);
$there = $b->post('levels.php', new stdClass())->json()['levels'][0]['id'];
check('one can still be replaced', $b->post('levels.php', ['save' => $one, 'id' => $there])->status === 200);
sql("DELETE FROM user_levels WHERE user_id = $user");
fresh_limits();
$all = array_fill_keys($levels, 0x7fffffff);
$a = $other->post('sync.php', ['levels' => $all]);
check('every level at once', $a->status === 200 && count($a->json()['levels']) === count($levels));

fresh_limits();
mt_srand(5);
$best = $b->post('sync.php', ['levels' => new stdClass()])->json()['levels'];
$multi = curl_multi_init();
$sent = [];
for ($i = 0; $i < 100; $i++) {
    $times = [];
    foreach (array_rand(array_flip(array_slice($levels, 0, 40)), 25) as $key) {
        $times[$key] = mt_rand(1, 1000000);
        $best[$key] = min($best[$key] ?? PHP_INT_MAX, $times[$key]);
    }
    uksort($times, static fn() => mt_rand(-1, 1));
    $who = $i % 2 ? $b : $phone;
    [$curl, $answer] = $who->handle('POST', API . 'sync.php', json_encode(['levels' => $times, 'last' => ['key' => $levels[$i], 'at' => $now + $i]]), $who->postHeaders());
    curl_setopt($curl, CURLOPT_FRESH_CONNECT, true);
    curl_multi_add_handle($multi, $curl);
    $sent[] = [$curl, $answer, $times];
}
do {
    curl_multi_exec($multi, $running);
    curl_multi_select($multi, 0.1);
} while ($running);
$statuses = [];
$lost = 0;
foreach ($sent as [$curl, $answer, $times]) {
    $statuses[] = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    $got = json_decode((string) curl_multi_getcontent($curl), true)['levels'] ?? [];
    foreach ($times as $key => $ms) {
        $lost += ($got[$key] ?? PHP_INT_MAX) > $ms ? 1 : 0;
    }
}
check('100 requests at the same time all succeed', array_unique($statuses) === [200], array_count_values($statuses));
check('each answer has at least what it sent', $lost === 0);
$a = $b->post('sync.php', ['levels' => new stdClass()])->json();
ksort($best);
ksort($a['levels']);
check('nothing is lost', $a['levels'] === $best);
check('the newest last level stays', $a['last'] !== null && $a['last']['at'] >= $now + 99, $a['last']);

$multi = curl_multi_init();
$sent = [];
foreach (range(1, 10) as $i) {
    $who = new Browser();
    [$curl, $answer] = $who->handle('GET', $who->begin('discord', 'crowd'), null);
    foreach ($who->cookies as $name => [$value]) {
        curl_setopt($curl, CURLOPT_COOKIE, "$name=$value");
    }
    curl_multi_add_handle($multi, $curl);
    $sent[] = [$curl, $answer];
}
do {
    curl_multi_exec($multi, $running);
    curl_multi_select($multi, 0.1);
} while ($running);
$ends = array_map(static function (array $s): string {
    $s[1]->status = curl_getinfo($s[0], CURLINFO_RESPONSE_CODE);
    return ending($s[1]);
}, $sent);
check('ten first sign-ins at the same time make one player', array_unique($ends) === ['ok']
    && number("SELECT COUNT(*) FROM identities WHERE subject = 'crowd'") === 1
    && number('SELECT COUNT(*) FROM users u LEFT JOIN identities i ON i.user_id = u.id WHERE i.user_id IS NULL') === 0, $ends);

echo "# Linking\n";
fresh_limits();
$b = new Browser();
check('linking needs a session', is_error($b->get('login.php?provider=discord&link=1'), 401, 'signed-out'));
$b->signIn('google', 'linker');
sql("UPDATE identities SET created_at = created_at - 10 WHERE subject = 'linker'");
$before = $b->cookies[S][0];
check('link another provider', $b->signIn('discord', 'linker-d', '', true) === 'ok');
$s = $b->session();
check('both are there, the name stays', who($s) === ['name' => 'Name of linker', 'providers' => ['google', 'discord']], $s);
check('linking also renews the session', $b->cookies[S][0] !== $before);
$c = new Browser();
$c->signIn('discord', 'linker-d');
check('the linked one signs in to the same player', count($c->session()['user']['providers']) === 2);
check('linking it again is fine', $c->signIn('discord', 'linker-d', '', true) === 'ok');
$users = number('SELECT COUNT(*) FROM users');
check('one of another player is taken', $c->signIn('microsoft', 'first-microsoft', '', true) === 'taken' && count($c->session()['user']['providers']) === 2);
check('a second one of the same provider', $c->signIn('google', 'linker-2', '', true) === 'failed' && number('SELECT COUNT(*) FROM users') === $users);
$back = $c->begin('microsoft', 'linker-m', '', true);
unset($c->cookies[S]);
check('signed out in between', ending($c->request('GET', $back)) === 'failed' && reason() === 'link-session');
$back = $c->begin('discord', 'linker-d');
$c->request('GET', $back);
$back = $c->begin('microsoft', 'linker-m', '', true);
$d = new Browser();
$d->signIn('discord', 'first-discord');
$c->cookies[S] = $d->cookies[S];
check('somebody else in between', ending($c->request('GET', $back)) === 'failed' && number("SELECT COUNT(*) FROM identities WHERE subject LIKE '%linker-m'") === 0);
$b->session();
check('unlink one that is not linked', is_error($b->post('unlink.php', ['provider' => 'microsoft']), 404, 'not-linked'));
check('unlink an unknown one', is_error($b->post('unlink.php', ['provider' => 'x']), 400, 'provider'));
check('unlink one', $b->post('unlink.php', ['provider' => 'google'])->json() === ['ok' => true] && who($b->session()) === ['name' => 'Name of linker-d', 'providers' => ['discord']]);
check('never the last one', is_error($b->post('unlink.php', ['provider' => 'discord']), 409, 'last-provider'));

echo "# Export, logout, delete\n";
fresh_limits();
check('export needs a session', is_error((new Browser())->get('export.php'), 401, 'signed-out'));
$b->post('sync.php', ['levels' => ['first' => 1234], 'last' => ['key' => 'first', 'at' => 1700000000000]]);
$a = $b->get('export.php');
$data = $a->json();
check('export', $a->status === 200 && $a->header('content-disposition') === 'attachment; filename="kye-export.json"'
    && array_keys($data) === ['created', 'sign_ins', 'sessions', 'last', 'levels', 'skipped', 'cheated', 'own_levels'] && $data['levels']['first']['best_ms'] === 1234
    && $data['last'] === ['key' => 'first', 'at' => '2023-11-14T22:13:20Z'] && $data['sign_ins'][0]['provider'] === 'discord'
    && $data['sign_ins'][0]['subject'] === 'linker-d' && $data['sign_ins'][0]['email'] === 'linker-d@example.com' && count($data['sessions']) >= 1, $a->body);
check('export has no secrets', !str_contains($a->body, $b->cookies[S][0]) && !str_contains($a->body, (string) $b->csrf));
$token = $b->cookies[S];
$a = $b->post('logout.php', '');
check('logout', $a->json() === ['ok' => true] && !isset($b->cookies[S]), $a);
$b->cookies[S] = $token;
check('the old cookie is worth nothing', $b->session()['user'] === null);
$devices = [];
foreach ([0, 1, 2] as $i) {
    $devices[$i] = new Browser();
    $devices[$i]->signIn('discord', 'linker-d');
    $devices[$i]->session();
}
$devices[0]->post('logout.php', ['everywhere' => false]);
check('logout ends one session', $devices[1]->session()['user'] !== null);
$devices[1]->post('logout.php', ['everywhere' => true]);
check('logout everywhere ends all', $devices[2]->session()['user'] === null);
check('and only those of this player', $d->session()['user'] !== null);
$b = new Browser();
$b->signIn('discord', 'linker-d');
$b->session();
$b->get('login.php?provider=google&link=1');
$b->post('sync.php', ['levels' => new stdClass(), 'skipped' => ['zoo'], 'cheated' => ['second']]);
$b->post('levels.php', ['save' => $a_level('Gone soon')]);
$id = number("SELECT user_id FROM identities WHERE subject = 'linker-d'");
check('delete asks for the word', is_error($b->post('delete.php', ['confirm' => true]), 400, 'confirm') && is_error($b->post('delete.php', new stdClass()), 400, 'confirm'));
$left = static fn(): array => array_map(static fn(string $q): int => number($q, [$id]), [
    'SELECT COUNT(*) FROM users WHERE id = ?', 'SELECT COUNT(*) FROM identities WHERE user_id = ?', 'SELECT COUNT(*) FROM progress WHERE user_id = ?', 'SELECT COUNT(*) FROM skips WHERE user_id = ?', 'SELECT COUNT(*) FROM cheated WHERE user_id = ?', 'SELECT COUNT(*) FROM user_levels WHERE user_id = ?',
    'SELECT COUNT(*) FROM sessions WHERE user_id = ?', 'SELECT COUNT(*) FROM sign_ins WHERE link_user_id = ?']);
$had = $left();
$users = number('SELECT COUNT(*) FROM users');
$a = $b->post('delete.php', ['confirm' => 'delete']);
check('delete removes every row', $a->json() === ['ok' => true] && !in_array(0, $had, true) && $left() === [0, 0, 0, 0, 0, 0, 0, 0] && !isset($b->cookies[S]), [$had, $left()]);
check('and nobody else', number('SELECT COUNT(*) FROM users') === $users - 1);
$b->signIn('discord', 'linker-d');
check('coming back starts anew', number("SELECT user_id FROM identities WHERE subject = 'linker-d'") !== $id);

echo "# Hostile input\n";
fresh_limits();
$log = static fn(): int => preg_match_all('/PHP (Warning|Notice|Fatal|Parse|Deprecated)(?!:  PHP Request Startup)|ErrorException|TypeError|Error |kye: PDOException/', (string) file_get_contents('/log/php.log'));
$logged = $log();
$bad = [];
$harmless = static function (string $what, Answer $a) use (&$bad): void {
    $clean = !preg_match('/Warning|Notice|Fatal|Deprecated|Stack trace|SQLSTATE|\.php|<br/i', $a->body);
    if ($a->status < 200 || $a->status >= 500 || !$clean || ($a->status === 200 && $a->json() === null)) {
        $bad[] = "$what: $a->status " . substr($a->body, 0, 200);
    }
};
$attacks = ["' OR 1=1 -- ", '"; DROP TABLE users; --', "\0", 'google%00', '%ff%fe', '%c3%28', '../../lib/config', '<script>', str_repeat('A', 6000), '%F0%9F%98%80', '-1', '1e999', '%0d%0aSet-Cookie:%20x=1'];
$b = new Browser();
$b->signIn('google', 'hostile');
$b->session();
$session = $b->cookies[S];
// Logging out is one of the things that are tried, so the session is put back each time.
$again = static function () use ($b, $session): void {
    $b->cookies = [S => $session];
    sql('INSERT IGNORE INTO sessions SELECT ?, user_id, UNIX_TIMESTAMP(), UNIX_TIMESTAMP(), UNIX_TIMESTAMP() + 9999 FROM identities WHERE subject = ?',
        [hash('sha256', $session[0], true), 'hostile']);
};
$gets = ['session.php' => 'GET', 'login.php' => 'GET', 'callback.php' => 'GET', 'export.php' => 'GET'];
$posts = ['sync.php' => 'POST', 'logout.php' => 'POST', 'unlink.php' => 'POST', 'delete.php' => 'POST'];
foreach ($gets + $posts as $path => $method) {
    foreach (['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD', 'TRACE', 'BLAH'] as $wrong) {
        if ($wrong !== $method) {
            $a = $b->request($wrong, API . $path, in_array($wrong, ['POST', 'PUT', 'PATCH'], true) ? '{}' : null, $b->postHeaders());
            check("$path: $wrong is refused", $a->status === 405 && $a->header('allow') === $method, [$a->status, $a->header('allow')]);
        }
    }
    foreach ($attacks as $attack) {
        $raw = str_contains($attack, '%') ? $attack : rawurlencode($attack);
        foreach (["provider=$raw", "provider=google&link=$raw", "state=$raw&code=$raw", "error=$raw&state=$raw", "provider[]=$raw&state[a][b]=$raw&code[]=1&link[]=1&error[]=1", "$raw=$raw"] as $query) {
            $method === 'GET' ? $harmless("$path?$query", $b->get("$path?$query")) : $harmless("$path?$query", $b->post("$path?$query", '{"x":1}'));
            $again();
        }
        fresh_limits();
        $value = rawurldecode(str_replace(['%0d', '%0a', '%00'], '', $raw));
        $value = str_replace("\0", '', $value);
        foreach ([["Cookie: " . S . "=$value; " . O . "=$value; kye_p=$value"], ['Cookie: ' . S . '[]=x; ' . O . '[a]=x; kye_p[]=1'], ["Cookie: $value"], ["X-CSRF: $value", 'Content-Type: application/json'],
            ["Origin: $value"], ["Content-Type: $value"], ["Sec-Fetch-Site: $value"], ["X-Forwarded-For: $value", "Forwarded: for=$value"], ["Accept: $value", "Range: bytes=$value"]] as $headers) {
            $stranger = new Browser();
            $harmless("$path with " . substr($headers[0], 0, 50), $stranger->request($method, API . $path, $method === 'POST' ? '{}' : null, $headers));
        }
    }
}
foreach (['code[]=1', 'code=%00', 'code=' . str_repeat('9', 5000), 'code=%ff%27', 'code=x', 'x=y', 'error[]=access_denied', 'error=%00'] as $query) {
    $back = $b->begin('google', 'hostile');
    parse_str((string) parse_url($back, PHP_URL_QUERY), $q);
    $a = $b->get('callback.php?' . $query . '&state=' . $q['state']);
    check('callback.php: a good state with ' . substr($query, 0, 30), ending($a) === 'failed', $a);
    fresh_limits();
    $again();
}
$bodies = [
    '', ' ', 'null', 'true', '1', '"x"', '[]', '[[]]', '{', '{}', '{"levels"', "{\"levels\":{\"a\0\":1}}", '{"levels":{"\u0000a":1}}', '{"levels":[]}', '{"levels":[1,2]}',
    '{"levels":null}', '{"levels":"x"}', '{"levels":{"first":"5"}}', '{"levels":{"first":1.5}}', '{"levels":{"first":0}}', '{"levels":{"first":-1}}',
    '{"levels":{"first":2147483648}}', '{"levels":{"first":99999999999999999999999}}', '{"levels":{"first":null}}', '{"levels":{"first":true}}', '{"levels":{"first":[1]}}',
    '{"levels":{"first":{"a":1}}}', '{"levels":{},"last":[]}', '{"levels":{},"last":{}}', '{"levels":{},"last":"x"}', '{"levels":{},"last":{"key":1,"at":1}}',
    '{"levels":{},"last":{"key":"first","at":"1"}}', '{"levels":{},"last":{"key":"first","at":-1}}', '{"levels":{},"last":{"key":"first","at":1.5}}',
    '{"levels":{},"last":{"key":["first"],"at":1}}', "{\"levels\":{\"\xff\xfe\":1}}", "\xef\xbb\xbf{\"levels\":{}}", str_repeat('[', 60000), str_repeat('{"levels":', 6000),
    '{"provider":["google"]}', '{"provider":1}', '{"provider":null}', '{"provider":"\u0000"}', '{"provider":"google\' OR 1=1"}', '{"confirm":["delete"]}', '{"confirm":"DELETE"}', '{"confirm":1}',
    '{"everywhere":"yes"}', '{"everywhere":1}', '{"everywhere":[true]}', '{"everywhere":null,"levels":false}',
];
foreach ($bodies as $i => $body) {
    foreach (array_keys($posts) as $path) {
        $a = $b->post($path, $body);
        $harmless("$path with body $i", $a);
        if ($path === 'sync.php') {
            check('sync.php refuses ' . json_encode(substr($body, 0, 60), JSON_INVALID_UTF8_SUBSTITUTE), is_error($a, 400, 'bad-request'), $a);
        }
        if ($path === 'logout.php' && $a->status === 200) {
            $again();
        }
    }
    fresh_limits();
}
$a = $b->post('sync.php', ['levels' => ["first' OR 1=1" => 5, '"; DROP TABLE users' => 5, 'FIRST' => 5, 'first ' => 5, '' => 5, '😀' => 5, '0' => 5]]);
check('strange level names are skipped', $a->body === '{"levels":{},"skipped":[],"cheated":[],"last":null}', $a);
foreach ([65537, 100000, 200000, 5000000] as $size) {
    foreach (array_keys($posts) as $path) {
        $a = $b->post($path, str_pad('{}', $size));
        check("$path: a body of $size", $a->status === 413, $a);
        fresh_limits();
    }
}
$a = $b->request('POST', API . 'sync.php', str_repeat(' ', 70000), [...$b->postHeaders(), 'Transfer-Encoding: chunked']);
check('sync.php: a large body of unknown length', $a->status === 413, [$a->status, $a->body]);
$a = $b->post('sync.php', str_pad('{"levels":{}}', 65536));
check('sync.php: the largest body allowed', $a->status === 200, $a);
$harmless('many parameters', $b->get('session.php?' . http_build_query(array_fill(0, 1500, 1))));
$harmless('many cookies', $b->get('session.php', ['Cookie: ' . implode('; ', array_map(static fn($i) => "c$i=1", range(1, 1500)))]));
$harmless('a multipart body', $b->post('sync.php', "--x\r\n", ['Content-Type: multipart/form-data; boundary=x', 'X-CSRF: ' . $b->csrf]));
$harmless('a broken multipart body', $b->post('sync.php', 'x', ['Content-Type: multipart/form-data', 'X-CSRF: ' . $b->csrf]));
check('no hostile request got through or broke anything', $bad === [], $bad);
check('nothing of it is in the log as an error', $log() === $logged, array_slice(file('/log/php.log'), -5));
check('the tables are still there', number('SELECT COUNT(*) FROM users') > 3);
check('still signed in', $b->session()['user'] !== null);

echo "# Bug reports\n";
fresh_limits();
$guest = new Browser();
$own = ['Content-Type: application/json', 'Origin: ' . SITE];
$last = static fn(): array => sql('SELECT message, contact, details, done FROM bug_reports ORDER BY id DESC LIMIT 1')[0] ?? [];
$a = $guest->post('report.php', ['message' => " Kye is\r\nstuck <b>'; DROP TABLE users;-- 😀\0 ", 'contact' => "me\n@example", 'details' => "a\nb"], $own);
check('a guest reports a bug', $a->status === 200 && $a->json() === ['ok' => true] && !isset($a->headers['set-cookie']), $a);
check('it is kept as it was written', $last() === ["Kye is\nstuck <b>'; DROP TABLE users;-- 😀", 'me @example', "a\nb", 0], $last());
$reports = number('SELECT COUNT(*) FROM bug_reports');
foreach ([['{}', 'empty'], ['{"message":" \n "}', 'empty'], ['{"message":5}', 'bad-request'], ['{"message":"x","contact":[]}', 'bad-request'], ['[]', 'bad-request'], ["{\"message\":\"\xff\"}", 'bad-request'],
    [json_encode(['message' => str_repeat('é', 4001)]), 'too-long'], [json_encode(['message' => 'x', 'contact' => str_repeat('x', 201)]), 'too-long']] as $i => [$body, $error]) {
    check("report $i is refused: $error", is_error($a = $guest->post('report.php', $body, $own), 400, $error), $a);
}
fresh_limits();
check('a report from another site is refused', is_error($a = $guest->post('report.php', '{"message":"x"}', ['Content-Type: application/json', 'Origin: https://evil.example']), 403, 'origin'), $a);
check('a report by a form is refused', is_error($a = $guest->post('report.php', '{"message":"x"}', ['Content-Type: text/plain', 'Origin: ' . SITE]), 415, 'content-type'), $a);
check('a report is a POST', $guest->get('report.php')->status === 405);
check('none of these was kept', number('SELECT COUNT(*) FROM bug_reports') === $reports);
check('the longest report', $guest->post('report.php', ['message' => str_repeat('😀', 4000), 'details' => str_repeat('é', 2000)], $own)->status === 200 && mb_strlen($last()[0]) === 4000);

echo "# Replays\n";
fresh_limits();
$count_up = static function (int $v): string { $s = ''; while ($v > 127) { $s .= chr($v % 128 + 128); $v = intdiv($v, 128); } return $s . chr($v); };
$links = array_column(json_decode(file_get_contents('/links.json'), true), 1, 0);
$board = array_column(json_decode(file_get_contents('/links.json'), true), 2, 0);
$replay = static function (string $key, int $steps, int $flags = 1, string $input = "\x05\xff\x7f", int $version = 1, ?string $level = null) use ($count_up, $links): string {
    $level = base64_decode(strtr($links[$level ?? $key] ?? $links['second'], '-_', '+/'));
    $s = chr($version) . chr($flags) . "\0\0\0\x07" . $count_up($steps) . $count_up(1790000000);
    foreach (['3.1.0016', $key, $level] as $part) { $s .= $count_up(strlen($part)) . $part; }
    return rtrim(strtr(base64_encode($s . $input), '+/', '-_'), '=');
};
$send = static fn(int $who, string $text) => $guest->post('replay.php', ['pid' => md5((string) $who), 'replay' => $text], $own);
$times = static fn(string $where = 'hidden = 0') => array_column(sql("SELECT best_ms FROM replays WHERE level_key = 'first' AND $where ORDER BY best_ms"), 0);
for ($i = 1; $i <= 12; $i++) {
    $a = $send($i, $replay('first', 6000 - 60 * $i));
}
check('replays are taken', $a->status === 200 && $a->json() === ['ok' => true], $a);
check('the ten fastest stay', $times() === range(88000, 97000, 1000), $times());
$send(12, $replay('first', 5400));
$send(20, $replay('first', 5880));
check('slower ones change nothing', $times() === range(88000, 97000, 1000), $times());
$send(3, $replay('first', 600, 1, "\x05\xfe\x7f"));
$send(12, $replay('first', 60));
check('a better one replaces the own one', array_slice($times(), 0, 3) === [1000, 10000, 89000] && count($times()) === 10, $times());
check('it is kept as it was sent', sql("SELECT replay FROM replays WHERE level_key = 'first' AND best_ms = 10000")[0][0] === $replay('first', 600, 1, "\x05\xfe\x7f"));
sql("UPDATE replays SET hidden = 1 WHERE best_ms = 1000");
$send(12, $replay('first', 30));
check('one that was taken out does not come back', $times('hidden = 1') === [1000] && $times()[0] === 10000, $times());
$rows = number('SELECT COUNT(*) FROM replays');
foreach (['lost' => $replay('first', 60, 0), 'with cheats' => $replay('first', 60, 3), 'by Autoplay' => $replay('first', 60, 7), 'by Autoplay and nothing about cheats' => $replay('first', 60, 5), 'an unknown level' => $replay('nonsense', 60), 'no input' => $replay('first', 60, 1, ''), 'too little input' => $replay('first', 60, 1, "\x05\x0a"), 'input cut off' => $replay('first', 60, 1, "\x25\x01"), 'no steps' => $replay('first', 0),
    'another format' => $replay('first', 60, 1, 'x', 2), 'cut off' => substr($replay('first', 60), 0, 60), 'too long' => $replay('first', 60, 1, str_repeat('x', 46000)), 'nonsense' => str_repeat('_', 500), 'other characters' => $replay('first', 60) . '%', 'another level under this name' => $replay('first', 60, 1, "\x05\xff\x7f", 1, 'second')] as $what => $text) {
    check("refused: $what", is_error($a = $send(50, $text), 400, 'bad-request'), $a);
}
foreach (['{}', '{"pid":5,"replay":[]}', json_encode(['pid' => 'x', 'replay' => $replay('first', 60)])] as $i => $body) {
    check("replay $i is refused", is_error($a = $guest->post('replay.php', $body, $own), 400, 'bad-request'), $a);
}

$before = static fn(int $steps) => $replay('first', $steps, 1, "\x05\xff\x7f", 1, 'first before');
$of = static fn(string $which) => array_column(sql('SELECT best_ms FROM replays WHERE level_key = ? AND board = ? AND hidden = 0 ORDER BY best_ms', ['first', $board[$which]]), 0);
$now = $of('first');
$send(3, $before(120));
$send(12, $before(180)); // taken out only on the board as it is now
$send(3, $before(240));
check('a player has a replay on each board of a level', $of('first before') === [2000, 3000] && $of('first') === $now && count($now) === 9, $of('first before'));
for ($i = 1; $i <= 12; $i++) {
    $send(100 + $i, $before(600 + 60 * $i));
}
check('the ten fastest stay for each board', $of('first before') === [2000, 3000, ...range(11000, 18000, 1000)] && $of('first') === $now, $of('first before'));
sql('DELETE FROM replays WHERE board = ?', [$board['first before']]);

// Made-up ones: only what tools/replays.mjs has played counts as checked, which is done by hand here.
$diamonds = static function (string $key) use ($links): int {
    $packed = explode("\n", base64_decode(strtr($links[$key], '-_', '+/')), 4)[3];
    for ($i = 0, $n = 0; $i < strlen($packed); $i++) {
        $n += ord($packed[$i]) < 128 ? (int) ($packed[$i] === '*') : (ord($packed[$i]) - 128) * (int) ($packed[++$i] === '*');
    }
    return $n;
};
$many = array_find(array_keys($board), static fn($key) => $key !== '' && $key !== 'first before' && $diamonds((string) $key) > 5);
$least = $diamonds($many);
$kept = static fn(string $where) => array_column(sql("SELECT best_ms FROM replays WHERE level_key = ? AND $where ORDER BY best_ms", [$many]), 0);
check('a level with ' . $least . ' diamonds is not won in fewer steps', is_error($a = $send(200, $replay($many, $least - 1)), 400, 'bad-request') && $send(200, $replay($many, $least))->status === 200 && $kept('1') === [max(1, (int) round($least * 1000 / 60))], $a);
sql('DELETE FROM replays WHERE level_key = ?', [$many]);
for ($i = 1; $i <= 10; $i++) {
    $send(200 + $i, $replay($many, 6000 + 60 * $i));
}
sql('UPDATE replays SET verified = 1 WHERE level_key = ?', [$many]);
$real = $kept('verified = 1');
$whole = sql('SELECT id, player, best_ms, replay FROM replays WHERE level_key = ? ORDER BY id', [$many]);
for ($i = 1; $i <= 14; $i++) {
    $send(300 + $i, $replay($many, $least + 60 * $i));
}
check('made-up replays remove none that was checked', $real === range(101000, 110000, 1000) && $kept('verified = 1') === $real
    && sql('SELECT id, player, best_ms, replay FROM replays WHERE level_key = ? AND verified = 1 ORDER BY id', [$many]) === $whole, $kept('verified = 1'));
check('only ten that were not checked are kept', count($kept('verified = 0')) === 10 && max($kept('verified = 0')) < 12000, $kept('verified = 0'));
$send(201, $replay($many, 3000));
$send(220, $replay($many, 3060));
check('nor does a real one that comes after them', $kept('verified = 1') === $real && count($kept('verified = 0')) === 10 && !in_array(50000, $kept('1'), true));
sql('UPDATE replays SET hidden = 1 WHERE level_key = ? AND verified = 0', [$many]); // as the check does with them
$send(201, $replay($many, 3000));
$send(220, $replay($many, 3060));
$send(301, $replay($many, $least));
check('a faster one stays beside the own one that was checked', $kept('verified = 1') === $real && $kept('verified = 0 AND hidden = 0') === [50000, 51000] && count($kept('hidden = 1')) === 10, $kept('verified = 0 AND hidden = 0'));
$send(202, $replay($many, 12000));
check('a slower one than the own one that was checked is not kept', $kept('verified = 0 AND hidden = 0') === [50000, 51000]);
sql('DELETE FROM replays WHERE level_key = ?', [$many]);

$own_post = static fn(int $who, string $path, array $data) => $guest->post($path, ['pid' => md5((string) $who)] + $data, $own);
$saved = static fn(string $id) => $guest->get("saved.php?id=$id");
$mine = $replay('first', 777);
$a = $own_post(1, 'save.php', ['replay' => $mine, 'name' => " F\u{202e}IRST\n<b>"]);
$id = $a->json()['id'] ?? '';
check('a replay is saved under a short number', $a->status === 200 && preg_match('/^[A-Za-z0-9]{10}$/D', $id) === 1, $a);
check('it comes back as it was', $saved($id)->json() === ['replay' => $mine], $saved($id));
check('what is known about it', sql("SELECT level_key, board, name, time_ms, won, cheated FROM saved_replays") === [['first', $board['first'], 'F IRST <b>', 12950, 1, 0]], sql("SELECT level_key, name, time_ms, won, cheated FROM saved_replays"));
check('the same one by the same and by another player', $own_post(1, 'save.php', ['replay' => $mine])->json() === ['id' => $id] && $own_post(2, 'save.php', ['replay' => $mine])->json() === ['id' => $id]
    && number('SELECT COUNT(*) FROM saved_replays') === 1 && number('SELECT COUNT(*) FROM saved_by') === 2);
$ids = array_map(static fn(string $text) => $own_post(1, 'save.php', ['replay' => $text])->json()['id'] ?? '', [$replay('', 60, 0), $replay('move it, fella', 60, 7)]);
check('a lost one of an own level, and one with cheats', count(array_filter($ids)) === 2 && array_column(sql('SELECT won FROM saved_replays ORDER BY won'), 0) === [0, 1, 1], $ids);
foreach (['nonsense' => ['replay' => 'x'], 'no replay' => [], 'a list' => ['replay' => [$mine]], 'another name' => ['replay' => $mine, 'name' => []], 'a strange key' => ['replay' => $replay("f\nirst", 60)], 'another player' => ['pid' => 'x', 'replay' => $mine]] as $what => $data) {
    check("not saved: $what", is_error($a = $guest->post('save.php', $data + ['pid' => md5('1')], $own), 400, 'bad-request'), $a);
}
foreach (['', 'AAAAAAAAAA', "$id%0a", "$id'", strtolower($id) === $id ? strtoupper($id) : strtolower($id)] as $other) {
    check('no replay under ' . json_encode($other), is_error($a = $saved($other), 404, 'not-found'), $a);
}
check('nor under a list', is_error($a = $guest->get("saved.php?id[]=$id"), 404, 'not-found'), $a);

$see = static fn(int $who, string $text, string $key = 'first', ?Browser $by = null) => ($by ?? $guest)->post('watched.php', ['pid' => md5((string) $who), 'hash' => hash('sha256', $text), 'key' => $key], $own);
$views = static fn(string $text) => array_column(sql("SELECT views FROM replay_views WHERE hash = UNHEX('" . hash('sha256', $text) . "') ORDER BY views"), 0);
$see(1, $mine); $see(3, $mine); $a = $see(3, $mine);
check('watching is counted for each player', $a->json() === ['ok' => true] && $views($mine) === [1, 2], $views($mine));
$fast = sql("SELECT replay FROM replays WHERE level_key = 'first' AND hidden = 0 ORDER BY best_ms LIMIT 1")[0][0];
$see(3, $fast);
check('one of the fastest is counted too', $views($fast) === [1]);
$see(3, $replay('first', 778)); $see(3, $fast, 'second');
check('one that is not kept here is not', number('SELECT COUNT(*) FROM replay_views') === 3);
$token = str_repeat('t', 43);
sql('INSERT INTO users (id, created_at) VALUES (987654, 1), (987655, 1)');
sql('INSERT INTO sessions VALUES (?, 987654, 1, ?, ?)', [hash('sha256', $token, true), time(), time() + 900]);
$as = static fn(int $who) => $guest->post('watched.php', ['pid' => md5((string) $who), 'hash' => hash('sha256', $mine), 'key' => 'first'], [...$own, "Cookie: __Secure-kye_s=$token"]);
$a = $as(9);
check('an account that is left out is not counted', $a->json() === ['ok' => true] && $views($mine) === [1, 2], [$a, $views($mine)]);
sql('UPDATE sessions SET user_id = 987655 WHERE user_id = 987654');
$as(9);
$a = $guest->get('session.php', ["Cookie: __Secure-kye_s=$token"])->json()['user']['mark'] ?? '';
check('events can say which account it is', preg_match('/^987655\.[A-Za-z0-9_-]{22}$/D', $a) === 1 && $a === '987655.' . substr(rtrim(strtr(base64_encode(hash_hmac('sha256', 'events|987655', (require '/srv/game/api/lib/config.php')['app_key'], true)), '+/', '-_'), '='), 0, 22), $a);
check('another account is', $views($mine) === [1, 1, 2], $views($mine));
sql('DELETE FROM users WHERE id IN (987654, 987655)');
foreach ([['hash' => 'x', 'key' => ''], ['hash' => [1], 'key' => ''], ['hash' => str_repeat('a', 64)], ['hash' => str_repeat('a', 64), 'key' => "\u{e9}"]] as $i => $data) {
    check("view $i is refused", is_error($a = $own_post(1, 'watched.php', $data), 400, 'bad-request'), $a);
}

$own_post(5, 'unsave.php', ['id' => $id]);
check('nobody else can delete it', $saved($id)->status === 200);
$own_post(1, 'unsave.php', ['id' => $id]);
check('it stays while somebody has saved it', $saved($id)->status === 200 && number("SELECT COUNT(*) FROM saved_by WHERE replay_id = '$id'") === 1);
$a = $own_post(2, 'unsave.php', ['id' => $id]);
check('then it goes, with its views', $a->json() === ['ok' => true] && $saved($id)->status === 404 && $views($mine) === [] && $views($fast) === [1], $a);
check('deleting it again does nothing', $own_post(2, 'unsave.php', ['id' => $id])->json() === ['ok' => true]);
check('a strange number is refused', is_error($a = $own_post(1, 'unsave.php', ['id' => "$id'"]), 400, 'bad-request'), $a);
foreach (['save.php', 'unsave.php', 'watched.php'] as $path) {
    check("$path from another site is refused", is_error($a = $guest->post($path, '{}', ['Content-Type: application/json', 'Origin: https://evil.example']), 403, 'origin'), $a);
    check("$path is a POST", $guest->get($path)->status === 405);
}

check('a replay from another site is refused', is_error($a = $guest->post('replay.php', '{}', ['Content-Type: application/json', 'Origin: https://evil.example']), 403, 'origin'), $a);
check('none of these was kept', number('SELECT COUNT(*) FROM replays') === $rows);

echo "# Files\n";
$guest = new Browser();
$paths = [
    'lib/config.php', 'lib/config.example.php', 'lib/app.php', 'lib/db.php', 'lib/session.php', 'lib/signin.php', 'lib/levels.php', 'lib/', 'lib', '',
    './lib/config.php', 'x/../lib/config.php', '%6cib/config.php', 'lib%2fconfig.php', 'lib//config.php', '/lib/config.php', 'LIB/config.php', 'lib/config.php/', 'lib/config.php%00',
    'lib/config.php/x.php', 'session.php/../lib/config.php', 'session.php/lib/config.php', 'lib/config.php%20', 'lib/config.php.', 'lib\\config.php', '..%2fapi%2flib%2fconfig.php',
    'nothing.php', 'session.php~', 'session.php.bak', 'session.php/', 'session.php/x', '.env', '.git/config', 'SESSION.PHP', 'session.phps',
];
foreach ($paths as $path) {
    $a = $guest->request('GET', API . $path);
    check("api/$path is not served", in_array($a->status, [400, 404], true) && !preg_match('/<\?php|secret|return \[/', $a->body), [$a->status, $a->body]);
}
foreach (['/game/%61pi/lib/config.php', '/game//api/lib/config.php', '//game/api/lib/config.php', '/x/../game/api/lib/config.php', '/game/assets/../api/lib/config.php',
    '/game/assets/..%2fapi/lib/config.php', '/game/assets/%2e%2e/api/lib/config.php', '/game/api/session.php%3fx', '/Game/api/lib/config.php', '/game//api/session.php', '//game/api/sync.php'] as $path) {
    $a = $guest->request('GET', SITE . $path);
    check("$path gives no code", !preg_match('/<\?php|secret-of|app_key|namespace Kye/', $a->body), [$a->status, $a->body]);
}
foreach (['app', 'db', 'session', 'signin', 'levels', 'config', 'config.example'] as $lib) {
    $a = $guest->request('GET', "http://example.com:8081/game/api/lib/$lib.php");
    check("lib/$lib.php does nothing even when it is run", $a->status === 200 && $a->body === '', $a);
}

$a = $guest->request('GET', SITE . '/game/');
check('the game', $a->status === 200 && str_contains($a->body, 'the game') && $a->header('cache-control') === 'no-cache'
    && $a->header('strict-transport-security') !== null && $a->header('x-content-type-options') === 'nosniff'
    && str_contains((string) $a->header('content-security-policy'), "default-src 'none'; script-src 'self'")
    && str_contains((string) $a->header('content-security-policy'), "frame-ancestors 'none'") && $a->header('permissions-policy') !== null, $a);
check('/game goes to /game/', ($a = $guest->request('GET', SITE . '/game'))->status === 308 && $a->header('location') === '/game/');
check('sw.js is not kept', $guest->request('GET', SITE . '/game/sw.js')->header('cache-control') === 'no-cache');
$a = $guest->request('GET', SITE . '/game/assets/main-abc.js', null, ['Accept-Encoding: br, gzip']);
check('assets are kept, and sent as they were compressed', $a->header('cache-control') === 'public, max-age=31536000, immutable'
    && $a->header('content-encoding') === 'br' && $a->body === 'made with br', $a);
check('or with gzip', $guest->request('GET', SITE . '/game/assets/main-abc.js', null, ['Accept-Encoding: gzip'])->body === 'made with gzip');
$a = $guest->request('GET', SITE . '/game/assets/missing.js');
check('a missing asset is not kept', $a->status === 404 && $a->header('cache-control') === null, $a);
$a = $guest->request('GET', SITE . '/');
check('the rest of the site is untouched', $a->status === 200 && str_contains($a->body, 'another page') && $a->header('content-security-policy') === null, $a);

echo "# Limits\n";
$many = static function (callable $request, int $limit) use (&$many): bool {
    fresh_limits();
    // The window may change in between, so there is a second try.
    foreach ([1, 2] as $try) {
        for ($i = 1; $i <= $limit; $i++) {
            if ($request()->status === 429) {
                return false;
            }
        }
        $a = $request();
        if (is_error($a, 429, 'rate-limit') && (int) $a->header('retry-after') > 0) {
            return true;
        }
        fresh_limits();
    }
    return false;
};
check('login', $many(static fn() => $guest->get('login.php?provider=google', ['X-Forwarded-For: 10.0.0.' . random_int(1, 250)]), 60));
check('callback', $many(static fn() => $guest->get('callback.php'), 60));
check('sync', $many(static fn() => $b->post('sync.php', '{"levels":{}}'), 120));
check('levels', $many(static fn() => $b->post('levels.php', '{}'), 300));
check('delete', $many(static fn() => $b->post('delete.php', '{}'), 10));
check('unlink', $many(static fn() => $b->post('unlink.php', '{}'), 30));
check('export', $many(static fn() => $b->get('export.php'), 20));
check('report', $many(static fn() => $guest->post('report.php', '{"message":"x"}', $own), 10));
check('replay', $many(static fn() => $guest->post('replay.php', '{}', $own), 200));
foreach (['save' => 60, 'unsave' => 300, 'watched' => 300, 'played' => 600] as $path => $limit) {
    check($path, $many(static fn() => $guest->post("$path.php", '{}', $own), $limit));
}
check('saved', $many(static fn() => $guest->get('saved.php?id=x'), 600));
fresh_limits();
$b->get('login.php?provider=google');
check('no address is stored', number('SELECT COUNT(*) FROM rate_limits WHERE LENGTH(bucket) = 32') === 1);

echo "# Log\n";
$text = (string) file_get_contents('/log/php.log');
check('the log has no names, secrets or tokens', !preg_match('/secret-of|Name of|linker|first-(google|discord|microsoft)|never-store|SQLSTATE|' . preg_quote($session[0], '/') . '/', $text));

echo "$count checks, $failed failed\n";
exit($failed ? 1 : 0);
