<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';

run('GET', static function (): void {
    $userId = need_session()['user_id'];
    rate_limit('export', "user $userId", 20, 600);
    $date = static fn(int $seconds): string => gmdate('Y-m-d\TH:i:s\Z', $seconds);

    $user = row('SELECT created_at, last_key, last_at FROM users WHERE id = ?', [$userId]) ?? throw new Fail(401, 'signed-out');
    $levels = [];
    foreach (query('SELECT level_key, best_ms, updated_at FROM progress WHERE user_id = ? ORDER BY level_key', [$userId]) as $row) {
        $levels[$row['level_key']] = ['best_ms' => $row['best_ms'], 'updated' => $date($row['updated_at'])];
    }
    // The best time of an altered level is the one on its present board, if there is one. The fastest on any board is beside it.
    foreach (require __DIR__ . '/lib/boards.php' as $key => $boards) {
        $now = $levels["$key@$boards[0]"] ?? null;
        foreach ($boards as $board) {
            unset($levels["$key@$board"]);
        }
        if ($now !== null) {
            $levels[$key] = $now + ['on_any_board' => $levels[$key] ?? $now];
        }
    }
    $skipped = [];
    foreach (query('SELECT level_key, created_at FROM skips WHERE user_id = ? ORDER BY level_key', [$userId]) as $row) {
        $skipped[$row['level_key']] = $date($row['created_at']);
    }
    $cheated = [];
    foreach (query('SELECT level_key, created_at FROM cheated WHERE user_id = ? ORDER BY level_key', [$userId]) as $row) {
        $cheated[$row['level_key']] = $date($row['created_at']);
    }
    $own = [];
    foreach (query('SELECT name, level, share, created_at, updated_at FROM user_levels WHERE user_id = ? ORDER BY id', [$userId]) as $row) {
        $own[] = ['name' => $row['name'], 'link' => origin() . config()['base'] . '#level=' . $row['level'], 'community' => $row['share'] === 1, 'created' => $date($row['created_at']), 'updated' => $date($row['updated_at'])];
    }
    $data = [
        'created' => $date($user['created_at']),
        'sign_ins' => array_map(
            static fn(array $i): array => [
                'provider' => $i['provider'], 'subject' => $i['subject'], 'name' => $i['name'], 'email' => $i['email'], 'created' => $date($i['created_at']),
            ],
            identities($userId),
        ),
        'sessions' => array_map(
            static fn(array $s): array => array_map($date, $s),
            query(
                'SELECT created_at AS created, renewed_at AS renewed, expires_at AS expires
                 FROM sessions WHERE user_id = ? ORDER BY created_at',
                [$userId],
            )->fetchAll(),
        ),
        'last' => $user['last_key'] === null ? null : ['key' => $user['last_key'], 'at' => $date(intdiv($user['last_at'], 1000))],
        'levels' => (object) $levels,
        'skipped' => (object) $skipped,
        'cheated' => (object) $cheated,
        'own_levels' => $own,
    ];
    header('Content-Disposition: attachment; filename="kye-export.json"');
    send(200, $data);
});
