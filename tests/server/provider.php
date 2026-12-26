<?php
// A pretend sign-in provider for the tests: Google, Microsoft and Discord, well behaved or not.
declare(strict_types=1);

const REDIRECT = 'https://example.com/game/api/callback.php';
const TENANT = '11111111-2222-3333-4444-555555555555';

$dir = '/tmp/provider';
@mkdir($dir);
$b64 = static fn(string $s): string => rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
$json = static function (mixed $data, int $status = 200): never {
    http_response_code($status);
    header('Content-Type: application/json');
    echo json_encode($data);
    exit;
};

$lock = fopen("$dir/lock", 'c');
flock($lock, LOCK_EX);
foreach (['k1', 'k2', 'evil'] as $name) {
    if (!is_file("$dir/$name.pem")) {
        openssl_pkey_export(openssl_pkey_new(['private_key_bits' => 2048]), $pem);
        file_put_contents("$dir/$name.pem", $pem);
    }
}
flock($lock, LOCK_UN);
$keysMode = @file_get_contents("$dir/keys-mode") ?: '';

$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($path === '/control') {
    file_put_contents("$dir/keys-mode", $_GET['keys'] ?? '');
    file_put_contents("$dir/hits", '');
    $json(['ok' => true]);
}
if ($path === '/hits') {
    $json(strlen((string) @file_get_contents("$dir/hits")));
}
if ($path === '/elsewhere') {
    file_put_contents("$dir/hits", 'e', FILE_APPEND);
    $json(['keys' => []]);
}
[, $who, $what] = explode('/', $path) + ['', '', ''];

if ($what === 'authorize') {
    $q = $_GET;
    $oidc = $who !== 'discord';
    $ok = ($q['response_type'] ?? '') === 'code' && ($q['client_id'] ?? '') === "client-$who"
        && ($q['redirect_uri'] ?? '') === REDIRECT && ($q['code_challenge_method'] ?? '') === 'S256'
        && preg_match('/^[\w-]{43}$/D', $q['code_challenge'] ?? '') && preg_match('/^[\w-]{43}$/D', $q['state'] ?? '')
        && ($q['scope'] ?? '') === ($oidc ? 'openid profile email' : 'identify email')
        && (!$oidc || preg_match('/^[\w-]{43}$/D', $q['nonce'] ?? ''));
    if (!$ok) {
        $json(['error' => 'invalid_request'], 400);
    }
    $mode = $q['test_mode'] ?? '';
    if (in_array($mode, ['access_denied', 'server_error'], true)) {
        $answer = ['error' => $mode, 'state' => $q['state']];
    } else {
        $code = bin2hex(random_bytes(16));
        file_put_contents("$dir/code-$code", json_encode($q + ['who' => $who]));
        $answer = ['code' => $code, 'state' => $q['state']];
    }
    http_response_code(302);
    header('Location: ' . REDIRECT . '?' . http_build_query($answer));
    exit;
}

