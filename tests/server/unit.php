<?php
// Checks of single functions; runs in the PHP container.
declare(strict_types=1);

namespace Kye;

$api = '/srv/game/api';
$failed = 0;
$check = static function (string $what, bool $ok) use (&$failed): void {
    echo $ok ? 'pass' : 'FAIL', "  $what\n";
    $failed += $ok ? 0 : 1;
};

require "$api/lib/app.php";
require "$api/lib/signin.php";
ini_set('error_log', '/dev/null');

$example = require "$api/lib/config.example.php";
$filled = [];
array_walk_recursive($example, static function (mixed $value, string|int $key) use (&$filled): void {
    if (preg_match('/key|secret|password|client_id|events/', (string) $key) && $value !== '') {
        $filled[] = $key;
    }
});
$check('the example configuration has no secrets', $filled === []);
$check('the example configuration has every setting', array_keys($example) === ['origin', 'base', 'db', 'app_key', 'providers', 'events', 'replays', 'not_counted']);
$check('the example site is example.com', $example['origin'] === 'https://example.com' && $example['base'] === '/game/');

putenv('KYE_CONFIG=/tmp/kye-config.php');
file_put_contents('/tmp/kye-config.php', '<?php return ' . var_export(['origin' => 'https://example.com', 'app_key' => str_repeat('k', 32),
    'providers' => ['google' => ['client_id' => 'x'], 'discord' => ['client_id' => '']]], true) . ';');
$check('KYE_CONFIG names the configuration', app_key() === str_repeat('k', 32));
$check('only providers with a client id are offered', provider_ids() === ['google']);
$check('the default addresses are https', !array_filter(PROVIDERS, static fn($p) => array_filter(
    [$p['authorize'], $p['token'], $p['keys'] ?? $p['user']], static fn($u) => !str_starts_with($u, 'https://'))));

$reason = static function (callable $f): string {
    try {
        $f();
        return 'none';
    } catch (SignInFailed $e) {
        return $e->getMessage();
    }
};
$check('http addresses are refused without insecure_test', $reason(static fn() => fetch_json('http://provider:8080/hits')) === 'address');
$check('other schemes are refused', $reason(static fn() => fetch_json('file:///etc/passwd')) === 'address');
$check('a certificate that is not trusted is refused', $reason(static fn() => fetch_json('https://example.com/game/api/session.php')) === 'no-connection');

$names = [
    [null, 'Player'], ['', 'Player'], [" \t\n", 'Player'], [['x'], 'Player'], ["A\0B\r\nC", 'A B C'], ["\u{202E}abc", 'abc'],
    ["bad\xff", 'bad?'], [str_repeat('é', 500), str_repeat('é', 64)], ['<b>x</b>', '<b>x</b>'], ['😀 Ann', '😀 Ann'],
];
foreach ($names as $i => [$in, $out]) {
    $check("display name $i", clean_name($in) === $out);
}
foreach ([[null, ''], [['x'], ''], ['a@example.com', 'a@example.com'], ["a@example.com\nx", ''], ['no address', ''], [str_repeat('a', 260) . '@example.com', '']] as $i => [$in, $out]) {
    $check("email address $i", clean_email($in) === $out);
}
foreach (['10.1.2.3' => '0a010203', '::ffff:10.1.2.3' => '0a010203', '2001:db8:1:2:3:4:5:6' => '20010db800010002', 'x' => 'unknown'] as $ip => $out) {
    $_SERVER['REMOTE_ADDR'] = $ip;
    $check('address ' . json_encode($ip), client_address() === $out);
}
unset($_SERVER['REMOTE_ADDR']);
$check('no address', client_address() === 'unknown');

foreach ([2048, 3072, 4096] as $bits) {
    $key = openssl_pkey_get_details(openssl_pkey_new(['private_key_bits' => $bits]));
    $pem = jwk_to_pem(['n' => b64url($key['rsa']['n']), 'e' => b64url($key['rsa']['e'])]);
    $check("a $bits bit key is read right", trim($pem) === trim($key['key']));
}

require "$api/lib/replay.php";
$links = json_decode(file_get_contents('/links.json'), true);
$boards = require "$api/lib/boards.php";
$wrong = array_filter($links, static fn(array $l): bool => level_board((string) b64url_decode($l[1])) !== $l[2] || (isset($boards[$l[0]]) && $boards[$l[0]][0] !== $l[2]));
$check('the board of every level is the same here as in the game', count($links) > 512 && count(array_unique(array_column($links, 2))) > 500 && $wrong === []);
$check('the same levels in both lists', array_map(strval(...), array_keys($boards)) === require "$api/lib/levels.php");
$check('the level before is known', $boards['first'][1] === $links[1][2]);
$check('the diamonds of a level are counted', substr_count(level_cells((string) b64url_decode($links[0][1]))[0], '*') === 1 && level_cells('x') === null && level_cells('') === null);
foreach (['x', "\x01", "\x03\n\n\n", "\x01a\nb\nc\n", "\x01\n\n\n" . str_repeat(' ', 599), "\x01\n\n\n" . str_repeat(' ', 599) . "\xff", "\x02\n\n\n" . str_repeat(' ', 600), "\x01\n\n\n\xff5\xff5\xff5\xff5\xff5"] as $i => $level) {
    $check("no board in broken level $i", level_board($level) === '');
}

$source = '';
foreach ([...glob("$api/*.php"), ...glob("$api/lib/*.php")] as $file) {
    $source .= file_get_contents($file);
    if (str_contains($file, '/lib/')) {
        exec(PHP_BINARY . ' -d display_errors=1 ' . escapeshellarg($file) . ' 2>&1', $out, $status);
        $check(basename($file) . ' does nothing by itself', $out === [] && $status === 0);
    }
}
$check('no curl, no intl', !preg_match('/\b(curl_\w+|Normalizer|Collator|grapheme_\w+|idn_to_\w+)\s*[(:]/', $source));

exit($failed ? 1 : 0);
