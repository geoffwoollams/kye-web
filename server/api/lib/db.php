<?php
declare(strict_types=1);

namespace Kye;

function db(): \PDO
{
    static $db = null;
    if ($db === null) {
        ini_set('mysqlnd.net_read_timeout', '10');
        $c = config()['db'];
        $where = ($c['socket'] ?? '') !== ''
            ? 'unix_socket=' . $c['socket']
            : 'host=' . ($c['host'] ?? '') . ';port=' . (int) ($c['port'] ?? 3306);
        $db = new \Pdo\Mysql(
            'mysql:' . $where . ';dbname=' . ($c['name'] ?? '') . ';charset=utf8mb4',
            (string) ($c['user'] ?? ''),
            (string) ($c['password'] ?? ''),
            [
                \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION,
                \PDO::ATTR_DEFAULT_FETCH_MODE => \PDO::FETCH_ASSOC,
                \PDO::ATTR_EMULATE_PREPARES => false,
                \PDO::ATTR_TIMEOUT => 3,
                \Pdo\Mysql::ATTR_MULTI_STATEMENTS => false,
                \Pdo\Mysql::ATTR_INIT_COMMAND => "SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION',"
                    . " innodb_lock_wait_timeout=5, tx_isolation='READ-COMMITTED'",
            ],
        );
    }
    return $db;
}

/** Whether the error means that the database cannot be used now, rather than that a query is wrong. */
function db_is_down(\PDOException $e): bool
{
    $code = (int) ($e->errorInfo[1] ?? $e->getCode());
    // Server and client codes for: too many connections, no access, shutting down, no connection, connection lost.
    return in_array($code, [1040, 1044, 1045, 1049, 1053, 1203, 1226, 1698, 1927, 2002, 2003, 2005, 2006, 2013, 2054, 4031], true);
}

function query(string $sql, array $values = []): \PDOStatement
{
    $statement = db()->prepare($sql);
    $statement->execute($values);
    return $statement;
}

function row(string $sql, array $values = []): ?array
{
    $statement = query($sql, $values);
    $row = $statement->fetch();
    $statement->closeCursor();
    return $row === false ? null : $row;
}

/** Runs $work in a transaction; again if another request got in its way. */
function transaction(callable $work): mixed
{
    for ($try = 1; ; $try++) {
        db()->beginTransaction();
        try {
            $result = $work();
            db()->commit();
            return $result;
        } catch (\Throwable $e) {
            try {
                if (db()->inTransaction()) {
                    db()->rollBack();
                }
            } catch (\PDOException) {
            }
            // Duplicate row, lock wait timeout, deadlock.
            $again = $e instanceof \PDOException && in_array($e->errorInfo[1] ?? 0, [1062, 1205, 1213], true);
            if (!$again || $try >= 5) {
                throw $e;
            }
            usleep(random_int(5000, 50000) * $try);
        }
    }
}

/** Counts a request; more than $limit in $seconds ends it with 429. */
function rate_limit(string $action, string $who, int $limit, int $seconds): void
{
    $now = time();
    $window = intdiv($now, $seconds);
    $end = ($window + 1) * $seconds;
    $bucket = hash_hmac('sha256', "rate|$action|$window|$who", app_key(), true);
    $hits = row(
        'INSERT INTO rate_limits (bucket, hits, expires_at) VALUES (?, 1, ?)
         ON DUPLICATE KEY UPDATE hits = hits + 1 RETURNING hits',
        [$bucket, $end],
    )['hits'];
    if ($hits > $limit) {
        throw new Fail(429, 'rate-limit', ['Retry-After: ' . max(1, $end - $now)]);
    }
}

/** The caller's address; for IPv6 the network, since one connection has all of its addresses. */
function client_address(): string
{
    $ip = @inet_pton((string) ($_SERVER['REMOTE_ADDR'] ?? ''));
    if ($ip === false) {
        return 'unknown';
    }
    if (strlen($ip) === 16) {
        $ip = str_starts_with($ip, "\0\0\0\0\0\0\0\0\0\0\xff\xff") ? substr($ip, 12) : substr($ip, 0, 8);
    }
    return bin2hex($ip);
}

/** Now and then removes what has expired, in small portions. */
function clean_up(bool $always = false): void
{
    if (!$always && random_int(1, 100) !== 1) {
        return;
    }
    foreach (['sessions', 'sign_ins', 'rate_limits'] as $table) {
        query("DELETE FROM $table WHERE expires_at <= ? LIMIT 500", [time()]);
    }
}
