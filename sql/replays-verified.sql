-- For a database from before replays were checked:  mariadb kye < replays-verified.sql
-- The replays that are there count as not checked, and none is removed. Run it before the new api is put in place.

ALTER TABLE replays
    ADD COLUMN verified TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '1: the game was played again from it and ended as it says (tools/replays.mjs)' AFTER hidden,
    DROP KEY one_each,
    ADD UNIQUE KEY one_each (level_key, player, board, verified),
    DROP KEY fastest,
    ADD KEY fastest (level_key, board, hidden, verified, best_ms);
