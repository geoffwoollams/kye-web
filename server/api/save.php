<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/replay.php';

// Keeps a replay that a player saves, under a short number for links. The same replay is only kept once.
run('POST', static function (): void {
    need_replays();
    need_own_page();
    rate_limit('save', client_address(), 60, 3600);
    clean_up();

    $body = body();
    $player = player_code($body->pid ?? null);
    $text = $body->replay ?? null;
    $name = $body->name ?? '';
    $head = is_string($text) ? replay_head($text) : null;
    if ($head === null || !is_string($name) || !preg_match('/^[\x20-\x7e]{0,64}$/D', $head['key'])) {
        throw new Fail(400, 'bad-request');
    }
    // No control characters, nor those that change the direction of the text around them.
    $name = mb_substr(trim(preg_replace('/\p{C}+/u', ' ', $name) ?? ''), 0, 64, 'UTF-8');
    $hash = hash('sha256', $text, true);
    if (row('SELECT id FROM saved_replays WHERE hash = ?', [$hash]) === null) {
        rate_limit('save', 'everyone', 2000, 86400);
    }
    $id = transaction(static function () use ($hash, $head, $name, $text, $player): string {
        $id = row('SELECT id FROM saved_replays WHERE hash = ? FOR UPDATE', [$hash])['id'] ?? null;
        if ($id === null) {
            $letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
            $id = '';
            while (strlen($id) < 10) {
                $id .= $letters[random_int(0, strlen($letters) - 1)];
            }
            query(
                'INSERT INTO saved_replays (id, hash, level_key, board, name, time_ms, won, cheated, created_at, replay) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [$id, $hash, $head['key'], $head['board'], $name, $head['ms'], (int) $head['won'], (int) $head['cheated'], time(), $text],
            );
        }
        query('INSERT IGNORE INTO saved_by (replay_id, player) VALUES (?, ?)', [$id, $player]);
        return $id;
    });
    send(200, ['id' => $id]);
});
