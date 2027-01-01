#!/bin/bash
# Tests the server part in containers of its own, without any connection to the outside.
# run.sh --browser FOLDER: with the game itself (dist/) in browsers; FOLDER/node_modules has Playwright.
set -u
browser=
[ "${1-}" = --browser ] && browser=$(cd "$2" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
top=$(cd "$here/../.." && pwd)
id=kye-test-$$
image=kye-server-test
work=$(mktemp -d)
failed=0

clean() {
	docker rm -f -v "$id-web" "$id-php" "$id-db" "$id-provider" "$id-client" >/dev/null 2>&1
	docker network rm "$id" >/dev/null 2>&1
	rm -rf "$work"
}
trap clean EXIT
trap 'exit 130' INT TERM

report() {
	if [ "$1" -eq 0 ]; then echo "pass  $2"; else echo "FAIL  $2"; failed=1; fi
}
secret() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }

docker build -q -t "$image" "$here" >/dev/null || exit 1

# The site: the server part as it is uploaded, and a few stand-ins for the game's files.
mkdir -p "$work/site/game/assets" "$work/log" "$work/sql"
"$top/tests/node.sh" "$here/links.mjs" > "$work/links.json" || exit 1
cp -r "$top/server/api" "$work/site/game/api"
echo '<h1>another page</h1>' > "$work/site/index.html"
echo '<h1>the game</h1>' > "$work/site/game/index.html"
echo '// worker' > "$work/site/game/sw.js"
echo '// plain' > "$work/site/game/assets/main-abc.js"
printf 'made with br' > "$work/site/game/assets/main-abc.js.br"
printf 'made with gzip' > "$work/site/game/assets/main-abc.js.gz"
[ -z "$browser" ] || cp -r "$top/dist/." "$work/site/game/"

password=$(secret)
export ROOT_PASSWORD=$(secret)
cat > "$work/site/game/api/lib/config.php" <<END
<?php
return [
    'origin' => 'https://example.com',
    'base' => '/game/',
    'db' => ['socket' => '', 'host' => 'db', 'name' => 'kye', 'user' => 'kye', 'password' => '$password'],
    'app_key' => '$(secret)',
    'insecure_test' => true,
    'events' => '/events',
    'replays' => true,
    'not_counted' => [987654],
    'providers' => [
        'google' => ['client_id' => 'client-google', 'client_secret' => 'secret-of-google',
            'authorize' => 'http://provider:8080/google/authorize', 'token' => 'http://provider:8080/google/token', 'keys' => 'http://provider:8080/google/keys'],
        'microsoft' => ['client_id' => 'client-microsoft', 'client_secret' => 'secret-of-microsoft',
            'authorize' => 'http://provider:8080/microsoft/authorize', 'token' => 'http://provider:8080/microsoft/token', 'keys' => 'http://provider:8080/microsoft/keys'],
        'discord' => ['client_id' => 'client-discord', 'client_secret' => 'secret-of-discord',
            'authorize' => 'http://provider:8080/discord/authorize', 'token' => 'http://provider:8080/discord/token', 'user' => 'http://provider:8080/discord/me'],
    ],
];
END

# The example configuration with a certificate of its own, PHP over the network, and a second address that runs any program.
{
	printf '{\n\tlocal_certs\n\tskip_install_trust\n\tadmin off\n}\n'
	sed -e 's#unix//run/php/php8.5-fpm.sock#php:9000#' -e 's#/var/www/example.com$#/srv#' "$top/server/Caddyfile.example"
	printf 'http://example.com:8081 {\n\troot * /srv\n\tphp_fastcgi php:9000\n}\n'
} > "$work/Caddyfile"
sed -e "s/CHANGE-THIS-PASSWORD/$password/" -e "s/'localhost'/'%'/" "$top/sql/user.sql" > "$work/sql/user.sql"
cp "$top/sql/schema.sql" "$top/sql/cleanup.sql" "$top/sql/replays-verified.sql" "$work/sql/"
chmod -R a+rX "$work"
chmod 777 "$work/log"

docker run --rm --network none -v "$top/server/Caddyfile.example:/etc/caddy/Caddyfile:ro" caddy:2 \
	caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >"$work/validate" 2>&1
status=$?
[ $status -eq 0 ] || cat "$work/validate"
report $status 'caddy validate accepts Caddyfile.example'

docker network create --internal "$id" >/dev/null || exit 1
docker run -d --name "$id-db" --network "$id" --network-alias db -e MARIADB_ROOT_PASSWORD="$ROOT_PASSWORD" \
	-v "$work/sql:/sql:ro" mariadb:11.8 >/dev/null || exit 1
docker run -d --name "$id-provider" --network "$id" --network-alias provider -e PHP_CLI_SERVER_WORKERS=12 \
	-v "$here:/t:ro" "$image" php -S 0.0.0.0:8080 /t/provider.php >/dev/null || exit 1
docker run -d --name "$id-php" --network "$id" --network-alias php \
	-v "$work/site:/srv:ro" -v "$work/log:/log" -v "$here:/t:ro" -v "$work/links.json:/links.json:ro" "$image" >/dev/null || exit 1
