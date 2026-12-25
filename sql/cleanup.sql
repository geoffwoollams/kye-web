-- Removes what has expired, now and every hour, as an administrator:  mariadb kye < cleanup.sql
-- The events run when the server has event_scheduler=ON in its configuration.
-- The game also removes a little itself now and then, so this is only for tidiness.

DELETE FROM sessions WHERE expires_at <= UNIX_TIMESTAMP();
DELETE FROM sign_ins WHERE expires_at <= UNIX_TIMESTAMP();
DELETE FROM rate_limits WHERE expires_at <= UNIX_TIMESTAMP();

CREATE OR REPLACE EVENT clean_sessions ON SCHEDULE EVERY 1 HOUR DO
    DELETE FROM sessions WHERE expires_at <= UNIX_TIMESTAMP();
CREATE OR REPLACE EVENT clean_sign_ins ON SCHEDULE EVERY 1 HOUR DO
    DELETE FROM sign_ins WHERE expires_at <= UNIX_TIMESTAMP();
CREATE OR REPLACE EVENT clean_rate_limits ON SCHEDULE EVERY 1 HOUR DO
    DELETE FROM rate_limits WHERE expires_at <= UNIX_TIMESTAMP();