if ($what === 'token') {
    $code = $_POST['code'] ?? '';
    $file = "$dir/code-$code";
    if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !ctype_xdigit($code) || !is_file($file)) {
        $json(['error' => 'invalid_grant'], 400);
    }
    $q = json_decode(file_get_contents($file), true);
    unlink($file);
    if ($q['who'] !== $who || ($_POST['grant_type'] ?? '') !== 'authorization_code' || ($_POST['client_id'] ?? '') !== "client-$who"
        || ($_POST['client_secret'] ?? '') !== "secret-of-$who" || ($_POST['redirect_uri'] ?? '') !== REDIRECT
        || $b64(hash('sha256', $_POST['code_verifier'] ?? '', true)) !== $q['code_challenge']) {
        $json(['error' => 'invalid_grant'], 400);
    }
    $mode = $q['test_mode'] ?? '';
    $user = $q['test_user'] ?? 'someone';
    $name = $q['test_name'] ?? "Name of $user";
    switch ($mode) {
        case 'token_error':
            $json(['error' => 'server_error'], 500);
        case 'token_slow':
            sleep(9);
            break;
        case 'token_drip':
            header('Content-Type: application/json');
            for ($i = 0; $i < 12; $i++) {
                echo str_repeat(' ', 5000);
                @ob_flush();
                flush();
                sleep(1);
            }
            exit;
        case 'token_huge':
            header('Content-Type: application/json');
            for ($i = 0; $i < 400; $i++) {
                echo str_repeat(' ', 8192);
            }
            echo '{}';
            exit;
        case 'token_redirect':
            http_response_code(307);
            header('Location: http://provider:8080/elsewhere');
            exit;
        case 'token_garbage':
            echo '<html>';
            exit;
        case 'token_types':
            $json(['id_token' => ['x'], 'access_token' => ['x']]);
    }
    if ($who === 'discord') {
        $json(['access_token' => $b64(json_encode([$user, $name, $mode])), 'token_type' => 'Bearer', 'expires_in' => 600]);
    }

    $now = time();
    $tenant = $q['test_tenant'] ?? TENANT;
    $claims = [
        'iss' => $who === 'google' ? 'https://accounts.google.com' : "https://login.microsoftonline.com/$tenant/v2.0",
        'aud' => "client-$who", 'sub' => $user, 'name' => $name, 'email' => "$user@example.com", 'nonce' => $q['nonce'], 'iat' => $now, 'exp' => $now + 3600,
    ];
    if ($who === 'microsoft') {
        $claims['tid'] = $tenant;
    } else {
        $claims['azp'] = "client-$who";
    }
    $head = ['alg' => 'RS256', 'typ' => 'JWT', 'kid' => 'k1'];
    $sign = 'k1';
    match ($mode) {
        'short_issuer' => $claims['iss'] = 'accounts.google.com',
        'aud_array' => $claims['aud'] = ["client-$who"],
        'aud_two_azp' => $claims = ['aud' => ["client-$who", 'other'], 'azp' => "client-$who"] + $claims,
        'rotated' => [$head['kid'], $sign] = ['k2', 'k2'],
        'wrong_nonce' => $claims['nonce'] = str_repeat('x', 43),
        'no_nonce' => $claims = array_diff_key($claims, ['nonce' => 1]),
        'wrong_aud' => $claims['aud'] = 'client-other',
        'aud_array_other' => $claims['aud'] = ['client-other'],
        'aud_two' => $claims = ['aud' => ["client-$who", 'other']] + array_diff_key($claims, ['azp' => 1]),
        'wrong_azp' => $claims['azp'] = 'client-other',
        'expired' => $claims = ['iat' => $now - 1200, 'exp' => $now - 600] + $claims,
        'exp_text' => $claims['exp'] = (string) ($now + 3600),
        'future_iat' => $claims['iat'] = $now + 3000,
        'old_iat' => $claims['iat'] = $now - 90000,
        'wrong_issuer' => $claims['iss'] = 'https://accounts.example.net',
        'other_tenant' => $claims['iss'] = 'https://login.microsoftonline.com/99999999-2222-3333-4444-555555555555/v2.0',
        'bad_tenant' => $claims = ['tid' => '../x', 'iss' => 'https://login.microsoftonline.com/../x/v2.0'] + $claims,
        'no_sub' => $claims = array_diff_key($claims, ['sub' => 1]),
        'sub_number' => $claims['sub'] = 12,
        'unknown_kid' => $head['kid'] = 'nope',
        'no_kid' => $head = array_diff_key($head, ['kid' => 1]),
        'alg_none' => $head['alg'] = 'none',
        'alg_none_case' => $head['alg'] = 'nOnE',
        'hs256' => $head['alg'] = 'HS256',
        'crit' => $head['crit'] = ['x'],
        'other_key' => $sign = 'evil',
        default => null,
    };
    $text = $b64(json_encode($head)) . '.' . $b64(json_encode($claims));
    $public = openssl_pkey_get_details(openssl_pkey_get_private(file_get_contents("$dir/k1.pem")))['key'];
    if ($mode === 'hs256' || $mode === 'hs256_as_rs256') {
        $signature = hash_hmac('sha256', $text, $public, true);
    } elseif (str_starts_with($mode, 'alg_none') || $mode === 'no_signature') {
        $signature = '';
    } else {
        openssl_sign($text, $signature, file_get_contents("$dir/$sign.pem"), OPENSSL_ALGO_SHA256);
    }
    if ($mode === 'bad_signature') {
        $signature[10] = chr(ord($signature[10]) ^ 1);
    }
    if ($mode === 'changed_claims') {
        $text = $b64(json_encode($head)) . '.' . $b64(json_encode(['sub' => 'victim'] + $claims));
    }
    $token = $text . '.' . $b64($signature);
    if ($mode === 'two_parts') {
        $token = $text;
    }
    $json($mode === 'no_id_token' ? ['access_token' => 'x'] : ['id_token' => $token, 'access_token' => 'never-store-this']);
}

if ($what === 'keys') {
    file_put_contents("$dir/hits", 'k', FILE_APPEND);
    switch ($keysMode) {
        case 'huge':
            echo str_repeat(' ', 3000000), '{}';
            exit;
        case 'redirect':
            http_response_code(302);
            header('Location: http://provider:8080/elsewhere');
            exit;
        case 'garbage':
            $json(['keys' => 'none']);
        case 'odd':
            $json(['keys' => [1, null, ['kid' => 'k1'], ['kid' => 'k1', 'kty' => 'RSA', 'n' => '!', 'e' => '']]]);
    }
    $keys = [['kty' => 'EC', 'kid' => 'ec']];
    foreach ($keysMode === 'rotated' ? ['k1', 'k2'] : ['k1'] as $name) {
        $rsa = openssl_pkey_get_details(openssl_pkey_get_private(file_get_contents("$dir/$name.pem")))['rsa'];
        $key = ['kty' => 'RSA', 'use' => 'sig', 'kid' => $name, 'n' => $b64($rsa['n']), 'e' => $b64($rsa['e'])];
        if ($who === 'microsoft') {
            $key['issuer'] = 'https://login.microsoftonline.com/' . ($keysMode === 'other_issuer' ? 'other' : '{tenantid}') . '/v2.0';
        }
        $keys[] = $key;
    }
    $json(['keys' => $keys]);
}

if ($who === 'discord' && $what === 'me') {
    $given = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    $token = json_decode(base64_decode(strtr(substr($given, 7), '-_', '+/')), true);
    if (!str_starts_with($given, 'Bearer ') || !is_array($token)) {
        $json(['message' => '401: Unauthorized'], 401);
    }
    [$user, $name, $mode] = $token;
    match ($mode) {
        'me_error' => $json(['message' => 'no'], 500),
        'me_no_id' => $json(['username' => 'x']),
        'me_id_number' => $json(['id' => 5]),
        'me_id_array' => $json(['id' => ['5']]),
        'no_global_name' => $json(['id' => $user, 'username' => "user-$user", 'global_name' => null]),
        default => $json(['id' => $user, 'username' => "user-$user", 'global_name' => $name, 'email' => "$user@example.com"]),
    };
}
$json(['error' => 'not found'], 404);