docker run -d --name "$id-web" --network "$id" --network-alias example.com \
	-v "$work/site:/srv:ro" -v "$work/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2 >/dev/null || exit 1

admin() { docker exec -i "$id-db" mariadb -uroot -p"$ROOT_PASSWORD" "$@"; }
for ((i = 0; i < 180; i++)); do
	docker exec "$id-db" healthcheck.sh --connect --innodb_initialized >/dev/null 2>&1 && break
	sleep 2
done
admin -e 'source /sql/user.sql'
report $? 'user.sql'
admin kye -e 'source /sql/schema.sql'
report $? 'schema.sql on an empty database'
[ "$(admin -N -e "SHOW GRANTS FOR kye@'%'" | grep -c 'GRANT SELECT, INSERT, UPDATE, DELETE ON `kye`')" = 1 ]
report $? 'the user may only read and write rows'

# A database from before replays were checked becomes the same as a new one, and keeps its rows.
admin -e "CREATE DATABASE earlier; CREATE TABLE earlier.replays LIKE kye.replays; ALTER TABLE earlier.replays DROP COLUMN verified, DROP KEY one_each,
	ADD UNIQUE KEY one_each (level_key, player, board), DROP KEY fastest, ADD KEY fastest (level_key, board, hidden, best_ms);
	INSERT INTO earlier.replays (level_key, board, player, best_ms, created_at, hidden, replay) VALUES ('first', 'b', REPEAT('p', 16), 5, 6, 0, 'r'), ('first', 'b', REPEAT('q', 16), 7, 8, 1, 's')"
table() { admin -N -e "SHOW CREATE TABLE $1.replays" | sed 's/ AUTO_INCREMENT=[0-9]*//'; }
admin earlier -e 'source /sql/replays-verified.sql' && [ "$(table earlier)" = "$(table kye)" ] \
	&& [ "$(admin -N earlier -e 'SELECT GROUP_CONCAT(CONCAT_WS(" ", best_ms, hidden, verified, replay) ORDER BY id) FROM replays')" = '5 0 0 r,7 1 0 s' ]
report $? 'replays-verified.sql on a database from before'
admin -e 'DROP DATABASE earlier'

if [ -n "$browser" ]; then
	docker run --rm --init --name "$id-client" --network "$id" --shm-size=1g -v "$top/tests/browser:/t:ro" -v "$browser/node_modules:/node_modules:ro" \
		mcr.microsoft.com/playwright:v1.57.0-noble node /t/account.mjs
	report $? 'accounts in the browser'
	[ -s "$work/log/php.log" ] && cat "$work/log/php.log"
	exit $failed
fi

docker exec "$id-php" php /t/unit.php
report $? 'unit.php'

client() {
	docker run --rm --name "$id-client" --network "$id" -e ROOT_PASSWORD \
		-v "$here:/t:ro" -v "$work/site:/srv:ro" -v "$work/log:/log:ro" -v "$work/links.json:/links.json:ro" "$image" php /t/client.php "$1"
	report $? "client.php $1"
}
client main

admin kye -e "INSERT INTO rate_limits VALUES (REPEAT('x', 32), 1, 5); INSERT INTO sign_ins VALUES (REPEAT('x', 32), REPEAT('x', 32), 'google', '', '', NULL, 5)
	; INSERT INTO sessions SELECT REPEAT('x', 32), id, 1, 1, 5 FROM users LIMIT 1"
old='SELECT (SELECT COUNT(*) FROM rate_limits WHERE expires_at = 5) + (SELECT COUNT(*) FROM sign_ins WHERE expires_at = 5) + (SELECT COUNT(*) FROM sessions WHERE expires_at = 5)'
[ "$(admin -N kye -e "$old")" = 3 ] && docker exec "$id-php" php -r 'require "/srv/game/api/lib/app.php"; Kye\clean_up(true);' && [ "$(admin -N kye -e "$old")" = 0 ]
report $? 'PHP cleans up'
admin kye -e "INSERT INTO rate_limits VALUES (REPEAT('x', 32), 1, 5)"
admin kye -e 'source /sql/cleanup.sql' && admin kye -e 'source /sql/cleanup.sql' && [ "$(admin -N kye -e "$old")" = 0 ] \
	&& [ "$(admin -N kye -e 'SELECT COUNT(*) FROM information_schema.events WHERE event_schema = "kye"')" = 3 ]
report $? 'cleanup.sql, twice'

docker pause "$id-db" >/dev/null
client paused
docker unpause "$id-db" >/dev/null
docker stop "$id-db" >/dev/null
client stopped

# What PHP itself says about broken requests before any program runs does not count.
if grep -E 'PHP (Warning|Notice|Fatal|Parse|Deprecated)|deprecated' "$work/log/php.log" | grep -v 'PHP Request Startup'; then status=1; else status=0; fi
report $status 'PHP had nothing to complain about'
[ $failed -eq 0 ] && echo 'ALL PASSED' || echo 'SOME FAILED'
exit $failed
