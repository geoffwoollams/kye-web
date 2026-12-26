<?php
// Copy to config.php in this folder (or point the environment variable KYE_CONFIG at a copy elsewhere) and fill in.
return [
    // The site's address, without a slash at the end, and the folder the game is in.
    'origin' => 'https://example.com',
    'base' => '/game/',

    // Give either the socket or the host.
    'db' => [
        'socket' => '/run/mysqld/mysqld.sock',
        'host' => '',
        'port' => 3306,
        'name' => 'kye',
        'user' => 'kye',
        'password' => '',
    ],

    // A random secret of at least 32 characters. Make one with: openssl rand -hex 32
    'app_key' => '',

    // A provider without a client_id is not offered.
    // Redirect address to register with each: origin + base + "api/callback.php".
    'providers' => [
        'google' => ['client_id' => '', 'client_secret' => ''],
        'microsoft' => ['client_id' => '', 'client_secret' => ''],
        'discord' => ['client_id' => '', 'client_secret' => ''],
    ],

    // Path of the event log on this site, handed to the game as it is. Empty: none.
    'events' => '',

    // Whether the replays of new best times are sent, and the fastest ones of each level kept.
    'replays' => false,
];
