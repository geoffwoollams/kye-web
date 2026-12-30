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
    // Of altered levels there is also a time for each board, as 'key@board'. The one under the key alone is the fastest on any board.
    $timed = $known;
    foreach (require __DIR__ . '/lib/boards.php' as $key => $boards) {
        foreach (count($boards) > 1 ? $boards : [] as $board) {
            $timed["$key@$board"] = true;
        }
    }
    $body = body();
    if (!(($body->levels ?? null) instanceof \stdClass)) {
        throw new Fail(400, 'bad-request');
    }
    $times = [];
    foreach ($body->levels as $key => $ms) {
        if (!is_int($ms) || $ms < 1 || $ms > 0x7fffffff) {
            throw new Fail(400, 'bad-request');
        }
        if (isset($timed[$key])) {
            $times[$key] = $ms;
        }
    }
    // A page that is still open from before there were such lists sends none.
    $list = static function (mixed $keys) use ($known): array {
        if (!is_array($keys) || count($keys) > count($known)) {
            throw new Fail(400, 'bad-request');
        }
        foreach ($keys as $key) {
            if (!is_string($key)) {
                throw new Fail(400, 'bad-request');
            }
        }
        return array_values(array_unique(array_filter($keys, static fn(string $key): bool => isset($known[$key]))));
    };
    $skipped = $list($body->skipped ?? []);
    $cheated = $list($body->cheated ?? []);
    $last = $body->last ?? null;
    if ($last !== null) {
        if (!$last instanceof \stdClass || !is_string($last->key ?? null) || !is_int($last->at ?? null) || $last->at < 0) {
            throw new Fail(400, 'bad-request');
        }
        $last = isset($known[$last->key]) ? ['key' => $last->key, 'at' => min($last->at, (int) (microtime(true) * 1000))] : null;
    }

    send(200, transaction(static function () use ($userId, $times, $skipped, $cheated, $last): array {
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

        $gone = query('SELECT level_key FROM skips WHERE user_id = ? ORDER BY created_at, level_key', [$userId])->fetchAll(\PDO::FETCH_COLUMN);
        $new = array_values(array_diff($skipped, $gone));
        if ($new !== []) {
            $rows = [];
            foreach ($new as $key) {
                array_push($rows, $userId, $key, time());
            }
            query('INSERT INTO skips (user_id, level_key, created_at) VALUES ' . implode(',', array_fill(0, count($new), '(?,?,?)')), $rows);
        }

        // A level passed with cheats is one only until it has a time.
        query('DELETE c FROM cheated c JOIN progress p ON p.user_id = c.user_id AND p.level_key = c.level_key WHERE c.user_id = ?', [$userId]);
        $marked = query('SELECT level_key FROM cheated WHERE user_id = ? ORDER BY created_at, level_key', [$userId])->fetchAll(\PDO::FETCH_COLUMN);
        $fresh = array_values(array_filter(array_diff($cheated, $marked), static fn(string $key): bool => !isset($stored[$key])));
        if ($fresh !== []) {
            $rows = [];
            foreach ($fresh as $key) {
                array_push($rows, $userId, $key, time());
            }
            query('INSERT INTO cheated (user_id, level_key, created_at) VALUES ' . implode(',', array_fill(0, count($fresh), '(?,?,?)')), $rows);
        }

        $newest = $user['last_key'] === null ? null : ['key' => $user['last_key'], 'at' => $user['last_at']];
        if ($last !== null && ($newest === null || $last['at'] > $newest['at'])) {
            $newest = $last;
            query('UPDATE users SET last_key = ?, last_at = ? WHERE id = ?', [$last['key'], $last['at'], $userId]);
        }
        return ['levels' => (object) $stored, 'skipped' => [...$gone, ...$new], 'cheated' => [...$marked, ...$fresh], 'last' => $newest];
    }));
});
