<?php
declare(strict_types=1);

namespace Kye;

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/session.php';

/** An answer other than success, meant for the caller. */
final class Fail extends \Exception
{
    public function __construct(public readonly int $status, public readonly string $error, public readonly array $headers = [])
    {
        parent::__construct($error);
    }
}

/** Runs an endpoint. Whatever goes wrong inside ends as a JSON error without details, or for a $page back in the game. */
function run(string $method, callable $endpoint, bool $page = false): void
{
    ini_set('display_errors', '0');
    ini_set('log_errors', '1');
    error_reporting(E_ALL);
    ob_start();
    set_error_handler(static function (int $no, string $message, string $file, int $line): bool {
        if (!(error_reporting() & $no)) {
            return true;
        }
        if ($no & (E_DEPRECATED | E_USER_DEPRECATED)) {
            error_log('kye: deprecated at ' . basename($file) . ':' . $line);
            return true;
        }
        throw new \ErrorException('warning', 0, $no, $file, $line);
    });
    register_shutdown_function(static function (): void {
        $e = error_get_last();
        if ($e !== null && ($e['type'] & (E_ERROR | E_PARSE | E_CORE_ERROR | E_COMPILE_ERROR)) && !headers_sent()) {
            send(500, ['error' => 'internal']);
        }
    });

    header_remove('X-Powered-By');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
    header('Referrer-Policy: no-referrer');
    header('Cross-Origin-Resource-Policy: same-origin');

    try {
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== $method) {
            throw new Fail(405, 'method', ['Allow: ' . $method]);
        }
        $endpoint();
    } catch (Fail $e) {
        if ($page && back_to_game()) {
            return;
        }
        foreach ($e->headers as $header) {
            header($header);
        }
        send($e->status, ['error' => $e->error]);
    } catch (\Throwable $e) {
        log_error($e);
        if ($page && back_to_game()) {
            return;
        }
        if ($e instanceof \PDOException && db_is_down($e)) {
            send(503, ['error' => 'unavailable']);
        } else {
            send(500, ['error' => 'internal']);
        }
    }
}

/** Whoever came here by a link sees the game again instead of an error. */
function back_to_game(): bool
{
    try {
        if (!str_contains((string) ($_SERVER['HTTP_ACCEPT'] ?? ''), 'text/html')) {
            return false;
        }
        redirect(origin() . config()['base'] . '#signin=failed');
        return true;
    } catch (Fail) {
        return false;
    }
}

/** Messages can hold personal data or secrets, so only the kind and the place are logged. */
function log_error(\Throwable $e): void
{
    $code = $e instanceof \PDOException ? ($e->errorInfo[1] ?? $e->getCode()) : $e->getCode();
    error_log('kye: ' . $e::class . ' ' . $code . ' at ' . basename($e->getFile()) . ':' . $e->getLine());
}

function send(int $status, array|object $data): void
{
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code($status);
    header('Content-Type: application/json');
    echo json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
}

function redirect(string $url): void
{
    http_response_code(302);
    header('Location: ' . $url);
}

function config(): array
{
    static $config = null;
    if ($config === null) {
        $file = getenv('KYE_CONFIG') ?: __DIR__ . '/config.php';
        $given = is_file($file) ? require $file : [];
        $config = (is_array($given) ? $given : [])
            + ['origin' => '', 'base' => '/game/', 'db' => [], 'app_key' => '', 'providers' => [], 'events' => '', 'insecure_test' => false];
    }
    return $config;
}

/** The game's address on this site; only ever taken from the configuration. */
function origin(): string
{
    $origin = (string) config()['origin'];
    $scheme = config()['insecure_test'] === true ? 'https?' : 'https';
    if (!preg_match('~^' . $scheme . '://[a-z0-9.-]+(:\d+)?$~D', $origin)) {
        error_log('kye: origin is not configured');
        throw new Fail(503, 'unavailable');
    }
    return $origin;
}

function app_key(): string
{
    $key = (string) config()['app_key'];
    if (strlen($key) < 32) {
        error_log('kye: app_key is not configured');
        throw new Fail(503, 'unavailable');
    }
    return $key;
}

function b64url(string $bytes): string
{
    return sodium_bin2base64($bytes, SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);
}

function b64url_decode(string $text): ?string
{
    try {
        return sodium_base642bin($text, SODIUM_BASE64_VARIANT_URLSAFE_NO_PADDING);
    } catch (\SodiumException) {
        return null;
    }
}

function random_token(): string
{
    return b64url(random_bytes(32));
}

function is_token(mixed $value): bool
{
    return is_string($value) && preg_match('/^[A-Za-z0-9_-]{43}$/D', $value) === 1;
}

function set_cookie(string $name, string $value, int $seconds, string $path, bool $httpOnly = true): void
{
    setrawcookie($name, $value, [
        'expires' => $value === '' ? 1 : time() + $seconds,
        'path' => $path,
        'secure' => true,
        'httponly' => $httpOnly,
        'samesite' => 'Lax',
    ]);
}

/** Refuses a POST that a page of another site has sent. */
function need_own_page(): void
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? null;
    if (($origin !== null && $origin !== origin()) || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') {
        throw new Fail(403, 'origin');
    }
    if (!preg_match('~^application/json\s*(;|$)~Di', (string) ($_SERVER['CONTENT_TYPE'] ?? ''))) {
        throw new Fail(415, 'content-type');
    }
}

/** Checks a POST before anything else is done with it, and gives its session. */
function post_session(): array
{
    need_own_page();
    $session = need_session();
    if (!hash_equals($session['csrf'], (string) ($_SERVER['HTTP_X_CSRF'] ?? ''))) {
        throw new Fail(403, 'csrf');
    }
    return $session;
}

/** The request's body as an object. */
function body(bool $optional = false): \stdClass
{
    $limit = 65536;
    if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $limit) {
        throw new Fail(413, 'too-large');
    }
    $text = (string) file_get_contents('php://input', false, null, 0, $limit + 1);
    if (strlen($text) > $limit) {
        throw new Fail(413, 'too-large');
    }
    if ($optional && $text === '') {
        return new \stdClass();
    }
    $data = json_decode($text, false, 4);
    if (!$data instanceof \stdClass) {
        throw new Fail(400, 'bad-request');
    }
    return $data;
}
