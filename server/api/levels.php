<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/replay.php';

// The levels that a player made and saved in the account. Any change is made first: {"save": the level as it stands in links,
// "share": whether others may see it, "id": the one it replaces} or {"delete": id}. The answer has all that are there then.
run('POST', static function (): void {
    $userId = post_session()['user_id'];
    rate_limit('levels', "user $userId", 300, 3600);
    rate_limit('levels', client_address(), 1200, 3600);
    clean_up();

    $body = body();
    $id = $body->id ?? null;
    $gone = $body->delete ?? null;
    if (($id !== null && !is_int($id)) || ($gone !== null && !is_int($gone))) {
        throw new Fail(400, 'bad-request');
    }
    $text = $body->save ?? null;
    if ($text !== null) {
        $name = is_string($text) ? level_name($text) : '';
        $share = $body->share ?? false;
        if ($name === '' || !is_bool($share)) {
            throw new Fail(400, 'bad-request');
        }
        transaction(static function () use ($userId, $id, $text, $name, $share): void {
            lock_user($userId);
            $row = [$name, $text, hash('sha256', $text, true), (int) $share, time()];
            if ($id !== null && row('SELECT id FROM user_levels WHERE id = ? AND user_id = ?', [$id, $userId]) !== null) {
                query('UPDATE user_levels SET name = ?, level = ?, hash = ?, share = ?, updated_at = ? WHERE id = ?', [...$row, $id]);
                return;
            }
            if (row('SELECT COUNT(*) AS n FROM user_levels WHERE user_id = ?', [$userId])['n'] >= LEVELS_KEPT) {
                throw new Fail(409, 'full');
            }
            query('INSERT INTO user_levels (name, level, hash, share, updated_at, created_at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [...$row, time(), $userId]);
        });
    } elseif ($gone !== null) {
        query('DELETE FROM user_levels WHERE id = ? AND user_id = ?', [$gone, $userId]);
    }
    $levels = query('SELECT id, level AS text, share FROM user_levels WHERE user_id = ? ORDER BY updated_at DESC, id DESC', [$userId])->fetchAll();
    send(200, ['levels' => array_map(static fn(array $l): array => ['share' => $l['share'] === 1] + $l, $levels)]);
});
