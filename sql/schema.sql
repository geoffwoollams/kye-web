-- The tables, for an empty database:  mariadb kye < schema.sql
-- Times are Unix seconds unless the name says _ms.

CREATE TABLE users (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    created_at INT UNSIGNED NOT NULL,
    last_key   VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    last_at    BIGINT UNSIGNED NULL COMMENT 'Unix milliseconds',
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE identities (
    provider   VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    subject    VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id    BIGINT UNSIGNED NOT NULL,
    name       VARCHAR(64) NOT NULL,
    email      VARCHAR(254) NOT NULL COMMENT 'Fills in how to reach the player in a bug report',
    created_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (provider, subject),
    UNIQUE KEY user_provider (user_id, provider),
    CONSTRAINT identities_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE progress (
    user_id    BIGINT UNSIGNED NOT NULL,
    level_key  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    best_ms    INT UNSIGNED NOT NULL,
    updated_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (user_id, level_key),
    CONSTRAINT progress_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The levels that a player used a skip on.
CREATE TABLE skips (
    user_id    BIGINT UNSIGNED NOT NULL,
    level_key  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (user_id, level_key),
    CONSTRAINT skips_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The levels that a player passed only with cheats.
CREATE TABLE cheated (
    user_id    BIGINT UNSIGNED NOT NULL,
    level_key  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (user_id, level_key),
    CONSTRAINT cheated_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sessions (
    token_hash BINARY(32) NOT NULL COMMENT 'SHA-256 of the cookie',
    user_id    BIGINT UNSIGNED NOT NULL,
    created_at INT UNSIGNED NOT NULL,
    renewed_at INT UNSIGNED NOT NULL,
    expires_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (token_hash),
    KEY user_id (user_id),
    KEY expires_at (expires_at),
    CONSTRAINT sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sign-ins that were begun and not finished yet.
CREATE TABLE sign_ins (
    state_hash   BINARY(32) NOT NULL,
    browser_hash BINARY(32) NOT NULL,
    provider     VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    nonce        CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    verifier     CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    link_user_id BIGINT UNSIGNED NULL,
    expires_at   INT UNSIGNED NOT NULL,
    PRIMARY KEY (state_hash),
    KEY expires_at (expires_at),
    CONSTRAINT sign_ins_user FOREIGN KEY (link_user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE rate_limits (
    bucket     BINARY(32) NOT NULL COMMENT 'Keyed hash of action, time window and caller',
    hits       INT UNSIGNED NOT NULL,
    expires_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (bucket),
    KEY expires_at (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE bug_reports (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    created_at INT UNSIGNED NOT NULL,
    message    TEXT NOT NULL,
    contact    VARCHAR(200) NOT NULL,
    details    TEXT NOT NULL COMMENT 'Version, level, browser and so on, as the game wrote them',
    done       TINYINT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    KEY open_ones (done, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The fastest replays of each board of a level, one for each player, and one more while a faster one is not checked yet.
CREATE TABLE replays (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    level_key  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    board      CHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '' COMMENT 'Fingerprint of the board, as in lib/boards.php',
    player     BINARY(16) NOT NULL COMMENT 'Keyed hash of the number of the browser',
    best_ms    INT UNSIGNED NOT NULL,
    created_at INT UNSIGNED NOT NULL,
    hidden     TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '1: taken out, and no other of this player is kept for the board',
    verified   TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '1: the game was played again from it and ended as it says (tools/replays.mjs)',
    replay     MEDIUMTEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY one_each (level_key, player, board, verified),
    KEY fastest (level_key, board, hidden, verified, best_ms)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The replays that players save, for short links to them.
CREATE TABLE saved_replays (
    id         CHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    hash       BINARY(32) NOT NULL COMMENT 'SHA-256 of the replay',
    level_key  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'Empty: not a built-in level',
    board      CHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '' COMMENT 'As in replays',
    name       VARCHAR(64) NOT NULL COMMENT 'Of the level',
    time_ms    INT UNSIGNED NOT NULL,
    won        TINYINT UNSIGNED NOT NULL,
    cheated    TINYINT UNSIGNED NOT NULL,
    created_at INT UNSIGNED NOT NULL,
    replay     MEDIUMTEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY hash (hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE saved_by (
    replay_id CHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    player    BINARY(16) NOT NULL COMMENT 'As in replays',
    PRIMARY KEY (replay_id, player),
    CONSTRAINT saved_by_replay FOREIGN KEY (replay_id) REFERENCES saved_replays (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- How often each player has watched a saved or one of the fastest replays.
CREATE TABLE replay_views (
    hash    BINARY(32) NOT NULL COMMENT 'As in saved_replays',
    viewer  BINARY(16) NOT NULL COMMENT 'As player in replays',
    views   INT UNSIGNED NOT NULL,
    last_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (hash, viewer)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The levels that players made and saved in their accounts, or allowed to be shown to others without having one.
CREATE TABLE user_levels (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id    BIGINT UNSIGNED NULL COMMENT 'NULL: no account',
    player     BINARY(16) NULL COMMENT 'Without an account: as in replays',
    name       VARCHAR(300) NOT NULL,
    level      VARCHAR(8000) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'As in links',
    hash       BINARY(32) NOT NULL COMMENT 'SHA-256 of level',
    share      TINYINT UNSIGNED NOT NULL COMMENT '1: the player allows it to be shown to others',
    created_at INT UNSIGNED NOT NULL,
    updated_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (id),
    KEY user_id (user_id),
    KEY player (player),
    KEY hash (hash),
    CONSTRAINT user_levels_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- How often each player has played one of them.
CREATE TABLE level_plays (
    level_id BIGINT UNSIGNED NOT NULL,
    player   BINARY(16) NOT NULL COMMENT 'As in replays',
    own      TINYINT UNSIGNED NOT NULL COMMENT '1: by the one whose level it is',
    plays    INT UNSIGNED NOT NULL,
    last_at  INT UNSIGNED NOT NULL,
    PRIMARY KEY (level_id, player, own),
    CONSTRAINT level_plays_level FOREIGN KEY (level_id) REFERENCES user_levels (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The providers' public keys.
CREATE TABLE signing_keys (
    provider   VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    body       MEDIUMTEXT NOT NULL,
    fetched_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (provider)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
