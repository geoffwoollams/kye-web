<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/replay.php';

// A level that a player without an account allows to be shown to others. One of the same name from the same browser is replaced.
run('POST', static function (): void {
    need_own_page();
    rate_limit('share', client_address(), 30, 3600);
    clean_up();

    $body = body();
    $player = player_code($body->pid ?? null);
    $text = $body->level ?? null;
    $name = is_string($text) ? level_name($text) : '';
    if ($name === '') {
        throw new Fail(400, 'bad-request');
    }
    // Only what would be kept counts here.
    rate_limit('share', 'everyone', 1000, 86400);
    transaction(static function () use ($player, $text, $name): void {
        $had = query('SELECT id, name FROM user_levels WHERE player = ? AND user_id IS NULL FOR UPDATE', [$player])->fetchAll();
        $row = [$text, hash('sha256', $text, true), time()];
        foreach ($had as $level) {
            if ($level['name'] === $name) {
                query('UPDATE user_levels SET level = ?, hash = ?, updated_at = ? WHERE id = ?', [...$row, $level['id']]);
                return;
            }
        }
        if (count($had) >= LEVELS_KEPT) {
            throw new Fail(409, 'full');
        }
        query('INSERT INTO user_levels (level, hash, updated_at, created_at, name, player, share) VALUES (?, ?, ?, ?, ?, ?, 1)', [...$row, time(), $name, $player]);
    });
    send(200, ['ok' => true]);
});
