<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';

run('POST', static function (): void {
    $userId = post_session()['user_id'];
    rate_limit('sync', "user $userId", 120, 60);
    rate_limit('sync', client_address(), 600, 60);
    clean_up();

    $known = array_fill_keys(require __DIR__ . '/lib/levels.php', true);
    $body = body();
    if (!(($body->levels ?? null) instanceof \stdClass)) {
        throw new Fail(400, 'bad-request');
    }
    $times = [];
    foreach ($body->levels as $key => $ms) {
        if (!is_int($ms) || $ms < 1 || $ms > 0x7fffffff) {
            throw new Fail(400, 'bad-request');
        }
        if (isset($known[$key])) {
            $times[$key] = $ms;
        }
    }
    $last = $body->last ?? null;
    if ($last !== null) {
        if (!$last instanceof \stdClass || !is_string($last->key ?? null) || !is_int($last->at ?? null) || $last->at < 0) {
            throw new Fail(400, 'bad-request');
        }
        $last = isset($known[$last->key]) ? ['key' => $last->key, 'at' => min($last->at, (int) (microtime(true) * 1000))] : null;
    }

    send(200, transaction(static function () use ($userId, $times, $last): array {
        $user = lock_user($userId);
        $stored = query('SELECT level_key, best_ms FROM progress WHERE user_id = ?', [$userId])->fetchAll(\PDO::FETCH_KEY_PAIR);

        $rows = [];
        foreach ($times as $key => $ms) {
            if ($ms < ($stored[$key] ?? PHP_INT_MAX)) {
                $stored[$key] = $ms;
                array_push($rows, $userId, (string) $key, $ms, time());
            }
        }
        if ($rows !== []) {
            query(
                'INSERT INTO progress (user_id, level_key, best_ms, updated_at) VALUES '
                . implode(',', array_fill(0, intdiv(count($rows), 4), '(?,?,?,?)'))
                . ' ON DUPLICATE KEY UPDATE updated_at = IF(VALUES(best_ms) < best_ms, VALUES(updated_at), updated_at),'
                . ' best_ms = LEAST(best_ms, VALUES(best_ms))',
                $rows,
            );
        }

        $newest = $user['last_key'] === null ? null : ['key' => $user['last_key'], 'at' => $user['last_at']];
        if ($last !== null && ($newest === null || $last['at'] > $newest['at'])) {
            $newest = $last;
            query('UPDATE users SET last_key = ?, last_at = ? WHERE id = ?', [$last['key'], $last['at'], $userId]);
        }
        return ['levels' => (object) $stored, 'last' => $newest];
    }));
});
