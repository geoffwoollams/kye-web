<?php
declare(strict_types=1);

namespace Kye;

require __DIR__ . '/lib/app.php';

// A bug report. It needs no account, and nothing says whose it is except what the player writes.
run('POST', static function (): void {
    need_own_page();
    rate_limit('report', client_address(), 10, 3600);
    clean_up();

    $body = body();
    $text = static function (string $name, int $longest, bool $lines) use ($body): string {
        $value = $body->$name ?? '';
        if (!is_string($value)) {
            throw new Fail(400, 'bad-request');
        }
        $value = str_replace(["\r\n", "\r"], "\n", $value);
        // No control characters, nor those that change the direction of the text around them.
        $value = trim(preg_replace($lines ? '/[^\P{C}\n]+/u' : '/\p{C}+/u', ' ', $value) ?? '');
        if (mb_strlen($value, 'UTF-8') > $longest) {
            throw new Fail(400, 'too-long');
        }
        return $value;
    };
    $message = $text('message', 4000, true);
    $contact = $text('contact', 200, false);
    $details = $text('details', 2000, true);
    if ($message === '') {
        throw new Fail(400, 'empty');
    }
    // Only what would be kept counts here.
    rate_limit('report', 'everyone', 500, 86400);
    query('INSERT INTO bug_reports (created_at, message, contact, details) VALUES (?, ?, ?, ?)', [time(), $message, $contact, $details]);
    send(200, ['ok' => true]);
});
